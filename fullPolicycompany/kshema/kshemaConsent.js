/**
 * KSHEMA — the "Customer Consent" page between the KYC and the payment (new on the portal, December 2026).
 *
 * The page shows "Customer Consent Status" (Consent Mode / Date / Status) and a "Send Consent Link" button. The link goes to
 * the CUSTOMER's own mobile, the customer confirms it there with an OTP, and only then does KSHEMA go on to the payment.
 * That can take minutes or days and the OTP is the customer's to give, so the run never waits for it and never asks for it:
 *
 *   1st run   presses Send Consent Link ONCE, notes it on the payment step and puts the policy ON HOLD. The window closes.
 *   Release   logs in again, opens the saved proposal page (kshemaStages.openSavedProposal) and reads the status. Still
 *             "Pending" -> on hold again, the link is NOT sent a second time. Confirmed -> on to the payment.
 *
 * Nothing that costs money happens before the Make Payment button is really there: the Brisk certificate used to be bought
 * right after the KYC, which would now buy it for a policy the customer has not agreed to yet.
 *
 * Seen so far is a photo of the page with the status "Pending" (the owner, 2026-12-16). What it says once the customer has
 * confirmed is not known, so no such word is relied on: the Make Payment button decides.
 *
 * When the link was sent is kept on the policy's payment step (consentLinkSentAt). A new proposal sets that step back to
 * pending without it (relianceStagesCore cascade), so a new quote sends its own link.
 *
 * Shared by the full-company flow and the TP copy. Operator sentences carry no colon.
 */
const { By } = require("selenium-webdriver");
const { log, warn } = require("./kshemaLog");
const { stopper } = require("../../automationStopper");
const holdStop = require("../../lib/holdStop");
const { isHoldRequestEnabled } = require("../../lib/holdRequest");
const core = require("../../lib/relianceStagesCore");
const stages = require("../reliance/relianceStages");

const WAIT_MS = 60000; // KSHEMA finishing the KYC and drawing the consent page or Make Payment
const ANSWER_MS = 10000; // the portal's answer to Send Consent Link
const POLL_MS = 1000;

const SEND_LINK_XPATH =
  '//button[contains(translate(normalize-space(.), "ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz"), "send consent link")]';

const plain = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").replace(/\s*:\s*/g, " - ").trim();

/** In the page: the visible text of the consent card (its title up to its "Note"), or null when the page has none. */
function consentTextInPage() {
  var text = String((document.body && document.body.innerText) || "");
  var from = text.search(/customer consent status/i);
  if (from < 0) return null;
  return text.slice(from, from + 600).split(/\bnote\s*:/i)[0];
}

/** The consent page as it shows now: null when it is not the consent page. Never throws. */
async function readConsent(driver) {
  try {
    const text = await driver.executeScript(consentTextInPage);
    if (typeof text !== "string" || !text.trim()) return null;
    return { pending: /\bpending\b/i.test(text), text: plain(text).slice(0, 200) };
  } catch (e) {
    return null;
  }
}

async function firstShown(driver, xpath) {
  for (const el of await driver.findElements(By.xpath(xpath)).catch(() => [])) {
    try {
      if (await el.isDisplayed()) return el;
    } catch (e) {}
  }
  return null;
}

/** An open dialog's text, or "". */
async function dialogText(driver) {
  for (const el of await driver.findElements(By.css("mat-dialog-container")).catch(() => [])) {
    try {
      if (await el.isDisplayed()) return plain(await el.getText());
    } catch (e) {}
  }
  return "";
}

/** When this proposal's link was sent, or null. A failed read throws: guessing "not sent" would message the customer again. */
async function sentAtOf(data, { MongoClient } = {}) {
  const policyId = stages.policyIdOf(data);
  if (!policyId) return null;
  const policy = await stages.withPolicies(MongoClient, (c) =>
    c.findOne({ _id: policyId }, { projection: { relianceStages: 1 } })
  );
  return core.stagesFor(policy, stages.stageKeyFor(data)).payment.consentLinkSentAt || null;
}

