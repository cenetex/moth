// Moth score server. No dependencies. Serves the game and a daily board.
// A score is never trusted: the client sends its taps, and the server re-plays
// the run with the game's own code to compute the score.
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const crypto = require("crypto");
const { Worker } = require("worker_threads");

const PORT = +process.env.PORT || 8080;
const DATA = process.env.MOTH_DATA || path.join(__dirname, "data");
const HTML = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
const GAME_CODE = HTML.match(/<script>([\s\S]*?)<\/script>/)[1];
const GAME = new vm.Script(GAME_CODE, {
  filename: "moth.js",
});
const MAX_STEPS = 60 * 60 * 20,
  MAX_TAPS = 6000,
  MAX_BODY = 64 * 1024,
  TOP = 20;

// Score the same fixed steps as a ghost. Skip sound, drawing effects and flight recording.
const SOLO_RUN = `(function (day, list) {
  DAY = day; daily = true; ghosting = true; reset();
  let i = 0;
  for (let s = 0; s < ${MAX_STEPS} && w.p.state !== 'dead'; s++) {
    while (i < list.length && list[i] === s) { act(); i++; }
    update(STEP);
    w.stepN++;
  }
  return { dead: w.p.state === 'dead', score: w.p.pot.score, lights: w.p.hops, used: i, sim: SIM };
})`;
const REPLAY = new vm.Script(SOLO_RUN);

// A world round played again from its taps, the way every screen played it. Its score is the
// pot: the score all the moths of the round shared.
const WORLD_RUN = `(function (name, n, taps, max) {
  WORLD = name; daily = false; ghosting = true;
  net.n = n; net.r = 1; net.me = 0;
  reset();
  taps = taps.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let i = 0;
  const gone = () => w.moths.every((m) => m.state === 'dead');
  // The stars the hole ate, by kind. A star's kind is read before each step, since eating it
  // clears its sign.
  const stats = { plain: 0, drift: 0, twin: 0, pulsar: 0, fade: 0, sign: 0, revive: 0 };
  const kinds = [];
  while (w.stepN < max && !gone()) {
    while (i < taps.length && taps[i][0] < w.stepN) i++;
    while (i < taps.length && taps[i][0] === w.stepN) {
      const m = w.moths[taps[i][1]];
      if (m && m.state !== 'dead') { w.p = m; act(); w.p = lead(); }
      i++;
    }
    // The horizon filters into a new array. Keep the original order and count,
    // since the step can also append new stars and break up a sign.
    const before = w.nodes, count = before.length;
    for (let j = 0; j < count; j++) {
      const n = before[j];
      kinds[j] = n.rev ? 'revive' : n.con ? 'sign' : n.type;
    }
    update(STEP);
    w.stepN++;
    for (let j = 0; j < count; j++) if (before[j].eaten) stats[kinds[j]]++;
  }
  return { done: gone(), pot: Math.max(...w.moths.map((m) => m.pot.peak)), hash: worldHash(), steps: w.stepN, sim: SIM, stats };
})`;
function gameBox() {
  const noop = () => {};
  const canvas = {
    getContext: () => ({}),
    addEventListener: noop,
    focus: noop,
    width: 0,
    height: 0,
  };
  const box = {
    document: { getElementById: () => canvas, querySelector: () => null },
    addEventListener: noop,
    requestAnimationFrame: noop,
    innerWidth: 400,
    innerHeight: 640,
    devicePixelRatio: 1,
  };
  box.window = box;
  return box;
}
function replay(day, taps) {
  const ctx = vm.createContext(gameBox());
  GAME.runInContext(ctx, { timeout: 1000 });
  return REPLAY.runInContext(ctx, { timeout: 3000 })(day, taps);
}
// A hosted single-player flight uses exactly the public World's slot zero and cocoon rules.
const HOSTED_RUN = `(function (name, taps) {
  WORLD = name; daily = false; ghosting = true; results.managed = true;
  net.n = 1; net.r = 1; reset(); changePlayer(0, "join");
  let i = 0;
  while (!mine().departed && w.stepN < ${MAX_STEPS}) {
    while (i < taps.length && taps[i] === w.stepN) {
      if (mine().state !== "play") return null;
      act(); i++;
    }
    update(STEP); w.stepN++;
  }
  return mine().departed && i === taps.length ? { score: mine().record } : null;
})`;
const WORLD_SCRIPT = new vm.Script(WORLD_RUN);
function worldReplay(name, n, taps, max) {
  const ctx = vm.createContext(gameBox());
  GAME.runInContext(ctx, { timeout: 1000 });
  return WORLD_SCRIPT.runInContext(ctx, { timeout: 60000 })(name, n, taps, max);
}
// A long round takes seconds to play again, so it is played off the main thread, one at a time.
let worker = null;
const asks = new Map();
let askN = 0;
function replayLater(kind, ...args) {
  if (!worker) {
    worker = new Worker(
      `const { parentPort, workerData } = require("worker_threads");
      const vm = require("vm");
      const GAME = new vm.Script(workerData.code, { filename: "moth.js" });
      const runs = { solo: new vm.Script(workerData.solo), world: new vm.Script(workerData.world), hosted: new vm.Script(workerData.hosted) };
      const box = eval("(" + workerData.box + ")");
      parentPort.on("message", (m) => {
        let out;
        try {
          const ctx = vm.createContext(box());
          GAME.runInContext(ctx, { timeout: 1000 });
          out = runs[m.kind].runInContext(ctx, { timeout: 60000 })(...m.args);
        } catch (e) {
          out = { error: String(e && e.message) };
        }
        parentPort.postMessage({ id: m.id, out });
      });`,
      { eval: true, workerData: { code: GAME_CODE, solo: SOLO_RUN, world: WORLD_RUN, hosted: HOSTED_RUN, box: gameBox.toString() } },
    );
    worker.unref();
    worker.on("message", ({ id, out }) => {
      const a = asks.get(id);
      asks.delete(id);
      if (a) a(out);
    });
    worker.on("error", () => {
      worker = null;
      for (const a of asks.values()) a({ error: "worker" });
      asks.clear();
    });
  }
  return new Promise((ok) => {
    const id = ++askN;
    asks.set(id, ok);
    worker.postMessage({ id, kind, args });
  });
}

