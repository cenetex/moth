// Checks the score server against the game: node moth/check.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
process.env.MOTH_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "moth-"));
process.env.MOTH_COUNT_MS = "300";
const { server, replay, nameOf, rooms, worldReplay, levelOf, statsOf } = require("./server.js");
const { SIM, TAP_UNIT, HOLD_STEPS } = require("./replay");
const { packedPage } = require("./blazium/build");

const day = new Date().toISOString().slice(0, 10);
const alphabet = ".- -... -.-. -.. . ..-. --. .... .. .--- -.- .-.. -- -. --- .--. --.- .-. ... - ..- ...- .-- -..- -.-- --..".split(" ");
const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");

// The real game code in a box. search is the page address after "?".
function game(search = "", api = "", extra = {}, board = "", page = html) {
  const noop = () => {};
  const canvas = {
    getContext: () => ({}),
    addEventListener: noop,
    focus: noop,
  };
  const store = new Map(),
    storage = {
      get length() { return store.size; },
      key: (i) => [...store.keys()][i] ?? null,
      getItem: (k) => store.get(k) || null,
      setItem: (k, v) => store.set(k, v),
    };
  const box = {
    document: {
      getElementById: () => canvas,
      querySelector: (q) => ({ content: /moth:api/.test(q) ? api : board }),
    },
    addEventListener: noop,
    requestAnimationFrame: noop,
    innerWidth: 400,
    innerHeight: 640,
    location: { search, href: "http://127.0.0.1/" + search },
    performance,
    AbortSignal,
    WebSocket,
    sessionStorage: storage,
    localStorage: storage,
    setTimeout,
    clearTimeout,
    console: { log: noop },
    URL,
    URLSearchParams,
  };
  Object.assign(box, extra);
  box.window = box;
  const ctx = vm.createContext(box);
  vm.runInContext(page.match(/<script>([\s\S]*?)<\/script>/)[1], ctx);
  return ctx;
}

// Exercise older clients against the round protocol without reviving room links on the title.
function legacyRoom(name, api, extra = {}, pin = "") {
  const ctx = game("", api, extra);
  if (name) vm.runInContext(`enterWorld(${JSON.stringify(name)}, ${JSON.stringify(pin)})`, ctx);
  return ctx;
}
function worldGame(name = "", extra = {}) {
  return legacyRoom(name, "/api", { fetch: () => new Promise(() => {}), WebSocket: undefined, ...extra });
}

function dailySaves() {
  const first = game(), localStorage = first.localStorage;
  const second = game("", "", { localStorage });
  const run = (ctx, src) => vm.runInContext(src, ctx);
  run(first, 'w.p.taps = [2]; w.p.pot.peak = 20; w.p.hops = 8; die("first")');
  run(second, 'w.p.taps = [7]; w.p.pot.peak = 7; w.p.hops = 3; die("second")');
  assert(run(second, 'best === 20 && bestEver === 20 && savedCount(keys()[1]) === 8'),
    "a stale tab cannot replace a better flight");
  const calls = [];
  const fetch = (url, opts) => { calls.push([url, JSON.parse(opts.body)]); return new Promise(() => {}); };
  const reload = game("", "", { localStorage, fetch }, "https://example.test");
  assert.deepStrictEqual(calls[0][1].taps, [2], "the better score still matches the replay on reload");
  run(reload, "markChecked(20)");
  run(second, "markChecked(7)");
  assert(run(first, "savedCount(checkedKey()) === 20"), "a late reply cannot undo verification");

  let now = Date.parse("2026-12-21T23:59:59Z");
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const ctx = game("", "", { Date: Clock });
  run(ctx, "selectBoard(false); press(); step()");
  now += 2000;
  run(ctx, 'press(); w.p.pot.peak = 5; die("end")');
  assert(run(ctx, 'DAY === "2026-12-21" && best === 5 && ownGhosts().length === 1'),
    "a flight crossing midnight keeps its launch seed");
  run(ctx, 'w.p.deadT = 1; press()');
  assert(run(ctx, `
    DAY === "2026-12-22" && w.p.state === "ready" && best === 0 && bestEver === 5 &&
    !ghosts.length && !rivals.length && !ghostCache.size && !board.top.length
  `), "retry opens the new day without carrying over ghosts");
  now += 86400000;
  run(ctx, "draw = () => {}; frame(0)");
  assert(run(ctx, 'DAY === "2026-12-23" && w.p.state === "ready"'), "an idle title refreshes before launch");
  run(ctx, 'enterWorld("lanterns")');
  now += 86400000;
  run(ctx, 'enterWorld("")');
  assert(run(ctx, 'DAY === "2026-12-24" && daily'), "leaving a room refreshes the solo sky");
  now += 86400000;
  run(ctx, "selectBoard(false); press()");
  assert(run(ctx, 'DAY === "2026-12-25" && w.p.state === "play" && w.p.taps.length === 1'),
    "a launch arriving before the first new frame still fires");
}

function titleOrbit() {
  const ctx = game();
  const run = src => vm.runInContext(src, ctx);
  run(`
    DAY = "2026-12-23"; reset(); selectBoard(false);
    for (let i = 0; i < 53; i++) step();
    const orbit = () => [w.stepN, w.p.x, w.p.y, w.p.ang, aimPath()?.i].join();
    const beforeReply = orbit(), predicted = aimPath()?.i;
    gotBoard({ day: DAY, top: [], ghosts: [{ name: "rival", taps: [3] }] });
  `);
  assert(run("ghosts.length === 1 && orbit() === beforeReply"), "a slow board preserves the launch and its preview");
  run("for (let i = 0; i < 473; i++) step()");
  assert(run("orbit() === beforeReply"), "idle orbits loop without accumulating replay steps");
  run("press(); for (let i = 0; i < 45 && !w.p.node; i++) step()");
  assert(run("w.p.node && w.p.node.i === predicted"), "the first tap still reaches the highlighted star");
  const { day, taps, score, lights } = run(`
    while (w.p.state !== "dead" && w.stepN < 3000) step();
    ({ day: DAY, taps: w.p.taps, score: w.p.pot.score, lights: w.p.hops })
  `);
  const verified = replay(day, taps);
  assert(verified.dead && verified.score === score && verified.lights === lights,
    "a leap after an idle loop still replays on the server");
}

function classicFlashes(mkCanvas, reduced, saved) {
  const ink = [], { canvas } = mkCanvas(ink);
  const ctx = game("", "", {
    document: { getElementById: () => canvas, querySelector: () => null },
    matchMedia: () => ({ matches: reduced }),
  });
  const run = src => vm.runInContext(src, ctx);
  run("selectBoard(false); scrT = 2; drawTitle(W / 2, 1)");
  assert(ink.includes("CLASSIC") && ink.includes("TAP TO LEAP") && !ink.includes("Hold to bounce"));
  assert(!run('menu.hits.some(h => h[5] === "Discoveries")'));
  const hasList = () => run('menu.hits.some(h => h[5] === "Combos")');
  assert(!ink.join("").includes("?") && !hasList(), "an empty collection has no placeholders or tap target");
  const rows = [], boxes = [], flashes = [];
  const kinds = run("KINDS.slice(0, 6)"), span = run("questSpan");
  const star = run("questStar"), link = run("questLink"), group = run("drawQuestStars");
  let strokes, color;
  ctx.questStar = (...args) => {
    if (strokes) {
      assert(args[3] === color && args[4]);
      strokes.push("*");
    }
    star(...args);
  };
  ctx.questLink = (...args) => {
    if (strokes) {
      assert(args[0] < args[1] && args[4] === color && args[5]);
      strokes.push("-");
    }
    link(...args);
  };
  ctx.drawQuestStars = (row, x, y, gap, ...args) => {
    const kind = kinds.findIndex(([name]) => name === row.lit[0]);
    assert.deepStrictEqual([...row.lit], Array(row.needs.length).fill(kinds[kind][0]));
    color = kinds[kind][1];
    strokes = [];
    group(row, x, y, gap, ...args);
    assert.equal(strokes.join(""), row.needs.map(n => n === 1 ? "*" : "-**").join(""));
    strokes = null;
    rows.push(kind + ":" + row.needs.join(""));
    boxes.push([x, y, span(row) * gap / 2, gap / 2]);
  };
  function hit(kind, code, expected) {
    rows.length = ink.length = 0;
    run(`for (const mark of "${code}") transmit(${kind}, mark); scrT += .2; drawHud(W / 2, 1)`);
    assert.deepStrictEqual(ink, [], "new combos show only stars");
    assert.deepStrictEqual(rows, [kind + ":" + expected], "only the latest unlock flashes");
    assert(run("!classicRun.code && comboFlashes.length === 1"));
    flashes.unshift(...rows);
  }
  run("press()");
  hit(2, ".", "1");
  hit(2, ".-", "12");
  hit(0, "-", "2");
  hit(2, "-", "2");
  rows.length = 0;
  run("scrT += 2; drawHud(W / 2, 1)");
  assert(run("!comboFlashes.length") && !rows.length && !ink.length, "the flash clears without leaving an overlay");
  const list = (results = false) => {
    rows.length = boxes.length = ink.length = 0;
    run("menu.hits = []");
    if (results) run("drawRankings(W / 2)");
    else {
      run("drawComboList(W / 2, 1)");
      assert.deepStrictEqual(ink, [], "the list draws no text or placeholders");
    }
    assert(hasList() && rows.length);
    return boxes.slice();
  };
  function checkGroups() {
    for (let i = 1; i < rows.length; i++) {
      const [kind, marks] = rows[i].split(":"), [prev, before] = rows[i - 1].split(":");
      const [x, y] = boxes[i], [px, py] = boxes[i - 1];
      if (kind !== prev) assert(kind > prev && y > py, "each colour starts on a new line in palette order");
      else {
        assert(marks.length >= before.length, "shortest Morse patterns come first within each colour");
        assert(y > py || (y === py && x > px), "patterns read left to right and top to bottom");
      }
    }
  }
  const tap = state => assert(run(`
    (([x, y, r, b]) => menuAt((x + r) / 2, (y + b) / 2))(menu.hits.find(h => h[5] === "Combos")) &&
      w.p.state === "${state}"
  `), "tapping the collection never launches or retries a flight");
  for (const state of ["dead", "ready"]) {
    run(state === "dead" ? 'die("test"); w.p.deadT = .6' : "reset()");
    run("scrT = .6");
    list(state === "dead");
    assert.deepStrictEqual(rows, flashes, state + " strip is newest first across colours");
    tap(state);
    assert(run("combosOpen"));
    const stationary = list();
    assert.deepStrictEqual([...rows].sort(), [...flashes].sort(), "expanding shows exactly the earned patterns");
    checkGroups();
    run("scrT += .5");
    assert.deepStrictEqual(list(), stationary, "the expanded list stays still");
    tap(state);
    assert(run("!combosOpen"));
    list(state === "dead");
    assert.deepStrictEqual(rows, flashes, state + " strip stays newest first after closing the collection");
  }
  ctx.localStorage = saved;
  run("reset(); scrT = 2");
  const strip = list();
  run("scrT += .5");
  if (!reduced) assert.notDeepStrictEqual(list(), strip, "the strip scrolls");
  tap("ready");
  list();
  assert.strictEqual(new Set(rows).size, 216);
  checkGroups();
  const [width, height] = run("[W, H]");
  boxes.forEach(([x, y, w, h], i) => {
    assert(w > 0 && h > 0 && x >= w && x + w <= width && y >= h && y + h <= height, "pattern fits");
    assert(!boxes.slice(0, i).some(([a, b, c, d]) =>
      Math.abs(a - x) + .01 < c + w && Math.abs(b - y) + .01 < d + h), "patterns stay separate");
  });
}

function foundSigns() {
  const ctx = game();
  vm.runInContext(`
    selectBoard(false);
    g.createRadialGradient = () => ({ addColorStop() {} });
    g.fillRect = () => {};
    const figures = [];
    drawFigure = (i, x, y) => figures.push([i, x, y]);
  `, ctx);
  const visible = (mask) => JSON.parse(vm.runInContext(`
    quest.signs = ${mask};
    drawZodiac(W / 2);
    JSON.stringify(figures.splice(0))
  `, ctx));
  assert.deepStrictEqual(visible(0), []);
  const one = visible(1 << 7), all = visible(4095);
  assert.deepStrictEqual(all.map(a => a[0]), Array.from({ length: 12 }, (_, i) => i));
  assert.deepStrictEqual(one, [all[7]], "a found sign keeps its place in the zodiac");
}

function ember() {
  return vm.runInContext(
    `(function () {
    reset();
    w.p.state = "play";
    const n = w.nodes.find((k) => k !== w.p.node && !k.rev);
    n.type = "fade"; n.fade = 1;
    w.p.node = null; w.p.x = n.x + n.r + 5; w.p.y = n.y;
    land(n, true, 5, n.r + 5, 0);
    for (let s = 0; s < 10; s++) step();
    launch();
    const left = n.fade < 1 && !n.gone && !w.p.node;
    for (let s = 0; s < 60; s++) step();
    return [left, !!n.gone];
  })()`,
    game(""),
  );
}

// Leave an unlit ember at the horizon and two more a single blast apart.
function emberChain(replay) {
  const ctx = worldGame("chain");
  const run = (src) => vm.runInContext(src, ctx);
  run(`
    net.n = 2; net.r = 1; reset();
    ghosting = ${replay};
    w.nodes = [w.p.node];
    const spark = (x) => mkNode(x, 0, 20, { type: "fade" });
    const source = spark(w.hz + 1), next = spark(175), thirdEmber = spark(305),
      distant = spark(525), plain = mkNode(185, 50, 20);
    step();
  `);
  assert(run("source.eaten && source.gone && !w.nodes.includes(source)"), "the horizon detonates and eats the unlit ember");
  assert(run("next.burn && !next.gone && !thirdEmber.burn"), "the blast lights only the first neighbor");
  run("const copy = copyWorld(w); for (let i = 0; i < 16; i++) step()");
  assert(run("next.gone && thirdEmber.burn && !thirdEmber.gone"), "an ember lights the next wave after a short fuse");
  assert(run("copy.nodes.find(n => n.i === next.i).fade === 0.3"), "a rewind snapshot retains its fuse");
  run(`
    // Both moths can be sharing an ember after a revive.
    for (const m of w.moths) m.node = thirdEmber;
    for (let i = 0; i < 16; i++) step();
  `);
  assert(run("thirdEmber.gone && w.moths.every(m => !m.node && m.from === thirdEmber)"), "both riders are launched");
  assert(run("!plain.burn && !distant.burn && !w.p.pot.score"), "no unrelated stars ignite or award points");
  assert.strictEqual(run("novas.length"), replay ? 0 : 3, "one flash per ember, none on replay");
  return run("worldHash()");
}

// Exercise real movement, not just the spawn clearance. The score hash alone
// cannot tell us if a rollback moved a star or split a twin orbit.
function spacing() {
  const ctx = game();
  const run = (src) => vm.runInContext(src, ctx);
  run(`
    reset();
    w.nodes = [w.p.node];
    w.front = 3000;
    const left = mkNode(-55, 450, 40), right = mkNode(55, 450, 40);
    const coords = () => JSON.stringify(w.nodes.map(n => [n.i, n.bx, n.by, n.x, n.y]));
    const ready = coords();
    for (let i = 0; i < 600; i++) step();
  `);
  assert(run('coords() === ready'), "waiting at the title cannot change spacing");
  run(`
    w.p.state = "play";
    const saved = copyWorld(w);
    const advance = () => { for (let i = 0; i < 200; i++) step(); };
    advance();
    const live = coords();
  `);
  assert(run("(left.d + right.d) / 2 < 340 && far(right.x - left.x, right.y - left.y) > 95"), "converging neighbours keep a clear gap");
  assert(run("left.bx === left.x && right.bx === right.x"), "a nudge carries both anchors");
  run("w = saved; ghosting = true; advance()");
  assert(run("coords() === live"), "copied and replayed star positions match");

  run(`
    reset();
    w.nodes = [w.p.node];
    w.front = 3000;
    w.p.state = "play";
    const c = w.sign = { cx: 0, cy: 500, z: { e: [[0, 1]], o: [0, 1] }, lit: 0 };
    c.pts = [-100, 100].map((x, k) => mkNode(x, 500, 18, { con: c, k }));
    const intruder = mkNode(0, 500, 35, { type: "drift", sp: 1.2, amp: 30 });
    const pair = w.idN;
    const twins = [0, Math.PI].map(ph => mkNode(450, 0, 30, { type: "twin", ph, tw: 48, pair }));
    const other = mkNode(555, 0, 42, { type: "pulsar" });
    advance();
  `);
  assert(run("w.nodes.includes(intruder) && Math.abs(intruder.y - c.pts[0].y) > intruder.r + 30"),
    "a drifting star moves off the connecting line and survives");
  assert(run("Math.abs(c.pts[1].x - c.pts[0].x - 200) < 1e-10 && c.pts[0].y === c.pts[1].y"), "the figure stays rigid");
  assert(run("twins[0].bx === twins[1].bx && twins[0].by === twins[1].by"), "twins share their centre");
  assert(run("twins.every(t => far(t.x - other.x, t.y - other.y) > t.r + other.r)"), "the pulsar clears both twins");
  run(`
    w.nodes = [];
    w.sign = null;
    const a = mkNode(250, 0, 32), b = mkNode(250, 0, 32);
    for (let i = 0; i < 15; i++) jostle(7);
  `);
  assert(run("b.x - a.x > 80 && Number.isFinite(a.y + b.y)"), "coincident stars separate deterministically");
}

