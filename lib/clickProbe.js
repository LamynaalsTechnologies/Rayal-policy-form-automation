"use strict";

/**
 * Click probe for the speed work (owner, 2026-12-29). For EVERY click / typing the run does on the portal it writes one
 * line to page_snapshots/clicks-<session>.jsonl:
 *   - which code line did it, and the locator the code used to find the element (css / xpath / id ...)
 *   - the element's full data: tag, id, name, type, class, Kendo data-role, text, label, size, whether its id is unique on
 *     the page, whether its id looks generated (changes every load), whether something covered it at that moment
 *   - the loader the click brought: whether a .k-loading-mask / jQuery ajax / page load started, and how many ms after
 *     the click the page was free again (measured IN the page, so the run is never held up waiting for it)
 * so each field's best element and the right wait can be chosen from real data.
 *
 * OFF unless PAGE_SNAPSHOTS is on (read at every command), so on the server nothing is added at all. LOCAL test runs only:
 * the lines hold field text, so the folder is gitignored and never uploaded.
 *
 * Never changes what a command does: the click / typing itself is sent exactly as before; the probe only adds one short
 * read before it, and every error of the probe is swallowed. If a browser alert is open the probe stays out (a script
 * then could make Chrome close the alert), and it never probes its own commands.
 */
const fs = require("fs");
const path = require("path");
const { isOn } = require("./pageSnapshot");

const dirOf = (env = process.env) => env.PAGE_SNAPSHOTS_DIR || path.join(__dirname, "..", "page_snapshots");

/** IN THE PAGE: describe the element, collect the loader results of earlier clicks, start watching for this one. */
function probeInPage(el, seq, kind) {
  var now = Date.now();
  var W = window;
  var store = (W.__rbProbe = W.__rbProbe || { list: {} });
  // earlier clicks on this page: hand back the ones whose watch has finished
  var done = [];
  for (var k in store.list) {
    if (store.list[k].finished) {
      done.push(store.list[k]);
      delete store.list[k];
    }
  }
  function busyNow() {
    var masks = document.querySelectorAll(".k-loading-mask, .k-loading-image, .loading, .loader, #loader, .blockUI");
    for (var i = 0; i < masks.length; i++) {
      var r = masks[i].getBoundingClientRect();
      var s = getComputedStyle(masks[i]);
      if (r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden") {
        return "mask:" + (masks[i].className || masks[i].id || masks[i].tagName);
      }
    }
    if (W.jQuery && W.jQuery.active > 0) return "ajax:" + W.jQuery.active;
    if (document.readyState !== "complete") return "page:" + document.readyState;
    return "";
  }
  var info = { error: "" };
  try {
    var r = el.getBoundingClientRect();
    var cx = r.left + r.width / 2;
    var cy = r.top + r.height / 2;
    var top = document.elementFromPoint(cx, cy);
    var covered = top && top !== el && !el.contains(top) ? (top.tagName + "#" + (top.id || "") + "." + String(top.className || "").slice(0, 40)) : "";
    var lab = "";
    if (el.id) {
      var l = document.querySelector('label[for="' + el.id + '"]');
      if (l) lab = l.textContent;
    }
    if (!lab) {
      var row = el.closest("tr, .form-group, li");
      if (row) lab = row.textContent;
    }
    var widget = el.closest(".k-widget");
    var kendoInput = widget ? widget.querySelector("[data-role]") : null;
    var path = [];
    for (var n = el; n && n.nodeType === 1 && path.length < 8; n = n.parentElement) {
      path.unshift(n.tagName.toLowerCase() + (n.id ? "#" + n.id : ""));
      if (n.id) break;
    }
    info = {
      tag: el.tagName.toLowerCase(),
      id: el.id || "",
      idUnique: el.id ? document.querySelectorAll('[id="' + el.id + '"]').length === 1 : false,
      idLooksGenerated: el.id ? /\d{4,}|[0-9a-f]{8}-|^ext-|^ui-id|_active$/i.test(el.id) : false,
      name: el.getAttribute("name") || "",
      type: el.getAttribute("type") || "",
      cls: String(el.className || "").slice(0, 80),
      role: el.getAttribute("data-role") || el.getAttribute("role") || "",
      kendo: kendoInput ? (kendoInput.getAttribute("data-role") || "") + "#" + (kendoInput.id || "") : "",
      ariaOwns: el.getAttribute("aria-owns") || el.getAttribute("aria-controls") || "",
      text: String(el.value || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60),
      label: String(lab || "").replace(/\s+/g, " ").trim().slice(0, 80),
      size: Math.round(r.width) + "x" + Math.round(r.height),
      inView: r.top >= 0 && r.bottom <= (W.innerHeight || 0),
      covered: covered,
      disabled: !!el.disabled,
      path: path.join(" > "),
      inFrame: W !== W.top,
      url: location.pathname,
      busyBefore: busyNow(),
    };
  } catch (e) {
    info.error = String(e && e.message);
  }
  // watch this click's loader in the page: when did the page get busy, and when free again
  var rec = { seq: seq, kind: kind, t0: now, busyFrom: 0, busyKind: "", freeAt: 0, finished: false };
  store.list[seq] = rec;
  var quietSince = 0;
  var timer = setInterval(function () {
    var t = Date.now();
    var b = busyNow();
    if (b) {
      if (!rec.busyFrom) {
        rec.busyFrom = t;
        rec.busyKind = b;
      }
      quietSince = 0;
    } else {
      if (!quietSince) quietSince = t;
      // free for 300 ms after being busy -> that is the end of the loader; never busy within 1.5 s -> no loader
      if ((rec.busyFrom && t - quietSince >= 300) || (!rec.busyFrom && t - now >= 1500)) {
        rec.freeAt = rec.busyFrom ? quietSince : 0;
        rec.finished = true;
        clearInterval(timer);
      }
    }
    if (t - now > 30000) {
      rec.freeAt = -1; // still busy after 30 s
      rec.finished = true;
      clearInterval(timer);
    }
  }, 50);
  return { info: info, done: done };
}

