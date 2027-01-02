/**
 * A clearer copy of the customer's KYC card picture, for KSHEMA's SECOND try only (owner, 2027-01-02: KSHEMA's Aadhaar
 * reading gets the name wrong on unclear pictures - "image ahh thelivakurathuku ... contrast / sharp ... motham 2 thadava
 * matum ... edit panuna atha save pana kudathu, only anga matum than use pananum").
 *
 *   - made with the ffmpeg the project already ships (ffmpeg-static): grain cleaned, a small picture made bigger,
 *     dull / dark light stretched to full black-and-white, a little more contrast, text-friendly sharpening. Colours
 *     are kept, and a phone photo stored sideways (EXIF) comes out upright.
 *   - written ONLY to the temp_uploads folder next to the downloaded original, as a new file. The original is never
 *     changed, nothing is uploaded to S3 or written to the policy, and the caller deletes the copy as soon as the KYC
 *     page is done with it (kshemaKycDocument.js discardDocument).
 *   - pictures only (JPEG / PNG / WebP). A PDF is never changed: null.
 *   - the copy is checked like any downloaded document (its first bytes say JPEG, not empty, not too big); anything
 *     wrong = null, and the caller keeps the first try's answer.
 *
 * No colon in any sentence (the operator's messages keep only the text after the last one).
 */
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const { inspectDocumentFile } = require("../reliance/relianceKycSubmit");

const PICTURE_KINDS = ["jpeg", "png", "webp"];
const MAX_OUT_BYTES = 5 * 1024 * 1024; // KSHEMA takes a few MB; an Aadhaar picture is a few hundred KB
const FFMPEG_TIMEOUT_MS = 30000; // a 4000 px photo takes about 3 s; this is a ceiling, not an expectation

/**
 * The filter, in ffmpeg's words, in this order (tried on a faded, blurred, grainy card picture, 2027-01-02):
 *   scale      a photo wider than 2000 px is made 2000 wide first (a 4000 px phone photo took 20 s to clean, now 3 s)
 *   nlmeans    grain / JPEG blocks cleaned BEFORE sharpening, so the sharpening does not make the grain worse
 *   scale      a picture narrower than 1600 px is made 1600 wide (lanczos, the sharpest scaler)
 *   normalize  the darkest part made black and the lightest white, all colours together (a dull or dark photo)
 *   eq         contrast 1.2, saturation 1.05
 *   cas        contrast-adaptive sharpening 0.6: letter edges sharper, flat areas left alone
 *   setsar     square pixels
 */
const CLEAR_FILTER = [
  "scale='if(gt(iw,2000),2000,iw)':-2:flags=lanczos",
  "nlmeans=s=4:p=7:r=9",
  "scale='if(lt(iw,1600),1600,iw)':-2:flags=lanczos",
  "normalize=blackpt=black:whitept=white:smoothing=0:independence=0",
  "eq=contrast=1.2:saturation=1.05",
  "cas=strength=0.6",
  "setsar=1",
].join(",");

const ffmpegPath = () => {
  try {
    return require("ffmpeg-static") || "ffmpeg";
  } catch (e) {
    return "ffmpeg";
  }
};

/** Runs ffmpeg once; resolves on exit 0, rejects with its last words otherwise. */
const runFfmpeg = (args, { timeoutMs = FFMPEG_TIMEOUT_MS } = {}) =>
  new Promise((resolve, reject) => {
    execFile(ffmpegPath(), args, { timeout: timeoutMs, windowsHide: true }, (err, _stdout, stderr) => {
      if (err) return reject(new Error(String(stderr || err.message || err).split("\n").filter(Boolean).slice(-1)[0] || "ffmpeg failed"));
      resolve();
    });
  });

/** The ffmpeg words for one picture: quality 2 JPEG (near lossless), one frame, nothing asked. */
const clearArgs = (input, output, quality = 2) => ["-hide_banner", "-loglevel", "error", "-y", "-i", input, "-vf", CLEAR_FILTER, "-frames:v", "1", "-q:v", String(quality), output];

const remove = (p) => {
  try {
    fs.unlinkSync(p);
  } catch (e) {
    // not there
  }
};

/**
 * A clearer copy of `doc` (the downloaded card, { filePath, fileName, kind, size }) -> a doc of the same shape for the
 * copy, or null (not a picture, ffmpeg failed, or the copy is not a good JPEG). Never throws; never touches `doc`.
 * @param {Object} doc
 * @param {Object} [deps]  test seams: run(args), inspect(filePath), log(text)
 */
async function clearerCopy(doc, deps = {}) {
  const run = deps.run || runFfmpeg;
  const inspect = deps.inspect || inspectDocumentFile;
  const say = deps.log || (() => {});
  if (!doc || !doc.filePath || !PICTURE_KINDS.includes(String(doc.kind))) {
    say(`   · The card is not a picture (${(doc && doc.kind) || "nothing"}), so no clearer copy is made`);
    return null;
  }
  const { dir, name } = path.parse(doc.filePath);
  const out = path.join(dir, `${name}_clearer.jpg`);
  for (const quality of [2, 5]) {
    try {
      await run(clearArgs(doc.filePath, out, quality));
    } catch (e) {
      remove(out);
      say(`   · A clearer copy could not be made (${String((e && e.message) || e).replace(/:/g, " -")})`);
      return null;
    }
    let seen;
    try {
      seen = inspect(out);
    } catch (e) {
      seen = null;
    }
    if (!seen || !seen.ok || seen.kind !== "jpeg" || !(seen.size > 0)) {
      remove(out);
      say("   · The clearer copy did not come out as a picture, so it is not used");
      return null;
    }
    if (seen.size <= MAX_OUT_BYTES) {
      say(`   ✨ Made a clearer copy of the card (grain cleaned, brighter, sharper) - ${seen.size} bytes, used for this try only`);
      return { filePath: out, fileName: path.basename(out), kind: "jpeg", size: seen.size, clearer: true };
    }
    remove(out); // too big at this quality: once more, smaller
  }
  say("   · The clearer copy came out too big, so it is not used");
  return null;
}

module.exports = { clearerCopy, CLEAR_FILTER, clearArgs, PICTURE_KINDS, MAX_OUT_BYTES };
