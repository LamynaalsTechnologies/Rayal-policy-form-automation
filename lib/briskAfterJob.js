/**
 * Brisk PA in the NORMAL queue (backend POLICY_JOB_PARTS_ENABLED off): bought right after the insurer's work, when the
 * insurer's form did not ask Brisk itself. The owner, 2026-12-08 (OP266716972367, KSHEMA wallet, PA "waiting" forever):
 * "intha maari issue enime varama prevent panu".
 *
 * The parts queue buys a Brisk PA in the job's own `pa` part. The normal queue has no parts; the bundled forms buy it
 * inline, except where a form leaves it for later:
 *   - KSHEMA wallet (kshemaForm.js): the policy is paid from CD Balance first, "the Brisk part makes it after";
 *   - the TP-only forms (kshemaTP [TP] 6, Reliance TP [MC] 4): "PA through Brisk is its own part".
 * Nothing came after them, so the job ended "completed" with the PA never bought. Now the job that carries the PA buys it
 * here, after the insurer's work SUCCEEDED (the payment page reached / the policy issued, as the inline flows and the
 * RoadZen after-job), with the SAME lib/briskPartRunner.js the `pa` part runs, so the money rules are the parts queue's:
 *   - the PA was paid with the policy; the server never charges it again;
 *   - a certificate already on the policy -> nothing is bought; the server answers the one it made for this policy;
 *   - a failure is the job's warning ("completed with errors", briskCertificateError): the PA then reads Failed with the
 *     reason (backend shared/jobParts.js) and can be made on the Brisk page. The insurer's policy is never bought again.
 *
 * NOT for:
 *   - a run whose form asked Brisk itself (lib/briskCallLog.js) - bought, or its error is already on the job;
 *   - two insurers (the OD and TP jobs of one policy) and any OD job: the owner's order is TP, OD, then Brisk, and the
 *     normal queue cannot tell from one job that the other insurer is done (the PA then reads Failed with what to do).
 * NEVER throws: a throw here would fail a job whose insurer policy was already bought, and the queue would retry it.
 */
const callLog = require("./briskCallLog");

const truthy = (v) => v === true || ["true", "1", "yes"].includes(String(v == null ? "" : v).trim().toLowerCase());

/** The job is one leg of a two-insurer policy, or an OD job: not this step's to buy. */
const isOdOrTwoInsurers = (job) => {
  const data = job.formData || {};
  if (String(data.policyType || "").trim().toLowerCase() === "od") return true;
  return [job.settings, job.metadata && job.metadata.settings, data.settings].some((s) => s && truthy(s.isMultipleCompany));
};

/** A job without parts that carries the PA through Brisk, for one insurer (bundled, or TP only). */
const carriesBriskPa = (job) => {
  if (!job || (Array.isArray(job.parts) && job.parts.length)) return false;
  const data = job.formData || {};
  if (!truthy(data.paCover) || String(data.paCoverCompany || "").trim().toLowerCase() !== "brisk") return false;
  return !isOdOrTwoInsurers(job);
};

/**
 * @param {Object} job     the queue document whose run just SUCCEEDED (formData, captchaId = the Online Policy id, _id)
 * @param {Object} result  the form's result (briskCertificateError = the form tried and failed)
 * @param {Object} deps
 * @param {Object} deps.policies       onlinePolicy collection
 * @param {Object} [deps.certificates] briskV2Certificate collection (a re-run reads the PDF's address from it)
 * @returns {Promise<null | { success: true, certificateNo, alreadyExisted?, skipped? } | { success: false, error, warning, certificateNo? }>}
 *          null = not this step's (the form asked Brisk itself, or the job carries no Brisk PA)
 */
async function buyBriskPaAfterJob(job, result, deps = {}) {
  // read (and cleared) for every job, so nothing is left behind for one this step does not handle
  const formAsked = callLog.take(job && job._id);
  if (!carriesBriskPa(job)) return null;
  if (formAsked || (result && result.briskCertificateError)) return null;
  const {
    policies,
    certificates = null,
    runBriskPart = require("./briskPartRunner").runBriskPart,
    log = console.log,
    warn = console.warn,
  } = deps;
  const formData = job.formData || {};
  const jobIdentifier = `${formData.firstName || ""}_${job._id}`;
  log(`[${jobIdentifier}] Brisk PA | the insurer's work is done - buying the Brisk certificate (PA Cover through Brisk)`);
  const failed = (error, certificateNo) => ({
    success: false,
    error,
    warning: `Brisk certificate creation failed: ${error}`,
    ...(certificateNo ? { certificateNo } : {}),
  });
  try {
    const out = await runBriskPart(
      // `_id` links the stored certificate to the policy (uploadBriskCertificate), as the parts queue's `pa` part
      { ...formData, _id: formData._id || job.captchaId, _jobId: job._id, _jobIdentifier: jobIdentifier },
      { policies, policyId: job.captchaId, certificates, log, warn }
    );
    if (out && out.success) {
      if (out.skipped) return { success: true, skipped: true, reason: out.reason || "", certificateNo: null };
      return { success: true, certificateNo: out.certificateNo || null, ...(out.alreadyExisted ? { alreadyExisted: true } : {}) };
    }
    return failed((out && out.error) || "Brisk did not make the certificate.", out && out.certificateNo);
  } catch (e) {
    return failed(`${(e && e.message) || String(e)}. Check the Brisk Certificate List before making it again`);
  }
}

module.exports = { buyBriskPaAfterJob, carriesBriskPa };
