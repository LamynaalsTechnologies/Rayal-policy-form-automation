// RoadZen as a PA Cover Company (owner 2026-12-02, "exactly like Brisk"): the automation's RoadZen PA part.
// lib/roadzenAutomation.js (our server's endpoint), lib/roadzenPartRunner.js (the part), and how partRunner / paRouting /
// the insurer forms treat it. Every server answer is a fake fetch, the policy a fake collection: nothing reaches the network.
const test = require("node:test");
const assert = require("node:assert/strict");

const rz = require("../lib/roadzenAutomation");
const { runRoadzenPart } = require("../lib/roadzenPartRunner");
const core = require("../lib/jobPartsCore");
const runner = require("../lib/partRunner");
const { paRoutingProblem } = require("../lib/paRouting");
const { portalPaTerm, paViaProvider, paProviderOf, paViaBrisk } = require("../multiCompany/tpCompany/nationalTP/tpPa");
const issue = require("../fullPolicycompany/reliance/relianceWalletIssue");
const { NOW, part, multiParts, singleParts, jobDoc, withPart, partOf, silentLogger, fakeCollection } = require("./helpers");

const KEY = "automation-key-for-tests-0001";
// BRISK_V2_AUTOMATION_ENABLED is left out on purpose: RoadZen has no older way, it never reads that switch
const ENV = { BRISK_V2_BACKEND_URL: "http://localhost:4005/api/", BRISK_V2_AUTOMATION_KEY: KEY };
const POLICY = "64b000000000000000000c01";
const quiet = () => {};

const fakeFetch = (answer, seen = []) => async (url, init) => {
  seen.push({ url, init, body: JSON.parse(init.body) });
  const a = typeof answer === "function" ? answer(seen.length) : answer;
  if (a instanceof Error) throw a;
  const { status = 200, body } = a;
  return { ok: status >= 200 && status < 300, status, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) };
};
const ask = (answer, { data = { _id: POLICY, _jobIdentifier: "job-7" }, env = ENV, seen } = {}) =>
  rz.createViaBackend(data, { env, fetchImpl: fakeFetch(answer, seen), log: quiet });
const sold = (extra = {}) => ({ body: { error: false, message: "made", data: { recordId: "r1", status: "SOLD", apiEnv: "TEST", certificateNo: "TEST-RZA-1", pdfKey: "RoadzenCertificates/TEST-RZA-1_roadzen_certificate.pdf", ...extra } } });

/* ----------------------------------------------------------------------------- lib/roadzenAutomation.js */

test("asks OUR server's RoadZen endpoint for the policy, with the shared automation key in its header", async () => {
  const seen = [];
  const r = await ask(sold(), { seen });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "http://localhost:4005/api/roadzen/automation/certificates");
  assert.equal(seen[0].init.method, "POST");
  assert.equal(seen[0].init.headers["x-brisk-automation-key"], KEY);
  assert.deepEqual(seen[0].body, { onlinePolicyId: POLICY, jobId: "job-7" });
  assert.deepEqual(r, { success: true, message: "made", certificateNo: "TEST-RZA-1", pdfKey: "RoadzenCertificates/TEST-RZA-1_roadzen_certificate.pdf", apiEnv: "TEST", recordId: "r1" });
});

test("a TEST (sandbox) certificate is kept, like a LIVE one (owner: attach with a TEST tag)", async () => {
  assert.equal((await ask(sold({ apiEnv: "TEST" }))).success, true);
  assert.equal((await ask(sold({ apiEnv: "LIVE", certificateNo: "RZA-9" }))).certificateNo, "RZA-9");
  const again = await ask(sold({ replayed: true, byHand: true }));
  assert.equal(again.replayed, true);
  assert.equal(again.byHand, true);
});

test("made without its PDF yet: answered with an empty pdfKey (the part then waits for it)", async () => {
  const r = await ask(sold({ pdfKey: "" }));
  assert.equal(r.success, true);
  assert.equal(r.pdfKey, "");
});

