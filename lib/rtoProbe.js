/**
 * RTO probe (owner, 2026-12-19): type an RTO code into the insurer's own RTO box and write down EXACTLY what the portal
 * lists, so the RTO City Location master can be built from names every portal accepts. Nothing is chosen or saved at the
 * insurer. The answers are written to collected/rto/probe-<company>.json (a code already there is not asked again).
 *   Reliance: types "TN-55"        -> lines of the #RTOCityLocation list
 *   KSHEMA:   types "TN55"         -> options of the "+ RTO Location" search select (it writes rows as "TN55-ARANTHANGI")
 */
const fs = require("fs");
const path = require("path");

const OUT_DIR = path.join(__dirname, "..", "collected", "rto");
// Several windows: each one writes its OWN file (probe-<company>-w<k>.json, tag = RTO_PROBE_TAG) so they never overwrite each other;
// a code is skipped when ANY file of the company already has it.
const fileOf = (company) => path.join(OUT_DIR, `probe-${company}${process.env.RTO_PROBE_TAG ? `-${process.env.RTO_PROBE_TAG}` : ""}.json`);
const sleep = (driver, ms) => driver.sleep(ms);

function load(company) {
  let mine = { company, answers: {} };
  try { mine = JSON.parse(fs.readFileSync(fileOf(company), "utf8")); } catch (e) { /* new */ }
  mine.done = new Set(Object.keys(mine.answers));
  try {
    for (const f of fs.readdirSync(OUT_DIR)) {
      if (!f.startsWith(`probe-${company}`) || !f.endsWith(".json")) continue;
      const other = JSON.parse(fs.readFileSync(path.join(OUT_DIR, f), "utf8"));
      for (const [k, v] of Object.entries(other.answers || {})) if (v && !v.error) mine.done.add(k);
    }
  } catch (e) { /* none */ }
  return mine;
}
function save(company, body) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const tmp = `${fileOf(company)}.tmp`;
  const { done, ...clean } = body;
  fs.writeFileSync(tmp, `${JSON.stringify(clean, null, 1)}\n`);
  fs.renameSync(tmp, fileOf(company));
}

// The box's OWN list first (speed 2026-12-30): the broad selector also read other Kendo lists on the page, so "every line
// is this code's" never held and each read ran to its full 6 s limit (the right line was then filtered out - correct, late).
// Only when its own list shows nothing are the other visible lists read, as before.
const READ_LINES = `
  var read = function (sel) {
    var out = [];
    var els = document.querySelectorAll(sel);
    for (var i = 0; i < els.length; i++) { if (els[i].offsetParent === null) continue; out.push((els[i].textContent || '').replace(/\\s+/g, ' ').trim()); }
    return out;
  };
  var own = read('#' + arguments[0] + '_listbox li');
  return own.length ? own : read('#' + arguments[0] + '_listbox li, .k-animation-container li, ul.k-list li');`;
const CLEAR = `var el = arguments[0]; el.value = ''; el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true}));`;
const NO_DATA = /^(no\s+(data|result|results|record|records|match|matches)\b|nothing found|not found)/i;

