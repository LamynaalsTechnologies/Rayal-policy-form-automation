/**
 * Portal Check (owner, 2026-12-19) - NOT a policy. The "Check" button of the Vehicle Model page (Add dialog, after a company
 * is chosen) writes a `portalCheckJob` row (backend Controller/portalCheckController.js); this module claims it and, with THAT
 * client's own login for the company, opens a fresh window and logs in to the insurer's portal: Reliance, KSHEMA or National.
 *
 * FIRST STEP ONLY (the owner: "login panitu wait panatum, naa one by one next process soluren"): after the login the window
 * stays open and the check is `ready` - "logged in, waiting for the next step". It stays so until the page closes it, nobody
 * has used it for PORTAL_CHECK_IDLE_MS (default 5 minutes), or the server stops. The next steps (searching a Make at the
 * portal and reading its dropdowns) are added where `waitForClose` waits - one place, see `onCommand`.
 *
 * Rules:
 *   - the login is the client's OWN row for that company (lib/credentialResolver.js, userId = clientId) - never a fallback
 *     account; no login = the check fails with a sentence, nothing opened;
 *   - Reliance: the same login code as a policy run on a brand-new window (the Reliance check's own: lib/relianceCheckJob.js);
 *     KSHEMA and National: each company's own form flow, stopped right after its login through `data.afterLogin`
 *     (fullPolicycompany/kshemaForm.js, fullPolicycompany/national.js) - so the login is the one every policy run uses;
 *   - the window is ALWAYS closed at the end and its folders removed; Reliance is logged out first;
 *   - a client whose policy run is going on now is not checked until it ends (the same login);
 *   - at most PORTAL_CHECK_MAX windows at a time (default 2), not counted against the policy windows.
 * Names shared with RayalBrokers-backend/shared/portalCheck.js - keep the two identical.
 */
const COLLECTION = "portalCheckJob";
const WORKER_COLLECTION = "portalCheckWorker";
const WORKER_ID = "portal-check";
const STATUS = { PENDING: "pending", PROCESSING: "processing", READY: "ready", DONE: "done", FAILED: "failed" };
const PROVIDERS = { reliance: "Reliance", kshema: "KSHEMA", national: "National" };
const STEP_LABEL = {
  queued: "Waiting for the automation",
  credentials: "Finding the client's login",
  browser: "Opening the browser",
  login: "Logging in",
  "logged-in": "Logged in - waiting for the next step",
  closed: "Closed",
};
const DEFAULT_RELIANCE_LOGIN_URL = "https://smartzone.reliancegeneral.co.in/Login/IMDLogin";
const HEARTBEAT_MS = 15 * 1000;
const POLL_MS = 3 * 1000;

const intEnv = (value, fallback, min) => {
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n >= min ? n : fallback;
};
// Owner (2026-12-19): a window nobody uses for 5 minutes is closed; a window whose dialog is gone (the page stopped asking) too
const idleMs = (env = process.env) => intEnv(env.PORTAL_CHECK_IDLE_MS, 5 * 60 * 1000, 5000);
// whatever its use, one window is not kept longer than this (a forgotten tab that keeps asking cannot hold a window all day)
const maxLifeMs = (env = process.env) => intEnv(env.PORTAL_CHECK_MAX_LIFE_MS, 30 * 60 * 1000, 10000);
const pageGoneMs = (env = process.env) => intEnv(env.PORTAL_CHECK_PAGE_GONE_MS, 2 * 60 * 1000, 5000);
const loginTimeoutMs = (env = process.env) => intEnv(env.PORTAL_CHECK_LOGIN_TIMEOUT_MS, 5 * 60 * 1000, 10000);
const maxWindows = (env = process.env) => intEnv(env.PORTAL_CHECK_MAX, 2, 1);

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A failure that carries its code and the sentence the page shows. */
class PortalCheckError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "PortalCheckError";
    this.code = code;
  }
}

