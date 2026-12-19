/**
 * Form-field helpers for the KSHEMA quote form.
 *
 * The portal is Angular Material, so almost nothing on it is a plain HTML
 * control. A dropdown is a `<mat-select>`, and three things about it break the
 * obvious approach:
 *
 *  1. It is NOT a `<select>`. sendKeys does nothing; the value only changes by
 *     opening the panel and clicking an option.
 *  2. The options are not inside the mat-select. Material renders the panel
 *     into a CDK overlay appended to the END OF <body>, so they have to be
 *     looked for globally after the trigger is clicked.
 *  3. The option ids (`mat-option-2`, `mat-option-3`) are numbered across the
 *     whole app in render order — they shift as soon as another dropdown is
 *     added. Options are matched on their TEXT, never their id.
 *
 * Every helper reports a plain-English reason on failure rather than throwing a
 * Selenium message, because those reasons end up in the policy's error log.
 */
const { By, Key } = require("selenium-webdriver");
const { log, debug, warn } = require("./kshemaLog");
const { isAutomationStop } = require("../../automationStopper");
const { throwIfHeld } = require("../../lib/holdStop");
// one browser call per page read instead of one per element (speed round 2)
const pageReads = require("../../lib/pageReads");

/** The open panel itself — present but empty means "no choices", which is a
 *  different problem from "the dropdown never opened". */
const PANEL_SELECTOR =
  ".cdk-overlay-container div[role='listbox'], .cdk-overlay-container .mat-mdc-select-panel";

/**
 * The search box some panels put above their list.
 *
 *   <input aria-label="Search" placeholder="Search" matinput ...>
 *
 * On these dropdowns the list is EMPTY until something is typed — the Make list
 * has hundreds of manufacturers and the portal will not render them all. So the
 * search term has to go in before the options are worth reading.
 */
const PANEL_SEARCH_SELECTORS = [
  '.cdk-overlay-container input[aria-label="Search"]',
  '.cdk-overlay-container input[placeholder="Search"]',
  '.cdk-overlay-container .mat-mdc-select-panel input[matinput]',
];

/** Where Material puts an open select's options. */
const OPTION_PANEL_SELECTORS = [
  ".cdk-overlay-container div[role='listbox'] mat-option",
  ".cdk-overlay-container mat-option",
  "div.mat-mdc-select-panel mat-option",
  "mat-option",
];

/** The text of a mat-select's current value. */
const SELECT_VALUE_SELECTORS = [
  ".mat-mdc-select-min-line",
  ".mat-mdc-select-value-text",
  ".mat-mdc-select-value",
];

const norm = (s) => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * How long to keep looking for a field before calling it missing.
 *
 * This form reveals itself in stages — a product type brings out the Insured
 * Declared Value, "is it new?" swaps a whole block of fields — and each stage
 * is an Angular re-render plus, often, a fetch. Ten seconds is long enough that
 * a field which is genuinely coming will have arrived, and short enough that a
 * field which is genuinely absent does not hold the job up.
 */
const FIELD_WAIT_MS = 10000;

/**
 * Strip an option down to the words that actually identify a place.
 *
 * The locality list is India Post's, so every entry carries a branch marker —
 * "ARANTANGI S.O", "ALIYANILAI B.O", "MUSLIM STREET B.O". A policy only ever
 * stores "ARANTANGI", so those suffixes have to come off before anything is
 * compared, along with the punctuation that varies between "S.O" and "SO".
 */
const LOCATION_NOISE = new Set([
  "bo", "so", "ho", "po",           // branch / sub / head / post office
  "b", "s", "h", "o",               // what "B.O" leaves behind once split
  "office", "post", "branch", "sub", "head",
]);

/**
 * Noise words are per-LIST, never global.
 *
 * Stripping the post-office markers is right for localities and wrong for
 * everything else: a variant list contains "S.EDITION OBD2B AE DLX", and the
 * location rules would throw away its leading "S" as if it were part of "S.O".
 * So a caller opts into a noise set; by default nothing is discarded.
 */
