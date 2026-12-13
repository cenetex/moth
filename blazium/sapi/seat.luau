-- Browse a World or verify a single-moth flight. Browsing never reserves a place.
return {
    auth = "anonymous",
    methods = { "POST" },
    uses = { "http" },
    http = { allow = { "moth-lanterns.fly.dev" } },
    rate = { per_ip = 12, window = 60 },
    handler = function(req)
        local m = req.body
        if (req.action or "") ~= "" or type(m) ~= "table" or type(m.day) ~= "string"
            or type(m.v) ~= "number" or type(m.id) ~= "string"
            or (m.name ~= nil and type(m.name) ~= "string")
            or (m.taps ~= nil and (type(m.name) ~= "string" or type(m.taps) ~= "table" or #m.taps > 6000)) then
            return { status = 400, body = { error = "bad seat request" } }
        end
        local r = api.http({
            method = "POST",
            url = "https://moth-lanterns.fly.dev/api/seat",
            headers = { ["Content-Type"] = "application/json" },
            body = req.raw,
        })
        if r.status == 200 or r.status == 400 or r.status == 403 or r.status == 409 or r.status == 429 then
            return { status = r.status, body = r.body }
        end
        return { status = 503, body = { error = "worlds unavailable" } }
    end,
}
