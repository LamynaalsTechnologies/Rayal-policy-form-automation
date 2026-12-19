/**
 * Reliance Check (owner, 2026-12-11) - NOT a policy. The "Check" button on a client's Reliance card (backend
 * Controller/relianceCheckController.js) writes a `relianceCheckJob` row; this module claims it and, with THAT client's
 * own Reliance login, opens a fresh window, logs in to the Reliance portal, then hovers the Payment menu and opens
 * "CD Replenshiment" (openCdReplenishment), presses Search and reads every row of every page (lib/relianceCdPending.js).
 * Every policy in that list is still PENDING at Reliance; the rows are saved on the check (`pending`), and the backend
 * marks each of the client's Reliance policies finished / pending from them (shared/relianceFinished.js).
 * A client whose Reliance policy is being made right now is not checked until that run ends: both would use the same
 * Reliance login and the same CD list.
 *
 * Rules:
 *   - one check at a time on this server, and only when a browser window is free (server.js wires it);
 *   - the login is the client's OWN Reliance row (lib/credentialResolver.js, userId = clientId) - never a fallback
 *     account; no login = the check fails with a sentence, nothing opened;
 *   - the same login code as a policy run (sessionManager performLogin: captcha read, up to 5 tries, captcha errors
 *     retried) on a brand-new window (createRelianceJobBrowser) that is ALWAYS closed at the end;
 *   - every step is written on the row (step, message, steps[]) with a heartbeat, so the page shows where it is; any
 *     failure ends the row as `failed` with one sentence (`error`, `errorCode`) - the password is never written;
 *   - the whole check has a time limit (RELIANCE_CHECK_TIMEOUT_MS, default 10 min: a long list has many pages).
 * Names shared with RayalBrokers-backend/shared/relianceCheck.js - keep the two identical.
 */
const COLLECTION = "relianceCheckJob";
// "I am running": the poller writes { _id: WORKER_ID, at } here on every tick, so the backend refuses Check at once when
// no automation server is running (instead of the page waiting). Same names in backend shared/relianceCheck.js.
const WORKER_COLLECTION = "relianceCheckWorker";
const WORKER_ID = "reliance-check";
const STATUS = { PENDING: "pending", PROCESSING: "processing", DONE: "done", FAILED: "failed" };
const STEP_LABEL = {
  queued: "Waiting for the automation",
  credentials: "Finding the client's Reliance login",
  browser: "Opening the browser",
  login: "Logging in to Reliance",
  "logged-in": "Logged in to Reliance",
  "cd-page": "Opening CD Replenishment",
  "cd-opened": "CD Replenishment opened",
  "cd-search": "Reading the CD Replenishment list",
  "cd-read": "CD Replenishment list read",
};
const DEFAULT_LOGIN_URL = "https://smartzone.reliancegeneral.co.in/Login/IMDLogin";
const HEARTBEAT_MS = 15 * 1000;
const timeoutMs = (env = process.env) => {
  const n = parseInt(env.RELIANCE_CHECK_TIMEOUT_MS, 10);
  return Number.isFinite(n) && n >= 30000 ? n : 10 * 60 * 1000;
};

/** A failure that carries its code and the sentence the page shows. */
class CheckError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "CheckError";
    this.code = code;
  }
}

/** One short sentence for anything that went wrong (never a stack, never a password). */
function sentenceOf(err) {
  if (err instanceof CheckError) return { code: err.code, message: err.message };
  const raw = String((err && err.message) || err || "").replace(/\s+/g, " ").trim();
  if (/chrome|session not created|cannot find|chromedriver|DevToolsActivePort/i.test(raw)) {
    return { code: "BROWSER_FAILED", message: `The browser could not be opened on the automation server (${raw.slice(0, 160)})` };
  }
  if (/ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_TIMED_OUT|net::/i.test(raw)) {
    return { code: "PORTAL_UNREACHABLE", message: "The Reliance portal could not be reached from the automation server. Please try again later" };
  }
  return { code: "FAILED", message: `The Reliance check stopped: ${raw.slice(0, 200) || "unknown error"}` };
}

