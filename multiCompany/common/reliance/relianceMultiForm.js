/**, * [MC] Reliance OD / TP — the full-company Reliance flow, DUPLICATED, for the multiCompany Reliance OD and TP handlers., *, * This file is a copy of fullPolicycompany/relianceForm.js (login, navigation, product, quote form, cover details,, * PA / helmet / TPPD, financier, address, Calculate Premium, Save, KYC, Pending Quotes, Pay, wallet hold, its own error, * mapping and cleanup), made for ../../odCompany/relianceOD/relianceOD.js and ../../tpCompany/relianceTP/relianceTP.js., * fullPolicycompany/relianceForm.js itself is NOT touched and still runs every single-company Reliance policy., *, * GENERATED: this file is relianceForm.js plus the [MC] changes listed in ./relianceMultiFormSpec.js, applied by that, * file. Do not edit it by hand — edit the original (or the spec) and regenerate:, *     node multiCompany/common/reliance/relianceMultiFormSpec.js --write, * test/relianceMultiForm.test.js fails if this file is not exactly what the spec makes of the original, so a portal fix, * made in relianceForm.js cannot be forgotten here., *, * Every line that differs from the original is tagged "[MC]":, *   [MC] 1  require paths are three folders deeper ("../" -> "../../../", "./relianceX" ->, *           "../../../fullPolicycompany/relianceX"). The browser / session manager, S3, captcha, error catalogue, Brisk, *           helpers and the cover / KYC modules stay SHARED with the original, they are not copied., *   [MC] 2  failure screenshots go under screenshots/multiCompany/reliance/ (see captureErrorScreenshot), which has the, *           10-day S3 lifecycle rule., *   [MC] 3  the PRODUCT is the one of the part — RELIANCE_OD_PRODUCT / RELIANCE_TP_PRODUCT (./multiConfig.js), exact, *           match — instead of "Two Wheeler Package Bundled (Only New Veh.)". OD chooses "Two Wheeler Own damage Policy" by, *           default. Not configured (TP): the run opens the dropdown, lists the portal's products and stops, *           (./stopBeforeProduct.js); nothing is chosen or bought., *   [MC] 4  no inline Brisk certificate: PA through Brisk is its own `pa` part in a multi-company policy., *   [MC] 5  an unexpected error carries the stage "od-form" / "tp-form" (the original says "login-form"); Breaker, *           checkpoints "Reliance OD/product", "/quote", "/payment" (and "Reliance TP/...") — no-ops unless .env, *           switches the Breaker on., *   [MC] 6  the function is fillRelianceMultiForm and takes OD / TP from data.policyType (set by the part runner)., *   [MC] 7  Reliance OD only: Skip To Main Page opens the "TP Details" box, which is answered Yes (an existing third party, *           policy), No (not held with RGICL), Proceed (./relianceOdSteps.js). The TP part does not do this., *   [MC] 8  Reliance OD only: the PA Cover block — the PA to Owner Driver click, its opt-out question and the PA re-check — is, *           SKIPPED: the OD form has no PA Cover and no nominee. The Helmet cover and Nil Depreciation steps after it are the full, *           flow's own lines, unchanged., *   [MC] 10 Reliance OD only: the policy vehicle's FUEL TYPE (../../../lib/vehicleFuelType.js, looked up before any window opens) is chosen in the, *           OD form's Fuel Type box right after the make / model and read back. The new-vehicle form fills it by itself, so the full flow has no step., *   [MC] 11 Reliance OD only: after Get Coverage Details the cover table must be on the page (the OD page has no PA box); when it is not, the run, *           says why in Reliance's own words (./relianceOdSteps.js requireCoverTable) instead of failing later on a missing Helmet box., *   [MC] 12 Reliance OD only: the customer's EXISTING THIRD PARTY POLICY (number, insurer, start and end date — ../../../lib/existingTpDetails.js checks them, *           before any window opens) is entered after Nil Depreciation: the Kendo panel is opened only if it is collapsed, then the number, the insurer and, *           the two dates, each read back (./relianceOdSteps.js fillExistingTpPolicy). It replaces the stop the OD run had there: the run now goes on to the end., *   [MC] 13 Reliance OD only: the PA leftovers after the cover steps — the nominee block and the last PA opt-out check — are skipped; the OD form has no PA Cover., *   [MC] 14 Reliance OD only: "Is Registration Address Same" is ticked only when it is NOT ticked (the full flow clicks it blindly, a toggle)., *   [MC] 15 Reliance OD only: exact words where the full flow reads nothing — an alert() or a refusing popup after Calculate Premium and after Save, and what, *           the page shows when Save gives no "Proposal Saved Successfully" (the original throws a bare "Proposal number extraction failed")., * Left exactly as the full flow, on purpose: IDV, discount, Get Coverage Details, PA / helmet / TPPD, financier,, * address, Calculate Premium, Save, KYC, Pending Quotes, Pay and the wallet hold — so a difference of an OD-only /, * TP-only portal shows up as a clear stop at the first step that differs, and gets an own tagged line when the HTML of, * that step is known. The dead helpers and the standalone block at the bottom stay too, so the two files stay diffable., */
const { By, until, Key } = require("selenium-webdriver");
const { createFreshDriverFromBaseProfile } = require("../../../browser");
const { startRecording } = require("../../../lib/jobRecorder");
const { enterIdentityNumber } = require("../../../lib/identityNumber");
const {
  // Fresh window per job, no master session — see createRelianceJobBrowser.
  createRelianceJobBrowser,
  cleanupJobBrowser,
  performLogin,
  reLoginIfNeeded,
  recoveryManager,
} = require("../../../sessionManager");
const fs = require("fs");
const path = require("path");

// This module lives in fullPolicycompany/, but every artifact directory it
// touches (error_screenshots, temp_uploads, temp_merged, reliance_pdf, the
// captcha png) is created and read at the PROJECT ROOT — sessionManager.js
// stays in the root and points Chrome's download dir at <root>/reliance_pdf,
// so a bare __dirname here would look one folder too deep and the downloaded
// policy PDF would never be found.
const ROOT_DIR = path.join(__dirname, "..", "..", ".."); // [MC] 1
const os = require("os");
const https = require("https");
const http = require("http");
const AWS = require("aws-sdk");
const { extractCaptchaText } = require("../../../Captcha");
const { uploadScreenshotToS3, generateScreenshotKey } = require("../../../s3Uploader");
const { beautifyError: beautifyErrorShared } = require("../../../lib/errorHandler");
// A deliberate stop — stopper(), or a Breaker.checkpoint() that .env switched on — must
// reach the top-level catch at the end of fillRelianceForm as a stop, not be swallowed
// by a best-effort try/catch or dressed up as a failure.
const { isAutomationStop, stoppedResult, stopper } = require("../../../automationStopper");
const {
  shouldHoldForWallet,
  isWalletPayment,
  isWalletCdtEnabled,
  isWalletSubmitEnabled,
  isWalletRecoverEnabled,
  WALLET_HOLD_STAGE,
  WALLET_HOLD_MESSAGE,
} = require("../../../fullPolicycompany/reliance/relianceWalletHold");
// A wallet policy, past Pay: the CDT option, the payable amount, Add — then wait (instead of only holding).
const {
  PaymentStepError,
  payWithCdtOrStop,
  waitForProposalCheckbox,
  readSelection,
} = require("../../../fullPolicycompany/reliance/relianceWalletCdt");
// After Add: Submit Details (once, behind a note on the policy), the policy number, the policy PDF — saved on the policy —
// and the run carries on to the Brisk / merge steps. checkSubmitGate refuses a policy whose payment was already submitted.
const {
  checkSubmitGate,
  decideAfterGate,
  payWithCdtAndIssue,
  recoverIssuedPolicyPdf,
  checkAcceptedPolicy,
  createPolicyPdfUploader,
  policyNumberFileStem,
} = require("../../../fullPolicycompany/reliance/relianceWalletIssue");
// What the portal answered to "Get Coverage Details": the cover table, or only a refusal sentence in
// #DivCoverDetails ("No Discount available for mentioned Details ...").
const {
  isCoverDetailsCheckEnabled,
  waitForCoverDetails,
  coverDetailsFailureMessage,
  readCoverDetailsRejection,
  sentDetails,
  isPortalSuccessMessage,
} = require("../../../fullPolicycompany/reliance/relianceCoverDetails");
const { fillAppointeeIfMinor } = require("../../../fullPolicycompany/reliance/relianceAppointee");
const ownerPa = require("../../../fullPolicycompany/reliance/relianceOwnerPa"); // the PA box, its licence question, Tenure and Sum Insured
// Return To Invoice / Engine Protector, ticked by name with the policy's rate (owner, 2026-12-29)
const { applyRelianceAddons } = require("../../../fullPolicycompany/reliance/relianceAddons"); // [MC] 1
// the portal page at the main points of a run, for the speed work (owner 2026-12-29; OFF unless PAGE_SNAPSHOTS)
const pageSnapshot = require("../../../lib/pageSnapshot"); // [MC] 1
// Get Coverage Details is fired four ways, so Reliance answers four times, in any order, and every answer redraws
// the cover table and re-ticks PA to Owner Driver. Wait for the last answer; check PA is really off.
const {
  isCoverSettleEnabled,
  waitForPortalIdle,
  ensureOwnerDriverPaOff,
  ownerDriverPaStillOnMessage,
} = require("../../../fullPolicycompany/reliance/relianceCoverSettle");
// The KYC (OVD upload) page: wait for the SUBMIT button and for the page after SUBMIT instead of pressing a hidden
// button with a JavaScript click and carrying on as if the portal had accepted the document.
const {
  isKycSubmitWaitEnabled,
  isKycFallbackEnabled,
  isProcessLinksEnabled,
  readKycPage,
  findKycButton,
  waitForKycSubmitReady,
  waitForKycProceed,
  kycStuckMessage,
  describeUploadedFile,
  PortalRejectedError,
  KycDocumentError,
  inspectDocumentFile,
  kycDocumentMessage,
  // what the View page is told ("KYC failed — upload the document manually")
  KYC_UNFINISHED,
  KYC_NO_DOCUMENT,
  kycReasonText,
  kycDocumentReasonText,
  saveKycStatus,
} = require("../../../fullPolicycompany/reliance/relianceKycSubmit");
const { selectProposerTitle, verifyMainPageTitle } = require("../../../lib/proposerTitle");
const { planRelianceState, relianceStatePlanLine, selectRelianceState, checkStateAfterPincode } = require("../../../fullPolicycompany/reliance/relianceState");
// The CKYC result page after SUBMIT shows the name Reliance read from the Aadhaar: it must be the policy's own name
// (Full Name + Surname, any order; with RELIANCE_KYC_NAME_COMBINATIONS_ENABLED also Full Name alone / + Father Name) before PROCEED.
const {
  isKycNameCheckEnabled,
  checkKycName,
  kycNameMismatchMessage,
  KycNameMismatchError,
  skipsKycFallback,
} = require("../../../fullPolicycompany/reliance/relianceKycName");
// The same page's UPLOAD DOCUMENT option and its Identity / Address Verification upload areas, by the page's own markup
// (the old code clicked the FIRST selectDoc option — PAN — and put the two documents into the wrong handlers).
const {
  SLOT_LABEL,
  findUploadOptionInPage,
  chooseUploadDocument,
  uploadKycDocument,
} = require("../../../fullPolicycompany/reliance/relianceKycUpload");
// When the KYC does not work, whatever the reason: the screenshot of the error, the payment page, the links on the policy
// — and the run ends as a failed KYC instead of carrying on (or just stopping on the KYC page).
// (Since 2026-10-19 a failed KYC stops at the KYC — relianceStages.js — so the rescue to the payment page is not used here.)
const {
  KycIncompleteError,
  createKycShotKeeper,
  clearStaleProcessLinks,
  saveCurrentPageLink,
  findProposalCheckboxInPage,
} = require("../../../fullPolicycompany/reliance/relianceKycFallback");
// "Hold" pressed while this runs: stop at the next safe step, close the window, Release continues from the step
const { stopIfHeld, isHoldStop, armLiveHold, disarmLiveHold, liveHoldStopOf } = require("../../../lib/holdStop");
const sharedDb = require("../../../lib/sharedDb");
const { centerOnScreen, openNomineeSection } = require("../../../fullPolicycompany/reliance/relianceScroll"); // a box is brought to the centre of the window before it is filled
const { confirmPremiumCalculated } = require("../../../fullPolicycompany/reliance/relianceCalcPremium"); // Calculate Premium must show the Save button, else say why
const relianceSettle = require("../../../fullPolicycompany/reliance/relianceSettle"); // speed round 4: "ready, or the old pause"
// Reliance in three stages — proposal, KYC, payment — each remembered on the policy, so a later run does not redo a
// finished one; the payment only after the KYC is finished; a failed KYC stops at the KYC.
const {
  loadResumePlan,
  markStage,
  RelianceStageError,
  kycNotDoneMessage,
  proceedMissingMessage,
  resumeNoKycLinkMessage,
  paymentNotDoneMessage,
  stopAtKycFailure,
} = require("../../../fullPolicycompany/reliance/relianceStages");
// Pending Quotes is a Kendo grid, 10 rows to a page: the proposal is looked for on every page (the pager's next link), and
// a proposal that is nowhere in the list stops the policy — the old "first checkbox" fallback ticked ANOTHER customer's.
const {
  isQuotesPagingEnabled,
  findProposalAcrossPages,
  describeScan,
} = require("../../../fullPolicycompany/reliance/relianceQuotesPaging");
require("../../../breaker"); // defines the global `Breaker` for a standalone run of this file
// [MC] 3: the product of the part (OD / TP) and the stop taken while it is not configured
const { reliancePartProduct, relianceMultiLabel, xpathLiteral } = require("./multiConfig"); // [MC] 3
const { stopBeforeProduct } = require("./stopBeforeProduct"); // [MC] 3
// [MC] 7 + 10 to 15: the steps only the OD part does (the TP Details box, the fuel type, the cover table check, the existing TP policy, address same, the exact words after Calculate Premium / Save)
const { answerTpDetailsDialog, selectFuelType, requireCoverTable, fillExistingTpPolicy, ensureAddressSame, afterCalculatePremiumClick, afterCalculatePremium, afterSaveClick, explainSaveFailure } = require("./relianceOdSteps"); // [MC] 7
const { requireVehicleFuelType } = require("../../../lib/vehicleFuelType"); // [MC] 10
const { requireExistingTpDetails } = require("../../../lib/existingTpDetails"); // [MC] 12

// Configure AWS S3 for presigned URL generation (fallback)
const s3 = new AWS.S3({
  accessKeyId: process.env.AWS_S3_ACCESSKEY_ID,
  secretAccessKey: process.env.AWS_S3_SECRET_ACCESSKEY,
  region: "ap-south-1"
});

// Helper function to generate presigned URL for S3 downloads
const getPresignedUrl = async (key) => {
  if (!key) return null;
  try {
    const params = {
      Bucket: process.env.AWS_BUCKET_NAME,
      Key: key,
      Expires: 3600 // URL valid for 1 hour
    };
    const url = await s3.getSignedUrlPromise('getObject', params);
    console.log(`✅ Generated presigned URL for: ${key}`);
    return url;
  } catch (err) {
    console.error(`❌ Error generating presigned URL for ${key}:`, err.message);
    return null;
  }
};

// A downloaded policy PDF into the bucket's Policy folder, with the same client the merged PDF goes through
// (relianceWalletIssue.js createPolicyPdfUploader).
const uploadPolicyPdfToS3 = createPolicyPdfUploader(s3);

async function waitForLoaderToDisappear(
  driver,
  locator = By.css(".k-loading-mask"),
  timeout = 20000
) {
  console.log(`Waiting for loader (${locator}) to disappear...`);
  try {
    await driver.wait(async () => {
      const loaders = await driver.findElements(locator);
      if (loaders.length === 0) {
        return true; // Loader is gone
      }
      try {
        const isDisplayed = await loaders[0].isDisplayed();
        return !isDisplayed;
      } catch (e) {
        if (e.name === "StaleElementReferenceError") {
          return true;
        }
        throw e;
      }
    }, timeout);
    console.log("Loader has disappeared.");
  } catch (error) {
    console.log("Loader did not disappear in time (which is ok).");
  }
}

async function safeClick(driver, locator, timeout = 15000) {
  const el = await driver.wait(until.elementLocated(locator), timeout);
  await driver.wait(until.elementIsVisible(el), timeout);
  await driver.wait(until.elementIsEnabled(el), timeout);
  try {
    await el.click();
  } catch {
    await driver.executeScript("arguments[0].click();", el);
  }
  return el;
}

async function forceSendKeys(driver, locator, text, timeout = 10000) {
  try {
    const element = await driver.wait(until.elementLocated(locator), timeout);
    // No visibility check, just scroll and set value
    await driver.executeScript(
      "arguments[0].scrollIntoView({block: 'center'});",
      element
    );
    await driver.sleep(500);
    await driver.executeScript(
      `
      arguments[0].value = '${text}';
      var event = new Event('input', { bubbles: true });
      arguments[0].dispatchEvent(event);
    `,
      element
    );
    console.log(`Forced sending keys to ${locator}`);
    return element;
  } catch (error) {
    console.log(`Error in forceSendKeys for ${locator}:`, error.message);
    throw error;
  }
}

async function safeSendKeys(driver, locator, text, timeout = 10000) {
  try {
    const element = await driver.wait(until.elementLocated(locator), timeout);
    await driver.wait(until.elementIsVisible(element), timeout);
    await driver.wait(until.elementIsEnabled(element), timeout);
    await driver.executeScript(
      "arguments[0].scrollIntoView({block: 'center'});",
      element
    );
    await driver.sleep(100); // old 500 - the scroll is instant (speed round 4)

    try {
      await element.clear();
      await element.sendKeys(text);
    } catch {
      await driver.executeScript(
        `
        arguments[0].value = '';
        arguments[0].value = '${text}';
        var event = new Event('input', { bubbles: true });
        arguments[0].dispatchEvent(event);
      `,
        element
      );
    }
    return element;
  } catch (error) {
    console.log(`Error in safeSendKeys for ${locator}:`, error.message);
    throw error;
  }
}

async function safeSelectDropdown(driver, selectId, value, timeout = 10000) {
  try {
    const selectElement = await driver.wait(
      until.elementLocated(By.id(selectId)),
      timeout
    );
    await driver.wait(until.elementIsVisible(selectElement), timeout);
    await driver.wait(until.elementIsEnabled(selectElement), timeout);
    await driver.executeScript(
      "arguments[0].scrollIntoView({block: 'center'});",
      selectElement
    );
    await driver.sleep(100); // old 500 - the scroll is instant (speed round 4)

    await driver.executeScript(`
      var select = document.getElementById("${selectId}");
      if (select) {
        select.value = "${value}";
        var event = new Event('change', { bubbles: true });
        select.dispatchEvent(event);
      }
    `);

    await relianceSettle.idleOrPause(driver, 2000); // the change's own requests answered; old: a flat 2 s (speed round 4)
    return selectElement;
  } catch (error) {
    console.log(`Error in safeSelectDropdown for ${selectId}:`, error.message);
    throw error;
  }
}

async function waitForElementAndRetry(
  driver,
  locator,
  action,
  maxRetries = 3,
  timeout = 10000
) {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      console.log(`Attempt ${attempt} for ${locator}...`);
      const element = await driver.wait(until.elementLocated(locator), timeout);
      await driver.wait(until.elementIsVisible(element), timeout);
      await driver.wait(until.elementIsEnabled(element), timeout);
      await driver.executeScript(
        "arguments[0].scrollIntoView({block: 'center'});",
        element
      );
      await driver.sleep(100); // old 500 - the scroll is instant (speed round 4)

      if (action === "click") {
        try {
          await element.click();
        } catch {
          await driver.executeScript("arguments[0].click();", element);
        }
      } else if (action === "sendKeys") {
        // This function will be handled by safeSendKeys
        return element;
      }

      return element;
    } catch (error) {
      console.log(`Attempt ${attempt} failed:`, error.message);
      if (attempt === maxRetries) {
        throw error;
      }
      await driver.sleep(2000);
    }
  }
}

async function deleteDirectoryRecursive(dirPath) {
  if (!fs.existsSync(dirPath)) return;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) await deleteDirectoryRecursive(full);
    else fs.unlinkSync(full);
  }
  try {
    fs.rmdirSync(dirPath);
  } catch { }
}

/**
 * Centralized error screenshot handler
 * Captures screenshot and uploads to S3 for any error
 * @param {WebDriver} driver - Selenium WebDriver instance
 * @param {Error} error - The error object
 * @param {Object} data - Job data containing identifiers
 * @param {string} errorStage - Stage where error occurred (e.g., "modal-filling", "vehicle-details")
 * @returns {Promise<Object>} - Returns error details with screenshot URL
 */
async function captureErrorScreenshot(
  driver,
  error,
  data,
  errorStage = "unknown"
) {
  let screenshotUrl = null;
  let screenshotKey = null;
  let pageSourceUrl = null;
  let pageSourceKey = null;
  let onPageError = null;

  try {
    if (!driver) {
      console.log("⚠️  No driver available for screenshot");
      return { screenshotUrl, screenshotKey, pageSourceUrl, pageSourceKey, onPageError };
    }

    // Try to extract on-page error message from #containerMain if it exists
    try {
      onPageError = await driver.executeScript(`
        var container = document.getElementById('containerMain');
        if (container && (container.style.display !== 'none' || container.offsetHeight > 0)) {
          // Extract text and clean up whitespace, ignoring script/style tags if any
          return container.innerText.trim();
        }
        return null;
      `);
      if (onPageError && isPortalSuccessMessage(onPageError)) {
        // "Proposal Saved Successfully ..." is the portal's good news, not the reason this run failed. Taking it
        // as the error hid the real one (the run was recorded as failing with a success message).
        console.log("ℹ️ #containerMain shows a success message, not an error — keeping the real error:", onPageError);
        onPageError = null;
      }
      if (onPageError) {
        console.log("🚩 Extracted on-page error message:", onPageError);
      }
    } catch (e) {
      console.log("⚠️ Could not check for on-page error message:", e.message);
    }

    // Reliance refuses "Get Coverage Details" with a sentence in #DivCoverDetails, not in #containerMain
    // ("No Discount available for mentioned Details ..."). Whatever failed next, that sentence is the cause.
    if (!onPageError) {
      try {
        const coverRefusal = await readCoverDetailsRejection(driver, data);
        if (coverRefusal) {
          onPageError = coverRefusal.message;
          console.log("🚩 Reliance refused the cover details:", coverRefusal.text);
        }
      } catch (e) {
        console.log("⚠️ Could not check the cover details for a portal message:", e.message);
      }
    }

    const screenshot = await driver.takeScreenshot();
    const jobIdentifier = data._jobIdentifier || `job_${Date.now()}`;
    const attemptNumber = data._attemptNumber || 1;

    // Generate S3 key and upload screenshot
    screenshotKey = generateScreenshotKey(
      jobIdentifier,
      attemptNumber,
      // [MC] 2: under screenshots/multiCompany/ so the existing 10-day S3 lifecycle rule expires it
      `multiCompany/reliance/${errorStage}`
    );

    // === OPTIMIZATION: Always save local copy first for reliability ===
    const localScreenshotDir = path.join(ROOT_DIR, "error_screenshots");
    if (!fs.existsSync(localScreenshotDir)) {
      fs.mkdirSync(localScreenshotDir, { recursive: true });
    }
    const localFilename = `error_${jobIdentifier}_${errorStage}_${Date.now()}.png`;
    const localPath = path.join(localScreenshotDir, localFilename);

    // Save locally
    fs.writeFileSync(localPath, screenshot, "base64");
    console.log(`📸 Error screenshot saved locally: ${localPath}`);

    // Attempt S3 upload (might fail if credentials missing)
    try {
      screenshotUrl = await uploadScreenshotToS3(screenshot, screenshotKey);
      console.log(`📸 Error screenshot uploaded to S3: ${screenshotUrl}`);
    } catch (s3Err) {
      console.warn(`⚠️ S3 Upload failed (using local copy): ${s3Err.message}`);
      screenshotUrl = localPath; // Fallback to local path string
    }

    // Also capture page source for debugging (optional)
    try {
      const pageSource = await driver.getPageSource();
      pageSourceKey = screenshotKey.replace(".png", ".html");
      const tempHtmlPath = path.join(
        ROOT_DIR,
        `temp-page-source-${Date.now()}.html`
      );
      fs.writeFileSync(tempHtmlPath, pageSource);

      const { uploadToS3 } = require("../../../s3Uploader");
      pageSourceUrl = await uploadToS3(tempHtmlPath, pageSourceKey);

      fs.unlinkSync(tempHtmlPath); // Delete temp file
      console.log(`📄 Page source uploaded to S3: ${pageSourceUrl}`);
    } catch (sourceErr) {
      console.log("⚠️  Could not capture page source:", sourceErr.message);
    }

    // Log to MongoDB removed to centralize logging in server.js/caller
    // We return the details instead
  } catch (captureErr) {
    console.error(
      `❌ Failed to capture/upload error screenshot:`,
      captureErr.message
    );
  }

  return {
    screenshotUrl,
    screenshotKey,
    pageSourceUrl,
    pageSourceKey,
    onPageError // Return extracted on-page error to caller
  };
}

/**
 * Login on cloned browser when session is expired
 * @param {WebDriver} driver - Selenium WebDriver instance
 * @param {string} jobId - Job identifier for logging
 * @param {Object} credentials - { username, password }
 * @returns {Promise<boolean>} - true if login successful
 */
async function loginOnClonedBrowser(driver, jobId, credentials) {
  try {
    console.log(`🔐 [${jobId}] Attempting login on cloned browser...`);

    // Capture captcha
    console.log(`📸 [${jobId}] Capturing captcha...`);
    await getCaptchaScreenShot(driver, `reliance_captcha_${jobId}`);
    const filePath = path.join(ROOT_DIR, `reliance_captcha_${jobId}.png`);

    if (!fs.existsSync(filePath)) {
      console.error(`❌ [${jobId}] Captcha screenshot not found`);
      return false;
    }

    const fileData = fs.readFileSync(filePath, "base64");
    const imageUrl = `data:image/jpeg;base64,${fileData}`;
    const captchaResult = await extractCaptchaText(imageUrl);
    const captchaText = captchaResult?.text?.replace(/\s+/g, "");

    // Clean up captcha file
    try {
      fs.unlinkSync(filePath);
    } catch (e) { }

    if (!captchaText) {
      console.error(`❌ [${jobId}] Failed to extract captcha text`);
      return false;
    }

    console.log(`🔑 [${jobId}] Captcha extracted: ${captchaText}`);

    // Fill login form
    console.log(`📝 [${jobId}] Filling login credentials...`);
    await driver.findElement(By.id("txtUserName")).clear();
    await driver
      .findElement(By.id("txtUserName"))
      .sendKeys(credentials.username);
    await driver.sleep(500);

    await driver.findElement(By.id("txtPassword")).clear();
    await driver
      .findElement(By.id("txtPassword"))
      .sendKeys(credentials.password);
    await driver.sleep(500);

    await driver.findElement(By.id("CaptchaInputText")).clear();
    await driver.findElement(By.id("CaptchaInputText")).sendKeys(captchaText);
    await driver.sleep(1000);

    // Click login button
    console.log(`🚀 [${jobId}] Clicking login button...`);
    await driver.findElement(By.id("btnLogin")).click();

    // Wait for login to complete
    console.log(`⏳ [${jobId}] Waiting for login to complete...`);
    await driver.sleep(5000);

    // Verify login successful by checking for dashboard elements OR URL patterns
    const motorsElements = await driver.findElements(By.id("divMainMotors"));
    const logoutElements = await driver.findElements(By.id("divLogout"));
    const currentUrl = await driver.getCurrentUrl();

    if (
      motorsElements.length > 0 ||
      logoutElements.length > 0 ||
      currentUrl.includes("?un=") ||
      currentUrl.includes("FromImdLogin=fromlogin")
    ) {
      console.log(`✅ [${jobId}] Login successful on cloned browser!`);
      await pageSnapshot.snap(driver, "after-login", { run: jobId }); // local speed work only (PAGE_SNAPSHOTS)
      return true;
    } else {
      console.error(
        `❌ [${jobId}] Login verification failed - dashboard elements or success URL not found`
      );
      console.log(`📄 [${jobId}] Current URL: ${currentUrl}`);
      return false;
    }
  } catch (error) {
    console.error(
      `❌ [${jobId}] Error during cloned browser login:`,
      error.message
    );
    return false;
  }
}

/**
 * Detect if cloned session is expired and login if needed
 * @param {WebDriver} driver - Selenium WebDriver instance
 * @param {string} jobId - Job identifier for logging
 * @param {Object} credentials - { username, password }
 * @returns {Promise<boolean>} - true if session is valid, false if unrecoverable
 */
async function checkAndRecoverClonedSession(driver, jobId, credentials) {
  try {
    console.log(`\n🔍 [${jobId}] Verifying cloned session status...`);

    // Check 1: Are we on the login page? (txtUserName field exists)
    const loginElements = await driver.findElements(By.id("txtUserName"));

    if (loginElements.length > 0) {
      console.error(`\n⚠️  [${jobId}] CLONED SESSION EXPIRED - On login page!`);
      console.log(
        `🔐 [${jobId}] Will attempt to login on this cloned browser...\n`
      );

      // Try to login directly on this cloned browser (max 3 attempts)
      for (let attempt = 1; attempt <= 3; attempt++) {
        console.log(
          `🔄 [${jobId}] Login attempt ${attempt}/3 on cloned browser...`
        );

        const loginSuccess = await loginOnClonedBrowser(
          driver,
          jobId,
          credentials
        );

        if (loginSuccess) {
          console.log(
            `✅ [${jobId}] Successfully logged in on cloned browser!`
          );
          console.log(
            `✅ [${jobId}] Session is now valid, continuing with form filling...\n`
          );
          return true; // Login succeeded, session now valid
        }

        console.warn(`⚠️  [${jobId}] Login attempt ${attempt}/3 failed`);

        if (attempt < 3) {
          console.log(`⏳ [${jobId}] Waiting 3 seconds before retry...`);
          await driver.sleep(3000);

          // Refresh page for new captcha
          await driver.get(
            "https://smartzone.reliancegeneral.co.in/Login/IMDLogin"
          );
          await driver.sleep(2000);
        }
      }

      // All login attempts on clone failed
      console.error(
        `\n❌ [${jobId}] All 3 login attempts failed on cloned browser!`
      );
      console.log(
        `🔄 [${jobId}] Triggering master session recovery as backup...`
      );

      // Check if another job is already recovering the master session
      if (recoveryManager.isRecovering) {
        console.log(`⏳ [${jobId}] Waiting for ongoing master recovery...`);
      }

      // Trigger master session recovery as backup
      const masterRecovered = await reLoginIfNeeded();

      if (masterRecovered) {
        console.log(`✅ [${jobId}] Master session recovered!`);
        console.error(
          `❌ [${jobId}] Will retry job with fresh clone from recovered master\n`
        );
      }

      // Return false to force job retry
      return false;
    }

    // Check 2: Look for dashboard elements (divMainMotors or divLogout)
    const dashboardElements = await driver.findElements(By.id("divMainMotors"));
    const logoutElements = await driver.findElements(By.id("divLogout"));

    if (dashboardElements.length > 0 || logoutElements.length > 0) {
      console.log(
        `✅ [${jobId}] Cloned session is ACTIVE - Dashboard detected\n`
      );
      return true;
    }

    // Check 3: Check current URL for login success patterns
    const currentUrl = await driver.getCurrentUrl();
    if (currentUrl.includes("?un=") || currentUrl.includes("FromImdLogin=fromlogin")) {
      console.log(`✅ [${jobId}] Cloned session is ACTIVE - Success URL detected\n`);
      return true;
    }

    // Check 4: Check if we are clearly on the login page
    if (currentUrl.includes("/Login/IMDLogin") && (!currentUrl.includes("?") || currentUrl.includes("ReturnUrl"))) {
      console.error(
        `\n⚠️  [${jobId}] CLONED SESSION EXPIRED - Login URL detected!`
      );

      // Check if recovery already in progress
      if (recoveryManager.isRecovering) {
        console.log(
          `⏳ [${jobId}] Waiting for ongoing master session recovery...`
        );
      } else {
        console.log(`🔄 [${jobId}] Triggering master session recovery...`);
      }

      const masterRecovered = await reLoginIfNeeded();

      if (masterRecovered) {
        console.log(`✅ [${jobId}] Master session recovered!`);
        console.error(`❌ [${jobId}] Current cloned session is STALE\n`);
      }

      return false;
    }

    // Uncertain state - wait and recheck
    console.log(
      `⏳ [${jobId}] Uncertain state, waiting 3s for page to load...`
    );
    await driver.sleep(3000);

    const finalCheck = await driver.findElements(By.id("divMainMotors"));
    if (finalCheck.length > 0) {
      console.log(
        `✅ [${jobId}] Cloned session is ACTIVE - Dashboard found after wait\n`
      );
      return true;
    }

    console.error(
      `\n⚠️  [${jobId}] CLONED SESSION likely EXPIRED - No dashboard elements\n`
    );

    // Trigger recovery as a precaution (will wait if already in progress)
    if (!recoveryManager.isRecovering) {
      console.log(
        `🔄 [${jobId}] Triggering master session recovery as precaution...`
      );
    } else {
      console.log(`⏳ [${jobId}] Waiting for ongoing recovery...`);
    }

    await reLoginIfNeeded();

    return false;
  } catch (error) {
    console.error(
      `❌ [${jobId}] Error checking cloned session:`,
      error.message
    );

    // On error, trigger recovery as a precaution (will wait if already in progress)
    try {
      if (!recoveryManager.isRecovering) {
        console.log(`🔄 [${jobId}] Triggering recovery due to check error...`);
      } else {
        console.log(`⏳ [${jobId}] Waiting for ongoing recovery...`);
      }

      await reLoginIfNeeded();
    } catch (recoveryError) {
      console.error(
        `❌ [${jobId}] Recovery also failed:`,
        recoveryError.message
      );
    }

    return false;
  }
}