/** One short sentence for anything that went wrong (never a stack, never a password). */
function sentenceOf(err, company = "the portal") {
  if (err instanceof PortalCheckError) return { code: err.code, message: err.message };
  const raw = String((err && err.message) || err || "").replace(/\s+/g, " ").trim();
  if (/chrome|session not created|cannot find|chromedriver|DevToolsActivePort/i.test(raw)) {
    return { code: "BROWSER_FAILED", message: `The browser could not be opened on the automation server (${raw.slice(0, 160)})` };
  }
  if (/ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_TIMED_OUT|net::/i.test(raw)) {
    return { code: "PORTAL_UNREACHABLE", message: `The ${company} portal could not be reached from the automation server. Please try again later` };
  }
  return { code: "FAILED", message: `The ${company} check stopped: ${raw.slice(0, 200) || "unknown error"}` };
}

/**
 * Claim the oldest pending check (atomically: two servers never take the same one).
 * @returns {Promise<Object|null>} the job as claimed, or null
 */
async function claimNext(collection, { workerId = "", now = () => new Date(), busyClientIds = [] } = {}) {
  const at = now();
  const busy = busyClientIds.map(String).filter(Boolean);
  // Owner (2026-12-19): two people using the same client's same portal never share or clash: the second one's check WAITS
  // (pending) until the first one's window is closed - one login, one window at a time. Other clients / portals go on.
  let taken = [];
  if (typeof collection.find === "function") {
    const open = await collection
      .find({ status: { $in: [STATUS.PROCESSING, STATUS.READY] } })
      .project({ clientId: 1, provider: 1 })
      .toArray()
      .catch(() => []);
    taken = open.map((o) => ({ clientId: o.clientId, provider: o.provider }));
  }
  const res = await collection.findOneAndUpdate(
    { status: STATUS.PENDING, ...(busy.length ? { clientId: { $nin: busy } } : {}), ...(taken.length ? { $nor: taken } : {}) },
    {
      $set: { status: STATUS.PROCESSING, step: "credentials", message: STEP_LABEL.credentials, workerId, startedAt: at, heartbeatAt: at, updatedAt: at },
      $push: { steps: { step: "credentials", message: STEP_LABEL.credentials, at } },
    },
    { sort: { createdAt: 1 }, returnDocument: "after" }
  );
  return res && res.value !== undefined ? res.value : res;
}

/**
 * Wait, with the window open and logged in, until the check is closed. The ONE place later steps hook in: `onCommand(job)`
 * (optional) is asked on every poll; a command it runs counts as use and so keeps the check open.
 * @returns {Promise<"closed"|"idle"|"page-gone"|"max-life"|"ended"|"stopped">}
 *   closed = the page closed it; idle = nobody used it for idleMs; page-gone = the dialog stopped asking (the page polls every 3 s
 *   while it is open and sets pageSeenAt; none for pageGone ms = it was closed / the tab is gone); ended = the row was ended by someone else (the backend
 *   closes an abandoned check); stopped = this server is stopping
 */
async function waitForClose(collection, id, { now = () => new Date(), sleep = realSleep, pollMs = POLL_MS, idle = idleMs(), pageGone = pageGoneMs(), maxLife = maxLifeMs(), onCommand, shouldStop = () => false, log = () => {} } = {}) {
  for (;;) {
    if (shouldStop()) return "stopped";
    const doc = await collection.findOne({ _id: id }).catch(() => null);
    if (doc === undefined || doc === null) {
      await sleep(pollMs);
      continue; // a database hiccup is not the end of the check
    }
    if (doc.status !== STATUS.READY) return "ended";
    if (doc.closeRequested) return "closed";
    if (doc.pageSeenAt && now().getTime() - new Date(doc.pageSeenAt).getTime() > pageGone) return "page-gone";
    const opened = new Date(doc.readyAt || doc.startedAt || now()).getTime();
    if (now().getTime() - opened > maxLife) return "max-life";
    if (typeof onCommand === "function") {
      try {
        await onCommand(doc);
      } catch (e) {
        log(`next-step command failed: ${e.message}`);
      }
    }
    const last = new Date(doc.lastActivityAt || doc.readyAt || doc.startedAt || now()).getTime();
    if (now().getTime() - last > idle) return "idle";
    await sleep(pollMs);
  }
}