/** Rejects with CheckError(TIMEOUT) when `promise` takes longer than `ms`. */
function withTimeout(promise, ms, what) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new CheckError("TIMEOUT", `The Reliance check took too long (${what}). Please try again`)), ms);
    }),
  ]);
}

// The portal's Payment menu (hover shows #divSubPay) and its "CD Replenshiment" link (the portal's own spelling).
const PAYMENT_MENU_CSS = "div#divMainPay, div.MainMenu.payment, div[data-hovertarget='#divSubPay']";
const CD_LINK_RE_SRC = "CD\\s*Replen"; // "CD Replenshiment" / "CD Replenishment"
const CD_PAGE_PATH = "/Payment/Payments";
const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Poll fn() until it returns something truthy, or null after waitMs. */
async function waitFor(fn, { waitMs, everyMs = 500, sleep = realSleep }) {
  const end = Date.now() + waitMs;
  for (;;) {
    const v = await Promise.resolve()
      .then(fn)
      .catch(() => null);
    if (v) return v;
    if (Date.now() >= end) return null;
    await sleep(everyMs);
  }
}

/**
 * After the login: hover the Payment menu and open "CD Replenshiment". Throws CheckError with a sentence when the
 * menu, the link or the page does not come.
 * @returns {Promise<string>} the CD Replenishment page address
 */
async function openCdReplenishment(driver, { log = () => {}, waitMs = 20000, sleep = realSleep } = {}) {
  // 1. the Payment menu (the page after login can take a moment)
  const menuThere = await waitFor(
    () => driver.executeScript("return !!document.querySelector(arguments[0]);", PAYMENT_MENU_CSS),
    { waitMs, sleep }
  );
  if (!menuThere) {
    throw new CheckError(
      "PAYMENT_MENU_NOT_FOUND",
      "Logged in, but the Payment menu did not appear on the Reliance portal. Please press Check again"
    );
  }

  // 2. hover it: a real mouse move, plus the mouseover the menu script listens to (its sub-menu is #divSubPay)
  log("Hovering the Payment menu");
  try {
    const { By } = require("selenium-webdriver");
    const menu = await driver.findElement(By.css(PAYMENT_MENU_CSS));
    await driver.executeScript("arguments[0].scrollIntoView({block: 'center'});", menu).catch(() => {});
    await driver.actions().move({ origin: menu }).perform();
  } catch (e) {
    log(`mouse hover did not work (${e.message}); using the page's mouseover`);
  }
  const findLink = () =>
    driver.executeScript(
      `var menu = document.querySelector(arguments[0]);
       if (menu) {
         ['mouseenter', 'mouseover'].forEach(function (t) { menu.dispatchEvent(new MouseEvent(t, { view: window, bubbles: true, cancelable: true })); });
         var sub = document.querySelector(menu.getAttribute('data-hovertarget') || '#divSubPay');
         if (sub && getComputedStyle(sub).display === 'none') { sub.style.display = 'block'; sub.style.visibility = 'visible'; }
       }
       var re = new RegExp(arguments[1], 'i');
       var links = Array.prototype.slice.call(document.querySelectorAll('#divSubPay a, a'));
       for (var i = 0; i < links.length; i++) {
         var text = (links[i].textContent || '').replace(/\\s+/g, ' ').trim();
         if (re.test(text)) return { href: links[i].href || '', text: text };
       }
       return null;`,
      PAYMENT_MENU_CSS,
      CD_LINK_RE_SRC
    );
  const link = await waitFor(findLink, { waitMs: Math.min(waitMs, 10000), sleep });
  if (!link) {
    throw new CheckError(
      "CD_LINK_NOT_FOUND",
      "Logged in, but \"CD Replenshiment\" was not found under the Payment menu on the Reliance portal"
    );
  }

  // 3. click it (the real link); if the click is blocked, open its address
  log(`Clicking "${link.text}"`);
  let clicked = false;
  try {
    const { By } = require("selenium-webdriver");
    const el = await driver.findElement(By.xpath("//a[contains(normalize-space(.), 'CD Replen')]"));
    await el.click();
    clicked = true;
  } catch (e) {
    log(`click did not work (${e.message}); opening the link's address`);
  }
  if (!clicked) {
    if (!link.href) throw new CheckError("CD_LINK_NOT_FOUND", "Logged in, but the \"CD Replenshiment\" link has no address");
    await driver.get(link.href);
  }

  // 4. the page is open
  const url = await waitFor(
    async () => {
      const ready = await driver.executeScript("return document.readyState === 'complete' ? location.href : '';");
      return ready && String(ready).includes(CD_PAGE_PATH) ? String(ready) : null;
    },
    { waitMs, sleep }
  );
  if (!url) {
    throw new CheckError("CD_PAGE_NOT_OPENED", "Logged in, but the CD Replenshiment page did not open on the Reliance portal. Please press Check again");
  }
  return url;
}

