"use strict";

/**
 * Page snapshots for the speed work (owner, 2026-12-29): the HTML of the portal page at the main points of a run, plus a
 * short list of every visible field / button on it (tag, id, name, type, its label text), so the fastest and surest
 * element for each field can be chosen from the REAL page.
 *
 * OFF unless PAGE_SNAPSHOTS is true / 1 / yes / on in the .env (read at call time). Meant for a LOCAL test run only:
 * the page holds the customer's details, so the files stay on this machine in page_snapshots/ (gitignored) and are never
 * uploaded. Never throws, never changes what the run does; when off it returns at once.
 */
const fs = require("fs");
const path = require("path");

const ON = new Set(["true", "1", "yes", "on"]);
const isOn = (env = process.env) => ON.has(String(env.PAGE_SNAPSHOTS ?? "").trim().toLowerCase());
const dirOf = (env = process.env) => env.PAGE_SNAPSHOTS_DIR || path.join(__dirname, "..", "page_snapshots");

/** IN THE PAGE: every visible input / select / textarea / button / link-button, with the text a person reads beside it. */
function fieldsInPage() {
  function shown(el) {
    var r = el.getBoundingClientRect();
    var s = window.getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden";
  }
  function labelOf(el) {
    if (el.id) {
      var l = document.querySelector('label[for="' + el.id + '"]');
      if (l) return l.textContent;
    }
    var p = el.closest && el.closest("label");
    if (p) return p.textContent;
    var row = el.closest && el.closest("tr, .form-group, .row, li, div");
    return row ? row.textContent : "";
  }
  var out = [];
  var els = document.querySelectorAll("input, select, textarea, button, a.btn, a[onclick], input[type=button], input[type=submit]");
  for (var i = 0; i < els.length && out.length < 600; i++) {
    var el = els[i];
    if (el.type === "hidden" || !shown(el)) continue;
    out.push({
      tag: el.tagName.toLowerCase(),
      id: el.id || "",
      name: el.getAttribute("name") || "",
      type: el.getAttribute("type") || "",
      cls: String(el.className || "").slice(0, 60),
      role: el.getAttribute("data-role") || "",
      text: String(el.value && el.tagName === "BUTTON" ? el.value : el.textContent || el.value || "").replace(/\s+/g, " ").trim().slice(0, 60),
      label: String(labelOf(el) || "").replace(/\s+/g, " ").trim().slice(0, 80),
    });
  }
  return { url: location.pathname, title: document.title, fields: out };
}

let counter = 0;

/** Save the page as <dir>/<run>/<nn>-<name>.html and .fields.json. Never throws. */
async function snap(driver, name, { env = process.env, run = "" } = {}) {
  if (!isOn(env) || !driver) return "";
  try {
    const dir = path.join(dirOf(env), String(run || "run").replace(/[^A-Za-z0-9_.-]+/g, "_"));
    fs.mkdirSync(dir, { recursive: true });
    counter += 1;
    const base = path.join(dir, `${String(counter).padStart(2, "0")}-${String(name).replace(/[^A-Za-z0-9_.-]+/g, "_")}`);
    const html = await driver.getPageSource();
    fs.writeFileSync(`${base}.html`, html, "utf8");
    const fields = await driver.executeScript(fieldsInPage).catch(() => null);
    if (fields) fs.writeFileSync(`${base}.fields.json`, JSON.stringify(fields, null, 1), "utf8");
    console.log(`📄 [snapshot] ${path.basename(base)} saved (${fields ? fields.fields.length : 0} fields)`);
    return `${base}.html`;
  } catch (e) {
    console.log(`📄 [snapshot] ${name} could not be saved: ${e && e.message}`);
    return "";
  }
}

module.exports = { snap, isOn, fieldsInPage };
