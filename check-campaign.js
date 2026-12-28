"use strict";
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { gameContext, replay, worldReplay } = require("./replay");

// Recorded on 3611029, before the Worlds changes.
const solo = replay("2026-12-26", [0, 13, 27, 66, 152, 186, 211, 274, 289, 299, 325, 336, 356, 375, 425, 483, 554, 583, 604, 644]);
assert.deepEqual({ ...solo }, { dead: true, score: 48, lights: 28, used: 20, sim: 119 });
const friends = worldReplay("lanterns", 2, [
  [0, 0], [52, 0], [122, 1], [158, 1], [247, 1], [278, 0], [322, 0], [336, 0], [381, 0], [435, 0],
  [444, 1], [476, 1], [487, 0], [528, 1], [536, 0], [543, 1], [561, 0], [593, 1], [621, 0], [664, 1],
], 10000);
assert.deepEqual([friends.done, friends.pot, friends.hash, friends.steps, friends.sim], [true, 31, "db1ea864", 1811, 119]);

const ctx = gameContext();
ctx.assert = assert;
vm.runInContext(`
  inPublicWorld = true; WORLD = "sky-001"; daily = false; ghosting = true;
  net.n = SEATS; net.me = 0; net.r = 1;
  function start(stage) {
    net.ins.clear(); net.changes.clear(); net.snaps.clear();
    campaignStage = stage; reset();
    assert.equal(w.stage, stage);
    assert.equal(w.charge, 0);
  }
  assert.equal(STAGES.length, 8);
  assert.equal(levelNeeds(14).join(), "8", "Classic keeps its long streaks");
  for (const { rows } of signals) for (const row of rows)
    assert.equal(row.needs.join(), Array.from(MORSE[row.letter], m => m === "-" ? 2 : 1).join(),
      "each Worlds dash is an independent pair");
  for (const [i, signal] of [". - ..-", "... --- ...", "-- --- - ...."].entries()) {
    start(i + 5);
    const stage = STAGES[w.stage];
    assert.equal(stage.beats.map(b => (b.gap === 160 ? "." : "-") + (b.rest ? " " : "")).join("").trim(), signal);
    for (let k = 0; k < 2 * stage.beats.length; k++) {
      const beat = stage.beats[w.shell % stage.beats.length], r = w.front, count = w.nodes.length;
      addShell();
      assert.equal(w.front - r, beat.gap);
      assert(w.nodes.slice(count).some(n => Math.abs(n.d - w.front) <= 11), "each signal creates a playable ring");
    }
  }
  assert.equal(new Set(STAGES.map(s => s.id)).size, STAGES.length);
  for (const [stage, type] of [[2, "drift"], [3, "twin"], [4, "pulsar"]]) {
    start(stage);
    assert(w.nodes.some(n => n.type === type), "Jungle opens with " + type);
  }
  for (const [stage, goal] of PUBLIC_STAGES.entries()) {
    start(stage);
    for (let slot = 0; slot < SEATS; slot++) addChange(0, slot, "join");
    for (let i = 0; i < 60; i++) netStep(true);
    assert(w.moths.every(m => m.state === "play" && m.node && !m.active), "every slot gets a first perch");
    assert.equal(w.charge, 0);
    start(stage);
    addChange(0, 0, "join");
    let lifts = 0;
    while (w.stepN < 9000 && w.charge < goal.target && !mine().departed) {
      if (mine().state === "play" && ((mine().node && w.stepN % 46 === 0) || canRecover(mine())))
        addIn(w.stepN, 0);
      const armed = mine().canLift;
      netStep(true);
      if (armed && mine().lift > 0) lifts++;
    }
    assert(w.charge >= goal.target && lifts && mine().contributed, goal.id + " clears alone using only taps");
  }

  start(0);
  addChange(0, 0, "join");
  for (let i = 0; i < 900 && !mine().departed; i++) netStep(true);
  assert(mine().departed && !mine().contributed && !w.charge, "idle drift cannot earn a clear");

  function wake(i) {
    changePlayer(i, "join");
    w.p = w.moths[i];
    wakeMoth(w.p, w.p.node, false);
    act();
    return w.p;
  }
  const touch = n => land(n, false, 18, 18, 0);
  start(0);
  const a = wake(0);
  const sign = w.sign = { z: ZODIAC[0], n: 4, lit: 0 };
  sign.pts = sign.z.o.map(k => mkNode(120 * k, -380, 24, { con: sign, k }));
  sign.pts.forEach(touch);
  assert.equal(a.pot.score, 11);
  assert(a.contributed && w.charge === a.pot.score, "the sign bonus and landing count exactly once");
  bounceOff(0, -1, 300);
  assert(a.pot.score === 10 && w.charge === 11, "a personal bounce spends no team charge");
  die("test");
  const b = wake(1);
  touch(sign.pts[0]);
  assert(!b.contributed && w.charge === 11, "a second visit to a lit star earns nothing");
  touch(a.node);
  assert(b.contributed && a.contributed && a.state === "play" && a.pot.score === 0 && w.charge === 11,
    "rescue qualifies the rescuer and keeps the fallen player's contribution");
  touch(mkNode(0, -400, 20));
  assert.equal(w.charge, 12, "another player adds to the same goal");
  changePlayer(1, "leave"); changePlayer(1, "join");
  assert(!w.moths[1].contributed && w.charge === 12, "a reused seat has no claim on an earlier clear");

  // Isolate the flight from catches. The leap, turn and tap all use real simulation steps.
  start(2);
  changePlayer(0, "join"); wakeMoth(mine(), mine().node, false);
  const perch = mkNode(0, -250, 25, { seen: true });
  w.nodes = [perch]; w.holes = []; w.front = 4000;
  Object.assign(mine(), { x: -25, y: -250, node: perch, ang: Math.PI, dir: 1 });
  const advance = count => { for (let i = 0; i < count; i++) netStep(); };
  addIn(0, 0); advance(1);
  assert(mine().canLift && !mine().node);
  for (let i = 0; i < 100 && !(mine().apexAt > 0); i++) advance(1);
  assert(mine().apexAt > 0 && mine().fly >= FLY, "a long outward leap opens a recovery window");
  const turn = copyWorld(w);
  const s = w.stepN;
  const snapshot = () => JSON.stringify(skySnapshot());
  addIn(s, 0); advance(1);
  const p = mine();
  assert(p.lift > 0 && !p.canLift && p.buf <= 0 && p.x * p.vx + p.y * p.vy > 0, "second tap lifts the moth outward once");
  const lifted = snapshot(), { vx, vy, lift } = p;
  act();
  assert(p.vx === vx && p.vy === vy && p.lift === lift, "repeated taps cannot refresh the lift");
  restoreSky(JSON.parse(lifted)); advance(8);
  assert(mine().lift < lift);
  const expected = snapshot();
  w = copyWorld(turn); net.ins.clear(); advance(9);
  assert.notEqual(snapshot(), expected);
  addIn(s, 0); rewind(s);
  assert.equal(snapshot(), expected, "late recovery replay matches a mid-lift snapshot");
  w = copyWorld(turn); net.ins.clear(); advance(13);
  assert(canRecover(mine()), "the fourteenth step is still recoverable");
  advance(1);
  act();
  assert(!mine().lift && mine().buf > 0, "after the window, a tap keeps normal launch buffering");
`, ctx);
const storage = new Map();
function campaignContext() {
  const ctx = gameContext();
  ctx.localStorage = { getItem: k => storage.get(k), setItem: (k,v) => storage.set(k, String(v)) };
  ctx.assert = assert;
  return ctx;
}
const flight = campaignContext();
flight.taps = [
  [30, 77, 118, 161, 204, 218, 279],
  [15, 63, 96, 172, 241, 292, 407, 453, 501, 530, 565, 635, 660, 674, 751, 799, 831, 874, 889, 956],
  [15, 39, 79, 123, 222, 268, 346, 421, 467, 490, 552, 587, 607, 643, 676, 711, 749, 777, 811, 863, 914, 983],
  [74, 133, 173, 213, 239],
  [119, 156, 185, 219, 278, 315, 353, 402, 470, 571, 614, 642, 751, 828, 903],
  [64, 86, 144, 220, 272, 326, 357],
  [40, 79, 136, 193, 316, 393, 413, 482, 516, 559, 654, 681],
  [62, 181, 217, 271, 334, 402, 462, 520, 574, 614, 654, 687, 742, 773, 885, 911],
];
vm.runInContext(`
  draw = () => {};
  let clock = 0;
  for (const [i, goal] of STAGES.entries()) {
    assert.equal(w.stage, i);
    assert.equal(w.charge, 0);
    if (i === 0) {
      assert.equal(w.p.state, "ready");
      for (let j = 0; j < 30; j++) frame(clock += 1000 / 60);
      press();
      assert(w.p.canLift);
    } else {
      assert.equal(w.p.state, "play");
      assert.equal(w.arrival, 0);
      assert(w.p.y === -w.hz - 7 && w.p.vy < 0 && w.p.bounceAt === 0);
      assert(!w.p.pot.score && !w.p.pot.bounceN && !w.p.pot.free);
    }
    assert(w.p.active && !w.p.node);
    let cursor = i ? 0 : 1;
    for (let j = 0; j < 3000 && !w.gate && soloCampaign; j++) {
      if (w.stepN === taps[i][cursor]) { press(); cursor++; }
      frame(clock += 1000 / 60);
    }
    assert(w.gate && !tunnel && signals[i].index === goal.word.length, goal.id + " opens on a complete word");
    assert.equal(cursor, taps[i].length);
    assert(soloCampaign && !daily && !WORLD && w.moths.length === 1);
    assert.equal(+store(campaignKey), i + 1);
    const opened = w.stepN, spawned = w.idN;
    const before = w.nodes.map(n => [n, far(n.x, n.y)]);
    assert(!w.freeze && w.p.node, "the winning catch is still playable");
    if (i === 1) {
      press();
      assert(!w.p.node && w.p.canLift, "the winning star still launches the moth");
    }
    let bounced = false;
    for (let j = 0; j < 800 && !tunnel; j++) {
      const score = w.p.pot.score, bank = w.p.pot.free;
      frame(clock += 1000 / 60);
      assert.equal(w.idN, spawned, "no new shells or signs while the well is open");
      assert.equal(w.stepN, opened + j + 1, "the winning step never pauses physics");
      if (j === 8) assert(before.every(([n, d]) => n.eaten || far(n.x, n.y) < d));
      if (!bounced && w.gate.bounced) {
        bounced = true;
        assert(!tunnel && w.p.x * w.p.vx + w.p.y * w.p.vy > 0);
        assert.equal(w.p.pot.score, score);
        assert.equal(w.p.pot.free, bank);
        if (i === 2) {
          press();
          assert(w.p.sprung && far(w.p.vx, w.p.vy) > 300, "a tap boosts the live rebound");
        }
      }
    }
    assert(bounced && tunnel && far(w.p.x, w.p.y) < w.hz + 6, "capture needs actual return contact");
    assert.equal(w.nodes.length + w.holes.length, 0, "the old sky has drained");
    for (let j = 0; j < 20 && tunnel; j++) frame(clock += 100);
    assert(!tunnel);
  }
  assert(daily && !soloCampaign && results.worlds && campaignCleared() === STAGES.length);
  selectStage(2);
  assert.equal(campaignIndex(), 2);
  press();
  w.nodes = []; w.holes = [];
  Object.assign(w.p, { x: 0, y: -300, vx: 0, vy: 0, fly: FLY + STEP, apexAt: w.stepN });
  press();
  assert.equal(w.p.vy, -300, "a solo apex tap gives a stronger outward push");
  assert(!w.p.canLift && w.p.lift === 0.3);
  for (let i = 0; i < 18; i++) flyMoth(STEP, STEP, false);
  assert(Math.abs(w.p.y + 390) < 0.01, "90 units of unopposed lift");
  leaveSky();
  assert.equal(campaignCleared(), STAGES.length);
  selectStage(0);
  press();
  w.charge = 10000;
  for (let i = 0; i < 6; i++) brush(mkNode(0, -400, 20), 0, 20, 0);
  assert.equal(signals[0].index, 2);
  assert(!w.gate);
  w.p.comet = 1;
  w.p.x = 0; w.p.y = -300; w.p.vx = 0; w.p.vy = -100;
  w.nodes = [];
  mkNode(0, -305, 25);
  step();
  w.holes = [{ x: w.p.x, y: w.p.y, r: 24 }];
  assert(w.gate && !tunnel && !w.p.node, "an airborne finish keeps flying");
  for (let j = 0; j < 300; j++) {
    w.p.y = -1000;
    step();
  }
  assert(!tunnel && !w.gate.bounced && !w.holes.length, "no timer forces the moth through");
  leaveSky();
  assert(!w.gate && !tunnel, "leaving an open well resets the sky");
  selectBoard(false); press();
  assert(w.stage === -1 && daily && !w.p.canLift);
`, flight);
const retry = campaignContext();
vm.runInContext(`
  unlockStages(STAGES.length);
  selectStage(2);
  press();
  const hit = () => land(mkNode(0, -400, 20), true, 0, 20, 0);
  const goal = signals[2];
  for (let i = 0; i < 8; i++) hit();
  assert.equal(goal.index, 1, "C followed by one completed dot of A");
  assert.equal(goal.rows[1].streak, 1);
  const perch = w.p.node;
  land(perch, true, 0, 20, 0);
  assert.equal(goal.rows[1].streak, 1, "revisits cannot advance a streak");
  die("test");
  w.p.deadT = 1;
  press();
  assert.equal(goal.index, 1);
  assert(goal.rows[1].lit[0] && !goal.rows[1].streak, "retry keeps groups, never a partial streak");
  hit();
`, retry);
const restored = campaignContext();
vm.runInContext(`
  unlockStages(STAGES.length);
  selectStage(2);
  press();
  const goal = signals[2];
  assert.equal(goal.index, 1);
  assert(goal.rows[1].lit[0] && !goal.rows[1].streak);
  w.p.pot.score = w.charge = 500;
  step();
  assert(!w.gate, "points cannot open a Worlds wormhole");
  for (let i = 0; i < 2; i++) land(mkNode(0, -400, 20), true, 0, 20, 0);
  assert.equal(goal.index, 2, "two fresh hits complete the dash after a reload");
`, restored);
vm.runInContext(`
  unlockStages(1); selectStage(1); press();
  const m = signals[1].rows[0];
  const catchStar = (cr = 0) => land(mkNode(0, -400, 20), !cr, cr, 20, 0);
  catchStar(); catchStar(); catchStar(); catchStar(9);
  assert(m.lit[0] && !m.lit[1] && !m.streak, "a graze keeps the first dash and breaks the next pair");
`, campaignContext());
vm.runInContext(`
  unlockStages(1); selectStage(1); press();
  const goal = signals[1];
  assert(goal.rows[0].lit[0] && !goal.rows[0].lit[1], "reload restores one completed dash of M");
  for (let i = 0; i < 2; i++) land(mkNode(0, -400, 20, { type: "drift" }), true, 0, 20, 0);
  assert.equal(goal.index, 1, "a different kind of pair finishes M");
`, campaignContext());
const arrivals = campaignContext();
vm.runInContext(`
  draw = () => {};
  unlockStages(STAGES.length);
  for (const stage of [5, 6, 7]) for (const tapAt of [-1, 0, SPRING, null]) {
    selectStage(stage - 1);
    press();
    w.nodes = [];
    openWormhole();
    enterWormhole();
    if (tapAt === -1) { press(); press(); }
    while (tunnel) flyThrough(1 / 60);
    const first = w.nodes[0], count = w.nodes.length;
    assert.equal(w.stage, stage);
    assert(w.nodes.every(n => far(n.x,n.y) < w.hz + 90), "all stars emerge together");
    assert.equal(w.p.sprung, tapAt === -1);
    for (let stepN = 0; stepN < 60 && !w.p.node; stepN++) {
      if (stepN === tapAt) press();
      if (stepN === 0 && tapAt != null && tapAt <= 0) assert.equal(w.p.vy, -speed() * 2.5 * 1.35);
      step();
      if (stepN === 4) {
        assert(w.arrival > 0 && w.p.vy < 0 && first.y < -140 && !danger);
        assert.equal(w.nodes.length, count);
      }
    }
    assert.equal(w.p.node, first, "the same perch catches free and boosted exits");
    assert.equal(w.p.sprung, tapAt !== null);
    assert(!w.charge && !w.p.pot.score && !w.p.pot.bounceN);
    leaveSky();
    assert.equal(w.arrival, null);
  }
`, arrivals);
console.log("Campaign and classic replay checks passed.");
