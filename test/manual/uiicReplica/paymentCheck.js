#!/usr/bin/env node
/**
 * Manual real-Chrome check of the United India payment (unitedIndiaPayment.js, 2026-12-04).
 * NOT part of `npm test` (it starts Chrome). Run by hand:   node test/manual/uiicReplica/paymentCheck.js
 *
 * A local replica of the proposal page after the KYC, built from the owner's pasted markup (select#payBankMode with CD /
 * PAYMENT GATEWAY, img#collct onclick="fnSubmit('collectpremium');hideButton()", input[name=policyNumber] readonly, the
 * policy_Document.png image) - NOT from the live portal. Collect Premium submits the form to this local server, which COUNTS
 * every submit: the money rule is "exactly one". The note store, the Payment step, the payment link and the PDF upload are
 * in memory: no portal, no S3, no database. The browser's downloads go to a temporary folder that is removed afterwards.
 * Prints PASS / FAIL lines and ends with RESULT: ALL PASS (exit 0) or RESULT: n FAILED.   ONLY=a,b runs just those cases.
 */
const http = require("http");
const os = require("os");
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..", "..", "..");

process.env.HEADLESS = "true";
process.env.RECORDING_ENABLED = "false";
process.env.BREAKER_ENABLED = "false";

// S3 is never reached (replaced BEFORE anything that uses it is loaded)
{
  const s3 = require(path.join(ROOT, "s3Uploader"));
  s3.uploadScreenshotToS3 = async (_b64, key) => `https://replica.invalid/${key}`;
  s3.uploadToS3 = async () => {
    throw new Error("TEST SAFETY: S3 upload from the replica");
  };
  s3.getPresignedUrl = async (key) => `https://replica.invalid/${key}?signed`;
}
const { Builder } = require("selenium-webdriver");
const chrome = require("selenium-webdriver/chrome");
const pay = require(path.join(ROOT, "multiCompany/tpCompany/unitedIndiaTP/unitedIndiaPayment"));

