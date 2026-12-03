// M25's survey, TAKEN BEFORE ANYTHING IS MOVED: are the desktop's grid and the file manager's grid
// the same grid?
//
// WHY IT EXISTS. The milestone's premise is that `src/wm/desktop.mjs`'s `#boxFor`/`#cellAt` and
// `src/bin/files.mjs`'s `itemBox`/`itemAtPoint` are two renderers of one fact, so one of them can
// go. That is a claim about BEHAVIOUR, and a refactor designed from a reading of two files is one
// that discovers the third difference halfway through. This drives both — the real exports, not a
// paraphrase of them — against the SAME box and the SAME item count, and prints what agrees and
// what does not.
//
// IT IMPORTS THE FILES THAT SHIP. `src/wm/desktop.mjs` publishes its grid as pure module functions
// for exactly this reason (see the comment above `gridFor`), and `src/bin/files.mjs` publishes
// `FILES_METRICS`. Nothing here is restated: `PAD` is read as `boxForCell({col:0,row:0}).x` and the
// cell pitch as the step between two adjacent cells, because a probe that spelled 8 and 86 would be
// asserting its own arithmetic against itself.
//
//     node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m25-grid/probe.mjs
//     node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m25-grid/probe.mjs --control
//
// THE LOADER IS `bench/m20-verbs/loader.mjs` and not one of this directory's own: `src/bin/files.mjs`
// imports `/src/abi.mjs`, a root-relative URL that node resolves against the filesystem root, and
// that hook is the one definition of the fix.
//
// WHAT IS OUT OF SCOPE HERE. The rubber band is NOT scored in this file. The desktop's band
// intersects each icon's MEASURED rect — `.desk-icon` declares a width and lets its height follow
// the label — so its answer is not computable from the exports and `bench/m25-grid/probe.py` reads
// it out of a real Chrome instead. A band clause written against arithmetic in this file would be
// a clause about a rectangle the browser does not draw.
//
// EVERY FIGURE IS CSS px.

import {
  gridFor, boxForCell, slotCell, cellAtPoint, nearestFreeCell,
/* THE FROZEN COPY BESIDE THIS FILE, because the subject was DELETED (M25, D43) and a survey whose
 * subject is gone cannot be re-run. `iconview.mjs` is `src/wm/desktop.mjs` as it was deleted, with
 * a header saying it is evidence and not code — the shape `bench/m21-bin/sidecar.mjs` set. */
} from "./iconview.mjs";
import { FILES_METRICS as M } from "../../src/bin/files.mjs";

const ARGS = new Set(process.argv.slice(2));
const CONTROL = ARGS.has("--control");

/** The box both grids are asked about: a 1,280x800 display with the taskbar's strip already off
 *  it, which is the rectangle `WinHost.workArea` hands the desktop window. It is stated here
 *  rather than imported because `TASKBAR_H` lives behind `src/wm/aero.mjs`'s stylesheet and the
 *  exact number does not matter to any clause below — every one of them is a comparison between
 *  the two grids over ONE box. */
const BOX = { w: 1280, h: 760 };

/** How many items the comparison runs over. Eleven is the count `src/wm/desktop.mjs`'s own comment
 *  names ("a desktop with eleven icons"), which is why the order question is asked at it. */
const N = 11;

/* ---- what each grid says about itself, ASKED AND NEVER RESTATED --------------------------- */

const deskPad = boxForCell({ col: 0, row: 0 });
const DESK = {
  pad: { x: deskPad.x, y: deskPad.y },
  pitchW: boxForCell({ col: 1, row: 0 }).x - deskPad.x,
  pitchH: boxForCell({ col: 0, row: 1 }).y - deskPad.y,
  grid: gridFor(BOX.w, BOX.h),
};

/** THE CONTROL, AND IT SUBSTITUTES ONE FACT. A row-major `slotCell` is the single most plausible
 *  wrong reading of the desktop's layout — it is what every grid view in `files` does — so a run
 *  with it on must move the ORDER clauses and leave the inverse, pitch and degenerate clauses
 *  alone. A control that moved everything would verify nothing. */
