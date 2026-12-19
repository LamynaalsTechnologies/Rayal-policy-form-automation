// Reliance Check (owner, 2026-12-11): lib/relianceCheckJob.js with a fake collection, fake login and fake browser.
const test = require("node:test");
const assert = require("node:assert");
const rc = require("../lib/relianceCheckJob");

const CLIENT = "65a343220a6016a8f93424e7";

/** A tiny in-memory stand-in for the relianceCheckJob collection (only what the module uses). */
function fakeCollection(rows) {
  const match = (row, f) =>
    Object.entries(f).every(([k, v]) => (v && typeof v === "object" && "$in" in v ? v.$in.includes(row[k]) : row[k] === v));
  const apply = (row, u) => {
    Object.assign(row, u.$set || {});
    for (const k of Object.keys(u.$unset || {})) delete row[k];
    for (const [k, v] of Object.entries(u.$push || {})) (row[k] = row[k] || []).push(v);
  };
  return {
    rows,
    async findOneAndUpdate(f, u) {
      const row = rows.filter((r) => match(r, f)).sort((a, b) => a.createdAt - b.createdAt)[0];
      if (!row) return { value: null };
      apply(row, u);
      return { value: { ...row } };
    },
    async updateOne(f, u) {
      const row = rows.find((r) => match(r, f));
      if (row) apply(row, u);
      return { matchedCount: row ? 1 : 0 };
    },
  };
}

const pending = (extra = {}) => ({ _id: "j1", clientId: CLIENT, status: "pending", step: "queued", createdAt: new Date(1), openKey: CLIENT, steps: [], ...extra });

function deps(over = {}) {
  const calls = { cleaned: 0, login: null, browsers: 0 };
  return {
    calls,
    log: () => {},
    heartbeatMs: 60000,
    resolvePortalCredentials: async ({ provider, userId, clientId }) => {
      assert.equal(provider, "reliance");
      assert.equal(userId, CLIENT); // the client's OWN login
      assert.equal(clientId, CLIENT);
      return { creds: { username: "rfcagaram", password: "secret", loginUrl: "" }, source: "client" };
    },
    createRelianceJobBrowser: async (tag) => {
      calls.browsers++;
      return { driver: { tag }, jobId: tag };
    },
    performLogin: async (driver, o) => {
      calls.login = o;
      return true;
    },
    cleanupJobBrowser: async () => {
      calls.cleaned++;
    },
    readCdPendingPolicies: async () => ({ pending: [{ proposalNo: "R100", policyNumber: "" }], total: 1, pages: 1 }),
    openCdReplenishment: async (driver) => {
      calls.cd = driver;
      return "https://smartzone.reliancegeneral.co.in/Payment/Payments?pageName=x";
    },
    ...over,
  };
}

const runOne = async (d, extraRow) => {
  const col = fakeCollection([pending(extraRow)]);
  const job = await rc.claimNext(col, { workerId: "w1" });
  const out = await rc.runCheck(job, { ...d, collection: col });
  return { out, row: col.rows[0] };
};

test("claim: the oldest pending check becomes processing, once", async () => {
  const col = fakeCollection([pending({ _id: "b", createdAt: new Date(5) }), pending({ _id: "a", createdAt: new Date(2) })]);
  const first = await rc.claimNext(col, { workerId: "w1" });
  assert.equal(first._id, "a");
  assert.equal(first.status, "processing");
  assert.equal(first.workerId, "w1");
  const second = await rc.claimNext(col, { workerId: "w1" });
  assert.equal(second._id, "b");
  assert.equal(await rc.claimNext(col, {}), null);
});

test("success: the client's login, the default portal address, logged in, done, the window closed, the lock freed", async () => {
  const d = deps();
  const { out, row } = await runOne(d);
  assert.equal(out.status, "done");
  assert.equal(row.status, "done");
  assert.equal(row.step, "cd-read");
  assert.equal(row.message, "1 policy pending at Reliance (CD Replenishment, logged in as rfcagaram)");
  assert.deepEqual(row.pending, [{ proposalNo: "R100", policyNumber: "" }]);
  assert.equal(row.pendingTotal, 1);
  assert.equal(row.credentialUsername, "rfcagaram");
  assert.equal(row.openKey, undefined);
  assert.ok(row.finishedAt);
  assert.deepEqual(row.steps.map((s) => s.step), ["credentials", "browser", "login", "logged-in", "cd-page", "cd-opened", "cd-search", "cd-read"]);
  assert.equal(d.calls.login.loginUrl, "https://smartzone.reliancegeneral.co.in/Login/IMDLogin");
  assert.equal(d.calls.login.captchaTag, "check_j1");
  assert.equal(d.calls.cleaned, 1);
  assert.equal(d.calls.cd.tag, "check_j1"); // CD Replenishment opened in the same logged-in window
  assert.ok(!JSON.stringify(row).includes("secret"), "the password is never written");
});