const DOWNLOADS = fs.mkdtempSync(path.join(os.tmpdir(), "uiic-pay-replica-dl-"));
const NUMBER = "2805003126P113789449"; // the owner's pasted value
const PROPOSAL = "202612041375999";
const PRM = "SU5UTUdDMjAyNjEyMDQwMTU3MzkxMzE0"; // the owner's pasted link's prm
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
const PDF = Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n`, "latin1");

/* ------------------------------------------------ the replica ------------------------------------------------ */

let C = {}; // the case: { options, numberBefore, pre, answerMs, docHow }
let S = {}; // what the server saw
const reset = (c) => {
  C = c;
  S = { posts: 0, modes: [], gets: 0, docGets: 0, payGets: 0 };
};

const optionsHtml = (sel) =>
  (C.options || [["CD", "CD"], ["EP", "PAYMENT GATEWAY"]])
    .map(([v, t]) => `<option value="${v}"${v === sel ? " selected" : ""}${v === "EP" ? ' class="MotDea"' : ""}>${t}</option>`)
    .join("");

const docImg = () => {
  const img = `<img src="/GCWebPortal/html/app1/images/Ashok_Leyland/policy_Document.png" width="130" height="30" style="cursor:pointer;"`;
  if (C.docHow === "same-window") return `${img} onclick="location.href='/GCWebPortal/policyDocPage.do?no=${NUMBER}'">`;
  if (C.docHow === "new-window") return `${img} onclick="window.open('/GCWebPortal/policyDoc.do?no=${NUMBER}','_blank')">`;
  return `<a href="/GCWebPortal/policyDoc.do?no=${NUMBER}">${img}></a>`; // a download
};

const proposalPage = ({ number = "", selected = "" } = {}) => `<!DOCTYPE html><html><head><title>Proposal</title></head><body>
<form name="frm" method="post" action="/GCWebPortal/gc_ashokleyland1.do">
<input type="hidden" name="method" value="">
<div style="height:1500px">Proposal ${PROPOSAL} - CKYC done</div>
<table>
<tr><td>Payment Mode</td><td><select name="payBankMode" onchange="setvisibility3();" id="payBankMode" class="my_control form-control">${optionsHtml(selected)}</select></td></tr>
<tr><td>${number ? "" : `<img src="/GCWebPortal/html/app1/images/Ashok_Leyland/CollectPremium.JPG" width="130" height="27" onclick="fnSubmit('collectpremium');hideButton()" style="cursor:pointer;" id="collct">`}</td></tr>
<tr><td>Policy Number</td><td><input type="text" name="policyNumber" size="25" value="${number}" readonly="readonly" class="my_control form-control"></td></tr>
<tr><td>${number ? docImg() : ""}</td></tr>
</table></form>
<script>
function setvisibility3(){ window.__vis = (window.__vis || 0) + 1; }
function hideButton(){ var b = document.getElementById('collct'); if (b) b.style.display = 'none'; }
function fnSubmit(m){ ${C.pre || ""} document.frm.method.value = m; document.frm.submit(); }
</script></body></html>`;

const send = (res, type, body, code = 200, extra = {}) => {
  res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store", ...extra });
  res.end(body);
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (/\.(JPG|png)$/i.test(url.pathname)) return send(res, "image/png", PNG);
  if (url.pathname === "/GCWebPortal/proposal.do") {
    S.gets += 1;
    return send(res, "text/html", proposalPage({ number: C.numberBefore || "" }));
  }
  if (url.pathname === "/GCWebPortal/policyDoc.do") {
    S.docGets += 1;
    return send(res, "application/pdf", PDF, 200, { "Content-Disposition": `attachment; filename="${NUMBER}.pdf"` });
  }
  if (url.pathname === "/GCWebPortal/policyDocPage.do") {
    S.docGets += 1;
    return send(res, "text/html", `<!DOCTYPE html><html><head><title>Policy Schedule</title></head><body><h1>Policy Schedule</h1><p>Policy No ${NUMBER}</p></body></html>`);
  }
  if (url.pathname === "/GCWebPortal/gcDealerMisc/MakePayment.do") {
    S.payGets += 1;
    return send(res, "text/html", `<!DOCTYPE html><html><head><title>Make Payment</title></head><body><h2>Payment</h2><p>Amount 1,234.00</p></body></html>`);
  }
  if (req.method === "POST" && url.pathname === "/GCWebPortal/gc_ashokleyland1.do") {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const f = new URLSearchParams(body);
      if (f.get("method") === "collectpremium") {
        S.posts += 1;
        S.modes.push(f.get("payBankMode"));
      }
      setTimeout(() => {
        if (f.get("payBankMode") === "EP") {
          res.writeHead(302, { Location: `/GCWebPortal/gcDealerMisc/MakePayment.do?method=payment&prm=${PRM}` });
          return res.end();
        }
        send(res, "text/html", proposalPage({ number: NUMBER, selected: "CD" }));
      }, C.answerMs || 1500);
    });
    return;
  }
  send(res, "text/plain", "not here", 404);
});

/* ------------------------------------------------ the run ------------------------------------------------ */

const results = [];
const check = (ok, what) => {
  results.push({ ok: !!ok, what });
  console.log(`${ok ? "PASS" : "FAIL"} ${what}`);
};

const newDriver = () => {
  const o = new chrome.Options();
  o.addArguments("--headless=new", "--window-size=1366,768", "--no-sandbox", "--disable-dev-shm-usage");
  o.setUserPreferences({ "download.default_directory": DOWNLOADS, "download.prompt_for_download": false, "plugins.always_open_pdf_externally": true });
  return new Builder().forBrowser("chrome").setChromeOptions(o).build();
};

/** The in-memory note store (createIssueStore's shape) + the other writes. */
function memory() {
  const m = { note: null, claims: [], outcomes: [], numbers: [], pdfs: [], stages: [], links: [], uploads: [], checkpoints: [] };
  const BLOCK = ["submit-pressed", "issued", "unconfirmed"];
  m.store = {
    async claim(n) {
      m.claims.push(n);
      if (m.note && BLOCK.includes(m.note.state)) return { matched: 0, modified: 0 };
      m.note = { ...n };
      return { matched: 1, modified: 1 };
    },
    async outcome(p) {
      m.outcomes.push(p);
      m.note = { ...(m.note || {}), ...p };
      return { ok: true };
    },
    async readNote() {
      return { found: true, marker: m.note };
    },
    async saveNumber(n) {
      m.numbers.push(n);
      return { onlinePolicy: "saved", policy: "saved", warnings: [], policyDocId: "doc1" };
    },
    async savePdf(file) {
      m.pdfs.push(file);
      return { policy: "saved", onlinePolicy: "saved", warnings: [] };
    },
  };
  m.deps = {
    store: m.store,
    markStage: async (_d, stage, status, extra) => (m.stages.push({ stage, status, extra }), true),
    savePaymentLink: async (_d, url) => (m.links.push(url), { saved: true }),
    uploadPolicyPdf: async (file, { key, fileName }) => (m.uploads.push({ key, fileName, bytes: fs.readFileSync(file) }), { key, location: `https://replica.invalid/${key}` }),
    holdBackForPayment: () => () => {},
    checkpoint: (name) => m.checkpoints.push(name),
  };
  return m;
}

