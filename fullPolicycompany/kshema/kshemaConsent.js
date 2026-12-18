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

module.exports = { SEND_LINK_XPATH, consentTextInPage, readConsent, sentAtOf, requestHold, passCustomerConsent };
