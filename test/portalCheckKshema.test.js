const test = require("node:test");
const assert = require("node:assert/strict");
const k = require("../lib/portalCheckKshema");

/**
 * A fake KSHEMA vehicle section: Make (searchable), Model (searchable, the chosen make's models), Variant (the chosen model's
 * variants, no search box). The Make box shows only after the Two-Wheeler product is opened and "Is New Vehicle?" is Yes.
 */
function fakePortal({ makes = {}, sectionOpen = false, wrongPickOnce = "" } = {}) {
  const state = { sectionOpen, isNew: sectionOpen, open: null, search: "", make: "", model: "", variant: "", wheelerClicks: 0, shots: 0, wrongPickOnce };
  const allMakes = Object.keys(makes);
  const listOf = (label) => {
    if (label === "Make") return allMakes;
    if (label === "Model") return Object.keys(makes[state.make] || {});
    if (label === "Variant") return (makes[state.make] || {})[state.model] || [];
    return [];
  };
  const shown = () => {
    const all = listOf(state.open);
    if (state.open === "Variant" || !state.search) return all;
    return all.filter((t) => t.includes(state.search.toUpperCase()));
  };
  const el = (kind, value) => ({ kind, value, getText: async () => value });
  const fields = [
    { key: "isNewVehicle", label: "New vehicle", selectors: ["isNew"] },
    { key: "make", label: "Make", selectors: ["Make"], searchable: true },
    { key: "model", label: "Model", selectors: ["Model"], searchable: true },
    { key: "variant", label: "Variant", selectors: ["Variant"], searchable: false },
  ];
  const visible = (selectors) => {
    const s = selectors[0];
    if (String(s).includes("wheeler")) return el("wheeler");
    if (["Make", "Model", "Variant"].includes(s)) return state.sectionOpen && state.isNew ? el("select", s) : null;
    return null;
  };
  const F = {
    findVisible: async (d, selectors) => ({ element: visible(selectors) }),
    findVisibleOnce: async (d, selectors) => ({ element: visible(selectors) }),
    clickElement: async (d, e) => {
      if (e.kind === "wheeler") {
        state.wheelerClicks += 1;
        state.sectionOpen = true;
      } else if (e.kind === "select") {
        state.open = e.value;
        state.search = "";
      } else if (e.kind === "option") {
        state[state.open.toLowerCase()] = e.value;
        state.open = null;
      }
    },
    collectOptions: async () => ({ panelOpened: !!state.open, options: state.open ? shown().map((t) => el("option", t)) : [] }),
    searchInPanel: async (d, text) => {
      if (!state.open || state.open === "Variant") return false;
      state.search = String(text);
      return true;
    },
    closeOverlay: async () => {
      state.open = null;
    },
    readMatSelectValue: async (d, e) => state[e.value.toLowerCase()] || "",
    selectMatOption: async (d, selectors, text) => {
      const label = selectors[0];
      if (!listOf(label).includes(text)) return { ok: false, reason: "not listed" };
      if (state.wrongPickOnce === text) {
        state.wrongPickOnce = "";
        const other = listOf(label).find((t) => t !== text && t.startsWith(text));
        state[label.toLowerCase()] = other;
        return { ok: true, value: other };
      }
      state[label.toLowerCase()] = text;
      if (label === "Make") state.model = "";
      return { ok: true, value: text };
    },
  };
  const ctx = {
    F,
    fields,
    fillOneField: async (d, data, field, value) => {
      state.isNew = value === "Yes";
      return { ok: true };
    },
    waitForLoader: async () => {},
  };
  const driver = {
    sleep: async () => {},
    executeScript: async () => false,
    takeScreenshot: async () => {
      state.shots += 1;
      return `PNG${state.open || "none"}`;
    },
  };
  return { state, ctx, driver };
}

const MAKES = {
  HONDA: { SHINE: ["100 DX", "DRUM ID OBD 2B"], "SHINE 100": ["DX", "DX OBD2B"], "SHINE 125": ["DISC", "DRUM"], ACTIVA: ["STD"] },
  "HONDA MOTORCYCLE": { "SHINE X": ["STD"] },
  HERO: { SPLENDOR: ["PLUS"] },
};
const names = (items) => items.map((i) => [i.make, i.model, i.variant].filter(Boolean).join(" / "));

test("only a Make: the makes KSHEMA lists for it; the section is opened first (Two-Wheeler, New vehicle Yes)", async () => {
  const p = fakePortal({ makes: MAKES });
  const out = await k.searchKshema(p.driver, { make: "honda" }, { ctx: p.ctx });
  assert.deepEqual(names(out.items), ["HONDA", "HONDA MOTORCYCLE"]);
  assert.equal(p.state.wheelerClicks, 1);
  assert.equal(p.state.isNew, true);
  assert.equal(out.shot, "data:image/png;base64,PNGMake", "the picture is the open Make list");
});

