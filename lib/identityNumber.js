"use strict";

/**
 * Engine and chassis numbers (owner, 2026-12-19: "a wrong engine or chassis number is a big issue"). They identify the vehicle
 * on the policy, so a box that does not hold EXACTLY the number from the policy must stop the run - never be filled with a
 * made-up number, never be left holding a garbled one.
 *
 * enterIdentityNumber types one into a portal box and confirms it:
 *   - the number must exist (no made-up default any more);
 *   - every try empties the box FOR THE PAGE first (an "input" event, not only WebDriver's clear(), which leaves the page's own
 *     copy of the old text to be put back - how KSHEMA showed "0ME4JK442LTW076570ME4JK44", fixed in kshemaFields.js), then
 *     select-all + delete when text is left;
 *   - typed key by key (mode "keys") or put in by the page's own value setter + input event (mode "script"); the last try
 *     uses the other way, so one way a portal refuses cannot sink the run;
 *   - read back, and read again a moment later: it must still hold the number (upper case, spaces ignored);
 *   - three tries, then an Error that names the field and what it holds. It never goes on with a wrong number.
 */
const { Key } = require("selenium-webdriver");
const { isAutomationStop } = require("../automationStopper");

const MAX_TRIES = 3;
const STABLE_MS = 200;

/** What is compared: no spaces, upper case. */
const canon = (v) => String(v == null ? "" : v).replace(/\s+/g, "").toUpperCase();

/** The number as it is entered (no spaces anywhere in an engine / chassis number); "" when there is none. */
const identityValue = (v) => String(v == null ? "" : v).replace(/\s+/g, "");

/** In the page: set the value with the native setter and tell the page (an input event, as typing does). Runs in the browser. */
function setValueInPage(el, text) {
  if (!el || el.tagName !== "INPUT") return { used: false };
  var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  setter.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  try {
    el.setSelectionRange(el.value.length, el.value.length);
  } catch (e) {
    /* no caret on this box type */
  }
  return { used: true, left: el.value };
}

async function emptyBox(driver, el) {
  await el.clear();
  let left = null;
  try {
    const r = await driver.executeScript(setValueInPage, el, "");
    if (r && r.used === true) left = r.left || "";
  } catch (e) {
    if (isAutomationStop(e)) throw e;
  }
  if (left === null) left = await el.getAttribute("value");
  if (left) await el.sendKeys(Key.chord(Key.CONTROL, "a"), Key.BACK_SPACE);
}

/**
 * @param {object} driver selenium driver
 * @param {() => Promise<object>} getElement finds the box (called again on every try: the page can replace it)
 * @param {*} value the number from the policy
 * @param {string} label "Engine Number" / "Chassis Number"
 * @param {{mode?: "keys"|"script", log?: Function}} opts the way tried first
 * @returns {Promise<string>} the number the box holds
 */
async function enterIdentityNumber(driver, getElement, value, label, opts = {}) {
  const { mode = "keys", log = () => {} } = opts;
  const text = identityValue(value);
  if (!text) throw new Error(`${label} is missing on this policy - nothing was typed`);

  let held = null;
  let lastError = "";
  for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
    const way = attempt === MAX_TRIES ? (mode === "keys" ? "script" : "keys") : mode;
    try {
      const el = await getElement();
      await emptyBox(driver, el);
      if (way === "script") {
        const r = await driver.executeScript(setValueInPage, el, text);
        if (!r || r.used !== true) await el.sendKeys(text); // a box the page cannot be told about: keys
      } else {
        await el.sendKeys(text);
      }
      await driver.sleep(STABLE_MS);
      held = await el.getAttribute("value");
      if (canon(held) === canon(text)) {
        await driver.sleep(STABLE_MS); // still there a moment later (the page may be about to re-draw it)
        held = await el.getAttribute("value");
        if (canon(held) === canon(text)) {
          log(`${label}: ${held}`);
          return held;
        }
      }
    } catch (e) {
      if (isAutomationStop(e)) throw e;
      lastError = String(e && e.message ? e.message : e).split("\n")[0];
      held = null;
    }
    if (attempt < MAX_TRIES) {
      log(`${label} did not hold the number, typing it again (${attempt}/${MAX_TRIES - 1})`);
      await driver.sleep(500);
    }
  }
  throw new Error(
    `${label} did not keep what was typed after ${MAX_TRIES} tries - it holds "${held || "nothing"}" instead of "${text}"` +
      (lastError ? ` (${lastError})` : "")
  );
}

module.exports = { enterIdentityNumber, identityValue, canon, setValueInPage, MAX_TRIES };
