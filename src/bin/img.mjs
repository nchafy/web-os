// `img`: a window you can DROP an image into, or paste one into.
//
// The contract this program is written against is in src/bin/true.mjs.
//
//
//   img            a window that waits for a drop
//   img -p         paste from the clipboard at once, then wait
//   img -f path    show a file, which is what a double-click on a desktop icon means
//   press v            paste from the clipboard at any time
//   drop a row on it   from `files`, or from anything else that offers one of the formats below
//   --no-resurface     R34's NEGATIVE CONTROL. See `run`.
//
// WHAT IT ACCEPTS, in order of preference: a BITMAP, which needs no decoder; then PNG, JPEG, GIF
// and
// WebP, which it DECODES and draws. A PATH LIST IS NOT AN IMAGE and this program says so out loud —
// which is the whole claim. `PLAN.md` §5's negative control for M10 is "offer only the text format;
// the image paste must fail cleanly, not silently paste a path", and the thing that must not happen
// is this window rendering a filename as a picture (constraint 247).
//
// IT DECODES, AND WHERE IT DOES IS THE MEASURED PART. `bench/m23-blit/` established that a process
// CAN decode, in a stripped realm under M6's live CSS policy, with the pixels byte-exact against
// `/usr/share/logo.rgba` in both engines — but ONLY in an awaited turn, never while parked in a
// syscall and never while spinning (constraint 219's shape, for a promise). `bench/img-formats/`
// then ran the same question for every format an association names, in both engines: PNG, JPEG, GIF
// and WebP all decode and the three lossless ones come back pixel-exact. So the site is this
// program
// and not the kernel, and the shape is an `await` BETWEEN syscalls — `decodeFor` is called from the
// event loop and never from `paint`.
//
// THERE IS NO SVG HERE, and that is the measurement and not an oversight. `createImageBitmap`
// REJECTS an SVG blob in Chrome and in Firefox — a worker has no document to resolve an intrinsic
// size against — so no process can rasterize one. `FORMAT_BY_EXT` therefore has no `svg` row and a
// `.svg` is refused by name, with `/usr/share/logo.svg` shipping as that measurement's subject.
// Drawing one needs a page-side rasterizer and a route back, which is not built.
//
// HOW PIXELS REACH THE SURFACE: `DL_BLIT`, one op per strip. A decoded picture is scaled into a
// `DOBJ_BITMAP` payload inside this process and handed to the kernel a strip at a time, because one
// data object holds `DOBJ_MAX_BYTES` and a window is whatever size a reader dragged it to
// (`stripPlan` in `src/abi.mjs`). It replaced one FILL_RECT PER SOURCE PIXEL, which is why there is
// no longer a cap on how many pixels this program will draw: 1,024 fill-rects was 32x32, so every
// photograph in the system was a type icon. `www/m16.html` reads the drawn extent off the CANVAS
// now rather than counting rectangles, and `www/m10.html`'s PROOF 4 asserts that a PNG paste DRAWS.
//
// A BIGGER WINDOW IS A BIGGER PICTURE, NOT A STRETCHED ONE (R34). A surface asked for once, at
// 200x200, is CSS-interpolated into a client area of any other size. So this program answers
// `WEV_CLIENT` by re-asking for a surface at the measured
// client box and re-rendering — `drawnBox` recomputes the scale from the new extent and re-centres.
//
// WHAT IT KEEPS IS THE SOURCE BYTES AND NEVER THE DECODED BITMAP, so a resize RE-DECODES. An
// `ImageBitmap` is a handle, and this program parks in `Atomics.wait` between events: a handle held
// across a park is the shape constraint 15 forbids a process to hold, and the decode that would
// refresh it cannot settle while parked anyway. The bytes are why a resize still works after the
// source process was killed or the clipboard was replaced — the payload is kernel-owned and
// released when the fd closes (constraint 241), so re-opening the object is not a route a resize
// can rely on.

import {
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EINTR, EINVAL, EHOSTGONE,
  WEV_KEY, WEV_CLOSE, WEV_DESTROYED, WEV_RESIZE, WEV_FOCUS, WEV_POINTER, WEV_CLIENT,
  WEV_DRAG_ENTER, WEV_DRAG_LEAVE, WEV_DROP,
  DL_CLEAR, DL_FILL_RECT, DL_STROKE_RECT, DL_LINE, DL_CLIP,
  DLT_BOLD, DLT_CENTER,
  DOBJ_BITMAP, DOBJ_PNG, DOBJ_JPEG, DOBJ_GIF, DOBJ_WEBP, DOBJ_PATHS,
  DOBJ_WHERE_CLIPBOARD, DOBJ_WHERE_DROP,
  BITMAP_HEADER, decodeBitmap, encodeBitmap, encodeBlit, stripPlan,
  encodeTextRun, fmtBit, fmtsOf, fmtName, keyBytesOf,
  paletteFor, SCHEME_DEFAULT,
  SIGUSR1, SIG_HANDLE,
  IDLE_CEILING_MS,
} from "/src/abi.mjs";

const NAME = "img";

const POLL_MS = 200;
/** The watchdog, as `src/abi.mjs` declares it for every windowed program. `-c`
 *  overrides it; see `IDLE_CEILING_MS` for why a reader must never reach it. */
const CEILING_MS = IDLE_CEILING_MS;

/**
 * THE FIRST SURFACE REQUEST, in DEVICE pixels, and it is a guess that lasts one frame.
 *
 * A program has no device-pixel ratio until its first `WEV_CLIENT` (PRD §2: the only dpr channel
 * runs page -> kernel), and the client box is MEASURED page-side, so there is nothing here to
 * derive a correct first request from. Modelling one from `WIN_CAP_H`/`WIN_INSET` is what §2
 * forbids. So this asks for a square store, draws into it, and the first client event corrects
 * both the extent and the scale. What a reader sees in that gap is a stretch, which is also what
 * Windows 7 shows mid-drag — the defect R34 names is the stretch that never ends.
 */
const FIRST_SURFACE_W_DEV = 200;
const FIRST_SURFACE_H_DEV = 200;

/** The frame, the band and the stroke, in CSS pixels — a layout constant's unit (PRD §2). Every
 *  one of them is multiplied by the live surface scale on the way into a display list, whose
 *  coordinates are SURFACE pixels (constraint 223). */
const INSET_CSS = 4;
const STROKE_CSS = 2;
const BAND_H_CSS = 24;
/** The type icon's reason line. A CSS-px size because that is what a layout constant is here, and
 *  `px()` is the one thing that turns it into the SURFACE px `DL_TEXT`'s `a2` carries. */
const REASON_PX_CSS = 11;

/* THE PALETTE, BOUND AND NOT OWNED — `PALETTE` in `src/abi.mjs`, which every program and the
 * chrome read. The local names are what keep each draw site reading as prose about its own
 * surfaces. */
let pal = paletteFor(SCHEME_DEFAULT);
let PAPER, FRAME, REFUSED, HOVER;

/**
 * BIND THIS MODULE'S COLOUR NAMES TO `scheme`'S PALETTE. THE ONE PLACE THE MAPPING IS WRITTEN.
 *
 * `let` AND NOT `const`, WHICH IS WHAT MAKES A SCHEME A SETTING RATHER THAN A DEFAULT: these were
 * read once at module load, so a reader who switched got it on the next program they opened and on
 * nothing already on screen. `src/bin/editor.mjs`'s own `bindPalette` carries the full argument.
 * A declaration split from its assignment is not a second copy -- each role is written here once.
 */
