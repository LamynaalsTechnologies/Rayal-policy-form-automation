/**
 * Verify the RTO master rows against a REAL insurer portal, by the same code a policy run uses. Nothing is submitted.
 *   node scripts/verifyRtoRows.js --company reliance|kshema --policy <id> [--window k --of N] [--show]
 * Rows: collected/rto/rtoMasterRows.json. For each row the policy's RTO fields are { rtoCityLocation: <code>, RTOCity: <city>, RTORegion: <region> }
 * and the portal's box is filled as a run does; what the portal ends up with is written to collected/rto/verify-<company>[-w<k>].json.
 */
require("dotenv").config({ quiet: true });
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const { ObjectId } = require("mongodb");
const { formatPolicyDate } = require("../lib/policyDates");
const { resolvePortalCredentials } = require("../lib/credentialResolver");
const { buildCollectorData } = require("../lib/relianceModelCollect");

const arg = (f) => { const i = process.argv.indexOf(f); return i > -1 ? String(process.argv[i + 1] || "") : ""; };
const dir = path.join(__dirname, "..", "collected", "rto");

(async () => {
  if (!process.argv.includes("--show")) process.env.HEADLESS = "true";
  const company = arg("--company");
  const policyId = arg("--policy");
  if (!["reliance", "kshema"].includes(company) || !/^[0-9a-f]{24}$/i.test(policyId)) { console.error("Usage: --company reliance|kshema --policy <id> [--window k --of N]"); process.exit(2); }
  let rows = JSON.parse(fs.readFileSync(path.join(dir, "rtoMasterRows.json"), "utf8")).rows;
  const k = Number(arg("--window") || 0), of = Number(arg("--of") || 0);
  if (k && of) rows = rows.filter((_, i) => i % of === k - 1);
  const outFile = path.join(dir, `verify-${company}${k ? `-w${k}` : ""}.json`);
  const results = [];
  const save = () => fs.writeFileSync(outFile, JSON.stringify({ company, results }, null, 1));

  await mongoose.connect(process.env.MONGODB_URI);
  try {
    const policy = await mongoose.connection.db.collection("onlinePolicy").findOne({ _id: new ObjectId(policyId) });
    const resolved = await resolvePortalCredentials({ provider: company, userId: policy.userId, clientId: policy.clientId, log: () => {} });
    if (!resolved) { console.error(`no ${company} login`); process.exit(1); }
    const base = buildCollectorData(policy, resolved.creds, { formatDate: formatPolicyDate });
    const policyOf = (r) => ({ rtoCityLocation: r.RTOCode, RTOCity: r.city, RTORegion: r.Region || "" });
    let out;
    if (company === "reliance") {
      const { By, until } = require("selenium-webdriver");
      base.collectMakeModels = async (driver) => {
        const { fillRelianceRto } = require("../lib/relianceRtoPick");
        for (const [n, r] of rows.entries()) {
          const rec = { code: r.RTOCode, city: r.city, region: r.Region || "" };
          try {
            const plan = await fillRelianceRto(driver, policyOf(r), { By, until, log: () => {} });
            rec.picked = await driver.executeScript("return document.getElementById('RTOCityLocation').value");
            rec.how = plan.how;
          } catch (e) { rec.error = String(e.message || e).split("\n")[0]; }
          results.push(rec); save();
          console.log(`[${n + 1}/${rows.length}] ${rec.code} ${rec.city}${rec.region ? "/" + rec.region : ""} -> ${rec.picked || rec.error}`);
        }
        return { rows: rows.length };
      };
      out = await require("../fullPolicycompany/relianceForm").fillRelianceForm(base);
    } else {
      Object.assign(base, { Companyname: "kshema", pincode: policy.pincode, mobileNumber: policy.mobileNumber, kshemaSendSurname: false });
      base.collectMakeModels = async (driver, ctx) => {
        const field = ctx.vehicleFields.find((f) => f.key === "rtoLocation");
        const isNew = ctx.vehicleFields.find((f) => f.key === "isNewVehicle");
        await ctx.fillOneField(driver, {}, isNew, "Yes", { capture: null, screenshots: [] }).catch(() => {});
        await ctx.waitForLoader(driver, 20000).catch(() => {});
        for (const [n, r] of rows.entries()) {
          const data = { ...base, ...policyOf(r) };
          const rec = { code: r.RTOCode, city: r.city, region: r.Region || "" };
          try {
            const res = await ctx.fillOneField(driver, data, field, field.value(data), { capture: null, screenshots: [] });
            rec.ok = !!(res && res.ok);
            rec.picked = res && res.value;
            if (!rec.ok) rec.error = res && res.reason;
          } catch (e) { rec.error = String(e.message || e).split("\n")[0]; }
          results.push(rec); save();
          console.log(`[${n + 1}/${rows.length}] ${rec.code} ${rec.city}${rec.region ? "/" + rec.region : ""} -> ${rec.picked || rec.error}`);
        }
        return { rows: rows.length };
      };
      out = await require("../fullPolicycompany/kshemaForm").fillKshemaForm(base);
    }
    console.log(out && out.success ? "Done" : `Stopped: ${(out && (out.error || out.message)) || "unknown"}`);
    process.exit(0);
  } finally {
    await mongoose.disconnect().catch(() => {});
  }
})().catch((e) => { console.error(e && e.message ? e.message : e); process.exit(1); });