// Compare a reflection with a real tap from the same orbit.
function mothlight() {
  const ctx = game();
  const run = src => vm.runInContext(src, ctx);
  run(`
    w.nodes = [w.p.node];
    w.front = 3000;
    const farStar = mkNode(-235, w.p.y, 30);
    const nearStar = mkNode(-135, w.p.y, 25, { seen: true });
    const snapshot = JSON.stringify(skySnapshot());
    const follows = () => {
      const predicted = aimPath();
      act();
      for (let i = 0; i < 80 && !w.p.node && w.p.state === "play"; i++) step();
      return predicted && w.p.node === predicted;
    };
  `);
  assert(run("aimPath() === nearStar && aimPath() === nearStar && JSON.stringify(skySnapshot()) === snapshot"),
    "preview leaves the sky untouched and respects an already lit blocker");
  assert(run("follows()"), "the first contact wins even when the far star spawned first");
  run("restoreSky(JSON.parse(snapshot)); w.nodes[2].gone = true");
  assert(run("aimPath() === w.nodes[1] && dust.length > 10 && follows()"), "dust reaches beyond the old stub");
  run(`
    restoreSky(JSON.parse(snapshot));
    Object.assign(w.nodes[2], { type: "drift", amp: 40, sp: 1.5, seen: false });
    w.slow = 2;
    w.timeK = 0.6;
  `);
  assert(run("follows()"), "slow time and drift use the same clock as the tap");
  run(`
    restoreSky(JSON.parse(snapshot));
    w.p.state = "play";
    w.moths.push({ ...w.p, y: -120 });
  `);
  assert(run("!aimPath() && dust.length"), "a different moth leading the sky leaves just the dust");
  run("restoreSky(JSON.parse(snapshot)); w.p.charged = 1");
  assert(run("!aimPath() && dust.length"), "comets brush stars without promising a landing");
  run("w.p.charged = 0; w.holes.push({ x: -55, y: w.p.y + 55, r: 15, free: true }); aimPath()");
  assert(run("dust.at(-1) > w.p.y + 3"), "gravity bends the trace toward a small hole");
  run("w.holes[0].y = w.p.y");
  assert(run("!aimPath() && dust.every(Number.isFinite) && dust.length < 10"), "the trace stops at a small hole");
  run(`
    restoreSky(JSON.parse(snapshot));
    Object.assign(w.nodes[2], { type: "fade", burn: true, fade: 0.05 });
    w.nodes[1].gone = true;
  `);
  assert(run("!aimPath()"), "a dying ember cannot promise a catch after its fuse runs out");
  run(`
    function chain(distance) {
      restoreSky(JSON.parse(snapshot));
      w.nodes = [w.p.node];
      const target = mkNode(-distance, w.p.y, 30, { type: "fade" });
      mkNode(-distance, w.p.y - 130, 30, { type: "fade", burn: true, fade: 0.05 });
      return target;
    }
    const late = chain(185);
    const beforeChain = JSON.stringify(skySnapshot());
  `);
  assert(run("!aimPath() && JSON.stringify(skySnapshot()) === beforeChain"),
    "the preview sees a chain ignition without lighting the real fuse");
  run("act(); for (let i = 0; i < 45; i++) step()");
  assert(run("late.gone && !w.p.node"), "the second ember really does burn out before contact");
  assert(run("chain(100) === aimPath() && follows()"), "a short leap beats the same chain reaction");
  run(`
    DAY = "2026-12-03"; reset();
    for (let i = 0; i < 133; i++) step();
  `);
  assert(run("follows()"), "the last catch before a hairline miss follows its preview");
  run("reset(); for (let i = 0; i < 134; i++) step()");
  assert(run("!aimPath() && dust.length"), "a hairline miss in the falling sky leaves only dust");
  run("act(); for (let i = 0; i < 45; i++) step()");
  assert(run("!w.p.node"), "the grazing leap misses in the live simulation");
  run(`
    restoreSky(JSON.parse(snapshot));
    Object.assign(w.p, { x: 0, y: -95, ang: 0 });
    w.nodes = [mkNode(0, 80, 24)];
  `);
  assert(run("!aimPath() && dust.length < 10"), "no reflection across the main horizon");
}

function spiralAndDensity() {
  const ctx = game();
  const run = (src) => vm.runInContext(src, ctx);
  run(`
    DAY = "2026-12-03"; selectBoard(false); reset();
    w.nodes = [w.p.node];
    w.front = 3000;
    w.p.state = "play";
    const inner = mkNode(170, 0, 24), peer = mkNode(0, 170, 24), outer = mkNode(600, 0, 24);
    for (let i = 0; i < 90; i++) step();
    const drop = 3000 - w.front;
    const arc = n => Math.atan2(n.y, n.x) + camRot;
  `);
  assert(run("w.stage < 0 && arc(outer) > 0 && arc(inner) > 1 && arc(peer) - HPI > 1"),
    "both inner Classic stars sweep over a radian on screen in 1.5 seconds");
  assert(run("Math.abs(outer.d + drop - 600) < 1e-8 && arc(outer) < arc(inner)"),
    "the outer sky keeps its inward pace and turns more slowly");
  assert(run("Math.max(inner.d, peer.d) < 130 && Math.abs(inner.d - peer.d) > 6"),
    "stars at the same distance spiral inward at different rates");

  // Empty each ring so spawn clearance cannot hide the lane count.
  run(`
    reset();
    w.front = 2000;
    const ring = () => { w.nodes = []; addShell(); return w.nodes.length; };
  `);
  assert.strictEqual(run("ring()"), 6, "the opening field keeps six lanes");
  assert(run("Math.max(...w.nodes.map(n => n.d)) - Math.min(...w.nodes.map(n => n.d)) > 50"),
    "Classic lanes start at staggered distances");
  run("w.hz += 26");
  assert.strictEqual(run("ring()"), 6);
  run("const mid = copyWorld(w)");
  assert.strictEqual(run("ring()"), 7, "half a lane gives one extra star every other ring");
  assert.strictEqual(run("w = mid; ring()"), 7, "a rewind keeps the partial lane");
  assert.strictEqual(run("w.hz = START_HZ + 156; ring()"), 9, "larger horizons get more targets");
}

// Drive the frame clock independently of physics on a high-refresh display.
function frameWork() {
  const ctx = game();
  const run = (src) => vm.runInContext(src, ctx);
  run(`
    let paints = 0;
    draw = () => paints++;
    w.p.state = "play";
    frame(0);
    for (let i = 1; i <= 60; i++) frame(i * 1000 / 60);
  `);
  assert(run("w.stepN === 60 && paints === 61"), "60 Hz advances one step on every refresh");
  run("for (let i = 1; i <= 120; i++) frame(1000 + i * 1000 / 120)");
  assert(run("w.stepN === 120 && paints === 121"), "120 Hz skips only the duplicate draws");
  run(`
    const before = paints;
    press(); frame(2002);
    resize(); frame(2004);
    w.freeze = 0.1; frame(2006);
  `);
  assert(run("paints === before + 3"), "input, resizing and a camera turn repaint between steps");
  run('w.freeze = 0; w.p.state = "dead"; frame(2008); frame(2010)');
  assert(run("paints === before + 5"), "results animation still draws on every frame");
  const phone = game("", "", { innerWidth: 390, innerHeight: 780, devicePixelRatio: 3 });
  const sky = src => vm.runInContext(src, phone);
  sky(`
    gx = {};
    w.p.state = "play";
    function sample(ms, windows = 1) {
      for (let i = 0; i < 90 * windows; i++) pace(ms / 1000);
      return GLS;
    }
  `);
  assert(sky("GLS === 2 && glc.width === 780 && glc.height === 1560"), "full phone detail under the pixel budget");
  assert(sky("sample(42); sample(32); sample(24) === 1"), "sustained load can reduce sky cost");
  assert(sky("sample(16.7, 15) === 2"), "restores detail after sustained recovery");
  assert(sky("sample(33, 2) === 2 && sample(33, 11) === 2"), "a fixed 30 Hz cap keeps full quality");
  assert(sky("pace(.5); sample(16.7) === 2"), "resuming a tab does not penalize resolution");
  assert(sky("innerWidth = 2400; innerHeight = 1600; resize(); glc.width * glc.height <= 2503000"),
    "large screens stay within the shader budget");
  const idle = game();
  vm.runInContext(`
    let paints = 0;
    draw = () => paints++;
    scrT = 1;
    frame(0);
    for (let i = 1; i <= 120; i++) frame(i * 1000 / 120);
  `, idle);
  assert(vm.runInContext("paints === 61 && w.stepN === 60", idle), "no duplicate ready frames at 120 Hz");
  assert(vm.runInContext("selectBoard(false); frame(1002); toggleMusic(); frame(1004); paints === 63", idle),
    "mode and music changes paint before the next simulation step");
}

function phraseWork() {
  const ctx = game();
  ctx.assert = assert;
  vm.runInContext(`
    function sampleMarks(width) {
      const boxes = [];
      panel = (x, y, w, h) => boxes.push([w, h]);
      questStar = g.save = g.restore = g.translate = () => {};
      g.fill = path => boxes.push(...path.boxes);
      drawPhrase(9, width / 2, 40, width, 1);
      const dots = boxes.filter(([w, h]) => w === h), dashes = boxes.filter(([w, h]) => w > h);
      assert.deepEqual(boxes.map(([w, h]) => w === h ? 1 : 2), signalFor(9).rows.flatMap(row => row.needs),
        "THE MOON CALLS ME HOME draws every dot and dash separately");
      assert(boxes.every(([, h]) => h === dots[0][1]), "E and H dots have the same diameter as the strokes of O");
      assert(dashes.every(([w]) => w === dashes[0][0]), "T and O dashes have the same length");
      return boxes;
    }
    const narrow = sampleMarks(260), wide = sampleMarks(640);
    window.Path2D = class {
      boxes = [];
      roundRect(x, y, w, h) { this.boxes.push([w, h]); }
    };
    for (let frame = 0; frame < 2; frame++) assert.deepEqual(sampleMarks(260), narrow);
    assert.deepEqual(sampleMarks(640), wide);
    let shapes = 0, dots = 0;
    window.Path2D = class {
      constructor() { shapes++; }
      roundRect() { dots++; }
    };
    const row = signalFor(0).rows[1];
    const shape = codeShape(row, 20, 1);
    assert.equal(dots, 3, "O has three separate dashes");
    for (let i = 0; i < 120; i++) assert.equal(codeShape(row, 20, 1), shape);
    assert.equal(shapes, 1, "reuse one outline as the letters move");
    assert.notEqual(codeShape(row, 19, 1), shape);
    const resized = codeShape(row, 19, 1);
    assert.notEqual(codeShape(row, 19, 1.1), resized);
    setLang("zh");
    const chinese = signalFor(0).rows[0];
    dots = 0;
    codeShape(chinese, 20, 1);
    assert.equal(dots, chinese.marks.length, "all four telegraph digits are visible");
  `, ctx);
}

function flightAnimation() {
  const ctx = game();
  const run = (src) => vm.runInContext(src, ctx);
  run(`
    const m = w.p, orbit = mothPose(m), ready = mothPose(m, 1);
    launch();
    const takeoff = mothPose(m);
    m.fly = 0.25;
    const cruise = mothPose(m);
    m.boostTo = w.nodes[1];
    const boost = mothPose(m);
    m.node = m.boostTo; m.boostTo = null; m.landAt = w.stepN - 1;
    const contact = mothPose(m);
    w.stepN += 3;
    const follow = mothPose(m);
    w.stepN += 17;
  `);
  assert(run("ready.fore > orbit.fore && orbit.fore !== orbit.hind"), "the wings anticipate a boost and beat out of phase");
  assert(run("takeoff.length > cruise.length && boost.sweep > cruise.sweep"), "a boost holds the swept launch pose");
  assert(run("contact.fore > 1 && contact.length < 1 && mothPose(m).length === 1"), "the catch flares and settles");

  assert(run("follow.hind > contact.hind && follow.flex > 0 && !mothPose(m).flex"),
    "the hindwings and antennae follow the catch and come to rest");
  assert(run(`
    m.state = "play"; m.node = null; m.x = 0; m.y = -w.hz - 9;
    m.vx = 0; m.vy = 300; w.nodes = []; w.holes = [];
    const dive = mothPose(m);
    m.vy = 0; m.vx = 300;
    dive.fore < mothPose(m).fore && dive.length > mothPose(m).length
  `), "fold on approach to the hole and stay open when flying past it");
  const calm = game("", "", { matchMedia: () => ({ matches: true }) });
  assert(vm.runInContext(`
    const still = JSON.stringify(mothPose(w.p, 1));
    launch(); step(); kickView(4); burst(0, 0, 8, "#fff", 120);
    still === JSON.stringify(mothPose(w.p)) && !recoil && !parts.length && !bgX && !bgY
  `, calm), "reduced motion keeps wings and scenery still and skips impact effects");

  const room = worldGame("impact");
  assert(vm.runInContext(`
    net.n = 2; net.r = 1; net.me = 1; reset();
    const [other, rider] = w.moths;
    blow(other.node);
    recoil && recoil.x * rider.vx + recoil.y * rider.vy > 0
  `, room), "a shared ember pushes the view along the local rider's launch");
  assert(vm.runInContext(`
    reset(); w.moths[1].node = w.nodes[1]; blow(w.moths[0].node); !recoil
  `, room), "another player's ember leaves the camera still");
}

function smallHoles() {
  const ctx = worldGame("holes");
  const run = (src) => vm.runInContext(src, ctx);
  run(`
    net.n = 2; net.r = 1; reset();
    const [a, b] = w.moths, pot = a.pot;
    w.nodes = [];
    w.holes = [{x: 300, y: 0, r: 15, free: true}, {x: -300, y: 0, r: 15, free: true}];
    const hit = (m, h) => {
      w.p = m; m.node = null; m.x = h.x; m.y = h.y;
      m.vx = -Math.sign(h.x) * 200; m.vy = 0; m.signMul = 3;
      flyMoth(STEP, STEP, false);
    };
    const snapshot = copyWorld(w);
    hit(a, w.holes[0]);
  `);
  assert(run('a.state === "play" && a.x > 315 && a.signMul === 3 && !pot.bounceN'), "a free bounce at zero clears the rim");
  assert(run("!w.holes[0].free && snapshot.holes[0].free"), "spending the bounce leaves snapshots intact");
  run("act()");
  assert(run("a.sprung && a.vx === 270"), "a timed tap boosts a free bounce");
  run("pot.free = 1; hit(b, w.holes[1])");
  assert(run("pot.free === 1 && !pot.bounceN && b.signMul === 3"), "each distinct hole pays before the shared bank");
  run("hit(b, w.holes[0])");
  assert(run("!pot.free && !pot.bounceN && b.signMul === 3"), "a second moth uses the bank on a spent hole");
  run("pot.score = pot.peak = 1; hit(a, w.holes[0])");
  assert(run("!pot.score && pot.bounceN === 1 && a.signMul === 1"), "the first paid bounce still costs one");
  run("hit(a, w.holes[1])");
  assert.strictEqual(run("a.state"), "dead", "a spent hole can swallow a moth");
}