/** Press Send Consent Link once and read KSHEMA's answer. @returns {Promise<{ok:boolean, said?:string, error?:string}>} */
async function pressSendLink(driver, { now, sleep, readToast, click }) {
  const button = await firstShown(driver, SEND_LINK_XPATH);
  if (!button || !(await button.isEnabled().catch(() => false))) {
    return {
      ok: false,
      error:
        "KSHEMA needs the customer's consent before the payment, but its Send Consent Link button " +
        `${button ? "cannot be pressed" : "is not on the page"}. Open the proposal page in KSHEMA and check what it asks for`,
    };
  }
  await driver.executeScript("arguments[0].scrollIntoView({block:'center'});", button);
  await click(driver, button, "Send Consent Link");
  const started = now();
  let box = "";
  while (now() - started < ANSWER_MS) {
    const toast = await readToast(driver).catch(() => null);
    if (toast && toast.text) {
      return toast.isError
        ? { ok: false, error: `KSHEMA did not send the consent link and said "${plain(toast.text)}"` }
        : { ok: true, said: plain(toast.text) };
    }
    box = await dialogText(driver);
    if (/\b(sent|success(fully)?)\b/i.test(box) && !/\b(not|fail(ed)?|unable)\b/i.test(box)) return { ok: true, said: box };
    await sleep(POLL_MS / 2);
  }
  if (box) {
    return {
      ok: false,
      pressed: true, // pressed once, KSHEMA's answer is unknown: never pressed again by a later run
      error:
        `After Send Consent Link KSHEMA opened a box the automation does not know ("${box.slice(0, 150)}"). ` +
        "Send the link from the proposal page in KSHEMA by hand",
    };
  }
  return { ok: true, said: "" };
}

/** Ask for the job to go on hold when this run ends. False = it cannot be held (no parts job, hold switched off). */
async function requestHold(data, note, { collection, env = process.env } = {}) {
  if (!isHoldRequestEnabled(env) || !data || !data._jobId || !collection) return false;
  try {
    const { ObjectId } = require("mongodb");
    const id = data._jobId;
    const res = await collection.updateOne(
      { _id: typeof id === "string" && ObjectId.isValid(id) ? new ObjectId(id) : id, status: "processing", parts: { $exists: true } },
      { $set: { holdRequested: { at: new Date(), by: null, reason: "customer consent", note } } }
    );
    return res.matchedCount === 1;
  } catch (e) {
    warn(`   ⚠️ Could not put the policy on hold - ${plain(e && e.message)}`);
    return false;
  }
}

/**
 * Between the KYC and the payment.
 *   { ok: true }                 Make Payment is showing and no consent is pending - go on (Brisk, then the payment)
 *   throws the hold-stop         the customer has still to confirm - the policy goes on hold, Release continues
 *   { ok: false, error }         anything else. The caller must not buy or press anything.
 */
