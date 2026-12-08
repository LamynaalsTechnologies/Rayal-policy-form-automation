/**
 * Which job runs asked Brisk for a certificate THEMSELVES (the inline flows: fullPolicycompany national / reliance /
 * KSHEMA link payment). lib/briskAfterJob.js reads it once the run has finished: a run that never asked is the one whose
 * PA the after-job step buys.
 *
 * Why (2026-12-08, OP266716972367): a KSHEMA WALLET policy leaves its Brisk PA "for the Brisk part" (kshemaForm.js), but
 * the normal queue (backend POLICY_JOB_PARTS_ENABLED off) has no parts, so nothing bought it and the PA read "waiting"
 * forever while the job was completed. The forms get a COPY of the job's data ({ ...formData }), so a flag on the data
 * never reaches the server; this log, keyed by the job id the forms receive as `_jobId`, does.
 *
 * In memory: the run and the check happen in the same process. start() clears a job's entry when a run begins, so an
 * earlier attempt of the same job never counts for a new one; entries older than MAX_AGE_MS are dropped.
 */
const MAX_AGE_MS = 12 * 60 * 60 * 1000;
const calls = new Map(); // job id (hex) -> when its run asked Brisk

const keyOf = (id) => {
  if (id == null) return "";
  if (typeof id === "object" && typeof id.toHexString === "function") return id.toHexString();
  if (typeof id === "object" && id.$oid) return String(id.$oid);
  return String(id);
};

const prune = (now) => {
  for (const [k, at] of calls) if (now - at > MAX_AGE_MS) calls.delete(k);
};

/** createBriskCertificate calls this with the run's `_jobId` (a run with no job id - a script - is not logged). */
const noteCall = (jobId, now = Date.now()) => {
  const k = keyOf(jobId);
  if (!k) return;
  prune(now);
  calls.set(k, now);
};

/** A run of this job begins: forget what an earlier attempt did. */
const start = (jobId) => {
  calls.delete(keyOf(jobId));
};

/** Did this job's run ask Brisk itself? Read once: the entry is removed. */
const take = (jobId) => {
  const k = keyOf(jobId);
  const was = calls.has(k);
  calls.delete(k);
  return was;
};

module.exports = { noteCall, start, take, keyOf, _calls: calls };