function bindPalette(scheme, prefersDark = false) {
  pal = paletteFor(scheme, prefersDark);
  PAPER = pal.PAPER;
  FRAME = pal.BAND_UNKNOWN;
  /** The colour of a REFUSAL. A reader must be able to tell "nothing arrived" from "something
   *  arrived that I cannot show", and those are the two things this window can be. */
  REFUSED = pal.REFUSED_INK;
  /** And of a target that is being dragged over, which is the only feedback a drag has from inside
   *  the receiving process. */
  HOVER = pal.HOVER_INK;
}
bindPalette(SCHEME_DEFAULT);

/**
 * THE FORMATS THIS PROGRAM TAKES, IN ORDER OF PREFERENCE, and the one table that says so.
 *
 * `DOBJ_BITMAP` IS FIRST because it needs no decoder: the payload already is the pixels, so it
 * cannot fail in a way the others can. The rest are the encodings `bench/img-formats/` measured a
 * process decoding, in both engines. The order is the order `show` asks an object for its bytes in,
 * so an object offering both a bitmap and a PNG is drawn from the bitmap.
 *
 * ONE LIST, READ TWICE: `show` walks it, and `TAKES_MASK` below is what `WEV_DRAG_ENTER` asks "can
 * I take this?" with. The three spellings this replaced are how a window came to highlight for a
 * format it would then refuse.
 */
const TAKES = Object.freeze([DOBJ_BITMAP, DOBJ_PNG, DOBJ_JPEG, DOBJ_GIF, DOBJ_WEBP]);

/**
 * Every format in `TAKES`, as an offer mask, PLUS the path list — derived, never written as a
 * number.
 *
 * `DOBJ_PATHS` IS IN THE MASK AND NOT IN `TAKES`, and the split is the whole point: `TAKES` is what
 * this window can DRAW and the mask is what it can ACCEPT, which are different questions. A path is
 * accepted because `show` opens the file it names (see there); it is kept out of `TAKES` because
 * nothing decodes a path, so a `TAKES` entry would have `show` ask an object for path bytes and
 * hand them to `beginsAs`.
 */
const TAKES_MASK = TAKES.reduce((m, f) => m | fmtBit(f), 0) | fmtBit(DOBJ_PATHS);

/**
 * THE FIRST BYTES OF EACH ENCODING, so "these bytes are not a PNG" can be said BEFORE a decoder is
 * asked and a decoder's refusal can mean something narrower afterwards.
 *
 * TWO DIFFERENT FAILURES, AND A READER MUST BE ABLE TO TELL THEM APART. Bytes that do not even
 * begin as the format they claim are a REFUSAL — the pink band, "I was given something and it was
 * not an image". Bytes that begin correctly and that the platform then refuses to decode are the
 * TYPE ICON — "this really is a GIF, it arrived whole, and I could not turn it into a picture". A
 * single catch-all would collapse a truncated download and an exotic encoding into one message.
 *
 * SIGNATURES, NOT A PARSE. Each is the format's own magic number and nothing beyond it: the SIZE
 * comes from the decode, which is the one thing here qualified to say what the picture is. Sources,
 * each at the byte it names:
 *   PNG   8-byte signature, <https://www.w3.org/TR/png-3/#5PNG-file-signature>
 *   JPEG  SOI marker FF D8, ISO/IEC 10918-1 Table B.1
 *   GIF   "GIF87a" or "GIF89a", <https://www.w3.org/Graphics/GIF/spec-gif89a.txt> §17
 *   WebP  RIFF container: "RIFF" then four size bytes then "WEBP",
 *         <https://developers.google.com/speed/webp/docs/riff_container>
 */
const MAGIC = Object.freeze({
  [DOBJ_PNG]: Object.freeze([[0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]]]),
  [DOBJ_JPEG]: Object.freeze([[0, [0xff, 0xd8]]]),
  [DOBJ_GIF]: Object.freeze([[0, [0x47, 0x49, 0x46, 0x38]]]),
  [DOBJ_WEBP]: Object.freeze([[0, [0x52, 0x49, 0x46, 0x46]], [8, [0x57, 0x45, 0x42, 0x50]]]),
});

/**
 * Whether `bytes` begin as `format`. True for a format with no signature on file, because a claim
 * this table cannot check must not read as a claim it checked and refuted.
 */
export function beginsAs(format, bytes) {
  const runs = MAGIC[format];
  if (!runs) return true;
  if (!bytes) return false;
  for (const [at, want] of runs) {
    if (bytes.length < at + want.length) return false;
    for (let i = 0; i < want.length; i += 1) if (bytes[at + i] !== want[i]) return false;
  }
  return true;
}

/**
 * WHERE A PICTURE LANDS IN A SURFACE: the scale, and the centred rectangle it fills. All four
 * numbers are SURFACE pixels; `scale` is surface pixels per SOURCE pixel, and it is the one place
 * the fit rule below is written.
 *
 * THE ASPECT RATIO IS NEVER TRADED FOR THE BOX. One factor serves both axes, so a square picture in
 * a wide window is a square picture with margin either side, and the remainder stays as margin
 * rather than becoming stretch.
 *
 * EXPORTED BECAUSE THREE READERS OUTSIDE THIS PROCESS ALREADY RESTATE IT. `www/m10.html:244`,
 * `:375` and `bench/m10-data/shell.py`'s `pixel_expr` each compute `Math.floor(c.width / 16)` to
 * find the logo's corner pixel, and all three divide the WIDTH on both axes — correct only while
 * the surface is square, which is exactly what R34 stops being true. A page or a driven page can
 * import this module (the `FILES_METRICS` precedent in CLAUDE.md), so the arithmetic has one home.
 *
 * THE SIZE PAIR A HARNESS MUST DRIVE, named here because `docs/PLAN-SHELL.md` §Residual 3 records
 * that nothing named one. For a square source of side `n` the extent along the limiting axis is
 * `n * floor(min(w,h) / n)` — `min(w,h)` floored to a multiple of `n`. **So the extent changes
 * only when the limiting client dimension crosses a multiple of `n` device pixels**, and a smaller
 * resize can leave it identical. `/usr/share/logo.rgba` is 16x16 (1,032 bytes = 8 + 16*16*4), so,
 * read out of this function:
 *
 *   client 496x448 device px  ->  scale 28, extent 448x448   448 = 16 * 28, an exact boundary
 *   client 496x464 device px  ->  scale 29, extent 464x464   one step up
 *   client 496x460 device px  ->  scale 28, extent 448x448   NO CHANGE. A 12 px grow from an
 *                                                            exact boundary asserts nothing —
 *                                                            Residual 3's vacuous pass, as a
 *                                                            size pair
 *
 * A grow of `n` or more device px in the limiting axis ALWAYS crosses a multiple of `n`, so it is
 * the only step a harness can pick without knowing where in the band it started. In CSS pixels
 * that is `n / dpr`: 8 at dpr 2, 16 at dpr 1. Height limits in all three rows, so growing the
 * frame's height by 8 CSS px at dpr 2 moves the extent and growing it by 4 may not.
 *
 * **The boxes above are what the PROGRAM is told, not a frame size.** The client box is measured
 * page-side (PRD §2), so a harness MUST read the extent back — from the surface report, or by
 * calling this function with the box it read — and MUST NOT model a frame height from them.
 */
