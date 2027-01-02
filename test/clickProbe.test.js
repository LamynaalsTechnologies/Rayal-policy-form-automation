"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { installClickProbe, probeTarget } = require("../lib/clickProbe");

function cmd(name, params = {}) {
  return { getName: () => name, getParameter: (k) => params[k] };
}
const el = (id) => ({ getId: async () => id });

function fakeDriverClass({ alertOpen = false, clickFails = false } = {}) {
  const sent = [];
  class FakeDriver {
    execute(command) {
      sent.push(command.getName());
      if (command.getName() === "findElement") return Promise.resolve(el("E1"));
      if (command.getName() === "clickElement" && clickFails) return Promise.reject(new Error("element click intercepted: x"));
      return Promise.resolve("done:" + command.getName());
    }
    getSession() {
      return Promise.resolve({ getId: () => "session12345" });
    }
    switchTo() {
      return { alert: () => (alertOpen ? Promise.resolve({}) : Promise.reject(new Error("no such alert"))) };
    }
    executeScript() {
      sent.push("probeScript");
      return Promise.resolve({ info: { tag: "input", id: "dob" }, done: [{ seq: 0, busyKind: "mask:k-loading-mask", busyFrom: 1050, freeAt: 1900, t0: 1000 }] });
    }
  }
  return { FakeDriver, sent };
}

const lines = (dir) =>
  fs.readdirSync(dir).filter((f) => f.startsWith("clicks-")).flatMap((f) => fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n").map((l) => JSON.parse(l)));

test("off (no PAGE_SNAPSHOTS): commands pass straight through, nothing written", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "probe-"));
  const { FakeDriver, sent } = fakeDriverClass();
  installClickProbe(FakeDriver, { env: { PAGE_SNAPSHOTS_DIR: dir } });
  const r = await new FakeDriver().execute(cmd("clickElement", { id: el("E1") }));
  assert.strictEqual(r, "done:clickElement");
  assert.deepStrictEqual(sent, ["clickElement"]);
  assert.deepStrictEqual(fs.readdirSync(dir), []);
});

test("on: the click is still sent once with the same result; the line has site, locator, element data and loader", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "probe-"));
  const { FakeDriver, sent } = fakeDriverClass();
  installClickProbe(FakeDriver, { env: { PAGE_SNAPSHOTS: "true", PAGE_SNAPSHOTS_DIR: dir } });
  const d = new FakeDriver();
  const found = await d.execute(cmd("findElement", { using: "css selector", value: "#dob" }));
  await new Promise((r) => setTimeout(r, 10));
  const r = await d.execute(cmd("clickElement", { id: found }));
  assert.strictEqual(r, "done:clickElement");
  assert.strictEqual(sent.filter((n) => n === "clickElement").length, 1);
  const all = lines(dir);
  const click = all.find((l) => l.action === "click");
  assert.strictEqual(click.locator, "css selector: #dob");
  assert.strictEqual(click.id, "dob");
  assert.match(click.site, /clickProbe\.test\.js:\d+/);
  const loader = all.find((l) => l.loaderOf === 0);
  assert.deepStrictEqual([loader.busy, loader.startedAfterMs, loader.freeAfterMs], ["mask:k-loading-mask", 50, 900]);
});

test("on: a click error is passed back unchanged and noted", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "probe-"));
  const { FakeDriver } = fakeDriverClass({ clickFails: true });
  installClickProbe(FakeDriver, { env: { PAGE_SNAPSHOTS: "1", PAGE_SNAPSHOTS_DIR: dir } });
  await assert.rejects(new FakeDriver().execute(cmd("clickElement", { id: el("E9") })), /intercepted/);
  assert.match(lines(dir).find((l) => l.action === "click").clickError, /intercepted/);
});

test("on: an open alert -> no probe script at all, the click still goes", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "probe-"));
  const { FakeDriver, sent } = fakeDriverClass({ alertOpen: true });
  installClickProbe(FakeDriver, { env: { PAGE_SNAPSHOTS: "true", PAGE_SNAPSHOTS_DIR: dir } });
  await new FakeDriver().execute(cmd("clickElement", { id: el("E1") }));
  assert.deepStrictEqual(sent, ["clickElement"]);
});

test("typing never records the typed text, only its length", () => {
  assert.deepStrictEqual(probeTarget("sendKeysToElement", cmd("x", { text: ["SANDHIYA"], id: 1 })).kind, "type:8ch");
  assert.strictEqual(probeTarget("sendKeysToElement", cmd("x", { text: ["\uE007"], id: 1 })).kind, "keys:special");
  assert.strictEqual(probeTarget("executeScript", cmd("x", { script: "arguments[0].click();", args: [el("A")] })).kind, "script-click");
  assert.strictEqual(probeTarget("executeScript", cmd("x", { script: "return 1", args: [] })), null);
  assert.strictEqual(probeTarget("getTitle", cmd("x")), null);
});