const ADJ = [
  "Amber",
  "Ashen",
  "Bright",
  "Dusk",
  "Ember",
  "Faint",
  "Gilded",
  "Hollow",
  "Ivory",
  "Lunar",
  "Misty",
  "Night",
  "Pale",
  "Quiet",
  "Silver",
  "Velvet",
];
const NOUN = [
  "Moth",
  "Lantern",
  "Wing",
  "Flame",
  "Spark",
  "Wick",
  "Glow",
  "Drifter",
  "Ember",
  "Star",
  "Candle",
  "Flicker",
  "Beacon",
  "Shade",
  "Comet",
  "Firefly",
];
function nameOf(id) {
  const h = crypto
    .createHash("sha256")
    .update("moth-name:" + id)
    .digest();
  return `${ADJ[h[0] % ADJ.length]} ${NOUN[h[1] % NOUN.length]} ${100 + (h.readUInt16BE(2) % 900)}`;
}

const dayOk = (day) => {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const t = Date.parse(day + "T00:00:00Z");
  return (
    Number.isFinite(t) && Math.abs(Date.now() - t - 12 * 3600e3) <= 36 * 3600e3
  );
};
const fileOf = (day) => path.join(DATA, `${day}.v${SIMV}.json`);
const boards = new Map();
function load(day) {
  if (!boards.has(day)) {
    let b = {};
    try {
      b = JSON.parse(fs.readFileSync(fileOf(day), "utf8"));
    } catch (e) {}
    boards.set(day, b);
    if (boards.size > 8) boards.delete(boards.keys().next().value);
  }
  return boards.get(day);
}
function save(day) {
  fs.mkdirSync(DATA, { recursive: true });
  const tmp = fileOf(day) + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(boards.get(day)));
  fs.renameSync(tmp, fileOf(day));
}
// The game's simulation version. Boards are kept per version, because taps
// recorded under one set of rules do not re-play under another.
const SIMV = replay(new Date().toISOString().slice(0, 10), [0]).sim;

// Keep one verified personal record per player across daily skies under the same rules.
// Daily taps stay separate so ghosts always fly on the sky that produced them.
const recordsFile = path.join(DATA, "moths.v" + SIMV + ".json");
const records = fs.existsSync(recordsFile) ? JSON.parse(fs.readFileSync(recordsFile, "utf8")) : {};
const recordKey = (id) => crypto.createHash("sha256").update("moth-record:" + id).digest("hex");
let leaders;
function recordFlight(id, score) {
  const key = recordKey(id);
  if (score <= (records[key]?.score || 0)) return;
  records[key] = { name: nameOf(id), score, t: Date.now() };
  leaders = null;
  fs.writeFileSync(recordsFile + ".tmp", JSON.stringify(records));
  fs.renameSync(recordsFile + ".tmp", recordsFile);
}
function globalMoths(id) {
  if (!leaders) {
    const keys = Object.keys(records).sort((a, b) => records[b].score - records[a].score || records[a].t - records[b].t);
    const top = keys.slice(0, 4).map((k) => ({ name: records[k].name, score: records[k].score }));
    leaders = { top, ranks: new Map(keys.map((k, i) => [k, i + 1])) };
  }
  const key = id && recordKey(id);
  return { top: leaders.top, total: leaders.ranks.size, rank: leaders.ranks.get(key) || 0, best: records[key]?.score || 0 };
}
function view(day, id) {
  const rows = Object.entries(load(day))
    .map(([k, v]) => ({ k, ...v }))
    .sort((a, b) => b.score - a.score || a.t - b.t);
  const rank = id ? rows.findIndex((r) => r.k === id) + 1 : 0;
  return {
    day,
    total: rows.length,
    moths: globalMoths(id),
    rank,
    top: rows
      .slice(0, TOP)
      .map((r) => ({ name: nameOf(r.k), score: r.score, lights: r.lights })),
    ghosts: rows
      .filter((r) => Array.isArray(r.taps))
      .slice(0, 3)
      .map((r) => ({ name: nameOf(r.k), score: r.score, taps: r.taps })),
  };
}