test("no Reliance login on the client: failed with a sentence, no window opened", async () => {
  const d = deps({ resolvePortalCredentials: async () => null });
  const { out, row } = await runOne(d);
  assert.equal(out.status, "failed");
  assert.equal(row.errorCode, "NO_RELIANCE_LOGIN");
  assert.match(row.error, /no Reliance login/);
  assert.equal(d.calls.browsers, 0);
  assert.equal(row.openKey, undefined);
});

test("Reliance refuses the login: LOGIN_REJECTED naming the username, the window still closed", async () => {
  const d = deps({ performLogin: async () => false });
  const { row } = await runOne(d);
  assert.equal(row.status, "failed");
  assert.equal(row.errorCode, "LOGIN_REJECTED");
  assert.match(row.error, /rfcagaram/);
  assert.equal(d.calls.cleaned, 1);
});

test("the browser cannot open: BROWSER_FAILED, nothing to close", async () => {
  const d = deps({
    createRelianceJobBrowser: async () => {
      throw new Error("session not created: Chrome instance exited");
    },
  });
  const { row } = await runOne(d);
  assert.equal(row.errorCode, "BROWSER_FAILED");
  assert.equal(d.calls.cleaned, 0);
});

test("the login throws (portal down): a sentence, never a stack", async () => {
  const d = deps({
    performLogin: async () => {
      throw new Error("unknown error: net::ERR_NAME_NOT_RESOLVED\n    at Object.throwDecodedError (x.js:1:1)");
    },
  });
  const { row } = await runOne(d);
  assert.equal(row.errorCode, "PORTAL_UNREACHABLE");
  assert.ok(!/\bat Object\b/.test(row.error));
  assert.equal(d.calls.cleaned, 1);
});

test("the time limit: TIMEOUT, and a window that opens late is still closed", async () => {
  let openLate;
  const d = deps({
    env: { RELIANCE_CHECK_TIMEOUT_MS: "30000" },
    createRelianceJobBrowser: () => new Promise((resolve) => (openLate = () => resolve({ driver: {}, jobId: "x" }))),
  });
  const col = fakeCollection([pending()]);
  const job = await rc.claimNext(col, {});
  const realSetTimeout = global.setTimeout;
  global.setTimeout = (fn, ms, ...a) => realSetTimeout(fn, ms >= 30000 ? 5 : ms, ...a); // make the 30 s limit instant
  try {
    const out = await rc.runCheck(job, { ...d, collection: col });
    assert.equal(out.code, "TIMEOUT");
    assert.equal(col.rows[0].status, "failed");
    openLate();
    await new Promise((r) => realSetTimeout(r, 20));
    assert.equal(d.calls.cleaned, 1, "the late window is closed");
  } finally {
    global.setTimeout = realSetTimeout;
  }
});

test("a step written after the check already ended changes nothing", async () => {
  const col = fakeCollection([pending({ status: "failed" })]);
  const out = await rc.runCheck({ _id: "j1", clientId: CLIENT }, { ...deps(), collection: col });
  assert.equal(out.status, "done"); // the run itself finished...
  assert.equal(col.rows[0].status, "failed"); // ...but a closed row is never reopened
});

test("heartbeat: the poller says it is running at once and on every tick, even while it cannot start a check", async () => {
  const beats = [];
  const workers = { updateOne: async (q, u, o) => beats.push({ q, at: u.$set.at, upsert: o.upsert }) };
  const jobs = { findOneAndUpdate: async () => null };
  const p = rc.startRelianceCheckPoller({ collection: jobs, workerCollection: workers }, { intervalMs: 60000, canStart: () => false });
  await new Promise((r) => setTimeout(r, 20));
  await p.tick();
  p.stop();
  assert.ok(beats.length >= 2);
  assert.deepStrictEqual(beats[0].q, { _id: rc.WORKER_ID });
  assert.strictEqual(beats[0].upsert, true);
  assert.strictEqual(rc.WORKER_COLLECTION, "relianceCheckWorker");
});

test("CD Replenishment not found after login: failed with that sentence, the window still closed", async () => {
  const d = deps({
    openCdReplenishment: async () => {
      throw new rc.CheckError("CD_LINK_NOT_FOUND", "Logged in, but \"CD Replenshiment\" was not found under the Payment menu on the Reliance portal");
    },
  });
  const { out, row } = await runOne(d);
  assert.equal(out.status, "failed");
  assert.equal(row.errorCode, "CD_LINK_NOT_FOUND");
  assert.match(row.error, /CD Replenshiment/);
  assert.equal(row.openKey, undefined);
  assert.equal(d.calls.cleaned, 1);
});