async function passCustomerConsent(driver, data, deps = {}) {
  const { capture = null, jobId = "", MongoClient } = deps;
  const now = deps.now || Date.now;
  const sleep = deps.sleep || ((ms) => driver.sleep(ms));
  const loaderVisible = deps.loaderVisible || (() => require("./kshemaAfterFinalize").isLoaderVisible(driver));
  const readToast = deps.readToast || require("./kshemaToast").readToast;
  const click = deps.click || require("./kshemaFields").clickElement;
  const markStage = deps.markStage || require("./kshemaStages").markStage;
  const paymentShown = () =>
    require("./kshemaStages").shownButton(driver, require("./kshemaStages").MAKE_PAYMENT_XPATH, { mustBeEnabled: true });
  // `sentNow`: the link was pressed in THIS run and the outcome is unclear - it counts as sent, so no run ever presses twice.
  // Otherwise the time an earlier run sent it is carried along, because the failure record replaces the whole payment step
  // (kshemaStages.paymentStageOf) and the next run must still know the customer has the link.
  const fail = async (error, sentNow = null) => {
    if (capture) await capture("kshema_consent_stopped", "consent_stopped").catch(() => {});
    let sent = sentNow;
    if (!sent) {
      try {
        sent = await sentAtOf(data, { MongoClient });
      } catch (e) {
        sent = null;
      }
    }
    return { ok: false, error, ...(sent ? { consentLinkSentAt: sent } : {}) };
  };

  const started = now();
  let consent = null;
  for (;;) {
    if (!(await loaderVisible())) {
      consent = await readConsent(driver);
      if (consent && consent.pending) break;
      if (await paymentShown()) {
        if (consent) log("✅ The customer's consent is given - going on to the payment.");
        return { ok: true };
      }
    }
    holdStop.throwIfHeld(driver);
    if (now() - started >= WAIT_MS) {
      return fail(
        consent
          ? `KSHEMA's Customer Consent page is not pending any more but Make Payment is not there. The page says "${consent.text}". Open the proposal page in KSHEMA and check it`
          : "After the KYC, KSHEMA showed neither the Customer Consent page nor Make Payment. Check the proposal page in KSHEMA before running this policy again"
      );
    }
    await sleep(POLL_MS);
  }

  log("✋ KSHEMA is waiting for the customer's consent.");
  let sentAt;
  try {
    sentAt = await sentAtOf(data, { MongoClient });
  } catch (e) {
    return fail("KSHEMA needs the customer's consent, but whether the link was already sent could not be read. Nothing was sent. Run the policy again");
  }
  let said = "";
  // "Send the link again" from the policy list (data._consentResend, set for this ONE run by the queue): pressed once more even
  // though an earlier run sent it. Only here, while the page really says Pending - a consent already given never gets here.
  const resend = !!sentAt && data._consentResend === true;
  const again = !!sentAt && !resend;
  if (again) {
    log("   ⏭️  The consent link was sent by an earlier run - it is not sent again.");
  } else {
    if (resend) log("   🔁 Sending the consent link again, as asked from the policy list.");
    const sent = await pressSendLink(driver, { now, sleep, readToast, click });
    holdStop.throwIfHeld(driver);
    if (!sent.ok) return fail(sent.error, sent.pressed ? new Date() : null);
    sentAt = new Date();
    said = sent.said;
    log(`   📨 Send Consent Link pressed${said ? ` - KSHEMA said "${said}"` : " (KSHEMA showed no message)"}`);
  }
  const note = resend
    ? "Customer consent link sent again. Click Release after the customer confirms it with the OTP"
    : again
    ? "Customer consent is still pending at KSHEMA. The link was sent earlier and was not sent again. Click Release after the customer confirms it with the OTP"
    : "Customer consent link sent to the customer's mobile. Click Release after the customer confirms it with the OTP";
  await markStage(data, "payment", "pending", { note, consentLinkSentAt: sentAt, ...(said ? { consentAnswer: said } : {}) }, { jobId, MongoClient });
  if (capture) await capture("kshema_consent_pending", "consent_pending").catch(() => {});

  holdStop.disarmLiveHold(data); // this run ends here by itself: the request below is not an operator's Hold
  const held = await requestHold(data, note, { collection: deps.collection !== undefined ? deps.collection : holdStop.defaultCollection(), env: deps.env });
  if (held) stopper(note, { stage: holdStop.HOLD_STOP_STAGE, where: "at the customer consent" });
  // Not holdable: an ordinary stop. Returning to the queue as "held" without a hold would start it again at once, for ever.
  return { ok: false, waitingForConsent: true, consentLinkSentAt: sentAt, error: note.replace("Click Release", "Run the policy again") };
}

/* ------------------------------------------------------------------ consent refused at Make Payment (2026-12-24) */