function textTokens(text, noise = null) {
  return String(text || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((t) => t && !(noise && noise.has(t.toLowerCase())));
}

/**
 * How well does `optionText` answer `wantedText`? 0 = not at all, 100 = exact.
 *
 * Word-based rather than a straight string compare, because the two sides are
 * never written the same way: the policy has "ARANTANGI" and the portal has
 * "ARANTANGI S.O"; the policy has "MUSLIM STREET, ARANTANGI" and the portal has
 * "MUSLIM STREET B.O".
 *
 * Scored from BOTH directions on purpose. Only counting how much of the wanted
 * text appears in the option would rank "ARANTANGI FORT S.O" as highly as
 * "ARANTANGI S.O" for a policy that just says "ARANTANGI" — the extra word in
 * the option has to cost something, or the automation quietly picks the wrong
 * post office.
 *
 * Exported so it can be reasoned about and tested on its own.
 */
function scoreTextMatch(optionText, wantedText, noise = null) {
  const want = textTokens(wantedText, noise);
  const opt = textTokens(optionText, noise);
  if (!want.length || !opt.length) return 0;

  const wantJoined = want.join(" ");
  const optJoined = opt.join(" ");
  if (wantJoined === optJoined) return 100;

  let matched = 0;
  const unusedOpt = [...opt];
  for (const w of want) {
    const exactAt = unusedOpt.indexOf(w);
    if (exactAt !== -1) {
      matched += 1;
      unusedOpt.splice(exactAt, 1);
      continue;
    }
    // A shortened or slightly different spelling still counts, but for less.
    const partialAt = unusedOpt.findIndex(
      (o) => (o.length >= 4 && w.startsWith(o)) || (w.length >= 4 && o.startsWith(w))
    );
    if (partialAt !== -1) {
      matched += 0.7;
      unusedOpt.splice(partialAt, 1);
    }
  }

  if (!matched) return 0;

  // Half for "the option is explained by the policy" (penalises an option with
  // extra words), half for "the policy is covered by the option".
  const optionCoverage = matched / opt.length;
  const wantedCoverage = matched / want.length;
  return Math.round(optionCoverage * 50 + wantedCoverage * 50);
}

/**
 * Pick the closest option, or null when nothing is close enough.
 *
 * @param {string[]} optionTexts
 * @param {string} wantedText
 * @param {number} minScore - below this the guess is not worth making; a wrong
 *   locality on a policy is worse than an honest failure the operator can fix.
 * @returns {{index: number, text: string, score: number}|null}
 */
function pickBestMatch(optionTexts, wantedText, minScore = 45, noise = null) {
  let best = null;
  optionTexts.forEach((text, index) => {
    const score = scoreTextMatch(text, wantedText, noise);
    if (score > 0 && (!best || score > best.score)) best = { index, text, score };
  });
  return best && best.score >= minScore ? best : null;
}

/**
 * The index of an option that is NOT `avoidText`, or -1 when there is none.
 *
 * Used to flip a dropdown away from a value and back (the slow-portal recovery
 * in kshemaSlowFields.js). Anything the field's own fuzzy pick would take for
 * `avoidText` is skipped, and so is a "-- Select --" placeholder. A liability
 * option is preferred — that is the one a person flips to — and otherwise the
 * first remaining option is used.
 */
function pickOtherOption(optionTexts, avoidText) {
  const candidates = [];
  optionTexts.forEach((text, index) => {
    const t = norm(text);
    if (!t) return;
    if (/^[-\s]*(select|choose|please select)\b/.test(t)) return;
    if (avoidText && scoreTextMatch(text, avoidText) >= 80) return;
    candidates.push({ index, t });
  });
  if (!candidates.length) return -1;
  const liability = candidates.find((c) => /liab|\btp only\b/.test(c.t)); // "5 Years TP Only" since December 2026
  return (liability || candidates[0]).index;
}

/** Click, falling back to a JS click when Material's ripple eats the event. */
async function clickElement(driver, element, label) {
  await driver.executeScript("arguments[0].scrollIntoView({block:'center'});", element);
  try {
    await element.click();
  } catch (e) {
    throwIfHeld(driver);
    warn(`   Normal click on ${label} was intercepted, using a JS click`);
    await driver.executeScript("arguments[0].click();", element);
  }
}

/** CSS cannot match on text, so a selector starting with // is run as XPath. */
const asLocator = (selector) =>
  selector.trim().startsWith("//") || selector.trim().startsWith("(")
    ? By.xpath(selector)
    : By.css(selector);

/**
 * One pass over the selectors, no waiting. Asked in ONE browser call (lib/pageReads.js: same selectors, same order,
 * selenium's own isDisplayed); when that call cannot run, the selectors are tried one by one exactly as before.
 */
async function findVisibleOnce(driver, selectors, root = null) {
  if (driver && typeof driver.executeScript === "function") {
    try {
      return await pageReads.findFirstShown(driver, selectors, root);
    } catch (e) {
      /* one call per selector / element below */
    }
  }
  for (const selector of selectors) {
    let elements = [];
    try {
      const locator = asLocator(selector);
      elements = root
        ? await root.findElements(locator)
        : await driver.findElements(locator);
    } catch (e) {
      continue;
    }
    for (const el of elements) {
      try {
        if (await el.isDisplayed()) return { element: el, selector };
      } catch (e) { }
    }
  }
  return { element: null, selector: null };
}

/**
 * First visible element matching any selector — WAITING for it to appear.
 *
 * The wait is the whole point. This form reveals itself in stages: choosing a
 * product type brings out the Insured Declared Value, answering "new vehicle"
 * rearranges what is asked, and the Make/Model/Variant selects are built from
 * lists the portal fetches. A single look reports "not on the page" for a field
 * that renders 300ms later, which is exactly how Make, Model, Variant and
 * Invoice Date all came back missing on a form that plainly had them.
 *
 * Accepts XPath as well as CSS so a control with no `data-iid` can still be
 * anchored to something stable — its visible placeholder text.
 */
async function findVisible(driver, selectors, root = null, timeoutMs = FIELD_WAIT_MS) {
  const deadline = Date.now() + timeoutMs;
  let found = await findVisibleOnce(driver, selectors, root);
  while (!found.element && Date.now() < deadline) {
    await driver.sleep(150); // old: 300 ms between looks - a field drawn late is used sooner (speed round 4)
    found = await findVisibleOnce(driver, selectors, root);
  }
  return found;
}

/**
 * A field is still missing after its normal wait: give its recovery the tries
 * it declares, looking for the field again after each one.
 *
 * The portal is slow to render a field that depends on an earlier answer (the
 * Insured Declared Value after the Product Type, the year dropdown after the PA
 * checkbox). Waiting longer does not always help — switching the earlier answer
 * away and back does — so a field can carry a `recover` object, built in
 * kshemaSlowFields.js:
 *
 *   { tries, waitMs, run({driver, n, tries, fieldLabel}) -> {recovered, note?},
 *     explain({tried, waitMs, outcomes}) -> sentence }
 *
 * `tries` is 0 while the recovery is switched off, so nothing here runs then.
 * The recovery object holds NO per-job state: two jobs run in one process.
 *
 * @returns {Promise<{found, explain: string, tried: number}>} `explain` is a
 *   sentence for the end of the operator's message (no colon in it — the
 *   message formatter keeps only the text after the last one), "" when no
 *   recovery was tried.
 */
async function findAfterRecovery(driver, selectors, label, recover) {
  const out = { found: { element: null, selector: null }, explain: "", tried: 0 };
  if (!recover || typeof recover.run !== "function") return out;
  const tries = Math.max(0, Number(recover.tries) || 0);
  if (!tries) return out;
  const waitMs = Number(recover.waitMs) > 0 ? Number(recover.waitMs) : FIELD_WAIT_MS;
  const outcomes = [];

  for (let n = 1; n <= tries; n++) {
    let outcome;
    try {
      outcome = await recover.run({ driver, n, tries, fieldLabel: label });
    } catch (e) {
      if (isAutomationStop(e)) throw e;
      const firstLine = String((e && e.message) || e).split("\n")[0].replace(/:/g, " -");
      outcome = { recovered: false, note: `the recovery stopped (${firstLine})` };
    }
    outcome = outcome || { recovered: false };
    outcomes.push(outcome);
    out.tried = n;
    if (!outcome.recovered) break;

    out.found = await findVisible(driver, selectors, null, waitMs);
    if (out.found.element) {
      log(`   ✓ "${label}" showed up after the recovery (try ${n}/${tries})`);
      return out;
    }
  }

  if (typeof recover.explain === "function") {
    try {
      out.explain = String(recover.explain({ tried: out.tried, waitMs, outcomes }) || "");
    } catch (e) { }
  }
  return out;
}

/**
 * Log every dropdown and input the page is actually showing.
 *
 * Called when a field cannot be found, so the log answers "then what IS there?"
 * instead of leaving the next step to guesswork. A selector written against a
 * placeholder the portal has since reworded fails silently otherwise — this
 * turns that into a visible mismatch.
 */
async function dumpAvailableControls(driver, label) {
  throwIfHeld(driver);
  try {
    warn(`   "${label}" not found — here is what the page is showing:`);

    const selects = await driver.findElements(By.css("mat-select"));
    const shown = [];
    for (const sel of selects) {
      try {
        if (!(await sel.isDisplayed())) continue;
        const iid = (await sel.getAttribute("data-iid")) || "-";
        const text = ((await sel.getText()) || "").replace(/\s+/g, " ").trim();
        shown.push(`data-iid=${iid} text="${text}"`);
      } catch (e) { }
    }
    debug(`      ${shown.length} dropdown(s): ${shown.join(" | ") || "none"}`);

    const inputs = await driver.findElements(By.css("input"));
    const boxes = [];
    for (const input of inputs) {
      try {
        if (!(await input.isDisplayed())) continue;
        const iid = (await input.getAttribute("data-iid")) || "-";
        const ph = (await input.getAttribute("placeholder")) || "-";
        boxes.push(`data-iid=${iid} placeholder="${ph}"`);
      } catch (e) { }
    }
    debug(`      ${boxes.length} input(s): ${boxes.join(" | ") || "none"}`);
  } catch (e) {
    warn(`   Could not list the page's controls: ${e.message}`);
  }
}

// readMatSelectValue inside the page in ONE call: the selectors in order, inside the mat-select; the first SHOWN
// element (selenium's own isDisplayed - getText gives "" for a hidden one) with text wins.
const MAT_SELECT_VALUE_SCRIPT = `${pageReads.IS_SHOWN}${pageReads.FIND_ALL}
  var root = arguments[0];
  var selectors = arguments[1] || [];
  if (!root) return "";
  for (var i = 0; i < selectors.length; i++) {
    try {
      var els = root.querySelectorAll(selectors[i]);
      for (var j = 0; j < els.length; j++) {
        try {
          var text = isShown(els[j]) ? textOf(els[j]).trim() : "";
          if (text) return text;
        } catch (e) {}
      }
    } catch (e) {}
  }
  return "";
`;

/** What a mat-select currently displays, or "" when it is empty. */
async function readMatSelectValue(driver, selectElement) {
  // ONE browser call (speed round 3); when it cannot run, the selectors are read one by one below, as before.
  if (selectElement && driver && typeof driver.executeScript === "function") {
    try {
      const text = await driver.executeScript(MAT_SELECT_VALUE_SCRIPT, selectElement, SELECT_VALUE_SELECTORS);
      if (typeof text === "string") return text.trim();
    } catch (e) {
      /* one call per selector / element below */
    }
  }
  for (const selector of SELECT_VALUE_SELECTORS) {
    try {
      const els = await selectElement.findElements(By.css(selector));
      for (const el of els) {
        const text = (await el.getText()).trim();
        if (text) return text;
      }
    } catch (e) { }
  }
  return "";
}

/**
 * Close an open option panel.
 *
 * Matters on the failure path: Material's panel comes with a full-screen
 * backdrop, so a panel left open makes every later field unclickable — one
 * bad dropdown would cascade into "nothing on this form works".
 */
async function closeOverlay(driver) {
  try {
    await driver.actions().sendKeys(Key.ESCAPE).perform();
  } catch (e) {
    try {
      await driver.executeScript(
        "document.querySelector('.cdk-overlay-backdrop')?.click();"
      );
    } catch (e2) { }
  }
}

/**
 * Type into an open panel's search box, if it has one.
 *
 * @returns {Promise<boolean>} whether a search box was found and used
 */
async function searchInPanel(driver, term) {
  const box = await findVisible(driver, PANEL_SEARCH_SELECTORS, null, 4000);
  if (!box.element) return false;
  try {
    await box.element.clear();
    // Some search boxes only re-filter on a real keystroke, so the text is
    // typed rather than set.
    await box.element.sendKeys(String(term || ""));
    // The list is filtered client-side or fetched — either way it needs a beat. (2026-11-23: still up to the same
    // 800 ms, but no longer than it takes until every option on show contains what was typed - the filter has run.)
    await waitForFilteredList(driver, term, 800);
    return true;
  } catch (e) {
    warn(`   Could not type into the dropdown's search box: ${e.message}`);
    return false;
  }
}

/**
 * The visible text of each element - same order and count as `els`, trimmed, "" for one that is not shown.
 *
 * 2026-11-23: on the server one KSHEMA run read a Make list one option at a time - 2,143 browser calls, 49 s. Now
 * the whole list costs ONE call (lib/pageReads.js: selenium's own isDisplayed decides "shown", innerText with a
 * non-breaking space as a space gives the text). When that call cannot run (a fake driver in a test, a page that is
 * changing under it) it falls back to one getText per element - exactly the old way, so a pick is never decided
 * differently.
 */
async function readTextsAtOnce(driver, els) {
  if (!els || !els.length) return [];
  try {
    if (driver && typeof driver.executeScript === "function") return await pageReads.readTexts(driver, els);
  } catch (e) {
    /* one call per element below */
  }
  const texts = [];
  for (const el of els) {
    try {
      texts.push((await el.getText()).trim());
    } catch (e) {
      texts.push("");
    }
  }
  return texts;
}

// The texts of the options on show (the first option selector that matches anything; "" for one not shown).
const SHOWN_OPTION_TEXTS_SCRIPT = `${pageReads.IS_SHOWN}${pageReads.FIND_ALL}
  var optionSelectors = arguments[0] || [];
  for (var k = 0; k < optionSelectors.length; k++) {
    try {
      var els = document.querySelectorAll(optionSelectors[k]);
      if (!els.length) continue;
      return Array.prototype.map.call(els, function (el) {
        try { return isShown(el) ? textOf(el) : ""; } catch (e) { return ""; }
      });
    } catch (e) {}
  }
  return [];
`;

/**
 * After typing in a panel's search box: wait up to `maxMs` (the old fixed pause), but stop as soon as every option on
 * show contains the typed term - the portal's filter has then been applied. An empty term, a page that cannot be
 * read, or a list that does not look filtered: the whole `maxMs` is waited, exactly as before.
 * @returns {Promise<boolean>} true when it stopped early
 */
async function waitForFilteredList(driver, term, maxMs) {
  const wanted = norm(term);
  const until = Date.now() + maxMs;
  if (wanted && driver && typeof driver.executeScript === "function") {
    while (Date.now() < until) {
      await driver.sleep(100);
      let texts = null;
      try {
        texts = await driver.executeScript(SHOWN_OPTION_TEXTS_SCRIPT, OPTION_PANEL_SELECTORS);
      } catch (e) {
        texts = null;
      }
      if (!Array.isArray(texts)) break;
      const shown = texts.map((t) => norm(t)).filter(Boolean);
      if (shown.length && shown.every((t) => t.includes(wanted))) return true;
    }
  }
  const left = until - Date.now();
  if (left > 0) await driver.sleep(left);
  return false;
}

// collectOptions' look, inside the page in ONE call: is an option panel shown (asked only until one was - selenium's
// own isDisplayed), and the elements of the FIRST option selector that matches anything (shown or not, as
// findElements gave them).
const COLLECT_OPTIONS_SCRIPT = `${pageReads.IS_SHOWN}
  var panelSelector = arguments[0];
  var optionSelectors = arguments[1] || [];
  var askPanel = arguments[2] === true;
  var panelOpened = false;
  if (askPanel) {
    try {
      var panels = document.querySelectorAll(panelSelector);
      for (var i = 0; i < panels.length; i++) {
        try {
          if (isShown(panels[i])) { panelOpened = true; break; }
        } catch (e) {}
      }
    } catch (e) {}
  }
  for (var k = 0; k < optionSelectors.length; k++) {
    try {
      var els = document.querySelectorAll(optionSelectors[k]);
      if (els.length) return { panelOpened: panelOpened, options: Array.prototype.slice.call(els) };
    } catch (e) {}
  }
  return { panelOpened: panelOpened, options: [] };
`;

/**
 * Watch for an open panel and the options inside it.
 *
 * Returns as soon as options appear, so the caller can wait a long time for a
 * slow list without paying that wait on every dropdown.
 */
async function collectOptions(driver, timeoutMs) {
  let options = [];
  let panelOpened = false;
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    // ONE browser call per look (speed round 3); when it cannot run, this look is made one call at a time below.
    if (driver && typeof driver.executeScript === "function") {
      let res = null;
      try {
        res = await driver.executeScript(COLLECT_OPTIONS_SCRIPT, PANEL_SELECTOR, OPTION_PANEL_SELECTORS, !panelOpened);
      } catch (e) {
        res = null;
      }
      if (res && typeof res === "object" && Array.isArray(res.options)) {
        if (res.panelOpened === true) panelOpened = true;
        if (res.options.length) {
          options = res.options;
          break;
        }
        await driver.sleep(100); // old: 200 ms between looks (speed round 4)
        continue;
      }
    }
    if (!panelOpened) {
      try {
        const panels = await driver.findElements(By.css(PANEL_SELECTOR));
        for (const panel of panels) {
          if (await panel.isDisplayed()) {
            panelOpened = true;
            break;
          }
        }
      } catch (e) { }
    }
    for (const selector of OPTION_PANEL_SELECTORS) {
      try {
        const els = await driver.findElements(By.css(selector));
        if (els.length) {
          options = els;
          break;
        }
      } catch (e) { }
    }
    if (options.length) break;
    await driver.sleep(200);
  }

  return { options, panelOpened };
}