/** A fake Selenium driver for openCdReplenishment: the menu, the hover, the link, the page. */
function fakePortal({ menu = true, link = true, clickWorks = true, pageOpens = true } = {}) {
  const seen = { hovered: false, clicked: false, got: null, url: "https://smartzone.reliancegeneral.co.in/Home" };
  return {
    seen,
    async executeScript(src) {
      if (src.includes("!!document.querySelector")) return menu;
      if (src.includes("scrollIntoView")) return null;
      if (src.includes("new RegExp")) return link ? { href: "https://smartzone.reliancegeneral.co.in/Payment/Payments?pageName=n2L", text: "CD Replenshiment" } : null;
      if (src.includes("readyState")) return seen.url;
      throw new Error("unexpected script");
    },
    async findElement() {
      return {
        click: async () => {
          if (!clickWorks) throw new Error("element click intercepted");
          seen.clicked = true;
          if (pageOpens) seen.url = "https://smartzone.reliancegeneral.co.in/Payment/Payments?pageName=n2L";
        },
      };
    },
    actions: () => ({ move: () => ({ perform: async () => { seen.hovered = true; } }) }),
    async get(u) {
      seen.got = u;
      if (pageOpens) seen.url = u;
    },
  };
}
const fast = { waitMs: 30, sleep: () => new Promise((r) => setTimeout(r, 5)) };

test("openCdReplenishment: hovers Payment, clicks CD Replenshiment, waits for the payment page", async () => {
  const drv = fakePortal();
  const url = await rc.openCdReplenishment(drv, fast);
  assert.ok(drv.seen.hovered);
  assert.ok(drv.seen.clicked);
  assert.match(url, /\/Payment\/Payments/);
});

test("openCdReplenishment: a blocked click opens the link address instead", async () => {
  const drv = fakePortal({ clickWorks: false });
  await rc.openCdReplenishment(drv, fast);
  assert.match(drv.seen.got, /Payment\/Payments\?pageName=n2L/);
});

test("openCdReplenishment: no Payment menu / no link / page never opens - each its own code", async () => {
  await assert.rejects(rc.openCdReplenishment(fakePortal({ menu: false }), fast), (e) => e.code === "PAYMENT_MENU_NOT_FOUND");
  await assert.rejects(rc.openCdReplenishment(fakePortal({ link: false }), fast), (e) => e.code === "CD_LINK_NOT_FOUND");
  await assert.rejects(rc.openCdReplenishment(fakePortal({ pageOpens: false }), fast), (e) => e.code === "CD_PAGE_NOT_OPENED");
});

test("claim: a client whose Reliance policy run is going on waits; another client goes first", async () => {
  const col = fakeCollection([pending({ _id: "a", createdAt: new Date(1) }), pending({ _id: "b", clientId: "65a343220a6016a8f93424e8", createdAt: new Date(2) })]);
  col.findOneAndUpdate = (orig => async (f, u) => {
    const busy = f.clientId && f.clientId.$nin;
    const rows = col.rows.filter((r) => r.status === f.status && !(busy && busy.includes(r.clientId))).sort((x, y) => x.createdAt - y.createdAt);
    if (!rows.length) return { value: null };
    Object.assign(rows[0], u.$set);
    return { value: { ...rows[0] } };
  })(col.findOneAndUpdate);
  const got = await rc.claimNext(col, { busyClientIds: [CLIENT] });
  assert.equal(got._id, "b");
});

test("the CD list cannot be read completely: failed, nothing kept, the window closed", async () => {
  const d = deps({
    readCdPendingPolicies: async () => {
      throw new rc.CheckError("CD_READ_INCOMPLETE", "Read 18 of the 23 policies in the CD Replenishment list. Nothing was marked; please press Check again");
    },
  });
  const { out, row } = await runOne(d);
  assert.equal(out.status, "failed");
  assert.equal(row.errorCode, "CD_READ_INCOMPLETE");
  assert.equal(row.pending, undefined);
  assert.equal(d.calls.cleaned, 1);
});

// ---- clean-up: the session, the window, the folders (only the check's own) ----
const fsReal = require("fs");
const os = require("os");
const pathT = require("path");

