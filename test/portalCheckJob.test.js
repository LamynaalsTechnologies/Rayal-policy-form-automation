const test = require("node:test");
const assert = require("node:assert/strict");
const pc = require("../lib/portalCheckJob");

/** A tiny in-memory stand-in for the Mongo collection: only what the check uses. */
function fakeCollection(docs = []) {
  const match = (doc, filter) =>
    Object.entries(filter).every(([k, v]) => {
      if (k === "$nor") return v.every((one) => !match(doc, one));
      const val = doc[k];
      if (v && typeof v === "object" && !(v instanceof Date)) {
        if ("$in" in v) return v.$in.map(String).includes(String(val));
        if ("$nin" in v) return !v.$nin.map(String).includes(String(val));
      }
      return String(val) === String(v);
    });
  const apply = (doc, update) => {
    Object.assign(doc, update.$set || {});
    for (const k of Object.keys(update.$unset || {})) delete doc[k];
    for (const [k, v] of Object.entries(update.$push || {})) (doc[k] = doc[k] || []).push(v);
  };
  return {
    docs,
    find(filter) {
      const rows = docs.filter((d) => match(d, filter));
      return { project: () => ({ toArray: async () => rows.map((r) => ({ ...r })) }) };
    },
    async findOne(filter) {
      return docs.find((d) => match(d, filter)) || null;
    },
    async updateOne(filter, update) {
      const d = docs.find((x) => match(x, filter));
      if (d) apply(d, update);
      return { matchedCount: d ? 1 : 0 };
    },
    async findOneAndUpdate(filter, update) {
      const d = docs.filter((x) => match(x, filter)).sort((a, b) => a.createdAt - b.createdAt)[0];
      if (d) apply(d, update);
      return { value: d || null };
    },
  };
}

const job = (over = {}) => ({ _id: "j1", clientId: "a".repeat(24), provider: "reliance", status: "pending", createdAt: new Date(1), steps: [], ...over });
const quiet = { log: () => {}, heartbeatMs: 1e9, pollMs: 1, sleep: () => new Promise((r) => setImmediate(r)) };
const CLIENT = "a".repeat(24);

const baseDeps = (collection, over = {}) => ({
  collection,
  resolvePortalCredentials: async () => ({ creds: { username: "u1", password: "p1" } }),
  createRelianceJobBrowser: async () => ({ driver: {}, profileInfo: {} }),
  cleanupJobBrowser: async () => {},
  performLogin: async () => true,
  logoutPortal: async () => {},
  removeCheckDirs: async () => 0,
  ...quiet,
  ...over,
});

test("claimNext takes the oldest pending check and skips clients that are busy", async () => {
  const c = fakeCollection([job({ _id: "old", clientId: "b".repeat(24), createdAt: new Date(1) }), job({ _id: "new", createdAt: new Date(2) })]);
  const got = await pc.claimNext(c, { busyClientIds: ["b".repeat(24)] });
  assert.equal(got._id, "new");
  assert.equal(got.status, "processing");
  assert.equal((await pc.claimNext(c, { busyClientIds: ["b".repeat(24)] })), null);
});

test("Reliance: logs in, becomes ready (window kept), closes when the page asks, window closed and logged out", async () => {
  const c = fakeCollection([job({ status: "processing" })]);
  const events = [];
  let seenReady = false;
  const deps = baseDeps(c, {
    performLogin: async () => { events.push("login"); return true; },
    logoutPortal: async () => events.push("logout"),
    cleanupJobBrowser: async () => events.push("closed"),
    sleep: async () => {
      const d = c.docs[0];
      if (d.status === "ready" && !seenReady) {
        seenReady = true;
        assert.match(d.message, /Logged in to Reliance as u1 - waiting for the next step/);
        d.closeRequested = new Date(); // the page presses Close
      }
    },
  });
  const res = await pc.runCheck(c.docs[0], deps);
  assert.equal(res.status, "done");
  assert.equal(c.docs[0].status, "done");
  assert.equal(c.docs[0].openKey, undefined);
  assert.deepEqual(events, ["login", "logout", "closed"]);
  assert.ok(seenReady);
});

