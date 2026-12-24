// Reliance must not take more than our premium (owner, 2026-12-24: OP930463443959 - ours ₹7,126, Reliance ₹8,896).
const test = require("node:test");
const assert = require("node:assert");
const { expectedReliancePaise, premiumMismatchWords, PREMIUM_TOLERANCE_PAISE } = require("../fullPolicycompany/reliance/relianceWalletIssue");

const split = (legs) => ({ premiumCalculation: { split: { legs } } });

test("reserve-then-charge policy: the Reliance legs it will be charged", () => {
  const p = { payment: { legs: [{ key: "motor", kind: "insurer", company: "Reliance", companyPaise: 712600 }] } };
  assert.strictEqual(expectedReliancePaise(p), 712600);
});

test("older policy: the saved split; a Brisk PA is not Reliance's", () => {
  const p = split([
    { key: "od", company: "Reliance", total: 1344.85 },
    { key: "tp", company: "Reliance", total: 4544.65 },
    { key: "pa", company: "Brisk", total: 442.5 },
  ]);
  assert.strictEqual(expectedReliancePaise(p), 588950);
});

test("a part: its own leg, and the Reliance PA only with the first Reliance part", () => {
  const p = split([
    { key: "od", company: "Reliance", total: 2000 },
    { key: "tp", company: "Reliance", total: 4500 },
    { key: "pa", company: "Reliance", total: 442.5 },
  ]);
  assert.strictEqual(expectedReliancePaise(p, "od"), 244250);
  assert.strictEqual(expectedReliancePaise(p, "tp"), 450000);
});

test("legs without the part (one merged motor leg) fall back to the split", () => {
  const p = {
    payment: { legs: [{ key: "motor", kind: "insurer", company: "Reliance", companyPaise: 712600 }] },
    ...split([{ key: "od", company: "Reliance", total: 2139.12 }, { key: "tp", company: "KSHEMA", total: 4544.38 }]),
  };
  assert.strictEqual(expectedReliancePaise(p, "od"), 213912);
});

test("nothing on the policy: null, the check is skipped", () => {
  assert.strictEqual(expectedReliancePaise({}), null);
  assert.strictEqual(expectedReliancePaise(split([{ key: "od", company: "KSHEMA", total: 100 }])), null);
  assert.strictEqual(premiumMismatchWords(889600, null), "");
});

test("more than ₹5 above our premium stops; rounding and less pass", () => {
  assert.match(premiumMismatchWords(889600, 712600, "proposal R1"), /Reliance asks ₹8,896\.00 .* our premium is ₹7,126\.00 .*Nothing was submitted or paid/);
  assert.strictEqual(premiumMismatchWords(781300, 781200), ""); // ₹1 rounding
  assert.strictEqual(premiumMismatchWords(712600 + PREMIUM_TOLERANCE_PAISE, 712600), "");
  assert.notStrictEqual(premiumMismatchWords(712600 + PREMIUM_TOLERANCE_PAISE + 1, 712600), "");
  assert.strictEqual(premiumMismatchWords(588900, 633200), ""); // less is not stopped
});
