"use strict";
// 2026-12-19: after a Ctrl-C / pm2 stop / Server Control stop the policy list kept showing "In progress" for a job nobody was
// running. With recordings on, a handler that only meant to clean the recordings called process.exit(0) BEFORE gracefulShutdown
// could put the running job back. Source checks (server.js is not loadable in a test): no signal handler exits on its own, and
// the one shutdown releases the jobs, cleans the recordings, and is capped so it can never hang.
// node --require ./test/support/noRealWorld.js --test test/shutdownRelease.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const src = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8").replace(/\r\n/g, "\n");

test("every stop signal is handled by gracefulShutdown", () => {
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    assert.match(src, new RegExp(`process\\.on\\("${sig}", \\(\\) => void gracefulShutdown\\("${sig}"\\)\\)`), sig);
  }
});

test("no other signal handler calls process.exit (it would run first and skip the job release)", () => {
  const handlers = [...src.matchAll(/process\.(?:once|on)\("(SIGINT|SIGTERM|SIGHUP)", ([^\n]*)\)/g)];
  assert.ok(handlers.length >= 3);
  for (const h of handlers) assert.ok(!/stopAndClean/.test(h[2]), `${h[1]} must not use stopAndClean`);
  assert.ok(!/const stopAndClean/.test(src), "the exiting recording handler is gone");
});

test("gracefulShutdown: recordings cleaned, running jobs put back, exit capped", () => {
  const start = src.indexOf("const gracefulShutdown = async");
  assert.ok(start > 0);
  const body = src.slice(start, src.indexOf('process.on("SIGINT", () => void gracefulShutdown', start));
  assert.match(body, /shutdownRecordings\(\)/);
  assert.match(body, /status: JOB_STATUS\.PROCESSING/);
  assert.match(body, /recoverPartsJobs/);
  assert.match(body, /setTimeout\(\(\) => process\.exit\(0\), SHUTDOWN_MAX_MS\)/);
  assert.ok(body.indexOf("shutdownRecordings()") < body.indexOf("updateMany"), "cheap local cleanup first, then the database");
  assert.match(src, /const SHUTDOWN_MAX_MS = \d+;/);
});
