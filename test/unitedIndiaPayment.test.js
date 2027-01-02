// United India payment (the owner, 2026-12-04): Payment Mode CD (wallet - the money moves) / PAYMENT GATEWAY (link), Collect
// Premium pressed ONCE behind a note, the policy number + PDF, or the payment page saved as the policy's link. A fake proposal
// page with its own clock, a fake note store; no Chrome, no database, no S3.
// Run: node --require ./test/support/noRealWorld.js --test test/unitedIndiaPayment.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const pay = require("../multiCompany/tpCompany/unitedIndiaTP/unitedIndiaPayment");
const nav = require("../multiCompany/tpCompany/unitedIndiaTP/unitedIndiaNavigate");
const { scrollToEndInPage } = require("../multiCompany/tpCompany/unitedIndiaTP/unitedIndiaCompute");
const { readSelectInPage } = require("../lib/realSelect");
const { AutomationStoppedError } = require("../automationStopper");

const PDF = Buffer.from("%PDF-1.4\n% policy\n%%EOF\n", "latin1");
const NUMBER = "2805003126P113789449"; // the owner's pasted value
const PROPOSAL = "202611131375485";
const LINK = "https://www.uiic.in/GCWebPortal/gcDealerMisc/MakePayment.do?method=payment&prm=SU5UTUdDMjAyNjEyMDQwMTU3MzkxMzE0";
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "uiic-pay-"));
test.after(() => fs.rmSync(DIR, { recursive: true, force: true })); // nothing left behind in the temp folder
const BLOCKING = ["submit-pressed", "issued", "unconfirmed"];

const clock = () => {
  let t = 1_000_000;
  return { now: () => t, advance: (ms) => (t += ms) };
};

/**
 * The proposal page after the KYC (CKYC window closed).
 *   options       Payment Mode's options (default CD + PAYMENT GATEWAY, CD shown)
 *   numberBefore  the Policy Number box already holds this
 *   answer(st, msSincePress)  what United India does after the press (called on every look)
 *   clickErrors   errors of the successive REAL clicks (`landed: true` = it reached the page anyway)
 *   scriptError   the page's own click() fails
 *   windowError   switching to a new window fails
 */
const same = (script, fn) => script === fn || (typeof script === "function" && String(script) === String(fn));

function page(over = {}) {
  const clk = over.clock || clock();
  const st = {
    order: [],
    presses: 0,
    realClicks: 0,
    scriptClicks: 0,
    mark: null,
    leaving: false,
    url: "https://www.uiic.in/GCWebPortal/gc_ashokleyland1.do",
    ready: "complete",
    numbers: [{ value: over.numberBefore || "", shown: true }],
    selected: 0,
    options: over.options || [
      { value: "CD", text: "CD" },
      { value: "EP", text: "PAYMENT GATEWAY" },
    ],
    alert: null,
    handles: ["main"],
    current: "main",
    errors: [],
    listOpen: null,
    limits: [],
    pageLoad: 300000,
    refreshes: 0,
    backs: 0,
    pressedAt: null,
    accepted: [],
    dismissed: [],
  };
  const look = () => {
    if (st.pressedAt !== null && over.answer) over.answer(st, clk.now() - st.pressedAt);
  };
  const pressed = () => {
    st.presses += 1;
    st.order.push("press");
    if (st.pressedAt === null) st.pressedAt = clk.now();
  };
  const collect = {
    async click() {
      st.realClicks += 1;
      const err = (over.clickErrors || [])[st.realClicks - 1];
      if (err) {
        if (err.landed) pressed();
        throw err;
      }
      pressed();
    },
  };
  const driver = {
    st,
    clk,
    collect,
    async executeScript(script, ...args) {
      if (typeof script === "string" && script.includes("arguments[0].click()")) {
        st.scriptClicks += 1;
        if (over.scriptError) throw over.scriptError;
        pressed();
        return null;
      }
      look();
      if (script === scrollToEndInPage) return 0;
      // by its source too: one test loads the payment module afresh (its page functions are then other objects)
      if (same(script, pay.readPolicyNumbersInPage)) return st.numbers.map((n) => ({ ...n }));
      if (script === readSelectInPage) {
        return { selectedIndex: st.selected, value: st.options[st.selected] ? st.options[st.selected].value : "", options: st.options.map((o) => ({ ...o, disabled: false })) };
      }
      if (same(script, pay.showListOpenInPage)) {
        st.listOpen = st.options.map((o) => o.text);
        return st.listOpen;
      }
      if (script === nav.markPageInPage) {
        st.mark = args[0];
        return true;
      }
      // a new window's page never carries the run's mark
      if (script === nav.pageStateInPage) return { marked: st.current === "main" && st.mark === args[0], leaving: st.leaving, ready: st.ready, url: st.url };
      if (script === nav.portalErrorsInPage) return st.errors.slice();
      if (same(script, pay.makePaymentLinkInPage)) return st.innerLink || null;
      return null;
    },
    async getAllWindowHandles() {
      look();
      return st.handles.slice();
    },
    async getWindowHandle() {
      return st.current;
    },
    switchTo() {
      return {
        alert: async () => {
          look();
          if (!st.alert) throw new Error("no such alert");
          const text = st.alert;
          return {
            getText: async () => text,
            accept: async () => {
              st.accepted.push(text);
              st.alert = null;
            },
            dismiss: async () => {
              st.dismissed.push(text);
              st.alert = null;
            },
          };
        },
        window: async (h) => {
          if (over.windowError) throw over.windowError;
          st.current = h;
        },
      };
    },
    manage: () => ({
      getTimeouts: async () => ({ pageLoad: st.pageLoad }),
      setTimeouts: async (t) => {
        if (t && t.pageLoad) {
          st.pageLoad = t.pageLoad;
          st.limits.push(t.pageLoad);
        }
      },
    }),
    navigate: () => ({
      refresh: async () => {
        st.refreshes += 1;
      },
      back: async () => {
        st.backs += 1;
      },
    }),
    async sleep(ms) {
      clk.advance(ms);
    },
  };
  return driver;
}

/** The note store (createIssueStore's shape) in memory; every write in the page's order list. */
function memStore(order, initial = null) {
  const st = { note: initial ? { ...initial } : null, claims: [], outcomes: [], numbers: [], pdfs: [], claimResult: null, claimThrows: null };
  return {
    st,
    async claim(m) {
      st.claims.push(m);
      order.push(`note ${m.state}`);
      if (st.claimThrows) throw st.claimThrows;
      if (st.claimResult) return st.claimResult;
      if (st.note && BLOCKING.includes(st.note.state)) return { matched: 0, modified: 0 };
      st.note = { ...m };
      return { matched: 1, modified: 1 };
    },
    async outcome(p) {
      st.outcomes.push(p);
      if (p.state) order.push(`outcome ${p.state}`);
      st.note = { ...(st.note || {}), ...p };
      return { ok: true };
    },
    async readNote() {
      return { found: true, marker: st.note };
    },
    async saveNumber(n) {
      st.numbers.push(n);
      order.push(`number ${n}`);
      return { onlinePolicy: "saved", policy: "saved", warnings: [], policyDocId: "doc1" };
    },
    async savePdf(file, id) {
      st.pdfs.push({ file, id });
      order.push("pdf saved");
      return { policy: "saved", onlinePolicy: "saved", warnings: [] };
    },
  };
}

function deps(driver, over = {}) {
  const st = driver.st;
  const calls = { select: [], marks: [], links: [], files: [], uploads: [], checkpoints: [], ready: 0 };
  const store = over.store === undefined ? memStore(st.order, over.note) : over.store;
  const d = {
    now: driver.clk.now,
    sleep: async (_drv, ms) => driver.clk.advance(ms),
    timing: over.timing || {},
    findShown: async (_drv, target) => {
      const v = JSON.stringify(target);
      if (/payBankMode/.test(v)) return { box: "payBankMode" };
      if (/collct|CollectPremium/.test(v)) return over.noButton ? null : driver.collect;
      return null;
    },
    show: async () => {},
    ready: async () => {
      calls.ready += 1;
    },
    selectMode: async (_drv, step) => {
      calls.select.push(step.wanted);
      st.order.push(`select ${step.wanted}`);
      st.selected = st.options.findIndex((o) => o.value === step.wanted);
      return { value: step.wanted, text: st.options[st.selected].text };
    },
    loaderWait: async () => {},
    loaderUp: async () => false,
    store,
    markStage: async (_data, stage, status, extra) => {
      calls.marks.push({ stage, status, extra });
      st.order.push(`stage ${stage} ${status}`);
      return true;
    },
    savePaymentLink:
      over.savePaymentLink ||
      (async (_data, url) => {
        calls.links.push(url);
        st.order.push("link saved");
        return { saved: true };
      }),
    takeFile:
      over.takeFile ||
      (async (_drv, step) => {
        calls.files.push(step);
        const f = path.join(DIR, `policy_${calls.files.length}_${Date.now()}.pdf`);
        fs.writeFileSync(f, PDF);
        return { path: f };
      }),
    uploadPolicyPdf: async (_file, { key, fileName }) => {
      calls.uploads.push({ key, fileName });
      return { key, location: `https-free-location/${key}` };
    },
    holdBackForPayment: () => {
      st.order.push("hold waits");
      return () => st.order.push("hold free");
    },
    checkpoint: over.checkpoint || ((name) => calls.checkpoints.push(name)),
  };
  return { d, calls, store };
}

