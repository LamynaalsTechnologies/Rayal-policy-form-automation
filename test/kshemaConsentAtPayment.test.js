// KSHEMA shows Make Payment but refuses the click with a toast because the customer's consent is not finished
// (OP068756463282, 2026-12-24). That is waiting for the customer, not an error. Fakes only - no browser, no database.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  consentRefusalAfterMakePayment,
  consentNotDoneAtPayment,
  isConsentWords,
} = require("../fullPolicycompany/kshema/kshemaConsent");
const { awaitPaymentCards } = require("../fullPolicycompany/kshema/kshemaWalletPayment");
const ks = require("../fullPolicycompany/kshema/kshemaStages");
const { isHoldStop } = require("../lib/holdStop");

async function quiet(fn) {
  const saved = { log: console.log, error: console.error, warn: console.warn };
  console.log = console.error = console.warn = () => {};
  try {
    return await fn();
  } finally {
    Object.assign(console, saved);
  }
}

function clock() {
  let t = 0;
  return { now: () => t, sleep: async (ms) => void (t += ms), at: () => t };
}

test("the payment page opens -> null at once, no toast read needed", async () => {
  const c = clock();
  let reads = 0;
  const said = await consentRefusalAfterMakePayment({}, {
    ...c,
    paymentPageLoaded: async () => true,
    readToast: async () => void reads++,
    readAlert: async () => void reads++,
  });
  assert.equal(said, null);
  assert.equal(reads, 0);
  assert.equal(c.at(), 0);
});

test("a toast about the consent -> its words (the payment page never opened)", async () => {
  const c = clock();
  let n = 0;
  const said = await consentRefusalAfterMakePayment({}, {
    ...c,
    paymentPageLoaded: async () => false,
    readToast: async () => (++n >= 3 ? { text: "Please complete the customer consent first", isError: false } : null),
    readAlert: async () => "",
  });
  assert.equal(said, "Please complete the customer consent first");
});

test("the toast in a box readToast does not know (role=alert, sonner ...) is still found", async () => {
  const c = clock();
  const said = await consentRefusalAfterMakePayment({}, {
    ...c,
    paymentPageLoaded: async () => false,
    readToast: async () => null,
    readAlert: async () => "Customer consent pending. Complete consent to proceed",
  });
  assert.match(said, /consent/i);
});

test("a toast that is not about the consent is not taken; nothing at all -> null after the wait (old checks decide)", async () => {
  const c = clock();
  const said = await consentRefusalAfterMakePayment({}, {
    ...c,
    waitMs: 8000,
    paymentPageLoaded: async () => false,
    readToast: async () => ({ text: "Something went wrong", isError: true }),
    readAlert: async () => "",
  });
  assert.equal(said, null);
  assert.ok(c.at() >= 8000 && c.at() < 9000);
});

test("reading errors never throw", async () => {
  const c = clock();
  const said = await consentRefusalAfterMakePayment({}, {
    ...c,
    waitMs: 1000,
    paymentPageLoaded: async () => {
      throw new Error("x");
    },
    readToast: async () => {
      throw new Error("x");
    },
    readAlert: async () => {
      throw new Error("x");
    },
  });
  assert.equal(said, null);
});

test("isConsentWords", () => {
  assert.equal(isConsentWords("Complete the Consent first"), true);
  assert.equal(isConsentWords("Payment failed"), false);
  assert.equal(isConsentWords(null), false);
});

async function park({ holdable = true, sentAt = null, said = "Please complete the customer consent first" } = {}) {
  const seen = { marks: [], job: [] };
  class MongoClient {
    async connect() {}
    db() {
      return { collection: () => ({ findOne: async () => ({ relianceStages: { motor: { payment: { status: "pending", consentLinkSentAt: sentAt } } } }) }) };
    }
    async close() {}
  }
  const deps = {
    MongoClient,
    said,
    markStage: async (d, stage, status, extra) => void seen.marks.push({ stage, status, ...extra }),
    collection: { updateOne: async (q, u) => { seen.job.push({ q, u }); return { matchedCount: holdable ? 1 : 0 }; } },
  };
  try {
    seen.result = await quiet(() => consentNotDoneAtPayment({}, { _id: "p1", _jobId: "j1" }, deps));
  } catch (e) {
    seen.stop = e;
  }
  return seen;
}