/**
 * KSHEMA sometimes shows Make Payment although the customer's consent is not finished (no consent card pending), and only
 * when Make Payment is pressed says so in a toast ("complete the customer consent first" - the owner, 2026-12-24,
 * OP068756463282). The payment page then never opens, and the run used to fail with "no CD Balance option". That is
 * WAITING for the customer, not an error.
 *
 * Right after Make Payment: KSHEMA's payment page opening -> null (go on as before). A toast that speaks of the consent ->
 * its words. Nothing else -> null at the end of the wait (the old checks decide as before). Only READS. Never throws.
 */
const CONSENT_TOAST_MS = 8000;
const isConsentWords = (text) => /consent/i.test(String(text || ""));
/** The toast's words without its own button ("Please complete customer consent stage Close" -> "... stage"). */
const toastWords = (text) => plain(text).replace(/\s*\b(close|ok|dismiss)\s*$/i, "").trim();

/**
 * In the page: the text of a SHOWN toast / alert that speaks of the consent, or "". Toast-like boxes only (Material snack bar,
 * role alert / status, toastr, sonner, notistack) - never the page's own "Customer Consent Status" card.
 */
function consentToastInPage() {
  var sel = [
    "mat-snack-bar-container", "simple-snack-bar", ".mat-mdc-snack-bar-container", "[role=alert]", "[role=status]",
    ".toast", ".toast-message", ".ngx-toastr", "[data-sonner-toast]", ".Toastify__toast", ".notistack-SnackbarContainer *",
  ];
  for (var i = 0; i < sel.length; i++) {
    var els;
    try {
      els = document.querySelectorAll(sel[i]);
    } catch (e) {
      continue;
    }
    for (var j = 0; j < els.length; j++) {
      var el = els[j];
      var r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
      if (!r || r.width === 0 || r.height === 0) continue;
      var text = String(el.innerText || el.textContent || "").trim();
      if (text && text.length < 400 && /consent/i.test(text) && !/customer consent status/i.test(text)) return text;
    }
  }
  return "";
}

async function consentRefusalAfterMakePayment(driver, deps = {}) {
  const now = deps.now || Date.now;
  const sleep = deps.sleep || ((ms) => driver.sleep(ms));
  const readToast = deps.readToast || require("./kshemaToast").readToast;
  const readAlert = deps.readAlert || (() => driver.executeScript(consentToastInPage));
  const pageOpened = deps.paymentPageLoaded || (() => require("./kshemaSettle").paymentPageLoaded(driver));
  const waitMs = deps.waitMs || CONSENT_TOAST_MS;
  const urlNow = deps.currentUrl || (() => (typeof driver.getCurrentUrl === "function" ? driver.getCurrentUrl() : ""));
  let startUrl = "";
  try {
    startUrl = String((await urlNow()) || "");
  } catch (e) {
    startUrl = "";
  }
  const started = now();
  for (;;) {
    try {
      if (await pageOpened()) return null;
    } catch (e) {
      /* not readable now: look again */
    }
    // The browser left the proposal page (the payment opened somewhere): no refusal to look for.
    try {
      const here = String((await urlNow()) || "");
      if (startUrl && here && here !== startUrl) return null;
    } catch (e) {
      /* look again */
    }
    try {
      const toast = await readToast(driver);
      if (toast && isConsentWords(toast.text)) return toastWords(toast.text);
    } catch (e) {
      /* nothing readable: the other reading below */
    }
    try {
      const text = await readAlert();
      if (typeof text === "string" && isConsentWords(text)) return toastWords(text);
    } catch (e) {
      /* nothing readable */
    }
    if (now() - started >= waitMs) return null;
    await sleep(250);
  }
}

/**
 * The run reached Make Payment but KSHEMA said the consent is not finished: parked exactly like a pending consent (the
 * payment step pending with the note, the policy on hold, no failure) - Release / Run again goes on once the customer has
 * confirmed. The link is never sent from here: the consent card does not show Pending, so there is nothing to press;
 * "send the link again" from the policy list or KSHEMA itself does that.
 * Returns { ok:false, waitingForConsent:true, error } (or ends the run with the hold-stop, as passCustomerConsent does).
 */