/** Reliance: what the RTO box lists for one typed text (two equal looks in a row, "No data" only if it stays). */
const belongsTo = (text) => {
  const want = String(text).toUpperCase().replace(/[^A-Z0-9]/g, "");
  return (line) => { const code = String(line).split("|").pop().toUpperCase().replace(/[^A-Z0-9]/g, ""); return code.startsWith(want); };
};
// keep: leave the typed text and its open list as they are (the RTO pick clicks its line straight from it - speed 2026-12-29)
async function relianceLines(driver, { By, until }, text, { inputId = "RTOCityLocation", waitMs = 9000, raw = false, belongs = null, keep = false } = {}) {
  const input = await driver.wait(until.elementLocated(By.id(inputId)), 10000);
  await driver.executeScript("arguments[0].scrollIntoView({block:'center'});", input);
  await driver.executeScript(CLEAR, input);
  // the old list must be GONE before the new text is typed, or its lines are read as the answer to this search
  for (let i = 0; i < 15; i++) {
    const still = ((await driver.executeScript(READ_LINES, inputId)) || []).filter(Boolean);
    if (!still.length) break;
    await sleep(driver, 200);
  }
  await sleep(driver, 150);
  // a loader still over the page made this click fail live (2026-12-29): wait until the box is free, then click again
  await require("./clickWhenFree").clickWhenFree(driver, input, { label: "The RTO box" });
  await input.sendKeys(text);
  await driver.executeScript("arguments[0].dispatchEvent(new Event('input',{bubbles:true}));", input);
  const started = Date.now();
  const deadline = started + waitMs;
  let prev = null;
  let last = [];
  // (speed 2026-12-30) how the read ended, for the log: when lines first came, how many / how many of this code, why it stopped
  let polls = 0;
  let firstLinesMs = null;
  let why = "time limit";
  let sameLooks = 0; // how many looks in a row showed exactly the same list
  while (Date.now() < deadline) {
    await sleep(driver, 200);
    polls += 1;
    const lines = (await driver.executeScript(READ_LINES, inputId)) || [];
    last = lines;
    const real = lines.filter((l) => l && !NO_DATA.test(l));
    if (real.length && firstLinesMs === null) firstLinesMs = Date.now() - started;
    const key = JSON.stringify(lines);
    const mine = real.length > 0 && (raw ? (belongs ? real.every(belongs) : true) : real.every(belongsTo(text))); // lines of ANOTHER code are the previous search still on screen
    sameLooks = key === prev ? sameLooks + 1 : 0;
    if (key === prev && mine) { why = "two equal looks"; break; } // two equal looks, all of this code
    // (speed 2026-12-30) Reliance often answers with its WHOLE list (live: 921 lines, 2 of TN-55) and it never narrows:
    // waiting for "all lines of this code" then always ran to the time limit (6 s). The old list is gone before the text
    // is typed (above), so a list that stays the same for 3 looks in a row and HAS lines of this code is this search's.
    const someMine = raw ? (belongs ? real.some(belongs) : real.length > 0) : real.some(belongsTo(text));
    if (sameLooks >= 2 && someMine) { why = "the same list 3 looks running, with lines of this code"; break; }
    if (key === prev && !real.length && Date.now() - started > 3000) { why = "empty and staying so"; break; } // empty / "No data" and staying so
    prev = key;
  }
  {
    const realNow = last.filter((l) => l && !NO_DATA.test(l));
    const ofCode = raw ? (belongs ? realNow.filter(belongs).length : realNow.length) : realNow.filter(belongsTo(text)).length;
    console.log(`[speed] RTO list read "${text}": ${why} after ${Date.now() - started} ms, ${polls} looks, first lines at ${firstLinesMs === null ? "-" : firstLinesMs + " ms"}, ${realNow.length} line(s), ${ofCode} of this code${realNow.length !== ofCode ? ` (others: ${realNow.filter((l) => !(raw && belongs ? belongs(l) : belongsTo(text)(l))).slice(0, 3).join(" ; ")})` : ""}`);
  }
  if (!keep) await driver.executeScript(CLEAR, input).catch(() => {});
  const real = last.filter((l) => l && !NO_DATA.test(l));
  const mine = raw ? (belongs ? real.filter(belongs) : real) : real.filter(belongsTo(text));
  return { lines: mine, noData: last.some((l) => NO_DATA.test(l)), otherLines: real.length - mine.length ? real.filter((l) => !belongsTo(text)(l)) : undefined };
}

/** Probe every code in `codes` (typed as `typeOf(code)`), saving after each. */
async function probeReliance(driver, deps, codes, { log = console.log } = {}) {
  const body = load("reliance");
  let n = 0;
  for (const code of codes) {
    n += 1;
    if (body.done.has(code) && !process.env.RTO_PROBE_FORCE) continue;
    try {
      const typed = process.env.RTO_PROBE_PLAIN ? code.replace(/[^A-Za-z0-9]/g, "") : code; // "TN-55" (or "TN55" for the plain test)
      const got = await relianceLines(driver, deps, typed);
      body.answers[code] = { typed, ...got, at: new Date().toISOString() };
      log(`[${n}/${codes.length}] Reliance "${typed}": ${got.lines.length} lines${got.noData && !got.lines.length ? " (no data)" : ""}${got.lines[0] ? " e.g. " + got.lines.slice(0, 3).join(" | ") : ""}`);
    } catch (e) {
      log(`[${n}/${codes.length}] Reliance "${code}": ${e.message}`);
      body.answers[code] = { typed: code, lines: [], error: e.message, at: new Date().toISOString() };
    }
    save("reliance", body);
  }
  return { company: "reliance", codes: codes.length, file: fileOf("reliance") };
}

