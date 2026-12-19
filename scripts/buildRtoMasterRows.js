/**
 * Build the RTO City Location rows that work in EVERY insurer, from what the portals themselves listed (collected/rto/probe-*.json,
 * written by scripts/probeRtoCodes.js). Writes collected/rto/rtoMasterRows.json. Reads only; no database, no portal.
 *   A place is kept when KSHEMA lists it ("TN55-ARANTHANGI") AND Reliance lists it under the same code (city names compared
 *   without vowels/doubled letters, plus the few hand-checked pairs in ALIASES). Its city is written the KSHEMA way, because
 *   KSHEMA looks the row up by the exact text "TN55-<CITY>"; Reliance is searched by the code ("TN-55"), which it always has.
 * National does not use the code: its box is typed "CITY - REGION" (data.RTOCity / data.RTORegion) from National's own list
 *   (RayalBrokers-backend/json/nationalRtoLocations.json). A place National lists under the same name is therefore stored the National
 *   way - city CHENNAI, Region NORTH WEST - and the rest keep the KSHEMA city with an empty Region.
 * RTOCode is stored without the hyphen (the owner's choice; Reliance gets its hyphen in lib/relianceRtoPick.js)
 * RTOCode is stored with the hyphen ("TN-55"): Reliance finds nothing for "TN55", KSHEMA strips the hyphen itself.
 */
const fs = require("fs");
const path = require("path");
const dir = path.join(__dirname, "..", "collected", "rto");
const R = JSON.parse(fs.readFileSync(path.join(dir, "probe-reliance-all.json"))).answers;
const K = JSON.parse(fs.readFileSync(path.join(dir, "probe-kshema-all.json"))).answers;
const API = JSON.parse(fs.readFileSync(path.join(dir, "tnPyApiSource.json"))).states;

// hand-checked: the same place, called differently by the two portals (TN-43 Ooty = the Nilgiris RTO, TN-18 Red Hills = Sengundram ...)
const ALIASES = { "TN-43|OOTY": "Nilgiris", "TN-06|CHENNAI SOUTHEAST": "Chennai (Mandaveli)", "TN-18|REDHILLS": "SENGUNDRAM", "TN-30|SALEM WEST": "Salem",
  "TN-28|NAMAKKAL NORTH": "Namakkal", "TN-33|ERODE EAST": "Erode", "TN-39|TIRUPPUR NORTH": "Tiruppur" };
const skel = (s) => String(s).toUpperCase().replace(/\(.*?\)/g, "").replace(/[^A-Z]/g, "").replace(/([A-Z])\1+/g, "$1").replace(/[AEIOUY]/g, "").replace(/H/g, "");
const lev = (a, b) => { const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]); for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return dp[a.length][b.length]; };
const sim = (a, b) => { const x = skel(a), y = skel(b); return x && y ? 1 - lev(x, y) / Math.max(x.length, y.length) : 0; };
// National's own list: "CHENNAI - NORTH WEST" -> { city: "CHENNAI", region: "NORTH WEST" }; a branch that is a plate code ("TN 27", "WB 19") is no region
let NATIONAL = [];
try {
  NATIONAL = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "RayalBrokers-backend", "json", "nationalRtoLocations.json"), "utf8")).locations
    .filter((n) => !/\b[A-Z]{2} \d{1,2}$/.test(n.text))
    .map((n) => ({ text: n.text, city: n.city, region: n.branch || "" }));
} catch (e) { /* no National file: the cities stay as KSHEMA writes them */ }
const lettersOf = (s) => String(s).toUpperCase().replace(/[^A-Z]/g, "");
const strict = (a, b) => { const x = lettersOf(a), y = lettersOf(b); return x && y ? 1 - lev(x, y) / Math.max(x.length, y.length) : 0; };
/** National's entry for this place (all letters compared, one or two letters of spelling apart), or null. */
function nationalOf(city) {
  let best = null, bs = 0;
  for (const n of NATIONAL) { const sc = strict(city, `${n.city} ${n.region}`); if (sc > bs) { bs = sc; best = n; } }
  return bs >= 0.9 ? best : null;
}
const upper = (s) => String(s).replace(/\s+/g, " ").trim().toUpperCase();

const rows = [];
const excluded = [];
for (const code of Object.keys(K).sort()) {
  const plain = code.replace("-", "");
  const rel = (R[code] ? R[code].lines : []).map((l) => l.split(" | ")).filter((p) => p.length === 3).map((p) => ({ city: p[1], full: p[2] }));
  const apiCities = (API[code.slice(0, 2)] || []).filter((r) => r.code.replace("-", "").replace(/[A-Z]+$/, "") === plain).map((r) => upper(r.office.split(":").pop()));
  for (const line of K[code].lines) {
    const city = upper(line.replace(/^[A-Z]{2}\d+-?/, ""));
    if (!city) continue;
    const alias = ALIASES[`${code}|${city}`];
    let best = null, score = 0;
    for (const r of rel) { const s = alias && skel(alias) === skel(r.city) ? 1 : sim(city, r.city); if (s > score) { score = s; best = r; } }
    if (best && score >= 0.6) {
      const nat = nationalOf(city);
      rows.push({ RTOCode: plain, city: nat ? nat.city : city, Region: nat ? nat.region : "", kshemaCity: city, kshema: line, reliance: `${best.city} | ${best.full}`, national: nat ? nat.text : null, inApiList: apiCities.some((a) => sim(a, city) >= 0.75) });
    }
    else excluded.push({ RTOCode: code, city, why: "Reliance has the code but not this place" });
  }
}
const seen = new Set();
const unique = rows.filter((r) => { const k = `${r.RTOCode}|${(r.city + r.Region).replace(/[^A-Z0-9]/g, "")}`; if (seen.has(k)) return false; seen.add(k); return true; });
fs.writeFileSync(path.join(dir, "rtoMasterRows.json"), JSON.stringify({ builtAt: new Date().toISOString(), rows: unique, excluded }, null, 1));
console.log(`rows for every insurer: ${unique.length} (National-style: ${unique.filter((r) => r.national).length}; ${unique.filter((r) => r.RTOCode.startsWith("TN")).length} TN, ${unique.filter((r) => r.RTOCode.startsWith("PY")).length} PY); left out: ${excluded.length}`);
excluded.forEach((e) => console.log(`  left out ${e.RTOCode} ${e.city}`));
