/**
 * Reliance — Return To Invoice and Engine Protector on the cover table's "Add-On Covers" (owner, 2026-12-29).
 *
 * Seen live (owner's run, 2026-12-29), above Nil Depreciation:
 *   <input id="ChkBox1441" class="a2k" onclick="ShowHideDivs('ChkBox1441','DivCover1441','A2K','Cover36')"> Return To Invoice
 *   <input id="A2KAddonrate1441" value="0.06" readonly onblur="ValidateA2Krate(this,0.06,1441)">          its Rate
 *   <input id="ChkBox1355" ...> Engine Protector     <input id="A2KAddonrate1355" value="0.14" readonly ...>
 * The numbers are Reliance's cover ids and may differ for another product, so a box is found by its NAME next to it
 * (the KSHEMA lesson: its add-on numbers shifted, its labels did not); the ids above are only a fallback.
 *
 * What the policy asks (data.returnToInvoice / data.engineProtection, their rates data.returnToInvoiceRate /
 * data.engineProtectionRate):
 *   - asked for  -> the box is ticked (and checked it stayed ticked). A rate given is typed into the add-on's Rate box
 *                   and read back: Reliance showing another rate (or an alert) stops the run - never goes on with a
 *                   different rate. No rate -> Reliance's own rate is kept.
 *                   Reliance not offering the add-on stops the run (nothing saved, nothing paid).
 *   - not asked  -> nothing is changed (as Zero Depreciation): a box Reliance ticked by itself is only reported.
 * Safe to call more than once (the last look before Calculate Premium calls it again: a cover-table redraw can undo it).
 * Operator sentences carry no colon.
 */

const ADDONS = [
  { key: "returnToInvoice", rateKey: "returnToInvoiceRate", name: "Return To Invoice", words: ["return to invoice"], knownId: "1441" },
  { key: "engineProtection", rateKey: "engineProtectionRate", name: "Engine Protector", words: ["engine protector", "engine protection"], knownId: "1355" },
];

const truthy = (v) => v === true || String(v).trim().toLowerCase() === "true";

/** The rate to type for an add-on, as Reliance's box shows it ("0.06"), or "" for none / one that is not a rate. */
function rateText(raw) {
  if (raw === null || raw === undefined) return "";
  const s = String(raw).trim();
  if (!s || s.toLowerCase() === "null") return "";
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0 || n >= 100) return "";
  const text = String(n);
  return text.length <= 5 ? text : "";
}

/** What this policy asks for, per add-on: [{ ...addon, wanted, rate }]. */
function requested(data = {}) {
  return ADDONS.map((a) => ({ ...a, wanted: truthy(data[a.key]), rate: truthy(data[a.key]) ? rateText(data[a.rateKey]) : "" }));
}

/** Does the box show the same rate (a number compare: "0.060" is 0.06)? */
const sameRate = (shown, wanted) => {
  const a = Number(String(shown == null ? "" : shown).trim());
  const b = Number(wanted);
  return String(shown == null ? "" : shown).trim() !== "" && Number.isFinite(a) && Math.abs(a - b) < 1e-9;
};

/**
 * IN THE PAGE: each add-on's box, found by the words next to it (the known id only when no name matched).
 * @param {Array<{key, words, knownId}>} specs
 * @returns {Array<{key, found, id, checked, matchedBy, rateId, rateFound, rateShown, rateValue, many}>}
 */
function readAddonsInPage(specs) {
  function norm(t) {
    return String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  }
  function labelOf(cb) {
    var l = cb.id ? document.querySelector('label[for="' + cb.id + '"]') : null;
    if (l) return l.textContent;
    var p = cb.closest ? cb.closest("label") : null;
    if (p) return p.textContent;
    var t = "";
    var n = cb.nextSibling;
    while (n && !(n.nodeType === 1 && /^(INPUT|BR|DIV|TABLE|TR|TD|P|LI|SELECT)$/.test(n.tagName))) {
      t += n.textContent || "";
      n = n.nextSibling;
    }
    return t;
  }
  function shown(el) {
    if (!el) return false;
    var s = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (s && (s.display === "none" || s.visibility === "hidden")) return false;
    return !!(el.offsetWidth || el.offsetHeight || (el.getClientRects && el.getClientRects().length));
  }
  var boxes = Array.prototype.slice.call(document.querySelectorAll('input[type="checkbox"][id^="ChkBox"]'));
  return specs.map(function (spec) {
    var hits = boxes.filter(function (cb) {
      return spec.words.indexOf(norm(labelOf(cb))) >= 0;
    });
    var visible = hits.filter(shown);
    var box = (visible.length ? visible : hits)[0] || null;
    var matchedBy = box ? "name" : "";
    if (!box && spec.knownId) {
      box = document.getElementById("ChkBox" + spec.knownId);
      if (box) matchedBy = "id";
    }
    if (!box) return { key: spec.key, found: false };
    var coverId = String(box.id).replace(/^ChkBox/, "");
    var rate = document.getElementById("A2KAddonrate" + coverId);
    return {
      key: spec.key,
      found: true,
      id: box.id,
      checked: !!box.checked,
      matchedBy: matchedBy,
      label: String(labelOf(box) || "").replace(/\s+/g, " ").trim(),
      many: (visible.length || hits.length) > 1,
      rateId: rate ? rate.id : "",
      rateFound: !!rate,
      rateShown: shown(rate),
      rateValue: rate ? String(rate.value) : "",
    };
  });
}

