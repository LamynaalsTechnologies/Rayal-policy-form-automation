// Reliance Check (2026-12-11): lib/relianceCdPending.js - Search, the loader, every page, all-or-nothing - with a fake page.
const test = require("node:test");
const assert = require("node:assert");
const cd = require("../lib/relianceCdPending");

/** A fake CD Replenishment page: `rows` all the pending rows, `size` per page; Search shows a loader for `loadReads`. */
function fakePage({ rows = [], size = 10, loadReads = 2, searchButton = true, dropPage = 0, stuckLoading = false } = {}) {
  const st = { searched: false, loadLeft: 0, page: 1, ticks: 0, clicks: [] };
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const view = () => {
    if (!st.searched) return { hasGrid: true, loading: false, rows: [], signature: "", pager: { present: true, current: 0, from: 0, to: 0, total: 0, info: "No items to display", nextEnabled: false, firstEnabled: false } };
    if (stuckLoading || st.loadLeft > 0) {
      st.loadLeft--;
      return { hasGrid: true, loading: true, rows: [], signature: "", pager: { present: true, current: 0, info: "" } };
    }
    let r = rows.slice((st.page - 1) * size, st.page * size);
    if (dropPage === st.page) r = r.slice(1);
    const from = rows.length ? (st.page - 1) * size + 1 : 0;
    const to = Math.min(st.page * size, rows.length);
    return {
      hasGrid: true,
      loading: false,
      rows: r,
      signature: r.map((x) => x.ProposalNo).join("|"),
      pager: { present: true, current: rows.length ? st.page : 0, from, to, total: rows.length, info: rows.length ? `${from} - ${to} of ${rows.length} items` : "No items to display", nextEnabled: st.page < pages, firstEnabled: st.page > 1 },
    };
  };
  return {
    st,
    async executeScript(fn, ...args) {
      if (fn === cd.readCdGridInPage) return view();
      if (fn === cd.pressSearchInPage) {
        st.clicks.push("search");
        if (!searchButton) return { pressed: false };
        st.searched = true;
        st.loadLeft = loadReads;
        return { pressed: true, via: "button" };
      }
      if (fn === cd.goToCdPageInPage) {
        st.clicks.push(args[1]);
        if (args[1] === "next") st.page++;
        else st.page = 1;
        return { clicked: true };
      }
      throw new Error("unexpected script");
    },
  };
}
const row = (n) => ({ ProposalNo: `R${100 + n}`, QuoteNumber: n % 2 ? `9202${n}` : "", productName: "Private Car", PayableAmt: "1,000", OTPStatus: "Verified" });
let clock = 0;
const fast = { now: () => clock, sleep: async (ms) => void (clock += ms), pollMs: 100, minSearchMs: 300 };

test("Search, the loader, then all 23 rows over 3 pages; only Search and next are pressed", async () => {
  const rows = Array.from({ length: 23 }, (_, i) => row(i));
  const page = fakePage({ rows });
  const out = await cd.readCdPendingPolicies(page, fast);
  assert.equal(out.pending.length, 23);
  assert.equal(out.total, 23);
  assert.equal(out.pages, 3);
  assert.deepEqual(page.st.clicks, ["search", "next", "next"]);
  assert.deepEqual(out.pending[1], { proposalNo: "R101", policyNumber: "92021", productName: "Private Car", issueDate: "", insuredName: "", payableAmount: "1,000", verificationStatus: "Verified", rejectionRemarks: "" });
});

test("an empty list after Search = nothing pending (every policy finished)", async () => {
  const out = await cd.readCdPendingPolicies(fakePage({ rows: [] }), fast);
  assert.deepEqual(out.pending, []);
  assert.equal(out.total, 0);
});

test("a page that shows fewer rows than the pager says: the check fails, never a partial list", async () => {
  const rows = Array.from({ length: 15 }, (_, i) => row(i));
  await assert.rejects(cd.readCdPendingPolicies(fakePage({ rows, dropPage: 2 }), fast), (e) => e.code === "CD_READ_INCOMPLETE" && /Read 14 of the 15/.test(e.message));
});

test("no Search button / the loader never ends: each its own sentence", async () => {
  await assert.rejects(cd.readCdPendingPolicies(fakePage({ searchButton: false }), fast), (e) => e.code === "CD_SEARCH_NOT_FOUND");
  await assert.rejects(cd.readCdPendingPolicies(fakePage({ rows: [row(1)], stuckLoading: true }), { ...fast, searchWaitMs: 2000 }), (e) => e.code === "CD_SEARCH_TIMEOUT");
});

test("a loader-like element that never goes away on the idle page: only the grid's own mask is watched", async () => {
  const rows = Array.from({ length: 3 }, (_, i) => row(i));
  const page = fakePage({ rows });
  const inner = page.executeScript.bind(page);
  page.executeScript = async (fn, ...args) => {
    const v = await inner(fn, ...args);
    if (fn === cd.readCdGridInPage && !args[1]) return { ...v, loading: true }; // the broad loader check always says "loading"
    return v;
  };
  const out = await cd.readCdPendingPolicies(page, { ...fast, gridWaitMs: 1000 });
  assert.equal(out.pending.length, 3);
});