test("clean-up: logged in = logged out first, the window always closed (forceClose), its folders removed", async () => {
  const order = [];
  const d = deps({
    logoutPortal: async () => order.push("logout"),
    cleanupJobBrowser: async (b, o) => order.push(`close:${o.forceClose}`),
    removeCheckDirs: async (dirs) => {
      order.push(`dirs:${dirs.length}`);
      return 0;
    },
    createRelianceJobBrowser: async (tag) => ({ driver: { tag }, jobId: tag, profileInfo: { userDataDir: "/x/reliance_job_check_j1_1", downloadDir: "/x/job_check_j1" } }),
  });
  await runOne(d);
  assert.deepEqual(order, ["logout", "close:true", "dirs:2"]);
});

test("clean-up: login refused = no logout, still closed and removed", async () => {
  const order = [];
  const d = deps({
    performLogin: async () => false,
    logoutPortal: async () => order.push("logout"),
    cleanupJobBrowser: async () => order.push("close"),
    removeCheckDirs: async () => order.push("dirs") && 0,
  });
  await runOne(d);
  assert.deepEqual(order, ["close", "dirs"]);
});

test("removeCheckDirs / sweepOldCheckDirs touch only check_ folders, old and not in use", async () => {
  const base = fsReal.mkdtempSync(pathT.join(os.tmpdir(), "rcheck-"));
  const mk = (name) => {
    const dir = pathT.join(base, name);
    fsReal.mkdirSync(pathT.join(dir, "Default"), { recursive: true });
    fsReal.writeFileSync(pathT.join(dir, "Default", "Cookies"), "x");
    return dir;
  };
  const policyJob = mk("reliance_job_OP123_1");
  const oldCheck = mk("reliance_job_check_a_1");
  const liveCheck = mk("reliance_job_check_b_1");
  const newCheck = mk("job_check_c");
  // removeCheckDirs refuses anything that is not a check folder
  assert.equal(await rc.removeCheckDirs([policyJob], { sleep: async () => {} }), 0);
  assert.ok(fsReal.existsSync(policyJob));
  const later = Date.now() + 60 * 60 * 1000;
  const n = await rc.sweepOldCheckDirs({ bases: [base], isHeld: (d) => d === liveCheck, now: () => later });
  assert.equal(n, 2); // oldCheck + newCheck (an hour "later"), not the live one, never the policy job
  assert.ok(!fsReal.existsSync(oldCheck));
  assert.ok(!fsReal.existsSync(newCheck));
  assert.ok(fsReal.existsSync(liveCheck));
  assert.ok(fsReal.existsSync(policyJob));
  assert.equal(await rc.sweepOldCheckDirs({ bases: [base] }), 0, "fresh folders are left alone");
  assert.equal(await rc.removeCheckDirs([liveCheck], { sleep: async () => {} }), 0);
  assert.ok(!fsReal.existsSync(liveCheck));
  fsReal.rmSync(base, { recursive: true, force: true });
});

test("logoutPortal: clicks Logout and waits for the login page; never throws", async () => {
  let url = "https://smartzone.reliancegeneral.co.in/Home";
  const drv = {
    async executeScript(src) {
      if (src.includes("el.click()")) {
        url = "https://smartzone.reliancegeneral.co.in/Login/IMDLogin";
        return true;
      }
      if (src.includes("location.href")) return url;
      return false;
    },
  };
  assert.equal(await rc.logoutPortal(drv, { sleep: async () => {} }), true);
  assert.equal(await rc.logoutPortal({ executeScript: async () => { throw new Error("window gone"); } }), false);
});

test("Check windows have their own count: two run side by side, a third waits, the policy limit is not asked", async () => {
  let claimed = 0;
  let release;
  const gate = new Promise((r) => (release = r));
  const jobs = {
    findOneAndUpdate: async () => ({ _id: `c${++claimed}`, clientId: "65a343220a6016a8f93424e7" }),
    updateOne: async () => ({}),
  };
  const workers = { updateOne: async () => {} };
  const started = [];
  let policyAsked = 0;
  const p = rc.startRelianceCheckPoller(
    {
      collection: jobs,
      workerCollection: workers,
      // a check that stays open until released
      resolvePortalCredentials: async () => {
        await gate;
        throw new Error("no login");
      },
    },
    { intervalMs: 60000, max: 2, canStart: () => (policyAsked++, true), onStart: (j) => started.push(j._id) }
  );
  await new Promise((r) => setTimeout(r, 30));
  await p.tick();
  await p.tick();
  await p.tick();
  assert.equal(started.length, 2, "only two windows at a time");
  release();
  await new Promise((r) => setTimeout(r, 50));
  await p.tick();
  assert.ok(started.length >= 3, "a window freed -> the next check starts");
  p.stop();
  assert.equal(rc.maxCheckWindows({}), 2);
  assert.equal(rc.maxCheckWindows({ RELIANCE_CHECK_MAX: "3" }), 3);
});
