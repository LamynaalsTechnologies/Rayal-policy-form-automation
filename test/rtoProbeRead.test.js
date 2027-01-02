// lib/rtoProbe.js relianceLines: when the RTO list read stops (speed 2026-12-30). Reliance often lists its WHOLE RTO list
// (live: 921 lines, 2 of TN-55) and never narrows it, so "every line of this code" ran to the time limit every time.
const test = require("node:test");
const assert = require("node:assert/strict");
const { relianceLines } = require("../lib/rtoProbe");

/** A fake page: the RTO box, and what its list shows `afterMs` after the text is typed. */
function fakePage({ answer }) {
  let typedAt = null;
  const input = {
    click: async () => {},
    sendKeys: async () => {
      typedAt = Date.now();
    },
  };
  const driver = {
    wait: async () => input,
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 20))), // fast: every "200 ms" look is 20 ms
    executeScript: async (script) => {
      if (typeof script === "string" && script.includes("querySelectorAll")) return typedAt === null ? [] : answer(Date.now() - typedAt);
      return true;
    },
  };
  return driver;
}
const deps = { By: { id: (x) => x }, until: { elementLocated: (x) => x } };
const WHOLE_LIST = [
  "Andaman And Nicobar Islands | Car Nicobar | AN-02",
  "Andaman And Nicobar Islands | Port Blair | AN-01",
  "TAMIL NADU | Krishnagiri | TN-24",
  "TAMIL NADU | Pollachi | TN-55",
  "TAMIL NADU | Pollachi (Rural) | TN-55",
  "WEST BENGAL | Kolkata | WB-01",
];
const isTn55 = (l) => /\bTN-55$/.test(l);

test("the whole list that stays the same with lines of this code is taken at once - not after the time limit", async () => {
  const driver = fakePage({ answer: () => WHOLE_LIST });
  const t0 = Date.now();
  const got = await relianceLines(driver, deps, "TN-55", { raw: true, belongs: isTn55, waitMs: 6000, keep: true });
  assert.deepEqual(got.lines, ["TAMIL NADU | Pollachi | TN-55", "TAMIL NADU | Pollachi (Rural) | TN-55"]);
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
});

test("a list that is still changing is not taken; the narrowed one is", async () => {
  // first the whole list for 2 looks, then only this code's lines
  const driver = fakePage({ answer: (ms) => (ms < 30 ? WHOLE_LIST : WHOLE_LIST.filter(isTn55)) });
  const got = await relianceLines(driver, deps, "TN-55", { raw: true, belongs: isTn55, waitMs: 6000, keep: true });
  assert.deepEqual(got.lines, ["TAMIL NADU | Pollachi | TN-55", "TAMIL NADU | Pollachi (Rural) | TN-55"]);
});

test("a list with no line of this code is never taken early (it waits for the time limit and returns none)", async () => {
  const driver = fakePage({ answer: () => WHOLE_LIST.filter((l) => !isTn55(l)) });
  const got = await relianceLines(driver, deps, "TN-55", { raw: true, belongs: isTn55, waitMs: 400, keep: true });
  assert.deepEqual(got.lines, []);
});
