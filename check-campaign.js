"use strict";
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { gameContext, replay, worldReplay } = require("./replay");

// Recorded in Classic with the spiral sky.
const solo = replay("2026-12-26", [
  0, 34, 69, 211, 252, 267, 313, 351, 363, 420, 445, 492, 522, 562, 601, 645, 669, 718, 756, 824,
  874, 911, 955, 980, 1047, 1066, 1106, 1115, 1160, 1275, 1327, 1350, 1394, 1434, 1465, 1515, 1568, 1608, 1663,
]);
assert.deepEqual({ ...solo }, { dead: true, score: 72, lights: 53, used: 39, sim: 120 });
// Legacy room recorded on 3611029.
const friends = worldReplay("lanterns", 2, [
  [0, 0], [52, 0], [122, 1], [158, 1], [247, 1], [278, 0], [322, 0], [336, 0], [381, 0], [435, 0],
  [444, 1], [476, 1], [487, 0], [528, 1], [536, 0], [543, 1], [561, 0], [593, 1], [621, 0], [664, 1],
], 10000);
assert.deepEqual([friends.done, friends.pot, friends.hash, friends.steps, friends.sim], [true, 31, "db1ea864", 1811, 120]);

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
  assert.equal(PUBLIC_STAGES.map(s => s.id).join(), "night-1,night-2,jungle-1,jungle-2,jungle-3");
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
vm.runInContext(`
  unlockStages(7);
  selectStage(7);
  press();
  const s = signals[7];
  for (let i = 0; i < 100 && !w.p.node; i++) step();
  assert.equal(morseCalls[0].row.letter, "W");
  assert.equal(s.marks, "", "landing to start W leaves its dot for the player");
  for (const mark of [1, 2, 2]) {
    assert.equal(inputMark(), mark);
    keyDown("Space", 0);
    keyUp("Space", mark === 1 ? 60 : 300);
  }
  for (let i = 0; i < 400 && w.p.keyFlight; i++) step();
  assert.equal(s.index, 1);
  assert.equal(s.marks.length, 3);
  assert.equal(w.p.keyStreak, 3);
`, campaignContext());
storage.clear();
vm.runInContext(`
  press();
  assert.equal(morseCalls.length, 0, "launch waits for the first hit");
  const tickToCatch = () => {
    for (let i = 0; i < 100 && !w.p.node && !w.gate; i++) step();
    assert(w.p.node || w.gate);
  };
  tickToCatch();
  assert.equal(nextMark(), 2);
  assert(!signals[0].pairs.size, "the opening hit earns no half dash");
  assert.equal(signals[0].points, 0, "the opening hit gives no Morse points");
  assert.equal(keyFeedback(2, null).width, 24);
  assert.equal(keyFeedback(1, null).width, 8);
  assert.equal(keyFeedback(2, 0).width, 8);
  assert.equal(keyFeedback(2, DASH_MS / 2).width, 16);
  assert.equal(keyFeedback(2, DASH_MS * 2).width, 24);
  for (const ms of [0, DASH_MS - 1, DASH_MS, DASH_MS + 1000]) {
    const mark = ms < DASH_MS ? 1 : 2;
    assert.equal(keyFeedback(mark, ms).color, RATI.flareLight);
    assert.equal(keyFeedback(3 - mark, ms).color, RATI.mint);
  }
  const keyed = [], opening = morseCalls[0];
  assert.equal(opening.row.letter, "M");
  assert.deepEqual(opening.marks.map(m => Math.round(1000 * (m.end - m.at))), [300,300]);
  for (const mark of "--" + "---" + "-" + "....") {
    const expected = mark === "-" ? 2 : 1;
    assert.equal(nextMark(), expected);
    const node = w.p.node;
    keyDown("Space", 1000);
    assert.equal(morseCalls.at(-1), opening, "answering leaves the pattern intact");
    keyUp("Enter", 1020);
    assert.equal(w.p.node, node, "another release cannot key the mark");
    for (let i = 0; i < (expected === 2 ? 18 : 5); i++) step();
    keyUp("Space", expected === 2 ? 1300 : 1080);
    assert(w.p.keyFlight && w.p.boostTo);
    const streak = keyed.length + 1;
    assert.equal(w.p.keyStreak, streak);
    assert.equal(w.p.keyBurst.count, streak % 2 ? streak : streak - 1, "only odd streaks fan out");
    assert.equal(signals[0].points, 0, "a launch alone gives no points");
    tickToCatch();
    assert.equal(signals[0].points, Number(streak === 10), "only the final landing scores MOTH");
    assert.equal(w.p.keyStreak, streak, "automatic hops do not count as inputs");
    keyed.push(w.p.hops);
  }
  assert.deepEqual(morseCalls, [opening], "no O, T or H call on a clean chain");
  assert(w.gate && !nextMark());
  assert.equal(signals[0].index, 4);
  assert.equal(keyed.join(), "3,5,7,9,11,13,14,15,16,17", "every dash earns two centre hits, every dot one");
  assert.equal(campaignCleared(), 1);
  assert.equal(w.p.wordStreak, 1, "the final dot counts before the gate opens");
  draw = () => {};
  press();
  enterWormhole();
  flyThrough(16);
  assert.equal(w.stage, 1);
  assert.equal(w.p.wordStreak, 1, "a wormhole carries the count into MOON");
  assert.equal(signals[1].points, 0, "the next level starts a fresh score");
  assert(!w.p.phraseActive, "the next phrase waits for contact");
  assert.deepEqual(morseCalls, [opening], "no call on emergence");
  tickToCatch();
  assert.deepEqual(morseCalls, [opening], "the launch perch is not an active circle");
  assert(!signals[1].pairs.size, "a quiet arrival still leaves the opening dash untouched");
  press();
  assert.equal(w.p.wordStreak, 1, "the setup leap is free");
  land(mkNode(0, -400, 20), true, 0, 20, 0);
  const arrival = morseCalls.at(-1);
  assert.equal(arrival.row, signals[1].rows[0], "a new phrase calls on its first active hit");
  die("test");
  w.p.deadT = 1;
  press();
  assert.equal(w.p.wordStreak, 0, "a retry starts a fresh run");
  assert.deepEqual(morseCalls, [arrival], "retry waits for contact");
  tickToCatch();
  const finalCall = morseCalls.at(-1);
  assert.equal(finalCall.row, signals[1].rows[0], "the first hit in a new run calls M again");
  leaveSky();
  assert.equal(morseCalls.at(-1), finalCall);
  selectBoard(false);
  press();
  assert.equal(morseCalls.at(-1), finalCall, "Classic adds no letter calls");
`, campaignContext());
storage.clear();
vm.runInContext(`
  press();
  for (let i = 0; i < 100 && !w.p.node; i++) step();
  const s = signals[0], send = (mark, id) => {
    keyDown(id, 0);
    keyUp(id, mark === 2 ? 260 : 65);
  };
  const marks = [2,2,2,2,2,2,1,1,1,1];
  for (const [i, mark] of marks.entries()) {
    assert.equal(inputMark(), mark, "preview follows the typing cursor across letters");
    send(mark, i % 2 ? "Space" : 7);
  }
  assert.equal(keyQueue.length, 9);
  assert.equal(inputMark(), 0);
  send(1, 7);
  assert.equal(keyQueue.length, 9, "extra taps stay out of the next level");
  assert.equal(w.p.keyStreak, 1);
  assert(w.p.phraseActive, "buffered jumps keep the stars open");
  assert.equal(s.marks, "", "typing ahead earns no marks until landing");
  assert.equal(s.points, 0);
  for (let i = 0; i < 100 && w.p.hops < 2; i++) step();
  assert.equal(w.p.hops, 2);
  assert.equal(s.points, 0, "half a dash gives no credit");
  assert(w.p.buf <= 0, "queued taps do not trigger a free leap");
  for (let i = 0; i < 900 && !w.gate; i++) step();
  assert(w.gate && s.index === 4, "a buffered MOTH opens the wormhole");
  assert.equal(morseCalls.length, 1, "queued answers add no calls");
  assert.equal(w.p.hops, 17);
  assert.equal(s.points, 1, "a perfect MOTH scores once despite seventeen landings");
  assert.deepEqual(s.personal, { points: 1, streak: 1 });
  assert.equal(w.p.keyStreak, 10);
  assert.equal(w.p.wordStreak, 1);
  assert(!keyQueue.length && !keyPress);
`, campaignContext());
storage.clear();
vm.runInContext(`
  press();
  const played = [], ring = callLetter, errors = [];
  beep = (hz, duration) => { if (hz === 165) errors.push(duration); };
  callLetter = delay => {
    ring(delay);
    played.push(morseCalls.at(-1).row.letter);
  };
  const catchUp = () => {
    for (let i = 0; i < 150 && !w.p.node; i++) step();
    assert(w.p.node);
  };
  catchUp();
  keyDown(3, 0);
  keyUp(3, 300);
  keyDown("Enter", 320);
  catchUp();
  assert(keyPress && w.p.keyStreak === 1, "a hold survives landing");
  keyUp("Enter", 660);
  assert.equal(w.p.keyStreak, 2);
  const s = signals[0];
  for (const duration of [300,60]) {
    keyDown(1, 0);
    keyUp(1, duration);
  }
  assert.deepEqual(errors, [.11], "boop on release before the previous dash lands");
  assert(w.p.keyFlight && !inputMark() && !s.answers.slice(0, 3).includes("1"));
  assert.equal(s.answers[3], "1", "the miss belongs to the second mark in O");
  assert.equal(played.join(""), "M", "wait for earlier correct jumps before calling the retry");
  keyDown(1, 0);
  assert(!keyPress, "ignore further taps until the retry");
  keyUp(1, 300);
  const cue = queuedPosition();
  assert(cue.letter === 1 && cue.slot === 1, "hold the cue on the missed mark");
  for (let i = 0; i < 300 && w.p.keyFlight; i++) step();
  assert.equal(s.index, 1);
  assert.equal(s.marks.length, 2, "queued error on O keeps the completed M");
  assert.equal(s.points, 0, "a partial word has no score");
  assert.deepEqual(errors, [.11], "one low boop on the queued miss");
  assert(w.p.phraseActive, "a replay keeps the stars in view");
  assert.equal(played.join(""), "MO", "only the missed O is replayed");
  assert.equal(morseCalls.at(-1).row, s.rows[1]);
  assert.equal(morseCalls.at(-1).marks.length, 3);
  assert(!keyQueue.length && !w.p.keyStreak && w.p.canLift, "drop later inputs and keep recovery on a miss");
`, campaignContext());
storage.clear();
vm.runInContext(`
  press();
  for (let i = 0; i < 100 && !w.p.node; i++) step();
  keyDown(1, 0); keyUp(1, 300);
  keyDown(1, 0); keyUp(1, 60);
  land(mkNode(0, -600, 20), true, 0, 20, 0);
  land(mkNode(0, -800, 20, { power: "comet" }), true, 0, 20, 0);
  assert(w.p.charged && w.p.node, "a queued retry keeps the comet ready for a manual leap");
  assert(!signals[0].marks && !keyQueue.length && morseCalls.length === 2,
    "a comet finishing the preceding dash still resets and recalls M");
`, campaignContext());
storage.clear();
vm.runInContext(`
  press();
  for (let i = 0; i < 100 && !w.p.node; i++) step();
  for (let i = 0; i < 3; i++) {
    keyDown(2, 0);
    keyUp(2, 270);
  }
  keyDown("Space", 0);
  w.p.boostTo.gone = true;
  step();
  assert(!w.p.keyFlight && !keyPress && !keyQueue.length, "a lost target cancels pending Morse");
  assert(w.p.phraseActive, "a lost target clears inputs but keeps the answer visible");
  assert.equal(signals[0].points, 0, "cancelled flights give no credit");
  keyUp("Space", 300);
  assert.equal(w.p.keyStreak, 0);
`, campaignContext());
storage.clear();
vm.runInContext(`
  press();
  for (let i = 0; i < 100 && !w.p.node; i++) step();
  for (let i = 0; i < 2; i++) {
    keyDown("Space", 0);
    keyUp("Space", 280);
  }
  assert.equal(keyQueue.length, 1);
  die("lost during a queued dash");
  assert(!keyQueue.length && !inputMark());
  w.p.deadT = 1;
  keyDown("Space", 0);
  assert(soloCampaign && !keyPress && !w.p.keyFlight, "restart still works after a midflight death");
`, campaignContext());
storage.clear();
vm.runInContext(`
  const tones = [], replies = [];
  ac = {
    currentTime: 5, state: "running",
    createOscillator() {
      return { frequency: {}, connect() {}, stop(t) { this.end = t; },
        start(t) {
          this.at = t;
          if (this.frequency.value === 520) tones.push(this);
          if (this.frequency.value === 390) replies.push(this);
        }
      };
    },
    createGain() {
      return { connect() {}, gain: { setValueAtTime() {}, linearRampToValueAtTime() {},
        exponentialRampToValueAtTime() {}, cancelScheduledValues() {} } };
    }
  };
  const ms = t => Math.round(t * 1000);
  for (const [code, expected] of [["es", ".--."], ["ru", "--"], ["zh", "--..."]]) {
    const before = tones.length;
    setLang(code);
    assert.equal(tones.length, before, "browsing stages is silent");
    press();
    assert.equal(tones.length, before);
    for (let i = 0; i < 100 && !w.p.node; i++) step();
    assert.equal(tones.length, before + 1);
    const { row, marks } = morseCalls.at(-1);
    const tone = tones.at(-1);
    assert.equal(tone.at, marks[0].at);
    assert.equal(tone.end, marks.at(-1).end);
    let pattern = "";
    for (const [i, m] of marks.entries()) {
      if (i) {
        const gap = ms(m.at - marks[i - 1].end);
        assert.equal(gap, 100);
      }
      ac.currentTime = m.at - .01;
      assert.equal(calledMark(row), -1);
      ac.currentTime = m.at + .01;
      assert.equal(calledMark(row), i);
      pattern += ms(m.end - m.at) === 100 ? "." : "-";
    }
    assert.equal(pattern, expected);
    leaveSky();
    assert.equal(tone.end, marks.at(-1).end, "the last tone finishes on exit");
  }
  setLang("en");
  store(signals[0].key, "1");
  selectStage(0);
  press();
  for (let i = 0; i < 100 && !w.p.node; i++) step();
  const first = morseCalls.at(-1), tone = tones.at(-1);
  assert.equal(first.marks.map(m => m.i).join(), "1", "resume with only the unanswered dash");
  ac.currentTime = first.marks[0].at + .01;
  assert.equal(replies.length, 0, "launching and browsing have no key tone");
  keyDown("Space", 0);
  assert(keyPress && calledMark(first.row) === 1);
  assert.equal(replies[0].at, ac.currentTime, "the answer sounds at key down");
  keyDown("Space", 15);
  keyUp("Enter", 40);
  assert.equal(replies.length, 1);
  assert.equal(replies[0].end, undefined, "another key cannot silence the held note");
  ac.currentTime += .08;
  keyUp("Space", 80);
  assert.equal(ms(replies[0].end - replies[0].at), 88, "a wrong dot sounds for its hold plus the release");
  const retry = morseCalls.at(-1);
  assert.equal(tone.end, first.marks[0].end, "tapping preserves the whole sound");
  assert.equal(retry.row, first.row);
  assert.equal(retry.marks.map(m => m.i).join(), "0,1", "repeat both dashes after a wrong dot");
  assert.equal(signals[0].marks, "", "a wrong second mark restarts M");
  assert.deepEqual(retry.row.lit, ["",""]);
  assert.equal(store(signals[0].key), "");
  assert.equal(ms(tones.at(-1).at - tone.end), 300, "separate calls by three units");
  assert.equal(calledMark(first.row), 1, "the first call still lights up");
  for (const m of retry.marks) {
    ac.currentTime = m.at + .01;
    assert.equal(calledMark(retry.row), m.i);
  }
  leaveSky();
  assert.equal(tones.at(-1).end, retry.marks.at(-1).end);
  ac.currentTime = retry.until + .01;
  assert.equal(calledMark(retry.row), -1);
  assert.equal(morseCalls.length, 0);
  press();
  const catchStar = () => {
    for (let i = 0; i < 100 && !w.p.node; i++) step();
    assert.equal(nextMark(), 2);
  };
  catchStar();
  keyDown("Enter", 100);
  ac.currentTime += .32;
  assert.equal(replies[1].end, undefined, "the tone sustains past the dash threshold");
  keyUp("Enter", 420);
  assert.equal(ms(replies[1].end - replies[1].at), 328);
  assert.equal(replies.length, 2, "no extra tone on a correct release");
  catchStar();
  keyDown("Space", 700);
  ac.currentTime += .12;
  leaveSky();
  assert.equal(ms(replies[2].end - replies[2].at), 128, "leaving releases a held key");
  assert(!keyPress);
  selectBoard(false);
  keyDown("Space", 1000);
  assert.equal(replies.length, 3, "Classic never sounds the Morse key");
`, campaignContext());
storage.clear();
vm.runInContext(`
  const s = signals[0];
  store(s.key, "11111122");
  store(s.key + ".row", "11111122/2200");
  store(s.key + ".best", "3214");
  selectStage(0);
  press();
  for (let i = 0; i < 100 && !w.p.node; i++) step();
  assert.equal(nextMark(), 1);
  keyDown(1, 0);
  keyUp(1, 350);
  assert.equal(morseCalls.length, 2, "wrong dash repeats H");
  assert.deepEqual(morseCalls[1].marks.map(m => m.i), [0,1,2,3]);
  assert.equal(s.marks, "111111", "a miss on H keeps MOT");
  assert.equal(store(s.key), s.marks);
  assert(!store(s.key + ".row"));
  land(mkNode(0, -400, 20), true, 0, 20, 0);
  assert.equal(nextMark(), 1);
  assert.equal(s.marks, "111111", "the recovery star leaves all four dots of H to play");
  assert.equal(morseCalls.length, 2, "recovery keeps the existing retry call");
  beginSignal(s);
  assert.equal(s.index, 3);
  assert(s.rows[3].lit.every(mark => !mark), "the previous dots stay cleared after reload");
  assert.equal(s.best.join(""), "3214", "a reset keeps personal bests");
`, campaignContext());
storage.clear();
vm.runInContext(`
  setLang("zh");
  const s = signals[0], row = s.rows[0];
  const firstDigit = "12345";
  store(s.key, firstDigit);
  store(s.key + ".row", firstDigit + "/" + firstDigit.padEnd(row.needs.length, "0"));
  selectStage(0);
  press();
  for (let i = 0; i < 100 && !w.p.node; i++) step();
  assert.equal(nextMark(), 1);
  assert.deepEqual(morseCalls[0].marks.map(m => m.i), [5,6,7,8,9], "only the expanded second digit calls on resume");
  s.pairs.add("drift");
  keyDown(1, 0);
  keyUp(1, 350);
  const checkRetry = () => {
    assert.equal(s.marks, firstDigit, "a Chinese retry keeps the first digit");
    assert.equal(store(s.key), firstDigit);
    assert.deepEqual(row.lit.slice(0, 5).map(k => kindRank[k]), [1,2,3,4,5]);
    assert(!s.pairs.size && row.lit.slice(5).every(mark => !mark));
    assert.deepEqual(morseCalls.at(-1).marks.map(m => m.i), [5,6,7,8,9], "repeat the second digit from its first mark");
  };
  checkRetry();
  land(mkNode(0, -400, 20), true, 0, 20, 0);
  for (const duration of [60,60,300,60]) {
    keyDown(1, 0);
    keyUp(1, duration);
  }
  for (let i = 0; i < 300 && w.p.keyFlight; i++) step();
  assert(!keyQueue.length && !w.p.keyStreak, "a queued miss drops later inputs");
  assert.equal(s.points, 0, "a partial digit earns no point");
  assert.equal(morseCalls.length, 3);
  checkRetry();
  s.marks = "";
  beginSignal(s);
  checkRetry();
  assert.equal(s.points, 0, "neither saved colors nor a corrected Chinese digit inflate the score");
`, campaignContext());
storage.clear();
vm.runInContext(`
  press();
  for (let i = 0; i < 100 && !w.p.node; i++) step();
  keyTarget = () => null;
  keyDown(1, 0);
  keyUp(1, 300);
  assert.equal(morseCalls.length, 1, "a correct dash with no target is not a mistake");
`, campaignContext());
storage.clear();
vm.runInContext(`
  unlockStages(11);
  selectStage(10);
  press();
  const wait = () => {
    for (let i = 0; i < 100 && !w.p.node; i++) step();
    assert(w.p.node);
  };
  wait();
  const s = signals[10];
  for (let i = 0; i < 57; i++) {
    const mark = nextMark(), last = w.p.wordStreak, before = s.marks.length;
    assert(mark);
    keyDown(1, 0);
    for (let j = 0; j < (mark === 2 ? 18 : 5); j++) step();
    keyUp(1, mark === 2 ? 300 : 80);
    assert.equal(w.p.wordStreak, last, "releasing the key cannot credit a word");
    assert.equal(s.points, last);
    wait();
    assert.equal(w.p.wordStreak, last + Number(s.marks.length > before && !!s.beats[s.marks.length - 1].boundary));
    assert.equal(s.points, w.p.wordStreak, "a clean streak scores each word on landing");
    if (last !== w.p.wordStreak) {
      const hud = journeyLayout(.8), pose = wordPose(hud, hud.index, true);
      assert.equal(hud.target, s.index);
      for (const text of [0, hud.width]) {
        const focus = wordFocus(hud, pose, text);
        assert(Math.abs(focus) + pose.gap / 2 <= hud.width / 2, "the next word has a visible slot");
      }
    }
  }
  assert.equal(morseCalls.length, 1, "six clean words call only the first letter");
  assert.equal(w.p.wordStreak, 6, "THE ROOM IS FULL OF MOTHS");
  assert.equal(w.p.wordEnd, 20);
  const marks = s.marks;
  keyDown(2, 0);
  keyUp(2, nextMark() === 2 ? 80 : 300);
  assert.equal(w.p.wordStreak, 0);
  assert.equal(s.marks, marks, "a broken streak keeps decoded marks");
  const hit = () => recordSignal({ type: "plain", r: 20 }, 0);
  w.p.keyFlight = true;
  hit();
  breakRhythm();
  while (s.index < 22) hit();
  assert.equal(w.p.wordStreak, 0, "a partial word cannot start a new streak");
  assert.equal(s.points, 6, "a missed word leaves the six earned points intact");
  while (s.index < 26) hit();
  assert.equal(w.p.wordStreak, 1, "the next complete word starts a fresh streak");
  assert.equal(s.points, 7);
  w.p.pot.free = 0;
  const flight = w.p.pot.score;
  bounceOff(0, -1, speed());
  assert(w.p.pot.score < flight, "a rebound still costs flight energy");
  assert.equal(s.points, 7, "rebounds cannot spend Morse points");
`, campaignContext());
storage.clear();
vm.runInContext(`
  press();
  for (let i = 0; i < 100 && !w.p.node; i++) step();
  keyDown(7, 20);
  keyUp(7, 260);
  for (let i = 0; i < 100 && !w.p.node; i++) step();
  assert.equal(w.p.keyStreak, 1);
  assert.equal(signals[0].marks.length, 1);
  keyDown(7, 500);
  keyUp(7, 520);
  assert.equal(w.p.keyStreak, 0, "a wrong mark breaks the streak");
  assert.equal(signals[0].marks.length, 0);
  assert(!w.p.node && !w.p.keyFlight && !w.p.boostTo && w.p.canLift, "the wrong rhythm keeps the normal leap and recovery");
  assert.equal(signals[0].points, 0);
  leaveSky();
  selectBoard(false);
  keyDown("Enter", 10);
  assert.equal(w.p.state, "play");
  assert(!keyPress && !w.p.keyFlight, "classic launches on press");
`, campaignContext());
vm.runInContext(`
  selectStage(0);
  press();
  const s = signals[0];
  assert.equal(s.points, 0);
  assert.equal(s.answers.slice(0, 2).join(""), "21", "first attempts survive reload even with no lit marks");
  for (let i = 0; i < 100 && !w.p.node; i++) step();
  for (const mark of "------....") {
    keyDown(1, 0);
    keyUp(1, mark === "-" ? 300 : 70);
  }
  for (let i = 0; i < 900 && !w.gate; i++) step();
  assert(w.gate);
  assert.equal(s.points, 0, "replaying M cannot repay its missed dash");
  assert.equal(w.p.wordStreak, 0, "replaying a missed word cannot earn a clean streak");
  leaveSky();
  selectStage(0);
  assert.equal(s.points, 0, "replaying a completed level resets first attempts");
  assert(!s.personal, "an imperfect MOTH sets no record");
  assert.deepEqual(morseResult(["12", "22", "1"], "11221"), { points: 2, streak: 2 });
`, campaignContext());
storage.clear();
vm.runInContext(`
  press();
  for (let i = 0; i < 100 && !w.p.node; i++) step();
  keyDown(1, 0);
  keyUp(1, 60);
  leaveSky();
  selectStage(0);
  press();
  const s = signals[0];
  assert.equal(s.answers[0], "1");
  for (let i = 0; i < 100 && !w.p.node; i++) step();
  for (const mark of s.pattern[0]) {
    keyDown(1, 0);
    keyUp(1, mark === "2" ? 300 : 60);
  }
  for (let i = 0; i < 900 && !w.gate; i++) step();
  assert(w.gate && s.best.every(Boolean), "the repaired word keeps its colors and opens the gate");
  assert(!s.points && !w.p.wordStreak && !w.p.wordEnd, "a missed opening dash stays missed after re-entry");
`, campaignContext());
storage.clear();
vm.runInContext(`
  setLang("zh");
  unlockStages(3);
  selectStage(2);
  press();
  const s = signals[2];
  attempt(s, s.rows[0], 0, 3 - s.rows[0].needs[0]);
  w.p.keyFlight = true;
  for (let i = 0; i < s.pattern.length; i++) {
    while (s.index === i) recordSignal({ type: "plain", r: 20 }, 0);
    assert.equal(s.points, i);
    assert.equal(w.p.wordStreak, i, "Chinese starts a streak on the next clean character");
  }
`, campaignContext());
storage.clear();
vm.runInContext(`
  unlockStages(3);
  selectStage(2);
  press();
  const s = signals[2], hit = () => recordSignal({ type:"plain", r:20 }, 0);
  w.p.keyFlight = true;
  for (let i = 0; i < 6; i++) hit();
  assert.deepEqual(s.rows[1].lit, ["plain","plain","",""], "a keyed L follows dot dash dot dot");
  assert.equal(s.points, 1, "A counts before LAMP is complete");
  store(s.key + ".record", s.pattern.join(""));
  beginSignal(s);
  assert.equal(s.points, 1);
  assert.deepEqual(s.personal, { points: 2, streak: 2 }, "old mark records rescore by word");
  assert.deepEqual(s.rows[1].lit, ["plain","plain","",""], "resume in Morse order");
`, campaignContext());
storage.clear();
vm.runInContext(`
  const grades = [6,2,4,1,2];
  assert.equal(wordRank(grades, 0, 1), 6);
  assert.equal(wordRank(grades, 1, 4), 1, "LAMP takes its weakest personal letter");
  assert.equal(wordRank([2,0,2], 0, 3), 0, "missing records stay neutral");
  assert.equal(anthologyStart, 10);
  assert.equal(STAGES[anthologyStart].id, "swarth:1");
  assert.equal(versesStart, 515);
  assert(STAGES[versesStart - 1].word.endsWith("LET THOSE WHO HAVE A HEART TAKE IT TO HEART"));
  assert.equal(STAGES[versesStart].word, "I HAVE CROSSED");
  assert.equal(STAGES.length, 525);
  assert.equal(signals.filter(Boolean).length, 1, "only build Morse rows for visited stages");
  assert.equal(BOOK.length, 580);
  assert.deepEqual(BOOK.filter(s => !stageIds.has(s.id)).map(s => s.work.id).filter((id, i, all) => id !== all[i - 1]),
    [1,2,3,4,5,6,7,8].map(n => "ahli-" + n), "only the dedications stay in the book");
  assert(BOOK.every((s, i) => s.plate === i), "each page keeps the plate painted for it");
  const tones = new Map();
  for (const [i, stage] of STAGES.entries()) if (stage.work) {
    const poet = stage.work.id.split("-")[0], { kind, hue, accent } = skyFor(i), label = stageLabel(i);
    assert(stage.look.scenes.includes(kind), stage.id + " stays in its poet's landscape");
    assert(Math.abs(accent - stage.look.accent) <= 5);
    assert.equal(!!label.part, poet === "ahli", "only Ahlī carries the name of an act");
    tones.set(poet, stage.look);
  }
  assert.equal(tones.size, 10);
  const looks = [...tones.values()];
  looks.forEach((a, i) => looks.slice(i + 1).forEach(b => {
    const gap = Math.abs(a.accent - b.accent);
    assert(Math.min(gap, 360 - gap) > 10, "each poet has a colour of their own");
  }));
  assert.equal(levelNeeds(14).join(), "8", "Classic keeps its long streaks");
  assert.equal(new Set(STAGES.map(s => s.id)).size, STAGES.length);
  unlockStages(STAGES.length);
  const randomState = w.ra;
  const skiesSeen = new Set(), motifs = new Set();
  for (let i = 0; i < STAGES.length; i++) {
    const { kind, hue, accent, phase, drift, tilt } = skyFor(i);
    const look = [kind, hue, accent, phase, drift, tilt].join();
    assert(!skiesSeen.has(look), "distinct visible theme for " + STAGES[i].id);
    skiesSeen.add(look);
    motifs.add(kind);
  }
  assert.equal(motifs.size, landscapes.length);
  assert.equal(w.ra, randomState, "scenery leaves the next star alone");
  assert.equal(skyFor(-1), null, "Classic has no campaign art");
  WORLD = "test";
  assert.equal(skyFor(0), null, "shared skies keep their original art");
  WORLD = "";
  assert.equal(skyFor(0).kind, "wings");
  assert.equal(skyFor(1).kind, "moon");
  assert.equal(STAGES[7].seed, STAGES[8].seed);
  assert.notEqual(skyFor(7).kind, skyFor(8).kind);
  const costs = [16, 19, 21, 26, 30, 37, 39, 44, 53, 68];
  for (const [i, stage] of STAGES.entries()) {
    selectStage(i);
    const letters = stage.word.replaceAll(" ", "");
    assert.equal(signals[i].rows.map(row => row.letter).join(""), letters);
    const { rows, beats } = signals[i];
    for (const row of rows)
      assert.equal(row.needs.join(), Array.from(MORSE[row.letter], m => m === "-" ? 2 : 1).join(),
        "each Worlds dash is an independent pair");
    const cost = rows.reduce((n, row) => n + row.needs.reduce((a, b) => a + b), 0);
    assert(cost > 0);
    if (stage.previous) {
      const { word, offset } = stage.previous;
      assert.equal(word.replaceAll(" ", "").slice(offset, offset + stage.excerpt.replaceAll(" ", "").length), stage.excerpt.replaceAll(" ", ""));
    }
    if (!stage.work) assert(cost <= 68 && letters.length <= 18 && stage.word.length <= 22 && stage.word.split(" ").length <= 5, stage.word);
    if (i < openingLength) assert.equal(cost, costs[i]);
    if (!i || i === versesStart || stage.plate % 10 === 0) assert(stage.plain);
    const rhythm = beats.map(b => (b.gap === 160 ? "." : "-") + (b.boundary ? " / " : b.rest ? " " : ""));
    assert.equal(rhythm.join(""), stage.word.split(" ").map(word => Array.from(word, c => MORSE[c]).join(" ")).join(" / ") + " / ",
      "the sky follows every letter and word break");
    for (let k = 0; k < beats.length; k++) {
      const beat = beats[w.shell % beats.length], r = w.front, count = w.nodes.length;
      addShell();
      assert.equal(w.front - r, beat.gap);
      const stars = w.nodes.slice(count);
      assert(stars.length && stars.every(n => Math.abs(n.d - w.front) <= beat.gap / 2 + 11),
        "each signal places stars within its beat");
    }
  }
`, campaignContext());
storage.clear();
const flight = campaignContext();
flight.taps = [
  [30, 134, 190, 247, 281, 315, 364, 407, 445, 488, 534, 556, 585, 601, 637, 652, 678, 722],
  [57, 99, 139, 159, 206, 250, 275, 310, 330, 371, 400, 445, 469, 492, 513, 553, 576, 631, 680, 724],
  [61, 87, 133, 171, 219, 272, 303, 313, 362, 396, 444, 502, 554, 590, 611, 669, 704, 746, 770, 794, 833,
   858],
  [58, 96, 136, 164, 204, 283, 324, 352, 387, 433, 479, 511, 535, 546, 596, 627, 669, 698, 724, 761, 792,
   835, 850, 892, 924, 968, 1001, 1015, 1047, 1079, 1132],
  [57, 95, 137, 172, 231, 255, 296, 337, 373, 392, 421, 439, 470, 594, 606, 622, 667, 693, 711, 746, 771,
   804, 844, 868, 895, 938, 955, 980, 1014, 1049, 1075, 1099],
  [57, 97, 155, 175, 209, 258, 363, 400, 441, 492, 548, 572, 605, 639, 673, 696, 743, 788, 810, 833, 876,
   898, 918, 974, 997, 1019, 1040, 1085, 1114, 1152, 1199, 1219, 1266, 1287, 1328, 1351, 1387, 1483, 1498, 1547, 1568, 1617,
   1675, 1722, 1733, 1766],
  [55, 100, 150, 171, 192, 236, 255, 292, 311, 352, 386, 417, 448, 496, 534, 565, 603, 643, 655, 697, 721,
   761, 842, 891, 940, 963, 1063, 1100, 1159, 1202, 1226, 1244, 1285, 1307, 1350, 1384, 1419, 1449, 1474, 1502, 1518, 1542,
   1583, 1603, 1635, 1653, 1691],
  [56, 97, 154, 186, 242, 265, 320, 364, 393, 428, 468, 503, 535, 550, 571, 595, 643, 686, 713, 751, 762,
   803, 833, 850, 897, 943, 977, 1025, 1051, 1086, 1131, 1177, 1232, 1299, 1329, 1349, 1398, 1443, 1468, 1517, 1547, 1593,
   1624, 1659, 1693, 1706, 1746, 1769],
  [56, 97, 154, 186, 242, 265, 320, 364, 393, 428, 468, 503, 535, 550, 571, 595, 643, 686, 713, 751, 762,
   803, 833, 850, 897, 943, 977, 1025, 1051, 1086, 1131, 1177, 1232, 1301, 1344, 1378, 1407, 1446, 1495, 1600, 1636, 1699,
   1738, 1753, 1768, 1782, 1835, 1867, 1882, 1910, 1957, 2004, 2032, 2049, 2167, 2196, 2220, 2300, 2345, 2369, 2402],
  [56, 115, 166, 214, 247, 280, 300, 339, 381, 430, 460, 476, 513, 537, 581, 602, 631, 654, 687, 727, 759,
   802, 839, 866, 903, 935, 976, 1074, 1094, 1121, 1147, 1185, 1249, 1279, 1299, 1341, 1374, 1403, 1443, 1468, 1520, 1540,
   1558, 1603, 1625, 1685, 1739, 1845, 1901, 1931, 1976, 2032, 2053, 2092, 2128, 2170, 2187, 2226, 2251, 2290, 2327, 2386, 2423,
   2458, 2473, 2521, 2569, 2594, 2630, 2671, 2700, 2751, 2819, 2889, 2952]
];
vm.runInContext(`
  draw = () => {};
  let clock = 0;
  for (const [i, goal] of STAGES.slice(0, openingLength).entries()) {
    assert.equal(w.stage, i);
    assert.equal(w.charge, 0);
    if (i === 0) {
      assert.equal(w.p.state, "ready");
      for (let j = 0; j < taps[0][0]; j++) frame(clock += 1000 / 60);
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
    for (let j = 0; j < 6000 && !w.gate && soloCampaign; j++) {
      if (i < 2) assert(w.nodes.every(n => n.type === "plain" && !n.power && !n.gold && !n.con),
        goal.word + " uses plain stars throughout");
      if (w.stepN === taps[i][cursor]) { press(); cursor++; }
      frame(clock += 1000 / 60);
    }
    assert(w.gate && !tunnel && signals[i].index === signals[i].rows.length, goal.id + " opens on a complete phrase");
    assert.equal(cursor, taps[i].length);
    assert(soloCampaign && !daily && !WORLD && w.moths.length === 1);
    assert.equal(campaignCleared(), i + 1);
    assert(JSON.parse(store(campaignKey)).includes(goal.id), "the line unlock survives a reload");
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
    assert.equal(tunnel.passage.stage, i);
    assert.deepEqual(tunnel.passage.lines, [goal.word + (goal.question ? "?" : "")]);
    for (let j = 0; j < 170 && tunnel; j++) frame(clock += 100);
    assert(!tunnel);
  }
  assert(soloCampaign && w.stage === openingLength && campaignCleared() === openingLength);
  assert.equal(STAGES[w.stage].word, "THE ROOM IS FULL OF MOTHS IN THEY COME LIKE SIGHS FROM THE WARM EVENING DYING OF LOVE");
  leaveSky();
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
  assert.equal(campaignCleared(), openingLength);
  selectStage(0);
  press();
  w.charge = 10000;
  for (let i = 0; i < 15; i++) brush(mkNode(0, -400, 20), 0, 20, 0);
  assert.equal(signals[0].index, 3);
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
storage.clear();
vm.runInContext(`
  unlockStages(2); selectStage(2); press();
  const s = signals[2];
  const hit = (type, cr = 0) => land(mkNode(0, -400, 20, { type }), !cr, cr, 20, 0);
  hit("plain");
  hit("drift");
  hit("plain"); hit("drift");
  assert(s.pairs.has("plain") && s.pairs.has("drift"), "two colors can wait on one dash");
  hit("drift", 8);
  assert(s.pairs.has("plain") && !s.pairs.has("drift"), "a graze breaks just its color");
  hit("plain");
  assert.equal(s.best[0], kindRank.drift, "highest mark colors A even when its last pair is plain");
  hit("drift");
  assert.equal(s.best[1], 0, "unfinished letters have no record");
`, campaignContext());
vm.runInContext(`
  unlockStages(2); selectStage(2); press();
  const s = signals[2];
  assert.equal(s.best.join(""), "20000");
  assert.equal(s.rows[1].lit[0], "drift", "a saved dot keeps its color");
  const plain = () => land(mkNode(0, -400, 20), true, 0, 20, 0);
  plain();
  assert.deepEqual(s.rows[1].lit, ["drift","","",""], "resuming leaves the saved dot alone");
  for (let i = 0; i < 4; i++) plain();
  assert.equal(s.best[1], kindRank.drift);
  while (s.index < s.rows.length) plain();
  leaveSky(); selectStage(2); press();
  plain(); plain(); plain(); plain();
  assert.equal(s.best[0], kindRank.drift, "a lower replay cannot dim a letter");
`, campaignContext());
storage.clear();
vm.runInContext(`
  unlockStages(3); selectStage(3); press();
  const s = signals[3];
  const point = (k, cr = 0) => land(w.sign.pts[k], !cr, cr, 20, 0);
  function completeFigure(graze = -1) {
    addSign();
    for (const [i, k] of w.sign.z.o.entries()) point(k, i === graze ? 12 : 0);
  }
  addSign();
  const [first, ...rest] = w.sign.z.o;
  point(first);
  assert(!s.marks && !s.pairs.size, "a single constellation point gives no Morse credit");
  rest.forEach(k => point(k));
  assert.equal(s.marks, "6", "a full head-on constellation earns one dot");
  completeFigure(1);
  assert.equal(s.marks, "6", "a grazed figure does not count");
  completeFigure();
  assert.equal(s.best[0], 6);
  assert.equal(s.rows[1].letter, "T");
  completeFigure();
  assert(s.pairs.has("sign") && !s.best[1]);
  completeFigure(0);
  assert(!s.pairs.has("sign"), "an off-center constellation point breaks the constellation chain");
  completeFigure();
  const touch = (type, cr = 0) => land(mkNode(0, -400, 20, { type }), !cr, cr, 20, 0);
  touch("plain"); touch("fade"); touch("plain", 8);
  assert(s.pairs.has("sign") && s.pairs.has("fade") && !s.pairs.has("plain"));
  completeFigure();
  assert.equal(s.best[1], 6, "two complete figures earn the dash across other colors");
  assert(s.pairs.has("fade"), "completing another color leaves fade waiting");
  assert.equal(s.points, 0, "unkeyed hits earn colors without Morse points");
`, campaignContext());
storage.clear();
vm.runInContext(`
  unlockStages(2); selectStage(2); press();
  const s = signals[2];
  store(s.key, "1112");
  beginSignal(s);
  assert.deepEqual(s.rows[1].lit, ["plain","","drift",""], "an old dots-first save keeps its earned marks");
  const hit = () => recordSignal({type:"plain", r:20}, 0);
  hit(); hit();
  beginSignal(s);
  assert.deepEqual(s.rows[1].lit, ["plain","plain","drift",""], "fill the earliest gap before moving ahead");
  hit();
  assert.equal(s.index, 2);
  assert.equal(s.best[1], kindRank.drift);
`, campaignContext());
storage.clear();
const retry = campaignContext();
vm.runInContext(`
  unlockStages(STAGES.length);
  selectStage(2);
  press();
  const hit = () => land(mkNode(0, -400, 20), true, 0, 20, 0);
  const goal = signals[2];
  for (let i = 0; i < 6; i++) hit();
  assert.equal(goal.index, 1, "A is complete before L starts");
  assert.deepEqual(goal.rows[1].lit, ["plain","","",""], "the dash of L must precede its last two dots");
  assert.equal(goal.pairs.size, 1);
  const perch = w.p.node;
  land(perch, true, 0, 20, 0);
  assert.equal(goal.pairs.size, 1, "revisits cannot advance a streak");
  die("test");
  w.p.deadT = 1;
  press();
  assert.equal(goal.index, 1);
  assert(goal.rows[1].lit.filter(Boolean).length === 1 && !goal.pairs.size, "retry keeps groups, never a partial streak");
  hit();
`, retry);
const restored = campaignContext();
vm.runInContext(`
  unlockStages(STAGES.length);
  selectStage(2);
  press();
  const goal = signals[2];
  assert.equal(goal.index, 1);
  assert(goal.rows[1].lit.filter(Boolean).length === 1 && !goal.pairs.size);
  w.p.pot.score = w.charge = 500;
  step();
  assert(!w.gate, "points cannot open a Worlds wormhole");
  const hit = () => land(mkNode(0, -400, 20), true, 0, 20, 0);
  hit();
  assert(!goal.pairs.size, "resuming a dash requires both hits");
  hit(); hit();
  assert.deepEqual(goal.rows[1].lit, ["plain","plain","",""], "two fresh hits complete the dash after a reload");
  hit(); hit();
  assert.equal(goal.index, 2, "the last two dots finish L before the next A");
`, restored);
vm.runInContext(`
  unlockStages(1); selectStage(1); press();
  const m = signals[1].rows[0];
  const catchStar = (cr = 0) => land(mkNode(0, -400, 20), !cr, cr, 20, 0);
  catchStar(); catchStar(); catchStar(); catchStar(); catchStar(9);
  assert(m.lit[0] && !m.lit[1] && !signals[1].pairs.size, "a graze keeps the first dash and breaks the next pair");
`, campaignContext());
vm.runInContext(`
  unlockStages(1); selectStage(1); press();
  const goal = signals[1];
  assert(goal.rows[0].lit[0] && !goal.rows[0].lit[1], "reload restores one completed dash of M");
  for (let i = 0; i < 3; i++) land(mkNode(0, -400, 20, { type: "drift" }), true, 0, 20, 0);
  assert.equal(goal.index, 1, "a different kind of pair finishes M");
`, campaignContext());
storage.clear();
vm.runInContext(`
  unlockStages(openingLength);
  assert.equal(campaignIndex(), 10, "the opening chapter leads straight into the book");
  selectStage(11);
  assert.equal(campaignIndex(), 10, "the second page stays locked");
  selectStage(10);
  press();
  const first = signals[10];
  const hits = first.rows.flatMap(r => r.needs).reduce((a,b) => a + b, 0);
  for (let i = 0; i < hits; i++) recordSignal({type:"plain", r:20}, 0);
  step();
  assert(w.gate && campaignCleared() === 11, "the first new line opens its own wormhole");
`, campaignContext());
const oldSave = gameContext();
oldSave.assert = assert;
const oldStorage = new Map();
oldSave.localStorage = { getItem: k => oldStorage.get(k), setItem: (k, v) => oldStorage.set(k, String(v)) };
vm.runInContext(`
  const stage = STAGES[13];
  assert.equal(stage.excerpt, "A TROUBLING BURNT PERFUME");
  const old = worldsKey + "groups." + stage.id + "." + stage.previous.word;
  store(old + ".best", "1".repeat(63) + "46" + "1".repeat(20));
  store(old, "4111"); // T H gives one pair and three single hits.
  unlockStages(13);
  selectStage(13);
  const s = signalFor(13);
  assert.equal(s.marks, "4111", "the old full line still begins the page");
  assert.equal(s.best.slice(63, 65).join(""), "46", "records retain their original positions");
  assert.equal(s.index, 1);
  assert.equal(campaignCleared(), 13);
  press();
  while (s.index < s.rows.length) recordSignal({type:"plain", r:20}, 0);
  step();
  assert(w.gate && cleared(13));
  leaveSky();
  signals[13] = null;
  selectStage(13, true);
  assert.equal(signals[13].marks, "", "the old save cannot refill a replay");
  assert.equal(reading.lines[0].line, "Their wings, where some wicked angel");
  assert.equal(reading.lines.length, 3);
`, oldSave);
const library = gameContext();
library.assert = assert;
vm.runInContext(`
  const book = STAGES.slice(anthologyStart, versesStart);
  const works = book.filter(s => !s.page).map(s => s.work);
  assert.equal(works.length, 62);
  assert.deepEqual(works.filter(w => w.id.startsWith("ahli")).map(w => +w.id.slice(5)), Array.from({ length: 36 }, (_, i) => i + 9),
    "Ahlī's story stays in order");
  const after = id => works[works.findIndex(w => w.id === id) - 1].id;
  assert.equal(after("onofri"), "ahli-22");
  assert.equal(after("shiki"), "ahli-43");
  assert.equal(new Set(book.map(s => s.word)).size, 505);
  for (const [index, s] of book.entries()) {
    const [english, , quote] = s.work.pages[s.page];
    assert(english.join(" ").includes(quote), "quote from page " + (index + 1));
    assert.equal(s.excerpt, quote.toUpperCase().replace(/[’']/g, "").replace(/[^A-Z]+/g, " ").trim());
    assert.equal(s.word, morseWords(english.join(" ")));
    assert.equal(s.question, english.at(-1).endsWith("?"));
    for (const width of [320, 390, 768]) {
      const u = Math.min(width / 400, 1.6);
      const room = width - 2 * journeyBack(u);
      const ends = phraseLines(anthologyStart + index, room, u);
      let first = 0;
      for (const end of ends) {
        const row = signalFor(anthologyStart + index).words.slice(first, end).join(" ");
        const layout = signalFor(anthologyStart + index).codeLayout;
        assert(row.length && layout.spans[ends.indexOf(end)] * u <= room + .01, row);
        assert.equal(layout.columns.slice(first, end).map(c => c.height).join(","),
          row.split(" ").map(word => word.length).join(","));
        first = end;
      }
      assert.equal(first, s.word.split(" ").length);
      const active = signalFor(anthologyStart + index);
      for (const at of [0, Math.floor(active.rows.length / 2), active.rows.length - 1]) {
        active.index = at;
        const { start, count, letter, ends: windowEnds } = visibleLines(anthologyStart + index, room, u);
        const end = active.words.slice(0, windowEnds[start + count - 1]).join("").length;
        assert(count <= 4 && letter <= at && at < end, "the active letter stays in the trail preview");
      }
      active.index = 0;
    }
  }
  const counts = [18,8,16,16,18,14,3,33, ...Array(18).fill(4),
    ...[24,15,6,19,15,23,29,13,15,23,16,23,18,15,18,29,22,24,35,29,19,19,15,38,43,
      22,21,27,23,39,17,17,15,21,26,26,28,35,13,24,17,36,33,22].map(n => 2*n)];
  assert.equal(counts.slice(26).reduce((a,b) => a+b) / 2, 1007);
  const lineCounts = new Map(anthology().map((work, i) => [work.id, counts[i]]));
  unlockStages(anthologyStart);
  selectStage(anthologyStart - 1, true);
  assert.equal(reading.lines.at(-1).line, "THE MOON CALLS ME HOME");
  assert.equal(reading.title, "Moth Worlds");
  assert(!adjacentPage(1), "locked translations stay hidden");
  returnToTrail();
  assert.equal(campaignIndex(), anthologyStart);
  selectStage(anthologyStart);
  press();
  const first = signals[w.stage];
  for (const hits of first.rows.flatMap(r => r.needs))
    for (let n = 0; n < hits; n++) recordSignal({type:"plain", r:20}, 0);
  step();
  assert(w.gate && campaignCleared() === anthologyStart + 1);
  leaveSky();
  selectStage(anthologyStart, true);
  assert.equal(reading.page, 0);
  assert(!adjacentPage(1), "the next page of this same poem is still locked");
  showPage(true);
  assert.equal(reading.page, 0);
  assert(!adjacentPage(1));
  returnToTrail();
  unlockStages(versesStart);
  selectStage(anthologyStart - 1, true);
  let pages = 0;
  for (const work of works) {
    let lines = 0;
    for (const [page, [english, original]] of work.pages.entries()) {
      adjacentPage(1)();
      assert.equal(reading.work, work);
      assert.equal(reading.page, page);
      assert.equal(reading.start, anthologyStart + pages);
      assert.equal(reading.lines.map(r => r.line).join(), english.join());
      assert.equal(english.length, original.length);
      assert(english.every(l => /[a-zA-Z]/.test(l)) && original.every(l => l.trim()));
      showPage(true);
      assert.equal(reading.lines.map(r => r.line).join(), original.join());
      showPage(false);
      lines += english.length;
      pages++;
    }
    assert.equal(lines, lineCounts.get(work.id), work.id);
  }
  assert(!adjacentPage(1), "the book does not reveal a locked stanza");
  unlockStages(STAGES.length);
  for (let i = versesStart; i < STAGES.length; i += stanzaLength) {
    adjacentPage(1)();
    assert.equal(reading.start, i);
    assert.deepEqual(reading.lines.map(r => r.line), STAGES.slice(i, i + stanzaLength).map(s => s.word));
  }
  assert.equal(reading.lines.at(-1).line, "SWINGS WIDE");
  assert(!adjacentPage(1));
  for (let i = STAGES.length - stanzaLength; i >= versesStart; i -= stanzaLength) adjacentPage(-1)();
  assert.equal(reading.start, versesStart - 1);
  assert.equal(reading.work.id, "ahli-44");
  while (pages--) adjacentPage(-1)();
  assert.equal(campaignIndex(), openingLength - 1);
  assert.equal(reading.title, "Moth Worlds");
  assert(!adjacentPage(-1));
  assert.equal(reading.lines.at(-1).line, "THE MOON CALLS ME HOME");
  returnToTrail();
  assert(!reading && !soloCampaign);
  assert.equal(campaignIndex(), anthologyStart, "return to the stage selected before reading");
`, library);
vm.runInContext(`
  draw = () => {};
  for (const delay of [0, 50, 86, 90, 120]) {
    selectStage(0);
    for (let i = 0; i < delay; i++) step();
    const target = aimPath();
    press();
    for (let i = 0; i < 90 && !w.p.node; i++) step();
    assert(w.p.node && (delay === 86 || target), "a close graze may omit the target");
    if (target) assert.equal(target, w.p.node, "the preview points at the actual catch");
    leaveSky();
  }
  selectStage(0); press();
  const inner = w.nodes.filter(n => n.d < 200);
  const outer = w.nodes.filter(n => n.d > 400 && n.d < 680);
  const radii = outer.map(n => n.d);
  assert(Math.max(...radii) - Math.min(...radii) > 100, "the opening dash spreads across radii");
  const start = inner.map(n => Math.atan2(n.y, n.x) + camRot);
  for (let i = 0; i < 90; i++) step();
  assert(!w.gate && w.p.node && inner.length >= 4);
  inner.forEach((n, i) => {
    const arc = Math.atan2(n.y, n.x) + camRot - start[i];
    assert(Math.atan2(Math.sin(arc), Math.cos(arc)) > 1 && n.d < 150,
      "inner stars turn over a radian on screen during ordinary play");
  });
  const gaps = inner.map(n => n.d);
  assert(Math.max(...gaps) - Math.min(...gaps) > 25, "the stars approach the rim at different times");
`, campaignContext());
vm.runInContext(`
  draw = () => {};
  selectStage(0); press();
  w.nodes = [];
  const shell = Array.from({ length: 12 }, (_, i) => {
    const a = TAU * i / 12;
    return mkNode(360 * Math.cos(a), 360 * Math.sin(a), 30);
  });
  openWormhole();
  const seed = w.ra;
  const turns = shell.map(() => 0), arrivals = new Set();
  for (let step = 1; step <= 90; step++) {
    const before = shell.map(n => [n.x, n.y]);
    drainSky(STEP);
    shell.forEach((n, i) => {
      const [x, y] = before[i];
      if (far(x, y) <= w.hz) return;
      assert(far(n.x, n.y) < far(x, y), "the spiral always closes in");
      const angle = Math.atan2(x * n.y - y * n.x, x * n.x + y * n.y);
      assert(angle > 0, "every star turns with the disc");
      turns[i] += angle;
      if (far(n.x, n.y) <= w.hz) arrivals.add(step);
    });
    if (step === 30) {
      const radii = shell.map(n => far(n.x, n.y));
      assert(Math.max(...radii) - Math.min(...radii) > 70, "equal-radius stars separate into streams");
    }
  }
  assert(turns.every(a => a > Math.PI), "stars sweep at least half a turn into the hole");
  assert(arrivals.size >= 8, "the shell reaches the rim in staggered beats");
  assert.equal(w.ra, seed);
`, campaignContext());
vm.runInContext(`
  draw = () => {};
  selectStage(0); press();
  assert.equal(horizonFlow().power, 0);
  openWormhole();
  assert.equal(horizonFlow().power, 0, "opening starts on the original horizon");
  w.gate.age = 1;
  const charged = horizonFlow();
  assert.equal(charged.power, 1);
  assert.equal(charged.depth, 0, "the sky stays open while the moth can still fly");
  enterWormhole();
  assert.deepEqual(horizonFlow(), charged, "contact continues the existing light and rotation");
  flyThrough(FLIGHT_SECONDS * CROSS + 1e-8);
  assert.equal(w.stage, 1);
  assert(horizonFlow().depth > .999);
  assert.equal(horizonFlow().hue, skyFor(1).hue);
  flyThrough(FLIGHT_SECONDS);
  assert(tunnel && !reading && !menu.hits.length, "the earned line stays in the crossing without opening the reader");
  assert.deepEqual(tunnel.passage.lines, ["MOTH"]);
  keyDown("Space", 1000);
  flyThrough(FLIGHT_SECONDS);
  assert(!tunnel && w.p.sprung, "the normal boost leaves the verse and springs off the next rim");
  const exit = horizonFlow();
  assert.equal(exit.depth, 0);
  assert.equal(exit.power, 1, "the stars emerge from the same active rim");
  for (let i = 0; i < 55; i++) step();
  assert.equal(horizonFlow().power, 0, "the new hole settles");
`, campaignContext());
const arrivals = campaignContext();
vm.runInContext(`
  draw = () => {};
  assert.equal(savedLines().length, 11, "the new line was banked");
  unlockStages(STAGES.length);
  for (let stage = 1; stage < STAGES.length; stage++) for (const tapAt of [-1, 0, SPRING, null]) {
    selectStage(stage - 1);
    press();
    w.nodes = [];
    openWormhole();
    enterWormhole();
    assert.equal(tunnel.hue, skyFor(stage).hue);
    if (tapAt === -1) { press(); press(); }
    for (let i = 0; i < 40 && tunnel; i++) flyThrough(1 / 60);
    if (tapAt === -1) assert(!tunnel, "a buffered boost keeps the short crossing");
    if (tunnel) flyThrough(16);
    assert(!tunnel, "an unattended passage always advances");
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
  selectStage(STAGES.length - 1);
  press();
  assert.equal(STAGES[w.stage].word, "SWINGS WIDE");
  openWormhole();
  enterWormhole();
  flyThrough(FLIGHT_SECONDS);
  assert.deepEqual(tunnel.passage.lines, ["SWINGS WIDE"], "the final line survives the return to the trail");
  for (let i = 0; i < 160 && tunnel; i++) flyThrough(.1);
  assert(!tunnel);
  assert(daily && !soloCampaign && results.worlds && campaignCleared() === STAGES.length);
`, arrivals);
storage.clear();
vm.runInContext(`
  const pen = new Proxy(() => {}, { get: () => pen, apply: () => pen });
  Object.setPrototypeOf(g, pen);
  const measure = g.measureText;
  g.measureText = s => ({ width: s.length });
  assert.deepEqual(wrapVerse("迎火不回头，便能与烛合为一体。", "zh", "20px serif", 11),
    ["迎火不回头，", "便能与烛合为一体。"], "a necessary break falls at the pause");
  assert.deepEqual(wrapVerse("书成。（894）", "zh", "20px serif", 6),
    ["书成。", "（894）"], "the book date stays together");
  const lines = pageText(STAGES.find(s => s.id === "onofri:2"), false).verse;
  assert.deepEqual(wrapVerse(lines.at(-1), "en", "20px serif", 32, 2),
    ["if this is how the human soul", "seeks happiness."], "prefer to keep the noun phrase intact");
  g.measureText = s => ({ width: s.length * parseFloat(g.font) * .45 });
  const page = fitVerse(lines, "en", 440, 300, 30);
  assert.deepEqual(page.rows, lines.map(line => [line]), "the four lines of The Moth stay intact");
  assert(page.size >= 20 && page.width <= 440 && page.height <= 300);
  const narrow = fitVerse(lines, "en", 240, 240, 22);
  assert(narrow.extra > 0 && narrow.continuation < narrow.leading);
  assert.deepEqual(narrow.rows.map(row => row.join(" ")), lines);
  const ink = [], fill = g.fillText;
  g.fillText = (line, x, y) => ink.push({ x, y });
  for (const direction of ["ltr", "rtl"]) {
    g.direction = direction;
    ink.length = 0;
    paintVerse(narrow, 120, 0);
    assert.equal(ink[0].x, ink[narrow.rows[0].length].x, "original lines share a margin");
    assert.equal(ink[1].x - ink[0].x, direction === "rtl" ? -narrow.indent : narrow.indent);
    assert(ink.at(-1).y < narrow.height);
  }
  g.fillText = fill;
  g.measureText = measure;
  let painted;
  drawPassage = (page, opacity) => { if (opacity > 0) painted = page; };
  for (const code of languages) {
    setLang(code);
    unlockStages(anthologyStart);
    selectStage(anthologyStart);
    press();
    openWormhole();
    enterWormhole();
    painted = null;
    flyThrough(0);
    assert.equal(w.stage, anthologyStart, "a repeated frame timestamp cannot advance the crossing");
    flyThrough(FLIGHT_SECONDS);
    assert.equal(w.stage, anthologyStart + 1);
    assert.equal(painted.stage, anthologyStart);
    assert.equal(painted.code, code);
    assert.deepEqual(painted.lines, pageText(STAGES[anthologyStart], false).verse,
      "the crossing paints the full page just earned in the active language");
    assert(!cleared(w.stage), "entering the next sky does not unlock its page");
    press();
    flyThrough(FLIGHT_SECONDS);
    assert(!tunnel);
    leaveSky();
  }
`, campaignContext());
storage.clear();
vm.runInContext(`
  assert.equal(localized.size, STAGES.length + 75);
  assert.equal(MORSE.Ñ, "--.--");
  assert.equal(MORSE.Ё, MORSE.Е);
  assert.equal(MORSE.Ъ, MORSE.Ь);
  assert.equal(MORSE.Ш, "----");
  assert.equal(telegraph.get("飞"), "7378");
  assert.equal(telegraph.get("亮"), "0081");
  assert.equal(letterCodes("亮").join(" "), "- - -.. .-");
  g.measureText = text => ({ width: text.length * 8 });
  const first = ["MOTH", "POLILLA", "飞蛾", "МОТЫЛЁК"];
  const sky = w.nodes.map(n => [n.x,n.y]);
  for (const [k, code] of languages.entries()) {
    setLang(code);
    assert.equal(campaignCleared(), 0);
    assert.equal(levelText(STAGES[0]), first[k]);
    assert.deepEqual(w.nodes.map(n => [n.x,n.y]), sky, "one opening sky in every language");
    const pattern = [/^[A-Z ]+$/, /^[A-ZÁÉÍÓÚÜÑ ]+$/, /^[一-鿿]+$/, /^[А-ЯЁ ]+$/][k];
    for (const [i, stage] of STAGES.entries()) {
      const s = signalFor(i), line = levelText(stage);
      assert(pattern.test(line.replace(/[0-9]/g, "")) && line.trim() === line && !line.includes("  "), stage.id + " " + code);
      assert.equal(s.letters.join(""), line.replaceAll(" ", ""));
      assert.equal(s.beats.length, s.rows.reduce((n,r) => n + r.needs.length, 0));
      assert.equal(s.pattern.length, code === "zh" ? s.rows.length : s.words.length);
      assert.equal(s.beats.filter(b => b.boundary).length, s.pattern.length);
      const cost = s.rows.reduce((n,r) => n + r.needs.reduce((a,b) => a+b, 0), 0);
      assert(cost > 0 && (stage.work || cost <= 200), stage.id + " " + code + " " + cost);
      if (stage.work) {
        const verse = pageText(stage, false).verse;
        assert.equal(line, morseWords(verse.join(" "), code));
        const page = passageFor(i);
        page.layout = fitVerse(page.lines, code, 290, 380, 18, true);
        const runs = passageWords(page);
        const words = runs.filter(r => r.word);
        assert.equal(words.length, s.units.length, stage.id + " " + code + " one record per unit");
        assert(words.every((r, j) => morseWords(r.value, code) === s.units[j]), stage.id + " " + code);
        assert.equal(runs.map(r => r.value).join("").replace(/\\s/g, ""), verse.join("").replace(/\\s/g, ""));
        const layout = verseLines(stage, s, 290);
        let boundary = 0;
        for (const source of verse) {
          boundary += [...morseWords(source, code).replaceAll(" ", "")].length;
          assert(!boundary || layout.some(row => row.end === boundary), stage.id + " " + code + " honors verse breaks");
        }
        assert.equal(layout.at(-1).end, s.rows.length);
        for (const row of layout) {
          assert.equal(row.x.length, row.end - row.start);
          assert(row.x[0] > -145 && row.x.at(-1) < 145);
          if (code !== "zh") assert(line.split(" ").some((_, i, words) =>
            words.slice(0, i + 1).join("").length === row.end), "wrap on whole words");
        }
        assert.equal(s.letters.length, verse.join("").replace(/[^\\p{L}0-9]/gu, "").length);
      }
      if (code === "zh") for (const c of s.letters) assert(MORSE[c] || /^[0-9]{4}$/.test(telegraph.get(c)));
    }
    unlockStages(k + 1);
    selectStage(k + 1);
    const signal = signals[w.stage];
    const row = signal.rows[0];
    w.p.keyFlight = true;
    for (const [i, need] of row.needs.entries()) {
      for (let hit = 1; hit <= need; hit++) {
        recordSignal({ type:"plain", r:20 }, 0);
        assert(row.lit.every((kind, j) => !!kind === (j < i || (j === i && hit === need))), code + " follows Morse order");
        assert(signal.rows.slice(1).every(r => !r.lit.some(Boolean)));
        if (code === "zh") assert.equal(signal.points, Number(signal.index === 1), "four digits earn one point together");
      }
    }
    assert.equal(signal.index, 1);
    assert.equal(signal.best[0], 1);
  }
  for (const [k, code] of languages.entries()) {
    setLang(code);
    assert.equal(campaignCleared(), k + 1);
    assert.equal(w.stage, k + 1);
    assert.equal(signals[w.stage].index, 1);
    assert.equal(signals[w.stage].best[0], 1);
    assert(!cleared(k + 1));
  }
  setLang("en");
  assert.equal(campaignKey, "moth.worlds.lamp.v2.cleared");
  assert.equal(signalFor(0).key, "moth.worlds.lamp.v2.groups.moth.MOTH");
`, campaignContext());
storage.clear();
vm.runInContext(`
  const labels = { en: "Moths", es: "Polillas", zh: "飞蛾", ru: "Мотыльки" };
  for (const code of languages) {
    setLang(code);
    unlockStages(anthologyStart + 1);
    selectStage(anthologyStart, true);
    assert.equal(reading.title, labels[code]);
    assert.equal(reading.code, code);
    assert(!adjacentPage(1));
    showPage(true);
    assert.equal(reading.code, "fr");
    assert(!adjacentPage(1), "the original cannot bypass a language's unlocks");
    returnToTrail();
    unlockStages(versesStart);
    let total = 0;
    for (let i = anthologyStart; i < versesStart; i++) {
      const stage = STAGES[i];
      const [english, source] = stage.work.pages[stage.page];
      const primary = pageText(stage, false), alternate = pageText(stage, true);
      const nativeRussian = code === "ru" && stage.work.lang === "RU";
      assert.equal(primary.code, code);
      assert.equal(primary.verse.length, english.length);
      assert.equal(primary.pair.length, 2);
      assert.notEqual(...primary.pair);
      assert.deepEqual(alternate.verse, nativeRussian ? english : source);
      if (nativeRussian) assert.deepEqual(primary.verse, source);
      if (code !== "en") assert.notDeepEqual(primary.verse, english);
      assert(primary.title && (!stage.work.section || primary.subtitle));
      assert(primary.verse.every(line => line.trim() && !line.includes("|")));
      total += primary.verse.length;
    }
    assert.equal(total, 1924);
    selectStage(STAGES.findIndex(s => s.id === "chen:1"), true);
    const first = reading.lines.map(r => r.line);
    showPage(true);
    adjacentPage(1)();
    assert.equal(reading.code, "zh");
    showPage(false);
    adjacentPage(-1)();
    assert.deepEqual(reading.lines.map(r => r.line), first);
    selectStage(versesStart - 1, true);
    assert(!adjacentPage(1));
    assert.equal(reading.code, code);
    returnToTrail();
  }
`, campaignContext());
console.log("Campaign and classic replay checks passed.");
