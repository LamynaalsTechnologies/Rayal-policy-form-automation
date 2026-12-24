// KSHEMA's Customer Consent page (December 2026): the link is sent once, the policy waits on hold, nothing is bought before Make Payment.
// Fakes only - no browser, no database, no network.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { passCustomerConsent, consentTextInPage } = require("../fullPolicycompany/kshema/kshemaConsent");
const ks = require("../fullPolicycompany/kshema/kshemaStages");
const { isHoldStop } = require("../lib/holdStop");
const core = require("../lib/jobPartsCore");

const PENDING = "Customer Consent Status\nConsent Mode\nConsent Date\nConsent Status\nOnline\nN/A\nPending\n";
const GIVEN = PENDING.replace("N/A", "16-12-2026").replace("Pending", "Completed");

async function quiet(fn) {
  const saved = { log: console.log, error: console.error, warn: console.warn };
  console.log = console.error = console.warn = () => {};
  try { return await fn(); } finally { Object.assign(console, saved); }
}

/** One run on a page. Answers what happened: the result or the stop, the clicks, the stage writes, the job writes. */
async function run({ text = null, pay = false, send = true, sendEnabled = true, toast = null, dialog = "", sentAt = null, holdable = true, env = {}, dbFails = false, resend = false } = {}) {
  const seen = { clicks: 0, marks: [], job: [] };
  let t = 0;
  const el = (enabled = true, words = "") => ({ isDisplayed: async () => true, isEnabled: async () => enabled, getText: async () => words });
  const driver = {
    executeScript: async (fn) => (fn === consentTextInPage ? text : true),
    findElements: async (by) => {
      const v = String(by.value);
      if (/send consent link/.test(v)) return send ? [el(sendEnabled)] : [];
      if (/make payment/.test(v)) return pay ? [el()] : [];
      if (/dialog/.test(v)) return dialog && seen.clicks ? [el(true, dialog)] : [];
      return [];
    },
  };
  class MongoClient {
    async connect() { if (dbFails) throw new Error("down"); }
    db() { return { collection: () => ({ findOne: async () => ({ relianceStages: { motor: { payment: { status: "pending", consentLinkSentAt: sentAt } } } }) }) }; }
    async close() {}
  }
  const deps = {
    MongoClient, env, now: () => t, sleep: async (ms) => void (t += ms), loaderVisible: async () => false,
    readToast: async () => (seen.clicks ? toast : null), click: async () => void seen.clicks++,
    markStage: async (d, stage, status, extra) => void seen.marks.push({ stage, status, ...extra }),
    collection: { updateOne: async (q, u) => { seen.job.push({ q, u }); return { matchedCount: holdable ? 1 : 0 }; } },
  };
  try {
    seen.result = await quiet(() => passCustomerConsent(driver, { _id: "p1", _jobId: "j1", ...(resend ? { _consentResend: true } : {}) }, deps));
  } catch (e) {
    seen.stop = e;
  }
  return seen;
}

test("no consent page, Make Payment showing -> on to the payment, nothing pressed or written", async () => {
  const r = await run({ pay: true });
  assert.deepEqual(r.result, { ok: true });
  assert.equal(r.clicks + r.marks.length + r.job.length, 0);
});

test("pending: the link is sent once, noted, and the policy goes on hold with a sentence that says what to do", async () => {
  const r = await run({ text: PENDING, pay: true, toast: { text: "Consent link sent: OK", isError: false } });
  assert.equal(r.clicks, 1);
  assert.ok(isHoldStop(r.stop), "even with Make Payment on the page: a pending consent comes first");
  assert.match(r.stop.message, /Click Release after the customer confirms/);
  assert.ok(!r.stop.message.includes(":"));
  assert.equal(r.marks[0].status, "pending");
  assert.ok(r.marks[0].consentLinkSentAt instanceof Date);
  assert.equal(r.job[0].u.$set.holdRequested.note, r.stop.message);
});

test("released while still pending -> on hold again, the link is NOT sent a second time and its time is kept", async () => {
  const sentAt = new Date("2026-12-16T05:00:00Z");
  const r = await run({ text: PENDING, sentAt });
  assert.equal(r.clicks, 0);
  assert.ok(isHoldStop(r.stop));
  assert.equal(r.marks[0].consentLinkSentAt, sentAt);
});

test("consent given and Make Payment showing -> on to the payment", async () => {
  assert.deepEqual((await run({ text: GIVEN, pay: true })).result, { ok: true });
});

test("anything unclear stops without going on, and is not noted as sent", async () => {
  for (const page of [
    {}, // neither page
    { text: GIVEN }, // not pending, but no Make Payment
    { text: PENDING, send: false },
    { text: PENDING, sendEnabled: false },
    { text: PENDING, toast: { text: "Mobile: invalid", isError: true } },
    { text: PENDING, dialog: "Choose a mobile number" },
    { text: PENDING, dbFails: true },
  ]) {
    const r = await run(page);
    assert.equal(r.result && r.result.ok, false, JSON.stringify(page));
    assert.ok(!r.result.error.includes(":"), r.result.error);
    assert.equal(r.marks.length + r.job.length, 0);
  }
});