/**
 * How long an open list whose choices ALL read blank is given to finish drawing them, and how often it is looked at.
 *
 * Why (2026-11-27, policy OP911217797660): KSHEMA's list panel fades in from opacity 0, and an option that is still
 * see-through reads "" (selenium's own visibility rule - getText reads it blank too, checked in real Chrome). Since the
 * speed rounds (2026-11-23) the list is read ~40 ms after the click, so on the slow server it was read mid-fade and the
 * run stopped with "the portal offered: nothing" while the screenshot a moment later showed the list full. 207 KSHEMA
 * runs before the speed rounds had none of these; 66 runs after had 18 (Pin code Locality, Product Type -> IDV,
 * Customer Category, PA reason).
 */
const LIST_DRAW_WAIT_MS = 5000;
const LIST_DRAW_LOOK_MS = 150;

/**
 * The texts of an open list's options, read only once the list is drawn.
 *
 * Any text readable on the first read = returned at once (the normal path: no extra call, no pause). Only when EVERY
 * option reads blank: look again every LIST_DRAW_LOOK_MS - the options re-found (the list may be re-rendered) and read -
 * until one has a text or `waitMs` has passed. Still blank then = returned blank (`blank: true`), and the caller fails
 * as before, with a sentence that says the list could not be read.
 *
 * @returns {Promise<{options: Array, texts: string[], waitedMs: number, blank?: boolean}>}
 */
async function readDrawnOptions(driver, options, label, waitMs = LIST_DRAW_WAIT_MS) {
  let texts = await readTextsAtOnce(driver, options);
  if (!options || !options.length || texts.some(Boolean)) return { options, texts, waitedMs: 0 };

  const started = Date.now();
  log(`   … "${label}" list is open but its ${options.length} choice(s) are not drawn yet - waiting up to ${Math.round(waitMs / 1000)}s`);
  while (Date.now() - started < waitMs) {
    await driver.sleep(LIST_DRAW_LOOK_MS);
    const again = await collectOptions(driver, 1000);
    if (again.options.length) options = again.options;
    texts = await readTextsAtOnce(driver, options);
    if (texts.some(Boolean)) {
      const waitedMs = Date.now() - started;
      log(`   ✓ "${label}" list drawn after ${(waitedMs / 1000).toFixed(1)}s`);
      return { options, texts, waitedMs };
    }
  }
  return { options, texts, waitedMs: Date.now() - started, blank: true };
}

/** The operator sentence for a list that stayed blank (no colon - beautifyError keeps only what follows the last one). */
function unreadableListReason(label, count, waitMs) {
  return (
    `the "${label}" list opened with ${count} choice${count === 1 ? "" : "s"} but their names could not be read ` +
    `in ${Math.round(waitMs / 1000)} seconds (the list was still being drawn) - run the policy again`
  );
}

/**
 * Set an Angular Material dropdown to a given option.
 *
 * @param {string[]} selectSelectors - how to find the <mat-select>, most
 *   specific first. Prefer the portal's own `data-iid` attribute.
 * @param {string|string[]} optionText - what to choose. With `fuzzy` off this
 *   must be the option's text. With it on this is what we are looking FOR, and
 *   the closest option wins; pass an ARRAY to try several candidates in
 *   priority order — the first one that finds a match is used.
 * @param {string} label - the field's name, for logs and error messages
 * @param {Object} [opts]
 * @param {boolean} [opts.fuzzy] - match on words instead of the whole string.
 *   For lists the portal writes differently from the way a policy stores it —
 *   the locality list is India Post's ("ARANTANGI S.O") while the policy just
 *   says "ARANTANGI".
 * @param {number} [opts.minScore] - how close a fuzzy match has to be
 * @param {Set<string>} [opts.noise] - words to ignore when comparing. Pass
 *   LOCATION_NOISE for a list of post offices; leave it out for anything else.
 * @param {string} [opts.emptyReason] - what it MEANS when the list opens with
 *   nothing in it. Worth setting on any dropdown the portal fills from an
 *   earlier answer.
 * @param {number} [opts.emptyRetryMs] - how long to keep waiting when the list
 *   opens empty before giving up. A list the portal fetches (localities for a
 *   pin code) is regularly not there on the first look.
 * @param {boolean} [opts.searchable] - the panel carries a search box and its
 *   list only fills in once something is typed there.
 * @param {string|string[]} [opts.searchTerm] - what to TYPE into that search box,
 *   when it differs from what is being matched. An ARRAY gives each fuzzy
 *   candidate its own search text (same order; a missing one = the candidate
 *   itself). The RTO list needs this (owner 2026-12-04): "TN55-ARANTHANGI" is
 *   typed first, as the portal writes the row; only when the portal finds
 *   nothing for it (the city spelt differently) is the code alone typed and the
 *   row picked by its city - the code alone does not identify a row, the
 *   portal has AP40-VIJAYAWADA, AP40-CHITTOOR and AP40-KADAPA.
 * @param {Function} [opts.beforeClose] - awaited while the panel is STILL OPEN,
 *   just before it is dismissed on a failure. This is the only moment a
 *   screenshot can show the open dropdown, which for an empty list is the whole
 *   of the evidence.
 * @param {Function} [opts.onOptionsRead] - awaited once with the texts of the
 *   options the open panel lists, before any matching (so also when nothing
 *   matches). The Pin code Locality field saves them in the master. A throw is
 *   only logged: the pick goes on.
 * @returns {Promise<{ok, value, reason, matchedScore?}>}
 */