// Each world's level: the best pot a round in it has ever made. Kept across versions, since it
// only ever goes up and is only a number. Beside it, how many stars of each kind its hole has eaten.
const LEVELS = path.join(DATA, "worlds.json");
let levels = {};
try {
  levels = JSON.parse(fs.readFileSync(LEVELS, "utf8")) || {};
} catch (e) {}
const levelOf = (name) => (levels[name] && levels[name].level) || 0;
const KINDS = ["plain", "drift", "twin", "pulsar", "fade", "sign", "revive"];
function statsOf(name) {
  const s = (levels[name] && levels[name].stats) || {};
  return Object.fromEntries(KINDS.map((k) => [k, s[k] || 0]));
}
function saveLevels() {
  const names = Object.keys(levels).filter((name) => !ranked(name));
  if (names.length > 5000)
    for (const k of names.sort((a, b) => levels[a].level - levels[b].level).slice(0, names.length - 5000)) delete levels[k];
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(LEVELS + ".tmp", JSON.stringify(levels));
  fs.renameSync(LEVELS + ".tmp", LEVELS);
}
// Public skies persist their own ten best moths. Live membership only exists on sockets.
// Old reservations have no authority. Keep historical levels, statistics and private rooms.
const ranked = (name) => levels[name]?.public === true;
for (const row of Object.values(levels)) {
  if (!Array.isArray(row.seats)) continue;
  row.public = true;
  delete row.seats;
}
function publicSkies() {
  const names = Object.keys(levels).filter(ranked).sort();
  // Always offer a choice, including a quiet sky when every existing one is busy.
  let vacant = names.some((name) => !rooms.get(name)?.peers.size);
  for (let i = 1; (names.length < 3 || !vacant) && names.length < MAX_ROOMS; i++) {
    const name = "sky-" + String(i).padStart(3, "0");
    if (levels[name] || rooms.has(name)) continue;
    levels[name] = { public: true, level: 0 };
    names.push(name);
    vacant = true;
  }
  return names.sort().map((name) => ({ name, here: rooms.get(name)?.peers.size || 0 }));
}
function standings(name, id) {
  const worlds = publicSkies();
  if (!name) name = worlds.filter((x) => x.here < SEATS).sort((a, b) => b.here - a.here)[0]?.name || worlds[0].name;
  const scores = levels[name].scores || [], key = recordKey(id);
  return { name, worlds, capacity: SEATS, level: levelOf(name), moths: globalMoths(id),
    rank: scores.findIndex((r) => r.key === key) + 1,
    top: scores.map(({ name, score }) => ({ name, score })) };
}
function sendStandings(peer) {
  if (peer.sky) peer.send({ t: "standings", ...standings(peer.sky, peer.id) });
}
function worldBest(name, id, score) {
  if (!(score > 0)) return;
  const row = levels[name], scores = row.scores || [], key = recordKey(id);
  if (scores.some((r) => r.key === key && r.score >= score)) return;
  const next = scores.filter((r) => r.key !== key);
  next.push({ key, name: nameOf(id), score });
  next.sort((a, b) => b.score - a.score);
  if (next.findIndex((r) => r.key === key) >= 10) return;
  row.scores = next.slice(0, 10);
  row.level = Math.max(score, row.level || 0);
  saveLevels();
  for (const peer of rooms.get(name)?.peers || []) sendStandings(peer);
}

// A round over: the server plays it again from its own taps, never a number a screen sends.
function scoreRound(name, n, taps, steps) {
  if (!n) return Promise.resolve(null);
  return replayLater("world", name, n, taps, steps).then((run) => {
    if (!run || run.error || run.sim !== SIMV) return null;
    const stats = statsOf(name);
    for (const k of KINDS) stats[k] += run.stats[k] || 0;
    levels[name] = { ...levels[name], level: Math.max(run.pot, levelOf(name)), t: Date.now(), stats };
    saveLevels();
    const room = rooms.get(name);
    if (room) {
      cast(room, { t: "lv", n: levelOf(name) });
      for (const peer of room.peers) sendStandings(peer);
    }
    return run;
  });
}

const hits = new Map();
function limited(ip) {
  const now = Date.now(),
    h = (hits.get(ip) || []).filter((t) => now - t < 60e3);
  h.push(now);
  hits.set(ip, h);
  if (hits.size > 5000) hits.clear();
  return h.length > 30;
}

function send(res, code, body, type = "application/json") {
  res.writeHead(code, {
    "content-type": type,
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type",
  });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

// Safari only plays a song it can ask for in parts.
function sendSong(req, res, n) {
  const file = path.join(__dirname, "songs", n + ".m4a"),
    size = fs.statSync(file).size,
    m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ""),
    part = m && (m[1] || m[2]);
  let a = 0,
    b = size - 1;
  if (part) {
    if (m[1]) {
      a = +m[1];
      if (m[2]) b = Math.min(b, +m[2]);
    } else a = Math.max(0, size - +m[2]);
    if (a > b) {
      res.writeHead(416, { "content-range": `bytes */${size}` });
      return res.end();
    }
  }
  const head = {
    "content-type": "audio/mp4",
    "content-length": b - a + 1,
    "accept-ranges": "bytes",
    "cache-control": "public, max-age=86400",
    "access-control-allow-origin": "*",
  };
  if (part) head["content-range"] = `bytes ${a}-${b}/${size}`;
  res.writeHead(part ? 206 : 200, head);
  const s = fs.createReadStream(file, { start: a, end: b });
  s.on("error", () => res.destroy());
  res.on("close", () => s.destroy());
  s.pipe(res);
}

