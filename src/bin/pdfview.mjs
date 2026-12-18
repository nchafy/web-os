// `pdfview`: a window that reads a PDF.
//
// The contract this program is written against is in src/bin/true.mjs.
//
//   pdfview FILE           open a document at page 1
//   pdfview -f FILE        the same, as an association names it (src/libos/std.mjs OPENS_FILES)
//   pdfview --text FILE    write the document's text to stdout and exit, opening no window
//   pdfview -p N FILE      open at page N
//   pdfview --no-rotate    ignore /Rotate, as a control over the rotation path
//
// The parse is `src/views/pdf.mjs` and holds every decision about the format. This file holds the
// window: which page is shown, where it is scrolled, how a model becomes a display list, and what
// the reader is told about the parts of the page that are not on screen.
//
// What a reader sees, and what they are told they are not seeing. A PDF carries its letterforms as
// embedded font programs and the display list has no path op, so the glyphs drawn here are this
// system's two typefaces and never the document's (`src/views/pdf.mjs` carries the argument). The
// words, their positions and their sizes are the document's. Everything the parse could not turn
// into a word, a rectangle or a line is COUNTED and the count is on screen: the status band says
// how many images were not drawn, how many curves were dropped and how many characters were
// substituted, so a reader is never left believing they have read a page they have only half seen.
//
// A bar is not a redaction, it is a font with no map. A document whose text is set in a subset
// font with no `ToUnicode` names no characters at all — the codes are glyph indices into a font
// program nothing here can open. The extent is known, so the run is drawn as a bar of exactly its
// width rather than as invented letters, and the status band counts those too.

import {
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EINTR,
  WEV_KEY, WEV_CLOSE, WEV_DESTROYED, WEV_RESIZE, WEV_FOCUS, WEV_POINTER, WEV_CLIENT, WEV_WHEEL,
  WEV_DRAG_ENTER, WEV_DRAG_LEAVE, WEV_DROP,
  DL_CLEAR, DL_FILL_RECT, DL_STROKE_RECT, DL_LINE, DL_CLIP, DLC_RESET, DL_MAX_OPS,
  DLT_BOLD, DLT_CENTER,
  BITMAP_HEADER, DOBJ_BITMAP, DOBJ_MAX_BYTES,
  encodeBitmap, encodeBlit,
  WKEY_LEFT, WKEY_RIGHT, WKEY_UP, WKEY_DOWN, WKEY_HOME, WKEY_END,
  WKEY_PAGE_UP, WKEY_PAGE_DOWN,
  encodeTextRun, keyBytesOf, keysymOf, wheelAt,
  paletteFor, SCHEME_DEFAULT,
  SIGUSR1, SIG_HANDLE,
} from "/src/abi.mjs";
import {
  parseDocument, readPage, fitPage, layoutPage, textLines, droppedTotal, PDF_MAX_BYTES,
} from "/src/views/pdf.mjs";
import { Path, coverage, compose, fillRect } from "/src/views/raster.mjs";
import { openProgram, outlineFor } from "/src/views/typeface.mjs";

const NAME = "pdfview";

const POLL_MS = 200;
const CEILING_MS = 300000;

/** The first surface request, in device pixels, for `src/bin/imgview.mjs`'s stated reason: a
 *  process has no device-pixel ratio until its first `WEV_CLIENT`, so the first frame is drawn
 *  into a guess and the client event corrects both the extent and the scale. */
const FIRST_SURFACE_W_DEV = 640;
const FIRST_SURFACE_H_DEV = 800;

/** The window a document opens in, in CSS px. Taller than it is wide, because a page is. */
const WIN_W_CSS = 560;
const WIN_H_CSS = 700;

/** The status band's height and its text size, in CSS px — a layout constant's unit. Every one is
 *  multiplied by the live surface scale on the way into a display list, whose coordinates are
 *  surface pixels (constraint 223). */
const BAND_H_CSS = 22;
const BAND_PX_CSS = 11;
/** The paper's margin inside the client area. */
const INSET_CSS = 4;

/** How far one arrow press or one wheel notch scrolls, as a fraction of the view. A fraction and
 *  not a pixel count, so the step is the same gesture on a phone and on a desktop. */
const SCROLL_STEP = 0.12;
const WHEEL_STEP = 0.18;

/** The zoom steps, as surface pixels per point. 1.0 is 72 dpi — a point per pixel — and the set is
 *  what a reader cycles with `+` and `-`. Fit is `0` and is the state a page opens in. */
const ZOOM_STEPS = Object.freeze([0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]);

/* The palette, bound and not owned, as `src/bin/imgview.mjs` and `src/bin/editor.mjs` do it: the
 * names are read through a function so a scheme change reaches a window already on screen. */
let pal = paletteFor(SCHEME_DEFAULT);
let PAPER, INK, RULE, BAND_INK, REFUSED, UNMAPPED, IMAGE_EDGE;

function bindPalette(scheme, prefersDark = false) {
  pal = paletteFor(scheme, prefersDark);
  /** The page's own paper. A document declares no background, so white paper inside the window's
   *  own paper is what tells a reader where the page's edges are. */
  PAPER = pal.PAPER;
  INK = pal.INK;
  RULE = pal.RULE;
  BAND_INK = pal.HEAD_INK;
  REFUSED = pal.REFUSED_INK;
  /** A run whose font names no characters. Not the refusal colour: the bytes are fine and the
   *  document is fine, and only the mapping is missing. */
  UNMAPPED = pal.BAND_UNKNOWN;
  IMAGE_EDGE = pal.BAND_PNG;
}
bindPalette(SCHEME_DEFAULT);

