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
  DL_CLEAR, DL_FILL_RECT, DL_STROKE_RECT, DL_LINE, DL_CLIP, DLC_RESET,
  DLT_BOLD, DLT_CENTER,
  BITMAP_HEADER, DOBJ_BITMAP,
  encodeBitmap, encodeBlit, stripPlan,
  WKEY_LEFT, WKEY_RIGHT, WKEY_UP, WKEY_DOWN, WKEY_HOME, WKEY_END,
  WKEY_PAGE_UP, WKEY_PAGE_DOWN,
  WPTR_DOWN, WPTR_UP, WPTR_MOVE, WPTR_LEAVE, WMOD_CTRL, WMOD_SHIFT,
  encodeTextRun, keyBytesOf, keysymOf, wheelAt, pointerAt,
  paletteFor, SCHEME_DEFAULT,
  ADV_CP_MIN, ADV_CP_MAX,
  SIGUSR1, SIG_HANDLE,
  IDLE_CEILING_MS,
} from "/src/abi.mjs";
import {
  parseDocument, readPage, fitPage, layoutPage, textLines, droppedTotal, PDF_MAX_BYTES,
} from "/src/views/pdf.mjs";
import { Batcher } from "/src/views/batch.mjs";
import { Path, coverage, compose, fillRect } from "/src/views/raster.mjs";
import { openProgram, outlineFor } from "/src/views/typeface.mjs";
import { BAR_W, barAxis, offsetFor, barBoxes, barAt } from "/src/views/scrollbar.mjs";

const NAME = "pdfview";

const POLL_MS = 200;
/** The watchdog, as `src/abi.mjs` declares it for every windowed program. `-c`
 *  overrides it; see `IDLE_CEILING_MS` for why a reader must never reach it. */
const CEILING_MS = IDLE_CEILING_MS;

/** The first surface request, in device pixels, for `src/bin/img.mjs`'s stated reason: a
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

/**
 * THE PROPERTIES PANEL, in CSS px like every other layout constant here.
 *
 * AN OVERLAY IN THIS WINDOW'S OWN SURFACE AND NOT A SECOND WINDOW, which is the one choice worth
 * recording. `src/bin/editor.mjs` raises its close prompt and its Save As as real owned windows,
 * and that pattern would be more Windows 7 -- a Properties dialog is a dialog there. It is not
 * used because this panel adds no window accounting, no owner chain and no second event loop for
 * what is a read-only reading of the page already parsed, and `.window-body` is `overflow: hidden`
 * so an overlay inside the client rectangle is cut by nothing. A reader who wants a real dialog
 * gets one by moving `propertyRows` behind a `win_create`; the rows do not change.
 *
 * `PROPS_LABEL_CSS` is the column the values start at, and it is wide enough for the longest label
 * `propertyRows` can emit (`Page size`) at `PROPS_PX_CSS` -- a value that overlapped its own label
 * would be the one defect a panel this simple can have.
 */
const PROPS_PAD_CSS = 14;
const PROPS_PX_CSS = 12;
const PROPS_ROW_CSS = 19;
const PROPS_LABEL_CSS = 86;
const PROPS_TITLE_CSS = 13;
/** The widest the panel may get, and the margin it keeps from the window. A panel wider than the
 *  window is a panel with its right-hand column off the screen. */
const PROPS_MAX_W_CSS = 460;
const PROPS_MARGIN_CSS = 24;

/** How far one arrow press scrolls, as a fraction of the view. A fraction and not a pixel count,
 *  so the step is the same gesture on a phone and on a desktop.
 *
 *  A WHEEL HAS NO STEP HERE AND THAT IS DELIBERATE. A key is a discrete ask with no magnitude of
 *  its own, so this program supplies one; a wheel record already carries a length, and supplying
 *  one for it instead turned a finger's flick into several page turns (`scrollByPx`). */
const SCROLL_STEP = 0.12;

/** The zoom steps, as surface pixels per point. 1.0 is 72 dpi — a point per pixel — and the set is
 *  what a reader cycles with `+` and `-`. Fit is `0` and is the state a page opens in. */
const ZOOM_STEPS = Object.freeze([0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]);

/* The palette, bound and not owned, as `src/bin/img.mjs` and `src/bin/editor.mjs` do it: the
 * names are read through a function so a scheme change reaches a window already on screen. */
let pal = paletteFor(SCHEME_DEFAULT);
let PAPER, GROUND, INK, RULE, BAND_INK, REFUSED, UNMAPPED, IMAGE_EDGE;
let BAR_TRACK, BAR_FILL, BAR_EDGE;

function bindPalette(scheme, prefersDark = false) {
  pal = paletteFor(scheme, prefersDark);
  /** The page's own paper. A document declares no background, so white paper inside the window's
   *  own paper is what tells a reader where the page's edges are. */
  PAPER = pal.PAPER;
  /** WHAT THE SHEET SITS ON, AND IT MUST NOT BE THE SHEET'S OWN COLOUR -- which is why it is not
   *  `BODY_FILL`, whose role description ("the canvas's own ground") reads like the right answer.
   *  In `SCHEME_DARK` `BODY_FILL` and `PAPER` are the same 0x12161cff, byte for byte, so a page
   *  zoomed to 50% was a sheet separated from its surround by nothing but the 1 px `RULE` border --
   *  in exactly one scheme, which is the failure mode `src/abi.mjs`' key-set assertion exists for.
   *  `PLATE` is a recessed surface in BOTH schemes -- which is what a page well is -- and it is the
 *  tone the bar track already uses, so an EXPOSED stretch of track has no edge against the ground.
 *  Taken knowingly: the thumb is `BAR_THUMB` and carries the reading on its own, a track is fully
 *  covered by its thumb whenever there is nowhere to scroll, and `src/bin/editor.mjs` draws no
 *  separating hairline either -- adding one here alone would make the two windows' bars differ. */
  GROUND = pal.PLATE;
  INK = pal.INK;
  RULE = pal.RULE;
  /* The bars, in `src/bin/editor.mjs`'s own three roles, so the two windows' thumbs are one
   * colour as well as one arithmetic. */
  BAR_TRACK = pal.PLATE;
  BAR_FILL = pal.BAR_THUMB;
  BAR_EDGE = pal.BAR_THUMB_EDGE;
  BAND_INK = pal.HEAD_INK;
  REFUSED = pal.REFUSED_INK;
  /** A run whose font names no characters. Not the refusal colour: the bytes are fine and the
   *  document is fine, and only the mapping is missing. */
  UNMAPPED = pal.BAND_UNKNOWN;
  IMAGE_EDGE = pal.BAND_IMAGE;
}
bindPalette(SCHEME_DEFAULT);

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

/* `stripPlan` MOVED TO `src/abi.mjs`, beside `fbShape` and the object ceiling it is
 * derived from, when `src/bin/img.mjs` came to need the same cut for a decoded image. Two
 * programs needing one function and a program being allowed to import nothing but the ABI
 * (`PROGRAM_IMPORTS`) leaves exactly one home for it. */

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

/** THE PRIMARY POINTER BUTTON'S BIT in a `WEV_POINTER` record's `buttons` field (`pointerAt`,
 *  `src/abi.mjs`). It is `event.buttons`' own bit 0 and so is not this program's to choose --
 *  `src/bin/editor.mjs` and `src/bin/files.mjs` each spell their own, which is a KNOWN second copy
 *  of one wire format and is now a third. The one definition belongs in `src/libos/std.mjs` beside
 *  the palette row that is blocked for the same reason: no program imports it statically. */