function submit(req, res, route) {
  const forSeat = route === "/api/seat";
  const ip = req.headers["fly-client-ip"] || req.socket.remoteAddress || "";
  if (limited(route + ":" + ip)) return send(res, 429, { error: "slow down" });
  let raw = "",
    over = false;
  req.on("data", (c) => {
    raw += c;
    if (raw.length > MAX_BODY) {
      over = true;
      req.destroy();
    }
  });
  req.on("end", async () => {
    if (over) return;
    let m;
    try {
      m = JSON.parse(raw);
    } catch (e) {
      return send(res, 400, { error: "bad json" });
    }
    const { day, id, taps } = m || {};
    if (!dayOk(day)) return send(res, 400, { error: "bad day" });
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(id))
      return send(res, 400, { error: "bad id" });
    if (m.v !== SIMV) return send(res, 409, { error: "version", sim: SIMV });
    if (route === "/api/board") return send(res, 200, view(day, id));
    if (forSeat) {
      if (m.worldSim !== 1) return send(res, 409, { error: "version", worldSim: 1 });
      publicSkies();
      if (m.name !== undefined && (typeof m.name !== "string" || !ranked(m.name)))
        return send(res, 400, { error: "unknown world" });
      if (taps === undefined) return send(res, 200, standings(m.name, id));
      if (!m.name) return send(res, 400, { error: "missing world" });
    }
    if (!Array.isArray(taps) || (!forSeat && !taps.length) || taps.length > MAX_TAPS)
      return send(res, 400, { error: "bad taps" });
    for (let i = 0; i < taps.length; i++) {
      if (
        !Number.isInteger(taps[i]) ||
        taps[i] < 0 ||
        taps[i] > MAX_STEPS ||
        (i && taps[i] < taps[i - 1])
      )
        return send(res, 400, { error: "bad taps" });
    }
    // Hosted games can only enter the board through a verified solo replay.
    if (forSeat) {
      if (asks.size >= 8) return send(res, 503, { error: "busy" });
      const result = await replayLater("hosted", m.name, taps);
      if (!result || result.error) return send(res, 400, { error: "invalid flight" });
      worldBest(m.name, id, result.score);
      return send(res, 200, standings(m.name, id));
    }
    if (asks.size >= 8) return send(res, 503, { error: "busy" });
    const run = await replayLater("solo", day, taps);
    if (!run || run.error) return send(res, 500, { error: "replay failed" });
    if (!run.dead) return send(res, 400, { error: "run not finished" });
    const b = load(day),
      old = b[id];
    if (run.score > 0 && (!old || run.score > old.score)) {
      b[id] = { score: run.score, lights: run.lights, t: Date.now(), taps };
      save(day);
    }
    recordFlight(id, run.score);
    send(res, 200, {
      score: run.score,
      lights: run.lights,
      name: nameOf(id),
      ...view(day, id),
    });
  });
}

// ---- Blazium lobby admit (remove when api.blazium.online lets the play frame in itself) ----
// Blazium's lobby API only answers blazium.games, not the game's play frame. So the frame asks here,
// with the player's own short "lobby" token, and gets back only the ticket. The token is checked to be
// a lobby token for Moth, passed on once, and never logged, kept or sent back.
const bzApi = () => process.env.BLAZIUM_API || "https://api.blazium.online/api/v1",
  BZ_GAME = process.env.BLAZIUM_GAME_UID || "8e4a77a7-0bad-4fef-934c-633a855d296d",
  BZ_LOBBY = /^[A-Za-z0-9_-]{1,64}$/;