/** Log out of Reliance, close the window (always), make sure its folders are gone. */
async function closeRelianceBrowser(jobBrowser, deps, { loggedIn, hadError, log }) {
  const relianceCheck = require("./relianceCheckJob");
  if (loggedIn) await (deps.logoutPortal || relianceCheck.logoutPortal)(jobBrowser.driver, { log });
  await Promise.resolve(deps.cleanupJobBrowser(jobBrowser, { hadError, forceClose: true })).catch((e) => log(`browser cleanup: ${e.message}`));
  const p = jobBrowser.profileInfo || {};
  const left = await (deps.removeCheckDirs || relianceCheck.removeCheckDirs)([p.userDataDir, p.downloadDir], { log });
  if (left) log(`⚠️ ${left} folder(s) could not be removed now; the next start removes them`);
}

/**
 * Run one claimed check to its end. Never throws: the row always ends `done` or `failed`.
 *
 * @param {Object} job  the claimed row
 * @param {Object} deps { collection, resolvePortalCredentials, createRelianceJobBrowser, cleanupJobBrowser, performLogin,
 *                        fillKshemaForm, fillNationalForm, log?, now?, env?, heartbeatMs?, sleep?, pollMs?, shouldStop?, onCommand? }
 * @returns {Promise<{ status: "done"|"failed", code?: string, message: string }>}
 */
