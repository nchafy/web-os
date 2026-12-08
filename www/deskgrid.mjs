// READING AND AIMING AT A `files` ICON GRID THAT IS DRAWN ON A SURFACE — the page-side half, once.
//
// WHY IT EXISTS. Since M25 the desktop's icons are a `files --desktop` process drawing on a
// kernel-owned canvas (`docs/DECISIONS.md` D43), so "which icons are on the desktop", "where is the
// one called Computer" and "which cell did that drop land on" have no DOM answer at all. They used
// to be `querySelectorAll('.desk-icon')` against the page-side `IconView`. A page or a bench driver
// that grew its own answer would be restating the program's geometry, which is the defect this
// milestone is about — so there is one module and every reader imports it.
//
// EVERY NUMBER COMES OUT OF `FILES_METRICS` OR OFF THE CANVAS. Nothing here restates a pitch, a
// `VIEW_TOP` or a cell height: `cellBox`, `lanesIn`, `gridOf`, `cellOfSlot` and `cellKey` are the
// program's own exported functions, and the scale and the client box are MEASURED off the surface,
// which is what `FILES_METRICS`' own docstring prescribes for a driver. A restated extent is right
// at dpr 1 and wrong by the ratio everywhere else, with every expectation green (constraint 319).
//
// IT READS WHAT WAS DRAWN AND NOT WHAT WAS SENT, AND THAT IS A CHOICE WITH A REASON.
// `src/wm/surface.mjs` records the text runs and the clip of its LAST BATCH as it replays them
// (`Surface.runs`, `Surface.clip`), so this module reads the ONE renderer's own account of what
// landed on the canvas. `www/m25.html` reads the KERNEL'S posted batches instead, and that is a
// different question rather than a second copy of this one: that page asserts what the program
// SENT, and these clauses assert what a reader can SEE. The renderer is the only thing between the
// two, so they cannot drift without it being the cause — which is `Surface.blits` against
// `blitsUnbacked`, the same division one layer along.
//
// THERE IS NO SYSCALL AND NO CAPABILITY HERE. A `Surface` is a canvas the page built and
// `FILES_METRICS` is pure arithmetic; this module adds nothing to what a page already holds.

import { FILES_METRICS } from "/src/bin/files.mjs";
import { DLT_RIGHT, DLT_MONO } from "/src/abi.mjs";

/** Surface pixels per CSS pixel, MEASURED off the canvas rather than read off `devicePixelRatio`:
 *  a window's backing store is the kernel's accounting and the ratio is only how it got there. */
export function scaleOf(entry) {
  const s = entry.surface.report();
  const css = entry.surface.extent().cssW;
  return css > 0 ? s.w / css : 1;
}

/**
 * THE CLIENT WIDTH THE PROGRAM IS LAYING OUT IN, CSS px, out of its OWN `DL_CLIP`.
 *
 * `viewBox` spans the whole client width, so the clip the program opened carries that width in
 * surface px and dividing by the measured scale returns the program's own number. The canvas's CSS
 * width is the fallback for a batch that set no clip, which is a program drawing no viewport.
 */
export function clientWidthOf(entry) {
  const clip = entry.surface.report().clip;
  return clip ? clip.w / scaleOf(entry) : entry.surface.extent().cssW;
}

/**
 * THE ITEM LABELS AS THE PROGRAM DREW THEM: `Map<name, {x, y}>` in CSS px, the label run's point.
 *
 * STRUCTURAL AND NOT POSITIONAL, which is M19's, M20's and M21's filter and is reused verbatim:
 * inside the clip, not right-aligned and not monospaced names the item labels exactly. In a grid
 * mode that is the NAME run alone — `cellItem` draws the second line (`kind · size`) with
 * `DLT_MONO`, so the exclusion that keeps an open rename field out of M20's reading keeps the type
 * line out of this one.
 *
 * A NAME THAT APPEARS TWICE IS DROPPED rather than resolved, because a label that is both an item
 * and something else is a reading nothing downstream can trust.
 *
 * THE CLIP IS REQUIRED. A batch with none has drawn no viewport, so there is nothing here that is
 * an item and the answer is empty rather than every run on the surface.
 */