/** KSHEMA: open the RTO Location select once per code, type the code in its search box, read every row listed. */
async function probeKshema(driver, ctx, codes, { log = console.log } = {}) {
  const F = ctx.kshemaFields;
  const field = ctx.vehicleFields.find((f) => f.key === "rtoLocation");
  if (!field) throw new Error("KSHEMA's RTO Location field is not defined");
  const isNew = ctx.vehicleFields.find((f) => f.key === "isNewVehicle");
  if (isNew) {
    await ctx.fillOneField(driver, {}, isNew, "Yes", { capture: null, screenshots: [] }).catch(() => {});
    await ctx.waitForLoader(driver, 20000).catch(() => {});
    await sleep(driver, 800);
  }
  const body = load("kshema");
  let n = 0;
  for (const code of codes) {
    n += 1;
    const typed = code.replace(/[^A-Za-z0-9]/g, ""); // "TN55"
    if (body.done.has(code) && !process.env.RTO_PROBE_FORCE) continue;
    try {
      const found = await F.findVisible(driver, field.selectors);
      if (!found || !found.element) throw new Error("the RTO Location box is not on the page");
      await F.clickElement(driver, found.element, "the RTO Location dropdown");
      const searched = await F.searchInPanel(driver, typed);
      if (!searched) throw new Error("no search box in the RTO Location list");
      let texts = [];
      let prev = null;
      for (let look = 0; look < 8; look++) {
        const opts = (await F.collectOptions(driver, look === 0 ? 1500 : 300)).options || [];
        texts = [];
        for (const o of opts) texts.push(String(await o.getText().catch(() => "")).replace(/\s+/g, " ").trim());
        const key = JSON.stringify(texts);
        if (key === prev && texts.length) break;
        if (key === prev && look >= 3) break;
        prev = key;
        await sleep(driver, 200);
      }
      await F.closeOverlay(driver);
      const lines = [...new Set(texts.filter(Boolean))];
      body.answers[code] = { typed, lines, at: new Date().toISOString() };
      log(`[${n}/${codes.length}] KSHEMA "${typed}": ${lines.length} rows${lines[0] ? " e.g. " + lines.slice(0, 3).join(" | ") : ""}`);
    } catch (e) {
      log(`[${n}/${codes.length}] KSHEMA "${code}": ${e.message}`);
      body.answers[code] = { typed, lines: [], error: e.message, at: new Date().toISOString() };
      await F.closeOverlay(driver).catch(() => {});
    }
    save("kshema", body);
  }
  return { company: "kshema", codes: codes.length, file: fileOf("kshema") };
}

/** Reliance: what each free text lists (no code filter) - to find the search text that gives the one right row. */
async function probeRelianceTexts(driver, deps, texts, { log = console.log } = {}) {
  const out = {};
  for (const t of texts) {
    // a stale list is told apart by asking twice: the second answer must equal the first
    // the city word of the text: every line of THIS search carries it (a list without it is the search before)
    const word = t.split(/[|\s]+/).find((w) => w && !/^[a-z]{2}-?\d+/i.test(w)) || "";
    const a = await relianceLines(driver, deps, t, { raw: true, waitMs: 6000, belongs: word ? (l) => l.toLowerCase().includes(word.toLowerCase()) : null });
    out[t] = a.lines;
    log(`"${t}" -> ${a.lines.length} line(s): ${a.lines.join(" || ")}`);
  }
  return out;
}

module.exports = { probeRelianceTexts, probeReliance, probeKshema, relianceLines, fileOf, load };