/* ------------------------------ clean-up ------------------------------ */
// Everything a check makes is its own and is removed when it ends (owner: "create agura cache and session yelam proper ahh
// remove aganum, vera yethaiyum disturb panama"):
//   - the Reliance session: logged out on the portal before the window closes (so it never stands in the way of the
//     client's next policy login);
//   - the window: always closed (KEEP_BROWSER_OPEN_ON_ERROR does not apply to a check);
//   - its profile folder (cache, cookies) cloned_profiles/reliance_job_check_<id>_… and its download folder
//     reliance_pdf/job_check_<id>: removed, retried while Windows still holds a file;
//   - a check cut off by a server stop: its folders are removed at the next start (sweepOldCheckDirs).
// Only names with "check_" in them are ever touched: a policy job's folders, the master session and other windows never.
const fs = require("fs");
const pathLib = require("path");
const CHECK_PROFILE_PREFIX = "reliance_job_check_";
const CHECK_DOWNLOAD_PREFIX = "job_check_";
const isCheckDir = (dir) => {
  const name = pathLib.basename(String(dir || ""));
  return name.startsWith(CHECK_PROFILE_PREFIX) || name.startsWith(CHECK_DOWNLOAD_PREFIX);
};

/** Log out of the Reliance portal (best effort, a few seconds, never throws). */
async function logoutPortal(driver, { log = () => {}, waitMs = 8000, sleep = realSleep } = {}) {
  try {
    const clicked = await driver.executeScript(
      `var el = document.querySelector('#divLogout a, a#divLogout, #divLogout, a[href*="Logout" i], a[href*="LogOff" i]');
       if (!el) return false;
       el.click();
       return true;`
    );
    if (!clicked) {
      log("logout: no Logout link on the page");
      return false;
    }
    const out = await waitFor(
      async () => {
        const url = String((await driver.executeScript("return location.href;")) || "");
        const still = await driver.executeScript("return !!document.getElementById('divLogout');");
        return /\/(Login|Logout)\b/i.test(url) || !still;
      },
      { waitMs, sleep }
    );
    log(out ? "Logged out of Reliance" : "logout: the portal did not confirm in time (the window is closed anyway)");
    return !!out;
  } catch (e) {
    log(`logout: ${e.message}`);
    return false;
  }
}

/** Remove the check's own folders (retried: Chrome can hold a file for a moment after it quits). Never throws. */
async function removeCheckDirs(dirs, { log = () => {}, tries = 5, sleep = realSleep, fsx = fs } = {}) {
  let left = 0;
  for (const dir of dirs) {
    if (!dir || !isCheckDir(dir)) continue; // never anything but a check's own folder
    for (let i = 0; i < tries && fsx.existsSync(dir); i++) {
      try {
        fsx.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
      } catch (e) {
        if (i === tries - 1) log(`could not remove ${dir}: ${e.message}`);
        await sleep(1000);
      }
    }
    if (fsx.existsSync(dir)) left++;
  }
  return left;
}