function classicSignals() {
  const ctx = game(), run = src => vm.runInContext(src, ctx);
  run(`
    selectBoard(false); press();
    const hit = (cr, comet = false, type = "plain") => {
      const n = mkNode(0, -600, 20, { type });
      if (comet) brush(n, cr, 20, 0);
      else land(n, directHit(n, cr), cr, 20, 0);
    };
    const seen = [], flash = showCombo;
    showCombo = (code, kind) => { seen.push(kind + code); flash(code, kind); };
    hit(7); hit(-7); hit(16, true);
  `);
  assert(run("!classicRun.code && quest.best === 3 && w.p.pot.score > 0"),
    "grazes and comet brushes still earn light records and points");
  run('hit(6.99); hit(7, false, "drift"); hit(0, true); hit(-6.99)');
  assert(run('classicRun.code === "." && classicRun.kind === 0'),
    "the direct-hit threshold applies, other-colour grazes and centred comet brushes stay silent");
  assert.deepStrictEqual([...run("seen")], ["0."]);
  run('hit(0, false, "fade")');
  assert(run('!classicRun.code && classicRun.kind === 4 && seen.at(-1) === "4."'),
    "the first direct hit of a different colour replaces the previous transmission");
  run(`
    function send(kind, code) {
      for (const mark of code) {
        const n = mkNode(0, -600, 20, { type: KINDS[kind][0] });
        if (kind === 5) n.con = { z: ZODIAC[0], lit: 1, done: false };
        classicLanding(n, true, mark === "-");
      }
    }
    send(0, ".");
    classicLanding(mkNode(0, -600, 20, { type: "drift" }), false, true);
    bounceOff(0, -1, 100);
  `);
  assert(run('classicRun.code === "." && classicRun.kind === 0'),
    "neither a grazed star bounce nor a hole rebound transmits a mark");
  run('send(0, "-")');
  assert.deepStrictEqual([...run("seen")], ["0.", "4.", "0.-"], "a known dot extends to A without awarding T");
  assert(run('!classicRun.code && classicRun.kind === 0'));
  run('send(3, ".-"); send(2, "..-")');
  assert.deepStrictEqual([...run("seen.slice(-4)")], ["3.", "3-", "2.", "2.-"],
    "fresh dot then dash unlock E and T, two dots then dash unlock E and A");
  run('send(2, ".-")');
  assert(run('classicRun.code === ".-" && seen.length === 7'), "a known A stays active without awarding its suffix");
  run('die("test"); reset()');
  assert(run("!classicRun.code && !comboFlashes.length"), "a retry drops the partial transmission and flashes");
  const again = game("", "", { localStorage: ctx.localStorage });
  assert(vm.runInContext(`
    selectBoard(false); press();
    for (const mark of ".-") transmit(2, mark);
    !comboFlashes.length && classicRun.code === ".-" && comboOrder.length === 7
  `, again), "replaying a saved combo gives no flash");

  const digits = ["-----", ".----", "..---", "...--", "....-", ".....", "-....", "--...", "---..", "----."];
  const patterns = [...alphabet, ...digits];
  assert.strictEqual(run("classicSymbols.join('')"), "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789");
  assert.deepStrictEqual([...run("classicCombos")], patterns);
  run('press(); send(1, "."); send(1, ".."); send(1, "..-"); send(1, "..--")');
  assert(run('classicRun.code === "..--" && seen.at(-1) === "1..-"'), "keep an unfinished digit without awarding W");
  run('send(1, ".")');
  assert(run('!classicRun.code && seen.at(-1) === "1.--."'), "an impossible prefix falls back to the longest viable suffix");
  run('send(1, "..---")');
  assert(run('!classicRun.code && seen.at(-1) === "1..---"'), "a known prefix extends to digit two");
  run('send(5, ".".repeat(14))');
  assert(run('classicRun.code === "...." && seen.at(-1) === "5...."'));
  run('send(5, ".")');
  assert(run('!classicRun.code && seen.at(-1) === "5....."'), "fifteen dots earn E, I, S, H, then five");

  const all = [];
  for (let kind = 0; kind < 6; kind++) {
    for (const code of patterns.slice().sort((a, b) => a.length - b.length))
      run(`reset(); w.p.state = "play"; send(${kind}, "${code}")`);
    all.push(...patterns.map(code => kind + code));
  }
  assert.deepStrictEqual([...run("seen")].sort(), all.sort(), "all 216 letter and digit combos flash exactly once");
  const newest = [...run("seen")].reverse();
  const order = "comboOrder.map(([kind, i]) => kind + classicCombos[i])";
  assert.deepStrictEqual([...run(order)], newest);
  run('DAY = "2030-01-01"; loadBest(); reset()');
  assert(run("comboBits.every(bits => bits === 63)"), "the collection survives the daily reset");
  const restored = game("", "", { localStorage: ctx.localStorage });
  assert.deepStrictEqual([...vm.runInContext(order, restored)], newest, "newest-first order survives reload");

  const legacy = game().localStorage;
  const old = JSON.stringify({ digits: [0, 0, 0, 0, 0, 0, 0, 33], awards: { skip: new Date().toISOString() } });
  legacy.setItem("moth.classic.v1", old);
  const migrated = game("", "", { localStorage: legacy });
  assert(vm.runInContext(`
    selectBoard(false); press();
    for (const mark of "--...") transmit(5, mark);
    !comboFlashes.length && classicCombos.every((code, i) => comboBits[i] === ("--...".includes(code) ? 33 : 0))
  `, migrated), "saved digits carry only their own colours and contained patterns");
  const stale = game("", "", { localStorage: legacy });
  vm.runInContext('selectBoard(false); press()', stale);
  vm.runInContext('land(mkNode(0, -600, 20, { type: "drift" }), true, 0, 20, 0, false, true)', migrated);
  assert(vm.runInContext('!classicRun.code && comboFlashes.length === 1 && comboOrder[0][0] === 1', migrated));
  assert(vm.runInContext('transmit(1, "-"); !comboFlashes.length', stale), "a second tab never replays the first skip");
  assert.strictEqual(legacy.getItem("moth.classic.v1"), old);
  const unordered = game().localStorage;
  unordered.setItem("moth.classic.combos.v1", JSON.stringify({ ".": 1, "-": 32 }));
  const upgraded = game("", "", { localStorage: unordered });
  assert.deepStrictEqual([...vm.runInContext(order, upgraded)].sort(), ["0.", "5-"], "older masks keep every discovery");
  return ctx.localStorage;
}

function starQuests() {
  const start = (ctx) => {
    const run = (src) => vm.runInContext(src, ctx);
    run(`
      selectBoard(false);
      function beginSigns() {
        w.p.state = "play";
        w.signAt0 = 0;
        addSign();
      }
      const touch = k => land(w.sign.pts[k], true, 0, 1, 0);
      const finishSign = () => w.sign.z.o.forEach(touch);
      const plains = n => { for (let i = 0; i < n; i++) land(mkNode(0, -600, 20), true, 0, 1, 0); };
      beginSigns();
    `);
    return run;
  };
  const ctx = game(), run = start(ctx);
  assert(run("!classicRun.code && !comboBits.some(Boolean)"));
  assert(run("!quest.best && !quest.signs && !w.p.hops"), "the starting star is free");
  run("[0,0,2,1,0].forEach(touch)");
  assert(run("w.sign.lit === 3 && w.p.hops === 3 && quest.best === 3 && !quest.signs && !classicRun.code && classicRun.kind === 5 && comboOrder.length === 2"),
    "revisiting or relighting a star after a restart gives no extra credit");
  run("plains(2); reset(); beginSigns()");
  assert(run("!w.p.hops && !classicRun.code"), "an unfinished transmission resets on the next flight");
  run("best = 9999; plains(1); finishSign()");
  assert(run("quest.best === 5 && quest.signs === 1 && quest.added === 1"));
  const reload = () => start(game("", "", { localStorage: ctx.localStorage }));
  assert(reload()("quest.signs === 1 && !quest.added"),
    "the first sign survives closing the page before death");
  run(`
    bounceOff(0, -1, 100);
    for (let i = 0; i < 4; i++) brush(mkNode(0, -600, 20), 0, 1, 0);
    die("test");
  `);
  assert(run("best === 9999 && quest.best === 9 && w.p.hops === 9"),
    "comet lights still count toward the light record after a rebound");
  const again = reload();
  again('DAY = "2030-01-01"; loadBest(); reset(); beginSigns(); finishSign()');
  assert(again("quest.best === 9 && quest.signs === 1 && !quest.added"),
    "a new sky keeps the light record and repeating Aries grants nothing new");
  again("for (let i = 1; i < 12; i++) { addSign(); finishSign(); }");
  assert(again("quest.signs === 4095 && quest.added === 4094"), "each of the other eleven signs lights once");
  assert(reload()("quest.signs === 4095 && !quest.added"));

  for (const mode of [
    "ghosting = true",
    'WORLD = "friends"; daily = false',
    'WORLD = "public"; daily = false; inPublicWorld = true',
  ]) {
    const other = game(), sim = start(other);
    sim(mode + "; finishSign(); plains(4)");
    assert(sim("w.sign.done && !quest.best && !quest.signs && !quest.added"), mode);
    assert(sim("!classicRun.code && !comboBits.some(Boolean) && !comboFlashes.length"), mode);
    assert(!other.localStorage.getItem("moth.quest.level"), mode);
    assert(!other.localStorage.getItem("moth.quest.signs") && !other.localStorage.getItem("moth.quest.best"), mode);
  }
  const denied = () => { throw Error("storage blocked"); };
  const offline = start(game("", "", { localStorage: { getItem: denied, setItem: denied } }));
  offline("finishSign(); plains(15); reset()");
  assert(offline("quest.signs === 1 && comboBits[classicCombos.indexOf('.....')] === 1 && !classicRun.code"), "storage denial keeps session progress");
  const legacy = game().localStorage;
  legacy.setItem("moth.bestHops", "6");
  legacy.setItem("moth.open.dailyHops.2020-01-01.v119", "20");
  legacy.setItem("moth.bestEver", "500");
  legacy.setItem("moth.quest.best", "Infinity");
  legacy.setItem("moth.quest.signs", "-1");
  legacy.setItem("moth.quest.kinds", '{"sign":2}');
  legacy.setItem("moth.quest.level", '{"done":3,"slots":["any","plain","sign"],"lit":["","","plain"]}');
  const migrated = start(game("", "", { localStorage: legacy }));
  assert(migrated("quest.best === 20 && !quest.signs && !comboBits.some(Boolean)"),
    "legacy light records do not grant discoveries");
  const old = '{"done":3,"slots":["any","any","sign"],"lit":["drift","",""]}';
  legacy.setItem("moth.quest.level", old);
  const carry = start(game("", "", { localStorage: legacy }));
  carry("plains(15); touch(0)");
  assert(carry("comboBits[classicCombos.indexOf('.....')] === 1"));
  assert.strictEqual(legacy.getItem("moth.quest.level"), old, "old levels stay intact but no longer govern play");
}

// Fly into the middle of three stars, then orbit until a tap can take either end.
function signBoosts() {
  const ctx = game();
  const run = (src) => vm.runInContext(src, ctx);
  run(`
    function enter(offset) {
      reset();
      w.nodes = []; w.holes = []; w.front = 3000;
      const c = w.sign = { cx: 0, cy: -370, z: { name: "Line", o: [0, 1, 2] }, n: 3, lit: 0 };
      c.pts = [-150, 0, 150].map((x, k) => mkNode(x, c.cy, 18, { con: c, k }));
      Object.assign(w.p, { state: "play", node: null, x: offset, y: -342, vy: -300 });
      step();
    }
    function until(test) {
      for (let i = 0; i < 100 && !test(); i++) step();
      if (!test()) throw Error("Did not reach " + test);
    }
    const ordinary = () => !w.p.node && !w.p.boostTo && Math.abs(far(w.p.vx, w.p.vy) - speed() * 2.5) < 0.01;
    enter(12);
    until(() => -dsin(w.p.ang) * w.p.dir > 0.99);
    tap();
  `);
  assert(run("w.sign.lit === 1 && ordinary()"), "an off-centre entry earns no boost even when aligned");
  run(`
    enter(0);
    const middle = copyWorld(w);
    until(() => Math.abs(dsin(w.p.ang)) < 0.1);
    tap();
  `);
  assert(run("ordinary()"), "a mistimed tap still leaps normally");
  run("w = copyWorld(middle); until(() => signTarget()?.k === 0); bump()");
  assert(run("ordinary()"), "an automatic launch cannot spend a boost");
  run("w = copyWorld(middle); until(() => signTarget()?.k === 2); tap()");
  assert(run("w.p.boostTo === w.sign.pts[2] && far(w.p.vx, w.p.vy) > speed() * 3"), "an aligned tap speeds toward the chosen end");
  run("fr = 0.85; frV = 0; step()");
  assert(run("fr === 0.85 && trail.at(-1).boost"), "guided flight holds the constellation in frame and marks the trail");
  run(`
    const flight = copyWorld(w);
    const finish = () => {
      until(() => w.p.node);
      until(() => signTarget()?.k === 0);
      tap();
      until(() => w.p.node);
      return worldHash();
    };
    const live = finish();
  `);
  assert(run("w.p.node.k === 0 && w.sign.done && w.p.signMul === 2 && w.p.combo === 3 && !signTarget()"),
    "a second timed tap crosses the lit star, finishes the sign once and ends the chain");
  assert(run("flight.p.boostTo === flight.sign.pts[2] && !flight.p.boostTo.seen"), "the rewind snapshot owns its target");
  run("w = flight; ghosting = true");
  assert(run("finish() === live"), "replaying a boost in progress reaches the same star and score");
  run("w = middle; until(() => signTarget()?.k === 0); tap(); lightSign(w.sign.pts[0]); step()");
  assert(run("!w.p.boostTo"), "another moth lighting the destination cancels guidance");
}

// Moth 0 sits on a star; moth 1 catches the same star, which knocks moth 0 off. Moth 0 then
// taps after wait steps. Returns whether it was knocked off, how much faster the tap made it,
// and the same again from a copied world.
function bump(wait) {
  return vm.runInContext(
    `(function (day, wait) {
    DAY = day; net.n = 2; net.r = 1; reset();
    if (w.moths.length !== 2) throw new Error("a world round of two must give two moths");
    step(); step();
    const keep = copyWorld(w);
    const go = () => {
      const [a, b] = w.moths;
      const n = w.nodes.find((k) => k !== a.node && !k.rev && k.type === "plain");
      a.node = n; a.landAt = w.stepN; a.rad = n.ot; a.ang = 0; a.dir = 1;
      step();
      w.p = b;
      b.node = null;
      b.x = n.x + n.r + 5; b.y = n.y;
      land(n, true, 5, n.r + 5, 0);
      w.p = lead();
      step();
      const off = !a.node && b.node === n;
      const v0 = Math.hypot(a.vx, a.vy);
      for (let s = 0; s < wait; s++) step();
      const v1 = Math.hypot(a.vx, a.vy);
      tap(0);
      return [off, +(Math.hypot(a.vx, a.vy) / v1).toFixed(4), v0 > 0];
    };
    const r = go();
    w = keep;
    return [r, go()];
  })`,
    worldGame("test"),
  )(day, wait);
}

// and a moth dies when the shared score cannot pay. A swallowed moth leaves a revive in the sky.
function sharedPot() {
  return vm.runInContext(
    `(function () {
    net.n = 2; net.r = 1; reset();
    const [a, b] = w.moths, out = {};
    out.one = a.pot === b.pot;
    const p = a.pot;
    p.score = p.peak = 5;
    // Put a moth in flight just inside the hole's edge, so it bounces or is swallowed this step.
    const drop = (m) => { m.node = null; m.from = null; m.left = true; m.fly = 0; m.x = 0; m.y = -(w.hz + 3); m.vx = 0; m.vy = 0; step(); };
    drop(a);
    out.a = [p.score, p.bounceN, a.state];
    drop(b);
    out.b = [p.score, p.bounceN, b.state];
    drop(a);
    out.dead = [a.state, b.state, p.score];
    const rev = () => w.nodes.filter((n) => n.rev);
    out.rev = rev().map((n) => n.rev);
    const first = rev()[0];
    // The other moth flies into the revive and catches it.
    b.node = null; b.from = null; b.left = true; b.fly = 0; b.x = first.x; b.y = first.y + 1; b.vx = 0; b.vy = 1;
    step();
    out.back = [a.state, a.node === first, b.node === first, a.combo, rev().length];
    // Swallowed again, and a new revive comes.
    p.score = 0;
    drop(a);
    out.again = [a.state, rev().length, rev()[0] !== first, rev()[0] && rev()[0].rev];
    const k = copyWorld(w);
    out.copy = k.moths[0].pot === k.moths[1].pot && k.moths[0].pot !== p;
    return JSON.stringify(out);
  })()`,
    worldGame("pot"),
  );
}

// Three moths in a world. Moth 0 plays a simple bot; the others tap now and then.
// Returns the taps it made and how the round ended.
const WORLD_BOT = `
  const bot = (m, aim) => {
    if (!m.node || m.state === "dead") return false;
    const tx = -dsin(m.ang) * m.dir, ty = dcos(m.ang) * m.dir, home = far(m.x, m.y);
    return w.nodes.some(n => {
      const dx = n.x - m.x, dy = n.y - m.y, d = far(dx, dy);
      return !n.seen && !n.gone && n !== m.node && d < 300 && far(n.x, n.y) > home && (tx * dx + ty * dy) / d > aim;
    });
  };`;
function worldRound(late, taps) {
  return vm.runInContext(
    `(function (late, taps) {
    ${WORLD_BOT}
    net.n = 3; net.r = 1; net.me = 0; net.ins.clear(); net.snaps.clear(); reset();
    const made = [], lows = [];
    // Late taps arrive this many steps after their step, then the sky goes back for them.
    const due = [];
    // Late taps still on their way keep the round going: they can change how it ended.
    for (let s = 0; s < 60 * 120 && (due.length || !w.moths.every(m => m.state === "dead")); s++) {
      if (taps) {
        for (const [ts, i] of taps) if (ts === s) { if (late && i) due.push([ts, i, s + late]); else addIn(ts, i); }
        for (let k = due.length - 1; k >= 0; k--) if (due[k][2] === s) { addIn(due[k][0], due[k][1]); rewind(due[k][0]); due.splice(k, 1); }
      } else {
        if (bot(w.moths[0], 0.99)) { addIn(s, 0); made.push([s, 0]); }
        for (const i of [1, 2]) if (s % (61 + 29 * i) === 7 * i && w.moths[i].state !== "dead") { addIn(s, i); made.push([s, i]); }
      }
      netStep();
      if (s === 300) lows.push(w.moths.indexOf(lead()), w.moths.map(m => m.state === "play" ? far(m.x, m.y) : 1e9).join(), w.front, Math.max(...w.moths.filter(m => m.state === "play").map(m => far(m.x, m.y))));
    }
    // The round stopped with late taps still on their way: they come in now.
    for (const [ts, i] of due) { addIn(ts, i); rewind(ts); }
    return { made, lows, hash: worldHash(), scores: w.moths.map(m => m.pot.score), steps: w.stepN, revN: w.revN };
  })`,
    worldGame("check"),
  )(late, taps);
}

// Play one daily run with a simple aiming bot inside the real game code. It stops at 40 lights so the run ends.
function play(aim, roll = 0) {
  const ctx = game();
  return vm.runInContext(
    `(function (day, aim, roll) {
    DAY = day; daily = true; reset();
    for (let s = 0; s < 60 * 600 && w.p.state !== 'dead'; s++) {
      // Go ahead with other taps, then back: the run must not notice.
      if (roll && s % roll === 0) {
        const keep = copyWorld(w);
        for (let j = 0; j < 90 && w.p.state !== 'dead'; j++) { if (j % 13 === 5) tap(); step(); }
        w = keep;
      }
      if (w.p.node && w.p.hops < 40) {
        const tx = -dsin(w.p.ang) * w.p.dir, ty = dcos(w.p.ang) * w.p.dir, home = far(w.p.x, w.p.y);
        if (w.nodes.some(n => {
          const dx = n.x - w.p.x, dy = n.y - w.p.y, d = far(dx, dy);
          return !n.seen && !n.gone && n !== w.p.node && d < 300 && far(n.x, n.y) > home && (tx * dx + ty * dy) / d > aim;
        })) tap();
      }
      step();
    }
    const run = { aim, taps: w.p.taps.slice(), score: w.p.pot.score, lights: w.p.hops, dead: w.p.state === 'dead' };
    run.ghost = JSON.stringify([flown.xy.slice(0, 600), flown.xy.length]);
    ghostCache.clear();
    reset();
    // Some daily skies defeat the looser bot on its first leap.
    if (!run.score && ghosts.length) throw new Error("a zero-point flight saved a ghost");
    if (run.score) run.rebuilt = JSON.stringify([ghosts[0].xy.slice(0, 600), ghosts[0].xy.length]);
    return run;
  })`,
    ctx,
  )(day, aim, roll);
}

