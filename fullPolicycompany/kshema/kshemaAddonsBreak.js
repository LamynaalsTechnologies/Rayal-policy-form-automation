/**
 * KSHEMA - a stop on the Add-ons page, for building Return to Invoice and Engine Protection (owner, 2026-12-28).
 *
 * The form now asks for two more KSHEMA add-ons (returnToInvoice, engineProtection) beside Nil Depreciation. Their switches
 * are not filled yet: the owner runs a job on a local DB, the run stops here with the Add-ons page open, and its HTML is
 * saved so the switches can be read and filled in a later change.
 *
 * Only when KSHEMA_ADDONS_BREAK is true / 1 / yes / on (read at call time; OFF by default, so a server without it never
 * stops here). The stop comes before "Save and Finalize", so nothing is saved at KSHEMA and no money moves.
 */
const fs = require("fs");
const path = require("path");
const { log, warn } = require("./kshemaLog");

const ON_WORDS = new Set(["true", "1", "yes", "on"]);

/** ON only for true / 1 / yes / on. */
function isAddonsBreakEnabled(env = process.env) {
  return ON_WORDS.has(String(env.KSHEMA_ADDONS_BREAK ?? "").trim().toLowerCase());
}

const truthy = (v) => v === true || String(v).toLowerCase() === "true";

/** The add-ons this policy asked for, by the form's names. */
function requestedAddons(data = {}) {
  return {
    nilDepreciation: truthy(data.zeroDepreciation),
    returnToInvoice: truthy(data.returnToInvoice),
    engineProtection: truthy(data.engineProtection),
  };
}

/** Any add-on asked for: KSHEMA's "Do you want add-ons?" must then be Yes, or the list of add-ons is not shown. */
function wantsAnyAddon(data = {}) {
  const a = requestedAddons(data);
  return a.nilDepreciation || a.returnToInvoice || a.engineProtection;
}

/** Where the page is saved: KSHEMA_ADDONS_BREAK_DIR, or kshema_addons_html/ in the automation folder. */
function breakDir(env = process.env) {
  return env.KSHEMA_ADDONS_BREAK_DIR || path.join(__dirname, "..", "..", "kshema_addons_html");
}

/**
 * Save the open Add-ons page's HTML (and its visible text) to a file. Returns the HTML file's path, or "" when it failed.
 * Never throws.
 */
async function saveAddonsPage(driver, jobId, env = process.env) {
  try {
    const dir = breakDir(env);
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const base = path.join(dir, `kshema_addons_${jobId || "job"}_${stamp}`);
    const html = await driver.getPageSource();
    fs.writeFileSync(`${base}.html`, html, "utf8");
    const text = await driver
      .executeScript("return String((document.body && document.body.innerText) || '');")
      .catch(() => "");
    if (text) fs.writeFileSync(`${base}.txt`, text, "utf8");
    return `${base}.html`;
  } catch (e) {
    warn(`Could not save the Add-ons page: ${e.message}`);
    return "";
  }
}

/**
 * The stop itself: when the break is on, save the page and answer the result that ends the run here (the browser stays
 * open). When it is off, null - the run goes on as before.
 */
async function addonsBreak(driver, data, jobId, env = process.env) {
  if (!isAddonsBreakEnabled(env)) return null;
  const file = await saveAddonsPage(driver, jobId, env);
  const asked = requestedAddons(data);
  log(`⏸️  KSHEMA add-ons break: stopped on the Add-ons page${file ? `, page saved to ${file}` : ""}`);
  log(`    asked - Nil Dep ${asked.nilDepreciation}, Return to Invoice ${asked.returnToInvoice}, Engine Protection ${asked.engineProtection}`);
  return {
    file,
    asked,
    // no path here: beautifyError keeps only the text after the last colon (C:\...)
    error: file
      ? "Stopped on the Add-ons page for the add-ons check, the page is saved in the kshema_addons_html folder"
      : "Stopped on the Add-ons page for the add-ons check, the page could not be saved",
  };
}

module.exports = {
  isAddonsBreakEnabled,
  requestedAddons,
  wantsAnyAddon,
  breakDir,
  saveAddonsPage,
  addonsBreak,
};
