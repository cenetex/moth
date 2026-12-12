-- Keep the response as JSON text so an empty top or ghosts list stays an array.
return {
    auth = "anonymous",
    methods = { "GET", "POST" },
    uses = { "http" },
    http = { allow = { "moth-lanterns.fly.dev" } },
    rate = { per_ip = 12, window = 60 },
    handler = function(req)
        -- A private lookup restores the player's own rank. Older packs use the public GET.
        if type(req.body) == "table" and req.body.id ~= nil then
            local m = req.body
            if (req.action or "") ~= "" or type(m.id) ~= "string" or type(m.day) ~= "string"
                or type(m.v) ~= "number" then
                return { status = 400, body = { error = "bad board request" } }
            end
            local r = api.http({
                method = "POST",
                url = "https://moth-lanterns.fly.dev/api/board",
                headers = { ["Content-Type"] = "application/json" },
                body = req.raw,
            })
            if r.ok or r.status == 409 then
                return { status = r.status, body = r.body }
            end
            return { status = 503, body = { error = "board unavailable" } }
        end
        local query = req.query or {}
        local day, v = query.day, query.v
        if (req.action or "") ~= "" or not string.match(day or "", "^%d%d%d%d%-%d%d%-%d%d$")
            or not string.match(v or "", "^%d%d?%d?%d?%d?%d?$") then
            return { status = 400, body = { error = "bad board request" } }
        end
        local r = api.http({
            method = "GET",
            url = "https://moth-lanterns.fly.dev/api/board?day=" .. day .. "&v=" .. v,
        })
        if not r.ok then
            return { status = 503, body = { error = "board unavailable" } }
        end
        return { status = 200, body = r.body }
    end,
}