async function selectMatOption(driver, selectSelectors, optionText, label, opts = {}) {
  const {
    fuzzy = false,
    minScore = 45,
    emptyReason = null,
    emptyRetryMs = 5000,
    searchable = false,
    searchTerm = null,
    noise = null,
    beforeClose = null,
    recover = null,
    onOptionsRead = null,
    drawWaitMs = LIST_DRAW_WAIT_MS,
  } = opts;

  // Give the caller its one chance to photograph the open panel, then dismiss
  // it. Dismissing matters even on a failure: Material's backdrop covers the
  // whole page, so a panel left open makes every field after this one
  // unclickable.
  const closePanel = async (why) => {
    if (beforeClose) {
      try {
        await beforeClose(why);
      } catch (e) {
        warn(`   Could not capture the open "${label}" dropdown: ${e.message}`);
      }
    }
    await closeOverlay(driver);
  };
  const want = norm(Array.isArray(optionText) ? optionText[0] : optionText);

  let found = await findVisible(driver, selectSelectors);
  let recoveryNote = "";
  // Slow portal: a field that depends on an earlier answer can be missing after
  // the normal wait. Its recovery (kshemaSlowFields.js) acts and it is looked
  // for again — only when the field declares one and the switch is on.
  if (!found.element && recover) {
    const again = await findAfterRecovery(driver, selectSelectors, label, recover);
    found = again.found;
    recoveryNote = again.explain;
  }
  if (!found.element) {
    await dumpAvailableControls(driver, label);
    return {
      ok: false,
      value: null,
      reason: `the "${label}" dropdown was not on the page${recoveryNote ? ` ${recoveryNote}` : ""}`,
    };
  }

  // Already right? Material re-renders the panel on every open, so skipping a
  // no-op is not just faster — it avoids a needless chance to leave an overlay
  // stuck open over the rest of the form.
  const current = await readMatSelectValue(driver, found.element);
  if (norm(current) === want) {
    log(`   ✓ ${label} already set to "${current}"`);
    return { ok: true, value: current, reason: null };
  }

  try {
    await clickElement(driver, found.element, `the "${label}" dropdown`);
  } catch (e) {
    return {
      ok: false,
      value: current || null,
      reason: `the "${label}" dropdown could not be opened`,
    };
  }

  // The panel animates in, and a list the portal is still fetching arrives
  // later still — poll rather than assuming either is ready.
  let { options, panelOpened } = await collectOptions(driver, FIELD_WAIT_MS);

  // Opened but empty: the portal has not answered yet. Wait it out with the
  // panel still open — Material's list is bound to the data, so options appear
  // in place as soon as they arrive — then close and reopen once in case this
  // portal only fills the list when the panel is opened.
  // A searchable panel is EMPTY until something is typed — that is how it is
  // meant to work, so skip the "waiting for data" retry and go straight to
  // searching.
  if (!options.length && panelOpened && searchable) {
    debug(`   … "${label}" list waits for a search term`);
  } else if (!options.length && panelOpened && emptyRetryMs > 0) {
    debug(`   … "${label}" list is empty, waiting ${emptyRetryMs / 1000}s for the portal`);
    const waited = await collectOptions(driver, emptyRetryMs);
    options = waited.options;

    if (!options.length) {
      debug(`   … reopening "${label}" to try once more`);
      await closeOverlay(driver);
      await driver.sleep(500);
      try {
        await clickElement(driver, found.element, `the "${label}" dropdown`);
      } catch (e) { }
      const reopened = await collectOptions(driver, emptyRetryMs);
      options = reopened.options;
      panelOpened = panelOpened || reopened.panelOpened;
    }
  }

  // A panel that never opened is usually a click that landed mid-re-render.
  // One more try costs a second and rescues a slow page.
  if (!options.length && !panelOpened) {
    debug(`   … "${label}" did not open, clicking it once more`);
    await closeOverlay(driver);
    await driver.sleep(600);
    try {
      await clickElement(driver, found.element, `the "${label}" dropdown`);
    } catch (e) { }
    const retried = await collectOptions(driver, FIELD_WAIT_MS);
    options = retried.options;
    panelOpened = panelOpened || retried.panelOpened;
  }

  if (!options.length && !(searchable && panelOpened)) {
    await closePanel(panelOpened ? "empty" : "did-not-open");
    // These are two different problems and they need two different answers.
    // A panel that opened EMPTY means the portal has nothing to offer — for a
    // list the portal builds from an earlier answer (localities come from the
    // pin code) that points at the earlier answer being wrong, not at the
    // dropdown being broken. Saying "the dropdown would not open" there would
    // send the operator looking in completely the wrong place.
    return {
      ok: false,
      value: current || null,
      reason: panelOpened
        ? emptyReason || `the "${label}" dropdown had no choices to offer`
        : `the "${label}" dropdown did not open its list of choices`,
      panelWasEmpty: panelOpened,
    };
  }

  // The texts of the options on show, read once the list is drawn (one browser call for the whole list; an all-blank
  // list - still fading in - is looked at again for up to drawWaitMs, see readDrawnOptions).
  const drawn = await readDrawnOptions(driver, options, label, drawWaitMs);
  options = drawn.options;
  let seen = drawn.texts;

  // The list the open panel shows is handed on once, BEFORE any matching, so it is known on a match and on a miss
  // (the Pin code Locality names go to the master). Whatever it does, the pick below goes on exactly as before.
  if (onOptionsRead && seen.some(Boolean)) {
    try {
      await onOptionsRead(seen.filter(Boolean));
    } catch (e) {
      if (isAutomationStop(e)) throw e;
      debug(`   · ${label}: the list could not be passed on (${String((e && e.message) || e).split("\n")[0]})`);
    }
  }

  let target = null;
  let matchedScore = null;
  let matchedCandidate = null;
  let triedCandidates = [];

  if (fuzzy) {
    // Candidates are tried in the order given, and the FIRST that matches wins
    // rather than the best-scoring one overall. The order carries meaning the
    // score cannot see: an address is split into parts on purpose, and the
    // caller decided which part is the likeliest locality.
    const candidates = (Array.isArray(optionText) ? optionText : [optionText])
      .map((c) => String(c || "").trim())
      .filter(Boolean);

    // Each candidate's own search text: searchTerm[i] when an array is given (the RTO: code-city, then the code), else
    // the one searchTerm, else the candidate itself. Paired with the candidate BEFORE empty ones are dropped.
    const termOf = (i, candidate) => {
      if (Array.isArray(searchTerm)) return String(searchTerm[i] || "").trim() || candidate;
      return searchTerm || candidate;
    };
    const paired = (Array.isArray(optionText) ? optionText : [optionText])
      .map((c, i) => ({ candidate: String(c || "").trim(), term: null, i }))
      .filter((p) => p.candidate)
      .map((p) => ({ ...p, term: termOf(p.i, p.candidate) }));

    for (const { candidate, term } of paired) {
      // A searchable panel shows only what matches what is typed, so each
      // candidate needs its own search — the list from the previous one says
      // nothing about this one.
      if (searchable) {
        const searched = await searchInPanel(driver, term);
        if (searched) {
          const refreshed = await collectOptions(driver, FIELD_WAIT_MS);
          if (refreshed.options.length) {
            const again = await readDrawnOptions(driver, refreshed.options, label, drawWaitMs);
            options = again.options;
            seen = again.texts;
          } else {
            debug(`   · ${label}: the portal found nothing for "${term}"`);
            continue;
          }
        }
      }

      const best = pickBestMatch(seen, candidate, minScore, noise);
      if (best) {
        target = { option: options[best.index], text: best.text };
        matchedScore = best.score;
        matchedCandidate = candidate;
        debug(`   ~ ${label}: "${candidate}" → "${best.text}" (match ${best.score}%)`);
        break;
      }
      debug(`   · ${label}: nothing close to "${candidate}"`);
    }
    triedCandidates = candidates;
  } else {
    if (searchable) {
      const searched = await searchInPanel(driver, (Array.isArray(searchTerm) ? searchTerm[0] : searchTerm) || optionText);
      if (searched) {
        const refreshed = await collectOptions(driver, FIELD_WAIT_MS);
        if (refreshed.options.length) {
          const again = await readDrawnOptions(driver, refreshed.options, label, drawWaitMs);
          options = again.options;
          seen = again.texts;
        }
      }
    }
    // Exact text first, then a contains-match. Exact avoids picking "Individual
    // Corporate" when "Individual" was asked for; contains covers an option
    // whose label carries an extra suffix.
    for (const pass of ["exact", "contains"]) {
      for (let i = 0; i < seen.length; i++) {
        const t = norm(seen[i]);
        if ((pass === "exact" && t === want) || (pass === "contains" && t && t.includes(want))) {
          target = { option: options[i], text: seen[i] };
          break;
        }
      }
      if (target) break;
    }
  }

  if (!target) {
    await closePanel("no-match");
    // Choices on show but not one of them readable: the list never finished drawing - not a "no match".
    if (seen.length && !seen.some(Boolean)) {
      return { ok: false, value: current || null, reason: unreadableListReason(label, seen.length, drawWaitMs), listNotDrawn: true };
    }
    return {
      ok: false,
      value: current || null,
      reason: fuzzy
        ? `none of ${triedCandidates.map((c) => `"${c}"`).join(", ")} was close ` +
          `enough to anything in the "${label}" list ` +
          `(the portal offered: ${seen.filter(Boolean).join(", ") || "nothing"})`
        : `"${optionText}" was not one of the choices for "${label}" ` +
          `(the portal offered: ${seen.filter(Boolean).join(", ") || "nothing"})`,
    };
  }

  try {
    await clickElement(driver, target.option, `the "${target.text}" option`);
  } catch (e) {
    await closePanel("click-failed");
    return {
      ok: false,
      value: current || null,
      reason: `the "${target.text}" choice for "${label}" could not be clicked`,
    };
  }

  // Read the value back. Material's click can land on the ripple layer instead
  // of the option, which looks like it worked and leaves the field unchanged.
  // On a fuzzy pick the field will read back the OPTION's wording, not what was
  // asked for, so it is checked against the option that was actually clicked.
  const expected = fuzzy ? norm(target.text) : want;
  // 2026-11-23: read every 100 ms instead of once after a fixed 400 ms - see readBackChoice. The decision below is
  // the same one as before, on the reading it returns.
  const after = await readBackChoice(driver, selectSelectors, found.element, expected);
  if (norm(after) !== expected && !norm(after).includes(expected)) {
    return {
      ok: false,
      value: after || null,
      reason:
        `"${label}" still shows "${after || "nothing"}" after choosing ` +
        `"${optionText}"`,
    };
  }

  log(`   ✓ ${label} set to "${after}"`);
  return { ok: true, value: after, reason: null, matchedScore, matchedCandidate };
}

