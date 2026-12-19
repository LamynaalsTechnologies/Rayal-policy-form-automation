"use strict";
// 2026-12-19: Hold on a single-company policy (a job without parts) - server.js records the stop as a hold. Source checks
// (server.js cannot be loaded in a test): both the returned hold result and the thrown stop go to putLegacyJobOnHold, which
// counts no attempt and writes no error.
// node --require ./test/support/noRealWorld.js --test test/legacyHold.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const src = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8").replace(/\r\n/g, "\n");

test("a returned hold result and a thrown hold stop both put the job on hold", () => {
  assert.match(src, /if \(isHoldStop\(result\)\) \{\n\s+await putLegacyJobOnHold\(job, processingTimeMs, result\.error\);\n\s+return;/);
  assert.match(src, /if \(isHoldStop\(e\)\) \{[^}]*await putLegacyJobOnHold\(job, processingTimeMs, e\.message\);\n\s+return;/);
  // and the hold branch comes BEFORE the failure handling that counts an attempt
  assert.ok(src.indexOf("putLegacyJobOnHold(job, processingTimeMs, result.error)") < src.indexOf("const newAttemptCount = job.attempts + 1;"));
});

test("putLegacyJobOnHold: on hold in one write when a request exists, no attempt, no error log; else back to pending", () => {
  const start = src.indexOf("const putLegacyJobOnHold = async");
  const body = src.slice(start, src.indexOf("const runPolicyJob = async", start));
  assert.match(body, /status: JOB_STATUS\.HOLD, heldAt: now/);
  assert.match(body, /\$unset: \{ holdRequested: ""/);
  assert.match(body, /status: JOB_STATUS\.PENDING, nextRetryAt: now/);
  assert.ok(!/\$inc/.test(body), "no attempt is counted");
  assert.ok(!/errorLogs/.test(body), "nothing in the Errors list");
});