export function labelPoints(entry) {
  const seen = new Map();
  if (!entry || !entry.surface) return seen;
  const report = entry.surface.report();
  if (!report.clip) return seen;
  const s = scaleOf(entry);
  const top = report.clip.y;
  for (const run of report.runs) {
    if (typeof run.text !== "string" || !run.text) continue;
    if (run.y < top) continue;
    if ((run.flags & DLT_RIGHT) !== 0 || (run.flags & DLT_MONO) !== 0) continue;
    if (seen.has(run.text)) { seen.set(run.text, null); continue; }
    seen.set(run.text, { x: run.x / s, y: run.y / s });
  }
  for (const [name, point] of [...seen]) if (!point) seen.delete(name);
  return seen;
}

/**
 * THE ONE CORRECTION THIS MODULE APPLIES, and it is a SUPPRESSED CHROME rather than a geometry of
 * its own.
 *
 * `FILES_METRICS` IS FROZEN AT MODULE LOAD AND CARRIES THE FOLDER'S NUMBERS. `useDesktopChrome`
 * says so in as many words: a `--desktop` process reassigns its own module-level `VIEW_TOP`,
 * `HEAD_H` and `FOOT_H` to zero (constraint 323 forbids threading them through 41 call sites), and
 * the EXPORTED fields cannot follow — so `itemBox`, `cellBox` and `lanesIn` imported into a page
 * answer for a window with an address strip, a header and a footer.
 *
 * WHAT THAT COSTS IF IT IS IGNORED WAS MEASURED, and it is a false green rather than a visible
 * error. The folder's `VIEW_TOP` is 50, so every cell box came out 50 CSS px LOW — and because a
 * grid label sits `icon + 2` = 50 px down its cell, every LABEL still landed in the
 * correctly-numbered box and `cellOfItem` answered right by arithmetic coincidence. What did not
 * survive was any clause comparing a FULL cell rectangle: the selection fill the program drew at
 * `{x:12, y:184}` surface px was looked for at `{x:12, y:112}`, so a selected icon read as no
 * selection at all, in every world, with nothing refused anywhere.
 *
 * `chromeFor(true)` IS THE PROGRAM'S OWN ANSWER for a desktop and the fields are assigned FROM it,
 * so the two are one definition. The correction is a DELTA against the frozen fields — nothing here
 * restates a band's height, and a folder window (delta 0) is untouched by the same code.
 */
const DESK_CHROME = FILES_METRICS.chromeFor(true);
const TOP_DELTA = DESK_CHROME.VIEW_TOP - FILES_METRICS.VIEW_TOP;
const BANDS = (FILES_METRICS.VIEW_TOP + FILES_METRICS.FOOT_H)
  - (DESK_CHROME.VIEW_TOP + DESK_CHROME.FOOT_H);

/**
 * THE LIVE GRID, AS THE PROGRAM'S OWN FUNCTIONS ANSWER IT: `{view, wCss, hCss, n, lanes, runs}`.
 *
 * `wCss` COMES OUT OF THE CLIP AND `hCss` OFF THE CANVAS, so both are the numbers the program is
 * laying out in rather than the frame's box less an inset a page worked out. `n` is the item count,
 * which is one of the two things that bound the runs: `gridOf` takes the larger of the LISTING's run
 * count and — for a view that `fills` its window, which the desktop's does — the runs that FIT. So
 * the grid is the whole wallpaper rather than the one column four icons need, and no cell is
 * off screen. `n` is still passed because it is the arm that wins once a desktop holds more icons
 * than fit, and `lanes * runs >= n` is what the arrangement rests on.
 *
 * `hCss + BANDS` IS THE SAME CORRECTION AT THE OTHER END. `viewBox` takes the bands OFF the client
 * height before `lanesIn` divides by the pitch, and a desktop has no bands to take off — so the
 * height handed in is raised by exactly what the frozen arithmetic is about to subtract, and the
 * two cancel. Adding the bands rather than dividing again is what keeps the pitch in one place.
 */
