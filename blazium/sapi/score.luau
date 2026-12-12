-- Fly replays taps. No caller can select the destination or supply upstream headers.
return {
    auth = "anonymous",
    methods = { "POST" },
    uses = { "http" },
    http = { allow = { "moth-lanterns.fly.dev" } },
    rate = { per_ip = 10, window = 60 },
    handler = function(req)
        local m = req.body
        if (req.action or "") ~= "" or type(m) ~= "table" or type(m.day) ~= "string"
            or type(m.v) ~= "number" or type(m.id) ~= "string" or type(m.taps) ~= "table"
            or #m.taps < 1 or #m.taps > 6000 then
            return { status = 400, body = { error = "bad run" } }
        end
        local r = api.http({
            method = "POST",
            url = "https://moth-lanterns.fly.dev/api/score",
            headers = { ["Content-Type"] = "application/json" },
            body = req.raw,
        })
        if r.status == 200 or r.status == 400 or r.status == 409 or r.status == 429 then
            return { status = r.status, body = r.body }
        end
        return { status = 503, body = { error = "score unavailable" } }
    end,
}
