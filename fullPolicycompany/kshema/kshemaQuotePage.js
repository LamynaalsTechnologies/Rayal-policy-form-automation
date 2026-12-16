/**
 * KSHEMA — is the quote page complete? (2026-12-16, shared by the full-company and the TP form)
 *
 * About one time in seven KSHEMA opens the Two-Wheeler quote page WITHOUT the Product Type dropdown. It never comes later,
 * whatever is answered on the form (waiting, RTO, New Vehicle, Is Vehicle Modified were all tried live), so the run filled
 * the whole vehicle section and only then failed. Here it is looked for right after the page opens, while nothing is filled
 * yet, and the page is loaded again when it is missing. Nothing is submitted by this.
 */
const { By } = require("selenium-webdriver");
const kshemaSettle = require("./kshemaSettle");
const { log, warn } = require("./kshemaLog");

const PRODUCT_TYPE_CSS = 'mat-select[data-iid="product_type_new"], mat-select[data-iid="product_type"]';
const LOOK_MS = 6000;
const RELOADS = 3;

async function productTypeShown(driver) {
  for (const el of await driver.findElements(By.css(PRODUCT_TYPE_CSS))) {
    if (await el.isDisplayed().catch(() => false)) return true;
  }
  return false;
}

async function waitForProductType(driver, ms) {
  const deadline = Date.now() + ms;
  for (;;) {
    if (await productTypeShown(driver).catch(() => false)) return true;
    if (Date.now() >= deadline) return false;
    await driver.sleep(250);
  }
}

/**
 * Call it on the freshly opened, still empty quote page only (a reload clears the form).
 * Never throws: when the box does not come, the run goes on and the Product Type step reports it as before.
 *
 * @returns {Promise<{shown: boolean, reloads: number}>}
 */
async function ensureCompleteQuotePage(driver, { waitForLoader = async () => {}, lookMs = LOOK_MS, reloads = RELOADS } = {}) {
  for (let n = 0; ; n++) {
    if (await waitForProductType(driver, lookMs)) {
      if (n) log(`   ✓ The quote page is complete after loading it again (${n}/${reloads})`);
      return { shown: true, reloads: n };
    }
    if (n >= reloads) {
      warn(`   ⚠️ KSHEMA opened the quote page without the Product Type box, also after loading it again ${reloads} time(s)`);
      return { shown: false, reloads: n };
    }
    log(`   ↻ KSHEMA opened the quote page without the Product Type box - nothing is filled yet, loading the page again (${n + 1}/${reloads})`);
    try {
      await driver.navigate().refresh();
      await waitForLoader(driver, 20000);
      await kshemaSettle.untilQuoteScreen(driver, 10000);
    } catch (e) {
      warn(`   ⚠️ The quote page could not be loaded again - ${String((e && e.message) || e).split("\n")[0].replace(/:/g, " -")}`);
    }
  }
}

module.exports = { ensureCompleteQuotePage, PRODUCT_TYPE_CSS };
