"use strict";
/**
 * Bring a box to the CENTRE of the window before it is filled (the owner, 2026-12-18: the page did not move while the nominee was
 * typed, so the screen recording showed nothing). A plain scrollIntoView was not enough: it does nothing for a box inside a closed
 * section, can be smoothed away by the page's CSS, and leaves an inner scrolling box where it was. This one
 *   - starts from the box's first VISIBLE parent when the box itself is hidden (not when that parent is taller than the window),
 *   - scrolls at once (behavior "instant"),
 *   - then CHECKS where the box is and, when it is not near the middle, scrolls every scrolling parent and the window itself,
 *   - answers where it ended, and logs one line so a run shows whether it moved.
 */

const CENTER = String.raw`/*scroll:center*/
var a = arguments[0];
var el = typeof a === 'string' ? document.getElementById(a) : a;
if (!el) return { found: false };
var seen = function (n) { return !!(n.offsetWidth || n.offsetHeight || n.getClientRects().length); };
var target = el;
if (el.closest) { var w = el.closest('.k-widget'); if (w && seen(w)) target = w; }
// A hidden box: its nearest visible parent - but only a SMALL one. A whole-form wrapper is taller than the window, its
// middle is somewhere else on the page, and scrolling to it throws the page away from the box (the 2026-12-18 glitch).
var vh0 = window.innerHeight || document.documentElement.clientHeight;
while (target && target !== document.body && !seen(target)) target = target.parentElement;
if (!target || target === document.body) return { found: true, shown: false };
if (target !== el && !seen(el) && target.getBoundingClientRect().height > vh0 * 0.6) return { found: true, shown: false };
try { target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }); } catch (e) { target.scrollIntoView(true); }
var vh = window.innerHeight || document.documentElement.clientHeight;
var mid = function () { var r = target.getBoundingClientRect(); return r.top + r.height / 2; };
if (Math.abs(mid() - vh / 2) > vh * 0.2) {
  var p = target.parentElement;
  while (p && p !== document.body) {
    if (p.scrollHeight > p.clientHeight + 2 && /(auto|scroll)/.test(window.getComputedStyle(p).overflowY)) {
      var pr = p.getBoundingClientRect();
      p.scrollTop += mid() - (pr.top + pr.height / 2);
    }
    p = p.parentElement;
  }
  window.scrollBy(0, mid() - vh / 2);
}
return { found: true, shown: true, hiddenBox: target !== el && !seen(el), offset: Math.round(mid() - vh / 2) };`;

/**
 * @param {WebDriver} driver
 * @param {WebElement|string} box  an element, or an element id
 * @param {{label?:string, log?:Function, settleMs?:number}} o
 * @returns {Promise<{found:boolean, shown?:boolean, offset?:number}>}
 */
async function centerOnScreen(driver, box, o = {}) {
  const log = o.log || ((m) => console.log(m));
  const label = o.label || (typeof box === "string" ? box : "the box");
  const passes = o.passes || 3; // the page may still move after the first scroll (a section opening, the portal's own script)
  const gapMs = o.gapMs == null ? 300 : o.gapMs;
  let r = { found: false };
  try {
    for (let pass = 1; pass <= passes; pass++) {
      r = (await driver.executeScript(CENTER, box)) || { found: false };
      if (!r.found || !r.shown) break;
      // settled = in the middle now AND still there after a short wait (looked at once more in the next pass)
      if (pass > 1 && Math.abs(r.offset || 0) <= 40) break;
      await driver.sleep(gapMs);
    }
  } catch (e) {
    log(`↕ ${label}: could not scroll to it (${String(e && e.message).split("\n")[0]})`);
    return { found: false };
  }
  if (!r.found) log(`↕ ${label}: not on the page, nothing to scroll to`);
  else if (!r.shown) log(`↕ ${label}: its section is closed, nothing to scroll to`);
  else log(`↕ ${label}: scrolled to the centre${Math.abs(r.offset || 0) > 40 ? ` (still ${r.offset}px off)` : ""}`);
  return r;
}

