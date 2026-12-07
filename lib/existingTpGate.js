/**
 * Reliance OD needs the customer's existing third-party (TP) policy — number, insurer, start and end date — on its
 * "Two Wheeler Own Damage" form (2026-10-22). The owner's rule: a Reliance OD part NEVER starts without them.
 *
 *   - OD only (one insurer, Reliance): the operator types them on the Online Policy form (required there).
 *   - Reliance OD + KSHEMA / National TP: the TP policy is bought first and its details arrive later; the operator
 *     enters them in Edit -> Status (TP proposal Completed) or Edit -> TP policy details, which re-queues the OD part.
 *
 * The details are often saved AFTER the job was queued, so the part runner reads them from the policy itself
 * (`freshTpDetails`) just before the gate is asked — before any browser or login.
 *
 * Two insurers, dates not entered (the owner, 2026-10-23): the TP policy is bought by us, now, so its dates need not be typed.
 * START = today (India), END = the year selection of the policy ("No of Year", `paCoverYears`: 1 to 5, default 1) after
 * it, the day before the anniversary — how insurers print a policy period (start 23-10-2026, 1 year = end 22-10-2027).
 * Only a date that is EMPTY is worked out (`defaultTpDates`); one that is given stays as it is, and OD only (one
 * insurer, typed on the form) is never touched. The number and the insurer can never be guessed.
 */
const { formatPolicyDate, indiaCalendarDay } = require("./policyDates");

const norm = (v) => String(v == null ? "" : v).trim().toLowerCase();

/** The four fields, in the order they are named to the operator. */
const TP_FIELDS = [
  ["existingTpPolicyNumber", "TP policy number"],
  ["existingTpInsurer", "TP insurer"],
  ["existingTpStartDate", "TP start date"],
  ["existingTpEndDate", "TP end date"],
];

/** The policy-document projection the part runner adds to its policy read (the year selection decides the end date). */
const TP_PROJECTION = { ...Object.fromEntries(TP_FIELDS.map(([f]) => [f, 1])), paCoverYears: 1 };

/** The policy's saved values as job form data (dates in India time, the portal format). Only the fields it has. */
const freshTpDetails = (policyDoc) => {
  const out = {};
  if (!policyDoc) return out;
  for (const [field] of TP_FIELDS) {
    const v = policyDoc[field];
    if (v === undefined || v === null || v === "") continue;
    out[field] = /Date$/.test(field) ? formatPolicyDate(v) : String(v).trim();
  }
  return out;
};

/** Is this part the Reliance OD part (OD only, or the OD half of a two-insurer policy)? */
const isRelianceOdPart = (part, formData = {}) =>
  !!part && part.kind === "portal" && part.key === "od" && norm(part.company || formData.Companyname) === "reliance";

const pad = (n) => String(n).padStart(2, "0");
const dayText = ([y, m, d]) => `${pad(d)}-${pad(m)}-${y}`;

/** "DD-MM-YYYY" (also / or .) of a real calendar day -> [year, month, day], else null. */
const parseDay = (text) => {
  const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(String(text == null ? "" : text).trim());
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const back = new Date(Date.UTC(y, mo - 1, d));
  return back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d ? [y, mo, d] : null;
};

/** The year selection a policy was sold with: a whole number from 1 to 5, anything else (nothing, "", 0, 7) is 1. */
const tpYearsOf = (value) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : 1;
};

/** The last day of a policy of `years` year(s) that starts on [y, m, d]: the day before the anniversary (29 Feb rolls to 1 Mar first). */
const endDayOf = ([y, m, d], years) => {
  const t = new Date(Date.UTC(y + years, m - 1, d));
  t.setUTCDate(t.getUTCDate() - 1);
  return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()];
};

/**
 * The TP dates worked out for a Reliance OD part of a TWO-INSURER policy when they are not entered, or null when nothing is
 * to be worked out (not that part, one insurer, both dates given, or a start date that is not a date — that one is reported
 * as it is by the OD form's own check, not replaced).
 *
 *   start empty  -> today in India; end empty -> `years` after the start (the given one, else today).
 *
 * @param {Object} part
 * @param {Object} formData  the part's form data (dates as DD-MM-YYYY text, "" when empty; `settings.isMultipleCompany`)
 * @param {Object} [o]
 * @param {*} [o.years]      the policy's "No of Year" (paCoverYears)
 * @param {Date} [o.now]
 * @returns {{fields:Object, note:string}|null}
 */