test("Make + Model: each make picked, its models matching the Model text; an open section is not opened again", async () => {
  const p = fakePortal({ makes: MAKES, sectionOpen: true });
  const out = await k.searchKshema(p.driver, { make: "HONDA", model: "SHINE" }, { ctx: p.ctx });
  assert.deepEqual(names(out.items), [
    "HONDA",
    "HONDA MOTORCYCLE",
    "HONDA / SHINE",
    "HONDA / SHINE 100",
    "HONDA / SHINE 125",
    "HONDA MOTORCYCLE / SHINE X",
  ]);
  assert.equal(p.state.wheelerClicks, 0);
  assert.equal(out.shot, "data:image/png;base64,PNGModel");
});

test("Make + Model + Variant: each model's variants matching the text, or all of them with a note when none matches", async () => {
  const p = fakePortal({ makes: MAKES, sectionOpen: true });
  const out = await k.searchKshema(p.driver, { make: "HONDA", model: "SHINE 1", variant: "dx" }, { ctx: p.ctx });
  const variants = names(out.items.filter((i) => i.variant));
  assert.deepEqual(variants, ["HONDA / SHINE 100 / DX", "HONDA / SHINE 100 / DX OBD2B", "HONDA / SHINE 125 / DISC", "HONDA / SHINE 125 / DRUM"]);
  assert.ok(out.notes.some((n) => /SHINE 125: no variant like "DX" - all 2 are shown/.test(n)));
  assert.equal(out.shot, "data:image/png;base64,PNGVariant");
});

test("a pick the portal got wrong is chosen again by hand (SHINE became SHINE 100 once on the real portal)", async () => {
  const p = fakePortal({ makes: MAKES, sectionOpen: true, wrongPickOnce: "SHINE" });
  const out = await k.searchKshema(p.driver, { make: "HONDA", model: "SHINE", variant: "x" }, { ctx: p.ctx });
  assert.ok(names(out.items).includes("HONDA / SHINE / 100 DX"), "SHINE's own variants, not SHINE 100's");
});

test("nothing found: a note, no items but the search still answers with a picture", async () => {
  const p = fakePortal({ makes: MAKES, sectionOpen: true });
  const out = await k.searchKshema(p.driver, { make: "YAMAHA", model: "FZ" }, { ctx: p.ctx });
  assert.deepEqual(out.items, []);
  assert.ok(out.notes.some((n) => /no make like "YAMAHA"/.test(n)));
  assert.ok(out.shot);
});

test("many makes: only the first five are opened, with a note", async () => {
  const many = {};
  for (let i = 1; i <= 7; i++) many[`TVS ${i}`] = { APACHE: ["RTR"] };
  const p = fakePortal({ makes: many, sectionOpen: true });
  const out = await k.searchKshema(p.driver, { make: "TVS", model: "APACHE" }, { ctx: p.ctx });
  assert.equal(out.items.filter((i) => i.model).length, k.MAX_MAKES);
  assert.ok(out.notes.some((n) => /7 makes match "TVS" - only the first 5 were opened/.test(n)));
});

function fakeRow(doc) {
  return {
    doc,
    async updateOne(q, u) {
      Object.assign(doc, u.$set || {});
    },
  };
}

test("commands: a new search seq is answered once, the result and picture saved on the row", async () => {
  const row = fakeRow({ _id: "c1" });
  let calls = 0;
  const onCommand = k.kshemaCommands({}, {
    collection: row,
    id: "c1",
    search: async (d, want) => {
      calls += 1;
      assert.deepEqual(want, { make: "HONDA", model: "SHINE", variant: "" });
      return { items: [{ make: "HONDA" }, { make: "HONDA", model: "SHINE" }], notes: ["a note"], shot: "data:image/png;base64,QQ" };
    },
  });
  await onCommand({ search: { seq: 1, make: "honda", model: "shine" } });
  await onCommand({ search: { seq: 1, make: "honda", model: "shine" } }); // same seq: not again
  assert.equal(calls, 1);
  assert.equal(row.doc.result.count, 2);
  assert.deepEqual(row.doc.result.notes, ["a note"]);
  assert.equal(row.doc.result.text, "HONDA / SHINE");
  assert.equal(row.doc.shot.data, "data:image/png;base64,QQ");
  assert.match(row.doc.message, /KSHEMA listed 2 names for HONDA \/ SHINE/);
});

test("commands: a failed search is saved as the result's error; no make = told to enter one", async () => {
  const row = fakeRow({ _id: "c1" });
  const onCommand = k.kshemaCommands({}, {
    collection: row,
    id: "c1",
    search: async () => {
      throw new Error("The Make box is not on the KSHEMA page");
    },
  });
  await onCommand({ search: { seq: 1, make: "HONDA" } });
  assert.equal(row.doc.result.error, "The Make box is not on the KSHEMA page");
  assert.match(row.doc.message, /stopped/);
  await onCommand({ search: { seq: 2, make: "" } });
  assert.equal(row.doc.result.error, "Enter the make to search");
});