const deskSlot = (slot, grid) => (CONTROL
  ? { col: slot % grid.cols, row: Math.floor(slot / grid.cols) }
  : slotCell(slot, grid));

/** Where the desktop puts item `i`, as a CELL. */
const deskCell = (i) => deskSlot(i, DESK.grid);

/** Where a `files` view puts item `i`, as a LANE and a RUN — the two names `lanesOf` uses, so the
 *  comparison is in the vocabulary each grid owns rather than in a third one. `across`/`down` are
 *  the cell's position on screen, which is what a reader sees and what the desktop's `col`/`row`
 *  already are. */
const filesCell = (view, i) => {
  const box = M.viewBox(BOX.w, BOX.h);
  const { lanes } = M.lanesOf(view, box);
  const lane = i % lanes;
  const run = Math.floor(i / lanes);
  return view.flow === M.FLOW_COLUMNS
    ? { col: run, row: lane, lanes }
    : { col: lane, row: run, lanes };
};

const V = (id) => M.VIEW_BY_ID[id];
const GRIDV = V("medium");
const COLV = V("list");
const cellKey = (c) => `${c.col},${c.row}`;

/* ---- the readings ------------------------------------------------------------------------- */

const out = { box: BOX, n: N, control: CONTROL, desk: DESK };

// 1. THE FILL ORDER, item by item.
out.order = {
  desk: Array.from({ length: N }, (_, i) => cellKey(deskCell(i))),
  grid: Array.from({ length: N }, (_, i) => cellKey(filesCell(GRIDV, i))),
  columns: Array.from({ length: N }, (_, i) => cellKey(filesCell(COLV, i))),
  deskLanes: { cols: DESK.grid.cols, rows: DESK.grid.rows },
  gridLanes: M.lanesOf(GRIDV, M.viewBox(BOX.w, BOX.h)).lanes,
  colLanes: M.lanesOf(COLV, M.viewBox(BOX.w, BOX.h)).lanes,
};
/* THE ORDERS ARE COMPARED AS SEQUENCES OF DIRECTIONS AND NOT OF CELLS, because the two grids have
 * different lane counts over one box — the desktop fits 8 rows of 88 px and the List fits 9 of 20
 * — so identical cells would be a comparison of the PITCH, which is a separate clause below. What
 * is being asked here is which way the layout runs. */
const dirOf = (cells) => (cells.length < 2 ? "" : (() => {
  const [a, b] = [cells[0].split(","), cells[1].split(",")];
  if (a[0] === b[0]) return "down";
  if (a[1] === b[1]) return "across";
  return "neither";
})());
out.order.deskDir = dirOf(out.order.desk);
out.order.gridDir = dirOf(out.order.grid);
out.order.colDir = dirOf(out.order.columns);

// 2. THE PITCH, against every one of the seven view rows.
out.pitch = {
  desk: { w: DESK.pitchW, h: DESK.pitchH, pad: DESK.pad },
  filesPad: M.PAD,
  gap: M.CELL_GAP,
  views: M.VIEWS.map((v) => ({
    id: v.id,
    flow: v.flow,
    cellW: v.cellW,
    cellH: M.cellHOf(v),
    pitchW: v.flow === M.FLOW_ROWS ? null : v.cellW + M.CELL_GAP,
    pitchH: v.flow === M.FLOW_ROWS ? M.ROW_STRIDE : M.cellHOf(v) + M.CELL_GAP,
  })),
};
out.pitch.exact = out.pitch.views.filter(
  (v) => v.pitchW === DESK.pitchW && v.pitchH === DESK.pitchH).map((v) => v.id);
/* AND WHETHER THE DESKTOP'S CELL IS EXPRESSIBLE AT ALL. `cellHOf` DERIVES a height from the icon
 * and the label lines, which is the row's whole argument for being data — so the question is not
 * whether a row happens to match but whether any legal row COULD. The desktop's 88 px pitch needs
 * a cell of `88 - CELL_GAP`, and `below` cells are `icon + lines * LABEL_H`. */
