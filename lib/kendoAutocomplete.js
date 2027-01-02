/**
 * Verified Kendo autocomplete fill for Reliance's Make/Model, RTO city ... boxes.
 *
 * What Reliance's list does (the owner, 2026-12-18): after the typing the answer comes LATE sometimes, and for a moment
 * the list may say "No result" / "No data found" before the real lines arrive. So:
 *   - a "No data" line is never a suggestion (it was once picked as "the first visible line");
 *   - "No data" is only an answer when it stays: the list is watched for the whole wait (default 12 s) and any real
 *     line that arrives later is taken;
 *   - a line is taken only after it has been on screen for two looks in a row (the list redraws while it filters), and
 *     the click goes to the line with exactly that text, so a list that changed between look and click picks nothing;
 *   - a box that stays empty is asked again with Kendo's own search() once, then the whole cycle is retried;
 *   - when no attempt finds the vehicle the error SAYS which case it was: the list was empty ("No data"), or it had
 *     other vehicles but not this one (a few are named), or nothing showed at all. Nothing is picked in any of them.
 *
 * `strict` (the vehicle box): a line that does not contain the wanted text is NEVER taken as "the first one". Without it
 * (RTO city) the first visible line is still the last resort, as before.
 *
 * The driver is passed in; the tests run on a fake one (test/kendoAutocomplete.test.js).
 */

const { By, until } = require("selenium-webdriver");

/** Upper case, bars and extra spaces gone: "HONDA | unicorn | 160" and "honda unicorn 160" are the same text. */
const plain = (x) =>
  String(x == null ? "" : x)
    .toUpperCase()
    .replace(/\|/g, " ")
    .replace(/[\s ]+/g, " ")
    .trim();

/** The lines Kendo shows when it has nothing: "No data found.", "No result", "No records"... */
const NO_DATA_RE = /^(no\s+(data|result|results|record|records|match|matches|items?)\b|nothing found|not found)/i;
const isNoDataText = (t) => NO_DATA_RE.test(String(t == null ? "" : t).trim());

/**
 * Which of the visible lines is the wanted one? -1 when none is.
 *   1. the line that contains the wanted text (bars / spaces ignored) - the first such line;
 *   2. else the one and only line that has every WORD of it (order free); two such lines = unsure = none;
 *   3. else, when `acceptFirst`, the first real line.
 */
function chooseLine(lines, matchText, { acceptFirst = false } = {}) {
  const real = (lines || []).filter((l) => l && !isNoDataText(l));
  if (real.length === 0) return -1;
  const want = plain(matchText);
  const all = lines || [];
  if (want) {
    const hit = all.findIndex((l) => l && !isNoDataText(l) && plain(l).includes(want));
    if (hit !== -1) return hit;
    const words = want.split(" ").filter(Boolean);
    if (words.length > 1) {
      const loose = [];
      all.forEach((l, i) => {
        if (!l || isNoDataText(l)) return;
        const p = ` ${plain(l)} `;
        if (words.every((w) => p.includes(` ${w} `) || p.includes(w))) loose.push(i);
      });
      if (loose.length === 1) return loose[0];
    }
  }
  return acceptFirst ? all.findIndex((l) => l && !isNoDataText(l)) : -1;
}

// ---- the page-side scripts. Each starts with a marker comment so a fake driver can tell them apart. ----