/**
 * What a mat-select shows after an option was clicked. Read every `stepMs`, the select re-found each time (choosing an
 * option re-renders this form, and reading a detached mat-select gives "" — which would report a selection that
 * plainly worked as a failure). Returns as soon as TWO readings in a row show `expected` (a re-render right after the
 * click shows up in the second one); otherwise it reads until `minMs` (the old fixed pause) have passed and returns
 * that reading, so a miss is decided exactly as before. Never reads past `maxMs`.
 */
async function readBackChoice(driver, selectSelectors, fallbackElement, expected, { minMs = 400, maxMs = 1000, stepMs = 100 } = {}) {
  const shows = (v) => norm(v) === expected || norm(v).includes(expected);
  const started = Date.now();
  let after = "";
  let seenOnce = false;
  for (;;) {
    await driver.sleep(stepMs);
    const verifyAgainst = (await findVisible(driver, selectSelectors, null, 3000)).element || fallbackElement;
    after = await readMatSelectValue(driver, verifyAgainst);
    const elapsed = Date.now() - started;
    if (shows(after)) {
      if (seenOnce) return after;
      seenOnce = true;
    } else {
      seenOnce = false;
      if (elapsed >= minMs) return after;
    }
    if (elapsed >= maxMs) return after;
  }
}

/**
 * Switch a dropdown to an option that is NOT `avoid` — the first half of the
 * "switch away and back" recovery for a field the portal is slow to reveal.
 *
 * Opens the panel, reads every option, clicks the one pickOtherOption chooses
 * and reads the value back. Nothing is typed, nothing is searched: it is for
 * the short fixed lists (Product Type) where every option is rendered at once.
 *
 * @param {string[]} selectSelectors
 * @param {Object} opts
 * @param {string} opts.avoid - the value to move away from
 * @param {string} [opts.label]
 * @returns {Promise<{ok, value, reason, chose?}>}
 */
async function selectOtherMatOption(driver, selectSelectors, opts = {}) {
  const { avoid = "", label = "dropdown", drawWaitMs = LIST_DRAW_WAIT_MS } = opts;

  const found = await findVisible(driver, selectSelectors);
  if (!found.element) {
    return { ok: false, value: null, reason: `the "${label}" dropdown was not on the page` };
  }
  const current = await readMatSelectValue(driver, found.element);

  try {
    await clickElement(driver, found.element, `the "${label}" dropdown`);
  } catch (e) {
    return { ok: false, value: current || null, reason: `the "${label}" dropdown could not be opened` };
  }

  const collected = await collectOptions(driver, FIELD_WAIT_MS);
  const { panelOpened } = collected;
  let options = collected.options;
  if (!options.length) {
    await closeOverlay(driver);
    return {
      ok: false,
      value: current || null,
      reason: panelOpened
        ? `the "${label}" dropdown had no choices to offer`
        : `the "${label}" dropdown did not open its list of choices`,
    };
  }

  // Read once the list is drawn (an all-blank list - still fading in - is looked at again, see readDrawnOptions).
  const drawn = await readDrawnOptions(driver, options, label, drawWaitMs);
  options = drawn.options;
  const texts = drawn.texts;
  if (drawn.blank) {
    await closeOverlay(driver);
    return { ok: false, value: current || null, reason: unreadableListReason(label, texts.length, drawWaitMs), listNotDrawn: true };
  }

  const index = pickOtherOption(texts, avoid);
  if (index < 0) {
    await closeOverlay(driver);
    return {
      ok: false,
      value: current || null,
      reason:
        `the "${label}" dropdown offered nothing other than "${avoid}" ` +
        `(it offered: ${texts.filter(Boolean).join(", ") || "nothing"})`,
    };
  }

  try {
    await clickElement(driver, options[index], `the "${texts[index]}" option`);
  } catch (e) {
    await closeOverlay(driver);
    return {
      ok: false,
      value: current || null,
      reason: `the "${texts[index]}" choice for "${label}" could not be clicked`,
    };
  }

  await driver.sleep(400);
  const verifyAgainst =
    (await findVisible(driver, selectSelectors, null, 3000)).element || found.element;
  const after = await readMatSelectValue(driver, verifyAgainst);
  const expected = norm(texts[index]);
  if (norm(after) !== expected && !norm(after).includes(expected)) {
    return {
      ok: false,
      value: after || null,
      reason: `"${label}" still shows "${after || "nothing"}" after choosing "${texts[index]}"`,
    };
  }

  log(`   ✓ ${label} switched to "${after}"`);
  return { ok: true, value: after, reason: null, chose: texts[index] };
}

/* ------------------------------------ fast typing (2026-12-09, speed round 5) ------------------------------------ */

const FAST_TYPING_OFF_WORDS = new Set(["false", "0", "no", "off"]);
/** A value shorter than this is typed key by key as before (nothing to gain). */
const FAST_TYPING_MIN_LENGTH = 4;

/**
 * KSHEMA_FAST_TYPING: on unless set to false / 0 / no / off. Read at call time, so setting it in .env and restarting the
 * server brings back the old key-by-key typing everywhere, with no code change.
 */
function fastTypingEnabled() {
  return !FAST_TYPING_OFF_WORDS.has(String(process.env.KSHEMA_FAST_TYPING ?? "").trim().toLowerCase());
}

/**
 * In the page: put `prefix` (the value without its last character) into the box at once, the way Angular hears typing
 * (the native value setter + one "input" event - no "change", which typing does not fire either). Only on a plain,
 * editable text box whose maxlength the whole value fits; anything else answers used:false and is typed key by key.
 */
function setAllButLastInPage(el, prefix, fullLength) {
  if (!el || el.tagName !== "INPUT") return { used: false, why: "not a text input" };
  var type = String(el.type || "text").toLowerCase();
  if (["text", "email", "tel", "search", "url"].indexOf(type) < 0) return { used: false, why: "type " + type };
  if (el.readOnly || el.disabled) return { used: false, why: "read-only" };
  if (el.maxLength > 0 && fullLength > el.maxLength) return { used: false, why: "maxlength " + el.maxLength };
  var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  setter.call(el, prefix);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  if (el.value === prefix) {
    // The caret goes to the END. A box the page re-draws after the input event can leave the caret at the START, and the
    // key typed next then lands IN FRONT of the text ("0ME4JK44...": the chassis number found on the server, 2026-12-19).
    try {
      el.focus();
      el.setSelectionRange(prefix.length, prefix.length);
    } catch (e) {
      /* a box type that has no caret: nothing to place */
    }
    return { used: true };
  }
  // the page changed it (an uppercase / format handler): empty the box again, so the key-by-key typing that follows
  // starts from an empty box exactly as before - never on top of the changed text (found in real Chrome, 2026-12-09)
  setter.call(el, "");
  el.dispatchEvent(new Event("input", { bubbles: true }));
  return { used: false, why: "the page changed the value" };
}

