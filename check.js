// Checks the score server against the game: node moth/check.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
process.env.MOTH_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "moth-"));
const { server, replay } = require("./server.js");
const SIMV = replay(new Date().toISOString().slice(0, 10), [0]).sim;

const day = new Date().toISOString().slice(0, 10);
const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");

// The real game code in a box. search is the page address after "?".
function game(search = "") {
  const noop = () => {};
  const canvas = {
    getContext: () => ({}),
    addEventListener: noop,
    focus: noop,
  };
  const box = {
    document: { getElementById: () => canvas, querySelector: () => null },
    addEventListener: noop,
    requestAnimationFrame: noop,
    innerWidth: 400,
    innerHeight: 640,
    location: { search },
  };
  box.window = box;
  const ctx = vm.createContext(box);
  vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], ctx);
  return ctx;
}

// Two moths start on one star. The second leaves gap steps after the first. Returns how much
// harder each was thrown than a moth alone, and the same again from a copied world.
function share(gap) {
  return vm.runInContext(
    `(function (day, gap) {
    DAY = day; daily = true; reset();
    if (w.moths.length !== 2) throw new Error("?two must give two moths");
    step(); step();
    const keep = copyWorld(w);
    const fly = () => {
      const k = [];
      const base = speed() * 2.5;
      tap(0);
      k.push(Math.hypot(w.moths[0].vx, w.moths[0].vy) / base);
      for (let s = 0; s < gap; s++) step();
      w.p = w.moths[1];
      const b = speed() * 2.5;
      tap(1);
      k.push(Math.hypot(w.moths[1].vx, w.moths[1].vy) / b);
      return k.map((v) => +v.toFixed(4));
    };
    const a = fly();
    w = keep;
    return [a, fly()];
  })`,
    game("?two"),
  )(day, gap);
}

// Play one daily run with a simple aiming bot inside the real game code. It stops at 40 lights so the run ends.
function play(aim, roll = 0) {
  const ctx = game();
  return vm.runInContext(
    `(function (day, aim, roll) {
    DAY = day; daily = true; reset();
    for (let s = 0; s < 60 * 600 && w.p.state !== 'dead'; s++) {
      // Go ahead with other taps, then back: the run must not notice.
      if (roll && s % roll === 0) {
        const keep = copyWorld(w);
        for (let j = 0; j < 90 && w.p.state !== 'dead'; j++) { if (j % 13 === 5) tap(); step(); }
        w = keep;
      }
      if (w.p.node && w.p.hops < 40) {
        const tx = -dsin(w.p.ang) * w.p.dir, ty = dcos(w.p.ang) * w.p.dir, home = far(w.p.x, w.p.y);
        if (w.nodes.some(n => {
          const dx = n.x - w.p.x, dy = n.y - w.p.y, d = far(dx, dy);
          return !n.seen && !n.gone && n !== w.p.node && d < 300 && far(n.x, n.y) > home && (tx * dx + ty * dy) / d > aim;
        })) tap();
      }
      step();
    }
    const run = { taps: w.p.taps.slice(), score: w.p.score, lights: w.p.hops, dead: w.p.state === 'dead' };
    run.ghost = JSON.stringify([flown.xy.slice(0, 600), flown.xy.length]);
    ghostCache.clear();
    reset();
    run.rebuilt = JSON.stringify([ghosts[0].xy.slice(0, 600), ghosts[0].xy.length]);
    return run;
  })`,
    ctx,
  )(day, aim, roll);
}

const post = (port, body) =>
  fetch(`http://127.0.0.1:${port}/api/score`, {
    method: "POST",
    body: JSON.stringify({ v: SIMV, ...body }),
  }).then(async (r) => ({ status: r.status, ...(await r.json()) }));

