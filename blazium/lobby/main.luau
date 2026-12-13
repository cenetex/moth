-- One private Luau state per Scripted lobby. A host change keeps the same
-- clock, seats and input log. No player ID goes into public data or broadcasts.
local SIZE, PAGE, LIMIT = 4, 128, 12000
local t0, log, seats, last, checkAt
local clock = system.get_time_since_epoch

local function step()
    return math.max(0, math.floor((clock() - t0) * 60 / 1000))
end

local function names()
    local out = {}
    for i = 1, SIZE do out[i] = seats[i] and ("Moth " .. i) or "" end
    return out
end

local function find(id)
    for i = 1, SIZE do
        if seats[i] and seats[i].id == id then return i end
    end
end

local function full()
    -- Reserve enough room to record each remaining departure.
    return #log >= LIMIT - SIZE
end

local function presence(lobby, i, kind)
    -- Never reuse a slot on the last step of its previous occupant.
    local s = math.max(step(), last[i] + 1)
    last[i] = s
    log[#log + 1] = { s, i - 1, kind }
    lobby:broadcast("moth", {
        seq = #log, t = "presence", r = 1, s = s, i = i - 1, kind = kind, names = names(),
    })
end

local function join(peer, lobby)
    local id = peer:get_id()
    if find(id) then return true end
    if full() then return false end
    for i = 1, SIZE do
        if not seats[i] then
            seats[i] = { id = id, seen = clock(), q = 0 }
            presence(lobby, i, "join")
            return true
        end
    end
    return false
end

function _on_lobby_created(peer, lobby)
    t0, log, seats, last, checkAt = clock(), {}, {}, { -1, -1, -1, -1 }, 0
    lobby:set_state("in_game")
    return join(peer, lobby)
end

function _can_peer_join(peer, lobby)
    -- Limit how far a new browser has to replay. Active moths keep flying.
    if full() or step() >= 72000 or find(peer:get_id()) then return false end
    for i = 1, SIZE do if not seats[i] then return true end end
    return false
end

function _on_peer_joined(peer, lobby)
    if not join(peer, lobby) then lobby:kick(peer:get_id(), "World full") end
end

function _on_peer_leave(peer, lobby)
    local i = find(peer:get_id())
    if not i then return end
    seats[i] = nil
    presence(lobby, i, "leave")
end

function _on_lobby_tick(lobby, dt_ms)
    local now = clock()
    if now < checkAt then return end
    checkAt = now + 1000
    local endRoom = full()
    for i = 1, SIZE do
        local seat = seats[i]
        if seat and (endRoom or now - seat.seen > 15000) then
            lobby:kick(seat.id, endRoom and "World ended" or "Disconnected")
        end
    end
end

function _can_peer_action(peer, lobby, action)
    return action == "sync" or action == "history" or action == "ping" or action == "tap"
end

local function integer(n)
    return type(n) == "number" and n >= 0 and n < 2147483648 and n == math.floor(n)
end

function on_action(peer, lobby, args)
    local i = find(peer:get_id())
    if not i or full() then return { error = "World ended", code = "ended" } end
    local seat, action, p = seats[i], args.action_id, args.params or {}
    seat.seen = clock()
    if action == "ping" then return { now = seat.seen, count = #log } end
    if action == "sync" then
        return { seat = i - 1, t0 = t0, count = #log, names = names(), now = seat.seen }
    end
    if action == "history" and integer(p.start) and integer(p.count)
        and p.start < p.count and p.count <= #log then
        -- Only the caller gets this slice of the immutable prefix from sync.
        local page = {}
        for j = p.start + 1, math.min(p.count, p.start + PAGE) do
            page[#page + 1] = log[j]
        end
        return { taps = page }
    end
    if action == "tap" and integer(p.s) and integer(p.q) and p.q > seat.q then
        local now = step()
        local s = math.max(last[i], now - 30, math.min(p.s, now + 2))
        last[i], seat.q = s, p.q
        log[#log + 1] = { s, i - 1 }
        lobby:broadcast("moth", { seq = #log, t = "tap", r = 1, s = s, i = i - 1, q = p.q })
        return { accepted = true }
    end
    return { error = "Invalid action", code = "invalid" }
end
