"use strict";

// KSHEMA RTO Location (owner 2026-12-04): the search box gets "TN55-ARANTHANGI" (the code, a hyphen, the policy's RTO
// City) - the code alone lists many rows. Only when the portal finds nothing for that (the city spelt differently) is
// the code typed and the row picked by its city, as before.
// A fake page whose list really filters on what is typed, a fake clock. No browser, no network, no database:
// node --require ./test/support/noRealWorld.js --test test/kshemaRtoSearch.test.js
const test = require("node:test");
const assert = require("node:assert/strict");

const fields = require("../fullPolicycompany/kshema/kshemaFields");
const { VEHICLE_FIELDS: FULL } = require("../fullPolicycompany/kshema/kshemaQuoteForm");
const { VEHICLE_FIELDS: TP } = require("../multiCompany/tpCompany/kshemaTP/kshemaTPQuoteForm");

let now = 0;
const realNow = Date.now;
test.beforeEach(() => {
  now = 1000;
  Date.now = () => now;
});
test.afterEach(() => {
  Date.now = realNow;
});

const quiet = async (fn) => {
  const log = console.log;
  console.log = () => {};
  try {
    return await fn();
  } finally {
    console.log = log;
  }
};

/** KSHEMA's RTO mat-select: empty until something is typed; then every row CONTAINING the typed text (any case). */
function fakeRtoList(rows) {
  const page = { value: "", open: false, typed: [], clicked: [], term: null };
  const shown = () => (page.term === null ? [] : rows.filter((r) => r.toUpperCase().includes(page.term.toUpperCase())));
  const optionOf = (text) => ({
    text,
    async click() {
      page.clicked.push(text);
      page.value = text;
      page.open = false;
    },
  });
  const select = {
    async click() {
      page.open = true;
    },
  };
  const searchBox = {
    async clear() {
      page.term = "";
    },
    async sendKeys(t) {
      page.term = String(t);
      page.typed.push(String(t));
    },
  };
  const driver = {
    async sleep(ms) {
      now += ms;
    },
    actions() {
      return { sendKeys: () => ({ perform: async () => (page.open = false) }) };
    },
    async findElements() {
      return [];
    },
    async executeScript(script, ...args) {
      if (/scrollIntoView/.test(script)) return null;
      if (/var askPanel/.test(script)) return page.open ? { panelOpened: true, options: page.term ? shown().map(optionOf) : [] } : { panelOpened: false, options: [] };
      if (/return els\.map/.test(script)) return args[0].map((el) => el.text);
      if (/var requireVisible/.test(script)) {
        const selectors = args[0] || [];
        if (selectors.some((s) => /Search/i.test(String(s)))) return page.open ? { element: searchBox, index: 0 } : { element: null, index: -1 };
        return { element: select, index: 0 };
      }
      if (/var root = arguments\[0\]/.test(script)) return page.value;
      if (/var optionSelectors = arguments\[0\]/.test(script)) return page.term ? shown() : [];
      throw new Error(`unexpected script: ${script.slice(0, 80)}`);
    },
  };
  return { page, driver };
}

const rtoField = (list) => list.find((f) => f.key === "rtoLocation");

/** What the section does with the field (kshemaSection.fillByType). */
const pickRto = (driver, data, list = FULL) => {
  const f = rtoField(list);
  return quiet(() =>
    fields.selectMatOption(driver, f.selectors, f.value(data), f.label, {
      fuzzy: f.fuzzy,
      searchable: f.searchable,
      searchTerm: f.searchValue ? f.searchValue(data) : null,
      emptyReason: f.emptyReason,
    })
  );
};

const PORTAL = [
  "TN55-ARANTHANGI",
  "TN55-PUDUKKOTTAI",
  "TN55-ILUPPUR",
  "TN05-CENTRAL REDHILS",
  "TN05-AMBATTUR",
  "AP40-VIJAYAWADA",
  "AP40-CHITTOOR",
  "AP40-KADAPA",
];

test("the search box gets TN55-ARANTHANGI (code, hyphen, RTO City) and that row is picked - one search only", async () => {
  const { page, driver } = fakeRtoList(PORTAL);
  const r = await pickRto(driver, { rtoCityLocation: "TN 55", RTOCity: " aranthangi " });
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(page.typed, ["TN55-ARANTHANGI"], "typed exactly the portal's row");
  assert.deepEqual(page.clicked, ["TN55-ARANTHANGI"]);
});

test("the code alone would list three AP40 rows: code-city picks the right one (not the first)", async () => {
  const { page, driver } = fakeRtoList(PORTAL);
  const r = await pickRto(driver, { rtoCityLocation: "AP-40", RTOCity: "CHITTOOR" });
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(page.typed, ["AP40-CHITTOOR"]);
  assert.deepEqual(page.clicked, ["AP40-CHITTOOR"]);
});

test("the city spelt differently (CENTRAL-REDHILS vs the portal's CENTRAL REDHILS): nothing found, then the code is typed and the city picks the row", async () => {
  const { page, driver } = fakeRtoList(PORTAL);
  const r = await pickRto(driver, { rtoCityLocation: "TN05", RTOCity: "CENTRAL-REDHILS" });
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(page.typed, ["TN05-CENTRAL-REDHILS", "TN05"], "code-city first, the code only after nothing was found");
  assert.deepEqual(page.clicked, ["TN05-CENTRAL REDHILS"], "the city still decides the row, not the first TN05 one");
});

test("no RTO City on the policy: the code is typed, as before", async () => {
  const { page, driver } = fakeRtoList(PORTAL);
  const r = await pickRto(driver, { rtoCityLocation: "TN55", RTOCity: "" });
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(page.typed, ["TN55"]);
  assert.equal(page.clicked.length, 1);
});

test("an RTO the portal does not have at all: refused with what was tried, nothing clicked", async () => {
  const { page, driver } = fakeRtoList(PORTAL);
  const r = await pickRto(driver, { rtoCityLocation: "KA01", RTOCity: "BANGALORE" });
  assert.equal(r.ok, false);
  assert.deepEqual(page.typed, ["KA01-BANGALORE", "KA01", "KA01"]);
  assert.deepEqual(page.clicked, []);
});

test("the field: tries and search texts in the same order; the full form and the TP copy are the same", () => {
  const data = { rtoCityLocation: "tn-55", RTOCity: "Aranthangi  North" };
  for (const list of [FULL, TP]) {
    const f = rtoField(list);
    assert.deepEqual(f.value(data), ["TN55-ARANTHANGI NORTH", "TN55 ARANTHANGI NORTH", "TN55"]);
    assert.deepEqual(f.searchValue(data), ["TN55-ARANTHANGI NORTH", "TN55", "TN55"]);
    assert.deepEqual([f.fuzzy, f.searchable, f.required], [true, true, true]);
    assert.deepEqual(f.value({ rtoCityLocation: "TN55" }), ["TN55"]);
    assert.equal(f.searchValue({ rtoCityLocation: "TN55" }), "TN55");
  }
});

test("one search text for every try (a string, every other searchable list) works as before", async () => {
  const { page, driver } = fakeRtoList(PORTAL);
  const r = await quiet(() =>
    fields.selectMatOption(driver, ["mat-select"], ["TN55 ILUPPUR", "TN55"], "RTO Location", { fuzzy: true, searchable: true, searchTerm: "TN55" })
  );
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(page.typed, ["TN55"]);
  assert.deepEqual(page.clicked, ["TN55-ILUPPUR"]);
});
