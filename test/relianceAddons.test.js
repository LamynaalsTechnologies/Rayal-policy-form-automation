// Run with: node --test test/relianceAddons.test.js
//
// Reliance's Return To Invoice / Engine Protector (owner, 2026-12-29): ticked by their NAME, the policy's rate typed into
// the add-on's Rate box and read back. A stand-in portal answers the in-page functions by name. No browser, no network.
const test = require("node:test");
const assert = require("node:assert/strict");

const addons = require("../fullPolicycompany/reliance/relianceAddons");

/**
 * @param {Object} o
 * @param {Object} [o.boxes]  key -> { id, checked, rate, offered, byIdOnly, fixedRate, alertOnRate, clickFails }
 */
function portal(boxes = {}) {
  const state = {
    returnToInvoice: { id: "ChkBox1441", checked: false, rate: "0.06", offered: true, ...(boxes.returnToInvoice || {}) },
    engineProtection: { id: "ChkBox1355", checked: false, rate: "0.14", offered: true, ...(boxes.engineProtection || {}) },
  };
  const calls = { clicks: [], typed: [] };
  let alertText = "";
  const byId = (id) => Object.values(state).find((b) => b.offered && b.id === id);
  const driver = {
    sleep: async () => {},
    switchTo: () => ({
      alert: async () => {
        if (!alertText) throw new Error("no such alert");
        const text = alertText;
        return { getText: async () => text, accept: async () => { alertText = ""; } };
      },
    }),
    executeScript: async (fn, ...args) => {
      if (fn.name === "readAddonsInPage") {
        return args[0].map((spec) => {
          const b = state[spec.key];
          if (!b || !b.offered) return { key: spec.key, found: false };
          const coverId = b.id.replace("ChkBox", "");
          return {
            key: spec.key,
            found: true,
            id: b.id,
            checked: b.checked,
            matchedBy: b.byIdOnly ? "id" : "name",
            many: false,
            rateId: `A2KAddonrate${coverId}`,
            rateFound: true,
            rateShown: b.checked,
            rateValue: b.rate,
          };
        });
      }
      if (fn.name === "clickBoxInPage") {
        const b = byId(args[0]);
        calls.clicks.push(args[0]);
        if (!b) return null;
        if (!b.clickFails) b.checked = !b.checked;
        return b.checked;
      }
      if (fn.name === "setRateInPage") {
        const b = Object.values(state).find((x) => `A2KAddonrate${x.id.replace("ChkBox", "")}` === args[0]);
        calls.typed.push([args[0], args[1]]);
        if (b.alertOnRate) {
          alertText = b.alertOnRate;
          return args[1];
        }
        if (!b.fixedRate) b.rate = args[1];
        return b.rate;
      }
      throw new Error(`unexpected script ${fn.name}`);
    },
  };
  return { driver, state, calls };
}

const quiet = () => {};

test("rateText: only a rate Reliance's 5-character box takes", () => {
  assert.equal(addons.rateText(0.06), "0.06");
  assert.equal(addons.rateText("0.14"), "0.14");
  assert.equal(addons.rateText(0.615), "0.615");
  assert.equal(addons.rateText(null), "");
  assert.equal(addons.rateText("null"), "");
  assert.equal(addons.rateText(0), "");
  assert.equal(addons.rateText(100), "");
  assert.equal(addons.rateText(0.12345), "");
});

test("requested: a rate only for an add-on that is asked for (FormData strings too)", () => {
  const r = addons.requested({ returnToInvoice: "true", returnToInvoiceRate: "0.06", engineProtection: false, engineProtectionRate: 0.14 });
  assert.deepEqual(r.map((x) => [x.key, x.wanted, x.rate]), [["returnToInvoice", true, "0.06"], ["engineProtection", false, ""]]);
});

test("nothing asked: the page is not touched (the flow is as it was)", async () => {
  const p = portal();
  const r = await addons.applyRelianceAddons(p.driver, {}, { log: quiet });
  assert.equal(r.ok, true);
  assert.deepEqual(p.calls.clicks, []);
  assert.deepEqual(p.calls.typed, []);
});

test("not asked but Reliance ticked it: left as it is, reported", async () => {
  const p = portal({ engineProtection: { checked: true } });
  const lines = [];
  const r = await addons.applyRelianceAddons(p.driver, { engineProtection: false }, { log: (l) => lines.push(l) });
  assert.equal(r.ok, true);
  assert.deepEqual(p.calls.clicks, []);
  assert.equal(p.state.engineProtection.checked, true);
  assert.ok(lines.some((l) => /Engine Protector.*did not ask/.test(l)));
});