/**
 * Folders of checks cut off by a server stop: check_ folders older than olderThanMs that no live check holds.
 * @returns {Promise<number>} how many were removed
 */
async function sweepOldCheckDirs({ bases = [], olderThanMs = 30 * 60 * 1000, isHeld = () => false, log = () => {}, fsx = fs, now = Date.now } = {}) {
  let removed = 0;
  for (const base of bases) {
    let names = [];
    try {
      names = fsx.readdirSync(base);
    } catch (e) {
      continue; // no such folder yet
    }
    for (const name of names) {
      const dir = pathLib.join(base, name);
      if (!isCheckDir(dir) || isHeld(dir)) continue;
      try {
        if (now() - fsx.statSync(dir).mtimeMs < olderThanMs) continue;
        fsx.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
        removed++;
      } catch (e) {
        log(`could not remove old check folder ${dir}: ${e.message}`);
      }
    }
  }
  if (removed) log(`removed ${removed} folder(s) left by checks that were cut off`);
  return removed;
}

/** Log out, close the window (always), then make sure its folders are gone. */
async function closeCheckBrowser(jobBrowser, deps, { loggedIn, hadError, log }) {
  if (loggedIn) await (deps.logoutPortal || logoutPortal)(jobBrowser.driver, { log });
  await Promise.resolve(deps.cleanupJobBrowser(jobBrowser, { hadError, forceClose: true })).catch((e) => log(`browser cleanup: ${e.message}`));
  const p = jobBrowser.profileInfo || {};
  const left = await (deps.removeCheckDirs || removeCheckDirs)([p.userDataDir, p.downloadDir], { log });
  if (left) log(`⚠️ ${left} folder(s) could not be removed now; the next start removes them`);
}

/**
 * Claim the oldest pending check (atomically: two servers never take the same one).
 * @returns {Promise<Object|null>} the job as claimed, or null
 */
async function claimNext(collection, { workerId = "", now = () => new Date(), busyClientIds = [] } = {}) {
  const at = now();
  const busy = busyClientIds.map(String).filter(Boolean);
  const res = await collection.findOneAndUpdate(
    { status: STATUS.PENDING, ...(busy.length ? { clientId: { $nin: busy } } : {}) },
    {
      $set: { status: STATUS.PROCESSING, step: "credentials", message: STEP_LABEL.credentials, workerId, startedAt: at, heartbeatAt: at, updatedAt: at },
      $push: { steps: { step: "credentials", message: STEP_LABEL.credentials, at } },
    },
    { sort: { createdAt: 1 }, returnDocument: "after" }
  );
  return res && res.value !== undefined ? res.value : res;
}

/**
 * Run one claimed check to its end. Never throws: the row always ends `done` or `failed`.
 *
 * @param {Object} job  the claimed row
 * @param {Object} deps { collection, resolvePortalCredentials, createRelianceJobBrowser, cleanupJobBrowser, performLogin,
 *                        log?, now?, env?, heartbeatMs? }
 * @returns {Promise<{ status: "done"|"failed", code?: string, message: string }>}
 */