/**
 * A display list, cut into batches the kernel will accept.
 *
 * `win_draw` refuses an oversize batch WHOLE (constraint from `DL_MAX_OPS`, and the measured case
 * is in `CLAUDE.md`: a sibling session shipped a blank window by pricing a row at 2 ops where it
 * emitted 4), and a page of a real document is thousands of ops. So the ops are counted as they
 * are built and flushed at the ceiling.
 *
 * The clip is re-emitted at the top of every batch, which is not an optimisation to skip:
 * `Surface.replay` resets the clip at the start of each batch (`src/wm/surface.mjs`, and
 * `bench/m17-wheel/probe.mjs` proves the reset exists), so a clip set in batch 1 does not hold for
 * batch 2 and the page would draw over its own status band.
 *
 * `DL_CLEAR` may only be in the FIRST batch. A clear in a later one erases everything already
 * drawn, which is a page that renders its last two thousand ops and nothing before them.
 */
class Batcher {
  constructor(draw, headOps) {
    this.draw = draw;
    /** Ops re-emitted at the top of every batch — the clip, and nothing else. */
    this.headOps = headOps;
    this.ops = [];
    this.count = 0;
    this.batches = 0;
    this.refused = 0;
    this.lastErrno = 0;
  }

  /**
   * Add `ops`, flushing first if they would not fit.
   *
   * The cost is `ops.length` and there is no second figure, which is the whole of how this avoids
   * the mis-pricing `CLAUDE.md` records: a sibling session shipped a blank window by estimating a
   * row at 2 ops where it emitted 4, and the kernel refuses an oversize batch WHOLE. A text run
   * is a header plus one record per 24 bytes, so its cost is not 1 -- every caller here therefore
   * calls `encodeTextRun` first and hands the array over, and the array's own length is the price.
   * An `n` parameter computed from the string would be a second definition of a number the
   * emitter has already produced, and two definitions of one number are what come apart.
   */
  push(ops) {
    const n = ops.length;
    if (this.count + n > DL_MAX_OPS - this.headOps.length) this.flush();
    for (const op of ops) this.ops.push(op);
    this.count += n;
  }

  flush() {
    if (this.ops.length === 0) return;
    const batch = this.batches === 0 ? this.ops : [...this.headOps, ...this.ops];
    const r = this.draw(batch);
    this.batches += 1;
    this.ops = [];
    this.count = 0;
    if (r < 0) {
      this.refused += 1;
      this.lastErrno = r;
    }
    return r;
  }
}

/**
 * The status band's sentence, derived from the model rather than written per state.
 *
 * Every clause is conditional on its own count being non-zero, so a clean page says only what page
 * it is and a page with holes in it says exactly which holes. "0 images" would be noise on every
 * page in the tree; a missing clause on a page WITH an image would be the dishonesty this band
 * exists to prevent, which is why the counts are derived here and not assembled by each caller.
 *
 * Printable ASCII and no em dash, which is the one typographic rule a display-list string has:
 * `advanceWidth` prices ADV_CP_MIN..ADV_CP_MAX and answers null outside it.
 */
/** How each `dropped` key reads on the band. Data beside the walk that uses it, so adding a key to
 *  `runContent`'s counter needs a row here and gets a counted line either way. */
const DROPPED_WORDS = Object.freeze({
  images: "image(s) not drawn",
  inlineImages: "inline image(s) not drawn",
  curves: "curve(s) dropped",
  diagonals: "diagonal(s) dropped",
  shadings: "shading(s) dropped",
  clips: "non-rectangular clip(s) ignored",
  type3: "glyph procedure(s) not run",
  unknownOps: "operator(s) this program does not know",
  strayBytes: "stray byte(s) stepped over",
});

/**
 * How a page bitmap is cut into data objects, derived from the kernel's own three limits.
 *
 * A data object holds at most `DOBJ_MAX_BYTES`, so a page is not one blit however much simpler
 * that would be. Each strip is as many whole rows as fit one object, and the last strip is short:
 * `fbShape` in `src/abi.mjs` is the shared version of this arithmetic and divides the height
 * EXACTLY, which `src/bin/doom.mjs` can do because it chose its own 200-row frame. A window is
 * whatever height a reader dragged it to, so a ragged last strip is the difference and is why this
 * is not that function.
 *
 * `fits` is false only when a single row is past one object, which needs a page over 262,000
 * px wide. The caller then draws no bitmap and says so, rather than issuing a `dataobj_set`
 * the kernel will refuse.
 */
export function stripPlan(w, h) {
  const rowBytes = Math.max(1, w * 4);
  const rows = Math.max(1, Math.floor((DOBJ_MAX_BYTES - BITMAP_HEADER) / rowBytes));
  const strips = Math.ceil(h / rows);
  const stripBytes = BITMAP_HEADER + rows * rowBytes;
  return {
    rows,
    strips,
    stripBytes,
    /* ONE strip is live at a time, so the ceiling is one object and never the page.
     *
     * The first form of this bounded the WHOLE page against `DOBJ_BUDGET_BYTES`, which is 8 MiB,
     * and a window of any size on a 2x display passes it: 800x1000 CSS is 1600x2000 device px and
     * 12.21 MiB, so a reader who made the window a sensible size got EVERY run drawn in the
     * shell's substitute typeface -- the whole rasterizer silently off, which is exactly what it
     * looks like from the outside: the page reverts to how it looked before. Measured, and
     * reported by the reader rather than by a check.
     *
     * The budget is about payloads that are live TOGETHER, and strips need not be: a `win_draw`
     * batch accumulates on the canvas, so one object can be filled, blitted, and filled again. The
     * page is therefore bounded by `DOBJ_MAX_BYTES` per strip and by nothing at all in total,
     * which is why there is no `DOBJ_CAP` or budget test left here.
     */
    fits: w > 0 && h > 0 && stripBytes <= DOBJ_MAX_BYTES,
    why: stripBytes > DOBJ_MAX_BYTES
      ? `one row of a ${w}px page is ${rowBytes} bytes, past a ${DOBJ_MAX_BYTES} byte object`
      : "",
  };
}

/**
 * The most glyph bitmaps held at once.
 *
 * A glyph is rasterized per (font, code, size) and kept, because a page draws the same letter
 * hundreds of times and the fill is the expensive half. The bound exists because a reader who
 * zooms through every step would otherwise accumulate one cache entry per letter per size for the
 * life of the process; at the cap the cache is dropped whole rather than evicted one at a time,
 * since a page redraw refills exactly what that page needs and a least-recently-used list would
 * cost more bookkeeping than the refill.
 */