const READ_LIST = String.raw`/*kendo:read*/
var id = arguments[0];
var norm = function (x) { return String(x || '').replace(/\s+/g, ' ').trim(); };
var noDataRe = /^(no\s+(data|result|results|record|records|match|matches|items?)\b|nothing found|not found)/i;
var sel = '#' + id + '_listbox li, .k-animation-container li, ul.k-list li, .k-list-container li';
var els = document.querySelectorAll(sel);
var lines = [];
var noData = false;
for (var i = 0; i < els.length; i++) {
  if (els[i].offsetParent === null) continue;
  var t = norm(els[i].textContent);
  if (!t) continue;
  if (noDataRe.test(t)) { noData = true; continue; }
  lines.push(t);
}
var nd = document.querySelectorAll('.k-nodata, .k-no-data');
for (var j = 0; j < nd.length; j++) { if (nd[j].offsetParent !== null) noData = true; }
var inp = document.getElementById(id);
var wrap = inp && inp.closest ? inp.closest('.k-widget, .k-autocomplete, .k-input') : null;
var busy = false;
if (wrap) {
  busy = !!(wrap.querySelector('.k-i-loading, .k-loading') || /(^|\s)k-loading(\s|$)/.test(wrap.className || ''));
}
return { lines: lines, noData: noData, busy: busy };`;

const CLICK_LINE = String.raw`/*kendo:click*/
var norm = function (x) { return String(x || '').replace(/\s+/g, ' ').trim(); };
var sel = '#' + arguments[0] + '_listbox li, .k-animation-container li, ul.k-list li, .k-list-container li';
var els = document.querySelectorAll(sel);
for (var i = 0; i < els.length; i++) {
  if (els[i].offsetParent === null) continue;
  if (norm(els[i].textContent) === arguments[1]) { els[i].click(); return true; }
}
return false;`;

const RETRIGGER = String.raw`/*kendo:search*/
var el = document.getElementById(arguments[0]);
if (!el) return false;
try {
  var jq = window.jQuery || window.$;
  var w = jq && jq(el).data('kendoAutoComplete');
  if (w && typeof w.search === 'function') { w.search(el.value); return true; }
} catch (e) {}
el.dispatchEvent(new Event('input', { bubbles: true }));
el.dispatchEvent(new Event('keyup', { bubbles: true }));
return false;`;

const READ_VALUE = "/*kendo:value*/ var el = document.getElementById(arguments[0]); return el ? el.value : '';";
const CLEAR_BOX = "/*kendo:clear*/ arguments[0].value = ''; arguments[0].dispatchEvent(new Event('input', { bubbles: true }));";
const FIRE_TYPED = "/*kendo:typed*/ var el = arguments[0]; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('keyup', { bubbles: true }));";

/** The words of the error, by what the list showed. */
function failureText({ label, searchText, matchText, attempts, sawNoData, sawLines, nothingSeen }) {
  const head = `${label}: no suggestion could be selected for "${searchText}" after ${attempts} attempts`;
  if (sawLines.length) {
    const named = sawLines.slice(0, 5).join("; ");
    return `${head} - the dropdown listed ${sawLines.length} other line(s) but none was "${matchText}" (for example: ${named}). Nothing was picked; check that exact make / model exists in the portal.`;
  }
  if (sawNoData && !nothingSeen) {
    return `${head} - the dropdown stayed EMPTY ("No data") every time, even after waiting and searching again, so "${matchText}" is not in the portal's list (or the list did not load). Nothing was picked.`;
  }
  if (sawNoData) {
    return `${head} - the dropdown showed "No data" or nothing at all and never a matching line. Nothing was picked.`;
  }
  return `${head} - no dropdown list appeared at all. Nothing was picked.`;
}

