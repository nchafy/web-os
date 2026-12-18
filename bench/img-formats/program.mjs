// WHICH IMAGE FORMATS CAN A PROCESS ACTUALLY TURN INTO PIXELS? The process side.
//
// `bench/m23-blit/program.mjs` answered the question for ONE format: a PNG decodes inside a real
// process in a stripped realm, in an awaited turn, and the pixels come back byte-exact. This asks
// the next question, which is the one `img` is written against: the SAME route, for every format
// the file associations are about to name — JPEG, GIF, WebP and SVG beside the PNG.
//
// THE FORMATS ARE NOT EQUIVALENT AND THAT IS THE WHOLE POINT. `createImageBitmap` takes a `Blob`,
// and the HTML specification routes an SVG `Blob` through a code path that an `ImageBitmap` source
// is not obliged to support: "If the image is an SVG image with no intrinsic dimensions, then
// reject promise with an 'InvalidStateError'", and a worker has no document to resolve one against
// (<https://html.spec.whatwg.org/multipage/imagebitmap-and-animations.html#dom-createimagebitmap>).
// A raster decode is a decoder; an SVG decode is a renderer. So an answer assumed per format is an
// answer invented, and a viewer written against the assumption would ship a window that is blank
// for one of the six extensions its own association table claims.
//
// WHAT IS MEASURED, per format: whether the promise settles, what it settles TO, the extent that
// comes back, and the per-channel delta against `/usr/share/logo.rgba` — the same picture as a
// `DOBJ_BITMAP` payload, which is the one thing here that needs no decoder. Four of the five
// encodings are lossless for this picture, so a delta is a defect; the JPEG's is not, and the
// figure is REPORTED rather than asserted here (`src/share/PROVENANCE-images.txt` measured 15).
//
// THE MIME TYPE IS A SECOND SUBJECT, not a detail. `new Blob([bytes])` carries no type, so the
// decoder sniffs; `new Blob([bytes], { type })` states one. Sniffing is defined for the rasters and
// an SVG has no magic number, so each format is tried BOTH ways and the two results are reported
// side by side. `--control-no-mime` runs only the untyped half, which is the control for any claim
// that the type is load-bearing.
//
// WHERE THE AWAIT IS. Between syscalls, never inside one and never while spinning — constraint 219
// for a promise, measured by `bench/m23-blit/`. This program makes no window and parks in nothing:
// it is the decode and the readback alone, so a failure here is the platform's and not a
// scheduling artefact.

import { BITMAP_HEADER, decodeBitmap } from "/src/abi.mjs";

/** The picture, in the five encodings `/usr/share` ships, plus the MIME type each one is stated as
 *  when it is stated at all. The bitmap is not here: it is the REFERENCE, below. */
const SUBJECTS = Object.freeze([
  Object.freeze({ ext: "png", path: "/usr/share/logo.png", mime: "image/png", lossless: true }),
  Object.freeze({ ext: "jpg", path: "/usr/share/logo.jpg", mime: "image/jpeg", lossless: false }),
  Object.freeze({ ext: "gif", path: "/usr/share/logo.gif", mime: "image/gif", lossless: true }),
  Object.freeze({ ext: "webp", path: "/usr/share/logo.webp", mime: "image/webp", lossless: true }),
  Object.freeze({
    ext: "svg", path: "/usr/share/logo.svg", mime: "image/svg+xml", lossless: true,
  }),
]);

/** The same picture with no decoder in front of it: `[u32 w][u32 h]` then RGBA8 rows. Every delta
 *  below is measured against this, which is why a wrong reference would be a wrong verdict for
 *  every format at once — `decodeBitmap` is the one validator and it refuses a payload that lies. */
const REFERENCE = "/usr/share/logo.rgba";

/** A decode that has not settled in this long has not settled. `bench/m23-blit/` measured a cold
 *  16x16 PNG at seven macrotask turns; this is three orders above it, so `unsettled` means never
 *  and not "not yet". An SVG rejection is expected to be immediate, and a hang would be the one
 *  result neither a yes nor a no. */
const WATCHDOG_MS = 1500;

const msg = (e) => String((e && (e.message || e.name)) || e);
const sleep = (t) => new Promise((r) => setTimeout(r, t));

