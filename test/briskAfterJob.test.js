// Brisk PA in the NORMAL queue (backend POLICY_JOB_PARTS_ENABLED off), 2026-12-08 (OP266716972367: a KSHEMA wallet policy
// left its PA "for the Brisk part", the normal queue has none, the PA waited forever): the job carrying the PA buys it right
// after the insurer's work succeeded, unless its form asked Brisk itself, through the SAME lib/briskPartRunner.js the
// parts queue's `pa` part runs. No network: a fake Brisk module and a fake policy collection.
// Run: node --require ./test/support/noRealWorld.js --test --test-force-exit test/briskAfterJob.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { buyBriskPaAfterJob, carriesBriskPa } = require("../lib/briskAfterJob");
const callLog = require("../lib/briskCallLog");
const { runBriskPart } = require("../lib/briskPartRunner");

const POLICY_ID = "6b17df8f1fede1370a260a01";
const JOB_ID = "6b17df8f1fede1370a260b01"; 
const kshemaWalletJob = (formData = {}, extra = {}) => ({
  _id: JOB_ID,
  captchaId: POLICY_ID,
  settings: { isMultipleCompany: false, PACompany: "Brisk", ODCompany: "KSHEMA", TPCompany: "KSHEMA" },
  formData: {
    firstName: "RAMU",
    Companyname: "KSHEMA",
    Paymentmethod: "wallet",
    paCover: true,
    paCoverCompany: "Brisk",
    briskNomineeName: "LAKSHMI",
    briskNomineeGender: "Female",
    briskNomineeRelation: "Wife",
    ...formData,
  },
  ...extra,
});
const quiet = { log: () => {}, warn: () => {} };
/** A runner that records what it was given and answers `answer`. */
const fakeRunner = (answer) => {
  const calls = [];
  const run = async (data, deps) => {
    calls.push({ data, deps });
    if (answer instanceof Error) throw answer;
    return typeof answer === "function" ? answer(data, deps) : answer;
  };
  return { calls, run };
};
const policies = { findOne: async () => ({ _id: POLICY_ID }) };
const OK = { success: true };

test.beforeEach(() => callLog._calls.clear());

test("which jobs carry a Brisk PA for this step: one insurer (bundled or TP only), no parts, PA through Brisk", () => {
  assert.equal(carriesBriskPa(kshemaWalletJob()), true, "the KSHEMA wallet policy of 2026-12-08");
  assert.equal(carriesBriskPa(kshemaWalletJob({ paCover: "true", paCoverCompany: " BRISK " })), true, "FormData strings");
  assert.equal(carriesBriskPa(kshemaWalletJob({ policyType: "tp" }, { settings: { isMultipleCompany: false } })), true, "TP only, one insurer");
  assert.equal(carriesBriskPa(kshemaWalletJob({}, { settings: undefined })), true, "an old job with no settings");
  // not this step's
  assert.equal(carriesBriskPa(kshemaWalletJob({}, { parts: [{ key: "motor" }, { key: "pa", kind: "brisk" }] })), false, "a parts job has its own part");
  assert.equal(carriesBriskPa(kshemaWalletJob({ paCover: false })), false, "no PA");
  assert.equal(carriesBriskPa(kshemaWalletJob({ paCoverCompany: "Company" })), false, "PA from the insurer");
  assert.equal(carriesBriskPa(kshemaWalletJob({ paCoverCompany: "RoadZen" })), false, "RoadZen has its own step");
  assert.equal(carriesBriskPa(kshemaWalletJob({ policyType: "od" })), false, "an OD job (OD + TP pair, or OD only)");
  assert.equal(carriesBriskPa(kshemaWalletJob({ policyType: "tp" }, { settings: { isMultipleCompany: true } })), false, "the TP job of two insurers");
  assert.equal(carriesBriskPa(kshemaWalletJob({}, { settings: undefined, metadata: { settings: { isMultipleCompany: "true" } } })), false);
  assert.equal(carriesBriskPa(kshemaWalletJob({ settings: { isMultipleCompany: true } }, { settings: undefined })), false);
  assert.equal(carriesBriskPa(null), false);
});