/** IN THE PAGE: click a box the way a person does (its onclick shows / hides the Rate row); returns its new state. */
function clickBoxInPage(id) {
  var box = document.getElementById(id);
  if (!box) return null;
  box.click();
  return !!box.checked;
}

/** IN THE PAGE: type the rate into a Rate box (it is read-only on the portal), then let the portal check it (onblur). */
function setRateInPage(id, text) {
  var el = document.getElementById(id);
  if (!el) return null;
  el.value = text;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.dispatchEvent(new FocusEvent("blur"));
  return String(el.value);
}

async function takeAlert(driver) {
  try {
    const alert = await driver.switchTo().alert();
    const text = String((await alert.getText()) || "").replace(/\s+/g, " ").trim();
    try {
      await alert.accept();
    } catch (e) {
      /* already gone */
    }
    return text || "(an empty alert)";
  } catch (e) {
    return "";
  }
}

const sleep = (driver, ms) => (driver && typeof driver.sleep === "function" ? driver.sleep(ms) : new Promise((r) => setTimeout(r, ms)));

/**
 * Tick the add-ons this policy asks for and type their rates. Never unticks one it did not ask for (reported only).
 * @returns {Promise<{ ok: true, done: Array } | { ok: false, error: string }>}
 */
async function applyRelianceAddons(driver, data = {}, { log = console.log, waitMs = 3000, everyMs = 250 } = {}) {
  const wants = requested(data);
  const read = async () => {
    const rows = await driver.executeScript(readAddonsInPage, wants.map((w) => ({ key: w.key, words: w.words, knownId: w.knownId })));
    return new Map((rows || []).map((r) => [r.key, r]));
  };
  let now = await read();
  const done = [];

  for (const w of wants) {
    const row = now.get(w.key) || { found: false };
    if (!w.wanted) {
      if (row.found && row.checked) log(`⚠️ Reliance has ${w.name} ticked by itself - the policy did not ask for it; left as Reliance has it.`);
      continue;
    }
    if (!row.found) {
      return {
        ok: false,
        error:
          `Reliance does not show ${w.name} for this vehicle, but this policy asks for it. Nothing was saved and nothing was paid. ` +
          `Edit the policy without ${w.name}, or check with Reliance`,
      };
    }
    if (row.many) log(`⚠️ More than one "${w.name}" box on the page - using ${row.id}.`);
    if (row.matchedBy === "id") log(`⚠️ ${w.name} found by its old id ${row.id} (no box carried its name).`);

    let state = row;
    if (!row.checked) {
      const after = await driver.executeScript(clickBoxInPage, row.id);
      const alertText = await takeAlert(driver);
      if (alertText) return { ok: false, error: `Reliance did not take ${w.name}. It said "${alertText}". Nothing was saved and nothing was paid` };
      if (after !== true) return { ok: false, error: `${w.name} could not be ticked on Reliance's page. Nothing was saved and nothing was paid` };
      log(`Ticked ${w.name} (${row.id}).`);
      // its Rate row is shown by the click; wait for it (short)
      const until = Date.now() + waitMs;
      for (;;) {
        now = await read();
        state = now.get(w.key) || state;
        if (!w.rate || (state.rateFound && state.rateShown) || Date.now() >= until) break;
        await sleep(driver, everyMs);
      }
      if (!state.checked) return { ok: false, error: `${w.name} did not stay ticked on Reliance's page. Nothing was saved and nothing was paid` };
    }

    if (!w.rate) {
      log(`${w.name} is ticked; no rate on the policy, Reliance's own rate ${state.rateValue || "(not shown)"} is kept.`);
      done.push({ key: w.key, id: state.id, rate: state.rateValue || "" });
      continue;
    }
    if (!state.rateFound) {
      return { ok: false, error: `Reliance shows no rate box for ${w.name}, so its rate ${w.rate} could not be entered. Nothing was saved and nothing was paid` };
    }
    if (!sameRate(state.rateValue, w.rate)) {
      const typed = await driver.executeScript(setRateInPage, state.rateId, w.rate);
      const alertText = await takeAlert(driver);
      if (alertText) {
        return { ok: false, error: `Reliance did not take the ${w.name} rate ${w.rate}. It said "${alertText}". Nothing was saved and nothing was paid` };
      }
      now = await read();
      state = now.get(w.key) || state;
      if (!sameRate(state.rateValue, w.rate)) {
        return {
          ok: false,
          error:
            `Reliance shows the ${w.name} rate as ${state.rateValue || typed || "empty"}, not the policy's ${w.rate}. ` +
            "Nothing was saved and nothing was paid. Check the rate on the policy",
        };
      }
      log(`${w.name} rate set to ${w.rate} (Reliance showed ${row.rateValue || "nothing"}).`);
    } else {
      log(`${w.name} rate is already ${w.rate}.`);
    }
    done.push({ key: w.key, id: state.id, rate: w.rate });
  }
  return { ok: true, done };
}

module.exports = {
  ADDONS,
  rateText,
  requested,
  sameRate,
  readAddonsInPage,
  clickBoxInPage,
  setRateInPage,
  applyRelianceAddons,
};
