-- Run from the repository root using Lua or Fengari. No network or game data.
local ms = 1797190000000.0
system = { get_time_since_epoch = function() return ms end }
dofile("blazium/lobby/main.luau")
local lobby, events, kicks = {}, {}, {}
function lobby:set_state(state) assert(state == "in_game") end
function lobby:broadcast(event, payload)
    assert(event == "moth" and payload.r == 1 and payload.seq == #events + 1)
    assert(not payload.id and not payload.user_id and not payload.peer_id and not payload.score)
    if payload.names then
        for i = 1, 4 do assert(payload.names[i] == "" or payload.names[i] == "Moth " .. i) end
    end
    events[#events + 1] = payload
    return true
end
function lobby:kick(id, reason) kicks[id] = reason end
local function user(n)
    return { get_id = function() return "private-user-" .. n end }
end
local a, b, c, d, e = user(1), user(2), user(3), user(4), user(5)
local function action(peer, id, params)
    assert(_can_peer_action(peer, lobby, id))
    return on_action(peer, lobby, { action_id = id, params = params or {} })
end
local function create()
    events, kicks = {}, {}
    assert(_on_lobby_created(a, lobby))
    _on_peer_joined(a, lobby) -- some hosts also report the creator as a join
    assert(#events == 1 and events[1].s == 0 and events[1].i == 0)
    assert(events[1].kind == "join" and events[1].names[1] == "Moth 1")
end
create()
local start = action(a, "sync")
assert(start.count == 1 and start.seat == 0 and start.now == ms and start.t0 == ms)
assert(not _can_peer_join(a, lobby))
assert(not _can_peer_action(a, lobby, "score"))
assert(not _can_peer_action(a, lobby, "join"))
assert(action(b, "ping").error)
assert(action(a, "tap", { q = 1, s = -10 }).error)
assert(action(a, "tap", { q = 1, s = 1.5 }).error)
assert(action(a, "tap", { q = 1, s = 200, i = 2, score = 99999 }).accepted)
assert(events[2].s == 2 and events[2].i == 0 and events[2].t == "tap")
assert(action(a, "tap", { q = 1, s = 1 }).error)
ms = ms + 2000
assert(action(a, "tap", { q = 2, s = 0 }).accepted and events[3].s == 90)
for _, p in ipairs({ b, c, d }) do
    assert(_can_peer_join(p, lobby))
    _on_peer_joined(p, lobby)
end
assert(not _can_peer_join(e, lobby))
assert(action(b, "sync").seat == 1 and action(d, "sync").seat == 3)
_on_peer_leave(a, lobby)
assert(events[7].kind == "leave" and events[7].i == 0 and events[7].names[1] == "")
assert(_can_peer_join(e, lobby))
_on_peer_joined(e, lobby)
assert(events[8].s > events[7].s and events[8].i == 0)
assert(action(a, "tap", { q = 3, s = 120 }).error)
assert(action(b, "sync").t0 == start.t0)
for i = 1, 300 do
    ms = ms + 20
    assert(action(e, "tap", { q = i, s = i }).accepted)
end
local sync = action(e, "sync")
assert(sync.count == 308 and sync.seat == 0)
_on_peer_leave(d, lobby)
assert(action(e, "history", { start = 0, count = 310 }).error)
assert(action(e, "history", { start = -1, count = 3 }).error)
for offset = 0, sync.count - 1, 128 do
    local page = action(e, "history", { start = offset, count = sync.count }).taps
    assert(#page == math.min(128, sync.count - offset))
    for j, row in ipairs(page) do
        local event = events[offset + j]
        assert(row[1] == event.s and row[2] == event.i and row[3] == event.kind)
    end
end

-- A working socket keeps a place through heartbeats. A disconnected one clears.
ms = ms + 16000
assert(action(e, "ping").now == ms)
_on_lobby_tick(lobby, 1)
assert(kicks[b:get_id()] and kicks[c:get_id()] and not kicks[e:get_id()])
ms = ms + 1200000
assert(action(e, "ping").now == ms)
_on_lobby_tick(lobby, 1)
assert(not kicks[e:get_id()] and not _can_peer_join(a, lobby))
create()
for i = 1, 11995 do assert(action(a, "tap", { q = i, s = 0 }).accepted) end
assert(action(a, "tap", { q = 11996, s = 0 }).error and not _can_peer_join(b, lobby))
_on_lobby_tick(lobby, 1)
assert(kicks[a:get_id()] == "World ended")
_on_peer_leave(a, lobby)
assert(#events < 12000 and events[#events].kind == "leave")
print("ok: Scripted lobby seats, tap ordering, late arrivals, privacy, watchdog and limits")