/**
 * KSHEMA's page re-checks its whole form on EVERY key (~0.5 s a field on the server's slow CPU, speed round 3), so a long
 * value is put in at once and only its LAST character is really typed - one real key, so KSHEMA's own key / input
 * handlers run once, on the whole value. The caller's read-back decides exactly as before; a box that does not hold the
 * value is typed key by key on its next try (the old way). Returns true when the prefix went in (the caller then types
 * only the last character), false = type the whole value key by key as before.
 */
async function fillAllButLast(driver, el, text) {
  if (!fastTypingEnabled() || text.length < FAST_TYPING_MIN_LENGTH) return false;
  try {
    const r = await driver.executeScript(setAllButLastInPage, el, text.slice(0, -1), text.length);
    return !!(r && r.used === true);
  } catch (e) {
    if (isAutomationStop(e)) throw e;
    return false; // could not run in the page: key by key, as before
  }
}

/**
 * In the page: tell the page the box is empty - the native value setter + one "input" event, the way Angular hears typing.
 * WebDriver's clear() empties the box WITHOUT an input event, so the page's own copy of the value (its form control) still
 * holds the old text, and the page puts it back as soon as the box is touched again. That is how a chassis number that
 * did not land the first time came back as "0ME4JK442LTW076570ME4JK44" on every retry (found on the server, 2026-12-19).
 */
function emptyBoxInPage(el) {
  if (!el || el.tagName !== "INPUT") return { used: false };
  var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  setter.call(el, "");
  el.dispatchEvent(new Event("input", { bubbles: true }));
  return { used: true, left: el.value }; // what the page left in the box (nothing, when it obeyed)
}

/**
 * Empty a text box so the PAGE knows it is empty (see emptyBoxInPage), then make sure the box really is. A box that still
 * holds something gets what a person does: select all, delete (real keys, which the page always hears).
 */
async function emptyTheBox(driver, element) {
  await element.clear();
  let left = null; // null = not known (the page could not be asked)
  try {
    const r = await driver.executeScript(emptyBoxInPage, element);
    if (r && r.used === true) left = r.left || "";
  } catch (e) {
    if (isAutomationStop(e)) throw e;
    // could not run in the page: the box is read below
  }
  if (left === null) left = await element.getAttribute("value");
  if (left) {
    await element.sendKeys(Key.chord(Key.CONTROL, "a"), Key.BACK_SPACE);
  }
}

/** The whole value in at once (the last try of typeIntoField). true = it went in, false = type it key by key. */
async function fillAllAtOnce(driver, el, text) {
  if (!fastTypingEnabled()) return false;
  try {
    const r = await driver.executeScript(setAllButLastInPage, el, text, text.length);
    return !!(r && r.used === true);
  } catch (e) {
    if (isAutomationStop(e)) throw e;
    return false;
  }
}

/**
 * Type into a Material text input and CONFIRM the value landed.
 *
 * The read-back is not optional. A matinput sits behind a form-field wrapper
 * that swallows keystrokes when the control never took focus, and sendKeys
 * reports success either way — so without it a blank Mobile Number reaches the
 * insurer looking like it was filled in.
 *
 * @param {string[]} selectors - how to find the input, most specific first
 * @param {string|number} value
 * @param {string} label - the field's name, for logs and error messages
 * @param {Object} opts
 * @param {boolean} opts.stripSpaces - some fields refuse spaces outright
 *   (the portal's own hint on First/Last Name is "without space")
 * @param {number} opts.maxLength - trim before typing rather than letting the
 *   portal silently truncate
 * @returns {Promise<{ok: boolean, value: string|null, reason: string|null}>}
 */
async function typeIntoField(driver, selectors, value, label, opts = {}) {
  const { stripSpaces = false, maxLength = null, recover = null } = opts;

  let text = value === null || value === undefined ? "" : String(value);
  if (stripSpaces) text = text.replace(/\s+/g, "");
  if (maxLength && text.length > maxLength) text = text.slice(0, maxLength);

  if (!text) {
    return { ok: false, value: null, reason: `no ${label} was available to enter` };
  }

  // Typed up to three times, re-finding the box each go.
  //
  // Answering a dropdown re-renders this form, and Angular does it by REPLACING
  // the input rather than updating it. A reference grabbed a moment earlier
  // then points at a detached node: sendKeys reports success, and reading the
  // value back gives "" — which is exactly how a chassis number came back as
  // "it holds nothing instead of MB2AA22E2ERT89876" when the box on screen was
  // sitting there perfectly typeable. Re-finding is what makes the retry mean
  // anything; retrying against the same stale handle would fail identically.
  let landed = null;
  let lastError = null;
  let recoveryNote = "";

  for (let attempt = 1; attempt <= 3; attempt++) {
    let found = await findVisible(driver, selectors);
    // Slow portal: see selectMatOption — the box can be missing only because
    // the portal has not rendered it yet.
    if (!found.element && attempt === 1 && recover) {
      const again = await findAfterRecovery(driver, selectors, label, recover);
      found = again.found;
      recoveryNote = again.explain;
    }
    if (!found.element) {
      if (attempt === 1) await dumpAvailableControls(driver, label);
      return {
        ok: false,
        value: null,
        reason: `the "${label}" box was not on the page${recoveryNote ? ` ${recoveryNote}` : ""}`,
      };
    }

    try {
      await clickElement(driver, found.element, `the "${label}" box`);
      await emptyTheBox(driver, found.element);
      // first try: all but the last character at once, the last one typed (speed round 5); the second = key by key;
      // the last = the whole value in at once, no key at all (so a box that misplaces the caret cannot garble it)
      if (attempt === 1 && (await fillAllButLast(driver, found.element, text))) {
        await found.element.sendKeys(text.slice(-1));
      } else if (attempt === 3 && (await fillAllAtOnce(driver, found.element, text))) {
        // in; the read-back below decides
      } else {
        await found.element.sendKeys(text);
      }
      // Let Angular finish whatever the keystrokes set off before reading back. (2026-11-23: read at once; a value that
      // is already there must still be there 100 ms later - Angular replacing the box right after typing shows up as a
      // stale or different second reading. Anything else waits the old 250 ms and is read again, as before.)
      landed = await found.element.getAttribute("value");
      if (landed === text) {
        await driver.sleep(100);
        landed = await found.element.getAttribute("value");
      }
      if (landed !== text) {
        await driver.sleep(250);
        landed = await found.element.getAttribute("value");
      }
    } catch (e) {
      // A stale-element error here means the re-render happened mid-type. That
      // is the case the retry exists for, so it is not fatal yet.
      lastError = e.message;
      landed = null;
    }

    if (landed === text) {
      log(`   ✓ ${label}: ${text}`);
      return { ok: true, value: text, reason: null };
    }

    if (attempt < 3) {
      debug(`   … "${label}" did not hold its value, typing it again (${attempt}/2)`);
      await driver.sleep(600);
    }
  }

  return {
    ok: false,
    value: landed || null,
    reason:
      `"${label}" did not keep what was typed after three tries — it holds ` +
      `"${landed || "nothing"}" instead of "${text}"` +
      (lastError ? ` (${lastError.split("\n")[0]})` : ""),
  };
}

/**
 * Choose an option in an Angular Material radio group.
 *
 *   <mat-radio-group data-iid="...">
 *     <mat-radio-button>
 *       <input type="radio" class="mdc-radio__native-control"
 *              id="mat-radio-33-input" name="mat-radio-group-20"
 *              value="Yes" tabindex="-1">
 *
 * The native input is the thing that holds the value, and it is also the thing
 * you cannot click: Material hides it under its own drawn circle and takes it
 * out of the tab order. Selenium refuses to click a hidden element, so the
 * click goes to the <mat-radio-button> wrapper — which is what a person clicks
 * too — and only falls back to a JS click straight at the input.
 *
 * @param {string[]} selectors - how to find the group OR the radio inputs
 *   themselves. Prefer the portal's `data-iid`; `mat-radio-group-20` is a
 *   number Material generates and can renumber on a rebuild.
 * @param {string} wantedValue - the input's `value`, e.g. "Yes"
 * @param {string} label - the question's name, for logs and error messages
 */
