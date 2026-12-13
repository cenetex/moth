// Exercise the player-facing socket and Blazium wire messages without credentials.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { SIM, WORLD_SIM } = require("../replay");
const code = fs.readFileSync(__dirname + "/live.js", "utf8");
const game = "8e4a77a7-0bad-4fef-934c-633a855d296d";
const wait = () => new Promise((resolve) => setImmediate(resolve));

function browser({ type = "scripted", guest = false, invalidSDK = false, existing = false, full = false, refused = false } = {}) {
  const sent = [], requests = [], sockets = [], sdk = [], names = ["Moth 1", "", "", ""];
  const room = "moth:" + SIM + ":" + WORLD_SIM + ":sky-001";
  const taps = [[0, 0, "join"]];
  if (existing) {
    names[1] = "Moth 2";
    for (let i = 1; i <= 520; i++) taps.push([i, 0]);
    taps.push([550, 1, "join"]);
  }
  let change;
  const window = { Blazium: {
    getInitDataJson: () => JSON.stringify({ game: { uid: game } }),
    godotOnEvent: (cb) => { change = cb; },
    godotCall(method, params, reply) {
      sdk.push(method);
      if (invalidSDK) return reply("malformed");
      const data = {
        "auth.getState": { signed_in: !guest, guest, user_id: "private-id" },
        "lobby.config": { enabled: true, type, url: "wss://lobby.blazium.online/" },
        "lobby.token": { token: "sample-token" },
      }[method];
      const result = { ok: true, data };
      queueMicrotask(() => reply(method === "auth.getState" ? result : JSON.stringify(result)));
    },
  } };
  async function fetch(url, options) {
    requests.push({ url, body: JSON.parse(options.body), auth: options.headers.authorization });
    return { ok: !refused, json: async () => ({ data: { ticket: "private-ticket" } }) };
  }
  class Socket {
    constructor(url) {
      sockets.push(this);
      this.url = url;
      this.readyState = 0;
      queueMicrotask(() => {
        if (!this.readyState) { this.readyState = 1; this.onopen(); }
      });
    }
    close() { this.readyState = 3; this.onclose?.(); }
    receive(obj) { this.onmessage?.({ data: JSON.stringify(obj) }); }
    broadcast(event) { this.receive({ op: "moth", lobby: "L1", payload: event }); }
    send(raw) {
      const m = JSON.parse(raw);
      sent.push(m);
      const p = m.payload;
      const reply = (payload) => this.receive({ id: m.id, ok: true, payload });
      if (m.op === "auth") return existing ? this.receive({ op: "authorized" })
        : reply({ op: "authorized", user_id: "private-id" });
      if (m.op === "list_lobbies")
        return reply({ lobbies: existing ? [{ id: "L1", name: room, max_players: 4, current_players: full ? 4 : 1 }] : [] });
      if (m.op === "create_lobby" || m.op === "join_lobby") return reply({ lobby_id: "L1" });
      if (m.op !== "game_action") return;
      const { action_id: action, params } = p;
      if (action === "sync") {
        this.broadcast({ seq: taps.length, t: "presence", r: 1, kind: "join", i: existing ? 1 : 0, s: 550, names });
        reply({ seat: existing ? 1 : 0, count: taps.length, t0: 10000, now: 20000, names });
      }
      if (action === "history") {
        const i = params.start;
        if (!i && existing) {
          this.broadcast({ seq: taps.length + 2, t: "tap", r: 1, i: 0, s: 613, q: 3 });
          this.broadcast({ seq: taps.length + 1, t: "tap", r: 1, i: 0, s: 612, q: 2 });
        }
        setImmediate(() => reply({ taps: taps.slice(i, i + 128) }));
      }
      if (action === "tap") {
        this.broadcast({ seq: taps.length + 1, t: "tap", r: 1, i: 0, s: params.s, q: params.q });
        reply({ accepted: true });
      }
      if (action === "ping") reply({ now: 20010, count: taps.length });
    }
  }
  vm.runInNewContext(code, { window, fetch, WebSocket: Socket, SIM, WORLD_SIM, AbortController,
    setTimeout, clearTimeout, addEventListener() {} });
  const live = window.mothLive;
  async function open() {
    const ws = live.open("sky-001"), received = [];
    assert.equal(ws.readyState, 0);
    ws.onopen = () => received.push("open");
    ws.onmessage = ({ data }) => received.push(JSON.parse(data));
    ws.onclose = (e) => received.push({ code: e.code, reason: e.reason });
    for (let i = 0; i < 10 && !ws.readyState; i++) await wait();
    assert.notEqual(ws.readyState, 0, "open or refuse in the fixture");
    return { ws, received };
  }
  return { live, open, requests, sent, sockets, taps, sdk, change: (name) => change(name), room };
}

