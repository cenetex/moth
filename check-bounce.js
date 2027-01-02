"use strict";

// The opening on this sky reaches star 8 before the hold can finish.
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { gameContext, replay, HOLD_STEPS, TAP_UNIT } = require("./replay");
const day = "2027-01-01";
const ctx = gameContext();
ctx.day = day;
ctx.assert = assert;

function run(ticks, id) {
  ctx.ticks = ticks;
  ctx.id = id;
  const flight = vm.runInContext(`(() => {
    DAY = day;
    nextDay = Infinity;
    selectBoard(false);
    reset();
    assert.equal(leapPrompt(), ticks < HOLD_STEPS ? "TAP TO LEAP" : "HOLD TO BOUNCE");
    const hits = [];
    classicLanding = (n, perfect, bounced) => hits.push([n.i, perfect, bounced]);
    for (let s = 0; s < 79; s++) step();
    keyDown(id, 0);
    assert.equal(w.p.node, null, "take off immediately");
    assert.equal(leapPrompt(), "HOLD TO BOUNCE");
    for (let s = 0; s < ticks; s++) {
      step();
      if (s === 11) assert.equal(w.p.contact.n.i, 8, "wait on the rim of a nearby star");
    }
    keyUp(id, ticks * STEP * 1000);
    while (w.stepN < 96) step();
    assert.equal(w.p.hops, 1);
    assert.equal(w.p.pot.score, 2);
    assert.equal(w.p.pot.bounceN, 0, "a star never spends a hole bounce");
    const bounced = ticks >= HOLD_STEPS;
    assert.equal(JSON.stringify(hits), JSON.stringify([[8, true, bounced]]));
    if (bounced) {
      assert.equal(w.p.node, null);
      assert.equal(w.p.from.i, 8);
      const m = w.p;
      assert((m.x - m.from.x) * m.vx + (m.y - m.from.y) * m.vy > 0);
    } else assert.equal(w.p.node.i, 8);
    while (w.p.state !== "dead" && w.stepN < 1500) step();
    assert.equal(w.p.state, "dead");
    assert.equal(leapPrompt(), bounced ? "TAP TO LEAP" : "HOLD TO BOUNCE");
    assert.equal(hits.filter(h => h[2]).length, +bounced, "one bounce per hold");
    return { taps: w.p.taps, lights: w.p.hops, score: w.p.pot.score };
  })()`, ctx);
  assert.deepEqual([...flight.taps], [79 + Math.min(ticks, HOLD_STEPS) * TAP_UNIT]);
  const verified = replay(day, flight.taps);
  assert(verified.dead);
  assert.equal(verified.used, 1);
  assert.equal(verified.score, flight.score);
  assert.equal(verified.lights, flight.lights);
}

run(HOLD_STEPS - 1, "Space");
run(HOLD_STEPS, 3);
const saved = new Map();
const storage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, String(value)) };
function reload() {
  const game = gameContext();
  game.localStorage = storage;
  game.assert = assert;
  vm.runInContext("selectBoard(false); reset()", game);
  return game;
}
const first = reload();
vm.runInContext(`(() => {
  assert.equal(leapPrompt(), "TAP TO LEAP");
  ghosting = true;
  act();
  ghosting = false;
  reset();
  assert.equal(leapPrompt(), "TAP TO LEAP", "a ghost launch leaves the hint alone");
  press();
  bounceOff(0, -1, 100, { free: true });
  assert.equal(leapPrompt(), "HOLD TO BOUNCE", "a hole rebound does not count");
  selectBoard(true);
  assert.equal(leapPrompt(), "TAP TO LEAP");
})()`, first);
vm.runInContext(`(() => {
  assert.equal(leapPrompt(), "HOLD TO BOUNCE", "a launch survives reload without a catch");
  keyDown("Enter", 0);
  clearKeys();
  assert.equal(w.p.hold, null, "a cancelled input cannot arm a later bounce");
  assert.equal(classicKey, null);
  assert.equal(leapPrompt(), "HOLD TO BOUNCE");
  const m = w.p;
  const n = mkNode(200, 100, 20);
  m.vx = -300;
  m.vy = 120;
  m.hold = { start: -HOLD_STEPS, ticks: HOLD_STEPS };
  let hit;
  classicLanding = (_, perfect, bounced) => { hit = [perfect, bounced]; };
  resolveStarContact(n, 12, 20, 0, STEP);
  assert.equal(hit.join(), "false,true", "a graze can reflect without a direct hit");
  assert.equal(m.vx, 300);
  assert.equal(m.vy, 120);
  assert.equal(m.hold, null);
  assert.equal(leapPrompt(), "TAP TO LEAP", "a held graze also teaches the bounce");
})()`, reload());
assert.equal(vm.runInContext("leapPrompt()", reload()), "TAP TO LEAP");
saved.clear();
saved.set("moth.classic.combos.v1", '{".":1}');
assert.equal(vm.runInContext("leapPrompt()", reload()), "HOLD TO BOUNCE");
saved.set("moth.classic.combos.v1", '{".":1,".-":1}');
assert.equal(vm.runInContext("leapPrompt()", reload()), "TAP TO LEAP");
