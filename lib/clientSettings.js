/**
 * Client-wise settings (owner, 2027-01-02), set by the super admin on Master > Settings and stored by the backend in the
 * `clientSetting` collection (RayalBrokers-backend Model/clientSetting.js, shared/clientSettingRules.js - keep in step).
 *
 * kshemaPremiumCheck: how much more than our premium KSHEMA may ask before Pay with CD Balance.
 *   { mode: "LIMIT", limitPaise }  more than this = not paid, nothing paid
 *   { mode: "NO_LIMIT" }           paid whatever KSHEMA asks (only written in the log)
 * Never set, or anything not understood = LIMIT ₹5 (what it always was).
 */
const DEFAULT_LIMIT_PAISE = 500;
const MAX_LIMIT_PAISE = 10000000;

/** A stored (or missing) value as it is used. */
const cleanKshemaCheck = (v) => {
  if (v && v.mode === "NO_LIMIT") return { mode: "NO_LIMIT", limitPaise: null };
  const p = v && Number.isInteger(v.limitPaise) && v.limitPaise >= 0 && v.limitPaise <= MAX_LIMIT_PAISE ? v.limitPaise : DEFAULT_LIMIT_PAISE;
  return { mode: "LIMIT", limitPaise: p };
};

/**
 * The KSHEMA check of this policy's client, read fresh (the policy's clientId, then its clientSetting). Throws when the
 * read fails - the caller then keeps ₹5.
 */
async function readKshemaPremiumCheck({ MongoClient, policyId, uri = process.env.MONGODB_URI }) {
  const client = require("./sharedDb").clientFor(MongoClient, uri, { serverSelectionTimeoutMS: 10000 });
  try {
    await client.connect();
    const db = client.db();
    const policy = await db.collection("onlinePolicy").findOne({ _id: policyId }, { projection: { clientId: 1 } });
    const clientId = policy && policy.clientId ? String(policy.clientId) : "";
    if (!clientId) return { ...cleanKshemaCheck(null), clientId: "" };
    const doc = await db.collection("clientSetting").findOne({ clientId }, { projection: { kshemaPremiumCheck: 1 } });
    return { ...cleanKshemaCheck(doc && doc.kshemaPremiumCheck), clientId };
  } finally {
    await client.close().catch(() => {});
  }
}

module.exports = { DEFAULT_LIMIT_PAISE, MAX_LIMIT_PAISE, cleanKshemaCheck, readKshemaPremiumCheck };
