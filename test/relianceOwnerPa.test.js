// Reliance's Personal Accident section after the portal change of December 2026 (ChkBox1822, Tenure, Sum Insured). Fakes only.
const test = require("node:test");
const assert = require("node:assert/strict");
const pa = require("../fullPolicycompany/reliance/relianceOwnerPa");
const settle = require("../fullPolicycompany/reliance/relianceCoverSettle");
const cover = require("../fullPolicycompany/reliance/relianceCoverDetails");

/** A list as the browser has it. */
function list(texts) {
  const options = texts.map((text) => ({ text }));
  return {
    options, selectedIndex: 0, changes: 0,
    get value() { return options[this.selectedIndex].text; },
    dispatchEvent() { this.changes++; },
  };
}
function page(els) {
  return { executeScript: async (fn, ...args) => {
    const saved = global.document;
    global.document = { getElementById: (id) => els[id] || null };
    try { return fn(...args); } finally { global.document = saved; }
  } };
}
const newPage = (years = ["", "1", "2", "3", "4", "5"]) => ({
  ChkBox1822: { checked: true },
  A2kTPTenureList1822: list(years),
  A2kTPSumInsuredList1822: list(["", "1500000", "1500000", "2000000"]),
});

test("Tenure = the policy's PA years (1 when empty), Sum Insured = 15 lakh; a second look changes nothing", async () => {
  for (const [years, want] of [[undefined, "1"], [1, "1"], ["5", "5"]]) {
    const els = newPage();
    assert.deepEqual(await pa.setPaTerms(page(els), { paCoverYears: years }), { ok: true, tenure: want, sum: "1500000" });
    assert.equal(els.A2kTPTenureList1822.value, want);
    assert.equal(els.A2kTPSumInsuredList1822.value, "1500000");
    await pa.setPaTerms(page(els), { paCoverYears: years });
    assert.equal(els.A2kTPTenureList1822.changes, 1);
  }
});

test("Sum Insured is the policy's choice: 15 lakh or 20 lakh (numbers or text), 15 lakh when none is given", async () => {
  for (const [given, want] of [[2000000, "2000000"], ["2000000", "2000000"], ["20,00,000".replace(/,/g, ""), "2000000"], ["1500000", "1500000"], [undefined, "1500000"], ["", "1500000"], [null, "1500000"]]) {
    const els = newPage();
    const r = await pa.setPaTerms(page(els), { paCoverYears: 3, paSumInsured: given });
    assert.deepEqual(r, { ok: true, tenure: "3", sum: want });
    assert.equal(els.A2kTPSumInsuredList1822.value, want);
    assert.equal(els.A2kTPTenureList1822.value, "3");
  }
});

test("a Sum Insured Reliance does not offer is refused in words, nothing is chosen, no colon in the sentence", async () => {
  const els = newPage();
  const r = await pa.setPaTerms(page(els), { paCoverYears: 1, paSumInsured: 1000000 });
  assert.equal(r.ok, false);
  assert.match(r.error, /1000000 is not one Reliance offers \(1500000 or 2000000\)/);
  assert.ok(!r.error.includes(":"));
  assert.equal(els.A2kTPSumInsuredList1822.value, "");
});

test("a year Reliance does not offer, or a list that is not there, stops the run - never another value", async () => {
  const short = newPage(["", "1"]);
  const r = await pa.setPaTerms(page(short), { paCoverYears: 5 });
  assert.equal(r.ok, false);
  assert.match(r.error, /Tenure could not be set to 5 \(Reliance offers 1\)/);
  assert.ok(!r.error.includes(":"));
  assert.equal(short.A2kTPTenureList1822.value, "");
  const none = newPage();
  delete none.A2kTPSumInsuredList1822;
  assert.match((await pa.setPaTerms(page(none), {})).error, /its list is not on the page/);
});

test("the old page has no Tenure: nothing is done", async () => {
  assert.deepEqual(await pa.setPaTerms(page({ ChkBox24: { checked: true } }), {}), { ok: true });
});

test("no PA box on the page -> null; any other browser error is not swallowed", async () => {
  const failing = (name) => ({ wait: async () => { throw Object.assign(new Error("x"), { name }); } });
  assert.equal(await pa.findPaBox(failing("TimeoutError")), null);
  await assert.rejects(pa.findPaBox(failing("NoSuchWindowError")));
  assert.ok(!pa.paNotOfferedMessage({ rtoCityLocation: "TN-55" }).includes(":"));
});

test("switching PA off and 'the table is loaded' work with the new ids", async () => {
  const clicked = [];
  const els = { ChkBox1822: { checked: true, click: () => clicked.push("pa") }, OnNoofDLTP: { click: () => clicked.push("no") } };
  assert.deepEqual(await page(els).executeScript(settle.readOwnerDriverPaInPage), { exists: true, checked: true });
  await page(els).executeScript(settle.clickOwnerDriverPaInPage);
  assert.deepEqual(await page(els).executeScript(settle.answerNoToLicenseInPage), { found: true });
  assert.deepEqual(clicked, ["pa", "no"]);
  assert.equal((await page(els).executeScript(cover.readCoverDetailsInPage)).hasPaCheckbox, true);
});

test("every leftover licence question is closed, other windows are left alone, and one that will not close is reported", async () => {
  const dialog = (licence, stuck) => {
    const d = { offsetWidth: 475, querySelector: (q) => (licence && q === "#OnNoofDLTP" ? {} : null) };
    d.close = () => { if (!stuck) d.offsetWidth = 0; };
    return d;
  };
  const run = async (dialogs) => {
    const saved = [global.document, global.window];
    global.document = { querySelectorAll: () => dialogs };
    global.window = { jQuery: (d) => ({ find: () => ({ dialog: () => d.close() }) }) };
    try { return await pa.closeLicenceQuestions({ sleep: async () => {}, executeScript: async (fn) => fn() }); }
    finally { [global.document, global.window] = saved; }
  };
  const all = [dialog(true), dialog(true), dialog(false)];
  assert.equal(await run(all), true);
  assert.deepEqual(all.map((d) => d.offsetWidth), [0, 0, 475]);
  assert.equal(await run([dialog(true, true)]), false);
});