export function gridOf(entry, view, n) {
  const wCss = clientWidthOf(entry);
  const hCss = entry.surface.extent().cssH;
  const h = hCss + BANDS;
  return {
    view,
    wCss,
    hCss,
    h,
    n,
    lanes: FILES_METRICS.lanesIn(view, wCss, h),
    runs: FILES_METRICS.gridOf(view, n, wCss, h).runs,
  };
}

/** Every cell of a grid, in slot order. */
export function allCells(geom) {
  const cells = [];
  for (let slot = 0; slot < geom.lanes * geom.runs; slot += 1) {
    cells.push(FILES_METRICS.cellOfSlot(slot, geom.lanes));
  }
  return cells;
}

/** One cell's rectangle, CSS px, through the program's own `cellBox`. SCROLL IS ZERO, AND THAT IS
 *  AN ASSUMPTION WITH A CONDITION: the desktop's grid runs to whichever is larger of the cells that
 *  FIT and the cells the LISTING needs (`gridOf`), so every cell is on screen for as long as the
 *  icons fit on screen — and a desktop holding more than that has cells a scroll would be needed to
 *  reach. A caller whose grid DOES scroll must pass its own offset rather than have one assumed. */
export function boxOf(geom, cell, scroll = 0) {
  const b = FILES_METRICS.cellBox(geom.view, cell, scroll, geom.wCss, geom.h);
  // THE ONE PLACE THE CORRECTION IS APPLIED, so every reader of a cell's rectangle gets it and
  // none of them knows a chrome exists. See `TOP_DELTA`.
  return { ...b, y: b.y + TOP_DELTA };
}

/**
 * WHICH CELL A CSS-PX POINT IS INSIDE, by SCANNING the published boxes — or `null`.
 *
 * A SCAN AND NOT AN ARITHMETIC, and the reason is a measurement rather than caution.
 * `FILES_METRICS.cellAtPoint` ROUNDS — it is a drop QUANTIZER and owes an answer for every pixel —
 * and a grid label sits `view.icon + 2` CSS px down a `cellHOf(view)`-tall cell, which is more than
 * half way, so quantizing a label's point lands in the cell BELOW the one the label is in. The
 * quantizer is right about what it is for and wrong for this question (constraint 320). The boxes do
 * not overlap, so at most one contains a point.
 */
export function cellContaining(geom, point, scroll = 0) {
  if (!point) return null;
  for (const cell of allCells(geom)) {
    const b = boxOf(geom, cell, scroll);
    if (point.x >= b.x && point.x < b.x + b.w
      && point.y >= b.y && point.y < b.y + b.h) return cell;
  }
  return null;
}

/** Where the program drew the item named `name`, as a CELL of the live grid, or `null`. */
export const cellOfItem = (entry, geom, name) =>
  cellContaining(geom, labelPoints(entry).get(name));

/**
 * THE CELL A DROP ASKED FOR — the program's own QUANTIZER, through this module's one correction.
 *
 * IT IS NOT `cellContaining` AND MUST NOT BE CONFUSED WITH IT (constraint 320). This ROUNDS and
 * CLAMPS and owes an answer for every pixel a release can land on; `cellContaining` is a hit test
 * that refuses the gutter. A caller asserting where a DROP landed asks this one.
 *
 * `geom.h` AND A `y` WITH THE CORRECTION TAKEN OFF, which is the whole reason this wrapper exists
 * rather than callers reaching for `FILES_METRICS.cellAtPoint` themselves. A page that passed
 * `geom.hCss` and a raw desktop `y` computes in the FOLDER's space: `lanes` comes out
 * `(70 / pitch)` too many — 7 page-side against 6 program-side at `hCss = 620` — and when the
 * asked-for lane is the last one the clamp pulls it a lane short, so the clause goes RED over a
 * correct program. `boxOf` ADDS `TOP_DELTA` on the way out, so the inverse takes it off on the way
 * in.
 */
export const cellAtPoint = (geom, xCss, yCss, scroll = 0) =>
  FILES_METRICS.cellAtPoint(geom.view, xCss, yCss - TOP_DELTA, scroll,
    geom.wCss, geom.h, geom.n);