const locatorOfElement = new Map(); // element id -> "css: #x" (from the find that gave the element)
const files = new Map(); // folder|session id -> file path
let seq = 0;
let busy = false; // never probe the probe's own commands

function fileFor(sessionId, env) {
  const dir = dirOf(env);
  const key = `${dir}|${sessionId}`;
  if (files.has(key)) return files.get(key);
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const file = path.join(dir, `clicks-${stamp}-${String(sessionId).slice(0, 8)}.jsonl`);
  files.set(key, file);
  return file;
}

function write(sessionId, line, env) {
  try {
    fs.appendFileSync(fileFor(sessionId, env), JSON.stringify(line) + "\n", "utf8");
  } catch (_) {
    /* never matters to the run */
  }
}

function callSite() {
  const lines = String(new Error().stack || "").split("\n").slice(2);
  const root = path.join(__dirname, "..");
  for (const line of lines) {
    const m = line.match(/\(((?:[A-Za-z]:\\|\/)[^()]+):(\d+):\d+\)\s*$/) || line.match(/\bat ((?:[A-Za-z]:\\|\/)[^()\s]+):(\d+):\d+\s*$/);
    if (!m || m[1].includes("node_modules") || /[\\/]lib[\\/](clickProbe|stepTiming|holdStop|stallWatch)\.js$/.test(m[1])) continue;
    return `${path.relative(root, m[1]).split(path.sep).join("/")}:${m[2]}`;
  }
  return "?";
}

const elementIdOf = async (el) => {
  try {
    return el && typeof el.getId === "function" ? String(await el.getId()) : "";
  } catch (_) {
    return "";
  }
};