function bzClaims(auth) {
  const m = /^Bearer ([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(auth || "");
  if (!m || auth.length > 4096) return null;
  try {
    const c = JSON.parse(Buffer.from(m[2], "base64url").toString("utf8"));
    if (c.aud !== "blazium.games/scoped/lobby" || c.game_uid !== BZ_GAME) return null;
    if (typeof c.exp !== "number" || c.exp * 1000 < Date.now()) return null;
    return c;
  } catch (e) {
    return null;
  }
}
function bzAdmit(req, res) {
  const ip = req.headers["fly-client-ip"] || req.socket.remoteAddress || "";
  if (limited("bz:" + ip)) return send(res, 429, { error: "slow down" });
  const auth = req.headers.authorization || "";
  if (!bzClaims(auth)) return send(res, 401, { error: "not a Moth lobby token" });
  let raw = "";
  req.on("data", (c) => {
    raw += c;
    if (raw.length > 1024) req.destroy();
  });
  req.on("end", async () => {
    let m;
    try {
      m = JSON.parse(raw || "{}");
    } catch (e) {
      return send(res, 400, { error: "bad json" });
    }
    const lobby = typeof m.lobby_id === "string" ? m.lobby_id : "";
    if (lobby && !BZ_LOBBY.test(lobby)) return send(res, 400, { error: "bad lobby" });
    const create = m.op === "create",
      body = create ? { game_uid: BZ_GAME, lobby_type: "relay" } : { game_uid: BZ_GAME, ...(lobby ? { lobby_id: lobby } : {}) },
      url = bzApi() + (create ? "/private/lobbies" : "/private/lobbies/" + BZ_GAME + "/join");
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { authorization: auth, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8000),
      });
      const b = await r.json().catch(() => null),
        d = (b && typeof b.data === "object" && b.data) || b || {};
      if (!r.ok || typeof d.ticket !== "string")
        return send(res, r.ok ? 502 : r.status, { error: String((b && b.error && b.error.message) || "admit refused").slice(0, 120) });
      send(res, 200, { ticket: d.ticket });
    } catch (e) {
      send(res, 502, { error: "blazium unreachable" });
    }
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (req.method === "OPTIONS" && url.pathname === "/api/blazium/admit") {
    res.writeHead(204, {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type, authorization",
      "access-control-allow-methods": "POST",
    });
    return res.end();
  }
  if (req.method === "OPTIONS") return send(res, 204, "");
  if (req.method === "GET" && url.pathname === "/") {
    return send(
      res,
      200,
      HTML.replace(
        'name="moth:api" content=""',
        'name="moth:api" content="/api"',
      ),
      "text/html; charset=utf-8",
    );
  }
  const song = /^\/songs\/([1-5])\.m4a$/.exec(url.pathname);
  if (req.method === "GET" && song) return sendSong(req, res, song[1]);
  if (req.method === "GET" && url.pathname === "/api/board") {
    const day = url.searchParams.get("day");
    if (!dayOk(day)) return send(res, 400, { error: "bad day" });
    if (+url.searchParams.get("v") !== SIMV)
      return send(res, 200, {
        day,
        total: 0,
        rank: 0,
        top: [],
        ghosts: [],
        stale: true,
      });
    return send(res, 200, view(day));
  }
  if (req.method === "POST" && ["/api/board", "/api/seat", "/api/score"].includes(url.pathname))
    return submit(req, res, url.pathname);
  // The worlds with moths in them now, busiest first, then the rest by level, for a player with
  // no address bar. A lock shows; its PIN never does.
  if (req.method === "GET" && url.pathname === "/api/worlds") {
    const names = [...new Set([...rooms.keys(), ...Object.keys(levels)])];
    return send(res, 200, {
      worlds: names
        .filter((name) => !ranked(name))
        .map((name) => {
          const r = rooms.get(name);
          return { name, here: r ? r.peers.size : 0, run: !!r && r.state !== "open", level: levelOf(name), locked: !!(r && r.pin), stats: statsOf(name) };
        })
        .sort((a, b) => b.here - a.here || b.level - a.level || (a.name < b.name ? -1 : 1))
        .slice(0, 48),
      seats: SEATS,
    });
  }
  if (req.method === "POST" && url.pathname === "/api/blazium/admit") return bzAdmit(req, res);
  if (req.method === "GET" && url.pathname === "/healthz")
    return send(res, 200, "ok", "text/plain");
  send(res, 404, { error: "not found" });
});


// ---- worlds: a shared sky per name, over a WebSocket ----
// The server keeps the clock and the taps of each round, and sends every tap to every moth.
// It does not play the rules: each screen does, from the same seed and the same taps.
const STEP_MS = 1000 / 60,
  WINDOW = 30, // a tap may be this many steps late; older ones are moved up to it
  COUNT_MS = +process.env.MOTH_COUNT_MS || 3000,
  SEATS = 8,
  ROUND_MS = 30 * 60e3,
  MAX_ROOMS = 1000,
  MAX_LIVE_SKIES = 48, // Active public skies each run a game VM on the 256 MiB machine.
  MAX_PER_IP = 8;
const rooms = new Map(),
  perIp = new Map();