export function drawnBox(src, extent) {
  const fit = Math.min(extent.w / src.w, extent.h / src.h);
  /* UP IN WHOLE PIXELS, DOWN BY WHATEVER IT TAKES, and the two halves are not symmetric because
   * the defects they avoid are not. A fractional UPSCALE on a nearest-neighbour blit is a picture
   * with a seam in it, so growing stays integral and the remainder stays as margin. A fractional
   * DOWNSCALE is the only way a picture larger than the window is a picture at all: clamping the
   * factor to 1 centred a 4000 px photograph negatively and the canvas clipped it to its middle
   * quarter, with no message anywhere — a viewer that showed a crop and called it the image. */
  const scale = fit >= 1 ? Math.floor(fit) : fit;
  const w = Math.max(1, Math.round(src.w * scale));
  const h = Math.max(1, Math.round(src.h * scale));
  return { scale, w, h, x: Math.floor((extent.w - w) / 2), y: Math.floor((extent.h - h) / 2) };
}

/** How much of the limiting axis the type icon's sheet spans, its height against its width, and the
 *  dog-ear and tag as fractions of that width. Four ratios rather than four lengths, for the reason
 *  `iconBox` states. */
const ICON_SPAN = 0.34;
const ICON_ASPECT = 1.3;
const ICON_FOLD = 0.26;
const ICON_TAG = 0.3;
/** The gap between the sheet and the reason line, as a fraction of the sheet's HEIGHT. */
const ICON_LABEL_GAP = 0.16;

/**
 * THE TYPE ICON'S LAYOUT: a dog-eared sheet centred in `extent`, the tag inside it and the reason
 * line below. Every number is SURFACE pixels except `tagPx`, which is the surface-px font size
 * `DL_TEXT`'s `a2` takes.
 *
 * DERIVED FROM THE EXTENT, NOT FROM A CSS CONSTANT, and that is `drawnBox`'s own argument applied
 * to the other thing this window can show. R34's defect was a picture that did not grow with its
 * window; an icon pinned to a CSS size is the same defect from the other side — a 48 px stamp in a
 * 900 px window. The sheet is a FRACTION of the limiting axis, so the two states resize alike. The
 * tag's size comes from the sheet's own width for the same reason, which is why it is here and
 * `REASON_PX_CSS` is not: one is a proportion of a drawing, the other is a layout constant.
 *
 * THE BLOCK IS CENTRED, NOT THE SHEET. Centring the sheet alone and hanging the reason line off its
 * bottom puts the pair low by the gap plus a line, which reads as a mistake rather than as a
 * margin.
 */
export function iconBox(extent) {
  const w = Math.max(2, Math.round(Math.min(extent.w, extent.h) * ICON_SPAN));
  const h = Math.round(w * ICON_ASPECT);
  const gap = Math.round(h * ICON_LABEL_GAP);
  const x = Math.floor((extent.w - w) / 2);
  const y = Math.floor((extent.h - h - gap) / 2);
  return {
    x,
    y,
    w,
    h,
    fold: Math.max(1, Math.round(w * ICON_FOLD)),
    centreX: x + Math.floor(w / 2),
    tagPx: Math.max(1, Math.round(w * ICON_TAG)),
    // The tag's TOP, because `DL_TEXT`'s y is a top edge and not a baseline (src/wm/surface.mjs
    // sets `textBaseline = "top"`). Below the fold, so the two never overlap.
    tagY: y + Math.round(h * 0.5),
    labelY: y + h + gap,
  };
}

/* A PNG's IHDR SIZE PARSE USED TO BE HERE, and it went when the decode landed: the picture's extent
 * now comes from the decoder, which is the one thing qualified to say what it is, and a second
 * opinion parsed out of a header is a second opinion to disagree. `beginsAs` is what is left of it
 * —
 * the signature, which answers a question a decoder cannot. */

