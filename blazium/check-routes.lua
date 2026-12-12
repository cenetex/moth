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
reply = {ok=false, status=409, body='{"error":"version"}'}
assert(score.handler(run).status == 409 and sent.body == run.raw)
assert(sent.url == "https://moth-lanterns.fly.dev/api/score" and sent.method == "POST")
reply = {ok=false, error="timeout"}
assert(score.handler(run).status == 503)
print("hosted routes ok")
