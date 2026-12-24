/**
 * Portal Check, KSHEMA's next step (owner, 2026-12-24): in the logged-in KSHEMA window, open the Two-Wheeler product, answer
 * "Is New Vehicle?" Yes (KSHEMA shows Make / Model / Variant only then) and SEARCH what the Portal Check dialog asked:
 *
 *   only a Make            -> the makes KSHEMA's Make list has for that text
 *   Make + Model           -> those makes (the first MAX_MAKES), each picked in turn, with the models KSHEMA lists for the Model text
 *   Make + Model + Variant -> and each such model (the first MAX_MODELS_FOR_VARIANTS) picked, with its variants that match the
 *                             Variant text (all of them when none matches)
 *
 * Nothing else on the form is touched and nothing is saved at KSHEMA (no Save is pressed). The answer goes on the check's row:
 *   result: { seq, text, items: [{ make, model?, variant? }], count, notes, at, error }   shot: { seq, data }
 * The backend turns the items into the dialog's tree (with "already in our list" marks) and creates what is chosen.
 *
 * Found with the real portal (2026-12-24, read-only): 196 makes listed before typing; "HONDA" -> HONDA; HONDA's Model box +
 * "SHINE" -> SHINE, SHINE 100, SHINE 100 DX, SHINE 125; SHINE 100's variants (no search box) -> DX, DX OBD2B, OBD 2A, ...
 *
 * This file starts no browser and opens no database: the driver and the KSHEMA helpers (`ctx`) come in, so the tests use fakes.
 */
const { cleanName } = require("./relianceModelCollect");

const MAX_MAKES = 5;
const MAX_MODELS_FOR_VARIANTS = 10;
const MAX_ITEMS = 3000;
const MAX_SHOT_BYTES = 1500000; // a picture larger than this (base64 chars) is not kept
const WHEELER_SELECTORS = ['img.prod-icon-img[src*="wheeler"]', 'img[src*="wheeler.png"]', ".top-product img.prod-icon-img"];

/** Moves the open panel's scrolling part to its end; true when it moved (so more options may have been drawn). */
const SCROLL_PANEL_DOWN = `
  var panels = document.querySelectorAll(".cdk-overlay-container .mat-mdc-select-panel, .cdk-overlay-container div[role='listbox']");
  var moved = false;
  for (var i = 0; i < panels.length; i++) {
    var p = panels[i];
    if (p.scrollHeight > p.clientHeight + 2 && p.scrollTop + p.clientHeight < p.scrollHeight - 2) { p.scrollTop = p.scrollHeight; moved = true; }
  }
  return moved;
`;

const pause = (driver, ms) => (driver && driver.sleep ? driver.sleep(ms) : new Promise((r) => setTimeout(r, ms)));
const sentence = (e) => String((e && e.message) || e || "").replace(/\s+/g, " ").trim().slice(0, 220);

/** The KSHEMA helpers, loaded only when a real window uses them. */
function defaultCtx() {
  const kshemaForm = require("../fullPolicycompany/kshemaForm");
  return {
    F: require("../fullPolicycompany/kshema/kshemaFields"),
    fields: require("../fullPolicycompany/kshema/kshemaQuoteForm").VEHICLE_FIELDS,
    fillOneField: require("../fullPolicycompany/kshema/kshemaSection").fillOneField,
    waitForLoader: kshemaForm.waitForKshemaLoaderToDisappear,
  };
}

const fieldOf = (ctx, key) => {
  const f = (ctx.fields || []).find((x) => x.key === key);
  if (!f) throw new Error(`The KSHEMA "${key}" field is not defined`);
  return f;
};

async function textsOf(options) {
  const out = [];
  for (const o of options || []) {
    try {
      out.push(String(await o.getText()).replace(/\s+/g, " ").trim());
    } catch (e) {
      out.push(""); // re-drawn while it was read: the next look has it
    }
  }
  return out;
}

