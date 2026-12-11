/**
 * Reliance Check (owner, 2026-12-11) - read the CD Replenishment list: every policy in it is still PENDING at Reliance;
 * one of ours that is not in it, Reliance has finished.
 *
 * On Payment > CD Replenshiment:
 *   1. press Search (#btnSearchUsers, the page's SubmitUsers()); the page shows its loader, then fills the Kendo grid
 *      #CustomerPaymentGrid;
 *   2. read every row of every page (pager: first / previous / numbers / next / last, "1 - 10 of 23 items");
 *   3. the rows read must add up to the pager's total, else the check fails - a row missed would wrongly show a pending
 *      policy as finished, so never a partial list.
 *
 * READ ONLY. The same list is where a policy run ticks its proposal at payment time: this never ticks a checkbox, never
 * presses a payment button, never changes a filter - it presses Search and the pager links, nothing else.
 *
 * The in-page functions are self-contained (selenium sends their source); everything takes the driver and the clock as
 * arguments, so it is tested with fakes (test/relianceCdPending.test.js).
 */
const GRID_ID = "CustomerPaymentGrid";
const MAX_PAGES = 300;

class CdReadError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "CheckError"; // the check's own failures (relianceCheckJob.sentenceOf reads code + message)
    this.code = code;
  }
}

/* ------------------------------ in the page ------------------------------ */

/** Press Search: the real button, else the page's own function. */
function pressSearchInPage() {
  var btn = document.getElementById("btnSearchUsers") || document.querySelector("input[value='Search'][onclick*='SubmitUsers']");
  if (btn) {
    btn.click();
    return { pressed: true, via: "button" };
  }
  if (typeof window.SubmitUsers === "function") {
    window.SubmitUsers();
    return { pressed: true, via: "SubmitUsers()" };
  }
  return { pressed: false };
}

/**
 * The grid in one read: its rows (by the header's data-field, hidden columns included), the pager, and whether a loader
 * is on screen. Reads only.
 */
function readCdGridInPage(gridId, kendoMaskOnly) {
  function text(el) {
    return String((el && (el.innerText || el.textContent)) || "").replace(/\s+/g, " ").trim();
  }
  function shown(el) {
    if (!el) return false;
    var r = el.getBoundingClientRect();
    var s = window.getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden" && s.opacity !== "0";
  }
  function num(v) {
    var n = parseInt(String(v || "").replace(/[^0-9]/g, ""), 10);
    return isNaN(n) ? 0 : n;
  }
  var i;
  // any loader on screen: Kendo's mask, a blockUI overlay, the site's own loader
  var loading = false;
  var loaders = document.querySelectorAll(
    kendoMaskOnly
      ? ".k-loading-mask"
      : ".k-loading-mask, .blockUI.blockOverlay, .blockUI.blockMsg, #loader, #Loader, #divLoader, #loading, .loader, .loading, .loading-overlay, [id*='oader'], [class*='oader']"
  );
  for (i = 0; i < loaders.length && !loading; i++) if (shown(loaders[i])) loading = true;

  var grid = document.getElementById(gridId);
  var out = { hasGrid: !!grid, loading: loading, rows: [], signature: "", pager: { present: false, current: 1, from: 0, to: 0, total: 0, info: "", nextEnabled: false, firstEnabled: false } };
  if (!grid) return out;

  var heads = grid.querySelectorAll("thead th");
  var fields = [];
  for (i = 0; i < heads.length; i++) fields.push(heads[i].getAttribute("data-field") || "col" + i);
  var trs = grid.querySelectorAll("tbody tr");
  var sig = [];
  for (i = 0; i < trs.length; i++) {
    var tds = trs[i].querySelectorAll("td");
    if (!tds.length || /k-no-data|k-grouping-row/.test(trs[i].className || "")) continue;
    var row = {};
    for (var c = 0; c < tds.length && c < fields.length; c++) {
      if (fields[c] === "SelectPolicy" || fields[c] === "EMandateID" && row.EMandateID !== undefined) continue;
      row[fields[c]] = text(tds[c]);
    }
    out.rows.push(row);
    sig.push((row.ProposalNo || "") + "/" + (row.QuoteNumber || ""));
  }
  out.signature = sig.join("|");

  var pager = grid.querySelector(".k-pager-wrap, .k-grid-pager");
  if (!pager) return out;
  var p = out.pager;
  p.present = true;
  var sel = pager.querySelector(".k-pager-numbers .k-state-selected, .k-pager-numbers .k-current-page");
  p.current = sel ? num(text(sel)) : 0;
  var info = pager.querySelector(".k-pager-info");
  p.info = text(info);
  var m = p.info.match(/(\d+)\s*[-–]\s*(\d+)\s*of\s*(\d+)/i);
  if (m) {
    p.from = parseInt(m[1], 10);
    p.to = parseInt(m[2], 10);
    p.total = parseInt(m[3], 10);
  }
  function enabled(iconClass, titlePart) {
    var icon = pager.querySelector("." + iconClass);
    var a = icon ? (icon.closest ? icon.closest("a") : icon.parentNode) : null;
    if (!a) {
      var as = pager.querySelectorAll("a");
      for (var k = 0; k < as.length; k++) if (String(as[k].getAttribute("title") || "").toLowerCase().indexOf(titlePart) >= 0) a = as[k];
    }
    return !!a && !/(^|\s)k-state-disabled(\s|$)/.test(a.className || "");
  }
  p.nextEnabled = enabled("k-i-arrow-e", "next page");
  p.firstEnabled = enabled("k-i-seek-w", "first page");
  return out;
}

