// Signed-in Blazium Web player only. Use the lobby's ordered inputs, never a
// player's copy of the sky or a player-supplied score. These games are unranked.
window.mothLive = (() => {
  const service = "https://api.blazium.online/api/v1/private/lobbies";
  const socket = "wss://lobby.blazium.online/";
  let current = null, subscribed = false;
  addEventListener("pagehide", () => current?.close());

  // The SDK can reply with an object or JSON text. Missing or invalid replies
  // leave the player on the solo path.
  function sdkCall(method) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve({}), 8000);
      function finish(reply) {
        clearTimeout(timer);
        try {
          const data = typeof reply === "string" ? JSON.parse(reply) : reply;
          resolve(data || {});
        } catch {
          resolve({});
        }
      }
      try {
        window.Blazium.godotCall(method, "", finish);
      } catch {
        finish();
      }
    });
  }

  async function session() {
    if (!window.Blazium || typeof WebSocket === "undefined") return null;
    if (!subscribed && window.Blazium.godotOnEvent) {
      subscribed = true;
      window.Blazium.godotOnEvent((name) => {
        if (name === "lobby.credentials_invalidated" || name === "auth.changed") current?.close();
        if (name === "auth.changed") available().then((ok) => window.mothLive.onchange?.(ok));
      });
    }
    const [config, auth] = await Promise.all([sdkCall("lobby.config"), sdkCall("auth.getState")]);
    if (!config.ok || !config.data?.enabled || config.data.type !== "scripted" ||
        !auth.ok || !auth.data?.signed_in || auth.data.guest) return null;
    const game = JSON.parse(window.Blazium.getInitDataJson()).game?.uid;
    if (!/^[a-f0-9-]{36}$/i.test(game)) return null;
    return { game, user: auth.data.user_id };
  }
  async function available() {
    try { return !!(await session()); } catch { return false; }
  }

  function open(name) {
    current?.close();
    const api = current = { readyState: 0, send, close: () => finish("") };
    const abort = new AbortController(), pending = new Map(), inbox = new Map();
    let ws, lobby = "", next = 0, serial = 0, own = -1, gap, expected = 0;
    const deadline = setTimeout(() => finish("World timed out"), 30000);
    start().catch(() => finish("World unavailable"));
    return api;

    function finish(reason) {
      if (api.readyState === 3) return;
      api.readyState = 3;
      if (current === api) current = null;
      abort.abort();
      clearTimeout(deadline);
      clearTimeout(gap);
      for (const wait of pending.values()) wait.reject();
      pending.clear();
      if (ws?.readyState === 1 && lobby)
        ws.send(JSON.stringify(packet("leave_lobby", {})));
      ws?.close();
      api.onclose?.({ code: reason ? 4000 : 1000, reason });
    }
    function packet(op, payload) {
      const layer = op === "game_action" ? "action" : "data";
      return { v: 1, id: String(++serial), ts: Date.now(), layer, op, lobby, payload };
    }
    function ask(op, payload) {
      return new Promise((resolve, reject) => {
        if (ws?.readyState !== 1 || api.readyState === 3 || pending.size >= 64) return reject();
        const request = packet(op, payload);
        const timer = setTimeout(() => finish("World timed out"), 8000);
        pending.set(request.id, {
          op, resolve: (p) => { clearTimeout(timer); resolve(p); },
          reject: () => { clearTimeout(timer); reject(); },
        });
        ws.send(JSON.stringify(request));
      });
    }
    function action(action_id, params = {}) {
      return ask("game_action", { action_id, params });
    }
    function emit(data) {
      if (api.readyState === 1) api.onmessage?.({ data: JSON.stringify(data) });
    }
    function here(names) {
      emit({ t: "here", n: names.filter(Boolean).length });
    }
    function drain() {
      if (api.readyState !== 1) return;
      while (inbox.has(next + 1)) {
        const event = inbox.get(++next);
        inbox.delete(next);
        if (event.t === "presence" && event.i === own && event.kind === "leave")
          return finish("Left World");
        emit(event);
        if (event.names) here(event.names);
      }
      if (!inbox.size && next >= expected) { clearTimeout(gap); gap = null; }
      else if (!gap) gap = setTimeout(() => finish("World out of sync"), 3000);
    }
    function receive({ data }) {
      const msg = JSON.parse(data), p = msg.payload || {};
      if (msg.op === "moth") {
        if (!Number.isInteger(p.seq) || p.seq <= next) return;
        if (inbox.size >= 1024) return finish("World out of sync");
        inbox.set(p.seq, p);
        return drain();
      }
      if (msg.op === "kicked" || msg.op === "lobby_failed") return finish("Left World");
      let id = String(msg.id);
      if (msg.op === "authorized") {
        // Some hosts send a separate authorization event without a request ID.
        for (const [key, request] of pending) if (request.op === "auth") id = key;
      }
      const wait = pending.get(id);
      if (!wait || msg.op === "lobby_loading" || p.state === "lobby_loading") return;
      if (msg.ok === false) wait.reject();
      else if (msg.ok || (wait.op === "auth" && msg.op === "authorized")) wait.resolve(p);
      else return;
      pending.delete(id);
    }
    function send(raw) {
      if (api.readyState !== 1) return;
      const m = JSON.parse(raw);
      if (m.t === "ping") {
        action("ping").then((p) => {
          emit({ t: "pong", c: m.c, s: p.now });
          // A dropped final broadcast would otherwise leave the two skies apart.
          expected = Math.max(expected, p.count);
          drain();
        }).catch(() => finish("World disconnected"));
      } else if (m.t === "tap" && m.r === 1) {
        action("tap", { s: m.s, q: m.q }).catch(() => finish("Tap refused"));
      }
    }
    async function connect({ game, user }, create, id) {
      // A separate short-lived admission ticket is required for listing and
      // joining. Credentials go only to the two fixed Blazium origins.
      const scoped = await sdkCall("lobby.token");
      if (abort.signal.aborted || !scoped.ok || scoped.data?.guest || !scoped.data?.token)
        throw new Error("Sign in");
      const token = scoped.data.token;
      if (!user) {
        const claims = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
        user = claims.user_uid || claims.uid || claims.user_id || claims.sub;
      }
      if (!user) throw new Error("No user");
      const body = { game_uid: game };
      // This is room visibility. The game's Scripted mode selects the server.
      if (create) body.lobby_type = "public";
      else if (id) body.lobby_id = id;
      const response = await fetch(create ? service : service + "/" + game + "/join", {
        method: "POST", signal: abort.signal, redirect: "error",
        headers: { authorization: "Bearer " + token, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error("Admission refused");
      const result = await response.json(), ticket = (result.data || result).ticket;
      if (!ticket || abort.signal.aborted) throw new Error("No ticket");
      ws = new WebSocket(socket);
      await new Promise((resolve, reject) => {
        ws.onopen = resolve;
        ws.onclose = () => { reject(); finish("World disconnected"); };
        ws.onmessage = (e) => {
          try { receive(e); } catch { finish("World out of sync"); }
        };
      });
      await ask("auth", { ticket, user_id: user, game_uid: game });
      return body;
    }
    async function start() {
      const identity = await session();
      if (!identity || !/^[a-z0-9-]{1,24}$/.test(name)) return finish("World unavailable");
      const roomName = "moth:" + SIM + ":" + (typeof WORLD_SIM === "undefined" ? 0 : WORLD_SIM) + ":" + name;
      await connect(identity, false);
      const { lobbies } = await ask("list_lobbies", {});
      ws.onclose = ws.onmessage = null;
      ws.close();
      const rows = lobbies.filter((l) => l.name === roomName && (l.id || l.lobby_id));
      const row = rows.sort((a, b) => b.current_players - a.current_players)
        .find((l) => Number(l.current_players || 0) < Number(l.max_players || 4));
      if (rows.length && !row) return finish("World full");
      const body = await connect(identity, !row, row && (row.id || row.lobby_id));
      const reply = row ? await ask("join_lobby", body)
        : await ask("create_lobby", { ...body, name: roomName, max_players: 4 });
      lobby = reply.lobby_id || body.lobby_id;
      if (!lobby) return finish("World unavailable");

      // Buffer concurrent events until the initial log prefix is complete.
      // The server only returns 128 events per page. Fetch at most four at once.
      const { seat, t0, now, count, names } = await action("sync");
      if (!Number.isInteger(seat) || seat < 0 || seat >= 4 || !Number.isInteger(count) ||
          count < 1 || count > 12000 || !Number.isFinite(t0) || !Number.isFinite(now) ||
          !Array.isArray(names) || names.length !== 4) return finish("World out of sync");
      const taps = [];
      for (let start = 0; start < count;) {
        const pages = [];
        for (let i = 0; i < 4 && start < count; i++, start += 128)
          pages.push(action("history", { start, count }));
        for (const page of await Promise.all(pages)) taps.push(...page.taps);
      }
      if (api.readyState === 3) return;
      const join = taps.findLast(([, i, kind]) => i === seat && kind === "join");
      if (!join || taps.length !== count) return finish("World out of sync");
      clearTimeout(deadline);
      next = count;
      own = seat;
      for (const seq of inbox.keys()) if (seq <= next) inbox.delete(seq);
      api.readyState = 1;
      api.onopen?.();
      emit({ t: "round", r: 1, n: 4, seat, t0, now, names, taps, sky: true, joinStep: join[0] });
      here(names);
      drain();
    }
  }

  return { available, open };
})();
