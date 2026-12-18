/**
 * Reliance — the owner's Personal Accident cover on the cover table, after the portal's change of December 2026.
 *
 *   before  ChkBox24 "PA to Owner Driver", its licence question OnYesofDL / OnNoofDL
 *   now     ChkBox1822 "Mandatory Personal Accident Cover For Owner-insured" (Section3-I), OnYesofDLTP / OnNoofDLTP, and two
 *           lists of its own that must be chosen before the premium: Tenure (1-5 years) and Sum Insured (1500000 / 2000000)
 * The nominee boxes kept their ids. The old ids are still accepted.
 *
 * Reliance does not offer the cover everywhere: for some RTOs (seen live 2026-12-16 with TN-55BQ) Section 3 is not on the page
 * at all. A policy that wants Reliance's PA stops there; one that does not want it has nothing to switch off and goes on.
 *
 * Tenure = the policy's PA Cover Years (1 when empty). Sum Insured = 15 lakh, the compulsory cover. Neither is ever swapped for
 * another value: a missing one stops the run. Operator sentences carry no colon.
 */
const { By, until } = require("selenium-webdriver");

const PA_BOX_CSS = "#ChkBox1822, #ChkBox24";
const LICENCE_YES_CSS = "#OnYesofDLTP, #OnYesofDL";
const LICENCE_NO_CSS = "#OnNoofDLTP, #OnNoofDL";
const SUM_INSURED = "1500000"; // the default: the compulsory 15 lakh cover
const SUM_INSURED_CHOICES = ["1500000", "2000000"]; // what Reliance's Sum Insured list offers (15 lakh / 20 lakh)

/** The policy's chosen Sum Insured (data.paSumInsured), 15 lakh when none is given; anything else is returned as it is so it can be refused. */
const sumInsuredOf = (data = {}) => {
  const raw = data && data.paSumInsured;
  const text = String(raw == null ? "" : raw).replace(/[,\s]/g, "").trim();
  return text && text !== "0" ? text : SUM_INSURED;
};

/** The PA box, or null when Reliance did not put one on the page. */
async function findPaBox(driver, { timeoutMs = 10000 } = {}) {
  try {
    return await driver.wait(until.elementLocated(By.css(PA_BOX_CSS)), timeoutMs);
  } catch (e) {
    if (e && e.name === "TimeoutError") return null;
    throw e;
  }
}

const paNotOfferedMessage = (data = {}) =>
  `Reliance does not show the Personal Accident cover for this vehicle and RTO (${data.rtoCityLocation || "RTO not given"}), ` +
  "but this policy has PA cover with Reliance. Nothing was saved. Choose another PA company on the policy, or ask Reliance why it is not offered";

/** Runs IN THE PAGE: choose Tenure and Sum Insured when they are not already so, and read them back. */
function setPaTermsInPage(tenure, sumInsured) {
  if (!document.getElementById("ChkBox1822")) return { present: false };
  function choose(id, wanted) {
    var list = document.getElementById(id);
    if (!list) return { found: false, offered: [] };
    var offered = [];
    for (var i = 0; i < list.options.length; i++) {
      var text = String(list.options[i].text || "").trim();
      if (text && offered.indexOf(text) < 0) offered.push(text);
    }
    if (String(list.value).trim() !== wanted) {
      for (var k = 0; k < list.options.length; k++) {
        if (String(list.options[k].text || "").trim() === wanted) {
          list.selectedIndex = k;
          list.dispatchEvent(new Event("change", { bubbles: true }));
          break;
        }
      }
    }
    return { found: true, value: String(list.value).trim(), offered: offered };
  }
  return { present: true, tenure: choose("A2kTPTenureList1822", tenure), sum: choose("A2kTPSumInsuredList1822", sumInsured) };
}

/**
 * Choose the cover's Tenure and Sum Insured. Called again right before Calculate Premium, because a redraw of the cover table
 * empties them. The old box (ChkBox24) has neither: nothing is done then.
 * @returns {Promise<{ok:true, tenure?:string}|{ok:false, error:string}>}
 */
async function setPaTerms(driver, data = {}) {
  const tenure = String(data.paCoverYears || 1).trim();
  const sum = sumInsuredOf(data);
  if (!SUM_INSURED_CHOICES.includes(sum)) {
    return {
      ok: false,
      error: `Reliance's Personal Accident Sum Insured ${sum} is not one Reliance offers (${SUM_INSURED_CHOICES.join(" or ")}). Nothing was saved. Choose 15 lakh or 20 lakh on the policy`,
    };
  }
  const r = await driver.executeScript(setPaTermsInPage, tenure, sum);
  if (!r || !r.present) return { ok: true };
  for (const [name, wanted, got] of [["Tenure", tenure, r.tenure], ["Sum Insured", sum, r.sum]]) {
    if (got.found && got.value === wanted) continue;
    return {
      ok: false,
      error:
        `Reliance's Personal Accident ${name} could not be set to ${wanted} ` +
        `(${got.found ? `Reliance offers ${got.offered.join(", ") || "nothing"}` : "its list is not on the page"}). Nothing was saved. ` +
        "Check the PA cover on the policy",
    };
  }
  return { ok: true, tenure, sum };
}

/**
 * Runs IN THE PAGE, after NO was answered: the new section's script is on the page once per cover, so one click opens the
 * licence question several times and the portal's own NO closes only one. The rest (and their grey sheet over the page) are
 * closed here. Nothing is answered: the cover is already off. @returns {number} how many were still open
 */
function closeLicenceQuestionsInPage() {
  var open = 0;
  var dialogs = document.querySelectorAll(".ui-dialog");
  for (var i = 0; i < dialogs.length; i++) {
    if (!dialogs[i].querySelector("#OnNoofDLTP") || !(dialogs[i].offsetWidth > 0)) continue;
    open++;
    try {
      window.jQuery(dialogs[i]).find(".ui-dialog-content").dialog("close");
    } catch (e) {}
  }
  return open;
}

/** Close what is left of the licence question. The portal closes its own one 100 ms after the answer. */
async function closeLicenceQuestions(driver) {
  for (let look = 0; look < 4; look++) {
    await driver.sleep(300);
    if (!(await driver.executeScript(closeLicenceQuestionsInPage))) return true;
  }
  return false;
}

module.exports = { closeLicenceQuestionsInPage, closeLicenceQuestions, PA_BOX_CSS, LICENCE_YES_CSS, LICENCE_NO_CSS, SUM_INSURED, SUM_INSURED_CHOICES, sumInsuredOf, findPaBox, paNotOfferedMessage, setPaTermsInPage, setPaTerms };
