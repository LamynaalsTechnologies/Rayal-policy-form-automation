/**
 * United India payment (the owner, 2026-12-04) - on the proposal page, after the KYC is done, the CKYC window closed:
 *
 *   Payment Mode     <select name="payBankMode" id="payBankMode" onchange="setvisibility3();">
 *                      <option value="CD">CD</option>  <option value="EP">PAYMENT GATEWAY</option>
 *                    -> a WALLET policy = "CD" (United India takes the premium from the CD account - MONEY MOVES),
 *                       a LINK policy   = "PAYMENT GATEWAY" (the payment page for the customer).
 *   Collect Premium  <img src=".../Ashok_Leyland/CollectPremium.JPG" onclick="fnSubmit('collectpremium');hideButton()" id="collct">
 *                    -> CD: the amount is debited and the SAME page comes back; scrolled down, the Policy Number box
 *                         <input type="text" name="policyNumber" value="2805003126P113789449" readonly> holds the number.
 *                    -> PAYMENT GATEWAY: the page goes to United India's payment page
 *                         https://www.uiic.in/GCWebPortal/gcDealerMisc/MakePayment.do?method=payment&prm=...
 *                         = saved as the policy's payment link and shown to the user (the View page's Make Payment Page).
 *   Policy Document  <img src=".../Ashok_Leyland/policy_Document.png">  -> the policy PDF, saved as "<policy number>.pdf".
 *   An option missing from Payment Mode: the list is shown OPEN on the page (a native dropdown is never in a screenshot) and
 *   the run stops - the screenshot shows what the login offers ("so the user understands").
 *
 * IT REALLY PAYS (CD), so it follows the KSHEMA / Reliance wallet rules (../../../fullPolicycompany/kshema/kshemaWalletIssue.js):
 *   - a GATE at the start of every run (paymentGate): a CD press already made for this part (note walletPayment_tp in state
 *     submit-pressed / unconfirmed, or issued without its PDF) is never made again - the run is refused; issued with the
 *     number and PDF stored = the part is completed at once.
 *   - before the press: the Policy Number box must be EMPTY (a number there = the policy is already issued -> nothing is
 *     pressed, the number and PDF are taken), the right option chosen and read back, the button shown, the portal idle.
 *   - the note FIRST (a guarded write: refused when a pressed / issued / unconfirmed note is there). Not saved = not pressed.
 *   - Collect Premium pressed ONCE: a real click; a script click ONLY when the real one was refused before it happened
 *     (covered / not interactable / stale); any other click error = pressed, never again. NEVER a refresh (an automated
 *     refresh sends the form again = a second debit) and NEVER a second press. The page-load limit is the whole wait while
 *     United India answers (a shorter one makes ChromeDriver CANCEL its answer - the 2026-11-13 lesson).
 *   - a Hold pressed from the note on waits until United India's answer is written on the note (holdBackForPayment).
 *   - the answer, at most 60 s, read every 250 ms and said every 5 s: a popup FIRST (any other command would close it with
 *     Cancel): a question (GSTIN / sure / confirm / proceed ...) -> OK (the owner's choice); anything else is kept as United
 *     India's words. Then:
 *       issued      the Policy Number box holds a real number -> note issued, number saved (online policy + Policy List,
 *                   first writer wins), Payment step completed, then the PDF;
 *       refused     United India refused in a popup (insufficient / error / not allowed ...) and the page never started to
 *                   leave -> nothing was sent: note failed (a re-run may pay), [E306] not retried;
 *       unconfirmed anything else (no number in 60 s, the page left without one, two numbers, "Error In Data Entry" after
 *                   the press) -> note unconfirmed, [E401] never retried, the policy blocked until checked at United India.
 *   - the PDF never goes BACK to the page Collect Premium made (going back to a submitted page can send it again).
 *
 * Messages carry no colon outside quotes (beautifyError keeps only what follows the last one). No .env switch.
 */
const fs = require("fs");
const { By } = require("selenium-webdriver");
const { MultiCompanyError } = require("../../common/errors");
const { waitForLoader, isLoaderVisible } = require("../../common/loader");
const { throwIfHeld, holdBackForPayment } = require("../../../lib/holdStop");
const { isAutomationStop } = require("../../../automationStopper");
const { readSelectInPage, findOptionIndex } = require("../../../lib/realSelect");
const issue = require("../../../fullPolicycompany/reliance/relianceWalletIssue");
const { isWalletPayment } = require("../../../fullPolicycompany/reliance/relianceWalletHold");
const { selectAndConfirm, waitForShown, showOnScreen, waitPortalReady, notVisible, popupOr, alertTextOf, VIDEO_PAUSE_MS } = require("./unitedIndiaSteps");
const nav = require("./unitedIndiaNavigate");
const { scrollToEndInPage } = require("./unitedIndiaCompute");
const { fileFromButton } = require("./unitedIndiaQuote");

const COMPANY = "united india";
const INSURER = "United India";
const STAGE = "united-india-payment";
const { STATES } = issue;