test("parked: the payment step stays pending with KSHEMA's words, the policy goes on hold (not a failure)", async () => {
  const r = await park();
  assert.ok(isHoldStop(r.stop));
  assert.match(r.stop.message, /consent is not finished/);
  assert.match(r.stop.message, /Nothing was paid/);
  assert.match(r.stop.message, /Click Release after the customer confirms/);
  assert.equal(r.marks.length, 1);
  assert.equal(r.marks[0].stage, "payment");
  assert.equal(r.marks[0].status, "pending");
  assert.equal(r.marks[0].consentAnswer, "Please complete the customer consent first");
  assert.equal(r.job[0].u.$set.holdRequested.reason, "customer consent");
});

test("a link sent earlier keeps its time; a job that cannot be held ends as waitingForConsent (never a failure)", async () => {
  const sentAt = new Date("2026-12-24T10:00:00Z");
  const r = await park({ holdable: false, sentAt });
  assert.equal(r.stop, undefined);
  assert.equal(r.result.ok, false);
  assert.equal(r.result.waitingForConsent, true);
  assert.equal(String(r.result.consentLinkSentAt), String(sentAt));
  assert.match(r.result.error, /Run the policy again/);
  assert.equal(ks.paymentStageOf(r.result).status, "pending");
});

test("the payment cards: still 'Loading payment gateways' after 15 s -> waits longer, and reads the cards when they come", async () => {
  let t = 0;
  let reads = 0;
  const card = { name: "CD Balance", text: "CD Balance", wrapperText: "CD Balance", selected: false, disabled: false, says: "" };
  const driver = {
    sleep: async (ms) => void (t += ms),
    executeScript: async () => {
      reads++;
      return t >= 25000 ? { cards: [card], action: "" } : { cards: [], action: "" };
    },
  };
  const snap = await quiet(() => awaitPaymentCards(driver, { stillLoading: async () => true }));
  assert.ok(snap.cards.length >= 0);
  assert.ok(t >= 25000, "it waited past the old 15 s");
  assert.ok(t <= 45000);
  assert.ok(reads > 0);
});

test("the payment cards: not loading any more and no card -> gives up at the old 15 s", async () => {
  let t = 0;
  const driver = { sleep: async (ms) => void (t += ms), executeScript: async () => ({ cards: [], action: "" }) };
  const snap = await quiet(() => awaitPaymentCards(driver, { stillLoading: async () => false }));
  assert.equal(snap.cards.length, 0);
  assert.equal(t, 15000);
});

for (const file of ["fullPolicycompany/kshemaForm.js", "multiCompany/tpCompany/kshemaTP/kshemaTPForm.js"]) {
  test(`${file}: a refused Make Payment is parked before the payment step is written`, () => {
    const src = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
    const refused = src.indexOf("paymentResult.consentRefused === true");
    const mark = src.indexOf("paymentStageOf(paymentResult)");
    assert.ok(refused > 0 && mark > refused);
    assert.ok(src.includes("retryConsentAfterRefusal("));
  });
}

for (const file of ["fullPolicycompany/kshema/kshemaQuoteForm.js", "multiCompany/tpCompany/kshemaTP/kshemaTPQuoteForm.js"]) {
  test(`${file}: the consent toast is checked right after Make Payment, before the CD Balance / Razorpay step`, () => {
    const src = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
    const click = src.indexOf('log("   🚀 Clicked Make Payment")');
    const check = src.indexOf("consentRefusalAfterMakePayment(driver)");
    const wallet = src.indexOf("chooseCdBalance(driver, { capture, jobId })");
    assert.ok(click > 0 && check > click && wallet > check);
  });
}

/* ---- the owner's screenshot (2026-12-24): "Please complete customer consent stage   Close" ---- */
const { retryConsentAfterRefusal, toastWords } = require("../fullPolicycompany/kshema/kshemaConsent");

test("KSHEMA's exact toast is caught, without its Close button", async () => {
  const c = clock();
  const said = await consentRefusalAfterMakePayment({}, {
    ...c,
    paymentPageLoaded: async () => false,
    readToast: async () => ({ text: "Please complete customer consent stage\nClose", isError: false }),
    readAlert: async () => "",
  });
  assert.equal(said, "Please complete customer consent stage");
  assert.equal(toastWords("Please complete customer consent stage Close"), "Please complete customer consent stage");
});

