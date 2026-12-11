/**
 * Tell the server "this policy's payment note just changed" (owner, 2026-12-11: Create only RESERVES the wallet money;
 * the server charges it when the insurer is really paid). POST <BRISK_V2_BACKEND_URL>/internal/onlinePolicy/:id/settlePayment
 * with the automation's key (the SAME BRISK_V2_BACKEND_URL / BRISK_V2_AUTOMATION_KEY the Brisk PA part uses - no new .env).
 *
 * It only says "look now". The server reads the policy's own notes and charges each paid part's own reservation once
 * (a second call finds nothing left to charge). So this call:
 *   - never changes a payment step here: it is fired AFTER the note is written, never awaited by the run, never throws;
 *   - may fail or never arrive: the server's one-minute sweep settles the policy anyway;
 *   - is off when the server URL or key is not set (the sweep still settles).
 */
const MIN_KEY = 16;
const TRIES = 3;
const TIMEOUT_MS = 15000;

const readSettings = (env = process.env) => {
  const baseUrl = String(env.BRISK_V2_BACKEND_URL || "").trim().replace(/\/+$/, "");
  const key = String(env.BRISK_V2_AUTOMATION_KEY || "").trim();
  if (!/^https?:\/\/[^\s]+$/i.test(baseUrl) || key.length < MIN_KEY) return null;
  return { baseUrl, key };
};

const idOf = (policyId) => {
  if (!policyId) return "";
  const id = typeof policyId === "object" && policyId.$oid ? policyId.$oid : String(policyId);
  return /^[0-9a-fA-F]{24}$/.test(id) ? id : "";
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Ask the server to settle one policy. Resolves { ok, skipped?, tries, error? }; NEVER rejects.
 * @param {*} policyId the Online Policy _id (ObjectId, string or { $oid })
 */
async function settlePayment(policyId, { env = process.env, fetchImpl = globalThis.fetch, log = console.log, pauseMs = 2000 } = {}) {
  try {
    const id = idOf(policyId);
    const settings = readSettings(env);
    if (!id || !settings || typeof fetchImpl !== "function") return { ok: false, skipped: true, tries: 0 };
    const url = `${settings.baseUrl}/internal/onlinePolicy/${id}/settlePayment`;
    let lastError = "";
    for (let attempt = 1; attempt <= TRIES; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        const res = await fetchImpl(url, {
          method: "POST",
          headers: { "content-type": "application/json", "x-brisk-automation-key": settings.key },
          body: "{}",
          signal: controller.signal,
        });
        if (res && res.ok) return { ok: true, tries: attempt };
        lastError = `HTTP ${res ? res.status : "?"}`;
        // a wrong key / unknown policy will not get better by asking again
        if (res && (res.status === 403 || res.status === 404)) break;
      } catch (err) {
        lastError = (err && err.message) || String(err);
      } finally {
        clearTimeout(timer);
      }
      if (attempt < TRIES) await wait(pauseMs * attempt);
    }
    log(`[settlePayment] policy ${id}: the server was not told (${lastError}). Its one-minute sweep will settle it`);
    return { ok: false, tries: TRIES, error: lastError };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
}

/** Fire and forget: the caller never waits and never sees an error. */
function settlePaymentLater(policyId, opts) {
  settlePayment(policyId, opts).catch(() => {});
}

module.exports = { settlePayment, settlePaymentLater, readSettings, idOf };