/** Click the grid pager's next / first link (the page's own handlers run). */
function goToCdPageInPage(gridId, action) {
  var grid = document.getElementById(gridId);
  var pager = grid ? grid.querySelector(".k-pager-wrap, .k-grid-pager") : null;
  if (!pager) return { clicked: false, reason: "no pager" };
  var iconClass = action === "first" ? "k-i-seek-w" : "k-i-arrow-e";
  var icon = pager.querySelector("." + iconClass);
  var a = icon ? (icon.closest ? icon.closest("a") : icon.parentNode) : null;
  if (!a) return { clicked: false, reason: "no " + action + " link" };
  if (/(^|\s)k-state-disabled(\s|$)/.test(a.className || "")) return { clicked: false, reason: "the " + action + " link is disabled" };
  a.click();
  return { clicked: true };
}

/* -------------------------------- in node -------------------------------- */

/** One row as kept on the check (the portal's names -> ours). */
const pendingOf = (r) => ({
  proposalNo: r.ProposalNo || "",
  policyNumber: r.QuoteNumber || "",
  productName: r.productName || "",
  issueDate: r.PolicyIssueDate || "",
  insuredName: r.InsuredName || "",
  payableAmount: r.PayableAmt || "",
  verificationStatus: r.OTPStatus || "",
  rejectionRemarks: r.RejectionRemarks || "",
});

async function poll(read, { timeoutMs, pollMs, now, sleep }) {
  const end = now() + timeoutMs;
  for (;;) {
    const v = await Promise.resolve()
      .then(read)
      .catch(() => null);
    if (v) return v;
    if (now() >= end) return null;
    await sleep(pollMs);
  }
}

/**
 * Search, then every row of every page.
 * @returns {Promise<{ pending: Array, total: number, pages: number }>}
 */
