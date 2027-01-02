"use strict";

/**
 * A click on a form box that the portal may still be covering (speed round 5, 2026-12-29).
 *
 * Seen live on Reliance (2026-12-29, local run): right after "Is New Vehicle" the portal's Kendo loader was still over the
 * page, the plain click on the RTO City box failed with "element click intercepted" and the whole run stopped. The faster
 * the flow gets, the more often a click lands while the loader is still up, so a click that may meet it goes through here:
 *
 *   1. the normal click (a real user click, as before);
 *   2. "intercepted / not interactable / obscured" only: wait until the box is really free - no Kendo loading mask, no
 *      jQuery request in flight, and the box itself is what is on top at its centre - at most `waitMs`, then click again;
 *   3. still covered after `tries` clicks: focus and click it from the page itself (the old code's own fallback style).
 * Any other error is thrown exactly as before. Never slower than the old code when nothing covers the box (one click).
 */

const COVERED = /intercepted|not interactable|obscured|not clickable/i;

/** IN THE PAGE: is this box free to be clicked - nothing loading, nothing on top of it? */
function boxFreeInPage(el) {
  if (!el || !el.getBoundingClientRect) return false;
  var masks = [];
  try {
    masks = document.querySelectorAll(".k-loading-mask");
  } catch (e) {
    masks = []; // a page that cannot be asked (only a test page)
  }
  for (var i = 0; i < masks.length; i++) {
    var m = masks[i].getBoundingClientRect();
    var s = window.getComputedStyle(masks[i]);
    if (m.width > 0 && m.height > 0 && s.display !== "none" && s.visibility !== "hidden") return false;
  }
  if (window.jQuery && typeof window.jQuery.active === "number" && window.jQuery.active > 0) return false;
  var r = el.getBoundingClientRect();
  if (!(r.width > 0 && r.height > 0)) return false;
  if (typeof document.elementFromPoint !== "function") return true; // no layout to ask (only a test page): the size said shown
  var top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !!top && (top === el || el.contains(top) || (top.contains && top.contains(el) && top.tagName === "LABEL"));
}

const pause = (driver, ms) => (driver && typeof driver.sleep === "function" ? driver.sleep(ms) : new Promise((r) => setTimeout(r, ms)));

/** Until the box is free (boxFreeInPage), at most `waitMs`. true = free. Never throws. */
async function untilFree(driver, el, { waitMs = 5000, everyMs = 100 } = {}) {
  const end = Date.now() + waitMs;
  for (;;) {
    try {
      if (await driver.executeScript(boxFreeInPage, el)) return true;
    } catch (e) {
      /* a page between two loads: try again */
    }
    if (Date.now() >= end) return false;
    await pause(driver, everyMs);
  }
}

/**
 * Click `el`; when the portal covers it, wait until it is free and click again.
 * @returns {Promise<{ how: "click" | "script", attempts: number }>}
 */
async function clickWhenFree(driver, el, { tries = 3, waitMs = 5000, everyMs = 100, log = null, label = "the box" } = {}) {
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      await el.click();
      return { how: "click", attempts: attempt };
    } catch (e) {
      const message = String((e && e.message) || e);
      if (!COVERED.test(message)) throw e;
      if (log) log(`⏳ ${label} is covered by the portal (attempt ${attempt}/${tries}) - waiting until it is free...`);
      await untilFree(driver, el, { waitMs, everyMs });
    }
  }
  await driver.executeScript("arguments[0].focus(); arguments[0].click();", el);
  if (log) log(`${label} was still covered after ${tries} clicks - focused and clicked from the page.`);
  return { how: "script", attempts: tries };
}

module.exports = { clickWhenFree, untilFree, boxFreeInPage, COVERED };