test("a login Reliance refuses ends failed with a sentence, nothing left open", async () => {
  const c = fakeCollection([job({ status: "processing" })]);
  const events = [];
  const res = await pc.runCheck(c.docs[0], baseDeps(c, { performLogin: async () => false, cleanupJobBrowser: async () => events.push("closed") }));
  assert.equal(res.status, "failed");
  assert.equal(res.code, "LOGIN_REJECTED");
  assert.match(c.docs[0].error, /did not accept the login for u1/);
  assert.deepEqual(events, ["closed"]);
});

test("no login for the client: failed before any window is opened", async () => {
  const c = fakeCollection([job({ status: "processing", provider: "kshema" })]);
  let opened = false;
  const res = await pc.runCheck(
    c.docs[0],
    baseDeps(c, { resolvePortalCredentials: async () => null, createRelianceJobBrowser: async () => { opened = true; }, fillKshemaForm: async () => { opened = true; } })
  );
  assert.equal(res.code, "NO_KSHEMA_LOGIN");
  assert.match(c.docs[0].error, /no KSHEMA login/);
  assert.equal(opened, false);
});

test("KSHEMA / National: the company's own flow does the login and hands over through afterLogin; the check waits, then ends", async () => {
  for (const provider of ["kshema", "national"]) {
    const c = fakeCollection([job({ status: "processing", provider })]);
    let flowData = null;
    let flowReturned = false;
    const flow = async (data) => {
      flowData = data;
      await data.afterLogin({}); // the portal accepted the login: the flow hands over
      flowReturned = true;
      return { success: true, stage: "logged-in", loggedInOnly: true };
    };
    let seen = false;
    const res = await pc.runCheck(
      c.docs[0],
      baseDeps(c, {
        [provider === "kshema" ? "fillKshemaForm" : "fillNationalForm"]: flow,
        sleep: async () => {
          if (c.docs[0].status === "ready" && !seen) {
            seen = true;
            assert.equal(flowReturned, false, "the flow must still be waiting (its window open)");
            c.docs[0].closeRequested = new Date();
          }
        },
      })
    );
    assert.equal(res.status, "done", provider);
    assert.equal(flowReturned, true);
    assert.equal(flowData.username, "u1");
    assert.equal(flowData.password, "p1");
    assert.equal(typeof flowData.afterLogin, "function");
  }
});

test("KSHEMA: the portal refuses the login -> failed with the flow's own sentence", async () => {
  const c = fakeCollection([job({ status: "processing", provider: "kshema" })]);
  const res = await pc.runCheck(
    c.docs[0],
    baseDeps(c, { fillKshemaForm: async () => ({ success: false, loginRejected: true, error: "KSHEMA did not accept the username or password." }) })
  );
  assert.equal(res.status, "failed");
  assert.equal(res.code, "LOGIN_REJECTED");
  assert.match(c.docs[0].error, /did not accept/);
});

test("waitForClose: idle after the idle time, ended when someone else ended the row, stopped with the server", async () => {
  let t = 0;
  const now = () => new Date(1000 + t);
  const c = fakeCollection([{ _id: "x", status: "ready", readyAt: new Date(1000), lastActivityAt: new Date(1000) }]);
  const idle = await pc.waitForClose(c, "x", { now, idle: 500, pollMs: 1, sleep: async () => { t += 300; } });
  assert.equal(idle, "idle");
  c.docs[0].status = "failed";
  assert.equal(await pc.waitForClose(c, "x", { now, idle: 1e9, sleep: async () => {} }), "ended");
  c.docs[0].status = "ready";
  assert.equal(await pc.waitForClose(c, "x", { now, idle: 1e9, sleep: async () => {}, shouldStop: () => true }), "stopped");
});

test("a command the next steps add counts as use (it keeps the check open) and a failing one does not end it", async () => {
  let t = 0;
  const now = () => new Date(1000 + t);
  const c = fakeCollection([{ _id: "x", status: "ready", readyAt: new Date(1000), lastActivityAt: new Date(1000) }]);
  let calls = 0;
  const r = await pc.waitForClose(c, "x", {
    now,
    idle: 1000,
    pollMs: 1,
    sleep: async () => { t += 300; },
    onCommand: async (doc) => {
      calls++;
      if (calls < 5) { doc.lastActivityAt = now(); throw new Error("boom"); }
    },
  });
  assert.equal(r, "idle");
  assert.ok(calls >= 5);
});

