/**
 * RTO probe - run by hand. Types each Tamil Nadu / Puducherry RTO code into the insurer's RTO box and saves what it lists.
 *   node scripts/probeRtoCodes.js --company reliance --policy <onlinePolicy id> [--codes TN-55,TN-01] [--show]
 *   node scripts/probeRtoCodes.js --company kshema   --policy <onlinePolicy id> [--codes TN-55,TN-01] [--show]
 * Codes default to every code in collected/rto/tnPyApiSource.json. Nothing is chosen or saved at the insurer or the database.
 */
require("dotenv").config({ quiet: true });
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const { ObjectId } = require("mongodb");
const { formatPolicyDate } = require("../lib/policyDates");
const { resolvePortalCredentials } = require("../lib/credentialResolver");
const { buildCollectorData } = require("../lib/relianceModelCollect");
const { probeReliance, probeKshema, probeRelianceTexts } = require("../lib/rtoProbe");

const arg = (f) => { const i = process.argv.indexOf(f); return i > -1 ? String(process.argv[i + 1] || "") : ""; };

function allCodes() {
  const src = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "collected", "rto", "tnPyApiSource.json"), "utf8"));
  const set = new Set();
  for (const rows of Object.values(src.states)) for (const r of rows) { const m = /^([A-Z]{2})-?(\d{1,3})/.exec(String(r.code).toUpperCase()); if (m) set.add(`${m[1]}-${m[2].padStart(2, "0")}`); }
  return [...set].sort();
}

(async () => {
  if (!process.argv.includes("--show")) process.env.HEADLESS = "true"; // every window headless unless --show
  const company = arg("--company");
  const policyId = arg("--policy");
  if (!["reliance", "kshema"].includes(company) || !/^[0-9a-f]{24}$/i.test(policyId)) { console.error("Usage: --company reliance|kshema --policy <id> [--codes A,B] [--show]"); process.exit(2); }
  let codes = arg("--codes") ? arg("--codes").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean) : allCodes();
  // --window k --of N: this process does every N-th code starting at k (its own output file), so N processes share the list
  const k = Number(arg("--window") || 0), of = Number(arg("--of") || 0);
  if (k && of) { codes = codes.filter((_, i) => i % of === k - 1); process.env.RTO_PROBE_TAG = `w${k}`; }
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;
  try {
    const policy = await db.collection("onlinePolicy").findOne({ _id: new ObjectId(policyId) });
    if (!policy) { console.error("policy not found"); process.exit(1); }
    const resolved = await resolvePortalCredentials({ provider: company, userId: policy.userId, clientId: policy.clientId, log: (l) => console.log(`  ${l}`) });
    if (!resolved) { console.error(`No active ${company} login on that policy's user/client.`); process.exit(1); }
    console.log(`Using the ${resolved.source}'s ${company} login ${resolved.creds.username}. ${codes.length} codes.`);
    const base = buildCollectorData(policy, resolved.creds, { formatDate: formatPolicyDate });
    let out;
    if (company === "reliance") {
      const { By, until } = require("selenium-webdriver");
      if (arg("--pick")) base.collectMakeModels = async (driver) => { // --pick "TN55:ARANTHANGI,TN55:ILLUPPUR": run the real RTO pick, read the box back
        const { fillRelianceRto } = require("../lib/relianceRtoPick");
        const out = {};
        for (const pair of arg("--pick").split(",")) {
          const [code, city] = pair.split(":");
          await fillRelianceRto(driver, { rtoCityLocation: code, RTOCity: city || "" }, { By, until });
          out[pair] = await driver.executeScript("return document.getElementById('RTOCityLocation').value");
          console.log(`PICKED ${pair} -> ${out[pair]}`);
        }
        return out;
      };
      else base.collectMakeModels = async (driver) => (arg("--texts") ? probeRelianceTexts(driver, { By, until }, arg("--texts").split(";")) : probeReliance(driver, { By, until }, codes));
      const r = await require("../fullPolicycompany/relianceForm").fillRelianceForm(base);
      out = r;
    } else {
      Object.assign(base, { Companyname: "kshema", pincode: policy.pincode, mobileNumber: policy.mobileNumber, kshemaSendSurname: false });
      base.collectMakeModels = async (driver, ctx) => probeKshema(driver, ctx, codes);
      out = await require("../fullPolicycompany/kshemaForm").fillKshemaForm(base);
    }
    console.log(out && out.success ? `Done: ${JSON.stringify(out.collected)}` : `Stopped: ${(out && (out.error || out.message)) || "unknown"}`);
    process.exit(out && out.success ? 0 : 1);
  } finally {
    await mongoose.disconnect().catch(() => {});
  }
})().catch((e) => { console.error(e && e.message ? e.message : e); process.exit(1); });
