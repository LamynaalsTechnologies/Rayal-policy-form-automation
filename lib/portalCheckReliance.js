"use strict";

/**
 * Portal Check, Reliance (owner, 2026-12-19): after the login the check opens Motors -> Two Wheeler (the same menu a policy run
 * uses), and then, on the owner's word, types what the Vehicle Model dialog holds into the page's "Enter Model/Variant" box
 * (#VehicleDetailsMakeModel) and reads what Reliance lists under it - every line, scrolled to the end - with a picture of the
 * open list. Nothing is chosen, calculated or saved at Reliance; the box is emptied again.
 *
 *   relianceCommands(driver, { log }) -> async onCommand(job)   called on every poll of the open check: when the page asked for a
 *   (new) search (job.search.seq), it runs it and writes job.result / job.shot.
 *
 * Browser and database come in (driver, collection): the tests use fakes (test/portalCheckReliance.test.js).
 */
const { By, until } = require("selenium-webdriver");
const { readSuggestionLines, INPUT_ID } = require("./relianceModelCollect");

const MAX_LINES = 3000; // a Make never lists more; the cap keeps the row small
const MAX_SHOT_BYTES = 1500000; // a picture larger than this (base64 chars) is not kept

/** Motors -> Two Wheeler, then wait for the Model/Variant box. Does nothing when the box is already on screen. */
async function openTwoWheelerPage(driver, { log = () => {} } = {}) {
  const boxShown = async () => {
    try {
      const els = await driver.findElements(By.id(INPUT_ID));
      return els.length > 0 && (await els[0].isDisplayed());
    } catch (e) {
      return false;
    }
  };
  if (await boxShown()) return;
  const motors = await driver.wait(until.elementLocated(By.id("divMainMotors")), 20000);
  let clicked = false;
  for (let attempt = 1; attempt <= 4 && !clicked; attempt++) {
    try {
      log(`Hovering on Motors (attempt ${attempt}/4)`);
      await driver.actions({ bridge: true }).move({ origin: motors }).perform();
      const link = await driver.wait(until.elementLocated(By.xpath("//li/a[contains(text(),'Two Wheeler')]")), 10000);
      await driver.wait(
        async () => {
          try {
            const rect = await link.getRect();
            return (await link.isDisplayed()) && rect.width > 0 && rect.height > 0;
          } catch (e) {
            return false;
          }
        },
        8000,
        "Two Wheeler submenu did not become visible"
      );
      try {
        await driver.actions({ bridge: true }).move({ origin: link }).perform();
        await link.click();
      } catch (clickErr) {
        await driver.executeScript("arguments[0].click();", link);
      }
      clicked = true;
    } catch (e) {
      log(`Motors submenu not ready (attempt ${attempt}/4): ${e.message}`);
      await driver.sleep(2500);
    }
  }
  if (!clicked) throw new Error("Motors > Two Wheeler never became clickable (the portal is slow or not answering)");
  const input = await driver.wait(until.elementLocated(By.id(INPUT_ID)), 20000);
  await driver.wait(until.elementIsVisible(input), 10000);
  await driver.wait(until.elementIsEnabled(input), 10000);
}

/**
 * Search one text and read the list. -> { lines, shot } (shot = a data: URL of the open list, or "").
 */
async function searchMakeModel(driver, query, { log = () => {} } = {}) {
  let shot = "";
  const lines = await readSuggestionLines(driver, query, {
    log,
    onList: async () => {
      const png = await driver.takeScreenshot();
      if (png && png.length <= MAX_SHOT_BYTES) shot = `data:image/png;base64,${png}`;
    },
  });
  return { lines: lines.slice(0, MAX_LINES), shot };
}

/** The onCommand of the Reliance check. Keeps what it has done in closure: the page open, the last search answered. */
function relianceCommands(driver, { collection, id, now = () => new Date(), log = () => {}, openPage = openTwoWheelerPage, search = searchMakeModel }) {
  let pageOpen = false;
  let handled = 0;
  let busy = false;
  const save = (set) => collection.updateOne({ _id: id }, { $set: { ...set, heartbeatAt: now(), updatedAt: now() } }).catch((e) => log(`could not save: ${e.message}`));

  return async function onCommand(doc) {
    const want = doc && doc.search;
    if (busy || !want || !(Number(want.seq) > handled)) return;
    busy = true;
    const seq = Number(want.seq);
    const text = String(want.text || "").replace(/\s+/g, " ").trim();
    try {
      handled = seq;
      if (!text) {
        await save({ result: { seq, text, lines: [], count: 0, at: now(), error: "Nothing was typed to search" } });
        return;
      }
      await save({ step: "searching", message: `Searching "${text}" on Reliance`, lastActivityAt: now() });
      if (!pageOpen) {
        log("opening Motors > Two Wheeler");
        await openPage(driver, { log });
        pageOpen = true;
      }
      const { lines, shot } = await search(driver, text, { log });
      const message = lines.length
        ? `Reliance listed ${lines.length} line${lines.length === 1 ? "" : "s"} for "${text}"`
        : `Reliance listed nothing for "${text}" - check the spelling`;
      await save({
        step: "logged-in",
        message,
        lastActivityAt: now(),
        result: { seq, text, lines, count: lines.length, at: now(), error: "" },
        shot: { seq, data: shot },
      });
      log(message);
    } catch (e) {
      const why = String((e && e.message) || e).replace(/\s+/g, " ").slice(0, 220);
      log(`search failed: ${why}`);
      await save({
        step: "logged-in",
        message: `The search for "${text}" stopped: ${why}`,
        lastActivityAt: now(),
        result: { seq, text, lines: [], count: 0, at: now(), error: why },
      });
      pageOpen = false; // the next search opens the page again
    } finally {
      busy = false;
    }
  };
}

module.exports = { openTwoWheelerPage, searchMakeModel, relianceCommands, MAX_LINES };
