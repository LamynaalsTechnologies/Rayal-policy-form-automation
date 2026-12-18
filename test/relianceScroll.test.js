"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { centerOnScreen } = require("../fullPolicycompany/reliance/relianceScroll");

const driverReturning = (result) => ({ sleeps: 0, executeScript: async (src) => { assert.ok(src.startsWith("/*scroll:center*/")); return result; }, sleep: async function () { this.sleeps++; } });

test("a visible box: scrolled, one log line, a short settle", async () => {
  const lines = [];
  const d = driverReturning({ found: true, shown: true, offset: 3 });
  const r = await centerOnScreen(d, "txtNomineeAge", { label: "Nominee Age", log: (l) => lines.push(l) });
  assert.equal(r.shown, true);
  assert.deepEqual(lines, ["↕ Nominee Age: scrolled to the centre"]);
  assert.equal(d.sleeps, 1); // looked at once more after a short wait
});

test("still far off after the try: the line says how far", async () => {
  const lines = [];
  await centerOnScreen(driverReturning({ found: true, shown: true, offset: 300 }), "x", { label: "X", log: (l) => lines.push(l) });
  assert.match(lines[0], /still 300px off/);
});

test("closed section / missing box / a script error: said in words, never throws", async () => {
  const lines = [];
  await centerOnScreen(driverReturning({ found: true, shown: false }), "x", { label: "A", log: (l) => lines.push(l) });
  await centerOnScreen(driverReturning({ found: false }), "x", { label: "B", log: (l) => lines.push(l) });
  await centerOnScreen({ executeScript: async () => { throw new Error("stale element"); }, sleep: async () => {} }, "x", { label: "C", log: (l) => lines.push(l) });
  assert.match(lines[0], /section is closed/);
  assert.match(lines[1], /not on the page/);
  assert.match(lines[2], /could not scroll/);
});

test("the page moves after the first scroll: it is scrolled again until the box is in the middle", async () => {
  const offsets = [400, 250, 5];
  const seen = [];
  const d = { executeScript: async () => { const o = offsets.shift(); seen.push(o); return { found: true, shown: true, offset: o }; }, sleep: async () => {} };
  const lines = [];
  const r = await centerOnScreen(d, "x", { label: "X", log: (l) => lines.push(l) });
  assert.equal(r.offset, 5);
  assert.deepEqual(seen, [400, 250, 5]);
  assert.deepEqual(lines, ["↕ X: scrolled to the centre"]);
});

test("the script refuses a hidden box whose visible parent is taller than the window (it would throw the page away)", () => {
  const src = require("fs").readFileSync(require("path").join(__dirname, "..", "fullPolicycompany", "reliance", "relianceScroll.js"), "utf8");
  assert.match(src, /height > vh0 \* 0\.6\) return \{ found: true, shown: false \}/);
});

const { openNomineeSection } = require("../fullPolicycompany/reliance/relianceScroll");

/** states: what each look at the section answers, in order; force = does the style fallback work */
function nomineeDriver(states, { forceWorks = true } = {}) {
  const st = { opens: 0, forced: 0 };
  return {
    st,
    sleep: async () => {},
    executeScript: async (src) => {
      if (src.startsWith("/*nominee:open*/")) return states.length > 1 ? states.shift() : states[0];
      if (src.startsWith("/*nominee:force*/")) { st.forced++; if (forceWorks) states.splice(0, states.length, { found: true, wasOpen: true }); return forceWorks; }
      return undefined;
    },
  };
}
const quiet = { log: () => {}, waitMs: 1200, pollMs: 300 };

test("nominee section already open: nothing is pressed", async () => {
  const r = await openNomineeSection(nomineeDriver([{ found: true, wasOpen: true }]), quiet);
  assert.deepEqual(r, { found: true, open: true, how: "already-open" });
});

test("nominee section closed: its own button is pressed and the boxes show", async () => {
  const lines = [];
  const d = nomineeDriver([{ found: true, clicked: true, id: "DivCover213" }, { found: true }, { found: true, wasOpen: true }]);
  const r = await openNomineeSection(d, { ...quiet, log: (l) => lines.push(l) });
  assert.equal(r.how, "button");
  assert.match(lines[0], /pressed its open button \(DivCover213\)/);
  assert.equal(d.st.forced, 0);
});

test("the button does nothing: the section is opened by style, and the log says so", async () => {
  const lines = [];
  const d = nomineeDriver([{ found: true, clicked: true, id: "DivCover213" }, { found: true }]);
  const r = await openNomineeSection(d, { ...quiet, log: (l) => lines.push(l) });
  assert.equal(r.how, "forced");
  assert.ok(lines.some((l) => /opened by style/.test(l)));
});

test("no button found and the style fallback fails too: said in words, the run goes on", async () => {
  const lines = [];
  const d = nomineeDriver([{ found: true, clicked: false, id: "DivCover213" }], { forceWorks: false });
  const r = await openNomineeSection(d, { ...quiet, log: (l) => lines.push(l) });
  assert.deepEqual(r, { found: true, open: false, how: "failed" });
  assert.ok(lines.some((l) => /filled while hidden/.test(l)));
});

test("the page has no such box: not an error", async () => {
  assert.equal((await openNomineeSection(nomineeDriver([{ found: false }]), quiet)).how, "not-on-page");
});

test("the scripts find the opener from the real page: DivCover213 + ImgExpandTP (page source of the failed run)", () => {
  const src = require("fs").readFileSync(require("path").join(__dirname, "..", "fullPolicycompany", "reliance", "relianceScroll.js"), "utf8");
  assert.match(src, /img\[onclick\*="DisplayDiv\(/);
  assert.match(src, /div\.content\[id\^="DivCover"\]/);
});