/** What the command is, when it is one we probe: { kind, el } or null. */
function probeTarget(name, command) {
  const param = (k) => {
    try {
      return command.getParameter(k);
    } catch (_) {
      return undefined;
    }
  };
  if (name === "clickElement") return { kind: "click", el: param("id") };
  if (name === "sendKeysToElement") {
    const text = param("text");
    const keys = Array.isArray(text) ? text.join("") : String(text ?? "");
    // only say what kind of keys, never the text itself (customer data)
    const kind = /^[\uE000-\uF8FF]+$/.test(keys) ? "keys:special" : `type:${keys.length}ch`;
    return { kind, el: param("id") };
  }
  if (name === "executeScript") {
    const script = String(param("script") || "");
    const args = param("args") || [];
    if (/\.click\(\)/.test(script) && args[0] && typeof args[0].getId === "function") return { kind: "script-click", el: args[0] };
  }
  return null;
}

/**
 * Install once on selenium's WebDriver class (server.js), after stepTiming. Does nothing per command unless
 * PAGE_SNAPSHOTS is on at that moment.
 */
function installClickProbe(WebDriverClass, { env = process.env } = {}) {
  const proto = WebDriverClass && WebDriverClass.prototype;
  if (!proto || typeof proto.execute !== "function" || proto.__clickProbeInstalled) return false;
  const originalExecute = proto.execute;

  proto.execute = function probedExecute(command, ...rest) {
    if (busy || !isOn(env)) return originalExecute.call(this, command, ...rest);
    const name = (() => {
      try {
        return String(command.getName());
      } catch (_) {
        return "";
      }
    })();

    // remember which locator found each element
    if (/^find(Child)?Elements?$/.test(name)) {
      let using = "";
      let value = "";
      try {
        using = command.getParameter("using");
        value = command.getParameter("value");
      } catch (_) {}
      const p = originalExecute.call(this, command, ...rest);
      Promise.resolve(p)
        .then(async (res) => {
          const list = Array.isArray(res) ? res : [res];
          for (let i = 0; i < list.length && i < 50; i++) {
            const id = await elementIdOf(list[i]);
            if (id) locatorOfElement.set(id, `${using}: ${value}${Array.isArray(res) ? ` [${i}]` : ""}`);
          }
          if (locatorOfElement.size > 5000) locatorOfElement.clear();
        })
        .catch(() => {});
      return p;
    }

    const target = probeTarget(name, command);
    if (!target) return originalExecute.call(this, command, ...rest);

    const driver = this;
    const site = callSite();
    const mySeq = ++seq;
    const run = async () => {
      let line = null;
      busy = true;
      try {
        const sessionId = await driver.getSession().then((s) => s.getId()).catch(() => "nosession");
        // an open browser alert: stay out, a script now could make Chrome close it
        const alertOpen = await driver.switchTo().alert().then(() => true, () => false);
        if (!alertOpen) {
          const elId = await elementIdOf(target.el);
          const res = await driver.executeScript(probeInPage, target.el, mySeq, target.kind).catch((e) => ({ info: { error: String(e && e.message).slice(0, 120) }, done: [] }));
          line = { seq: mySeq, at: new Date().toISOString(), site, action: target.kind, locator: locatorOfElement.get(elId) || "(element from an earlier find)", ...res.info };
          for (const d of res.done || []) {
            write(sessionId, { loaderOf: d.seq, busy: d.busyKind || "none", startedAfterMs: d.busyFrom ? d.busyFrom - d.t0 : null, freeAfterMs: d.freeAt > 0 ? d.freeAt - d.t0 : d.freeAt === -1 ? "still busy after 30s" : 0 }, env);
          }
          line.sessionId = sessionId;
        }
      } catch (_) {
        line = null;
      } finally {
        busy = false;
      }
      const t = Date.now();
      try {
        return await originalExecute.call(driver, command, ...rest);
      } catch (error) {
        if (line) line.clickError = String(error && error.message).split("\n")[0].slice(0, 160);
        throw error;
      } finally {
        if (line) {
          line.commandMs = Date.now() - t;
          const sessionId = line.sessionId;
          delete line.sessionId;
          write(sessionId, line, env);
        }
      }
    };
    return run();
  };

  Object.defineProperty(proto, "__clickProbeInstalled", { value: true });
  return true;
}

module.exports = { installClickProbe, probeTarget, probeInPage };
