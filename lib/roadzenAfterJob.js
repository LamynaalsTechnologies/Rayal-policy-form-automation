/**
 * RoadZen PA in the NORMAL queue (backend POLICY_JOB_PARTS_ENABLED off): the owner, 2026-12-08, "RoadZen same as Brisk".
 *
 * The parts queue buys a RoadZen PA in the job's own `pa` part. The normal queue has no parts, so the job that carries
 * the PA (formData paCover on, paCoverCompany "RoadZen" - the server decides which job carries it, exactly as it does for
 * Brisk) buys it right after the insurer's work SUCCEEDED: the payment page reached (link) or the policy issued (wallet).
 * It runs the SAME lib/roadzenPartRunner.js the `pa` part runs, so the money rules are the parts queue's:
 *   - our server buys it for exactly what the policy paid (the Zen Wallet's hold), nothing is charged again;
 *   - a certificate with its PDF already on the policy -> not asked; otherwise the server answers the one it made, so a
 *     Retry / edit re-run / Remove hold never buys a second one;
 *   - a failure is a warning on the job ("completed with errors"), like "Brisk certificate creation failed": the
 *     insurer's policy is never bought again because of it.
 * NEVER throws: a throw here would fail a job whose insurer policy was already bought, and the queue would retry it.
 */
const truthy = (v) => v === true || ["true", "1", "yes"].includes(String(v == null ? "" : v).trim().toLowerCase());

/** The job buys a RoadZen PA after its insurer's work: a job without parts that carries the PA through RoadZen. */
const carriesRoadzenPa = (job) => {
  if (!job || (Array.isArray(job.parts) && job.parts.length)) return false;
  const data = job.formData || {};
  return truthy(data.paCover) && String(data.paCoverCompany || "").trim().toLowerCase() === "roadzen";
};

/**
 * @param {Object} job    the queue document that just succeeded (formData, captchaId = the Online Policy id, _id)
 * @param {Object} deps
 * @param {Object} deps.policies        onlinePolicy collection (read only)
 * @param {Function} [deps.runRoadzenPart] ./roadzenPartRunner runRoadzenPart (injected in tests)
 * @returns {Promise<null | { success: true, certificateNo, alreadyExisted? } | { success: false, warning, certificateNo? }>}
 *          null = nothing to buy
 */
async function buyRoadzenPaAfterJob(job, deps = {}) {
  if (!carriesRoadzenPa(job)) return null;
  const { policies, runRoadzenPart = require("./roadzenPartRunner").runRoadzenPart, log = console.log, warn = console.warn } = deps;
  const formData = job.formData || {};
  const jobIdentifier = `${formData.firstName || ""}_${job._id}`;
  log(`[${jobIdentifier}] RoadZen PA | the insurer's work is done - buying the RoadZen PA certificate (PA Cover through RoadZen)`);
  try {
    const out = await runRoadzenPart(
      { ...formData, _id: formData._id || job.captchaId, _jobId: job._id, _jobIdentifier: jobIdentifier },
      { policies, policyId: job.captchaId, log, warn }
    );
    if (out && out.success) return { success: true, certificateNo: out.certificateNo, ...(out.alreadyExisted ? { alreadyExisted: true } : {}) };
    return {
      success: false,
      warning: (out && out.error) || "RoadZen PA: the certificate was not made.",
      ...(out && out.certificateNo ? { certificateNo: out.certificateNo } : {}),
    };
  } catch (e) {
    return { success: false, warning: `RoadZen PA: ${(e && e.message) || String(e)}. Check the RoadZen Certificate List before running it again.` };
  }
}

module.exports = { buyRoadzenPaAfterJob, carriesRoadzenPa };
