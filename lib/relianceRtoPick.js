/**
 * Reliance's RTO box (owner, 2026-12-19): the code alone ("TN-55") lists every place of that code (Alangudi, Aranthangi,
 * Iluppur, Pudukottai) and the old pick took the first line - the wrong city. What Reliance's list does (probe, 93 codes):
 *   "TN-55"              -> all the places of the code (lines "TAMIL NADU | Aranthangi | TN-55", "... | TN-55Z")
 *   "aranthangi|tn-55"   -> only that place (city, a bar, the code - no spaces around the bar)
 *   "aranthangi tn-55", "tn-55 aranthangi" -> nothing
 *   "TN55" (no hyphen)   -> nothing
 * So: the code gets its hyphen; the policy's city is searched as "<city>|<code>"; when Reliance spells the city another way
 * ("ILLUPPUR" / "Iluppur") that finds nothing and the code alone is searched and the line whose city is the NEAREST to the
 * policy's city is chosen (a line of the plain code beats its suffix twin "TN-55Z"). Only when no line is listed at all is the
 * old search used. Pure parts are exported for tests; the browser part takes the driver.
 */
const { selectKendoAutocomplete, plain, CLICK_LINE, READ_VALUE } = require("./kendoAutocomplete");

/** "TN55" / "tn 55" / "TN-55" -> "TN-55"; "DL1C" -> "DL-1C" (digits are never changed or padded); anything else as it is. */
const hyphenCode = (code) => String(code == null ? "" : code).trim().replace(/^([A-Za-z]{2})\s*-?\s*(\d)/, (m, st, d) => `${st.toUpperCase()}-${d}`);
/** A state code and a number: only such a text is searched this way (anything else keeps the old search). */
const looksLikeCode = (text) => /^[A-Za-z]{2}[\s-]?\d/.test(String(text == null ? "" : text).trim());

const letters = (s) => String(s).toUpperCase().replace(/[()]/g, " ").replace(/[^A-Z\s]/g, "").replace(/\s+/g, " ").trim();
const skeleton = (s) => letters(s).replace(/\s/g, "").replace(/([A-Z])\1+/g, "$1").replace(/[AEIOUY]/g, "").replace(/H/g, "");
const lev = (a, b) => {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
};
/** 0..1: how alike two place names are (vowels, doubled letters and H ignored: ILLUPPUR ~ Iluppur, SRIVILLIPUTHUR ~ Srivilliputhur). */
function similarity(a, b) {
  const x = skeleton(a);
  const y = skeleton(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) return 0.9 * (Math.min(x.length, y.length) / Math.max(x.length, y.length)) + 0.1;
  return 1 - lev(x, y) / Math.max(x.length, y.length);
}

/** "TAMIL NADU | Aranthangi | TN-55Z" -> { city: "Aranthangi", code: "TN-55Z", text }. */
function parseLine(line) {
  const parts = String(line).split("|").map((p) => p.trim());
  if (parts.length < 3) return null;
  return { city: parts.slice(1, -1).join(" "), code: parts[parts.length - 1].toUpperCase(), text: line };
}

// the same RTO under two names (the owner's masters call it by one, Reliance by the other); key = code + city/region letters
const ALIASES = { "TN-06|CHENNAISOUTHEAST": "Mandaveli", "TN-06|SOUTHEAST": "Mandaveli", "TN-43|OOTY": "Nilgiris", "TN-18|REDHILLS": "Sengundram", "TN-18|CHENNAIREDHILLS": "Sengundram" };

/** The line for this city under this code, or null (no lines). A line whose code is exactly the plain one wins a tie. */
function bestLine(lines, { code, city = "", region = "" } = {}) {
  const base = hyphenCode(code).toUpperCase();
  const rows = (lines || []).map(parseLine).filter(Boolean).filter((r) => r.code.startsWith(base));
  if (!rows.length) return null;
  const joined = `${city} ${region}`.trim();
  const want = ALIASES[`${base}|${letters(joined).replace(/\s/g, "")}`] || joined;
  let best = null;
  let bestScore = -1;
  for (const r of rows) {
    const score = (want ? similarity(want, r.city) : 0) + (r.code === base ? 0.001 : 0);
    if (score > bestScore) { best = r; bestScore = score; }
  }
  return { ...best, score: bestScore };
}

