"use strict";
// Portal Check, Reliance next step (2026-12-19): the page asks for a search, the open window runs it. No browser, no database:
// node --require ./test/support/noRealWorld.js --test test/portalCheckReliance.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const { relianceCommands } = require("../lib/portalCheckReliance");

function fakeCollection() {
  const doc = { _id: "c1" };
  return {
    doc,
    async updateOne(_q, u) {
      Object.assign(doc, u.$set || {});
    },
  };
}
const quiet = () => {};

test("a search the page asked for: the page opens once, the list is read, the result and the picture are saved", async () => {
  const col = fakeCollection();
  let opened = 0;
  const searches = [];
  const on = relianceCommands({}, {
    collection: col, id: "c1", log: quiet,
    openPage: async () => { opened += 1; },
    search: async (_d, text) => { searches.push(text); return { lines: ["HONDA | unicorn | 160", "HONDA | dio"], shot: "data:image/png;base64,AAAA" }; },
  });
  await on({ search: { seq: 1, text: "honda" } });
  assert.equal(opened, 1);
  assert.deepEqual(searches, ["honda"]);
  assert.equal(col.doc.result.count, 2);
  assert.deepEqual(col.doc.result.lines, ["HONDA | unicorn | 160", "HONDA | dio"]);
  assert.equal(col.doc.result.seq, 1);
  assert.equal(col.doc.shot.data, "data:image/png;base64,AAAA");
  assert.match(col.doc.message, /Reliance listed 2 lines for "honda"/);
  assert.equal(col.doc.step, "logged-in");
  await on({ search: { seq: 1, text: "honda" } }); // the same request again: nothing more
  assert.equal(searches.length, 1);
  await on({ search: { seq: 2, text: "hero" } });
  assert.equal(opened, 1, "the page stays open for the next search");
  assert.deepEqual(searches, ["honda", "hero"]);
  assert.equal(col.doc.result.seq, 2);
});

test("nothing asked = nothing done", async () => {
  const col = fakeCollection();
  const on = relianceCommands({}, { collection: col, id: "c1", log: quiet, openPage: async () => { throw new Error("no"); }, search: async () => { throw new Error("no"); } });
  await on({});
  await on({ search: null });
  assert.deepEqual(col.doc, { _id: "c1" });
});

test("a list Reliance leaves empty is said in words", async () => {
  const col = fakeCollection();
  const on = relianceCommands({}, { collection: col, id: "c1", log: quiet, openPage: async () => {}, search: async () => ({ lines: [], shot: "" }) });
  await on({ search: { seq: 1, text: "zzz" } });
  assert.equal(col.doc.result.count, 0);
  assert.match(col.doc.message, /listed nothing for "zzz"/);
});

test("a search that fails is saved as the answer, the window stays, and the next search opens the page again", async () => {
  const col = fakeCollection();
  let opened = 0;
  let fail = true;
  const on = relianceCommands({}, {
    collection: col, id: "c1", log: quiet,
    openPage: async () => { opened += 1; },
    search: async () => { if (fail) throw new Error("the list never opened"); return { lines: ["A | b"], shot: "" }; },
  });
  await on({ search: { seq: 1, text: "honda" } });
  assert.equal(col.doc.result.error, "the list never opened");
  assert.equal(col.doc.result.count, 0);
  fail = false;
  await on({ search: { seq: 2, text: "honda" } });
  assert.equal(opened, 2);
  assert.equal(col.doc.result.count, 1);
  assert.equal(col.doc.result.error, "");
});

test("an empty text is answered, not searched", async () => {
  const col = fakeCollection();
  const on = relianceCommands({}, { collection: col, id: "c1", log: quiet, openPage: async () => { throw new Error("no"); }, search: async () => { throw new Error("no"); } });
  await on({ search: { seq: 1, text: "   " } });
  assert.match(col.doc.result.error, /Nothing was typed/);
});
