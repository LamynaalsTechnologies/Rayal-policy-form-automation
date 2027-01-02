// Reliance's RTO box: the code gets its hyphen, the city decides the line. Lines are the ones Reliance really listed (probe 2026-12-19).
// node --require ./test/support/noRealWorld.js --test test/relianceRtoPick.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const { hyphenCode, similarity, bestLine, planRtoPick } = require("../lib/relianceRtoPick");

const TN55 = ["TAMIL NADU | Alangudi | TN-55BQ", "TAMIL NADU | Aranthangi | TN-55", "TAMIL NADU | Aranthangi | TN-55Z", "TAMIL NADU | Iluppur | TN-55Y", "TAMIL NADU | Pudukottai | TN-55"];

test("the code gets its hyphen", () => {
  assert.equal(hyphenCode("TN55"), "TN-55");
  assert.equal(hyphenCode("tn 55"), "TN-55");
  assert.equal(hyphenCode("TN-55"), "TN-55");
  assert.equal(hyphenCode("TN5"), "TN-5"); // digits are never changed
  assert.equal(hyphenCode("TN01"), "TN-01");
  assert.equal(hyphenCode("DL1C"), "DL-1C");
  assert.equal(hyphenCode("PY01"), "PY-01");
});

test("place names that are spelt differently are still alike", () => {
  assert.ok(similarity("ILLUPPUR", "Iluppur") >= 0.9);
  assert.ok(similarity("PUDUKOTTAI", "Pudukkottai") >= 0.9);
  assert.ok(similarity("ARANTHANGI", "Pudukottai") < 0.5);
});

test("the city picks the line; the plain code beats its suffix twin", () => {
  assert.equal(bestLine(TN55, { code: "TN-55", city: "PUDUKOTTAI" }).code, "TN-55");
  assert.match(bestLine(TN55, { code: "TN-55", city: "PUDUKOTTAI" }).text, /Pudukottai/);
  assert.equal(bestLine(TN55, { code: "TN-55", city: "ARANTHANGI" }).code, "TN-55");
  assert.match(bestLine(TN55, { code: "TN-55", city: "ILLUPPUR" }).text, /Iluppur/);
  assert.match(bestLine(TN55, { code: "TN-55", city: "ALANGUDI" }).text, /Alangudi/);
  assert.equal(bestLine(TN55, { code: "TN-56", city: "X" }), null);
});

test("city and region together find a Chennai line", () => {
  const lines = ["TAMIL NADU | Chennai (Mandaveli) | TN-06", "TAMIL NADU | Chennai (Royapettah) | TN-06"];
  assert.match(bestLine(lines, { code: "TN-06", city: "CHENNAI", region: "ROYAPETTAH" }).text, /Royapettah/);
});

test("known pairs of names: South East is Mandaveli", () => {
  const lines = ["TAMIL NADU | Chennai (Mandaveli) | TN-06", "TAMIL NADU | Chennai (Royapettah) | TN-06"];
  assert.match(bestLine(lines, { code: "TN-06", city: "CHENNAI SOUTHEAST" }).text, /Mandaveli/);
  assert.match(bestLine(lines, { code: "TN-06", city: "CHENNAI", region: "SOUTH EAST" }).text, /Mandaveli/);
});

test("plan: searches city|code first, the code alone when that finds nothing, never types TN55", async () => {
  const typed = [];
  const read = async (text) => { typed.push(text); return text === "TN-55" ? TN55 : text.toLowerCase() === "pudukottai|tn-55" ? [TN55[4]] : []; };
  const a = await planRtoPick({ rtoCityLocation: "TN55", RTOCity: "PUDUKOTTAI" }, read);
  assert.deepEqual(typed, ["PUDUKOTTAI|TN-55"]);
  assert.match(a.line, /Pudukottai/);
  typed.length = 0;
  const b = await planRtoPick({ rtoCityLocation: "TN55", RTOCity: "ILLUPPUR" }, read);
  assert.deepEqual(typed, ["ILLUPPUR|TN-55", "TN-55"]);
  assert.match(b.line, /Iluppur/);
  const c = await planRtoPick({ rtoCityLocation: "TN55" }, read);
  assert.deepEqual([c.typed, /TN-55$/.test(c.line)], ["TN-55", true]);
});

test("nothing listed: the code as the policy has it is tried, then the OLD search with the original text", async () => {
  const typed = [];
  const d = await planRtoPick({ rtoCityLocation: "DL1C", RTOCity: "X" }, async (t) => { typed.push(t); return []; });
  assert.deepEqual(typed, ["X|DL-1C", "DL-1C", "DL1C"]);
  assert.deepEqual([d.typed, d.line], ["DL1C", null]);
});

test("a text that is no code (a place name, nothing) keeps the old search and asks Reliance nothing extra", async () => {
  const typed = [];
  const read = async (t) => { typed.push(t); return []; };
  assert.deepEqual((await planRtoPick({ rtoCityLocation: "coimbatore" }, read)).typed, "coimbatore");
  assert.deepEqual((await planRtoPick({}, read)).typed, "coimbatore");
  assert.deepEqual(typed, []);
});

// speed 2026-12-29: the line is clicked straight from the open list; kept only when the box then reads exactly that line
{
  const { pickOpenLine } = require("../lib/relianceRtoPick");
  const fake = ({ clicked = true, values = [] } = {}) => {
    const calls = [];
    let i = 0;
    return {
      calls,
      sleep: async () => {},
      executeScript: async (script, ...args) => {
        calls.push(args);
        if (/kendo:click/.test(script)) return clicked;
        return values[Math.min(i++, values.length - 1)];
      },
    };
  };
  const LINE = "TAMIL NADU | Aranthangi | TN-55";
  test("pickOpenLine: box reads the line -> true", async () => {
    const d = fake({ values: ["AR|TN-55", "TAMIL NADU | Aranthangi | TN-55"] });
    assert.strictEqual(await pickOpenLine(d, LINE, { everyMs: 1 }), true);
    assert.deepStrictEqual(d.calls[0], ["RTOCityLocation", LINE]);
  });
  test("pickOpenLine: line not in the list -> false (full fill follows)", async () => {
    assert.strictEqual(await pickOpenLine(fake({ clicked: false }), LINE), false);
  });
  test("pickOpenLine: box keeps the typed text / another line -> false", async () => {
    assert.strictEqual(await pickOpenLine(fake({ values: ["AR|TN-55"] }), LINE, { waitMs: 20, everyMs: 1 }), false);
    assert.strictEqual(await pickOpenLine(fake({ values: ["TAMIL NADU | Aranthangi | TN-55Z"] }), LINE, { waitMs: 20, everyMs: 1 }), false);
  });
  test("pickOpenLine: a browser error -> false, never throws", async () => {
    const d = { sleep: async () => {}, executeScript: async () => { throw new Error("stale"); } };
    assert.strictEqual(await pickOpenLine(d, LINE), false);
  });
}
