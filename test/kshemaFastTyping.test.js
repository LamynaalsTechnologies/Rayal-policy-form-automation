"use strict";

// KSHEMA fast typing (speed round 5, 2026-12-09): the first try puts all but the last character in at once and types the
// last one; the SAME read-back decides; anything else is typed key by key exactly as before.
// A fake page and a fake clock - no browser, no network, no database:
// node --require ./test/support/noRealWorld.js --test test/kshemaFastTyping.test.js
const test = require("node:test");
const assert = require("node:assert/strict");

const fields = require("../fullPolicycompany/kshema/kshemaFields");

let now = 0;
const realNow = Date.now;
const realSwitch = process.env.KSHEMA_FAST_TYPING; 
test.beforeEach(() => {
  now = 1000;
  Date.now = () => now;
  delete process.env.KSHEMA_FAST_TYPING;
});
test.afterEach(() => {
  Date.now = realNow;
  if (realSwitch === undefined) delete process.env.KSHEMA_FAST_TYPING;
  else process.env.KSHEMA_FAST_TYPING = realSwitch;
});

const quietly = async (fn) => {
  const log = console.log;
  console.log = () => {};
  try {
    return await fn();
  } finally {
    console.log = log;
  }
};

/**
 * A text box as the page holds it. `page` answers the quick fill: "takes" (the prefix goes in), "refuses" (used:false),
 * "throws". `transform` is what the box does to what it holds (an uppercase directive, a box that drops a character...).
 */
function pageWith({ page = "takes", transform = (v) => v } = {}) {
  const el = {
    value: "",
    keys: [], // every sendKeys call
    async isDisplayed() {
      return true;
    },
    async click() {},
    async clear() {
      el.value = "";
    },
    async sendKeys(k) {
      el.keys.push(k);
      el.value = transform(el.value + k);
    },
    async getAttribute(name) {
      assert.equal(name, "value");
      return el.value;
    },
  };
  const driver = {
    quickFills: 0,
    async sleep(ms) {
      now += ms;
    },
    async executeScript(script, ...args) {
      if (script === fields.setAllButLastInPage) {
        driver.quickFills += 1;
        if (page === "throws") throw new Error("javascript error: script could not run");
        if (page === "refuses") return { used: false, why: "maxlength 10" };
        el.value = transform(args[1]);
        return { used: el.value === args[1] };
      }
      if (typeof script === "string" && /scrollIntoView/.test(script)) return null;
      return { element: el, index: 0 }; // findFirstShown
    },
    async findElements() {
      return [el];
    },
  };
  return { el, driver };
}

test("a long value: all but the last character at once, ONE real key, the read-back passes", async () => {
  const { el, driver } = pageWith();
  const r = await quietly(() => fields.typeIntoField(driver, ["input"], "MB2AA22E2ERT89876", "Chassis Number"));
  assert.equal(r.ok, true);
  assert.equal(r.value, "MB2AA22E2ERT89876");
  assert.deepEqual(el.keys, ["6"], "only the last character is typed");
  assert.equal(driver.quickFills, 1);
});

test("a box that changes the quick fill (an uppercase directive) is typed again KEY BY KEY - the old way decides", async () => {
  const { el, driver } = pageWith({ transform: (v) => v.toUpperCase() });
  const r = await quietly(() => fields.typeIntoField(driver, ["input"], "ramesh kumar", "Name"));
  // the old way gives the same uppercase box, so the result is exactly what it was before: the field does not hold the value
  assert.equal(r.ok, false);
  assert.match(r.reason, /did not keep what was typed after three tries/);
  assert.equal(driver.quickFills, 1, "the quick fill is tried on the FIRST try only");
  assert.deepEqual(el.keys.slice(1), ["ramesh kumar", "ramesh kumar"], "tries 2 and 3 type the whole value key by key");
});

test("a page that refuses the quick fill (maxlength, read-only, not a text box) gets the whole value key by key", async () => {
  const { el, driver } = pageWith({ page: "refuses" });
  const r = await quietly(() => fields.typeIntoField(driver, ["input"], "9876543210", "Mobile"));
  assert.equal(r.ok, true);
  assert.deepEqual(el.keys, ["9876543210"]);
});

test("a quick fill that cannot run in the page = key by key, the run is not stopped", async () => {
  const { el, driver } = pageWith({ page: "throws" });
  const r = await quietly(() => fields.typeIntoField(driver, ["input"], "9876543210", "Mobile"));
  assert.equal(r.ok, true);
  assert.deepEqual(el.keys, ["9876543210"]);
});

test("a short value (under 4 characters) is typed key by key - the page is not asked", async () => {
  const { el, driver } = pageWith();
  const r = await quietly(() => fields.typeIntoField(driver, ["input"], "123", "Floor"));
  assert.equal(r.ok, true);
  assert.deepEqual(el.keys, ["123"]);
  assert.equal(driver.quickFills, 0);
});

for (const off of ["false", "0", "no", "OFF", " off "]) {
  test(`KSHEMA_FAST_TYPING=${JSON.stringify(off)}: the old key-by-key typing everywhere`, async () => {
    process.env.KSHEMA_FAST_TYPING = off;
    const { el, driver } = pageWith();
    const r = await quietly(() => fields.typeIntoField(driver, ["input"], "MB2AA22E2ERT89876", "Chassis Number"));
    assert.equal(r.ok, true);
    assert.deepEqual(el.keys, ["MB2AA22E2ERT89876"]);
    assert.equal(driver.quickFills, 0);
  });
}

test("the switch is on when it is not set, empty or anything else", () => {
  for (const v of [undefined, "", "true", "1", "yes", "on"]) {
    if (v === undefined) delete process.env.KSHEMA_FAST_TYPING;
    else process.env.KSHEMA_FAST_TYPING = v;
    assert.equal(fields.fastTypingEnabled(), true, String(v));
  }
});

test("a Hold / stop met by the quick fill goes on up (never swallowed into key-by-key typing)", async () => {
  const { driver, el } = pageWith();
  const stop = Object.assign(new Error("Hold"), { isAutomationStop: true, name: "HoldStopError" });
  driver.executeScript = async () => {
    throw stop;
  };
  await assert.rejects(() => fields.fillAllButLast(driver, el, "MB2AA22E2ERT89876"), (e) => e === stop);
});