export async function run(env) {
  const argv = (env.argv || []).map(String);
  /* `--no-resurface` IS A NEGATIVE CONTROL AND NOTHING ELSE: it drains a `WEV_CLIENT` and ignores
   * it. R34's clause is that the drawn extent differs at two
   * client sizes, and this is the world where it does not — while R1's clause, that the canvas
   * fills its client box, still holds, because the fill is the renderer's (`src/wm/surface.mjs`).
   * Two causes, two controls, and a control satisfied by either would verify neither. A shipped
   * flag rather than a source mutation so the control is re-runnable and scored, which is
   * `scripts/serve.py --no-isolation`'s precedent.
   *
   * IT IS STRIPPED BEFORE `getopt`, which knows single letters only — a `--no-resurface` reaching
   * it is refused as an unknown `-`. `--` still ends the options. The loop is
   * `src/bin/files.mjs:215-222`'s, taken in turn from `src/bin/term.mjs`'s `--title`. */
  let frozenSurface = false;
  const rest = [];
  let endOfOptions = false;
  for (const arg of argv.slice(1)) {
    if (!endOfOptions) {
      if (arg === "--") { endOfOptions = true; rest.push(arg); continue; }
      if (arg === "--no-resurface") { frozenSurface = true; continue; }
    }
    rest.push(arg);
  }
  const { flags, bad, why: badWhy } = env.std.getopt(rest, "c:pf:");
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
  const t0 = performance.now();
  const account = {
    program: NAME, win: 0, fd: 0, enters: 0, leaves: 0, drops: 0, pastes: 0, opened: "",
    shown: [], refusals: [], why: "",
    // R34. `clients` counts the records drained, `resurfaced` the calls made: they differ by
    // the batches `lastClientEvent` collapsed, which is the only evidence this side holds that the
    // collapse happened at all. `extents` is R34's assertion as data — see `logExtent`.
    clients: 0, resurfaced: 0, repaints: 0, surfaceRefused: [],
    extents: [], extentRows: 0,
    /* THE BLITS THIS PROGRAM ISSUED. One per strip per repaint, so it is the evidence that pixels
     * left this process at all — a repaint count alone cannot tell a drawn picture from a cleared
     * surface, which is what the type-icon and refusal states also increment. */
    blits: 0,
  };

  const made = env.win.create({
    title: `${NAME} — drop an image here`, w: 260, h: 260, x: 380, y: 40,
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

  /** THE BACKING STORE THIS PROGRAM HOLDS, in SURFACE pixels, and the factor from its CSS-px
   *  layout constants. `scale` is 1 until the first `WEV_CLIENT` for the reason
   *  `FIRST_SURFACE_*_DEV` states; afterwards it is the dpr, because `std.resurface` asks for
   *  exactly the client box in device px and that is what makes one factor enough. */
  const store = { w: FIRST_SURFACE_W_DEV, h: FIRST_SURFACE_H_DEV, scale: 1 };

  /**
   * WHAT IS ON SCREEN, so a client-box change can re-render it (R34).
   *
   * Without this record a resize has nothing to draw and the old backing store is all a reader
   * gets, CSS-stretched — which is the reported bug. It holds the SOURCE BYTES and not the data
   * object's fd: the payload is kernel-owned and released when that fd closes (constraint 241), so
   * by the time a resize arrives the clipboard may hold something else and the drag's source
   * process may be dead. A copy in this process is the only thing a re-render can rest on.
   *
   * THE BYTES AND NOT THE `ImageBitmap`. A handle cannot be held across a park — it is renderer
   * memory the process table cannot see, and `bench/m23-blit/` is why every decode here closes its
   * own (`src/bin/files.mjs` carries the same rule for a thumbnail) — so a resize RE-DECODES from
   * the compressed bytes. They are at most `DOBJ_MAX_BYTES`, and a decode is sub-millisecond for
   * anything this window has been measured on.
   *
   * Every painter below assigns it, and `repaint` is its only other reader. The invariant is that
   * `view` equals the pixels — a painter that drew without assigning would re-render as whatever
   * came before.
   */
  let view = { kind: "empty", edge: FRAME };

  /** One CSS-px length in SURFACE pixels. A stroke rounded to zero draws nothing, so the frame
   *  would vanish rather than thin — hence the floor of 1 for a width. */
  const px = (css) => Math.round(css * store.scale);
  const lineW = () => Math.max(1, px(STROKE_CSS));

  const frameOp = (edge) => {
    const i = px(INSET_CSS);
    return {
      op: DL_STROKE_RECT,
      a0: i, a1: i, a2: store.w - 2 * i, a3: store.h - 2 * i, a4: edge, a5: lineW(),
    };
  };

  const paintEmpty = (edge = FRAME) => {
    view = { kind: "empty", edge };
    account.repaints += 1;
    return env.win.draw(made.fd, [{ op: DL_CLEAR, a0: PAPER }, frameOp(edge)]);
  };

  /** THE REFUSAL, AS PIXELS. A band a reader cannot mistake for a picture: the window says "I was
   *  given something and it was not an image", which is what must happen instead of a path being
   *  rendered as one. */
  const paintRefusal = () => {
    view = { kind: "refused" };
    account.repaints += 1;
    const i = px(INSET_CSS);
    const band = px(BAND_H_CSS);
    return env.win.draw(made.fd, [
      { op: DL_CLEAR, a0: PAPER },
      {
        op: DL_FILL_RECT, a0: i, a1: Math.round(store.h / 2 - band / 2),
        a2: store.w - 2 * i, a3: band, a4: REFUSED,
      },
      frameOp(REFUSED),
    ]);
  };

  const refuse = (why) => {
    account.refusals.push(why);
    paintRefusal();
    env.std.warn(env, `${NAME}: ${why}\n`);
  };

  /**
   * THE THIRD STATE, AS PIXELS: an image format arrived, its bytes are intact, and this program
   * cannot turn it into a picture. A dog-eared sheet with the format on it and the reason under it,
   * which is what Windows 7 shows for a file it has no preview for.
   *
   * IT IS NOT `paintRefusal`. The pink band means "I was given something and it was not an image",
   * and a reader who sees it for a PNG learns something false — the PNG *is* an image and it did
   * arrive whole. Two states, two pictures, because a reader must be able to tell them apart
   * without reading stdout.
   *
   * CLIPPED TO THE INSET BOX, and the clip is what bounds the text: `DLT_ELLIPSIS` is declared in
   * the ABI and `src/wm/surface.mjs` does not read it, so `maxWidth` goes nowhere and a long reason
   * paints over the frame and off the surface. A process cannot measure a string either — the
   * advance table lives in `src/kernel/advance.mjs` and a process may not import kernel code — so
   * the clip is the ONLY mechanism available here. A clip whose sides are not positive is -EINVAL
   * for the WHOLE batch (`win_draw`), which would be a window that silently stopped repainting, so
   * a window with no room for one gets the sheet and no words.
   */
  const paintTypeIcon = (tag, reason) => {
    view = { kind: "icon", tag, reason };
    account.repaints += 1;
    const i = px(INSET_CSS);
    const box = iconBox(store);
    const inner = { x: i, y: i, w: store.w - 2 * i, h: store.h - 2 * i };
    const roomForWords = inner.w > 0 && inner.h > 0;
    const ops = [{ op: DL_CLEAR, a0: PAPER }, frameOp(REFUSED)];
    if (roomForWords) {
      ops.push({ op: DL_CLIP, a0: inner.x, a1: inner.y, a2: inner.w, a3: inner.h });
    }
    ops.push({
      op: DL_STROKE_RECT, a0: box.x, a1: box.y, a2: box.w, a3: box.h, a4: REFUSED, a5: lineW(),
    });
    // THE DOG-EAR, cut back out in the paper colour and then folded: the display list has no path
    // op, so a notch is a fill of the background over the outline and a line across the gap. The
    // same trick `src/bin/files.mjs`'s row glyph uses, at a size a window chose.
    ops.push({
      op: DL_FILL_RECT, a0: box.x + box.w - box.fold, a1: box.y,
      a2: box.fold, a3: box.fold, a4: PAPER,
    });
    ops.push({
      op: DL_LINE, a0: box.x + box.w - box.fold, a1: box.y,
      a2: box.x + box.w - 1, a3: box.y + box.fold, a4: REFUSED, a5: lineW(),
    });
    if (roomForWords) {
      ops.push(...encodeTextRun(tag, {
        x: box.centreX, y: box.tagY, size: box.tagPx, rgba: REFUSED,
        flags: DLT_BOLD | DLT_CENTER,
      }));
      ops.push(...encodeTextRun(reason, {
        x: box.centreX, y: box.labelY, size: px(REASON_PX_CSS), rgba: REFUSED, flags: DLT_CENTER,
      }));
    }
    const r = env.win.draw(made.fd, ops);
    /* A REFUSED BATCH IS THIS PAINTER'S OWN DEFECT ARRIVING A SECOND WAY: the window would keep
     * the hover frame a drag left and nothing anywhere would say why, which is the state this
     * function exists to remove. `paintEmpty` and `paintRefusal` swallow the same return; a new
     * swallow is not something to add. */
    if (r < 0) {
      env.std.warn(env, `${NAME}: the ${tag} type icon was refused: ${env.std.errnoName(r)}\n`);
    }
    return r;
  };

  /**
   * R34's EVIDENCE, AS DATA. A harness reading pixels can see the extent; it cannot see whether
   * the extent it sees is the one the program meant, and `account.extents` is where the two meet.
   *
   * ONE ROW PER DISTINCT (EXTENT, STORE) PAIR. The store is part of the key and not decoration: a
   * resize that moved the backing store without moving the extent is `drawnBox`'s own warning
   * about a sub-`n` grow, and a key of the extent alone would hide it — which is the vacuous pass
   * this log exists to make visible. Consecutive duplicates are dropped because a repaint that
   * changed neither is not evidence of anything.
   *
   * THE CAP DROPS ROWS AND NEVER THE COUNT. Reports arrive per animation frame, so an uncapped log
   * grows without bound inside a five-minute ceiling; `extentRows` stays exact so a reader can see
   * that the list is a prefix.
   */
  const MAX_EXTENT_LOG = 16;
  const logExtent = (box) => {
    const row = {
      w: box.w, h: box.h, scale: box.scale, storeW: store.w, storeH: store.h,
    };
    const last = account.extents[account.extents.length - 1];
    if (last && last.w === row.w && last.h === row.h
      && last.storeW === row.storeW && last.storeH === row.storeH) return;
    account.extentRows += 1;
    if (account.extents.length < MAX_EXTENT_LOG) account.extents.push(row);
  };

  /**
   * THE ONE DATA OBJECT THIS PROGRAM BLITS THROUGH, and the buffers it fills.
   *
   * ONE OBJECT REUSED STRIP BY STRIP, which is `src/bin/pdfview.mjs`'s pool and its reason: a
   * `win_draw` batch accumulates on the canvas, so an object can be filled, blitted, and filled
   * again, and the picture is then bounded by `DOBJ_MAX_BYTES` per strip rather than by the 8 MiB
   * budget in total. One object per strip is what put a whole window-sized picture against the
   * budget and got it refused.
   *
   * `tail` IS A SECOND BUFFER FOR THE LAST STRIP, which is shorter than the rest whenever the
   * height is not a multiple of the strip height: a bitmap payload DECLARES its own height, so a
   * short strip cannot be sent in a full-height buffer without claiming rows that are not there.
   */
  const pool = { w: 0, h: 0, plan: null, fd: -1, buf: null, tail: null, why: "" };

  const dropPool = () => {
    if (pool.fd >= 0) env.fs.close(pool.fd);
    pool.fd = -1;
    pool.buf = null;
    pool.tail = null;
    pool.plan = null;
    pool.w = 0;
    pool.h = 0;
  };

  /** Build the pool for a `w` by `h` picture, or report why it cannot be built. */
  const buildPool = (w, h) => {
    if (pool.w === w && pool.h === h && pool.plan) return pool.plan.fits;
    dropPool();
    const plan = stripPlan(w, h);
    pool.plan = plan;
    pool.w = w;
    pool.h = h;
    pool.why = plan.why;
    if (!plan.fits) return false;
    const obj = env.data.create([DOBJ_BITMAP]);
    if (typeof obj === "number") {
      pool.why = `dataobj_create: ${env.std.errnoName(obj)}`;
      pool.plan = null;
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

  /**
   * DECODE `bytes` INTO AN `ImageBitmap`, or answer why not. THE ONLY `await` IN THIS PROGRAM, and
   * the whole design rests on where it is called from: the event loop, between syscalls. Never from
   * `paint`, never while parked in a syscall and never while spinning — `bench/m23-blit/` measured
   * that a decode promise settles in a process in exactly one of those three states.
   *
   * THE BYTES ARE SNIFFED AND NOT TYPED. `bench/img-formats/` tried every format both ways in both
   * engines and the stated MIME type changed no answer, so there is no format-to-MIME table here to
   * go stale — the one in the association tables is enough. `src/bin/files.mjs` decodes a thumbnail
   * through the same call for the same reason.
   */
  const decodeFor = async (format, bytes) => {
    try {
      if (format === DOBJ_BITMAP) {
        const raw = decodeBitmap(bytes);
        if (!raw) return { why: `${bytes.length} bytes are not a whole bitmap` };
        // A COPY AND NOT THE SUBARRAY: `ImageData` wants a `Uint8ClampedArray` of exactly w*h*4,
        // and a view onto a longer buffer is not one.
        const data = new ImageData(new Uint8ClampedArray(raw.pixels), raw.w, raw.h);
        return { bmp: await createImageBitmap(data) };
      }
      return { bmp: await createImageBitmap(new Blob([bytes])) };
    } catch (error) {
      return { why: `${(error && error.message) || String(error)}` };
    }
  };

  /**
   * SCALE A DECODED PICTURE INTO THE PIXELS A BLIT CARRIES. Answers the RGBA rows at `at.w` by
   * `at.h`, or `{ why }`.
   *
   * SMOOTHING IS OFF WHEN THE PICTURE IS GROWING AND ON WHEN IT IS SHRINKING, which is the one
   * decision in this function. `drawnBox` only ever grows by a whole factor, so nearest-neighbour
   * is exact there and a reader gets the source's own pixels rather than a blur of them — which is
   * also what makes `www/m10.html` able to read a known colour out of a known pixel. Shrinking
   * samples fewer pixels than the source has, so nearest-neighbour would DROP rows and columns and
   * a photograph would acquire aliasing artefacts that are not in it.
   */
  const pixelsFor = (bmp, at) => {
    try {
      const canvas = new OffscreenCanvas(at.w, at.h);
      const ctx = canvas.getContext("2d");
      if (!ctx) return { why: "OffscreenCanvas.getContext('2d') returned null" };
      ctx.imageSmoothingEnabled = at.scale < 1;
      ctx.drawImage(bmp, 0, 0, bmp.width, bmp.height, 0, 0, at.w, at.h);
      return { rows: ctx.getImageData(0, 0, at.w, at.h).data };
    } catch (error) {
      return { why: `readback: ${(error && error.message) || String(error)}` };
    }
  };

  /**
   * DRAW THE PICTURE `view` HOLDS at the size the store is NOW: decode, scale, and hand the rows
   * over one strip at a time. Answers the blit count, or a negative errno, or 0 with `pool.why`
   *set.
   *
   * RE-READING `store` ON EVERY CALL IS WHAT MAKES A RE-RENDER A RE-RENDER: the scale and the
   * centring are recomputed, never carried over from the size that was granted first (R34).
   *
   * THE CLEAR AND THE FRAME GO IN THEIR OWN BATCH, BEFORE THE STRIPS. A batch accumulates, so a
   * `DL_CLEAR` emitted with strip N would erase strips 1..N-1 and leave a reader the last band of
   * the picture — which is what a per-strip clear looks like from the outside.
   */
  const drawPicture = async () => {
    const bytes = view.bytes;
    const got = await decodeFor(view.format, bytes);
    if (!got.bmp) return { why: got.why };
    const bmp = got.bmp;
    /* THE SOURCE'S SIZE, READ BEFORE THE HANDLE IS CLOSED. A closed `ImageBitmap` reports `width`
     * and `height` as 0 — measured, as `0x0` in the report for a picture that had just been drawn
     * correctly — so a size read after the `finally` below is a size of nothing. */
    const source = { w: bmp.width, h: bmp.height };
    let rows = null;
    let at = null;
    try {
      at = drawnBox(source, store);
      const made2 = pixelsFor(bmp, at);
      if (!made2.rows) return { why: made2.why };
      rows = made2.rows;
    } finally {
      // THE HANDLE IS RELEASED AS SOON AS ITS PIXELS ARE OUT, for `view`'s own reason: a process
      // may not hold renderer memory the process table cannot see.
      if (typeof bmp.close === "function") bmp.close();
    }
    if (!buildPool(at.w, at.h)) return { why: pool.why };
    const plan = pool.plan;
    const first = env.win.draw(made.fd, [{ op: DL_CLEAR, a0: PAPER }, frameOp(FRAME)]);
    if (first < 0) return { errno: first };
    let blits = 0;
    for (let i = 0; i < plan.strips; i += 1) {
      const top = i * plan.rows;
      const stripRows = Math.min(plan.rows, at.h - top);
      const buf = stripRows === plan.rows ? pool.buf : pool.tail;
      if (!buf) continue;
      buf.set(rows.subarray(top * at.w * 4, (top + stripRows) * at.w * 4), BITMAP_HEADER);
      const set = env.data.set(pool.fd, DOBJ_BITMAP, buf);
      if (set < 0) return { why: `dataobj_set: ${env.std.errnoName(set)}` };
      const drew = env.win.draw(made.fd, [encodeBlit(pool.fd, at.x, at.y + top)]);
      if (drew < 0) return { errno: drew };
      blits += 1;
    }
    account.repaints += 1;
    account.blits += blits;
    logExtent(at);
    return { blits, at, strips: plan.strips, source };
  };

  /** RE-RENDER WHAT IS ON SCREEN at the size the store is now. Four kinds, one per painter, and
   *  the default is the empty frame rather than a silent return: a `view` this does not recognise
   *  would otherwise leave a stretched canvas, which is the bug. The icon re-renders for the same
   *  reason the picture does — `iconBox` reads the extent, so a sheet left at the old size is the
   *  CSS stretch R34 removed, arriving through the one state R34 never had.
   *
   * A RE-RENDER THAT FAILS FALLS BACK TO THE TYPE ICON AND SAYS WHY. The bytes decoded once, so a
   * second refusal is a resource failure — an object the budget would not grant, a readback the
   * renderer refused — and leaving the previous pixels on a resized store is the stretch R34 is
   * about. */
  const repaint = async () => {
    if (view.kind === "picture") {
      const drew = await drawPicture();
      if (drew.blits) return drew.blits;
      const why = drew.why || env.std.errnoName(drew.errno);
      env.std.warn(env, `${NAME}: the picture could not be redrawn: ${why}\n`);
      account.refusals.push(`repaint: ${why}`);
      return paintTypeIcon(fmtName(view.format).toUpperCase(), "could not be redrawn");
    }
    if (view.kind === "refused") return paintRefusal();
    if (view.kind === "icon") return paintTypeIcon(view.tag, view.reason);
    return paintEmpty(view.edge);
  };

  paintEmpty();

  /**
   * Show one object, by asking for the formats this program can use — IN ORDER OF PREFERENCE, and
   * refusing by name when none of them is there.
   */
  /**
   * DRAW `bytes` AS `format` AND ACCOUNT WHAT HAPPENED, with NO DATA OBJECT ANYWHERE IN IT.
   *
   * SPLIT OUT OF `show` BECAUSE A FILE'S BYTES ARE ALREADY IN THIS PROCESS. `openFile` used to
   * write them into an object and read them straight back so that this code had an fd to call
   * `dataobj_get` on, and a data object holds at most `DOBJ_MAX_BYTES` — so a reader's 1,435,534
   * byte screenshot was refused `dataobj_set: EFBIG` by the viewer's own round trip, with the file
   * read whole and the decoder never asked (`bench/img-formats/bigfile.py`; 630,922 B draws,
   * 1,049,187 B does not). The object is inherent to a clipboard or a drop, where the bytes belong
   * to another process, and to nothing else.
   *
   * `row` is the caller's, already carrying `source` and `offered`, because what an object OFFERED
   * is the caller's fact and a file offers only what its extension names.
   */
  const showBytes = async (format, got, source, row) => {
    /* EVERY PATH BELOW FALLS THROUGH TO THE ONE `account.shown.push(row)`, and the two that
     * returned early did not — a critic found it. A payload offered but never written (-ENOENT),
     * or one whose header lies about its size, refused correctly and then left NO ROW: the page
     * and the check both read `shown[0]`, so that failure arrived as a missing row or as the
     * PREVIOUS paste's row, with the evidence pointing at the wrong object. A refusal is a
     * result and has to be reported as one. */
    if (!beginsAs(format, got)) {
      /* BYTES THAT DO NOT EVEN BEGIN AS WHAT THEY CLAIM. Refused and not handed to a decoder: a
       * decoder's own rejection cannot tell "this is not a PNG" from "this PNG is one I cannot
       * read", and a reader needs the first said plainly. These bytes came from another process.
      */
      refuse(`${source}: ${got.length} bytes are not a ${fmtName(format)}`);
      row.refused = "malformed";
      row[fmtName(format)] = { bytes: got.length, malformed: true };
    } else {
      /* THE BITMAP'S OWN HEADER IS STILL READ, and it is the one format whose size is known
       * before a decode. `row.bitmap` is what `www/m10.html`'s paste and drop proofs assert the
       * arriving payload by, so it reports what ARRIVED rather than what was drawn. */
      if (format === DOBJ_BITMAP) {
        const raw = decodeBitmap(got);
        if (!raw) {
          refuse(`${source}: ${got.length} bytes are not a whole bitmap`);
          row.refused = "malformed";
          account.shown.push(row);
          return row;
        }
        row.bitmap = { w: raw.w, h: raw.h, bytes: got.length };
      }
      view = { kind: "picture", format, bytes: got };
      const drew = await drawPicture();
      if (drew.blits) {
        row.drawn = true;
        row.blits = drew.blits;
        row.strips = drew.strips;
        // THE EXTENT AT THE MOMENT IT WAS DRAWN, in SURFACE px. A resize re-renders and moves it,
        // which `account.extents` records; this is the first entry's origin and the figure a
        // one-shot `-f`/`-p` run reports without ever receiving a client event.
        row.box = drew.at;
        row.image = {
          format: fmtName(format),
          w: drew.source.w,
          h: drew.source.h,
          bytes: got.length,
        };
      } else if (drew.errno !== undefined) {
        /* THE DRAW WAS REFUSED BY THE KERNEL. Not a decode failure and not a bad payload, so it
         * is the pink band and not the type icon: nothing is known to be wrong with the image. */
        view = { kind: "refused" };
        refuse(`${source}: win_draw: ${env.std.errnoName(drew.errno)}`);
        row.refused = env.std.errnoName(drew.errno);
      } else {
        /* THE BYTES ARE THAT FORMAT AND THIS PLATFORM WILL NOT DECODE THEM — the third state, and
         * the one the type icon exists for. A reader who met the pink band here would learn
         * something false: the image arrived whole and only the decode failed.
         * `bench/img-formats/`
         * is what makes this reachable rather than theoretical, SVG being the case it found.
         *
         * PRINTABLE ASCII AND NO EM DASH, which is the one typographic rule a display-list string
         * has here: `advanceWidth` prices ADV_CP_MIN..ADV_CP_MAX and answers null for anything
         * outside it, so a run carrying one cannot be measured by the layer that will eventually
         * implement `DLT_ELLIPSIS`. */
        const tag = fmtName(format).toUpperCase();
        const reason = `${got.length} bytes - ${drew.why}`;
        row.icon = { tag, reason };
        row.refused = "no-decoder";
        view = { kind: "icon", tag, reason };
        account.refusals.push(`${source}: ${tag} ${reason}`);
        paintTypeIcon(tag, reason);
        env.std.warn(env, `${NAME}: ${source}: ${tag} ${got.length} bytes arrived intact and `
          + `this platform refused to decode them: ${drew.why}\n`);
      }
    }
    account.shown.push(row);
    return row;
  };

  /**
   * SHOW WHAT A DATA OBJECT CARRIES: a paste, or a drop from another process.
   *
   * The object's own half of the work — which format it carries and reading those bytes out of it —
   * and then `showBytes` for the picture. Everything here needs the fd; nothing below it does.
   */
  const show = async (objFd, offer, source) => {
    const offered = fmtsOf(offer);
    const row = { source, offered: offered.map(fmtName) };
    /* THE FIRST FORMAT IN `TAKES` THE OBJECT ACTUALLY CARRIES, and the loop stops there. Asking for
     * every format an object offers would pull a second copy of the same picture through the byte
     * region for nothing: the formats are alternatives, not layers. */
    const format = TAKES.find((f) => (offer & fmtBit(f)) !== 0) || 0;
    if (format === 0 && (offer & fmtBit(DOBJ_PATHS)) !== 0) {
      /*
       * A PATH LIST IS NOT AN IMAGE, AND IT MAY NAME ONE. Dragging a file in from the reader's own
       * computer arrives as `DOBJ_PATHS` and nothing else — `HostFiles.deliver` stages the bytes on
       * `/tmp` and `DataMgr.hostDrop` offers the staged PATHS (`src/kernel/hostfiles.mjs`) — so a
       * viewer that only took image formats refused every screenshot a reader ever dragged at it,
       * at any size, with `no image here — it offers paths (ENOTSUP)`. Measured in
       * `bench/img-formats/bigfile.py`, which is where the reader's report was reproduced.
       *
       * THIS IS NOT CONSTRAINT 247 BEING GIVEN BACK. That constraint forbids a window RENDERING a
       * filename as a picture, which is still what a `DOBJ_TEXT`-only drop gets: refused by name,
       * with the formats it offered. Opening the file a path names is resolution, not rendering —
       * it is what `files` does with the same object and what every image viewer does with a drag.
       *
       * EXACTLY ONE PATH, because a window shows one picture. A multi-file drop is refused by name
       * rather than silently showing the first: a reader who dragged four files and was shown one
       * has been told nothing about the other three.
       *
       * AND THE PATH MUST NAME A FORMAT THIS PROGRAM DRAWS, or this branch is not taken at all and
       * the headline refusal below answers instead. Without that test the branch resolved ANY path
       * the association had a rule for: `xclip` copies `/usr/share/readme.txt` offering text AND
       * paths, so a paste opened the text file, handed 1,168 bytes of prose to `createImageBitmap`
       * and drew a TEXT icon reading "The source image could not be decoded". Nothing threw, and
       * the refusal a reader got named the FILE rather than the object's own offer. `m10`'s
       * `the image view refused it as ENOTSUP` is the clause that caught it.
       */
      const list = env.data.get(objFd, DOBJ_PATHS);
      if (typeof list === "number") {
        refuse(`${source}: the path list could not be read: ${env.std.errnoName(list)}`);
        row.refused = env.std.errnoName(list);
        account.shown.push(row);
        return row;
      }
      // `DOBJ_PATHS` IS NUL-SEPARATED WITH NO TRAILING NUL (`src/abi.mjs`), which is the one place
      // that grammar is stated; `files.mjs` splits the same way.
      const paths = new TextDecoder().decode(list).split("\0").filter((s) => s !== "");
      if (paths.length !== 1) {
        refuse(`${source}: ${paths.length} paths — a window shows one picture`);
        row.refused = "not-one-path";
        row.paths = paths.length;
        account.shown.push(row);
        return row;
      }
      row.path = paths[0];
      const named = env.std.formatForPath(paths[0]) || 0;
      row.pathFormat = named === 0 ? "none" : fmtName(named);
      if (TAKES.includes(named)) {
        account.shown.push(row);
        /* THE FILE'S OWN ROW IS THE ONE THAT CARRIES THE PICTURE, and this row stays as the record
         * of what the DROP offered. Two rows for one gesture, because they are two facts and a
         * reader of the account needs both: a drop of a `.svg` offered a path and then could not
         * be decoded. */
        return openFile(paths[0]);
      }
      /* FALLS THROUGH, carrying the path and the format its name claims, so the refusal below is
       * about the OBJECT and this row still says which file was declined and why. */
    }
    if (format === 0) {
      /* THE HEADLINE REFUSAL. The object may well carry a path or a line of text — it is just not
       * an image, and this program will not render one as the other. `-ENOTSUP` is the kernel's own
       * answer for a format an object never offered, and it is asked for ON PURPOSE here so the
       * errno in the report is the kernel's and not this program's opinion. */
      const asked = env.data.get(objFd, DOBJ_BITMAP);
      row.refused = typeof asked === "number" ? env.std.errnoName(asked) : "none";
      refuse(`${source}: no image here — it offers ${row.offered.join(", ") || "nothing"} `
        + `(${row.refused})`);
      account.shown.push(row);
      return row;
    }
    const got = env.data.get(objFd, format);
    if (typeof got === "number") {
      refuse(`${source}: the ${fmtName(format)} could not be read: ${env.std.errnoName(got)}`);
      row.refused = env.std.errnoName(got);
      account.shown.push(row);
      return row;
    }
    return showBytes(format, got, source, row);
  };

  /** Paste: open the clipboard and show it. -ENOENT for an empty clipboard, reported rather than
   *  drawn as an empty picture. */
  const paste = async () => {
    const opened = env.data.open(DOBJ_WHERE_CLIPBOARD);
    if (typeof opened === "number") {
      refuse(`paste: the clipboard is ${env.std.errnoName(opened)}`);
      return opened;
    }
    account.pastes += 1;
    try {
      return await show(opened.fd, opened.offer, "clipboard");
    } finally {
      env.fs.close(opened.fd);
    }
  };

  /**
   * OPEN A FILE, WHICH IS WHAT A DOUBLE-CLICK ON AN ICON MEANS.
   *
   * NO DATA OBJECT. The bytes are read into this process and handed to `showBytes`, so the only
   * ceiling a file meets is the one the decoder and the surface impose. The first form of this
   * created an object, wrote the bytes into it and read them straight back out so that `show` had
   * an fd — which made `DOBJ_MAX_BYTES` a ceiling on FILE SIZE that nothing stated and no reader
   * could guess: a 1,435,534 byte screenshot answered `dataobj_set: EFBIG` with the file read
   * whole and `createImageBitmap` never called. `bench/img-formats/bigfile.py` is that measurement
   * and its `--prove-failure` is the gate on it.
   *
   * IT RETURNS A ROW AND NEVER AN ERRNO, which is `show`'s contract and now has to be this
   * function's too: a drop that names a path is answered by calling this, and `WEV_DROP`'s handler
   * writes the drop point onto what came back. An errno there is a number, so `row.at = …` threw
   * `Cannot create property 'at' on number '-22'`, faulting the process and taking the window with
   * it — a refusal arriving as a HANG. Found by `--control object-round-trip`, which is a world
   * where a file refuses and so the only world that reached the line.
   */
  const openFile = async (path) => {
    /* `offered` IS THE ONE FORMAT THE ASSOCIATION NAMES, filled in once `formatForPath` has an
     * answer. A file offers nothing in the data-object sense, so a reader of the account has only
     * this to tell `img -f a.png` from `img -f a.webp`, and a refused extension offers nothing at
     * all — which is a true row and not a missing one. */
    const row = { source: `file ${path}`, path, offered: [] };
    const format = env.std.formatForPath(path);
    if (!format) {
      refuse(`${path}: no format rule covers this extension`);
      row.refused = "no-format-rule";
      account.shown.push(row);
      return row;
    }
    /* A FORMAT RULE IS NOT AN IMAGE FORMAT. `formatForPath` answers for `.txt` too, so the test is
     * against `TAKES` and never against "is there a rule": otherwise prose is handed to
     * `createImageBitmap`, which declines it, and the reader is shown a decode failure where the
     * true answer is that this program does not draw text. */
    if (!TAKES.includes(format)) {
      refuse(`${path}: ${fmtName(format)} is not an image this program draws`);
      row.offered = [fmtName(format)];
      row.refused = "not-an-image-format";
      account.shown.push(row);
      return row;
    }
    const body = env.std.readFileBytes(env, path);
    if (typeof body === "number") {
      refuse(`${path}: ${env.std.errnoName(body)}`);
      row.refused = env.std.errnoName(body);
      account.shown.push(row);
      return row;
    }
    account.opened = path;
    row.offered = [fmtName(format)];
    return showBytes(format, body, `file ${path}`, row);
  };

  env.std.say(env, `${NAME}: win ${made.win} on fd ${made.fd}, surface ${store.w}x${store.h} `
    + "device px, resized to the client box when the page reports it\n");
  env.std.say(env, "drop a file on this window, or press v to paste. q quits.\n");
  if (flags.p === true) await paste();
  if (typeof flags.f === "string") {
    env.win.setTitle(made.fd, `${NAME} — ${flags.f}`);
    await openFile(flags.f);
  }

  /* ---- THE COLOUR SCHEME THIS PROCESS DRAWS IN ------------------------------------------------
   * `src/bin/editor.mjs` carries the argument for the path being resolved once and the value
   * re-read, and for `prefersDark` being false in a process realm. */
  const schemePath = env.std.schemePathFor(env.std.sessionDir(env).dir);
  let scheme = SCHEME_DEFAULT;

  /** Re-read the setting and rebind. Answers whether the scheme actually CHANGED. */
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
    /* NOT WRAPPED IN `unInterrupted`: the retry issues the real call and the signal bit is
     * already spent, so the loop never learns one arrived (`src/bin/editor.mjs`). */
    const r = env.tty.poll([{ fd: made.fd, events: POLLIN }], POLL_MS);
    if (typeof r === "number") {
      if (r === -EINTR) {
        if (applyScheme()) await repaint();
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
      if (evs === -EHOSTGONE) { account.why = "the window was destroyed"; break; }
      if (evs !== -EINTR) { account.why = `read: ${env.std.errnoName(evs)}`; break; }
      continue;
    }
    /* THE LAST CLIENT RECORD IN THE BATCH, and the only one worth acting on. `win_surface`
     * destroys and rebuilds a canvas page-side, so re-surfacing per record pays a rebuild for every
     * intermediate size of a drag and throws all but the last away. The kernel already replaces a
     * TAIL client record, so a batch carries more than one only when something arrived between two
     * reports. */
    const client = env.std.lastClientEvent(evs);
    for (const ev of evs) {
      /* `WEV_RESIZE` STILL GOES NOWHERE, and that is not an omission: it carries CELLS of a font a
       * canvas program never renders, and it is suppressed for a resize that changed no cell count
       * (`src/kernel/wins.mjs`) — a resize that changed every pixel here. The client box arrives
       * as `WEV_CLIENT` below and the two must not be conflated. A pointer is discarded
       * because this window has no gesture of its own, so it needs no `std.cssPointAt`. */
      if (ev.type === WEV_RESIZE || ev.type === WEV_FOCUS || ev.type === WEV_POINTER) continue;
      if (ev.type === WEV_CLIENT) {
        account.clients += 1;
        if (frozenSurface || ev !== client) continue;
        const got = env.std.resurface(env, made.fd, ev);
        if (!got.ok) {
          /* THE PREVIOUS SURFACE SURVIVES A REFUSAL, so the store and the scale above are still
           * the truth and MUST be kept — and the picture is not repainted, because a refused
           * resize says nothing about the image. Reported and never retried: `-ENOMEM` is the
           * surface budget and `-EINVAL` a box no window may have, and both are permanent. */
          const name = env.std.errnoName(got.errno);
          account.surfaceRefused.push(`${got.w}x${got.h}: ${name}`);
          env.std.warn(env, `${NAME}: win_surface ${got.w}x${got.h}: ${name}\n`);
          continue;
        }
        account.resurfaced += 1;
        store.w = got.w;
        store.h = got.h;
        store.scale = got.dpr;
        account.surface = { w: got.w, h: got.h, dpr: got.dpr, wCss: got.wCss, hCss: got.hCss };
        /* R34. THE RE-RENDER IS THE REQUIREMENT, not the re-surface. A new backing store that
         * nothing drew into is a blank window; one drawn at the old scale is the stretched png the
         * reader reported, arriving a second way.
         *
         * AWAITED HERE, INSIDE THE EVENT LOOP, which is the one place a decode may happen. The
         * batch being drained is already in hand, so the awaits cost this loop no events. */
        // eslint-disable-next-line no-await-in-loop -- see above: the await IS the decode site
        await repaint();
        continue;
      }
      if (ev.type === WEV_DRAG_ENTER) {
        /* THE OFFER ARRIVES WITH THE ENTER, so a target can decide whether it can accept BEFORE
         * the drop and before any bytes exist — which is what a format tag is for. This window
         * shows the user the difference: an amber frame for something it can take, a pink one for
         * something it cannot. */
        account.enters += 1;
        const can = (ev.c & TAKES_MASK) !== 0;
        account.lastOffer = { offer: ev.c, formats: fmtsOf(ev.c).map(fmtName), accepts: can };
        paintEmpty(can ? HOVER : REFUSED);
        continue;
      }
      if (ev.type === WEV_DRAG_LEAVE) {
        account.leaves += 1;
        paintEmpty();
        continue;
      }
      if (ev.type === WEV_DROP) {
        account.drops += 1;
        const opened = env.data.open(DOBJ_WHERE_DROP, made.fd);
        if (typeof opened === "number") {
          refuse(`drop: nothing to collect: ${env.std.errnoName(opened)}`);
          continue;
        }
        try {
          const row = await show(opened.fd, opened.offer, "drop");
          row.at = { x: ev.a, y: ev.b };
        } finally {
          // THE FD IS THE REFERENCE. Closing it releases the payload, which is what gives the
          // budget back (constraint 241).
          env.fs.close(opened.fd);
        }
        continue;
      }
      if (ev.type === WEV_KEY) {
        const bytes = keyBytesOf(ev);
        if (bytes.length !== 1) continue;
        const ch = String.fromCharCode(bytes[0]);
        if (ch === "q") { account.why = "q"; break; }
        if (ch === "v") await paste();
        continue;
      }
      if (ev.type === WEV_CLOSE) { account.why = "the window asked to close"; break; }
      if (ev.type === WEV_DESTROYED) { account.why = "the window was destroyed"; break; }
    }
    if (account.why) break;
  }

  /* THE OBJECT GOES BEFORE THE WINDOW. It is refcounted and this process is its only holder, so
   * closing the fd is what returns the payload to the kernel's data budget (constraint 241); a
   * viewer that leaked one per run would spend the budget on pictures nobody is looking at. */
  dropPool();
  const destroyed = env.win.destroy(made.fd);
  account.destroyed = Array.isArray(destroyed) ? destroyed : [];
  account.ms = performance.now() - t0;
  env.std.say(env, `${NAME}: ${account.why}. ${account.drops} drop(s), ${account.pastes} `
    + `paste(s), ${account.refusals.length} refusal(s), ${account.blits} blit(s), `
    + `${account.resurfaced} re-surface(s) of ${account.clients} client event(s), `
    + `${account.extentRows} extent row(s)\n`);
  return { exit: 0, ...account };
}
