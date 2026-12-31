/**
 * The RoadZen PA certificate through OUR server (RayalBrokers-backend, POST /api/roadzen/automation/certificates), owner
 * 2026-12-02: RoadZen as a PA Cover Company on the Online Policy "exactly like Brisk".
 *
 * No new .env key: the same server address and key as the Brisk V2 call (lib/briskV2Automation.js readSettings):
 *   BRISK_V2_BACKEND_URL           the server's API base, e.g. http://localhost:4005/api
 *   BRISK_V2_AUTOMATION_KEY        the same key as the server's BRISK_V2_AUTOMATION_KEY (16+ characters)
 *   BRISK_V2_AUTOMATION_TIMEOUT_MS how long to wait for the server (default 150000)
 * BRISK_V2_AUTOMATION_ENABLED is NOT read here: RoadZen has no older way, the server is the only one that buys it.
 *
 * The server does the rest: the policy's agency's RoadZen user, product CPA-TW, the price = exactly what the policy paid
 * the Company Wallet "RoadZen" for its PA (nothing is charged again), NO insurer PDF (2026-12-31: RoadZen then gives its
 * own RSA + CPA certificate, which is saved), the SAME certificate
 * when asked again for the same policy, every call saved on the certificate (RoadZen Certificate List / the View page),
 * and the certificate put on the policy (its number at once, its PDF when saved).
 *
 * Answers:
 *   made (LIVE or the sandbox's TEST) -> { success: true, certificateNo, pdfKey, apiEnv, recordId, replayed?, byHand? }
 *                                        a TEST certificate is kept (owner 2026-12-02 "attach with a TEST tag")
 *   refused (RoadZen or the server)   -> throws the server's sentence (nothing was bought, a re-run is safe)
 *   not known whether it was made     -> { success: false, unknown: true, message } with NO number; a re-run is still
 *                                        safe (the server answers the certificate it made, or says it is still unclear)
 */
const { readSettings, policyIdOf } = require("./briskV2Automation");

/** The server's answers that mean "it may exist, do not buy": the part fails WITHOUT being bought again by itself. */
const UNCLEAR = new Set(["UNKNOWN_OUTCOME", "IN_PROGRESS", "CANCEL_IN_PROGRESS", "NEEDS_REVIEW"]);

/** Connection refused / unknown host: the request never reached the server, so nothing can have been bought. */
const NOT_SENT_CODES = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ERR_INVALID_URL"]);
const errorCode = (err) => (err && ((err.cause && err.cause.code) || err.code)) || "";

async function createViaBackend(data = {}, { env = process.env, fetchImpl = globalThis.fetch, log = console.log } = {}) {
  const jobId = data._jobIdentifier || "";
  const tag = `[${jobId}] RoadZen PA |`;
  const settings = readSettings(env);
  if (settings.problems.length) {
    throw new Error(`RoadZen certificate not bought. ${settings.problems.join(" and ")} in the automation .env`);
  }
  const onlinePolicyId = policyIdOf(data);
  if (!onlinePolicyId) throw new Error("RoadZen certificate not bought. The job has no Online Policy id to send the server");

  const url = `${settings.baseUrl}/roadzen/automation/certificates`;
  log(`${tag} asking the server for policy ${onlinePolicyId}'s RoadZen certificate`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), settings.timeoutMs);
  let res;
  let text = "";
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-brisk-automation-key": settings.key },
      body: JSON.stringify({ onlinePolicyId, jobId: String(jobId) }),
      signal: controller.signal,
    });
    text = await res.text();
  } catch (err) {
    if (NOT_SENT_CODES.has(errorCode(err))) {
      throw new Error(`RoadZen certificate not bought. Could not reach the server at ${settings.baseUrl} (${errorCode(err)})`);
    }
    const why = controller.signal.aborted ? `no answer in ${Math.round(settings.timeoutMs / 1000)} s` : (err && err.message) || String(err);
    return { success: false, unknown: true, message: `The server did not answer (${why}). It may have bought the RoadZen certificate; running the PA again answers the same one` };
  } finally {
    clearTimeout(timer);
  }

  let body = null;
  try {
    body = JSON.parse(text);
  } catch (e) {
    body = null;
  }
  if (!res.ok || !body || typeof body !== "object") {
    return { success: false, unknown: true, message: `The server answered HTTP ${res.status} without a result. Check the RoadZen Certificate List before running the PA again` };
  }

  if (body.error) {
    log(`${tag} server said ${body.code || "error"} - ${body.message}`);
    if (UNCLEAR.has(body.code)) return { success: false, unknown: true, message: body.message || "The server could not say whether the RoadZen certificate was made" };
    throw new Error(body.message || "The server refused the RoadZen certificate");
  }

  const d = body.data || {};
  if (d.status !== "SOLD" || !d.certificateNo) {
    return { success: false, unknown: true, message: body.message || "The server answered without a RoadZen certificate number" };
  }
  log(`${tag} certificate ${d.certificateNo}${d.apiEnv === "TEST" ? " (RoadZen TEST)" : ""}${d.replayed ? " (already made earlier)" : ""}${d.pdfKey ? ", PDF saved" : ", PDF not saved yet"}`);
  return {
    success: true,
    message: body.message,
    certificateNo: String(d.certificateNo),
    pdfKey: d.pdfKey ? String(d.pdfKey) : "",
    apiEnv: d.apiEnv || "",
    recordId: d.recordId || "",
    ...(d.replayed ? { replayed: true } : {}),
    ...(d.byHand ? { byHand: true } : {}),
  };
}

module.exports = { createViaBackend, UNCLEAR };
