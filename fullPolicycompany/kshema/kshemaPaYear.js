/**
 * KSHEMA — the PA (CPA) tenure, shared by the full-company and the TP quote form (2026-12-16).
 *
 * KSHEMA changed the quote form: with "1 Year OD +5 Years TP" the CPA Tenure dropdown offers only 5. A policy that asks for
 * another number of years must STOP here with a plain sentence (the owner's choice) - the tenure is never changed by the
 * automation, because more years cost more and the wallet would pay it.
 */

/**
 * The CPA Tenure dropdown, by its own hook or its own label ONLY. It used to be "any dropdown whose text has the word year"
 * and then "the first dropdown after a checkbox": the new Product Type text ("1 Year OD +5 Years TP") has that word, so the
 * run picked the Product Type, logged PA Cover Year as done and left the tenure at 5.
 */
const PA_YEAR_SELECTORS = [
  'mat-select[data-iid="cpa_tenure"]',
  '//mat-form-field[.//mat-label[contains(translate(., "ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz"), "cpa tenure")]]//mat-select',
];

const PA_YEAR_LABEL = "PA Cover Year";
const OFFERED = /\(the portal offered: ([^)]*)\)/;

/** A section whose PA year is not on KSHEMA's list gets the operator's sentence (no colon in it); any other is returned as is. */
function paYearNotOffered(data, section) {
  if (!section || section.ok) return section;
  const failure = (section.failures || []).find((f) => f.label === PA_YEAR_LABEL && OFFERED.test(String(f.reason)));
  if (!failure) return section;
  const offered = OFFERED.exec(String(failure.reason))[1].trim();
  const asked = String((data && data.paCoverYears) || "1");
  const error =
    `KSHEMA does not offer PA Cover for ${asked} year(s) on this policy, it offers only ${offered}. ` +
    `Nothing was submitted or paid. Edit the policy, set the PA Cover years to ${offered} (check the new premium) or choose another PA company, and run it again.`;
  return {
    ...section,
    paYearNotOffered: true,
    failures: section.failures.map((f) => (f === failure ? { ...f, reason: error } : f)),
    error,
  };
}

module.exports = { PA_YEAR_SELECTORS, paYearNotOffered };