async function main() {
  for (const options of [{ guest: true }, { type: "relay" }, { invalidSDK: true }]) {
    const f = browser(options);
    assert.equal(await f.live.available(), false);
    const { ws, received } = await f.open();
    assert.equal(ws.readyState, 3);
    assert.equal(received[0].code, 4000);
    assert(!f.sdk.includes("lobby.token") && !f.requests.length && !f.sockets.length);
  }
  {
    const f = browser();
    assert.equal(await f.live.available(), true);
    const { ws, received } = await f.open();
    assert.equal(ws.readyState, 1);
    assert.equal(f.requests.length, 2);
    assert.equal(f.requests[0].url, "https://api.blazium.online/api/v1/private/lobbies/" + game + "/join");
    assert.equal(f.requests[1].url, "https://api.blazium.online/api/v1/private/lobbies");
    assert(f.requests.every((r) => r.auth === "Bearer sample-token"));
    assert(f.sockets.every((s) => s.url === "wss://lobby.blazium.online/"));
    assert.equal(f.sockets[0].readyState, 3);
    assert.deepEqual(f.sent.find((m) => m.op === "create_lobby").payload, {
      name: f.room, game_uid: game, lobby_type: "public", max_players: 4,
    });
    assert.equal(received[0], "open");
    assert.deepEqual(received[1], {
      t: "round", r: 1, seat: 0, sky: true, n: 4, names: ["Moth 1", "", "", ""],
      t0: 10000, now: 20000, taps: f.taps, joinStep: 0,
    });
    assert.deepEqual(received[2], { t: "here", n: 1 });
    ws.send(JSON.stringify({ t: "ping", c: 42 }));
    await wait();
    assert.deepEqual(received[3], { t: "pong", c: 42, s: 20010 });
    ws.send(JSON.stringify({ t: "tap", r: 1, s: 610, i: 3, q: 8, score: 12345 }));
    assert.deepEqual(received[4], { seq: 2, t: "tap", r: 1, i: 0, s: 610, q: 8 });
    assert.deepEqual(f.sent.at(-1).payload, { action_id: "tap", params: { s: 610, q: 8 } });
    assert(f.sent.filter((m) => m.op === "game_action").every((m) => m.layer === "action" && m.lobby === "L1"));
    const before = f.sent.length;
    for (const t of ["go", "score", "done", "lock", "name"]) ws.send(JSON.stringify({ t }));
    assert.equal(f.sent.length, before);
    assert(!JSON.stringify(f.sent.filter((m) => m.op !== "auth")).includes("private-"));
    assert(!JSON.stringify(received).includes("private-"));
    f.change("lobby.credentials_invalidated");
    assert.equal(ws.readyState, 3);
    assert.equal(f.sent.at(-1).op, "leave_lobby");
    assert(f.sockets.every((s) => s.readyState === 3));
    let canPlay;
    f.live.onchange = (ok) => { canPlay = ok; };
    f.change("auth.changed");
    await wait();
    assert.equal(canPlay, true);
  }
  {
    const f = browser({ existing: true });
    const { ws, received } = await f.open();
    assert.equal(f.requests[1].body.lobby_id, "L1");
    assert.equal(f.sent.find((m) => m.op === "join_lobby").payload.lobby_id, "L1");
    assert.equal(received[1].seat, 1);
    assert.equal(received[1].joinStep, 550);
    assert.deepEqual(received[1].taps, f.taps);
    assert.equal(f.sent.filter((m) => m.payload.action_id === "history").length, 5);
    assert.deepEqual(received.slice(3).map((m) => m.s), [612, 613]);
    f.sockets[1].broadcast({ seq: f.taps.length + 3, t: "presence", r: 1, kind: "leave",
      i: 0, s: 615, names: ["", "Moth 2", "", ""] });
    assert.equal(received.at(-2).kind, "leave");
    assert.deepEqual(received.at(-1), { t: "here", n: 1 });
    ws.close();
    ws.close();
    assert.equal(received.at(-1).code, 1000);
    assert.equal(f.sent.filter((m) => m.op === "leave_lobby").length, 1);
  }
  for (const options of [{ existing: true, full: true }, { refused: true }]) {
    const f = browser(options);
    const { ws, received } = await f.open();
    assert.equal(ws.readyState, 3);
    assert.equal(received[0].code, 4000);
    assert.equal(f.requests.length, 1);
    assert(f.sockets.every((s) => s.readyState === 3));
  }
  const f = browser();
  f.live.open("sky-001").close();
  await wait();
  assert(!f.requests.length && !f.sockets.length);
  console.log("ok: signed-in admission, guest fallback, private messages, history sync, taps and teardown");
}
main().catch((error) => { console.error(error); process.exit(1); });