out.pitch.wantCellH = DESK.pitchH - M.CELL_GAP;
out.pitch.reachableCellH = [1, 2, 3].map((lines) => ({
  lines, below: 48 + lines * M.LABEL_H,
}));
out.pitch.cellHExpressible = out.pitch.reachableCellH.some(
  (r) => r.below === out.pitch.wantCellH);

// 3. THE DECLARED INVERSES, each against its own partner.
const cells = [];
for (let col = 0; col < DESK.grid.cols; col += 1) {
  for (let row = 0; row < DESK.grid.rows; row += 1) cells.push({ col, row });
}
out.inverse = {
  deskCells: cells.length,
  deskRoundTrip: cells.every((c) => {
    const at = boxForCell(c);
    const back = cellAtPoint(at.x, at.y, DESK.grid);
    return back.col === c.col && back.row === c.row;
  }),
  gridRoundTrip: Array.from({ length: 40 }, (_, i) => i).every((i) => {
    const b = M.itemBox(GRIDV, i, 0, BOX.w, BOX.h);
    return M.itemAtPoint(GRIDV, b.x, b.y, 0, BOX.w, BOX.h) === i;
  }),
  colRoundTrip: Array.from({ length: 40 }, (_, i) => i).every((i) => {
    const b = M.itemBox(COLV, i, 0, BOX.w, BOX.h);
    return M.itemAtPoint(COLV, b.x, b.y, 0, BOX.w, BOX.h) === i;
  }),
};

/* THE GUTTER. `files` leaves `CELL_GAP` between two cells and gives it to neither; the desktop's
 * cell IS its pitch, so there is no gutter to give away. A point one pixel short of the next
 * cell's edge is the test, and the two answers are the two DESIGNS rather than a disagreement. */
{
  const b0 = M.itemBox(GRIDV, 0, 0, BOX.w, BOX.h);
  const gx = b0.x + b0.w + Math.floor(M.CELL_GAP / 2);
  const gy = b0.y + Math.floor(b0.h / 2);
  out.inverse.filesGutter = M.itemAtPoint(GRIDV, gx, gy, 0, BOX.w, BOX.h);
  /* THE SAME QUESTION ON THE SAME AXIS AND NOTHING ELSE. Asked half a pitch DOWN as well, this
   * clause read `1,1` and looked like a disagreement about the gutter when it was `Math.round`
   * answering a second question correctly — so the y stays on cell 0's own origin. */
  const dx = DESK.pad.x + DESK.pitchW - 1;
  const dy = DESK.pad.y;
  out.inverse.deskGutter = cellKey(cellAtPoint(dx, dy, DESK.grid));
  out.inverse.deskGutterAt = { x: dx, y: dy };
  out.inverse.filesGutterAt = { x: gx, y: gy };
}

/* OUTSIDE THE GRID. `cellAtPoint` CLAMPS — it is a drop target quantizer and owes an answer for
 * every pixel a hand can let go on — and `itemAtPoint` MISSES, because it is a hit test and a
 * press on paper must select nothing. */
out.inverse.deskOutside = {
  negative: cellKey(cellAtPoint(-500, -500, DESK.grid)),
  past: cellKey(cellAtPoint(BOX.w + 500, BOX.h + 500, DESK.grid)),
};
out.inverse.filesOutside = {
  negative: M.itemAtPoint(GRIDV, -500, -500, 0, BOX.w, BOX.h),
  aboveViewport: M.itemAtPoint(GRIDV, 20, 0, 0, BOX.w, BOX.h),
};