// A WebSocket with text messages only, no extensions. Frames from the browser are masked.
class Peer {
  constructor(sock) {
    this.sock = sock;
    this.buf = Buffer.alloc(0);
    this.open = true;
    this.tokens = 80;
    this.at = Date.now();
    sock.setNoDelay(true);
    sock.on("data", (d) => this.data(d));
    sock.on("close", () => this.end());
    sock.on("error", () => sock.destroy());
  }
  data(d) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    if (this.buf.length > 8192) return this.kill();
    for (;;) {
      const b = this.buf;
      if (b.length < 2) return;
      const fin = b[0] & 0x80,
        op = b[0] & 15;
      let len = b[1] & 127,
        off = 2;
      if (!(b[1] & 0x80) || len === 127) return this.kill();
      if (len === 126) {
        if (b.length < 4) return;
        len = b.readUInt16BE(2);
        off = 4;
      }
      if (len > 1024) return this.kill();
      if (b.length < off + 4 + len) return;
      const body = Buffer.alloc(len);
      for (let i = 0; i < len; i++) body[i] = b[off + 4 + i] ^ b[off + (i & 3)];
      this.buf = b.subarray(off + 4 + len);
      if (!fin) return this.kill();
      if (op === 1) {
        // About 40 messages a second, with some to spare.
        const now = Date.now();
        this.tokens = Math.min(80, this.tokens + ((now - this.at) * 40) / 1000);
        this.at = now;
        if (--this.tokens < 0) return this.kill();
        let m;
        try {
          m = JSON.parse(body.toString("utf8"));
        } catch (e) {
          return this.kill();
        }
        if (m && typeof m === "object" && this.onMsg) this.onMsg(m);
      } else if (op === 8) return this.kill();
      else if (op === 9) this.frame(0x8a, body);
      else if (op !== 10) return this.kill();
    }
  }
  frame(h, p) {
    if (!this.open) return;
    const n = p.length,
      head = Buffer.alloc(n < 126 ? 2 : n < 65536 ? 4 : 10);
    head[0] = h;
    if (n < 126) head[1] = n;
    else if (n < 65536) {
      head[1] = 126;
      head.writeUInt16BE(n, 2);
    } else {
      head[1] = 127;
      head.writeBigUInt64BE(BigInt(n), 2);
    }
    this.sock.write(Buffer.concat([head, p]));
  }
  send(o) {
    this.frame(0x81, Buffer.from(JSON.stringify(o)));
  }
  finish(reason) {
    if (!this.open) return;
    const p = Buffer.from("\0\0" + reason);
    p.writeUInt16BE(4000);
    this.frame(0x88, p);
    this.sock.end();
    this.end();
  }
  kill() {
    if (this.open) this.frame(0x88, Buffer.alloc(0));
    this.sock.destroy();
    this.end();
  }
  end() {
    if (!this.open) return;
    this.open = false;
    if (this.onEnd) this.onEnd();
  }
}