const moment = require("moment");
const { captureAndLogError } = require("../../../errorLogger");

/**
 * Calculates age from a date string in DD-MM-YYYY format
 * @param {string} dobStr - Date of birth string
 * @returns {number} Age in years
 */
const calculateAge = (dobStr) => {
  if (!dobStr) return 0;
  const birthDate = moment(dobStr, "DD-MM-YYYY");
  if (!birthDate.isValid()) return 0;
  return moment().diff(birthDate, "years");
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Create Brisk Certificate by calling the API
 * @param {Object} data - Form data containing customer and vehicle information
 * @returns {Promise<Object>} - API response
 */
// Brisk certificate creation now lives in ./briskCertificate.js so National
// can use it too — it previously sat here and only Reliance could reach it.
const {
  createBriskCertificate,
  downloadBriskPDF,
  uploadBriskCertificate,
  shouldCreateBriskCertificate,
} = require("../../../briskCertificate");

/**
 * Record the two KYC page URLs on the policy.
 *
 * The OVD flow spans two pages that an operator sometimes has to revisit by
 * hand — the "Choose KYC Method" page and the document-upload page it leads
 * to. Both are captured while the automation walks through them and stored on
 * the policy so they can be reopened from the Online Policy view.
 *
 * Never throws: these links are a convenience, and a failure to record them
 * must not fail a job whose form was already submitted.
 */
/**
 * Record the insurer's proposal (referral) number on the policy.
 *
 * The portal issues this the moment it says "Proposal Saved Successfully" —
 * R200826103561 and the like. Up to now it only ever lived in the run's console
 * output and a local variable, so once the run ended nothing tied the policy in
 * our database to the proposal sitting in the insurer's portal.
 *
 * It matters most in the window BEFORE a policy number exists: the proposal is
 * saved first and the policy number only lands once the policy is issued, so
 * this is the single reference anyone chasing a stuck submission has.
 *
 * Never throws. The form is already submitted by the time this runs, and
 * failing the job over a bookkeeping write would throw away real work.
 */
async function saveProposalNumber(proposalNumber, data, jobId = "") {
  if (!proposalNumber) return;

  const policyIdForUpdate = data?._id || data?.policyId;
  if (!policyIdForUpdate) {
    console.warn(
      `[${jobId}] ⚠️ No policy id on the job — proposal ${proposalNumber} not linked.`
    );
    return;
  }

  const { MongoClient } = require("mongodb");
  const client = sharedDb.clientFor(MongoClient, process.env.MONGODB_URI); // the server's open connection when there is one (speed round 4)
  try {
    await client.connect();
    const result = await client
      .db()
      .collection("onlinePolicy")
      .updateOne(
        { _id: policyIdForUpdate },
        { $set: { proposalNumber, updatedAt: new Date() } }
      );
    console.log(
      `[${jobId}] 📝 onlinePolicy.proposalNumber = ${proposalNumber} (matched ${result.matchedCount})`
    );
    // Keep the in-memory copy in step, so later steps in this same run can
    // quote the number without re-reading it.
    data.proposalNumber = proposalNumber;
  } catch (error) {
    console.warn(
      `[${jobId}] ⚠️ Could not save the proposal number: ${error.message}`
    );
  } finally {
    await client.close().catch(() => { });
  }
}

async function saveKycUrls(urls, data, jobId = "") {
  const { ovdUrl, uploadUrl } = urls || {};
  if (!ovdUrl && !uploadUrl) return null;

  const kycUrls = {
    ovdUrl: ovdUrl || null,
    uploadUrl: uploadUrl || null,
    capturedAt: new Date(),
  };

  const policyIdForUpdate = data?._id || data?.policyId;
  if (!policyIdForUpdate) {
    console.warn(`[${jobId}] ⚠️ No policy id on the job — KYC URLs captured but not linked.`);
    return kycUrls;
  }

  const { MongoClient } = require("mongodb");
  const client = sharedDb.clientFor(MongoClient, process.env.MONGODB_URI); // the server's open connection when there is one (speed round 4)
  try {
    await client.connect();
    const result = await client
      .db()
      .collection("onlinePolicy")
      .updateOne(
        { _id: policyIdForUpdate },
        {
          $set: { kycUrls, updatedAt: new Date() },
          // a new attempt's KYC step starts with a clean note — see relianceKycSubmit.js saveKycStatus
          ...(isKycSubmitWaitEnabled() ? { $unset: { kycStatus: "" } } : {}),
        }
      );
    console.log(
      `[${jobId}] 📝 onlinePolicy.kycUrls updated (matched ${result.matchedCount})`
    );
  } catch (error) {
    console.warn(`[${jobId}] ⚠️ Could not save KYC URLs: ${error.message}`);
  } finally {
    await client.close().catch(() => { });
  }

  return kycUrls;
}

/**
 * Merge Reliance and Brisk PDFs, upload to AWS, and update policy
 * @param {string} reliancePdfPath - Path to Reliance PDF file
 * @param {string} briskPdfPath - Path to Brisk PDF file
 * @param {Object} data - Policy data containing _id and other info
 * @returns {Promise<Object>} - Returns merged PDF info with AWS URL
 */
async function mergePDFsAndUpload(reliancePdfPath, briskPdfPath, data) {
  const FormData = require('form-data');
  const axios = require('axios');

  try {
    console.log('📄 Starting PDF merge process...');
    console.log(`📄 Reliance PDF: ${reliancePdfPath}`);
    console.log(`📄 Brisk PDF: ${briskPdfPath}`);

    if (!fs.existsSync(reliancePdfPath)) {
      throw new Error(`Reliance PDF not found: ${reliancePdfPath}`);
    }

    // briskPdfPath is optional: policies WITHOUT PA cover have no Brisk
    // certificate, and the customer's Reliance policy PDF must still be
    // uploaded on its own rather than dropped.
    const hasBrisk = !!briskPdfPath && fs.existsSync(briskPdfPath);
    if (briskPdfPath && !hasBrisk) {
      throw new Error(`Brisk PDF not found: ${briskPdfPath}`);
    }

    const reliancePdfBuffer = fs.readFileSync(reliancePdfPath);
    console.log(`✅ Reliance PDF loaded: ${reliancePdfBuffer.length} bytes`);

    const formData = new FormData();
    formData.append('files', reliancePdfBuffer, {
      filename: 'reliance.pdf',
      contentType: 'application/pdf'
    });

    if (hasBrisk) {
      const briskPdfBuffer = fs.readFileSync(briskPdfPath);
      console.log(`✅ Brisk PDF loaded: ${briskPdfBuffer.length} bytes`);
      formData.append('files', briskPdfBuffer, {
        filename: 'brisk.pdf',
        contentType: 'application/pdf'
      });
    } else {
      console.log('ℹ️  No Brisk certificate (PA cover not selected) — uploading the Reliance policy PDF only.');
    }

    // Call merge-pdf API
    console.log('🔄 Calling merge-pdf API...');
    const mergeResponse = await axios.post(
      'http://192.168.1.7:3010/api/merge-pdf',
      formData,
      {
        // a merge service that does not answer must not hold the job (it hung a finished policy for minutes, and a
        // shutdown then re-queued it); failing here is non-fatal for the callers
        timeout: Number(process.env.MERGE_PDF_TIMEOUT_MS) || 30000,
        headers: {
          ...formData.getHeaders(),
          'clientid': data.userId?.$oid || data.userId || '65a343220a6016a8f93424e7',
          'userid': data.userId?.$oid || data.userId || '65a343220a6016a8f93424e7'
        },
        responseType: 'arraybuffer' // Expect PDF buffer in response
      }
    );

    console.log('✅ PDFs merged successfully');

    // Save merged PDF temporarily
    const mergedPdfPath = path.join(ROOT_DIR, 'temp_merged', `merged_${Date.now()}.pdf`);
    const mergedDir = path.dirname(mergedPdfPath);
    if (!fs.existsSync(mergedDir)) {
      fs.mkdirSync(mergedDir, { recursive: true });
    }
    fs.writeFileSync(mergedPdfPath, mergeResponse.data);
    console.log(`💾 Merged PDF saved temporarily: ${mergedPdfPath}`);

    // Upload merged PDF to AWS S3
    console.log('☁️  Uploading merged PDF to AWS S3...');
    const policyId = data.policyId || data._id?.$oid || data._id || `policy_${Date.now()}`;
    // An issued policy's file is "<policy number>.pdf" (the owner, 2026-11-06), in the policy's own folder; without a
    // number (a link policy not paid yet) the old "<OP id>_merged.pdf".
    const numberStem = policyNumberFileStem(data.policyNumber);
    const mergedFileName = numberStem ? `${numberStem}.pdf` : `${policyId}_merged.pdf`;
    const s3Key = numberStem ? `MergedPolicies/${policyId}/${mergedFileName}` : `MergedPolicies/${policyId}_merged.pdf`;

    const uploadParams = {
      Bucket: process.env.AWS_BUCKET_NAME,
      Key: s3Key,
      Body: fs.readFileSync(mergedPdfPath),
      ContentType: 'application/pdf',
      ACL: 'private' // or 'public-read' depending on your needs
    };

    const s3UploadResult = await s3.upload(uploadParams).promise();
    console.log(`✅ Merged PDF uploaded to S3: ${s3UploadResult.Location}`);

    // Update online policy schema with merged PDF URL using MongoDB directly
    console.log('📝 Updating online policy schema (Direct MongoDB)...');

    // Debug: Log all available keys in data object
    console.log('🔍 DEBUG: Available keys in data:', Object.keys(data));
    console.log('🔍 DEBUG: data._id:', data._id);
    console.log('🔍 DEBUG: data.policyId:', data.policyId);
    console.log('🔍 DEBUG: typeof data._id:', typeof data._id);

    // Extract policy ID - handle MongoDB ObjectId properly
    let policyIdForUpdate;
    if (data._id) {
      // If _id is already a MongoDB ObjectId, use it directly
      policyIdForUpdate = data._id;
    } else if (data.policyId) {
      policyIdForUpdate = data.policyId;
    }

    console.log('🔍 DEBUG: Updating policy with ID:', policyIdForUpdate);

    if (!policyIdForUpdate) {
      console.error('❌ ERROR: No valid policy ID found in data object!');
      console.error('❌ Cannot update policy without ID. Skipping update...');
      return {
        success: true,
        mergedPdfUrl: s3UploadResult.Location,
        s3Key: s3Key,
        fileName: mergedFileName,
        warning: 'Policy not updated - no ID found'
      };
    }

    try {
      const { MongoClient } = require('mongodb');
      const mongoUrl = process.env.MONGODB_URI || 'mongodb://localhost:27017/rayal';

      console.log('🔌 Connecting to MongoDB...');
      console.log('🔗 MongoDB URL:', mongoUrl.replace(/\/\/([^:]+):([^@]+)@/, '//*****:*****@')); // Hide credentials in log

      const client = sharedDb.clientFor(MongoClient, mongoUrl); // the server's open connection when there is one (speed round 4)
      await client.connect();
      console.log('✅ Connected to MongoDB');

      const db = client.db(); // Use database from connection string
      const collection = db.collection('onlinePolicy');

      // Update the policy document
      const result = await collection.updateOne(
        { _id: policyIdForUpdate },
        {
          $set: {
            mergedPolicyPdf: {
              fileName: mergedFileName,
              key: s3Key,
              location: s3UploadResult.Location
            },
            updatedAt: new Date()
          }
        }
      );

      await client.close();
      console.log('✅ MongoDB connection closed');

      if (result.matchedCount === 0) {
        console.warn('⚠️  No policy found with the given ID');
      } else if (result.modifiedCount === 0) {
        console.warn('⚠️  Policy found but not modified (maybe already up to date)');
      } else {
        console.log('✅ Online policy updated with merged PDF');
        console.log(`📊 Matched: ${result.matchedCount}, Modified: ${result.modifiedCount}`);
      }

    } catch (updateError) {
      console.error('⚠️  Failed to update policy via MongoDB:', updateError.message);
      console.error('Stack:', updateError.stack);
    }

    // Clean up temporary merged PDF
    try {
      fs.unlinkSync(mergedPdfPath);
      console.log('🗑️  Temporary merged PDF deleted');
    } catch (cleanupError) {
      console.warn('⚠️  Could not delete temporary file:', cleanupError.message);
    }

    return {
      success: true,
      mergedPdfUrl: s3UploadResult.Location,
      s3Key: s3Key,
      fileName: mergedFileName
    };

  } catch (error) {
    console.error('❌ Error in mergePDFsAndUpload:', error.message);
    throw error;
  }
}


/**
 * Beautifies technical Selenium errors into user-friendly messages
 * @param {Error|string} error - The original error
 * @returns {string} - User-friendly error message
 */
// Reliance error messages now go through the SHARED beautifier in
// lib/errorHandler.js so both the Reliance and National flows save errors in
// the same user-friendly form. The old local copy duplicated the Selenium
// locator mappings and — crucially — had no handling for our own thrown
// messages, so nested text like "Critical Error: X failed: Critical Error: Y"
// was stored raw against the job.
function beautifyError(error) {
  return beautifyErrorShared(error, 'reliance');
}

// Verified Kendo autocomplete fill (Make/Model, RTO city): lib/kendoAutocomplete.js - waits for late lists, ignores "No data" lines,
// searches again when the list stays empty, never picks a line that is not the wanted one, and says which case it was.
const { selectKendoAutocomplete } = require("../../../lib/kendoAutocomplete");
const { fillRelianceRto } = require("../../../lib/relianceRtoPick"); // RTO box: "<city>|<code>" with the hyphen, nearest city as the fallback

async function fillRelianceMultiForm( // [MC] 6
  // data = { username: "TNAGAR2W", password: "Pass@123" }
  data = { username: "rfcpolicy", password: "Pass@123" }
) {
  const jobId = `${data.firstName || "Job"}_${Date.now()}`;
  // [MC] 6: which of the two this run is — the part runner sets policyType to the part's key ("od" / "tp")
  const mcKind = String(data.policyType || "").toLowerCase() === "tp" ? "tp" : "od"; // [MC] 6
  const mcLabel = relianceMultiLabel(mcKind); // [MC] 6
  let jobBrowser = null;
  // Was only ever ASSIGNED (an implicit global), never declared. Declaring it
  // here also lets the finally below decide whether to retain the browser.
  let hadError = false;
  // The two OVD/KYC page URLs, captured as the flow walks through them and
  // saved onto the policy so they can be reopened from the Online Policy view.
  let kycOvdUrl = null;
  let kycUploadUrl = null;
  // KYC fallback (relianceKycFallback.js). `kycStarted` = the run reached DO KYC; `kycAccepted` = Reliance accepted a
  // document (SUBMIT) — a run that is started and not accepted when something ends it is a KYC that did not work.
  let kycStarted = false;
  let kycAccepted = false;
  let kycWindowHandle = null; // the KYC tab (the DO KYC click opens one)
  let kycProposalPageUrl = null; // the View Policy page DO KYC was clicked on — the "Proposal Page" link
  let kycProblem = null; // the last thing in the KYC step that went wrong and was only logged
  let kycShots = null; // the screenshots of the KYC step's errors, kept until we know the KYC failed
  const noteKycError = (text) => (kycShots ? kycShots.noteError(text) : null);
  let driver = null;
  let postSubmissionFailed = false;
  let postSubmissionError = null;
  let postCalculationFailed = false;
  let postCalculationError = null;
  let thisScreenshotUrl = null;
  let thisScreenshotKey = null;
  let documentUploadError = null; // Aadhaar upload to portal failed (non-fatal warning)
  // The issued policy's PDF is already stored on the policy (relianceWalletIssue.js): with no Brisk certificate there is
  // nothing to merge, so the run completes right after it instead of calling the merge service.
  let policyPdfOnPolicy = false;
  // Reliance in three stages (relianceStages.js): proposal -> KYC -> payment. `resume` = what an earlier run already
  // finished for this policy; `stageNow` = the stage this run is in (a failure is recorded on it).
  let resume = { skipProposal: false, skipKyc: false, proposalNumber: null, startAt: "proposal" };
  let stageNow = "proposal";
  let kycProceeded = false; // PROCEED was pressed after the KYC: the KYC tab is closed, the main tab is back
  let paymentDone = null; // "link" (the link was sent) / "wallet" (the CDT payment is issued)
  let paymentProblem = null; // the last thing in the payment step that went wrong and was only logged
  let paymentSkippedByConfig = false; // wallet hold and CDT both switched off: nothing to pay here, as before

  try {
    // === STEP 0: Open this job's own browser window ===
    console.log(`\n🚀 [${jobId}] Starting job...`);

    // Extract clientId from data (handle both string and MongoDB ObjectId format)
    const clientId = data.clientId?.$oid || data.clientId || null;
    console.log(`📋 [${jobId}] Job clientId: ${clientId || 'not specified'}`);

    // A CDT payment that was already submitted for this policy is never run again by itself — checked before any browser
    // opens or any proposal is created at Reliance (relianceWalletIssue.js). The write right before Submit Details is the
    // real guard; this saves a whole run (and a second proposal) when the answer is already known.
    // ISSUED is the exception: its payment is done and only the PDF is left — such a policy is finished (below), nothing
    // is paid again. Every other blocking note refuses.
    let issuedRecovery = null;
    let acceptanceCheck = null; // paid, waiting for Reliance's acceptance: View Policy only, never paid again
    if (isWalletSubmitEnabled()) {
      const gate = await checkSubmitGate(data, jobId);
      const decision = decideAfterGate(gate, {
        recoverEnabled: isWalletRecoverEnabled(),
        proposalNumber: data.proposalNumber || data.proposal_number,
      });
      if (decision.action === "recover") {
        issuedRecovery = decision;
        console.log(
          `♻️ [${jobId}] Policy ${decision.number} was already issued at Reliance (note state issued) — nothing is paid again; only its PDF is fetched, then the run completes.`
        );
      } else if (decision.action === "acceptance-check") {
        acceptanceCheck = decision;
        console.log(
          `🔎 [${jobId}] Proposal ${decision.proposalNumber} was paid and is waiting for Reliance's acceptance — only View Policy is checked; nothing is paid again.`
        );
      } else if (decision.action === "refuse") {
        console.error(`[${jobId}] ⛔ ${decision.message}`);
        return {
          success: false,
          error: decision.message,
          postSubmissionFailed: true,
          stage: "post-submission",
          retryable: false,
          timestamp: new Date(),
        };
      }
    }

    // Straight to a FRESH window — no master session, no profile cloning, no
    // "is the session still alive?" probing.
    //
    // The old route logged in on a HEADLESS master browser first, copied its
    // profile, then opened the real window and logged in again — the captcha
    // was solved twice, the first time where nobody could see it, and any
    // trouble in that invisible step killed the job before the real window
    // ever appeared ("Master session is not active and re-login failed").
    // The login below is the only one that ever mattered.
    // The customer's state, worked out before the window opens (relianceState.js) - a missing or unknown one is said here
    // and stops the run at the State box (a resumed run that skips the proposal never needs it, so it does not stop here).
    console.log(relianceStatePlanLine(planRelianceState(data)));
    // [MC] 10: Reliance OD only. The vehicle's fuel type (the OD form has a Fuel Type box the new-vehicle form fills by itself) is looked up
    // HERE, before any window opens: a data problem is reported at once, in a plain sentence, instead of after a login and a captcha.
    const mcFuelType = mcKind === "od" ? await requireVehicleFuelType(data, { jobId, log: (line) => console.log(line) }) : ""; // [MC] 10
    // [MC] 12: the customer's existing third party policy (number, insurer, dates) is checked HERE too, for the same reason.
    const mcTp = mcKind === "od" ? requireExistingTpDetails(data, { jobId, log: (line) => console.log(line) }) : null; // [MC] 12
    jobBrowser = await createRelianceJobBrowser(jobId);
    driver = jobBrowser.driver;

    // Screen-record this job's own window (no-op unless RECORDING_ENABLED).
    // The server stops it and ships the video in runPolicyJob's finally.
    startRecording(driver, data._jobId, data._attemptNumber || 1, { label: jobId });
    // Hold pressed while a step runs stops it at once; switched off at the payment point (lib/holdStop.js armLiveHold).
    armLiveHold(driver, data);

    // THIS job's portal URL — the hardcoded address is only the fallback for a
    // credential saved without one.
    const relianceLoginUrl =
      data.loginUrl || "https://smartzone.reliancegeneral.co.in/Login/IMDLogin";

    console.log(`🌐 [${jobId}] Logging in as ${data.username}...`);

    // The window is brand new, so it is never already logged in — go straight
    // to the login. Per-job credentials + per-job captcha file: with parallel
    // windows a shared captcha path means jobs solve each other's captcha.
    const loginSuccess = await performLogin(driver, {
      username: data.username,
      password: data.password,
      loginUrl: relianceLoginUrl,
      captchaTag: jobId,
    });
    if (!loginSuccess) {
      // retryable:false — repeating a rejected login only burns the portal's
      // lockout budget. The operator fixes the credential and re-runs.
      throw new Error(
        `[E203] Reliance rejected the login for "${data.username}". Check that user's Reliance username and password.`
      );
    }
    console.log(`✅ [${jobId}] Logged in as ${data.username}`);

    // === STEP 1: Check if cloned session is expired (Legacy check disabled) ===
    // DISABLED as per user request ("i dont want the helth chek process")
    /*
    // This detects if we cloned an expired session and attempts to login on cloned browser
    const credentials = {
      username: data.username || "rfcpolicy",
      password: data.password || "Pass@123",
    };

    const sessionValid = await checkAndRecoverClonedSession(
      driver,
      jobId,
      credentials
    );

    if (!sessionValid) {
      // Session could not be established on cloned browser
      // All login attempts failed, job will retry
      throw new Error(
        "Cloned session login failed after all attempts. Job will retry."
      );
    }
    */
    console.log("⚠️ SKIPPED Session Health Check (User Request)");

    await pageSnapshot.snap(driver, "dashboard", { run: jobId }); // local speed work only (PAGE_SNAPSHOTS)
    // === STEP 1.1: Close popup modal if present ===
    try {
      // Speed round 4: until the popup's close button is on screen, or the Motors menu is on screen and the page has been
      // idle 1.5 s with no popup - at most the old 2 s + 5 s.
      // (speed 2026-12-29) and at once when the page has loaded and Reliance has hidden the popup's close button itself:
      // then no popup comes in this session. A popup that still comes late is closed before the Motors menu is used.
      console.log("Checking for modal close button...");
      const popupLookStarted = Date.now();
      const closeBtn = await relianceSettle.dashboardPopup(driver, 7000);
      console.log(`[speed] dashboard popup look: ${closeBtn ? "popup shown" : "no popup"} after ${Date.now() - popupLookStarted} ms`);
      if (!closeBtn) throw new Error("no popup");
      await driver.executeScript("arguments[0].click();", closeBtn);
      console.log("Modal closed!");
      // (speed 2026-12-29) the idle wait right below runs for both cases - a second one here waited up to 2 s more
    } catch (err) {
      console.log("No modal detected, continuing...");
    }

    // (speed 2026-12-30) the dashboard's own widgets keep asking the server, so this always ran its full 2 s; the Motors
    // menu step below waits for the menu itself (4 attempts), so a short settle is enough
    await relianceSettle.idleOrPause(driver, 800);

    // === STEP 2: wait for Motors menu ===
    const motorsMenu = await driver.wait(
      until.elementLocated(By.id("divMainMotors")),
      30000
    );
    console.log("Motors menu detected!");
    await stopIfHeld(data, "after the login");

    // === Policy already issued: only its PDF is left ===
    // The payment was made by an earlier run (its note says issued). No form, no Pay, no Submit Details — the PDF is fetched
    // from View Policy by the policy number, stored and set on the policy; the steps below the form (Brisk certificate,
    // merge) then run exactly as after a normal payment and the policy completes.
    // === Paid, waiting for Reliance's acceptance (2026-12-28): accepted = finished like an issued policy below ===
    // checkAcceptedPolicy only searches View Policy; the note becomes `issued` only once the policy's PDF downloads.
    // Not accepted yet (or anything unsure) = a post-submission failure, the note unchanged, nothing paid or charged.
    if (acceptanceCheck) {
      try {
        const accepted = await checkAcceptedPolicy({
          driver,
          data,
          jobId,
          proposalNumber: acceptanceCheck.proposalNumber,
          log: (line) => console.log(`[${jobId}] ↳ ${line}`),
          downloadDir:
            jobBrowser?.profileInfo?.downloadDir ||
            path.join(ROOT_DIR, "reliance_pdf", `job_${jobId}`),
        });
        issuedRecovery = { action: "recover", number: accepted.policyNumber };
      } catch (acceptanceErr) {
        if (isAutomationStop(acceptanceErr)) throw acceptanceErr;
        hadError = true;
        const info = await captureErrorScreenshot(driver, acceptanceErr, data, "acceptance-check");
        return {
          success: false,
          error: acceptanceErr.keepMessage ? acceptanceErr.message : info.onPageError || acceptanceErr.message,
          postSubmissionFailed: true,
          stage: "post-submission",
          screenshotUrl: info.screenshotUrl,
          screenshotKey: info.screenshotKey,
        };
      }
    }

    if (issuedRecovery) {
      try {
        const recovered = await recoverIssuedPolicyPdf({
          driver,
          data,
          jobId,
          proposalNumber: data.proposalNumber || data.proposal_number,
          policyNumber: issuedRecovery.number,
          log: (line) => console.log(`[${jobId}] ↳ ${line}`),
          downloadDir:
            jobBrowser?.profileInfo?.downloadDir ||
            path.join(ROOT_DIR, "reliance_pdf", `job_${jobId}`),
          uploadPolicyPdf: uploadPolicyPdfToS3,
        });
        if (recovered.warning && !documentUploadError) documentUploadError = recovered.warning;
        if (recovered.policyNumber) data.policyNumber = recovered.policyNumber; // the merged PDF is named after it
        policyPdfOnPolicy = true; // the policy has its PDF (stored now, or already there)
        await markStage(data, "payment", "completed", { mode: "wallet", proposalNumber: data.proposalNumber || data.proposal_number || null }, { jobId });
        // its own step (the owner, 2026-12-30): the PDF is stored, so Policy download is completed
        await markStage(data, "policy", "completed", { policyNumber: data.policyNumber || issuedRecovery.number || null }, { jobId });
      } catch (recoveryErr) {
        if (isAutomationStop(recoveryErr)) throw recoveryErr;
        // the payment was made earlier: a failure here is a post-submission one, never retried by itself
        hadError = true;
        const info = await captureErrorScreenshot(driver, recoveryErr, data, "recovery-error");
        // (the owner, 2026-12-30) the policy was issued earlier - the PAYMENT is done; only the Policy download failed
        await markStage(data, "payment", "completed", { mode: "wallet", proposalNumber: data.proposalNumber || data.proposal_number || null }, { jobId });
        await markStage(data, "policy", "failed", { policyNumber: issuedRecovery.number || null, error: String((recoveryErr.keepMessage ? recoveryErr.message : info.onPageError || recoveryErr.message) || "").slice(0, 500) }, { jobId });
        return {
          success: false,
          error: recoveryErr.keepMessage ? recoveryErr.message : info.onPageError || recoveryErr.message,
          postSubmissionFailed: true,
          stage: "post-submission",
          screenshotUrl: info.screenshotUrl,
          screenshotKey: info.screenshotKey,
        };
      }
    }

    // === Stages: where this run starts (relianceStages.js). A proposal / KYC an earlier run finished is not done again ===
    if (!issuedRecovery) {
      resume = await loadResumePlan(data, { jobId });
      if (resume.skipProposal) {
        data.proposalNumber = resume.proposalNumber;
        console.log(
          `▶ [${jobId}] Resuming at ${resume.skipKyc ? "the payment (stage 3)" : resume.skipPayment ? "the KYC (stage 2) - KYC only, the payment is done" : "the KYC (stage 2)"} with proposal ${resume.proposalNumber} saved by an earlier run`
        );
      }
    }

    // === The form (STEP 3 to the end of the modal / payment steps) — skipped for a policy that was already issued ===
    if (!issuedRecovery) {
    if (!resume.skipProposal) { // stage 1 - the proposal (part A, the menus and the product)

    // === STEP 3: hover Motors and click Two Wheeler ===
    // Retried with a real visibility wait — on a slow portal the submenu can
    // take longer than any fixed sleep, and clicking a collapsed menu item
    // throws "element not interactable: has no size and location"
    let twoWheelerClicked = false;
    for (let menuAttempt = 1; menuAttempt <= 4 && !twoWheelerClicked; menuAttempt++) {
      try {
        // (speed 2026-12-29) a dashboard popup that came after the popup look would cover the menu: close it first
        if (await relianceSettle.closePopupIfShown(driver)) console.log("Closed the dashboard popup that came late");
        console.log(`Hovering on Motors menu (attempt ${menuAttempt}/4)...`);
        await driver
          .actions({ bridge: true })
          .move({ origin: motorsMenu })
          .perform();

        const twoWheelerLink = await driver.wait(
          until.elementLocated(By.xpath("//li/a[contains(text(),'Two Wheeler')]")),
          10000
        );

        // Wait until the submenu is actually expanded (link visible WITH size)
        await driver.wait(
          async () => {
            try {
              const rect = await twoWheelerLink.getRect();
              return (
                (await twoWheelerLink.isDisplayed()) &&
                rect.width > 0 &&
                rect.height > 0
              );
            } catch (e) {
              return false;
            }
          },
          8000,
          "Two Wheeler submenu did not become visible"
        );

        try {
          await driver
            .actions({ bridge: true })
            .move({ origin: twoWheelerLink })
            .perform();
          await twoWheelerLink.click();
        } catch (clickErr) {
          await driver.executeScript("arguments[0].click();", twoWheelerLink);
        }
        twoWheelerClicked = true;
        console.log(`Clicked Two Wheeler link! (attempt ${menuAttempt})`);
      } catch (menuErr) {
        console.log(
          `⚠️ Motors submenu not ready (attempt ${menuAttempt}/4): ${menuErr.message}`
        );
        await driver.sleep(2500);
      }
    }

    if (!twoWheelerClicked) {
      throw new Error(
        "Motors → Two Wheeler menu never became clickable after 4 attempts (portal slow/unresponsive)"
      );
    }
    // The next step waits for the product dropdown itself (15s) — no long sleep needed
    await driver.sleep(200); // old 1000 (speed round 4)
    // === STEP 4: select "Two Wheeler Package Bundled (Only New Veh.)" ===
    console.log("Selecting Sub Product...");

    // The old way of setting value via javascript might not trigger all events.
    // We will simulate a user clicking the dropdown and selecting an option.

    // 1. Find and click the Kendo dropdown to make the options visible.
    const dropdown = await driver.wait(
      until.elementLocated(
        By.css("span[aria-owns='ddlMotorProducts_listbox']")
      ),
      15000
    );
    await driver.executeScript("arguments[0].scrollIntoView(true);", dropdown);
    await driver.sleep(100); // old 500 - the scroll is instant (speed round 4)
    await dropdown.click();
    await driver.sleep(300); // Wait for dropdown animation (old 1000; the option's own visible-wait follows - speed round 4)

    // [MC] 3: the product of THIS part (RELIANCE_OD_PRODUCT / RELIANCE_TP_PRODUCT), not the bundled one. When it is not
    // configured the run lists what the portal offers and stops here: nothing is chosen, nothing is bought.
    const mcProduct = reliancePartProduct(mcKind); // [MC] 3
    if (!mcProduct) await stopBeforeProduct(driver, { kind: mcKind, jobId }); // [MC] 3

    // 2. Find the specific option in the popup list and click it.
    const optionText = mcProduct; // [MC] 3
    // The options are in a popup, so we search the whole document.
    const optionElement = await driver.wait(
      until.elementLocated(
        By.xpath(`//li[normalize-space(.) = ${xpathLiteral(optionText)}]`) // [MC] 3
      ),
      10000
    );
    await driver.wait(until.elementIsVisible(optionElement), 5000);
    await optionElement.click();

    console.log("Selected product by simulating user click.");
    await relianceSettle.idleOrPause(driver, 2000); // Give time for the API call to be made (until answered, at most the old 2 s - speed round 4).
    // [MC] 5: look at the product before the form is filled (a no-op unless the Breaker is switched on in .env)
    Breaker.checkpoint(`${mcLabel}/product`); // [MC] 5

    console.log("Handling Skip page and checkbox...");

    // === STEP 5: Skip link ===
    try {
      const skipLink = await driver.wait(
        until.elementLocated(
          By.xpath("//a[contains(text(),'Skip To Main Page')]")
        ),
        5000
      );
      await driver.executeScript("arguments[0].click();", skipLink);
      console.log("Clicked 'Skip To Main Page'");
      // Until the main page's vertical code box is there and the page is idle (the lookup right below has no wait of its
      // own); old: a flat 2 s, never longer now (speed round 4)
      await relianceSettle.untilReady(
        driver,
        async () => (await driver.findElements(By.id("ddlobjBranchDetailAgentsHnin"))).length > 0 && (await relianceSettle.portalIdleNow(driver)),
        { capMs: 2000, everyMs: 150, quietMs: 400 }
      );
    } catch (err) {
      console.log("No skip link detected, continuing...");
    }

    // [MC] 7: Reliance OD only. Skip To Main Page opens the "TP Details" box (the customer's TP policy is not held with
    // RGICL): Yes, No, Proceed. Outside the skip-link try above on purpose: a box that does not open is an error, not a "continuing".
    if (mcKind === "od") { // [MC] 7
      await answerTpDetailsDialog(driver, { log: (line) => console.log(line), waitLoader: () => waitForLoaderToDisappear(driver) }); // [MC] 7
    } // [MC] 7

    // ==  vertical code dropdown ===

    try {
      const dropdownInput = await driver.findElement(
        By.id("ddlobjBranchDetailAgentsHnin")
      );

      // Wait until Kendo is initialized
      await driver.wait(async () => {
        return await driver.executeScript(`
          return !!$("#ddlobjBranchDetailAgentsHnin").data("kendoDropDownList");
        `);
      }, 10000);

      // Check current text/value
      const currentValue = await driver.executeScript(`
        var dropdown = $("#ddlobjBranchDetailAgentsHnin").data("kendoDropDownList");
        return dropdown ? dropdown.text() : null;
      `);

      console.log("Current dropdown value:", currentValue);

      if (!currentValue || currentValue.trim() === "Select") {
        await driver.executeScript(`
          var dropdown = $("#ddlobjBranchDetailAgentsHnin").data("kendoDropDownList");
          if (dropdown) {
            dropdown.select(1); // Select first valid option (index 1)
            dropdown.trigger("change");
          }
        `);
        console.log("✅ Selected first option in Kendo dropdown");
      } else {
        console.log("☑️ Dropdown already has a selected value:", currentValue);
      }
    } catch (err) {
      console.error("❌ Could not select Kendo dropdown option:", err.message);
    }

    } // end of: stage 1 part A

    // === STEP 6: Checkbox + iframe form ===
    try {
      if (!resume.skipProposal) { // stage 1 - the proposal (part B, Form 60 and the customer)
      await stopIfHeld(data, "before Form 60");
      // Live 2026-12-10: "Could not find the 'PAN Not Available' checkbox" - the Agency dropdown's change above makes the
      // portal redraw this part of the form, and a slow portal took longer than the old 5 s. Waited for (20 s, and
      // looked for again once if it is replaced while we click). A click TOGGLES it, so it is clicked only while
      // unticked, then read back.
      let panTicked = false;
      for (let tryNo = 1; tryNo <= 2 && !panTicked; tryNo += 1) {
        try {
          const ispCheckbox = await driver.wait(until.elementLocated(By.id("ISPANNotAvailable")), 20000);
          const already = await driver.executeScript("return !!arguments[0].checked;", ispCheckbox);
          if (!already) await driver.executeScript("arguments[0].click();", ispCheckbox);
          panTicked = await driver.wait(
            async () => driver.executeScript("var e = document.getElementById('ISPANNotAvailable'); return !!(e && e.checked);"),
            5000
          ).catch(() => false);
        } catch (e) {
          if (tryNo === 2) throw e;
          console.log(`ISPANNotAvailable not ready yet (${e && e.name}) — looking again`);
        }
      }
      console.log(panTicked ? "Checked ISPANNotAvailable checkbox" : "⚠️ ISPANNotAvailable did not read back as ticked — the Form 60 window decides");

      const iframeEl = await driver.wait(
        until.elementLocated(By.css("#ClientForm60DetailsWindow iframe")),
        10000
      );
      console.log("Modal iframe detected!");

      await driver.switchTo().frame(iframeEl);
      console.log("Switched to modal iframe");

      // Wait for form to be fully loaded (field lookups below have their own waits)
      await waitForLoaderToDisappear(driver);
      await relianceSettle.idleOrPause(driver, 1500); // old: a flat 1.5 s (speed round 4)

      // === Fill mandatory fields with safe methods ===
      console.log("Filling form fields...");

      // Proposer Title — the title chosen on the Online Policy (Mr. / Ms. / Mrs. / M/S, as Reliance spells it), Mr. when
      // none was chosen; read back so a title the portal did not take is reported here, not as a blank field later.
      await selectProposerTitle(driver, data.proposerTitle, {
        select: safeSelectDropdown,
        log: (line) => console.log(line),
      });

      // Name fields
      await safeSendKeys(driver, By.id("FirstName"), data.firstName || "John");
      // await safeSendKeys(driver, By.id("MiddleName"), data.middleName || "M");
      await safeSendKeys(driver, By.id("LastName"), data.lastName || "Doe");

      // DOB - Special handling for date field
      console.log("Filling DOB field...");
      const dobField = await waitForElementAndRetry(
        driver,
        By.id("dob"),
        "sendKeys"
      );
      await driver.executeScript(
        `
        arguments[0].value = '';
        arguments[0].value = '${data.dob || "06-10-2007"}';
        var event = new Event('input', { bubbles: true });
        arguments[0].dispatchEvent(event);
      `,
        dobField
      );

      // Father's details
      await safeSelectDropdown(
        driver,
        "proposerTitle2",
        data.fatherTitle || "Mr."
      );
      await safeSendKeys(
        driver,
        By.name("FatherFirstName"),
        data.fatherName || "Robert"
      );

      // Address fields
      await safeSendKeys(driver, By.id("flat"), data.flatNo || "101");
      await safeSendKeys(driver, By.id("floor"), data.floorNo || "1");
      await safeSendKeys(
        driver,
        By.id("Nameofpremises"),
        data.premisesName || "Sunshine Apartments"
      );
      await safeSendKeys(driver, By.id("block"), data.blockNo || "A");
      await safeSendKeys(driver, By.id("road"), data.road || "MG Road");
      await safeSendKeys(driver, By.id("area"), data.areaAndLocality || data.area || data.locality || "MG Road");

      // === ADDRESS DROPDOWNS - Simplified approach ===
      console.log("Filling address dropdowns...");


      // 1. Select State only (skip dependent dropdowns) - the policy's own State/Union Territory, matched by name and read
      // back (relianceState.js). It used to be data.state || "30", and data.state was "30" (TAMIL NADU) for every policy.
      const chosenState = await selectRelianceState(driver, data, {
        select: safeSelectDropdown,
        log: (line) => console.log(line),
      });
      await relianceSettle.idleOrPause(driver, 2000); // the State's own requests answered; old: a flat 2 s (speed round 4)

      // 2. Use Pincode Search field and select first result
      // (verified with retries — the suggestion list sometimes loads slowly and
      // blind ArrowDown+Enter used to silently miss it ~2/10 runs)
      console.log("Using pincode search field...");
      const pinCodeValue = String(data.pinCode || "614630");
      let pincodeSelected = false;

      for (let pinAttempt = 1; pinAttempt <= 3 && !pincodeSelected; pinAttempt++) {
        console.log(`Pincode attempt ${pinAttempt}/3: typing ${pinCodeValue}...`);
        const pincodeInput = await waitForElementAndRetry(
          driver,
          By.id("pincodesearch"),
          "sendKeys"
        );

        // Clear and re-type with an input event so the autocomplete re-triggers
        await driver.executeScript(
          "arguments[0].value = ''; arguments[0].dispatchEvent(new Event('input', { bubbles: true }));",
          pincodeInput
        );
        await driver.sleep(300);
        await pincodeInput.sendKeys(pinCodeValue);

        // Wait until the suggestion popup actually shows a matching item (up to 12s)
        let suggestionItem = null;
        const suggestionDeadline = Date.now() + 12000;
        while (Date.now() < suggestionDeadline && !suggestionItem) {
          suggestionItem = await driver.executeScript(
            `
            var pin = arguments[0];
            var candidates = document.querySelectorAll(
              '.k-animation-container li, ul.k-list li, .k-list-container li, .ui-autocomplete li'
            );
            for (var i = 0; i < candidates.length; i++) {
              var el = candidates[i];
              if (el.offsetParent !== null && el.textContent && el.textContent.indexOf(pin) !== -1) {
                return el;
              }
            }
            return null;
            `,
            pinCodeValue
          );
          if (!suggestionItem) await driver.sleep(500);
        }

        if (suggestionItem) {
          console.log("Selecting first pincode result from dropdown...");
          try {
            await driver.executeScript("arguments[0].click();", suggestionItem);
          } catch (clickErr) {
            console.log("JS click failed, falling back to keyboard selection...");
            await pincodeInput.sendKeys(Key.ARROW_DOWN);
            await driver.sleep(500);
            await pincodeInput.sendKeys(Key.ENTER);
          }

          await waitForLoaderToDisappear(driver);
          await relianceSettle.idleOrPause(driver, 500, { stableMs: 250 }); // old: a flat 500 ms - now until Reliance is idle, never longer (speed 2026-12-30)
          pincodeSelected = true;
          console.log(`✅ Pincode ${pinCodeValue} selected (attempt ${pinAttempt})`);
        } else {
          console.log(
            `⚠️ No pincode suggestions appeared for "${pinCodeValue}" (attempt ${pinAttempt}), retrying...`
          );
        }
      }

      if (!pincodeSelected) {
        throw new Error(
          `Pincode dropdown showed no results for "${pinCodeValue}" after 3 attempts — cannot continue without address`
        );
      }
      // Read the State box again: only logged - what Reliance does to it when the pincode is of another state is not known yet.
      await checkStateAfterPincode(driver, chosenState, { log: (line) => console.log(line), pinCode: pinCodeValue });

      // Continue with other fields
      // await safeSendKeys(driver, By.id("area"), data.area || "MG Road");

      // Phone fields
      await safeSendKeys(
        driver,
        By.id("mobileno"),
        data.mobile || "8838166045"
      );

      console.log("Filled all main form mandatory fields!");
      await relianceSettle.idleOrPause(driver, 2000); // old: a flat 2 s (speed round 4)

      // === STEP 7: Submit Button ===
      await pageSnapshot.snap(driver, "customer-form-filled", { run: jobId }); // local speed work only (PAGE_SNAPSHOTS)
      console.log("Looking for submit button...");
      await waitForElementAndRetry(driver, By.id("btnSubmit"), "click");
      console.log("Clicked Submit button!");

      // Wait for submission to process (post-submission lookups have 15s waits)
      await waitForLoaderToDisappear(driver);
      await relianceSettle.idleOrPause(driver, 2000); // old: a flat 2 s (speed round 4)
      console.log("Form submission attempted!");

      // Back to main content
      await driver.switchTo().defaultContent();

      // The Form 60 box's Title only counts once Reliance has copied it into the MAIN page's Salutation box (and the
      // Gender that follows from it). One that did not arrive stops the run here, with Reliance's own state, instead of
      // as "Please select Salutation. Please select Gender." at Validate Customer below.
      await verifyMainPageTitle(driver, data.proposerTitle, { log: (line) => console.log(line) });

      // === STEP 8: Handle post-submission elements ===

      console.log("Looking for post-submission elements...");

      } // end of: stage 1 part B
      try {
        if (!resume.skipProposal) { // stage 1 - the proposal (part C, vehicle, covers, Calculate Premium)
        await stopIfHeld(data, "before the vehicle details");
        // // Wait for the Vertical Code dropdown
        // console.log("Waiting for Vertical Code dropdown...");
        // const verticalCodeDropdown = await driver.wait(
        //   until.elementLocated(By.id("ddlobjBranchDetailAgentsHnin")),
        //   15000
        // );
        // console.log("Vertical Code dropdown found!");

        const emailInput = await driver.findElement(By.id("txtEmailID"));
        await emailInput.sendKeys(data?.email);

        // // Click on the dropdown to open it
        // await driver.executeScript(
        //   "arguments[0].click();",
        //   verticalCodeDropdown
        // );
        // await driver.sleep(2000);
        // console.log("Vertical Code dropdown clicked!");

        // Select "GIRNAR FINSERV PRIVATE LIMITED_518898" option
        // console.log("Selecting GIRNAR FINSERV PRIVATE LIMITED_518898...");
        // const girnarOption = await driver.wait(
        //   until.elementLocated(
        //     By.xpath(
        //       "//li[contains(text(), 'GIRNAR FINSERV PRIVATE LIMITED_518898')]"
        //     )
        //   ),
        //   10000
        // );
        // await driver.executeScript("arguments[0].click();", girnarOption);
        // console.log("Selected GIRNAR FINSERV PRIVATE LIMITED_518898!");
        // await driver.sleep(2000);

        // Wait for and click the "Validate Customer" button
        console.log("Looking for Validate Customer button...");
        const validateButton = await driver.wait(
          until.elementLocated(By.id("BtnSaveClientDetails")),
          10000
        );
        await driver.wait(until.elementIsVisible(validateButton), 5000);
        await driver.wait(until.elementIsEnabled(validateButton), 5000);

        await driver.executeScript(
          "arguments[0].scrollIntoView({block: 'center'});",
          validateButton
        );
        await driver.sleep(100); // old 500 - the scroll is instant (speed round 4)

        try {
          await validateButton.click();
        } catch {
          await driver.executeScript("arguments[0].click();", validateButton);
        }
        console.log("Validate Customer button clicked!");

        // Speed round 4: until the 'Customer Already Exists' dialog is on screen, or the portal has answered (idle 0.8 s)
        // without it - at most the old 3 s. The same look below then takes it (or not) exactly as before.
        const customerDialog = await relianceSettle.untilShownOrIdle(
          driver,
          ['div.ui-dialog[aria-describedby="divCustomerAlreadyExist"]'],
          3000
        );

        try {
          const dialog = await driver.wait(
            until.elementLocated(
              By.css(
                'div.ui-dialog[aria-describedby="divCustomerAlreadyExist"]'
              )
            ),
            customerDialog.shown ? 3000 : 100 // the look above already waited (speed round 4)
          );

          if (await dialog.isDisplayed()) {
            console.log("⚠️ 'Customer Already Exists' dialog detected.");

            // Click the "Cancel" button inside the dialog
            const cancelButton = await dialog.findElement(
              By.xpath(".//button/span[text()='Cancel']")
            );
            await cancelButton.click();
            console.log("🚫 Pop-up closed by clicking 'Cancel'.");
          }
        } catch (e) {
          console.log("No pop-up detected, continuing...");
        }

        // Wait for validation to process: the portal idle (old: a flat 3 s, never longer now - speed round 4)
        await relianceSettle.idleOrPause(driver, 3000, { stableMs: 500 });
        console.log("Customer validation attempted!");

        // === STEP 9: Fill Vehicle Details ===
        await pageSnapshot.snap(driver, "vehicle-form", { run: jobId }); // local speed work only (PAGE_SNAPSHOTS)
        console.log("Filling vehicle details...");

        // The Make & Model collector (scripts/relianceCollectModels.js) comes this far with the normal steps above - login,
        // customer, Form 60, Validate Customer - then reads the make/model lists instead of buying: nothing is chosen
        // and nothing is saved at Reliance. A normal run has no such function, so this line is skipped.
        if (typeof data.collectMakeModels === "function") {
          const collected = await data.collectMakeModels(driver);
          return { success: true, collected };
        }

        // Vehicle Make/Model autocomplete (verified with retries)
        console.log("Filling vehicle make/model...");
        const vehicleSearchText = data.vehicleModel
          ? `${data.vehicleMake} ${data.vehicleModel}`
          : "tvs scooty zest";
        await selectKendoAutocomplete(
          driver,
          "VehicleDetailsMakeModel",
          vehicleSearchText,
          {
            label: "Vehicle make/model",
            matchText: data.vehicleModel || vehicleSearchText,
            strict: true, // never "the first line" for another vehicle
            fallbackSearchText: data.vehicleModel ? String(data.vehicleMake || "").trim() : "",
          }
        );

        // [MC] 10: Reliance OD only. The OD form's Fuel Type box — the new-vehicle form fills it by itself, so the full flow never touched it (the owner:
        // "it miss the fuel type"). Chosen from the policy vehicle's own fuel type, read back; every way it can fail has its own sentence.
        if (mcKind === "od") await selectFuelType(driver, { fuelType: mcFuelType, log: (line) => console.log(line), waitLoader: () => waitForLoaderToDisappear(driver) }); // [MC] 10

        // Purchase Date - use data from MongoDB or today's date
        console.log("Filling purchase date...");
        const purchaseDate = data.purchaseDate || new Date().toLocaleDateString("en-GB").split("/").join("-"); // Convert DD/MM/YYYY to DD-MM-YYYY
        const purchaseDateInput = await driver.wait(
          until.elementLocated(By.id("Date_PurchaseVehicle")),
          10000
        );
        await driver.executeScript(
          `
          arguments[0].value = '${purchaseDate}';
          var event = new Event('change', { bubbles: true });
          arguments[0].dispatchEvent(event);
        `,
          purchaseDateInput
        );
        console.log(`Filled purchase date with: ${purchaseDate}`);

        // Registration Date - use data from MongoDB or today's date
        console.log("Filling registration date...");
        const registrationDate = data.registrationDate || new Date().toLocaleDateString("en-GB").split("/").join("-"); // Convert DD/MM/YYYY to DD-MM-YYYY
        const registrationDateInput = await driver.wait(
          until.elementLocated(By.id("Date_RegistrationVehicle")),
          10000
        );
        await driver.executeScript(
          `
          arguments[0].value = '${registrationDate}';
          var event = new Event('change', { bubbles: true });
          arguments[0].dispatchEvent(event);
        `,
          registrationDateInput
        );
        console.log(`Filled registration date with: ${registrationDate}`);

        // Manufacturing Year and Month - Use data from MongoDB
        console.log("Attempting manufacturing year and month selection...");
        try {
          // Try to set values directly using JavaScript
          const manufacturingYear = data.manufacturingYear || 2025;
          const manufacturingMonth = data.manufacturingMonth || "10";

          await driver.executeScript(`
            window.__rayalMfgMonthDone = false; // speed round 4: set when the month step below has run
            // Try to set manufacturing year
            var yearDropdown = document.getElementById('Manufacturing_YearVehicle');
            if (yearDropdown) {
              var kendoYearWidget = $(yearDropdown).data('kendoDropDownList');
              if (kendoYearWidget) {
                // Try to select the year from data, otherwise first available
                var dataSource = kendoYearWidget.dataSource;
                if (dataSource && dataSource.data().length > 0) {
                  var yearValue = '${manufacturingYear}';
                  var foundYear = null;
                  
                  // Search for matching year
                  for (var i = 0; i < dataSource.data().length; i++) {
                    var yearData = dataSource.data()[i];
                    if (yearData.Text === yearValue || yearData.Value === yearValue) {
                      foundYear = yearData;
                      break;
                    }
                  }
                  
                  var selectedYear = foundYear || dataSource.data()[0];
                  kendoYearWidget.value(selectedYear.Value);
                  kendoYearWidget.trigger('change');
                  console.log('Set manufacturing year to:', selectedYear.Text);
                }
              }
            }
            
            // Wait a bit then try to set manufacturing month
            setTimeout(function() {
              var monthDropdown = document.getElementById('Manufacturing_MonthVehicle');
              if (monthDropdown) {
                var kendoMonthWidget = $(monthDropdown).data('kendoDropDownList');
                if (kendoMonthWidget) {
                  var dataSource = kendoMonthWidget.dataSource;
                  if (dataSource && dataSource.data().length > 0) {
                    var monthValue = '${manufacturingMonth}';
                    var foundMonth = null;
                    
                    // Search for matching month
                    for (var i = 0; i < dataSource.data().length; i++) {
                      var monthData = dataSource.data()[i];
                      if (monthData.Text === monthValue || monthData.Value === monthValue) {
                        foundMonth = monthData;
                        break;
                      }
                    }
                    
                    var selectedMonth = foundMonth || dataSource.data()[0];
                    kendoMonthWidget.value(selectedMonth.Value);
                    kendoMonthWidget.trigger('change');
                    console.log('Set manufacturing month to:', selectedMonth.Text);
                  }
                }
              }
              window.__rayalMfgMonthDone = true;
            }, 1000);
          `);

          // Wait for the JavaScript to execute: its month step has run and the portal is idle (old: a flat 3 s, never
          // longer now - speed round 4)
          await relianceSettle.untilReady(
            driver,
            async () => (await driver.executeScript("return window.__rayalMfgMonthDone === true;")) && (await relianceSettle.portalIdleNow(driver)),
            { capMs: 3000, everyMs: 150, quietMs: 300 }
          );
          console.log(
            `Attempted to set manufacturing year to ${manufacturingYear} and month to ${manufacturingMonth} via JavaScript`
          );
        } catch (err) {
          console.log("Error setting manufacturing year/month:", err.message);
        }

        // Check "Is New Vehicle" checkbox
        console.log("Checking 'Is New Vehicle' checkbox...");
        const newVehicleCheckbox = await driver.wait(
          until.elementLocated(By.id("IsNewVehicle")),
          10000
        );
        await driver.executeScript("arguments[0].click();", newVehicleCheckbox);
        console.log("Checked 'Is New Vehicle' checkbox");
        await relianceSettle.idleOrPause(driver, 1000); // old: a flat 1 s (speed round 4)

        // RTO City Location autocomplete (verified with retries — the old blind
        // first-item click was silently missing the selection ~2/10 runs)
        console.log("Filling RTO city location...");
        // code with its hyphen + the policy's city ("aranthangi|tn-55"), the nearest city when Reliance spells it another way (lib/relianceRtoPick.js)
        await fillRelianceRto(driver, data, { By, until });

        // Owner's break: stop right after the RTO is filled so it can be checked by eye.
        // Does nothing unless .env has BREAKER_ENABLED=true and BREAKER_STOP_AT includes "stopthis-location".
        Breaker.checkpoint("stopthis-location");

        // Engine Number
        console.log("Filling engine number...");
        // the number from the policy, set and CONFIRMED - never a made-up default, never left wrong (lib/identityNumber.js)
        await driver.wait(until.elementLocated(By.id("EngineNumberVehicle")), 10000);
        const engineNumber = await enterIdentityNumber(driver, () => driver.findElement(By.id("EngineNumberVehicle")), data.engineNumber, "Engine Number", { mode: "script", log: console.log });
        console.log(`Filled engine number with: ${engineNumber}`);

        // Chassis Number
        console.log("Filling chassis number...");
        await driver.wait(until.elementLocated(By.id("ChasisNumberVehicle")), 10000);
        const chassisNumber = await enterIdentityNumber(driver, () => driver.findElement(By.id("ChasisNumberVehicle")), data.chassisNumber, "Chassis Number", { mode: "script", log: console.log });
        console.log(`Filled chassis number with: ${chassisNumber}`);

        // Set IDV value (FIRST TIME) from formData.idv
        console.log("Setting IDV value (initial) from formData...");
        const idv = Number(String(data.idv || '').replace(/[^0-9]/g, '')) || 0;
        if (idv > 0) {
          await driver.executeScript(`
            try {
              var desired = ${idv};
              // Prefer total #IDVVehicle; fallback to #ActualIDVVehicle
              var totalEl = document.getElementById('IDVVehicle') || document.getElementById('ActualIDVVehicle');
              if (totalEl) {
                totalEl.removeAttribute('readonly');
                totalEl.removeAttribute('disabled');
                try { totalEl.focus(); } catch(e) {}
                totalEl.value = '';
                totalEl.value = String(desired);
                try { totalEl.dispatchEvent(new Event('input', { bubbles: true })); } catch(e) {}
                try { totalEl.dispatchEvent(new Event('keyup', { bubbles: true })); } catch(e) {}
                try { totalEl.dispatchEvent(new Event('change', { bubbles: true })); } catch(e) {}
                try { totalEl.blur && totalEl.blur(); } catch(e) {}
              }
              // Also set Body/Chassis if present to align with validations
              var bodyEl = document.getElementById('txtBodyIDV');
              var chassisEl = document.getElementById('txtChassisIDV');
              if (bodyEl && chassisEl) {
                var minBody = 5000, minChassis = 3000;
                var chassis = Math.max(minChassis, Math.floor(desired * 0.05));
                var body = Math.max(minBody, desired - chassis);
                // Adjust in case body + chassis exceeded desired due to mins
                if (body + chassis !== desired && desired > (minBody + minChassis)) {
                  chassis = desired - body;
                }
                bodyEl.removeAttribute('readonly');
                chassisEl.removeAttribute('readonly');
                bodyEl.value = '';
                chassisEl.value = '';
                bodyEl.value = String(body);
                chassisEl.value = String(chassis);
                try { bodyEl.dispatchEvent(new Event('input', { bubbles: true })); } catch(e) {}
                try { chassisEl.dispatchEvent(new Event('input', { bubbles: true })); } catch(e) {}
                try { bodyEl.dispatchEvent(new Event('change', { bubbles: true })); } catch(e) {}
                try { chassisEl.dispatchEvent(new Event('change', { bubbles: true })); } catch(e) {}
              }
            } catch(e) {}
          `);
          // Verify IDV was set correctly
          const idvCheck = await driver.executeScript(`
            var el = document.getElementById('IDVVehicle') || document.getElementById('ActualIDVVehicle');
            return el ? el.value : null;
          `);
          console.log(`IDV (initial) verification - Expected: ${idv}, Actual: ${idvCheck}`);
        } else {
          console.log('IDV not provided in formData; skipping initial set');
        }

        // Set Discount Rate (use data.discount from server; allowed: 60 or 80; default 60)
        console.log("Setting discount rate...");
        try {
          const discountParsed = Number(String(data.discount ?? '').replace(/[^0-9.-]/g, ''));
          let discountValue = Number.isFinite(discountParsed) ? discountParsed : 60;
          discountValue = discountValue; // clamp to schema enum
          const discountInput = await driver.wait(
            until.elementLocated(By.id("Detariff_Discount_Rate")),
            10000
          );
          await driver.wait(until.elementIsVisible(discountInput), 5000);
          await driver.executeScript(
            "arguments[0].scrollIntoView({block: 'center'});",
            discountInput
          );
          await driver.sleep(100); // old 500 - the scroll is instant (speed round 4)

          // Clear and set discount value
          await driver.executeScript(
            `
            var el = arguments[0];
            el.removeAttribute('readonly');
            el.removeAttribute('disabled');
            el.value = '';
            el.value = String(arguments[1]);
          `,
            discountInput,
            String(discountValue)
          );

          // Trigger input and blur events to call OnChangeofDiscountLoading()
          await driver.executeScript(`
            var el = arguments[0];
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
            el.dispatchEvent(new Event('blur', { bubbles: true }));
            // Also call the onblur function directly if it exists
            if (typeof OnChangeofDiscountLoading === 'function') {
              OnChangeofDiscountLoading();
            }
          `, discountInput);

          console.log(`✅ Discount rate set to: ${discountValue}`);
          await relianceSettle.idleOrPause(driver, 1000); // the change handler's requests answered; old: a flat 1 s (speed round 4)
        } catch (err) {
          console.log("⚠️ Could not set discount rate:", err.message);
        }

        // Click "Get Coverage Details" button
        console.log("Clicking 'Get Coverage Details' button...");
        const getCoverageButton = await driver.wait(
          until.elementLocated(By.id("btnFetchIDV")),
          10000
        );
        await driver.wait(until.elementIsVisible(getCoverageButton), 5000);
        await driver.wait(until.elementIsEnabled(getCoverageButton), 5000);
        await driver.executeScript(
          "arguments[0].scrollIntoView({block: 'center'});",
          getCoverageButton
        );
        await relianceSettle.idleOrPause(driver, 1000); // old: a flat 1 s - the page idle before Get Coverage (speed round 4)

        // Try multiple click methods to ensure the click is registered
        try {
          // First try regular click
          await getCoverageButton.click();
          console.log(
            "Regular click attempted on 'Get Coverage Details' button"
          );
        } catch (e) {
          console.log("Regular click failed, trying JavaScript click...");
          await driver.executeScript(
            "arguments[0].click();",
            getCoverageButton
          );
        }
        // Also try triggering the onclick event directly
        await driver.executeScript(`
          var button = document.getElementById('btnFetchIDV');
          if (button) {
            button.click();
            // Also try calling the onclick function directly
            if (button.onclick) {
              button.onclick();
            }
            // Trigger the FetchIDV function
            if (typeof FetchIDV === 'function') {
              FetchIDV(button, 'InsertMode    ');
            }
          }
        `);

        console.log(
          "Clicked 'Get Coverage Details' button with multiple methods"
        );
        // Wait for the coverage API call: loader-based instead of a blind 5s
        await waitForLoaderToDisappear(driver);
        if (isCoverSettleEnabled()) {
          // The four Get Coverage Details requests answer 1-7 s apart and EVERY answer redraws the cover table and
          // re-ticks PA to Owner Driver. Wait until none is in flight (replaces the blind 1.5 s sleep: a quick
          // portal costs the same), or the opt-out / Helmet / TPPD / Zero Depreciation clicks below get undone.
          const idle = await waitForPortalIdle(driver);
          console.log(
            idle.state === "idle"
              ? `Reliance has finished answering Get Coverage Details (${idle.waitedMs} ms).`
              : `⚠️ Reliance was still busy after ${idle.waitedMs} ms — carrying on.`
          );
        } else {
          await driver.sleep(1500);
        }

        // Reliance answers in #DivCoverDetails with the cover table — or, when it refuses, with ONLY a sentence
        // ("No Discount available for mentioned Details ..."). ChkBox24 can never appear then, so waiting for it
        // below would just burn 10 s and report the wrong thing. Fail here, with the portal's own words.
        if (isCoverDetailsCheckEnabled()) {
          const coverOutcome = await waitForCoverDetails(driver);
          if (coverOutcome.state === "rejected") {
            console.log(`🚩 Reliance refused the cover details: ${coverOutcome.text}`);
            throw new Error(coverDetailsFailureMessage(coverOutcome.text, sentDetails(data)));
          }
        }

        // [MC] 11: Reliance OD only. The cover table must be on the page — the OD page has no PA box, the one waitForCoverDetails counts as "loaded" —
        // and when it is not, the run says why in Reliance's own words instead of failing later with a missing Helmet box.
        if (mcKind === "od") await requireCoverTable(driver, { log: (line) => console.log(line) }); // [MC] 11

        // PA to Owner Driver Handling
        const isCompanyPA = data.paCover === true && (String(data.paCoverCompany).toLowerCase() === "company" || String(data.paCoverCompany).toLowerCase() === "reliance");

        // [MC] 8: Reliance OD only. The OD form has no PA Cover (no PA to Owner Driver box, no opt-out question, no nominee), so the
        // PA block below is skipped. `isCompanyPA` above stays OUTSIDE it: the nominee block and the last PA check use it later.
        if (mcKind !== "od") { // [MC] 8
        console.log("Checking PA to Owner Driver checkbox state...");
        const paOwnerDriverCheckbox = await ownerPa.findPaBox(driver); // null = Reliance does not offer the cover here
        if (!paOwnerDriverCheckbox && isCompanyPA) throw new Error(ownerPa.paNotOfferedMessage(data));
        const isChecked = paOwnerDriverCheckbox ? await paOwnerDriverCheckbox.isSelected() : false;
        console.log(`Current checkbox state: ${isChecked}, Wanted PA: ${isCompanyPA}`);

        let modalOpened = false;

        if (isCompanyPA) {
          if (!isChecked) {
            console.log("PA wanted but not checked. Clicking checkbox...");
            await driver.executeScript("arguments[0].click();", paOwnerDriverCheckbox);
            modalOpened = true;
            // Until the PA question (valid Driving License? Yes / No) is on screen; old: a flat 2 s (speed round 4)
            await relianceSettle.untilShown(driver, [ownerPa.LICENCE_YES_CSS, ownerPa.LICENCE_NO_CSS], { capMs: 2000, everyMs: 150, quietMs: 200 });
          } else {
            console.log("PA already checked. Not clicking checkbox as per user manual.");
          }
        } else if (!paOwnerDriverCheckbox) {
          console.log("PA not wanted and Reliance shows no PA box - nothing to switch off.");
        } else {
          // paCover is false - only click if we want to explicitly opt-out/No in modal
          console.log("PA not wanted. Clicking checkbox to handle opt-out...");
          await driver.executeScript("arguments[0].click();", paOwnerDriverCheckbox);
          modalOpened = true;
          // Until the PA question (valid Driving License? Yes / No) is on screen; old: a flat 2 s (speed round 4)
          await relianceSettle.untilShown(driver, [ownerPa.LICENCE_YES_CSS, ownerPa.LICENCE_NO_CSS], { capMs: 2000, everyMs: 150, quietMs: 200 });
        }

        // Wait for modal to open and click "Yes" or "No" checkbox ONLY if we triggered it
        if (modalOpened) {
          console.log("Waiting for PA to Owner Driver modal...");
          try {
            if (isCompanyPA) {
              // If PA Cover is with Reliance/Company, we must have valid DL (Yes)
              console.log("PA Cover with Company enabled. Clicking 'Yes' for valid DL...");
              const yesCheckbox = await driver.wait(
                until.elementLocated(By.css(ownerPa.LICENCE_YES_CSS)),
                5000
              );
              await driver.executeScript("arguments[0].click();", yesCheckbox);
              console.log("✅ Clicked 'Yes' checkbox in PA to Owner Driver modal");
            } else {
              // PA not wanted: Click 'No'
              console.log("Clicking 'No' checkbox in PA to Owner Driver modal...");
              const noCheckbox = await driver.wait(
                until.elementLocated(By.css(ownerPa.LICENCE_NO_CSS)),
                5000
              );
              await driver.executeScript("arguments[0].click();", noCheckbox);
              console.log("Clicked 'No' checkbox in PA to Owner Driver modal");
              if (!(await ownerPa.closeLicenceQuestions(driver))) console.log("⚠️ The 'valid Driving License?' question is still open.");
            }
            await relianceSettle.idleOrPause(driver, 1000); // the answer's requests done; old: a flat 1 s (speed round 4)
          } catch (err) {
            console.log("No modal appeared or error handling modal:", err.message);
          }
        }

        if (isCompanyPA) {
          const terms = await ownerPa.setPaTerms(driver, data);
          if (!terms.ok) throw new Error(terms.error);
          if (terms.tenure) console.log(`✅ PA cover Tenure ${terms.tenure} year(s), Sum Insured ${terms.sum || ownerPa.SUM_INSURED}`);
        }

        // No PA cover with Reliance: do not take the opt-out above on trust — a late answer from Reliance re-ticks
        // PA. Read the box; if it is ticked again, do the portal's opt-out again. Stop here rather than go on to buy
        // a policy with PA cover (and be refused for a missing nominee).
        if (!isCompanyPA && isCoverSettleEnabled()) {
          const paOff = await ensureOwnerDriverPaOff(driver);
          if (!paOff.ok) throw new Error(ownerDriverPaStillOnMessage(paOff));
          if (paOff.redone > 0) console.log(`PA to Owner Driver had to be switched off again (${paOff.redone}x).`);
        }
        } // [MC] 8: end of the PA block that Reliance OD skips

        // Uncheck Helmet Cover checkbox
        console.log("Unchecking Helmet Cover checkbox...");
        const helmetCoverCheckbox = await driver.wait(
          until.elementLocated(By.id("ChkBox500")),
          10000
        );
        await driver.executeScript(
          "arguments[0].click();",
          helmetCoverCheckbox
        );
        console.log("Unchecked Helmet Cover checkbox");
        await relianceSettle.idleOrPause(driver, 1000); // old: a flat 1 s (speed round 4)

        // Set TPPD Limit if restriction enabled (select 6000)
        try {
          if (data.tppdRestrict === true || data.tppdRestrict === "true") {
            console.log("TPPD restrict enabled. Selecting 6000 in TPPD dropdown...");

            // First, try using Kendo DropDownList API directly
            const kendoResult = await driver.executeScript(`
              try {
                var widget = $("#ddlTPPDLimit").data("kendoDropDownList");
                if (widget && widget.dataSource && widget.dataSource.data().length) {
                  var ds = widget.dataSource.data();
                  var target = null;
                  for (var i = 0; i < ds.length; i++) {
                    var item = ds[i];
                    var text = String(item.Text || item.text || "").replace(/,/g,"").trim();
                    var value = String(item.Value || item.value || "").replace(/,/g,"").trim();
                    if (text === "6000" || value === "6000" || text.indexOf("6000") !== -1) {
                      target = item;
                      break;
                    }
                  }
                  if (target) {
                    widget.value(target.Value || target.value);
                    widget.trigger("change");
                    return { ok: true, method: "kendo", text: target.Text || target.text, value: target.Value || target.value };
                  }
                  // fallback: select second option (index 1)
                  if (ds.length > 1) {
                    widget.select(1);
                    widget.trigger("change");
                    var sel = widget.dataItem(widget.select());
                    return { ok: true, method: "kendo_index", text: sel && (sel.Text || sel.text), value: sel && (sel.Value || sel.value) };
                  }
                }
                return { ok: false, method: "kendo", reason: "widget or item not found" };
              } catch (e) {
                return { ok: false, method: "kendo", error: e && e.message };
              }
            `);

            if (!kendoResult || !kendoResult.ok) {
              console.log("Kendo API select failed or not available, falling back to UI click...", kendoResult);

              const tppdDropdown = await driver.wait(
                until.elementLocated(
                  By.css("span[aria-owns='ddlTPPDLimit_listbox']")
                ),
                10000
              );
              await driver.executeScript(
                "arguments[0].scrollIntoView({block: 'center'});",
                tppdDropdown
              );
              await driver.sleep(500);
              await driver.executeScript("arguments[0].click();", tppdDropdown);
              await driver.sleep(1000);

              // Try clicking the second item in the listbox first, then text fallbacks
              let optionEl = null;
              const xpaths = [
                "//ul[@id='ddlTPPDLimit_listbox']/li[2]",
                "//li[normalize-space(text())='6000']",
                "//li[normalize-space(text())='6,000']",
                "//li[contains(normalize-space(text()), '6000')]",
              ];
              for (const xp of xpaths) {
                try {
                  optionEl = await driver.wait(
                    until.elementLocated(By.xpath(xp)),
                    2000
                  );
                  break;
                } catch { }
              }

              if (optionEl) {
                await driver.executeScript("arguments[0].click();", optionEl);
                console.log("Selected TPPD limit via UI (second item or 6000 match)");
                await driver.sleep(500);
              } else {
                console.log("Could not locate 6000 option in TPPD dropdown list");
              }
            } else {
              console.log("Selected TPPD limit: 6000 via Kendo API");
            }
          } else {
            console.log("TPPD restrict not enabled. Leaving default TPPD limit.");
          }
        } catch (err) {
          console.log("Could not set TPPD limit:", err.message);
        }

        // Return To Invoice / Engine Protector (owner, 2026-12-29): above Nil Depreciation on Reliance's Add-On Covers.
        // Ticked when the policy asks, its rate typed and read back; a missing add-on or another rate stops the run
        // here (nothing saved, nothing paid). Not asked = not touched (reliance/relianceAddons.js).
        {
          const addonsSet = await applyRelianceAddons(driver, data);
          if (!addonsSet.ok) throw new Error(addonsSet.error);
        }

        // Ensure Zero Depreciation is checked when enabled in data
        try {
          if (data.zeroDepreciation === true || data.zeroDepreciation === "true") {
            console.log("Zero Depreciation enabled. Ensuring checkbox is checked...");
            const zeroDepCheckbox = await driver.wait(
              until.elementLocated(By.id("ChkBox10")),
              10000
            );
            const isChecked = await zeroDepCheckbox.isSelected();
            if (!isChecked) {
              await driver.executeScript("arguments[0].click();", zeroDepCheckbox);
              console.log("Checked Zero Depreciation (Nil Depreciation) checkbox");
              await relianceSettle.idleOrPause(driver, 1000, { stableMs: 250 }); // old: a flat 1000 ms - now until Reliance is idle, never longer (speed 2026-12-30)
            } else {
              console.log("Zero Depreciation already checked");
            }

            // Fill Nil Depreciation Rate if provided
            if (data.zeroDepreciationPercentage) {
              console.log(`Filling Zero Depreciation Percentage: ${data.zeroDepreciationPercentage}`);
              const zeroDepRateInput = await driver.wait(
                until.elementLocated(By.id("txtNilDepriciationRate")),
                10000
              );
              await driver.executeScript(
                `
                arguments[0].value = '${data.zeroDepreciationPercentage}';
                var event = new Event('input', { bubbles: true });
                arguments[0].dispatchEvent(event);
                var changeEvent = new Event('change', { bubbles: true });
                arguments[0].dispatchEvent(changeEvent);
                var blurEvent = new Event('blur', { bubbles: true });
                arguments[0].dispatchEvent(blurEvent);
                if (typeof validateNildepriciation === 'function') {
                  validateNildepriciation();
                }
              `,
                zeroDepRateInput
              );
              console.log("Filled Zero Depreciation Percentage and triggered validation");
            }
            await relianceSettle.idleOrPause(driver, 500, { stableMs: 250 }); // old: a flat 500 ms - now until Reliance is idle, never longer (speed 2026-12-30)
          } else {
            console.log("Zero Depreciation not requested. Leaving as-is.");
          }
        } catch (err) {
          console.log("Could not toggle Zero Depreciation checkbox or set percentage:", err.message);
        }

        // Owner's break (2026-12-29): stop inside the cover details - PA, Helmet, TPPD and Zero Depreciation done - so
        // the add-ons (Return to Invoice, Engine Protection) can be looked at on the portal by eye.
        // Does nothing unless .env has BREAKER_ENABLED=true and BREAKER_STOP_AT includes "stopthis-cover".
        Breaker.checkpoint("stopthis-cover");

        // [MC] 12: Reliance OD only. The customer's existing third party policy (plan steps 23-26): the panel is opened only if it is collapsed, then
        // the number, the insurer and the two dates. The full flow has nothing here; the OD run goes on from it to the end — financier, address,
        // Calculate Premium, Save, the KYC upload, Pending Quotes, Pay — with the full flow's own lines.
        if (mcKind === "od") await fillExistingTpPolicy(driver, { tp: mcTp, log: (line) => console.log(line), waitLoader: () => waitForLoaderToDisappear(driver) }); // [MC] 12

        // IDV was already set before "Get Coverage Details" - skipping duplicate set
        console.log("Skipping duplicate IDV set (already set before Get Coverage Details)");


        // === FINANCIER FIELDS HANDLING ===
        // Fill financier details BEFORE "Is Registration Address Same" checkbox
        console.log("Handling financier fields...");

        if (data.hasFinancier) {
          console.log("Vehicle has financier, checking VehicleHypothicated checkbox...");

          try {
            const vehicleHypothicatedCheckbox = await driver.wait(
              until.elementLocated(By.id("VehicleHypothicated")),
              10000
            );

            // Check if already checked
            const isAlreadyChecked = await vehicleHypothicatedCheckbox.isSelected();
            if (!isAlreadyChecked) {
              await driver.executeScript("arguments[0].click();", vehicleHypothicatedCheckbox);
              console.log("Checked VehicleHypothicated checkbox");
            } else {
              console.log("VehicleHypothicated checkbox already checked");
            }

            // Trigger the VehicleHypothicate() function to show financier fields
            await driver.executeScript(`
              if (typeof VehicleHypothicate === 'function') {
                VehicleHypothicate();
              }
            `);
            console.log("Triggered VehicleHypothicate() function");
            await relianceSettle.idleOrPause(driver, 2000, { stableMs: 250 }); // old: a flat 2000 ms - now until Reliance is idle, never longer (speed 2026-12-29)

            // Force financier sections to be visible
            await driver.executeScript(`
              var finTypeDiv = document.getElementById('DivFinancierType');
              var finNameDiv = document.getElementById('DivFinancierName');
              var finAddressDiv = document.getElementById('DivFinancierAddress');
              
              if (finTypeDiv) {
                finTypeDiv.style.display = 'block';
                finTypeDiv.style.visibility = 'visible';
              }
              if (finNameDiv) {
                finNameDiv.style.display = 'block';
                finNameDiv.style.visibility = 'visible';
              }
              if (finAddressDiv) {
                finAddressDiv.style.display = 'block';
                finAddressDiv.style.visibility = 'visible';
              }
            `);
            console.log("Forced financier sections to be visible");
            await relianceSettle.idleOrPause(driver, 1000, { stableMs: 250 }); // old: a flat 1000 ms - now until Reliance is idle, never longer (speed 2026-12-29)

            // Select Financier Type (default to Hypothecated)
            console.log(`Selecting financier type...`);
            const finTypeResult = await driver.executeScript(`
              try {
                var map = {
                  'HYPOTHECATED': 1, 'HYPOTHECATE': 1, 'HYPOTHECATION': 1,
                  'HYPOTHECATED/HP/LEASE': 1, 'HIRE PURCHASE': 2,
                  'LEASE AGREEMENT': 3, 'MORTGAGE': 5
                };
                var raw = '${(data.financierType || '').toString().trim().toUpperCase()}';
                var input = raw.replace(/HYPOTE?I?CAL|HYPOTEICAL|HYPOTHETICAL/g, 'HYPOTHECATED');
                var val = map[input] || 1;
                var w = $("#FinancierType").data("kendoDropDownList");
                if (w) {
                  w.value(String(val));
                  w.trigger('change');
                  return { ok: true, value: val };
                }
                return { ok: false, reason: 'widget not found' };
              } catch(e) { return { ok: false, error: e && e.message }; }
            `);
            console.log("Financier type select result:", finTypeResult);
            await relianceSettle.idleOrPause(driver, 600, { stableMs: 250 }); // old: a flat 600 ms - now until Reliance is idle, never longer (speed 2026-12-29)

            // Fill Financier Name - Enter text and select FIRST result
            if (data.financierName) {
              console.log(`Filling financier name: ${data.financierName}`);

              // Force field to be visible and enabled
              await driver.executeScript(`
                var input = document.getElementById('AutoFinancierName');
                if (input) {
                  input.style.display = 'block';
                  input.style.visibility = 'visible';
                  input.removeAttribute('disabled');
                  input.removeAttribute('readonly');
                  var parent = input.parentElement;
                  while (parent && parent.tagName !== 'BODY') {
                    if (parent.style) {
                      parent.style.display = '';
                      parent.style.visibility = 'visible';
                    }
                    parent = parent.parentElement;
                  }
                }
              `);

              const financierNameInput = await driver.wait(
                until.elementLocated(By.id("AutoFinancierName")),
                10000
              );

              await driver.executeScript(
                "arguments[0].scrollIntoView({block: 'center'});",
                financierNameInput
              );
              await relianceSettle.idleOrPause(driver, 500, { stableMs: 250 }); // old: a flat 500 ms - now until Reliance is idle, never longer (speed 2026-12-29)

              // Clear and type the financier name
              await driver.executeScript("arguments[0].value = '';", financierNameInput);
              await relianceSettle.idleOrPause(driver, 300, { stableMs: 250 }); // old: a flat 300 ms - now until Reliance is idle, never longer (speed 2026-12-29)
              await driver.executeScript("arguments[0].click();", financierNameInput);
              await relianceSettle.idleOrPause(driver, 300, { stableMs: 250 }); // old: a flat 300 ms - now until Reliance is idle, never longer (speed 2026-12-29)

              await financierNameInput.sendKeys(data.financierName);
              // (speed 2026-12-29) old: a flat 1.5 s here and 3 s after the events below - now one wait for the list itself

              // Trigger autocomplete events
              await driver.executeScript(`
                var input = arguments[0];
                input.dispatchEvent(new Event('input', { bubbles: true }));
                input.dispatchEvent(new Event('keyup', { bubbles: true }));
                input.dispatchEvent(new Event('change', { bubbles: true }));
              `, financierNameInput);
              console.log(`Typed financier name: ${data.financierName}`);

              // Wait for autocomplete dropdown
              // until the list's first line is on screen AND Reliance has had no request running for 0.4 s (the events above can
              // start a second search a moment later; its answer redraws the list) - at most the old 1.5 s + 3 s
              await relianceSettle.untilReady(
                driver,
                async () =>
                  (await driver.executeScript(
                    "var li = document.querySelector('#AutoFinancierName_listbox li'); return !!(li && li.offsetParent !== null && li.textContent.trim());"
                  )) && (await relianceSettle.portalIdleNow(driver)),
                { capMs: 4500, everyMs: 150, quietMs: 400 }
              );

              // Select FIRST result from dropdown
              let selected = false;
              try {
                const firstItem = await driver.wait(
                  until.elementLocated(By.xpath("//ul[@id='AutoFinancierName_listbox']/li[1]")),
                  5000
                );
                await driver.wait(until.elementIsVisible(firstItem), 3000);
                await driver.executeScript("arguments[0].click();", firstItem);
                console.log("✅ Selected FIRST financier name from dropdown");
                selected = true;
              } catch (e) {
                console.log("Dropdown not visible, trying keyboard selection...");
                try {
                  await financierNameInput.sendKeys(Key.ARROW_DOWN);
                  await driver.sleep(300);
                  await financierNameInput.sendKeys(Key.ENTER);
                  console.log("✅ Selected FIRST financier via keyboard");
                  selected = true;
                } catch (e2) {
                  console.log("Keyboard failed, trying Kendo API...");
                  await driver.executeScript(`
                    try {
                      var widget = $("#AutoFinancierName").data("kendoAutoComplete");
                      if (widget && widget.dataSource && widget.dataSource.data().length > 0) {
                        var firstItem = widget.dataSource.data()[0];
                        widget.value(firstItem.FinancierName || firstItem.text || firstItem);
                        widget.trigger('change');
                      }
                    } catch(e) {}
                  `);
                  selected = true;
                }
              }

              if (selected) {
                await relianceSettle.idleOrPause(driver, 1000, { stableMs: 250 }); // old: a flat 1000 ms - now until Reliance is idle, never longer (speed 2026-12-29)
                await driver.executeScript(`
                  if (typeof ValidateFinancierName === 'function') {
                    try { ValidateFinancierName(); } catch(e) {}
                  }
                `);
                console.log("Triggered ValidateFinancierName() function");
                await relianceSettle.idleOrPause(driver, 1000, { stableMs: 250 }); // old: a flat 1000 ms - now until Reliance is idle, never longer (speed 2026-12-29)
              }
            } else {
              console.log("No financier name provided");
            }

            // Fill Financier Address
            if (data.financierAddress) {
              console.log(`Filling financier address: ${data.financierAddress}`);

              // SAVE the financier name value BEFORE touching the address field
              const savedFinancierName = await driver.executeScript(`
                var finNameField = document.getElementById('AutoFinancierName');
                return finNameField ? finNameField.value : '';
              `);
              console.log(`💾 Saved financier name before address fill: ${savedFinancierName}`);

              await relianceSettle.idleOrPause(driver, 1500, { stableMs: 250 }); // old: a flat 1500 ms - now until Reliance is idle, never longer (speed 2026-12-29)

              // Force address field to be visible and enabled
              await driver.executeScript(`
                var input = document.getElementById('FinancierAddressVehicle');
                if (input) {
                  input.style.display = 'block';
                  input.style.visibility = 'visible';
                  input.removeAttribute('disabled');
                  input.removeAttribute('readonly');
                  var parent = input.parentElement;
                  while (parent && parent.tagName !== 'BODY') {
                    if (parent.style) {
                      parent.style.display = '';
                      parent.style.visibility = 'visible';
                    }
                    parent = parent.parentElement;
                  }
                }
              `);

              const financierAddressInput = await driver.wait(
                until.elementLocated(By.id("FinancierAddressVehicle")),
                10000
              );

              await driver.executeScript(
                "arguments[0].scrollIntoView({block: 'center'});",
                financierAddressInput
              );
              await relianceSettle.idleOrPause(driver, 500, { stableMs: 250 }); // old: a flat 500 ms - now until Reliance is idle, never longer (speed 2026-12-29)

              // Clear and fill using JavaScript
              await driver.executeScript(`
                var el = arguments[0];
                el.removeAttribute('readonly');
                el.removeAttribute('disabled');
                el.value = '';
              `, financierAddressInput);

              await relianceSettle.idleOrPause(driver, 500, { stableMs: 250 }); // old: a flat 500 ms - now until Reliance is idle, never longer (speed 2026-12-29)
              await financierAddressInput.sendKeys(data.financierAddress);
              console.log(`✅ Filled financier address: ${data.financierAddress}`);

              // RESTORE financier name immediately after typing address
              await driver.executeScript(`
                var finNameField = document.getElementById('AutoFinancierName');
                var savedName = arguments[0];
                if (finNameField && savedName && !finNameField.value) {
                  finNameField.value = savedName;
                  var widget = $(finNameField).data('kendoAutoComplete');
                  if (widget) {
                    widget.value(savedName);
                  }
                  console.log('🔄 Restored financier name after address input');
                }
              `, savedFinancierName);

              await relianceSettle.idleOrPause(driver, 800, { stableMs: 250 }); // old: a flat 800 ms - now until Reliance is idle, never longer (speed 2026-12-29)

              // Trigger events WITHOUT blur to prevent form refresh/hiding fields
              await driver.executeScript(`
                var el = arguments[0];
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
                // DO NOT trigger blur() as it may cause form to refresh and hide other fields
              `, financierAddressInput);

              // RESTORE financier name again after triggering events
              await driver.executeScript(`
                var finNameField = document.getElementById('AutoFinancierName');
                var savedName = arguments[0];
                if (finNameField && savedName && !finNameField.value) {
                  finNameField.value = savedName;
                  var widget = $(finNameField).data('kendoAutoComplete');
                  if (widget) {
                    widget.value(savedName);
                  }
                  console.log('🔄 Restored financier name after address events');
                }
              `, savedFinancierName);

              await relianceSettle.idleOrPause(driver, 1000, { stableMs: 250 }); // old: a flat 1000 ms - now until Reliance is idle, never longer (speed 2026-12-29)

              // Re-trigger VehicleHypothicate() to ensure all financier fields remain visible
              // BUT preserve the financier name value before calling it
              await driver.executeScript(`
                // Save the current financier name value BEFORE VehicleHypothicate
                var finNameField = document.getElementById('AutoFinancierName');
                var savedFinancierName = finNameField ? finNameField.value : '';
                
                if (typeof VehicleHypothicate === 'function') {
                  try {
                    VehicleHypothicate();
                  } catch(e) {
                    console.log('Error re-triggering VehicleHypothicate:', e);
                  }
                }
                
                // Immediately restore the financier name value AFTER VehicleHypothicate
                if (finNameField && savedFinancierName) {
                  finNameField.value = savedFinancierName;
                  // Also update the Kendo widget if present
                  var widget = $(finNameField).data('kendoAutoComplete');
                  if (widget) {
                    widget.value(savedFinancierName);
                  }
                }
              `);
              await relianceSettle.idleOrPause(driver, 1000, { stableMs: 250 }); // old: a flat 1000 ms - now until Reliance is idle, never longer (speed 2026-12-29)

              // Re-ensure all form fields are still visible after address fill
              await driver.executeScript(`
                // Ensure financier name field and its container are visible
                var finNameInput = document.getElementById('AutoFinancierName');
                var finNameDiv = document.getElementById('DivFinancierName');
                if (finNameInput) {
                  finNameInput.style.display = 'block';
                  finNameInput.style.visibility = 'visible';
                  var parent = finNameInput.closest('div, form, fieldset, tr, td');
                  while (parent && parent.tagName !== 'BODY') {
                    if (parent.style) {
                      parent.style.display = '';
                      parent.style.visibility = 'visible';
                    }
                    parent = parent.parentElement;
                  }
                }
                if (finNameDiv) {
                  finNameDiv.style.display = 'block';
                  finNameDiv.style.visibility = 'visible';
                }
                
                // Ensure financier type field is visible
                var finTypeDiv = document.getElementById('DivFinancierType');
                if (finTypeDiv) {
                  finTypeDiv.style.display = 'block';
                  finTypeDiv.style.visibility = 'visible';
                }
                
                // Ensure vehicle details section is still visible
                var vehicleSection = document.getElementById('VehicleDetailsMakeModel');
                if (vehicleSection) {
                  var parent = vehicleSection.closest('div, form, fieldset');
                  if (parent) {
                    parent.style.display = '';
                    parent.style.visibility = 'visible';
                  }
                }
                
                // Ensure IDV fields are visible
                var idvField = document.getElementById('IDVVehicle') || document.getElementById('ActualIDVVehicle');
                if (idvField) {
                  var idvParent = idvField.closest('div, form, fieldset');
                  if (idvParent) {
                    idvParent.style.display = '';
                    idvParent.style.visibility = 'visible';
                  }
                }
                
                // Ensure discount field is visible
                var discountField = document.getElementById('Detariff_Discount_Rate');
                if (discountField) {
                  var discountParent = discountField.closest('div, form, fieldset');
                  if (discountParent) {
                    discountParent.style.display = '';
                    discountParent.style.visibility = 'visible';
                  }
                }
              `);
              await relianceSettle.idleOrPause(driver, 500, { stableMs: 250 }); // old: a flat 500 ms - now until Reliance is idle, never longer (speed 2026-12-29)

              // Wait for any loaders to disappear that might have been triggered
              await waitForLoaderToDisappear(driver);

              // Verify financier name field is still visible and restore if needed
              try {
                // First, get the current value to preserve it (use original as fallback)
                let currentFinNameValue = '';
                try {
                  currentFinNameValue = await driver.executeScript(`
                    var field = document.getElementById('AutoFinancierName');
                    return field ? field.value : '';
                  `);
                } catch (e) {
                  // If we can't get the value, use the original from data
                  currentFinNameValue = data.financierName || '';
                }

                // If value is empty, use original from data
                if (!currentFinNameValue && data.financierName) {
                  currentFinNameValue = data.financierName;
                }

                const financierNameField = await driver.findElement(By.id("AutoFinancierName"));
                const isFinNameVisible = await financierNameField.isDisplayed();
                if (!isFinNameVisible) {
                  console.log("⚠️ Financier name field hidden after address fill, attempting to restore...");
                  await driver.executeScript(`
                    var field = document.getElementById('AutoFinancierName');
                    var finNameDiv = document.getElementById('DivFinancierName');
                    var savedValue = arguments[0];
                    if (field) {
                      field.style.display = 'block';
                      field.style.visibility = 'visible';
                      field.removeAttribute('disabled');
                      field.removeAttribute('readonly');
                      // Restore the value if it was cleared
                      if (!field.value && savedValue) {
                        field.value = savedValue;
                        // Trigger Kendo autocomplete to update if needed
                        var widget = $(field).data('kendoAutoComplete');
                        if (widget) {
                          widget.value(savedValue);
                          widget.trigger('change');
                        }
                      }
                      var parent = field.closest('div, form, fieldset, tr, td');
                      while (parent && parent.tagName !== 'BODY') {
                        if (parent.style) {
                          parent.style.display = '';
                          parent.style.visibility = 'visible';
                        }
                        parent = parent.parentElement;
                      }
                    }
                    if (finNameDiv) {
                      finNameDiv.style.display = 'block';
                      finNameDiv.style.visibility = 'visible';
                    }
                  `, currentFinNameValue);
                  await driver.sleep(500);
                } else {
                  // Even if visible, ensure the value is preserved
                  await driver.executeScript(`
                    var field = document.getElementById('AutoFinancierName');
                    var savedValue = arguments[0];
                    if (field && !field.value && savedValue) {
                      field.value = savedValue;
                      var widget = $(field).data('kendoAutoComplete');
                      if (widget) {
                        widget.value(savedValue);
                        widget.trigger('change');
                      }
                    }
                  `, currentFinNameValue);
                }
                console.log("✅ Verified financier name field is still accessible");
              } catch (verifyErr) {
                console.log("⚠️ Could not verify financier name field:", verifyErr.message);
                // Try to restore anyway with original value
                await driver.executeScript(`
                  var field = document.getElementById('AutoFinancierName');
                  var finNameDiv = document.getElementById('DivFinancierName');
                  var savedValue = arguments[0];
                  if (field) {
                    field.style.display = 'block';
                    field.style.visibility = 'visible';
                    field.removeAttribute('disabled');
                    field.removeAttribute('readonly');
                    if (!field.value && savedValue) {
                      field.value = savedValue;
                      var widget = $(field).data('kendoAutoComplete');
                      if (widget) {
                        widget.value(savedValue);
                      }
                    }
                  }
                  if (finNameDiv) {
                    finNameDiv.style.display = 'block';
                    finNameDiv.style.visibility = 'visible';
                  }
                `, data.financierName || '');
              }

              // Verify critical fields are still present and visible
              try {
                const vehicleMakeField = await driver.findElement(By.id("VehicleDetailsMakeModel"));
                const isVehicleVisible = await vehicleMakeField.isDisplayed();
                if (!isVehicleVisible) {
                  console.log("⚠️ Vehicle field hidden after financier address, attempting to restore...");
                  await driver.executeScript(`
                    var field = document.getElementById('VehicleDetailsMakeModel');
                    if (field) {
                      field.style.display = 'block';
                      field.style.visibility = 'visible';
                      var parent = field.closest('div, form, fieldset, tr, td');
                      while (parent && parent.tagName !== 'BODY') {
                        if (parent.style) {
                          parent.style.display = '';
                          parent.style.visibility = 'visible';
                        }
                        parent = parent.parentElement;
                      }
                    }
                  `);
                }
                console.log("✅ Verified vehicle fields are still accessible");
              } catch (verifyErr) {
                console.log("⚠️ Could not verify vehicle fields:", verifyErr.message);
              }
            } else {
              console.log("No financier address provided");
            }

            console.log("✅ Financier details filled successfully");
          } catch (err) {
            if (isAutomationStop(err)) throw err;
            console.log("❌ Error handling financier fields:", err.message);
          }
        } else {
          console.log("Vehicle has no financier, skipping financier fields");
        }

        // Now check "Is Registration Address Same" checkbox
        // [MC] 14: Reliance OD only — ticked ONLY when it is not ticked (the original click is a blind toggle).
        if (mcKind === "od") { // [MC] 14
          await ensureAddressSame(driver, { log: (line) => console.log(line) }); // [MC] 14
        } else { // [MC] 14
        console.log("Checking 'Is Registration Address Same' checkbox...");
        const regAddressSameCheckbox = await driver.wait(
          until.elementLocated(By.id("IsRegistrationAddresssame")),
          10000
        );
        await driver.executeScript("arguments[0].click();", regAddressSameCheckbox);
        console.log("Checked 'Is Registration Address Same' checkbox");
        await relianceSettle.idleOrPause(driver, 2000); // old: a flat 2 s (speed round 4)
        } // [MC] 14

        // Click "Calculate Premium" button


        // === ULTIMATE FINAL STAGE: Fill Nominee Details for PA Cover after Premium Calculation ===
        // [MC] 13: Reliance OD only — the OD form has no PA Cover and no nominee: this block is skipped.
        if (isCompanyPA && mcKind !== "od") { // [MC] 13
          console.log("PA Cover enabled. Filling nominee details at ULTIMATE final stage (post-calculation)...");
          try {
            // Every nominee box is scrolled to the CENTRE of the window before it is filled, so a screen recording follows the typing.
            // The other fields are typed with the keyboard, which makes Chrome scroll to them; these are set by script, which does
            // not - so each one is scrolled to the centre by hand (and looked at again until the page holds still).
            const centerEl = (el, label) => centerOnScreen(driver, el, { label });
            const centerId = (id, label) => centerOnScreen(driver, id, { label: label || id });
            // (No scroll here: while the section is closed the name box is hidden. It is centred once the section is open.)
            // The Nominee Details section is CLOSED until its own open button is pressed (ImgExpandTP on this page, ImgExpand1 on an
            // older one); typing into the closed section filled hidden boxes. Open it, whichever button it has.
            // Order (the owner, 2026-12-18): the PA Tenure and Sum Insured are chosen FIRST (a redraw of the cover table empties them),
            // and only then the plus icon opens the nominee details. Set again here, read back, before the icon is pressed.
            {
              const termsBeforeNominee = await ownerPa.setPaTerms(driver, data);
              if (!termsBeforeNominee.ok) throw new Error(termsBeforeNominee.error);
              if (termsBeforeNominee.tenure) console.log(`✅ Before the nominee: PA Tenure ${termsBeforeNominee.tenure} year(s), Sum Insured ${termsBeforeNominee.sum}`);
            }
            await openNomineeSection(driver);

            // The section is open (or was): the name box is centred whatever the way here.
            await centerId("txtPAOwnerCoverNomineeName", "Nominee section");
            // Fill Nominee Name
            if (data.nomineeName) {
              try {
                const nomineeNameInput = await driver.findElement(By.id("txtPAOwnerCoverNomineeName"));
                await centerEl(nomineeNameInput, "Nominee Name");
                await driver.executeScript("arguments[0].value = arguments[1];", nomineeNameInput, data.nomineeName);
                await driver.executeScript("arguments[0].dispatchEvent(new Event('blur'));", nomineeNameInput);
                console.log("✅ Filled Nominee Name:", data.nomineeName);
              } catch (e) { console.log("Failed to fill Nominee Name:", e.message); }
            }

            // Fill Nominee DOB and Age
            if (data.nomineeDob) {
              try {
                const nomineeDobInput = await driver.findElement(By.id("Nominee_Date_Birth"));
                await centerEl(nomineeDobInput, "Nominee DOB");
                await driver.executeScript("arguments[0].value = arguments[1];", nomineeDobInput, data.nomineeDob);
                await driver.executeScript("arguments[0].dispatchEvent(new Event('change'));", nomineeDobInput);

                const age = calculateAge(data.nomineeDob);
                const ageInput = await driver.findElement(By.id("txtNomineeAge"));
                await centerEl(ageInput, "Nominee Age");
                await driver.executeScript("arguments[0].value = arguments[1];", ageInput, age);
                console.log(`✅ Filled Nominee DOB: ${data.nomineeDob}, Calculated Age: ${age}`);
                await centerEl(ageInput, "Nominee Age (after the portal's change handler)");
              } catch (e) { console.log("Failed to fill Nominee DOB/Age:", e.message); }
            }

            // Select Nominee Relation - UPDATED TO NATIVE SELENIUM CLICKS
            // Select Nominee Relation - STRICTLY NATIVE CLICKS
            // Select Nominee Relation - Index-based Selection as per user's "123" plan
            if (data.nomineeRelation) {
              try {
                const relationIndexMap = {
                  'mother': 1,
                  'spouse': 2,
                  'husband': 2,
                  'wife': 2,
                  'son': 3,
                  'legal heir': 4,
                  'daughter': 5,
                  'others': 6,
                  'other': 6,
                  'father': 7
                };

                let targetIndex = relationIndexMap[data.nomineeRelation?.toLowerCase()] || 6;
                console.log(`Selecting relation index: ${targetIndex} for ${data.nomineeRelation}...`);
                await centerId("Nominee_RelationshipOwnerDriver", "Nominee Relationship");

                await driver.executeScript(`
                  var w = $("#Nominee_RelationshipOwnerDriver").data("kendoDropDownList");
                  if (w) {
                    w.select(${targetIndex});
                    w.trigger("change");
                    // Trigger the portal's change function to show/hide "Other" field
                    if (typeof OnchangeofRelatioship === "function") OnchangeofRelatioship();
                  }
                `);
                await relianceSettle.idleOrPause(driver, 1000, { stableMs: 250 }); // old: a flat 1000 ms - now until Reliance is idle, never longer (speed 2026-12-30)

                // Fill "Other" name if needed (index 6 is Others)
                if (targetIndex === 6 && data.otherRelationName) {
                  const otherFieldId = await driver.executeScript(`
                    try {
                      var label = Array.from(document.querySelectorAll('label')).find(el => 
                        el.innerText.includes('Other Relationship Name') || 
                        el.innerText.includes('Specify Other Relation')
                      );
                      if (label) {
                        var block = label.closest('div.Block1') || label.closest('div') || label.parentElement;
                        var input = block.querySelector('input');
                        if (!input) {
                           var next = block.nextElementSibling;
                           if (next) input = next.querySelector('input');
                        }
                        return input ? input.id : null;
                      }
                      return null;
                    } catch (e) { return null; }
                  `);

                  const targetId = otherFieldId || "Other_Relatioship_Name";
                  const otherRelInput = await driver.wait(until.elementLocated(By.id(targetId)), 5000).catch(() => null);
                  if (otherRelInput) {
                    await driver.executeScript("arguments[0].scrollIntoView({block: 'center'});", otherRelInput);
                    await driver.executeScript("arguments[0].value = arguments[1];", otherRelInput, data.otherRelationName);
                    await driver.executeScript("arguments[0].dispatchEvent(new Event('change'));", otherRelInput);
                    console.log("✅ Filled Other Relationship Name:", data.otherRelationName);
                  }
                }
              } catch (err) {
                console.log("❌ Nominee relation error:", err.message);
              }
            }

            // Appointee Name - only for a nominee UNDER 18 (the owner, 2026-11-11), typed and read back; 18 or older: the box is
            // not touched. A missing name / box stops the run (reliance/relianceAppointee.js).
            await fillAppointeeIfMinor(driver, data, { stop: (message, details) => stopper(message, details) });
          } catch (nomErr) {
            if (isAutomationStop(nomErr)) throw nomErr;
            console.error("❌ Error in ultimate nominee block:", nomErr.message);
          }
          // The steps since can make Reliance redraw the cover table, which empties Tenure and Sum Insured: last look.
          const terms = await ownerPa.setPaTerms(driver, data);
          if (!terms.ok) throw new Error(terms.error);
        }

        // Last look before the premium is calculated: everything above (Helmet, TPPD, Zero Depreciation, financier,
        // address) can make Reliance redraw the cover table, and a redraw re-ticks PA to Owner Driver.
        // [MC] 13: Reliance OD only — no PA box to opt out of (and a ticked one is left alone, as the owner said no PA click).
        if (!isCompanyPA && mcKind !== "od" && isCoverSettleEnabled()) { // [MC] 13
          const paOff = await ensureOwnerDriverPaOff(driver);
          if (!paOff.ok) throw new Error(ownerDriverPaStillOnMessage(paOff));
          if (paOff.redone > 0) console.log(`PA to Owner Driver had to be switched off again (${paOff.redone}x).`);
        }

        // Last look at the add-ons (owner, 2026-12-29): the steps above can redraw the cover table, which can untick
        // Return To Invoice / Engine Protector or put Reliance's rate back (ticks / types again only if so).
        {
          const addonsAgain = await applyRelianceAddons(driver, data);
          if (!addonsAgain.ok) throw new Error(addonsAgain.error);
        }

        await pageSnapshot.snap(driver, "cover-table", { run: jobId }); // local speed work only (PAGE_SNAPSHOTS)
        // [MC] 5: the filled form, before the premium is calculated and anything is saved (no-op unless the Breaker is on)
        Breaker.checkpoint(`${mcLabel}/quote`); // [MC] 5

        console.log("Clicking 'Calculate Premium' button...");
        const calculatePremiumButton = await driver.wait(
          until.elementLocated(By.id("btnCalculate")),
          10000
        );
        await driver.wait(until.elementIsVisible(calculatePremiumButton), 5000);
        await driver.wait(until.elementIsEnabled(calculatePremiumButton), 5000);
        await driver.executeScript(
          "arguments[0].scrollIntoView({block: 'center'});",
          calculatePremiumButton
        );
        await driver.sleep(100); // old 500 - the scroll is instant (speed round 4)

        try {
          await calculatePremiumButton.click();
        } catch {
          await driver.executeScript(
            "arguments[0].click();",
            calculatePremiumButton
          );
        }
        console.log("Clicked 'Calculate Premium' button!");
        // [MC] 15: Reliance OD only — an alert() raised by the click is the answer (the next command would swallow it).
        if (mcKind === "od") await afterCalculatePremiumClick(driver); // [MC] 15

        // Wait for premium calculation to complete: its requests answered (the loader wait below as before), then the page
        // idle again - each at most the old 2 s (speed round 4)
        await relianceSettle.idleOrPause(driver, 2000, { stableMs: 500 });
        await waitForLoaderToDisappear(driver);
        await relianceSettle.idleOrPause(driver, 2000, { stableMs: 500 });
        console.log("Premium calculation completed!");
        // [MC] 15: Reliance OD only — a refusal Reliance put on the page (popup / field message) is the answer, in its own words.
        if (mcKind === "od") await afterCalculatePremium(driver, { log: (line) => console.log(line) }); // [MC] 15
        // The click must have WORKED: the Save button is on the page after it. A click that did nothing (an alert(), a
        // refusing message, a lost click) is pressed again or reported in Reliance's own words - never "completed" on faith.
        // (The OD part's own reading of Reliance's refusal, [MC] 15, comes first in the generated copy.)
        const calcCheck = await confirmPremiumCalculated(driver);
        if (!calcCheck.ok) throw new Error(calcCheck.message);
        if (calcCheck.presses > 1) console.log(`Calculate Premium had to be pressed ${calcCheck.presses} times`);

        // === STEP 10: Handle post-calculation elements ===
        console.log("Handling post-calculation elements...");

        } // end of: stage 1 part C
        try {
          let proposalNumber = resume.proposalNumber || null; // a resumed run already has it
          if (!resume.skipProposal) { // stage 1 - the proposal (part D, Save and the proposal number)
          await stopIfHeld(data, "before Save (nothing is saved at Reliance yet)");
          // Click Save button
          console.log("Looking for Save button...");
          const saveButton = await driver.wait(
            until.elementLocated(By.id("btnSave")),
            10000
          );
          await driver.wait(until.elementIsVisible(saveButton), 5000);
          await driver.wait(until.elementIsEnabled(saveButton), 5000);
          await driver.executeScript(
            "arguments[0].scrollIntoView({block: 'center'});",
            saveButton
          );
          await driver.sleep(100); // old 500 - the scroll is instant (speed round 4)

          try {
            await saveButton.click();
          } catch {
            await driver.executeScript("arguments[0].click();", saveButton);
          }
          console.log("Clicked Save button!");
          // [MC] 15: Reliance OD only — an alert() raised by Save is the answer.
          if (mcKind === "od") await afterSaveClick(driver); // [MC] 15
          // (speed 2026-12-31) no separate "idle" wait here any more (live: 2.8 s): the "Proposal Saved Successfully" wait below
          // (up to 10 s) is itself the wait for Save's answer - the message comes only when Save is done. Old: a flat 3 s, then
          // idleOrPause(3000, 500 quiet).

          // === NEW FLOW: Extract Proposal Number ===
          console.log("Extracting proposal number from success message...");
          proposalNumber = null;
          try {
            // Wait for success message span to appear
            const successMessage = await driver.wait(
              until.elementLocated(By.xpath("//span[contains(text(), 'Proposal Saved Successfully')]")),
              10000
            );
            await driver.wait(until.elementIsVisible(successMessage), 5000);

            // Get the text content which includes proposal and quote numbers
            const messageText = await successMessage.getText();
            console.log(`📋 Success message: ${messageText}`);
            await pageSnapshot.snap(driver, "proposal-saved", { run: jobId }); // local speed work only (PAGE_SNAPSHOTS)

            // Extract proposal number using regex: "R" followed by numbers
            const proposalMatch = messageText.match(/R\d+/);
            if (proposalMatch) {
              proposalNumber = proposalMatch[0];
              console.log(`✅ Extracted Proposal Number: ${proposalNumber}`);
            } else {
              console.log("⚠️ Could not extract proposal number from message");
            }
          } catch (err) {
            console.log("Error extracting proposal number:", err.message);
          }

          if (!proposalNumber) {
            console.error("❌ Failed to extract proposal number. Cannot continue with new flow.");
            // [MC] 15: Reliance OD only — say what the page shows instead of the bare sentence.
            throw (mcKind === "od" ? await explainSaveFailure(driver) : new Error("Proposal number extraction failed")); // [MC] 15
          }

          // Store it BEFORE the rest of the flow runs. Everything after this
          // point can still fail, and when it does the proposal number is
          // exactly what is needed to find the submission in the portal.
          await saveProposalNumber(proposalNumber, data, jobId);
          await markStage(data, "proposal", "completed", { proposalNumber }, { jobId }); // stage 1 done (KYC + payment pending)
          } // end of: stage 1 - the proposal

          // === Stage 2 — the KYC (relianceStages.js): skipped when an earlier run finished it for this proposal ===
          stageNow = "kyc";
          await stopIfHeld(data, "before the KYC");
          if (!resume.skipKyc) {

          // === NEW FLOW: Navigate to View Policy ===
          console.log("Navigating to View Policy...");

          try {
            // Hover over Utility menu
            const utilityMenu = await driver.wait(
              until.elementLocated(By.id("divMainUtility")),
              10000
            );
            await driver.wait(until.elementIsVisible(utilityMenu), 5000);
            await driver.actions({ bridge: true })
              .move({ origin: utilityMenu })
              .perform();
            console.log("✅ Hovered on Utility menu");
            await driver.sleep(300); // old 2000 - the link's own visible-wait follows (speed round 4)

            // Click on "View Policy" link
            const viewPolicyLink = await driver.wait(
              until.elementLocated(
                By.xpath("//li//a[contains(text(), 'View Policy')]")
              ),
              10000
            );
            // The Utilities menu does not always open on the first hover (seen 2026-12-29: the link stayed hidden 5 s and the
            // run failed right after the proposal was saved). Hover once more, then - the link is a plain <a href> with no
            // click handler - open its own address, which is exactly what clicking it does.
            let linkShown = await driver.wait(until.elementIsVisible(viewPolicyLink), 2500).then(() => true, () => false);
            if (!linkShown) {
              console.log("⚠️ View Policy link not shown after the hover - hovering on Utility again");
              await driver.actions({ bridge: true }).move({ x: 5, y: 5 }).move({ origin: utilityMenu }).perform().catch(() => {});
              linkShown = await driver.wait(until.elementIsVisible(viewPolicyLink), 2500).then(() => true, () => false);
            }
            if (linkShown) {
              try {
                await viewPolicyLink.click();
              } catch {
                await driver.executeScript("arguments[0].click();", viewPolicyLink);
              }
              console.log("✅ Clicked 'View Policy' link");
            } else {
              const href = await viewPolicyLink.getAttribute("href");
              if (!/\/Policy\/ViewPolicySearch/i.test(String(href || ""))) {
                throw new Error(`View Policy link stayed hidden and its address is not the View Policy page (${href})`);
              }
              console.log(`⚠️ View Policy link still hidden - opening its address ${href}`);
              await driver.get(href);
            }
            // Until the View Policy page (/Policy/ViewPolicySearch) has loaded; old: a flat 3 s, never longer now (speed round 4)
            await relianceSettle.untilAt(driver, "/Policy/ViewPolicySearch", 3000);
            console.log("⚠️  View Policy opens on same page (no new tab)");
            await pageSnapshot.snap(driver, "view-policy-page", { run: jobId }); // local speed work only (PAGE_SNAPSHOTS)

          } catch (err) {
            console.log("❌ Error navigating to View Policy:", err.message);
            throw err;
          }

          // === NEW FLOW: Search for Proposal ===
          console.log("Searching for proposal...");
          try {
            // Wait a bit for page to fully load: its requests done (old: a flat 2 s, never longer now - speed round 4)
            await relianceSettle.idleOrPause(driver, 2000);

            // Search input: id="txtSearchText" (inside div id="idproposalno")
            console.log("Looking for search input with id='txtSearchText'...");
            let policySearchInput = null;

            try {
              // Primary: id="txtSearchText"
              policySearchInput = await driver.wait(
                until.elementLocated(By.id("txtSearchText")),
                5000
              );
              console.log("✅ Found search input by id='txtSearchText'");
            } catch (e1) {
              console.log("Could not find by id, trying name='SearchText'...");
              try {
                // Secondary: name="SearchText"
                policySearchInput = await driver.wait(
                  until.elementLocated(By.name("SearchText")),
                  5000
                );
                console.log("✅ Found search input by name='SearchText'");
              } catch (e2) {
                console.log("Could not find by name, trying div-based selector...");
                try {
                  // Tertiary: input inside div#idproposalno
                  policySearchInput = await driver.wait(
                    until.elementLocated(By.css("#idproposalno input[type='text']")),
                    5000
                  );
                  console.log("✅ Found search input by div selector");
                } catch (e3) {
                  console.log("Could not find by div selector, trying first text input...");
                  // Fallback: any input on page
                  const allInputs = await driver.findElements(By.css("input[type='text']"));
                  if (allInputs.length > 0) {
                    policySearchInput = allInputs[0];
                    console.log(`✅ Found input using index, total inputs: ${allInputs.length}`);
                  } else {
                    throw new Error("No search input found with any selector");
                  }
                }
              }
            }

            if (!policySearchInput) {
              throw new Error("Policy search input is null");
            }

            await driver.wait(until.elementIsVisible(policySearchInput), 5000);
            await driver.wait(until.elementIsEnabled(policySearchInput), 5000);
            await driver.executeScript(
              "arguments[0].scrollIntoView({block: 'center'});",
              policySearchInput
            );
            await driver.sleep(100); // old 500 - the scroll is instant (speed round 4)

            // Clear and enter proposal number
            await policySearchInput.clear();
            await driver.sleep(100); // old 300 (speed round 4)
            await policySearchInput.sendKeys(proposalNumber);
            console.log(`✅ Entered proposal number: ${proposalNumber}`);
            await relianceSettle.idleOrPause(driver, 1000, { stableMs: 300 }); // old: a flat 1 s (speed round 4)

            // Find and click Search button
            console.log("Looking for search button...");
            let searchButton = null;

            try {
              // Try to find button near the search input
              const parentDiv = await driver.executeScript(
                "return arguments[0].closest('[id*=\"proposal\"], [class*=\"search\"], form, div');",
                policySearchInput
              );

              if (parentDiv) {
                const buttons = await driver.findElements(By.css("button"));
                if (buttons.length > 0) {
                  searchButton = buttons[0];
                  console.log(`✅ Found first button on page`);
                }
              }
            } catch (e1) {
              // Try alternate selectors
              try {
                searchButton = await driver.wait(
                  until.elementLocated(By.id("btnViewPolicySearch")),
                  3000
                );
                console.log("✅ Found search button by ID");
              } catch (e2) {
                try {
                  searchButton = await driver.wait(
                    until.elementLocated(By.css("button[type='submit']")),
                    3000
                  );
                  console.log("✅ Found search button by type=submit");
                } catch (e3) {
                  // Last resort: any button
                  const allButtons = await driver.findElements(By.css("button"));
                  if (allButtons.length > 0) {
                    searchButton = allButtons[0];
                    console.log(`✅ Found first button, total buttons: ${allButtons.length}`);
                  }
                }
              }
            }

            if (!searchButton) {
              throw new Error("Search button not found");
            }

            // (four debug reads of the button's text / id / class / type stood here, only for a log line - speed round 4)

            await driver.wait(until.elementIsVisible(searchButton), 5000);
            await driver.wait(until.elementIsEnabled(searchButton), 5000);
            await driver.executeScript(
              "arguments[0].scrollIntoView({block: 'center'});",
              searchButton
            );
            await driver.sleep(100); // old 500 - the scroll is instant (speed round 4)
            // (a debug screenshot to the server's own ./screenshots folder stood here - never uploaded, only filled the
            // disk; speed round 4)

            // Try multiple click methods
            let clickSuccess = false;
            console.log("Attempting to click search button...");

            // Method 0: Call the onclick function directly (GetPolicySearchDetails)
            try {
              await driver.executeScript(`
                if (typeof GetPolicySearchDetails === 'function') {
                  GetPolicySearchDetails();
                  console.log('Called GetPolicySearchDetails() function directly');
                } else {
                  console.log('GetPolicySearchDetails function not found');
                }
              `);
              console.log("✅ Method 0: Direct function call succeeded");
              clickSuccess = true;
            } catch (clickErr0) {
              console.log(`⚠️  Method 0 failed: ${clickErr0.message}`);

              // Method 1: Regular click
              try {
                await searchButton.click();
                console.log("✅ Method 1: Regular click succeeded");
                clickSuccess = true;
              } catch (clickErr1) {
                console.log(`⚠️  Method 1 failed: ${clickErr1.message}`);

                // Method 2: JavaScript click
                try {
                  await driver.executeScript("arguments[0].click();", searchButton);
                  console.log("✅ Method 2: JavaScript click succeeded");
                  clickSuccess = true;
                } catch (clickErr2) {
                  console.log(`⚠️  Method 2 failed: ${clickErr2.message}`);

                  // Method 3: Submit form
                  try {
                    await driver.executeScript(`
                      var btn = arguments[0];
                      var form = btn.closest('form');
                      if (form) {
                        form.submit();
                      } else {
                        btn.click();
                      }
                    `, searchButton);
                    console.log("✅ Method 3: Form submit succeeded");
                    clickSuccess = true;
                  } catch (clickErr3) {
                    console.log(`⚠️  Method 3 failed: ${clickErr3.message}`);

                    // Method 4: Press Enter on input field
                    try {
                      await policySearchInput.sendKeys(Key.ENTER);
                      console.log("✅ Method 4: Enter key on input succeeded");
                      clickSuccess = true;
                    } catch (clickErr4) {
                      console.log(`❌ All click methods failed!`);
                    }
                  }
                }
              }
            }

            if (clickSuccess) {
              console.log("✅ Search button click executed successfully");
            } else {
              console.log("❌ WARNING: Could not click search button with any method");
            }

            // (a flat 2 s pause stood here: the wait for the DO KYC link below starts at once - speed round 4)

            // Wait for search results to load - look for DO KYC link or policy details
            try {
              console.log("⏳ Waiting for search results to load...");
              await driver.wait(
                until.elementLocated(
                  By.xpath("//a[contains(text(), 'DO KYC')]")
                ),
                12000
              );
              console.log("✅ Search results loaded - DO KYC link appeared");
              await pageSnapshot.snap(driver, "view-policy-search", { run: jobId }); // local speed work only (PAGE_SNAPSHOTS)
            } catch (waitErr) {
              console.log("⚠️  DO KYC link not found immediately after search. Waiting more...");
              // Page might need more time to load: up to the old 3 s, but only until the link is there (speed 2026-12-29)
              await driver.wait(until.elementLocated(By.xpath("//a[contains(text(), 'DO KYC')]")), 3000).catch((e) => {
                if (relianceSettle.isStop(e)) throw e;
              });
            }

          } catch (err) {
            console.log("❌ Error searching for proposal:", err.message);
            throw err;
          }

          // (a debug block stood here: a screenshot to the server's own ./screenshots folder, the whole page HTML and 20
          // link reads, only for log lines; nothing decided on them - speed round 4)

          // === NEW FLOW: Click DO KYC Link (Opens New Tab) ===
          // From here on a KYC that does not work is handled by relianceKycFallback.js (the flags are declared at the top).
          kycStarted = true;
          if (isKycFallbackEnabled()) {
            kycShots = createKycShotKeeper({
              takeScreenshot: () => driver.takeScreenshot(),
              upload: uploadScreenshotToS3,
              makeKey: (label) =>
                generateScreenshotKey(data._jobIdentifier || `job_${Date.now()}`, data._attemptNumber || 1, `kyc/${label}`),
              log: (line) => console.log(line),
            });
          }
          if (isKycFallbackEnabled() || isProcessLinksEnabled()) {
            kycProposalPageUrl = await driver.getCurrentUrl().catch(() => null);
            // a new attempt is a new proposal: an earlier attempt's saved pages (on this portal) are stale now
            await clearStaleProcessLinks({ portalUrl: kycProposalPageUrl }, data, jobId);
          }
          await stopIfHeld(data, "before DO KYC");
          console.log("Clicking DO KYC link...");
          kycWindowHandle = null;
          try {
            // Get current window handles before clicking
            const windowsBeforeKyc = await driver.getAllWindowHandles();
            console.log(`📊 Windows BEFORE DO KYC click: ${windowsBeforeKyc.length}`);

            // Wait for and click the DO KYC link - with multiple fallbacks
            let doKycLink = null;
            try {
              // Try exact text match first
              doKycLink = await driver.wait(
                until.elementLocated(
                  By.xpath("//a[contains(text(), 'DO KYC')]")
                ),
                8000
              );
              console.log("✅ Found DO KYC link by text");
            } catch (e1) {
              try {
                // Try partial match or different case
                doKycLink = await driver.wait(
                  until.elementLocated(
                    By.xpath("//a[contains(translate(text(), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'), 'do kyc')]")
                  ),
                  8000
                );
                console.log("✅ Found DO KYC link by case-insensitive text");
              } catch (e2) {
                try {
                  // Try by link text partially
                  doKycLink = await driver.wait(
                    until.elementLocated(
                      By.xpath("//a[contains(text(), 'KYC')]")
                    ),
                    8000
                  );
                  console.log("✅ Found KYC link by partial text");
                } catch (e3) {
                  // Try all links and find one with DO KYC
                  const allLinks = await driver.findElements(By.tagName("a"));
                  for (let link of allLinks) {
                    const text = await link.getText();
                    if (text && text.includes("KYC")) {
                      doKycLink = link;
                      console.log(`✅ Found KYC link with text: "${text}"`);
                      break;
                    }
                  }
                }
              }
            }

            if (!doKycLink) {
              throw resume.skipProposal
                ? new RelianceStageError(resumeNoKycLinkMessage(proposalNumber), { stage: "kyc" })
                : new Error("DO KYC link not found after search");
            }

            await driver.wait(until.elementIsVisible(doKycLink), 5000);

            // Get the href for logging
            const kycUrl = await doKycLink.getAttribute("href");
            console.log(`🔗 DO KYC URL: ${kycUrl}`);

            // Click the link (this will open new tab)
            try {
              await doKycLink.click();
            } catch {
              await driver.executeScript("arguments[0].click();", doKycLink);
            }
            console.log("✅ Clicked DO KYC link");

            // Wait for new tab to open (poll instead of a fixed sleep)
            const kycTabDeadline = Date.now() + 8000;
            while (Date.now() < kycTabDeadline) {
              const handlesNow = await driver.getAllWindowHandles();
              if (handlesNow.length > windowsBeforeKyc.length) break;
              await driver.sleep(250);
            }

            // Check for new window/tab
            const windowsAfterKyc = await driver.getAllWindowHandles();
            console.log(`📊 Windows AFTER DO KYC click: ${windowsAfterKyc.length}`);

            if (windowsAfterKyc.length > windowsBeforeKyc.length) {
              // Find the newly opened window
              const newWindow = windowsAfterKyc.find(handle => !windowsBeforeKyc.includes(handle));
              if (newWindow) {
                kycWindowHandle = newWindow;
                console.log(`📍 New window detected, switching to: ${kycWindowHandle}`);
                await driver.switchTo().window(kycWindowHandle);
                // Wait for the KYC page to load instead of a fixed 3s
                try {
                  await driver.wait(
                    async () =>
                      driver.executeScript("return document.readyState === 'complete'"),
                    10000
                  );
                } catch (e) {
                  // best effort — later steps have their own waits
                }
                await driver.sleep(200); // old 500 (speed round 4)
                const newUrl = await driver.getCurrentUrl();
                console.log(`✅ Switched to KYC window, URL: ${newUrl}`);
                await pageSnapshot.snap(driver, "kyc-page", { run: jobId }); // local speed work only (PAGE_SNAPSHOTS)
              }
            } else {
              console.log("⚠️ No new tab opened, staying on current page");
            }
          } catch (err) {
            console.log("❌ Error clicking DO KYC link:", err.message);
            throw err;
          }

          // === NEW STEP: "Choose KYC Method" page (added by the portal team) ===
          // Select the OVD UPLOAD radio, press Continue, and the document-type
          // page (PAN / AADHAAR / CKYC / UPLOAD DOCUMENT) opens next
          try {
            console.log("Checking for 'Choose KYC Method' page...");
            const ovdRadio = await driver.wait(
              until.elementLocated(
                By.css("#ind-ovd, input[name='selectedOption'][value='ovd']")
              ),
              20000
            );

            // The real radio is hidden behind a styled label — click the label
            // (or the wrapper div), not the input itself
            try {
              const ovdLabel = await driver.findElement(
                By.css("label[for='ind-ovd'], div.method-option[data-method='ovd']")
              );
              await driver.executeScript(
                "arguments[0].scrollIntoView({block: 'center'});",
                ovdLabel
              );
              await driver.sleep(100); // old 300 - the scroll is instant (speed round 4)
              try {
                await ovdLabel.click();
              } catch (labelClickErr) {
                await driver.executeScript("arguments[0].click();", ovdLabel);
              }
            } catch (labelErr) {
              await driver.executeScript(
                "arguments[0].click(); arguments[0].checked = true; arguments[0].dispatchEvent(new Event('change', { bubbles: true }));",
                ovdRadio
              );
            }
            // Until the radio reads selected (old: a flat 800 ms first; not selected is still decided after 800 ms - speed
            // round 4). The same check and force below.
            await relianceSettle.untilReady(
              driver,
              () => driver.executeScript("var r = document.querySelector(\"#ind-ovd, input[name='selectedOption'][value='ovd']\"); return r ? r.checked : false;"),
              { capMs: 800, everyMs: 100 }
            );

            // Verify the radio actually got selected; force it if not
            const ovdSelected = await driver.executeScript(
              "var r = document.querySelector(\"#ind-ovd, input[name='selectedOption'][value='ovd']\"); return r ? r.checked : false;"
            );
            if (!ovdSelected) {
              console.log("⚠️ OVD radio not selected after click, forcing selection...");
              await driver.executeScript(
                "var r = document.querySelector(\"#ind-ovd, input[name='selectedOption'][value='ovd']\"); if (r) { r.checked = true; r.dispatchEvent(new Event('click', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); }"
              );
            }
            console.log("✅ Selected 'OVD UPLOAD' KYC method");

            // URL #1 — the "Choose KYC Method" (OVD) page, captured while we
            // are still on it. Saved to the policy further down so an operator
            // can reopen this step by hand.
            try {
              kycOvdUrl = await driver.getCurrentUrl();
              console.log(`🔗 OVD page URL: ${kycOvdUrl}`);
            } catch (urlErr) {
              console.log(`⚠️ Could not read the OVD page URL: ${urlErr.message}`);
            }

            // Click the Continue button ("Continue with OVD UPLOAD ➜")
            const kycContinueBtn = await driver.wait(
              until.elementLocated(By.id("continueBtn")),
              10000
            );
            await driver.executeScript(
              "arguments[0].scrollIntoView({block: 'center'});",
              kycContinueBtn
            );
            await driver.sleep(100); // old 300 - the scroll is instant (speed round 4)
            try {
              await kycContinueBtn.click();
            } catch (contClickErr) {
              await driver.executeScript("arguments[0].click();", kycContinueBtn);
            }
            console.log("✅ Clicked Continue (with OVD UPLOAD)");

            // Wait for the document-type page to load: the tab has left the OVD page (the old page already says
            // "complete", so readyState alone cannot tell) - old: a flat 1.5 s, never longer now (speed round 4)
            await relianceSettle.untilLeft(driver, kycOvdUrl || "", 1500, { quietMs: 200 });
            try {
              await driver.wait(
                async () =>
                  driver.executeScript("return document.readyState === 'complete'"),
                15000
              );
            } catch (e) {
              // best effort — the search below has its own waits
            }

            // URL #2 — the document-upload page Continue navigated to. Read
            // AFTER the readyState wait above, or it would still be the old
            // page's URL.
            try {
              kycUploadUrl = await driver.getCurrentUrl();
              console.log(`🔗 KYC upload page URL: ${kycUploadUrl}`);
            } catch (urlErr) {
              console.log(`⚠️ Could not read the upload page URL: ${urlErr.message}`);
            }

            // Store both now rather than at the end of the job: the steps that
            // follow can throw, and these links are most useful precisely when
            // something went wrong.
            await saveKycUrls(
              { ovdUrl: kycOvdUrl, uploadUrl: kycUploadUrl },
              data,
              jobId
            );
          } catch (methodPageErr) {
            if (isAutomationStop(methodPageErr)) throw methodPageErr;
            console.log(
              `⚠️ 'Choose KYC Method' page not detected (${methodPageErr.message}) — continuing with existing flow...`
            );
          }

          // === NEW FLOW: Upload Document from Database ===
          console.log("Uploading document from database...");
          try {
            // Check if we have Aadhar card document from database
            // Use presignedUrl (generated by backend) for downloading, not location
            let aadharDownloadUrl = null;
            // The link stored on the job is minted by the backend when the job is built or edited and lives 5
            // MINUTES; the KYC step runs minutes later, and an expired link makes S3 answer with a small XML error
            // that used to be uploaded to Reliance as the Aadhaar. Mint a fresh one from the S3 key, now.
            let aadharLinkIsFresh = false;
            if (isKycSubmitWaitEnabled() && data.aadharCard?.key) {
              try {
                aadharDownloadUrl = await getPresignedUrl(data.aadharCard.key);
                aadharLinkIsFresh = !!aadharDownloadUrl;
                if (aadharLinkIsFresh) console.log("🔗 Using a fresh download link for the Aadhaar (the one stored on the job lives only 5 minutes)");
              } catch (freshErr) {
                console.log(`⚠️ Could not mint a fresh Aadhaar link (${freshErr.message}) — falling back to the stored one`);
              }
            }
            if (!aadharDownloadUrl) aadharDownloadUrl = data.aadharCard?.presignedUrl;

            // If presignedUrl is not available, generate it using the S3 key
            if (!aadharDownloadUrl && data.aadharCard?.key) {
              console.log(`📥 No presignedUrl found, generating from key: ${data.aadharCard.key}`);
              aadharDownloadUrl = await getPresignedUrl(data.aadharCard.key);
            }

            // Fallback to location URL if presigned URL generation fails
            if (!aadharDownloadUrl) {
              aadharDownloadUrl = data.aadharCard?.location;
              console.log(`⚠️ Using location URL as fallback (may not work): ${aadharDownloadUrl}`);
            }

            if (data.aadharCard && aadharDownloadUrl) {
              console.log(`📄 Found Aadhar document in database: ${data.aadharCard.fileName}`);
              console.log(`📍 Document presignedUrl: ${data.aadharCard.presignedUrl ? 'YES' : 'NO'}`);
              console.log(`📍 Document key: ${data.aadharCard.key || 'NOT SET'}`);
              console.log(`📍 Document location: ${data.aadharCard.location}`);
              console.log(`📥 Using URL: ${aadharDownloadUrl.substring(0, 100)}...`);

              // From here until Reliance accepts SUBMIT the View page says "KYC was started but did not finish" — so a
              // run that dies, times out or is stopped anywhere in this step leaves the note, not only the failures
              // detected below.
              if (isKycSubmitWaitEnabled()) await saveKycStatus(KYC_UNFINISHED, data, jobId);

              // === STEP 1: Click "UPLOAD DOCUMENT" div ===
              console.log("Finding UPLOAD DOCUMENT div with ng-click='selectDoc(upload)'...");
              let uploadDocDiv = null;

              // Wait for the Angular KYC page to finish loading before searching
              try {
                await driver.wait(
                  async () =>
                    driver.executeScript("return document.readyState === 'complete'"),
                  15000
                );
              } catch (e) {
                console.log("⚠️ KYC page still loading after 15s, searching anyway...");
              }
              // (a flat 1 s pause stood here: the search below looks until the option is there - speed round 4)

              // The page has FIVE options (PAN, AADHAAR, CKYC, UPLOAD DOCUMENT, AA), every one with ng-click="selectDoc(..)".
              // The exact one is searched for (relianceKycUpload.js); the old "first selectDoc" search found PAN.
              // Old: case-insensitive search across any element type, run in page context.
              const findUploadEl = () =>
                isKycSubmitWaitEnabled()
                  ? driver.executeScript(findUploadOptionInPage)
                  : driver.executeScript(`
                      var byNgClick = document.querySelector("[ng-click*='selectDoc']");
                      if (byNgClick) return byNgClick;
                      var all = document.querySelectorAll('div, button, li, span, a, label');
                      for (var i = 0; i < all.length; i++) {
                        var t = (all[i].textContent || '').trim().toUpperCase();
                        if (t.length < 40 && t.indexOf('UPLOAD') !== -1 && t.indexOf('DOCUMENT') !== -1) {
                          return all[i];
                        }
                      }
                      return null;
                    `);

              // Poll the main document, then inside each iframe (KYC widgets
              // often render in one). If found in a frame, STAY in that frame so
              // the following file-input steps run in the same context.
              const uploadSearchDeadline = Date.now() + 25000;
              let uploadFoundInFrame = false;
              while (Date.now() < uploadSearchDeadline && !uploadDocDiv) {
                uploadDocDiv = await findUploadEl();
                if (uploadDocDiv) break;

                const kycIframes = await driver.findElements(By.css("iframe"));
                for (let fi = 0; fi < kycIframes.length && !uploadDocDiv; fi++) {
                  try {
                    await driver.switchTo().frame(fi);
                    uploadDocDiv = await findUploadEl();
                    if (uploadDocDiv) {
                      uploadFoundInFrame = true;
                      console.log(`✅ Found UPLOAD DOCUMENT inside iframe #${fi} — staying in frame`);
                      break;
                    }
                  } catch (frameErr) {
                    // frame may have detached — keep looking
                  }
                  await driver.switchTo().defaultContent();
                }
                if (!uploadDocDiv) await driver.sleep(250); // old 1000 between looks (speed round 4)
              }

              if (!uploadDocDiv) {
                // Log what the page actually shows so the next failure is diagnosable
                try {
                  const pageTitle = await driver.getTitle();
                  const iframeCount = (await driver.findElements(By.css("iframe"))).length;
                  const bodySnippet = await driver.executeScript(
                    "return (document.body && document.body.innerText || '').replace(/\\s+/g, ' ').substring(0, 300);"
                  );
                  console.log(`🔎 KYC page diagnostics — title: "${pageTitle}", iframes: ${iframeCount}`);
                  console.log(`🔎 Page text starts: ${bodySnippet}`);
                } catch (diagErr) {
                  // best-effort only
                }
                throw new Error(
                  "UPLOAD DOCUMENT option not found on KYC page (searched main page + iframes for 25s)"
                );
              }
              if (!uploadFoundInFrame) {
                console.log("✅ Found UPLOAD DOCUMENT element in main document");
              }

              if (uploadDocDiv) {
                if (isKycSubmitWaitEnabled()) {
                  // Click UPLOAD DOCUMENT, then check the page took it (its wrapper #upload-radio gets "active-r").
                  // The two upload areas below only mean something once this option is the chosen one.
                  const chosen = await chooseUploadDocument(driver);
                  if (!chosen.ok) {
                    let pageSaid = "";
                    try {
                      pageSaid = (await readKycPage(driver)).errors.join(" | ");
                      if (pageSaid) await noteKycError(pageSaid);
                      const pageTitle = await driver.getTitle();
                      const bodySnippet = await driver.executeScript(
                        "return (document.body && document.body.innerText || '').replace(/\\s+/g, ' ').substring(0, 300);"
                      );
                      console.log(`🔎 KYC page diagnostics — title: "${pageTitle}"`);
                      console.log(`🔎 Page text starts: ${bodySnippet}`);
                    } catch (diagErr) {
                      // best-effort only
                    }
                    console.log(
                      `❌ UPLOAD DOCUMENT could not be selected (on the page: ${chosen.found}, on screen: ${chosen.shown})` +
                        (pageSaid ? ` — page says: ${pageSaid}` : "")
                    );
                    await saveKycStatus(kycReasonText({ step: "option" }), data, jobId);
                    throw new PortalRejectedError(
                      kycStuckMessage({ step: "option", text: pageSaid, proposalNumber, brief: isKycFallbackEnabled() }),
                      { stage: "kyc-option", portalText: pageSaid }
                    );
                  }
                  console.log(
                    `✅ Clicked UPLOAD DOCUMENT — it is the selected option${chosen.attempts > 1 ? ` (attempt ${chosen.attempts})` : ""}`
                  );
                } else {
                  // Make sure div is visible and clickable
                  await driver.wait(until.elementIsVisible(uploadDocDiv), 5000);
                  await driver.executeScript(
                    "arguments[0].scrollIntoView({block: 'center'});",
                    uploadDocDiv
                  );
                  await driver.sleep(500);

                  // Click the div
                  try {
                    await uploadDocDiv.click();
                    console.log("✅ Clicked UPLOAD DOCUMENT div");
                  } catch {
                    await driver.executeScript("arguments[0].click();", uploadDocDiv);
                    console.log("✅ Clicked UPLOAD DOCUMENT div (via JavaScript)");
                  }
                }

                // Until both upload areas (Identity / Address Verification) are on the page; old: a flat 2 s, never longer
                // now (speed round 4)
                await relianceSettle.untilReady(driver, () => relianceSettle.dropzonesReady(driver), { capMs: 2000, everyMs: 150, quietMs: 200 });

                // === STEP 2: Handle Angular file upload (ngf-drop/ngf-select) ===
                console.log("Looking for upload input field...");

                try {
                  // Helper function to download file from S3 with proper Windows path
                  const downloadFileFromS3 = (url, originalFileName) => {
                    return new Promise((resolve, reject) => {
                      // Create temp directory in project folder for reliability
                      const tempDir = path.join(ROOT_DIR, 'temp_uploads');
                      if (!fs.existsSync(tempDir)) {
                        fs.mkdirSync(tempDir, { recursive: true });
                      }

                      console.log(`📥 Downloading from: ${url}`);
                      console.log(`📄 Original filename: ${originalFileName}`);

                      const protocol = url.startsWith('https') ? https : http;

                      protocol.get(url, (response) => {
                        // Handle redirects
                        if (response.statusCode === 301 || response.statusCode === 302) {
                          const redirectUrl = response.headers.location;
                          console.log(`↪️ Redirecting to: ${redirectUrl}`);
                          downloadFileFromS3(redirectUrl, originalFileName).then(resolve).catch(reject);
                          return;
                        }

                        // Get content-type to determine proper extension
                        const contentType = response.headers['content-type'] || '';
                        console.log(`📋 Content-Type: ${contentType}`);

                        // Map content-type to extension
                        let ext = '.jpg'; // default
                        if (contentType.includes('pdf')) {
                          ext = '.pdf';
                        } else if (contentType.includes('png')) {
                          ext = '.png';
                        } else if (contentType.includes('jpeg') || contentType.includes('jpg')) {
                          ext = '.jpg';
                        } else if (contentType.includes('gif')) {
                          ext = '.gif';
                        } else if (contentType.includes('webp')) {
                          ext = '.webp';
                        } else {
                          // Try to get extension from original filename
                          const origExt = path.extname(originalFileName || '').toLowerCase();
                          if (origExt && ['.pdf', '.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(origExt)) {
                            ext = origExt;
                          } else {
                            // Try URL path
                            try {
                              const urlPath = new URL(url).pathname;
                              const urlExt = path.extname(urlPath).toLowerCase();
                              if (urlExt && ['.pdf', '.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(urlExt)) {
                                ext = urlExt;
                              }
                            } catch (e) { }
                          }
                        }

                        // jobId + random suffix: Date.now() alone collides when
                        // two parallel jobs download a document in the same ms
                        // — one job would then upload the OTHER customer's ID.
                        const tempFileName = `upload_${jobId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`;
                        const tempFilePath = path.join(tempDir, tempFileName);
                        console.log(`📁 Saving as: ${tempFilePath} (extension: ${ext})`);

                        const file = fs.createWriteStream(tempFilePath);
                        response.pipe(file);

                        file.on('finish', () => {
                          file.close();
                          // Check file size
                          const stats = fs.statSync(tempFilePath);
                          console.log(`✅ File downloaded: ${tempFilePath} (${stats.size} bytes)`);

                          if (stats.size === 0) {
                            reject(new Error('Downloaded file is empty'));
                            return;
                          }

                          resolve(tempFilePath);
                        });

                        file.on('error', (err) => {
                          fs.unlink(tempFilePath, () => { });
                          reject(err);
                        });
                      }).on('error', (err) => {
                        reject(err);
                      });
                    });
                  };

                  // Download Aadhar from S3 using presignedUrl (has temporary access)
                  console.log(`📥 Downloading Aadhar from S3...`);
                  console.log(`📥 URL: ${aadharDownloadUrl.substring(0, 100)}...`);
                  let tempFilePath = await downloadFileFromS3(aadharDownloadUrl, data.aadharCard.fileName);

                  // Verify file exists and get absolute path
                  if (!fs.existsSync(tempFilePath)) {
                    throw new Error(`Downloaded file not found at: ${tempFilePath}`);
                  }

                  // "Downloaded" is not "is a document": a link that expired (or a key that is gone) makes S3 answer
                  // with a small XML error body, which the download above saved under a .jpg name and which used to be
                  // uploaded to Reliance as the customer's Aadhaar ("Please upload valid OVD file only."). Look at the
                  // first bytes; stop here, before anything reaches the portal, if it is not a picture or a PDF.
                  if (isKycSubmitWaitEnabled()) {
                    const inspected = inspectDocumentFile(tempFilePath);
                    console.log(`🔎 Downloaded Aadhaar: ${inspected.kind}, ${inspected.size} bytes`);
                    if (!inspected.ok) {
                      console.log(
                        `❌ What was downloaded is not a document` +
                          (inspected.s3 ? ` — S3 said ${inspected.s3.code}: ${inspected.s3.message}` : "")
                      );
                      await saveKycStatus(kycDocumentReasonText(inspected), data, jobId);
                      throw new KycDocumentError(
                        kycDocumentMessage({
                          inspected,
                          fileName: data.aadharCard.fileName,
                          freshLink: aadharLinkIsFresh,
                          brief: isKycFallbackEnabled(),
                        }),
                        { portalText: inspected.s3 ? `${inspected.s3.code} ${inspected.s3.message}` : "" }
                      );
                    }
                    // A PDF saved as .jpg (the download names the file from the Content-Type, and a missing one means
                    // .jpg) is a mismatch the portal can refuse: give the file the extension it really has.
                    if (inspected.extension && path.extname(tempFilePath).toLowerCase() !== inspected.extension) {
                      const renamed = tempFilePath.replace(/\.[^./\\]+$/, "") + inspected.extension;
                      fs.renameSync(tempFilePath, renamed);
                      console.log(`📝 Renamed the download to match what it is (${inspected.kind}): ${path.basename(renamed)}`);
                      tempFilePath = renamed;
                    }
                  }
                  const absoluteFilePath = path.resolve(tempFilePath);
                  console.log(`📁 Absolute file path: ${absoluteFilePath}`);

                  // === Upload to BOTH Identity Verification (file1) AND Address Verification (file2) ===

                  // What the page already shows BEFORE anything is uploaded (a permanent red hint, say) is not the
                  // portal refusing the document.
                  const kycBaseline = isKycSubmitWaitEnabled() ? (await readKycPage(driver)).errors : [];
                  let kycSeenAfterUpload = ""; // what the page said while the documents went in (see the upload step)

                  if (isKycSubmitWaitEnabled()) {
                    // Each document goes into the upload area whose handler is EXACTLY its slot's —
                    //   Identity Verification  uploadFile($file,'file1', true, 'pan')
                    //   Address Verification   uploadFile($file,'file2')
                    // — and is waited for until the page has taken it, or has said why not (relianceKycUpload.js).
                    // The old code tried the file inputs in page order, which put the two documents in with the
                    // handlers swapped, and never looked at whether the page took them.
                    const kycFile = describeUploadedFile({
                      fileName: data.aadharCard.fileName,
                      filePath: absoluteFilePath,
                    });
                    let kycSeen = ""; // a refusal toast met while a document went in (it is gone in ~5 s)
                    for (const slot of ["identity", "address"]) {
                      const slotLabel = SLOT_LABEL[slot];
                      console.log(`📤 === UPLOADING TO ${slotLabel.toUpperCase()} ===`);
                      const put = await uploadKycDocument(driver, slot, absoluteFilePath, {
                        fileName: data.aadharCard.fileName,
                        ignoreErrors: kycBaseline,
                        seenText: kycSeen,
                        onNewError: noteKycError,
                        log: (line) => console.log(line),
                        onProgress: ({ waitedMs, text }) =>
                          console.log(
                            `⏳ Still waiting for ${slotLabel} to take the document (${Math.round(waitedMs / 1000)} s)${text ? ` — page says: ${text}` : ""}`
                          ),
                      });
                      if (put.seen) kycSeen = put.seen;
                      if (put.state === "accepted" || put.state === "already") {
                        console.log(
                          put.state === "already"
                            ? `✅ ${slotLabel} already holds a document`
                            : `✅ ${slotLabel} document taken by the page (${put.waitedMs} ms, via ${put.via})`
                        );
                        continue;
                      }
                      console.log(`❌ ${slotLabel} upload did not go through (${put.state})${put.text ? ` — ${put.text}` : ""}`);
                      await saveKycStatus(
                        kycReasonText({ step: "upload", slot, state: put.state, text: put.text, waitedMs: put.waitedMs }),
                        data,
                        jobId
                      );
                      throw new PortalRejectedError(
                        kycStuckMessage({
                          step: "upload",
                          slot,
                          state: put.state,
                          text: put.text,
                          waitedMs: put.waitedMs,
                          proposalNumber,
                          file: kycFile,
                          brief: isKycFallbackEnabled(),
                        }),
                        { stage: "kyc-upload", portalText: put.text }
                      );
                    }
                    kycSeenAfterUpload = kycSeen;
                  } else {
                    // === UPLOAD TO IDENTITY VERIFICATION (file1) ===
                    console.log("📤 === UPLOADING TO IDENTITY VERIFICATION (file1) ===");

                    // Find Identity Verification upload div by looking for the label text
                    let file1Div = null;
                    try {
                      // Method 1: Find by ngf-select containing 'file1'
                      file1Div = await driver.findElement(By.css("div[ngf-select*=\"'file1'\"]"));
                      console.log("✅ Found file1 div via ngf-select attribute");
                    } catch (e) {
                      try {
                        // Method 2: Find by ngf-drop containing 'file1'
                        file1Div = await driver.findElement(By.css("div[ngf-drop*=\"'file1'\"]"));
                        console.log("✅ Found file1 div via ngf-drop attribute");
                      } catch (e2) {
                        try {
                          // Method 3: Find by XPath - look for Identity Verification label and get the upload div
                          file1Div = await driver.findElement(By.xpath(
                            "//p[contains(text(),'Identity Verification')]/ancestor::div[contains(@class,'col-lg-6')]//div[contains(@class,'inner-upload')]"
                          ));
                          console.log("✅ Found file1 div via Identity Verification label");
                        } catch (e3) {
                          // Method 4: Get first inner-upload div
                          const allDivs = await driver.findElements(By.css("div.inner-upload"));
                          if (allDivs.length >= 1) {
                            file1Div = allDivs[0];
                            console.log("✅ Found file1 div (first inner-upload)");
                          }
                        }
                      }
                    }

                    if (file1Div) {
                      // Scroll to file1 div
                      await driver.executeScript("arguments[0].scrollIntoView({block: 'center'});", file1Div);
                      await driver.sleep(500);

                      // Click to trigger file input creation
                      console.log("Clicking Identity Verification upload area...");
                      await driver.executeScript("arguments[0].click();", file1Div);
                      await driver.sleep(1500);

                      // Find all file inputs on page
                      let fileInputs = await driver.findElements(By.css("input[type='file']"));
                      console.log(`Found ${fileInputs.length} file input(s) after clicking file1 div`);

                      // If no inputs found, create one via JavaScript
                      if (fileInputs.length === 0) {
                        console.log("No file inputs found, trying to create one...");
                        await driver.executeScript(`
                          var input = document.createElement('input');
                          input.type = 'file';
                          input.id = 'tempFileInput1';
                          input.style.position = 'absolute';
                          input.style.top = '0';
                          input.style.left = '0';
                          input.style.zIndex = '99999';
                          document.body.appendChild(input);
                        `);
                        await driver.sleep(500);
                        fileInputs = await driver.findElements(By.css("input[type='file']"));
                      }

                      let file1Uploaded = false;

                      // Try each file input until one works
                      for (let i = 0; i < fileInputs.length && !file1Uploaded; i++) {
                        const fileInput = fileInputs[i];
                        console.log(`Trying file input ${i}...`);

                        try {
                          // Make input visible and interactable
                          await driver.executeScript(`
                            var input = arguments[0];
                            input.style.display = 'block';
                            input.style.visibility = 'visible';
                            input.style.opacity = '1';
                            input.style.position = 'absolute';
                            input.style.top = '0';
                            input.style.left = '0';
                            input.style.height = '50px';
                            input.style.width = '200px';
                            input.style.zIndex = '99999';
                          `, fileInput);
                          await driver.sleep(300);

                          // Try sendKeys
                          await fileInput.sendKeys(absoluteFilePath);
                          console.log(`✅ IDENTITY VERIFICATION (file1) uploaded via input[${i}]: ${data.aadharCard.fileName}`);
                          file1Uploaded = true;

                          // Dispatch change event to trigger Angular
                          await driver.executeScript(`
                            var event = new Event('change', { bubbles: true });
                            arguments[0].dispatchEvent(event);
                          `, fileInput);

                        } catch (sendErr) {
                          console.log(`Input[${i}] sendKeys failed: ${sendErr.message}`);
                        }
                      }

                      if (!file1Uploaded) {
                        console.log("⚠️  Could not upload to file1 via any input, trying Angular scope method...");

                        // Try Angular scope method as last resort
                        try {
                          const fileContent = fs.readFileSync(absoluteFilePath);
                          const base64Content = fileContent.toString('base64');
                          const mimeType = absoluteFilePath.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg';

                          await driver.executeScript(`
                            var uploadDiv = arguments[0];
                            var byteString = atob('${base64Content}');
                            var ab = new ArrayBuffer(byteString.length);
                            var ia = new Uint8Array(ab);
                            for (var i = 0; i < byteString.length; i++) {
                              ia[i] = byteString.charCodeAt(i);
                            }
                            var blob = new Blob([ab], {type: '${mimeType}'});
                            var file = new File([blob], '${data.aadharCard.fileName}', {type: '${mimeType}', lastModified: Date.now()});
                          
                            if (window.angular) {
                              var scope = angular.element(uploadDiv).scope();
                              if (scope) {
                                if (scope.uploadFile) {
                                  scope.uploadFile(file, 'file1', true, 'pan');
                                  scope.$apply();
                                  console.log('Called uploadFile for file1');
                                } else {
                                  scope.file1 = file;
                                  scope.$apply();
                                  console.log('Set file1 on scope');
                                }
                              }
                            }
                          `, file1Div);
                          console.log("✅ file1 set via Angular scope method");
                          file1Uploaded = true;
                        } catch (angularErr) {
                          console.log(`⚠️  Angular scope method failed: ${angularErr.message}`);
                        }
                      }

                      // Wait for Angular to process file1
                      await driver.sleep(3000);
                      console.log("✅ File1 upload attempt complete");
                    } else {
                      console.log("⚠️  Could not find Identity Verification upload div");
                    }

                    // ========== 2 SECOND GAP BETWEEN UPLOADS ==========
                    console.log("⏳ Waiting 2 seconds before uploading to Address Verification...");
                    await driver.sleep(2000);
                    // ==================================================

                    // === UPLOAD TO ADDRESS VERIFICATION (file2) ===
                    console.log("📤 === UPLOADING TO ADDRESS VERIFICATION (file2) ===");

                    // Find Address Verification upload div
                    let file2Div = null;
                    try {
                      // Method 1: Find by ngf-select containing 'file2'
                      file2Div = await driver.findElement(By.css("div[ngf-select*=\"'file2'\"]"));
                      console.log("✅ Found file2 div via ngf-select attribute");
                    } catch (e) {
                      try {
                        // Method 2: Find by ngf-drop containing 'file2'
                        file2Div = await driver.findElement(By.css("div[ngf-drop*=\"'file2'\"]"));
                        console.log("✅ Found file2 div via ngf-drop attribute");
                      } catch (e2) {
                        try {
                          // Method 3: Find by XPath - look for Address Verification label
                          file2Div = await driver.findElement(By.xpath(
                            "//p[contains(text(),'Address Verification')]/ancestor::div[contains(@class,'col-lg-6')]//div[contains(@class,'inner-upload')]"
                          ));
                          console.log("✅ Found file2 div via Address Verification label");
                        } catch (e3) {
                          // Method 4: Get remaining inner-upload divs
                          const remainingDivs = await driver.findElements(By.css("div.inner-upload"));
                          console.log(`Found ${remainingDivs.length} inner-upload divs remaining`);
                          if (remainingDivs.length >= 1) {
                            // If only 1 div, use it. If 2+, use the second one
                            file2Div = remainingDivs.length >= 2 ? remainingDivs[1] : remainingDivs[0];
                            console.log("✅ Found file2 div from remaining inner-upload divs");
                          }
                        }
                      }
                    }

                    if (file2Div) {
                      // Scroll to file2 div
                      await driver.executeScript("arguments[0].scrollIntoView({block: 'center'});", file2Div);
                      await driver.sleep(500);

                      // Click to trigger file input
                      console.log("Clicking Address Verification upload area...");
                      await driver.executeScript("arguments[0].click();", file2Div);
                      await driver.sleep(1500);

                      // Find file inputs
                      let fileInputs = await driver.findElements(By.css("input[type='file']"));
                      console.log(`Found ${fileInputs.length} file input(s) after clicking file2 div`);

                      let file2Uploaded = false;

                      // Try each file input (prefer the last one as it's likely the newest)
                      for (let i = fileInputs.length - 1; i >= 0 && !file2Uploaded; i--) {
                        const fileInput = fileInputs[i];
                        console.log(`Trying file input ${i} for file2...`);

                        try {
                          await driver.executeScript(`
                            var input = arguments[0];
                            input.style.display = 'block';
                            input.style.visibility = 'visible';
                            input.style.opacity = '1';
                            input.style.position = 'absolute';
                            input.style.top = '100px';
                            input.style.left = '0';
                            input.style.height = '50px';
                            input.style.width = '200px';
                            input.style.zIndex = '99999';
                          `, fileInput);
                          await driver.sleep(300);

                          await fileInput.sendKeys(absoluteFilePath);
                          console.log(`✅ ADDRESS VERIFICATION (file2) uploaded via input[${i}]: ${data.aadharCard.fileName}`);
                          file2Uploaded = true;

                          // Dispatch change event
                          await driver.executeScript(`
                            var event = new Event('change', { bubbles: true });
                            arguments[0].dispatchEvent(event);
                          `, fileInput);

                        } catch (sendErr) {
                          console.log(`Input[${i}] sendKeys failed for file2: ${sendErr.message}`);
                        }
                      }

                      if (!file2Uploaded) {
                        console.log("⚠️  Could not upload to file2 via any input, trying Angular scope method...");

                        try {
                          const fileContent = fs.readFileSync(absoluteFilePath);
                          const base64Content = fileContent.toString('base64');
                          const mimeType = absoluteFilePath.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg';

                          await driver.executeScript(`
                            var uploadDiv = arguments[0];
                            var byteString = atob('${base64Content}');
                            var ab = new ArrayBuffer(byteString.length);
                            var ia = new Uint8Array(ab);
                            for (var i = 0; i < byteString.length; i++) {
                              ia[i] = byteString.charCodeAt(i);
                            }
                            var blob = new Blob([ab], {type: '${mimeType}'});
                            var file = new File([blob], '${data.aadharCard.fileName}', {type: '${mimeType}', lastModified: Date.now()});
                          
                            if (window.angular) {
                              var scope = angular.element(uploadDiv).scope();
                              if (scope) {
                                if (scope.uploadFile) {
                                  scope.uploadFile(file, 'file2');
                                  scope.$apply();
                                } else {
                                  scope.file2 = file;
                                  scope.$apply();
                                }
                              }
                            }
                          `, file2Div);
                          console.log("✅ file2 set via Angular scope method");
                          file2Uploaded = true;
                        } catch (angularErr) {
                          console.log(`⚠️  Angular scope method failed for file2: ${angularErr.message}`);
                        }
                      }

                      await driver.sleep(3000);
                      console.log("✅ File2 upload attempt complete");
                    } else {
                      console.log("⚠️  Could not find Address Verification upload div");
                    }
                  }

                  console.log("✅ Both document uploads attempted");
                  // (a flat 2 s pause stood here: each document was already waited for until the page took it, and the
                  // SUBMIT button is waited for below - speed round 4)

                  // Keep temp file for debugging - don't delete
                  console.log(`📁 Temp file kept at: ${tempFilePath}`);
                  console.log(`📁 Temp folder: ${path.join(ROOT_DIR, 'temp_uploads')}`);

                  // === STEP 3: Click SUBMIT button and wait for response ===
                  console.log("Looking for SUBMIT button...");
                  try {
                    let submitButton = null;

                    // Wait a bit for files to be processed and button to appear (old 2 s; the SUBMIT button's own waits
                    // follow - speed round 4)
                    await driver.sleep(300);

                    // Try multiple selector methods for the submit button
                    try {
                      // Method 1: Find by ng-click attribute
                      submitButton = await driver.wait(
                        until.elementLocated(By.css("button[ng-click='uploadFilesToAPI()']")),
                        5000
                      );
                      console.log("✅ Found SUBMIT button (ng-click method)");
                    } catch (e1) {
                      try {
                        // Method 2: Find by button text "SUBMIT"
                        submitButton = await driver.wait(
                          until.elementLocated(By.xpath("//button[contains(text(), 'SUBMIT')]")),
                          5000
                        );
                        console.log("✅ Found SUBMIT button (text method)");
                      } catch (e2) {
                        try {
                          // Method 3: Find by class "btn-main"
                          submitButton = await driver.wait(
                            until.elementLocated(By.css("button.btn-main")),
                            5000
                          );
                          console.log("✅ Found SUBMIT button (class method)");
                        } catch (e3) {
                          console.log("⚠️  SUBMIT button not found with any method");
                        }
                      }
                    }

                    if (submitButton) {
                      if (isKycSubmitWaitEnabled()) {
                        // Reliance builds the SUBMIT button only once it has accepted the uploaded document(s). Waiting
                        // 3 s and pressing the hidden button with a JavaScript click (the old way) just gets "Please
                        // upload valid OVD file only." Wait until the button is really on screen — or the portal says why not.
                        console.log("⏳ Waiting for Reliance to accept the uploaded document(s) — SUBMIT button...");
                        const ready = await waitForKycSubmitReady(driver, {
                          ignoreErrors: kycBaseline,
                          seenText: kycSeenAfterUpload,
                          onNewError: noteKycError,
                          onProgress: ({ waitedMs, text }) =>
                            console.log(
                              `⏳ Still waiting for the SUBMIT button (${Math.round(waitedMs / 1000)} s)${text ? ` — page says: ${text}` : ""}`
                            ),
                        });
                        if (ready.state !== "ready") {
                          console.log(
                            `❌ SUBMIT never became available (${ready.state}, ${ready.waitedMs} ms): ${ready.text || "the portal showed no message"}`
                          );
                          await saveKycStatus(
                            kycReasonText({ step: "submit", state: ready.state, text: ready.text, waitedMs: ready.waitedMs }),
                            data,
                            jobId
                          );
                          throw new PortalRejectedError(
                            kycStuckMessage({
                              step: "submit",
                              state: ready.state,
                              text: ready.text,
                              waitedMs: ready.waitedMs,
                              proposalNumber,
                              file: describeUploadedFile({ fileName: data.aadharCard.fileName, filePath: absoluteFilePath }),
                              brief: isKycFallbackEnabled(),
                            }),
                            { stage: "kyc-submit", portalText: ready.text }
                          );
                        }
                        console.log(`✅ SUBMIT is available (${ready.waitedMs} ms)`);
                        // Angular may have redrawn the button while the upload was processed, and the page carries several
                        // buttons with this ng-click (one per tab / document type): use the live one that is on screen
                        const liveSubmit = await findKycButton(driver, "submit");
                        if (liveSubmit) submitButton = liveSubmit;
                      } else {
                        // Check if button is visible (ng-show condition)
                        const isDisplayed = await submitButton.isDisplayed().catch(() => false);
                        if (!isDisplayed) {
                          console.log("⚠️  SUBMIT button exists but is not visible yet, waiting...");
                          await driver.sleep(3000);
                        }
                      }

                      try {
                        // Scroll button into view
                        await driver.executeScript(
                          "arguments[0].scrollIntoView({block: 'center'});",
                          submitButton
                        );
                        await driver.sleep(500);

                        // Click the button
                        await submitButton.click();
                        console.log("✅ Clicked SUBMIT button");
                      } catch (clickErr) {
                        // Fallback to JavaScript click
                        await driver.executeScript("arguments[0].click();", submitButton);
                        console.log("✅ Clicked SUBMIT button (via JavaScript)");
                      }

                      // Wait for API response
                      console.log("⏳ Waiting for API response after SUBMIT...");
                      if (isKycSubmitWaitEnabled()) {
                        // Wait for the page that opens after a good SUBMIT — its PROCEED button ON SCREEN. Not a fixed
                        // 15 s, and not "found in the page source": the button is there, hidden, even when Reliance
                        // refused, and the old flow clicked it with a JavaScript click and went on as if KYC was done.
                        const opened = await waitForKycProceed(driver, {
                          ignoreErrors: kycBaseline,
                          onNewError: noteKycError,
                          onProgress: ({ waitedMs, text }) =>
                            console.log(
                              `⏳ Still waiting for the page after SUBMIT (${Math.round(waitedMs / 1000)} s)${text ? ` — page says: ${text}` : ""}`
                            ),
                        });
                        if (opened.state !== "ready") {
                          console.log(
                            `❌ The page after SUBMIT never opened (${opened.state}, ${opened.waitedMs} ms): ${opened.text || "the portal showed no message"}`
                          );
                          await saveKycStatus(
                            kycReasonText({ step: "proceed", state: opened.state, text: opened.text, waitedMs: opened.waitedMs }),
                            data,
                            jobId
                          );
                          throw new PortalRejectedError(
                            kycStuckMessage({
                              step: "proceed",
                              state: opened.state,
                              text: opened.text,
                              waitedMs: opened.waitedMs,
                              proposalNumber,
                              file: describeUploadedFile({ fileName: data.aadharCard.fileName, filePath: absoluteFilePath }),
                              brief: isKycFallbackEnabled(),
                            }),
                            { stage: "kyc-proceed", portalText: opened.text }
                          );
                        }
                        console.log(`✅ SUBMIT accepted — the next page is open (${opened.waitedMs} ms)`);

                        // The page shows the name Reliance read from the document. It has to be THIS policy's name — checked
                        // BEFORE the KYC counts as accepted and before PROCEED, so a mismatch ends the policy as a failed KYC
                        // (the fallback screenshots this very page and saves the links) instead of carrying on with the
                        // wrong person's KYC. An unreadable box is not a mismatch: the run carries on as before.
                        if (isKycNameCheckEnabled()) {
                          const nameCheck = await checkKycName(driver, { data, log: (line) => console.log(line) });
                          if (nameCheck.state === "mismatch") {
                            const nameMessage = kycNameMismatchMessage(nameCheck);
                            console.log(`❌ ${nameMessage}`);
                            await saveKycStatus(nameMessage, data, jobId);
                            throw new KycNameMismatchError(nameMessage, { portalName: nameCheck.portalName });
                          }
                          if (nameCheck.state === "unreadable") {
                            console.log(`⚠️ KYC name not checked — ${nameCheck.reason || "it could not be read"}; carrying on`);
                          }
                        }

                        kycAccepted = true; // the KYC is done: from here on nothing below is a KYC failure
                        await saveKycStatus(null, data, jobId); // KYC is done: nothing for the View page to say
                        await markStage(data, "kyc", "completed", { proposalNumber }, { jobId }); // stage 2 done
                      } else {
                        await driver.sleep(5000);

                        // Check for success message or next step
                        try {
                          // Look for success indicators
                          const successIndicators = await driver.findElements(
                            By.xpath("//*[contains(text(), 'success') or contains(text(), 'Success') or contains(text(), 'uploaded') or contains(text(), 'Uploaded')]")
                          );
                          if (successIndicators.length > 0) {
                            console.log("✅ Upload success indicator found!");
                          }

                          // Also check for any error messages
                          const errorIndicators = await driver.findElements(
                            By.xpath("//*[contains(@class, 'error') or contains(@class, 'alert-danger')]")
                          );
                          if (errorIndicators.length > 0) {
                            for (const errEl of errorIndicators) {
                              const errText = await errEl.getText().catch(() => '');
                              if (errText) {
                                console.log(`⚠️  Error message found: ${errText}`);
                              }
                            }
                          }
                        } catch (checkErr) {
                          // Ignore check errors
                        }

                        console.log("✅ SUBMIT completed successfully");
                        kycAccepted = true; // (switch-off path: SUBMIT was pressed and nothing was checked)
                        await markStage(data, "kyc", "completed", { proposalNumber }, { jobId }); // stage 2 done

                        // Wait for API response - increased wait time
                        console.log("⏳ Waiting for API response after SUBMIT (10 seconds)...");
                        await driver.sleep(10000);
                      }


                      // === STEP 4: Wait for and Click PROCEED button ===
                      console.log("Looking for PROCEED button...");
                      // (new flow: the PROCEED that is on screen — the page carries several with this ng-click)
                      let proceedButton = isKycSubmitWaitEnabled() ? await findKycButton(driver, "proceed") : null;
                      let proceedAttempts = 0;
                      const maxProceedAttempts = 10;

                      while (!proceedButton && proceedAttempts < maxProceedAttempts) {
                        proceedAttempts++;
                        console.log(`PROCEED button search attempt ${proceedAttempts}/${maxProceedAttempts}...`);

                        try {
                          // Try ng-click selector
                          proceedButton = await driver.findElement(By.css("button[ng-click='redirectToURL()']"));
                          console.log("✅ Found PROCEED button (ng-click method)");
                        } catch (e1) {
                          try {
                            // Try text selector
                            proceedButton = await driver.findElement(By.xpath("//button[contains(text(), 'PROCEED')]"));
                            console.log("✅ Found PROCEED button (text method)");
                          } catch (e2) {
                            try {
                              // Try class selector
                              const btnMains = await driver.findElements(By.css("button.btn-main"));
                              for (const btn of btnMains) {
                                const text = await btn.getText().catch(() => '');
                                if (text.includes('PROCEED')) {
                                  proceedButton = btn;
                                  console.log("✅ Found PROCEED button (class + text method)");
                                  break;
                                }
                              }
                            } catch (e3) {
                              // Not found yet
                            }
                          }
                        }

                        if (!proceedButton) {
                          console.log("PROCEED button not visible yet, waiting 2 seconds...");
                          await driver.sleep(2000);
                        }
                      }

                      if (proceedButton) {
                        console.log("✅ PROCEED button found, clicking...");
                        await driver.executeScript(
                          "arguments[0].scrollIntoView({block: 'center'});",
                          proceedButton
                        );
                        await driver.sleep(100); // old 500 - the scroll is instant (speed round 4)

                        const beforeProceedUrl = await relianceSettle.urlNow(driver);
                        try {
                          await proceedButton.click();
                          console.log("✅ Clicked PROCEED button");
                        } catch (clickErr) {
                          await driver.executeScript("arguments[0].click();", proceedButton);
                          console.log("✅ Clicked PROCEED button (via JavaScript)");
                        }

                        // Wait for navigation after PROCEED click: the KYC tab has gone on to its next page, loaded, and
                        // stayed there 1 s (the hand-back to Reliance is done before the tab is closed). At most the old
                        // 5 s (speed round 4).
                        console.log("⏳ Waiting for navigation after PROCEED click (up to 5 seconds)...");
                        await relianceSettle.untilLeft(driver, beforeProceedUrl, 5000, { quietMs: 1000 });

                        // === STEP 5: Handle tabs ===
                        console.log("Checking for new tabs...");
                        const allHandles = await driver.getAllWindowHandles();
                        console.log(`Found ${allHandles.length} window handle(s)`);

                        if (allHandles.length > 1) {
                          // Close current tab (new one opened by PROCEED)
                          await driver.close();
                          console.log("✅ Closed new tab");

                          // Switch to original tab (first one)
                          await driver.switchTo().window(allHandles[0]);
                          console.log("✅ Switched back to original tab");
                        }
                        // (a flat 2 s pause stood here: nothing is pending on the original tab, and the payment step opens
                        // its page by address - speed round 4)

                        // === Stage 3 (Pending Quotes, Pay, link / wallet) runs after the KYC block, below ===
                        kycProceeded = true;

                      } else {
                        console.log("❌ PROCEED button not found after all attempts");
                      }


                      // Wait indefinitely after payment flow - don't close driver
                      // DISABLED: Allowing code to continue to Brisk API call
                      /*
                      console.log("⏳ Waiting indefinitely (driver won't close)...");
                      await new Promise(() => {
                        // Never resolve - keeps browser open
                      });
                      */
                      console.log("✅ KYC step finished - the payment (stage 3) follows");
                    } else {
                      console.log("❌ SUBMIT button could not be located");
                      kycProblem = "the SUBMIT button could not be located on the KYC page";
                    }

                  } catch (submitErr) {
                    if (isAutomationStop(submitErr) || submitErr.portalRejected) throw submitErr;
                    console.log(`⚠️  Submit button error: ${submitErr.message}`);
                    kycProblem = `the SUBMIT step failed (${submitErr.message})`;
                  }

                } catch (uploadErr) {
                  if (isAutomationStop(uploadErr) || uploadErr.portalRejected) throw uploadErr;
                  console.log(`⚠️ Upload error: ${uploadErr.message}`);
                  kycProblem = `the document upload failed (${uploadErr.message})`;
                }
              } else {
                console.log("❌ UPLOAD DOCUMENT div not found");
                kycProblem = "the UPLOAD DOCUMENT option was not found on the KYC page";
              }
            } else {
              console.log("⚠️ No Aadhar card found in database");
              if (isKycSubmitWaitEnabled()) await saveKycStatus(KYC_NO_DOCUMENT, data, jobId);
              kycProblem = KYC_NO_DOCUMENT;
            }
          } catch (err) {
            // a refusal by the portal ends the policy here (see relianceKycSubmit.js); everything else in this
            // step stays a non-fatal warning, as before
            if (isAutomationStop(err) || err.portalRejected) throw err;
            console.log("Error uploading document:", err.message);
            documentUploadError = `Aadhaar document upload to portal failed: ${err.message}`;
            kycProblem = err.message;
          }

          if (documentUploadError) {
            console.log("⚠️ New flow steps completed WITH WARNINGS (document upload failed)");
          } else {
            console.log("✅ All new flow steps completed successfully!");
          }

          // The KYC step is over and Reliance never accepted a document, yet nothing was thrown for it (a warning that was
          // only logged, no Aadhaar on the policy ...). That is a KYC that did not work: the catch below hands it to
          // relianceKycFallback.js — screenshot, payment page, links — instead of the run going on to buy the Brisk PA.
          if (isKycFallbackEnabled() && kycStarted && !kycAccepted) {
            const why = kycProblem || "Reliance did not accept a document";
            throw new KycIncompleteError(`KYC did not complete - ${why}`, { reason: why });
          }

          } // end of: stage 2 (the KYC)

          // === Stage 3 — the payment (Pending Quotes, Pay, link / wallet). Only when the KYC is finished (relianceStages.js) ===
          if (resume.skipKyc) {
            kycAccepted = true; // an earlier run finished the KYC of this proposal
            console.log(`▶ [${jobId}] The KYC of proposal ${proposalNumber} was finished by an earlier run - straight to Pending Quotes`);
          } else if (!kycAccepted) {
            const why = kycProblem || "Reliance did not accept a document";
            throw kycStarted
              ? new KycIncompleteError(`KYC did not complete - ${why}`, { reason: why })
              : new RelianceStageError(kycNotDoneMessage(proposalNumber, why), { stage: "kyc" });
          }
          await stopIfHeld(data, "before the payment (the KYC is done)");
          // KYC set back to pending on a policy whose payment is done: only the KYC was to be redone — nothing is paid or
          // sent again, and the Brisk / PDF steps after the payment were done by that earlier run too (relianceStagesCore)
          if (resume.skipPayment) {
            console.log(
              `▶ [${jobId}] Only the KYC of proposal ${proposalNumber} was redone - its payment was done by an earlier run, so the run ends here`
            );
            return { success: true, kycOnly: true, documentUploadError };
          }
          stageNow = "payment";
          if (!resume.skipKyc && !kycProceeded) {
            throw new RelianceStageError(proceedMissingMessage(proposalNumber), { stage: "payment" });
          }

                        // === STEP 6: Navigate to Pending Quotes ===
                        console.log("Navigating to Pending Quotes page...");
                        try {
                          // Method 1: Try direct URL navigation (most reliable)
                          const currentUrl = await driver.getCurrentUrl();
                          const baseUrl = currentUrl.split('/').slice(0, 3).join('/');
                          const pendingQuotesUrl = baseUrl + '/Payment/Payments?pageName=XhIEGvE4S2ipze7xJW7wmIFef%252b42e%252b6H6mk6l%252f76i0s%253d';

                          console.log(`Navigating to: ${pendingQuotesUrl}`);
                          await driver.get(pendingQuotesUrl);
                          console.log("✅ Navigated to Pending Quotes via URL");
                          // The page has loaded (driver.get waits for that); its own requests end -> on (old: a flat 3 s,
                          // never longer now - speed round 4).
                          await relianceSettle.idleOrPause(driver, 3000, { stableMs: 500 });

                          // Fallback: If URL navigation didn't work, try menu approach
                          // (the same "does the page say Pending" check, asked in the page instead of fetching its whole HTML)
                          const pageSaysPending = await driver
                            .executeScript("var h = document.documentElement ? document.documentElement.outerHTML : ''; return h.indexOf('Pending') >= 0 || h.indexOf('pending') >= 0;")
                            .catch(async () => {
                              const pageSource = await driver.getPageSource();
                              return pageSource.includes('Pending') || pageSource.includes('pending');
                            });
                          if (!pageSaysPending) {
                            console.log("URL navigation may not have worked, trying menu approach...");

                            const paymentMenu = await driver.wait(
                              until.elementLocated(By.css("div#divMainPay, div.MainMenu.payment, div[data-hovertarget='#divSubPay']")),
                              10000
                            );

                            // Scroll to payment menu
                            await driver.executeScript(
                              "arguments[0].scrollIntoView({block: 'center'});",
                              paymentMenu
                            );
                            await driver.sleep(500);

                            // Try multiple hover/click methods
                            try {
                              // Method A: JavaScript mouseover event
                              await driver.executeScript(`
                                  var menu = arguments[0];
                                  var event = new MouseEvent('mouseover', {
                                    'view': window,
                                    'bubbles': true,
                                    'cancelable': true
                                  });
                                  menu.dispatchEvent(event);
                                `, paymentMenu);
                              await driver.sleep(1000);

                              // Show submenu if hidden
                              await driver.executeScript(`
                                  var subMenu = document.querySelector('#divSubPay, .SubMenu');
                                  if (subMenu) {
                                    subMenu.style.display = 'block';
                                    subMenu.style.visibility = 'visible';
                                    subMenu.style.opacity = '1';
                                  }
                                `);
                              await driver.sleep(500);
                            } catch (hoverErr) {
                              console.log(`Hover failed: ${hoverErr.message}`);
                            }

                            // Try actions API
                            try {
                              await driver.actions().move({ origin: paymentMenu }).perform();
                              console.log("✅ Hovered over Payment menu");
                              await driver.sleep(1500);
                            } catch (actionsErr) {
                              console.log(`Actions hover failed: ${actionsErr.message}`);
                            }

                            // Find and click Pending Quotes link
                            console.log("Looking for Pending Quotes link...");
                            let pendingQuotesLink = null;

                            try {
                              pendingQuotesLink = await driver.findElement(
                                By.xpath("//a[contains(text(), 'Pending Quotes')]")
                              );
                            } catch (e) {
                              pendingQuotesLink = await driver.findElement(
                                By.css("a[href*='Pending'], a[href*='pending']")
                              );
                            }

                            if (pendingQuotesLink) {
                              // Get the href and navigate directly
                              const href = await pendingQuotesLink.getAttribute('href');
                              if (href) {
                                await driver.get(href);
                                console.log("✅ Navigated to Pending Quotes via link href");
                              } else {
                                await driver.executeScript("arguments[0].click();", pendingQuotesLink);
                                console.log("✅ Clicked Pending Quotes via JavaScript");
                              }
                            }
                          }

                          console.log("✅ On Pending Quotes page");

                          // Pending Quotes is where this proposal is listed and paid from: its address goes on the policy now
                          // (the "Proposal Page" card of the View page) — before the steps below, any of which can still fail.
                          let pendingQuotesPageUrl = null;
                          if (isProcessLinksEnabled()) {
                            const proposalPage = await saveCurrentPageLink(driver, "proposalLink", data, jobId, {
                              reject: /\/(Login|Logout)\b/i,
                            });
                            pendingQuotesPageUrl = proposalPage.url;
                          }

                          // The grid's own wait follows (findProposalAcrossPages: rows on screen, not loading); here only the
                          // page's requests end (old: a flat 5 s, never longer now - speed round 4).
                          await relianceSettle.idleOrPause(driver, 5000, { stableMs: 500 });

                          // === STEP 8: Find and click the proposal checkbox ===
                          console.log("Looking for proposal checkbox...");

                          // Extract proposal number from data if available
                          let proposalNumber = data.proposalNumber || data.proposal_number;
                          console.log(`Searching for proposal: ${proposalNumber}`);

                          try {
                            // A WALLET policy (CDT payment) is paid with real money: its checkbox is found by the exact proposal
                            // number only — never "the first checkbox", never a longer number that merely contains this one.
                            const walletStrict = isWalletCdtEnabled() && isWalletPayment(data.Paymentmethod);
                            let walletSelectionVerified = false;

                            // Try to find checkbox by proposal number in onclick attribute
                            let proposalCheckbox = null;

                            if (isQuotesPagingEnabled()) {
                              // Every page of the list, the exact number — for a link policy as well as a wallet one. Not found
                              // anywhere = an error: ticking "the first checkbox" would pay / send another customer's proposal.
                              const search = proposalNumber
                                ? await findProposalAcrossPages(driver, proposalNumber, { log: (line) => console.log(`[${jobId}] ↳ ${line}`) })
                                : { found: false, reason: "the policy has no proposal number to look for", scanned: [] };
                              if (!search.found) {
                                throw new PaymentStepError(
                                  `Proposal ${proposalNumber || "(no number on the policy)"} is not listed in Reliance's Pending Quotes (${describeScan(search)}), so the ${walletStrict ? "wallet payment was not started" : "payment link was not sent"}. Nothing was ticked, paid or sent.`,
                                  { code: "PROPOSAL_NOT_LISTED" }
                                );
                              }
                              proposalCheckbox = search.checkbox;
                              console.log(
                                `✅ Found proposal checkbox for: ${proposalNumber} (exact match, page ${search.page} of ${search.pages})`
                              );
                            } else if (walletStrict) {
                              proposalCheckbox = proposalNumber
                                ? await waitForProposalCheckbox(driver, proposalNumber, { findInPage: findProposalCheckboxInPage })
                                : null;
                              if (!proposalCheckbox) {
                                throw new PaymentStepError(
                                  `Proposal ${proposalNumber || "(no number on the policy)"} is not listed in Reliance's Pending Quotes, so the wallet payment was not started. Nothing was ticked or paid.`,
                                  { code: "PROPOSAL_NOT_LISTED" }
                                );
                              }
                              console.log(`✅ Found proposal checkbox for: ${proposalNumber} (exact match)`);
                            }

                            if (proposalNumber && !proposalCheckbox) {
                              try {
                                proposalCheckbox = await driver.wait(
                                  until.elementLocated(By.xpath(`//input[@type='checkbox' and contains(@onclick, '${proposalNumber}')]`)),
                                  10000
                                );
                                console.log(`✅ Found proposal checkbox for: ${proposalNumber}`);
                              } catch (e) {
                                console.log(`⚠️  Could not find checkbox with proposal number: ${proposalNumber}`);
                              }
                            }

                            // If not found by proposal number, try to find by ID pattern
                            if (!proposalCheckbox && !walletStrict) {
                              const checkboxes = await driver.findElements(
                                By.xpath("//input[@type='checkbox' and starts-with(@id, 'chkR')]")
                              );
                              if (checkboxes.length > 0) {
                                proposalCheckbox = checkboxes[0]; // Get first matching checkbox
                                console.log("✅ Found first proposal checkbox");
                              }
                            }

                            if (proposalCheckbox) {
                              await driver.executeScript(
                                "arguments[0].scrollIntoView({block: 'center'});",
                                proposalCheckbox
                              );
                              await driver.sleep(100); // old 500 - the scroll is instant (speed round 4)

                              await proposalCheckbox.click();
                              console.log("✅ Clicked proposal checkbox");

                              // The tick's own request (the amount) answered: the portal idle (old: a flat 2 s, never longer
                              // now - speed round 4). The wallet's "only ours ticked" check below reads it as before.
                              await relianceSettle.idleOrPause(driver, 2000);

                              if (walletStrict) {
                                // exactly one proposal ticked, and it is this one — before Pay, before any amount
                                const selection = await readSelection(driver, proposalNumber);
                                if (!selection.onlyOurs) {
                                  throw new PaymentStepError(
                                    `Reliance's Pending Quotes does not have only proposal ${proposalNumber} ticked (ticked now ${selection.ticked.length}), so the wallet payment was not started. Nothing was paid.`,
                                    { code: "WRONG_PROPOSAL" }
                                  );
                                }
                                walletSelectionVerified = true;
                              }

                              // === STEP 9: Check TP Declaration checkbox ===
                              console.log("Looking for TP Declaration checkbox...");
                              try {
                                const tpDeclaration = await driver.wait(
                                  until.elementLocated(By.css("input#TPDeclaration1")),
                                  5000
                                );

                                await driver.executeScript(
                                  "arguments[0].scrollIntoView({block: 'center'});",
                                  tpDeclaration
                                );
                                await driver.sleep(100); // old 500 - the scroll is instant (speed round 4)

                                await tpDeclaration.click();
                                console.log("✅ Checked TP Declaration");

                                await relianceSettle.idleOrPause(driver, 1500); // old: a flat 1.5 s (speed round 4)

                                await stopIfHeld(data, "before Pay (nothing is paid)");
                                // [MC] 5: last look before Pay — the proposal is saved and KYC done (no-op unless the Breaker is on)
                                Breaker.checkpoint(`${mcLabel}/payment`); // [MC] 5

                                // === STEP 10: Click Pay button ===
                                console.log("Looking for Pay button...");
                                try {
                                  const payButton = await driver.wait(
                                    until.elementLocated(By.css("input#Paymentbtn")),
                                    5000
                                  );

                                  await driver.executeScript(
                                    "arguments[0].scrollIntoView({block: 'center'});",
                                    payButton
                                  );
                                  await driver.sleep(100); // old 500 - the scroll is instant (speed round 4)

                                  const beforePayUrl = await relianceSettle.urlNow(driver);
                                  await payButton.click();
                                  console.log("✅ Clicked Pay button");

                                  // Until the page Pay opens has loaded (old: a flat 3 s, never longer now - speed round 4).
                                  await relianceSettle.untilLeft(driver, beforePayUrl, 3000, { quietMs: 300 });

                                  // The page Pay opened — the "Make Payment Page" card of the View page. Saved before the payment
                                  // link / wallet steps below (a wallet policy stops right after this, on that page).
                                  if (isProcessLinksEnabled()) {
                                    await saveCurrentPageLink(driver, "paymentLink", data, jobId, {
                                      notSameAs: pendingQuotesPageUrl,
                                      reject: /\/(Login|Logout)\b/i,
                                    });
                                  }

                                  // === Payment Link Flow (Conditional) ===
                                  console.log(`Debug Paymentmethod: '${data.Paymentmethod}'`);

                                  if (data.Paymentmethod && data.Paymentmethod.toLowerCase() === 'link') {
                                    console.log("👉 Payment Method is LINK. Handling Send Payment Link flow...");
                                    try {
                                      // 1. Open Dropdown
                                      // User provided: <span unselectable="on" class="k-dropdown-wrap k-state-default">
                                      console.log("Opening Payment Type dropdown...");
                                      const dropdown = await driver.wait(
                                        until.elementLocated(By.css(".k-dropdown-wrap")),
                                        10000
                                      );
                                      await driver.executeScript("arguments[0].scrollIntoView({block: 'center'});", dropdown);
                                      await relianceSettle.idleOrPause(driver, 500, { stableMs: 300 }); // old: a flat 500 ms - now until Reliance is idle, never longer (speed 2026-12-29)
                                      await dropdown.click();
                                      await relianceSettle.idleOrPause(driver, 1000, { stableMs: 300 }); // old: a flat 1000 ms - now until Reliance is idle, never longer (speed 2026-12-29)

                                      // 2. Select "Send Payment Link" Option
                                      // User provided: Sent Payment Link option
                                      console.log("Selecting 'Send Payment Link'...");
                                      const linkOption = await driver.wait(
                                        until.elementLocated(By.xpath("//li[contains(text(), 'Send Payment Link')]")),
                                        5000
                                      );
                                      await linkOption.click();
                                      console.log("✅ Selected 'Send Payment Link' from dropdown");
                                      await relianceSettle.idleOrPause(driver, 2000, { stableMs: 300 }); // old: a flat 2000 ms - now until Reliance is idle, never longer (speed 2026-12-29)

                                      // 3. Confirm Popup (OK Button)
                                      // User provided: <button ...><span class="ui-button-text">Ok</span></button>
                                      console.log("Waiting for OK popup...");
                                      try {
                                        const okButton = await driver.wait(
                                          until.elementLocated(By.xpath("//span[text()='Ok']/parent::button")),
                                          10000
                                        );
                                        await driver.wait(until.elementIsVisible(okButton), 5000);
                                        await okButton.click();
                                        console.log("✅ Clicked OK on popup");
                                      } catch (okErr) {
                                        console.log("⚠️ OK button not found via primary XPath, trying alternative...");
                                        try {
                                          const okBtnAlt = await driver.findElement(By.css("button.ui-button span.ui-button-text"));
                                          if ((await okBtnAlt.getText()) === 'Ok') {
                                            await okBtnAlt.click();
                                            console.log("✅ Clicked OK via CSS selector");
                                          }
                                        } catch (e) {
                                          console.log("⚠️ Could not click OK button: " + e.message);
                                        }
                                      }
                                      await relianceSettle.idleOrPause(driver, 2000, { stableMs: 300 }); // old: a flat 2000 ms - now until Reliance is idle, never longer (speed 2026-12-29)

                                      // 4. Click Yes Button (SendMail)
                                      // User provided: <input type="button" class="buttonSmall" value="Yes" onclick="SendMail(this)">
                                      console.log("Waiting for Yes (SendMail) button...");
                                      try {
                                        const yesButton = await driver.wait(
                                          until.elementLocated(By.css("input[value='Yes'][onclick*='SendMail']")),
                                          10000
                                        );
                                        await driver.wait(until.elementIsVisible(yesButton), 5000);
                                        await yesButton.click();
                                        console.log("✅ Clicked Yes (Send Mail) button");
                                        paymentDone = "link"; // stage 3 done: the link was sent
                                      } catch (yesErr) {
                                        console.log("⚠️ Yes button not found: " + yesErr.message);
                                        paymentProblem = "the Yes (Send Mail) button did not appear";
                                      }

                                    } catch (linkFlowErr) {
                                      console.log("❌ Error in Payment Link flow: " + linkFlowErr.message);
                                      paymentProblem = `the payment link step failed - ${linkFlowErr.message}`;
                                    }
                                  } else if (isWalletCdtEnabled() && isWalletPayment(data.Paymentmethod)) {
                                    // WALLET with the CDT option (relianceWalletCdt.js): is the option there, choose it, enter
                                    // the payable amount, Add — then WAIT. Ends in an error (with a screenshot) or a stop.
                                    // RELIANCE_WALLET_CDT_ENABLED=false brings back the plain hold below.
                                    console.log(`👉 Payment Method is '${data.Paymentmethod || 'wallet'}' — paying with the CDT option.`);
                                    const walletArgs = {
                                      driver,
                                      proposalNumber,
                                      selectionVerified: walletSelectionVerified,
                                      checkpoint: (name) => Breaker.checkpoint(`${mcLabel}/${name}`), // [MC] 5
                                      log: (line) => console.log(`[${jobId}] ↳ ${line}`),
                                      stop: (message, details) => stopper(message, details),
                                      shot: async (label) => {
                                        const base64 = await driver.takeScreenshot();
                                        const key = generateScreenshotKey(
                                          data._jobIdentifier || `job_${Date.now()}`,
                                          data._attemptNumber || 1,
                                          `wallet/${label}`
                                        );
                                        const url = await uploadScreenshotToS3(base64, key);
                                        return { url, key };
                                      },
                                    };
                                    if (isWalletSubmitEnabled()) {
                                      // After Add: Submit Details (once, behind a note on the policy), the policy number, the policy PDF —
                                      // saved on the policy. Returns for an issued policy whose PDF is stored (the run goes on to the
                                      // Brisk / merge steps below and the policy completes); every other end is an error or a stop.
                                      // RELIANCE_WALLET_SUBMIT_ENABLED=false = the wait after Add, exactly as before.
                                      const issued = await payWithCdtAndIssue({
                                          ...walletArgs,
                                          data,
                                          jobId,
                                          downloadDir:
                                            jobBrowser?.profileInfo?.downloadDir ||
                                            path.join(ROOT_DIR, "reliance_pdf", `job_${jobId}`),
                                          // the same bucket and client the merged PDF goes to (uploadPolicyPdfToS3)
                                          uploadPolicyPdf: uploadPolicyPdfToS3,
                                        }).catch(async (issueErr) => {
                                        // (the owner, 2026-12-30) PDF_MISSING / PDF_NOT_STORED come only AFTER the policy was issued and its number saved:
                                        // the payment is done - it is the Policy download step that failed (the catch below marks stageNow failed).
                                        // The error itself goes on unchanged.
                                        if (issueErr && (issueErr.code === "PDF_MISSING" || issueErr.code === "PDF_NOT_STORED")) {
                                          await markStage(data, "payment", "completed", { mode: "wallet", proposalNumber }, { jobId });
                                          stageNow = "policy";
                                        }
                                        throw issueErr;
                                      });
                                      if (issued.warning && !documentUploadError) documentUploadError = issued.warning;
                                      if (issued.policyNumber) data.policyNumber = issued.policyNumber; // the merged PDF is named after it
      policyPdfOnPolicy = true; // issued, and its PDF is stored (an error was thrown otherwise)
      paymentDone = "wallet"; // stage 3 done: the CDT payment is issued
                                    } else {
                                      await payWithCdtOrStop(walletArgs);
                                    }
                                  } else if (shouldHoldForWallet(data.Paymentmethod)) {
                                    // WALLET: hold right here, on the page Pay opened, browser left open.
                                    // The wallet payment steps are added once they are known. Switch:
                                    // RELIANCE_WALLET_HOLD_ENABLED (relianceWalletHold.js). The stop travels up
                                    // as a thrown error; the catches below let it through.
                                    const holdUrl = await driver.getCurrentUrl().catch(() => null);
                                    console.log(`\n${"⏸️ ".repeat(23)}`);
                                    console.log(`⏸️  [${jobId}] WALLET HOLD — Payment Method is '${data.Paymentmethod || 'wallet'}'`);
                                    console.log(`   Pay was clicked; stopping on the payment page. Nothing is paid at Reliance.`);
                                    console.log(`   Page: ${holdUrl || "(unknown)"}`);
                                    console.log(`${"⏸️ ".repeat(23)}\n`);
                                    stopper(WALLET_HOLD_MESSAGE, { stage: WALLET_HOLD_STAGE, pageUrl: holdUrl });
                                  } else {
                                    console.log(`👉 Payment Method is '${data.Paymentmethod || 'wallet'}', wallet hold is switched off. Skipping Link flow.`);
                                    paymentSkippedByConfig = true; // nothing to do here, as before
                                  }

                                  // === STEP 11: Enter amount in currency input ===
                                  // DISABLED: Not filling amount field as per requirement
                                  /*
                                  console.log("Looking for amount input field...");
                                  try {
                                    // First, try to get the amount from the table row
                                    let amountToEnter = "";

                                    // Find the selected row and get amount
                                    try {
                                      const amountCell = await driver.findElement(
                                        By.xpath("//tr[contains(@class, 'selected')]//td[contains(@class, 'amount') or contains(@data-field, 'amount')]")
                                      );
                                      amountToEnter = await amountCell.getText();
                                      console.log(`Found amount from table: ${amountToEnter}`);
                                    } catch (e) {
                                      // Try alternative: Get from data object
                                      if (data.premium || data.amount || data.totalPremium || data.flaxprice || data.Flaxprice) {
                                        amountToEnter = String(data.premium || data.amount || data.totalPremium || data.flaxprice || data.Flaxprice);
                                        console.log(`Using amount from data: ${amountToEnter}`);
                                      }
                                    }

                                    // Clean amount string (remove currency symbols, commas)
                                    amountToEnter = amountToEnter.replace(/[₹,\s]/g, '').trim();

                                    if (amountToEnter) {
                                      const amountInput = await driver.wait(
                                        until.elementLocated(By.css("input#txtTotalAmountPaidCurrency")),
                                        5000
                                      );

                                      await driver.executeScript(
                                        "arguments[0].scrollIntoView({block: 'center'});",
                                        amountInput
                                      );
                                      await driver.sleep(500);

                                      // Click on the input to focus
                                      await amountInput.click();
                                      await driver.sleep(500);

                                      // Since it's readonly, use JavaScript to set value
                                      await driver.executeScript(`
                                          var input = arguments[0];
                                          input.removeAttribute('readonly');
                                          input.value = '${amountToEnter}';
                                          input.setAttribute('readonly', 'readonly');
                                          var event = new Event('change', { bubbles: true });
                                          input.dispatchEvent(event);
                                          var inputEvent = new Event('input', { bubbles: true });
                                          input.dispatchEvent(inputEvent);
                                        `, amountInput);

                                      console.log(`✅ Entered amount: ${amountToEnter}`);

                                      // Also try to set the hidden input if exists
                                      try {
                                        await driver.executeScript(`
                                            var hiddenInput = document.getElementById('txtTotalAmountPaid');
                                            if (hiddenInput) {
                                              hiddenInput.value = '${amountToEnter}';
                                              var event = new Event('change', { bubbles: true });
                                              hiddenInput.dispatchEvent(event);
                                            }
                                          `);
                                      } catch (e) {
                                        // Ignore
                                      }

                                      await driver.sleep(2000);
                                      console.log("✅ Payment flow completed successfully!");
                                    } else {
                                      console.log("⚠️  Could not determine amount to enter");
                                    }

                                  } catch (amountErr) {
                                    console.log(`⚠️  Amount input error: ${amountErr.message}`);
                                  }
                                  */
                                  console.log("⏭️  Skipping amount field (disabled)");


                                } catch (payBtnErr) {
                                  if (isAutomationStop(payBtnErr) || payBtnErr.portalRejected) throw payBtnErr;
                                  console.log(`⚠️  Pay button error: ${payBtnErr.message}`);
                                  paymentProblem = `the Pay step failed - ${payBtnErr.message}`;
                                }

                              } catch (tpErr) {
                                if (isAutomationStop(tpErr) || tpErr.portalRejected) throw tpErr;
                                console.log(`⚠️  TP Declaration error: ${tpErr.message}`);
                                paymentProblem = `the TP declaration step failed - ${tpErr.message}`;
                              }
                            } else {
                              console.log("❌ Could not find proposal checkbox");
                              paymentProblem = "the proposal was not found in Pending Quotes";
                            }

                          } catch (proposalErr) {
                            if (isAutomationStop(proposalErr) || proposalErr.portalRejected) throw proposalErr;
                            console.log(`⚠️  Proposal checkbox error: ${proposalErr.message}`);
                            paymentProblem = `the proposal checkbox step failed - ${proposalErr.message}`;
                          }

                        } catch (paymentMenuErr) {
                          if (isAutomationStop(paymentMenuErr) || paymentMenuErr.portalRejected) throw paymentMenuErr;
                          console.log(`⚠️  Payment menu error: ${paymentMenuErr.message}`);
                          paymentProblem = `Pending Quotes could not be opened - ${paymentMenuErr.message}`;
                        }

          if (paymentDone) {
            await markStage(data, "payment", "completed", { mode: paymentDone, proposalNumber }, { jobId });
            // its own step (the owner, 2026-12-30): a wallet payment returns only with the PDF stored. A payment link has no
            // Policy download step (the customer pays later) - it reads "na" from the payment's mode
            if (paymentDone === "wallet") await markStage(data, "policy", "completed", { policyNumber: data.policyNumber || null }, { jobId });
          } else if (!paymentSkippedByConfig) {
            const linkPolicy = !!(data.Paymentmethod && String(data.Paymentmethod).toLowerCase() === "link");
            throw new RelianceStageError(
              paymentNotDoneMessage(proposalNumber, { link: linkPolicy, why: paymentProblem }),
              { stage: "payment" }
            );
          }


          // === OLD FLOW COMMENTED OUT ===
          /*
          // Click Make Payment button
          console.log("Looking for Make Payment button...");
          const makePaymentButton = await driver.wait(
            until.elementLocated(By.id("BtnmakeLive")),
            10000
          );
          await driver.wait(until.elementIsVisible(makePaymentButton), 5000);
          await driver.wait(until.elementIsEnabled(makePaymentButton), 5000);
          await driver.executeScript(
            "arguments[0].scrollIntoView({block: 'center'});",
            makePaymentButton
          );
          await driver.sleep(500);
 
          try {
            await makePaymentButton.click();
          } catch {
            await driver.executeScript(
              "arguments[0].click();",
              makePaymentButton
            );
          }
          console.log("Clicked Make Payment button!");
          await driver.sleep(3000);
 
          // Check the policy checkbox (using dynamic ID pattern)
          console.log("Looking for policy checkbox...");
          try {
            // Try to find checkbox with pattern chkR followed by numbers
            const policyCheckbox = await driver.wait(
              until.elementLocated(
                By.css("input[id^='chkR'][type='checkbox']")
              ),
              10000
            );
            await driver.wait(until.elementIsVisible(policyCheckbox), 5000);
            await driver.executeScript("arguments[0].click();", policyCheckbox);
            console.log("Checked policy checkbox!");
            await driver.sleep(1000);
          } catch (err) {
            console.log("Could not find policy checkbox:", err.message);
          }
 
          // Check TP Declaration checkbox
          console.log("Looking for TP Declaration checkbox...");
          try {
            const tpDeclarationCheckbox = await driver.wait(
              until.elementLocated(By.id("TPDeclaration")),
              10000
            );
            await driver.wait(
              until.elementIsVisible(tpDeclarationCheckbox),
              5000
            );
            // await driver.executeScript(
            //   "arguments[0].click();",
            //   tpDeclarationCheckbox
            // );
 
            const checkbox = await driver.findElement(By.id("TPDeclaration"));
            const isChecked = await checkbox.isSelected();
 
            if (!isChecked) {
              await checkbox.click();
              console.log("✅ TP Declaration checkbox checked");
            } else {
              console.log("☑️ Already checked");
            }
 
            console.log("Checked TP Declaration checkbox!");
            await driver.sleep(1000);
          } catch (err) {
            console.log("Could not find TP Declaration checkbox:", err.message);
          }
 
          // Click Pay button
          console.log("Looking for Pay button...");
          const payButton = await driver.wait(
            until.elementLocated(By.id("Paymentbtn")),
            10000
          );
          await driver.wait(until.elementIsVisible(payButton), 5000);
          await driver.wait(until.elementIsEnabled(payButton), 5000);
          await driver.executeScript(
            "arguments[0].scrollIntoView({block: 'center'});",
            payButton
          );
          await driver.sleep(500);
 
          try {
            await payButton.click();
          } catch {
            await driver.executeScript("arguments[0].click();", payButton);
          }
          console.log("Clicked Pay button!");
          await driver.sleep(3000);
 
          // Handle Payment Type dropdown
          console.log("Handling Payment Type dropdown...");
          try {
            const paymentTypeDropdown = await driver.wait(
              until.elementLocated(
                By.css("span[aria-owns='ddlPaymentType_listbox']")
              ),
              10000
            );
            await driver.executeScript(
              "arguments[0].click();",
              paymentTypeDropdown
            );
            await driver.sleep(1000);
 
            // Select "Send Payment Link" option
            const sendPaymentLinkOption = await driver.wait(
              until.elementLocated(
                By.xpath("//li[contains(text(), 'Send Payment Link')]")
              ),
              5000
            );
            await driver.executeScript(
              "arguments[0].click();",
              sendPaymentLinkOption
            );
            console.log("Selected 'Send Payment Link' from dropdown!");
            await driver.sleep(2000);
          } catch (err) {
            console.log("Could not handle Payment Type dropdown:", err.message);
          }
 
          // Click Add button
          console.log("Looking for Add button...");
          try {
            const addButton = await driver.wait(
              until.elementLocated(
                By.css("input[onclick*='AddRowToPaymentDetailsGrid']")
              ),
              10000
            );
            await driver.wait(until.elementIsVisible(addButton), 5000);
            await driver.wait(until.elementIsEnabled(addButton), 5000);
            await driver.executeScript(
              "arguments[0].scrollIntoView({block: 'center'});",
              addButton
            );
            await driver.sleep(500);
 
            try {
              await addButton.click();
            } catch {
              await driver.executeScript("arguments[0].click();", addButton);
            }
            console.log("Clicked Add button!");
            await driver.sleep(2000);
 
            // Click OK button in modal
            console.log("Looking for OK button in modal...");
            const okButton = await driver.wait(
              until.elementLocated(By.id("btnAddRowToGrid")),
              10000
            );
            await driver.wait(until.elementIsVisible(okButton), 5000);
            await driver.wait(until.elementIsEnabled(okButton), 5000);
            await driver.executeScript("arguments[0].click();", okButton);
            console.log("Clicked OK button in modal!");
            await driver.sleep(2000);
          } catch (err) {
            console.log("Could not handle Add button flow:", err.message);
          }
 
          // Click Yes button
          console.log("Looking for Yes button...");
          try {
            // const yesButton = await driver.wait(
            //   until.elementLocated(
            //     By.css("input[onclick*='SendMail'][value='Yes']")
            //   ),
            //   10000
            // );
            // await driver.wait(until.elementIsVisible(yesButton), 5000);
            // await driver.wait(until.elementIsEnabled(yesButton), 5000);
            // await driver.executeScript(
            //   "arguments[0].scrollIntoView({block: 'center'});",
            //   yesButton
            // );
            // await driver.sleep(500);
            // console.log("Filling email...");
            // const emailInput = await driver.findElement(By.id("txtEmailID"));
            // await emailInput.sendKeys(data?.email);
            // await driver.sleep(1000);
            const okButton = await driver.findElement(
              By.css(
                ".ui-dialog-buttonpane .ui-dialog-buttonset button:first-child"
              )
            );
            await okButton.click();
            console.log("✅ Clicked OK button");
 
            try {
              await yesButton.click();
            } catch {
              await driver.executeScript("arguments[0].click();", yesButton);
            }
            console.log("Clicked Yes button!");
            await driver.sleep(3000);
          } catch (err) {
            console.log("Could not find Yes button:", err.message);
          }
 
          // try {
          //   // Wait for the popup container to be visible
          //   const popup = await driver.wait(
          //     until.elementLocated(By.css(".k-window")),
          //     10000
          //   );
 
          //   // Wait until it’s displayed
          //   await driver.wait(async () => {
          //     return await popup.isDisplayed();
          //   }, 5000);
 
          //   // Find the "Yes" button inside the popup
          //   const yesButton = await popup.findElement(
          //     By.css('input[value="Yes"]')
          //   );
 
          //   // Click it
          //   await yesButton.click();
 
          //   console.log("✅ Clicked 'Yes' on Contact Details popup");
          // } catch (err) {
          //   console.error("❌ Failed to click 'Yes':", err.message);
          // }
 
          console.log("All post-calculation elements handled successfully!");
          */
        } catch (err) {
          if (isAutomationStop(err)) throw err;
          console.log("Error handling post-calculation elements:", err.message);

          // Stage 2 failed: stop at the KYC (the owner's rule, 2026-10-19) - the screenshot, the KYC note, stage 2 = failed.
          // No Pending Quotes, no Pay, no links; Re-submit runs only the KYC again, with the same proposal (relianceStages.js).
          if (stageNow === "kyc" && !kycAccepted) {
            if (skipsKycFallback(err)) console.log("🛑 Stopped on the KYC page (KYC name mismatch) - Pending Quotes and Pay are not opened");
            else console.log("🛑 Stopped at the KYC - Pending Quotes and Pay are not opened");
            const stopped = await stopAtKycFailure({
              data,
              jobId,
              error: err,
              proposalNumber: data.proposalNumber || data.proposal_number,
              shots: kycShots,
              log: (line) => console.log(line),
            });
            postCalculationFailed = true;
            postCalculationError = stopped.message;
            thisScreenshotUrl = stopped.screenshotUrl;
            thisScreenshotKey = stopped.screenshotKey;
            if (!thisScreenshotUrl) {
              const errorInfo = await captureErrorScreenshot(driver, err, data, "post-calculation-error");
              thisScreenshotUrl = errorInfo.screenshotUrl;
              thisScreenshotKey = errorInfo.screenshotKey;
            }
          } else {
            // Mark post-calculation as failed
            postCalculationFailed = true;
            postCalculationError = err.message;

            // Capture error screenshot using centralized handler
            const errorInfo = await captureErrorScreenshot(
              driver,
              err,
              data,
              "post-calculation-error"
            );

            // Store onPageError if found (a payment-step failure keeps its own, exact sentence)
            if (errorInfo.onPageError && !err.keepMessage) {
              postCalculationError = errorInfo.onPageError;
            }

            // Store screenshot details for the caller
            thisScreenshotUrl = errorInfo.screenshotUrl;
            thisScreenshotKey = errorInfo.screenshotKey;

            // the stage this run was in (the KYC is recorded above; a KYC already accepted is never undone here)
            if (stageNow !== "kyc") await markStage(data, stageNow, "failed", { error: postCalculationError }, { jobId });
          }
        }

        console.log("All vehicle details filled successfully!");
      } catch (err) {
        if (isAutomationStop(err)) throw err;
        console.log("Error handling post-submission elements:", err.message);

        // Mark post-submission as failed
        postSubmissionFailed = true;
        postSubmissionError = err.message;

        // Capture error screenshot using centralized handler
        const errorInfo = await captureErrorScreenshot(
          driver,
          err,
          data,
          "post-submission-error"
        );

        if (errorInfo.onPageError) {
          postSubmissionError = errorInfo.onPageError;
        }

        thisScreenshotUrl = errorInfo.screenshotUrl;
        thisScreenshotKey = errorInfo.screenshotKey;

        // Don't throw error here, just set flag to mark job as failed
      }
    } catch (err) {
      if (isAutomationStop(err)) throw err;
      console.log("Error filling modal fields:", err.message);
      // Capture error screenshot using centralized handler
      await captureErrorScreenshot(driver, err, data, "modal-error");
      throw err;
    }
    } // end of: if (!issuedRecovery) — the form

    // If any post-submission/calculation failure occurred, return it
    if (postCalculationFailed || postSubmissionFailed) {
      // This path RETURNS rather than throwing, so the catch below never runs —
      // without this the browser would be closed on exactly the failures that
      // are most worth inspecting.
      hadError = true;
      const finalResult = {
        success: false,
        error: postCalculationError || postSubmissionError || "Process failed",
        postSubmissionFailed: true,
        stage: postCalculationFailed ? "post-calculation" : "post-submission",
      };

      // Include screenshot details if we have them
      if (typeof thisScreenshotUrl !== "undefined" && thisScreenshotUrl) {
        finalResult.screenshotUrl = thisScreenshotUrl;
        finalResult.screenshotKey = thisScreenshotKey;
      }

      return finalResult;
    }

    // === STEP 9: Call Brisk Certificate API ===
    let briskPdfPath = null;
    let reliancePdfPath = null;
    let mergedPdfInfo = null;

    // The Brisk certificate IS the PA (personal accident) cover. When PA cover
    // was not selected there is nothing to certify, so the API must not be
    // called at all — previously every policy called it, and a failure on a
    // non-PA policy marked an otherwise clean job "completed_with_errors".
    // Accepts real booleans and the "true"/"1"/"yes" strings that arrive from
    // FormData.
    // Shared with National — see briskCertificate.js.
    // [MC] 4: no inline Brisk certificate. In a multi-company policy PA through Brisk is its own `pa` part (API only,
    // lib/briskPartRunner.js); buying it here as well would charge the master wallet twice.
    const briskDecision = { create: false, reason: "PA through Brisk is its own part of a multi-company policy" }; // [MC] 4
    const shouldCreateBrisk = briskDecision.create;

    /** Locate this job's downloaded Reliance policy PDF (own folder only). */
    const findReliancePdf = () => {
      const dir =
        jobBrowser?.profileInfo?.downloadDir ||
        path.join(ROOT_DIR, "reliance_pdf", `job_${jobId}`);
      if (!fs.existsSync(dir)) {
        console.warn(`⚠️  Reliance PDF directory not found: ${dir}`);
        return null;
      }
      const pdfs = fs
        .readdirSync(dir)
        .filter((f) => f.endsWith(".pdf"))
        .map((f) => ({
          path: path.join(dir, f),
          time: fs.statSync(path.join(dir, f)).mtime.getTime(),
        }))
        .sort((a, b) => b.time - a.time);
      if (pdfs.length === 0) {
        console.warn("⚠️  No PDF files found in this job's download folder");
        return null;
      }
      return pdfs[0].path;
    };

    if (!shouldCreateBrisk) {
      console.log(
        `[${jobId}] ⏭️  Skipping Brisk Certificate creation — ${briskDecision.reason}.`
      );

      // Still upload the customer's Reliance policy PDF; only the Brisk
      // certificate (and therefore the merge) is skipped.
      try {
        reliancePdfPath = findReliancePdf();
        if (policyPdfOnPolicy) {
          // nothing to merge with, and the PDF is on the policy already — no call to the merge service, the run completes
          console.log(`[${jobId}] ✅ The policy PDF is already stored on the policy — nothing to merge, completing.`);
        } else if (reliancePdfPath) {
          console.log("🔄 Uploading Reliance policy PDF (no merge needed)...");
          mergedPdfInfo = await mergePDFsAndUpload(reliancePdfPath, null, data);
          console.log("✅ Reliance PDF uploaded:", mergedPdfInfo);
        }
      } catch (uploadError) {
        console.error("❌ Failed to upload Reliance PDF:", uploadError.message);
        // Non-fatal: the policy itself was submitted successfully
      }

      return {
        success: true,
        briskCertificateSkipped: true,
        reliancePdfPath,
        mergedPdf: mergedPdfInfo,
        documentUploadError: documentUploadError,
      };
    }

    try {
      console.log(`📝 Creating Brisk Certificate (PA Cover through Brisk)...`);
      const briskResult = await createBriskCertificate(data);
      console.log("✅ Brisk Certificate created successfully:", briskResult);

      // Download the Brisk PDF if downloadUrl is available
      if (briskResult.downloadUrl) {
        try {
          console.log("📥 Downloading Brisk Certificate PDF...");
          briskPdfPath = await downloadBriskPDF(
            briskResult.downloadUrl,
            briskResult.policyId
          );
          console.log(`✅ Brisk PDF saved to: ${briskPdfPath}`);

          // Store the certificate immediately, independently of the merge.
          // The merge only runs when the Reliance PDF is also present — and
          // when it is not (see "No PDF files found"), the certificate used to
          // be left on local disk and lost at cleanup.
          await uploadBriskCertificate(
            briskPdfPath,
            briskResult.policyId,
            data,
            jobId
          );
        } catch (downloadError) {
          console.error("❌ Failed to download Brisk PDF:", downloadError.message);
          // Continue even if download fails
        }
      }

      // === STEP 10: Find Reliance PDF and Merge with Brisk PDF ===
      if (briskPdfPath) {
        try {
          console.log("🔍 Looking for Reliance PDF...");

          // Find the latest PDF in THIS JOB'S OWN download folder. The old
          // code scanned the shared reliance_pdf/ root for the newest file —
          // with parallel windows that could pick up ANOTHER customer's policy
          // PDF and merge/upload it under this job's policyId. Each cloned
          // browser now downloads into reliance_pdf/job_<jobId>/ (set in
          // sessionManager/browserv2), so only this job's files are visible.
          const reliancePdfDir =
            jobBrowser?.profileInfo?.downloadDir ||
            path.join(ROOT_DIR, "reliance_pdf", `job_${jobId}`);

          if (fs.existsSync(reliancePdfDir)) {
            const pdfFiles = fs.readdirSync(reliancePdfDir)
              .filter((file) => file.endsWith(".pdf"))
              .map((file) => ({
                name: file,
                path: path.join(reliancePdfDir, file),
                time: fs.statSync(path.join(reliancePdfDir, file)).mtime.getTime(),
              }))
              .sort((a, b) => b.time - a.time); // Sort by newest first

            if (pdfFiles.length > 0) {
              reliancePdfPath = pdfFiles[0].path;
              console.log(`✅ Found Reliance PDF: ${reliancePdfPath}`);

              // Merge PDFs, upload to AWS, and update policy
              console.log("🔄 Starting PDF merge and upload process...");
              mergedPdfInfo = await mergePDFsAndUpload(
                reliancePdfPath,
                briskPdfPath,
                data
              );
              console.log(
                "✅ PDFs merged and uploaded successfully:",
                mergedPdfInfo
              );
            } else {
              console.warn("⚠️  No PDF files found in reliance_pdf folder");
            }
          } else {
            console.warn(
              `⚠️  Reliance PDF directory not found: ${reliancePdfDir}`
            );
          }
        } catch (mergeError) {
          console.error("❌ Failed to merge PDFs:", mergeError.message);
          // Continue even if merge fails - we still have individual PDFs
        }
      }

      return {
        success: true,
        briskCertificate: {
          ...briskResult,
          localPdfPath: briskPdfPath,
        },
        reliancePdfPath: reliancePdfPath,
        mergedPdf: mergedPdfInfo,
        documentUploadError: documentUploadError,
      };
    } catch (briskError) {
      console.error("❌ Failed to create Brisk Certificate:", briskError.message);
      // Don't retry the job (form already submitted, money involved) but report
      // the failure so the job is marked completed_with_errors, not completed
      return {
        success: true,
        briskCertificateError: briskError.message,
        documentUploadError: documentUploadError,
      };
    }
  } catch (e) {
    // A Hold that stopped a running step (armLiveHold) is a stop, whatever a helper made of the error on its way up.
    if (!isAutomationStop(e) && liveHoldStopOf(data)) e = liveHoldStopOf(data);
    // stopper() / Breaker.checkpoint() ended the run on purpose. Hand it back as a
    // stop: no error screenshot, no retry, and (KEEP_BROWSER_OPEN_ON_ERROR) the
    // browser stays on the page where it stopped.
    if (isAutomationStop(e)) {
      // a hold-stop closes the window and deletes this job's browser profile (a fresh session on Release); any other
      // stop keeps the window when KEEP_BROWSER_OPEN_ON_ERROR says so, as before
      hadError = !isHoldStop(e);
      console.log(`[${jobId}] ⏸️  ${e.message}`);
      const stopped = stoppedResult(e);
      stopped.pageUrl = driver ? await driver.getCurrentUrl().catch(() => null) : null;
      // a stop that took a picture of where it stopped (the CDT payment after Add) hands it to the error log
      if (e.details && e.details.screenshotUrl) {
        stopped.screenshotUrl = e.details.screenshotUrl;
        stopped.screenshotKey = e.details.screenshotKey || null;
      }
      return stopped;
    }

    console.error("[relianceForm] Error:", e.message || e);
    hadError = true;

    // Capture error screenshot using centralized handler
    const errorDetails = await captureErrorScreenshot(driver, e, data, "form-error");

    return {
      success: false,
      error: errorDetails.onPageError || beautifyError(e),
      onPageError: errorDetails.onPageError,
      errorStack: e.stack,
      screenshotUrl: errorDetails.screenshotUrl,
      screenshotKey: errorDetails.screenshotKey,
      pageSourceUrl: errorDetails.pageSourceUrl,
      pageSourceKey: errorDetails.pageSourceKey,
      timestamp: new Date(),
      stage: `${mcKind}-form`, // [MC] 5: which of the two failed (the original says "login-form")
      postSubmissionFailed: false,
      // An error that says no retry can fix it (a Title Reliance cannot take, lib/proposerTitle.js TitleError) ends the
      // part here; without this it came back as "retryable -> pending" and a new window opened every minute.
      ...(e && e.nonRetryable === true ? { retryable: false } : {}),
    };
  } finally {
    disarmLiveHold(data); // before the cleanup: the window must close
    // Cleanup: Always close browser and delete cloned profile
    if (jobBrowser) {
      await cleanupJobBrowser(jobBrowser, { hadError });
    }
  }
}

async function getCaptchaScreenShot(driver, filename = "image_screenshot") {
  const imgElement = await driver.findElement(By.id("CaptchaImage"));

  const imageBase64 = await imgElement.takeScreenshot(true);

  fs.writeFileSync(`${filename}.png`, imageBase64, "base64");
  console.log(`Screenshot saved as ${filename}.png`);
}
//txtEmailID
// Test data
const testData = {
  proposerTitle: "Mr.",
  firstName: "John",
  middleName: "M",
  lastName: "Doe",
  dob: "06-10-2007",
  fatherTitle: "Mr.",
  fatherFirstName: "Robert",
  flatNo: "101",
  floorNo: "1",
  premisesName: "Sunshine Apartments",
  blockNo: "A",
  road: "MG Road",
  customerState: "tamilnadu", // the Online Policy's State/Union Territory (reliance/relianceState.js)
  pinCode: "614630",
  area: "MG Road",
  mobile: "9876543210",
};

module.exports = { fillRelianceMultiForm, getCaptchaScreenShot }; // [MC] 6