/* THE MIDPOINT RULE, which is the one place the two maps disagree about a point they both own.
 * `cellAtPoint` ROUNDS (its docstring says why: a short nudge must read as a snap-back) and
 * `itemAtPoint` FLOORS. Asked at exactly half a pitch past cell 0. */
{
  const mx = DESK.pad.x + Math.round(DESK.pitchW / 2);
  out.inverse.deskMid = cellKey(cellAtPoint(mx, DESK.pad.y, DESK.grid));
  out.inverse.deskMidAt = mx;
  const b0 = M.itemBox(GRIDV, 0, 0, BOX.w, BOX.h);
  const fx = b0.x + Math.round((b0.w + M.CELL_GAP) / 2);
  out.inverse.filesMid = M.itemAtPoint(GRIDV, fx, b0.y, 0, BOX.w, BOX.h);
  out.inverse.filesMidAt = fx;
}

/* AND HOW MUCH OF THE SURFACE EACH ONE CLAIMS. A sweep over the whole box: the desktop's map
 * answers for every pixel and the file manager's refuses the gutters and the chrome. This is the
 * measurement behind "they answer different questions". */
{
  let deskMisses = 0;
  let filesMisses = 0;
  let n = 0;
  for (let x = 0; x < BOX.w; x += 7) {
    for (let y = 0; y < BOX.h; y += 7) {
      n += 1;
      const c = cellAtPoint(x, y, DESK.grid);
      if (c.col < 0 || c.row < 0 || c.col >= DESK.grid.cols || c.row >= DESK.grid.rows) {
        deskMisses += 1;
      }
      if (M.itemAtPoint(GRIDV, x, y, 0, BOX.w, BOX.h) < 0) filesMisses += 1;
    }
  }
  out.coverage = { points: n, deskMisses, filesMisses };
}

// 4. THE DEGENERATE BOXES.
const narrow = { w: Math.floor(DESK.pitchW / 2), h: BOX.h };
out.degenerate = {
  narrowBox: narrow,
  deskNarrow: gridFor(narrow.w, narrow.h),
  filesNarrowLanes: M.lanesOf(GRIDV, M.viewBox(narrow.w, narrow.h)).lanes,
  deskZero: gridFor(0, 0),
  filesZeroLanes: M.lanesOf(GRIDV, M.viewBox(0, 0)).lanes,
  filesZeroBox: M.viewBox(0, 0),
  deskEmptyFirst: boxForCell(deskCell(0)),
  filesEmptyContent: M.contentLength(GRIDV, 0, BOX.w, BOX.h),
  filesEmptyScrollMax: M.scrollMaxFor(GRIDV, 0, BOX.w, BOX.h),
};

/* 5. OVERFLOW — WHAT HAPPENS TO ITEM `cells + 1`. The desktop does not scroll, so the question is
 * whether the cell it names is on screen at all; `.icon-view` is `overflow: hidden`, so a cell
 * past the right edge is an icon no pointer can reach. The file manager scrolls, so the same item
 * is reachable by definition and `scrollMaxFor` says how far. */
{
  const total = DESK.grid.cols * DESK.grid.rows;
  let firstOff = -1;
  for (let i = 0; i < total + DESK.grid.rows * 3; i += 1) {
    const at = boxForCell(deskCell(i));
    if (at.x + DESK.pitchW > BOX.w || at.y + DESK.pitchH > BOX.h) { firstOff = i; break; }
  }
  const many = total + DESK.grid.rows * 2;
  out.overflow = {
    deskCells: total,
    firstCellNotWhollyOnScreen: firstOff,
    deskAtMany: boxForCell(deskCell(many)),
    /* BOTH AXES, and the first spelling of this read `x` alone. A row-major desktop loses the same
     * icon off the BOTTOM instead of off the right, so an x-only test made the `--control` world
     * look like a fix: the unreachability is a consequence of having no scroll and not of the fill
     * order, which is the whole point of the clause. */
    deskManyIsOffScreen: boxForCell(deskCell(many)).x + DESK.pitchW > BOX.w
      || boxForCell(deskCell(many)).y + DESK.pitchH > BOX.h,
    many,
    filesScrollMaxAtMany: M.scrollMaxFor(GRIDV, many, BOX.w, BOX.h),
    filesContentAtMany: M.contentLength(GRIDV, many, BOX.w, BOX.h),
  };
}