const DATA = { _id: "64b7f0c2a1b2c3d4e5f60718", _partKey: "tp", Paymentmethod: "wallet", username: "agent1", _jobId: "job1" };

async function run(driver, data, dd, how = { proposalNumber: PROPOSAL }) {
  const lines = [];
  try {
    const out = await pay.collectPremium(driver, data, how, { log: (l) => lines.push(String(l)), jobId: "tp_united india_A_1", downloadDir: DIR, deps: dd.d });
    return { out, lines };
  } catch (err) {
    return { err, lines };
  }
}

/** United India answers the CD press: the page leaves at once and comes back with the number after `ms`. */
const issuesAfter = (ms, number = NUMBER) => (st, since) => {
  if (since >= 100) st.leaving = true;
  if (since >= ms) {
    st.mark = null;
    st.leaving = false;
    st.numbers = [{ value: number, shown: true }];
  }
};
/** No colon outside quotes (beautifyError keeps only what follows the last colon). */
const colonFree = (s) => !/:/.test(String(s).replace(/"[^"]*"/g, ""));

/* ------------------------------------------------------------------------------------------------------------------ */

test("the payment method: 'link' = PAYMENT GATEWAY, anything else (wallet, blank - the backend's default) = CD", () => {
  assert.equal(pay.paymentModeOf({ Paymentmethod: "link" }), "link");
  assert.equal(pay.paymentModeOf({ Paymentmethod: " Link " }), "link");
  assert.equal(pay.paymentModeOf({ Paymentmethod: "wallet" }), "wallet");
  assert.equal(pay.paymentModeOf({ Paymentmethod: "" }), "wallet");
  assert.equal(pay.paymentModeOf({}), "wallet");
  assert.deepEqual(pay.MODES.wallet.option, "CD");
  assert.deepEqual([pay.MODES.link.option, pay.MODES.link.value], ["PAYMENT GATEWAY", "EP"]);
});

test("the policy number: the owner's 2805003126P113789449 is real; the proposal number, our OP id, blanks are not; two = a conflict", () => {
  assert.deepEqual(pay.policyNumberOf([{ value: NUMBER }], PROPOSAL), { number: NUMBER });
  assert.deepEqual(pay.policyNumberOf([{ value: "" }, { value: " " }], PROPOSAL).number, "");
  assert.equal(pay.policyNumberOf([{ value: PROPOSAL }], PROPOSAL).number, "", "the proposal number is not the policy number");
  assert.equal(pay.policyNumberOf([{ value: "OP710069880300" }]).number, "", "our own placeholder");
  assert.deepEqual(pay.policyNumberOf([{ value: NUMBER }, { value: NUMBER }]), { number: NUMBER }, "the same number twice is one");
  assert.deepEqual(pay.policyNumberOf([{ value: NUMBER }, { value: "2805003126P113789450" }]).conflict, [NUMBER, "2805003126P113789450"]);
});

test("popups after Collect Premium: a clear refusal, a success, a question, anything else", () => {
  assert.equal(pay.popupKind("Insufficient CD Balance"), "refusal");
  assert.equal(pay.popupKind("CD balance is low"), "refusal");
  assert.equal(pay.popupKind("Please select Payment Mode"), "refusal");
  assert.equal(pay.popupKind("Premium collected successfully"), "success");
  assert.equal(pay.popupKind("Do you want to collect premium?"), "question");
  assert.equal(pay.popupKind("Please confirm the GSTIN/UIN details"), "question", "the GSTIN/UIN question - OK, as after Compute Premium");
  assert.equal(pay.popupKind("Error occurred while processing"), "other", "vague - never counts as 'nothing paid'");
});

/* ------------------------------------------------------------------------------------------------------------------ */
/* CD (wallet)                                                                                                         */
/* ------------------------------------------------------------------------------------------------------------------ */

test("CD: CD chosen, the note BEFORE the press, pressed ONCE, never refreshed / never back, the number saved, the step completed, the PDF as <number>.pdf", async () => {
  const driver = page({ answer: issuesAfter(4000) });
  const dd = deps(driver);
  const { out, lines, err } = await run(driver, DATA, dd);
  assert.equal(err, undefined, err && err.message);
  assert.deepEqual(out, { success: true, stage: "completed", policyNumber: NUMBER });
  assert.deepEqual(dd.calls.select, ["CD"]);
  assert.equal(driver.st.presses, 1, "pressed exactly once");
  assert.equal(driver.st.realClicks, 1);
  assert.equal(driver.st.scriptClicks, 0);
  assert.equal(driver.st.refreshes, 0, "never refreshed");
  assert.equal(driver.st.backs, 0, "never went back");
  assert.deepEqual(driver.st.order, [
    "select CD",
    "note submit-pressed",
    "hold waits",
    "press",
    "outcome issued",
    "hold free",
    `number ${NUMBER}`,
    "stage payment completed",
    "pdf saved",
    "stage policy completed", // Policy download, its own step (2026-12-30)
  ]);
  const note = dd.store.st.claims[0];
  assert.equal(note.state, "submit-pressed");
  assert.equal(note.insurer, "United India");
  assert.equal(note.method, "CD");
  assert.equal(note.proposalNumber, PROPOSAL);
  assert.equal(note.portalUser, "agent1");
  assert.deepEqual(dd.calls.marks, [
    { stage: "payment", status: "completed", extra: { mode: "wallet", method: "CD", policyNumber: NUMBER } },
    { stage: "policy", status: "completed", extra: { policyNumber: NUMBER } }, // Policy download, its own step (2026-12-30)
  ]);
  assert.equal(dd.calls.files.length, 1);
  assert.equal(dd.calls.files[0].label, "Policy Document");
  assert.match(dd.calls.uploads[0].key, new RegExp(`^Policy/\\d+-[A-Z0-9]{9}/${NUMBER}\\.pdf$`));
  assert.equal(dd.calls.uploads[0].fileName, `${NUMBER}.pdf`);
  assert.equal(dd.store.st.pdfs[0].id, "doc1", "set on the Policy List record the number was saved on");
  assert.ok(dd.store.st.outcomes.some((o) => o.pdfStoredAt instanceof Date && /2805003126P113789449\.pdf$/.test(o.pdfKey)));
  // the page-load limit: the whole wait (60 s) while United India answers, the run's own limit back after
  assert.equal(driver.st.limits[0], 60000);
  assert.equal(driver.st.pageLoad, 300000, "the run's own page-load limit is back");
  assert.ok(lines.some((l) => /"Collect Premium" pressed \(click\) with CD - waiting for United India's answer \(up to 60 s; never pressed again, never refreshed\)/.test(l)));
  assert.ok(lines.some((l) => /🎉 United India - policy 2805003126P113789449 issued, its number and PDF saved/.test(l)));
});

test("CD: the page unchanged for many seconds is NEVER pressed again (unlike the next-page buttons) - 30 s later the number counts", async () => {
  const driver = page({ answer: (st, since) => (since >= 30000 ? issuesAfter(0)(st, since) : null) });
  const dd = deps(driver);
  const { out, err } = await run(driver, DATA, dd);
  assert.equal(err, undefined, err && err.message);
  assert.equal(out.policyNumber, NUMBER);
  assert.equal(driver.st.presses, 1);
  assert.equal(driver.st.realClicks + driver.st.scriptClicks, 1);
});

test("CD: no policy number within 60 s = NOT CONFIRMED - note unconfirmed, the step failed, [E401] never retried, pressed once, no refresh", async () => {
  const driver = page({ answer: (st, since) => { if (since >= 100) st.leaving = true; } });
  const dd = deps(driver);
  const { err } = await run(driver, DATA, dd);
  assert.ok(err, "it fails");
  assert.equal(err.code, "E401");
  assert.equal(err.retryable, false);
  assert.equal(err.stage, "post-submission");
  assert.match(err.friendly, /Collect Premium \(CD\) was pressed and no policy number came within 60 s \(the page was sent\)\. The money may have been taken - check the policy at United India\. It is marked so that it is not run again by itself\./);
  assert.ok(colonFree(err.friendly), err.friendly);
  assert.equal(dd.store.st.note.state, "unconfirmed");
  assert.equal(driver.st.presses, 1);
  assert.equal(driver.st.refreshes, 0);
  assert.equal(dd.store.st.numbers.length, 0);
  assert.deepEqual(dd.calls.marks.map((m) => `${m.stage} ${m.status}`), ["payment failed"]);
  assert.ok(driver.st.order.indexOf("hold free") > driver.st.order.indexOf("outcome unconfirmed"), "the Hold waits until the outcome is written");
});

test("CD: a CLEAR refusal popup ('Insufficient CD Balance') and the page never leaving = nothing was sent - note failed (a re-run may pay), [E306]", async () => {
  const driver = page({ answer: (st, since) => { if (since === 0 && !st.saidOnce) { st.alert = "Insufficient CD Balance"; st.saidOnce = true; } } });
  const dd = deps(driver);
  const { err } = await run(driver, DATA, dd);
  assert.equal(err.code, "E306");
  assert.equal(err.retryable, false);
  assert.match(err.friendly, /United India answered Collect Premium \(CD\) with "Insufficient CD Balance" and the page did not move, so nothing was sent\. .*Nothing was paid\.$/);
  assert.ok(colonFree(err.friendly), err.friendly);
  assert.equal(dd.store.st.note.state, "failed", "not a blocking note - a re-run may press again");
  assert.deepEqual(driver.st.dismissed, ["Insufficient CD Balance"], "closed, never answered OK");
  assert.equal(driver.st.presses, 1);
});

test("CD: a VAGUE popup ('Error occurred') is never 'nothing paid' - it may come after the money moved: NOT CONFIRMED", async () => {
  const driver = page({ answer: (st, since) => { if (since === 0 && !st.saidOnce) { st.alert = "Error occurred while processing"; st.saidOnce = true; } } });
  const dd = deps(driver);
  const { err } = await run(driver, DATA, dd);
  assert.equal(err.code, "E401");
  assert.equal(dd.store.st.note.state, "unconfirmed");
  assert.match(err.friendly, /United India said "Error occurred while processing"/);
});

test("CD: a refusal popup but the page DID start to leave = not 'nothing paid' - NOT CONFIRMED", async () => {
  const driver = page({ answer: (st, since) => { if (since === 0 && !st.saidOnce) { st.alert = "Insufficient CD Balance"; st.saidOnce = true; } if (since >= 100) st.leaving = true; } });
  const dd = deps(driver);
  const { err } = await run(driver, DATA, dd);
  assert.equal(err.code, "E401");
  assert.equal(dd.store.st.note.state, "unconfirmed");
});

test("CD: United India's question after the press ('Do you want to collect premium?') is answered OK, then the number", async () => {
  const driver = page({
    answer: (st, since) => {
      if (since === 0 && !st.asked) {
        st.alert = "Do you want to collect premium?";
        st.asked = true;
      }
      if (st.accepted.length) issuesAfter(0)(st, since);
    },
  });
  const dd = deps(driver);
  const { out, err } = await run(driver, DATA, dd);
  assert.equal(err, undefined, err && err.message);
  assert.equal(out.policyNumber, NUMBER);
  assert.deepEqual(driver.st.accepted, ["Do you want to collect premium?"]);
  assert.equal(driver.st.presses, 1);
});

test("CD: two different policy numbers after the press = NOT CONFIRMED (nothing saved on a doubt)", async () => {
  const driver = page({ answer: (st, since) => { if (since >= 1000) { st.mark = null; st.numbers = [{ value: NUMBER }, { value: "2805003126P113789450" }]; } } });
  const dd = deps(driver);
  const { err } = await run(driver, DATA, dd);
  assert.equal(err.code, "E401");
  assert.equal(dd.store.st.note.state, "unconfirmed");
  assert.equal(dd.store.st.numbers.length, 0);
  assert.match(err.friendly, /the page shows two policy numbers \(2805003126P113789449 and 2805003126P113789450\)/);
});

test("CD: United India's 'Error In Data Entry' box after the page came back without a number = NOT CONFIRMED in its words", async () => {
  const driver = page({ answer: (st, since) => { if (since >= 1000) { st.mark = null; st.errors = ["N009999, CD account not found"]; } } });
  const dd = deps(driver);
  const { err } = await run(driver, DATA, dd);
  assert.equal(err.code, "E401");
  assert.match(err.friendly, /United India said "Error In Data Entry - N009999, CD account not found"/);
  assert.equal(dd.store.st.note.state, "unconfirmed");
});

test("CD: the Policy Number box ALREADY holds a number = the policy is issued - Collect Premium NOT pressed, Payment Mode not touched, number + PDF saved", async () => {
  const driver = page({ numberBefore: NUMBER });
  const dd = deps(driver);
  const { out, err } = await run(driver, DATA, dd);
  assert.equal(err, undefined, err && err.message);
  assert.equal(out.policyNumber, NUMBER);
  assert.equal(driver.st.presses, 0);
  assert.equal(driver.st.realClicks + driver.st.scriptClicks, 0);
  assert.deepEqual(dd.calls.select, [], "Payment Mode not touched");
  assert.equal(dd.store.st.claims[0].state, "issued");
  assert.equal(dd.store.st.claims[0].foundBeforePress, true);
  assert.equal(dd.calls.uploads[0].fileName, `${NUMBER}.pdf`);
});

test("CD: no CD option for this login - the list drawn OPEN for the screenshot, [E306] naming what it offers, nothing noted, nothing pressed", async () => {
  const driver = page({ options: [{ value: "EP", text: "PAYMENT GATEWAY" }] });
  const dd = deps(driver);
  const { err } = await run(driver, DATA, dd);
  assert.equal(err.code, "E306");
  assert.equal(err.retryable, false);
  assert.match(err.friendly, /the Payment Mode list has no "CD" option for this login \(it offers "PAYMENT GATEWAY" - see the screenshot\), so Collect Premium was not pressed\. Ask United India to enable CD for this login, or change the policy's payment method, then run it again\. Nothing was paid\.$/);
  assert.ok(colonFree(err.friendly), err.friendly);
  assert.deepEqual(driver.st.listOpen, ["PAYMENT GATEWAY"], "the list is open on the page for the picture");
  assert.equal(dd.store.st.claims.length, 0);
  assert.equal(driver.st.presses, 0);
});

test("CD: the note cannot be saved = NOT pressed (it throws / matches nothing / a blocking note is there)", async () => {
  // throws
  let driver = page({ answer: issuesAfter(1000) });
  let dd = deps(driver);
  dd.store.st.claimThrows = new Error("db down");
  let r = await run(driver, DATA, dd);
  assert.equal(r.err.code, "E306");
  assert.match(r.err.friendly, /could not be saved on the policy \(db down\), so it was not pressed\. Nothing was paid\./);
  assert.equal(driver.st.presses, 0);
  // matches nothing
  driver = page({ answer: issuesAfter(1000) });
  dd = deps(driver);
  dd.store.st.claimResult = { matched: 0, modified: 0 };
  r = await run(driver, DATA, dd);
  assert.equal(r.err.code, "E306");
  assert.equal(driver.st.presses, 0);
  // a blocking note (another run pressed meanwhile)
  driver = page({ answer: issuesAfter(1000) });
  dd = deps(driver, { note: { state: "submit-pressed", at: new Date("2026-12-04T10:00:00Z"), proposalNumber: PROPOSAL } });
  r = await run(driver, DATA, dd);
  assert.equal(r.err.code, "E401");
  assert.match(r.err.friendly, /Collect Premium \(CD\) was already pressed for proposal 202611131375485 on 04 Dec 2026 15\.30 and its result was never recorded/);
  assert.equal(driver.st.presses, 0);
});

test("CD: a job without a policy id cannot hold the note - NOT pressed", async () => {
  const driver = page({ answer: issuesAfter(1000) });
  const dd = deps(driver, { store: null });
  const { err } = await run(driver, { ...DATA, _id: undefined, policyId: undefined }, dd);
  assert.equal(err.code, "E306");
  assert.match(err.friendly, /the job has no policy id/);
  assert.equal(driver.st.presses, 0);
});

test("the owner's dry run: BREAKER at united-india-collect-premium = CD chosen, NO note, NOT pressed", async () => {
  const driver = page({ answer: issuesAfter(1000) });
  const stop = Object.assign(new AutomationStoppedError("Breaker stop at united-india-collect-premium"), {});
  const dd = deps(driver, {
    checkpoint: (name) => {
      assert.equal(name, "united-india-collect-premium");
      throw stop;
    },
  });
  const { err } = await run(driver, DATA, dd);
  assert.equal(err, stop);
  assert.deepEqual(dd.calls.select, ["CD"]);
  assert.equal(dd.store.st.claims.length, 0);
  assert.equal(driver.st.presses, 0);
});

test("CD: Collect Premium not on the page = [E301], nothing noted, nothing pressed", async () => {
  const driver = page();
  const dd = deps(driver, { noButton: true });
  const { err } = await run(driver, DATA, dd);
  assert.equal(err.code, "E301");
  assert.equal(dd.store.st.claims.length, 0);
  assert.equal(driver.st.presses, 0);
});

test("CD: Payment Mode changed back before the press (e.g. by the page) = not pressed", async () => {
  const driver = page();
  const dd = deps(driver);
  const inner = dd.d.ready;
  dd.d.ready = async (...a) => {
    driver.st.selected = 1; // PAYMENT GATEWAY again
    return inner(...a);
  };
  const { err } = await run(driver, DATA, dd);
  assert.equal(err.code, "E306");
  assert.match(err.friendly, /Payment Mode shows "PAYMENT GATEWAY" instead of "CD" right before Collect Premium, so it was not pressed/);
  assert.equal(driver.st.presses, 0);
  assert.equal(dd.store.st.claims.length, 0);
});

/* ------------------------------------------------------------------------------------------------------------------ */
/* the press itself                                                                                                    */
/* ------------------------------------------------------------------------------------------------------------------ */

const refusedClick = () => Object.assign(new Error("element click intercepted: Element <img id=collct> is not clickable. Other element would receive the click: <div id=dialog>"), { name: "ElementClickInterceptedError" });

test("the press: a click refused BEFORE it happened -> the portal ready, one more REAL click (pressed once)", async () => {
  const driver = page({ clickErrors: [refusedClick()], answer: issuesAfter(1000) });
  const dd = deps(driver);
  const readyBefore = () => dd.calls.ready;
  const { out, err } = await run(driver, DATA, dd);
  assert.equal(err, undefined, err && err.message);
  assert.equal(out.policyNumber, NUMBER);
  assert.equal(driver.st.realClicks, 2);
  assert.equal(driver.st.presses, 1, "only the second click reached the page");
  assert.equal(driver.st.scriptClicks, 0);
  assert.ok(readyBefore() >= 2, "the portal waited for before the second click");
});

test("the press: refused twice -> the page's own click() (once)", async () => {
  const driver = page({ clickErrors: [refusedClick(), refusedClick()], answer: issuesAfter(1000) });
  const dd = deps(driver);
  const { out } = await run(driver, DATA, dd);
  assert.equal(out.policyNumber, NUMBER);
  assert.equal(driver.st.scriptClicks, 1);
  assert.equal(driver.st.presses, 1);
});

test("the press: refused three times = NOT pressed - note failed (a re-run may pay), [E301], nothing paid", async () => {
  const stale = Object.assign(new Error("stale element reference: element is not attached"), { name: "StaleElementReferenceError" });
  const driver = page({ clickErrors: [refusedClick(), refusedClick()], scriptError: stale });
  const dd = deps(driver);
  const { err } = await run(driver, DATA, dd);
  assert.equal(err.code, "E301");
  assert.match(err.friendly, /could not be clicked .*Nothing was paid\./);
  assert.equal(driver.st.presses, 0);
  assert.equal(dd.store.st.note.state, "failed");
  assert.ok(driver.st.order.includes("hold free"), "the Hold is let go");
});

test("the press: an error that is NOT a refusal (renderer timeout - the click may have landed) = PRESSED, never clicked again", async () => {
  const landed = Object.assign(new Error("unknown error: session deleted because of page crash"), { name: "WebDriverError", landed: true });
  const driver = page({ clickErrors: [landed], answer: issuesAfter(2000) });
  const dd = deps(driver);
  const { out } = await run(driver, DATA, dd);
  assert.equal(out.policyNumber, NUMBER);
  assert.equal(driver.st.realClicks, 1, "no second click");
  assert.equal(driver.st.scriptClicks, 0, "no script click");
});

test("the press: the click held by United India's page until the page-load limit = PRESSED (its answer on its way), never again", async () => {
  const held = Object.assign(new Error("timeout: Timed out receiving message from renderer: 59.9"), { name: "TimeoutError", landed: true });
  const driver = page({ clickErrors: [held], answer: issuesAfter(500) });
  const dd = deps(driver);
  const { out } = await run(driver, DATA, dd);
  assert.equal(out.policyNumber, NUMBER);
  assert.equal(driver.st.realClicks, 1);
  assert.equal(driver.st.scriptClicks, 0);
});

test("the press: a Hold that refuses the click (never sent) = NOT pressed - note failed, the Hold goes on up", async () => {
  const hold = new AutomationStoppedError("Held by the operator", { stage: "operator-hold" });
  const driver = page({ clickErrors: [hold] });
  const dd = deps(driver);
  const { err } = await run(driver, DATA, dd);
  assert.equal(err, hold);
  assert.equal(dd.store.st.note.state, "failed");
  assert.match(dd.store.st.note.words, /Hold stopped the run before Collect Premium was pressed/);
  assert.equal(driver.st.presses, 0);
});

test("the watch breaks after the press (a new window that cannot be opened) = NOT CONFIRMED, never 'nothing paid'", async () => {
  const driver = page({ windowError: new Error("no such window"), answer: (st, since) => { if (since >= 500 && st.handles.length === 1) st.handles.push("win2"); } });
  const dd = deps(driver);
  const { err } = await run(driver, DATA, dd);
  assert.equal(err.code, "E401");
  assert.equal(dd.store.st.note.state, "unconfirmed");
  assert.match(err.friendly, /was pressed, then the run could not read United India's answer \(no such window\)/);
});

/* ------------------------------------------------------------------------------------------------------------------ */
/* the PDF                                                                                                             */
/* ------------------------------------------------------------------------------------------------------------------ */

test("PDF: Policy Document gives no file = the number stays saved, [E401] never retried, 'download it by hand'; the step stays completed", async () => {
  const driver = page({ answer: issuesAfter(1000) });
  const dd = deps(driver, {
    takeFile: async () => {
      throw Object.assign(new Error('[E301] United India - after "Policy Document" was clicked no file came within 40 seconds'), { friendly: 'after "Policy Document" was clicked no file came within 40 seconds' });
    },
  });
  const { err } = await run(driver, DATA, dd);
  assert.equal(err.code, "E401");
  assert.equal(err.retryable, false);
  assert.equal(err.stage, "post-submission");
  assert.match(err.friendly, /policy 2805003126P113789449 is issued and its number is saved, but its PDF could not be taken .*Nothing is paid again\. Download the policy PDF from United India and upload it on the policy by hand\./);
  assert.ok(colonFree(err.friendly), err.friendly);
  assert.deepEqual(dd.store.st.numbers, [NUMBER]);
  assert.equal(dd.store.st.note.state, "issued");
  assert.equal(dd.store.st.note.pdfStoredAt, undefined);
  // Payment stays completed (the money went); only the Policy download step failed (2026-12-30)
  assert.equal(dd.calls.marks.length, 2);
  assert.deepEqual(dd.calls.marks[0], { stage: "payment", status: "completed", extra: { mode: "wallet", method: "CD", policyNumber: NUMBER } });
  assert.equal(dd.calls.marks[1].stage, "policy");
  assert.equal(dd.calls.marks[1].status, "failed");
  assert.equal(dd.calls.marks[1].extra.policyNumber, NUMBER);
  assert.match(dd.calls.marks[1].extra.error, /its PDF could not be taken/);
  assert.ok(colonFree(dd.calls.marks[1].extra.error), dd.calls.marks[1].extra.error);
});

test("PDF: a file that is not a PDF is not stored as the policy", async () => {
  const driver = page({ answer: issuesAfter(1000) });
  const dd = deps(driver, {
    takeFile: async () => {
      const f = path.join(DIR, `page_${Date.now()}.html`);
      fs.writeFileSync(f, "<html>schedule</html>");
      return { path: f };
    },
  });
  const { err } = await run(driver, DATA, dd);
  assert.equal(err.code, "E401");
  assert.match(err.friendly, /gave a file that is not a PDF/);
  assert.equal(dd.calls.uploads.length, 0);
});

/* ------------------------------------------------------------------------------------------------------------------ */
/* PAYMENT GATEWAY (link)                                                                                              */
/* ------------------------------------------------------------------------------------------------------------------ */

const LINK_DATA = { ...DATA, Paymentmethod: "link" };
const opensPaymentPage = (ms) => (st, since) => {
  if (since >= 100) st.leaving = true;
  if (since >= ms) {
    st.mark = null;
    st.url = LINK;
  }
};

test("LINK: PAYMENT GATEWAY chosen, pressed once, NO note, the MakePayment page saved as the policy's payment link, the step completed (link)", async () => {
  const driver = page({ answer: opensPaymentPage(3000) });
  const dd = deps(driver);
  const { out, lines, err } = await run(driver, LINK_DATA, dd);
  assert.equal(err, undefined, err && err.message);
  assert.deepEqual(out, { success: true, stage: "completed", paymentLink: LINK });
  assert.deepEqual(dd.calls.select, ["EP"]);
  assert.equal(driver.st.presses, 1);
  assert.equal(dd.store.st.claims.length, 0, "no money note for a link");
  assert.deepEqual(dd.calls.links, [LINK]);
  assert.deepEqual(dd.calls.marks, [{ stage: "payment", status: "completed", extra: { mode: "link", method: "Payment Gateway", link: LINK } }]);
  assert.equal(driver.st.limits[0], 20000, "20 s for the payment page");
  assert.ok(lines.some((l) => l.includes(`🔗 United India - payment page opened - ${LINK}`)));
  assert.ok(lines.some((l) => /payment link saved on the policy - the user sees it as the Make Payment Page/.test(l)));
});

// The live run (2026-12-07): PAYMENT GATEWAY opened gcDealerMisc/PaymentGatewayIntermediary.do ("UIIC - Payment Gateway"),
// not MakePayment.do - it was waited for 20 s, called "did not open", and RETRIED (Collect Premium pressed again).
const GATEWAY = "https://www.uiic.in/GCWebPortal/gcDealerMisc/PaymentGatewayIntermediary.do?param=strbtn&paymode=EP&s=R0MyMDI2MTIwNzAxNTc2MzEzOTR8MDcvMTIvMjAyNg==";
const opensGateway = (ms, extra = {}) => (st, since) => {
  if (since >= 100) st.leaving = true;
  if (since >= ms) {
    st.mark = null;
    st.leaving = false;
    st.url = GATEWAY;
    Object.assign(st, extra);
  }
};

test("LINK: the GATEWAY page (PaymentGatewayIntermediary, the live run) = the link - its own address saved, completed, pressed once", async () => {
  const driver = page({ answer: opensGateway(1000) });
  const dd = deps(driver);
  const { out, lines, err } = await run(driver, LINK_DATA, dd);
  assert.equal(err, undefined, err && err.message);
  assert.deepEqual(out, { success: true, stage: "completed", paymentLink: GATEWAY });
  assert.equal(driver.st.presses, 1);
  assert.deepEqual(dd.calls.links, [GATEWAY]);
  assert.deepEqual(dd.calls.marks, [{ stage: "payment", status: "completed", extra: { mode: "link", method: "Payment Gateway", link: GATEWAY } }]);
  assert.ok(lines.some((l) => l.includes(`payment gateway page opened (no Make Payment link inside it) - its address taken as the link - ${GATEWAY}`)), lines.join("\n"));
  assert.ok(!lines.some((l) => /did not open|timeout/.test(l)), "found at once, no 20 s wait");
});

test("LINK: the GATEWAY page holding a MakePayment.do link = THAT link saved (the owner's 12-04 form)", async () => {
  const driver = page({ answer: opensGateway(1000, { innerLink: LINK }) });
  const dd = deps(driver);
  const { out, lines, err } = await run(driver, LINK_DATA, dd);
  assert.equal(err, undefined, err && err.message);
  assert.deepEqual(out, { success: true, stage: "completed", paymentLink: LINK });
  assert.deepEqual(dd.calls.links, [LINK]);
  assert.ok(lines.some((l) => l.includes(`payment gateway page opened - its Make Payment link taken - ${LINK}`)));
});

test("LINK: the GATEWAY page there but never 'complete' = still the link at 20 s (its address), not an error, not retried", async () => {
  const driver = page({ answer: opensGateway(1000, { ready: "interactive" }) });
  const dd = deps(driver);
  const { out, err } = await run(driver, LINK_DATA, dd);
  assert.equal(err, undefined, err && err.message);
  assert.deepEqual(out, { success: true, stage: "completed", paymentLink: GATEWAY });
  assert.equal(driver.st.presses, 1);
});

test("LINK: the payment page in a NEW window is followed and saved", async () => {
  const driver = page({ answer: (st, since) => { if (since >= 1000 && st.handles.length === 1) st.handles.push("gateway"); if (st.current === "gateway") st.url = LINK; } });
  // the new window shows the gateway: the page state there is not marked
  const dd = deps(driver);
  const { out, err } = await run(driver, LINK_DATA, dd);
  assert.equal(err, undefined, err && err.message);
  assert.equal(out.paymentLink, LINK);
  assert.equal(driver.st.current, "gateway");
});

test("LINK: the other insurer's link already on the policy is kept - United India's stays on its step, said as a warning", async () => {
  const driver = page({ answer: opensPaymentPage(1000) });
  const dd = deps(driver, { savePaymentLink: async () => ({ saved: false, other: "www.reliancegeneral.co.in", why: "the policy's Make Payment Page already holds the other insurer's link (www.reliancegeneral.co.in)" }) });
  const { out } = await run(driver, LINK_DATA, dd);
  assert.equal(out.success, true);
  assert.equal(out.paymentLink, LINK);
  assert.match(out.documentUploadError, /United India's payment link was made, but the policy's Make Payment Page already holds the other insurer's link \(www\.reliancegeneral\.co\.in\) - it is kept on the TP part's Payment step/);
  assert.equal(dd.calls.marks[0].extra.link, LINK);
});

test("LINK: no payment page within 20 s = [E301] (no money moves on our side), the step failed, nothing saved", async () => {
  const driver = page({ answer: () => {} });
  const dd = deps(driver);
  const { err } = await run(driver, LINK_DATA, dd);
  assert.equal(err.code, "E301");
  assert.match(err.friendly, /after Collect Premium \(PAYMENT GATEWAY\) its payment page did not open within 20 s\. Nothing was paid\./);
  assert.equal(dd.calls.links.length, 0);
  assert.deepEqual(dd.calls.marks.map((m) => `${m.stage} ${m.status}`), ["payment failed"]);
  assert.equal(driver.st.presses, 1);
});

test("LINK: no PAYMENT GATEWAY option = the list open + [E306], nothing pressed", async () => {
  const driver = page({ options: [{ value: "CD", text: "CD" }] });
  const dd = deps(driver);
  const { err } = await run(driver, LINK_DATA, dd);
  assert.equal(err.code, "E306");
  assert.match(err.friendly, /no "PAYMENT GATEWAY" option for this login \(it offers "CD" - see the screenshot\).*Ask United India to enable the payment gateway/);
  assert.deepEqual(driver.st.listOpen, ["CD"]);
  assert.equal(driver.st.presses, 0);
});

test("LINK: a policy number that shows anyway is an issued policy - noted, saved, its PDF taken", async () => {
  const driver = page({ answer: issuesAfter(1000) });
  const dd = deps(driver);
  const { out } = await run(driver, LINK_DATA, dd);
  assert.equal(out.policyNumber, NUMBER);
  assert.equal(dd.store.st.claims[0].state, "issued");
  assert.deepEqual(dd.calls.marks[0], { stage: "payment", status: "completed", extra: { mode: "link", method: "Payment Gateway", policyNumber: NUMBER } });
});

/* ------------------------------------------------------------------------------------------------------------------ */
/* the gate                                                                                                            */
/* ------------------------------------------------------------------------------------------------------------------ */

/* ------------------------------------------------------------------------------------------------------------------ */
// The financier (the owner, 2026-12-07): United India's financier step is not built, so a policy WITH a financier is never
// paid by the automation - it stops before Payment Mode, nothing chosen, noted or pressed (CD and link alike).
test("FINANCIER: a CD policy with a financier = [E306] before Payment Mode - nothing chosen, noted or pressed, the operator told what to do", async () => {
  const driver = page({ answer: issuesAfter(1000) });
  const dd = deps(driver);
  const { err, out } = await run(driver, { ...DATA, hasFinancier: true, financierName: "  HDFC   BANK LTD " }, dd);
  assert.equal(out, undefined);
  assert.equal(err.code, "E306");
  assert.equal(err.retryable, false);
  assert.match(
    err.friendly,
    /this policy has a financier \(HDFC BANK LTD\), and the automation does not enter the financier at United India yet, so Collect Premium was not pressed\. Add the financier and collect the premium at United India by hand for proposal 202611131375485, then enter the policy number in Edit -> Status\. Nothing was paid\.$/
  );
  assert.ok(colonFree(err.friendly), err.friendly);
  assert.deepEqual(dd.calls.select, [], "Payment Mode not touched");
  assert.equal(dd.store.st.claims.length, 0, "no money note");
  assert.equal(driver.st.presses, 0);
  assert.equal(driver.st.realClicks + driver.st.scriptClicks, 0);
  assert.deepEqual(dd.calls.marks, [], "no step marked");
});

test("FINANCIER: a LINK policy with a financier (\"true\" as text) = the same stop - no payment page, no link saved", async () => {
  const driver = page({ answer: opensPaymentPage(1000) });
  const dd = deps(driver);
  const { err } = await run(driver, { ...LINK_DATA, hasFinancier: "TRUE" }, dd, { proposalNumber: "" });
  assert.equal(err.code, "E306");
  assert.match(err.friendly, /this policy has a financier, and the automation does not enter the financier at United India yet, so Collect Premium was not pressed\. Add the financier and collect the premium at United India by hand, then enter the policy number/);
  assert.deepEqual(dd.calls.select, []);
  assert.deepEqual(dd.calls.links, []);
  assert.equal(driver.st.presses, 0);
});

test("FINANCIER: the policy number ALREADY on the page is still taken (issued before - nothing to stop), number + PDF saved", async () => {
  const driver = page({ numberBefore: NUMBER });
  const dd = deps(driver);
  const { out, err } = await run(driver, { ...DATA, hasFinancier: true, financierName: "HDFC BANK" }, dd);
  assert.equal(err, undefined, err && err.message);
  assert.equal(out.policyNumber, NUMBER);
  assert.equal(driver.st.presses, 0);
  assert.equal(dd.calls.uploads[0].fileName, `${NUMBER}.pdf`);
});

test("FINANCIER: no financier (false / \"false\" / missing) = paid as before, pressed once", async () => {
  for (const hasFinancier of [false, "false", undefined, null, ""]) {
    const driver = page({ answer: issuesAfter(1000) });
    const dd = deps(driver);
    const { out, err } = await run(driver, { ...DATA, hasFinancier, financierName: "HDFC BANK" }, dd);
    assert.equal(err, undefined, `${JSON.stringify(hasFinancier)}: ${err && err.message}`);
    assert.equal(out.policyNumber, NUMBER, JSON.stringify(hasFinancier));
    assert.equal(driver.st.presses, 1, JSON.stringify(hasFinancier));
  }
});

test("the gate: no note / failed = go; pressed / unconfirmed / issued without PDF = REFUSE; issued with number + PDF = done", async () => {
  const at = new Date("2026-12-04T10:15:00Z");
  const check = (marker) => async () =>
    marker && BLOCKING.includes(marker.state) ? { blocked: true, state: marker.state, marker } : { blocked: false, state: marker ? marker.state : null, marker };
  assert.deepEqual(await pay.paymentGate(DATA, { check: check(null) }), { action: "go" });
  assert.deepEqual(await pay.paymentGate(DATA, { check: check({ state: "failed" }) }), { action: "go" });
  const pressed = await pay.paymentGate(DATA, { check: check({ state: "submit-pressed", at, proposalNumber: PROPOSAL }) });
  assert.equal(pressed.action, "refuse");
  assert.equal(
    pressed.message,
    "United India - Collect Premium (CD) was already pressed for proposal 202611131375485 on 04 Dec 2026 15.45 and its result was never recorded. The money may have been taken, so this run was not started and nothing is pressed again. Check the policy at United India, then clear the walletPayment_tp note on the online policy before running it again"
  );
  const unconfirmed = await pay.paymentGate(DATA, { check: check({ state: "unconfirmed", at }) });
  assert.match(unconfirmed.message, /and United India's answer was never confirmed/);
  const noPdf = await pay.paymentGate(DATA, { check: check({ state: "issued", policyNumber: NUMBER, at }) });
  assert.equal(noPdf.action, "refuse");
  assert.match(noPdf.message, /policy 2805003126P113789449 was already issued from CD on 04 Dec 2026 15\.45, but its PDF was not stored\. Nothing is paid again/);
  const done = await pay.paymentGate(DATA, { check: check({ state: "issued", policyNumber: NUMBER, pdfStoredAt: at }) });
  assert.equal(done.action, "done");
  assert.equal(done.number, NUMBER);
  for (const m of [pressed, unconfirmed, noPdf]) assert.ok(colonFree(m.message), m.message);
  // no policy id: nothing to read
  let asked = 0;
  assert.deepEqual(await pay.paymentGate({}, { check: async () => (asked++, { blocked: true }) }), { action: "go" });
  assert.equal(asked, 0);
});

test("the gate reads the note with the policy id as the database holds it (an ObjectId), the TP part's field", async () => {
  let seen = null;
  await pay.paymentGate(DATA, { check: async (data) => ((seen = data), { blocked: false }) });
  assert.equal(seen._id.constructor.name, "ObjectId");
  assert.equal(String(seen._id), DATA._id);
  assert.equal(require("../fullPolicycompany/reliance/relianceWalletIssue").markerFieldFor(DATA), "walletPayment_tp");
});

/* ------------------------------------------------------------------------------------------------------------------ */
/* the payment link on the policy                                                                                      */
/* ------------------------------------------------------------------------------------------------------------------ */

function fakeMongo(doc) {
  const writes = [];
  class Client {
    async connect() {
      return this;
    }
    db() {
      return {
        collection: () => ({
          findOne: async () => (doc ? { ...doc } : null),
          updateOne: async (filter, update) => (writes.push({ filter, update }), { matchedCount: doc ? 1 : 0 }),
        }),
      };
    }
    async close() {}
  }
  return { Client, writes };
}

test("the payment link: saved when the field is empty or holds United India's own; ANOTHER insurer's link is kept", async () => {
  let m = fakeMongo({ paymentLink: "" });
  assert.deepEqual(await pay.defaultSavePaymentLink(DATA, LINK, { MongoClient: m.Client }), { saved: true });
  assert.equal(m.writes[0].update.$set.paymentLink, LINK);
  m = fakeMongo({ paymentLink: "https://www.uiic.in/GCWebPortal/gcDealerMisc/MakePayment.do?method=payment&prm=OLD" });
  assert.deepEqual(await pay.defaultSavePaymentLink(DATA, LINK, { MongoClient: m.Client }), { saved: true });
  m = fakeMongo({ paymentLink: "https://pay.reliancegeneral.co.in/x" });
  const other = await pay.defaultSavePaymentLink(DATA, LINK, { MongoClient: m.Client });
  assert.equal(other.saved, false);
  assert.equal(other.other, "pay.reliancegeneral.co.in");
  assert.equal(m.writes.length, 0, "the other insurer's link is never replaced");
  assert.deepEqual(await pay.defaultSavePaymentLink({}, LINK, { MongoClient: fakeMongo({}).Client }), { saved: false, why: "the job has no policy id" });
});

/* ------------------------------------------------------------------------------------------------------------------ */
/* the policy PDF never goes BACK to the page Collect Premium made                                                     */
/* ------------------------------------------------------------------------------------------------------------------ */

test("fileFromButton: a file opened in the SAME window - backAfter:false stays (no back = no second submit); the default still goes back", async () => {
  const quote = require("../multiCompany/tpCompany/unitedIndiaTP/unitedIndiaQuote");
  const mk = () => {
    const clk = clock();
    const st = { mark: null, moved: false, backs: 0, clicks: 0 };
    const btn = {
      async isDisplayed() {
        return true;
      },
      async click() {
        st.clicks += 1;
        st.moved = true;
      },
    };
    const driver = {
      st,
      async findElements() {
        return [btn];
      },
      async executeScript(script, ...args) {
        if (script === nav.markPageInPage) {
          st.mark = args[0];
          return true;
        }
        if (script === nav.pageStateInPage) return { marked: !st.moved && st.mark === args[0], leaving: false, ready: "complete", url: "https://uiic/policy.pdf" };
        if (script === quote.pageKindInPage) return { contentType: st.moved ? "application/pdf" : "text/html", url: "https://uiic/x", ready: "complete", textLength: 0, title: "" };
        return null;
      },
      async executeAsyncScript(script) {
        if (script === quote.fetchSelfInPage) return { ok: true, type: "application/pdf", b64: PDF.toString("base64") };
        return null;
      },
      async getWindowHandle() {
        return "main";
      },
      async getAllWindowHandles() {
        return ["main"];
      },
      navigate: () => ({
        back: async () => {
          st.backs += 1;
        },
      }),
      manage: () => ({ getTimeouts: async () => ({ pageLoad: 300000 }), setTimeouts: async () => {} }),
      switchTo: () => ({
        alert: async () => {
          throw new Error("no such alert");
        },
        window: async () => {},
      }),
      async sleep(ms) {
        clk.advance(ms);
      },
    };
    return { driver, clk };
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "uiic-file-"));
  const step = { label: "Policy Document", target: ["img[src*='policy_Document.png']"], kind: "policy", downloadDir: dir };

  const a = mk();
  const got = await quote.fileFromButton(a.driver, step, { log: () => {}, now: a.clk.now, sleep: (_d, ms) => a.clk.advance(ms), backAfter: false });
  assert.ok(got.path.endsWith(".pdf"));
  assert.equal(a.driver.st.backs, 0, "never back to the page Collect Premium made");

  const b = mk();
  await quote.fileFromButton(b.driver, step, { log: () => {}, now: b.clk.now, sleep: (_d, ms) => b.clk.advance(ms) });
  assert.equal(b.driver.st.backs, 1, "the Quote / Worksheet keep going back, as before");
});

/* ------------------------------------------------------------------------------------------------------------------ */
/* the handler: the gate first, the payment after a done KYC                                                           */
/* ------------------------------------------------------------------------------------------------------------------ */

/** The handler with runHandler replaced by one that hands back its options (no browser) - as unitedIndiaLogin.test.js. */
function handlerOptions(deps) {
  require("../breaker");
  const runHandlerPath = require.resolve("../multiCompany/common/runHandler");
  const handlerPath = require.resolve("../multiCompany/tpCompany/unitedIndiaTP/unitedIndiaTP");
  const saved = require.cache[runHandlerPath];
  delete require.cache[handlerPath];
  require.cache[runHandlerPath] = { id: runHandlerPath, filename: runHandlerPath, loaded: true, exports: { runHandler: (opts) => opts } };
  try {
    return require(handlerPath).fillUnitedIndiaTP({}, deps).body;
  } finally {
    if (saved) require.cache[runHandlerPath] = saved;
    else delete require.cache[runHandlerPath];
    delete require.cache[handlerPath];
  }
}
const ctxOf = () => {
  const { stopper } = require("../automationStopper");
  const lines = [];
  return { lines, ctx: { jobId: "tp_united india_A_1", driver: { fake: true }, data: { ...DATA }, downloadDir: "/dl", log: (l) => lines.push(String(l)), stop: stopper } };
};
const allSteps = (calls) => {
  const step = (name) => async () => {
    calls.push(name);
    return {};
  };
  return Object.fromEntries(
    ["openMenu", "chooseProduct", "fillRisk", "fillDates", "answerQuestions", "fillInsured", "fillPin", "fillContact", "chooseRto", "openMore", "fillTppd", "fillPa", "compute", "openModification", "openSaved", "setStartDate", "setHighRisk"].map((n) => [n, step(n)])
  );
};
const withBreakerOff = async (fn) => {
  const before = process.env.BREAKER_ENABLED;
  process.env.BREAKER_ENABLED = "false";
  try {
    return await fn();
  } finally {
    if (before === undefined) delete process.env.BREAKER_ENABLED;
    else process.env.BREAKER_ENABLED = before;
  }
};

test("handler: a CD press already made (the gate refuses) stops the run at once - [E401], no portal step, nothing pressed", async () => {
  const calls = [];
  const body = handlerOptions({
    ...allSteps(calls),
    loadPlan: async () => (calls.push("loadPlan"), {}),
    gate: async (data, o) => (calls.push(`gate ${o.jobId}`), { action: "refuse", message: "United India - Collect Premium (CD) was already pressed ... check the policy" }),
    pay: async () => assert.fail("never paid"),
  });
  const { ctx } = ctxOf();
  await assert.rejects(body(ctx), (e) => {
    assert.equal(e.code, "E401");
    assert.equal(e.retryable, false);
    assert.equal(e.stage, "post-submission");
    return true;
  });
  assert.deepEqual(calls, ["gate tp_united india_A_1"], "nothing else ran");
});

test("handler: issued earlier with its number and PDF (the gate says done) = completed at once, the Payment step completed, nothing opened", async () => {
  const calls = [];
  const marks = [];
  const body = handlerOptions({
    ...allSteps(calls),
    loadPlan: async () => (calls.push("loadPlan"), {}),
    gate: async () => ({ action: "done", number: NUMBER }),
    markStage: async (data, stage, status, extra, opts) => (marks.push({ stage, status, extra, opts }), true),
    pay: async () => assert.fail("never paid"),
  });
  const { ctx, lines } = ctxOf();
  assert.deepEqual(await body(ctx), { success: true, stage: "completed", policyNumber: NUMBER, walletAlreadyIssued: true });
  assert.deepEqual(calls, []);
  assert.deepEqual(marks, [
    { stage: "payment", status: "completed", extra: { mode: "wallet", method: "CD", policyNumber: NUMBER }, opts: { jobId: "tp_united india_A_1", insurer: "United India" } },
    { stage: "policy", status: "completed", extra: { policyNumber: NUMBER }, opts: { jobId: "tp_united india_A_1", insurer: "United India" } },
  ]);
  assert.ok(lines.some((l) => /policy 2805003126P113789449 was issued from CD earlier and its PDF is stored - nothing is paid again, the run completes/.test(l)));
});

test("handler: a NEW proposal whose KYC is done goes on to the payment with the new proposal's number; its result is the run's", async () => {
  const calls = [];
  const paid = [];
  const body = handlerOptions({
    ...allSteps(calls),
    loadPlan: async () => ({}),
    gate: async () => ({ action: "go" }),
    quote: async () => ({ quotePdf: {} }),
    proposal: async () => ({ proposalNumber: "202612041375999", referenceDate: "04/12/2026" }),
    kyc: async () => ({ kycDone: true, doneBy: "saved", result: "Offline data saved successfully", stepSaved: true, said: [] }),
    pay: async (driver, data, how, o) => {
      paid.push({ how, jobId: o.jobId, downloadDir: o.downloadDir });
      return { success: true, stage: "completed", policyNumber: NUMBER };
    },
  });
  const { ctx } = ctxOf();
  const out = await withBreakerOff(() => body(ctx));
  assert.deepEqual(out, { success: true, stage: "completed", policyNumber: NUMBER });
  assert.deepEqual(paid, [{ how: { proposalNumber: "202612041375999" }, jobId: "tp_united india_A_1", downloadDir: "/dl" }]);
});

test("handler: a NEW proposal without the KYC (no Update Ckyc button / not done) is NOT paid - the stop as before", async () => {
  for (const kycResult of [null, { said: ["?"] }]) {
    const body = handlerOptions({
      ...allSteps([]),
      loadPlan: async () => ({}),
      gate: async () => ({ action: "go" }),
      quote: async () => ({ quotePdf: {} }),
      proposal: async () => ({ proposalNumber: "202612041375999" }),
      kyc: async () => kycResult,
      pay: async () => assert.fail("never paid without a done KYC"),
    });
    await withBreakerOff(async () => {
      await assert.rejects(body(ctxOf().ctx), (e) => {
        assert.ok(require("../automationStopper").isAutomationStop(e));
        if (typeof e.acknowledge === "function") e.acknowledge();
        return true;
      });
    });
  }
});

test("the real Policy Document download is asked to NEVER go back (backAfter false) - the default takeFile, not a stub", async () => {
  const quotePath = require.resolve("../multiCompany/tpCompany/unitedIndiaTP/unitedIndiaQuote");
  const payPath = require.resolve("../multiCompany/tpCompany/unitedIndiaTP/unitedIndiaPayment");
  const realQuote = require(quotePath);
  const seen = [];
  const savedQuote = require.cache[quotePath];
  const savedPay = require.cache[payPath];
  require.cache[quotePath] = {
    id: quotePath,
    filename: quotePath,
    loaded: true,
    exports: {
      ...realQuote,
      fileFromButton: async (_driver, step, o) => {
        seen.push({ label: step.label, kind: step.kind, backAfter: o.backAfter });
        const f = path.join(DIR, `policy_stub_${Date.now()}.pdf`);
        fs.writeFileSync(f, PDF);
        return { path: f };
      },
    },
  };
  delete require.cache[payPath];
  try {
    const fresh = require(payPath);
    const driver = page({ answer: issuesAfter(1000) });
    const dd = deps(driver);
    delete dd.d.takeFile;
    const out = await fresh.collectPremium(driver, DATA, { proposalNumber: PROPOSAL }, { log: () => {}, jobId: "j", downloadDir: DIR, deps: dd.d });
    assert.equal(out.policyNumber, NUMBER);
    assert.deepEqual(seen, [{ label: "Policy Document", kind: "policy", backAfter: false }]);
  } finally {
    require.cache[quotePath] = savedQuote;
    require.cache[payPath] = savedPay;
  }
});

test("the press: the wait for the portal after a REFUSED first click fails = nothing reached the page - note failed (not left 'pressed'), the Hold let go", async () => {
  const driver = page({ clickErrors: [refusedClick()] });
  const dd = deps(driver);
  let readies = 0;
  dd.d.ready = async () => {
    readies += 1;
    if (readies >= 2) throw Object.assign(new Error("[E302] United India - the portal's loader is still showing after 40 seconds"), { code: "E302" });
  };
  const { err } = await run(driver, DATA, dd);
  assert.equal(err.code, "E302");
  assert.equal(driver.st.presses, 0);
  assert.equal(dd.store.st.note.state, "failed");
  assert.match(dd.store.st.note.words, /^not pressed - /);
  assert.ok(driver.st.order.indexOf("hold free") > driver.st.order.indexOf("outcome failed"));
});

test("the press: the page's own click() failing in an UNKNOWN way may have run - PRESSED (not confirmed), never 'nothing paid'", async () => {
  const odd = Object.assign(new Error("javascript error: Cannot read properties of null"), { name: "JavascriptError" });
  const driver = page({ clickErrors: [refusedClick(), refusedClick()], scriptError: odd });
  const dd = deps(driver);
  const { err } = await run(driver, DATA, dd);
  assert.equal(err.code, "E401");
  assert.equal(dd.store.st.note.state, "unconfirmed");
  assert.equal(driver.st.scriptClicks, 1);
});

/* ---- gaps the deliberate breaks found (2026-12-04) ------------------------------------------------------------------ */

const holdStop = require("../lib/holdStop");
/** A real live Hold on the fake page, fired (the operator pressed Hold): the job's queue doc says holdRequested. */
async function firedHold(driver, jobId) {
  const doc = { _id: jobId, parts: [] };
  const q = { doc, async findOne(f) { return f.holdRequested && !doc.holdRequested ? null : doc; } };
  driver.execute = async () => null; // armLiveHold wraps it (a real WebDriver's commands all go through execute)
  const data = { ...DATA, _jobId: jobId };
  assert.equal(holdStop.armLiveHold(driver, data, { collection: q, log: () => {}, intervalMs: 5, env: {}, closeAfterMs: 1e6 }), true);
  return {
    data,
    fire: async () => {
      doc.holdRequested = { by: "op" };
      for (let i = 0; i < 100 && !holdStop.liveHoldStopOf(data); i++) await new Promise((r) => setTimeout(r, 5));
      assert.ok(holdStop.liveHoldStopOf(data), "the Hold fired");
    },
    off: () => holdStop.disarmLiveHold(data),
  };
}

test("Hold pressed BEFORE the note: nothing written, nothing pressed (the note is never even tried)", async () => {
  const driver = page({ answer: issuesAfter(1000) });
  const h = await firedHold(driver, "uiic-hold-before");
  try {
    await h.fire();
    const dd = deps(driver);
    const { err } = await run(driver, h.data, dd);
    assert.ok(holdStop.isHoldStop(err), String(err && err.message));
    assert.equal(dd.store.st.claims.length, 0, "no note");
    assert.equal(driver.st.realClicks + driver.st.scriptClicks, 0, "no click");
  } finally {
    h.off();
  }
});

test("Hold pressed WHILE the note is being written: the note says failed, the click is never tried", async () => {
  const driver = page({ answer: issuesAfter(1000) });
  const h = await firedHold(driver, "uiic-hold-during-note");
  try {
    const dd = deps(driver);
    const claim = dd.store.claim;
    dd.store.claim = async (m) => {
      const r = await claim(m);
      await h.fire();
      return r;
    };
    const { err } = await run(driver, h.data, dd);
    assert.ok(holdStop.isHoldStop(err), String(err && err.message));
    assert.equal(dd.store.st.claims.length, 1);
    assert.equal(dd.store.st.note.state, "failed");
    assert.match(dd.store.st.note.words, /before Collect Premium was pressed/);
    assert.equal(driver.st.realClicks + driver.st.scriptClicks, 0, "no click tried");
    assert.equal(driver.st.presses, 0);
  } finally {
    h.off();
  }
});

test("the press: the click itself meets a popup (ChromeDriver: unexpected alert open) = PRESSED with those words, never clicked again", async () => {
  const popup = Object.assign(new Error("unexpected alert open: {Alert text : Please confirm the GSTIN/UIN details}"), { name: "UnexpectedAlertOpenError", landed: true });
  const driver = page({ clickErrors: [popup], answer: issuesAfter(1500) });
  const dd = deps(driver);
  const { out, lines } = await run(driver, DATA, dd);
  assert.equal(out.policyNumber, NUMBER);
  assert.equal(driver.st.realClicks, 1);
  assert.equal(driver.st.scriptClicks, 0);
  assert.equal(driver.st.presses, 1);
  assert.ok(lines.some((l) => /answered with "Please confirm the GSTIN\/UIN details"/.test(l)));
});

test("the wait: the page-load limit is the time LEFT (60 s, then less and less), never a fixed one; set back after", async () => {
  const driver = page({ answer: () => {} });
  const dd = deps(driver);
  const { err } = await run(driver, DATA, dd);
  assert.equal(err.code, "E401");
  const l = driver.st.limits;
  assert.equal(l[0], 60000, "the whole wait first");
  assert.equal(l[l.length - 1], 300000, "the job's own limit back at the end");
  const during = l.slice(1, -1);
  assert.ok(during.length > 10, "kept to the time left on every look");
  assert.ok(during.every((v, i) => i === 0 || v <= during[i - 1]), "only ever shorter");
  assert.ok(during.some((v) => v < 30000) && during.every((v) => v <= 60000));
});

test("popups: success words win over refusal words (a success that mentions a low balance is still a success)", () => {
  assert.equal(pay.popupKind("Premium collected successfully. Your CD balance is low now"), "success");
  assert.equal(pay.popupKind("Policy issued successfully - invalid email ignored"), "success");
  assert.equal(pay.popupKind("Insufficient CD balance"), "refusal");
});

test("popups: at most 2 questions are answered OK after the press - a 3rd is closed, not answered", async () => {
  const driver = page({
    answer: (st) => {
      if (!st.alert && st.accepted.length + st.dismissed.length < 3) st.alert = "Are you sure you want to collect the premium?";
    },
  });
  const dd = deps(driver);
  const { err } = await run(driver, DATA, dd);
  assert.equal(err.code, "E401");
  assert.equal(driver.st.accepted.length, 2);
  assert.equal(driver.st.dismissed.length, 1);
  assert.equal(dd.store.st.note.state, "unconfirmed");
  assert.equal(driver.st.presses, 1);
});

test("the wait: an error line already on the page BEFORE it changes is not United India's answer - the number that comes is", async () => {
  const driver = page({ answer: issuesAfter(3000) });
  driver.st.errors = ["(0)null"]; // left on the proposal page from before
  const dd = deps(driver);
  const { out } = await run(driver, DATA, dd);
  assert.equal(out.policyNumber, NUMBER);
  assert.equal(dd.store.st.note.state, "issued");
});
