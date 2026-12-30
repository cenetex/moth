// Run against a temporary volume. Nothing here touches a player's scores.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { mock } = require("node:test");
const { SIM, WORLD_SIM } = require("./replay");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "moth-seats-"));
process.env.MOTH_DATA = dir;
process.env.MOTH_COUNT_MS = "30";
const levels = path.join(dir, "worlds.json");
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const player = (i) => "moth-seat-player-" + i;
const first = player(0), other = player(1);
const dayMs = 86400000;
let now = Date.now(), server, api;
const clock = Date.now;
Date.now = () => now;
async function boot() {
  delete require.cache[require.resolve("./server")];
  const game = require("./server");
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
    body: JSON.stringify({ day: dayOf(now), v: SIM, worldSim: WORLD_SIM, id, ...fields }),
  });
  const text = await r.text();
  assert.equal(r.status, status, text);
  assert(!text.includes("moth-seat-player-"), "seat replies never return identifiers");
  return JSON.parse(text);
}
function dial(id, name, tab = "test-tab", worldSim = WORLD_SIM, stage) {
  const q = new URLSearchParams({ id, name, tab, v: SIM, worldSim });
  if (stage !== undefined) q.set("stage", stage);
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

async function letters(stage, best, status = 200, client = "192.0.2.1", stages, fields) {
  const r = await fetch(api + "/letters", {
    method: "POST",
    headers: { "content-type": "application/json", "fly-client-ip": client },
    body: JSON.stringify({ stage, best, stages, ...fields }),
  });
  const data = await r.json();
  assert.equal(r.status, status, JSON.stringify(data));
  return data;
}
async function letterChecks() {
  const tmp = path.join(dir, "letters.v1.json.tmp");
  fs.mkdirSync(tmp);
  const empty = { best: [0, 0, 0, 0, 0] };
  assert.deepEqual(await letters("a-lamp"), empty);
  assert.deepEqual(await letters("a-lamp", empty.best), empty);
  for (const stage of [null, 1, ["moth"], "__proto__", "constructor", "night-1"]) await letters(stage, undefined, 400);
  for (const best of [null, "11111", [1], [1, 1, 1, 1, 1, 1]]) await letters("a-lamp", best, 400);
  for (const n of [-1, 1.5, 3, 4, 5, 7, "1", null]) await letters("a-lamp", [1, 0, 0, 0, n], 400);
  await letters("moon", [1, 2, 0, 0], 400);
  await letters("moth", [1, 6, 0, 0], 400);
  const first = [2, 0, 1, 0, 0];
  await letters("a-lamp", first, 503);
  assert.deepEqual(await letters("a-lamp"), empty, "a failed write leaves memory unchanged");
  fs.rmdirSync(tmp);
  assert.deepEqual(await letters("a-lamp", first), { best: first });
  const merged = { best: [2, 6, 1, 1, 0] };
  assert.deepEqual(await letters("a-lamp", [1, 6, 0, 1, 0], 200, "192.0.2.2"), merged);
  fs.mkdirSync(tmp);
  const read = (ids, status) => letters(undefined, undefined, status, "192.0.2.4", ids);
  assert.deepEqual(await read(["moth", "a-lamp"]), { records: [[], merged.best] });
  for (const ids of [null, [], ["unknown"], Array(11).fill("moth")]) await read(ids, 400);
  assert.deepEqual(await letters("a-lamp", merged.best), merged, "ties do not write");
  assert.deepEqual(await letters("a-lamp", first), merged, "stale reports cannot lower records");
  fs.rmdirSync(tmp);
  const localized = ["es/moth", "zh/moth", "ru/moth"];
  for (const [i, id] of localized.entries()) {
    const best = Array([7, 2, 7][i]).fill(0);
    best[i] = 1;
    assert.deepEqual(await letters(id, best, 200, "192.0.2.10"), { best });
  }
  assert.deepEqual((await read(localized)).records, [[1,0,0,0,0,0,0], [0,1], [0,0,1,0,0,0,0]]);
  await letters("fr/moth", undefined, 400);
  await letters("zh/moth", [1, 1, 1, 1], 400);
  assert.deepEqual(await letters("moth"), { best: [0, 0, 0, 0] });
  server.close();
  await boot();
  assert.deepEqual(await letters("a-lamp"), merged);
  const old = Array(85).fill(0);
  old[0] = 1; old[63] = 4;
  const ranks = (best) => letters("swarth:4", best, 200, "192.0.2.6");
  assert.deepEqual((await ranks(old)).best, old);
  const excerpt = old.slice(63);
  assert.deepEqual((await ranks()).best, excerpt);
  assert.deepEqual(await read(["swarth:4"]), { records: [excerpt] });
  excerpt[1] = 6;
  assert.deepEqual((await ranks(excerpt)).best, excerpt);
  assert.deepEqual((await ranks(old)).best, [...old.slice(0, 63), ...excerpt]);
  const fourth = [...old.slice(0, 63), ...excerpt];
  assert.deepEqual(await read(["page/swarth:4", "swarth:4"]), { records: [fourth, excerpt] });
  const page = (best, status) => letters("page/swarth:1", best, status, "192.0.2.7");
  const short = Array(20).fill(0);
  short[1] = 1;
  await letters("swarth:1", short);
  await page(short, 400);
  const full = [...short, ...Array(48).fill(0)];
  assert.deepEqual((await page()).best, full);
  full[67] = 1;
  assert.deepEqual((await page(full)).best, full);
  short[3] = 1;
  await letters("swarth:1", short);
  full[3] = 1;
  assert.deepEqual(await read(["swarth:1", "page/swarth:1"]), { records: [short, full] });
  const wing = [5, 4, 0, 0, 0, 0, 0, 0, 0, 0];
  assert.deepEqual(await letters("a-wing-burns", wing), { best: wing });
  const circle = [3, 2, 0, 0, 0, 0, 0, 0, 0];
  assert.deepEqual(await letters("i-circle-it", circle), { best: circle });
  assert.deepEqual(await letters("a-lamp"), merged);
}

async function accuracyChecks() {
  const answer = (id, answers, stage = "moth", status = 200, best) =>
    letters(stage, best, status, "192.0.2.22", undefined, { id, answers, points: 9999, streak: 9999 });
  const perfect = "2222221111";
  for (const invalid of [null, 123, "", perfect.slice(1), perfect + "1", "2222221113"])
    await answer(first, invalid, "moth", 400);
  for (const id of [undefined, "short", [first]]) await answer(id, perfect, "moth", 400);
  await answer(first, perfect, "swarth:1", 400);
  assert.equal((await answer(first, "0000000000")).accuracy, undefined);
  const colors = [1, 1, 1, 1];
  assert.deepEqual(await answer(first, "1222221111", "moth", 200, colors),
    { best: colors, accuracy: { points: 9, streak: 0, rank: 1 } });
  assert.deepEqual((await answer(other, perfect)).accuracy, { points: 10, streak: 1, rank: 1 });
  assert.deepEqual((await answer(first, "0000000001")).accuracy, { points: 9, streak: 0, rank: 2 });
  assert.equal((await answer(first, undefined, "zh/moth")).accuracy, undefined);
  assert.equal((await answer(first, undefined, "moon")).accuracy, undefined);
  const circle = "2121" + "11" + "121" + "2121" + "1211" + "1";
  const words = (id, marks) => answer(id, marks, "i-circle-it").then(r => r.accuracy);
  const points = circle.length + 4;
  assert.deepEqual(await words(first, "110" + circle.slice(1) + "112"), { points, streak: 1, rank: 1 });
  assert.deepEqual(await words(other, "01" + circle + "112"), { points, streak: 2, rank: 1 });
  assert.deepEqual(await words(first), { points, streak: 1, rank: 2 });
  assert.deepEqual(await words(first, "11" + circle + "110"), { points, streak: 2, rank: 1 });
  server.close();
  await boot();
  assert.deepEqual(await words(other), { points, streak: 2, rank: 1 });
  assert.deepEqual(await answer(first), { best: colors, accuracy: { points: 9, streak: 0, rank: 2 } });
  assert.deepEqual(await letters("moth", undefined, 200, "192.0.2.22"), { best: colors });
}

async function campaignChecks(game) {
  const pilot = player(60), partner = player(61), spectator = player(62);
  const resume = (id) => post(id, { stage: -1 });
  const start = await resume(pilot);
  assert.deepEqual([start.stage, start.cleared, start.top], [0, 0, []]);
  for (const stage of [-2, "0", null, 1, 5]) await post(pilot, { stage }, 400);
  await post(pilot, { stage: 0, taps: [165], name: start.name }, 400);
  const connect = (id, stage) => dial(id, start.name, "campaign", WORLD_SIM, stage);
  assert.equal((await event(connect(pilot, 1), "close")).reason, "Stage locked");
  const previous = fs.readFileSync(levels, "utf8");
  const save = path.join(dir, "campaign.v1.json");
  mock.timers.enable({ apis: ["setInterval"] });
  for (const stage of [0, 1, 2, 3, 4, 0]) {
    const replay = stage === 0 && fs.existsSync(save);
    assert.equal((await post(pilot, { stage })).stage, stage);
    const ws = connect(pilot, stage);
    const round = await message(ws, "round");
    assert.deepEqual([round.stage, round.snapshot.stage, round.snapshot.charge], [stage, stage, 0]);
    const room = game.rooms.get(start.name);
    const clear = message(ws, "clear");
    let teammate, passive, idleResult;
    if (!stage && !replay) {
      assert.equal((await event(connect(partner), "close")).reason, "World changed");
      assert.equal((await resume(partner)).name, start.name);
      teammate = connect(partner, stage);
      await message(teammate, "round");
      ws.send(JSON.stringify({ t: "clear", cleared: 5, charge: 10000 }));
      fs.mkdirSync(save + ".tmp");
    }
    for (let s = 0; s < 12000 && !room.winners; s += 23) {
      now = round.t0 + Math.floor(s * 1000 / 60) + 1;
      const clients = teammate ? [ws, teammate] : [ws];
      for (const client of clients) {
        const echoes = clients.map((peer) => message(peer, "tap"));
        client.send(JSON.stringify({ t: "tap", r: 1, s }));
        for (const echo of await Promise.all(echoes)) assert.equal(echo.s, s);
      }
      mock.timers.tick(100);
      const sky = room.sim.snapshot();
      if (teammate && sky.charge >= 30 && sky.moths[1].contributed) {
        const gone = message(ws, "presence");
        teammate.close();
        await gone;
        teammate = null;
        passive = connect(spectator, stage);
        const joined = await message(passive, "round");
        assert.equal(joined.seat, 1);
        assert.equal(joined.snapshot.charge, sky.charge);
        idleResult = message(passive, "clear");
      }
    }
    assert(room.winners);
    if (!stage && !replay) {
      assert(room.retrying && passive);
      assert.equal((await resume(pilot)).cleared, 0, "failed save cannot unlock a stage");
      assert.notEqual((await resume(spectator)).name, start.name);
      fs.rmdirSync(save + ".tmp");
      mock.timers.tick(2000);
      assert.equal((await idleResult).eligible, false, "seat reuse grants no credit");
      assert.equal((await resume(partner)).cleared, 1, "a departed contributor earns the clear");
      assert.equal((await resume(spectator)).cleared, 0);
    }
    const result = await clear;
    assert.deepEqual([result.stage, result.eligible, result.cleared], [stage, true, replay ? 5 : stage + 1]);
    assert(!game.rooms.has(start.name));
    assert.equal((await resume(pilot)).stage, Math.min(result.cleared, 4));
    now += 60001;
  }
  mock.timers.reset();
  assert.equal(fs.readFileSync(levels, "utf8"), previous);
  const data = fs.readFileSync(save, "utf8");
  assert(!data.includes(pilot));
  assert.deepEqual(Object.values(JSON.parse(data)).map((ids) => ids.length).sort(), [1, 5]);
  server.close();
  await boot();
  assert.equal((await resume(pilot)).cleared, 5);
  assert.equal((await resume(partner)).stage, 1);
  const board = await fetch(api + "/board", {
    method: "POST", body: JSON.stringify({ day: dayOf(now), v: SIM, id: pilot }),
  });
  assert.equal((await board.json()).campaignCleared, 5, "the solo campaign can import existing clears");
}

async function phraseChecks(game) {
  const connect = stage => new WebSocket(api.replace("http:", "ws:") + "/phrase?" + new URLSearchParams({ stage }));
  for (const stage of ["", "__proto__", "night-1", "level:0", "level:01", "level:1.5", "level:9007199254740992", "es/moth"]) {
    const closed = await event(connect(stage), "close");
    assert.deepEqual([closed.code, closed.reason], [4000, "invalid stage"]);
  }
  const a = connect("a-lamp");
  assert.deepEqual(await message(a, "phrase"), { t: "phrase", seat: 0, peers: [] });
  const b = connect("a-lamp");
  assert.deepEqual(await message(b, "phrase"), { t: "phrase", seat: 1, peers: [] });
  const moved = message(b, "peers");
  const pose = { x: -23.5, y: 80, a: 0.25, p: -0.5 };
  const send = (ws, data) => ws.send(JSON.stringify({ t: "move", ...data }));
  send(a, { ...pose, seat: 1, id: first, stage: "moon", score: 1000 });
  assert.deepEqual((await moved).peers, [{ seat: 0, ...pose }]);
  for (const bad of [{ x: 1e20 }, { y: "1" }, { a: null }, { p: 2 }, { t: "clear" }])
    send(a, { ...pose, ...bad });
  const otherStage = connect("moon");
  assert.deepEqual(await message(otherStage, "phrase"), { t: "phrase", seat: 0, peers: [] });
  const classic = connect("level:1");
  assert.deepEqual(await message(classic, "phrase"), { t: "phrase", seat: 0, peers: [] });
  const partner = connect("level:1");
  assert.deepEqual(await message(partner, "phrase"), { t: "phrase", seat: 1, peers: [] });
  const move = message(partner, "peers");
  send(classic, pose);
  assert.deepEqual((await move).peers, [{ seat: 0, ...pose }]);
  const next = connect("level:2");
  assert.deepEqual(await message(next, "phrase"), { t: "phrase", seat: 0, peers: [] });
  await Promise.all([classic, partner, next].map(ws => {
    ws.close();
    return event(ws, "close");
  }));
  const seen = message(a, "peers");
  send(b, { x: 1, y: -2, a: 3 });
  const second = { seat: 1, x: 1, y: -2, a: 3, p: 0 };
  assert.deepEqual((await seen).peers, [second]);
  const late = connect("a-lamp");
  assert.deepEqual(await message(late, "phrase"), { t: "phrase", seat: 2, peers: [{ seat: 0, ...pose }, second] });
  assert.equal(game.rooms.size, 0);
  const gone = message(b, "peers");
  a.close();
  assert.deepEqual((await gone).peers, []);
  const returned = message(b, "peers");
  send(late, pose);
  assert.deepEqual((await returned).peers, [{ seat: 2, ...pose }]);
  now += 9000;
  const active = message(late, "peers");
  send(b, pose);
  await active;
  const vanished = message(b, "peers");
  const idle = event(late, "close");
  const otherIdle = event(otherStage, "close");
  now += 1001;
  assert.equal((await idle).reason, "idle");
  assert.equal((await otherIdle).reason, "idle");
  assert.deepEqual((await vanished).peers, [], "idle moths disappear for live peers");
  assert.equal(b.readyState, WebSocket.OPEN);
  b.close();
  await event(b, "close");
  assert.deepEqual(fs.readdirSync(dir), ["worlds.json"], "phrase presence writes no progress or records");
}

async function main() {
  // Legacy rooms keep their names, even one inside the new namespace.
  fs.writeFileSync(levels, JSON.stringify({ "sky-001": { level: 999 }, private: { level: 101 },
    "sky-002": { level: 32, seats: [{key:"obsolete", until: now + dayMs}], stats: { plain: 8 } } }));
  await phraseChecks(await boot());
  server.close();

  // Pre-spiral records stay on disk. Their taps belong to a different sky.
  const day = dayOf(now);
  const archives = [
    [path.join(dir, day + ".v119.json"), JSON.stringify({ [first]: { score: 900, lights: 42, taps: [0, 30], t: now } })],
    [path.join(dir, "moths.v119.json"), JSON.stringify({ ["a".repeat(64)]: { name: "Lunar Moth 100", score: 900, t: now } })],
  ];
  for (const [file, data] of archives) fs.writeFileSync(file, data);
  const gameCode = await boot();
  const oldScore = await fetch(api + "/score", { method: "POST",
    body: JSON.stringify({ day, id: first, v: 119, taps: [0, 30] }) });
  assert.equal(oldScore.status, 409);
  assert.deepEqual(await oldScore.json(), { error: "version", sim: SIM });
  const fresh = await fetch(api + "/board?day=" + day + "&v=" + SIM).then(r => r.json());
  assert.deepEqual([fresh.total, fresh.moths.total, fresh.ghosts], [0, 0, []]);
  await post("short", {}, 400);
  await post(first, { v: SIM + 1 }, 409);
  const stale = await post(first, { worldSim: WORLD_SIM + 1 }, 409);
  assert.deepEqual(stale, { error: "version", worldSim: WORLD_SIM });
  await post(first, { name: "sky-001" }, 400);
  await post(first, { name: "sky-999" }, 400);
  const [a, again] = await Promise.all([post(first), post(first)]);
  assert.deepEqual(a, again);
  assert.equal(a.name, "sky-002");
  assert.equal(a.capacity, 8);
  assert.equal(a.level, 32);
  assert(a.worlds.length >= 3 && a.worlds.every((x) => !x.here));
  assert(!("until" in a) && !("slot" in a));
  assert.equal(gameCode.rooms.size, 0);
  assert.equal(gameCode.statsOf(a.name).plain, 8);
  const name = a.name, second = a.worlds[1].name;
  const refusedVersion = await event(dial(first, name, "old-tab", WORLD_SIM + 1), "close");
  assert.deepEqual([refusedVersion.code, refusedVersion.reason], [4009, "new version"]);
  assert.equal(gameCode.rooms.size, 0);
  const change = await post(first, { name: second });
  assert.equal(change.name, second);
  assert.equal(change.worlds[0].here, 0);
  now += 60001;
  // A player holds one global rank, even when they play two skies. Ghosts remain daily.
  const submit = async (id, day, tap = 0) => {
    const r = await fetch(api + "/score", { method: "POST",
      body: JSON.stringify({ id, day, v: SIM, taps: [tap], score: 99999 }) });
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
  for (const [file, data] of archives) assert.equal(fs.readFileSync(file, "utf8"), data);
  const lookup = await fetch(api + "/board", {
    method: "POST", body: JSON.stringify({ id: first, day: dayOf(now), v: SIM }),
  });
  assert.deepEqual((await lookup.json()).moths, global, "reload shows rank before another score");
  assert.equal(restored.name, name);
  // A late arrival sees a snapshot and pending inputs. The first player keeps flying.
  const ws = dial(first, name);
  const start = await message(ws, "round");
  assert.deepEqual([start.seat, start.n, start.taps], [0, 8, [[0,0,"join"]]]);
  const room = game.rooms.get(name);
  now = room.t0 + 2800;
  ws.send(JSON.stringify({t:"tap",r:1,s:165,q:1}));
  await message(ws, "tap");
  await new Promise(r => setTimeout(r,150));
  await refused(first, second, "Already flying");
  const presence = message(ws, "presence");
  const late = dial(other, name);
  const joined = await message(late, "round");
  assert.equal(joined.seat, 1);
  assert.equal(joined.t0, start.t0);
  assert(joined.snapshot.stepN > 0 && joined.taps.some(([s]) => s === 165));
  assert.equal((await presence).kind, "join");
  assert.equal((await post(first, {name})).worlds[0].here, 2);
  ws.send(JSON.stringify({ t: "lock" }));
  ws.send(JSON.stringify({ t: "ping", c: 1 }));
  await message(ws, "pong");
  assert(!room.pin);
  const visible = await (await fetch(api + "/worlds")).json();
  assert.deepEqual(visible.worlds.map((w) => w.name), ["sky-001", "private"]);
  const gone = message(ws, "presence");
  late.close();
  assert.equal((await gone).kind, "leave");
  const next = dial(player(2), name);
  assert.equal((await message(next, "round")).seat, 1);
  next.close();
  await event(next, "close");
  const expired = event(ws, "close");
  now = room.t0 + 60000;
  assert.equal((await expired).reason, "idle", "no heartbeat or client death report needed");
  assert(!game.rooms.has(name));
  const live = await post(first, { name });
  assert(live.top.length > 0 && live.top[0].name === game.nameOf(first));
  assert.equal(live.worlds[0].here, 0);
  const againSocket = dial(first, second);
  assert.equal((await message(againSocket, "round")).seat, 0);
  againSocket.close();
  await event(againSocket, "close");
  // Only actual taps in an active life count. No unverified score or idle moth earns a slot.
  for (const taps of [[3, 2], [-1], [1.2], [72001], [0], [165, 72000], Array(6001).fill(0)])
    await post(other, { name, taps }, 400);
  // A player disconnects just after death while another is flying. The delayed
  // simulation still attributes the completed flight to its original owner.
  now += 60001;
  const leaving = dial(player(20), name);
  const run = await message(leaving, "round");
  const advance = (step) => { now = run.t0 + Math.ceil(step * 1000 / 60); };
  advance(165);
  leaving.send(JSON.stringify({ t: "tap", r: 1, s: 165 }));
  await message(leaving, "tap");
  advance(400);
  const companion = dial(player(21), name);
  await message(companion, "round");
  advance(571);
  const departure = message(companion, "presence");
  leaving.close();
  await departure;
  const replacement = dial(player(22), name);
  assert.equal((await message(replacement, "round")).seat, 0);
  advance(640);
  await new Promise(r => setTimeout(r, 250));
  const delayed = await post(player(20), {name});
  assert(delayed.rank && delayed.top[delayed.rank - 1].score === 2);
  assert.equal((await post(player(22), {name})).rank, 0);
  companion.close();
  replacement.close();
  await Promise.all([event(companion, "close"), event(replacement, "close")]);

  const empty = await post(other, { name: second, taps: [], score: 99999 });
  assert.deepEqual(empty.top, []);
  let last;
  for (let i = 0; i < 12; i++) {
    last = await post(player(i), { name: second, taps: [165], score: 99999 });
    assert.equal(last.top.length, Math.min(i + 1, 10));
  }
  assert.equal(last.rank, 0);
  assert.equal(new Set(last.top.map((x) => x.name)).size, 10);
  assert(last.top.every((x,i) => x.score > 0 && x.score < 99999 && (!i || x.score <= last.top[i-1].score)));
  const retry = await post(first, { name: second, taps: [165] });
  assert.equal(retry.rank, 1);
  assert.deepEqual(retry.top, last.top);
  assert.deepEqual((await post(first, { name })).top, delayed.top, "records are local to each World");
  assert.deepEqual(retry.moths, global, "World scores never change the solo board");
  const json = fs.readFileSync(levels, "utf8");
  assert(!json.includes(first) && !json.includes("obsolete") && !json.includes("until"));
  assert.equal(JSON.parse(json)[name].level, 32);
  server.close();
  const restarted = await boot();
  assert.deepEqual((await post(first,{ name: second })).top, last.top);
  await campaignChecks(restarted);
  await letterChecks();
  await accuracyChecks();
  now += 60001;
  for (let i = 0; i < 30; i++) await post(first);
  await post(first, {}, 429);
  console.log("ok: phrase presence, letter records, Morse rankings, campaign clears, drop-in Worlds, individual scores, top ten, persistence, joins, idle exits and replays");
}

setTimeout(() => { throw new Error("seat test timed out"); }, 30000);
main().then(() => process.exit(0), (err) => {
  Date.now = clock;
  console.error(err);
  process.exit(1);
});
