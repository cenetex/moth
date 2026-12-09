// Moth score server. No dependencies. Serves the game and a daily board.
// A score is never trusted: the client sends its taps, and the server re-plays
// the run with the game's own code to compute the score.
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const crypto = require("crypto");

const PORT = +process.env.PORT || 8080;
const DATA = process.env.MOTH_DATA || path.join(__dirname, "data");
const HTML = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
const GAME = new vm.Script(HTML.match(/<script>([\s\S]*?)<\/script>/)[1], {
  filename: "moth.js",
});
const MAX_STEPS = 60 * 60 * 20,
  MAX_TAPS = 6000,
  MAX_BODY = 64 * 1024,
  TOP = 20;

const REPLAY = new vm.Script(`(function (day, list) {
  DAY = day; daily = true; reset();
  let i = 0;
  for (let s = 0; s < ${MAX_STEPS} && w.p.state !== 'dead'; s++) {
    while (i < list.length && list[i] === s) { tap(); i++; }
    step();
  }
  return { dead: w.p.state === 'dead', score: w.p.score, lights: w.p.hops, used: i, sim: SIM };
})`);

function replay(day, taps) {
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
  const ctx = vm.createContext(box);
  GAME.runInContext(ctx, { timeout: 1000 });
  return REPLAY.runInContext(ctx, { timeout: 3000 })(day, taps);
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

function view(day, id) {
  const rows = Object.entries(load(day))
    .map(([k, v]) => ({ k, ...v }))
    .sort((a, b) => b.score - a.score || a.t - b.t);
  const rank = id ? rows.findIndex((r) => r.k === id) + 1 : 0;
  return {
    day,
    total: rows.length,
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

function submit(req, res) {
  const ip = req.headers["fly-client-ip"] || req.socket.remoteAddress || "";
  if (limited(ip)) return send(res, 429, { error: "slow down" });
  let raw = "",
    over = false;
  req.on("data", (c) => {
    raw += c;
    if (raw.length > MAX_BODY) {
      over = true;
      req.destroy();
    }
  });
  req.on("end", () => {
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
    if (!Array.isArray(taps) || !taps.length || taps.length > MAX_TAPS)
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
    if (m.v !== SIMV) return send(res, 409, { error: "version", sim: SIMV });
    let run;
    try {
      run = replay(day, taps);
    } catch (e) {
      return send(res, 500, { error: "replay failed" });
    }
    if (!run.dead) return send(res, 400, { error: "run not finished" });
    const b = load(day),
      old = b[id];
    if (run.score > 0 && (!old || run.score > old.score)) {
      b[id] = { score: run.score, lights: run.lights, t: Date.now(), taps };
      save(day);
    }
    send(res, 200, {
      score: run.score,
      lights: run.lights,
      name: nameOf(id),
      ...view(day, id),
    });
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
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
  if (req.method === "POST" && url.pathname === "/api/score")
    return submit(req, res);
  if (req.method === "GET" && url.pathname === "/healthz")
    return send(res, 200, "ok", "text/plain");
  send(res, 404, { error: "not found" });
});

if (require.main === module)
  server.listen(PORT, () => console.log("moth on :" + PORT));
module.exports = { server, replay, nameOf };