test("a job that cannot be held ends as an ordinary stop (never 'held' without a hold: it would run for ever)", async () => {
  for (const how of [{ holdable: false }, { env: { JOB_HOLD_REQUEST_ENABLED: "false" } }]) {
    const r = await run({ text: PENDING, ...how });
    assert.equal(r.stop, undefined);
    assert.equal(r.result.ok, false);
    const stage = ks.paymentStageOf(r.result);
    assert.equal(stage.status, "pending");
    assert.ok(stage.extra.consentLinkSentAt instanceof Date, "the next run knows the link was sent");
  }
});

test("held: no attempt is counted and the job waits for Release", () => {
  const job = { parts: [{ key: "motor", status: "processing", attempts: 0, maxAttempts: 5 }] };
  const r = core.applyPartOutcome(job, "motor", { type: "held", error: "x" }, new Date(), { held: true });
  assert.equal(r.jobSet.status, "hold");
  assert.equal(r.parts[0].attempts, 0);
});

test("the page text: only the consent card, without its Note", () => {
  const read = (innerText) => vm.runInNewContext(`(${consentTextInPage})()`, { document: { body: { innerText } } });
  assert.equal(read("Quotes\n" + GIVEN + "Note: Once the customer confirms, a pending status changes"), GIVEN);
  assert.equal(read("Make Payment"), null);
});

test("the saved page on the consent step counts as past the KYC", async () => {
  const driver = { executeScript: async () => PENDING, findElements: async () => [] };
  assert.equal(await ks.readLanding(driver, { skipKyc: true }), "payment");
  assert.equal(await ks.readLanding(driver, {}), "payment");
});

for (const file of ["fullPolicycompany/kshemaForm.js", "multiCompany/tpCompany/kshemaTP/kshemaTPForm.js"]) {
  test(`${file}: the consent comes before Brisk and before the payment, and both depend on it`, () => {
    const src = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
    const at = (s) => { const i = src.indexOf(s); assert.ok(i > 0, s); return i; };
    const gate = at("await passCustomerConsent(");
    assert.ok(gate < at("const briskDecision =") && gate < at("await createBriskCertificate("));
    assert.ok(at("let paymentResult = !consent.ok ? consent : await proceedToPayment(") > gate); // let: a refused Make Payment is parked (kshemaConsentAtPayment.test.js)
    if (file.startsWith("full")) assert.match(src, /const briskDecision = !consent\.ok\s*\? \{ create: false/);
  });
}

test("a stop AFTER the link was sent keeps the sent time, so a re-run never sends a second link", async () => {
  const sentAt = new Date("2026-12-16T05:00:00Z");
  const r = await run({ sentAt }); // neither the consent page nor Make Payment on the page
  assert.equal(r.result.ok, false);
  assert.equal(r.result.consentLinkSentAt, sentAt);
  const stage = ks.paymentStageOf(r.result);
  assert.equal(stage.status, "failed");
  assert.equal(stage.extra.consentLinkSentAt, sentAt, "the failed record still carries it");
});

test("a box the automation does not know after Send Consent Link counts as sent (pressed once, never again)", async () => {
  const r = await run({ text: PENDING, dialog: "Something unexpected happened" });
  assert.equal(r.clicks, 1);
  assert.equal(r.result.ok, false);
  assert.ok(r.result.consentLinkSentAt instanceof Date);
  assert.ok(ks.paymentStageOf(r.result).extra.consentLinkSentAt instanceof Date);
});

test("KSHEMA says it did not send the link -> not counted as sent (a later run may press)", async () => {
  const r = await run({ text: PENDING, toast: { text: "Mobile: invalid", isError: true } });
  assert.equal(r.result.ok, false);
  assert.equal(r.result.consentLinkSentAt, undefined);
});

test("Send again, link sent earlier and still pending -> pressed once more, the new sent time is noted, held for a fresh wait", async () => {
  const sentAt = new Date("2026-12-16T05:00:00Z");
  const r = await run({ text: PENDING, sentAt, resend: true, toast: { text: "Consent link sent: OK", isError: false } });
  assert.equal(r.clicks, 1);
  assert.ok(isHoldStop(r.stop));
  assert.ok(r.marks[0].consentLinkSentAt instanceof Date && r.marks[0].consentLinkSentAt > sentAt, "a NEW sent time");
  assert.match(r.stop.message, /sent again/);
});

test("Send again but the customer has already confirmed -> nothing is sent, straight on to the payment", async () => {
  const r = await run({ text: GIVEN, pay: true, sentAt: new Date("2026-12-16T05:00:00Z"), resend: true });
  assert.deepEqual(r.result, { ok: true });
  assert.equal(r.clicks, 0);
});

test("a plain check (no resend flag) never presses the link again", async () => {
  const r = await run({ text: PENDING, sentAt: new Date("2026-12-16T05:00:00Z") });
  assert.equal(r.clicks, 0);
});

test("Check only, the customer has confirmed -> the run goes on to the payment and never touches Send Consent Link", async () => {
  const r = await run({ text: GIVEN, pay: true, sentAt: new Date("2026-12-16T05:00:00Z") }); // no resend flag
  assert.deepEqual(r.result, { ok: true });
  assert.equal(r.clicks, 0);
  assert.equal(r.marks.length + r.job.length, 0, "nothing written, nothing held");
});