const post = (port, body) =>
  fetch(`http://127.0.0.1:${port}/api/score`, {
    method: "POST",
    body: JSON.stringify({ v: SIM, ...body }),
  }).then(async (r) => ({ status: r.status, ...(await r.json()) }));

(async () => {
  // Either aiming threshold can win on a given daily sky. Submit the
  // higher score first so the ranking and ghost checks have a known leader.
  const [good, poor] = [play(0.995), play(0.9)].sort((a, b) => b.score - a.score);
  assert(good.dead && poor.dead && good.score > 0, "bot runs must finish");
  const back = play(good.aim, 41);
  assert.strictEqual(
    JSON.stringify([back.score, back.taps]),
    JSON.stringify([good.score, good.taps]),
    "a copied world must play on exactly as before",
  );
  assert.deepStrictEqual(
    replay(day, good.taps).score,
    good.score,
    "replay must match the played score",
  );
  // A ghost recorded in flight must match the same run worked out from its taps.
  assert.strictEqual(good.ghost, good.rebuilt, "ghosts must match");

  dailySaves();
  titleOrbit();
  foundSigns();
  assert.strictEqual(JSON.stringify(ember()), "[true,true]", "a lit ember burns down and blows after the moth jumps off");
  assert.strictEqual(emberChain(false), emberChain(true), "a replay produces the same chain reaction");
  smallHoles();
  signBoosts();
  starQuests();
  const fullComboSave = classicSignals();
  spacing();
  spiralAndDensity();
  mothlight();
  frameWork();
  phraseWork();
  flightAnimation();

  // A moth that catches an occupied star knocks the first moth off; a quick tap boosts it.
  const quick = bump(5), slow = bump(60);
  for (const r of [quick, slow])
    assert.strictEqual(JSON.stringify(r[0]), JSON.stringify(r[1]), "a copied world must bump the same way");
  assert.strictEqual(JSON.stringify(quick[0]), "[true,1.35,true]", "a knocked-off moth that taps quickly gets a boost");
  assert.strictEqual(JSON.stringify(slow[0]), "[true,1,true]", "a knocked-off moth that taps late gets none");

  // The score belongs to the hole in a world: bounces cost all moths 1, then 3, then 5.
  {
    const r = JSON.parse(sharedPot());
    assert.strictEqual(r.one, true, "moths in a world share one pot");
    assert.deepStrictEqual(r.a, [4, 1, "play"], "the first bounce costs 1 from the shared score");
    assert.deepStrictEqual(r.b, [1, 2, "play"], "the other moth's bounce costs 3, from the same score");
    assert.deepStrictEqual(r.dead, ["dead", "play", 1], "a moth dies when the shared score cannot pay 5, and the score stays while a moth flies");
    assert.deepStrictEqual(r.rev, [1], "a swallowed moth leaves one revive");
    assert.deepStrictEqual(r.back, ["play", true, true, 0, 0], "catching it brings the moth back on the same star, with no combo");
    assert.strictEqual(r.again[0], "dead");
    assert.deepStrictEqual([r.again[1], r.again[2], r.again[3]], [1, true, 1], "swallowed again, a new revive comes");
    assert.strictEqual(r.copy, true, "a copied world keeps one shared pot of its own");
  }

  // In a world the sky follows the lowest moth still playing, and new stars come out ahead of the highest.
  const ontime = worldRound(0, null);
  assert(ontime.made.filter((t) => t[1] === 0).length > 5, "the world bot must play");
  const [low, dists, front, top] = ontime.lows;
  const d = dists.split(",").map(Number);
  assert.strictEqual(low, d.indexOf(Math.min(...d)), "the sky follows the lowest moth");
  assert(front > top + 700, "stars come out ahead of the highest moth");
  assert(ontime.revN > 0, "the world round must see a revive caught");
  // Taps from other moths that arrive late, within the copies kept or long after, end the same way.
  for (const late of [7, 400]) {
    const r = worldRound(late, ontime.made);
    assert.strictEqual(
      JSON.stringify([r.hash, r.scores, r.revN]),
      JSON.stringify([ontime.hash, ontime.scores, ontime.revN]),
      "late taps " + late + " steps late must end the same",
    );
  }

  // Worlds starts offline. Classic still ranks the browser's own ghosts.
  {
    const calls = [];
    const c = game("", "", { fetch: url => calls.push(url) });
    const run = src => vm.runInContext(src, c);
    assert(run('results.worlds && w.p.state === "ready" && !campaignCleared() && campaignIndex() === 0'));
    assert(run("selectStage(1); campaignIndex() === 0"), "locked skies are skipped");
    run("press()");
    assert(run('soloCampaign && inPublicWorld && !WORLD && !daily && w.stage === 0 && w.moths.length === 1'));
    assert(run('w.p.state === "play" && w.p.active && !w.p.node && w.p.canLift'), "the first tap launches");
    run("leaveSky()");
    assert(run('!soloCampaign && !inPublicWorld && results.worlds && w.p.state === "ready"'));
    assert(run('selectBoard(false); press(); daily && !inPublicWorld && !WORLD && w.p.state === "play"'));
    assert.deepStrictEqual(calls, []);
  }
  {
    const c = game("?world=ignored", "", { Blazium: {}, fetch: () => assert.fail("solo fetch") });
    const run = (src) => vm.runInContext(src, c);
    assert.strictEqual(run('daily && !WORLD && !net.ws'), true);
    run('selectBoard(false); w.p.pot.score = w.p.pot.peak = 12; die("test"); reset(); w.p.pot.score = w.p.pot.peak = 5; die("test")');
    assert.strictEqual(run('board.top.map(r => r.score).join()'), "12,5");
    assert.strictEqual(run('rivals.length'), 2);
    run(`
      for (let i = 1; i <= 12; i++) {
        w.p.taps = [i]; w.p.pot.score = i * 10; saveOwnGhost();
      }
      serverGhosts = [{ name: "rival", taps: [70] }];
      ghostCache.set(DAY + "70", { xy: [], sc: [] });
      setRivals();
    `);
    assert(run("ghostCache.size === 6 && rivals.every(r => ghostCache.has(DAY + r.taps.join()))"),
      "only the five best personal flights and current rivals stay cached");
  }

  {
    const { localStorage } = game();
    const old = {
      "moth.worlds.cleared": "8",
      "moth.worlds.lamp.v1.cleared": '["moth","moon","swarth","swarth:1"]',
      "moth.worlds.groups.moth.MOTH": "2",
      "moth.worlds.groups.moth.MOTH.pairs": "3",
      "moth.worlds.groups.swarth.WHITE VELVET.pairs": "3",
      "moth.worlds.groups.swarth:1.THE ROOM IS FULL OF MOTHS.pairs": "3",
    };
    for (const [key, value] of Object.entries(old)) localStorage.setItem(key, value);
    const fresh = game("", "", { localStorage });
    const run = src => vm.runInContext(src, fresh);
    assert(run("campaignIndex() === 0 && !cleared(1) && !cleared(anthologyStart) && !signals[0].marks.length"));
    run("unlockStages(anthologyStart); selectStage(anthologyStart)");
    assert.equal(run("signals[w.stage].marks.length"), 0, "the new book starts with a fresh signal");
    for (const [key, value] of Object.entries(old)) assert.equal(localStorage.getItem(key), value);
    for (const stage of [10, 11, 340, 514, 515, 516, 524, 525]) {
      const context = game("", "", { localStorage });
      vm.runInContext(`unlockStages(${stage})`, context);
      const restored = game("", "", { localStorage });
      assert.equal(vm.runInContext("campaignCleared()", restored), stage);
      assert.equal(vm.runInContext("w.stage", restored), Math.min(stage, 524));
    }
    // Progress saved in the old book order keeps every finished page and resumes at the first unread one.
    const page = run("JSON.stringify([...STAGES.slice(0, 10).map(s => s.id), ...BOOK.map(s => s.id)])");
    localStorage.setItem("moth.worlds.lamp.v2.cleared", JSON.stringify(JSON.parse(page).slice(0, 300)));
    const moved = game("", "", { localStorage });
    const next = vm.runInContext("campaignCleared()", moved);
    const saved = new Set(JSON.parse(page).slice(0, 300));
    assert(next > 150 && !saved.has(vm.runInContext("STAGES[campaignCleared()].id", moved)));
    assert(vm.runInContext("cleared(STAGES.findIndex(s => s.id === 'bryusov:4'))", moved), "a finished guest stays finished");
  }

  {
    const c = game();
    vm.runInContext("gotBoard({ day: DAY, top: [], campaignCleared: 3 })", c);
    assert(vm.runInContext("campaignIndex() === 0 && !campaignCleared()", c),
      "legacy public room scores cannot skip the new solo chapter");
    vm.runInContext("unlockStages(3)", c);
    const restored = game("", "", { localStorage: c.localStorage });
    assert(vm.runInContext("campaignIndex() === 3 && w.stage === 3", restored));
    vm.runInContext("gotBoard({ day: DAY, top: [], campaignCleared: 1 }); press()", restored);
    const run = src => vm.runInContext(src, restored);
    assert(run("soloCampaign && w.stage === 3"), "older progress cannot relock a stage");
    const saved = run("best");
    run(`
      w.charge = w.p.pot.peak = 24;
      Object.assign(w.p, { x: 0, y: -w.hz, vx: 0, vy: 30 });
      step();
      for (let i = 0; i < 360; i++) step();
    `);
    assert(run('w.p.state === "dead" && !soloCampaign && !inPublicWorld && !w.nodes.some(n => n.rev)'));
    assert(run("results.worlds && campaignIndex() === 3 && campaignCleared() === 3"));
    assert.equal(run("best"), saved, "a Worlds death leaves classic records alone");
    run("press()");
    assert(run('soloCampaign && w.stage === 3 && w.charge === 0 && w.p.state === "play" && !w.p.node && w.p.canLift'),
      "only a tap starts a fresh attempt at the same stage");
  }

  // The packed build still uses the hosted daily board. Worlds never needs a seat or room.
  {
    const page = packedPage(), calls = [], sockets = [];
    const api = page.match(/name="moth:api" content="([^"]+)"/)?.[1];
    assert.strictEqual(api, "https://moth.ratimics.com/api");
    assert.deepStrictEqual(page.match(/https?:\/\/[^"\s]+/g), [api], "only the verified game API ships as a URL");
    assert.deepStrictEqual(page.match(/author: "[^"]+"/g), html.match(/author: "[^"]+"/g), "keep every author credit");
    class MockSocket {
      constructor(url) { sockets.push(String(url)); }
    }
    const fetch = async url => {
      calls.push(url);
      return { json: async () => ({ day, top: [] }) };
    };
    const c = game("", api, { fetch, WebSocket: MockSocket }, "", page);
    const run = src => vm.runInContext(src, c);
    await new Promise(setImmediate);
    run('selectBoard(true); w.p.state = "dead"; w.p.deadT = 1; playResults()');
    assert(run('soloCampaign && !WORLD && w.stage === 0 && w.p.state === "play"'));
    await new Promise(setImmediate);
    assert.deepStrictEqual(calls.sort(), [api + "/board", api + "/letters"]);
    assert.deepStrictEqual(sockets, []);
  }

  // A stalled hosted board and an available Scripted bridge cannot delay a campaign flight.
  {
    const calls = [], host = "https://sapi.blazium.online/v1/test";
    const c = game("", "", {
      fetch: url => { calls.push(url); return new Promise(() => {}); },
      Blazium: { godotCall: name => calls.push(name) },
      mothLive: { available: async () => true, open: () => calls.push("open") },
    }, host);
    await new Promise(setImmediate);
    assert(vm.runInContext('press(); const before = w.stepN; step(); soloCampaign && w.stepN > before', c));
    assert.deepStrictEqual(calls, [host + "/board"]);
  }

  // The hosted daily board works without a lobby. Post only a new best and recover from quota errors.
  {
    const calls = [], host = "https://sapi.blazium.online/v1/test";
    const fetch = async (url, opts) => {
      calls.push([url, opts]);
      return { json: async () => url.endsWith("/score") ? { error: "limit" } : { day, top: [], total: 0, ghosts: [] } };
    };
    const c = game("?world=ignored", "", { fetch, Blazium: {} }, host);
    const run = (src) => vm.runInContext(src, c);
    await new Promise(setImmediate);
    assert.strictEqual(run("daily && !WORLD && !net.ws && !board.local"), true);
    assert.strictEqual(calls[0][0], host + "/board");
    assert.deepStrictEqual(JSON.parse(calls[0][1].body), { day, v: SIM, id: run("pid") });
    run('w.p.taps = [0]; w.p.pot.score = w.p.pot.peak = 12; die("test")');
    await new Promise(setImmediate);
    assert.strictEqual(calls[1][0], host + "/score");
    assert.strictEqual(calls[1][1].headers["content-type"], "application/json");
    assert.deepStrictEqual(JSON.parse(calls[1][1].body).taps, [0]);
    assert.strictEqual(run("board.local && board.top[0].score"), 12);
    run('reset(); w.p.pot.score = w.p.pot.peak = 4; die("test")');
    assert.strictEqual(calls.length, 2);
    assert.strictEqual(run("board.top.length"), 2);
  }

  // A busy score worker should not lose a personal best or submit a later run.
  {
    const bodies = [];
    const fetch = async (url, opts) => {
      if (url.endsWith("/score")) {
        bodies.push(opts.body);
        if (bodies.length === 1) return { status: 503, json: async () => ({ error: "busy" }) };
      }
      return { status: 200, json: async () => ({ day, top: [], ghosts: [], total: bodies.length }) };
    };
    const ctx = game("", "", { fetch, setTimeout: (done) => setImmediate(done) }, "https://example.test");
    await new Promise(setImmediate);
    await vm.runInContext(`
      w.p.taps = [10, 20]; w.p.pot.score = 8;
      const pending = submitRun(); reset(); w.p.taps = [30]; pending;
    `, ctx);
    assert.strictEqual(bodies.length, 2);
    assert.strictEqual(bodies[1], bodies[0]);
    assert.deepStrictEqual(JSON.parse(bodies[1]).taps, [10, 20]);
    assert.strictEqual(vm.runInContext("board.total", ctx), 2);
  }

  // Fly sends even a lower score from a later flight. Do not let it cancel
  // the retry of a better flight or let an old reply overwrite newer standings.
  {
    const timers = [], calls = [];
    const fetch = async (url, opts) => {
      if (url.endsWith("/score")) {
        calls.push(JSON.parse(opts.body).taps);
        if (calls.length === 1) return { status: 503 };
      }
      return { status: 200, json: async () => ({ day, top: [], total: calls.length }) };
    };
    const c = game("", "/api", { fetch, setTimeout: (done) => timers.push(done) });
    await new Promise(setImmediate);
    vm.runInContext('w.p.taps = [4]; w.p.pot.score = 20; submitRun()', c);
    await new Promise(setImmediate);
    await vm.runInContext('w.p.taps = [8]; w.p.pot.score = 4; submitRun()', c);
    timers.shift()();
    await new Promise(setImmediate);
    assert.deepStrictEqual(calls, [[4], [8], [4]]);
    assert.strictEqual(vm.runInContext("board.total", c), 2);
  }

  // Blazium may send an HTML gateway error instead of a Scripted API reply.
  // Show local flights immediately, wait for Retry-After, and ignore late reads.
  {
    const host = "https://sapi.blazium.online/v1/test", timers = [], calls = [];
    const wait = (done, ms) => timers.push({ done, ms });
    const fetch = async (url, options) => {
      calls.push(url);
      assert(options.signal instanceof AbortSignal);
      if (calls.length === 1) return { status: 504, headers: { get: (h) => h === "Retry-After" ? "45" : null } };
      return { status: 200, json: async () => ({ day, top: [], total: 8 }) };
    };
    const c = game("", "", { fetch, setTimeout: wait }, host);
    const run = (src) => vm.runInContext(src, c);
    await new Promise(setImmediate);
    assert(run("board.local && boardMsg.includes('retrying')"));
    assert.strictEqual(timers[0].ms, 45000);
    run('w.p.taps = [3]; w.p.pot.score = w.p.pot.peak = 9; die("test")');
    await new Promise(setImmediate);
    timers.shift().done();
    await new Promise(setImmediate);
    assert.deepStrictEqual(calls, [host + "/board", host + "/score"]);
    assert(run("board.total === 8 && !boardMsg"));
  }

  // After two failed attempts, retry today's best once the gateway recovers.
  // Reloading during a cooldown must neither bypass it nor lose the replay.
  {
    const host = "https://sapi.blazium.online/v1/test", timers = [], calls = [];
    const fetch = async (url, options) => {
      calls.push([url, options.body]);
      if (url.endsWith("/score") && calls.length < 4) return { status: 504 };
      return { status: 200, json: async () => ({ day, top: [], total: 10 }) };
    };
    const options = { fetch, setTimeout: (done, ms) => timers.push({ done, ms }) };
    const c = game("", "", options, host);
    options.localStorage = c.localStorage;
    await new Promise(setImmediate);
    vm.runInContext('w.p.taps = [4, 9]; w.p.pot.score = w.p.pot.peak = 12; die("test"); reset()', c);
    await new Promise(setImmediate);
    assert.strictEqual(timers[0].ms, 30000);
    timers.shift().done();
    await new Promise(setImmediate);
    assert.strictEqual(timers.length, 0);
    assert.strictEqual(calls.length, 3);
    assert(vm.runInContext("board.local && boardMsg.includes('reload')", c));
    const reload = game("", "", options, host);
    await new Promise(setImmediate);
    assert.strictEqual(calls.length, 3);
    assert(timers[0].ms > 0 && timers[0].ms <= 30000);
    timers.shift().done();
    await new Promise(setImmediate);
    assert.deepStrictEqual(calls[3], calls[1]);
    assert.deepStrictEqual(JSON.parse(calls[3][1]).taps, [4, 9]);
    assert(vm.runInContext("board.total === 10 && !boardMsg", reload));
    game("", "", options, host);
    await new Promise(setImmediate);
    assert.strictEqual(calls[4][0], host + "/board", "a verified flight is not sent again on reload");
  }

  // Stale rules and invalid runs do not benefit from a retry.
  {
    const host = "https://sapi.blazium.online/v1/test", calls = [];
    const fetch = async (url) => {
      calls.push(url);
      return url.endsWith("/board")
        ? { status: 409, ok: false, json: async () => ({ error: "version" }) }
        : { status: 400, ok: false, json: async () => ({ error: "bad run" }) };
    };
    const c = game("", "", { fetch }, host);
    await new Promise(setImmediate);
    assert(vm.runInContext("board.local && boardMsg.includes('reload')", c));
    vm.runInContext('w.p.taps = [2]; w.p.pot.score = w.p.pot.peak = 5; die("test")', c);
    await new Promise(setImmediate);
    assert(vm.runInContext("board.local && boardMsg === 'Flight not verified'", c));
    game("", "", { fetch, localStorage: c.localStorage }, host);
    await new Promise(setImmediate);
    assert.deepStrictEqual(calls, [host + "/board", host + "/score", host + "/board"]);
  }

  // The short embed can switch from classic rankings to the campaign.
  {
    const calls = [], ink = [];
    const pen = new Proxy(function () {}, {
      get: (_, key) => {
        if (key === "measureText") return (s) => ({ width: String(s).length * 7 });
        if (key === "fillText") return (s) => ink.push(String(s));
        return pen;
      },
      apply: () => pen, set: () => true,
    });
    const canvas = { getContext: (k) => (/webgl/.test(k) ? null : pen), addEventListener() {}, focus() {} };
    const host = "https://sapi.blazium.online/v1/test";
    const moths = { rank: 8, total: 9, best: 24, top: Array.from({ length: 5 }, (_, i) => ({ name: "Pilot " + i, score: 50 - i })) };
    const c = game("", "", {
      document: { getElementById: () => canvas, querySelector: (q) => /moth:board/.test(q) ? { content: host } : null },
      innerWidth: 536, innerHeight: 301,
      fetch: async url => {
        calls.push(url);
        return { json: async () => ({ day, top: [], moths }) };
      },
    });
    const run = (src) => vm.runInContext(src, c);
    const render = () => {
      ink.length = 0;
      run('scrT = 2; menu.hits = []; if (w.p.state === "ready") drawTitle(W / 2, 1); else drawRankings(W / 2)');
    };
    const choose = (name) => run('(([x,y,r,b]) => menuAt((x+r)/2,(y+b)/2))(menu.hits.find(h => h[5] === "' + name + '"))');
    await new Promise(setImmediate);
    run('selectBoard(false); die("test"); w.p.deadT = 1');
    render();
    assert.deepStrictEqual(ink.filter((s) => s.startsWith("Pilot")), ["Pilot 0", "Pilot 1", "Pilot 2", "Pilot 3"]);
    assert(ink.includes("GLOBAL HIGH  L") && ink.some((s) => s.includes("#8") && s.includes("XXIV")));
    choose("Worlds");
    render();
    assert(run("results.worlds && campaignIndex() === 0"));
    assert(ink.includes("WORLDS") && !ink.join(" ").includes("NIGHT SKY"));
    assert(!ink.includes("FRIENDS") && !ink.includes("SOLO"));
    choose("Moth");
    assert(run("!results.worlds"));
    render();
    choose("Worlds");
    run("press()");
    assert(run('soloCampaign && !WORLD && w.p.state === "play"'));
    assert.deepStrictEqual(calls, [host + "/board"]);
  }

  // A landing can hatch the cocoon early. An active death uses the same
  // catchable star, keeps its record and resets only that moth's score.
  {
    const c = worldGame();
    const run = (s) => vm.runInContext(s, c);
    run(`WORLD = "sky-001"; daily = false; inPublicWorld = true;
      net.n = 8; net.r = 1; reset(); changePlayer(0,"join");
      while (mine().state === "cocoon" && w.stepN < 200) netStep();
      changePlayer(1,"join");`);
    assert(run('mine().state === "play" && w.moths[1].state === "cocoon"'));
    run(`w.p = mine(); w.p.pot.score = w.p.pot.peak = 42;
      land(w.moths[1].node, false, 24, 24, 0);`);
    assert(run('w.moths[1].state === "play" && w.moths[1].node === mine().node'));
    assert(run("mine().pot.score === 42 && w.moths[1].pot.score === 0"));
    run(`w.p = w.moths[1]; act(); w.p.pot.score = w.p.pot.peak = 7;
      die("test"); w.p = mine();`);
    assert(run('w.moths[1].state === "cocoon" && !w.moths[1].idle && w.moths[1].record === 7'));
    run('land(w.moths[1].node, false, 24, 24, 0)');
    assert(run('w.moths[1].state === "play" && w.moths[1].pot.peak === 0 && mine().pot.score === 42'));
    run('addSign(); const saved = JSON.stringify(skySnapshot()); for(let i=0;i<60;i++)netStep()');
    const state = run("worldHash()");
    run('restoreSky(JSON.parse(saved)); for(let i=0;i<60;i++)netStep()');
    assert.equal(run("worldHash()"), state, "late arrival preserves shared star and sign references");
  }

  // A saved room URL opens the campaign like any other link.
  {
    const c = game("?world=home&pin=1234", "/api", { fetch: () => new Promise(() => {}), WebSocket: undefined });
    const run = src => vm.runInContext(src, c);
    assert(run('daily && results.worlds && !WORLD && !net.ws && !net.pin'));
    assert(run('selectBoard(false); press(); w.p.state === "play" && daily && !WORLD && !soloCampaign'));
  }

  // Localization, mode selection and shared flight.
  {
    const mkCanvas = (ink, colors) => {
      const attrs = {};
      let alpha = 1;
      const pen = new Proxy(function () {}, {
        get: (_, key) => {
          if (key === "globalAlpha") return alpha;
          if (key === "measureText") return (s) => ({ width: String(s).length * 7 });
          if (key === "fillText") return (s) => ink.push(String(s));
          return pen;
        },
        apply: () => pen, set: (_, key, value) => {
          if (key === "globalAlpha") alpha = value;
          if (key === "fillStyle") colors?.push(value);
          return true;
        },
      });
      return {
        attrs,
        canvas: {
          getContext: (k) => (/webgl/.test(k) ? null : pen),
          addEventListener() {},
          focus() {},
          setAttribute: (k, v) => { attrs[k] = v; },
        },
      };
    };

    classicFlashes(mkCanvas, false, fullComboSave);
    classicFlashes(mkCanvas, true, fullComboSave);
    assert.strictEqual(vm.runInContext("lang", game()), "en", "headless default language is English");

    const { canvas } = mkCanvas([]);
    const room = worldGame("", { document: { getElementById: () => canvas, querySelector: () => ({ content: "/api" }) } });
    const pickMode = mode => vm.runInContext(`
      menu.hits = []; drawTitle(W / 2, 1);
      (([x,y,r,b]) => menuAt((x+r)/2,(y+b)/2))(menu.hits.find(h => h[5] === "${mode}"));
    `, room);
    assert.equal(vm.runInContext("modes.join()", room), "Moth,Worlds");
    pickMode("Moth");
    assert(vm.runInContext("!results.worlds && !WORLD && !inPublicWorld", room));
    pickMode("Worlds");
    assert(vm.runInContext("results.worlds && !WORLD", room));

    {
      const sockets = [];
      class Wire {
        constructor(url) {
          this.url = url;
          this.readyState = 0;
          this.sent = [];
          sockets.push(this);
        }
        open() {
          this.readyState = 1;
          this.onopen();
        }
        send(payload) {
          this.sent.push(JSON.parse(payload));
        }
        msg(t, peers) {
          this.onmessage({ data: JSON.stringify({ t, seat: 1, peers }) });
        }
        close(code = 1000) {
          this.readyState = 3;
          this.onclose({ code });
        }
      }
      const ctx = worldGame("", { WebSocket: Wire, performance: { now: () => 100 } });
      const run = (s) => vm.runInContext(s, ctx);
      run("syncPhrase(0,.016)");
      assert.equal(sockets.length, 0);
      run("launchCampaign(); syncPhrase(100,.016)");
      const first = sockets[0];
      assert.equal(first.url.pathname, "/api/phrase");
      assert.equal(first.url.searchParams.get("stage"), run("STAGES[0].id"));
      first.open();
      assert.equal(first.sent.length, 1);
      assert.equal(first.sent[0].x, run("w.p.x"));
      assert.equal(first.sent[0].t, "move");
      assert.ok(first.sent[0].p <= 1);
      const one = { seat: 0, x: 20, y: -200, a: 3.1, p: 0.5 };
      const before = run("JSON.stringify(w.nodes)");
      first.msg("phrase", [one, { ...one, seat: 1 }, { ...one, seat: -1 }]);
      assert.equal(run("phraseRoom.peers.size"), 1);
      first.msg("peers", [{ ...one, x: 150, a: -3.1 }]);
      run("syncPhrase(1000,.016)");
      assert.equal(first.sent.length, 2);
      assert.ok(run("phraseRoom.peers.get(0).x>20 && phraseRoom.peers.get(0).x<150 && phraseRoom.peers.get(0).a>3.10"));
      assert.equal(run("JSON.stringify(w.nodes)"), before);
      first.msg("peers", []);
      assert.equal(run("phraseRoom.peers.size"), 0);
      run("w.stage=10;syncPhrase(1200,.016)");
      assert.equal(first.readyState, 3);
      assert.equal(sockets[1].url.searchParams.get("stage"), run("STAGES[10].id"));
      sockets[1].open();
      first.msg("peers", [one]);
      assert.equal(run("phraseRoom.peers.size"), 0);
      sockets[1].close(4029);
      run("syncPhrase(1,.016)");
      assert.equal(sockets.length, 2);
      run("syncPhrase(100000,.016)");
      assert.equal(sockets.length, 3);
      sockets[2].open();
      run("leaveSky();syncPhrase(100100,.016)");
      assert.equal(run("phraseRoom"), null);
      assert.equal(sockets[2].readyState, 3);
      run("selectBoard(false);press();syncPhrase(100200,.016)");
      assert.equal(sockets[3].url.searchParams.get("stage"), "level:1");
      sockets[3].open();
      sockets[3].msg("phrase", [one]);
      assert(run("phraseRoom.peers.size === 1 && w.moths.length === 1"));
      run('for (let i = 0; i < 15; i++) land(mkNode(0, -600, 20), true, 0, 1, 0); syncPhrase(100300,.016)');
      assert(run("comboBits[classicCombos.indexOf('.....')] === 1 && phraseRoom.peers.size === 1"));
      assert.equal(sockets.length, 4, "a discovery keeps the current Classic sky and peers");
      run('die("test");syncPhrase(100400,.016)');
      assert.equal(sockets[3].readyState, 3);
      assert.equal(run("phraseRoom"), null);
    }
    const labels = [], hud = mkCanvas(labels);
    const hudGame = () => game("", "", { document: { getElementById: () => hud.canvas, querySelector: () => null } });
    const activation = vm.runInContext(`(() => {
      setLang("zh"); press();
      const frames = [];
      let group, stars, marks;
      drawQuestStars = row => { group = row.needs.join(""); };
      questStar = () => stars++;
      panel = () => marks++;
      function sample() {
        group = ""; stars = marks = 0;
        drawJourney(1);
        frames.push([group, morseCalls.length, stars, marks]);
      }
      sample();
      land(mkNode(0, -600, 20), false, 9, 20, 0);
      sample();
      land(mkNode(0, -600, 20), true, 0, 20, 0);
      scrT += .3; sample();
      bump();
      w.runT += .3;
      sample();
      return JSON.stringify({frames, total: signals[0].beats.length, cue: signals[0].rows[0].ends[0]});
    })()`, hudGame());
    const {frames, total, cue} = JSON.parse(activation);
    assert.deepEqual(frames, [["",0,0,total],["",0,0,total],["22111",1,0,total - cue],["22111",1,0,total - cue]],
      "only the active group becomes stars before the first character closes");
    const opening = vm.runInContext(`(() => {
      press();
      land(mkNode(0, -600, 20), true, 0, 20, 0);
      const radii = [];
      questStar = (x, y, r, color, lit, stroke) => { if (stroke !== 1) radii.push(r); };
      questLink = () => {};
      const sample = t => {
        scrT = t;
        radii.length = 0;
        drawJourney(1);
        return radii.slice(0, 4);
      };
      const sizes = [sample(0), sample(.095), sample(.4)];
      const send = () => { keyDown(1, 0); keyUp(1, 280); };
      send();
      sizes.push(sample(.49));
      send();
      let active;
      drawQuestStars = row => { active = row.letter; };
      sample(.72);
      return { sizes, active, points: signals[0].points };
    })()`, hudGame());
    const [small, pop, rest, tap] = opening.sizes;
    assert(small[0] < rest[0] && pop[0] > rest[0] && pop[0] > pop[2], "linked stars pop from left to right");
    assert(tap[2] > rest[2] && tap[0] === rest[0], "a tap pulses the following dash");
    assert(opening.active === "O" && !opening.points, "open O while the two dashes for M are still in flight");
    const stacks = vm.runInContext(`(() => {
      W = 390; H = 760;
      unlockStages(2); selectStage(2); press();
      const marks = [], groups = [], stars = [];
      const paint = drawGroup;
      panel = (x, y, w, h) => marks.push([w, h]);
      drawGroup = (r, digit, x, y, unit, color) => {
        groups.push([r.letter, x, y, color]);
        paint(r, digit, x, y, unit, color);
      };
      drawQuestStars = (r, x, y, gap) => stars.push([r.letter, x, y, gap]);
      drawJourney(1);
      const preview = { groups: [...groups], marks: [...marks], calls: morseCalls.length, stars: stars.length };
      land(mkNode(0, -600, 20), true, 0, 20, 0);
      function sample(t) {
        stars.length = 0;
        scrT = t;
        drawJourney(1);
        return [...stars];
      }
      const first = sample(.3);
      keyDown(1, 0); keyUp(1, 60);
      keyDown(1, 0); keyUp(1, 300);
      const a = sample(.34), b = sample(.38), c = sample(.42), last = sample(.6);
      return { preview, first, a, b, c, last, calls: morseCalls.length, points: signals[2].points };
    })()`, hudGame());
    const { groups, marks: pending } = stacks.preview;
    assert.equal(stacks.preview.calls + stacks.preview.stars, 0);
    assert.equal(groups.map(g => g[0]).join(""), "ALAMP");
    assert(groups[0][1] < groups[1][1] && groups.slice(1).every((g, i) =>
      g[1] === groups[1][1] && (!i || g[2] > groups[i][2])), "one vertical Morse stack per word");
    assert(groups.every(g => g[3] === groups[0][3]), "no active highlight before contact");
    assert(pending.every(([w,h]) => h === pending[0][1] && (w === h || w === 2.4 * h)),
      "first and future letters use the same dots and dashes");
    assert.equal(stacks.first[0][0], "A");
    assert.equal(stacks.calls, 1);
    assert.equal(stacks.points, 0);
    for (const pair of [stacks.a, stacks.b, stacks.c]) {
      assert.equal(pair.map(g => g[0]).join(""), "AL");
      assert(pair[0][1] < pair[1][1], "the two groups stay in reading order");
      assert.equal(pair[1][2], stacks.first[0][2], "the typing baseline stays fixed during the slide");
    }
    assert(stacks.a[0][3] > stacks.b[0][3] && stacks.b[0][3] > stacks.c[0][3], "A shrinks");
    assert(stacks.a[1][3] < stacks.b[1][3] && stacks.b[1][3] < stacks.c[1][3], "L expands");
    assert(stacks.first[0][1] < stacks.a[1][1] && stacks.a[1][1] < stacks.b[1][1] &&
      stacks.b[1][1] < stacks.c[1][1] && stacks.c[1][1] < stacks.last[0][1],
      "words and active stars slide toward center together");
    assert.equal(stacks.last.length, 1);
    assert.equal(stacks.last[0][2], stacks.first[0][2], "the next stars settle on the same baseline");
    for (const language of ["es", "zh", "en", "ru"]) {
      const samples = vm.runInContext(`(() => {
        W = 390; H = 760;
        setLang("${language}"); unlockStages(10); selectStage(10); press();
        land(mkNode(0, -600, 20), true, 0, 20, 0);
        const s = signals[10], positions = [];
        drawQuestStars = (row, x, y, gap) => positions.push([x, y, gap * questSpan(row) / 2]);
        w.p.keyFlight = true;
        for (let i = 1; i <= s.beats.length; i++) {
          keyQueue.length = i - 1;
          followTaps(queuedPosition());
          scrT += .3;
          drawJourney(1);
        }
        return { positions, total: s.beats.length };
      })()`, hudGame());
      assert.equal(samples.positions.length, samples.total);
      assert(samples.positions.every(([x, y, half]) => x - half >= 48 && x + half <= 342 && y === samples.positions[0][1]),
        language + " keeps every queued answer on its text line and clear of the side controls");
    }
    const preview = vm.runInContext(`(() => {
      W = 390; H = 760;
      setLang("zh"); unlockStages(13);
      const s = signalFor(13), prefix = s.rows.slice(0, 8).reduce((n, r) => n + r.needs.length, 0);
      store(s.key, "4".repeat(prefix));
      selectStage(13); press();
      const marks = [], decoded = [];
      text = c => { if (c !== "‹") decoded.push(c); };
      drawGroup = (row, digit, x, y) => marks.push([digit,x,y]);
      drawJourney(1);
      return [decoded.join(""), marks.slice(0,4)];
    })()`, hudGame());
    assert.equal(preview[0], "不知哪个恶天使在Hélène Swarth", "the poet signs the flight");
    assert.equal(preview[1].length, 4);
    assert(preview[1].every(([digit,x,y], i) => i === digit && x === preview[1][0][1] && (!i || y > preview[1][i-1][2])),
      "Chinese keeps all four digits stacked");
    const journey = hudGame(), flight = hudGame();
    const trail = src => vm.runInContext(src, journey);
    const fly = src => vm.runInContext(src, flight);
    const lines = ["MOTH", "MOON", "A LAMP", "IT CALLS", "I CIRCLE IT", "A WING BURNS", "THE FLAME ASKS",
      "WHY NOT THE SUN", "WHY NOT THE MOON", "THE MOON CALLS ME HOME"];
    assert.deepEqual([...fly("STAGES.slice(0, openingLength).map(s => s.word)")], lines);
    assert.deepEqual([...fly('Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ", c => MORSE[c])')], alphabet);
    const code = c => alphabet[c.charCodeAt(0) - 65];
    const savedClassic = fly(`
      function hit(type = "plain", cr = 0, comet = false) {
        const n = mkNode(0, -600, 20, { type });
        if (comet) brush(n, cr, 20, 0);
        else land(n, directHit(n, cr), cr, 20, 0);
      }
      selectBoard(false); press(); for (let i = 0; i < 15; i++) hit();
      selectBoard(true); unlockStages(STAGES.length);
      JSON.stringify(comboBits);
    `);
    assert.strictEqual(JSON.parse(savedClassic)[fly("classicCombos.indexOf('.....')")], 1);
    function revealed(prefix) {
      fly("drawJourney(1); w.runT += 0.5; scrT += .5");
      labels.length = 0;
      fly("drawJourney(1)");
      assert.equal(labels[0], "‹");
      assert.equal(labels.at(-1), fly("stageLabel(w.stage).name"), "the flight names its poem");
      const visible = labels.slice(1, -1).join("");
      assert(prefix.endsWith(visible) && visible.length >= Math.min(prefix.length, 5),
        JSON.stringify({ prefix, visible, width: fly("W") }));
      assert.equal(fly('signals[w.stage].letters.slice(0, signals[w.stage].index).join("")'), prefix.replace("?", ""));
    }
    for (const [i, line] of lines.entries()) {
      const letters = line.replaceAll(" ", "");
      fly(`selectStage(${i}); press()`);
      assert.equal(fly('signals[w.stage].rows.map(row => row.letter).join("")'), letters);
      if (i < 2) assert(fly('w.nodes.every(n => n.type === "plain")'), line + " opens on plain stars");
      fly("hit()");
      assert(fly("!signals[w.stage].marks && !signals[w.stage].pairs.size"), "the setup star leaves every mark unplayed");
      revealed("");
      if (!i) {
        fly('for (let j = 0; j < 13; j++) hit("plain", 7, true)');
        assert(fly("w.p.pot.score > 75"), "off-center comets score without revealing a letter");
        revealed("");
        fly('hit(); hit("plain", 7); hit(); hit("drift"); hit("plain", 7); hit("drift", 7)');
        revealed("");
      }
      for (const [j, pattern] of Array.from(letters, code).entries()) {
        const needs = Array.from(pattern, g => g === "." ? 1 : 2);
        for (const [k, need] of needs.entries()) {
          const type = k % 2 ? "drift" : "plain";
          for (let h = 1; h <= need; h++) {
            fly(`hit("${type}", 0, ${h === need && need > 1})`);
            const complete = k === needs.length - 1 && h === need;
            const prefix = letters.slice(0, complete ? j + 1 : j);
            revealed(prefix + (line.startsWith("WHY") && prefix === letters ? "?" : ""));
          }
        }
      }
      fly("leaveSky()");
      assert.equal(fly("JSON.stringify(comboBits)"), savedClassic, "Worlds leaves Classic achievements intact");
    }
    assert.equal(fly("typeof drawDestination"), "undefined");
    const badges = vm.runInContext(`(() => {
      unlockStages(2); selectStage(2); press();
      const signal = signals[2], stars = [], letters = [];
      for (let i = 0; i < 8; i++) recordSignal({ type: "plain", r: 20 }, 0);
      mergeLetters(signal.global, [2, 1, 0, 6, 0]);
      mergeLetters(signal.global, [1, 0, 0, 0, 0]);
      questStar = (x, y, r, color, filled) => stars.push([color, filled]);
      text = (letter, x, y, size, color) => letters.push([letter, color]);
      drawPhrase(2, 200, 40, 348, 1);
      return JSON.stringify({ stars, letters });
    })()`, hudGame());
    const { stars: high, letters: decoded } = JSON.parse(badges);
    assert.deepEqual(decoded, [["A", "#00dcff"], ["L", "#00dcff"]]);
    assert.equal(high.length, 2, "one record per word, including partially decoded LAMP");
    assert.deepEqual(high[0], ["#ff9a3c", false], "a better global record stays hollow");
    assert.deepEqual(high[1], ["#585574", false], "a partial word stays hollow");
    for (const [stage, prefix, pairs] of [[0, "MO", 1], [9, "THEMOONCALLSMEH", 3]]) {
      const bank = Array.from(prefix, code).join("").length;
      const { stars, links, marks, letters } = vm.runInContext(`(() => {
        W = 320; unlockStages(${stage});
        store(signalFor(${stage}).key, "1".repeat(${bank})); selectStage(${stage}); press();
        land(mkNode(0, -600, 20), true, 0, 20, 0);
        w.runT += 1; scrT += 1;
        const stars = [], marks = [], letters = [];
        text = (c, x, y, size) => { if (c !== "‹" && c.length === 1) letters.push({ x, y: y - size * .36 }); };
        let links = 0;
        questStar = (x, y, r, color, lit, stroke) => { if (!stroke) stars.push({ x, y, r }); };
        questLink = () => links++;
        panel = (x, y, width, height) => marks.push({ x, y, width, height });
        drawJourney(1);
        return { stars, links, marks, letters };
      })()`, hudGame());
      assert.equal(links, pairs);
      assert.equal(stars.length, pairs * 2);
      const pending = lines[stage].replaceAll(" ", "").slice(prefix.length + 1);
      assert.equal(marks.map(m => m.width === m.height ? "." : "-").join(""), Array.from(pending, code).join(""),
        "the active stars replace their own code and later letters retain their patterns");
      assert(marks.every(m => m.height === marks[0].height &&
        m.x >= 44 && m.x + m.width <= 276), "the next word stack fits beside the answer");
      const previous = letters.at(-1);
      assert(stars.every(s => Math.abs(s.y - previous.y) < .01 && s.x - s.r > previous.x &&
        s.x + s.r < marks[0].x), "inline stars fit between the earned and unearned letters");
    }
    {
      const frames = vm.runInContext(`(() => {
        W = 390; H = 780;
        const stage = STAGES.findIndex(s => s.id === "bryusov:3");
        unlockStages(stage);
        const s = signalFor(stage);
        store(s.key, "1".repeat(s.rows[17].offset));
        selectStage(stage); press();
        land(mkNode(0, -600, 20), true, 0, 20, 0);
        let cue, glyphs;
        drawQuestStars = (r, x, y) => cue = [r.letter, x, y];
        drawLetter = (_, i, x, y, size) => glyphs[i] = { x, y, size };
        function sample(t) {
          scrT = w.runT = t;
          glyphs = [];
          drawJourney(1);
          return { cue, glyphs, gap: glyphs[13].x - glyphs[12].x };
        }
        const before = sample(1);
        w.p.keyFlight = true;
        keyQueue.length = s.rows[17].needs.length - 1;
        followTaps(queuedPosition());
        const queued = sample(1.3);
        w.p.keyFlight = false;
        keyQueue.length = 0;
        while (s.index < 18) recordSignal({ type: "plain", r: 20 }, 0);
        const mid = sample(1.42), packed = sample(1.6);
        beginSignal(s);
        return { before, queued, mid, packed, resumed: sample(2) };
      })()`, hudGame());
      const { before, queued, mid, packed, resumed } = frames;
      assert.equal(before.cue[0], "R");
      assert.equal(queued.cue[0], "S");
      assert(Math.abs(before.gap - queued.gap) < 1e-6, "queued marks leave HARDER open until the R lands");
      assert(queued.gap > mid.gap && mid.gap > packed.gap, "letters close smoothly");
      assert.equal(packed.glyphs[12].size, 13);
      assert(packed.glyphs[7].x > 16, "GROWS and HARDER both fit on a phone");
      assert(packed.glyphs[12].x - packed.glyphs[11].x > packed.gap, "words stay separated");
      assert(queued.cue[1] >= mid.cue[1] && mid.cue[1] >= packed.cue[1] && packed.cue[1] > 195);
      assert.equal(queued.cue[2], packed.cue[2]);
      assert(packed.glyphs[0].x > 35 && packed.cue[1] > 240,
        "the phone keeps the first word while making room for the next stack");
      assert.deepEqual(resumed, packed);
    }
    {
      const frames = vm.runInContext(`(() => {
        W = 260; H = 380;
        const stage = STAGES.findIndex(s => s.id === "bryusov:3");
        unlockStages(stage);
        const s = signalFor(stage);
        store(s.key, "1".repeat(s.rows[17].offset));
        selectStage(stage); press();
        land(mkNode(0, -600, 20), true, 0, 20, 0);
        g.measureText = () => ({ width: 14 });
        let ink;
        drawLetter = (_, i, x, y, size) => ink.push({ i, left: x - 7 * size / 13, alpha: g.globalAlpha });
        function frame(t) {
          scrT = w.runT = t;
          ink = [];
          drawJourney(1);
          return ink;
        }
        const before = frame(1);
        while (s.index < 18) recordSignal({ type: "plain", r: 20 }, 0);
        return [before, ...Array.from({ length: 42 }, (_, i) => frame(1 + i / 60))];
      })()`, hudGame());
      for (const frame of frames) {
        assert(frame.every(c => c.left >= 48), "no glyph crosses the back button boundary");
        const older = frame.filter(c => c.i >= 7 && c.i < 12);
        assert(!older.length || older.length === 5 && older.every(c => c.alpha === older[0].alpha),
          "GROWS always fades as a whole word");
      }
      assert.equal(frames[0].filter(c => c.i >= 12).length, 5, "HARDE fits even before the last tap");
      assert.equal(frames.at(-1).filter(c => c.i >= 12).length, 6, "the full word fits after the last tap");
    }
    {
      const row = vm.runInContext(`(() => {
        W = 1334; H = 745;
        const stage = STAGES.findIndex(s => s.id.startsWith("ahli-9:"));
        unlockStages(stage);
        const s = signalFor(stage);
        const start = s.letters.join("").indexOf("NIGHTAFTER");
        store(s.key, "1".repeat(s.rows[start + 7].offset));
        selectStage(stage); press();
        land(mkNode(0, -600, 20), true, 0, 20, 0);
        scrT = w.runT = 1;
        const layout = journeyLayout(1), marks = [];
        let left, cue;
        drawLetter = (_, i, x) => { if (i === start) left = x - s.verseLayout.widths[i] / 2; };
        drawQuestStars = (_, x) => cue = x;
        drawGroup = (r, d, x) => marks.push([r.letter, x]);
        drawWords(layout);
        return { left, cue, right: marks.at(-1)[1] + layout.pitch / 2, text: marks.map(m => m[0]).join("") };
      })()`, hudGame());
      assert.equal(row.text, "ERNIGHTHEFLIESINTOTHEFLAME", "only the current line contributes Morse stacks");
      assert(row.left < row.cue && row.cue < 667 && Math.abs(row.left + row.right - 1334) < 1,
        "NIGHT AF, the T stars and the remaining Morse share a centered line");
    }
    const lift = vm.runInContext(`(() => {
      W = 1050; H = 700;
      const stage = STAGES.findIndex(s => s.id === "bryusov:3");
      unlockStages(stage);
      const s = signalFor(stage);
      store(s.key, "1".repeat(s.rows[28].offset));
      store(s.key + ".best", "14".repeat(14).padEnd(s.rows.length, "0"));
      selectStage(stage); press();
      land(mkNode(0, -600, 20), true, 0, 20, 0);
      const letters = [];
      let cue;
      drawLetter = (_, i, x, y, size, u, rank) => letters.push({ i, x, y, rank });
      drawQuestStars = (r, x, y) => cue = [r.letter, x, y];
      function sample(t) {
        scrT = w.runT = t;
        letters.length = 0;
        drawJourney(1);
        const { lines, room } = journeyLayout(1);
        const poses = h => liftedLines(s, lines, h).lifted.map(({ opacity, y }) => [opacity, y]);
        return { cue, letters: [...letters], normal: poses(room), compact: poses(21) };
      }
      const initial = sample(1);
      w.p.keyFlight = true;
      keyQueue.length = s.rows[28].needs.length - 1;
      followTaps(queuedPosition());
      const queued = sample(1.3);
      w.p.keyFlight = false;
      keyQueue.length = 0;
      const complete = end => {
        while (s.index < end) recordSignal({ type: "plain", r: 20 }, 0);
        followTaps({ letter: s.index, slot: 0 });
      };
      complete(29);
      const mid = sample(1.67), high = sample(2.1);
      const held = sample(62);
      complete(51);
      const swap = sample(62.38), second = sample(63), later = sample(125);
      beginSignal(s);
      const restored = sample(0);
      return { initial, queued, mid, high, held, swap, second, later, restored };
    })()`, hudGame());
    {
      const { initial, queued, mid, high, held, swap, second, later, restored } = lift;
      assert.equal(initial.cue[0], "R");
      assert(Math.abs(initial.letters[0].x - 4 + initial.cue[1] + 46 - 1050) < 1,
        "earned words and the active stars share the center of the line");
      assert.equal(queued.cue[0], "E");
      assert(queued.letters.length && queued.letters.at(-1).i === 27);
      assert(queued.letters.every(l => l.y === initial.cue[2]), "tapping ahead cannot raise an unfinished line");
      for (const frame of [queued, mid, high, held, swap, second, later]) {
        assert(frame.cue[1] > 100 && frame.cue[1] < 950);
        assert.equal(frame.cue[2], initial.cue[2]);
      }
      assert(queued.cue[1] > mid.cue[1] && mid.cue[1] > high.cue[1] && high.cue[1] < 525,
        "the next line comes back to center as the finished one rises");
      assert(mid.letters.at(-1).y < initial.cue[2] && high.letters[28].y < mid.letters.at(-1).y);
      assert.equal(high.letters.length, 29);
      assert(high.letters.every(l => l.rank === 1 && l.y === high.letters[0].y),
        "each closed word takes the lowest of its alternating letter tiers");
      assert.deepEqual(held, high, "the last line waits for the player");
      assert(swap.letters[28].y < held.letters[28].y && swap.letters[28].y < swap.letters[29].y);
      for (const size of ["normal", "compact"]) {
        const [[alpha, y]] = held[size], [[fading, up], [, incomingY]] = swap[size];
        assert(fading > 0 && fading < alpha && up < y && up > 0);
        assert.equal(incomingY, y);
        assert.deepEqual(second[size], held[size]);
        assert.deepEqual(restored[size], second[size], "only the latest line returns on resume");
      }
      assert.equal(second.letters.length, 22);
      assert.equal(second.letters[0].i, 29);
      assert.equal(second.letters[0].y, held.letters[0].y);
      assert.deepEqual(later, second, "the replacement also stays visible");
    }
    const fixed = vm.runInContext(`(() => {
      W = 390; H = 760;
      setLang("es");
      const stage = STAGES.findIndex((_, i) => i >= 10 && signalFor(i).letters.join("").startsWith("HUYENDELGRIS"));
      unlockStages(stage);
      const s = signalFor(stage), prefix = "HUYENDELGRISDELCREPÚSCULOLO";
      store(s.key, "1".repeat(s.rows[prefix.length].offset));
      selectStage(stage); press();
      const anchors = [], cues = [];
      text = (c, x, y) => { if (c !== "‹" && c.length === 1) anchors.push([c, x, y]); };
      drawQuestStars = (row, x, y) => cues.push([row.letter, x, y]);
      const sample = () => {
        anchors.length = 0; scrT += .3;
        drawJourney(1);
        return anchors.slice(-2);
      };
      const preview = sample();
      land(mkNode(0, -600, 20), true, 0, 20, 0);
      const active = sample();
      keyDown(1, 0); keyUp(1, 60);
      const missed = sample();
      return { preview, active, missed, cues };
    })()`, hudGame());
    assert.equal(fixed.preview.map(a => a[0]).join(""), "LO");
    assert.deepEqual(fixed.active, fixed.preview);
    assert.deepEqual(fixed.missed, fixed.preview);
    assert.equal(fixed.cues[0][0], "C");
    assert(fixed.cues[0][1] > fixed.active[1][1], "the active C follows LO");
    assert(Math.abs(fixed.cues[0][2] - (fixed.active[1][2] - 16 * .36)) < .01, "C stays on the same line");
    assert.deepEqual(fixed.cues[0], fixed.cues[1]);
    function marks(stage) {
      return trail(`(() => {
        const draw = panel, boxes = [];
        panel = (x, y, width, height) => boxes.push({ x, y, width, dash: width > height });
        unlockStages(${stage}); selectStage(${stage}); drawStage(200, 1);
        panel = draw;
        return boxes;
      })()`);
    }
    const colors = [], verseHud = mkCanvas([], colors);
    const verseGame = game("", "", { document: { getElementById: () => verseHud.canvas, querySelector: () => null } });
    const record = vm.runInContext(`(() => {
      unlockStages(3);
      store(signalFor(2).key + ".best", "22121");
      selectStage(1, true);
      mergeLetters(signalFor(2).global, [2, 2, 6, 2, 4]);
      const stars = [];
      questStar = (x, y, r, color, lit) => stars.push([color,lit]);
      drawVerseRecord(reading.lines[2], 200, 90, 18, 340, false);
      return JSON.stringify(stars);
    })()`, verseGame);
    assert.deepEqual({ stars: JSON.parse(record), colors }, {
      stars: [["#ff9a3c",true], ["#ff9a3c",false]],
      colors: ["#ff9a3c", "#00dcff", "#00dcff", "#00dcff", "#00dcff"],
    }, "each word takes its lowest tier and one record star");
    {
      const frames = vm.runInContext(`(() => {
        W = 390; H = 760;
        unlockStages(2);
        const s = signalFor(2);
        store(s.key, "1".repeat(s.rows[4].offset));
        store(s.key + ".best", "24632");
        selectStage(2); press();
        s.global = [2, 6, 5, 4, 6];
        let letters, stars;
        drawLetter = (_, i, x, y, size, u, rank, light, close) => letters.push({ i, x, y, rank, close });
        questStar = (x, y, r, color, lit) => stars.push({ x, y, color, lit });
        function frame(t, age) {
          letters = []; stars = [];
          scrT = w.runT = t;
          if (age == null) drawJourney(1);
          else drawPassage(w.gate.passage, 1, age);
          return { letters, stars };
        }
        const before = frame(1);
        while (s.index < s.rows.length) recordSignal({type:"plain",r:20}, 0);
        openWormhole();
        frame(1);
        const mid = frame(1.12), held = frame(2);
        return { before, mid, held, start: frame(2, 0), moving: frame(2, .35), page: frame(2, 1) };
      })()`, hudGame());
      assert.equal(frames.before.letters.map(l => l.rank).join(""), "2463");
      assert.equal(frames.before.stars.length, 1);
      assert(frames.mid.letters[1].close > 0 && frames.mid.letters[1].close < 1);
      assert.equal(frames.held.letters.map(l => l.rank).join(""), "22222");
      assert.equal(frames.held.stars.length, 2);
      assert(frames.held.stars[0].lit && !frames.held.stars[1].lit);
      assert.equal(frames.held.stars[1].color, "#4f7dff");
      assert.equal(frames.held.stars[1].x, (frames.held.letters[1].x + frames.held.letters[4].x) / 2);
      assert.deepEqual(frames.start.stars, frames.held.stars, "the falling line inherits the word anchors");
      assert.equal(frames.start.letters.length, 5);
      assert.equal(frames.page.stars.length, 2);
      assert(frames.moving.stars[1].y > frames.start.stars[1].y && frames.moving.stars[1].y < frames.page.stars[1].y);
    }
    {
      const { mid, page, count } = vm.runInContext(`(() => {
        W = 390; H = 780;
        const stage = STAGES.findIndex(s => s.id === "bryusov:3");
        unlockStages(stage);
        const s = signalFor(stage);
        store(s.key, "1".repeat(s.beats.length - 1));
        selectStage(stage); press();
        while (s.index < s.rows.length) recordSignal({type:"plain",r:20}, 0);
        openWormhole();
        w.runT = scrT = 2;
        drawJourney(1);
        function sample(age) {
          const alpha = {};
          recordStar = word => { alpha[word.first] = g.globalAlpha; };
          drawPassage(w.gate.passage, 1, age);
          return Object.values(alpha);
        }
        return { mid: sample(.4), page: sample(.82), count: s.units.length };
      })()`, hudGame());
      assert(mid.at(-1) > .9 && mid[0] < mid.at(-1) * .75, "the final line leads the returning verse");
      assert.equal(page.length, count);
      assert(page.every(a => a === 1), "all words and stars settle together on the page");
    }
    {
      const fall = vm.runInContext(`(() => {
        W = 390; H = 780;
        drawGas = () => {};
        selectStage(0); press();
        const s = signals[0];
        while (s.index < s.rows.length) recordSignal({type:"plain",r:20}, 0);
        openWormhole();
        let stars;
        recordStar = (_, x, y) => stars.push(y);
        function sample(age) {
          w.gate.age = scrT = w.runT = age;
          stars = [];
          drawTunnel();
          return stars;
        }
        const closing = sample(.14), closed = sample(.26), falling = sample(1);
        enterWormhole();
        const entry = sample(1);
        return { closing, closed, falling, entry };
      })()`, hudGame());
      assert.equal(fall.falling.length, 1);
      assert(fall.closing[0] < fall.closed[0] && fall.closed[0] < fall.falling[0],
        "the winning word falls as it closes while the player still flies");
      assert.deepEqual(fall.entry, fall.falling, "entering the hole continues the same page");
    }
    const moon = marks(1);
    const gap = i => moon[i].x - moon[i - 1].x - moon[i - 1].width;
    assert(gap(3) > 0 && gap(4) > 0 && moon[5].x === moon[2].x && moon[5].y > moon[2].y,
      "both Os in MOON align vertically and their dashes stay distinct");
    assert.equal(new Set(moon.map(m => m.y)).size, 4, "one Morse row per letter in MOON");
    assert.equal(marks(2).map(m => m.dash ? "-" : ".").join(""), Array.from("ALAMP", code).join(""),
      "both words are visible from the first tap");
    labels.length = 0;
    trail("store(signalFor(2).key, '11'); selectStage(2); menu.hits = []; drawStage(200, 1)");
    assert.equal(labels.join(""), "A", "the trail restores only the letters earned so far");
    const stop = id => trail(`(([x,y,r,b]) => menuAt((x+r)/2,(y+b)/2))(menu.hits.find(h => h[5] === "${id}"))`);
    function readTrail() {
      labels.length = 0;
      trail("menu.hits = []; drawStage(200, 1)");
      return labels.filter(s => /[A-Z]/.test(s));
    }
    stop("it-calls");
    assert.equal(trail("campaignIndex()"), 2, "future stars are visible but locked");
    stop("moon");
    assert(trail("campaignIndex() === 1 && !soloCampaign"), "reading a cleared star does not launch a replay");
    assert.deepEqual(readTrail(), ["MOTH", "MOON"], "only complete lines are readable");
    stop("Leave");
    assert.equal(trail("campaignIndex()"), 2, "back restores the original stage");
    assert.deepEqual(readTrail(), ["A"], "reading preserves the unfinished line");
    stop("moth");
    readTrail();
    stop("a-lamp");
    assert.equal(trail("campaignIndex()"), 2, "tap the open star to resume");
    assert.deepEqual(readTrail(), ["A"]);
    trail("unlockStages(9); selectStage(8); menu.hits = []; drawStage(200, 1)");
    stop("the-moon-calls-me-home");
    assert.equal(trail("campaignIndex()"), 9, "the trail follows the moth to the finale");
    const finale = lines.at(-1).replaceAll(" ", "");
    labels.length = 0;
    assert.equal(marks(9).map(m => m.dash ? "-" : ".").join(""), Array.from(finale, code).join(""),
      "the stacked preview shows every mark across all words");
    assert.equal(labels.length, 0, "the trail keeps the chapter title hidden until the final clear");
    trail("unlockStages(10); drawStage(200, 1)");
    assert.equal(labels.join(""), finale + "THE LAMP AND THE MOON");
    readTrail();
    journey.Image = class {};
    stop("the-moon-calls-me-home");
    const prologue = ["Moth Worlds", "THE LAMP AND THE MOON", ...lines.map(s => s.startsWith("WHY") ? s + "?" : s)];
    assert.deepEqual(readTrail(), prologue);
    assert.equal(hud.attrs["aria-label"], prologue.join("\n"));
    assert.equal(trail("plate.img.src"), "plates/front.webp");
    stop("why-not-the-sun");
    assert.deepEqual(readTrail(), lines.map(s => s.startsWith("WHY") ? s + "?" : s),
      "the first full stanza keeps its line breaks and punctuation");
    stop("Leave");
    trail("unlockStages(versesStart + 2); selectStage(versesStart + 2)");
    readTrail();
    stop("i-have-crossed");
    assert.deepEqual(readTrail(), ["I HAVE CROSSED", "THE GREAT DARK"], "stay within the selected stanza");
    trail("press()");
    assert(trail("soloCampaign && w.stage === versesStart && campaignCleared() === versesStart + 2"), "replay the selected line without losing progress");

    const inkEs = [];
    const { attrs: esAttrs, canvas: esCanvas } = mkCanvas(inkEs);
    const docEs = { documentElement: { lang: "en" }, getElementById: () => esCanvas, querySelector: () => ({ content: "" }) };
    const host = "https://sapi.blazium.online/v1/test";
    const moths = { rank: 8, total: 9, best: 24, top: Array.from({ length: 5 }, (_, i) => ({ name: "Pilot " + i, score: 50 - i })) };
    const esDoc = { documentElement: { lang: "en" }, getElementById: () => esCanvas, querySelector: (q) => /moth:board/.test(q) ? { content: host } : null };
    const esGame = game("", "", {
      navigator: { language: "es-ES" },
      document: esDoc,
      fetch: async (url) => {
        if (url === host + "/board") return { json: async () => ({ day, top: [], moths }) };
        throw new Error("Unexpected request " + url);
      },
    });
    const runEs = (src) => vm.runInContext(src, esGame);
    assert.strictEqual(runEs("lang"), "es", "Spanish browser language is auto-detected");
    assert.strictEqual(esDoc.documentElement.lang, "es");
    assert(esAttrs["aria-label"].includes("Pulsa espacio"));
    assert.strictEqual(runEs('signName({ name: "Taurus" }) + "," + signName({ name: "Scorpius" })'), "Tauro,Escorpio");
    runEs("selectBoard(false); scrT = 2; drawTitle(W / 2, 1)");
    assert(inkEs.includes("TOCA PARA SALTAR"));
    await new Promise(setImmediate);
    runEs('die("test"); w.p.deadT = 1; scrT = 2');
    inkEs.length = 0;
    runEs("menu.hits = []; drawRankings(W / 2)");
    assert(inkEs.includes("MUNDOS") && inkEs.includes("RÉCORD GLOBAL  L"));
    runEs('(([x,y,r,b]) => menuAt((x+r)/2,(y+b)/2))(menu.hits.find(h => h[5] === "Worlds"))');
    await new Promise(setImmediate);
    inkEs.length = 0;
    runEs("scrT = 2; menu.hits = []; drawRankings(W / 2)");
    assert(!inkEs.join(" ").includes("CIELO NOCTURNO"));
    inkEs.length = 0;
    runEs("press(); draw()");
    assert(runEs("soloCampaign && !WORLD"));
    assert(inkEs.includes("‹") && !inkEs.join(" ").includes("Ilumina estrellas"));
    assert(!inkEs.join(" ").includes("CIELO NOCTURNO"));
    runEs('(([x,y,r,b]) => menuAt((x+r)/2,(y+b)/2))(menu.hits.find(h => h[5] === "Leave"))');
    assert(runEs('!soloCampaign && w.p.state === "ready"'));
    runEs('selectBoard(false); w.p.state = "dead"; boardMsg = "Flight not verified"; scrT = 2; drawRankings(W / 2)');
    assert(inkEs.includes("Vuelo no verificado"));
    assert.strictEqual(runEs("boardMsg"), "Flight not verified", "canonical error state stays intact");

    runEs('setLang("en")');
    assert.strictEqual(runEs("lang"), "en");
    assert.strictEqual(esDoc.documentElement.lang, "en");
    assert.strictEqual(esGame.localStorage.getItem("moth.lang"), "en");
    inkEs.length = 0;
    runEs("scrT = 2; drawRankings(W / 2)");
    assert(inkEs.includes("Flight not verified"));

    assert.strictEqual(vm.runInContext("lang", game("?lang=es", "", { navigator: { language: "en-US" } })), "es", "?lang=es overrides English");
    assert.strictEqual(vm.runInContext("lang", game("?lang=en", "", { navigator: { language: "es-MX" } })), "en", "?lang=en overrides Spanish");

    // Spanish theme song random selection, queued language switch, and fallback when missing.
    const audioFor = (search, rand = 0, zone = 1) => {
      const created = [], gains = [];
      class FakeAudio {
        constructor() { this.paused = true; created.push(this); }
        play() { this.paused = false; this.plays = (this.plays || 0) + 1; this.onplay?.(); return Promise.resolve(); }
        pause() { this.paused = true; }
      }
      class FakeAC {
        constructor() { this.currentTime = 0; this.state = "running"; this.destination = {}; }
        createGain() {
          const gain = {
            value: 0,
            ramps: [],
            cancelScheduledValues() {},
            setValueAtTime(v) { this.value = v; },
            setTargetAtTime() {},
            linearRampToValueAtTime(v, t) { this.ramps.push([v, t]); },
          };
          const node = { gain, connect() { return this; }, disconnect() {} };
          gains.push(node);
          return node;
        }
        createMediaElementSource() { return { connect() { return this; } }; }
        resume() { return Promise.resolve(); }
      }
      const c = game(search, "", {
        Audio: FakeAudio,
        AudioContext: FakeAC,
        Math: Object.assign(Object.create(Math), { random: () => rand }),
        document: { ...docEs, hidden: false },
      });
      vm.runInContext(`sound(); w.p.pot.zoneTop = ${zone}; music(true)`, c);
      return { c, el: created[0], created, gains };
    };
    const esAudio1 = audioFor("?lang=es", 0);
    assert.strictEqual(esAudio1.el.src, "songs/5-es-1.m4a");
    const esAudio2 = audioFor("?lang=es", 0.9);
    assert.strictEqual(esAudio2.el.src, "songs/5-es-2.m4a");
    esAudio1.el.onerror();
    assert.strictEqual(esAudio1.el.src, "songs/5.m4a");
    assert.strictEqual(vm.runInContext("esSongMissing", esAudio1.c), true);
    const enAudio = audioFor("?lang=en", 0);
    assert.strictEqual(enAudio.el.src, "songs/5.m4a");
    vm.runInContext('setLang("es")', enAudio.c);
    assert.strictEqual(enAudio.created.length, 1);
    assert.strictEqual(enAudio.el.src, "songs/5.m4a", "changing language lets the current song finish");
    vm.runInContext("toggleMusic(); toggleMusic()", enAudio.c);
    assert.strictEqual(enAudio.el.src, "songs/5.m4a", "unmuting resumes the same track");
    enAudio.el.onended();
    assert.strictEqual(enAudio.el.src, "songs/5-es-1.m4a");

    const jungle = audioFor("?lang=en", 0, 0);
    const runMusic = src => vm.runInContext(src, jungle.c);
    runMusic("inPublicWorld = true; w.stage = 1; music()");
    assert.strictEqual(jungle.created.length, 0, "Night Sky keeps its quiet opening");
    const first = runMusic("w.stage = 2; music(); el");
    assert(first && !first.paused, "Jungle music starts on arrival");
    assert.strictEqual(first.src, "songs/amen-drift.m4a");
    assert.strictEqual(runMusic("w.stage = 3; music(); w.stage = 4; music(); el"), first);
    assert.strictEqual(first.plays, 1, "crossing between Jungle stages keeps the same playback");
    assert(runMusic("w.stage = 5; music(); !jungleActive"));
    assert(runMusic("w.stage = 6; music(); jungleActive"));
    assert(runMusic("w.stage = 7; music(); !jungleActive"));
    assert.strictEqual(first.plays, 1, "alternating Worlds never interrupt the current song");
    runMusic("w.stage = 4; music()");
    assert.strictEqual(runMusic("el.onended(); el.src"), "songs/tape-worn-momentum.m4a");
    assert(runMusic("document.hidden = true; music(); !el.paused"), "the current song finishes in the background");
    assert(runMusic("document.hidden = false; music(); !el.paused"));
    assert(runMusic("toggleMusic(); el.paused"));
    assert(runMusic("toggleMusic(); !el.paused"));
    assert.strictEqual(runMusic("el.onended(); el.src"), "songs/amen-drift.m4a");
    assert(runMusic("w.p.pot.zoneTop = 2; music(); leaveSky(); music(); playing && !el.paused"));
    assert.strictEqual(first.src, "songs/amen-drift.m4a");
    assert.strictEqual(runMusic("el.onended(); el.src"), "songs/tape-worn-momentum.m4a");
    assert(runMusic("el.onended(); !playing"), "the queue drains outside Jungle");
    assert.strictEqual(runMusic("inPublicWorld = true; w.stage = 2; music(); el.src"), "songs/amen-drift.m4a");
    assert.strictEqual(runMusic("el.onerror(); el.src"), "songs/tape-worn-momentum.m4a");
    assert(runMusic("el.onerror(); music(); !playing"), "two unavailable tracks stop without a request loop");

    const mixed = audioFor("?lang=en", 0, 2);
    const runMixed = src => vm.runInContext(src, mixed.c);
    runMixed("inPublicWorld = true; w.stage = 2; w.p.pot.zoneTop = 0; music()");
    assert.strictEqual(mixed.el.src, "songs/5.m4a");
    assert.strictEqual(mixed.el.plays, 1);
    assert.strictEqual(runMixed("el.onended(); el.src"), "songs/1.m4a", "earlier unlocks keep their place");
    assert.strictEqual(runMixed("el.onended(); el.src"), "songs/amen-drift.m4a");
    runMixed("leaveSky(); music(); inPublicWorld = true; w.stage = 2; music()");
    assert.strictEqual(mixed.el.plays, 3, "leaving and re-entering never restarts a song");
    assert.strictEqual(runMixed("queue.length"), 2);
    assert.strictEqual(runMixed("el.onended(); el.src"), "songs/tape-worn-momentum.m4a");
    assert.strictEqual(mixed.created.length, 1);
  }

  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;

  // Two screens in one world over the server: a round starts, both see the same taps, both end the same.
  {
    const api = `http://127.0.0.1:${port}/api`;
    const a = legacyRoom("pair", api),
      b = legacyRoom("pair", api);
    const run = (c, src) => vm.runInContext(src, c);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (f, ms, what) => {
      for (const t0 = Date.now(); !f(); await wait(5))
        if (Date.now() - t0 > ms) throw new Error("timed out: " + what);
    };
    await until(() => run(a, "net.here") === 2 && run(b, "net.here") === 2, 3000, "both here");
    run(a, "netPress()");
    await until(() => run(a, "net.phase") === "run" && run(b, "net.phase") === "run", 3000, "round");
    assert.strictEqual(run(a, "net.n + ',' + net.me") + run(b, "',' + net.n + ',' + net.me"), "2,0,2,1");
    // Each moth carries the name the board gives its player, and both screens know both names.
    const names = [nameOf(run(a, "pid")), nameOf(run(b, "pid"))];
    for (const c of [a, b]) assert.strictEqual(run(c, "JSON.stringify(net.names)"), JSON.stringify(names), "moths have their players' names");
    const live = await fetch(`http://127.0.0.1:${port}/api/worlds`).then((r) => r.json());
    assert.deepStrictEqual(live.worlds.map((x) => [x.name, x.here, x.run]), [["pair", 2, true]], "the world list shows the live world");
    // Each screen plays its own moth with the bot, frame by frame, until the round ends.
    const tick = (c) =>
      run(c, `(function(){ ${WORLD_BOT} if (net.phase === "run" && mine() && mine().hops < 8 && bot(mine(), 0.99)) netPress(); netFrame(0); return net.phase; })()`);
    await until(() => [tick(a), tick(b)].join() === "open,open", 60000, "round end " + run(a, "JSON.stringify([w.stepN, w.moths.map(m => [m.state, m.hops, m.pot.score])])"));
    const ends = [a, b].map((c) => run(c, "JSON.stringify([net.agree, net.hash, w.moths.map(m => m.pot.score)])"));
    assert.strictEqual(ends[0], ends[1], "both screens end the same");
    assert.strictEqual(JSON.parse(ends[0])[0], true, "the server sees the screens agree");
    console.log("world pair", ends[0], "late test", ontime.scores, ontime.steps, "revives", ontime.revN);
    // The world's level is the round's shared score, played again by the server from its own taps.
    const room = rooms.get("pair"), pot = run(a, "w.moths[0].pot.peak");
    const again = worldReplay("pair", 2, room.taps, 1e5);
    assert.strictEqual(again.pot, pot, "the server plays the round to the same score");
    assert.strictEqual(again.hash, JSON.parse(ends[0])[1], "the server ends the round the same as the screens");
    await room.scored;
    assert.strictEqual(levelOf("pair"), pot, "the world's level is its best round");
    await until(() => run(a, "net.lv") === pot, 3000, "level sent");
    const listed = await fetch(`http://127.0.0.1:${port}/api/worlds`).then((r) => r.json());
    assert.strictEqual(listed.worlds[0].level, pot, "the world list gives the level");
    // The stars the hole ate, by kind, counted by the server's own replay and kept with the world.
    const kinds = ["plain", "drift", "twin", "pulsar", "fade", "sign", "revive"];
    const ate = JSON.parse(JSON.stringify(again.stats));
    assert.deepStrictEqual(Object.keys(ate), kinds, "the replay counts every kind of star");
    assert(Object.values(ate).reduce((x, y) => x + y) > 0, "the hole ate some stars");
    assert.deepStrictEqual(statsOf("pair"), ate, "the world keeps the round's counts");
    assert.deepStrictEqual(listed.worlds[0].stats, ate, "the world list gives the counts");
    console.log("world stats", JSON.stringify(ate));

    // Locking: a moth here locks the world and gets a PIN; no one comes in without it.
    run(a, 'netSend({ t: "lock" })');
    await until(() => run(a, "net.lockMine") && run(b, "net.locked") && !run(b, "net.lockMine"), 3000, "locked");
    const pin = run(a, "net.pin");
    assert.match(pin, /^\d{4}$/, "the locker gets a PIN");
    assert.strictEqual(run(b, "net.pin"), "", "only the locker gets the PIN");
    const locked = await fetch(`http://127.0.0.1:${port}/api/worlds`).then((r) => r.json());
    assert.strictEqual(locked.worlds[0].locked, true, "the world list shows the lock");
    assert(!/"pin"/.test(JSON.stringify(locked)), "the world list never gives the PIN");
    const c = legacyRoom("pair", api, { fetch });
    await until(() => run(c, "pad && pad.name") === "pair", 3000, "no PIN, so the pad opens");
    assert.strictEqual(run(c, "net.msg"), "locked", "the page says the world is locked");
    for (const d of String((+pin + 1) % 10000).padStart(4, "0")) run(c, `padKey("${d}")`);
    await until(() => run(c, "pad && pad.msg") === "wrong pin", 3000, "a wrong PIN is refused");
    assert.strictEqual(rooms.get("pair").peers.size, 2, "a refused moth is not let in");
    run(c, 'padKey("x")');
    assert.strictEqual(run(c, "WORLD"), "", "giving up on the PIN goes back to the daily sky");
    const d = legacyRoom("pair", api, {}, pin);
    await until(() => run(d, "net.here") === 3 && run(d, "net.locked"), 3000, "the right PIN lets you in");
    run(b, 'netSend({ t: "unlock" })');
    run(a, 'netSend({ t: "ping", c: 0 })');
    await wait(100);
    assert.strictEqual(run(d, "net.locked"), true, "only the locker unlocks");
    run(a, 'netSend({ t: "unlock" })');
    await until(() => !run(b, "net.locked") && !run(a, "net.lockMine") && !run(d, "net.locked"), 3000, "unlocked");
    for (const c of [a, b, d]) run(c, "net.ws.onclose = null; net.ws.close()");
    await until(() => !rooms.has("pair"), 3000, "the pair left");
  }

  // Worlds when things go wrong: refusals, a dropped socket, a watcher, a locker who leaves.
  {
    const api = `http://127.0.0.1:${port}/api`;
    const run = (c, src) => vm.runInContext(src, c);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (f, ms, what) => {
      for (const t0 = Date.now(); !f(); await wait(5))
        if (Date.now() - t0 > ms) throw new Error("timed out: " + what);
    };
    const refused = (q) =>
      new Promise((r) => {
        const s = new WebSocket(`ws://127.0.0.1:${port}/api/world?${q}`);
        s.onclose = (e) => r(e.code + " " + e.reason);
      });
    assert.strictEqual(await refused("name=old&tab=abcdefgh&v=" + (SIM + 1)), "4009 new version", "another version is refused");
    assert.strictEqual(await refused("name=Bad!&tab=abcdefgh&v=" + SIM), "4000 bad name", "a bad name is refused with its reason");
    const old = legacyRoom("old", api, { WebSocket: function (u) { return new WebSocket(String(u).replace(/&v=\d+/, "&v=1")); } });
    await until(() => run(old, "net.msg") === "NEW VERSION · RELOAD", 3000, "an old page is told to reload");
    await wait(50);
    assert.strictEqual(run(old, "net.ws === null && !netRetry"), true, "an old page stops trying");
    assert(!rooms.has("old"), "a refused page makes no world");

    // A socket that drops comes back into an open world: no round runs, and no lock is left over.
    const a = legacyRoom("fall", api),
      b = legacyRoom("fall", api);
    await until(() => run(a, "net.here") === 2 && run(b, "net.here") === 2, 3000, "both here");
    run(a, 'net.phase = "run"; net.locked = true; netConnect()');
    await until(() => run(a, "net.phase") === "open" && run(a, "!net.locked && net.ws.readyState === 1"), 3000, "back in an open world");
    await until(() => rooms.get("fall").peers.size === 2, 3000, "the old socket is closed");

    // A moth that comes in late watches. Its done is not counted, and one done of two is not enough.
    run(a, "netPress()");
    await until(() => rooms.get("fall").state === "run", 3000, "the round runs");
    const c = legacyRoom("fall", api);
    await until(() => run(c, "net.phase") === "watch", 3000, "a late moth watches");
    run(c, 'netSend({ t: "done", r: net.r, h: "x" })');
    run(a, 'netSend({ t: "done", r: net.r, h: "x" })');
    await wait(100);
    const room = rooms.get("fall");
    assert.deepStrictEqual([room.state, room.done.size, !!room.late], ["run", 1, false], "only seated moths end a round");

    // The moth that locked the world leaves, and the lock goes with it.
    run(b, 'netSend({ t: "lock" })');
    await until(() => run(a, "net.locked") && run(b, "net.lockMine"), 3000, "locked");
    run(b, "netDrop()");
    await until(() => !run(a, "net.locked") && !run(c, "net.locked") && !room.pin, 3000, "the lock goes with its locker");
    for (const x of [a, c]) run(x, "netDrop()");
    await until(() => !rooms.has("fall"), 3000, "all left");
  }

  // Blazium gets tickets directly. Fly never accepts lobby credentials.
  const retired = `http://127.0.0.1:${port}/api/blazium/admit`;
  assert.equal((await fetch(retired, { method: "POST" })).status, 404);
  const preflight = await fetch(retired, { method: "OPTIONS" });
  assert.doesNotMatch(preflight.headers.get("access-control-allow-headers") || "", /authorization/i);

  const idA = "A".repeat(24),
    idB = "B".repeat(24);

  const a = await post(port, { day, id: idA, taps: good.taps });
  assert.strictEqual(a.status, 200);
  assert.strictEqual(a.score, good.score);
  assert.strictEqual(a.rank, 1);

  const b = await post(port, { day, id: idB, taps: poor.taps });
  assert.strictEqual(b.score, poor.score);
  assert.strictEqual(b.total, poor.score > 0 ? 2 : 1);

  // A claimed score is ignored: only taps count. Dropping taps changes the run.
  const cut = await post(port, {
    day,
    id: idB,
    taps: good.taps.slice(0, 3),
    score: 99999,
  });
  assert(
    cut.status === 200 && cut.score < good.score,
    "cut run must score lower",
  );

  // A worse run never lowers a stored best.
  const again = await post(port, { day, id: idA, taps: good.taps.slice(0, 3) });
  const board = await fetch(
    `http://127.0.0.1:${port}/api/board?day=${day}&v=${SIM}`,
  ).then((r) => r.json());
  assert.strictEqual(board.top[0].score, good.score);
  assert.strictEqual(again.rank, 1);
  assert(!JSON.stringify(board).includes(idA), "ids stay private");
  assert.strictEqual(
    JSON.stringify(board.ghosts[0].taps),
    JSON.stringify(good.taps),
    "top run comes back as a ghost",
  );
  assert.strictEqual(
    (await post(port, { day, id: idA, taps: good.taps, v: SIM + 1 })).status,
    409,
  );

  for (const bad of [
    { day: "2020-01-01", id: idA, taps: [1] },
    { day, id: "short", taps: [1] },
    { day, id: idA, taps: [5, 2] },
    { day, id: idA, taps: [] },
    { day, id: idA, taps: [1.5] },
    { day, id: idA, taps: [TAP_UNIT * (HOLD_STEPS + 1)] },
    { day, id: idA, taps: [TAP_UNIT * HOLD_STEPS, HOLD_STEPS - 1] },
  ]) {
    assert.strictEqual((await post(port, bad)).status, 400);
  }
  {
    const page = (encoding, tag, method = "GET") => {
      const headers = { "accept-encoding": encoding };
      if (tag) headers["if-none-match"] = tag;
      return fetch(`http://127.0.0.1:${port}/`, { headers, method });
    };
    const expected = html.replace('name="moth:api" content=""', 'name="moth:api" content="/api"');
    assert(expected.includes('name="moth:api" content="/api"'));
    const plain = await page("gzip;q=0, *;q=1");
    assert.strictEqual(plain.headers.get("content-encoding"), null);
    assert.strictEqual(await plain.text(), expected);
    const packed = await page("br, GZip", '"previous-release"');
    assert.strictEqual(packed.status, 200);
    assert.strictEqual(packed.headers.get("content-encoding"), "gzip");
    assert.strictEqual(packed.headers.get("access-control-allow-origin"), "*");
    assert.strictEqual(packed.headers.get("cache-control"), "no-cache");
    assert.strictEqual(packed.headers.get("vary"), "Accept-Encoding");
    assert(+packed.headers.get("content-length") < Buffer.byteLength(expected) / 2);
    assert.strictEqual(await packed.text(), expected);
    const tag = packed.headers.get("etag");
    assert(tag && tag !== plain.headers.get("etag"));
    const hit = await page("gzip", '"other", W/' + tag);
    assert.strictEqual(hit.status, 304);
    assert.strictEqual(hit.headers.get("etag"), tag);
    assert.strictEqual(hit.headers.get("vary"), "Accept-Encoding");
    assert.strictEqual(await hit.text(), "");
    const head = await page("identity, gzip;q=0.5", tag, "HEAD");
    assert.strictEqual(head.status, 200);
    assert.strictEqual(head.headers.get("etag"), plain.headers.get("etag"));
    assert.strictEqual(await head.text(), "");
    assert.strictEqual((await page("*;q=0")).status, 406);
  }

  const plates = new Set(vm.runInContext('anthology().map(w => w.id.split("-")[0])', game()));
  assert.equal(plates.size, 10);
  plates.add("front");
  const manifest = fs.readFileSync(path.join(__dirname, "blazium/addfiles.yml"), "utf8");
  for (let i = 0; i < 58; i++) plates.add("pages" + i);
  for (const id of plates) {
    const file = "plates/" + id + ".webp";
    assert(manifest.includes("file: " + file));
    const art = await fetch(`http://127.0.0.1:${port}/${file}`);
    assert.equal(art.status, 200);
    assert.equal(art.headers.get("content-type"), "image/webp");
    const bytes = Buffer.from(await art.arrayBuffer());
    assert.equal(bytes.toString("ascii", 8, 12), "WEBP");
    assert.deepEqual(bytes, fs.readFileSync(path.join(__dirname, file)));
  }
  assert.equal((await fetch(`http://127.0.0.1:${port}/plates/missing.webp`)).status, 404);

  const books = "http://127.0.0.1:" + port + "/book";
  const shelf = await (await fetch(books)).text();
  assert.equal(await (await fetch(books + "/")).text(), shelf);
  assert.equal((await fetch(books + "/cover.jpg", { method: "HEAD" })).headers.get("content-type"), "image/jpeg");
  for (const lang of ["ZH", "RU", "EN", "ES"]) {
    const file = "Moth-Worlds-" + lang + ".epub";
    assert(shelf.includes('href="/book/' + file + '"'));
    const info = await fetch(books + "/" + file, { method: "HEAD" });
    assert.equal(info.headers.get("content-type"), "application/epub+zip");
    assert.equal(info.headers.get("content-disposition"), 'attachment; filename="' + file + '"');
    assert.equal(+info.headers.get("content-length"), fs.statSync(path.join(__dirname, "book", file)).size);
    const start = await fetch(books + "/" + file, { headers: { range: "bytes=0-57" } });
    assert.equal(start.status, 206);
    assert.equal(Buffer.from(await start.arrayBuffer()).toString("ascii", 30), "mimetypeapplication/epub+zip");
  }
  assert.equal((await fetch(books + "/Moth-Worlds-XX.epub")).status, 404);

  const song = (range) =>
    fetch(`http://127.0.0.1:${port}/songs/1.m4a`, { headers: range ? { range } : {} });
  const whole = await song();
  const size = (await whole.arrayBuffer()).byteLength;
  assert.strictEqual(whole.status, 200);
  const some = await song("bytes=0-1");
  assert.strictEqual(some.status, 206);
  assert.strictEqual(some.headers.get("content-range"), `bytes 0-1/${size}`);
  assert.strictEqual((await some.arrayBuffer()).byteLength, 2);
  const end = await song("bytes=-100");
  assert.strictEqual((await end.arrayBuffer()).byteLength, 100);
  assert.strictEqual((await song(`bytes=${size}-`)).status, 416);
  for (const name of ["5-es-1", "5-es-2", "amen-drift", "tape-worn-momentum"]) {
    const r = await fetch(`http://127.0.0.1:${port}/songs/${name}.m4a`);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.headers.get("content-type"), "audio/mp4");
    await r.body.cancel();
    const range = await fetch(`http://127.0.0.1:${port}/songs/${name}.m4a`, { headers: { range: "bytes=0-1" } });
    assert.strictEqual(range.status, 206);
    assert.strictEqual((await range.arrayBuffer()).byteLength, 2);
  }

  server.close();
  console.log("ok", {
    good: good.score,
    lights: good.lights,
    poor: poor.score,
    taps: good.taps.length,
  });
  // The world screens keep a clock running: stop here.
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