const BTN_PRIMARY = 1;

/** A glyph that exists and draws nothing. Distinct from `null`, which means the font has no
 *  such glyph: one is a space and the other is a hole in the page, and a reader is owed the
 *  difference. */
const BLANK = Object.freeze({ blank: true });

/**
 * THE WINDOW'S GEOMETRY, PUBLISHED, so a driver outside the process asks rather than spelling it.
 *
 * `src/bin/files.mjs`'s `FILES_METRICS` and `src/bin/editor.mjs`'s `EDITOR_METRICS` are the rule
 * this follows: a probe that restated where the scroll bar is aimed at 531 CSS px where the paint
 * put it at 549, and reported "a press on the thumb is not a grab" over a window whose thumb was
 * exactly where it should be. A second arithmetic for one rectangle is a press that lands where
 * the paint is not.
 *
 * `viewBoxCss` IS THE ONE DEFINITION and `run`'s own `viewCss` calls it, so the published box and
 * the drawn box cannot come apart. `barBoxes` is re-exported rather than restated, which is an
 * alias and not a copy.
 */
export function viewBoxCss(wCss, hCss) {
  return {
    x: INSET_CSS,
    y: INSET_CSS,
    w: Math.max(1, wCss - 2 * INSET_CSS - BAR_W),
    h: Math.max(1, hCss - 2 * INSET_CSS - BAND_H_CSS - BAR_W),
  };
}

/**
 * WHERE THE PANEL SITS, DERIVED FROM HOW MANY ROWS IT HOLDS.
 *
 * Centred in the client area, and its height is the rows' own: a fixed height either clips a
 * document with eight things wrong with it or leaves a band of empty plate under a clean one.
 * Both axes are clamped to the window, so a narrow window gets a narrow panel rather than one
 * whose values are off the edge.
 */
/**
 * THE GAP ABOVE AND BELOW THE TITLE'S RULE, as one term both readers use.
 *
 * The box asked for `pad + title + rows * ROW + pad` and the drawing then stepped a third of a row
 * before the rule and a third after it, so the panel was two thirds of a row shorter than what it
 * drew and the LAST row was cut by the foot clamp -- which on a clean document is exactly the row
 * saying every run was drawn. Measured in a screenshot: seven rows drawn of eight. Two expressions
 * for one height is the drift; this is the shared one.
 */
const PROPS_RULE_GAP_CSS = Math.round(PROPS_ROW_CSS / 3);

export function propsBoxCss(wCss, hCss, rowCount) {
  const w = Math.min(PROPS_MAX_W_CSS, Math.max(120, wCss - 2 * PROPS_MARGIN_CSS));
  const want = 2 * PROPS_PAD_CSS + PROPS_TITLE_CSS + 2 * PROPS_RULE_GAP_CSS
    + PROPS_ROW_CSS * Math.max(1, rowCount);
  const h = Math.min(Math.max(60, hCss - 2 * PROPS_MARGIN_CSS), want);
  return {
    x: Math.round((wCss - w) / 2),
    y: Math.round((hCss - h) / 2),
    w: Math.round(w),
    h: Math.round(h),
  };
}

export const PDFVIEW_METRICS = Object.freeze({
  WIN_W_CSS, WIN_H_CSS, BAND_H_CSS, BAND_PX_CSS, INSET_CSS, BAR_W,
  SCROLL_STEP, ZOOM_STEPS,
  PROPS_PAD_CSS, PROPS_PX_CSS, PROPS_ROW_CSS, PROPS_LABEL_CSS, PROPS_TITLE_CSS,
  viewBoxCss, barBoxes, propsBoxCss,
});

/**
 * THE STATUS BAND: WHAT A READER NEEDS TO USE THE WINDOW, AND THE ANSWER TO THEIR LAST GESTURE.
 *
 * Nothing else. Every count of what the page HOLDS and what this program could not draw moved to
 * `propertyRows` and the panel `i` opens, by instruction: a reader opening their own resume met
 * `31 substituted` on the band and had no way to find out what it referred to -- and on that page
 * it referred to nothing wrong at all.
 *
 * WHAT STAYS IS NOT A DIAGNOSTIC. `page N of M`, the zoom and the rotation are how a reader knows
 * where they are, and `why`/`edge` is the answer to the key they just pressed -- a refusal with no
 * visible response is the live-looking-button defect, which is the whole reason that field reaches
 * this function at all. A count of dropped curves is a standing description of the document and
 * belongs where a reader goes to ask.
 *
 * THE COST, STATED: `docs/PROGRAMS.md`' rule that a reader is never left believing they have read
 * a page they have only half seen is now served by a surface they must OPEN. A page drawn with
 * three missing images looks complete until `i` is pressed. The owner was asked and chose this;
 * what would restore it without restoring the noise is one word on the band -- not a count --
 * pointing at the panel, and that is recorded as owed rather than added unasked.
 */
export function statusLine(state) {
  const parts = [`page ${state.page + 1} of ${state.pages}`];
  if (state.zoom > 0) parts.push(`${Math.round(state.zoom * 100)}%`);
  else parts.push("fit");
  if (state.rotate) parts.push(`rotated ${state.rotate}`);
  if (!state.model) return `${parts.join("  ")}  ${state.why || "nothing drawn"}`;
  if (state.why) parts.push(state.why);
  return parts.join("  ");
}

/**
 * EVERYTHING THE BAND NO LONGER SAYS, AS `{label, value}` ROWS.
 *
 * ONE FUNCTION AND NOT A DRAWING, so `bench/pdf/viewer.mjs` scores the rows under plain node and
 * the panel below is only a placement of them. Exported for that reason.
 *
 * TWO SECTIONS AND THE ORDER IS THE POINT: what the document IS, then what of it could not be
 * drawn. A reader opens this asking one of those two questions and neither answer should be found
 * by reading past the other.
 *
 * A ZERO IS OMITTED AND A NON-ZERO IS NEVER OMITTED, which is the band's own rule kept: a row per
 * possible defect would make the panel a form with most fields blank, and the reader's question is
 * "what is wrong with this page", not "is each of nine things wrong".
 */
export function propertyRows(state) {
  const rows = [];
  const add = (label, value) => rows.push({ label, value });
  add("File", state.path || "?");
  add("Version", `PDF ${state.version || "?"}`);
  add("Pages", String(state.pages));
  /* WHICH ROUTE FOUND THE OBJECTS, which is the one document fact here that is about this program
   * rather than about the file: `object` falls back to a scan, so a file whose cross-reference
   * table is broken opens looking perfectly correct (`bench/pdf/probe.mjs` asserts
   * `scanned !== true` for that reason). A reader comparing two documents has no other way to see
   * it. */
  add("Read by", state.route === "scan" ? "scanning for objects" : "the cross-reference table");
  if (state.box) {
    const w = Math.round(state.box.w);
    const h = Math.round(state.box.h);
    add("Page size", `${w} x ${h} points`);
  }
  if (state.rotate) add("Rotation", `${state.rotate} degrees`);
  const m = state.model;
  if (!m) {
    add("Not drawn", state.why || "nothing drawn");
    return rows;
  }
  add("Fonts", String(state.fonts || 0));
  add("Text runs", String(m.texts.length));

  const notes = [];
  if (state.fallbacks > 0) notes.push(`${state.fallbacks} run(s) in a substitute face`);
  if (state.unpriced > 0) {
    notes.push(`${state.unpriced} char(s) past the advance table, drawn unmeasured`);
  }
  if (state.inkWhy) notes.push(state.inkWhy);
  if (state.missing > 0) notes.push(`${state.missing} glyph(s) the font does not have`);
  if (m.unmapped) notes.push(`${m.unmapped} char(s) in a font with no map, drawn as bars`);
  if (m.substituted) notes.push(`${m.substituted} char(s) the document names and nothing maps`);
  if (m.invisible) notes.push(`${m.invisible} invisible run(s)`);
  /* Every `dropped` key, walked rather than listed.
   *
   * A hand-written clause per key is a clause per key someone remembered: the first form of this
   * named six of the eight, so a page whose only unreadable items were unknown operators or Type 3
   * glyph procedures fell through to "all drawn" while `droppedTotal` was non-zero and `--text`
   * printed the opposite figure for the same page. That divergence is the exact dishonesty this
   * exists to prevent, so the keys are the model's own and a new one cannot be forgotten --
   * `DROPPED_WORDS` supplies the wording and an unlabelled key still gets counted under its own
   * name.
   *
   * A critic found it. */
  for (const [key, n] of Object.entries(m.dropped)) {
    if (!n) continue;
    notes.push(`${n} ${DROPPED_WORDS[key] || `${key} dropped`}`);
  }
  if (notes.length === 0) add("Not drawn", "nothing -- every run on this page was drawn");
  else for (let i = 0; i < notes.length; i += 1) add(i === 0 ? "Not drawn" : "", notes[i]);
  return rows;
}

