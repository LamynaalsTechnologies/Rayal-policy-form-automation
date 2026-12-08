// RoadZen PA in the NORMAL queue (backend POLICY_JOB_PARTS_ENABLED off), the owner 2026-12-08 "RoadZen same as Brisk":
// the job carrying the PA through RoadZen buys it right after the insurer's work succeeded, through the SAME
// lib/roadzenPartRunner.js the parts queue's `pa` part runs. No network: a fake server answer and a fake policy collection.
// Run: node --require ./test/support/noRealWorld.js --test --test-force-exit test/roadzenAfterJob.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { buyRoadzenPaAfterJob, carriesRoadzenPa } = require("../lib/roadzenAfterJob");
const { runRoadzenPart } = require("../lib/roadzenPartRunner");

const POLICY_ID = "6b1700000000000000000a01";
const jobOf = (formData = {}, extra = {}) => ({
  _id: "6b1700000000000000000b01",
  captchaId: POLICY_ID,
  formData: { firstName: "RAMU", paCover: true, paCoverCompany: "RoadZen", ...formData },
  ...extra,
});
/** onlinePolicy, read only: what the policy holds of its RoadZen certificate. */
const policiesWith = (roadzenCertificate) => ({
  findOne: async (filter) => {
    assert.equal(String(filter._id), POLICY_ID, "the job's own policy is read");
    return roadzenCertificate ? { _id: POLICY_ID, roadzenCertificate } : { _id: POLICY_ID };
  },
});
/** The server's answers, recorded. */
const fakeServer = (answer) => {
  const calls = [];
  return {
    calls,
    createViaBackend: async (data) => {
      calls.push(data);
      if (answer instanceof Error) throw answer;
      return typeof answer === "function" ? answer(data) : answer;
    },
  };
};
const realRunner = (server) => (data, deps) => runRoadzenPart(data, { ...deps, roadzen: server, sleep: async () => {}, pdfChecks: 1, pdfWaitMs: 0 });
const quiet = { log: () => {}, warn: () => {} };

test("which job buys it: a job WITHOUT parts that carries the PA through RoadZen, nothing else", () => {
  assert.equal(carriesRoadzenPa(jobOf()), true);
  assert.equal(carriesRoadzenPa(jobOf({ paCover: "true", paCoverCompany: " roadzen " })), true, "FormData strings");
  assert.equal(carriesRoadzenPa(jobOf({ paCoverCompany: "Brisk" })), false, "Brisk buys itself in the form");
  assert.equal(carriesRoadzenPa(jobOf({ paCoverCompany: "Company" })), false, "the insurer's own PA");
  assert.equal(carriesRoadzenPa(jobOf({ paCover: false })), false, "PA off - e.g. the other job of a two-insurer pair");
  assert.equal(carriesRoadzenPa(jobOf({}, { parts: [{ key: "motor" }, { key: "pa", kind: "roadzen" }] })), false, "a parts job has its own pa part");
  assert.equal(carriesRoadzenPa(null), false);
});

test("nothing to buy -> null, the server is never asked", async () => {
  const server = fakeServer({ success: true, certificateNo: "X" });
  for (const job of [jobOf({ paCoverCompany: "Brisk" }), jobOf({ paCover: false }), jobOf({}, { parts: [{ key: "pa" }] })]) {
    assert.equal(await buyRoadzenPaAfterJob(job, { policies: policiesWith(null), runRoadzenPart: realRunner(server), ...quiet }), null);
  }
  assert.equal(server.calls.length, 0);
});

test("bought: the server is asked ONCE for this policy (its id, the job's tag) and the number comes back", async () => {
  const server = fakeServer({ success: true, certificateNo: "TEST-RZA201", pdfKey: "RoadzenCertificates/a.pdf" });
  const out = await buyRoadzenPaAfterJob(jobOf(), { policies: policiesWith(null), runRoadzenPart: realRunner(server), ...quiet });
  assert.deepEqual(out, { success: true, certificateNo: "TEST-RZA201" });
  assert.equal(server.calls.length, 1);
  assert.equal(String(server.calls[0]._id), POLICY_ID, "the Online Policy the certificate is for");
  assert.equal(server.calls[0]._jobIdentifier, "RAMU_6b1700000000000000000b01");
});