// 6. THE ARRANGED CELLS, which only the desktop has.
{
  const taken = new Set(["3,2", "3,3", "4,2"]);
  out.arranged = {
    freeWhenTaken: cellKey(nearestFreeCell({ col: 3, row: 2 }, taken, DESK.grid)),
    freeWhenFree: cellKey(nearestFreeCell({ col: 9, row: 1 }, taken, DESK.grid)),
    fullDesktop: cellKey(nearestFreeCell({ col: 1, row: 1 }, new Set(cells.map(cellKey)),
      DESK.grid)),
    /* THE EXPORT LIST IS SEARCHED AND THE ONE HIT IS NAMED, because the first spelling of this
     * clause matched `freeFrom` — M21's "first unoccupied FILENAME" — and scored a free-CELL rule
     * as present. A name is not a square, and a probe that cannot tell them apart would have told
     * this milestone the arranged mode was already there. */
    filesFreeNames: Object.keys(M).filter((k) => /free|arrange|placed|cell/i.test(k)),
    filesHasAFreeCellRule: typeof M.nearestFreeCell === "function",
  };
}

// 7. THE CHROME a desktop would inherit from a `files` window.
{
  const vb = M.viewBox(BOX.w, BOX.h);
  out.chrome = {
    viewBox: vb,
    lostTop: vb.y,
    lostBottom: BOX.h - (vb.y + vb.h),
    lostTotal: BOX.h - vb.h,
    deskRowsInFullBox: gridFor(BOX.w, BOX.h).rows,
    deskRowsInViewBox: gridFor(vb.w, vb.h).rows,
    crumbMid: M.CRUMB_MID,
    headerMid: M.HEADER_MID,
    searchW: M.SEARCH_W,
    viewBtnW: M.VIEWBTN_W,
    footH: M.FOOT_H,
    columns: M.COLUMNS.map((c) => c.id || c.key || c.label || String(c)),
  };
}

/* ---- the clauses -------------------------------------------------------------------------- */

const rows = [];
const clause = (name, ok, why) => rows.push([name, Boolean(ok), why]);

clause("the desktop fills DOWN a column first",
  out.order.deskDir === "down",
  `item 0 -> ${out.order.desk[0]}, item 1 -> ${out.order.desk[1]} (${out.order.deskDir}); `
  + `grid ${out.order.deskLanes.cols} cols x ${out.order.deskLanes.rows} rows`);

clause("a FLOW_GRID view fills ACROSS a row first",
  out.order.gridDir === "across",
  `${GRIDV.id}: item 0 -> ${out.order.grid[0]}, item 1 -> ${out.order.grid[1]} `
  + `(${out.order.gridDir}), ${out.order.gridLanes} lanes`);

clause("a FLOW_COLUMNS view fills DOWN, like the desktop",
  out.order.colDir === "down" && out.order.deskDir === out.order.colDir,
  `${COLV.id}: item 0 -> ${out.order.columns[0]}, item 1 -> ${out.order.columns[1]} `
  + `(${out.order.colDir}), ${out.order.colLanes} lanes`);

clause("so the desktop's order is the LIST's and NOT any icon view's",
  out.order.deskDir === out.order.colDir && out.order.deskDir !== out.order.gridDir,
  `desk=${out.order.deskDir} list=${out.order.colDir} ${GRIDV.id}=${out.order.gridDir} — `
  + "the four FLOW_GRID rows are the wrong flow for a desktop");

clause("no VIEWS row has the desktop's cell pitch",
  out.pitch.exact.length === 0,
  `desk pitch ${DESK.pitchW}x${DESK.pitchH} (pad ${DESK.pad.x},${DESK.pad.y}); `
  + `views: ${out.pitch.views.map((v) => `${v.id} ${v.pitchW}x${v.pitchH}`).join(", ")}`);

clause("and its cell HEIGHT is not expressible by `cellHOf` at any line count",
  out.pitch.cellHExpressible === false,
  `wants cellH ${out.pitch.wantCellH} (pitch ${DESK.pitchH} less CELL_GAP ${M.CELL_GAP}); `
  + `icon 48 + lines*${M.LABEL_H} reaches `
  + `${out.pitch.reachableCellH.map((r) => r.below).join("/")}`);