test("OP266716972367: KSHEMA wallet, the form never asked Brisk -> bought now, for the job's own policy, through the parts queue's runner", async () => {
  const runner = fakeRunner({ success: true, certificateNo: "TW123" });
  const certificates = { name: "briskV2Certificate" };
  const out = await buyBriskPaAfterJob(kshemaWalletJob(), OK, { policies, certificates, runBriskPart: runner.run, ...quiet });
  assert.deepEqual(out, { success: true, certificateNo: "TW123" });
  assert.equal(runner.calls.length, 1, "asked exactly once");
  const { data, deps } = runner.calls[0];
  assert.equal(data._id, POLICY_ID, "_id = the Online Policy (the certificate is stored on it)");
  assert.equal(data._jobId, JOB_ID);
  assert.equal(data.paCoverCompany, "Brisk");
  assert.equal(deps.policyId, POLICY_ID);
  assert.equal(deps.policies, policies);
  assert.equal(deps.certificates, certificates, "a re-run reads the PDF's address from the server's record");
});

test("a form that asked Brisk itself in this run (inline buy) -> nothing here, and the note is used up", async () => {
  const runner = fakeRunner(OK);
  callLog.noteCall(JOB_ID);
  assert.equal(await buyBriskPaAfterJob(kshemaWalletJob(), OK, { policies, runBriskPart: runner.run, ...quiet }), null);
  assert.equal(runner.calls.length, 0, "never a second certificate");
  assert.equal(callLog._calls.size, 0, "read once");
});

test("the form tried and failed (briskCertificateError) -> nothing here: its error is already the job's warning", async () => {
  const runner = fakeRunner(OK);
  const out = await buyBriskPaAfterJob(kshemaWalletJob(), { success: true, briskCertificateError: "Invalid Model" }, { policies, runBriskPart: runner.run, ...quiet });
  assert.equal(out, null);
  assert.equal(runner.calls.length, 0);
});

test("an earlier attempt's call does not count for a new run (start clears it); a job id given as an ObjectId matches", async () => {
  const runner = fakeRunner({ success: true, certificateNo: "TW9" });
  const asObjectId = { toHexString: () => JOB_ID };
  callLog.noteCall(asObjectId); // attempt 1 asked Brisk, then failed later
  callLog.start(JOB_ID); // attempt 2 begins
  const out = await buyBriskPaAfterJob(kshemaWalletJob({}, { _id: asObjectId }), OK, { policies, runBriskPart: runner.run, ...quiet });
  assert.equal(out.success, true);
  assert.equal(runner.calls.length, 1);
});

test("a job this step does not handle still has its note cleared", async () => {
  callLog.noteCall(JOB_ID);
  assert.equal(await buyBriskPaAfterJob(kshemaWalletJob({ paCoverCompany: "Company" }), OK, { policies, runBriskPart: fakeRunner(OK).run, ...quiet }), null);
  assert.equal(callLog._calls.size, 0);
});

test("Brisk failed -> a warning with the reason (briskCertificateError), never a throw", async () => {
  const failed = await buyBriskPaAfterJob(
    kshemaWalletJob(),
    OK,
    { policies, runBriskPart: fakeRunner({ success: false, error: "Brisk said: Invalid nominee", certificateNo: "TW5" }).run, ...quiet }
  );
  assert.deepEqual(failed, {
    success: false,
    error: "Brisk said: Invalid nominee",
    warning: "Brisk certificate creation failed: Brisk said: Invalid nominee",
    certificateNo: "TW5",
  });
  const thrown = await buyBriskPaAfterJob(kshemaWalletJob(), OK, { policies, runBriskPart: fakeRunner(new Error("socket hang up")).run, ...quiet });
  assert.equal(thrown.success, false);
  assert.match(thrown.error, /socket hang up\. Check the Brisk Certificate List before making it again/);
  const noAnswer = await buyBriskPaAfterJob(kshemaWalletJob(), OK, { policies, runBriskPart: fakeRunner(undefined).run, ...quiet });
  assert.equal(noAnswer.success, false);
});

test("the runner says nothing was needed -> success, skipped", async () => {
  const out = await buyBriskPaAfterJob(kshemaWalletJob(), OK, {
    policies,
    runBriskPart: fakeRunner({ success: true, skipped: true, reason: "a Brisk certificate already exists for this policy" }).run,
    ...quiet,
  });
  assert.deepEqual(out, { success: true, skipped: true, reason: "a Brisk certificate already exists for this policy", certificateNo: null });
});

// ---- with the REAL lib/briskPartRunner.js and a fake Brisk module ----
const fakeBrisk = (answer) => {
  const real = require("../briskCertificate");
  const calls = [];
  return {
    calls,
    shouldCreateBriskCertificate: real.shouldCreateBriskCertificate,
    createBriskCertificate: async (data) => {
      calls.push(data);
      return answer;
    },
    downloadBriskPDF: async () => null,
    uploadBriskCertificate: async () => ({ key: "k", location: "https://s3/x.pdf" }),
  };
};
const realRunner = (brisk) => (data, deps) => runBriskPart(data, { ...deps, brisk });

