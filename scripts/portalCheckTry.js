/**
 * Try the Portal Check by hand (no backend, no page): a check row is written for one client + company, the real worker logs in
 * (headless unless --show), the script waits until the check is `ready` ("logged in - waiting for the next step"), keeps it
 * open --hold seconds, then closes it like the page's Close button and prints what the row says.
 *   node scripts/portalCheckTry.js --provider reliance|kshema|national --client <clientId> [--hold 8] [--show] [--search "honda"]
 * --search (Reliance): the first search is asked with the check; the answer (count, first lines, picture size) is printed and
 * the picture is saved to --shot <file.png> when given.
 * Writes one row into portalCheckJob of the database in .env, nothing else; it leaves no window behind.
 */
require("dotenv").config({ quiet: true });
const mongoose = require("mongoose");
const arg = (f, d = "") => { const i = process.argv.indexOf(f); return i > -1 ? String(process.argv[i + 1] || "") : d; };

(async () => {
  if (!process.argv.includes("--show")) process.env.HEADLESS = "true";
  const provider = arg("--provider");
  const clientId = arg("--client");
  const hold = Number(arg("--hold", "8")) * 1000;
  const searchText = arg("--search") || arg("--make");
  const want = { make: arg("--make") || searchText, model: arg("--model"), variant: arg("--variant") };
  const shotFile = arg("--shot");
  if (!["reliance", "kshema", "national"].includes(provider) || !/^[0-9a-f]{24}$/i.test(clientId)) {
    console.error("Usage: --provider reliance|kshema|national --client <clientId> [--hold seconds] [--show]");
    process.exit(2);
  }
  const pc = require("../lib/portalCheckJob");
  const sm = require("../sessionManager");
  const { resolvePortalCredentials } = require("../lib/credentialResolver");
  const { fillKshemaForm } = require("../fullPolicycompany/kshemaForm");
  const { fillNationalForm } = require("../fullPolicycompany/national");
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection;
  const col = db.collection(pc.COLLECTION);
  const now = new Date();
  const row = await col.insertOne({
    clientId, provider, company: pc.PROVIDERS[provider], status: "pending", step: "queued", message: pc.STEP_LABEL.queued,
    requestedBy: "try-script", requestedByName: "try script", openKey: `${clientId}:${provider}`,
    ...(searchText && provider !== "national"
      ? { query: searchText, search: { seq: 1, text: [want.make, want.model, want.variant].filter(Boolean).join(" "), ...want, at: now } }
      : {}),
    steps: [{ step: "queued", message: pc.STEP_LABEL.queued, at: now }], createdAt: now, updatedAt: now,
  });
  const id = row.insertedId;
  const started = Date.now();
  const poller = pc.startPortalCheckPoller(
    {
      collection: () => col, workerCollection: () => db.collection(pc.WORKER_COLLECTION),
      resolvePortalCredentials, createRelianceJobBrowser: sm.createRelianceJobBrowser, cleanupJobBrowser: sm.cleanupJobBrowser,
      performLogin: sm.performLogin, fillKshemaForm, fillNationalForm,
    },
    { intervalMs: 2000, workerId: "try-script", max: 1 }
  );
  let closed = false;
  let printed = false;
  for (;;) {
    const doc = await col.findOne({ _id: id });
    if (searchText && doc.result && doc.result.seq === 1 && !printed) {
      printed = true;
      const r = doc.result;
      console.log(`SEARCH "${r.text}": ${r.error ? "ERROR " + r.error : r.count + " found"}; picture ${doc.shot && doc.shot.data ? Math.round(doc.shot.data.length / 1024) + " KB" : "none"}`);
      console.log((r.lines || (r.items || []).map((i) => [i.make, i.model, i.variant].filter(Boolean).join(" / "))).slice(0, 25).join("\n"));
      if (r.notes && r.notes.length) console.log("notes:", r.notes);
      if (shotFile && doc.shot && doc.shot.data) require("fs").writeFileSync(shotFile, Buffer.from(doc.shot.data.split(",")[1], "base64"));
    }
    if (doc.status === "ready" && !doc.closeRequested && (!searchText || printed)) {
      console.log(`READY after ${Math.round((Date.now() - started) / 1000)}s: ${doc.message}`);
      if (!closed) {
        closed = true;
        setTimeout(() => col.updateOne({ _id: id }, { $set: { closeRequested: new Date() } }), hold);
      }
    }
    if (["done", "failed"].includes(doc.status)) {
      console.log(`END ${doc.status} after ${Math.round((Date.now() - started) / 1000)}s: ${doc.message}${doc.error ? " | " + doc.errorCode : ""}`);
      console.log("steps:", (doc.steps || []).map((s) => s.step).join(" > "));
      break;
    }
    if (Date.now() - started > 8 * 60 * 1000) { console.log("gave up waiting"); break; }
    await new Promise((r) => setTimeout(r, 1000));
  }
  poller.stop();
  await col.deleteOne({ _id: id }); // the try row is not kept
  await mongoose.disconnect();
  process.exit(0);
})().catch((e) => { console.error(e && e.message ? e.message : e); process.exit(1); });
