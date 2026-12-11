/** lib/settlePayment.js: tells the server to charge a reserved policy; never throws, never blocks a run. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { settlePayment } = require("../lib/settlePayment");

const ENV = { BRISK_V2_BACKEND_URL: "http://server/api/", BRISK_V2_AUTOMATION_KEY: "k".repeat(20) };
const ID = "a".repeat(24);
const quiet = { log: () => {}, pauseMs: 1 };

test("posts to the settle route with the automation's key", async () => {
  const calls = [];
  const fetchImpl = async (url, o) => (calls.push({ url, o }), { ok: true, status: 200 });
  const r = await settlePayment(ID, { env: ENV, fetchImpl, ...quiet });
  assert.equal(r.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `http://server/api/internal/onlinePolicy/${ID}/settlePayment`);
  assert.equal(calls[0].o.headers["x-brisk-automation-key"], ENV.BRISK_V2_AUTOMATION_KEY);
});

test("retries a failure 3 times, then gives up quietly (the server's sweep settles it)", async () => {
  let n = 0;
  const r = await settlePayment(ID, { env: ENV, fetchImpl: async () => { n++; throw new Error("ECONNREFUSED"); }, ...quiet });
  assert.equal(r.ok, false);
  assert.equal(n, 3);
});

test("a wrong key is not asked again", async () => {
  let n = 0;
  const r = await settlePayment(ID, { env: ENV, fetchImpl: async () => (n++, { ok: false, status: 403 }), ...quiet });
  assert.equal(r.ok, false);
  assert.equal(n, 1);
});

test("off without a server URL / key, and for a bad id - never calls, never throws", async () => {
  let n = 0;
  const fetchImpl = async () => (n++, { ok: true });
  assert.equal((await settlePayment(ID, { env: {}, fetchImpl, ...quiet })).skipped, true);
  assert.equal((await settlePayment("nope", { env: ENV, fetchImpl, ...quiet })).skipped, true);
  assert.equal(n, 0);
});