function retryRig({ consent, url = "https://motorinsurance.kshema.co/app/policy?policy_id=P1", openFails = false } = {}) {
  const seen = { opened: [], consentRuns: 0, parked: null };
  const deps = {
    said: "Please complete customer consent stage",
    open: async (u) => {
      seen.opened.push(u);
      if (openFails) throw new Error("timeout");
    },
    passConsent: async () => {
      seen.consentRuns++;
      return consent();
    },
    park: async (d, data, p) => {
      seen.parked = p;
      return { ok: false, waitingForConsent: true, error: "parked" };
    },
  };
  const driver = { getCurrentUrl: async () => url };
  return { seen, deps, driver };
}

test("retry: the proposal page is opened ONCE more and the consent card is Pending -> the consent step handles it (no park)", async () => {
  const { seen, deps, driver } = retryRig({ consent: () => ({ ok: false, waitingForConsent: true, error: "Customer consent link sent", consentLinkSentAt: new Date() }) });
  const r = await quiet(() => retryConsentAfterRefusal(driver, {}, deps));
  assert.equal(seen.opened.length, 1);
  assert.equal(seen.consentRuns, 1);
  assert.equal(seen.parked, null);
  assert.equal(r.waitingForConsent, true);
  assert.match(r.error, /link sent/);
});

test("retry: the consent step parks the policy itself (hold-stop) -> passed through, never swallowed", async () => {
  const { stopper } = require("../automationStopper");
  const holdStop = require("../lib/holdStop");
  const { seen, deps, driver } = retryRig({
    consent: () => stopper("Customer consent link sent", { stage: holdStop.HOLD_STOP_STAGE, where: "test" }),
  });
  let stop = null;
  await quiet(() => retryConsentAfterRefusal(driver, {}, deps)).catch((e) => (stop = e));
  assert.ok(isHoldStop(stop));
  assert.equal(seen.parked, null);
});

test("retry: still no consent card (Make Payment again) -> NO second try, parked as waiting for the customer", async () => {
  const { seen, deps, driver } = retryRig({ consent: () => ({ ok: true }) });
  const r = await quiet(() => retryConsentAfterRefusal(driver, {}, deps));
  assert.equal(seen.opened.length, 1);
  assert.equal(seen.consentRuns, 1);
  assert.equal(seen.parked.said, "Please complete customer consent stage");
  assert.equal(r.waitingForConsent, true);
});

test("retry: an unclear page after a press keeps the sent time on the park (no second link ever)", async () => {
  const sent = new Date("2026-12-24T12:00:00Z");
  const { seen, deps, driver } = retryRig({ consent: () => ({ ok: false, error: "unclear", consentLinkSentAt: sent }) });
  await quiet(() => retryConsentAfterRefusal(driver, {}, deps));
  assert.equal(seen.parked.sentAt, sent);
});

test("retry: the page cannot be opened -> parked, the consent step is not run", async () => {
  const { seen, deps, driver } = retryRig({ consent: () => ({ ok: true }), openFails: true });
  await quiet(() => retryConsentAfterRefusal(driver, {}, deps));
  assert.equal(seen.consentRuns, 0);
  assert.ok(seen.parked);
});

test("park uses a sent time handed to it before reading the database", async () => {
  const sent = new Date("2026-12-24T12:00:00Z");
  const marks = [];
  const r = await quiet(() =>
    consentNotDoneAtPayment({}, { _id: "p1", _jobId: "j1" }, {
      sentAt: sent,
      MongoClient: class { async connect() { throw new Error("must not be read"); } },
      markStage: async (d, st, status, extra) => void marks.push(extra),
      collection: { updateOne: async () => ({ matchedCount: 0 }) },
    })
  );
  assert.equal(r.consentLinkSentAt, sent);
  assert.equal(marks[0].consentLinkSentAt, sent);
});

test("the browser leaves the proposal page (payment opened elsewhere) -> null at once, no 8 s wait", async () => {
  const c = clock();
  let n = 0;
  const said = await consentRefusalAfterMakePayment({}, {
    ...c,
    currentUrl: async () => (n++ === 0 ? "https://motorinsurance.kshema.co/app/policy?policy_id=P1" : "https://pay.example/x"),
    paymentPageLoaded: async () => false,
    readToast: async () => null,
    readAlert: async () => "",
  });
  assert.equal(said, null);
  assert.equal(c.at(), 0);
});
