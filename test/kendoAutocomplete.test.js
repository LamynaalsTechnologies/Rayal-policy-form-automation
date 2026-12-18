"use strict";
// Reliance's Make/Model search (2026-12-18): the list comes late, shows "No result" for a moment, and when the vehicle
// really is not there the run must say so and pick nothing. A fake driver plays the list.
const test = require("node:test");
const assert = require("node:assert/strict");
const { selectKendoAutocomplete, chooseLine, isNoDataText } = require("../lib/kendoAutocomplete");

const INPUT = {
  click: async () => {},
  sendKeys: async () => {},
};

/** `script(poll)` gives what the list shows at each look: { lines, noData }. */
function fakeDriver(script, { clickWorks = true, boxAfter = (picked) => picked } = {}) {
  const state = { reads: 0, clicks: [], searches: 0, value: "", typed: 0 };
  return {
    state,
    wait: async () => INPUT,
    sleep: async () => {},
    executeScript: async (src, ...args) => {
      if (src.startsWith("/*kendo:read*/")) {
        const snap = script(state.reads++);
        return { lines: [], noData: false, busy: false, ...snap };
      }
      if (src.startsWith("/*kendo:click*/")) {
        state.clicks.push(args[1]);
        if (!clickWorks) return false;
        state.value = boxAfter(args[1]);
        return true;
      }
      if (src.startsWith("/*kendo:search*/")) { state.searches++; return true; }
      if (src.startsWith("/*kendo:value*/")) return state.value;
      if (src.startsWith("/*kendo:typed*/")) { state.typed++; return undefined; }
      return undefined;
    },
  };
}
const run = (driver, text, extra = {}) =>
  selectKendoAutocomplete(driver, "VehicleDetailsMakeModel", text, { log: () => {}, suggestionTimeoutMs: 4000, ...extra });

test("chooseLine: bars and spaces do not matter, no-data lines are never a suggestion", () => {
  assert.equal(chooseLine(["HERO MOTOCORP | achiever | 150 ds"], "ACHIEVER 150 DS"), 0);
  assert.equal(chooseLine(["No data found.", "HONDA | dio"], "dio"), 1);
  assert.equal(chooseLine(["No data found."], "dio", { acceptFirst: true }), -1);
  assert.equal(chooseLine(["HONDA | dio"], "activa"), -1);
  assert.equal(chooseLine(["HONDA | dio"], "activa", { acceptFirst: true }), 0);
  assert.ok(isNoDataText("No result") && isNoDataText("NO DATA FOUND.") && !isNoDataText("NORTON | commando"));
});

test("chooseLine: words in another order find ONE line; two such lines are unsure, so none", () => {
  assert.equal(chooseLine(["HERO | glamour | fi | 125"], "GLAMOUR 125 FI"), 0);
  assert.equal(chooseLine(["HERO | glamour | fi | 125", "HERO | glamour | fi | 125 xtec"], "GLAMOUR 125 FI"), -1); // two fit: unsure
  assert.equal(chooseLine(["HERO | glamour | fi | 125", "HERO | glamour | fi | 125 xtec"], "GLAMOUR FI 125"), 0); // in order: the first
  assert.equal(chooseLine(["A | zest 110 scooty", "A | scooty 110 zest"], "ZEST SCOOTY 110"), -1);
});

test("results that come late: the empty / No result looks are waited out, then the line is picked", async () => {
  const d = fakeDriver((n) => (n < 3 ? { noData: true } : n < 5 ? {} : { lines: ["TVS | scooty | zest"] }));
  const v = await run(d, "tvs scooty zest", { matchText: "scooty zest" });
  assert.equal(v, "TVS | scooty | zest");
  assert.deepEqual(d.state.clicks, ["TVS | scooty | zest"]);
});

test("a transient 'No result' line is never clicked, even as the only line", async () => {
  const d = fakeDriver((n) => (n < 4 ? { lines: [], noData: true } : { lines: ["HONDA | dio"] }));
  await run(d, "honda dio", { matchText: "dio" });
  assert.deepEqual(d.state.clicks, ["HONDA | dio"]);
});

test("a line is taken only when it stays for two looks (the list is still redrawing)", async () => {
  const d = fakeDriver((n) => (n === 0 ? { lines: ["HONDA | dio | old"] } : { lines: ["HONDA | dio"] }));
  await run(d, "honda dio", { matchText: "dio" });
  assert.deepEqual(d.state.clicks, ["HONDA | dio"]);
});

test("the list stays empty for a while: Kendo is asked to search again once", async () => {
  const d = fakeDriver((n) => (n < 6 ? {} : { lines: ["HONDA | dio"] }));
  await run(d, "honda dio", { matchText: "dio" });
  assert.equal(d.state.searches, 1);
});

test("a genuinely empty dropdown: error says so, nothing is clicked, every attempt is used", async () => {
  const d = fakeDriver(() => ({ noData: true }));
  await assert.rejects(run(d, "hero xyz", { matchText: "xyz", strict: true }), (e) => {
    assert.match(e.message, /stayed EMPTY \("No data"\)/);
    assert.match(e.message, /not in the portal's list/);
    return true;
  });
  assert.equal(d.state.clicks.length, 0);
  assert.equal(d.state.typed, 3);
});

test("strict: other vehicles listed but not this one - none is taken, the error names some", async () => {
  const d = fakeDriver(() => ({ lines: ["HONDA | activa", "HONDA | dio"] }));
  await assert.rejects(run(d, "honda shine", { matchText: "shine", strict: true }), (e) => {
    assert.match(e.message, /listed 2 other line/);
    assert.match(e.message, /HONDA \| activa/);
    return true;
  });
  assert.equal(d.state.clicks.length, 0);
});

test("not strict (RTO city): the first real line is still the last resort", async () => {
  const d = fakeDriver(() => ({ lines: ["TN 38 | Coimbatore (North)"] }));
  await run(d, "Coimbatore South", { matchText: "Coimbatore South", label: "RTO city" });
  assert.deepEqual(d.state.clicks, ["TN 38 | Coimbatore (North)"]);
});

test("the click found no such line any more (list changed): nothing is assumed, it tries again", async () => {
  const d = fakeDriver(() => ({ lines: ["HONDA | dio"] }), { clickWorks: false });
  await assert.rejects(run(d, "honda dio", { matchText: "dio" }));
  assert.equal(d.state.clicks.length, 3);
});

test("no list at all: its own sentence", async () => {
  const d = fakeDriver(() => ({}));
  await assert.rejects(run(d, "honda dio", { matchText: "dio" }), /no dropdown list appeared at all/);
});

test("first text finds nothing: the Make alone is typed and the line chosen by its model words", async () => {
  let typed = [];
  const d = fakeDriver(() => ({ lines: typed.length > 1 ? ["HERO | glamour | fi | 125", "HERO | splendor"] : [] }));
  const input = { click: async () => {}, sendKeys: async (t) => typed.push(t) };
  d.wait = async () => input;
  const v = await run(d, "hero glamour fi 125", { matchText: "glamour fi 125", fallbackSearchText: "hero", strict: true });
  assert.equal(v, "HERO | glamour | fi | 125");
  assert.deepEqual(typed, ["hero glamour fi 125", "hero"]);
});
