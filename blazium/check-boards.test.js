"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { checkBoards } = require("./check-boards");
const { SIM } = require("../replay");

const day = "2026-12-31";
const empty = { day, total: 0, rank: 0, top: [], ghosts: [] };
const full = { ...empty, total: 1, top: [{ name: "private", score: 4, lights: 3 }],
  ghosts: [{ name: "private", score: 4, taps: [0, 43] }] };

test("both routes use this build and UTC day, without comparing changing scores or logging players", async () => {
  const urls = [];
  const results = await checkBoards(async (url, { signal }) => {
    urls.push(url);
    assert.ok(signal instanceof AbortSignal);
    return Response.json(urls.length === 1 ? empty : full);
  }, day);
  assert.equal(new Set(urls.map(url => url.host)).size, 2);
  for (const url of urls) {
    assert.equal(url.searchParams.get("day"), day);
    assert.equal(url.searchParams.get("v"), String(SIM));
  }
  assert.deepEqual(results, ["direct", "blazium"].map(route => ({ route, day, sim: SIM, status: "ok" })));
});

for (const [problem, failure] of [
  ["HTTP 504", () => new Response("private", { status: 504 })],
  ["timeout", () => { throw new DOMException("private", "TimeoutError"); }],
  ["unavailable", () => { throw new Error("private"); }],
  ["invalid JSON", () => new Response("private")],
  ["wrong day", () => Response.json({ ...empty, day: "2026-12-30" })],
  ["stale", () => Response.json({ ...empty, stale: true })],
  ["invalid board", () => Response.json({ ...full, top: [{}] })],
  ["invalid board", () => Response.json({ ...empty, ghosts: {} })],
]) {
  test("board check detects " + problem + " without hiding the other route", async () => {
    const results = await checkBoards(async url => url.host === "moth.ratimics.com" ? Response.json(empty) : failure(), day);
    assert.deepEqual(results.map(r => r.status), ["ok", problem]);
    assert.ok(!JSON.stringify(results).includes("private"));
  });
}
