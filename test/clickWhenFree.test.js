// Run with: node --test test/clickWhenFree.test.js
// A click that the portal's loader covers waits until the box is free, then clicks again (seen live 2026-12-29: the RTO
// box click failed with "element click intercepted" and stopped the run).
const test = require("node:test");
const assert = require("node:assert/strict");
const { clickWhenFree, COVERED } = require("../lib/clickWhenFree");

const intercepted = () => Object.assign(new Error("element click intercepted: Element <input id=\"RTOCityLocation\"> is not clickable. Other element would receive the click: <div class=\"k-loading-mask\">"), { name: "ElementClickInterceptedError" });

function fake({ coveredClicks = 0, freeAfterReads = 1, other = null } = {}) {
  const calls = { clicks: 0, reads: 0, scripts: [] };
  const el = {
    click: async () => {
      calls.clicks++;
      if (other) throw other;
      if (calls.clicks <= coveredClicks) throw intercepted();
    },
  };
  const driver = {
    sleep: async () => {},
    executeScript: async (fn) => {
      if (typeof fn === "function" && fn.name === "boxFreeInPage") return ++calls.reads >= freeAfterReads;
      calls.scripts.push(String(fn));
      return null;
    },
  };
  return { el, driver, calls };
}

test("nothing covers the box: one plain click, nothing else (as before)", async () => {
  const f = fake();
  const r = await clickWhenFree(f.driver, f.el);
  assert.deepEqual(r, { how: "click", attempts: 1 });
  assert.equal(f.calls.reads, 0);
});

test("the loader covers it once: waits until free, clicks again", async () => {
  const f = fake({ coveredClicks: 1, freeAfterReads: 3 });
  const lines = [];
  const r = await clickWhenFree(f.driver, f.el, { log: (l) => lines.push(l), label: "The RTO box" });
  assert.deepEqual(r, { how: "click", attempts: 2 });
  assert.equal(f.calls.reads, 3);
  assert.match(lines[0], /The RTO box is covered by the portal/);
});

test("covered on every click: focused and clicked from the page at the end", async () => {
  const f = fake({ coveredClicks: 99 });
  const r = await clickWhenFree(f.driver, f.el, { tries: 3, waitMs: 0 });
  assert.deepEqual(r, { how: "script", attempts: 3 });
  assert.equal(f.calls.clicks, 3);
  assert.match(f.calls.scripts.pop(), /focus\(\).*click\(\)/);
});

test("any other error is thrown exactly as before", async () => {
  const boom = new Error("stale element reference");
  const f = fake({ other: boom });
  await assert.rejects(() => clickWhenFree(f.driver, f.el), (e) => e === boom);
  assert.equal(f.calls.clicks, 1);
});

test("COVERED knows Chrome's words for a covered box", () => {
  assert.ok(COVERED.test("element click intercepted"));
  assert.ok(COVERED.test("element not interactable"));
  assert.ok(!COVERED.test("no such element"));
});