test("the server's 'it may exist' answers are never a refusal: no number, nothing to buy again by itself", async () => {
  for (const code of ["UNKNOWN_OUTCOME", "IN_PROGRESS", "CANCEL_IN_PROGRESS", "NEEDS_REVIEW"]) {
    const r = await ask({ body: { error: true, code, message: `said ${code}` } });
    assert.deepEqual(r, { success: false, unknown: true, message: `said ${code}` }, code);
  }
  // an answer that is not a made certificate is unclear too
  assert.equal((await ask({ body: { error: false, data: { status: "SUBMITTING", certificateNo: "" } } })).unknown, true);
  assert.equal((await ask({ body: { error: false, data: { status: "SOLD" } } })).unknown, true);
});

test("a refusal (RoadZen's or the server's) is thrown in the server's words: nothing was bought", async () => {
  for (const code of ["POLICY_PA_NOT_PAID", "POLICY_DETAILS", "PA_NOT_ROADZEN", "AUTOMATION_KEY", "POLICY_PA_MISMATCH", "ROADZEN_REFUSED"]) {
    await assert.rejects(ask({ body: { error: true, code, message: `Refused ${code}` } }), new RegExp(`Refused ${code}`), code);
  }
});

test("no server address or key in the .env: not sent, said in one sentence", async () => {
  const seen = [];
  await assert.rejects(ask(sold(), { env: {}, seen }), /RoadZen certificate not bought\. BRISK_V2_BACKEND_URL is not set and BRISK_V2_AUTOMATION_KEY is not set/);
  await assert.rejects(ask(sold(), { env: { ...ENV, BRISK_V2_AUTOMATION_KEY: "short" }, seen }), /BRISK_V2_AUTOMATION_KEY is not set/);
  await assert.rejects(ask(sold(), { data: { _id: "nope" }, seen }), /no Online Policy id/);
  assert.equal(seen.length, 0);
});

test("the server could not be reached: not bought (safe to re-run); no answer / a broken answer: unknown", async () => {
  const refused = Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  await assert.rejects(ask(refused), /not bought\. Could not reach the server at http:\/\/localhost:4005\/api \(ECONNREFUSED\)/);
  const reset = Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
  const r = await ask(reset);
  assert.equal(r.unknown, true);
  assert.match(r.message, /may have bought the RoadZen certificate/);
  assert.equal((await ask({ status: 502, body: "<html>bad gateway</html>" })).unknown, true);
  assert.equal((await ask({ status: 200, body: "not json" })).unknown, true);
});

/* ----------------------------------------------------------------------------- lib/roadzenPartRunner.js */

const fakePolicies = (states) => {
  let i = 0;
  const reads = [];
  return {
    reads,
    writes: [],
    async findOne(q, opts) {
      reads.push({ q, opts });
      const s = Array.isArray(states) ? states[Math.min(i++, states.length - 1)] : states;
      return s === undefined ? { _id: q._id } : { _id: q._id, roadzenCertificate: s };
    },
    async updateOne() {
      throw new Error("the RoadZen part never writes the policy (the server does)");
    },
  };
};
const runPart = (policies, roadzen, extra = {}) => {
  const logs = [];
  const sleeps = [];
  const state = {};
  const out = runRoadzenPart(
    { _id: POLICY, _jobIdentifier: "job-7", paCover: true, paCoverCompany: "RoadZen" },
    { policies, policyId: POLICY, roadzen, log: (l) => logs.push(l), warn: (l) => logs.push(l), state, sleep: async (ms) => sleeps.push(ms), ...extra }
  );
  return out.then((r) => ({ r, logs, sleeps, state }));
};
const server = (answers) => {
  const calls = [];
  return {
    calls,
    async createViaBackend(data) {
      calls.push(data);
      const a = answers[Math.min(calls.length - 1, answers.length - 1)];
      if (a instanceof Error) throw a;
      return a;
    },
  };
};

test("part: a certificate with its PDF already on the policy (bought earlier, or by hand) -> done, the server is not asked", async () => {
  const srv = server([new Error("must not be called")]);
  const { r } = await runPart(fakePolicies({ certificateNo: "RZA-1", key: "RoadzenCertificates/RZA-1.pdf" }), srv);
  assert.deepEqual(r, { success: true, alreadyExisted: true, certificateNo: "RZA-1" });
  assert.equal(srv.calls.length, 0);
});