test("the poller starts at most `max` checks and says it is alive", async () => {
  const c = fakeCollection([job({ _id: "1", createdAt: new Date(1) }), job({ _id: "2", createdAt: new Date(2) }), job({ _id: "3", createdAt: new Date(3) })]);
  const workers = fakeCollection([]);
  workers.updateOne = async (f, u) => { workers.last = u.$set; };
  const started = [];
  const poller = pc.startPortalCheckPoller(
    { collection: c, workerCollection: workers, resolvePortalCredentials: async () => null, ...quiet },
    { intervalMs: 1e9, max: 2, onStart: (j) => started.push(j._id) }
  );
  await poller.tick();
  await poller.tick();
  await poller.tick();
  poller.stop();
  assert.equal(started.length >= 2, true);
  assert.ok(workers.last && workers.last.at);
});

test("claimNext: a second check of the same client and portal waits for the first one's window; others go on", async () => {
  const other = "c".repeat(24);
  const c = fakeCollection([
    job({ _id: "first", status: "ready", createdAt: new Date(1) }),
    job({ _id: "second-user", createdAt: new Date(2) }), // same client + reliance: waits
    job({ _id: "kshema", provider: "kshema", createdAt: new Date(3) }), // same client, other portal: goes
    job({ _id: "other-client", clientId: other, createdAt: new Date(4) }),
  ]);
  assert.equal((await pc.claimNext(c))._id, "kshema");
  assert.equal((await pc.claimNext(c))._id, "other-client");
  assert.equal(await pc.claimNext(c), null, "the second user's check still waits");
  c.docs.find((d) => d._id === "first").status = "done"; // the first window is closed
  assert.equal((await pc.claimNext(c))._id, "second-user");
});

test("the default idle time is 5 minutes and the dialog-gone time 2 minutes", () => {
  assert.equal(pc.idleMs({}), 5 * 60 * 1000);
  assert.equal(pc.pageGoneMs({}), 2 * 60 * 1000);
  assert.equal(pc.idleMs({ PORTAL_CHECK_IDLE_MS: "60000" }), 60000);
});

test("waitForClose: the dialog stopped asking (no page sign for pageGone) -> page-gone; a recent sign keeps it open", async () => {
  let t = 1000000;
  const c = fakeCollection([{ _id: "x", status: "ready", lastActivityAt: new Date(t), pageSeenAt: new Date(t) }]);
  let polls = 0;
  const got = await pc.waitForClose(c, "x", {
    now: () => new Date(t),
    pollMs: 1,
    pageGone: 120000,
    idle: 10 * 60 * 1000,
    sleep: async () => {
      polls++;
      t += 30000; // 30 s per poll, the page never signs again
    },
  });
  assert.equal(got, "page-gone");
  assert.ok(polls >= 4 && polls <= 6, "about two minutes of silence: " + polls);
  // a page that keeps signing stays open until idle
  let t2 = 1000000;
  const c2 = fakeCollection([{ _id: "y", status: "ready", lastActivityAt: new Date(t2), pageSeenAt: new Date(t2) }]);
  const got2 = await pc.waitForClose(c2, "y", {
    now: () => new Date(t2),
    pollMs: 1,
    pageGone: 120000,
    idle: 5 * 60 * 1000,
    sleep: async () => {
      t2 += 30000;
      c2.docs[0].pageSeenAt = new Date(t2);
    },
  });
  assert.equal(got2, "idle");
});

test("waitForClose: a window busy all the time is still closed at its maximum life", async () => {
  let t = 1000000;
  const c = fakeCollection([{ _id: "z", status: "ready", readyAt: new Date(t), lastActivityAt: new Date(t), pageSeenAt: new Date(t) }]);
  const got = await pc.waitForClose(c, "z", {
    now: () => new Date(t),
    pollMs: 1,
    idle: 5 * 60 * 1000,
    pageGone: 120000,
    maxLife: 30 * 60 * 1000,
    sleep: async () => {
      t += 60000;
      Object.assign(c.docs[0], { lastActivityAt: new Date(t), pageSeenAt: new Date(t) }); // used and watched all along
    },
  });
  assert.equal(got, "max-life");
  assert.equal(pc.maxLifeMs({}), 30 * 60 * 1000);
});