async function runCheck(job, deps) {
  const { collection } = deps;
  const provider = String(job.provider || "").toLowerCase();
  const company = PROVIDERS[provider] || job.company || provider;
  const log = deps.log || ((line) => console.log(`[Portal Check ${company} ${job._id}] ${line}`));
  const now = deps.now || (() => new Date());
  const id = job._id;
  const clientId = String(job.clientId || "");
  let failed = false;
  let relianceBrowser = null;
  let relianceLoggedIn = false;
  let ready = false;
  let closeReason = "";

  const OPEN_NOW = { $in: [STATUS.PROCESSING, STATUS.READY] };
  const write = (set, push) =>
    collection
      .updateOne({ _id: id, status: OPEN_NOW }, { $set: { ...set, heartbeatAt: now(), updatedAt: now() }, ...(push ? { $push: { steps: push } } : {}) })
      .catch((e) => log(`could not save the step: ${e.message}`));
  const step = async (name, message = STEP_LABEL[name]) => {
    log(`${STEP_LABEL[name] || name}${message && message !== STEP_LABEL[name] ? ` - ${message}` : ""}`);
    await write({ step: name, message }, { step: name, message, at: now() });
  };
  const beat = setInterval(() => void write({}), deps.heartbeatMs || HEARTBEAT_MS);

  /** Logged in: the check is `ready` and waits (the window stays open) until it is closed. */
  const becomeReadyAndWait = async (username, ownCommand = null) => {
    const message = `Logged in to ${company} as ${username} - waiting for the next step`;
    const at = now();
    log(message);
    await collection
      .updateOne(
        { _id: id, status: STATUS.PROCESSING },
        {
          $set: { status: STATUS.READY, step: "logged-in", message, readyAt: at, lastActivityAt: at, heartbeatAt: at, updatedAt: at },
          $push: { steps: { step: "logged-in", message, at } },
        }
      )
      .catch((e) => log(`could not save ready: ${e.message}`));
    ready = true;
    closeReason = await waitForClose(collection, id, {
      now,
      sleep: deps.sleep,
      pollMs: deps.pollMs,
      idle: idleMs(deps.env),
      pageGone: pageGoneMs(deps.env),
      maxLife: maxLifeMs(deps.env),
      onCommand: ownCommand
        ? async (doc) => {
            await ownCommand(doc);
            if (typeof deps.onCommand === "function") await deps.onCommand(doc);
          }
        : deps.onCommand,
      shouldStop: deps.shouldStop,
      log,
    });
    log(`the check ends: ${closeReason}`);
  };

  const work = async () => {
    // 1. the client's own login for this company
    if (!/^[a-f\d]{24}$/i.test(clientId)) throw new PortalCheckError("NO_CLIENT", "This check has no client. Please press Check again");
    if (!PROVIDERS[provider]) throw new PortalCheckError("NO_PROVIDER", `Check is not available for ${company || "this company"}`);
    const resolved = await deps.resolvePortalCredentials({ provider, userId: clientId, clientId, log: (l) => log(l) });
    const creds = resolved && resolved.creds;
    if (!creds || !String(creds.username || "").trim() || !String(creds.password || "").trim()) {
      throw new PortalCheckError(
        `NO_${provider.toUpperCase()}_LOGIN`,
        `This client has no ${company} login. Add it on Edit Client (Online Policy Credentials), then press Check again`
      );
    }
    const username = String(creds.username).trim();
    await write({ credentialUsername: username });
    await step("browser");

    // 2. the login, by company
    if (provider === "reliance") {
      relianceBrowser = await deps.createRelianceJobBrowser(`check_${id}`);
      await step("login", `Logging in to Reliance as ${username}`);
      const ok = await deps.performLogin(relianceBrowser.driver, {
        username,
        password: String(creds.password),
        loginUrl: String(creds.loginUrl || "").trim() || DEFAULT_RELIANCE_LOGIN_URL,
        captchaTag: `check_${id}`,
      });
      if (!ok) {
        throw new PortalCheckError(
          "LOGIN_REJECTED",
          `Reliance did not accept the login for ${username} (5 tries). Check the Reliance username and password on Edit Client, then press Check again`
        );
      }
      relianceLoggedIn = true;
      // The next step (owner, 2026-12-19): the page can ask for a search - Motors > Two Wheeler, the Model/Variant box, the list
      const commands = (deps.relianceCommands || require("./portalCheckReliance").relianceCommands)(relianceBrowser.driver, { collection, id, now, log });
      await becomeReadyAndWait(username, commands);
      return;
    }

    // KSHEMA / National: the company's own flow does the login (the same code every policy run uses) and calls afterLogin
    // the moment the portal has accepted it; the flow's own finally closes the window and removes its folders
    await step("login", `Logging in to ${company} as ${username}`);
    const data = {
      username,
      password: String(creds.password),
      ...(String(creds.loginUrl || "").trim() ? { loginUrl: String(creds.loginUrl).trim() } : {}),
      _jobIdentifier: `check_${id}`,
      afterLogin: async (driver) => {
        // KSHEMA's next step (owner, 2026-12-24): Make / Model / Variant searches in this window (lib/portalCheckKshema.js).
        // National: the login only, for now.
        const own =
          provider === "kshema" && driver
            ? (deps.kshemaCommands || require("./portalCheckKshema").kshemaCommands)(driver, { collection, id, now, log })
            : null;
        await becomeReadyAndWait(username, own);
      },
    };
    const flow = provider === "kshema" ? deps.fillKshemaForm : deps.fillNationalForm;
    if (typeof flow !== "function") throw new PortalCheckError("NO_FLOW", `Check is not available for ${company} on this server`);
    let outcome = null;
    try {
      outcome = await flow(data);
    } catch (e) {
      if (!ready) throw e;
      log(`the ${company} flow ended with an error after the login: ${e.message}`);
    }
    if (!ready) {
      const why = String((outcome && (outcome.error || outcome.message)) || "").replace(/\s+/g, " ").trim();
      throw new PortalCheckError(
        outcome && outcome.loginRejected ? "LOGIN_REJECTED" : "LOGIN_FAILED",
        why ? why.slice(0, 300) : `${company} did not accept the login for ${username}. Check the username and password on Edit Client, then press Check again`
      );
    }
  };

  try {
    const working = work();
    working.catch(() => {}); // its failure is read below
    // Reliance has no timeout of its own around the login; the others have (their flows). Only the login phase is limited.
    await Promise.race([
      working,
      new Promise((_, reject) => {
        const t = setTimeout(() => {
          if (!ready) reject(new PortalCheckError("TIMEOUT", `The ${company} login took too long. Please try again`));
        }, loginTimeoutMs(deps.env));
        if (t.unref) t.unref();
        working.finally(() => clearTimeout(t)).catch(() => {});
      }),
    ]);
    const message =
      closeReason === "idle"
        ? `Closed - nobody used the ${company} check for ${Math.round(idleMs(deps.env) / 60000)} minutes`
        : closeReason === "max-life"
        ? `Closed - the ${company} window was open for ${Math.round(maxLifeMs(deps.env) / 60000)} minutes`
        : closeReason === "page-gone"
        ? "Closed - the Add dialog was closed"
        : closeReason === "stopped"
        ? "Closed - the automation server was stopped"
        : "Closed";
    await collection
      .updateOne(
        { _id: id, status: OPEN_NOW },
        { $set: { status: STATUS.DONE, step: "closed", message, finishedAt: now(), updatedAt: now() }, $unset: { openKey: "" } }
      )
      .catch((e) => log(`could not save the end: ${e.message}`));
    return { status: STATUS.DONE, message };
  } catch (err) {
    failed = true;
    const { code, message } = sentenceOf(err, company);
    log(`❌ ${code}: ${message}`);
    await collection
      .updateOne(
        { _id: id, status: OPEN_NOW },
        { $set: { status: STATUS.FAILED, error: message, errorCode: code, message, finishedAt: now(), updatedAt: now() }, $unset: { openKey: "" } }
      )
      .catch((e) => log(`could not save the failure: ${e.message}`));
    return { status: STATUS.FAILED, code, message };
  } finally {
    clearInterval(beat);
    if (relianceBrowser) {
      await closeRelianceBrowser(relianceBrowser, deps, { loggedIn: relianceLoggedIn, hadError: failed, log });
    }
  }
}

