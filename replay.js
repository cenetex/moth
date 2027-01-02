// Run the browser's rules in a fresh, headless game for each flight or live World.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parentPort, workerData } = require("node:worker_threads");

// Workers use the exact page served by the parent, even if a local file changes.
const HTML = workerData?.html ?? fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
const GAME = new vm.Script(HTML.match(/<script>([\s\S]*?)<\/script>/)[1], { filename: "moth.js" });
const MAX_STEPS = 60 * 60 * 20;

function gameContext() {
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
  return ctx;
}

// Read the rule versions and room size from the game without playing a trial flight.
const { SIM, WORLD_SIM, SEATS, TAP_UNIT, HOLD_STEPS } = vm.runInContext("({ SIM, WORLD_SIM, SEATS, TAP_UNIT, HOLD_STEPS })", gameContext());

// Score the same fixed steps as a ghost. Skip sound, drawing effects and flight recording.
const SOLO_RUN = `(function (day, list) {
  DAY = day; daily = true; ghosting = true; reset();
  let i = 0;
  for (let s = 0; s < ${MAX_STEPS} && w.p.state !== 'dead'; s++) {
    while (i < list.length && tapStep(list[i]) === s) { replayTap(list[i]); i++; }
    update(STEP);
    w.stepN++;
  }
  return { dead: w.p.state === 'dead', score: w.p.pot.score, lights: w.p.hops, used: i, sim: SIM };
})`;

// Friends rooms share a pot and track the stars their black hole ate.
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

// A hosted single-player flight uses exactly the public World's slot zero and cocoon rules.
const HOSTED_RUN = `(function (name, taps) {
  WORLD = name; daily = false; ghosting = true; inPublicWorld = true;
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

// Invoke inside the VM so the timeout covers the flight as well as setup.
const runs = {
  solo: new vm.Script(SOLO_RUN + "(...replayArgs)"),
  world: new vm.Script(WORLD_RUN + "(...replayArgs)"),
  hosted: new vm.Script(HOSTED_RUN + "(...replayArgs)"),
};
function run(kind, args) {
  const ctx = gameContext();
  ctx.replayArgs = args;
  return runs[kind].runInContext(ctx, { timeout: 60000 });
}

function replay(day, taps) {
  return run("solo", [day, taps]);
}
function worldReplay(name, n, taps, max) {
  return run("world", [name, n, taps, max]);
}

if (require.main === module && parentPort) {
  parentPort.on("message", ({ id, kind, args }) => {
    let out;
    try {
      out = run(kind, args);
    } catch (err) {
      out = { error: String(err.message) };
    }
    parentPort.postMessage({ id, out });
  });
}

module.exports = { HTML, SIM, WORLD_SIM, SEATS, TAP_UNIT, HOLD_STEPS, MAX_STEPS, gameContext, replay, worldReplay };