export function run(env) {
  const argv = (env.argv || []).map(String);
  let textOnly = false;
  let honourRotate = true;
  const rest = [];
  let endOfOptions = false;
  /* The long options are stripped before `getopt`, which knows single letters only. The loop is
   * `src/bin/img.mjs`'s, taken in turn from `src/bin/term.mjs`'s `--title`. */
  for (const arg of argv.slice(1)) {
    if (!endOfOptions) {
      if (arg === "--") { endOfOptions = true; rest.push(arg); continue; }
      if (arg === "--text") { textOnly = true; continue; }
      if (arg === "--no-rotate") { honourRotate = false; continue; }
    }
    rest.push(arg);
  }
  const { flags, operands, bad, why: badWhy } = env.std.getopt(rest, "c:f:p:");
  if (bad) {
    return { exit: env.std.complain(env, NAME, bad, badWhy, env.std.EXIT_USAGE), program: NAME };
  }
  /* THE WATCHDOG'S OWN OVERRIDE, `src/bin/top.mjs`'s block verbatim: `-c` and a value
   * `std.wholeNumber` refuses is a usage complaint, never a silent default (constraint 173). It did
   * not exist here at all, so the deadline was unreachable from argv and `std.OPENS_FILES` had no
   * way to ask for a longer one (constraint 471). */
  let ceiling = CEILING_MS;
  if (flags.c !== undefined) {
    const ms = env.std.wholeNumber(flags.c);
    if (ms === null || ms === 0) {
      return { exit: env.std.complain(env, NAME, null, `bad ceiling: ${flags.c}`,
        env.std.EXIT_USAGE), program: NAME };
    }
    ceiling = ms;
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
    glyphUnpriced: 0, propRows: 0,
    pointers: 0, pans: 0, barGrabs: 0, trackPages: 0, quietKeys: 0, zooms: 0,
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
    /* WHAT THE READER JUST ASKED FOR AND COULD NOT HAVE, which is not `why`: that is what the
     * PARSE could not do with this page and `loadPage` owns it. `turn` writes this and every
     * gesture that works clears it. */
    edge: "",
    /** Whether the properties panel is open. In `viewKey`, so opening it IS the repaint. */
    props: false,
  };
  /** The colour scheme this process last read. DECLARED HERE AND NOT BESIDE `applyScheme`, which is
   *  where it is written: `viewKey` reads it, and a `let` below its first reader is the temporal
   *  dead zone `scripts/check_modules.py` exists for (450) -- invisible to `node --check`, and a
   *  window that throws on its first keystroke. */
  let scheme = SCHEME_DEFAULT;

  /** The live thumb drag, or null: `{axis, pos0, offset0}`. `pos0` is CSS px along the track and
   *  `offset0` the scroll in SURFACE px, which is what makes `offsetFor`'s delta need one
   *  multiplication and no second idea of either unit. */
  let barDrag = null;
  /** The live page grab, or null: `{x, y, x0, y0}` — the pointer in CSS px where the hand took
   *  hold, and the scroll in surface px it took hold at. A delta from the press for `offsetFor`'s
   *  own reason: against an absolute position a press that moved nothing still lurches. */
  let pan = null;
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

  /**
   * THE PAGE'S VIEWPORT, CSS px: the client area less the inset, the status band and the two bar
   * gutters.
   *
   * IN CSS PIXELS AND NOT SURFACE PIXELS, WHICH IS THE ONE UNIT DECISION IN THIS BLOCK. Everything
   * else here is surface px, because that is what a display list carries (constraint 223) — but
   * `BAR_W` and `THUMB_MIN` in `src/views/scrollbar.mjs` are CSS px, and a thumb floored at 18
   * SURFACE px is 9 CSS px on a 2x display: half the target a reader is meant to be able to grab.
   * A table indexed by a unit must be indexed in the unit it was declared in (constraint 302), so
   * the bars are laid out and hit-tested here and `paperBox` converts once.
   *
   * BOTH GUTTERS ARE RESERVED WHETHER OR NOT THE PAGE OVERFLOWS, which is `BAR_W`'s own docstring:
   * reserving on demand makes the viewport smaller, which can make the other axis overflow, which
   * reserves the other gutter — a decision whose input is its own output.
   */
  const viewCss = () => viewBoxCss(store.w / store.scale, store.h / store.scale);

  /** The same box in surface pixels — `viewCss`'s one conversion, and the box `fitPage`,
   *  `layoutPage`, the clip and the pool are all sized from. */
  const paperBox = () => {
    const v = viewCss();
    return {
      x: px(v.x), y: px(v.y), w: Math.max(1, px(v.w)), h: Math.max(1, px(v.h)),
    };
  };

  /** The region one blit sequence covers: everything above the status band, gutters included. The
   *  band is the only thing outside it, and the band is drawn in one batch of ops. */
  const inkBox = () => ({
    x: 0, y: 0, w: Math.max(1, store.w), h: Math.max(1, store.h - px(BAND_H_CSS)),
  });

  /** The page at the current zoom and rotation, in surface px, or null when there is no page.
   *  One expression, read by the clamp, by both bars, by the zoom anchor and by the paint. */
  const fitNow = () => (view.box
    ? fitPage(view.box, paperBox(), { zoom: view.zoom, rotate: view.rotate })
    : null);

  /**
   * BOTH BARS' NUMBERS, CSS px, from the live fit.
   *
   * THE CONTENT LENGTH IS THE PAGE'S SCALED EXTENT AND NOT THE DOCUMENT'S. A PDF's pages are
   * turned and not scrolled through here, so what a thumb's length says is "how much of THIS page
   * you are looking at" — which is the honest reading, since the travel a drag has is this page's
   * and no other. The band says which page it is.
   */
  const axesNow = () => {
    const v = viewCss();
    const fit = fitNow();
    const contentW = fit ? fit.w / store.scale : v.w;
    const contentH = fit ? fit.h / store.scale : v.h;
    return {
      v: barAxis(v.h, contentH, v.h, view.scroll.y / store.scale),
      h: barAxis(v.w, contentW, v.w, view.scroll.x / store.scale),
    };
  };

  /**
   * THE FRAME AROUND THE VIEWPORT: the complement of the paper box above the status band, as
   * rectangles in surface px.
   *
   * It exists because the blits do not reach it and nothing clears it any more. Four rectangles and
   * not one fill behind everything: a fill of the whole region would be a clear by another name,
   * landing in its own `win_draw` and blanking the page for however many frames the strips take.
   * The right and bottom rectangles carry the two bar gutters, which `barOps` then draws over.
   */
  const frameRects = (paper) => {
    const box = inkBox();
    const right = paper.x + paper.w;
    const bottom = paper.y + paper.h;
    return [
      { x: 0, y: 0, w: box.w, h: paper.y },
      { x: 0, y: paper.y, w: paper.x, h: paper.h },
      { x: right, y: paper.y, w: box.w - right, h: paper.h },
      { x: 0, y: bottom, w: box.w, h: box.h - bottom },
    ].filter((r) => r.w > 0 && r.h > 0);
  };

  /**
   * THE TWO BARS AS OPS, transcribed from `src/bin/editor.mjs`'s own paint rather than designed
   * again: the track, a thumb inset two px across its own axis, and a one-px edge at its leading
   * end. The arithmetic behind the numbers is `src/views/scrollbar.mjs` and is shared; this is the
   * drawing, which is each window's own because where the gutters sit is each window's own layout.
   *
   * THE BOXES ARE CSS px AND THE OPS ARE SURFACE px, converted here and in one place, which is
   * `viewCss`'s reason.
   */
  const barOps = (axes) => {
    const v = viewCss();
    const boxes = barBoxes(v);
    const ops = [];
    const fill = (x, y, w, h, rgba) => {
      if (!(w > 0) || !(h > 0)) return;
      ops.push({
        op: DL_FILL_RECT,
        a0: px(x), a1: px(y), a2: Math.max(1, px(w)), a3: Math.max(1, px(h)), a4: rgba,
      });
    };
    for (const which of ["v", "h"]) {
      const r = boxes[which];
      const a = axes[which];
      fill(r.x, r.y, r.w, r.h, BAR_TRACK);
      if (which === "v") {
        fill(r.x + 2, r.y + a.at, r.w - 4, a.thumb, BAR_FILL);
        fill(r.x + 2, r.y + a.at, r.w - 4, 1, BAR_EDGE);
      } else {
        fill(r.x + a.at, r.y + 2, a.thumb, r.h - 4, BAR_FILL);
        fill(r.x + a.at, r.y + 2, 1, r.h - 4, BAR_EDGE);
      }
    }
    // THE CORNER BELONGS TO NEITHER BAR (`barAt` answers null for it), so it is plate and not a
    // third hit target.
    fill(boxes.corner.x, boxes.corner.y, boxes.corner.w, boxes.corner.h, BAR_TRACK);
    return ops;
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
  const renderInk = (placed, paper, fit, draw) => {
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
    /* THE GROUND, THE SHEET AND THE SHEET'S EDGE, ALL THREE INSIDE THE BITMAP.
     *
     * They were three display-list ops before the blits, and the blit covered every one of them:
     * the buffer was filled edge to edge with `PAPER`, so a page zoomed out to half the viewport
     * sat on a ground of its own colour with its border painted underneath it. The window drew
     * "a page" and a reader had no way to see where the page stopped — visible only at a zoom the
     * keys could reach and the window never opened at.
     *
     * So the ground is `GROUND` and the sheet is `PAPER`, which is what those two palette roles
     * already say they are, and the edge is four thin rectangles because the rasterizer has no
     * stroke: `DL_STROKE_RECT` would be an op again, landing over the page it is meant to bound.
     */
    fillRect(page, w, h, 0, 0, w, h, GROUND);
    if (fit) {
      const sx = fit.x - view.scroll.x;
      const sy = fit.y - view.scroll.y;
      const sw = Math.max(1, Math.round(fit.w));
      const sh = Math.max(1, Math.round(fit.h));
      const e = lineW();
      fillRect(page, w, h, sx, sy, sw, sh, PAPER);
      fillRect(page, w, h, sx, sy, sw, e, RULE);
      fillRect(page, w, h, sx, sy + sh - e, sw, e, RULE);
      fillRect(page, w, h, sx, sy, e, sh, RULE);
      fillRect(page, w, h, sx + sw - e, sy, e, sh, RULE);
    }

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

    let placed = null;
    const fit = fitNow();
    if (view.model && view.box && fit) {
      /* NO `DL_CLEAR`, AND THAT IS THE BLINK.
       *
       * A repaint is not one frame. The clear went out in its own `win_draw`, the page in six
       * more and the band in a seventh, and a `win_draw` is a `postMessage` the page handles as
       * its own task (`K.post` in `src/kernel/wins.mjs`, `WinHost.#draw`) — so the browser is
       * free
       * to present the cleared canvas before any strip lands. Every arrow press therefore flashed
       * the window blank and drew it again, and on a one-page document at fit, where there is
       * nothing to scroll, the flash was the ONLY thing that happened.
       *
       * What replaces it: the strips cover the whole viewport, so every pixel of the page is
       * overwritten rather than erased first, and a repaint that changes nothing writes the same
       * pixels and cannot be seen at all. The frame AROUND the viewport is painted here, as the
       * complement of the paper box, because the blits do not reach it.
       */
      for (const r of frameRects(paper)) {
        b.push([{ op: DL_FILL_RECT, a0: r.x, a1: r.y, a2: r.w, a3: r.h, a4: GROUND }]);
      }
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
       * pushed above -- the frame around the viewport -- must land before the blits. */
      b.flush();
      const ink = renderInk(placed, paper, fit, (ops) => {
        account.draws += 1;
        return env.win.draw(made.fd, ops);
      });
      /* NO STRIP LANDED, SO NOTHING OVERWROTE THE VIEWPORT. Removing the `DL_CLEAR` rests on the
       * strips covering every pixel of the paper box, and `renderInk` returns 0 of them whenever
       * `ensurePool` refuses a geometry or a `dataobj_set` fails -- in which case every run becomes
       * a fallback and is drawn OVER whatever the last good frame left on the canvas. One fill of
       * the paper box, pushed before those runs, is the floor the clear used to provide, and it
       * costs nothing on the path that does land strips. */
      if (ink.strips === 0) {
        b.push([{
          op: DL_FILL_RECT, a0: paper.x, a1: paper.y, a2: paper.w, a3: paper.h, a4: GROUND,
        }]);
      }
      account.strips = ink.strips;
      account.glyphs = ink.glyphs;
      account.glyphFallbacks = ink.fallbacks;
      account.glyphMissing = ink.missing;
      account.inkWhy = ink.why;

      /* What the renderer could not draw stays a text run, which is the honest fallback and not a
       * second renderer: a font with no embedded program has no outline in this document at all,
       * so the shell's own typeface is the only thing left. The status band counts them. */
      /* WHAT A SUBSTITUTE FACE IS BEING ASKED TO DRAW WITHOUT A MEASURED WIDTH.
       *
       * The parse no longer folds the document's characters to ASCII (`markUnmapped` in
       * `src/views/pdf.mjs` carries why), so a run drawn from its OWN outlines shows exactly what
       * the file says. A run with no outline is drawn here instead, in the shell's typeface, and
       * `advanceWidth` prices only `ADV_CP_MIN..ADV_CP_MAX` -- so a code point outside that range
       * is handed to a font whose coverage nothing here can ask about. It draws if the font has
       * the glyph and draws a box if it does not, and a box with no count beside it is the silent
       * wrong reading this band exists to prevent.
       *
       * COUNTED FROM `fallbackRuns` AND NOT INSIDE `renderInk`. Five places there settle whether a
       * run falls back -- three push onto that list and two assign `fallbacks` wholesale -- across
       * four separate `return out` sites, so counting at the decision is five copies of one rule
       * and counting before each return is four. The list is what every one of them converges on,
       * and it is read here, once. */
      let unpriced = 0;
      for (const t of ink.fallbackRuns) {
        for (const ch of t.text) {
          const cp = ch.codePointAt(0);
          if (cp < ADV_CP_MIN || cp > ADV_CP_MAX) unpriced += 1;
        }
      }
      account.glyphUnpriced = unpriced;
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
    } else {
      /* NO PAGE, SO THE CLEAR IS STILL THE RIGHT OP. There are no strips to cover the surface with
       * -- an encrypted document, a file with no pages, or a geometry `stripPlan` refuses -- and
       * the band is then the only thing drawn, so the surface must be made the band's own paper
       * rather than left holding the last page a reader saw. */
      b.push([{ op: DL_CLEAR, a0: pal.PAPER }]);
    }

    /* THE CHROME STARTS ITS OWN BATCH, so the reset, the bars and the band cannot be split across
     * two -- `Batcher.headOps` re-emits the PAPER clip at the top of every later batch, and the
     * band pushed after one of those is a band intersected away to nothing, which is the defect the
     * paragraph below is about. Flushing here is what makes "the chrome is one batch" true by
     * construction rather than by counting ops. */
    b.flush();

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

    /* THE BARS, AFTER THE RESET AND BEFORE THE BAND'S OWN CLIP. They sit OUTSIDE the paper box, so
     * a bar pushed while that clip is in force is cut away entirely and a reader gets no bars and
     * no error -- `src/bin/editor.mjs` draws them before its clip for the same reason, from the
     * other side of the same rule.
     *
     * AND ONLY WHEN THERE IS A PAGE. A bar says where a reader is in something; with no page there
     * is no something, and a full thumb -- which is how a bar says "nowhere to go" -- then says it
     * about a document that does not exist. It is not a cosmetic point: measured through
     * `bench/pdf/firefox-pdf.py` at 548x664, an encrypted file drew 16,240 ink px of bar above the
     * status band where the whole window should have held the refusal and nothing else, which is
     * four fifths of what a real three-page document draws there. The clause that caught it
     * compares those two populations, so a refusal wearing furniture reads as a page. */
    const drawnAxes = axesNow();
    if (view.model && fit) for (const op of barOps(drawnAxes)) b.push([op]);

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
    /* THE STATE BOTH READERS ARE BUILT FROM, named once. `statusLine` and `propertyRows` take the
     * same shape and a second literal is how the band and the panel come to disagree about one
     * page -- which is this file's own `FILES_METRICS` lesson at a smaller scale. */
    const reading = {
      page: view.page, pages: doc.pageRefs.length, zoom: view.zoom, rotate: view.rotate,
      model: view.model, why: view.why || view.edge,
      fallbacks: account.glyphFallbacks, unpriced: account.glyphUnpriced,
      missing: account.glyphMissing, inkWhy: account.inkWhy,
      path, version: doc.version, route: doc.route, box: view.box,
      /* `.length` AND NOT `.size`: `runContent` builds `fonts` as a Set and `readPage` replaces
       * it with `Array.from(model.fonts)` before any caller sees it, so `.size` is `undefined`,
       * `|| 0` catches it, and the panel read `Fonts 0` on a document with three embedded subset
       * fonts whose outlines it was drawing at the time. Seen in a screenshot; no clause here could
       * have, since both spellings are legal JavaScript over either shape. */
      fonts: view.model ? view.model.fonts.length : 0,
    };
    const words = statusLine({
      ...reading,
    });
    b.push(encodeTextRun(words, {
      x: px(6), y: store.h - band + Math.round((band - px(BAND_PX_CSS)) / 2),
      size: px(BAND_PX_CSS), rgba: (view.why || view.edge) ? REFUSED : BAND_INK,
      flags: (view.why || view.edge) ? DLT_BOLD : 0,
    }));
    /* THE PROPERTIES PANEL, over everything including the band.
     *
     * AFTER THE BAND AND NOT BEFORE, because it is an overlay: drawn first, the band's own plate
     * would be painted over its bottom edge and the panel would look cut off by a strip of chrome.
     *
     * THE CLIP IS RESET FIRST. Every op above this point is inside the paper box (`DL_CLIP` at the
     * top of the batch), and the panel is centred on the CLIENT area, which is larger -- so
     * without the reset the panel is silently cropped to the page and a reader sees three of its
     * rows. `Surface.replay` resets at the top of each BATCH and `DL_CLIP` intersects rather than
     * replacing (constraint 248's neighbour), so the reset has to be asked for. */
    if (view.props) {
      const rows = propertyRows(reading);
      const boxCss = propsBoxCss(store.w / store.scale, store.h / store.scale, rows.length);
      const box = {
        x: px(boxCss.x), y: px(boxCss.y), w: px(boxCss.w), h: px(boxCss.h),
      };
      const e = lineW();
      /* `flags` AND NOT `a4`. `DLC_RESET` rides the op's flag word; written into an argument it is
       * a clip to a 0x0 RECTANGLE, which discards every op after it -- so the panel was drawn in
       * full, validated by the kernel, and displayed nowhere. Nothing raises: an empty clip is a
       * legal clip. `bench/pdf/viewer.mjs` could not see it either, because `WinDouble` records
       * ops without applying any clip, which makes it gentler than the renderer it stands in for
       * (constraint 98) -- 48 clauses passed over a panel that never appeared, and a screenshot
       * found it in one look. The clause below now reads the FLAG WORD rather than the op's
       * presence. */
      b.push([{ op: DL_CLIP, flags: DLC_RESET, a0: 0, a1: 0, a2: 0, a3: 0 }]);
      b.push([{
        op: DL_FILL_RECT, a0: box.x, a1: box.y, a2: box.w, a3: box.h, a4: PAPER,
      }]);
      b.push([{
        op: DL_STROKE_RECT, a0: box.x, a1: box.y, a2: box.w, a3: box.h, a4: RULE, a5: e,
      }]);
      const pad = px(PROPS_PAD_CSS);
      let y = box.y + pad;
      b.push(encodeTextRun("Properties", {
        x: box.x + pad, y, size: px(PROPS_TITLE_CSS), rgba: INK, flags: DLT_BOLD,
      }));
      y += px(PROPS_TITLE_CSS) + px(PROPS_RULE_GAP_CSS);
      b.push([{
        op: DL_LINE, a0: box.x + pad, a1: y, a2: box.x + box.w - pad, a3: y, a4: RULE, a5: e,
      }]);
      y += px(PROPS_RULE_GAP_CSS);
      /* A ROW IS CUT AT THE PANEL'S FOOT RATHER THAN DRAWN PAST IT. The box is clamped to the
       * window, so a short window with a long list has rows it cannot hold, and a run drawn below
       * the plate lands on the page -- legible, wrong, and attached to nothing. */
      for (const row of rows) {
        if (y + px(PROPS_PX_CSS) > box.y + box.h - pad) break;
        if (row.label) {
          b.push(encodeTextRun(row.label, {
            x: box.x + pad, y, size: px(PROPS_PX_CSS), rgba: BAND_INK, flags: 0,
          }));
        }
        b.push(encodeTextRun(row.value, {
          x: box.x + pad + px(PROPS_LABEL_CSS), y, size: px(PROPS_PX_CSS), rgba: INK, flags: 0,
        }));
        y += px(PROPS_ROW_CSS);
      }
      account.propRows = rows.length;
    }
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
    /* THE BARS AS THE PAINT LEFT THEM, `src/bin/editor.mjs`'s own rule: an account read after the
     * program exits says where the thumbs were on the last frame a reader saw, and `drawnAxes` is
     * the object that was DRAWN with rather than a recomputation that happens to agree. */
    account.bars = { v: { ...drawnAxes.v }, h: { ...drawnAxes.h }, w: BAR_W };
    account.scroll = { x: view.scroll.x, y: view.scroll.y };
    return b.batches;
  };

  /**
   * WHAT IS ON SCREEN, AS ONE PRIMITIVE.
   *
   * THE BLINK WAS A REPAINT THAT CHANGED NOTHING, and this is the half of the fix that says so.
   * `scrollBy` clamped and then repainted unconditionally, so Down on a page with no room left
   * redrew an identical picture, and `Home`/`End` on a one-page document reloaded page 1 and redrew
   * it -- `src/skel/Desktop/Resume.pdf` is one page of 612x792, which fits the window at fit, so
   * EVERY arrow press a reader made was this.
   *
   * A STRING AND NOT AN OBJECT, because the comparison is `!==`: an object differs by identity on
   * every call and would report a change in every world, which is the sixth species of inert lever
   * `CLAUDE.md` records (a control comparing an object-valued reading).
   *
   * THE SCHEME IS IN IT because `applyScheme` is the one state change that is not geometry, and the
   * surface is in it because a resize changes the picture with none of the rest moving.
   */
  const viewKey = () => [
    view.page, view.zoom, view.rotate, view.scroll.x, view.scroll.y,
    store.w, store.h, store.scale, scheme, view.why, view.edge, view.props,
  ].join(",");

  /** Repaint only if `change` moved the picture. The return is whether it did, so a caller can tell
   *  a gesture that did something from one that could not -- which is what a refusal is said out of
   *  rather than flashed. */
  const refresh = (change) => {
    const was = viewKey();
    change();
    if (viewKey() === was) return false;
    repaint();
    return true;
  };

  /** Clamp the scroll to what the page can actually offer at this zoom. Without it a reader who
   *  scrolls past the end is looking at blank paper with no way to know they have gone too far,
   *  which is indistinguishable from an empty page. */
  const scrollMax = () => {
    const paper = paperBox();
    const fit = fitNow();
    if (!fit) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.round(fit.w - paper.w)),
      y: Math.max(0, Math.round(fit.h - paper.h)),
    };
  };

  const clampScroll = () => {
    const max = scrollMax();
    view.scroll.x = Math.max(0, Math.min(max.x, view.scroll.x));
    view.scroll.y = Math.max(0, Math.min(max.y, view.scroll.y));
  };

  /**
   * A page turn at the edge of the document is refused ON THE BAND, and not only on stderr.
   *
   * THE WINDOW IS THE ONLY PLACE A READER IS LOOKING. `env.std.warn` writes to fd 2, which for a
   * viewer launched from a desktop icon is a pty with nobody reading it — so a refusal that went
   * there alone left the window entirely unchanged, which is the live-looking-button defect
   * `CLAUDE.md` names arriving in the change that cites it. `view.edge` is in `viewKey`, so
   * setting it IS the repaint.
   *
   * IT IS A SEPARATE FIELD FROM `view.why` BECAUSE THEY ARE TWO CLAIMS. `view.why` is what the
   * parse could not do with this page and is the page's own property, reset by `loadPage`; this is
   * what the reader just asked for and could not have, and it is cleared by the next thing that
   * works. A reader must be able to tell "this page is broken" from "there is no page after this
   * one".
   *
   * `land` is where the new page is scrolled to: `"top"` for a page turn, `"bottom"` for a scroll
   * that ran off the top of this one and continues up the previous page. A reader scrolling
   * backwards expects the previous page's FOOT, and landing them at its head would skip exactly
   * the part they were scrolling towards.
   */
  const turn = (delta, land = "top") => {
    const want = view.page + delta;
    if (want < 0 || want >= doc.pageRefs.length) {
      const said = `page ${view.page + 1} is the ${delta < 0 ? "first" : "last"} page`;
      /* ONCE PER REFUSAL AND NOT ONCE PER GESTURE. `scrollBy` reaches this, so a wheel held at the
       * foot of a one-page document would otherwise write a line per notch into a pty written
       * without bound (`www/shell.mjs`). The band carries the standing refusal; stderr carries the
       * news. */
      if (view.edge !== said) env.std.warn(env, `${NAME}: ${said}\n`);
      return refresh(() => { view.edge = said; });
    }
    return refresh(() => {
      view.edge = "";
      loadPage(want);
      if (land === "bottom") {
        view.scroll.y = scrollMax().y;
        view.scroll.x = 0;
      }
    });
  };

  /**
   * SCROLL BY A FRACTION OF THE VIEW, AND CROSS A PAGE EDGE RATHER THAN STOPPING AT IT.
   *
   * A PDF IS A DOCUMENT AND NOT A PAGE, which is the whole of this decision. A reader at the foot
   * of page 1 pressing Down means "more", and a viewer that answers nothing there has made them
   * learn that `n` is a separate gesture for the same intent. So a vertical scroll with no room
   * left turns the page and lands at the far edge of the new one — and at the ends of the
   * DOCUMENT
   * it refuses out loud, through `turn`, because a key that silently does nothing is this project's
   * named defect.
   *
   * THE HORIZONTAL AXIS DOES NOT TURN. Running off the right of a page is not a reader asking for
   * the next one.
   */
  const scrollBy = (dx, dy) => {
    const paper = paperBox();
    return scrollByPx(dx * paper.w, dy * paper.h);
  };

  /**
   * THE SAME THING IN SURFACE PX — the unit `view.scroll` is in and the unit a `WEV_WHEEL` carries
   * (constraint 248). `scrollBy` is now this function with the view's own box as the multiplier,
   * so the page-crossing rule above has ONE definition and a key and a wheel cannot come to
   * disagree about where a page ends.
   *
   * IT EXISTS BECAUSE A FINGER IS NOT A NOTCH, and here that cost more than a jumpy scroll. The
   * wheel branch read only the SIGN and applied a fixed 0.18 of the paper, so a touchscreen — which
   * delivers the finger's travel, one record per `touchmove` — got an 18% jump per sample; and
   * because the clauses above TURN THE PAGE when there is no room left, a short flick near the foot
   * of a page advanced several pages from one gesture. The eight other scrolling programs in this
   * tree already scroll by the delta; this is that inconsistency removed. (constraint 480)
   *
   * THE TURN STILL HAPPENS ON "NO ROOM", AND THAT IS WHAT KEEPS A FLICK TO ONE PAGE. The test is
   * made before the move, as it always was: the first record that asks to go past the foot turns
   * the page and lands at its top, and every record after it in the same gesture has room on the
   * new page and simply scrolls. So a gesture crosses at most one edge, which is what a mouse
   * notch already did.
   */
  const scrollByPx = (dxPx, dyPx) => {
    const max = scrollMax();
    const atTop = view.scroll.y <= 0;
    const atBottom = view.scroll.y >= max.y;
    if (dyPx > 0 && atBottom) return turn(1, "top");
    if (dyPx < 0 && atTop) return turn(-1, "bottom");
    return refresh(() => {
      view.edge = "";
      view.scroll.x += Math.round(dxPx);
      view.scroll.y += Math.round(dyPx);
      clampScroll();
    });
  };

  /** Scroll to an absolute offset in surface px — what a thumb drag and a track press produce,
   *  where `scrollBy` is what a key and a wheel produce. No page crossing: a drag is a reader
   *  pointing at a position on THIS page's bar. */
  const scrollTo = (x, y) => refresh(() => {
    view.edge = "";
    view.scroll.x = x;
    view.scroll.y = y;
    clampScroll();
  });

  /** The zoom one step from here, or `0` for fit. Separated from the move so that what the step IS
   *  and what moving to it does to the scroll are two readable things rather than one. */
  const zoomStep = (delta) => {
    const at = view.zoom === 0 ? -1 : ZOOM_STEPS.indexOf(view.zoom);
    if (at < 0) {
      // From fit, a step up goes to the first zoom above what fit resolved to, so `+` always
      // enlarges and never jumps to a smaller picture.
      const fitted = view.box
        ? fitPage(view.box, paperBox(), { rotate: view.rotate }).scale
        : 1;
      return delta > 0
        ? ZOOM_STEPS.find((z) => z > fitted) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1]
        : [...ZOOM_STEPS].reverse().find((z) => z < fitted) ?? ZOOM_STEPS[0];
    }
    const to = at + delta;
    if (to < 0) return 0;
    return ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, to)];
  };

  /**
   * ZOOM, KEEPING ONE POINT OF THE PAGE WHERE IT IS.
   *
   * `at` is a point in the viewport, in surface px relative to the paper box, or null for "the
   * middle of the view". A WHEEL PASSES THE POINTER AND A KEY PASSES NOTHING, which is the
   * difference between the two gestures: zooming with the wheel is aiming at something, and zooming
   * with `+` is not.
   *
   * WITHOUT AN ANCHOR THE PAGE JUMPS TO ITS TOP-LEFT, because `fitPage` centres a page that fits
   * and pins a larger one at 0,0 — so a reader two thirds of the way down a page pressed `+` and
   * found themselves at the top of it, which reads as the key having scrolled rather than zoomed.
   *
   * THE ARITHMETIC IS THE PAGE COORDINATE UNDER THE POINT, HELD FIXED. A view offset `s` and an
   * origin `o` put page coordinate `p` (in page units, before the scale) at `o + p*k - s` for a
   * scale `k`; requiring that to be equal before and after gives the new offset directly, with no
   * second definition of where the page is drawn.
   */
  const zoomTo = (next, at = null) => refresh(() => {
    view.edge = "";
    const paper = paperBox();
    const before = fitNow();
    const aim = at || { x: paper.w / 2, y: paper.h / 2 };
    /* The page coordinate under the aim, in PAGE units: undo the origin, the scroll and the scale.
     * `fitPage`'s `x`/`y` are the centring offset and `scale` the factor, and both are read off the
     * same record the paint used. */
    const pageX = before ? (aim.x + view.scroll.x - before.x) / before.scale : 0;
    const pageY = before ? (aim.y + view.scroll.y - before.y) / before.scale : 0;
    view.zoom = next;
    const after = fitNow();
    if (before && after) {
      view.scroll.x = Math.round(after.x + pageX * after.scale - aim.x);
      view.scroll.y = Math.round(after.y + pageY * after.scale - aim.y);
    }
    clampScroll();
  });

  const zoomBy = (delta, at = null) => zoomTo(zoomStep(delta), at);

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
  /* `i` IS NAMED HERE BECAUSE THE BAND NO LONGER HINTS AT IT. The counts moved off the band by
   * instruction, and a panel nothing points to is a feature only its author knows about -- so the
   * two places that can say so without putting it back on screen are this line and the help file. */
  env.std.say(env, "n/space next page, p previous, Home/End, +/- zoom, 0 fit, arrows scroll, "
    + "i properties, r rotate, t text to stdout, q quits. "
    + `${env.std.docPathFor(NAME)} has the rest.\n`);
  repaint();

  /* The colour scheme this process draws in. `src/bin/editor.mjs` carries the argument for the
   * path being resolved once and the value re-read. */
  const schemePath = env.std.schemePathFor(env.std.sessionDir(env).dir);
  const applyScheme = () => {
    const got = env.std.readScheme(env, schemePath);
    if (got.scheme === scheme) return false;
    scheme = got.scheme;
    bindPalette(scheme, false);
    return true;
  };
  env.proc.sigaction(SIGUSR1, SIG_HANDLE);
  applyScheme();

  /* THE CLOCK THE WATCHDOG IS MEASURED AGAINST, set AFTER setup and not at `t0`: everything above
   * is this program STARTING and not this program idling, and none of it produces a wake
   * (constraints 239, 471). `t0` stays and is the whole lifetime, which is a different reading. */
  let lastWake = performance.now();

  for (;;) {
    // SINCE THE LAST WAKE, not since the start: see `lastWake` above.
    if (performance.now() - lastWake > ceiling) {
      account.why = `idle for ${ceiling} ms with the window still open`;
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
    /* THE WAKE. `nready` is the kernel's own count (`src/libos/syscall.mjs`), so this is not a
     * second definition of readiness derived from `revents` below. A timeout that expired with
     * nothing ready leaves it alone, which is what keeps the deadline reachable at all. A -EINTR is
     * NOT a wake: the signal is another process's, not a reader's. */
    if (r.nready > 0) lastWake = performance.now();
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
      if (ev.type === WEV_RESIZE || ev.type === WEV_FOCUS) continue;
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
        /* A RESIZE REPAINTS WHETHER OR NOT `viewKey` MOVED, and it is the one gesture that must.
         * The key carries the store's own extent, so a real resize always moves it -- but the
         * surface was REPLACED here either way, and a new canvas starts blank. A guard that skipped
         * this would leave a window that was resized by one device pixel showing nothing at all. */
        clampScroll();
        repaint();
        continue;
      }
      if (ev.type === WEV_POINTER) {
        account.pointers += 1;
        /* A LEAVE CARRIES NO POSITION (`a`/`b` are 0 on one, constraint 304), so it must not be
         * hit-tested. It does NOT end a drag either: the host holds a pointer capture, so a drag
         * that leaves the canvas goes on arriving and the UP is what ends it. */
        if (ev.mods & WPTR_LEAVE) continue;
        const at = env.std.cssPointAt(ev, store.scale);
        if (ev.mods & WPTR_UP) {
          barDrag = null;
          pan = null;
          continue;
        }
        if (ev.mods & WPTR_MOVE) {
          if (barDrag) {
            /* THE CONVERSION IS A DELTA FROM THE PRESS (`offsetFor`), so a grab that moves nothing
             * moves the view by exactly nothing rather than by a rounding error. */
            const a = axesNow()[barDrag.axis];
            const pos = barDrag.axis === "v" ? at.y : at.x;
            const want = barDrag.offset0 + offsetFor(a, pos - barDrag.pos0) * store.scale;
            if (barDrag.axis === "v") scrollTo(view.scroll.x, Math.round(want));
            else scrollTo(Math.round(want), view.scroll.y);
            continue;
          }
          if (pan) {
            /* A PAN MOVES THE PAGE WITH THE HAND, so the scroll moves AGAINST the pointer: the
             * reader is dragging the sheet and not the viewport. Surface px, because the scroll is
             * in surface px and a CSS-px delta would pan at half speed on a 2x display. */
            const dx = Math.round((pan.x - at.x) * store.scale);
            const dy = Math.round((pan.y - at.y) * store.scale);
            if (scrollTo(pan.x0 + dx, pan.y0 + dy)) account.pans += 1;
            continue;
          }
          continue;
        }
        if (!(ev.mods & WPTR_DOWN)) continue;
        /* THE PRIMARY BUTTON AND NOTHING ELSE. A right press travels as an ordinary down record
         * (`src/wm/winhost.mjs` `#wirePointer`), and `src/bin/editor.mjs` carries the measurement
         * of what happens to a program that does not test for it. */
        if (!(pointerAt(ev).buttons & BTN_PRIMARY)) continue;
        const axes = axesNow();
        const hit = barAt(at, viewCss(), axes);
        if (hit) {
          if (hit.part === "thumb") {
            barDrag = {
              axis: hit.axis,
              pos0: hit.axis === "v" ? at.y : at.x,
              offset0: hit.axis === "v" ? view.scroll.y : view.scroll.x,
            };
            account.barGrabs += 1;
            continue;
          }
          /* A PRESS ON THE TRACK PAGES TOWARDS IT, through `scrollBy` and so through one clamp and
           * one idea of how far a page is -- `src/bin/editor.mjs` answers a track press the same
           * way, which is why `src/views/scrollbar.mjs` deliberately holds no `offsetAtTrack`.
           * A FULL VIEW AND NOT `SCROLL_STEP`: a track press is a reader asking to go somewhere,
           * and `scrollBy`'s page crossing is what makes the bottom of the track the next page. */
          account.trackPages += 1;
          const after = hit.pos >= axes[hit.axis].at ? 1 : -1;
          if (hit.axis === "v") scrollBy(0, after);
          else scrollBy(after, 0);
          continue;
        }
        /* A PRESS ON THE PAGE GRABS IT. There is no selection and no caret here -- the glyphs are
         * drawn from outlines and this program holds no map from a pixel back to a character -- so
         * a press on the page has nothing else to mean.
         *
         * AND ONLY ON THE PAGE. `barAt` answers null for every point that is not in a gutter, which
         * includes the STATUS BAND and the four-pixel insets, so a bare fall-through made the band
         * a grab target: a press at the band's own y followed by a drag panned the document from
         * chrome that draws no page. The view box is the one definition of where the page is and
         * `viewBoxCss` already publishes it. */
        const page = viewCss();
        if (at.x < page.x || at.x >= page.x + page.w) continue;
        if (at.y < page.y || at.y >= page.y + page.h) continue;
        pan = { x: at.x, y: at.y, x0: view.scroll.x, y0: view.scroll.y };
        continue;
      }
      if (ev.type === WEV_WHEEL) {
        const w = wheelAt(ev);
        // A wheel carries surface px for a surfaced window (constraint 248). ZOOM reads only the
        // direction, because a zoom step is a rung on `ZOOM_STEPS` and has no length; a SCROLL
        // reads the length, for the reason `scrollByPx` gives.
        if (ev.mods & WMOD_CTRL) {
          /* CTRL AND A WHEEL IS ZOOM, EVERYWHERE, and it is aimed: the point under the pointer is
           * the one the reader is enlarging, so it is passed as the anchor. `wheelAt`'s point is
           * surface px relative to the WINDOW, and the anchor `zoomTo` wants is relative to the
           * paper box, which is the one subtraction between them. */
          const paper = paperBox();
          const aim = { x: w.x - paper.x, y: w.y - paper.y };
          if (w.dy) zoomBy(w.dy > 0 ? -1 : 1, aim);
          continue;
        }
        /* SHIFT AND A WHEEL IS THE OTHER AXIS, which is the convention every toolkit has, and it
         * is what gives a trackpad with one axis a way to reach a page wider than the view. */
        if (ev.mods & WMOD_SHIFT) {
          scrollByPx(w.dy || w.dx, 0);
          continue;
        }
        if (w.dy) scrollByPx(0, w.dy);
        else if (w.dx) scrollByPx(w.dx, 0);
        continue;
      }
      if (ev.type === WEV_KEY) {
        account.keys += 1;
        const sym = keysymOf(ev);
        /* EVERY KEY BELOW ANSWERS WHETHER IT MOVED THE PICTURE, and `quiet` is what counts the ones
         * that did not. A key that moved nothing used to repaint anyway, which is the blink; a key
         * that moved nothing and repaints nothing is silent, and `quietKeys` is how a probe can
         * tell that silence from a key that was never delivered. */
        const quiet = (moved) => { if (!moved) account.quietKeys += 1; };
        if (sym === WKEY_PAGE_DOWN) { quiet(turn(1)); continue; }
        if (sym === WKEY_PAGE_UP) { quiet(turn(-1)); continue; }
        if (sym === WKEY_HOME) { quiet(refresh(() => loadPage(0))); continue; }
        if (sym === WKEY_END) {
          quiet(refresh(() => loadPage(doc.pageRefs.length - 1)));
          continue;
        }
        if (sym === WKEY_DOWN) { quiet(scrollBy(0, SCROLL_STEP)); continue; }
        if (sym === WKEY_UP) { quiet(scrollBy(0, -SCROLL_STEP)); continue; }
        if (sym === WKEY_RIGHT) { quiet(scrollBy(SCROLL_STEP, 0)); continue; }
        if (sym === WKEY_LEFT) { quiet(scrollBy(-SCROLL_STEP, 0)); continue; }
        const keyBytes = keyBytesOf(ev);
        if (keyBytes.length !== 1) continue;
        /* ESCAPE IS A BYTE AND NOT A KEYSYM. The table has no row for it -- `WKEY_*` runs
         * DELETE, INSERT, MENU and the twelve function keys and stops -- so it arrives the way
         * Enter, Tab and Backspace do, which `src/bin/editor.mjs` spells `KEY_ESCAPE = 27`.
         *
         * IT CLOSES THE PANEL AND IS OTHERWISE NOT TAKEN: a key that silently does nothing is this
         * project's named defect, and with no panel open there is nothing for Escape to mean here.
         * Falling through leaves it unhandled rather than consumed. */
        if (keyBytes[0] === 27 && view.props) {
          quiet(refresh(() => { view.props = false; }));
          continue;
        }
        const ch = String.fromCharCode(keyBytes[0]);
        /* `i` AND NOT ALT+ENTER, which is what Windows binds Properties to: a modifier chord is
         * the shell's (`src/wm/chords.mjs`) and a program that took one would be borrowing the
         * window manager's own binding, which is constraint 312's rule. Every other gesture in
         * this program is a bare key and this one matches them. */
        if (ch === "i") { quiet(refresh(() => { view.props = !view.props; })); continue; }
        if (ch === "q") { account.why = "q"; break; }
        if (ch === "n" || ch === " ") { quiet(turn(1)); continue; }
        if (ch === "p" || ch === "b") { quiet(turn(-1)); continue; }
        if (ch === "+" || ch === "=") { account.zooms += 1; quiet(zoomBy(1)); continue; }
        if (ch === "-" || ch === "_") { account.zooms += 1; quiet(zoomBy(-1)); continue; }
        if (ch === "0") { account.zooms += 1; quiet(zoomTo(0)); continue; }
        if (ch === "r") {
          /* The rotation a reader chooses, on top of the page's own. The glyphs are never rotated
           * — the display list has no transform and no path op — so a rotated page's words read
           * across the rotation, and this key is what lets a reader put them back upright. */
          quiet(refresh(() => {
            view.rotate = (view.rotate + 90) % 360;
            clampScroll();
          }));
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