async function consentNotDoneAtPayment(driver, data, deps = {}) {
  const { capture = null, jobId = "", MongoClient, said = "" } = deps;
  const markStage = deps.markStage || require("./kshemaStages").markStage;
  let sentAt = deps.sentAt || null;
  if (!sentAt) {
    try {
      sentAt = await sentAtOf(data, { MongoClient });
    } catch (e) {
      sentAt = null;
    }
  }
  const words = said ? ` KSHEMA says "${plain(said)}".` : "";
  const note =
    `KSHEMA did not open the payment because the customer's consent is not finished yet.${words} Nothing was paid. ` +
    `Click Release after the customer confirms the consent with the OTP`;
  log(`✋ ${note}`);
  await markStage(
    data,
    "payment",
    "pending",
    { note, ...(sentAt ? { consentLinkSentAt: sentAt } : {}), ...(said ? { consentAnswer: plain(said) } : {}) },
    { jobId, MongoClient }
  );
  if (capture) await capture("kshema_consent_pending", "consent_pending").catch(() => {});
  holdStop.disarmLiveHold(data); // this run ends here by itself: the request below is not an operator's Hold
  const held = await requestHold(data, note, { collection: deps.collection !== undefined ? deps.collection : holdStop.defaultCollection(), env: deps.env });
  if (held) stopper(note, { stage: holdStop.HOLD_STOP_STAGE, where: "at the customer consent (Make Payment)" });
  return { ok: false, waitingForConsent: true, ...(sentAt ? { consentLinkSentAt: sentAt } : {}), error: note.replace("Click Release", "Run the policy again") };
}

/**
 * After KSHEMA refused Make Payment for the consent (owner, 2026-12-24): KSHEMA's own site bug hides the consent stage, and
 * opening the SAME proposal page again brings the Customer Consent card (with Send Consent Link) back. So ONE try:
 *   reopen the page -> the ordinary consent step (passCustomerConsent): Pending -> the link is sent once (or again only when
 *   "Send again" was asked from the list) and the policy waits - the hold-stop ends the run there, as always.
 *   Anything else (the card still not there, Make Payment again, an unclear page) -> no second try: parked as waiting for
 *   the customer's consent (consentNotDoneAtPayment). Nothing is paid on any road.
 */
async function retryConsentAfterRefusal(driver, data, deps = {}) {
  const said = deps.said || "";
  const open = deps.open || ((url) => driver.get(url));
  const passConsent = deps.passConsent || passCustomerConsent;
  const park = deps.park || consentNotDoneAtPayment;
  let url = deps.reopenUrl || "";
  if (!url) {
    try {
      url = (await driver.getCurrentUrl()) || "";
    } catch (e) {
      url = "";
    }
  }
  let again = null;
  if (url) {
    log("   🔁 Opening the proposal page once more - KSHEMA shows the consent stage again after a reload.");
    try {
      await open(url);
      again = await passConsent(driver, data, deps);
    } catch (e) {
      if (holdStop.isHoldStop(e)) throw e; // the consent step parked the policy itself - the run ends here
      warn(`   ⚠️ Could not read the proposal page again - ${plain(e && e.message)}`);
      again = null;
    }
  }
  if (again && again.waitingForConsent === true) return again;
  // No second try. A link pressed just now with an unclear answer still counts as sent.
  return park(driver, data, { ...deps, said, sentAt: (again && again.consentLinkSentAt) || null });
}

module.exports = {
  SEND_LINK_XPATH,
  consentTextInPage,
  readConsent,
  sentAtOf,
  requestHold,
  passCustomerConsent,
  CONSENT_TOAST_MS,
  isConsentWords,
  consentRefusalAfterMakePayment,
  consentNotDoneAtPayment,
  retryConsentAfterRefusal,
  toastWords,
};