async function selectKendoAutocomplete(driver, inputId, searchText, options = {}) {
  const {
    label = inputId,
    attempts = 3,
    suggestionTimeoutMs = 12000,
    pollMs = 400,
    matchText = searchText,
    // The whole "make model" text finds nothing -> the next attempts type the Make alone and pick the line by its model words.
    fallbackSearchText = "",
    strict = false,
    log = (m) => console.log(m),
  } = options;

  const maxPolls = Math.max(3, Math.ceil(suggestionTimeoutMs / pollMs));
  const retriggerAt = Math.max(2, Math.floor(maxPolls * 0.4));
  let sawNoData = false;
  let sawLines = [];
  let nothingSeen = false;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const typedText = attempt > 1 && fallbackSearchText ? fallbackSearchText : searchText;
    const makeOnly = typedText !== searchText;
    log(`${label} attempt ${attempt}/${attempts}: typing "${typedText}"...`);
    const input = await driver.wait(until.elementLocated(By.id(inputId)), 10000);
    await driver.wait(until.elementIsVisible(input), 5000);
    await driver.wait(until.elementIsEnabled(input), 5000);
    await driver.executeScript("arguments[0].scrollIntoView({block: 'center'});", input);

    // Clear and re-type with events so the autocomplete re-triggers
    await driver.executeScript(CLEAR_BOX, input);
    await driver.sleep(200);
    // a loader still over the page made a plain click fail live (2026-12-29): wait until the box is free, then click again
    await require("./clickWhenFree").clickWhenFree(driver, input, { label: `The ${label} box`, log });
    await input.sendKeys(typedText);
    await driver.executeScript(FIRE_TYPED, input);

    // Watch the list for the whole wait. The Make-alone list holds every model of the make: there a line that does not
    // contain the wanted text is never "the first one" (it would be another vehicle).
    let picked = null;
    let stable = null;
    let attemptLines = [];
    let attemptNoData = false;
    let attemptAny = false;
    let retriggered = false;
    for (let poll = 0; poll < maxPolls && !picked; poll++) {
      const snap = (await driver.executeScript(READ_LIST, inputId)) || {};
      const lines = Array.isArray(snap.lines) ? snap.lines : [];
      if (lines.length) {
        attemptAny = true;
        attemptLines = lines;
        const idx = chooseLine(lines, matchText, { acceptFirst: !strict && !makeOnly });
        if (idx !== -1) {
          // two looks in a row on the same line: the list has stopped redrawing
          if (stable === lines[idx]) {
            picked = lines[idx];
            break;
          }
          stable = lines[idx];
        } else {
          stable = null;
        }
      } else {
        stable = null;
        if (snap.noData) attemptNoData = true;
        if (!retriggered && poll >= retriggerAt) {
          retriggered = true;
          log(`${label}: the list is still empty - searching again once`);
          await driver.executeScript(RETRIGGER, inputId);
        }
      }
      await driver.sleep(pollMs);
    }

    if (!picked) {
      if (attemptLines.length) sawLines = attemptLines;
      if (attemptNoData) sawNoData = true;
      if (!attemptAny && !attemptNoData) nothingSeen = true;
      const why = attemptLines.length
        ? `${attemptLines.length} line(s) but not "${matchText}"`
        : attemptNoData
        ? "the list said No data"
        : "no list appeared";
      log(`⚠️ No usable suggestion for "${typedText}" (${label}, attempt ${attempt}): ${why}`);
      continue;
    }

    let clicked = false;
    try {
      clicked = await driver.executeScript(CLICK_LINE, inputId, picked);
    } catch (clickErr) {
      clicked = false;
    }
    if (!clicked) {
      // The list changed between the look and the click: pick nothing blind - type it again.
      log(`⚠️ ${label}: the list changed before "${picked}" could be clicked (attempt ${attempt}), retrying...`);
      continue;
    }
    await driver.sleep(500);

    // Verify the input actually holds a selection now
    const valueNow = await driver.executeScript(READ_VALUE, inputId);
    if (valueNow && String(valueNow).trim() !== "") {
      if (matchText && !plain(valueNow).includes(plain(matchText)) && !makeOnly) {
        log(`ℹ️ ${label}: the box now reads "${valueNow}" for the line "${picked}"`);
      }
      log(`✅ ${label} selected: "${valueNow}" (attempt ${attempt})`);
      return valueNow;
    }
    log(`⚠️ ${label} input empty after selection (attempt ${attempt}), retrying...`);
  }

  throw new Error(failureText({ label, searchText, matchText, attempts, sawNoData, sawLines, nothingSeen }));
}


module.exports = { selectKendoAutocomplete, chooseLine, isNoDataText, plain, CLICK_LINE, READ_VALUE };