async function runCheck(job, deps) {
  const { collection } = deps;
  const log = deps.log || ((line) => console.log(`[Reliance Check ${job._id}] ${line}`));
  const now = deps.now || (() => new Date());
  const id = job._id;
  const clientId = String(job.clientId || "");
  let jobBrowser = null;
  let failed = false;
  let loggedIn = false;

  const write = (set, push) =>
    collection
      .updateOne({ _id: id, status: STATUS.PROCESSING }, { $set: { ...set, heartbeatAt: now(), updatedAt: now() }, ...(push ? { $push: { steps: push } } : {}) })
      .catch((e) => log(`could not save the step: ${e.message}`));
  const step = async (name, message = STEP_LABEL[name]) => {
    log(`${STEP_LABEL[name] || name}${message && message !== STEP_LABEL[name] ? ` - ${message}` : ""}`);
    await write({ step: name, message }, { step: name, message, at: now() });
  };
  const beat = setInterval(() => void write({}), deps.heartbeatMs || HEARTBEAT_MS);

  const work = async () => {
    // 1. the client's own Reliance login
    if (!/^[a-f\d]{24}$/i.test(clientId)) throw new CheckError("NO_CLIENT", "This check has no client. Please press Check again from the client's wallet");
    const resolved = await deps.resolvePortalCredentials({ provider: "reliance", userId: clientId, clientId, log: (l) => log(l) });
    const creds = resolved && resolved.creds;
    if (!creds || !String(creds.username || "").trim() || !String(creds.password || "").trim()) {
      throw new CheckError(
        "NO_RELIANCE_LOGIN",
        "This client has no Reliance login. Add it on Edit Client (Online Policy Credentials), then press Check again"
      );
    }
    const username = String(creds.username).trim();
    await write({ credentialUsername: username });

    // 2. a brand-new window
    await step("browser");
    jobBrowser = await deps.createRelianceJobBrowser(`check_${id}`);

    // 3. the login - the same code as a policy run (captcha read and retried)
    await step("login", `Logging in to Reliance as ${username}`);
    const ok = await deps.performLogin(jobBrowser.driver, {
      username,
      password: String(creds.password),
      loginUrl: String(creds.loginUrl || "").trim() || DEFAULT_LOGIN_URL,
      captchaTag: `check_${id}`,
    });
    if (!ok) {
      throw new CheckError(
        "LOGIN_REJECTED",
        `Reliance did not accept the login for ${username} (5 tries). Check the Reliance username and password on Edit Client, then press Check again`
      );
    }
    loggedIn = true;
    await step("logged-in", `Logged in to Reliance as ${username}`);

    // 4. Payment menu > CD Replenshiment
    await step("cd-page");
    await (deps.openCdReplenishment || openCdReplenishment)(jobBrowser.driver, { log });
    await step("cd-opened", "CD Replenishment opened");

    // 5. Search, then every row of every page (read only: no tick, no payment)
    await step("cd-search");
    const readCd = deps.readCdPendingPolicies || require("./relianceCdPending").readCdPendingPolicies;
    const list = await readCd(jobBrowser.driver, { log });
    return { username, list };
  };

  const working = work();
  working.catch(() => {}); // its failure is read through withTimeout below
  try {
    const { username, list } = await withTimeout(working, timeoutMs(deps.env), "reading the CD Replenishment list");
    const n = list.pending.length;
    const message = `${n} polic${n === 1 ? "y" : "ies"} pending at Reliance (CD Replenishment, logged in as ${username})`;
    await step("cd-read", message);
    await collection.updateOne(
      { _id: id, status: STATUS.PROCESSING },
      {
        $set: { status: STATUS.DONE, message, pending: list.pending, pendingTotal: list.total, pagesRead: list.pages, finishedAt: now(), updatedAt: now() },
        $unset: { openKey: "" },
      }
    );
    log(`✅ ${message}`);
    return { status: STATUS.DONE, message, pending: list.pending };
  } catch (err) {
    failed = true;
    const { code, message } = sentenceOf(err);
    log(`❌ ${code}: ${message}`);
    await collection
      .updateOne(
        { _id: id, status: STATUS.PROCESSING },
        { $set: { status: STATUS.FAILED, error: message, errorCode: code, message, finishedAt: now(), updatedAt: now() }, $unset: { openKey: "" } }
      )
      .catch((e) => log(`could not save the failure: ${e.message}`));
    return { status: STATUS.FAILED, code, message };
  } finally {
    clearInterval(beat);
    if (jobBrowser) {
      await closeCheckBrowser(jobBrowser, deps, { loggedIn, hadError: failed, log });
    } else {
      // timed out while the window was still opening: close it as soon as it exists
      working
        .catch(() => {})
        .then(() => jobBrowser && closeCheckBrowser(jobBrowser, deps, { loggedIn, hadError: true, log }))
        .catch((e) => log(`browser cleanup: ${e.message}`));
    }
  }
}