test("real runner: a certificate already on the policy -> nothing bought", async () => {
  const brisk = fakeBrisk({ success: true, policyId: "TW-NEW", downloadUrl: "https://brisk/x" });
  const withCert = { findOne: async () => ({ _id: POLICY_ID, briskCertificate: { certificateNo: "TW1", key: "k", location: "https://s3/x.pdf" } }) };
  const out = await buyBriskPaAfterJob(kshemaWalletJob(), OK, { policies: withCert, runBriskPart: realRunner(brisk), ...quiet });
  assert.deepEqual(out, { success: true, certificateNo: "TW1", alreadyExisted: true });
  assert.equal(brisk.calls.length, 0);
});

test("real runner: no certificate -> Brisk asked once, number saved on the policy, PDF stored", async () => {
  const brisk = fakeBrisk({ success: true, policyId: "TW777", downloadUrl: "https://brisk/x" });
  const writes = [];
  const store = {
    findOne: async () => ({ _id: POLICY_ID }),
    updateOne: async (f, u) => {
      writes.push({ f, u });
      return { matchedCount: 1 };
    },
  };
  const out = await buyBriskPaAfterJob(kshemaWalletJob(), OK, { policies: store, runBriskPart: realRunner(brisk), ...quiet });
  assert.equal(out.success, true);
  assert.equal(out.certificateNo, "TW777");
  assert.equal(brisk.calls.length, 1);
  assert.equal(brisk.calls[0]._id, POLICY_ID);
  assert.equal(writes.length, 1, "the number is written on the policy before the PDF");
  assert.deepEqual(writes[0].u.$set.briskCertificate, { certificateNo: "TW777" });
});

test("real runner: the policy says the certificate exists (briskCertificateExists from server.js) -> skipped, nothing bought", async () => {
  const brisk = fakeBrisk({ success: true, policyId: "TW-NEW" });
  const out = await buyBriskPaAfterJob(kshemaWalletJob({ briskCertificateExists: true }), OK, { policies, runBriskPart: realRunner(brisk), ...quiet });
  assert.equal(out.skipped, true);
  assert.equal(brisk.calls.length, 0);
});

test("createBriskCertificate notes the run's job id before anything else (even when it then refuses)", async () => {
  const saved = { ...process.env };
  process.env.BRISK_V2_AUTOMATION_ENABLED = "true";
  process.env.BRISK_V2_BACKEND_URL = ""; // refused before any network: "not set in the automation .env"
  process.env.BRISK_V2_AUTOMATION_KEY = "";
  try {
    const { createBriskCertificate } = require("../briskCertificate");
    await assert.rejects(createBriskCertificate({ _jobId: { toHexString: () => JOB_ID } }), /not bought/);
    assert.equal(callLog.take(JOB_ID), true);
    await assert.rejects(createBriskCertificate({}), /not bought/);
    assert.equal(callLog._calls.size, 0, "a run with no job id is not noted");
  } finally {
    for (const k of ["BRISK_V2_AUTOMATION_ENABLED", "BRISK_V2_BACKEND_URL", "BRISK_V2_AUTOMATION_KEY"]) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});

test("call log: old entries are dropped, keys are hex strings", () => {
  callLog.noteCall("a1", 0);
  callLog.noteCall("b2", 13 * 60 * 60 * 1000); // 13 hours later: a1 is older than 12 hours
  assert.deepEqual([...callLog._calls.keys()], ["b2"]);
  assert.equal(callLog.keyOf({ $oid: "abc" }), "abc");
  assert.equal(callLog.keyOf(null), "");
});

test("server.js: a run clears the log before its form starts, and the success path buys the PA and records its outcome", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const start = src.indexOf("briskCallLog.start(job._id);");
  const dispatch = src.indexOf("let fillFormPromise;");
  assert.ok(start > 0 && start < dispatch, "start() runs before the form is dispatched");
  const success = src.indexOf("if (result && result.success) {", dispatch);
  const buy = src.indexOf("await buyBriskPaAfterJob(job, result, {", success);
  const update = src.indexOf("await jobQueueCollection.updateOne({ _id: job._id }, updateDoc);", success);
  assert.ok(success > 0 && buy > success && update > buy, "bought after the insurer's work succeeded, before the job is marked done");
  const between = src.slice(buy, update);
  assert.match(between, /if \(briskPa && !briskPa\.success\) completionWarnings\.push\(briskPa\.warning\);/);
  assert.match(between, /\.\.\.\(briskPa \? \{ briskCertificateError \} : \{\}\)/);
  assert.match(between, /briskCertificateError,\n/);
});