/** THE NEAREST FREE CELL to the one a drop asked for — the program's own rule, over the grid this
 *  module measured. `taken` is a set of `cellKey`s. No geometry of its own, so no correction: it is
 *  here so a caller has one place to ask and cannot pair a corrected quantizer with a grid of its
 *  own. */
export const nearestFreeCell = (geom, want, taken) =>
  FILES_METRICS.nearestFreeCell(want, taken, { lanes: geom.lanes, runs: geom.runs });

/** Two cells are the same square. `cellKey` is the program's own identity for one, so a loose entry
 *  — which carries `x`/`y` and no `lane`/`run` — compares equal to no cell at all. */
export const sameCell = (a, b) =>
  Boolean(a) && Boolean(b) && FILES_METRICS.cellKey(a) === FILES_METRICS.cellKey(b);

/** The item names in LAYOUT ORDER, which is what a reader needs to look a name up by position.
 *  Sorted by the DRAWN cell in the flow's own reading order — run first, then lane — so it is the
 *  order the program laid out and never one a page decided. */
export function namesOf(entry, geom) {
  return [...labelPoints(entry)]
    .map(([name, p]) => ({ name, cell: cellContaining(geom, p) }))
    .filter((r) => r.cell)
    .sort((a, b) => (a.cell.run - b.cell.run) || (a.cell.lane - b.cell.lane))
    .map((r) => r.name);
}

/* ---- aiming real input ---------------------------------------------------------------------- */

/**
 * THE VIEWPORT BOUND, as ONE test every aim applies.
 *
 * `Input.dispatchMouseEvent` takes a VIEWPORT coordinate, so a point past `innerWidth` is delivered
 * to nothing — no error, no event, and a page that then waited for a repaint simply reports a red
 * clause about a gesture that never happened. A harness MUST fail when it cannot reach what it was
 * pointed at (`CLAUDE.md`, harness honesty), so this THROWS and names the rect.
 */
export function onScreen(at, what, where = "") {
  if (!at) throw new Error(`${what}: there is no measurable rect to aim at`);
  if (at.x < 0 || at.y < 0 || at.x >= window.innerWidth || at.y >= window.innerHeight) {
    throw new Error(`${what} is at client ${at.x},${at.y}, outside a `
      + `${window.innerWidth}x${window.innerHeight} viewport — a dispatched mouse event carries a `
      + `VIEWPORT coordinate, so nothing would receive it.${where ? ` ${where}` : ""}`);
  }
  return at;
}

/** A POINT INSIDE THE WINDOW'S CLIENT AREA, in VIEWPORT coordinates. NO SCALE IS INVOLVED AND THAT
 *  IS DELIBERATE: `FILES_METRICS`' docstring states it — a driver working in page coordinates needs
 *  no scale at all, because the canvas's CSS box IS the client area these are measured in. */
export function viewportPoint(entry, xCss, yCss, what) {
  const r = entry.surface.el.getBoundingClientRect();
  if (!(r.width > 0) || !(r.height > 0)) {
    throw new Error(`the desktop surface has no measurable rect to aim ${what} at`);
  }
  return onScreen({ x: Math.round(r.left + xCss), y: Math.round(r.top + yCss) }, what,
    `The frame is at ${Math.round(r.left)},${Math.round(r.top)} `
    + `${Math.round(r.width)}x${Math.round(r.height)}`);
}

/**
 * THE MIDDLE OF A CELL, in VIEWPORT coordinates — the one point a gesture is aimed at.
 *
 * THE CENTRE AND NOT THE LABEL, which is `cellContaining`'s measurement read the other way. A press
 * must land on the ITEM, which the program's arranged scan bounds to the cell rectangle; a release
 * must QUANTIZE to the cell asked for, and `cellAtPoint` rounds at the midpoint — so the centre is
 * the only point that is unambiguously inside the cell for both.
 */
export function cellMid(entry, geom, cell, what, scroll = 0) {
  const b = boxOf(geom, cell, scroll);
  return viewportPoint(entry, b.x + b.w / 2, b.y + b.h / 2, what);
}