async function selectMatRadio(driver, selectors, wantedValue, label) {
  const want = norm(wantedValue);

  // Deliberately NOT findVisible: the native radio is hidden by design, so a
  // visibility check would skip the very element that holds the value. It still
  // waits, though — these groups appear and disappear as the form rearranges.
  let radios = [];
  const deadline = Date.now() + FIELD_WAIT_MS;
  while (!radios.length) {
    for (const selector of selectors) {
      try {
        const found = await driver.findElements(asLocator(selector));
        if (!found.length) continue;
        // The selector may point at the group or straight at the inputs.
        const tag = (await found[0].getTagName()).toLowerCase();
        radios =
          tag === "input"
            ? found
            : await found[0].findElements(By.css('input[type="radio"]'));
        if (radios.length) break;
      } catch (e) { }
    }
    if (radios.length || Date.now() >= deadline) break;
    await driver.sleep(300);
  }

  if (!radios.length) {
    await dumpAvailableControls(driver, label);
    return { ok: false, value: null, reason: `the "${label}" choice was not on the page` };
  }

  const seen = [];
  let target = null;
  for (const radio of radios) {
    let value = "";
    try {
      value = (await radio.getAttribute("value")) || "";
    } catch (e) {
      continue;
    }
    seen.push(value);
    if (norm(value) === want) {
      target = radio;
      break;
    }
  }

  if (!target) {
    return {
      ok: false,
      value: null,
      reason:
        `"${wantedValue}" was not one of the choices for "${label}" ` +
        `(it offered: ${seen.filter(Boolean).join(", ") || "nothing"})`,
    };
  }

  // Already on the right answer — clicking again is harmless for a radio, but
  // skipping avoids the re-render some of these questions trigger.
  try {
    if (await target.isSelected()) {
      log(`   ✓ ${label} already "${wantedValue}"`);
      return { ok: true, value: wantedValue, reason: null };
    }
  } catch (e) { }

  // Click the wrapper Material actually draws, not the input it hides.
  let clicked = false;
  for (const wrapperSelector of ["./ancestor::mat-radio-button[1]", "./ancestor::label[1]"]) {
    try {
      const wrapper = await target.findElement(By.xpath(wrapperSelector));
      await clickElement(driver, wrapper, `the "${wantedValue}" option of "${label}"`);
      clicked = true;
      break;
    } catch (e) { }
  }
  if (!clicked) {
    try {
      await driver.executeScript("arguments[0].click();", target);
      clicked = true;
    } catch (e) {
      return {
        ok: false,
        value: null,
        reason: `the "${wantedValue}" option of "${label}" could not be clicked`,
      };
    }
  }

  // Read it back — a click that lands on the ripple layer instead of the
  // control looks like it worked and leaves the answer unchanged. Read as soon as it shows chosen (old: a flat 300 ms
  // first); not chosen is still decided after the same 300 ms (speed round 4).
  await require("../../lib/settle").untilReady(driver, () => target.isSelected(), { capMs: 300, everyMs: 100 });
  try {
    if (!(await target.isSelected())) {
      return {
        ok: false,
        value: null,
        reason: `"${label}" did not take "${wantedValue}" — it is still unset`,
      };
    }
  } catch (e) { }

  log(`   ✓ ${label}: ${wantedValue}`);
  return { ok: true, value: wantedValue, reason: null };
}

/**
 * Check or uncheck a Material checkbox.
 *
 * @param {string[]} selectors - how to find the checkbox (usually its id)
 * @param {boolean} wantedValue - true to check, false to uncheck
 * @param {string} label - the field's name for logs
 */
async function setMatCheckbox(driver, selectors, wantedValue, label) {
  let target = null;
  const deadline = Date.now() + FIELD_WAIT_MS;
  while (!target) {
    for (const selector of selectors) {
      try {
        const found = await driver.findElements(asLocator(selector));
        if (found.length) {
          target = found[0];
          break;
        }
      } catch (e) { }
    }
    if (target || Date.now() >= deadline) break;
    await driver.sleep(300);
  }

  if (!target) {
    await dumpAvailableControls(driver, label);
    return { ok: false, value: null, reason: `the "${label}" checkbox was not on the page` };
  }

  let isChecked = false;
  try {
    isChecked = await target.isSelected();
  } catch (e) {
    return { ok: false, value: null, reason: `could not read "${label}" state` };
  }

  if (isChecked === wantedValue) {
    log(`   ✓ ${label} already ${wantedValue ? "checked" : "unchecked"}`);
    return { ok: true, value: wantedValue, reason: null };
  }

  // Click the wrapper or directly
  let clicked = false;
  for (const wrapperSelector of ["./ancestor::mat-checkbox[1]", "./ancestor::label[1]"]) {
    try {
      const wrapper = await target.findElement(By.xpath(wrapperSelector));
      await clickElement(driver, wrapper, label);
      clicked = true;
      break;
    } catch (e) { }
  }
  if (!clicked) {
    try {
      await driver.executeScript("arguments[0].click();", target);
    } catch (e) {
      return { ok: false, value: null, reason: `could not click "${label}"` };
    }
  }

  // Read as soon as it shows the wanted state (old: a flat 300 ms first); a miss is still decided after 300 ms (speed round 4).
  await require("../../lib/settle").untilReady(driver, async () => (await target.isSelected()) === wantedValue, { capMs: 300, everyMs: 100 });
  try {
    const after = await target.isSelected();
    if (after === wantedValue) {
      log(`   ✓ ${label} ${wantedValue ? "checked" : "unchecked"}`);
      return { ok: true, value: wantedValue, reason: null };
    }
    return { ok: false, value: null, reason: `"${label}" did not change state` };
  } catch (e) {
    return { ok: false, value: null, reason: `could not confirm state of "${label}"` };
  }
}

/**
 * Toggle a Kshema custom slider switch (like Nil Depreciation).
 * The slider is a div that gets "slider-on" or "slider-off" class.
 *
 * @param {string[]} selectors - how to find the slider div
 * @param {boolean} wantedValue - true to turn on, false to turn off
 * @param {string} label - the field's name for logs
 */
async function setSlider(driver, selectors, wantedValue, label) {
  let target = null;
  const deadline = Date.now() + FIELD_WAIT_MS;
  while (!target) {
    for (const selector of selectors) {
      try {
        const found = await driver.findElements(asLocator(selector));
        if (found.length) {
          target = found[0];
          break;
        }
      } catch (e) { }
    }
    if (target || Date.now() >= deadline) break;
    await driver.sleep(300);
  }

  if (!target) {
    return { ok: false, value: null, reason: `the "${label}" slider was not found on the page` };
  }

  let className = "";
  try {
    className = await target.getAttribute("class");
  } catch (e) {
    return { ok: false, value: null, reason: `could not read "${label}" state` };
  }

  const isOn = className.includes("slider-on") || className.includes("mat-checked");
  
  if (isOn === wantedValue) {
    log(`   ✓ ${label} already ${wantedValue ? "ON" : "OFF"}`);
    return { ok: true, value: wantedValue, reason: null };
  }

  // Click it
  try {
    await clickElement(driver, target, `the ${label} slider`);
  } catch (e) {
    return { ok: false, value: null, reason: `the "${label}" slider could not be clicked: ${e.message}` };
  }

  // Read as soon as it shows the wanted state (old: a flat 300 ms first); a miss is still decided after 300 ms (speed round 4).
  await require("../../lib/settle").untilReady(
    driver,
    async () => {
      const cls = String((await target.getAttribute("class")) || "");
      return (cls.includes("slider-on") || cls.includes("mat-checked")) === wantedValue;
    },
    { capMs: 300, everyMs: 100 }
  );

  try {
    const newClass = await target.getAttribute("class");
    if ((newClass.includes("slider-on") || newClass.includes("mat-checked")) !== wantedValue) {
      return { ok: false, value: null, reason: `"${label}" did not toggle when clicked` };
    }
  } catch (e) { }

  log(`   ✓ ${label}: ${wantedValue ? "ON" : "OFF"}`);
  return { ok: true, value: wantedValue, reason: null };
}

/**
 * Fill a Material datepicker input by TYPING, not by driving the calendar.
 *
 *   <input matinput class="mat-datepicker-input" data-iid="registration_date"
 *          data-mat-calendar="mat-datepicker-3">
 *
 * The calendar popup is a month grid that needs paging back a year at a time
 * for anything older than the current month — dozens of clicks for a
 * registration date, each one a chance to land on the wrong cell. The input
 * accepts typed text and Material parses it, so that is what is used.
 *
 * The catch is that the format Material parses is set by the app's locale, and
 * nothing in the markup says what it is. Rather than guess once, each candidate
 * format is typed and the value read back — the one the portal keeps is the
 * right one. A date silently dropped is the failure mode worth ruling out here:
 * an empty registration date would sail through as "not provided".
 *
 * @param {string} value - the date as the policy stores it (DD-MM-YYYY)
 */