(async () => {
  const good = play(0.995),
    poor = play(0.9);
  assert(good.dead && poor.dead && good.score > 0, "bot runs must finish");
  const back = play(0.995, 41);
  assert.strictEqual(
    JSON.stringify([back.score, back.taps]),
    JSON.stringify([good.score, good.taps]),
    "a copied world must play on exactly as before",
  );
  assert.deepStrictEqual(
    replay(day, good.taps).score,
    good.score,
    "replay must match the played score",
  );
  // A ghost recorded in flight must match the same run worked out from its taps.
  assert.strictEqual(good.ghost, good.rebuilt, "ghosts must match");

  // Two moths on one star: leave together for the whole boost, late for less, very late for none.
  const now = share(0), soon = share(20), late = share(200);
  for (const r of [now, soon, late])
    assert.strictEqual(JSON.stringify(r[0]), JSON.stringify(r[1]), "a copied world must share the same way");
  assert.strictEqual(JSON.stringify(now[0]), "[1.3,1.3]", "moths that leave together are both thrown harder");
  assert(soon[0][0] === 1.3 && soon[0][1] > 1 && soon[0][1] < 1.3, "a late moth gets less: " + soon[0]);
  assert.strictEqual(JSON.stringify(late[0]), "[1.3,1]", "a very late moth gets nothing");

  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  const idA = "A".repeat(24),
    idB = "B".repeat(24);

  const a = await post(port, { day, id: idA, taps: good.taps });
  assert.strictEqual(a.status, 200);
  assert.strictEqual(a.score, good.score);
  assert.strictEqual(a.rank, 1);

  const b = await post(port, { day, id: idB, taps: poor.taps });
  assert.strictEqual(b.score, poor.score);
  assert.strictEqual(b.total, poor.score > 0 ? 2 : 1);

  // A claimed score is ignored: only taps count. Dropping taps changes the run.
  const cut = await post(port, {
    day,
    id: idB,
    taps: good.taps.slice(0, 3),
    score: 99999,
  });
  assert(
    cut.status === 200 && cut.score < good.score,
    "cut run must score lower",
  );

  // A worse run never lowers a stored best.
  const again = await post(port, { day, id: idA, taps: good.taps.slice(0, 3) });
  const board = await fetch(
    `http://127.0.0.1:${port}/api/board?day=${day}&v=${SIMV}`,
  ).then((r) => r.json());
  assert.strictEqual(board.top[0].score, good.score);
  assert.strictEqual(again.rank, 1);
  assert(!JSON.stringify(board).includes(idA), "ids stay private");
  assert.strictEqual(
    JSON.stringify(board.ghosts[0].taps),
    JSON.stringify(good.taps),
    "top run comes back as a ghost",
  );
  assert.strictEqual(
    (await post(port, { day, id: idA, taps: good.taps, v: SIMV + 1 })).status,
    409,
  );

  for (const bad of [
    { day: "2020-01-01", id: idA, taps: [1] },
    { day, id: "short", taps: [1] },
    { day, id: idA, taps: [5, 2] },
    { day, id: idA, taps: [] },
    { day, id: idA, taps: [1.5] },
  ]) {
    assert.strictEqual((await post(port, bad)).status, 400);
  }
  const page = await fetch(`http://127.0.0.1:${port}/`).then((r) => r.text());
  assert(
    page.includes('name="moth:api" content="/api"'),
    "served page points at the api",
  );

  const song = (range) =>
    fetch(`http://127.0.0.1:${port}/songs/1.m4a`, { headers: range ? { range } : {} });
  const whole = await song();
  const size = (await whole.arrayBuffer()).byteLength;
  assert.strictEqual(whole.status, 200);
  const some = await song("bytes=0-1");
  assert.strictEqual(some.status, 206);
  assert.strictEqual(some.headers.get("content-range"), `bytes 0-1/${size}`);
  assert.strictEqual((await some.arrayBuffer()).byteLength, 2);
  const end = await song("bytes=-100");
  assert.strictEqual((await end.arrayBuffer()).byteLength, 100);
  assert.strictEqual((await song(`bytes=${size}-`)).status, 416);

  server.close();
  console.log("ok", {
    good: good.score,
    lights: good.lights,
    poor: poor.score,
    taps: good.taps.length,
  });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