const distinct = (texts) => {
  const seen = new Set();
  const out = [];
  for (const t of texts) {
    const k = cleanName(t);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
};

/** Everything the open panel shows, scrolled to its end. */
async function readOpenPanel(driver, F) {
  let texts = await textsOf((await F.collectOptions(driver, 2500)).options);
  for (let round = 0; round < 40; round++) {
    const moved = await driver.executeScript(SCROLL_PANEL_DOWN);
    if (!moved) break;
    await pause(driver, 300);
    const more = await textsOf((await F.collectOptions(driver, 1500)).options);
    const before = distinct(texts).length;
    texts = [...texts, ...more];
    if (distinct(texts).length === before) break;
  }
  return distinct(texts);
}

/**
 * Open one dropdown, type `search` in its search box (when given), read the list once it holds still, close it.
 * `onOpen` (optional) is called while the list is still open (the picture).
 * @returns {Promise<string[]>} the option texts as KSHEMA writes them
 */
async function readList(driver, ctx, field, { search = "", onOpen = null, log = () => {} } = {}) {
  const { F } = ctx;
  const found = await F.findVisible(driver, field.selectors);
  if (!found || !found.element) throw new Error(`The ${field.label} box is not on the KSHEMA page`);
  await F.clickElement(driver, found.element, `the "${field.label}" dropdown`);
  await F.collectOptions(driver, 5000);
  try {
    if (search) {
      const typed = await F.searchInPanel(driver, search);
      if (!typed) log(`${field.label}: the list has no search box - reading all of it`);
    }
    // two looks that agree = the list holds still (it is replaced as the search answers)
    let previous = null;
    let texts = [];
    for (let look = 0; look < 6; look++) {
      await pause(driver, look === 0 ? 600 : 450);
      texts = await readOpenPanel(driver, F);
      const keys = texts.map(cleanName).join("\u0000");
      if (previous !== null && keys === previous) break;
      previous = keys;
    }
    if (typeof onOpen === "function") {
      try {
        await onOpen();
      } catch (e) {
        log(`picture: ${sentence(e)}`);
      }
    }
    return texts;
  } finally {
    await F.closeOverlay(driver);
    await pause(driver, 150);
  }
}

/** Choose exactly `text` in a dropdown and make sure the box shows it. */
async function pickExact(driver, ctx, field, text, { log = () => {} } = {}) {
  const { F } = ctx;
  const want = cleanName(text);
  const shows = async () => {
    const found = await F.findVisible(driver, field.selectors);
    return found && found.element ? cleanName(await F.readMatSelectValue(driver, found.element)) : "";
  };
  const r = await F.selectMatOption(driver, field.selectors, text, field.label, { fuzzy: false, searchable: field.searchable !== false, emptyRetryMs: 5000 });
  await ctx.waitForLoader(driver, 20000);
  if (r && r.ok && (await shows()) === want) return true;

  // the list was still changing when it was clicked (seen once: "SHINE" became "SHINE 100") - click the exact one by hand
  log(`${field.label}: "${text}" was not taken at once - choosing it again`);
  const found = await F.findVisible(driver, field.selectors);
  if (!found || !found.element) return false;
  await F.clickElement(driver, found.element, `the "${field.label}" dropdown`);
  try {
    await F.collectOptions(driver, 5000);
    if (field.searchable !== false) await F.searchInPanel(driver, text);
    let previous = null;
    for (let look = 0; look < 6; look++) {
      await pause(driver, 500);
      const { options } = await F.collectOptions(driver, 2500);
      const texts = await textsOf(options);
      const keys = texts.map(cleanName).join("\u0000");
      const at = texts.findIndex((t) => cleanName(t) === want);
      if (at >= 0 && keys === previous) {
        await F.clickElement(driver, options[at], `"${text}"`);
        break;
      }
      previous = keys;
    }
  } finally {
    await F.closeOverlay(driver).catch(() => {});
  }
  await ctx.waitForLoader(driver, 20000);
  await pause(driver, 300);
  return (await shows()) === want;
}

/** Two-Wheeler product -> "Is New Vehicle?" Yes, unless the Make box is already on the page. */
async function openVehicleSection(driver, ctx, { log = () => {} } = {}) {
  const { F } = ctx;
  const make = fieldOf(ctx, "make");
  const already = await F.findVisibleOnce(driver, make.selectors).catch(() => null);
  if (already && already.element) return;

  const icon = await F.findVisible(driver, WHEELER_SELECTORS, null, 20000);
  if (!icon || !icon.element) throw new Error("The Two-Wheeler product is not on the KSHEMA dashboard");
  log("opening the Two-Wheeler product");
  await F.clickElement(driver, icon.element, "the Two-Wheeler product");
  await ctx.waitForLoader(driver, 20000);
  await pause(driver, 1000);

  log('answering "Is New Vehicle?" Yes');
  const answered = await ctx.fillOneField(driver, {}, fieldOf(ctx, "isNewVehicle"), "Yes", { capture: null, screenshots: [] });
  if (!answered || !answered.ok) throw new Error(`"Is New Vehicle?" could not be set to Yes - ${(answered && answered.reason) || "no reason given"}`);
  await ctx.waitForLoader(driver, 20000);
  await pause(driver, 800);
  const shown = await F.findVisible(driver, make.selectors, null, 10000);
  if (!shown || !shown.element) throw new Error('The Make box did not appear after "Is New Vehicle?" Yes');
}

/**
 * The search itself (the window is logged in).
 * @param {{ make, model?, variant? }} want
 * @returns {Promise<{ items: Array<{make, model?, variant?}>, notes: string[], shot: string }>}
 */
async function searchKshema(driver, want, { ctx = defaultCtx(), log = () => {} } = {}) {
  const makeField = fieldOf(ctx, "make");
  const modelField = fieldOf(ctx, "model");
  const variantField = fieldOf(ctx, "variant");
  const makeText = cleanName(want.make);
  const modelText = cleanName(want.model);
  const variantText = cleanName(want.variant);
  const items = [];
  const notes = [];
  let shot = "";
  const takeShot = async () => {
    if (shot) return; // the first open list of the deepest level asked is the picture
    const png = await driver.takeScreenshot();
    if (png && png.length <= MAX_SHOT_BYTES) shot = `data:image/png;base64,${png}`;
  };
  const add = (item) => {
    if (items.length < MAX_ITEMS) items.push(item);
  };

  await openVehicleSection(driver, ctx, { log });

  const makes = (await readList(driver, ctx, makeField, { search: makeText, onOpen: modelText ? null : takeShot, log })).filter(Boolean);
  log(`Make "${makeText}": ${makes.length} found`);
  for (const m of makes) add({ make: cleanName(m) });
  if (!makes.length) notes.push(`KSHEMA has no make like "${makeText}"`);

  if (modelText && makes.length) {
    // the exact make first, when there is one
    const ordered = [...makes].sort((a, b) => (cleanName(b) === makeText) - (cleanName(a) === makeText));
    if (ordered.length > MAX_MAKES) notes.push(`${ordered.length} makes match "${makeText}" - only the first ${MAX_MAKES} were opened. Type the make more exactly to see the others`);
    let modelsForVariants = 0;
    for (const make of ordered.slice(0, MAX_MAKES)) {
      if (!(await pickExact(driver, ctx, makeField, make, { log }))) {
        notes.push(`The make ${cleanName(make)} could not be chosen, so its models were not read`);
        continue;
      }
      const models = (await readList(driver, ctx, modelField, { search: modelText, onOpen: variantText ? null : takeShot, log })).filter(Boolean);
      log(`  ${cleanName(make)} / "${modelText}": ${models.length} models`);
      if (!models.length) notes.push(`${cleanName(make)} has no model like "${modelText}"`);
      for (const model of models) add({ make: cleanName(make), model: cleanName(model) });

      if (!variantText) continue;
      for (const model of models) {
        if (modelsForVariants >= MAX_MODELS_FOR_VARIANTS) {
          notes.push(`Variants were read for the first ${MAX_MODELS_FOR_VARIANTS} models only - type the model more exactly to see the others`);
          break;
        }
        modelsForVariants += 1;
        if (!(await pickExact(driver, ctx, modelField, model, { log }))) {
          notes.push(`The model ${cleanName(model)} could not be chosen, so its variants were not read`);
          continue;
        }
        const variants = (await readList(driver, ctx, variantField, { onOpen: takeShot, log })).filter(Boolean);
        const matching = variants.filter((v) => cleanName(v).includes(variantText));
        const keep = matching.length ? matching : variants;
        if (variants.length && !matching.length) notes.push(`${cleanName(model)}: no variant like "${variantText}" - all ${variants.length} are shown`);
        if (!variants.length) notes.push(`${cleanName(model)} lists no variants`);
        for (const v of keep) add({ make: cleanName(make), model: cleanName(model), variant: cleanName(v) });
      }
      if (modelsForVariants >= MAX_MODELS_FOR_VARIANTS) break;
    }
  }
  if (!shot) await takeShot().catch(() => {});
  return { items, notes: [...new Set(notes)].slice(0, 20), shot };
}

/** What a search is called in sentences: HONDA / SHINE / DX. */
const labelOf = (want) => [want.make, want.model, want.variant].map(cleanName).filter(Boolean).join(" / ");

/**
 * The check's own next step for KSHEMA: answers each new `search` on the row (a higher seq), one at a time, and saves
 * the result and the picture on the row. Same shape as lib/portalCheckReliance.js relianceCommands.
 */
function kshemaCommands(driver, { collection, id, now = () => new Date(), log = () => {}, ctx = null, search = searchKshema } = {}) {
  let handled = 0;
  let busy = false;
  const save = (set) => collection.updateOne({ _id: id }, { $set: { ...set, heartbeatAt: now(), updatedAt: now() } }).catch((e) => log(`could not save: ${e.message}`));

  return async function onCommand(doc) {
    const want = doc && doc.search;
    if (busy || !want || !(Number(want.seq) > handled)) return;
    busy = true;
    const seq = Number(want.seq);
    const asked = { make: cleanName(want.make || want.text), model: cleanName(want.model), variant: cleanName(want.variant) };
    const text = labelOf(asked);
    try {
      handled = seq;
      if (!asked.make) {
        await save({ result: { seq, text, items: [], count: 0, notes: [], at: now(), error: "Enter the make to search" } });
        return;
      }
      await save({ step: "searching", message: `Searching ${text} on KSHEMA`, lastActivityAt: now() });
      const found = await search(driver, asked, { ...(ctx ? { ctx } : {}), log });
      const message = found.items.length
        ? `KSHEMA listed ${found.items.length} name${found.items.length === 1 ? "" : "s"} for ${text}`
        : `KSHEMA listed nothing for ${text} - check the spelling`;
      await save({
        step: "logged-in",
        message,
        lastActivityAt: now(),
        result: { seq, text, items: found.items, count: found.items.length, notes: found.notes || [], at: now(), error: "" },
        shot: { seq, data: found.shot || "" },
      });
      log(message);
    } catch (e) {
      const why = sentence(e);
      log(`search failed: ${why}`);
      await save({
        step: "logged-in",
        message: `The search for ${text} stopped: ${why}`,
        lastActivityAt: now(),
        result: { seq, text, items: [], count: 0, notes: [], at: now(), error: why },
      });
    } finally {
      busy = false;
    }
  };
}

module.exports = { searchKshema, kshemaCommands, openVehicleSection, readList, pickExact, MAX_MAKES, MAX_MODELS_FOR_VARIANTS };