const DATA = (method) => ({ _id: "64b7f0c2a1b2c3d4e5f60718", _partKey: "tp", Paymentmethod: method, username: "replica-user", _jobId: "replica" });

async function runCase(name, c, method, assertions, { timing, jobPageLoadMs } = {}) {
  if (process.env.ONLY && !process.env.ONLY.split(",").includes(name)) return;
  reset(c);
  for (const f of fs.readdirSync(DOWNLOADS)) fs.rmSync(path.join(DOWNLOADS, f), { force: true });
  const driver = await newDriver();
  const lines = [];
  const m = memory();
  let out = null;
  let err = null;
  const t0 = Date.now();
  try {
    if (jobPageLoadMs) await driver.manage().setTimeouts({ pageLoad: jobPageLoadMs });
    await driver.get(`http://127.0.0.1:${PORT}/GCWebPortal/proposal.do`);
    try {
      out = await pay.collectPremium(driver, DATA(method), { proposalNumber: PROPOSAL }, {
        log: (l) => lines.push(String(l)),
        jobId: `replica-${name}`,
        downloadDir: DOWNLOADS,
        deps: { ...m.deps, ...(timing ? { timing } : {}) },
      });
    } catch (e) {
      err = e;
    }
    const ms = Date.now() - t0;
    await new Promise((r) => setTimeout(r, 3000)); // anything late (a second submit) would show now
    const shot = await driver.takeScreenshot().catch(() => "");
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(shot, "base64"));
    const pageNow = await driver.executeScript("return { url: location.href, listSize: (document.getElementById('payBankMode') || {}).size || 0 }").catch(() => ({}));
    await assertions({ out, err, m, lines, ms, pageNow, driver });
  } catch (e) {
    check(false, `${name}: the check itself broke - ${e && e.stack}`);
  } finally {
    fs.writeFileSync(path.join(SHOTS, `${name}.log`), `${lines.join("\n")}\n\nresult: ${JSON.stringify(out)}\nerror: ${err ? `${err.code} ${err.message}` : "-"}\nserver: ${JSON.stringify(S)}\n`);
    await driver.quit().catch(() => {});
  }
}