const GLYPH_CACHE_CAP = 4096;

/** Key, deliberately including the sub-pixel phase of the origin. Two instances of the same letter
 *  a third of a pixel apart are DIFFERENT bitmaps, and rounding them to the same one is what makes
 *  spacing look uneven. Three phases is the resolution a reader can see at text sizes. */
const PHASES = 3;

/** A glyph that exists and draws nothing. Distinct from `null`, which means the font has no
 *  such glyph: one is a space and the other is a hole in the page, and a reader is owed the
 *  difference. */
const BLANK = Object.freeze({ blank: true });

export function statusLine(state) {
  const parts = [`page ${state.page + 1} of ${state.pages}`];
  if (state.zoom > 0) parts.push(`${Math.round(state.zoom * 100)}%`);
  else parts.push("fit");
  if (state.rotate) parts.push(`rotated ${state.rotate}`);
  const m = state.model;
  if (!m) return `${parts.join("  ")}  ${state.why || "nothing drawn"}`;
  const notes = [];
  /* Whether the letters on screen are the DOCUMENT'S, which is the first thing this band owes a
   * reader and the one it did not say.
   *
   * The renderer reverted to the shell's typeface for a whole page whenever `stripPlan` refused
   * the geometry, and nothing anywhere reported it: the reader saw the page change back and had
   * to say so. A count that exists and is not drawn is the same as no count at all, which is this
   * band's own rule applied to the band itself. */
  if (state.fallbacks > 0) {
    notes.push(`${state.fallbacks} run(s) in a substitute face`);
  }
  if (state.inkWhy) notes.push(state.inkWhy);
  if (state.missing > 0) notes.push(`${state.missing} glyph(s) the font does not have`);
  if (m.unmapped) notes.push(`${m.unmapped} char(s) in a font with no map, drawn as bars`);
  if (m.substituted) notes.push(`${m.substituted} substituted`);
  if (m.invisible) notes.push(`${m.invisible} invisible run(s)`);
  /* Every `dropped` key, walked rather than listed.
   *
   * A hand-written clause per key is a clause per key someone remembered: the first form of this
   * function named six of the eight, so a page whose only unreadable items were unknown operators
   * or Type 3 glyph procedures fell through to "all drawn" while `droppedTotal` was non-zero and
   * `--text` printed the opposite figure for the same page. That divergence is the exact
   * dishonesty this function exists to prevent, so the keys are the model's own and a new one
   * cannot be forgotten -- `DROPPED_WORDS` supplies the wording and an unlabelled key still gets
   * counted under its own name.
   *
   * A critic found it. */
  for (const [key, n] of Object.entries(m.dropped)) {
    if (!n) continue;
    notes.push(`${n} ${DROPPED_WORDS[key] || `${key} dropped`}`);
  }
  if (notes.length === 0) notes.push(`${m.texts.length} run(s), all drawn`);
  return `${parts.join("  ")}  ${notes.join(", ")}`;
}