const stepNow = (room) => Math.floor((Date.now() - room.t0) / STEP_MS);
function roundMsg(room, peer) {
  return {
    t: "round",
    r: room.r,
    t0: room.t0,
    n: room.seats.length,
    seat: room.seats.indexOf(peer.tab),
    names: room.seats.map((t) => room.names.get(t) || ""),
    taps: room.taps,
  };
}
function sendRound(room) {
  for (const p of room.peers) p.send(roundMsg(room, p));
}
function cast(room, o) {
  const s = JSON.stringify(o);
  for (const p of room.peers) p.frame(0x81, Buffer.from(s));
}
function endRound(room) {
  if (room.state === "open") return;
  clearTimeout(room.timer);
  clearTimeout(room.late);
  room.late = 0;
  const hashes = [...room.done.values()];
  room.state = "open";
  room.scored = scoreRound(room.name, room.seats.length, room.taps.slice(), Math.min(MAX_STEPS * 2, stepNow(room) + 600));
  cast(room, {
    t: "end",
    r: room.r,
    agree: hashes.length > 0 && hashes.every((h) => h === hashes[0]),
    hashes: hashes.length,
  });
}
// The round ends once every seated moth still here has said how it ended, or soon after more
// than half of them have.
function checkEnd(room) {
  if (room.state === "open" || Date.now() < room.t0) return;
  const here = new Set([...room.peers].map((p) => p.tab));
  const seated = room.seats.filter((t) => here.has(t)),
    done = seated.filter((t) => room.done.has(t)).length;
  if (done === seated.length) return endRound(room);
  if (done * 2 > seated.length && !room.late) room.late = setTimeout(() => endRound(room), 8000);
}
function startRound(room) {
  room.state = "count";
  room.r++;
  room.t0 = Date.now() + COUNT_MS;
  room.seats = [];
  room.taps = [];
  room.done = new Map();
  clearTimeout(room.late);
  room.late = 0;
  for (const p of room.peers)
    if (room.seats.length < SEATS && !room.seats.includes(p.tab)) room.seats.push(p.tab);
  sendRound(room);
  clearTimeout(room.timer);
  room.timer = setTimeout(() => {
    room.state = "run";
    room.timer = setTimeout(() => endRound(room), ROUND_MS);
  }, COUNT_MS);
}
function onWorldMsg(room, peer, m) {
  if (m.t === "ping" && typeof m.c === "number") return peer.send({ t: "pong", c: m.c, s: Date.now() });
  if (m.t === "go" && room.state === "open") return startRound(room);
  if (m.t === "tap" && room.state !== "open" && m.r === room.r && Number.isInteger(m.s)) {
    const i = room.seats.indexOf(peer.tab);
    if (i < 0 || room.taps.length > 100000) return;
    const now = stepNow(room);
    // A tap too far in the past or the future is moved to the nearest step it may have.
    const s = Math.max(0, now - WINDOW, Math.min(m.s, now + 2));
    room.taps.push([s, i]);
    return cast(room, { t: "tap", r: room.r, s, i, q: Number.isInteger(m.q) ? m.q : 0 });
  }
  // A Blazium player names its moth with its Blazium name, once it is in the lobby.
  if (m.t === "name" && typeof m.n === "string") {
    const n = m.n.replace(/[^\p{L}\p{N} ._-]/gu, "").trim().slice(0, 24);
    if (!n || room.names.size >= 64) return;
    room.names.set(peer.tab, n);
    return cast(room, { t: "names", r: room.r, names: room.seats.map((t) => room.names.get(t) || "") });
  }
  // Any moth here may lock the world. It gets a PIN to share; only it may unlock. The lock goes
  // when that moth leaves.
  if (m.t === "lock" && !room.pin) {
    room.pin = String(crypto.randomInt(10000)).padStart(4, "0");
    room.locker = peer.tab;
    peer.send({ t: "pin", pin: room.pin });
    return cast(room, { t: "lock", on: true });
  }
  if (m.t === "unlock" && room.pin && room.locker === peer.tab) {
    room.pin = "";
    room.locker = "";
    return cast(room, { t: "lock", on: false });
  }
  if (m.t === "done" && m.r === room.r && room.state !== "open" && typeof m.h === "string" && room.seats.includes(peer.tab)) {
    room.done.set(peer.tab, m.h.slice(0, 16));
    return checkEnd(room);
  }
}
// A public World runs once on the server, just behind the last legal late tap.
// That lets it confirm individual scores and release even a frozen tab on the
// same game step as a live client. No idle timeout or client-reported score.
const liveIds = new Set();
let liveSkies = 0;
const SKY = new vm.Script(`(function (name, count) {
  WORLD = name; daily = false; ghosting = true; results.managed = true;
  net.n = count; net.r = 1; reset();
  const owners = [];
  return {
    input(s, i, kind, owner) {
      if (!kind) return addIn(s, i);
      addChange(s, i, kind);
      // This third field exists only on the server. Keep the owner until the
      // matching leave step, even after the socket and slot have been reused.
      net.changes.get(s).at(-1).push(owner);
    },
    step() { return w.stepN; },
    advance(to) {
      const completed = [];
      while (w.stepN < to) {
        const changes = net.changes.get(w.stepN);
        if (changes) for (const [i, kind, owner] of changes) owners[i] = owner;
        netStep(true);
        for (let i = 0; i < count; i++) {
          const owner = owners[i], score = w.moths[i].record;
          if (owner && score > owner.best) {
            owner.best = score;
            completed.push([owner.id, score]);
          }
        }
      }
      // Discard visual-only state in this headless sky.
      pops.length = picks.length = 0;
      for (const m of w.moths) m.taps.length = m.log.length = 0;
      return { moths: w.moths, completed };
    },
    snapshot: skySnapshot
  };
})`);
function createSky(name) {
  const context = vm.createContext(gameBox());
  GAME.runInContext(context, { timeout: 1000 });
  const room = { name, peers: new Set(), names: Array(SEATS).fill(""), last: Array(SEATS).fill(-1), t0: Date.now(), taps: [],
    sim: SKY.runInContext(context)(name, SEATS) };
  rooms.set(name, room);
  liveSkies++;
  room.timer = setInterval(() => advanceSky(room), 100);
  return room;
}
function advanceSky(room, final = false) {
  const to = stepNow(room) - (final ? 0 : WINDOW);
  if (to <= room.sim.step()) return;
  const { moths, completed } = room.sim.advance(Math.min(to, room.sim.step() + 600));
  for (const [id, score] of completed) worldBest(room.name, id, score);
  room.taps = room.taps.filter(([s]) => s >= room.sim.step());
  for (const p of room.peers) {
    if (room.sim.step() <= p.joinStep) continue;
    const m = moths[p.slot];
    if (m.departed && !final) p.finish("idle");
  }
}
function joinSky(room, name, id, ip, sock, head) {
  room ||= createSky(name);
  const peer = new Peer(sock);
  const i = room.names.indexOf("");
  Object.assign(peer, { id, sky: name, slot: i,
    joinStep: Math.max(room.last[i] + 1, room.sim.step(), stepNow(room)) });
  const presence = (kind, s) => {
    room.last[i] = s;
    room.sim.input(s, i, kind, kind === "join" ? { id, best: 0 } : null);
    room.taps.push([s, i, kind]);
    cast(room, { t: "presence", r: 1, s, i, kind, names: room.names });
  };
  room.names[i] = nameOf(id);
  presence("join", peer.joinStep);
  liveIds.add(id);
  perIp.set(ip, (perIp.get(ip) || 0) + 1);
  room.peers.add(peer);
  peer.onMsg = (m) => {
    if (m.t === "ping" && Number.isFinite(m.c)) return peer.send({ t: "pong", c: m.c, s: Date.now() });
    if (m.t !== "tap" || m.r !== 1 || !Number.isInteger(m.s)) return;
    const now = stepNow(room);
    const s = Math.max(room.sim.step(), peer.joinStep, now - WINDOW, Math.min(m.s, now));
    room.sim.input(s, i);
    room.taps.push([s, i]);
    cast(room, { t: "tap", r: 1, s, i, q: Number.isInteger(m.q) ? m.q : 0 });
  };
  peer.onEnd = () => {
    if (room.peers.size === 1) advanceSky(room, true);
    liveIds.delete(id);
    if (perIp.get(ip) === 1) perIp.delete(ip);
    else perIp.set(ip, perIp.get(ip) - 1);
    room.peers.delete(peer);
    room.names[i] = "";
    if (!room.peers.size) {
      clearInterval(room.timer);
      liveSkies--;
      rooms.delete(name);
      return;
    }
    presence("leave", Math.max(peer.joinStep + 1, room.sim.step(), stepNow(room)));
    cast(room, { t: "here", n: room.peers.size });
  };
  peer.send({ t: "round", r: 1, sky: true, n: SEATS, seat: i, names: room.names, t0: room.t0,
    now: Date.now(), joinStep: peer.joinStep, snapshot: room.sim.snapshot(), taps: room.taps });
  cast(room, { t: "here", n: room.peers.size });
  sendStandings(peer);
  if (head && head.length) peer.data(head);
}
function joinWorld(req, sock, head) {
  const url = new URL(req.url, "http://x"),
    name = url.searchParams.get("name") || "",
    id = url.searchParams.get("id") || "",
    key = req.headers["sec-websocket-key"],
    ip = req.headers["fly-client-ip"] || req.socket.remoteAddress || "";
  let tab = url.searchParams.get("tab") || "";
  if (url.pathname !== "/api/world" || typeof key !== "string" || !/websocket/i.test(req.headers.upgrade || "")) {
    sock.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    return;
  }
  const accept = crypto
    .createHash("sha1")
    .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
    .digest("base64");
  sock.write(
    "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  // A refusal opens the socket, then closes it with a code and the reason, so the page can say why.
  const refuse = (code, why) => {
    const p = Buffer.concat([Buffer.alloc(2), Buffer.from(why)]);
    p.writeUInt16BE(code, 0);
    sock.end(Buffer.concat([Buffer.from([0x88, p.length]), p]));
  };
  if (+url.searchParams.get("v") !== SIMV) return refuse(4009, "new version");
  if (!/^[a-z0-9-]{1,24}$/.test(name) || !/^[A-Za-z0-9_-]{6,40}$/.test(tab)) return refuse(4000, "bad name");
  if ((perIp.get(ip) || 0) >= MAX_PER_IP) return refuse(4029, "slow down");
  if (!rooms.has(name) && rooms.size >= MAX_ROOMS) return refuse(4013, "too many worlds");
  let room = rooms.get(name);
  if (ranked(name)) {
    if (url.searchParams.get("worldSim") !== "1") return refuse(4009, "new version");
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(id)) return refuse(4000, "bad id");
    if (!room && liveSkies >= MAX_LIVE_SKIES) return refuse(4013, "Try a busy World");
    if (liveIds.has(id)) return refuse(4000, "Already flying");
    if (room?.peers.size >= SEATS) return refuse(4000, "World full");
    return joinSky(room, name, id, ip, sock, head);
  }
  if (name.startsWith("sky-") && !levels[name]) return refuse(4000, "reserved world");
  // A locked world lets in only those with its PIN.
  if (room && room.pin) {
    const pin = url.searchParams.get("pin") || "",
      why = limited("pin:" + ip) ? "slow down" : pin === room.pin ? "" : pin ? "wrong pin" : "locked";
    if (why) return refuse(why === "slow down" ? 4029 : 4003, why);
  }
  if (!room) {
    room = { name, peers: new Set(), state: "open", r: 0, t0: 0, seats: [], taps: [], done: new Map(), names: new Map(), pin: "", locker: "" };
    rooms.set(name, room);
  }
  perIp.set(ip, (perIp.get(ip) || 0) + 1);
  const peer = new Peer(sock);
  peer.tab = tab;
  // A moth's name comes from its player id, the same name the board shows, so no one picks another's.
  if (/^[A-Za-z0-9_-]{16,64}$/.test(id) && room.names.size < 64) room.names.set(tab, nameOf(id));
  room.peers.add(peer);
  peer.onMsg = (m) => onWorldMsg(room, peer, m);
  peer.onEnd = () => {
    perIp.set(ip, perIp.get(ip) - 1);
    if (!perIp.get(ip)) perIp.delete(ip);
    room.peers.delete(peer);
    cast(room, { t: "here", n: room.peers.size });
    if (!room.peers.size) {
      clearTimeout(room.timer);
      clearTimeout(room.late);
      rooms.delete(name);
      return;
    }
    if (room.pin && room.locker === tab && ![...room.peers].some((p) => p.tab === tab)) {
      room.pin = "";
      room.locker = "";
      cast(room, { t: "lock", on: false });
    }
    checkEnd(room);
  };
  // Arriving in a countdown takes a seat. Arriving in a round, you watch it, or get your seat back.
  if (room.state === "count" && room.seats.length < SEATS && !room.seats.includes(tab)) {
    room.seats.push(tab);
    sendRound(room);
  } else if (room.state !== "open") peer.send(roundMsg(room, peer));
  else peer.send({ t: "open", r: room.r });
  cast(room, { t: "here", n: room.peers.size });
  peer.send({ t: "lv", n: levelOf(name) });
  sendStandings(peer);
  peer.send(room.pin && room.locker === tab ? { t: "pin", pin: room.pin } : { t: "lock", on: !!room.pin });
  if (head && head.length) peer.data(head);
}
server.on("upgrade", joinWorld);

if (require.main === module)
  server.listen(PORT, () => console.log("moth on :" + PORT));
module.exports = { server, replay, nameOf, rooms, worldReplay, levelOf, statsOf };