clause("the two grids disagree about the first cell's origin",
  DESK.pad.x !== M.PAD,
  `desk PAD ${DESK.pad.x} vs files PAD ${M.PAD} — ${DESK.pad.x - M.PAD} px, and the desktop's y `
  + `origin is ${DESK.pad.y} against a viewBox top of ${out.chrome.viewBox.y}`);

clause("each declared inverse round-trips against its own partner",
  out.inverse.deskRoundTrip && out.inverse.gridRoundTrip && out.inverse.colRoundTrip,
  `desk ${out.inverse.deskCells} cells ok=${out.inverse.deskRoundTrip}; `
  + `${GRIDV.id} ok=${out.inverse.gridRoundTrip}; ${COLV.id} ok=${out.inverse.colRoundTrip}`);

clause("the file manager's gutter belongs to NO item and the desktop has no gutter",
  out.inverse.filesGutter === -1 && out.inverse.deskGutter === "1,0",
  `files at (${out.inverse.filesGutterAt.x},${out.inverse.filesGutterAt.y}) -> `
  + `${out.inverse.filesGutter}; desk at (${out.inverse.deskGutterAt.x},`
  + `${out.inverse.deskGutterAt.y}) -> ${out.inverse.deskGutter}`);

clause("`cellAtPoint` CLAMPS and `itemAtPoint` MISSES",
  out.inverse.deskOutside.negative === "0,0"
  && out.inverse.filesOutside.negative === -1,
  `desk(-500,-500) -> ${out.inverse.deskOutside.negative}, `
  + `desk(+500 past) -> ${out.inverse.deskOutside.past}; `
  + `files(-500,-500) -> ${out.inverse.filesOutside.negative}, `
  + `files inside the header -> ${out.inverse.filesOutside.aboveViewport}`);

clause("the desktop ROUNDS at a cell's midpoint and the file manager FLOORS",
  out.inverse.deskMid === "1,0" && out.inverse.filesMid === 0,
  `desk x=${out.inverse.deskMidAt} -> ${out.inverse.deskMid}; `
  + `files x=${out.inverse.filesMidAt} -> item ${out.inverse.filesMid}`);

clause("so they are not two copies of one map: one answers everywhere, the other refuses",
  out.coverage.deskMisses === 0 && out.coverage.filesMisses > 0,
  `${out.coverage.points} points: desk missed ${out.coverage.deskMisses}, `
  + `files missed ${out.coverage.filesMisses} `
  + `(${Math.round(1000 * out.coverage.filesMisses / out.coverage.points) / 10}%)`);

clause("both clamp a box too narrow for one cell to a single lane",
  out.degenerate.deskNarrow.cols === 1 && out.degenerate.filesNarrowLanes === 1,
  `at ${narrow.w}x${narrow.h}: desk ${out.degenerate.deskNarrow.cols} col(s), `
  + `files ${out.degenerate.filesNarrowLanes} lane(s)`);

clause("both survive a zero box",
  out.degenerate.deskZero.cols === 1 && out.degenerate.filesZeroLanes === 1,
  `desk ${JSON.stringify(out.degenerate.deskZero)}, files lanes `
  + `${out.degenerate.filesZeroLanes} over viewBox `
  + `${JSON.stringify(out.degenerate.filesZeroBox)}`);

clause("an empty list is empty in both",
  out.degenerate.filesEmptyContent === 0 && out.degenerate.filesEmptyScrollMax === 0,
  `files contentLength=${out.degenerate.filesEmptyContent} `
  + `scrollMax=${out.degenerate.filesEmptyScrollMax}; the desktop lays out nothing because `
  + "`#visible()` is empty — there is no `n` in its arithmetic at all");