const codeBelongs = (code) => {
  const want = hyphenCode(code).toUpperCase().replace(/[^A-Z0-9]/g, "");
  return (line) => String(line).split("|").pop().toUpperCase().replace(/[^A-Z0-9]/g, "").startsWith(want);
};

/**
 * Type the RTO and pick the right line. `read` = (text, belongs) -> lines (the caller's quick reader; tests pass a fake).
 * @returns {Promise<{ typed: string, line: string|null, how: string }>}
 */
async function planRtoPick(data, read) {
  const raw = String(data.rtoCityLocation || "").trim();
  // not a code (empty, or a place name): the old search, exactly as it was
  if (!looksLikeCode(raw)) return { typed: raw || "coimbatore", line: null, how: "not an RTO code - the old search" };
  const code = hyphenCode(raw);
  const city = String(data.RTOCity || "").replace(/\s+/g, " ").trim();
  const region = String(data.RTORegion || "").replace(/\s+/g, " ").trim();
  const belongs = codeBelongs(code);
  const answer = async (typed) => {
    const lines = (await read(typed, belongs)) || [];
    const best = bestLine(lines, { code, city, region });
    return best ? { typed, line: best.text, best } : null;
  };
  if (city) {
    const got = await answer(`${city}|${code}`);
    if (got) return { typed: got.typed, line: got.line, how: `city and code: ${got.best.city} ${got.best.code}` };
  }
  const got = await answer(code);
  if (got) return { typed: got.typed, line: got.line, how: `code only, nearest city: ${got.best.city} ${got.best.code}${city ? ` (policy city ${city}, ${got.best.score.toFixed(2)})` : ""}` };
  // Reliance listed nothing for the hyphenated code: the code as the policy has it, then, as the very last, the old search
  if (raw !== code) {
    const same = await answer(raw);
    if (same) return { typed: same.typed, line: same.line, how: `the code as written on the policy: ${same.best.city} ${same.best.code}` };
  }
  return { typed: raw, line: null, how: "Reliance listed nothing for the code - the old search" };
}

/**
 * Click the line with exactly this text in the list that is open now, and keep it only when the box then reads exactly that
 * line (Reliance puts the line itself in the box: "TAMIL NADU | Aranthangi | TN-55"). Anything else -> false, and the caller
 * does the full verified fill as before. Never throws.
 */
async function pickOpenLine(driver, line, { inputId = "RTOCityLocation", log = () => {}, waitMs = 1500, everyMs = 100 } = {}) {
  try {
    const wanted = String(line).replace(/\s+/g, " ").trim();
    const clicked = await driver.executeScript(CLICK_LINE, inputId, wanted);
    if (!clicked) return false;
    const end = Date.now() + waitMs;
    let value = "";
    do {
      value = String((await driver.executeScript(READ_VALUE, inputId)) || "");
      if (plain(value) === plain(wanted)) {
        log(`✅ RTO city selected: "${value}" (from the open list)`);
        return true;
      }
      await driver.sleep(everyMs);
    } while (Date.now() < end);
    log(`ℹ️ RTO: the box reads "${value}" after clicking "${wanted}" - doing the full fill`);
    return false;
  } catch (e) {
    return false;
  }
}

/** In the browser: decide, then pick with the verified Kendo fill. */
async function fillRelianceRto(driver, data, { By, until, log = (m) => console.log(m) } = {}) {
  const { relianceLines } = require("./rtoProbe");
  // keep: the list of the search that found the line stays open, so that line is clicked straight away (speed 2026-12-29:
  // the old way cleared it and typed the same text again, waiting a second time for Reliance's list - about 2-3 s)
  const read = async (text, belongs) => (await relianceLines(driver, { By, until }, text, { raw: true, waitMs: 6000, belongs, keep: true })).lines;
  const plan = await planRtoPick(data, read);
  log(`RTO: ${plan.how}`);
  if (plan.line && (await pickOpenLine(driver, plan.line, { log }))) return plan;
  await selectKendoAutocomplete(driver, "RTOCityLocation", plan.typed, {
    label: "RTO city",
    matchText: plan.line ? plain(plan.line) : plan.typed,
    strict: !!plan.line,
  });
  return plan;
}

module.exports = { hyphenCode, similarity, parseLine, bestLine, planRtoPick, fillRelianceRto, pickOpenLine };