/**
 * WHAT THE REALM STILL HAS, after `lockdown` ran. A POSITIVE CONTROL ON THE STRIP: a run in which
 * `fetch` were still a function is a run in a realm M6 does not ship, and its figures would be
 * about a different realm. `bench/m23-blit/program.mjs` carries the full argument for the key
 * being `realmHas` and not `realm`.
 */
function realmHas() {
  const has = {};
  for (const name of ["createImageBitmap", "OffscreenCanvas", "Blob", "ImageData", "fetch"]) {
    has[name] = typeof self[name];
  }
  return has;
}

/**
 * ONE DECODE, AWAITED, WITH A WATCHDOG. Answers a row and never throws: a format that rejects is a
 * RESULT here, which is the difference between this probe and a program that assumed.
 *
 * THE WATCHDOG DOES NOT CANCEL THE DECODE — there is no cancel — so a `timeout` row means the
 * promise was still outstanding when this gave up on it, not that the work stopped.
 */
async function decodeOnce(bytes, type) {
  const row = { typed: type !== "", type, settled: false, kind: "", error: "", ms: -1 };
  const t0 = performance.now();
  let promise = null;
  try {
    const blob = type === "" ? new Blob([bytes]) : new Blob([bytes], { type });
    promise = createImageBitmap(blob);
  } catch (e) {
    row.error = `threw synchronously: ${msg(e)}`;
    return { row, bmp: null };
  }
  /* THE REJECTION IS HANDLED IN THE SAME TURN THE CALL IS MADE. An unhandled rejection faults the
   * process (`src/libos/process.mjs`), which would destroy the measurement rather than record it —
   * and a rejection is the EXPECTED result for at least one format here. */
  const settled = promise.then(
    (bmp) => ({ bmp }),
    (e) => ({ error: `rejected: ${msg(e)}` }),
  );
  const got = await Promise.race([settled, sleep(WATCHDOG_MS).then(() => ({ timeout: true }))]);
  row.ms = Math.round((performance.now() - t0) * 1000) / 1000;
  if (got.timeout) {
    row.error = `unsettled after ${WATCHDOG_MS} ms`;
    return { row, bmp: null };
  }
  if (got.error) {
    row.error = got.error;
    return { row, bmp: null };
  }
  row.settled = true;
  row.kind = (got.bmp && got.bmp.constructor && got.bmp.constructor.name) || typeof got.bmp;
  row.w = got.bmp.width;
  row.h = got.bmp.height;
  return { row, bmp: got.bmp };
}

/**
 * THE PIXELS BACK OUT, and the delta against the reference. The ONLY route from a decode to
 * `DL_BLIT`: an `ImageBitmap` is a handle a process may not hold across a park (constraint 15), so
 * it has to become bytes inside the process and travel as a data-object payload.
 *
 * EQUALITY IS ASSERTED ONLY OVER OPAQUE PIXELS, for `bench/m23-blit/`'s reason: a 2d canvas stores
 * premultiplied alpha and `getImageData` un-premultiplies it, which is lossy for a partially
 * transparent pixel. Every pixel of this picture is opaque, so the distinction costs nothing here
 * and the clause stays true if the picture is ever replaced.
 */
function pixelsOf(bmp, want) {
  const out = { w: bmp.width, h: bmp.height, error: "" };
  let data = null;
  try {
    const canvas = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      out.error = "OffscreenCanvas.getContext('2d') returned null";
      return out;
    }
    ctx.drawImage(bmp, 0, 0);
    data = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
  } catch (e) {
    out.error = `readback: ${msg(e)}`;
    return out;
  }
  out.bytes = data.length;
  out.nonZero = 0;
  for (let i = 0; i < data.length; i += 1) if (data[i] !== 0) out.nonZero += 1;
  if (!want) {
    out.error = "no reference bitmap to compare against";
    return out;
  }
  if (want.w !== bmp.width || want.h !== bmp.height) {
    out.error = `reference is ${want.w}x${want.h}, the decode is ${bmp.width}x${bmp.height}`;
    return out;
  }
  let maxDelta = 0;
  let opaqueExact = 0;
  let opaquePx = 0;
  for (let p = 0; p < want.w * want.h; p += 1) {
    const o = p * 4;
    for (let c = 0; c < 4; c += 1) {
      const d = Math.abs(data[o + c] - want.pixels[o + c]);
      if (d > maxDelta) maxDelta = d;
    }
    if (want.pixels[o + 3] === 255) {
      opaquePx += 1;
      if (data[o] === want.pixels[o] && data[o + 1] === want.pixels[o + 1]
        && data[o + 2] === want.pixels[o + 2] && data[o + 3] === 255) opaqueExact += 1;
    }
  }
  out.maxDelta = maxDelta;
  out.opaquePx = opaquePx;
  out.opaqueExact = opaqueExact;
  return out;
}

