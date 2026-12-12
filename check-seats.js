// Run against a temporary volume. Nothing here touches a player's scores.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "moth-seats-"));
process.env.MOTH_DATA = dir;
process.env.MOTH_COUNT_MS = "30";
const levels = path.join(dir, "worlds.json");
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const player = (i) => "moth-seat-player-" + i;
const first = player(0), other = player(1);
const dayMs = 86400000;
let now = Date.now(), server, api, version;
const clock = Date.now;
Date.now = () => now;
async function boot() {
  delete require.cache[require.resolve("./server")];
  const game = require("./server");
  version = game.replay(dayOf(now), [0]).sim;
  server = game.server;
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  api = "http://127.0.0.1:" + server.address().port + "/api";
  return game;
}
async function post(id, fields = {}, status = 200) {
  const r = await fetch(api + "/seat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ day: dayOf(now), v: version, id, ...fields }),
  });
  const text = await r.text();
  assert.equal(r.status, status, text);
  assert(!text.includes("moth-seat-player-"), "seat replies never return identifiers");
  return JSON.parse(text);
}
function dial(id, name, tab = "test-tab") {
  const q = new URLSearchParams({ id, name, tab, v: version });
  return new WebSocket(api.replace("http:", "ws:") + "/world?" + q);
}
function event(ws, type) {
  return once(ws, type, { signal: AbortSignal.timeout(5000) }).then(([e]) => e);
}
async function refused(id, name, why) {
  const closed = await event(dial(id, name, "other-tab"), "close");
  assert.deepEqual([closed.code, closed.reason], [4000, why]);
}
function message(ws, type) {
  return new Promise((resolve, reject) => {
    const end = setTimeout(() => reject(new Error("missing " + type)), 5000);
    function receive(e) {
      const m = JSON.parse(e.data);
      if (m.t !== type) return;
      clearTimeout(end);
      ws.removeEventListener("message", receive);
      resolve(m);
    }
    ws.addEventListener("message", receive);
  });
}