test("a re-run (Retry / edit / Remove hold) of a policy that already holds its certificate and PDF: never asked again", async () => {
  const server = fakeServer({ success: true, certificateNo: "SHOULD-NOT" });
  const out = await buyRoadzenPaAfterJob(jobOf(), {
    policies: policiesWith({ certificateNo: "TEST-RZA201", key: "RoadzenCertificates/a.pdf" }),
    runRoadzenPart: realRunner(server),
    ...quiet,
  });
  assert.deepEqual(out, { success: true, certificateNo: "TEST-RZA201", alreadyExisted: true });
  assert.equal(server.calls.length, 0, "nothing bought twice");
});

test("refused by the server or RoadZen -> a warning for the job (completed with errors), never a throw", async () => {
  const server = fakeServer(new Error("RoadZen certificate not bought. This policy's PA through RoadZen is not paid yet"));
  const out = await buyRoadzenPaAfterJob(jobOf(), { policies: policiesWith(null), runRoadzenPart: realRunner(server), ...quiet });
  assert.equal(out.success, false);
  assert.match(out.warning, /^RoadZen PA: RoadZen certificate not bought - |^RoadZen PA: RoadZen certificate not bought\. /);
  assert.match(out.warning, /not paid yet/);
});

test("the server's answer is unclear -> a warning that says check the list, no number", async () => {
  const server = fakeServer({ success: false, unknown: true, message: "The server did not answer (no answer in 150 s)" });
  const out = await buyRoadzenPaAfterJob(jobOf(), { policies: policiesWith(null), runRoadzenPart: realRunner(server), ...quiet });
  assert.equal(out.success, false);
  assert.match(out.warning, /Check the RoadZen Certificate List before running the PA again/);
  assert.equal(out.certificateNo, undefined);
});

test("made but its PDF not saved yet -> a warning carrying the number (it exists: never bought again)", async () => {
  const server = fakeServer({ success: true, certificateNo: "TEST-RZA202", pdfKey: "" });
  const out = await buyRoadzenPaAfterJob(jobOf(), { policies: policiesWith(null), runRoadzenPart: realRunner(server), ...quiet });
  assert.equal(out.success, false);
  assert.equal(out.certificateNo, "TEST-RZA202");
  assert.match(out.warning, /^RoadZen PA: /);
});

test("even a runner that throws gives a warning: the insurer's bought policy is never failed or retried for it", async () => {
  const out = await buyRoadzenPaAfterJob(jobOf(), {
    policies: policiesWith(null),
    runRoadzenPart: async () => {
      throw new Error("boom");
    },
    ...quiet,
  });
  assert.deepEqual([out.success, /RoadZen PA: boom\. Check the RoadZen Certificate List/.test(out.warning)], [false, true]);
});

/* ------------------------------ server.js is wired the way the above needs ------------------------------ */

const serverSrc = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
const at = (needle) => {
  const i = serverSrc.indexOf(needle);
  assert.ok(i >= 0, `missing in server.js: ${needle}`);
  return i;
};

test("server.js: bought only after the insurer's work SUCCEEDED, before the job's final status, its failure a completion warning", () => {
  const success = at("if (result && result.success) {");
  const call = at('const roadzenPa = await buyRoadzenPaAfterJob(job, { policies: db.collection("onlinePolicy") });');
  const warn = at("if (roadzenPa && !roadzenPa.success) completionWarnings.push(roadzenPa.warning);");
  const finalStatus = at("const finalStatus = completionWarnings.length");
  assert.ok(success < call && call < warn && warn < finalStatus, "inside the success branch, before the status is decided");
  assert.equal(serverSrc.split("buyRoadzenPaAfterJob(").length - 1, 1, "called in one place only");
  assert.ok(at('require("./lib/roadzenAfterJob")') > 0);
});

test("server.js: the job keeps the RoadZen PA's own outcome (2026-12-08) - its reason when not made, cleared when made, untouched when not tried", () => {
  const call = at('const roadzenPa = await buyRoadzenPaAfterJob(job, { policies: db.collection("onlinePolicy") });');
  const updateDoc = at("const updateDoc = {");
  const saved = at("...(roadzenPa ? { roadzenCertificateError: roadzenPa.success ? null : roadzenPa.warning } : {}),");
  const statusSet = serverSrc.indexOf("status: finalStatus,", updateDoc);
  const push = serverSrc.indexOf("$push:", updateDoc);
  assert.ok(call < updateDoc && updateDoc < statusSet && statusSet < saved && saved < push, "in the same $set as the job's final status");
  assert.equal(serverSrc.split("roadzenCertificateError").length - 1, 1, "written in one place only");
});