test("part: the server makes it with its PDF -> done with the number, no waiting", async () => {
  const srv = server([{ success: true, certificateNo: "TEST-RZA-2", pdfKey: "RoadzenCertificates/x.pdf", apiEnv: "TEST" }]);
  const { r, sleeps, state } = await runPart(fakePolicies(undefined), srv);
  assert.deepEqual(r, { success: true, certificateNo: "TEST-RZA-2" });
  assert.equal(sleeps.length, 0);
  assert.equal(state.certificateNo, "TEST-RZA-2");
  assert.equal(srv.calls[0]._id, POLICY);
});

test("part: only its number on the policy (a run stopped before the PDF) -> the server is asked again (same certificate)", async () => {
  const srv = server([{ success: true, certificateNo: "RZA-3", pdfKey: "RoadzenCertificates/RZA-3.pdf", replayed: true }]);
  const { r } = await runPart(fakePolicies({ certificateNo: "RZA-3" }), srv);
  assert.deepEqual(r, { success: true, certificateNo: "RZA-3", alreadyExisted: true });
  assert.equal(srv.calls.length, 1);
});

test("part: made, PDF not saved yet -> reads the policy while the server fetches it, logging each wait, then done", async () => {
  const srv = server([{ success: true, certificateNo: "RZA-4", pdfKey: "" }]);
  const policies = fakePolicies([undefined, { certificateNo: "RZA-4" }, { certificateNo: "RZA-4", key: "RoadzenCertificates/RZA-4.pdf" }]);
  const { r, logs, sleeps } = await runPart(policies, srv, { pdfWaitMs: 25000 });
  assert.deepEqual(r, { success: true, certificateNo: "RZA-4" });
  assert.deepEqual(sleeps, [25000, 25000]);
  assert.equal(logs.filter((l) => /waiting 25 s for RoadZen's PDF \(check \d of 4\)/.test(l)).length, 2, "every wait says so (the stuck-step watch counts lines)");
  assert.equal(srv.calls.length, 1, "the server is asked once");
});

test("part: the PDF never came -> completed with errors carrying the number (never bought again), one 'RoadZen PA:' sentence", async () => {
  const srv = server([{ success: true, certificateNo: "RZA-5", pdfKey: "" }]);
  const { r, sleeps } = await runPart(fakePolicies([undefined, { certificateNo: "RZA-5" }]), srv);
  assert.equal(sleeps.length, 4);
  assert.equal(r.success, false);
  assert.equal(r.briskFailed, true);
  assert.equal(r.certificateNo, "RZA-5");
  assert.match(r.error, /^RoadZen PA: certificate RZA-5 was made but RoadZen has not given its PDF yet\..*Do not buy it again\.$/);
  assert.equal((r.error.match(/:/g) || []).length, 1);
});

test("part: refused, or unclear -> failed WITHOUT a number (the server answers the same one on a re-run)", async () => {
  let { r } = await runPart(fakePolicies(undefined), server([new Error("This policy's PA through RoadZen is not paid yet, so its certificate is not made")]));
  assert.deepEqual(r, { success: false, briskFailed: true, error: "RoadZen PA: This policy's PA through RoadZen is not paid yet, so its certificate is not made." });
  ({ r } = await runPart(fakePolicies(undefined), server([{ success: false, unknown: true, message: "RoadZen did not answer clearly" }])));
  assert.equal(r.certificateNo, undefined);
  assert.match(r.error, /^RoadZen PA: RoadZen did not answer clearly\. Check the RoadZen Certificate List before running the PA again\.$/);
  // a URL in the server's words keeps its own colon
  ({ r } = await runPart(fakePolicies(undefined), server([new Error("Could not reach the server at http://localhost:4005/api (ECONNREFUSED)")])));
  assert.match(r.error, /http:\/\/localhost:4005\/api/);
});

/* ----------------------------------------------------------------------------- lib/partRunner.js */

const rzParts = (owner = "od") => multiParts().map((p) => (p.key === "pa" ? part("pa", "roadzen", "RoadZen", { dependsOn: owner, paCoverCompany: "RoadZen", maxAttempts: 1 }) : p));
const claimedFrom = (job, key) => ({
  ...job,
  status: "processing",
  rev: (job.rev || 0) + 1,
  parts: withPart(job.parts, key, { status: "processing", startedAt: NOW }),
  currentPart: { key, company: partOf(job, key).company, kind: partOf(job, key).kind, bucket: core.capacityBucket(partOf(job, key)), attempt: 1, startedAt: NOW },
});
function deps(collection, over = {}) {
  const calls = { creds: [], roadzen: [], brisk: [] };
  return {
    calls,
    deps: {
      collection,
      policies: { findOne: async () => ({ _id: "policy1" }), updateOne: async () => ({ matchedCount: 1 }) },
      hydrateJobFormData: async (job) => job,
      resolveCredentials: async (c) => {
        calls.creds.push(c);
        return { creds: { username: "u", password: "p", loginUrl: "https://portal", _id: "c" }, source: "user", matchedBy: "user-id" };
      },
      dispatchBundled: async () => ({ run: Promise.resolve({ success: true }) }),
      resolveMultiCompanyHandler: () => async () => ({ success: true }),
      assertMultiCompanyEnabled: () => {},
      runBriskPart: async (d) => {
        calls.brisk.push(d);
        return { success: true, certificateNo: "B1" };
      },
      runRoadzenPart: async (data, d) => {
        calls.roadzen.push({ data, d });
        if (over.roadzenRun) return over.roadzenRun(data, d);
        return over.roadzenResult || { success: true, certificateNo: "RZA-1" };
      },
      scheduleWakeup: () => {},
      logAudit: async () => {},
      now: () => NOW,
      logger: silentLogger,
      jobTimeoutMs: 1000,
      companyLabel: (c) => c,
    },
  };
}
const doneBoth = () => withPart(withPart(rzParts(), "od", { status: "completed" }), "tp", { status: "completed" });

test("partRunner: the RoadZen part has its own bucket and waits for the insurer's part", () => {
  const rp = part("pa", "roadzen", "RoadZen");
  assert.equal(core.capacityBucket(rp), "roadzen");
  const maxFor = () => 1;
  const companyOfJob = () => "reliance";
  let r = runner.planClaims([jobDoc(withPart(rzParts(), "tp", { status: "completed" }))], { now: NOW, activeByCompany: {}, maxParallelFor: maxFor, companyOfJob });
  assert.equal(r.toStart[0].part.key, "od", "PA waits for OD");
  r = runner.planClaims([jobDoc(doneBoth())], { now: NOW, activeByCompany: { reliance: 1, national: 1, brisk: 1 }, maxParallelFor: maxFor, companyOfJob });
  assert.equal(r.toStart[0].part.key, "pa");
  assert.equal(r.toStart[0].bucket, "roadzen", "not held up by busy insurers or Brisk");
  r = runner.planClaims([jobDoc(doneBoth())], { now: NOW, activeByCompany: { roadzen: 1 }, maxParallelFor: maxFor, companyOfJob });
  assert.equal(r.toStart.length, 0);
});

test("partRunner: the RoadZen part's data is paCover + RoadZen; a bundled part is never told to buy a Brisk PA inline", () => {
  const job = jobDoc(rzParts());
  const fd = runner.buildPartFormData(job, partOf(job, "pa"));
  assert.equal(fd.paCover, true);
  assert.equal(fd.paCoverCompany, "RoadZen");
  assert.equal(fd.policyType, undefined);
  const single = jobDoc(singleParts().map((p) => (p.key === "pa" ? part("pa", "roadzen", "RoadZen", { dependsOn: "motor", paCoverCompany: "RoadZen" }) : p)));
  const motor = runner.buildPartFormData(single, partOf(single, "motor"));
  assert.equal(motor.briskByPaPart, undefined);
  // the portal parts never carry it
  assert.equal(runner.buildPartFormData(job, partOf(job, "tp")).paCover, false);
});

test("partRunner: RoadZen results and thrown errors map like Brisk's, with RoadZen's own names, never retried", () => {
  const rp = part("pa", "roadzen", "RoadZen");
  assert.deepEqual(runner.mapRunResult({ success: true, certificateNo: "RZA-1" }, { part: rp, companyName: "roadzen" }).result, { certificateNo: "RZA-1" });
  const f = runner.mapRunResult({ success: false, briskFailed: true, error: "RoadZen PA: x.", certificateNo: "RZA-2" }, { part: rp, companyName: "roadzen" });
  assert.deepEqual([f.type, f.certificateNo, f.errorType, f.stage, f.errorExtra.retryable], ["briskFailed", "RZA-2", "RoadzenError", "roadzen", false]);
  assert.equal(runner.mapRunResult({ success: false, briskFailed: true }, { part: rp, companyName: "roadzen" }).error, "RoadZen certificate failed");
  const t = runner.mapThrownError(new Error("[E302] Job timeout"), { part: rp, state: { certificateNo: "RZA-3" } });
  assert.deepEqual([t.type, t.certificateNo, t.errorType, t.stage], ["briskFailed", "RZA-3", "RoadzenError", "roadzen"]);
  // Brisk unchanged
  const b = runner.mapRunResult({ success: false, briskFailed: true }, { part: part("pa", "brisk", "Brisk"), companyName: "brisk" });
  assert.deepEqual([b.error, b.errorType, b.stage], ["Brisk certificate failed", "BriskError", "brisk"]);
});

test("runPartJob (roadzen): API only, no login; the RoadZen runner gets the policy; the job completes", async () => {
  const claimed = claimedFrom(jobDoc(doneBoth()), "pa");
  const col = fakeCollection(claimed);
  const { deps: d, calls } = deps(col, { roadzenResult: { success: true, certificateNo: "TEST-RZA-7" } });
  await runner.runPartJob(d, claimed);
  assert.equal(calls.creds.length, 0, "no portal login");
  assert.equal(calls.brisk.length, 0);
  assert.equal(calls.roadzen.length, 1);
  assert.equal(calls.roadzen[0].data.paCoverCompany, "RoadZen");
  assert.equal(calls.roadzen[0].data._id, "policy1");
  assert.equal(calls.roadzen[0].d.policyId, "policy1");
  assert.equal(partOf(col.state.doc, "pa").status, "completed");
  assert.equal(partOf(col.state.doc, "pa").result.certificateNo, "TEST-RZA-7");
  assert.equal(col.state.doc.status, "completed");
});

test("runPartJob (roadzen): refused -> failed (not retried); made without its PDF -> completed_with_errors with the number", async () => {
  let claimed = claimedFrom(jobDoc(doneBoth()), "pa");
  let col = fakeCollection(claimed);
  let { deps: d } = deps(col, { roadzenResult: { success: false, briskFailed: true, error: "RoadZen PA: not paid." } });
  await runner.runPartJob(d, claimed);
  assert.equal(partOf(col.state.doc, "pa").status, "failed");
  assert.equal(col.state.doc.status, "completed_with_errors");

  claimed = claimedFrom(jobDoc(doneBoth()), "pa");
  col = fakeCollection(claimed);
  ({ deps: d } = deps(col, { roadzenResult: { success: false, briskFailed: true, error: "RoadZen PA: no PDF yet.", certificateNo: "RZA-8" } }));
  await runner.runPartJob(d, claimed);
  assert.equal(partOf(col.state.doc, "pa").status, "completed_with_errors");
  assert.equal(partOf(col.state.doc, "pa").result.certificateNo, "RZA-8");
});

test("runPartJob (roadzen): a timeout after the certificate was made still reports its number", async () => {
  const claimed = claimedFrom(jobDoc(doneBoth()), "pa");
  const col = fakeCollection(claimed);
  const { deps: d } = deps(col, {
    roadzenRun: (data, x) => {
      x.state.certificateNo = "RZA-9";
      return new Promise(() => {});
    },
  });
  d.jobTimeoutMs = 25;
  await runner.runPartJob(d, claimed);
  assert.equal(partOf(col.state.doc, "pa").status, "completed_with_errors");
  assert.equal(partOf(col.state.doc, "pa").result.certificateNo, "RZA-9");
});

/* ----------------------------------------------------------------------------- PA routing + the insurer forms */

test("paRouting: a RoadZen part runs only while the policy's PA is RoadZen; an insurer never buys a RoadZen PA", () => {
  const rp = part("pa", "roadzen", "RoadZen");
  assert.equal(paRoutingProblem(rp, { paCover: true, settings: { PACompany: "RoadZen" } }), "");
  assert.match(paRoutingProblem(rp, { paCover: true, settings: { PACompany: "Brisk" } }), /^RoadZen PA: this policy's PA Cover is bought with Brisk, not through RoadZen, so no RoadZen certificate was bought\./);
  assert.match(paRoutingProblem(rp, { paCover: false, settings: { PACompany: "RoadZen" } }), /PA Cover is off/);
  // a Brisk part on a RoadZen policy is refused too
  assert.match(paRoutingProblem(part("pa", "brisk", "Brisk"), { paCover: true, settings: { PACompany: "RoadZen" } }), /^Brisk PA: .*bought with RoadZen/);
  // the TP insurer told to carry PA while the policy says RoadZen
  const tp = { ...part("tp", "portal", "National"), carriesPa: true };
  assert.match(paRoutingProblem(tp, { paCover: true, settings: { PACompany: "RoadZen" } }), /not with National/);
});

test("National / United India TP: a RoadZen PA is never bought at the insurer (like Brisk)", () => {
  assert.equal(portalPaTerm({ paCover: true, paCoverYears: 1, settings: { PACompany: "RoadZen" } }), 0);
  assert.equal(portalPaTerm({ paCover: true, paCoverYears: 1, settings: { PACompany: "Brisk" } }), 0);
  assert.equal(portalPaTerm({ paCover: true, paCoverYears: 5, settings: { PACompany: "National" } }), 5);
  assert.equal(paViaProvider({ settings: { PACompany: "roadzen" } }), true);
  assert.equal(paProviderOf({ settings: { PACompany: "ROADZEN" } }), "RoadZen");
  assert.equal(paProviderOf({ settings: { PACompany: "National" } }), "");
  assert.equal(paViaBrisk({ settings: { PACompany: "RoadZen" } }), false, "paViaBrisk keeps its meaning");
  const ui = require("../multiCompany/tpCompany/unitedIndiaTP/unitedIndiaPaCover");
  assert.equal(ui.buysPaHere({ paCover: true, settings: { PACompany: "RoadZen" } }), false);
  assert.equal(ui.buysPaHere({ paCover: true, settings: { PACompany: "United India" } }), true);
});

test("KSHEMA full flow: no KSHEMA nominee for a Brisk or RoadZen PA (their certificate has its own)", () => {
  const { needsKshemaNominee } = require("../fullPolicycompany/kshema/kshemaQuoteForm");
  assert.equal(needsKshemaNominee({ paCover: true, paCoverCompany: "RoadZen" }), false);
  assert.equal(needsKshemaNominee({ paCover: "true", paCoverCompany: " roadzen " }), false);
  assert.equal(needsKshemaNominee({ paCover: true, paCoverCompany: "Brisk" }), false);
  assert.equal(needsKshemaNominee({ paCover: true, paCoverCompany: "Company" }), true);
  assert.equal(needsKshemaNominee({ paCover: true, paCoverCompany: "" }), true);
  assert.equal(needsKshemaNominee({ paCover: false, paCoverCompany: "Company" }), false);
});

test("Policy List file: the insurer's PDF replaces a RoadZen certificate like a Brisk one; other files stay", () => {
  assert.equal(issue.isCertificateKey("RoadzenCertificates/TEST-RZA-1_roadzen_certificate.pdf"), true);
  assert.equal(issue.isCertificateKey("BriskCertificates/TW1_brisk_certificate.pdf"), true);
  assert.equal(issue.isCertificateKey("Policy/RoadzenCertificates/x.pdf"), false, "only the folder at the start");
  assert.equal(issue.isCertificateKey("MergedPolicies/OP1.pdf"), false);
  assert.equal(issue.isCertificateKey(undefined), false);
  assert.equal(issue.isBriskCertificateKey("RoadzenCertificates/x.pdf"), false, "the Brisk check keeps its meaning");
});