// ---- the Nominee Details section ----
// 2026-12-18 (a live run, the page source of its failure): the nominee boxes sit in <div class="content" id="DivCover213"
// style="display: none;"> and are opened by <img id="ImgExpandTP" onclick="DisplayDiv('DivCover213', ...)">. The flow looked for
// "ImgExpand1" only, which is not on this page, so the section was never opened and the whole nominee was typed into HIDDEN boxes
// (nothing on screen, the recording showed nothing). The opener is now found from the box itself.

const OPEN_NOMINEE = String.raw`/*nominee:open*/
var inp = document.getElementById(arguments[0]);
if (!inp) return { found: false };
var seen = function (n) { return !!(n.offsetWidth || n.offsetHeight || n.getClientRects().length); };
if (seen(inp)) return { found: true, wasOpen: true };
var box = inp.closest('div.content[id^="DivCover"]') || inp.closest('div.content');
var id = box ? box.id : '';
var img = id ? document.querySelector('img[onclick*="DisplayDiv(\'' + id + '\'"]') : null;
if (!img) img = document.getElementById('ImgExpand1');
if (img && seen(img)) { img.scrollIntoView({ block: 'center' }); img.click(); return { found: true, clicked: true, id: id }; }
return { found: true, clicked: false, id: id, hasBox: !!box };`;

const FORCE_OPEN = String.raw`/*nominee:force*/
var inp = document.getElementById(arguments[0]);
var box = inp && (inp.closest('div.content[id^="DivCover"]') || inp.closest('div.content'));
if (!box) return false;
box.style.display = 'block';
return true;`;

/**
 * Make sure the Nominee Details section is OPEN (the boxes visible) before they are filled.
 * Presses the section's own open button; when that does not show the boxes, opens the section by style (a last resort, said in the log).
 * @returns {Promise<{found:boolean, open:boolean, how:string}>}
 */
async function openNomineeSection(driver, o = {}) {
  const log = o.log || ((m) => console.log(m));
  const nameId = o.nameId || "txtPAOwnerCoverNomineeName";
  const waitMs = o.waitMs == null ? 3000 : o.waitMs;
  const pollMs = o.pollMs || 300;
  let r;
  try {
    r = (await driver.executeScript(OPEN_NOMINEE, nameId)) || { found: false };
  } catch (e) {
    log(`⚠️ Nominee section: could not look at it (${String(e && e.message).split("\n")[0]})`);
    return { found: false, open: false, how: "error" };
  }
  if (!r.found) return { found: false, open: false, how: "not-on-page" };
  if (r.wasOpen) return { found: true, open: true, how: "already-open" };

  if (r.clicked) log(`Nominee Details section was closed - pressed its open button (${r.id || "section"})`);
  else log(`Nominee Details section is closed and its open button was not found (${r.id || "no section id"})`);

  const polls = Math.max(1, Math.ceil(waitMs / pollMs));
  for (let i = 0; i < polls && r.clicked; i++) {
    await driver.sleep(pollMs);
    const again = (await driver.executeScript(OPEN_NOMINEE, nameId).catch(() => null)) || {};
    if (again.wasOpen) return { found: true, open: true, how: "button" };
  }

  const forced = await driver.executeScript(FORCE_OPEN, nameId).catch(() => false);
  if (forced) {
    await driver.sleep(pollMs);
    const check = (await driver.executeScript(OPEN_NOMINEE, nameId).catch(() => null)) || {};
    if (check.wasOpen) {
      log("⚠️ Nominee Details section would not open with its button - it was opened by style so the boxes show");
      return { found: true, open: true, how: "forced" };
    }
  }
  log("⚠️ Nominee Details section could not be opened - the boxes are filled while hidden");
  return { found: true, open: false, how: "failed" };
}

module.exports = { centerOnScreen, openNomineeSection };
