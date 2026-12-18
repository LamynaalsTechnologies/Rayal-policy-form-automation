"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { confirmPremiumCalculated } = require("../fullPolicycompany/reliance/relianceCalcPremium");

/** `looks(n)` = what the page shows at look n; `alerts` = alert texts raised in order (one per look that has one). */
function fake({ looks, alerts = [] }) {
  const st = { looks: 0, jsClicks: 0, centered: 0, alertsLeft: [...alerts] };
  return {
    st,
    sleep: async () => {},
    switchTo: () => ({
      alert: async () => {
        if (!st.alertsLeft.length) throw new Error("no such alert");
        const t = st.alertsLeft.shift();
        return { getText: async () => t, accept: async () => {} };
      },
    }),
    executeScript: async (src) => {
      if (src.startsWith("/*calc:look*/")) return { words: [], ...looks(st.looks++) };
      if (src.startsWith("/*calc:jsclick*/")) { st.jsClicks++; return true; }
      if (src.startsWith("/*calc:center*/")) { st.centered++; return true; }
      return undefined;
    },
  };
}
const run = (d, o = {}) => confirmPremiumCalculated(d, { log: () => {}, lookMs: 2000, pollMs: 400, ...o });

test("Save shown after the click: done, no second press", async () => {
  const d = fake({ looks: (n) => ({ saveShown: n >= 2 }) });
  assert.deepEqual(await run(d), { ok: true, presses: 1 });
  assert.equal(d.st.jsClicks, 0);
});

test("a lost click (nothing shown, nothing said): pressed again, then Save appears", async () => {
  const d = fake({ looks: (n) => ({ saveShown: n > 5 }) });
  const r = await run(d);
  assert.equal(r.ok, true);
  assert.equal(r.presses, 2);
  assert.equal(d.st.jsClicks, 1);
  assert.equal(d.st.centered, 1);
});

test("never works and says nothing: three presses in all, then a clear error", async () => {
  const d = fake({ looks: () => ({ saveShown: false }) });
  const r = await run(d);
  assert.equal(r.ok, false);
  assert.equal(r.presses, 3);
  assert.match(r.message, /pressed 3 times/);
  assert.match(r.message, /Nothing was saved or paid/);
});

test("Reliance says something in an alert(): its words are the error and the button is NOT pressed again", async () => {
  const d = fake({ looks: () => ({ saveShown: false }), alerts: ["Nominee Name is mandatory"] });
  const r = await run(d);
  assert.equal(r.ok, false);
  assert.equal(r.presses, 1);
  assert.match(r.message, /Nominee Name is mandatory/);
  assert.equal(d.st.jsClicks, 0);
});

test("a validation message on the page is the error too, no blind second press", async () => {
  const d = fake({ looks: () => ({ saveShown: false, words: ["Please enter Nominee DOB"] }) });
  const r = await run(d);
  assert.equal(r.ok, false);
  assert.match(r.message, /Please enter Nominee DOB/);
  assert.equal(d.st.jsClicks, 0);
});
