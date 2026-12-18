"use strict";
/**
 * Calculate Premium must really calculate (2026-12-18, a live run): the button was clicked, the run said "Premium calculation
 * completed!", but the page still had "Premium Summary And Payment" closed and no Save button - the click did nothing (an
 * alert() or a field message, or the click was lost) and the run failed later on "Waiting until element is visible".
 *
 * After the click this module looks for the proof - the Save button on the page - and:
 *   - reads what Reliance said (an alert() is read and accepted, or the page's own validation words);
 *   - when nothing happened and nothing was said, presses the button again (a lost click), up to `presses` times in all;
 *   - when Reliance SAID something it is not pressed again blindly: the words are the error (nothing is saved or paid
 *     before Calculate Premium, so the run is safe to retry once the data is right).
 * No driver is started here: the driver comes in (test/relianceCalcPremium.test.js plays it).
 */

const SAVE_ID = "btnSave";
const CALC_ID = "btnCalculate";

const clean = (t) => String(t == null ? "" : t).replace(/\s+/g, " ").trim();

/** The text of an alert() open right now (accepted so the page can go on); "" when none. */
async function takeAlert(driver) {
  try {
    const alert = await driver.switchTo().alert();
    const text = clean(await alert.getText());
    try { await alert.accept(); } catch (e) { /* already gone */ }
    return text || "(an empty alert)";
  } catch (e) {
    return "";
  }
}

/** In the page: is the Save button shown, and what validation words are on screen. */
const LOOK = String.raw`/*calc:look*/
var s = document.getElementById(arguments[0]);
var shown = false;
if (s) {
  var st = window.getComputedStyle(s);
  shown = !!(s.offsetWidth || s.offsetHeight || s.getClientRects().length) && st.visibility !== 'hidden' && st.display !== 'none';
}
var words = [];
var sels = '.field-validation-error, .validation-summary-errors, .input-validation-error-msg, .errorMessage, .alert-danger, span.error, label.error';
var els = document.querySelectorAll(sels);
for (var i = 0; i < els.length && words.length < 6; i++) {
  if (els[i].offsetParent === null) continue;
  var t = String(els[i].textContent || '').replace(/\s+/g, ' ').trim();
  if (t && words.indexOf(t) === -1) words.push(t.slice(0, 160));
}
return { saveShown: shown, words: words };`;

const CENTER = "/*calc:center*/ var e = document.getElementById(arguments[0]); if (e) e.scrollIntoView({block: 'center'}); return !!e;";
const JS_CLICK = "/*calc:jsclick*/ var e = document.getElementById(arguments[0]); if (!e) return false; e.click(); return true;";

/**
 * Press-and-prove. The first press has been made by the caller; this checks it and presses again only when it was lost.
 * @returns {Promise<{ok:true, presses:number}|{ok:false, presses:number, message:string}>}
 */
async function confirmPremiumCalculated(driver, o = {}) {
  const log = o.log || ((m) => console.log(m));
  const presses = o.presses || 3;
  const lookMs = o.lookMs || 8000;
  const pollMs = o.pollMs || 400;
  const polls = Math.max(1, Math.ceil(lookMs / pollMs));
  let pressed = o.alreadyPressed === false ? 0 : 1;

  for (;;) {
    let said = "";
    let words = [];
    for (let i = 0; i < polls; i++) {
      const alertText = await takeAlert(driver);
      if (alertText) {
        said = alertText;
        break;
      }
      const look = (await driver.executeScript(LOOK, SAVE_ID).catch(() => null)) || {};
      if (look.saveShown) return { ok: true, presses: pressed };
      words = Array.isArray(look.words) ? look.words : [];
      if (words.length) said = words.join(" | ");
      await driver.sleep(pollMs);
    }

    if (said) {
      return {
        ok: false,
        presses: pressed,
        message: `Reliance did not calculate the premium - it said: "${said}". The Save button never appeared, so the run stopped before saving. Nothing was saved or paid; correct the policy and run it again.`,
      };
    }
    if (pressed >= presses) {
      return {
        ok: false,
        presses: pressed,
        message: `Reliance did not calculate the premium: Calculate Premium was pressed ${pressed} times, the Premium Summary stayed closed and the Save button never appeared (Reliance said nothing). Nothing was saved or paid.`,
      };
    }
    pressed += 1;
    log(`⚠️ Calculate Premium had no effect - pressing it again (${pressed}/${presses})`);
    await driver.executeScript(CENTER, CALC_ID).catch(() => {});
    await driver.sleep(300);
    // the second press goes through the page's own click, the first was a driver click
    await driver.executeScript(JS_CLICK, CALC_ID).catch(() => {});
  }
}

module.exports = { confirmPremiumCalculated, takeAlert, SAVE_ID, CALC_ID };
