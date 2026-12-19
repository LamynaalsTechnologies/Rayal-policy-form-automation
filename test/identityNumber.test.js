"use strict";
// Engine / chassis numbers (2026-12-19): never made up, never left garbled. A fake page, no browser:
// node --require ./test/support/noRealWorld.js --test test/identityNumber.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const { enterIdentityNumber, setValueInPage, canon } = require("../lib/identityNumber");

/** A box like KSHEMA's on a slow server: keeps a page copy, clear() does not tell the page, a key lands after the first character
 * when the page puts its copy back. `upper` = the page upper-cases what it holds; `eatKeys` = it refuses typed keys. */
function box({ stale = false, upper = false, eatKeys = false, maxLength = 25 } = {}) {
  const el = {
    value: "", model: "", caret: 0, keys: [], scripted: [],
    async clear() { el.value = ""; el.caret = 0; },
    async sendKeys(...k) {
      el.keys.push(k.length);
      if (k.length > 1) { el.value = ""; el.model = ""; el.caret = 0; return; } // select-all + delete
      if (eatKeys) return;
      if (stale && el.value === "" && el.model !== "") { el.value = el.model; el.caret = 1; }
      for (const ch of String(k[0])) { el.value = (el.value.slice(0, el.caret) + ch + el.value.slice(el.caret)).slice(0, maxLength); el.caret += 1; }
      if (upper) el.value = el.value.toUpperCase();
      el.model = el.value;
    },
    async getAttribute() { return el.value; },
  };
  const driver = {
    async sleep() {},
    async executeScript(script, e, text) {
      assert.equal(script, setValueInPage);
      el.value = (upper ? text.toUpperCase() : text).slice(0, maxLength); el.model = el.value; el.caret = el.value.length;
      if (text) el.scripted.push(text);
      return { used: true, left: el.value };
    },
  };
  return { el, driver };
}

test("a number is typed and confirmed", async () => {
  const { el, driver } = box();
  const held = await enterIdentityNumber(driver, async () => el, "ME4JK442LTW076570", "Chassis Number");
  assert.equal(held, "ME4JK442LTW076570");
});

test("spaces are not typed; the page upper-casing it is fine", async () => {
  const { el, driver } = box({ upper: true });
  await enterIdentityNumber(driver, async () => el, " me4jk442 ltw076570 ", "Chassis Number");
  assert.equal(el.value, "ME4JK442LTW076570");
});

test("no number = an error at once, nothing typed, no made-up default", async () => {
  const { el, driver } = box();
  for (const v of ["", "   ", null, undefined]) {
    await assert.rejects(() => enterIdentityNumber(driver, async () => el, v, "Engine Number"), /Engine Number is missing on this policy/);
  }
  assert.deepEqual(el.keys, []);
  assert.deepEqual(el.scripted, []);
});

test("a box that keeps a page copy: every try empties it FOR THE PAGE, so the number is never garbled", async () => {
  const { el, driver } = box({ stale: true });
  el.value = "0ME4JK442LTW07657"; el.model = el.value; // what a failed first try left behind
  const held = await enterIdentityNumber(driver, async () => el, "ME4JK442LTW076570", "Chassis Number");
  assert.equal(held, "ME4JK442LTW076570");
});

test("a box that refuses typed keys gets the number from the page on the LAST try", async () => {
  const { el, driver } = box({ eatKeys: true });
  const held = await enterIdentityNumber(driver, async () => el, "JK44EW0222997", "Engine Number");
  assert.equal(held, "JK44EW0222997");
  assert.equal(el.scripted.at(-1), "JK44EW0222997");
});

test("a box that never holds it: the run STOPS with what it holds - it never goes on with a wrong number", async () => {
  const { el, driver } = box({ maxLength: 10 }); // cuts the number
  await assert.rejects(
    () => enterIdentityNumber(driver, async () => el, "ME4JK442LTW076570", "Chassis Number"),
    /Chassis Number did not keep what was typed after 3 tries - it holds "ME4JK442LT" instead of "ME4JK442LTW076570"/
  );
});

test("a value the page changes a moment later is caught by the second read", async () => {
  const { el, driver } = box();
  let reads = 0;
  el.getAttribute = async () => (++reads % 2 === 1 ? el.value : "X" + el.value);
  await assert.rejects(() => enterIdentityNumber(driver, async () => el, "ABC12345", "Engine Number"), /did not keep what was typed/);
});

test("canon ignores case and spaces only", () => {
  assert.equal(canon(" me4 jk "), "ME4JK");
  assert.notEqual(canon("ME4JK0"), canon("ME4JKO"));
});
