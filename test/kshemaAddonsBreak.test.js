const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const b = require("../fullPolicycompany/kshema/kshemaAddonsBreak");

test("the add-ons break is off unless KSHEMA_ADDONS_BREAK says on", () => {
  assert.equal(b.isAddonsBreakEnabled({}), false);
  assert.equal(b.isAddonsBreakEnabled({ KSHEMA_ADDONS_BREAK: "false" }), false);
  for (const v of ["true", "1", "yes", "ON"]) assert.equal(b.isAddonsBreakEnabled({ KSHEMA_ADDONS_BREAK: v }), true);
});

test("Do you want add-ons? is Yes for any of Nil Dep, Return to Invoice, Engine Protection", () => {
  assert.equal(b.wantsAnyAddon({}), false);
  assert.equal(b.wantsAnyAddon({ zeroDepreciation: "true" }), true);
  assert.equal(b.wantsAnyAddon({ returnToInvoice: true }), true);
  assert.equal(b.wantsAnyAddon({ engineProtection: "true", zeroDepreciation: false }), true);
});

test("off: the run goes on; on: the page is saved and the run stops with a message without a colon", async () => {
  const driver = {
    getPageSource: async () => "<html>add-ons</html>",
    executeScript: async () => "Nil Depreciation\nReturn to Invoice",
  };
  assert.equal(await b.addonsBreak(driver, {}, "j1", {}), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kab-"));
  const r = await b.addonsBreak(driver, { returnToInvoice: true }, "j1", { KSHEMA_ADDONS_BREAK: "1", KSHEMA_ADDONS_BREAK_DIR: dir });
  assert.ok(r.file.endsWith(".html"));
  assert.equal(fs.readFileSync(r.file, "utf8"), "<html>add-ons</html>");
  assert.ok(fs.existsSync(r.file.replace(/\.html$/, ".txt")));
  assert.deepEqual(r.asked, { nilDepreciation: false, returnToInvoice: true, engineProtection: false });
  assert.ok(!r.error.includes(":"));
});