clause("AN ICON PAST THE LAST CELL IS OFF SCREEN ON THE DESKTOP AND SCROLLABLE IN A FOLDER",
  out.overflow.deskManyIsOffScreen === true && out.overflow.filesScrollMaxAtMany > 0,
  `${out.overflow.deskCells} cells fit; item ${out.overflow.many} lands at x=`
  + `${out.overflow.deskAtMany.x} in a ${BOX.w} px box (first cell not wholly on screen: item `
  + `${out.overflow.firstCellNotWhollyOnScreen}); the same count gives a folder `
  + `scrollMax=${out.overflow.filesScrollMaxAtMany} over content `
  + `${out.overflow.filesContentAtMany}`);

clause("the nearest-free-cell rule has no counterpart in FILES_METRICS",
  out.arranged.filesHasAFreeCellRule === false,
  `desk: a taken cell (3,2) -> ${out.arranged.freeWhenTaken}, a free one -> `
  + `${out.arranged.freeWhenFree}, a FULL desktop keeps the ask -> ${out.arranged.fullDesktop}; `
  + `the nearest match in FILES_METRICS is ${out.arranged.filesFreeNames.join("/")}, which is a `
  + "FILENAME rule and not a square");

clause("a folder's chrome costs a desktop real rows",
  out.chrome.lostTotal > 0 && out.chrome.deskRowsInViewBox < out.chrome.deskRowsInFullBox,
  `viewBox loses ${out.chrome.lostTop} px at the top and ${out.chrome.lostBottom} at the bottom `
  + `(${out.chrome.lostTotal} of ${BOX.h}); icon rows ${out.chrome.deskRowsInFullBox} -> `
  + `${out.chrome.deskRowsInViewBox}. Suppressible by role: the crumb at y=${out.chrome.crumbMid}, `
  + `the header at y=${out.chrome.headerMid}, search ${out.chrome.searchW} px, the view button `
  + `${out.chrome.viewBtnW} px, the footer ${out.chrome.footH} px`);

/* ---- the report --------------------------------------------------------------------------- */

const line = (s) => process.stdout.write(`${s}\n`);

line(`box ${BOX.w}x${BOX.h} CSS px, n=${N}${CONTROL ? "   [CONTROL: row-major desktop]" : ""}`);
line("");
line("FILL ORDER, item -> cell");
line(`  desktop         ${out.order.desk.join("  ")}`);
line(`  ${GRIDV.id.padEnd(15)} ${out.order.grid.join("  ")}`);
line(`  ${COLV.id.padEnd(15)} ${out.order.columns.join("  ")}`);
line("");
for (const [name, ok, why] of rows) line(`[${ok ? "ok  " : "BAD "}] ${name}\n        ${why}`);

const bad = rows.filter(([, ok]) => !ok).map(([name]) => name);
line("");
line(`${rows.length - bad.length} of ${rows.length} clause(s) ok`);

if (CONTROL) {
  /* THE CONTROL'S OWN SCORE. A row-major desktop must move the four ORDER clauses and NOTHING
   * else: the pitch, the inverses, the degenerate boxes and the chrome are not statements about
   * which way the layout runs. A run where a fifth clause moved would mean a clause below is
   * coupled to the fill order without saying so. */
  const ORDER_CLAUSES = new Set([
    "the desktop fills DOWN a column first",
    "so the desktop's order is the LIST's and NOT any icon view's",
    "a FLOW_COLUMNS view fills DOWN, like the desktop",
  ]);
  const stray = bad.filter((name) => !ORDER_CLAUSES.has(name));
  line(`control: ${bad.length} clause(s) moved`);
  for (const name of bad) line(`  - ${name}`);
  if (!bad.length) {
    line("control: NOTHING MOVED, so the order clauses are not coupled to `slotCell` — "
      + "a probe that cannot fail is a probe that measures nothing");
    process.exit(1);
  }
  if (stray.length) {
    line(`control: ${stray.length} clause(s) moved that are NOT about the fill order — each is `
      + "coupled to it without saying so:");
    for (const name of stray) line(`  ! ${name}`);
    process.exit(1);
  }
  process.exit(0);
}

process.exit(bad.length ? 1 : 0);
