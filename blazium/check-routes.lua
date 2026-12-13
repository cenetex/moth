-- Run from the repository root with Lua or Fengari. No network needed.
local board = dofile("blazium/sapi/board.luau")
local score = dofile("blazium/sapi/score.luau")
local sent, reply
api = { http = function(request) sent = request; return reply end }
assert(board.auth == "anonymous" and score.auth == "anonymous")
assert(board.handler({query={day="2026-12-12", v="115&test"}}).status == 400)
assert(score.handler({body={}}).status == 400 and not sent)
reply = {ok=true, status=200, body='{"top":[],"ghosts":[]}'}
assert(board.handler({query={day="2026-12-12", v="115"}}).body == reply.body)
assert(sent.url == "https://moth-lanterns.fly.dev/api/board?day=2026-12-12&v=115")
local run = {body={day="2026-12-12", v=114, id="abcdefghijklmnopqrstuvwx", taps={0}}, raw="test body"}
assert(board.handler(run).body == reply.body)
assert(sent.url == "https://moth-lanterns.fly.dev/api/board" and sent.method == "POST" and sent.body == run.raw)
reply = {ok=false, status=409, body='{"error":"version"}'}
assert(score.handler(run).status == 409 and sent.body == run.raw)
assert(sent.url == "https://moth-lanterns.fly.dev/api/score" and sent.method == "POST")
reply = {ok=false, error="timeout"}
assert(score.handler(run).status == 503)
local seat = dofile("blazium/sapi/seat.luau")
reply = {ok=true, status=200, body='{"name":"sky-1","rank":1}'}
run.body.taps = nil
assert(seat.handler(run).body == reply.body)
assert(sent.url == "https://moth-lanterns.fly.dev/api/seat" and sent.method == "POST")
run.body.name = "sky-1"
assert(seat.handler(run).status == 200)
run.body.taps = "invalid"
assert(seat.handler(run).status == 400)
run.body.taps = {}
reply = {ok=false, status=403, body='{"error":"expired"}'}
assert(seat.handler(run).status == 403 and sent.body == run.raw)
print("hosted routes ok")