/** The point the item named `name` is drawn at, in VIEWPORT coordinates — the centre of its cell. */
export function itemMid(entry, geom, name, what = `the item named ${name}`) {
  const cell = cellOfItem(entry, geom, name);
  if (!cell) {
    throw new Error(`${what}: no label run named ${JSON.stringify(name)} is inside the clip; `
      + `drawn: ${namesOf(entry, geom).join(", ") || "(nothing)"}`);
  }
  return cellMid(entry, geom, cell, what);
}

/** A point on EMPTY PAPER: the centre of the last cell of the grid, which an `n`-item listing does
 *  not fill unless `n === lanes * runs`. `null` when the grid is full, so a caller asserts rather
 *  than aims at an item by accident. */
export function emptyMid(entry, geom, what = "empty desktop") {
  const slots = geom.lanes * geom.runs;
  if (slots <= geom.n) return null;
  return cellMid(entry, geom, FILES_METRICS.cellOfSlot(slots - 1, geom.lanes), what);
}

/* ---- reading the marks ---------------------------------------------------------------------- */

/** How close two surface-px lengths have to be to be the same rectangle. ONE PIXEL, because a cell
 *  box is CSS px scaled by a measured ratio and `encodeDrawOp` truncates: at dpr 1.5 a 86 px pitch
 *  lands on a half pixel and the op carries the floor of it. */
const NEAR = 1.001;
const near = (a, b) => Math.abs(a - b) <= NEAR;

/**
 * THE CELLS THE PROGRAM MARKED, by the fill it drew them with: `{selected, lit}`, each a Set of
 * `cellKey`s.
 *
 * THE COLOUR IS THE DISCRIMINATOR AND IT HAS TO BE. `cellItem` fills the WHOLE CELL for a selected
 * item and for a lit one, at the same rectangle and with the same op, so geometry alone cannot tell
 * them apart — a reader keying on "a fill at the cell box" reports a hovered icon as selected. The
 * three fills come out of `FILES_METRICS`, so nothing here holds a colour of its own.
 *
 * A SELECTED DIRECTORY WEARS ITS OWN FILL and is counted as selected: a folder is the one row whose
 * kind is visible without text, which is why the program draws it differently and why both land in
 * the same set here.
 *
 * SURFACE PX ON BOTH SIDES. The op's coordinates are surface px and `cellBox` answers in CSS px, so
 * the cell box is scaled UP to meet the op rather than the op scaled down — the direction that does
 * not divide a truncated integer.
 */
export function markedCells(entry, geom, scroll = 0) {
  const out = { selected: new Set(), lit: new Set() };
  if (!entry || !entry.surface) return out;
  const rects = entry.surface.report().rects;
  if (!rects.length) return out;
  const s = scaleOf(entry);
  const px = (v) => FILES_METRICS.toSurface(v, s);
  for (const cell of allCells(geom)) {
    const b = boxOf(geom, cell, scroll);
    const x = px(b.x);
    const y = px(b.y);
    const w = px(b.x + b.w) - x;
    const h = px(b.y + b.h) - y;
    for (const r of rects) {
      if (!r.fill) continue;
      if (!near(r.x, x) || !near(r.y, y) || !near(r.w, w) || !near(r.h, h)) continue;
      if (r.rgba === FILES_METRICS.SELECT_FILL
        || r.rgba === FILES_METRICS.SELECT_FILL_DIR) out.selected.add(FILES_METRICS.cellKey(cell));
      else if (r.rgba === FILES_METRICS.LIT_FILL) out.lit.add(FILES_METRICS.cellKey(cell));
    }
  }
  return out;
}

/** The NAMES the program has selected, in layout order — what `.desk-icon.is-selected` used to be.
 *  A name whose cell carries a selection fill; a lit cell is not one, which is the whole point of
 *  `markedCells` reading the colour. */
export function selectedNames(entry, geom, scroll = 0) {
  const marks = markedCells(entry, geom, scroll);
  if (!marks.selected.size) return [];
  return namesOf(entry, geom).filter((name) => {
    const cell = cellOfItem(entry, geom, name);
    return cell && marks.selected.has(FILES_METRICS.cellKey(cell));
  });
}