test("asked with Reliance's own rate: ticked once, nothing typed", async () => {
  const p = portal();
  const r = await addons.applyRelianceAddons(p.driver, { returnToInvoice: true, returnToInvoiceRate: 0.06 }, { log: quiet });
  assert.equal(r.ok, true);
  assert.deepEqual(p.calls.clicks, ["ChkBox1441"]);
  assert.deepEqual(p.calls.typed, []);
  assert.equal(p.state.returnToInvoice.checked, true);
});

test("asked with another rate: typed into the add-on's own Rate box and read back", async () => {
  const p = portal();
  const r = await addons.applyRelianceAddons(
    p.driver,
    { returnToInvoice: true, returnToInvoiceRate: 0.05, engineProtection: true, engineProtectionRate: 0.12 },
    { log: quiet }
  );
  assert.equal(r.ok, true);
  assert.deepEqual(p.calls.typed, [["A2KAddonrate1441", "0.05"], ["A2KAddonrate1355", "0.12"]]);
  assert.equal(p.state.returnToInvoice.rate, "0.05");
  assert.equal(p.state.engineProtection.rate, "0.12");
  assert.deepEqual(r.done.map((d) => [d.key, d.rate]), [["returnToInvoice", "0.05"], ["engineProtection", "0.12"]]);
});

test("run twice (the last look before Calculate Premium): no second click, nothing typed again", async () => {
  const p = portal();
  const data = { engineProtection: true, engineProtectionRate: 0.12 };
  await addons.applyRelianceAddons(p.driver, data, { log: quiet });
  const r = await addons.applyRelianceAddons(p.driver, data, { log: quiet });
  assert.equal(r.ok, true);
  assert.deepEqual(p.calls.clicks, ["ChkBox1355"]);
  assert.equal(p.calls.typed.length, 1);
});

test("a redraw unticked it: the last look ticks it again and types the rate again", async () => {
  const p = portal();
  const data = { engineProtection: true, engineProtectionRate: 0.12 };
  await addons.applyRelianceAddons(p.driver, data, { log: quiet });
  p.state.engineProtection.checked = false;
  p.state.engineProtection.rate = "0.14";
  const r = await addons.applyRelianceAddons(p.driver, data, { log: quiet });
  assert.equal(r.ok, true);
  assert.equal(p.state.engineProtection.checked, true);
  assert.equal(p.state.engineProtection.rate, "0.12");
});

test("no rate on the policy: ticked, Reliance's own rate kept", async () => {
  const p = portal();
  const r = await addons.applyRelianceAddons(p.driver, { engineProtection: true }, { log: quiet });
  assert.equal(r.ok, true);
  assert.deepEqual(p.calls.typed, []);
  assert.equal(p.state.engineProtection.rate, "0.14");
});

test("Reliance keeps its own rate (read-only box): the run stops, never goes on with another rate", async () => {
  const p = portal({ engineProtection: { fixedRate: true } });
  const r = await addons.applyRelianceAddons(p.driver, { engineProtection: true, engineProtectionRate: 0.12 }, { log: quiet });
  assert.equal(r.ok, false);
  assert.match(r.error, /Engine Protector rate as 0\.14, not the policy's 0\.12/);
  assert.doesNotMatch(r.error, /:/);
});

test("Reliance refuses the rate with an alert: the run stops with Reliance's words", async () => {
  const p = portal({ returnToInvoice: { alertOnRate: "Rate should not be less than 0.06" } });
  const r = await addons.applyRelianceAddons(p.driver, { returnToInvoice: true, returnToInvoiceRate: 0.05 }, { log: quiet });
  assert.equal(r.ok, false);
  assert.match(r.error, /did not take the Return To Invoice rate 0\.05\. It said "Rate should not be less than 0\.06"/);
});

test("Reliance does not offer it: the run stops before anything is saved", async () => {
  const p = portal({ returnToInvoice: { offered: false } });
  const r = await addons.applyRelianceAddons(p.driver, { returnToInvoice: true }, { log: quiet });
  assert.equal(r.ok, false);
  assert.match(r.error, /Reliance does not show Return To Invoice for this vehicle/);
  assert.deepEqual(p.calls.clicks, []);
});

test("the box will not tick: the run stops", async () => {
  const p = portal({ engineProtection: { clickFails: true } });
  const r = await addons.applyRelianceAddons(p.driver, { engineProtection: true }, { log: quiet });
  assert.equal(r.ok, false);
  assert.match(r.error, /could not be ticked/);
});

test("sameRate compares numbers, not text", () => {
  assert.equal(addons.sameRate("0.060", "0.06"), true);
  assert.equal(addons.sameRate("0.14", "0.12"), false);
  assert.equal(addons.sameRate("", "0.06"), false);
});
