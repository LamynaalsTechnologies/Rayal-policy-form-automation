// KSHEMA changed its quote form in December 2026: Product Type has a new hook and new option texts, and CPA Tenure offers only 5.
const test = require("node:test");
const assert = require("node:assert/strict");
const { paYearNotOffered, PA_YEAR_SELECTORS } = require("../fullPolicycompany/kshema/kshemaPaYear");
const { PRODUCT_SELECT } = require("../multiCompany/tpCompany/kshemaTP/tpProduct");

const FORMS = {
  full: require("../fullPolicycompany/kshema/kshemaQuoteForm"),
  tp: require("../multiCompany/tpCompany/kshemaTP/kshemaTPQuoteForm"),
};
const section = (offered, asked) => ({
  ok: false,
  filled: ["PA Cover"],
  failures: [{ label: "PA Cover Year", reason: `none of "${asked}" was close enough to anything in the "PA Cover Year" list (the portal offered: ${offered})` }],
  screenshots: [],
  error: "old",
});

test("the full-company Product Type is found by the new hook and chosen by its EXACT text", () => {
  const product = FORMS.full.VEHICLE_FIELDS.find((f) => f.key === "productType");
  assert.equal(product.selectors[0], 'mat-select[data-iid="product_type_new"]');
  assert.equal(product.value({}), "1 Year OD +5 Years TP");
  assert.equal(product.fuzzy, false, '"5 Years TP Only" is close enough for a fuzzy pick');
});

test("the TP Product Type is found by the new hook", () => {
  assert.match(String(PRODUCT_SELECT.value), /product_type_new/);
});

for (const [name, form] of Object.entries(FORMS)) {
  test(`${name}: PA Cover Year only ever looks at the CPA Tenure dropdown`, () => {
    const year = form.PA_COVER_FIELDS.find((f) => f.key === "paCoverYear");
    assert.deepEqual(year.selectors, PA_YEAR_SELECTORS);
    for (const s of year.selectors) assert.match(s, /cpa[_ ]tenure/);
  });

  test(`${name}: vehicle Manufacturing Year selects the current year after chassis number`, () => {
    const year = form.VEHICLE_FIELDS.find((f) => f.key === "manufacturingYear");
    const chassisAt = form.VEHICLE_FIELDS.findIndex((f) => f.key === "chassisNumber");
    const yearAt = form.VEHICLE_FIELDS.findIndex((f) => f.key === "manufacturingYear");
    const invoiceAt = form.VEHICLE_FIELDS.findIndex((f) => f.key === "invoiceDate");

    assert.equal(year.type, "select");
    assert.deepEqual(year.selectors[0], 'mat-select[data-iid="year_of_manufacturing_mmv"]');
    assert.equal(year.value({}), String(new Date().getFullYear()));
    assert.equal(year.fuzzy, false, "the year option must match exactly");
    assert.equal(year.required, true);
    assert.ok(chassisAt < yearAt && yearAt < invoiceAt, "select year after chassis and before invoice date");
  });
}

test("a PA year KSHEMA does not offer: a stop with both numbers and no colon", () => {
  const out = paYearNotOffered({ paCoverYears: 1 }, section("5", "1"));
  assert.equal(out.ok, false);
  assert.match(out.error, /for 1 year\(s\).*offers only 5/);
  assert.ok(!out.error.includes(":"), "the error is cut at its last colon before it is shown");
});

test("every other result is returned as it was", () => {
  const ok = { ok: true, failures: [] };
  assert.equal(paYearNotOffered({}, ok), ok);
  const missing = { ok: false, failures: [{ label: "PA Cover Year", reason: 'the "PA Cover Year" dropdown was not on the page' }], error: "x" };
  assert.equal(paYearNotOffered({}, missing), missing);
});

/* ---------- the quote page that opens without its Product Type box (about 1 in 7, seen live) ---------- */
const { ensureCompleteQuotePage } = require("../fullPolicycompany/kshema/kshemaQuotePage");

/** The box is there after `appearsAfter` reloads. */
function fakePage(appearsAfter) {
  const page = { reloads: 0 };
  const box = { isDisplayed: async () => true };
  page.driver = {
    findElements: async (by) => (String(by.value).includes("product_type") && page.reloads >= appearsAfter ? [box] : []),
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
    executeScript: async () => true,
    navigate: () => ({ refresh: async () => void page.reloads++ }),
  };
  return page;
}

test("quote page: complete -> never loaded again", async () => {
  const page = fakePage(0);
  assert.deepEqual(await ensureCompleteQuotePage(page.driver, { lookMs: 10 }), { shown: true, reloads: 0 });
  assert.equal(page.reloads, 0);
});

test("quote page: without the box -> loaded again until it is there, at most `reloads` times, and it never throws", async () => {
  const one = fakePage(1);
  assert.deepEqual(await ensureCompleteQuotePage(one.driver, { lookMs: 10 }), { shown: true, reloads: 1 });
  const never = fakePage(Infinity);
  assert.deepEqual(await ensureCompleteQuotePage(never.driver, { lookMs: 10, reloads: 1 }), { shown: false, reloads: 1 });
  assert.equal(never.reloads, 1);
});

test("both forms check the page BEFORE anything is filled (a reload clears the form)", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  for (const file of ["fullPolicycompany/kshemaForm.js", "multiCompany/tpCompany/kshemaTP/kshemaTPForm.js"]) {
    const text = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
    const check = text.indexOf("ensureCompleteQuotePage(driver");
    assert.ok(check > 0 && check < text.indexOf("customer = await fillCustomerDetails("), file);
  }
});
