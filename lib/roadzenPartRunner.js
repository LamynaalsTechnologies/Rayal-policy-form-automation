/**
 * The RoadZen PA part (owner 2026-12-02: RoadZen as a PA Cover Company "exactly like Brisk"): the RoadZen CPA certificate
 * on its own, after the insurer's part, through OUR server only (lib/roadzenAutomation.js). No browser, no portal login.
 *
 * The server buys it and writes it on the policy (`roadzenCertificate`: its number at once, its PDF when saved), so this
 * part only asks and reads; it never writes the policy itself. Money is never spent twice:
 *   1. a certificate with its PDF already on the policy (bought earlier, or uploaded by hand in Edit -> Status) -> done,
 *      the server is not asked;
 *   2. otherwise the server is asked - it answers the certificate it already made for this policy, or makes it;
 *   3. made but its PDF not saved yet: the server keeps fetching it (30 s, 1 min, 2 min ...); this part reads the policy
 *      a few times, saying so in the log each time, then ends "completed with errors" carrying the number. When the PDF
 *      is saved later the server marks the part completed by itself.
 *
 * Returns (never throws for a business failure), the shape briskPartRunner.js returns (partRunner.js maps both alike):
 *   { success: true,  certificateNo, alreadyExisted? }
 *   { success: false, briskFailed: true, error, certificateNo? }
 * `certificateNo` on a failure means the certificate EXISTS and only its PDF is missing: never something to buy again.
 */
const PDF_CHECKS = 4;
const PDF_WAIT_MS = 25000;

const tagOf = (data) => `[${(data && data._jobIdentifier) || ""}] RoadZen PA |`;
const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The RoadZen certificate on the policy: { certificateNo, key } (either may be ""). */
const onPolicyOf = (policy) => {
  const c = (policy && policy.roadzenCertificate) || {};
  return { certificateNo: c.certificateNo ? String(c.certificateNo) : "", key: c.key ? String(c.key) : "", apiEnv: c.apiEnv || "" };
};

/** The operator's sentence: "RoadZen PA: ..." like "Brisk PA: ..."; one colon only, a full stop at the end. */
const sentence = (text) => {
  const body = String(text == null ? "" : text).replace(/\s+/g, " ").replace(/\s*:\s+/g, " - ").trim().replace(/[.\s]+$/, "");
  return `RoadZen PA: ${body || "the certificate was not made"}.`;
};

/**
 * @param {Object} data   the part's form data (paCover / paCoverCompany "RoadZen", `_id` = the Online Policy id)
 * @param {Object} deps
 * @param {Object} deps.policies   onlinePolicy collection (read only)
 * @param {*}      deps.policyId   the policy's _id (the job's captchaId)
 * @param {Object} [deps.roadzen]  ./roadzenAutomation (injected in tests)
 * @param {Object} [deps.state]    receives `certificateNo` the moment it exists, so a timeout can still report it
 */
async function runRoadzenPart(data, deps) {
  const {
    policies,
    policyId,
    roadzen = require("./roadzenAutomation"),
    log = console.log,
    warn = console.warn,
    state = {},
    sleep = sleepMs,
    pdfChecks = PDF_CHECKS,
    pdfWaitMs = PDF_WAIT_MS,
  } = deps;
  const tag = tagOf(data);
  const failed = (error, certificateNo) => ({ success: false, briskFailed: true, error: sentence(error), ...(certificateNo ? { certificateNo } : {}) });
  const readPolicy = async () => onPolicyOf(await policies.findOne({ _id: policyId }, { projection: { roadzenCertificate: 1 } }));

  const before = await readPolicy();
  if (before.certificateNo && before.key) {
    log(`${tag} certificate ${before.certificateNo} is already on the policy with its PDF - nothing to buy`);
    return { success: true, alreadyExisted: true, certificateNo: before.certificateNo };
  }

  let made;
  try {
    made = await roadzen.createViaBackend(data, { log });
  } catch (e) {
    // refused before or by RoadZen: nothing was bought, a re-run is safe
    return failed((e && e.message) || String(e));
  }
  if (!made || !made.success) {
    return failed(`${(made && made.message) || "the server could not say whether the certificate was made"}. Check the RoadZen Certificate List before running the PA again`);
  }
  const certificateNo = made.certificateNo;
  state.certificateNo = certificateNo;
  if (made.pdfKey) return { success: true, certificateNo, ...(made.replayed ? { alreadyExisted: true } : {}) };

  for (let check = 1; check <= pdfChecks; check++) {
    log(`${tag} certificate ${certificateNo} made, waiting ${Math.round(pdfWaitMs / 1000)} s for RoadZen's PDF (check ${check} of ${pdfChecks})`);
    await sleep(pdfWaitMs);
    try {
      const now = await readPolicy();
      if (now.certificateNo === certificateNo && now.key) {
        log(`${tag} the PDF of certificate ${certificateNo} is saved on the policy`);
        return { success: true, certificateNo };
      }
    } catch (e) {
      warn(`${tag} could not read the policy - ${e.message}`);
    }
  }
  return failed(
    `certificate ${certificateNo} was made but RoadZen has not given its PDF yet. The server keeps fetching it and puts it on the policy, then this PA part shows completed. Do not buy it again`,
    certificateNo
  );
}

module.exports = { runRoadzenPart, onPolicyOf, PDF_CHECKS, PDF_WAIT_MS };