async function typeIntoDateField(driver, selectors, value, label) {
  const raw = String(value || "").trim();
  if (!raw) return { ok: false, value: null, reason: `no ${label} was available to enter` };

  const found = await findVisible(driver, selectors);
  if (!found.element) {
    await dumpAvailableControls(driver, label);
    return { ok: false, value: null, reason: `the "${label}" box was not on the page` };
  }

  // formData hands over DD-MM-YYYY (server.js formats it that way). Derive the
  // other common Indian orderings from those same parts.
  const m = raw.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);

  // The portal narrows some date boxes with min/max attributes. They are read
  // for the ERROR MESSAGE ONLY, never used to refuse a date up front.
  //
  // Learned the hard way: the Invoice Date carried max="2026-07-31" while its
  // own calendar had 01-08-2026 enabled and every later day disabled. The
  // attribute lags what the picker actually allows, so gating on it rejected a
  // date the portal was perfectly happy with. Let the portal decide — it is the
  // authority — and quote the window only when it turns the date down.
  let min = "";
  let max = "";
  try {
    min = (await found.element.getAttribute("min")) || "";
    max = (await found.element.getAttribute("max")) || "";
  } catch (e) { }
  const pretty = (isoDate) => {
    const p = String(isoDate).split("-");
    return p.length === 3 ? `${p[2]}-${p[1]}-${p[0]}` : isoDate;
  };
  const candidates = m
    ? [`${m[1]}-${m[2]}-${m[3]}`, `${m[1]}/${m[2]}/${m[3]}`, `${m[3]}-${m[2]}-${m[1]}`, raw]
    : [raw];

  let lastSeen = "";
  for (const candidate of [...new Set(candidates)]) {
    try {
      // Re-found each go: answering the field above this one re-renders the
      // form, and Angular replaces the input rather than updating it, leaving
      // any earlier reference pointing at a detached node.
      const box = (await findVisible(driver, selectors)).element || found.element;
      await clickElement(driver, box, `the "${label}" box`);
      await box.clear();
      await box.sendKeys(candidate);
      // Blur so Material parses and reformats what was typed.
      await box.sendKeys(Key.TAB);
      await driver.sleep(300);

      lastSeen = (await box.getAttribute("value")) || "";
      // Material rewrites the text into its own format, so the check is "did
      // anything survive", not "does it read back exactly as typed".
      if (lastSeen.trim()) {
        log(`   ✓ ${label}: ${lastSeen}`);
        return { ok: true, value: lastSeen, reason: null };
      }
    } catch (e) {
      lastSeen = "";
    }
  }

  const window =
    min || max
      ? ` The portal will take a date from ${min ? pretty(min) : "any"} to ` +
        `${max ? pretty(max) : "any"}.`
      : "";
  return {
    ok: false,
    value: null,
    reason:
      `"${label}" would not accept "${raw}" — the box is still empty, so the ` +
      `portal turned that date down.${window} Check it on the policy`,
  };
}

/* -------------------------------------------------------------------------- */
/* Reading a filled field back (kshemaSection.js re-checks)                   */
/* -------------------------------------------------------------------------- */

/** Same text, ignoring case, spaces and surrounding whitespace ("98765 43210" holds "9876543210"). */
const sameText = (a, b) => norm(a).replace(/\s+/g, "") === norm(b).replace(/\s+/g, "");

/**
 * Does a field the automation filled still hold its value? Read-only, no waiting.
 *
 * @param {Object} field     the field definition (type, selectors, label)
 * @param {*}      wanted    what was asked for (the radio / checkbox / slider value, the typed text)
 * @param {*}      expected  what the helper read back when it filled it (the option's wording, the date as shown)
 * @returns {Promise<{holds:boolean, actual:string}|null>} null when it cannot be told right now (not on screen) —
 *   an unknown is never "fixed" by filling again
 */
async function readFieldState(driver, field, wanted, expected) {
  const selectors = (field && field.selectors) || [];
  const type = field && field.type;

  if (type === "radio") {
    for (const selector of selectors) {
      let found = [];
      try {
        found = await driver.findElements(asLocator(selector));
      } catch (e) {
        continue;
      }
      if (!found.length) continue;
      const tag = String(await found[0].getTagName()).toLowerCase();
      const radios = tag === "input" ? found : await found[0].findElements(By.css('input[type="radio"]'));
      for (const radio of radios) {
        if (norm(await radio.getAttribute("value")) === norm(wanted)) {
          const on = await radio.isSelected();
          return { holds: !!on, actual: on ? String(wanted) : "another choice" };
        }
      }
    }
    return null;
  }

  if (type === "checkbox" || type === "slider") {
    let target = null;
    for (const selector of selectors) {
      try {
        const found = await driver.findElements(asLocator(selector));
        if (found.length) {
          target = found[0];
          break;
        }
      } catch (e) { }
    }
    if (!target) return null;
    let on;
    if (type === "checkbox") {
      on = await target.isSelected();
    } else {
      const cls = String((await target.getAttribute("class")) || "");
      on = cls.includes("slider-on") || cls.includes("mat-checked");
    }
    return { holds: on === !!wanted, actual: on ? "on" : "off" };
  }

  const found = await findVisibleOnce(driver, selectors);
  if (!found.element) return null;

  if (type === "select") {
    const actual = await readMatSelectValue(driver, found.element);
    if (!actual) return { holds: false, actual: "" };
    if (expected === null || expected === undefined || expected === "") return { holds: true, actual };
    const a = norm(actual);
    const e = norm(expected);
    return { holds: a === e || a.includes(e) || e.includes(a), actual };
  }

  const actual = String((await found.element.getAttribute("value")) || "");
  if (type === "date") {
    if (!actual.trim()) return { holds: false, actual: "" };
    return { holds: expected ? sameText(actual, expected) : true, actual };
  }
  // text: what it was typed as (the helper applies stripSpaces / maxLength and hands back what landed)
  const want = expected !== null && expected !== undefined && expected !== "" ? expected : wanted;
  return { holds: sameText(actual, want), actual };
}

/**
 * The fields the portal itself marks as not filled / invalid, as it shows them: Angular's ng-invalid on a control, or a
 * visible <mat-error>. Read in the page in one go.
 *
 * @returns {Promise<Array<{iid:string, label:string, placeholder:string, message:string}>>}
 */
async function readInvalidFields(driver) {
  const found = await driver.executeScript(function () {
    function shown(el) {
      if (!el) return false;
      var r = el.getBoundingClientRect();
      var st = window.getComputedStyle(el);
      return r.width > 0 && r.height > 0 && st.display !== "none" && st.visibility !== "hidden";
    }
    function text(el) {
      return String((el && (el.innerText || el.textContent)) || "").replace(/\s+/g, " ").trim();
    }
    var out = [];
    var seen = {};
    var controls = document.querySelectorAll(
      "input.ng-invalid, mat-select.ng-invalid, mat-radio-group.ng-invalid, textarea.ng-invalid, " +
        ".mat-form-field-invalid, .mat-mdc-form-field.ng-invalid"
    );
    for (var i = 0; i < controls.length; i++) {
      var el = controls[i];
      if (el.tagName === "FORM") continue;
      var field = el.closest ? el.closest("mat-form-field, .mat-mdc-form-field") || el : el;
      if (!shown(field) && !shown(el)) continue;
      var withIid = el.getAttribute("data-iid") ? el : el.querySelector && el.querySelector("[data-iid]");
      if (!withIid && el.closest) withIid = el.closest("[data-iid]");
      var iid = withIid ? withIid.getAttribute("data-iid") || "" : "";
      var labelEl = field.querySelector && field.querySelector("mat-label, label");
      var input = el.matches && el.matches("input, textarea") ? el : field.querySelector && field.querySelector("input, textarea");
      var errEl = field.querySelector && field.querySelector("mat-error");
      var item = {
        iid: iid,
        label: text(labelEl),
        placeholder: input ? input.getAttribute("placeholder") || "" : el.getAttribute("placeholder") || "",
        message: shown(errEl) ? text(errEl) : "",
      };
      var key = item.iid || item.label || item.placeholder;
      if (!key || seen[key]) continue;
      seen[key] = true;
      out.push(item);
    }
    var errors = document.querySelectorAll("mat-error");
    for (var j = 0; j < errors.length; j++) {
      if (!shown(errors[j])) continue;
      var msg = text(errors[j]);
      if (!msg || seen["msg:" + msg]) continue;
      var already = out.some(function (o) { return o.message === msg; });
      if (already) continue;
      seen["msg:" + msg] = true;
      out.push({ iid: "", label: "", placeholder: "", message: msg });
    }
    return out;
  });
  return Array.isArray(found) ? found : [];
}

module.exports = {
  // used by both quote forms' Save and Continue — it was missing here, so their "has the next page appeared?" checks
  // threw a TypeError inside a try/catch and never ran
  asLocator,
  findVisibleOnce,
  readFieldState,
  readInvalidFields,
  selectMatOption,
  selectOtherMatOption,
  selectMatRadio,
  typeIntoDateField,
  scoreTextMatch,
  pickBestMatch,
  pickOtherOption,
  findAfterRecovery,
  dumpAvailableControls,
  LOCATION_NOISE,
  typeIntoField,
  fastTypingEnabled,
  setAllButLastInPage,
  emptyBoxInPage,
  emptyTheBox,
  fillAllAtOnce,
  fillAllButLast,
  readMatSelectValue,
  findVisible,
  clickElement,
  closeOverlay,
  setMatCheckbox,
  setSlider,
  // read-only dropdown helpers, exported for the Make / Model / Variant collector (lib/kshemaModelCollect.js)
  collectOptions,
  searchInPanel,
  readTextsAtOnce,
  readDrawnOptions,
  unreadableListReason,
  LIST_DRAW_WAIT_MS,
  // tests (test/kshemaFieldPace.test.js)
  _readBackChoice: readBackChoice,
  _waitForFilteredList: waitForFilteredList,
};