export function run(env) {
  const argv = (env.argv || []).map(String);
  let textOnly = false;
  let honourRotate = true;
  const rest = [];
  let endOfOptions = false;
  /* The long options are stripped before `getopt`, which knows single letters only. The loop is
   * `src/bin/imgview.mjs`'s, taken in turn from `src/bin/term.mjs`'s `--title`. */
  for (const arg of argv.slice(1)) {
    if (!endOfOptions) {
      if (arg === "--") { endOfOptions = true; rest.push(arg); continue; }
      if (arg === "--text") { textOnly = true; continue; }
      if (arg === "--no-rotate") { honourRotate = false; continue; }
    }
    rest.push(arg);
  }
  const { flags, operands, bad, why: badWhy } = env.std.getopt(rest, "f:p:");
  if (bad) {
    return { exit: env.std.complain(env, NAME, bad, badWhy, env.std.EXIT_USAGE), program: NAME };
  }
  /**
   * The document, and what no operand means.
   *
   * No operand opens the one document this system ships, and that is a decision rather than a
   * convenience. A start-menu row launches a program with argv `[name]` and nothing else
   * (`src/bin/desktop.mjs`), and this ABI gives a viewer no way to be handed a file afterwards:
   * there is no `DOBJ_PDF`, so a drop cannot carry one, and there is no file picker. A window that
   * opened empty could therefore never stop being empty, which is the live-looking-button defect
   * `CLAUDE.md` names -- a menu row that opens a window with nothing in it and no way to fill it.
   *
   * The path is derived from `std.BASE_DIR` and is not a second spelling of `/usr/share`.
   */
  const path = typeof flags.f === "string"
    ? flags.f
    : (operands[0] || `${env.std.BASE_DIR}/sample.pdf`);
  const t0 = performance.now();
  const account = {
    program: NAME, win: 0, fd: 0, path, pages: 0, page: 0, route: "", version: "",
    draws: 0, batches: 0, refusedBatches: 0, repaints: 0, keys: 0, clients: 0, resurfaced: 0,
    why: "", warnings: [], shown: [],
  };

  const bytes = env.std.readFileBytes(env, path, PDF_MAX_BYTES);
  if (typeof bytes === "number") {
    env.std.warn(env, `${NAME}: ${path}: ${env.std.errnoName(bytes)}\n`);
    return { exit: 1, ...account, why: env.std.errnoName(bytes), errno: -bytes };
  }
  const doc = parseDocument(bytes);
  account.route = doc.route;
  account.version = doc.version;
  account.pages = doc.pageRefs.length;
  account.warnings = doc.warnings.slice();
  account.encrypted = doc.encrypted;
  account.bytes = bytes.length;
  for (const w of doc.warnings) env.std.warn(env, `${NAME}: ${path}: ${w}\n`);

  /** `--text`: the document's words on stdout, and no window at all.
   *
   *  It is the route that makes the parse checkable at a prompt — `pdfview --text f.pdf | wc -l`
   *  is a reading no surface is involved in — and it is what `bench/pdf/probe.mjs` scores the
   *  extraction with. A viewer whose only output is pixels can only be checked by photograph. */
  if (textOnly) {
    if (doc.pageRefs.length === 0) {
      env.std.warn(env, `${NAME}: ${path}: no pages\n`);
      return { exit: 1, ...account, why: "no pages" };
    }
    for (let i = 0; i < doc.pageRefs.length; i += 1) {
      const got = readPage(doc, i);
      env.std.say(env, `--- page ${i + 1} of ${doc.pageRefs.length}\n`);
      if (!got.ok) {
        env.std.say(env, `(${got.why})\n`);
        continue;
      }
      for (const line of textLines(got.model)) env.std.say(env, `${line}\n`);
      const held = droppedTotal(got.model) + got.model.unmapped;
      if (held) {
        env.std.say(env, `(${held} item(s) on this page are not text: `
          + `${got.model.dropped.images} image(s), ${got.model.dropped.curves} curve(s), `
          + `${got.model.unmapped} character(s) in a font with no map)\n`);
      }
    }
    return { exit: 0, ...account, why: "--text" };
  }

  const made = env.win.create({
    title: `${NAME} - ${path}`, w: WIN_W_CSS, h: WIN_H_CSS,
    x: env.std.WIN_ORIGIN_X, y: env.std.WIN_ORIGIN_Y,
  });
  if (typeof made === "number") {
    return { exit: 2, ...account, why: `win_create: ${env.std.errnoName(made)}`, errno: -made };
  }
  account.win = made.win;
  account.fd = made.fd;
  const surf = env.win.surface(made.fd, FIRST_SURFACE_W_DEV, FIRST_SURFACE_H_DEV);
  if (surf < 0) {
    env.win.destroy(made.fd);
    return { exit: 3, ...account, why: `win_surface: ${env.std.errnoName(surf)}`, errno: -surf };
  }

  /** The backing store, in surface pixels, and the factor from this file's CSS-px constants.
   *  `scale` is 1 until the first `WEV_CLIENT`, for `FIRST_SURFACE_*_DEV`'s reason. */
  const store = { w: FIRST_SURFACE_W_DEV, h: FIRST_SURFACE_H_DEV, scale: 1 };
  const px = (css) => Math.round(css * store.scale);
  const lineW = () => Math.max(1, px(1));

  /** What is on screen: the page index, the parse of it, the zoom and the scroll. `repaint` reads
   *  nothing else, so a resize and a page turn go through one path. */
  const view = {
    page: Math.max(0, (Number(env.std.wholeNumber(String(flags.p ?? "1"))) || 1) - 1),
    zoom: 0,
    scroll: { x: 0, y: 0 },
    model: null,
    box: null,
    rotate: 0,
    why: "",
  };
  if (view.page >= doc.pageRefs.length) view.page = 0;

  /** Load page `n`, keeping the zoom and resetting the scroll. The scroll resets because a reader
   *  who turns a page is asking to see its top, and carrying an offset from a longer page shows
   *  them the middle of a shorter one with no indication why. */
  const loadPage = (n) => {
    if (n < 0 || n >= doc.pageRefs.length) return false;
    const got = readPage(doc, n);
    view.page = n;
    view.scroll = { x: 0, y: 0 };
    view.model = got.model;
    view.box = got.box || null;
    view.rotate = honourRotate ? (got.rotate || 0) : 0;
    view.why = got.ok ? "" : got.why;
    account.page = n;
    const row = {
      page: n + 1, ok: got.ok, why: got.why,
      texts: got.model ? got.model.texts.length : 0,
      bars: got.model ? got.model.bars.length : 0,
      rects: got.model ? got.model.rects.length : 0,
      lines: got.model ? got.model.lines.length : 0,
      dropped: got.model ? droppedTotal(got.model) : 0,
      unmapped: got.model ? got.model.unmapped : 0,
      substituted: got.model ? got.model.substituted : 0,
    };
    if (account.shown.length < 32) account.shown.push(row);
    return true;
  };

  /** The paper's box inside the surface: the client area less the inset and the status band. */
  const paperBox = () => {
    const i = px(INSET_CSS);
    const band = px(BAND_H_CSS);
    return {
      x: i, y: i,
      w: Math.max(1, store.w - 2 * i),
      h: Math.max(1, store.h - 2 * i - band),
    };
  };

  /* ---- the page's own pixels -----------------------------------------------------------------
   *
   * The data objects and their buffers are allocated once per GEOMETRY and reused, which is
   * `src/bin/doom.mjs`'s rule: a fresh `encodeBitmap` per strip per repaint is megabytes of
   * garbage per keystroke. A resize changes the geometry, so the pool is rebuilt then and only
   * then.
   */
  const pool = { w: 0, h: 0, plan: null, fd: -1, buf: null, tail: null, why: "" };

  const freePool = () => {
    if (pool.fd >= 0) env.fs.close(pool.fd);
    pool.fd = -1;
    pool.buf = null;
    pool.tail = null;
    pool.plan = null;
    pool.w = 0;
    pool.h = 0;
  };

  /**
   * Build the pool for a `w` by `h` page, or report why it cannot be built.
   *
   * ONE data object and one buffer, reused strip by strip. A pool of one per strip was what
   * shipped, and it is what put the whole page against `DOBJ_BUDGET_BYTES` -- see `stripPlan`.
   *
   * `tail` is a second buffer for the LAST strip, which is shorter than the rest whenever the
   * height is not a multiple of the strip height. It exists because a bitmap payload declares its
   * own extent: handing the kernel a full-height buffer for a short tail would draw rows the page
   * does not have, over the status band.
   */
  const ensurePool = (w, h) => {
    if (pool.w === w && pool.h === h && pool.plan) return pool.plan.fits;
    freePool();
    const plan = stripPlan(w, h);
    pool.plan = plan;
    pool.w = w;
    pool.h = h;
    pool.why = plan.why;
    if (!plan.fits) return false;
    const obj = env.data.create([DOBJ_BITMAP]);
    if (typeof obj === "number") {
      pool.why = `dataobj_create: ${env.std.errnoName(obj)}`;
      freePool();
      return false;
    }
    pool.fd = obj.fd;
    pool.buf = encodeBitmap(w, plan.rows, new Uint8Array(w * plan.rows * 4));
    const tailRows = h - (plan.strips - 1) * plan.rows;
    pool.tail = tailRows !== plan.rows
      ? encodeBitmap(w, tailRows, new Uint8Array(w * tailRows * 4))
      : null;
    return true;
  };

  /** Rasterized glyphs, by font, code, size and sub-pixel phase. See `GLYPH_CACHE_CAP`. */
  const glyphs = new Map();

  /**
   * One glyph's coverage bitmap, rasterized at `scale` with its origin at sub-pixel phase `phase`.
   *
   * Returns `{cov, w, h, left, top}` where `left` and `top` are the offsets from the pen position
   * to the bitmap's top-left corner, or null when this font has no outline for the code.
   */
  const glyphBitmap = (font, program, code, scale, phase) => {
    const key = `${font.id}:${code}:${scale.toFixed(3)}:${phase}`;
    const had = glyphs.get(key);
    if (had !== undefined) return had;
    if (glyphs.size >= GLYPH_CACHE_CAP) glyphs.clear();
    const outline = outlineFor(font, program, code);
    if (!outline) {
      glyphs.set(key, null);
      return null;
    }
    // A glyph that exists and is blank — a space — is cached as `BLANK` so it is neither drawn
    // nor counted as a glyph this program could not find.
    if (outline.edges.length === 0) {
      glyphs.set(key, BLANK);
      return BLANK;
    }
    const upem = program.upem || 1000;
    const k = scale / upem;
    const sub = phase / PHASES;
    // The outline is in font units with y UP; a bitmap has y DOWN, so the fill flips it here. The
    // sub-pixel phase is added to x before the floor, which is what makes two instances of a
    // letter a fraction of a pixel apart different bitmaps rather than the same one.
    const x0 = Math.floor(outline.minX * k + sub);
    const y1 = Math.ceil(outline.maxY * k);
    const w = Math.ceil(outline.maxX * k + sub) - x0 + 2;
    const h = y1 - Math.floor(outline.minY * k) + 2;
    if (!(w > 0) || !(h > 0) || w > 4096 || h > 4096) {
      glyphs.set(key, null);
      return null;
    }
    const path = new Path();
    const e = outline.edges;
    for (let i = 0; i < e.length; i += 4) {
      path.edges.push(
        e[i] * k + sub - x0, y1 - e[i + 1] * k + 1,
        e[i + 2] * k + sub - x0, y1 - e[i + 3] * k + 1,
      );
    }
    const made = { cov: coverage(path, w, h), w, h, left: x0, top: -(y1 + 1) };
    glyphs.set(key, made);
    return made;
  };

  /**
   * Render the page's ink into the pool's buffers and return the blits that place them.
   *
   * `fallbackRuns` is every run this could not draw: a font with no embedded program has no
   * outline in the document, so the caller draws those with the shell's typeface and the band says
   * how many. That count is the honest measure of how much of the page is the document's own type.
   */
  const renderInk = (placed, paper, draw) => {
    const out = { strips: 0, glyphs: 0, missing: 0, fallbacks: 0, fallbackRuns: [], why: "" };
    if (!ensurePool(paper.w, paper.h)) {
      out.why = pool.why;
      // Every run falls back when there is no bitmap to draw into.
      out.fallbackRuns = placed.texts;
      out.fallbacks = placed.texts.length;
      return out;
    }
    const plan = pool.plan;
    const { w } = pool;
    const h = pool.h;
    // One page-sized view over the strip buffers: a strip is a window onto the same rows, so the
    // renderer draws into one coordinate space and the strips are how it is handed over.
    const page = new Uint8ClampedArray(w * h * 4);
    // The paper. A document declares no background, and white is what a page is.
    fillRect(page, w, h, 0, 0, w, h, PAPER);

    for (const r of placed.rects) fillRect(page, w, h, r.x, r.y, r.w, r.h, r.rgba);
    for (const l of placed.lines) {
      // A rule is axis-aligned by construction (`runContent` counts a diagonal rather than
      // drawing it), so a line is a rectangle of its own width.
      const x0 = Math.min(l.x0, l.x1);
      const y0 = Math.min(l.y0, l.y1);
      const lw = Math.max(l.w, Math.abs(l.x1 - l.x0));
      const lh = Math.max(l.w, Math.abs(l.y1 - l.y0));
      fillRect(page, w, h, x0 - (lw === l.w ? l.w / 2 : 0), y0 - (lh === l.w ? l.w / 2 : 0),
        lw, lh, l.rgba);
    }
    for (const bar of placed.bars) {
      const bh = Math.max(1, Math.round(bar.h * 0.62));
      fillRect(page, w, h, bar.x, bar.y + Math.round(bar.h * 0.2), bar.w, bh, UNMAPPED);
    }

    for (const t of placed.texts) {
      const font = view.model.fontsById.get(t.fontId);
      const program = font ? openProgram(font) : null;
      if (!program || !t.codes || t.codes.length === 0) {
        out.fallbackRuns.push(t);
        out.fallbacks += 1;
        continue;
      }
      let drew = 0;
      for (let i = 0; i < t.codes.length; i += 1) {
        // The pen, in device pixels: the run's own unrounded origin plus this code's offset along
        // the baseline, scaled. Unrounded is the point -- the phase below is what is left of it.
        const penX = t.baseX + (t.offsets[i] || 0) * t.unitScale;
        const penY = t.baseY;
        const phase = Math.min(PHASES - 1, Math.floor((penX - Math.floor(penX)) * PHASES));
        const g = glyphBitmap(font, program, t.codes[i], t.emScale, phase);
        if (g === BLANK) { drew += 1; continue; }
        if (!g) { out.missing += 1; continue; }
        const ox = Math.floor(penX) + g.left;
        const oy = Math.round(penY) + g.top;
        compose(page, w, h, g.cov, g.w, g.h, ox, oy, t.rgba);
        drew += 1;
      }
      out.glyphs += drew;
      /* A run whose font HAS a program but drew nothing is still a fallback. Without this it would
       * be an invisible run with a green count beside it, which is the one failure this program is
       * built not to have. */
      if (drew === 0) {
        out.fallbackRuns.push(t);
        out.fallbacks += 1;
      }
    }

    /* Hand the rows over one strip at a time, drawing between them.
     *
     * The object is reused, so the blit for strip N must reach the canvas before strip N+1
     * overwrites the payload -- which is what `draw` per strip buys and what makes the page
     * unbounded by the data budget. The clip is re-emitted with each one because `Surface.replay`
     * resets it at the top of every batch.
     */
    for (let i = 0; i < plan.strips; i += 1) {
      const top = i * plan.rows;
      const rows = Math.min(plan.rows, h - top);
      const buf = rows === plan.rows ? pool.buf : pool.tail;
      if (!buf) continue;
      buf.set(page.subarray(top * w * 4, (top + rows) * w * 4), BITMAP_HEADER);
      const set = env.data.set(pool.fd, DOBJ_BITMAP, buf);
      if (set < 0) {
        out.why = `dataobj_set: ${env.std.errnoName(set)}`;
        out.fallbackRuns = placed.texts;
        out.fallbacks = placed.texts.length;
        return out;
      }
      const dr = draw([
        { op: DL_CLIP, a0: paper.x, a1: paper.y, a2: paper.w, a3: paper.h },
        encodeBlit(pool.fd, paper.x, paper.y + top),
      ]);
      if (dr < 0) {
        out.why = `win_draw: ${env.std.errnoName(dr)}`;
        out.fallbackRuns = placed.texts;
        out.fallbacks = placed.texts.length;
        return out;
      }
      out.strips += 1;
    }
    return out;
  };

  /**
   * Draw the current page.
   *
   * The order is paper, then the page's own fills, then its rules, then its bars, then its text,
   * then the image placeholders, then the band. Text last because a run drawn under a later fill
   * would be hidden by it, and a PDF's own order puts a highlight behind its words far more often
   * than in front of them — this is a reading order and not the document's z-order, which the
   * display list has no way to honour for overlapping text.
   */
  const repaint = () => {
    const paper = paperBox();
    const band = px(BAND_H_CSS);
    const clip = {
      op: DL_CLIP, a0: paper.x, a1: paper.y, a2: paper.w, a3: paper.h,
    };
    const b = new Batcher((ops) => {
      account.draws += 1;
      return env.win.draw(made.fd, ops);
    }, [clip]);
    b.push([{ op: DL_CLEAR, a0: pal.PAPER }]);

    let placed = null;
    if (view.model && view.box) {
      const fit = fitPage(view.box, paper, { zoom: view.zoom, rotate: view.rotate });
      // The page's own paper, so its edges are visible inside the window's.
      b.push([{
        op: DL_FILL_RECT,
        a0: paper.x + fit.x, a1: paper.y + fit.y,
        a2: Math.max(1, Math.round(fit.w)), a3: Math.max(1, Math.round(fit.h)),
        a4: PAPER,
      }]);
      b.push([{
        op: DL_STROKE_RECT,
        a0: paper.x + fit.x, a1: paper.y + fit.y,
        a2: Math.max(1, Math.round(fit.w)), a3: Math.max(1, Math.round(fit.h)),
        a4: RULE, a5: lineW(),
      }]);
      placed = layoutPage(view.model, view.box, fit, {
        scroll: view.scroll, view: { w: paper.w, h: paper.h },
      });
      b.push([clip]);
      const shift = (x, y) => [paper.x + x, paper.y + y];

      /* The page's ink is RENDERED and blitted; only the chrome below stays as display-list ops.
       *
       * Rectangles and rules could be `DL_FILL_RECT` and `DL_LINE` and were, but they share the
       * page with glyphs: a fill drawn as an op lands on the canvas AFTER the blit whatever order
       * it is pushed in, so a highlight the document drew behind its words would cover them. One
       * surface, one order. */
      /* The ink is drawn by `renderInk` ITSELF, through a callback, because its strips have to
       * reach the canvas between payload writes. So the batcher is flushed first: everything
       * pushed above -- the clear, the page's paper, its border -- must land before the blits. */
      b.flush();
      const ink = renderInk(placed, paper, (ops) => {
        account.draws += 1;
        return env.win.draw(made.fd, ops);
      });
      account.strips = ink.strips;
      account.glyphs = ink.glyphs;
      account.glyphFallbacks = ink.fallbacks;
      account.glyphMissing = ink.missing;
      account.inkWhy = ink.why;

      /* What the renderer could not draw stays a text run, which is the honest fallback and not a
       * second renderer: a font with no embedded program has no outline in this document at all,
       * so the shell's own typeface is the only thing left. The status band counts them. */
      for (const t of ink.fallbackRuns) {
        const [x, y] = shift(t.x, t.y);
        b.push(encodeTextRun(t.text, { x, y, size: t.size, rgba: t.rgba, flags: t.flags }));
      }
      for (const im of placed.images) {
        const [x, y] = shift(im.x, im.y);
        if (im.w < 2 || im.h < 2) continue;
        b.push([{
          op: DL_STROKE_RECT, a0: x, a1: y, a2: im.w, a3: im.h, a4: IMAGE_EDGE, a5: lineW(),
        }]);
        const label = `${im.px}x${im.py} image, no decoder`;
        if (im.w > px(90) && im.h > px(14)) {
          b.push(encodeTextRun(label, {
            x: x + Math.round(im.w / 2), y: y + Math.round(im.h / 2),
            size: px(BAND_PX_CSS), rgba: IMAGE_EDGE, flags: DLT_CENTER,
          }));
        }
      }
    }

    /*
     * The band is drawn last, and it needs the clip RESET before it or it is never drawn at all.
     *
     * `DL_CLIP` intersects and never replaces (`Surface.replay` in `src/wm/surface.mjs` says so
     * in its own comment), so pushing the band's region after the paper's gives their overlap
     * -- and the two do not overlap by construction: `paperBox` ends one inset ABOVE where the band
     * begins, so the intersection is empty and the fill, the rule and the status text were all
     * clipped away. No errno says so: `win_draw` validates a clip against the SURFACE and not
     * against the live region, so the batch is accepted and the band is simply absent.
     *
     * `DLC_RESET` is the only way out of a clip, and every other view in this tree pushes one
     * before its chrome (`src/views/strace.mjs`, `syscount.mjs`, `wchan.mjs`, `debugfs.mjs`). It
     * MUST come after `Batcher.headOps`, which re-emits the paper clip at the top of every later
     * batch -- which is also why the band could not escape by landing in a batch of its own.
     *
     * A critic found this. The window renders its page and the honesty mechanism the page is drawn
     * WITH was missing from every document that displayed, which is the one defect this program
     * could not afford.
     */
    b.push([{ op: DL_CLIP, flags: DLC_RESET, a0: 0, a1: 0, a2: 0, a3: 0 }]);

    const bandClip = {
      op: DL_CLIP, a0: 0, a1: Math.max(0, store.h - band), a2: store.w, a3: band,
    };
    b.push([bandClip]);
    b.push([{
      op: DL_FILL_RECT, a0: 0, a1: store.h - band, a2: store.w, a3: band, a4: pal.PAPER,
    }]);
    b.push([{
      op: DL_LINE, a0: 0, a1: store.h - band, a2: store.w, a3: store.h - band,
      a4: RULE, a5: lineW(),
    }]);
    const words = statusLine({
      page: view.page, pages: doc.pageRefs.length, zoom: view.zoom, rotate: view.rotate,
      model: view.model, why: view.why,
      fallbacks: account.glyphFallbacks, missing: account.glyphMissing, inkWhy: account.inkWhy,
    });
    b.push(encodeTextRun(words, {
      x: px(6), y: store.h - band + Math.round((band - px(BAND_PX_CSS)) / 2),
      size: px(BAND_PX_CSS), rgba: view.why ? REFUSED : BAND_INK,
      flags: view.why ? DLT_BOLD : 0,
    }));
    b.flush();
    account.batches += b.batches;
    account.refusedBatches += b.refused;
    account.repaints += 1;
    if (b.refused) {
      // A refused batch is a page that is partly drawn with nothing saying so, which is the one
      // failure this program must not be quiet about.
      env.std.warn(env, `${NAME}: ${b.refused} of ${b.batches} draw batch(es) refused: `
        + `${env.std.errnoName(b.lastErrno)}\n`);
    }
    account.lastPlaced = placed
      ? {
        rects: placed.rects.length, lines: placed.lines.length, texts: placed.texts.length,
        bars: placed.bars.length, images: placed.images.length, culled: placed.culled,
      }
      : null;
    return b.batches;
  };

  /** Clamp the scroll to what the page can actually offer at this zoom. Without it a reader who
   *  scrolls past the end is looking at blank paper with no way to know they have gone too far,
   *  which is indistinguishable from an empty page. */
  const clampScroll = () => {
    const paper = paperBox();
    if (!view.box) return;
    const fit = fitPage(view.box, paper, { zoom: view.zoom, rotate: view.rotate });
    const maxX = Math.max(0, Math.round(fit.w - paper.w));
    const maxY = Math.max(0, Math.round(fit.h - paper.h));
    view.scroll.x = Math.max(0, Math.min(maxX, view.scroll.x));
    view.scroll.y = Math.max(0, Math.min(maxY, view.scroll.y));
  };

  const scrollBy = (dx, dy) => {
    const paper = paperBox();
    view.scroll.x += Math.round(dx * paper.w);
    view.scroll.y += Math.round(dy * paper.h);
    clampScroll();
    repaint();
  };

  /** A page turn at the edge of the document is refused and says so, rather than being a key that
   *  silently does nothing — which is the live-looking-button defect `CLAUDE.md` names. */
  const turn = (delta) => {
    const want = view.page + delta;
    if (want < 0 || want >= doc.pageRefs.length) {
      env.std.warn(env, `${NAME}: page ${view.page + 1} is the `
        + `${delta < 0 ? "first" : "last"} page\n`);
      return;
    }
    loadPage(want);
    repaint();
  };

  const zoomBy = (delta) => {
    const at = view.zoom === 0 ? -1 : ZOOM_STEPS.indexOf(view.zoom);
    let next;
    if (at < 0) {
      // From fit, a step up goes to the first zoom above what fit resolved to, so `+` always
      // enlarges and never jumps to a smaller picture.
      const paper = paperBox();
      const fitted = view.box ? fitPage(view.box, paper, { rotate: view.rotate }).scale : 1;
      next = delta > 0
        ? ZOOM_STEPS.find((z) => z > fitted) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1]
        : [...ZOOM_STEPS].reverse().find((z) => z < fitted) ?? ZOOM_STEPS[0];
    } else {
      const to = at + delta;
      if (to < 0) { view.zoom = 0; clampScroll(); repaint(); return; }
      next = ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, to)];
    }
    view.zoom = next;
    clampScroll();
    repaint();
  };

  if (doc.pageRefs.length === 0) {
    view.why = doc.encrypted
      ? "this document is encrypted and this program decrypts nothing"
      : `no pages were found in ${bytes.length} bytes`;
  } else {
    loadPage(view.page);
  }

  env.std.say(env, `${NAME}: win ${made.win} on fd ${made.fd}, ${path}: `
    + `PDF ${doc.version || "?"}, ${doc.pageRefs.length} page(s), read by the `
    + `${doc.route || "none"} route\n`);
  env.std.say(env, "n/space next page, p previous, Home/End, +/- zoom, 0 fit, arrows scroll, "
    + `r rotate, t text to stdout, q quits. ${env.std.docPathFor(NAME)} has the rest.\n`);
  repaint();

  /* The colour scheme this process draws in. `src/bin/editor.mjs` carries the argument for the
   * path being resolved once and the value re-read. */
  const schemePath = env.std.schemePathFor(env.std.sessionDir(env).dir);
  let scheme = SCHEME_DEFAULT;
  const applyScheme = () => {
    const got = env.std.readScheme(env, schemePath);
    if (got.scheme === scheme) return false;
    scheme = got.scheme;
    bindPalette(scheme, false);
    return true;
  };
  env.proc.sigaction(SIGUSR1, SIG_HANDLE);
  applyScheme();

  for (;;) {
    if (performance.now() - t0 > CEILING_MS) {
      account.why = `ceiling ${CEILING_MS} ms reached`;
      break;
    }
    const r = env.tty.poll([{ fd: made.fd, events: POLLIN }], POLL_MS);
    if (typeof r === "number") {
      if (r === -EINTR) {
        if (applyScheme()) repaint();
        continue;
      }
      account.why = `poll: ${env.std.errnoName(r)}`;
      break;
    }
    const rev = r.fds[0].revents;
    if (rev & (POLLHUP | POLLERR | POLLNVAL)) {
      account.why = "the window hung up";
      break;
    }
    if (!(rev & POLLIN)) continue;
    const evs = env.win.read(made.fd, 64);
    if (typeof evs === "number") {
      if (evs !== -EINTR) { account.why = `read: ${env.std.errnoName(evs)}`; break; }
      continue;
    }
    const client = env.std.lastClientEvent(evs);
    for (const ev of evs) {
      if (ev.type === WEV_RESIZE || ev.type === WEV_FOCUS || ev.type === WEV_POINTER) continue;
      if (ev.type === WEV_DRAG_ENTER || ev.type === WEV_DRAG_LEAVE) continue;
      if (ev.type === WEV_DROP) {
        /* A PDF has no `DOBJ_*` format in this ABI, so a drop can only ever offer text or an
         * image here. Refusing it by name is the honest answer and the alternative — accepting a
         * path list and opening it — would be a second route into a file, which is what
         * `OPENS_FILES` already is. */
        env.std.warn(env, `${NAME}: a drop cannot carry a PDF in this ABI; `
          + "open it from the file manager instead\n");
        continue;
      }
      if (ev.type === WEV_CLIENT) {
        account.clients += 1;
        if (ev !== client) continue;
        const got = env.std.resurface(env, made.fd, ev);
        if (!got.ok) {
          env.std.warn(env, `${NAME}: win_surface ${got.w}x${got.h}: `
            + `${env.std.errnoName(got.errno)}\n`);
          continue;
        }
        account.resurfaced += 1;
        store.w = got.w;
        store.h = got.h;
        store.scale = got.dpr;
        account.surface = { w: got.w, h: got.h, dpr: got.dpr };
        clampScroll();
        repaint();
        continue;
      }
      if (ev.type === WEV_WHEEL) {
        const w = wheelAt(ev);
        // A wheel carries surface px for a surfaced window (constraint 248). Only the direction is
        // read: the step is this program's, so one notch is one gesture at any dpr.
        if (w.dy) scrollBy(0, w.dy > 0 ? WHEEL_STEP : -WHEEL_STEP);
        else if (w.dx) scrollBy(w.dx > 0 ? WHEEL_STEP : -WHEEL_STEP, 0);
        continue;
      }
      if (ev.type === WEV_KEY) {
        account.keys += 1;
        const sym = keysymOf(ev);
        if (sym === WKEY_PAGE_DOWN) { turn(1); continue; }
        if (sym === WKEY_PAGE_UP) { turn(-1); continue; }
        if (sym === WKEY_HOME) { loadPage(0); repaint(); continue; }
        if (sym === WKEY_END) { loadPage(doc.pageRefs.length - 1); repaint(); continue; }
        if (sym === WKEY_DOWN) { scrollBy(0, SCROLL_STEP); continue; }
        if (sym === WKEY_UP) { scrollBy(0, -SCROLL_STEP); continue; }
        if (sym === WKEY_RIGHT) { scrollBy(SCROLL_STEP, 0); continue; }
        if (sym === WKEY_LEFT) { scrollBy(-SCROLL_STEP, 0); continue; }
        const keyBytes = keyBytesOf(ev);
        if (keyBytes.length !== 1) continue;
        const ch = String.fromCharCode(keyBytes[0]);
        if (ch === "q") { account.why = "q"; break; }
        if (ch === "n" || ch === " ") { turn(1); continue; }
        if (ch === "p" || ch === "b") { turn(-1); continue; }
        if (ch === "+" || ch === "=") { zoomBy(1); continue; }
        if (ch === "-" || ch === "_") { zoomBy(-1); continue; }
        if (ch === "0") { view.zoom = 0; view.scroll = { x: 0, y: 0 }; repaint(); continue; }
        if (ch === "r") {
          /* The rotation a reader chooses, on top of the page's own. The glyphs are never rotated
           * — the display list has no transform and no path op — so a rotated page's words read
           * across the rotation, and this key is what lets a reader put them back upright. */
          view.rotate = (view.rotate + 90) % 360;
          clampScroll();
          repaint();
          continue;
        }
        if (ch === "t") {
          if (view.model) for (const line of textLines(view.model)) env.std.say(env, `${line}\n`);
          continue;
        }
        continue;
      }
      if (ev.type === WEV_CLOSE) { account.why = "the window asked to close"; break; }
      if (ev.type === WEV_DESTROYED) { account.why = "the window was destroyed"; break; }
    }
    if (account.why) break;
  }

  const destroyed = env.win.destroy(made.fd);
  account.destroyed = Array.isArray(destroyed) ? destroyed : [];
  account.ms = performance.now() - t0;
  env.std.say(env, `${NAME}: ${account.why}. ${account.repaints} repaint(s) in `
    + `${account.batches} batch(es), ${account.refusedBatches} refused, ${account.keys} key(s)\n`);
  return { exit: 0, ...account };
}