async function main() {
  // Legacy rooms keep their names, even one inside the new namespace.
  fs.writeFileSync(levels, JSON.stringify({ "sky-001": { level: 999 }, private: { level: 101 } }));
  const gameCode = await boot();
  await post("short", {}, 400);
  await post(first, { v: version + 1 }, 409);
  await post(first, { name: "sky-002", taps: [0] }, 403);
  await refused(first, "sky-002", "reserved world");
  const [a, again] = await Promise.all([post(first), post(first)]);
  assert.deepEqual(a, again);
  assert.deepEqual(a, {
    name: "sky-002", slot: 1, until: now + dayMs, rank: 1, level: 0,
    top: [{ name: "sky-002", level: 0 }], total: 1,
    moths: { top: [], total: 0, rank: 0, best: 0 },
  });
  now += 5 * 60e3;
  for (let i = 1; i <= 32; i++) {
    const s = await post(player(i));
    assert.equal(s.slot, 1 + i % 8);
    assert.equal(s.name, "sky-00" + (2 + Math.floor(i / 8)));
    if (i === 16) now += 60001;
  }
  const fifth = await post(player(32));
  assert.deepEqual([fifth.rank, fifth.total, fifth.top.length], [5, 5, 4]);
  assert(!fs.readFileSync(levels, "utf8").includes(first));
  // A player holds one global rank, even when they play two skies. Ghosts remain daily.
  const submit = async (id, day, tap = 0) => {
    const r = await fetch(api + "/score", { method: "POST",
      body: JSON.stringify({ id, day, v: version, taps: [tap], score: 99999 }) });
    assert.equal(r.status, 200);
    return r.json();
  };
  const yesterday = dayOf(now - dayMs);
  const early = await submit(first, yesterday);
  const current = await submit(first, dayOf(now));
  assert.equal(current.moths.best, Math.max(early.score, current.score));
  assert.equal(current.moths.total, current.moths.best ? 1 : 0);
  assert.equal(current.total, current.score ? 1 : 0);
  let t = 0;
  while (!gameCode.replay(dayOf(now), [t]).score && t < 128) t++;
  for (let i = 0; i < 6; i++) {
    const b = await submit(player(i), dayOf(now), t);
    assert(b.score > 0 && b.score < 99999);
  }
  const global = (await post(first)).moths;
  assert.equal(global.top.length, 4);
  assert.equal(global.total, 6);
  assert(global.top.every((entry, i, all) => !i || entry.score <= all[i - 1].score));
  assert(!JSON.stringify(global).includes(first));
  server.close();
  const game = await boot();
  const restored = await post(first);
  assert.deepEqual(restored.moths, global);
  const lookup = await fetch(api + "/board", {
    method: "POST", body: JSON.stringify({ id: first, day: dayOf(now), v: version }),
  });
  assert.deepEqual((await lookup.json()).moths, global, "reload shows rank before another score");
  assert.equal(restored.until, a.until, "restart and refresh preserve expiry");
  assert.equal(restored.slot, 1);
  assert.equal(restored.name, a.name);

  const name = a.name;
  await refused(player(8), name, "seat expired");
  const ws = dial(first, name);
  const joined = await message(ws, "standings");
  assert.deepEqual(joined, { t: "standings", ...restored });
  await refused(first, name, "seat in use");
  await post(first, { name, taps: [0] }, 409);
  ws.send(JSON.stringify({ t: "lock" }));
  ws.send(JSON.stringify({ t: "ping", c: 1 }));
  await message(ws, "pong");
  assert.equal(game.rooms.get(name).pin, "", "ranked worlds cannot be locked");
  const visible = await (await fetch(api + "/worlds")).json();
  assert.deepEqual(visible.worlds.map((w) => w.name), ["sky-001", "private"]);

  // Neither an unseated player nor taps after the round ended can raise the level.
  await post(player(99), { name, taps: [0] }, 403);
  await post(first, { name: fifth.name, taps: [0] }, 403);
  for (const taps of [[3, 2], [-1], [1.2], [72001], [0, 72000], Array(6001).fill(0)])
    await post(other, { name, taps }, 400);
  assert.equal(game.levelOf(name), 0);
  const actual = game.worldReplay(name, 1, [[0, 0]], 72000);
  assert(actual.done && actual.pot > 0);
  const broadcast = message(ws, "standings");
  const before = (await post(other)).moths;
  const scored = await post(other, { name, taps: [0], score: 99999 });
  assert.equal(scored.level, actual.pot);
  assert.deepEqual(scored.moths, before, "world scores never change the solo board");
  assert.deepEqual(await broadcast, {
    ...joined, level: actual.pot, top: scored.top,
  });
  const promoted = await post(player(32), { name: fifth.name, taps: [0] });
  assert(promoted.level > 0 && promoted.rank <= 2);
  assert.equal(promoted.top[promoted.rank - 1].name, fifth.name);
  assert.equal((await post(first)).until, a.until);

  // Leaving after the final flight but before the acknowledgement still scores.
  const last = dial(player(32), fifth.name);
  await message(last, "standings");
  const room = game.rooms.get(fifth.name);
  last.send(JSON.stringify({ t: "go" }));
  await message(last, "round");
  const flight = game.worldReplay(fifth.name, 1, [], 72000);
  assert(flight.done);
  now = room.t0 + Math.ceil(flight.steps * 1000 / 60);
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(room.state, "run");
  last.close();
  await event(last, "close");
  for (let i = 0; i < 100 && !room.scored; i++)
    await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal((await room.scored)?.pot, flight.pot);

  now = a.until - 1;
  assert.equal((await post(first)).until, a.until);
  now++;
  const expired = event(ws, "close");
  ws.send(JSON.stringify({ t: "go" }));
  assert.equal((await expired).code, 4000);
  await refused(first, name, "seat expired");
  await post(first, { name, taps: [0] }, 403);
  const next = await post(player(99));
  assert.deepEqual([next.name, next.slot, next.until], [name, 1, now + dayMs]);
  assert.equal((await post(first)).name, fifth.name, "a released slot can belong to another player");
  now += 60001;
  for (let i = 0; i < 30; i++) await post(first);
  await post(first, {}, 429);
  console.log("ok: ranked seats, four leaders, persistence, sockets, replays and expiry");
}

setTimeout(() => { throw new Error("seat test timed out"); }, 30000);
main().then(() => process.exit(0), (err) => {
  Date.now = clock;
  console.error(err);
  process.exit(1);
});