const SHOTS = fs.mkdtempSync(path.join(os.tmpdir(), "uiic-pay-replica-shots-"));
let PORT = 0;
const states = (m) => [m.claims.map((c) => c.state), m.outcomes.map((o) => o.state).filter(Boolean)].map((a) => a.join(">")).join(" | ");

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  PORT = server.address().port;
  console.log(`replica on 127.0.0.1:${PORT}; pictures + logs in ${SHOTS}`);

  await runCase("cd-slow-answer", { answerMs: 9000 }, "wallet", ({ out, err, m, ms, pageNow }) => {
    check(!err && out && out.policyNumber === NUMBER, `cd-slow-answer: issued ${NUMBER} though United India took 9 s and the job's page limit was 5 s (${err ? err.message : "ok"}, ${ms} ms)`);
    check(S.posts === 1 && S.modes[0] === "CD", `cd-slow-answer: Collect Premium reached the portal exactly ONCE, with CD (posts ${S.posts}, modes ${S.modes})`);
    check(states(m) === "submit-pressed | issued", `cd-slow-answer: note submit-pressed before, issued after (${states(m)})`);
    check(m.numbers[0] === NUMBER && m.stages.some((s) => s.stage === "payment" && s.status === "completed" && s.extra.policyNumber === NUMBER), "cd-slow-answer: number saved, Payment step completed with it");
    check(m.uploads.length === 1 && m.uploads[0].fileName === `${NUMBER}.pdf` && m.uploads[0].bytes.slice(0, 4).toString() === "%PDF", `cd-slow-answer: the downloaded PDF stored as ${NUMBER}.pdf (${m.uploads.map((u) => u.key)})`);
    check(m.outcomes.some((o) => o.pdfStoredAt), "cd-slow-answer: pdfStoredAt on the note");
    check(S.docGets === 1, `cd-slow-answer: Policy Document asked once (${S.docGets})`);
  }, { jobPageLoadMs: 5000 });

  await runCase("cd-confirm-popup", { pre: "if (!confirm('Please confirm the GSTIN/UIN details')) return;" }, "wallet", ({ out, err, m, lines }) => {
    check(!err && out && out.policyNumber === NUMBER, `cd-confirm-popup: the GSTIN/UIN question answered OK, issued (${err ? err.message : "ok"})`);
    check(S.posts === 1, `cd-confirm-popup: exactly ONE submit (${S.posts})`);
    check(lines.some((l) => /Please confirm the GSTIN\/UIN details/.test(l)), "cd-confirm-popup: the question's words in the log");
    check(states(m) === "submit-pressed | issued", `cd-confirm-popup: note (${states(m)})`);
  });

  await runCase("cd-refused", { pre: "alert('Insufficient CD Balance in your account'); return;" }, "wallet", ({ err, m }) => {
    check(err && err.code === "E306", `cd-refused: [E306] nothing paid (${err && err.code} ${err && err.message})`);
    check(S.posts === 0, `cd-refused: nothing reached the portal (${S.posts})`);
    check(m.note && m.note.state === "failed", `cd-refused: note failed - a re-run may pay (${states(m)})`);
    check(/Insufficient CD Balance/.test(err && err.message), "cd-refused: United India's words in the message");
  });

  await runCase("cd-no-cd-option", { options: [["EP", "PAYMENT GATEWAY"]] }, "wallet", ({ err, m, pageNow }) => {
    check(err && err.code === "E306" && /no "CD" option/.test(err.message) && /"PAYMENT GATEWAY"/.test(err.message), `cd-no-cd-option: [E306] naming what the list offers (${err && err.message})`);
    check(S.posts === 0 && m.claims.length === 0, `cd-no-cd-option: no note, nothing sent (${S.posts})`);
    check(pageNow.listSize >= 2, `cd-no-cd-option: the list drawn OPEN for the screenshot (size ${pageNow.listSize})`);
  });

  await runCase("cd-no-answer", { answerMs: 20000 }, "wallet", ({ err, m }) => {
    check(err && err.code === "E401" && err.retryable === false, `cd-no-answer: [E401] not confirmed, never retried (${err && err.code})`);
    check(m.note && m.note.state === "unconfirmed", `cd-no-answer: note unconfirmed - blocks a re-run (${states(m)})`);
    check(S.posts === 1, `cd-no-answer: still exactly ONE submit, no refresh / no second press (${S.posts})`);
  }, { timing: { walletMs: 8000 } });

  await runCase("cd-number-already-there", { numberBefore: NUMBER }, "wallet", ({ out, err, m }) => {
    check(!err && out && out.policyNumber === NUMBER, `cd-number-already-there: taken from the page (${err ? err.message : "ok"})`);
    check(S.posts === 0, `cd-number-already-there: Collect Premium NOT pressed (${S.posts})`);
    check(m.claims.length === 1 && m.claims[0].state === "issued" && m.claims[0].foundBeforePress, "cd-number-already-there: note issued (found before the press)");
    check(m.uploads.length === 1 && m.uploads[0].fileName === `${NUMBER}.pdf`, "cd-number-already-there: its PDF stored");
  });

  await runCase("cd-pdf-same-window", { docHow: "same-window" }, "wallet", ({ out, err, m, pageNow }) => {
    check(!err && out && out.policyNumber === NUMBER, `cd-pdf-same-window: issued (${err ? err.message : "ok"})`);
    check(S.posts === 1, `cd-pdf-same-window: exactly ONE submit - the page was not gone back to (${S.posts})`);
    check(/policyDocPage\.do/.test(pageNow.url || ""), `cd-pdf-same-window: the window stays on the policy page, never back (${pageNow.url})`);
    check(m.uploads.length === 1 && m.uploads[0].bytes.slice(0, 4).toString() === "%PDF" && m.uploads[0].fileName === `${NUMBER}.pdf`, "cd-pdf-same-window: the page printed to a PDF and stored by number");
  });

  await runCase("cd-pdf-new-window", { docHow: "new-window" }, "wallet", ({ out, err, m }) => {
    check(!err && out && out.policyNumber === NUMBER, `cd-pdf-new-window: issued (${err ? err.message : "ok"})`);
    check(S.posts === 1, `cd-pdf-new-window: exactly ONE submit (${S.posts})`);
    check(m.uploads.length === 1 && m.uploads[0].fileName === `${NUMBER}.pdf`, "cd-pdf-new-window: PDF stored by number");
  });

  await runCase("link", {}, "link", ({ out, err, m }) => {
    const want = `/GCWebPortal/gcDealerMisc/MakePayment.do?method=payment&prm=${PRM}`;
    check(!err && out && out.paymentLink && out.paymentLink.endsWith(want), `link: the MakePayment page is the result (${out && out.paymentLink}; ${err ? err.message : "ok"})`);
    check(m.links.length === 1 && m.links[0].endsWith(want), "link: saved as the policy's payment link");
    check(S.posts === 1 && S.modes[0] === "EP", `link: one submit with PAYMENT GATEWAY (EP) (${S.posts}, ${S.modes})`);
    check(m.claims.length === 0, "link: no CD note");
    check(m.stages.some((s) => s.stage === "payment" && s.status === "completed" && s.extra.mode === "link"), "link: Payment step completed (link)");
  });

  await runCase("link-no-gateway", { options: [["CD", "CD"]] }, "link", ({ err }) => {
    check(err && err.code === "E306" && /no "PAYMENT GATEWAY" option/.test(err.message), `link-no-gateway: [E306] (${err && err.message})`);
    check(S.posts === 0, `link-no-gateway: nothing sent (${S.posts})`);
  });

  server.close();
  fs.rmSync(DOWNLOADS, { recursive: true, force: true });
  const failed = results.filter((r) => !r.ok);
  console.log(`\nRESULT: ${failed.length ? `${failed.length} FAILED` : "ALL PASS"} (${results.length} checks); pictures + logs in ${SHOTS}`);
  process.exit(failed.length ? 1 : 0);
})();