/**
 * The poller server.js starts: every `intervalMs`, while fewer than `max` checks run here, claim one and run it.
 * Owner (2026-12-19): the Check windows are NOT counted against the policy windows (no policy limit stops a check, a check never
 * takes a policy's window) - they have their own count, at most RELIANCE_CHECK_MAX (default 2) at a time. `canStart()` stays as an
 * optional extra gate; `onStart` / `onEnd` are only notifications.
 */
const maxCheckWindows = (env = process.env) => {
  const n = parseInt(env.RELIANCE_CHECK_MAX, 10);
  return Number.isFinite(n) && n >= 1 ? n : 2;
};

function startRelianceCheckPoller(deps, { intervalMs = 10000, canStart = () => true, onStart = () => {}, onEnd = () => {}, workerId = "", max = maxCheckWindows() } = {}) {
  let running = 0;
  const alive = async () => {
    const workers = typeof deps.workerCollection === "function" ? deps.workerCollection() : deps.workerCollection;
    if (!workers) return;
    await workers
      .updateOne({ _id: WORKER_ID }, { $set: { at: new Date(), workerId, busy: running > 0, running } }, { upsert: true })
      .catch((e) => console.error("[Reliance Check] could not save the heartbeat:", e && e.message));
  };
  const tick = async () => {
    await alive(); // even while busy: a check waiting for a free window is not an "automation is off" case
    if (running >= max || !canStart()) return;
    try {
      const collection = typeof deps.collection === "function" ? deps.collection() : deps.collection;
      if (!collection) return;
      // a client whose Reliance policy run is going on now waits (same login, same CD list)
      const busyClientIds = deps.busyClientIds ? await Promise.resolve(deps.busyClientIds()).catch(() => []) : [];
      const job = await claimNext(collection, { workerId, busyClientIds });
      if (!job) return;
      running++;
      onStart(job);
      // not awaited: the next tick may start the second window while this one works
      runCheck(job, { ...deps, collection })
        .catch((e) => console.error("[Reliance Check] run failed:", e && e.message))
        .finally(() => {
          running--;
          onEnd(job);
        });
    } catch (e) {
      console.error("[Reliance Check] poll failed:", e && e.message);
    }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  if (timer.unref) timer.unref();
  // folders of checks cut off by a server stop: at start, then hourly (only check_ folders no live check holds)
  const sweep = () =>
    deps.sweepDirs && Promise.resolve(deps.sweepDirs()).catch((e) => console.error("[Reliance Check] folder sweep:", e && e.message));
  sweep();
  const sweepTimer = setInterval(sweep, 60 * 60 * 1000);
  if (sweepTimer.unref) sweepTimer.unref();
  setTimeout(() => void tick(), 0); // say "running" at once, not after the first interval
  return {
    tick,
    stop: () => {
      clearInterval(timer);
      clearInterval(sweepTimer);
    },
  };
}

module.exports = {
  COLLECTION,
  WORKER_COLLECTION,
  WORKER_ID,
  STATUS,
  STEP_LABEL,
  CheckError,
  sentenceOf,
  withTimeout,
  claimNext,
  openCdReplenishment,
  logoutPortal,
  removeCheckDirs,
  sweepOldCheckDirs,
  isCheckDir,
  runCheck, startRelianceCheckPoller, maxCheckWindows };