const defaultTpDates = (part, formData = {}, { years, now = new Date() } = {}) => {
  if (!isRelianceOdPart(part, formData)) return null;
  const settings = formData.settings;
  if (!settings || settings.isMultipleCompany !== true) return null;
  const empty = (f) => !String(formData[f] == null ? "" : formData[f]).trim();
  const needStart = empty("existingTpStartDate");
  const needEnd = empty("existingTpEndDate");
  if (!needStart && !needEnd) return null;
  const startDay = needStart ? indiaCalendarDay(now) : parseDay(formData.existingTpStartDate);
  if (!startDay) return null;
  const n = tpYearsOf(years);
  const fields = {};
  const said = [];
  if (needStart) {
    fields.existingTpStartDate = dayText(startDay);
    said.push(`start ${fields.existingTpStartDate} (today)`);
  }
  if (needEnd) {
    fields.existingTpEndDate = dayText(endDayOf(startDay, n));
    said.push(`end ${fields.existingTpEndDate} (${n} year${n > 1 ? "s" : ""} selected)`);
  }
  return { fields, note: `Existing TP policy dates not entered, so they are worked out - ${said.join(", ")}` };
};

/**
 * The outcome that stops a Reliance OD part whose TP details are not all there, or null when it may run.
 * "stopped" = no automatic retry (no loop); saving the details re-queues it.
 */
const missingTpDetails = (part, formData = {}) => {
  if (!isRelianceOdPart(part, formData)) return null;
  const missing = TP_FIELDS.filter(([f]) => !String(formData[f] == null ? "" : formData[f]).trim()).map(([, label]) => label);
  if (!missing.length) return null;
  return {
    type: "stopped",
    error:
      `Reliance OD is waiting for the TP policy details (missing ${missing.join(", ")}). ` +
      "Enter them in Edit then TP policy details, and the OD runs again",
    errorCode: "E101",
    errorType: "ValidationError",
    stage: "waiting-tp-details",
  };
};

/* -------------------------------------------------------------------------------------------------------------------- */
/* Two insurers: the TP policy must be ISSUED first (the owner, 2026-12-07)                                              */
/* -------------------------------------------------------------------------------------------------------------------- */
/*
 * The live run of 2026-12-07: United India TP went out as a payment LINK (the customer pays later - no TP policy yet), the
 * TP part "completed", and Reliance OD started at once with an OLD test number still saved on the policy. The owner: "only
 * after the CD payment finished and the policy file downloaded, then start Reliance OD - Reliance OD needs the TP policy
 * number and date". So, for the OD half of a two-insurer policy whose TP insurer keeps steps (United India, KSHEMA):
 *
 *   1. our run ISSUED the TP (its Payment step completed WITH a policy number - CD / wallet) -> THAT number; the dates are
 *      worked out from the day it was issued (dates saved for that same number are kept);
 *   2. the TP completed BY HAND with its number and PDF (Edit -> Status, issuedByHand.tp) -> that number and its details;
 *   3. otherwise (a payment link, or the payment not completed) the OD WAITS - until the TP policy details are typed by hand
 *      AFTER the TP payment (Edit -> TP policy details / Status: their step-log line is newer than the payment step).
 *
 * A number saved before the TP was paid can never be that TP's number, so it is never used. A TP insurer without steps
 * (National) keeps the old rule: the saved details.
 */