export async function run(env) {
  const argv = env.argv || [];
  /** The control: the stated MIME type is withheld, so every format is sniffed. A format whose
   *  result MOVES between the two halves is a format whose type is load-bearing, and that is the
   *  claim this control exists to make falsifiable. */
  const noMime = argv.includes("--control-no-mime");
  /** The second control: every decoder is handed the first `BITMAP_HEADER` bytes of its own file.
   *  EVERY format must then fail — a probe that reported a decode here would be reporting its own
   *  bug, because eight bytes are not an image in any of these encodings. */
  const truncate = argv.includes("--control-truncate");

  const r = {
    mode: "img-formats",
    controls: { noMime, truncate },
    realmHas: realmHas(),
    watchdogMs: WATCHDOG_MS,
    formats: [],
    notes: [],
  };

  const refBytes = env.std.readFileBytes(env, REFERENCE);
  if (typeof refBytes === "number") {
    r.notes.push(`${REFERENCE}: ${env.std.errnoName(refBytes)}`);
    return { ...r, exit: 1 };
  }
  const want = decodeBitmap(refBytes);
  if (!want) {
    r.notes.push(`${REFERENCE}: ${refBytes.length} bytes are not a whole bitmap`);
    return { ...r, exit: 1 };
  }
  r.reference = { path: REFERENCE, w: want.w, h: want.h, bytes: refBytes.length };

  for (const subject of SUBJECTS) {
    const row = { ext: subject.ext, path: subject.path, lossless: subject.lossless, tries: [] };
    const read = env.std.readFileBytes(env, subject.path);
    if (typeof read === "number") {
      row.error = `read: ${env.std.errnoName(read)}`;
      r.formats.push(row);
      continue;
    }
    const bytes = truncate ? read.subarray(0, BITMAP_HEADER) : read;
    row.bytes = bytes.length;
    row.sourceBytes = read.length;
    /* TYPED FIRST, so the table reads in the order a program would actually ask: `img` states the
     * type its association already knows. The untyped try is what says whether that mattered. */
    const types = noMime ? [""] : [subject.mime, ""];
    for (const type of types) {
      // eslint-disable-next-line no-await-in-loop -- the awaits are the measurement and must be
      // serial: two decodes in flight would price each other's turns.
      const got = await decodeOnce(bytes, type);
      if (got.bmp) {
        got.row.pixels = pixelsOf(got.bmp, want);
        if (typeof got.bmp.close === "function") got.bmp.close();
      }
      row.tries.push(got.row);
    }
    /* THE ROW'S OWN VERDICT, from the typed try when there is one: did a picture of the right size
     * come back, and did its pixels match where the encoding promises they would. */
    const best = row.tries[0] || {};
    const px = best.pixels || {};
    row.decoded = best.settled === true;
    row.pixelsBack = row.decoded && !px.error && typeof px.maxDelta === "number";
    row.maxDelta = row.pixelsBack ? px.maxDelta : -1;
    row.exact = row.pixelsBack && px.opaqueExact === px.opaquePx;
    r.formats.push(row);
  }

  r.summary = {
    decoded: r.formats.filter((f) => f.decoded).map((f) => f.ext),
    refused: r.formats.filter((f) => !f.decoded).map((f) => f.ext),
    exact: r.formats.filter((f) => f.exact).map((f) => f.ext),
    /* THE TYPE'S OWN EFFECT, as data: the formats whose typed and untyped tries DISAGREE about
     * whether a picture came back. Empty in a `--control-no-mime` run, which has only one try. */
    mimeMattersFor: r.formats
      .filter((f) => f.tries.length === 2 && f.tries[0].settled !== f.tries[1].settled)
      .map((f) => f.ext),
  };
  return { ...r, exit: 0 };
}
