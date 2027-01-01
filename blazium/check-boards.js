// Read only. Never include a response body, player data or a transport exception in logs.
"use strict";
const { SIM } = require("../replay");

const routes = {
  direct: "https://moth.ratimics.com/api/board",
  blazium: "https://sapi.blazium.online/v1/8e4a77a7-0bad-4fef-934c-633a855d296d/board",
};

const count = n => Number.isSafeInteger(n) && n >= 0;
const entry = row => typeof row?.name === "string" && count(row.score);

function valid(board) {
  return count(board.total) && board.rank === 0 &&
    Array.isArray(board.top) && board.top.length <= board.total &&
    (board.total === 0 || board.top.length > 0) &&
    board.top.every(row => entry(row) && count(row.lights)) &&
    Array.isArray(board.ghosts) && board.ghosts.length <= board.total &&
    board.ghosts.every(row => entry(row) && Array.isArray(row.taps) && row.taps.every(count));
}

async function checkBoards(request = fetch, day = new Date().toISOString().slice(0, 10)) {
  if (!count(SIM) || SIM === 0) throw new Error("Invalid release simulation version");
  return Promise.all(Object.entries(routes).map(async ([route, base]) => {
    const url = new URL(base);
    url.search = new URLSearchParams({ day, v: String(SIM) });
    const signal = AbortSignal.timeout(15000);
    let status;
    try {
      const response = await request(url, { signal, redirect: "error" });
      if (!response.ok) status = "HTTP " + response.status;
      else {
        const board = await response.json();
        if (board?.stale !== undefined && board.stale !== false) status = "stale";
        else if (board?.day !== day) status = "wrong day";
        else status = valid(board) ? "ok" : "invalid board";
      }
    } catch (err) {
      status = signal.aborted || err.name === "TimeoutError" ? "timeout"
        : err instanceof SyntaxError ? "invalid JSON" : "unavailable";
    }
    return { route, day, sim: SIM, status };
  }));
}

module.exports = { checkBoards };

if (require.main === module) checkBoards().then(results => {
  for (const result of results) console.log(JSON.stringify(result));
  if (results.some(result => result.status !== "ok")) process.exitCode = 1;
});