const TP_INSURERS = ["KSHEMA", "National", "United India"];
/** "united india" -> "United India", "kshema" -> "KSHEMA" (the backend's shared/existingTpPolicy.js tpInsurerOf). */
const tpInsurerOf = (name) => TP_INSURERS.find((c) => c.toLowerCase() === norm(name)) || "";
const plain = (v) => {
  const t = String(v == null ? "" : v).trim();
  return t === "null" || t === "undefined" ? "" : t;
};
const timeOf = (v) => {
  if (v == null || v === "") return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** The policy read adds these for the rule above. */
const ISSUED_TP_PROJECTION = { relianceStages: 1, issuedByHand: 1, stageLog: 1 };

/** The last time TP policy details were typed by hand (the step log's tpPolicy lines), or null. */
const tpTypedAt = (policyDoc) => {
  let last = null;
  for (const e of policyDoc && Array.isArray(policyDoc.stageLog) ? policyDoc.stageLog : []) {
    if (!e || !e.tpPolicy) continue;
    const at = timeOf(e.at);
    if (at && (!last || at > last)) last = at;
  }
  return last;
};

/**
 * @param {Object} part        the part about to run
 * @param {Object} policyDoc   the policy (TP_PROJECTION + ISSUED_TP_PROJECTION)
 * @param {Object} [o]
 * @param {string} [o.tpCompany]  the job's TP part company ("united india")
 * @param {*}      [o.years]      the policy's "No of Year"
 * @returns {null | { wait: Object } | { fields: Object, note: string }}
 *   null = not this case (the old rule); wait = the "stopped" outcome; fields = put over the saved details.
 */
const issuedTpFor = (part, policyDoc, { tpCompany = "", years } = {}) => {
  if (!isRelianceOdPart(part) || part.dependsOn !== "tp" || !policyDoc) return null;
  const stages = policyDoc.relianceStages && policyDoc.relianceStages.tp;
  const byHand = policyDoc.issuedByHand && policyDoc.issuedByHand.tp;
  const handNumber = byHand ? plain(byHand.policyNumber) : "";
  if (!stages && !handNumber) return null; // a TP insurer without steps (National): the saved details, as before
  const who = tpInsurerOf(tpCompany) || plain(policyDoc.existingTpInsurer) || plain(tpCompany) || "the TP insurer";
  const insurer = tpInsurerOf(tpCompany) || plain(policyDoc.existingTpInsurer);
  const saved = freshTpDetails(policyDoc);
  const savedNumber = plain(policyDoc.existingTpPolicyNumber);
  const pay = (stages && stages.payment) || {};
  const paid = norm(pay.status) === "completed";

  // 1. issued by our run
  const runNumber = paid ? plain(pay.policyNumber) : "";
  if (runNumber) {
    const fields = { existingTpPolicyNumber: runNumber, existingTpInsurer: insurer };
    if (savedNumber === runNumber && saved.existingTpStartDate && saved.existingTpEndDate) {
      fields.existingTpStartDate = saved.existingTpStartDate;
      fields.existingTpEndDate = saved.existingTpEndDate;
      return { fields, note: `TP policy ${runNumber} (issued by ${who}) - its saved dates ${fields.existingTpStartDate} to ${fields.existingTpEndDate}` };
    }
    const startDay = indiaCalendarDay(timeOf(pay.at) || new Date());
    const n = tpYearsOf(years);
    fields.existingTpStartDate = dayText(startDay);
    fields.existingTpEndDate = dayText(endDayOf(startDay, n));
    const stale = savedNumber && savedNumber !== runNumber ? ` (the number saved before, ${savedNumber}, is not this TP's and is not used)` : "";
    return {
      fields,
      note:
        `TP policy ${runNumber} issued by ${who} in this policy's run - used for Reliance OD, ` +
        `start ${fields.existingTpStartDate} (the day it was issued), end ${fields.existingTpEndDate} (${n} year${n > 1 ? "s" : ""} selected)${stale}`,
    };
  }

  // 2. completed by hand with its number and PDF
  if (handNumber) {
    return { fields: { existingTpPolicyNumber: handNumber, ...(insurer ? { existingTpInsurer: insurer } : {}) }, note: `TP policy ${handNumber} (entered by hand with its PDF) - used for Reliance OD` };
  }

  // 3. typed by hand AFTER the TP payment (a link the customer paid)
  const paidAt = paid ? timeOf(pay.at) : null;
  const typedAt = tpTypedAt(policyDoc);
  if (paidAt && typedAt && typedAt >= paidAt && savedNumber) {
    return { fields: insurer ? { existingTpInsurer: insurer } : {}, note: `TP policy ${savedNumber} (typed by hand after ${who}'s payment) - used for Reliance OD` };
  }

  const why = !paid
    ? `${who}'s TP policy is not issued yet (its payment step is ${norm(pay.status) || "pending"})`
    : norm(pay.mode) === "link" || plain(pay.link)
    ? `${who}'s TP went out as a payment link, so the TP policy is not issued yet`
    : `${who}'s TP payment gave no policy number`;
  return {
    wait: {
      type: "stopped",
      error:
        `Reliance OD is waiting for the TP policy - ${why}. When the TP policy is issued, enter its number and dates in Edit then ` +
        "TP policy details, and the OD runs again",
      errorCode: "E101",
      errorType: "ValidationError",
      stage: "waiting-tp-details",
    },
  };
};

module.exports = {
  TP_FIELDS,
  TP_PROJECTION,
  ISSUED_TP_PROJECTION,
  freshTpDetails,
  isRelianceOdPart,
  missingTpDetails,
  defaultTpDates,
  issuedTpFor,
  tpInsurerOf,
  tpYearsOf,
  endDayOf,
  parseDay,
};