async function readCdPendingPolicies(driver, o = {}) {
  const {
    log = () => {},
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    now = Date.now,
    gridWaitMs = 20000,
    searchWaitMs = 90000,
    pageWaitMs = 30000,
    pollMs = 500,
    minSearchMs = 1500,
    maxPages = MAX_PAGES,
  } = o;
  const wait = { pollMs, now, sleep };
  let kendoMaskOnly = false;
  const read = () => driver.executeScript(readCdGridInPage, GRID_ID, kendoMaskOnly);

  // 1. the page and its grid, settled (no loader)
  const before = await poll(async () => {
    const s = await read();
    return s && s.hasGrid ? s : null;
  }, { ...wait, timeoutMs: gridWaitMs });
  if (!before) throw new CdReadError("CD_GRID_NOT_FOUND", "The CD Replenishment page opened, but its policy list was not found");
  if (before.loading) {
    const idle = await poll(async () => {
      const s = await read();
      return s && !s.loading ? s : null;
    }, { ...wait, timeoutMs: gridWaitMs });
    // something that looks like a loader stays on the idle page: watch only the grid's own Kendo mask from here
    if (!idle) {
      kendoMaskOnly = true;
      log("a loader-like element stays on the page; watching only the list's own loading mask");
    }
  }

  // 2. Search, then the loader comes and goes; the list is settled when no loader shows and two reads in a row agree
  const pressed = await driver.executeScript(pressSearchInPage);
  if (!pressed || !pressed.pressed) throw new CdReadError("CD_SEARCH_NOT_FOUND", "The Search button was not found on the CD Replenishment page");
  log(`Pressed Search (${pressed.via}); waiting for the list`);
  const startedAt = now();
  let last = null;
  const settled = await poll(async () => {
    const s = await read();
    if (!s || !s.hasGrid || s.loading || now() - startedAt < minSearchMs) {
      last = null;
      return null;
    }
    const key = `${s.signature}#${s.pager.info}`;
    const same = last === key;
    last = key;
    return same ? s : null;
  }, { ...wait, timeoutMs: searchWaitMs });
  if (!settled) throw new CdReadError("CD_SEARCH_TIMEOUT", "The CD Replenishment list did not finish loading after Search. Please press Check again");

  let state = settled;
  // 3. from page 1
  if (state.pager.present && state.pager.current > 1 && state.pager.firstEnabled) {
    await driver.executeScript(goToCdPageInPage, GRID_ID, "first");
    const first = await poll(async () => {
      const s = await read();
      return s && !s.loading && s.pager.current === 1 && s.signature !== state.signature ? s : null;
    }, { ...wait, timeoutMs: pageWaitMs });
    if (!first) throw new CdReadError("CD_PAGE_FAILED", "Could not go back to page 1 of the CD Replenishment list");
    state = first;
  }

  // 4. every page
  const seen = new Map();
  let pages = 0;
  for (;;) {
    pages++;
    for (const r of state.rows) {
      const row = pendingOf(r);
      const key = `${row.proposalNo}|${row.policyNumber}|${row.productName}|${row.payableAmount}`;
      if (!seen.has(key)) seen.set(key, row);
    }
    const p = state.pager;
    log(`Page ${p.current || pages}: ${state.rows.length} rows (${p.info || "no pager"})`);
    if (!p.present || !p.nextEnabled || (p.total && p.to >= p.total)) break;
    if (pages >= maxPages) throw new CdReadError("CD_TOO_MANY_PAGES", `The CD Replenishment list has more than ${maxPages} pages`);
    const target = (p.current || pages) + 1;
    const moved = await driver.executeScript(goToCdPageInPage, GRID_ID, "next");
    if (!moved || !moved.clicked) throw new CdReadError("CD_PAGE_FAILED", `Could not open page ${target} of the CD Replenishment list (${(moved && moved.reason) || "no link"})`);
    const prev = state;
    const next = await poll(async () => {
      const s = await read();
      if (!s || s.loading || !s.rows.length) return null;
      if (s.pager.present && s.pager.current && s.pager.current !== target) return null;
      return s.signature !== prev.signature ? s : null;
    }, { ...wait, timeoutMs: pageWaitMs });
    if (!next) throw new CdReadError("CD_PAGE_FAILED", `Page ${target} of the CD Replenishment list did not load. Please press Check again`);
    state = next;
  }

  // 5. all of it, or nothing
  const pending = [...seen.values()];
  const total = settled.pager.total || 0;
  const rowsRead = pending.length;
  if (total && rowsRead !== total) {
    throw new CdReadError(
      "CD_READ_INCOMPLETE",
      `Read ${rowsRead} of the ${total} policies in the CD Replenishment list. Nothing was marked; please press Check again`
    );
  }
  return { pending, total: total || rowsRead, pages };
}

module.exports = { GRID_ID, CdReadError, pressSearchInPage, readCdGridInPage, goToCdPageInPage, pendingOf, readCdPendingPolicies };