const PAY_MODE = { label: "Payment Mode", selectId: "payBankMode" };
/** The policy's payment method -> United India's Payment Mode option (text, value) and the note's words. */
const MODES = {
  wallet: { option: "CD", value: "CD", method: "CD", words: "CD (the wallet)" },
  link: { option: "PAYMENT GATEWAY", value: "EP", method: "Payment Gateway", words: "PAYMENT GATEWAY (the payment link)" },
};
const COLLECT = {
  label: "Collect Premium",
  target: ["img#collct", "img[src*='CollectPremium.JPG']", By.xpath("//img[contains(@onclick,\"'collectpremium'\")]")],
};
const POLICY_DOCUMENT = {
  label: "Policy Document",
  target: ["img[src*='policy_Document.png']", "img[src*='policy_Document']", By.xpath("//img[contains(@src,'policy_Document')]")],
};
/** United India's payment page (the owner's link, 2026-12-04). */
const MAKE_PAYMENT = /\/MakePayment\.do(?:[?#]|$)/i;
/**
 * The page PAYMENT GATEWAY really opened on the first live run (2026-12-07, title "UIIC - Payment Gateway"):
 * gcDealerMisc/PaymentGatewayIntermediary.do?param=strbtn&paymode=EP&s=... - it never went on to MakePayment.do by itself (20 s).
 * Once loaded: a MakePayment.do link inside it is the link (the owner's 12-04 form), else this page's own address (the owner:
 * "copy the link and save").
 */
const GATEWAY_PAGE = /\/PaymentGatewayIntermediary\.do(?:[?#]|$)/i;

/** In the page: the first MakePayment.do?... link anywhere in it (links, forms, boxes, onclick, frames, the text), absolute. */
function makePaymentLinkInPage() {
  var RX = /((?:https?:\/\/[^\s'"<>()]+?)?[\w\-.\/]*MakePayment\.do\?[^\s'"<>()]+)/i;
  function abs(u) {
    try {
      return new URL(u, location.href).href;
    } catch (e) {
      return null;
    }
  }
  var els = document.querySelectorAll("a[href], form[action], input, textarea, [onclick], iframe[src]");
  for (var i = 0; i < els.length; i++) {
    var el = els[i];
    var bits = [el.getAttribute("href"), el.getAttribute("action"), el.value, el.getAttribute("onclick"), el.getAttribute("src")];
    for (var j = 0; j < bits.length; j++) {
      var m = bits[j] ? String(bits[j]).match(RX) : null;
      if (m) {
        var u = abs(m[1]);
        if (u) return u;
      }
    }
  }
  var text = document.body ? document.body.innerText || document.body.textContent || "" : "";
  var m2 = text.match(RX);
  return m2 ? abs(m2[1]) : null;
}

const TIMING = {
  walletMs: 60000, // CD: the policy number within 60 s, else "not confirmed" (the plan the owner OK'd)
  linkMs: 20000, // PAYMENT GATEWAY: the payment page within 20 s
  refusalGraceMs: 5000, // a refusal popup and the page still not leaving this long = nothing was sent
  pollMs: 250,
  lineMs: 5000,
  findMs: 10000,
};
/** At most this many questions are answered OK after the press (the GSTIN / UIN one, a "sure?"); more = not normal. */
const MAX_QUESTIONS = 2;

/**
 * A popup that CLEARLY refuses before anything is sent (the balance, a box to fill, not allowed) - only these, with the page
 * never leaving, count as "nothing was paid" (a re-run may press again). A vaguer one ("error", "failed", "unable") may come
 * AFTER the money moved, so it never counts as nothing paid: the run ends "not confirmed" instead.
 */
const REFUSAL_WORDS = /insufficient|not\s+sufficient|low\s+balance|no\s+balance|balance\s+(?:is\s+)?(?:low|not)|please\s+(?:select|enter|choose)|is\s+mandatory|is\s+required|not\s+allowed|invalid/i;
const SUCCESS_WORDS = /success|collected|paid|issued|generated|completed/i;
const QUESTION_WORDS = /GSTIN|\bUIN\b|sure|confirm|proceed|continue|collect|want\s+to/i;

const norm = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim();
/** The job's hasFinancier (true / "true", read like KSHEMA's): the policy has a financier. */
const hasFinancier = (data = {}) => data.hasFinancier === true || String(data.hasFinancier).toLowerCase() === "true";
const noColon = (s) => norm(s).replace(/\s*:\s*/g, " - ");
const secs = (ms) => `${Math.round(ms / 1000)} s`;

/* -------------------------------------------------------------------------------------------------------------------- */
/* Pure helpers                                                                                                          */
/* -------------------------------------------------------------------------------------------------------------------- */

/** "wallet" (CD) or "link" (PAYMENT GATEWAY): "link" is the only link method; blank = the backend's default, wallet. */
const paymentModeOf = (data = {}) => (isWalletPayment(data.Paymentmethod) ? "wallet" : "link");

/** What a popup after Collect Premium is: refusal | success | question | other. */
function popupKind(text) {
  const t = norm(text);
  if (REFUSAL_WORDS.test(t) && !SUCCESS_WORDS.test(t)) return "refusal";
  if (SUCCESS_WORDS.test(t)) return "success";
  if (QUESTION_WORDS.test(t)) return "question";
  return "other";
}

/**
 * The Policy Number boxes' values -> { number } (exactly one real policy number), { conflict: [...] } (two different ones),
 * or { number: "", seen: [...] } (none real yet).
 */
function policyNumberOf(boxes, proposalNumber = "") {
  const values = [...new Set((boxes || []).map((b) => issue.normalisePolicyNumber(b && b.value)).filter(Boolean))];
  const real = values.filter((n) => issue.isPlausiblePolicyNumber(n, proposalNumber));
  if (real.length > 1) return { number: "", conflict: real };
  if (real.length === 1) return { number: real[0] };
  return { number: "", seen: values };
}

const hostOf = (url) => {
  try {
    return new URL(String(url)).host.toLowerCase();
  } catch (e) {
    return "";
  }
};

const isPdfFile = (filePath, fsImpl = fs) => {
  try {
    const fd = fsImpl.openSync(filePath, "r");
    try {
      const head = Buffer.alloc(4);
      fsImpl.readSync(fd, head, 0, 4, 0);
      return head.toString("latin1") === "%PDF";
    } finally {
      fsImpl.closeSync(fd);
    }
  } catch (e) {
    return false;
  }
};

/* -------------------------------------------------------------------------------------------------------------------- */
/* In the page                                                                                                           */
/* -------------------------------------------------------------------------------------------------------------------- */

/** Every Policy Number box: its value and whether it is shown. */
function readPolicyNumbersInPage() {
  var out = [];
  var boxes = document.querySelectorAll("input[name='policyNumber']");
  for (var i = 0; i < boxes.length; i++) {
    var b = boxes[i];
    out.push({ value: String(b.value == null ? "" : b.value).replace(/\s+/g, " ").trim(), shown: b.getClientRects().length > 0 });
  }
  return out;
}

/**
 * The Payment Mode list drawn OPEN on the page (all its options in view, a red frame) for the screenshot - a native dropdown's
 * open list is drawn by the system and never appears in a screenshot. Returns the options' texts.
 */
function showListOpenInPage(id) {
  var s = document.getElementById(id);
  if (!s || !s.options) return null;
  var texts = [];
  for (var i = 0; i < s.options.length; i++) texts.push(String(s.options[i].text || "").replace(/\s+/g, " ").trim());
  s.setAttribute("size", String(Math.max(2, s.options.length)));
  s.style.setProperty("height", "auto", "important");
  s.style.setProperty("overflow", "visible", "important");
  s.style.setProperty("outline", "3px solid #d32f2f", "important");
  return texts;
}

/* -------------------------------------------------------------------------------------------------------------------- */
/* Messages                                                                                                              */
/* -------------------------------------------------------------------------------------------------------------------- */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "04 Dec 2026 15.44" - India time, no colon. */
function whenText(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const ist = new Date(d.getTime() + 330 * 60000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(ist.getUTCDate())} ${MONTHS[ist.getUTCMonth()]} ${ist.getUTCFullYear()} ${pad(ist.getUTCHours())}.${pad(ist.getUTCMinutes())}`;
}

/** Why a run is refused at the start: a CD payment was already pressed (or issued without its PDF) for this part. */
function gateMessage(marker = {}, field = "walletPayment_tp") {
  const when = marker.at && whenText(marker.at) ? ` on ${whenText(marker.at)}` : "";
  const proposal = marker.proposalNumber ? ` for proposal ${noColon(marker.proposalNumber)}` : "";
  if (marker.state === STATES.ISSUED) {
    const number = marker.policyNumber ? `policy ${noColon(marker.policyNumber)}` : "the policy";
    return noColon(
      `United India - ${number} was already issued from CD${proposal}${when}, but its PDF was not stored. Nothing is paid again, so this run was not started. ` +
        `Download the policy PDF from United India and upload it on the policy by hand`
    );
  }
  const outcome = marker.state === STATES.UNCONFIRMED ? "and United India's answer was never confirmed" : "and its result was never recorded";
  return noColon(
    `United India - Collect Premium (CD) was already pressed${proposal}${when} ${outcome}. The money may have been taken, so this run was not started and ` +
      `nothing is pressed again. Check the policy at United India, then clear the ${field} note on the online policy before running it again`
  );
}

const nothingPaid = (what, extra = {}) =>
  new MultiCompanyError("E306", `United India - ${noColon(what)}. Nothing was paid.`, { company: COMPANY, stage: STAGE, retryable: false, ...extra });
const maybePaid = (what) =>
  new MultiCompanyError(
    "E401",
    `United India - ${noColon(what)}. The money may have been taken - check the policy at United India. It is marked so that it is not run again by itself.`,
    { company: COMPANY, stage: "post-submission", retryable: false }
  );

/* -------------------------------------------------------------------------------------------------------------------- */
/* The gate (start of the run)                                                                                           */
/* -------------------------------------------------------------------------------------------------------------------- */

const policyIdOf = (data) => require("../../../fullPolicycompany/reliance/relianceStages").policyIdOf(data);

/**
 * What a CD note already on this part means for this run - read before anything is done at United India. Never throws (a note
 * that cannot be read lets the run go on: the guarded write right before the press decides).
 *   go      nothing blocks
 *   done    issued with its number and PDF stored -> the part is completed, nothing opened
 *   refuse  pressed / unconfirmed, or issued without its PDF -> the run is not started
 * @returns {Promise<{ action: "go" } | { action: "done", number, marker } | { action: "refuse", message, marker }>}
 */
async function paymentGate(data = {}, { jobId = "", MongoClient, check = issue.checkSubmitGate } = {}) {
  const id = policyIdOf(data);
  if (!id) return { action: "go" };
  const gate = await check({ ...data, _id: id }, jobId, { MongoClient });
  if (!gate || !gate.blocked) return { action: "go" };
  const marker = gate.marker || {};
  const field = issue.markerFieldFor(data);
  if (gate.state === STATES.ISSUED) {
    const number = issue.normalisePolicyNumber(marker.policyNumber);
    if (number && issue.isPlausiblePolicyNumber(number) && marker.pdfStoredAt) return { action: "done", number, marker };
  }
  return { action: "refuse", message: gateMessage(marker, field), marker };
}

/* -------------------------------------------------------------------------------------------------------------------- */
/* The press (ONCE) and the answer                                                                                       */
/* -------------------------------------------------------------------------------------------------------------------- */

const errorNameOf = (e) => String((e && (e.name || (e.constructor && e.constructor.name))) || "");
/** A click refused BEFORE it happened (covered, not interactable, stale, gone) - the only kind tried again. */
const isClickRefused = (e) =>
  /ElementClickIntercepted|ElementNotInteractable|StaleElementReference|NoSuchElement|ElementNotVisible/i.test(errorNameOf(e)) ||
  /element click intercepted|element not interactable|stale element|no such element|not clickable/i.test(String((e && e.message) || ""));

/** What one click attempt means. pressed: it was (or may have been) sent to the page. */
function clickVerdict(e, via) {
  if (!e) return { pressed: true, via };
  if (isAutomationStop(e)) return { pressed: false, stop: e }; // a Hold / Breaker refused the command before it was sent
  if (nav.isPageLoadWait(e)) return { pressed: true, via, pending: true }; // it submitted; the answer missed the look
  const alert = alertTextOf(e);
  if (alert !== null) return { pressed: true, via, alert }; // a popup the click itself opened
  if (isClickRefused(e)) return { pressed: false, refused: true, error: (e && e.message) || String(e) };
  return { pressed: true, via, error: (e && e.message) || String(e) }; // it may have happened - never again
}

/**
 * Collect Premium, ONCE. A real click; refused before it happened -> the portal ready, one more REAL click; refused again ->
 * the page's own click(). Anything that may have reached the page counts as pressed and is never repeated.
 * @returns {Promise<{ pressed: boolean, via?, pending?, alert?, error?, stop?, refused? }>}
 */
async function pressOnce(driver, el, { log, ready }) {
  const first = await el.click().then(() => null, (e) => e);
  let verdict = clickVerdict(first, "click");
  if (verdict.pressed || verdict.stop || !verdict.refused) return verdict;
  log(`   United India - the click on "${COLLECT.label}" was refused before it happened (${noColon(String(verdict.error).split("\n")[0])}) - waiting for the portal, then one more click`);
  await ready(driver, el);
  const second = await el.click().then(() => null, (e) => e);
  verdict = clickVerdict(second, "click (2nd - the 1st was refused)");
  if (verdict.pressed || verdict.stop || !verdict.refused) return verdict;
  const third = await driver.executeScript("arguments[0].click();", el).then(() => null, (e) => e);
  return clickVerdict(third, "the page's own click()");
}

/**
 * After the press: read the portal until it answers or the time is up. Never presses, never refreshes, never goes back.
 * @returns {Promise<{ kind: "issued"|"link"|"refused"|"conflict"|"portal-error"|"timeout", number?, numbers?, url?, words?, popups, left, changed, waitedMs }>}
 */
async function watchAnswer(driver, { mode, token, handlesBefore, maxMs, proposalNumber, startedAt, firstAlert = null }, o) {
  const { log, now, sleep, timing, loaderUp } = o;
  const popups = [];
  let questions = 0;
  let refusalAt = null;
  let left = false;
  let changed = false;
  let reported = 0;
  let lastUrl = "";
  const said = () => popups.map((p) => p.text).filter(Boolean);
  const result = (kind, extra = {}) => ({ kind, popups, left, changed, waitedMs: now() - startedAt, words: said(), ...extra });
  const onItsWay = () => log(`   ${secs(now() - startedAt)} after "${COLLECT.label}": United India is still answering (its page is on its way)`);
  if (firstAlert !== null) {
    // a popup the click itself met - ChromeDriver has closed it already
    popups.push({ text: firstAlert, kind: popupKind(firstAlert), answer: "closed by the browser" });
    if (popupKind(firstAlert) === "refusal") refusalAt = now();
    log(`⚠️ United India - "${COLLECT.label}" was answered with "${noColon(firstAlert)}"`);
  }
  for (;;) {
    throwIfHeld(driver);
    await nav.limitToTimeLeft(driver, maxMs - (now() - startedAt)); // United India's answer is waited for, not cancelled
    // a popup FIRST - any other command would close it with Cancel
    const popup = await nav.sayWhileHeld(nav.readOpenAlert(driver), timing.lineMs, onItsWay);
    if (popup) {
      const kind = popupKind(popup.text);
      if ((kind === "question" && questions < MAX_QUESTIONS) || kind === "success") {
        if (kind === "question") questions += 1;
        await popup.accept();
        popups.push({ text: popup.text, kind, answer: "OK" });
        log(`✓ United India - after "${COLLECT.label}" the portal asked / said "${noColon(popup.text)}" - OK pressed`);
      } else {
        await popup.dismiss().catch(() => {});
        popups.push({ text: popup.text, kind, answer: "closed" });
        if (kind === "refusal" && refusalAt === null) refusalAt = now();
        log(`⚠️ United India - after "${COLLECT.label}" the portal said "${noColon(popup.text)}" - closed (not answered OK)`);
      }
      continue;
    }
    // a new window (the payment page may open in one): the run follows it
    const handles = await driver.getAllWindowHandles().catch(() => null);
    const added = (handles || []).filter((h) => !(handlesBefore || []).includes(h));
    if (added.length && !changed) {
      await driver.switchTo().window(added[added.length - 1]);
      changed = true;
      left = true;
      log(`   United India opened a new window ${secs(now() - startedAt)} after "${COLLECT.label}" - the run follows it`);
    }
    const page = await nav.sayWhileHeld(
      driver.executeScript(nav.pageStateInPage, token).catch((e) => {
        if (nav.isPageLoadWait(e)) left = true; // a page on its way
        return null;
      }),
      timing.lineMs,
      onItsWay
    );
    if (page) {
      lastUrl = page.url || lastUrl;
      if (page.leaving) left = true;
      if (!page.marked && !changed) {
        changed = true;
        left = true;
        log(`   the page changed ${secs(now() - startedAt)} after "${COLLECT.label}"`);
      }
      if (mode === "link" && !page.marked && MAKE_PAYMENT.test(page.url)) return result("link", { url: page.url });
      // the gateway page (live 2026-12-07): loaded -> its MakePayment.do link, else its own address
      if (mode === "link" && !page.marked && GATEWAY_PAGE.test(page.url) && page.ready === "complete") {
        const inner = await driver.executeScript(makePaymentLinkInPage).catch(() => null);
        return result("link", inner && MAKE_PAYMENT.test(inner) ? { url: inner, pageUrl: page.url } : { url: page.url, pageUrl: page.url });
      }
      if (page.ready === "complete") {
        // the Policy Number - looked for in both modes (a number that shows is an issued policy, whatever was chosen)
        const boxes = await driver.executeScript(readPolicyNumbersInPage).catch(() => null);
        const got = policyNumberOf(boxes, proposalNumber);
        if (got.conflict) return result("conflict", { numbers: got.conflict });
        if (got.number) return result("issued", { number: got.number });
        if (changed) {
          const lines = await driver.executeScript(nav.portalErrorsInPage).catch(() => null);
          if (Array.isArray(lines) && lines.length) return result("portal-error", { lines });
        }
      }
    }
    // refused in a popup and the page never started to leave: nothing was sent
    if (refusalAt !== null && !left && !changed && now() - refusalAt >= timing.refusalGraceMs) return result("refused");
    const waited = now() - startedAt;
    if (waited >= maxMs) {
      // the gateway page there but never "complete" (a slow image ...): its address is still the link
      if (mode === "link" && GATEWAY_PAGE.test(lastUrl)) return result("link", { url: lastUrl, pageUrl: lastUrl });
      return result("timeout", { url: lastUrl });
    }
    if (Math.floor(waited / timing.lineMs) > reported) {
      reported = Math.floor(waited / timing.lineMs);
      const loader = await loaderUp(driver).catch(() => false);
      log(
        `   ${reported * Math.round(timing.lineMs / 1000)} s after "${COLLECT.label}": page ${page ? (page.marked ? "not changed yet" : page.ready === "complete" ? "loaded" : "loading") : "on its way"}, loader ${loader ? "showing" : "not showing"}, ${mode === "link" ? "payment page not open yet" : "no policy number yet"}`
      );
    }
    await sleep(driver, timing.pollMs);
  }
}

/* -------------------------------------------------------------------------------------------------------------------- */
/* Saving                                                                                                                */
/* -------------------------------------------------------------------------------------------------------------------- */

/**
 * The payment page as the policy's paymentLink (the View page's "Make Payment Page" card). A link of ANOTHER insurer already
 * there (a two-insurer policy has one link field) is kept - United India's stays on its Payment step and is reported.
 * @returns {Promise<{ saved: boolean, other?: string, why?: string }>}
 */
async function defaultSavePaymentLink(data, url, { MongoClient } = {}) {
  const id = policyIdOf(data);
  if (!id) return { saved: false, why: "the job has no policy id" };
  const client = require("../../../lib/sharedDb").clientFor(MongoClient, process.env.MONGODB_URI || "mongodb://localhost:27017/rayal");
  try {
    await client.connect();
    const col = client.db().collection("onlinePolicy");
    const doc = await col.findOne({ _id: id }, { projection: { paymentLink: 1 } });
    if (!doc) return { saved: false, why: "the policy was not found" };
    const there = norm(doc.paymentLink);
    if (there && hostOf(there) && hostOf(there) !== hostOf(url)) {
      return { saved: false, other: hostOf(there), why: `the policy's Make Payment Page already holds the other insurer's link (${hostOf(there)})` };
    }
    const r = await col.updateOne({ _id: id }, { $set: { paymentLink: url, updatedAt: new Date() } });
    return { saved: r.matchedCount === 1 };
  } catch (e) {
    return { saved: false, why: `it could not be saved (${noColon((e && e.message) || e)})` };
  } finally {
    await client.close().catch(() => {});
  }
}

async function defaultUploadPolicyPdf(filePath, { key }) {
  const location = await require("../../../s3Uploader").uploadToS3(filePath, key);
  return { key, location: location || "" };
}

/* -------------------------------------------------------------------------------------------------------------------- */
/* The steps                                                                                                             */
/* -------------------------------------------------------------------------------------------------------------------- */

function withDefaults(o = {}) {
  const d = o.deps || {};
  const log = o.log || ((line) => console.log(line));
  return {
    log,
    jobId: o.jobId || "",
    downloadDir: o.downloadDir || "",
    now: d.now || Date.now,
    sleep: d.sleep || ((driver, ms) => driver.sleep(ms)),
    timing: { ...TIMING, ...(d.timing || {}) },
    findShown: d.findShown || ((driver, target, ms) => waitForShown(driver, target, ms, o)),
    show: d.show || ((driver, el, label) => showOnScreen(driver, el, o, label)),
    ready: d.ready || ((driver, el, label = COLLECT.label) => waitPortalReady(driver, el, { label, stage: STAGE }, o)),
    selectMode: d.selectMode || ((driver, step) => selectAndConfirm(driver, step, { ...o, log })),
    loaderWait: d.loaderWait || ((driver) => waitForLoader(driver, "united india", { stage: STAGE })),
    loaderUp: d.loaderUp || ((driver) => isLoaderVisible(driver, "united india")),
    store: d.store || null,
    MongoClient: d.MongoClient,
    markStage:
      d.markStage ||
      ((data, stage, status, extra) =>
        require("../../../fullPolicycompany/reliance/relianceStages").markStage(data, stage, status, extra, { jobId: o.jobId || "", insurer: INSURER })),
    savePaymentLink: d.savePaymentLink || ((data, url) => defaultSavePaymentLink(data, url, { MongoClient: d.MongoClient })),
    takeFile: d.takeFile || ((driver, step) => fileFromButton(driver, step, { ...o, log, backAfter: false })),
    uploadPolicyPdf: d.uploadPolicyPdf || defaultUploadPolicyPdf,
    policyFileNames: d.policyFileNames || issue.policyFileNames,
    holdBack: d.holdBackForPayment || holdBackForPayment,
    isPdf: d.isPdf || ((p) => isPdfFile(p)),
    checkpoint: d.checkpoint || ((name) => require("../../../breaker").Breaker.checkpoint(name)),
  };
}

/** The Payment Mode: the wanted option offered (else the list shown OPEN + the stop), chosen, read back. */
async function choosePaymentMode(driver, mode, x) {
  const want = MODES[mode];
  const box = await x.findShown(driver, [By.id(PAY_MODE.selectId), "select[name='payBankMode']"], x.timing.findMs);
  if (!box) throw notVisible(PAY_MODE.label, Math.round(x.timing.findMs / 1000), STAGE);
  await x.show(driver, box, PAY_MODE.label);
  const state = await driver.executeScript(readSelectInPage, PAY_MODE.selectId).catch(popupOr(PAY_MODE.label, STAGE));
  const options = (state && state.options) || [];
  let at = findOptionIndex(options, want.option);
  if (at < 0) at = findOptionIndex(options, want.value);
  if (at < 0) {
    // the owner: "open the dropdown, take the screenshot, so the user understands" - the list drawn open for the picture
    const texts = (await driver.executeScript(showListOpenInPage, PAY_MODE.selectId).catch(() => null)) || options.map((op) => op.text);
    await x.show(driver, box, PAY_MODE.label).catch(() => {});
    await x.sleep(driver, VIDEO_PAUSE_MS);
    const offered = texts.filter(Boolean);
    throw nothingPaid(
      `the Payment Mode list has no "${want.option}" option for this login (it offers ${offered.length ? offered.map((t) => `"${t}"`).join(", ") : "nothing"} - see the screenshot), so ${COLLECT.label} was not pressed. ` +
        `${mode === "wallet" ? "Ask United India to enable CD for this login, or" : "Ask United India to enable the payment gateway for this login, or"} change the policy's payment method, then run it again`
    );
  }
  const chosen = await x.selectMode(driver, { label: PAY_MODE.label, selectId: PAY_MODE.selectId, wanted: options[at].value, stage: STAGE });
  await x.loaderWait(driver).catch(popupOr(PAY_MODE.label, STAGE));
  return { value: chosen.value, text: chosen.text || options[at].text };
}

/** Payment Mode read once more right before the press: it must still be the chosen one (setvisibility3 / a reload ...). */
async function confirmModeStill(driver, mode, x) {
  const want = MODES[mode];
  const state = await driver.executeScript(readSelectInPage, PAY_MODE.selectId).catch(popupOr(PAY_MODE.label, STAGE));
  const now = state && state.options && state.options[state.selectedIndex];
  const ok = !!now && (now.value === want.value || norm(now.text).toUpperCase() === want.option);
  if (!ok) {
    throw nothingPaid(`Payment Mode shows "${(now && now.text) || ""}" instead of "${want.option}" right before ${COLLECT.label}, so it was not pressed`);
  }
}

/**
 * The policy PDF: the page's end, Policy Document, the file (never going back to the page Collect Premium made), stored as
 * "<policy number>.pdf" and set on the policy. @returns {{ ok: true, file, saved } | { ok: false, why }}
 */
async function takePolicyPdf(driver, data, { number, store, policyDocId }, x) {
  if (!x.downloadDir) return { ok: false, why: "this job's browser has no download folder" };
  await driver.executeScript(scrollToEndInPage).catch(() => 0);
  let file;
  try {
    file = await x.takeFile(driver, { label: POLICY_DOCUMENT.label, target: POLICY_DOCUMENT.target, kind: "policy", downloadDir: x.downloadDir });
  } catch (e) {
    if (isAutomationStop(e)) throw e;
    return { ok: false, why: `"${POLICY_DOCUMENT.label}" gave no file (${noColon(String((e && e.friendly) || (e && e.message) || e).split("\n")[0])})` };
  }
  if (!file || !file.path || !x.isPdf(file.path)) return { ok: false, why: `"${POLICY_DOCUMENT.label}" gave a file that is not a PDF` };
  const names = x.policyFileNames(new Date(), Math.random, number);
  let stored;
  try {
    stored = await x.uploadPolicyPdf(file.path, { key: names.key, fileName: names.fileName });
  } catch (e) {
    if (isAutomationStop(e)) throw e;
    return { ok: false, why: `it was downloaded but could not be stored (${noColon((e && e.message) || e)})` };
  }
  const doc = { fileName: names.fileName, key: (stored && stored.key) || names.key, location: (stored && stored.location) || "" };
  const saved = await store.savePdf(doc, policyDocId);
  await store.outcome({ pdfStoredAt: new Date(), pdfKey: doc.key });
  x.log(`☁️  United India - policy PDF stored as ${doc.key} (${names.fileName}) - Policy List file ${saved.policy}, View page ${saved.onlinePolicy}`);
  return { ok: true, file: doc, saved };
}

/** The issued policy: the number saved, the Payment step completed, the PDF. Returns the handler's result. */
async function finishIssued(driver, data, { number, mode, store, how }, x) {
  x.log(`🔖 United India - policy number ${number} (${how})`);
  if (!store) {
    throw new MultiCompanyError("E401", `United India - policy ${number} is issued, but the job has no policy id to save it on. Nothing is paid again. Save the number and the PDF on the policy by hand.`, {
      company: COMPANY,
      stage: "post-submission",
      retryable: false,
    });
  }
  const savedNumber = await store.saveNumber(number);
  const warnings = [...(savedNumber.warnings || [])];
  x.log(`💾 United India - policy number saved - online policy ${savedNumber.onlinePolicy}, Policy List ${savedNumber.policy}`);
  await Promise.resolve(x.markStage(data, "payment", "completed", { mode, method: MODES[mode].method, policyNumber: number })).catch(() => false);
  const pdf = await takePolicyPdf(driver, data, { number, store, policyDocId: savedNumber.policyDocId }, x);
  if (!pdf.ok) {
    // its own step (the owner, 2026-12-30): the payment is completed above, only the Policy download failed
    if (mode === "wallet") {
      await Promise.resolve(x.markStage(data, "policy", "failed", { policyNumber: number, error: noColon(`its PDF could not be taken (${noColon(pdf.why)})`).slice(0, 300) })).catch(() => false);
    }
    throw new MultiCompanyError(
      "E401",
      `United India - policy ${number} is issued and its number is saved, but its PDF could not be taken (${noColon(pdf.why)}). Nothing is paid again. Download the policy PDF from United India and upload it on the policy by hand.`,
      { company: COMPANY, stage: "post-submission", retryable: false }
    );
  }
  warnings.push(...((pdf.saved && pdf.saved.warnings) || []));
  if (mode === "wallet") await Promise.resolve(x.markStage(data, "policy", "completed", { policyNumber: number })).catch(() => false); // its own step (2026-12-30)
  x.log(`🎉 United India - policy ${number} issued, its number and PDF saved`);
  return {
    success: true,
    stage: "completed",
    policyNumber: number,
    ...(warnings.length ? { documentUploadError: noColon(`Policy ${number} was issued and its PDF is stored, but ${warnings.join("; and ")}`) } : {}),
  };
}

/**
 * The payment of a proposal whose KYC is done: Payment Mode, Collect Premium (once), then the policy (CD) or the payment
 * link (PAYMENT GATEWAY).
 * @param {WebDriver} driver  on the proposal page, the CKYC window closed
 * @param {Object} data       the job data (Paymentmethod, _id, _partKey ...)
 * @param {{ proposalNumber?: string }} how
 * @param {{ log?, jobId?, downloadDir?, deps? }} [o]
 * @returns {Promise<Object>} the handler's result: { success: true, stage: "completed", policyNumber | paymentLink, ... }
 */
async function collectPremium(driver, data = {}, { proposalNumber = "" } = {}, o = {}) {
  const x = withDefaults(o);
  const { log } = x;
  const mode = paymentModeOf(data);
  const want = MODES[mode];
  const field = issue.markerFieldFor(data);
  const policyId = policyIdOf(data);
  const store = x.store || (policyId ? issue.createIssueStore({ MongoClient: x.MongoClient, field, policyId }) : null);
  log(`💳 United India - payment: the policy's payment method is ${mode} -> Payment Mode "${want.option}", then ${COLLECT.label}${proposalNumber ? ` (proposal ${proposalNumber})` : ""}`);

  // the page's payment part (the owner: "scroll down")
  const moved = await driver.executeScript(scrollToEndInPage).catch(popupOr(PAY_MODE.label, STAGE));
  if (moved) await x.sleep(driver, VIDEO_PAUSE_MS);

  // 1. the Policy Number box must be empty: a number there = the policy is already issued - nothing is pressed
  const before = policyNumberOf(await driver.executeScript(readPolicyNumbersInPage).catch(popupOr(PAY_MODE.label, STAGE)), proposalNumber);
  if (before.conflict) throw nothingPaid(`the page shows two policy numbers (${before.conflict.join(" and ")}) before ${COLLECT.label}, so it was not pressed. Check the policy at United India`);
  if (before.number) {
    log(`📌 United India - the Policy Number box already holds ${before.number} - the policy is issued, ${COLLECT.label} is NOT pressed`);
    if (!store) throw nothingPaid(`the page shows policy ${before.number}, but the job has no policy id to save it on`);
    await store
      .claim({ state: STATES.ISSUED, insurer: INSURER, method: want.method, policyNumber: before.number, foundBeforePress: true, proposalNumber: proposalNumber || null, jobId: String(data._jobId || x.jobId || ""), part: data._partKey || null, portalUser: data.username || null, at: new Date() })
      .catch(() => null);
    return finishIssued(driver, data, { number: before.number, mode, store, how: "already on the page - nothing pressed" }, x);
  }

  // 1b. a policy WITH a financier is not paid (the owner, 2026-12-07): the United India financier step is not built yet
  //     (its place is only noted), and a policy issued without its financier would be wrong - stop before anything is chosen
  if (hasFinancier(data)) {
    const who = norm(data.financierName) ? ` (${norm(data.financierName)})` : "";
    throw nothingPaid(
      `this policy has a financier${who}, and the automation does not enter the financier at United India yet, so ${COLLECT.label} was not pressed. ` +
        `Add the financier and collect the premium at United India by hand${proposalNumber ? ` for proposal ${proposalNumber}` : ""}, then enter the policy number in Edit -> Status`
    );
  }

  // 2. Payment Mode = the policy's option, read back
  const chosen = await choosePaymentMode(driver, mode, x);
  log(`✓ United India - Payment Mode = "${chosen.text}" (${want.words})`);

  // 3. Collect Premium shown, the portal idle
  const img = await x.findShown(driver, COLLECT.target, x.timing.findMs);
  if (!img) throw notVisible(COLLECT.label, Math.round(x.timing.findMs / 1000), STAGE);
  await x.show(driver, img, COLLECT.label);
  await x.ready(driver, img, COLLECT.label);
  await confirmModeStill(driver, mode, x);

  // the owner's dry-run stop: everything chosen, nothing pressed (BREAKER_STOP_AT=united-india-collect-premium)
  x.checkpoint("united-india-collect-premium");
  throwIfHeld(driver);

  // 4. CD: the note FIRST - a guarded write; not saved = not pressed
  let paymentRecorded = () => {};
  const record = async (fields) => {
    try {
      return await store.outcome({ outcomeAt: new Date(), ...fields });
    } finally {
      paymentRecorded();
    }
  };
  if (mode === "wallet") {
    if (!store) throw nothingPaid(`the job has no policy id, so the note that Collect Premium (CD) is being pressed cannot be saved and it was not pressed`);
    const note = {
      state: STATES.PRESSED,
      insurer: INSURER,
      method: want.method,
      proposalNumber: proposalNumber || null,
      jobId: String(data._jobId || data._jobIdentifier || x.jobId || ""),
      attempt: data._attemptNumber || null,
      part: data._partKey || null,
      portalUser: data.username || null,
      at: new Date(),
    };
    let claim;
    try {
      claim = await store.claim(note);
    } catch (e) {
      throw nothingPaid(`the note that Collect Premium (CD) is being pressed could not be saved on the policy (${noColon((e && e.message) || e)}), so it was not pressed`);
    }
    if (!(claim && claim.matched === 1)) {
      const current = await store.readNote().catch(() => null);
      if (current && current.marker && issue.isBlockingState(current.marker.state)) {
        throw new MultiCompanyError("E401", gateMessage(current.marker, field), { company: COMPANY, stage: "post-submission", retryable: false });
      }
      throw nothingPaid(`the note that Collect Premium (CD) is being pressed was not saved on the policy (${current && !current.found ? "the policy was not found" : "the write matched nothing"}), so it was not pressed`);
    }
    log(`📝 United India - note ${field}.state = ${STATES.PRESSED} saved - pressing ${COLLECT.label} (CD) once`);
    // a Hold from here waits until United India's answer is on the note, then stops the run (the owner, 2026-11-11)
    paymentRecorded = x.holdBack(driver);
    try {
      throwIfHeld(driver); // a Hold that fired before the note: nothing was pressed
    } catch (e) {
      await record({ state: STATES.FAILED, words: "a Hold stopped the run before Collect Premium was pressed" });
      throw e;
    }
  }

  // 5. the press - ONCE, the page-load limit = the whole wait
  const maxMs = mode === "wallet" ? x.timing.walletMs : x.timing.linkMs;
  const token = `uiic-pay-${x.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await driver.executeScript(nav.markPageInPage, token).catch(() => null);
  const handlesBefore = (await driver.getAllWindowHandles().catch(() => null)) || [];
  const limitBefore = await nav.pageLoadLimit(driver, maxMs);
  let press;
  let verdict;
  try {
    const startedAt = x.now();
    press = await nav.sayWhileHeld(pressOnce(driver, img, { log, ready: (d, el) => x.ready(d, el, COLLECT.label) }), x.timing.lineMs, () =>
      log(`   ${secs(x.now() - startedAt)} after "${COLLECT.label}": United India is still answering (its page is on its way)`)
    );
    if (!press.pressed) {
      if (mode === "wallet") await record({ state: STATES.FAILED, words: press.stop ? "a Hold stopped the run before Collect Premium was pressed" : `not clicked (${press.error})` });
      if (press.stop) throw press.stop;
      throw new MultiCompanyError("E301", `United India - "${COLLECT.label}" could not be clicked (${noColon(String(press.error).split("\n")[0])}). Nothing was paid. It will try again shortly.`, { company: COMPANY, stage: STAGE });
    }
    log(`💳 United India - "${COLLECT.label}" pressed (${press.via}) with ${want.option} - waiting for United India's answer (up to ${secs(maxMs)}; never pressed again, never refreshed)`);
    verdict = await watchAnswer(driver, { mode, token, handlesBefore, maxMs, proposalNumber, startedAt, firstAlert: press.alert === undefined ? null : press.alert }, x);
  } catch (e) {
    if (mode === "wallet" && press && press.pressed) {
      // anything that broke the watch after the press: the money may have moved
      await record({ state: STATES.UNCONFIRMED, words: noColon((e && e.message) || e).slice(0, 500) });
      await Promise.resolve(x.markStage(data, "payment", "failed", { mode, error: noColon((e && e.message) || e).slice(0, 300) })).catch(() => false);
      if (isAutomationStop(e)) throw e;
      throw maybePaid(`${COLLECT.label} (CD) was pressed, then the run could not read United India's answer (${noColon((e && e.message) || e).split("\n")[0].slice(0, 200)})`);
    }
    if (mode === "wallet" && !press) {
      // the press itself never finished: only the wait for the portal after a REFUSED first click can throw here - nothing
      // reached the page
      await record({ state: STATES.FAILED, words: `not pressed - ${noColon((e && e.message) || e).slice(0, 400)}` });
    }
    throw e;
  } finally {
    if (limitBefore) await nav.pageLoadLimit(driver, limitBefore);
  }
  const words = verdict.words.length ? ` - United India said "${verdict.words.map(noColon).join('" / "')}"` : "";
  log(`   United India answered ${secs(verdict.waitedMs)} after "${COLLECT.label}": ${verdict.kind}${words}`);

  // 6. the answer
  if (verdict.kind === "issued") {
    if (mode === "wallet") await record({ state: STATES.ISSUED, policyNumber: verdict.number, words: verdict.words.join(" / ").slice(0, 500) || null });
    else if (store) await store.claim({ state: STATES.ISSUED, insurer: INSURER, method: want.method, policyNumber: verdict.number, proposalNumber: proposalNumber || null, jobId: String(data._jobId || x.jobId || ""), at: new Date() }).catch(() => null);
    return finishIssued(driver, data, { number: verdict.number, mode, store, how: `after ${COLLECT.label} with ${want.option}` }, x);
  }
  if (mode === "link" && verdict.kind === "link") {
    if (verdict.pageUrl && verdict.pageUrl !== verdict.url) log(`🔗 United India - payment gateway page opened - its Make Payment link taken - ${verdict.url}`);
    else if (verdict.pageUrl) log(`🔗 United India - payment gateway page opened (no Make Payment link inside it) - its address taken as the link - ${verdict.url}`);
    else log(`🔗 United India - payment page opened - ${verdict.url}`);
    const saved = (await Promise.resolve(x.savePaymentLink(data, verdict.url)).catch((e) => ({ saved: false, why: noColon((e && e.message) || e) }))) || {};
    await Promise.resolve(x.markStage(data, "payment", "completed", { mode: "link", method: want.method, link: verdict.url })).catch(() => false);
    if (saved.saved) log("✅ United India - payment link saved on the policy - the user sees it as the Make Payment Page");
    else log(`⚠️ United India - the payment link was NOT put on the policy's Make Payment Page - ${saved.why || "not saved"}; it is kept on the TP Payment step`);
    return {
      success: true,
      stage: "completed",
      paymentLink: verdict.url,
      ...(saved.saved ? {} : { documentUploadError: noColon(`United India's payment link was made, but ${saved.why || "it could not be saved"} - it is kept on the TP part's Payment step`) }),
    };
  }
  if (verdict.kind === "refused") {
    const said = verdict.words.length ? `"${verdict.words.map(noColon).join('" / "')}"` : "a refusal";
    if (mode === "wallet") await record({ state: STATES.FAILED, words: verdict.words.join(" / ").slice(0, 500) });
    await Promise.resolve(x.markStage(data, "payment", "failed", { mode, error: noColon(said).slice(0, 300) })).catch(() => false);
    throw nothingPaid(`United India answered ${COLLECT.label} (${want.option}) with ${said} and the page did not move, so nothing was sent. Fix what it says, then run the policy again`, { portalMessage: verdict.words.join(" / ") });
  }
  // link: the payment page did not open - nothing paid (no money moves on our side); a later run makes a new link
  if (mode === "link") {
    const why =
      verdict.kind === "portal-error"
        ? `United India said "Error In Data Entry - ${verdict.lines.map(noColon).join(" / ")}"`
        : verdict.kind === "conflict"
        ? `the page shows two policy numbers (${verdict.numbers.join(" and ")})`
        : `its payment page did not open within ${secs(maxMs)}`;
    await Promise.resolve(x.markStage(data, "payment", "failed", { mode, error: noColon(why).slice(0, 300) })).catch(() => false);
    throw new MultiCompanyError("E301", `United India - after ${COLLECT.label} (PAYMENT GATEWAY) ${noColon(why)}${words}. Nothing was paid. It will try again shortly.`, { company: COMPANY, stage: STAGE });
  }
  // wallet, no clear answer: the money may have moved - blocked until checked
  const why =
    verdict.kind === "conflict"
      ? `the page shows two policy numbers (${verdict.numbers.join(" and ")})`
      : verdict.kind === "portal-error"
      ? `United India said "Error In Data Entry - ${verdict.lines.map(noColon).join(" / ")}"`
      : `no policy number came within ${secs(maxMs)}${verdict.left ? " (the page was sent)" : ""}`;
  await record({ state: STATES.UNCONFIRMED, words: `${why}${words}`.slice(0, 500), lastUrl: verdict.url || null });
  await Promise.resolve(x.markStage(data, "payment", "failed", { mode, error: noColon(why).slice(0, 300) })).catch(() => false);
  throw maybePaid(`${COLLECT.label} (CD) was pressed and ${why}${words}`);
}

module.exports = {
  collectPremium,
  paymentGate,
  gateMessage,
  paymentModeOf,
  popupKind,
  policyNumberOf,
  pressOnce,
  clickVerdict,
  watchAnswer,
  choosePaymentMode,
  takePolicyPdf,
  defaultSavePaymentLink,
  readPolicyNumbersInPage,
  showListOpenInPage,
  whenText,
  MODES,
  COLLECT,
  POLICY_DOCUMENT,
  PAY_MODE,
  MAKE_PAYMENT,
  GATEWAY_PAGE,
  makePaymentLinkInPage,
  TIMING,
  STAGE,
};
