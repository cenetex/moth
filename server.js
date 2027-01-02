// Serve Moth, run live Worlds and verify submitted flights against the game's own rules.
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const crypto = require("crypto");
const { gzipSync } = require("node:zlib");
const { Worker } = require("node:worker_threads");
const { HTML, SIM, WORLD_SIM, SEATS, MAX_STEPS, TAP_UNIT, HOLD_STEPS, gameContext, replay, worldReplay } = require("./replay");

const PORT = +process.env.PORT || 8080;
const DATA = process.env.MOTH_DATA || path.join(__dirname, "data");
const MAX_TAPS = 6000,
  MAX_BODY = 64 * 1024,
  TOP = 20;

// A long round takes seconds to play again, so it is played off the main thread, one at a time.
let worker = null;
const asks = new Map();
let askN = 0;
function replayLater(kind, ...args) {
  if (!worker) {
    worker = new Worker(require.resolve("./replay"), { workerData: { html: HTML } });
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
const fileOf = (day) => path.join(DATA, `${day}.v${SIM}.json`);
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
function saveJSON(file, value) {
  fs.mkdirSync(DATA, { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, file);
}

// Keep one verified personal record per player across daily skies under the same rules.
// Daily taps stay separate so ghosts always fly on the sky that produced them.
const recordsFile = path.join(DATA, "moths.v" + SIM + ".json");
const records = fs.existsSync(recordsFile) ? JSON.parse(fs.readFileSync(recordsFile, "utf8")) : {};
const recordKey = (id) => crypto.createHash("sha256").update("moth-record:" + id).digest("hex");
const { stageIds, stages, letterKinds, phraseIds, morseResult } = vm.runInContext(`({
  morseResult,
  stageIds: PUBLIC_STAGES.map(s => s.id),
  phraseIds: new Set(STAGES.map(s => s.id)),
  stages: STAGES.flatMap(stage => languages.map(code => {
    const word = levelText(stage, code);
    return {
      id: recordId(stage, code), word, mix: stage.mix, plain: stage.plain,
      pattern: morsePattern(scoreWords(code, word)),
      legacy: legacyId(stage, code), excerpt: excerptText(stage, code),
      previous: code === "en" ? stage.previous : undefined,
    };
  })),
  letterKinds: KINDS.slice(0, 6).map(([kind]) => kind),
})`, gameContext());
const letterStages = new Map();
for (const stage of stages) {
  const ranks = new Set([0]);
  letterKinds.forEach((kind, i) => {
    if (kind === "plain" || stage.mix.includes(kind) || (kind === "sign" && !stage.plain)) ranks.add(i + 1);
  });
  const excerpt = stage.excerpt.replaceAll(" ", "");
  const previous = stage.previous?.word.replaceAll(" ", "") || excerpt;
  const offset = stage.previous?.offset || 0;
  letterStages.set(stage.legacy, { length: excerpt.length, size: previous.length, offset, ranks });
  const rules = { pattern: stage.pattern, marks: stage.pattern.join("").length };
  if (stage.id === stage.legacy) {
    Object.assign(letterStages.get(stage.id), rules);
    continue;
  }
  const page = stage.word.replaceAll(" ", "");
  const match = page.includes(previous) ? previous : excerpt;
  const at = page.indexOf(match);
  const source = at < 0 || at !== page.lastIndexOf(match) ? null
    : { id: stage.legacy, at, start: match === previous ? 0 : offset, count: match.length };
  letterStages.set(stage.id, { length: page.length, size: page.length, offset: 0, ranks, source, ...rules });
}
const lettersFile = path.join(DATA, "letters.v1.json");
let letters = fs.existsSync(lettersFile) ? JSON.parse(fs.readFileSync(lettersFile, "utf8")) : {};
const validRanks = (a, n, ranks) => Array.isArray(a) && a.length === n && a.every(rank => ranks.has(rank));
function savedRanks(id) {
  const { size, ranks, source } = letterStages.get(id);
  let saved = validRanks(letters[id], size, ranks) ? letters[id].slice() : undefined;
  if (source && validRanks(letters[source.id], letterStages.get(source.id).size, ranks)) {
    saved ??= Array(size).fill(0);
    for (let i = 0; i < source.count; i++)
      saved[source.at + i] = Math.max(saved[source.at + i], letters[source.id][source.start + i]);
  }
  return saved;
}
function excerptRanks(id) {
  const { offset, length } = letterStages.get(id);
  return savedRanks(id)?.slice(offset, offset + length) || [];
}
const validPlayer = id => typeof id === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(id);
const byAccuracy = (a, b) => b.points - a.points || b.streak - a.streak;
function stageAccuracy(stage, rules, id, answers) {
  if (!rules.board) {
    const hash = crypto.createHash("sha256").update(stage + ":" + rules.pattern.join(" ")).digest("hex");
    rules.file = path.join(DATA, "morse.v2." + hash + ".json");
    rules.board = fs.existsSync(rules.file) ? JSON.parse(fs.readFileSync(rules.file, "utf8")) : [];
  }
  const key = recordKey(id);
  let best = rules.board.find(row => row.key === key);
  if (answers) {
    const result = morseResult(rules.pattern, answers);
    if (result.points && (!best || byAccuracy(result, best) < 0)) {
      const next = rules.board.filter(row => row.key !== key);
      best = { key, points: result.points, streak: result.streak };
      next.push(best);
      next.sort(byAccuracy);
      if (next.length > 1000 && next.pop() === best) return;
      saveJSON(rules.file, next);
      rules.board = next;
    }
  }
  if (!best) return;
  const rank = rules.board.findIndex(row => byAccuracy(row, best) === 0) + 1;
  return { rank, points: best.points, streak: best.streak };
}
function communityLetters(res, { stage, best, stages, id, answers }) {
  if (stages !== undefined) {
    if (!Array.isArray(stages) || !stages.length || stages.length > 10 || stages.some(id => !letterStages.has(id)))
      return send(res, 400, { error: "invalid stages" });
    return send(res, 200, { records: stages.map(excerptRanks) });
  }
  const rules = letterStages.get(stage);
  if (!rules) return send(res, 400, { error: "invalid stage" });
  const { size, length, offset } = rules;
  const full = best?.length === size;
  const start = full ? 0 : offset, count = full ? size : length;
  if (best !== undefined && !validRanks(best, count, rules.ranks)) return send(res, 400, { error: "invalid letters" });
  if (id !== undefined && !validPlayer(id)) return send(res, 400, { error: "bad id" });
  if (answers !== undefined && (!id || typeof answers !== "string" || answers.length !== rules.marks || /[^012]/.test(answers)))
    return send(res, 400, { error: "invalid answers" });
  const saved = savedRanks(stage) || Array(size).fill(0);
  const old = saved.slice(start, start + count);
  const merged = best ? best.map((n, i) => Math.max(n, old[i])) : old;
  try {
    if (merged.some((n, i) => n > old[i])) {
      saved.splice(start, count, ...merged);
      const next = { ...letters, [stage]: saved };
      saveJSON(lettersFile, next);
      letters = next;
    }
    const accuracy = id && rules.pattern ? stageAccuracy(stage, rules, id, answers) : undefined;
    return send(res, 200, { best: merged, accuracy });
  } catch (err) {
    console.error("Letter save failed", err.code);
    return send(res, 503, { error: "save failed" });
  }
}

const campaignFile = path.join(DATA, "campaign.v1.json");
let campaign = fs.existsSync(campaignFile) ? JSON.parse(fs.readFileSync(campaignFile, "utf8")) : {};
function clearedBy(id) {
  const done = campaign[recordKey(id)] || [];
  const next = stageIds.findIndex((stage) => !done.includes(stage));
  return next < 0 ? stageIds.length : next;
}
function saveClears(stage, winners) {
  const next = { ...campaign };
  let changed = false;
  for (const id of winners) {
    const key = recordKey(id), done = next[key] || [];
    if (done.includes(stageIds[stage])) continue;
    next[key] = [...done, stageIds[stage]];
    changed = true;
  }
  if (!changed) return;
  saveJSON(campaignFile, next);
  campaign = next;
}
let leaders;
function recordFlight(id, score) {
  const key = recordKey(id);
  if (score <= (records[key]?.score || 0)) return;
  records[key] = { name: nameOf(id), score, t: Date.now() };
  leaders = null;
  saveJSON(recordsFile, records);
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
    campaignCleared: id ? clearedBy(id) : 0,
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
  const names = Object.keys(levels).filter((name) => !isPublicWorld(name));
  if (names.length > 5000)
    for (const k of names.sort((a, b) => levels[a].level - levels[b].level).slice(0, names.length - 5000)) delete levels[k];
  saveJSON(LEVELS, levels);
}
// Public skies persist their own ten best moths. Live membership only exists on sockets.
// Old reservations have no authority. Keep historical levels, statistics and private rooms.
const isPublicWorld = (name) => levels[name]?.public === true;
for (const row of Object.values(levels)) {
  if (!Array.isArray(row.seats)) continue;
  row.public = true;
  delete row.seats;
}
function publicSkies() {
  const names = Object.keys(levels).filter(isPublicWorld);
  // Always offer a choice, including a quiet sky when every existing one is busy.
  let vacant = names.some((name) => !rooms.has(name));
  for (let i = 1; (names.length < 3 || !vacant) && names.length < MAX_ROOMS; i++) {
    const name = "sky-" + String(i).padStart(3, "0");
    if (levels[name] || rooms.has(name)) continue;
    levels[name] = { public: true, level: 0 };
    names.push(name);
    vacant = true;
  }
  return names.sort().map((name) => ({ name, here: rooms.get(name)?.peers.size || 0 }));
}
function standings(name, id, stage = -1) {
  const worlds = publicSkies().filter((x) => {
    const room = rooms.get(x.name);
    return !room || (room.stage === stage && !room.winners);
  });
  if (!worlds.some((x) => x.name === name && (stage < 0 || x.here < SEATS)))
    name = worlds.filter((x) => x.here < SEATS).sort((a, b) => b.here - a.here)[0]?.name || worlds[0].name;
  if (stage >= 0) return { name, worlds, capacity: SEATS, stage, cleared: clearedBy(id),
    level: 0, rank: 0, top: [], moths: globalMoths(id) };
  const scores = levels[name].scores || [], key = recordKey(id);
  return { name, worlds, capacity: SEATS, level: levelOf(name), moths: globalMoths(id),
    rank: scores.findIndex((r) => r.key === key) + 1,
    top: scores.map(({ name, score }) => ({ name, score })) };
}
function sendStandings(peer) {
  if (peer.sky) peer.send({ t: "standings", ...standings(peer.sky, peer.id, peer.stage) });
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
    if (!run || run.error || run.sim !== SIM) return null;
    const stats = statsOf(name);
    for (const k of KINDS) stats[k] += run.stats[k] || 0;
    levels[name] = { ...levels[name], level: Math.max(run.pot, levelOf(name)), t: Date.now(), stats };
    saveLevels();
    const room = rooms.get(name);
    if (room) cast(room, { t: "lv", n: levelOf(name) });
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

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type",
};
function send(res, code, body, type = "application/json") {
  res.writeHead(code, {
    ...CORS,
    "content-type": type,
    "cache-control": "no-store",
  });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

function gamePage(body) {
  const etag = '"' + crypto.createHash("sha256").update(body).digest("base64url") + '"';
  return { body, etag };
}
const plainPage = gamePage(Buffer.from(HTML.replace('name="moth:api" content=""', 'name="moth:api" content="/api"')));
const gzipPage = gamePage(gzipSync(plainPage.body));

function sendPage(req, res) {
  const quality = new Map();
  for (const part of (req.headers["accept-encoding"] || "").toLowerCase().split(",")) {
    const m = /^(gzip|identity|\*)(?:\s*;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/.exec(part.trim());
    if (m) quality.set(m[1], Number(m[2] ?? 1));
  }
  const gzip = quality.get("gzip") ?? quality.get("*") ?? 0;
  const identity = quality.get("identity") ?? (quality.get("*") === 0 ? 0 : 1);
  const headers = { ...CORS, vary: "Accept-Encoding", "cache-control": "no-cache" };
  if (!gzip && !identity) return res.writeHead(406, headers).end();
  const page = gzip && gzip >= (quality.get("identity") ?? 0) ? gzipPage : plainPage;
  headers.etag = page.etag;
  const tags = (req.headers["if-none-match"] || "").split(",");
  if (tags.some(tag => tag.trim() === "*" || tag.trim().replace(/^W\//, "") === page.etag))
    return res.writeHead(304, headers).end();
  if (page === gzipPage) headers["content-encoding"] = "gzip";
  headers["content-length"] = page.body.length;
  headers["content-type"] = "text/html; charset=utf-8";
  res.writeHead(200, headers).end(page.body);
}

// Safari only plays a song it can ask for in parts.
function sendFile(req, res, file, type, download = false) {
  let size;
  try {
    size = fs.statSync(file).size;
  } catch (e) {
    return send(res, 404, { error: "not found" });
  }
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ""),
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
    "content-type": type,
    "content-length": b - a + 1,
    "accept-ranges": "bytes",
    "cache-control": "public, max-age=86400",
    "access-control-allow-origin": "*",
  };
  if (download) head["content-disposition"] = 'attachment; filename="' + path.basename(file) + '"';
  if (part) head["content-range"] = `bytes ${a}-${b}/${size}`;
  res.writeHead(part ? 206 : 200, head);
  if (req.method === "HEAD") return res.end();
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
    if (route === "/api/letters") return communityLetters(res, m || {});
    const { day, id, taps } = m || {};
    if (!dayOk(day)) return send(res, 400, { error: "bad day" });
    if (!validPlayer(id))
      return send(res, 400, { error: "bad id" });
    if (m.v !== SIM) return send(res, 409, { error: "version", sim: SIM });
    if (route === "/api/board") return send(res, 200, view(day, id));
    if (forSeat) {
      if (m.worldSim !== WORLD_SIM) return send(res, 409, { error: "version", worldSim: WORLD_SIM });
      publicSkies();
      if (m.name !== undefined && (typeof m.name !== "string" || !isPublicWorld(m.name)))
        return send(res, 400, { error: "unknown world" });
      if (m.stage !== undefined) {
        const cleared = clearedBy(id);
        if (taps !== undefined || !Number.isInteger(m.stage) || m.stage < -1 ||
            m.stage > cleared || m.stage >= stageIds.length) return send(res, 400, { error: "invalid stage" });
        const stage = m.stage < 0 ? Math.min(cleared, stageIds.length - 1) : m.stage;
        return send(res, 200, standings(m.name, id, stage));
      }
      if (taps === undefined) return send(res, 200, standings(m.name, id));
      if (!m.name) return send(res, 400, { error: "missing world" });
    }
    if (!Array.isArray(taps) || (!forSeat && !taps.length) || taps.length > MAX_TAPS)
      return send(res, 400, { error: "bad taps" });
    // Check chronological steps after decoding, never the packed hold value.
    let earliest = 0;
    for (const code of taps) {
      if (!Number.isSafeInteger(code) || code < 0) return send(res, 400, { error: "bad taps" });
      const step = code % TAP_UNIT, ticks = Math.floor(code / TAP_UNIT);
      if (ticks > (forSeat ? 0 : HOLD_STEPS) ||
          step < earliest || step > MAX_STEPS)
        return send(res, 400, { error: "bad taps" });
      earliest = step + ticks;
    }
    if (asks.size >= 8) return send(res, 503, { error: "busy" });
    // Hosted games can only enter the board through a verified solo replay.
    if (forSeat) {
      const result = await replayLater("hosted", m.name, taps);
      if (!result || result.error) return send(res, 400, { error: "invalid flight" });
      worldBest(m.name, id, result.score);
      return send(res, 200, standings(m.name, id));
    }
    const run = await replayLater("solo", day, taps);
    if (!run || run.error) return send(res, 500, { error: "replay failed" });
    if (!run.dead) return send(res, 400, { error: "run not finished" });
    const b = load(day),
      old = b[id];
    if (run.score > 0 && (!old || run.score > old.score)) {
      b[id] = { score: run.score, lights: run.lights, t: Date.now(), taps };
      saveJSON(fileOf(day), b);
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

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (req.method === "OPTIONS") return send(res, 204, "");
  if (url.pathname === "/" && (req.method === "GET" || req.method === "HEAD")) return sendPage(req, res);
  if (req.method === "GET" || req.method === "HEAD") {
    const book = path.join(__dirname, "book");
    if (url.pathname === "/book" || url.pathname === "/book/")
      return sendFile(req, res, path.join(book, "index.html"), "text/html; charset=utf-8");
    if (url.pathname === "/book/cover.jpg")
      return sendFile(req, res, path.join(book, "cover.jpg"), "image/jpeg");
    const edition = /^\/book\/(Moth-Worlds-(?:ZH|RU|EN|ES)\.epub)$/.exec(url.pathname);
    if (edition) return sendFile(req, res, path.join(book, edition[1]), "application/epub+zip", true);
  }
  const plate = /^\/plates\/((?:[a-z]+|pages[0-9]{1,2})\.webp)$/.exec(url.pathname);
  if (req.method === "GET" && plate) {
    return fs.readFile(path.join(__dirname, "plates", plate[1]), (error, bytes) => {
      if (error) return send(res, 404, { error: "not found" });
      res.writeHead(200, { "content-type": "image/webp", "cache-control": "public, max-age=86400" });
      res.end(bytes);
    });
  }
  const song = /^\/songs\/([1-5]|5-es-[12]|amen-drift|tape-worn-momentum)\.m4a$/.exec(url.pathname);
  if (req.method === "GET" && song) return sendFile(req, res, path.join(__dirname, "songs", song[1] + ".m4a"), "audio/mp4");
  if (req.method === "GET" && url.pathname === "/api/board") {
    const day = url.searchParams.get("day");
    if (!dayOk(day)) return send(res, 400, { error: "bad day" });
    if (+url.searchParams.get("v") !== SIM)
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
  if (req.method === "POST" && ["/api/board", "/api/seat", "/api/score", "/api/letters"].includes(url.pathname))
    return submit(req, res, url.pathname);
  // The worlds with moths in them now, busiest first, then the rest by level, for a player with
  // no address bar. A lock shows; its PIN never does.
  if (req.method === "GET" && url.pathname === "/api/worlds") {
    const names = [...new Set([...rooms.keys(), ...Object.keys(levels)])];
    return send(res, 200, {
      worlds: names
        .filter((name) => !isPublicWorld(name))
        .map((name) => {
          const r = rooms.get(name);
          return { name, here: r ? r.peers.size : 0, run: !!r && r.state !== "open", level: levelOf(name), locked: !!(r && r.pin), stats: statsOf(name) };
        })
        .sort((a, b) => b.here - a.here || b.level - a.level || (a.name < b.name ? -1 : 1))
        .slice(0, 48),
      seats: SEATS,
    });
  }
  if (req.method === "GET" && url.pathname === "/healthz")
    return send(res, 200, "ok", "text/plain");
  send(res, 404, { error: "not found" });
});

// Public Worlds advance on the server. Friends rooms relay taps and replay the round when it ends.
const STEP_MS = 1000 / 60,
  WINDOW = 30, // a tap may be this many steps late; older ones are moved up to it
  COUNT_MS = +process.env.MOTH_COUNT_MS || 3000,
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
const SKY = new vm.Script(`(function (name, count, stage) {
  WORLD = name; daily = false; ghosting = true; inPublicWorld = true;
  campaignStage = stage;
  net.n = count; net.r = 1; reset();
  const owners = [], contributors = new Set();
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
          if (stage >= 0) {
            if (owner && w.moths[i].contributed) contributors.add(owner.id);
            continue;
          }
          if (owner && score > owner.best) {
            owner.best = score;
            completed.push([owner.id, score]);
          }
        }
        if (stage >= 0 && w.charge >= PUBLIC_STAGES[stage].target) return { winners: contributors };
      }
      // Discard visual-only state in this headless sky.
      pops.length = picks.length = 0;
      for (const m of w.moths) m.taps.length = m.log.length = 0;
      return { moths: w.moths, completed };
    },
    snapshot: skySnapshot
  };
})`);
function createSky(name, stage) {
  const room = { name, stage, peers: new Set(), names: Array(SEATS).fill(""), last: Array(SEATS).fill(-1), t0: Date.now(), taps: [],
    sim: SKY.runInContext(gameContext())(name, SEATS, stage) };
  rooms.set(name, room);
  liveSkies++;
  room.timer = setInterval(() => advanceSky(room), 100);
  return room;
}
function dropSky(room) {
  clearInterval(room.timer);
  rooms.delete(room.name);
  liveSkies--;
}
function finishStage(room) {
  try {
    saveClears(room.stage, room.winners);
  } catch (err) {
    if (!room.retrying) {
      room.retrying = true;
      console.error("Campaign save failed, retrying", err.code);
      cast(room, { t: "saving" });
      clearInterval(room.timer);
      room.timer = setInterval(() => finishStage(room), 2000);
    }
    return;
  }
  const snapshot = room.sim.snapshot();
  dropSky(room);
  for (const peer of room.peers) {
    peer.send({ t: "clear", stage: room.stage, cleared: clearedBy(peer.id), eligible: room.winners.has(peer.id), snapshot });
    peer.finish("clear");
  }
}
function advanceSky(room, final = false) {
  const to = stepNow(room) - (final ? 0 : WINDOW);
  if (to <= room.sim.step()) return;
  const { moths, completed, winners } = room.sim.advance(Math.min(to, room.sim.step() + 600));
  if (winners) {
    room.winners = winners;
    return finishStage(room);
  }
  for (const [id, score] of completed) worldBest(room.name, id, score);
  room.taps = room.taps.filter(([s]) => s >= room.sim.step());
  for (const p of room.peers) {
    if (room.sim.step() <= p.joinStep) continue;
    const m = moths[p.slot];
    if (m.departed && !final) p.finish("idle");
  }
}
function joinSky(room, name, id, ip, sock, head, stage) {
  room ||= createSky(name, stage);
  const peer = new Peer(sock);
  const i = room.names.indexOf("");
  Object.assign(peer, { id, sky: name, slot: i, stage,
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
    if (room.winners || m.t !== "tap" || m.r !== 1 || !Number.isInteger(m.s)) return;
    const now = stepNow(room);
    const s = Math.max(room.sim.step(), peer.joinStep, now - WINDOW, Math.min(m.s, now));
    room.sim.input(s, i);
    room.taps.push([s, i]);
    cast(room, { t: "tap", r: 1, s, i, q: Number.isInteger(m.q) ? m.q : 0 });
  };
  peer.onEnd = () => {
    liveIds.delete(id);
    if (perIp.get(ip) === 1) perIp.delete(ip);
    else perIp.set(ip, perIp.get(ip) - 1);
    room.peers.delete(peer);
    room.names[i] = "";
    if (room.winners) return;
    if (!room.peers.size) {
      advanceSky(room, true);
      if (!room.winners) dropSky(room);
      return;
    }
    presence("leave", Math.max(peer.joinStep + 1, room.sim.step(), stepNow(room)));
    cast(room, { t: "here", n: room.peers.size });
  };
  peer.send({ t: "round", r: 1, sky: true, stage, n: SEATS, seat: i, names: room.names, t0: room.t0,
    now: Date.now(), joinStep: peer.joinStep, snapshot: room.sim.snapshot(), taps: room.taps });
  cast(room, { t: "here", n: room.peers.size });
  sendStandings(peer);
  if (head && head.length) peer.data(head);
}
const phrases = new Map();
function phrasePeers(room, self) {
  const peers = [];
  for (const p of room.seats.values()) if (p !== self && p.pose) peers.push(p.pose);
  return peers;
}
function phraseChanged(room, self) {
  for (const p of room.seats.values()) if (p !== self) p.pending = true;
}
function updatePhrase(room) {
  const now = Date.now();
  for (const p of room.seats.values()) {
    if (now - p.seen >= 10000) p.finish("idle");
    else if (p.sock.writableLength > 65536) p.kill();
  }
  for (const p of room.seats.values()) {
    if (p.pending) p.send({ t: "peers", peers: phrasePeers(room, p) });
    p.pending = false;
  }
}
function joinPhrase(stage, ip, sock, head, refuse) {
  const level = /^level:([1-9][0-9]{0,15})$/.exec(stage);
  if (!phraseIds.has(stage) && !(level && Number.isSafeInteger(+level[1]))) return refuse(4000, "invalid stage");
  let room = phrases.get(stage);
  if (!room) {
    if (phrases.size >= MAX_ROOMS) return refuse(4029, "too many rooms");
    room = { seats: new Map() };
    phrases.set(stage, room);
    room.timer = setInterval(() => updatePhrase(room), 100);
  }
  if (room.seats.size >= SEATS) return refuse(4029, "phrase full");
  let seat = 0;
  while (room.seats.has(seat)) seat++;
  const peer = new Peer(sock);
  peer.seen = Date.now();
  room.seats.set(seat, peer);
  perIp.set(ip, (perIp.get(ip) || 0) + 1);
  peer.onMsg = ({ t, x, y, a, p = 0 }) => {
    if (t !== "move" || ![x, y, a, p].every(n => Number.isFinite(n) && Math.abs(n) <= 1e6) || Math.abs(p) > 1) return;
    peer.seen = Date.now();
    peer.pose = { seat, x, y, a, p };
    phraseChanged(room, peer);
  };
  peer.onEnd = () => {
    if (perIp.get(ip) === 1) perIp.delete(ip);
    else perIp.set(ip, perIp.get(ip) - 1);
    room.seats.delete(seat);
    if (peer.pose) phraseChanged(room, peer);
    if (!room.seats.size) {
      clearInterval(room.timer);
      phrases.delete(stage);
    }
  };
  peer.send({ t: "phrase", seat, peers: phrasePeers(room, peer) });
  if (head.length) peer.data(head);
}
function joinWorld(req, sock, head) {
  const url = new URL(req.url, "http://x"),
    name = url.searchParams.get("name") || "",
    id = url.searchParams.get("id") || "",
    key = req.headers["sec-websocket-key"],
    ip = req.headers["fly-client-ip"] || req.socket.remoteAddress || "";
  const tab = url.searchParams.get("tab") || "";
  const phrase = url.pathname === "/api/phrase";
  if ((!phrase && url.pathname !== "/api/world") || typeof key !== "string" || !/websocket/i.test(req.headers.upgrade || "")) {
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
  if ((perIp.get(ip) || 0) >= MAX_PER_IP) return refuse(4029, "slow down");
  if (phrase) return joinPhrase(url.searchParams.get("stage"), ip, sock, head, refuse);
  if (+url.searchParams.get("v") !== SIM) return refuse(4009, "new version");
  if (!/^[a-z0-9-]{1,24}$/.test(name) || !/^[A-Za-z0-9_-]{6,40}$/.test(tab)) return refuse(4000, "bad name");
  if (!rooms.has(name) && rooms.size >= MAX_ROOMS) return refuse(4013, "too many worlds");
  let room = rooms.get(name);
  if (isPublicWorld(name)) {
    if (url.searchParams.get("worldSim") !== String(WORLD_SIM)) return refuse(4009, "new version");
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(id)) return refuse(4000, "bad id");
    if (!room && liveSkies >= MAX_LIVE_SKIES) return refuse(4013, "Try a busy World");
    if (liveIds.has(id)) return refuse(4000, "Already flying");
    if (room?.peers.size >= SEATS) return refuse(4000, "World full");
    const raw = url.searchParams.get("stage"), stage = raw === null ? -1 : Number(raw);
    if (raw !== null && (!Number.isInteger(stage) || String(stage) !== raw || stage < 0 ||
        stage >= stageIds.length || stage > clearedBy(id))) return refuse(4000, "Stage locked");
    if (room && (room.winners || room.stage !== stage)) return refuse(4000, "World changed");
    return joinSky(room, name, id, ip, sock, head, stage);
  }
  if (url.searchParams.has("stage")) return refuse(4000, "World changed");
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
  peer.send(room.pin && room.locker === tab ? { t: "pin", pin: room.pin } : { t: "lock", on: !!room.pin });
  if (head && head.length) peer.data(head);
}
server.on("upgrade", joinWorld);

if (require.main === module)
  server.listen(PORT, () => console.log("moth on :" + PORT));
module.exports = { server, replay, nameOf, rooms, worldReplay, levelOf, statsOf };
