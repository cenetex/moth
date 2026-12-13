// Run against a temporary volume. Nothing here touches a player's scores.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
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
function dial(id, name, tab = "test-tab", worldSim = WORLD_SIM) {
  const q = new URLSearchParams({ id, name, tab, v: SIM, worldSim });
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
  fs.writeFileSync(levels, JSON.stringify({ "sky-001": { level: 999 }, private: { level: 101 },
    "sky-002": { level: 32, seats: [{key:"obsolete", until: now + dayMs}], stats: { plain: 8 } } }));
  const gameCode = await boot();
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
  await boot();
  assert.deepEqual((await post(first,{ name: second })).top, last.top);
  now += 60001;
  for (let i = 0; i < 30; i++) await post(first);
  await post(first, {}, 429);
  console.log("ok: drop-in Worlds, individual scores, top ten, persistence, joins, idle exits and replays");
}

setTimeout(() => { throw new Error("seat test timed out"); }, 30000);
main().then(() => process.exit(0), (err) => {
  Date.now = clock;
  console.error(err);
  process.exit(1);
});