/**
 * The poller server.js starts: every `intervalMs`, while fewer than `max` checks run here and `canStart()`, claim one and
 * run it (a check runs for as long as it waits, so several can run side by side). `onStart` / `onEnd` let the server count.
 */
function startPortalCheckPoller(deps, { intervalMs = 10000, canStart = () => true, onStart = () => {}, onEnd = () => {}, workerId = "", max = maxWindows() } = {}) {
  let running = 0;
  let stopping = false;
  const alive = async () => {
    const workers = typeof deps.workerCollection === "function" ? deps.workerCollection() : deps.workerCollection;
    if (!workers) return;
    await workers
      .updateOne({ _id: WORKER_ID }, { $set: { at: new Date(), workerId, running } }, { upsert: true })
      .catch((e) => console.error("[Portal Check] could not save the heartbeat:", e && e.message));
  };
  const tick = async () => {
    await alive();
    if (stopping || running >= max || !canStart()) return;
    try {
      const collection = typeof deps.collection === "function" ? deps.collection() : deps.collection;
      if (!collection) return;
      const busyClientIds = deps.busyClientIds ? await Promise.resolve(deps.busyClientIds()).catch(() => []) : [];
      const job = await claimNext(collection, { workerId, busyClientIds });
      if (!job) return;
      running++;
      onStart(job);
      // not awaited: this check waits for as long as it is open, the next tick may start another one
      runCheck(job, { ...deps, collection, shouldStop: () => stopping })
        .catch((e) => console.error("[Portal Check] run failed:", e && e.message))
        .finally(() => {
          running--;
          onEnd(job);
        });
    } catch (e) {
      console.error("[Portal Check] poll failed:", e && e.message);
    }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  if (timer.unref) timer.unref();
  setTimeout(() => void tick(), 0);
  return {
    tick,
    running: () => running,
    stop: () => {
      stopping = true;
      clearInterval(timer);
    },
  };
}

module.exports = {
  COLLECTION,
  WORKER_COLLECTION,
  WORKER_ID,
  STATUS,
  PROVIDERS,
  STEP_LABEL,
  PortalCheckError,
  sentenceOf,
  claimNext,
  waitForClose,
  runCheck,
  startPortalCheckPoller,
  idleMs,
  pageGoneMs,
  maxLifeMs,
  maxWindows,
};
