// `strace`'s view: the readings, and the drawing made from them.
//
// WHAT LIVES HERE AND WHAT DOES NOT. This module parses the files the program reads, accounts what
// they say, and draws. It opens nothing and polls nothing of its own: it issues syscalls through an
// `env` it is HANDED and closes over none, which is the whole of a view's relationship to
// capability -- it receives one per call exactly as a program does, and holds nothing between
// calls. `src/bin/strace.mjs` is the process that drives it and `src/bin/inspect.mjs` is the
// unified window that drives it differently; both import this file, so the picture and the
// readings behind it have ONE definition and neither program owns it.
//
// It is NOT `src/libos/` and it is NOT kernel code. A view may import `/src/abi.mjs` and other
// views and nothing else, which is a reviewable property of a short import list and is the only
// reason `PROGRAM_IMPORTS` can name it -- `linkProgram` scans a program's own text and never its
// imports, so a view's import list is reviewed here or nowhere (446).
//
// ITS TOP LEVEL MUST STAY FROZEN TABLES. Every process preloads this module, and function bodies
// cost 0.16 ms a process against 5.60 ms for the same bytes executed at module scope.
//
// The subject, the columns and every refusal are in the man page at `/usr/doc/strace.txt`.

import {
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EINTR, EHOSTGONE,
  WEV_KEY, WEV_CLOSE, WEV_DESTROYED, WEV_RESIZE, WEV_FOCUS, WEV_POINTER, WEV_CLIENT, WEV_WHEEL,
  WPTR_DOWN, WPTR_LEAVE, WWHEEL_PAGE, WWHEEL_COALESCED,
  WKEY_UP, WKEY_DOWN, WKEY_LEFT, WKEY_RIGHT, WKEY_HOME, WKEY_END,
  WKEY_PAGE_UP, WKEY_PAGE_DOWN, keyBytesOf, keysymOf, wheelAt,
  DL_CLEAR, DL_FILL_RECT, DL_STROKE_RECT, DL_CLIP, DLC_RESET,
  DLT_BOLD, DLT_MONO, DLT_RIGHT, encodeTextRun,
  DL_MAX_OPS, rowsCapFor, textOpCount, MONO_ADVANCE_PER_PX, SYS_NAME, errName,
  monoFit as abiMonoFit, clipTo as abiClipTo,
  paletteFor, SCHEME_DEFAULT,
  IDLE_CEILING_MS,
} from "/src/abi.mjs";

import {
  SEAM_FLOOR, SEAM_OPS_EACH, applySeamVerb, seamFrame, seamOps, seamPressVerb,
} from "/src/views/seams.mjs";
import {
  COL_MIN_CHARS, COL_MIN_GAP, COL_SEED, colCell, colFrame, colMinWidth, colOfX, colSeams,
} from "/src/views/columns.mjs";

export const NAME = "strace";

export const POLL_MS = 100;
/** The watchdog, as `src/abi.mjs` declares it for every windowed program. `-c` overrides it;
 *  see `IDLE_CEILING_MS` for why it bounds idle time and why a reader must never reach it. */
export const CEILING_MS = IDLE_CEILING_MS;

/**
 * HOW OFTEN THE HISTORY IS TOPPED UP, and this is the one thing in this window that costs syscalls
 * on a timer.
 *
 * **IT IS NOT A REFRESH OF THE VIEW AND IT MUST NOT MOVE THE CURSOR.** `/dev/trace` renders only
 * the newest 256 records, so records the program never collects are GONE — and the owner's ask is
 * to be able to scroll "all the steps, including the ones since opening strace", which is only
 * possible if something keeps collecting them. So capture continues and BROWSING stays frozen: a
 * reader's step, scroll and drill-down are untouched by an append.
 *
 * 500 ms IS A TRADE AND THE CENSUS REPORTS BOTH SIDES OF IT. Faster costs more calls, which land in
 * the ring being read; slower risks the window lapping between appends, which loses records the
 * ring never dropped. `missed` is what says it happened, so the cadence is answerable from the
 * window rather than from this comment.
 */
export const CAPTURE_MS = 500;

/**
 * THE MOST RECORDS THE HISTORY KEEPS, and dropping the oldest is a THIRD kind of loss that this
 * program owns — distinct from the ring's `dropped` and from the reader's `missed`.
 *
 * A window left open for an hour on a busy desktop would otherwise grow without bound inside a
 * process whose whole premise is that it holds only integers. 20,000 records is about 40 times a
 * render window and is counted in `trimmed` when it bites, because a history that silently forgot
 * its beginning is the same defect as a census that silently drops records.
 */
export const HISTORY_MAX = 20000;

/** WHERE THE TRACE IS. `src/kernel/devfs.mjs`' own row, and this program holds no other route to
 *  it. The LESSON directory is `std.LESSON_DIR` and is not spelled here: it is a userland
 *  convention with two readers (this program and `openerForPath`'s double-click route), so its one
 *  definition is `src/libos/std.mjs` beside `DOC_DIR`. */
export const TRACE_PATH = "/dev/trace";

/* ── THE LAYOUT, IN CSS PIXELS ──────────────────────────────────────────────────────────────────
 * Every number in this block is CSS px and `px` below is the one place they become surface px —
 * `src/bin/top.mjs`' rule, for its reason: a table is READ, so its metrics belong in the reader's
 * unit, and the same integer handed to `win_surface` is half the size on the reference display. */

/**
 * THE CENSUS BAND: THREE FACTS, THREE BASELINES, DERIVED FROM ONE LEAD.
 *
 * The title, the snapshot's own accounting, and the loss/observer line. **It held two baselines and
 * crammed three facts onto them**: the title was drawn at `PAD - 3` and the accounting line at
 * `PAD - 2`, one pixel apart, the first left-anchored and the second right-anchored. That is the
 * same visual line, so the two collided the moment both were long — measured on a real desktop,
 * `snapshot — step 693 of 10539` drawn straight through `… 26507 ms · newest 693 of 11187 ever
 * written`. Clipping cannot fix it: the title is clipped to 60 characters and the accounting to 74,
 * and at 13 px mono the pair want about 912 CSS px of a 482 px row, so they overlap at FULL length
 * by arithmetic rather than by accident.
 *
 * ONE LEAD AND NOT THREE CONSTANTS, so a band cannot grow without the rows below it moving:
 * `STEPS_TOP` is derived and every row metric reads it.
 */
/* `DL_TEXT`'s `y` IS THE TOP OF THE TEXT AND NOT ITS BASELINE -- `src/wm/surface.mjs` sets
   `textBaseline = "top"` before every run. So a row's extent is `y .. y + size`, and every figure
   in this block is derived against that. Reading it as a baseline is how the first repair of this
   band came out 3 px short and let the census lean into the timeline. */
const CENSUS_LEAD = 15;
const TITLE_Y = 4;
/** The pause/play box on the title row. Wide enough for `paused` with its mark. */
const TRANSPORT_W = 78;
const TRANSPORT_H = 15;
const STATS_Y = TITLE_Y + CENSUS_LEAD;
const CENSUS_Y = STATS_Y + CENSUS_LEAD;
export const CENSUS_H = CENSUS_Y + 11;
/**
 * THE TIMELINE BAND: a scrub bar across the whole history, with the cursor's position on it.
 *
 * It exists because a step list can only ever show a screenful, and the history grows past that
 * immediately — so without a bar the only way to reach a moment is to hold an arrow key. The bar
 * makes the WHOLE history one gesture wide, which is the owner's ask: "a timeline bar that lets us
 * scrub through time".
 */
const TIMELINE_H = 26;
/** The column header over the step list. */
export const COLHEAD_H = 17;
/** Where the step rows start. */
export const STEPS_TOP = CENSUS_H + TIMELINE_H + COLHEAD_H;
/**
 * THE COLUMN HEADER'S BASELINE, DERIVED FROM ITS OWN BAND.
 *
 * It was written `CENSUS_H + 2`, which ignores `TIMELINE_H` entirely and put the header 32 px above
 * where it belongs — straight across the scrub track. Measured on a real desktop: `STEP SEQ PROCESS
 * OPERATION RESULT us` drawn through the track's ticks, with the track's own end labels under it.
 *
 * **A BAND'S CONTENT MUST BE POSITIONED FROM THE BAND, NOT FROM THE BAND ABOVE IT.** `CENSUS_H + 2`
 * reads like the top of the second band and is the top of the second band; the header is in the
 * FOURTH. Deriving it back from `STEPS_TOP` means the three heights above it can change without
 * this moving on its own.
 */
const COLHEAD_Y = STEPS_TOP - COLHEAD_H + 2;
export const ROW_H = 16;
/**
 * THE BOTTOM BAND HAS TWO HEIGHTS, BECAUSE THE TEACHING IS A SEPARATE VIEW.
 *
 * `LEARN_BAND_H` carries the lesson: the subject and its verdict, the citations, the prose, "try
 * it" and the line counter. `PLAIN_BAND_H` carries only the ANATOMY LINE — the `/proc` structure
 * the step's call touched — which is inspector data and not tutorial text.
 *
 * **THE SPLIT IS THE OWNER'S**: *"the info blurb at the bottom should be separated. perhaps we can
 * have a `--learn` view of strace that provides descriptions of things."* So the default window is
 * a tool and `--learn` is the tutorial, and the 150 CSS px the lesson wanted go to the step list —
 * about nine more steps on screen at the default size.
 *
 * A FIXED height rather than a fraction either way, because prose wrapped to a width that changes
 * with every resize re-wraps under the reader.
 */
export const LEARN_BAND_H = 176;
export const PLAIN_BAND_H = 26;
/** The key-line strip at the very bottom. */
const FOOT_H = 16;
export const PAD = 8;
export const TEXT_PX = 12;
const TEXT_DY = 3;

/** THE RIGHT-HAND PANE'S WIDTH, CSS px: the process list in STEPS mode and the selected process's
 *  own facts in PROCESS mode. Fixed rather than proportional, for `top`'s column reason — the
 *  glyphs do not shrink with the box, so a pane that narrowed with the window would draw its rows
 *  over each other rather than showing fewer. */
const PANE_W = 268;
/** The gap between the step list and the pane. */
export const PANE_GAP = 10;

/** The step list's designed width and the FLOOR the whole grid is laid out at. */
export const TABLE_W = 760;
/** How many step rows the DEFAULT window is sized to fit. */
export const ROWS_WANTED = 17;
export const DEFAULT_H = STEPS_TOP + ROWS_WANTED * ROW_H + LEARN_BAND_H + FOOT_H;

/* ── the two seams ─────────────────────────────────────────────────────────────────────────────
 * Three sections -- the step list, the pane beside it, and the band under both -- so two dividers.
 * `src/views/seams.mjs` carries what a seam IS; these rows carry only where each one rests.
 *
 * The band's seam spans the WHOLE width and the pane's stops at it, which is the opposite of
 * `src/views/syscount.mjs`' pairing and is right for the same reason: here the band runs under
 * both columns, so the pane divides only what is above the band. Resolved in that order in
 * `seamFrameOf`, so the pane's reach is derived from where the band ended up and not from a second
 * expression for it.
 */
const SEAM_BAND = Object.freeze({
  id: "band",
  axis: "y",
  of: (box) => box.h - FOOT_H - (box.bandH === undefined ? LEARN_BAND_H : box.bandH),
  /* One step row below the column heads, and two lines of the band above the footer: the plain
   * band is one anatomy line and the lesson band is many, so the floor is stated in lines. */
  lo: STEPS_TOP + ROW_H,
  hi: (box) => box.h - FOOT_H - 2 * LESSON_LEAD,
});
const SEAM_PANE = Object.freeze({
  id: "pane",
  axis: "x",
  of: (box) => box.w - PAD - PANE_W - PANE_GAP / 2,
  /* The TABLE's minimum and not just the section's, and a function because `COLUMNS` is declared
     below this table (301). `SEAM_FLOOR` guards the section from being squeezed away; the columns
     anchored from its right edge are carried left with it, and without this term a deep enough
     drag drives a `fromRight` anchor past the first column's and the cell draws nothing at all.
     `src/views/columns.mjs`' `colMinWidth` carries the measurement. */
  lo: () => Math.max(PAD + SEAM_FLOOR,
    PAD + colMinWidth(COLUMNS, TEXT_PX - 1, PAD) + PANE_GAP / 2),
  hi: (box) => box.w - PAD - PANE_GAP / 2 - SEAM_FLOOR,
});
const SEAMS = Object.freeze([SEAM_BAND, SEAM_PANE]);

/** The two seams resolved against one box, band first. See `SEAMS` for why the order matters. */
function seamFrameOf(box, off) {
  const band = seamFrame([SEAM_BAND], box, off);
  const pane = seamFrame(
    [{ ...SEAM_PANE, span: () => [0, band[0].pos] }], box, off,
  );
  /* The column boundaries resolve LAST, against the pane's own resolved position: the step list's
     right edge moves when a reader drags the pane, and that edge is every boundary's own far bound.
     The resolved edge rides ON the box, which is how `bandH` already reaches this frame -- a seam's
     `of` is handed the box and nothing else. */
  const cols = seamFrame(
    SEAM_COLS, { ...box, right: pane[0].pos - PANE_GAP / 2, colOff: off }, off,
  );
  return [band[0], pane[0], ...cols];
}

/** The column boundaries resolved for a box, as `src/views/columns.mjs`' budget rows. */
function colFrameOf(box, off) {
  return colFrame(COLUMNS, seamFrameOf(box, off),
    STRACE_METRICS.tableRightFor(box.w, off), TEXT_PX - 1, PAD);
}

/* THE PALETTE, BOUND AND NOT OWNED. `PALETTE` in `src/abi.mjs` holds these roles once, for every
 * program and for the chrome; this file names them locally so each draw site still reads as prose
 * about its own surfaces.
 *
 * The seed call below is module-scope work this file's header forbids, and it is permitted on the
 * measurement `src/views/syscount.mjs`' own palette comment carries. */
let pal = paletteFor(SCHEME_DEFAULT);
let PAPER, INK, INK_DIM, HEAD_INK, RULE, CURSOR_FILL, OUTLINE, BAND_PAPER, TRACK_FILL;
let FAIL_INK, SELF_INK, INSIDE_INK;

/**
 * The palette the observability views share, published so a second drawer over the same pictures
 * does not start a fifth copy.
 *
 * All four views declare these five privately and identically. This exports that fact rather than
 * closing the duplication: closing it needs one module all four import, and the remaining copies
 * are recorded in `CLAUDE.md` under known second copies.
 *
 * IT IS REBUILT PER BIND AND NOT SNAPSHOTTED AT MODULE SCOPE, for the reason `VERDICTS` carries: a
 * frozen object made once holds the FIRST scheme's colours, so a reader of it draws last scheme's
 * strip beside this scheme's panes with nothing raised anywhere.
 */
export let VIEW_INK;

/**
 * THE FOUR VERDICTS AND THEIR MARKS, which are `docs/LEARNING-MODE.md` §7's own — `● live
 * ◐ partial ◑ inverted ○ absent`. A claim about THE SYSTEM.
 *
 * THE GLYPHS ARE NOT DRAWN AND THE WORD IS. `advanceWidth` prices printable ASCII only
 * (`ADV_CP_MIN..ADV_CP_MAX`), so `●` has no advance and a run containing one cannot be laid out.
 * The marks are kept here because they are the document's vocabulary and a reader of this file
 * should find them; `ink` is what the window actually distinguishes them by.
 *
 * `inverted` IS THE ONE THAT NEEDS SAYING: the mechanism exists here but runs the other way round
 * from a native system — not missing, not faithful, reversed. It gets its own ink because a reader
 * who read it as `live` would carry the wrong lesson away.
 */
let VERDICTS;

/**
 * BIND THIS MODULE'S COLOUR NAMES TO `scheme`'S PALETTE. THE ONE PLACE THE MAPPING IS WRITTEN.
 *
 * `let` AND NOT `const`, WHICH IS WHAT MAKES A SCHEME A SETTING RATHER THAN A DEFAULT: these were
 * read once at module load, so a reader who switched got it on the next program they opened and on
 * nothing already on screen. `src/bin/editor.mjs`'s own `bindPalette` carries the full argument.
 * A declaration split from its assignment is not a second copy -- each role is written here once.
 *
 * IT IS EXPORTED BECAUSE THE PROCESS OWNS THE SIGNAL AND THIS FILE OWNS THE COLOURS. A view issues
 * no syscall and reads no setting, so `src/bin/strace.mjs` and `src/bin/inspect.mjs` each read the
 * scheme and call this; the drawing stays one definition and neither program holds a colour.
 */
export function bindPalette(scheme, prefersDark = false) {
  pal = paletteFor(scheme, prefersDark);
  /* THE VERDICT TABLE HOLDS ONE SCHEME-DEPENDENT FIELD PER ROW, so it is rebuilt here for
   * `src/bin/files.mjs`'s `BAND` reason. The MARKS are not the scheme's — `●` is `●` in either —
   * and `STRACE_METRICS` publishes this object, so a reader that cached the old one would draw last
   * scheme's inks beside this scheme's paper. */
  VERDICTS = Object.freeze({
    live: { mark: "●", ink: pal.VERDICT_LIVE },
    partial: { mark: "◐", ink: pal.VERDICT_PARTIAL },
    inverted: { mark: "◑", ink: pal.VERDICT_INVERTED },
    absent: { mark: "○", ink: pal.VERDICT_ABSENT },
  });
  PAPER = pal.PAPER;
  INK = pal.INK;
  INK_DIM = pal.INK_DIM;
  HEAD_INK = pal.HEAD_INK;
  RULE = pal.RULE;
  CURSOR_FILL = pal.SELECT_PLATE;
  OUTLINE = pal.FOCUS_RING;
  /** The bottom band's paper and the right pane's, a shade off `PAPER` so a split reads as two
   *  regions without a second rule. */
  BAND_PAPER = pal.PLATE;
  /** THE TIMELINE'S TRACK: darker than the band so the refusal ticks on it read. */
  TRACK_FILL = pal.PLATE_LIT;
  /** A FAILED CALL'S INK. A negative `r0` is an errno and is the one thing in the list a reader
   *  scans for, so it gets the one warm colour — `src/bin/top.mjs`' zombie ink, for the same
   *  reason: the colour is the only way a table says that at a glance. */
  FAIL_INK = pal.FAIL_INK;
  /** THE OBSERVER'S OWN RECORDS, dimmer than everything else. They are honest rows and not noise,
   *  so they are drawn rather than hidden — but a reader looking for what the SYSTEM did should
   *  not have to subtract this program by eye. */
  SELF_INK = pal.SELF_INK;
  /** A PROCESS THAT IS INSIDE A CALL at the current step — the amber of a thing in flight. */
  INSIDE_INK = pal.INSIDE_INK;
  VIEW_INK = Object.freeze({
    PAPER, INK, INK_DIM, HEAD_INK, RULE, CURSOR_FILL, BAND_PAPER,
  });
}
bindPalette(SCHEME_DEFAULT);

/** THE THREE HONESTY CATEGORIES, `docs/LEARNING-MODE.md` §2's own. A claim about THE VIEW. An
 *  array because the order is the document's and a lesson's value is matched against it. */
const HONESTIES = Object.freeze(["instrumented", "emulated", "simulated"]);

/** "NOTHING IS SELECTED", and it is -1 because **0 IS A REAL STEP NUMBER**. */
const NO_SELECTION = -1;

/** THE MARK FOR A FIGURE THAT IS NOT MEASURED, and it is `src/bin/files.mjs`' and
 *  `src/bin/top.mjs`' mark for the same question — a cell whose figure was never taken. An empty
 *  cell reads as a broken column and a `0` reads as a measurement. `CLAUDE.md` §Known second
 *  copies carries the third copy and what blocks the move. */
const UNKNOWN_CELL = "—";

/**
 * WHAT A SYSCALL'S FIRST ARGUMENT NAMES, so a step can be written as a sentence.
 *
 * **THE TRACE CARRIES `a0` AND NOT ITS MEANING.** `src/kernel/trace.mjs` stores the first argument
 * on entry and the return on exit; what `a0` IS depends entirely on the call — a descriptor for
 * `read`, a pid for `kill`, a POINTER INTO THE SHARED BUFFER for `open`. So this table names the
 * ones that are meaningful to a reader and says NOTHING about the rest.
 *
 * **A ROW IS OMITTED RATHER THAN GUESSED, WHICH IS THE WHOLE POINT.** Printing `open(140737488)`
 * would be a number with no referent dressed as an argument — the defect `src/bin/top.mjs` refuses
 * a CPU column for. A call with no row here is drawn as bare `open` and the reader is told nothing
 * instead of something false.
 *
 * It is keyed by NAME and not by number, so it reads against `src/abi.mjs`' table rather than
 * against a column of integers, and a syscall that is renumbered does not silently relabel.
 */
const ARG0_IS = Object.freeze({
  read: "fd", write: "fd", pread: "fd", pwrite: "fd", close: "fd", fsync: "fd", seek: "fd",
  fstat: "fd", ftruncate: "fd", readdir: "fd", dup: "fd", dup2: "fd", ioctl: "fd",
  tty_get: "fd", tty_set: "fd", tty_winsize_get: "fd", tty_winsize_set: "fd",
  win_destroy: "fd", win_set: "fd", win_surface: "fd", win_draw: "fd", win_raise: "fd",
  win_items: "fd", win_menu: "fd",
  dataobj_set: "fd", dataobj_get: "fd", dataobj_offer: "fd", dataobj_open: "fd",
  kill: "pid", waitpid: "pid", setpgid: "pid", getpgid: "pid",
});

/* ── THE STEP LIST'S COLUMNS, AS DATA ───────────────────────────────────────────────────────────
 * A column is a header, a character budget and a function of a step — `top`'s shape, so the header
 * cannot drift from the cell under it. It declares no position: `src/views/columns.mjs` sizes each
 * box from its own `max` and lays them out left to right.
 *
 * `max` IS IN CHARACTERS AND IS NOT DECORATION: the renderer does not clip (see `clipTo`), so a
 * cell longer than its room overruns its neighbour in silence. Measured on a real desktop before
 * these budgets existed: `2340 (enter lost)` ran out of a `RETURN` column priced for 16.5. It is
 * also the box's width, so a `max` wider than the widest cell is paper a reader scans across. */
/* One number per row, and not two. A `STEP` column drew `recordIndex + 1` -- this window's own
   position in its own history -- beside `RECORD`, the kernel's `seq`. The owner read the pair and
   asked what the difference was, which is the reading: the two differ by a constant offset until
   something is lost, so the second column is a figure a reader has to diff to learn anything from,
   and the contiguous one is the half that carries no fact about the system. The cursor's position
   is still drawn, once, in the title (`step N of M`), and a gap is still named in the census loss
   line -- `N went past between captures` -- so neither reading leaves with the column. */
const COLUMNS = [
  {
    head: "RECORD", max: 10, of: (s) => String(s.seq),
    says: "the kernel's own record number, which survives a wrap",
  },
  {
    head: "COMMAND", max: 16, of: (s) => `${s.prog}(${s.pid})`,
    says: "the program and its pid. ? means it has already exited",
  },
  {
    head: "OPERATION", max: 44, of: (s) => s.what,
    says: "the call as code. `return` in front is its exit",
  },
  {
    head: "RETURN", max: 14, of: (s) => s.result,
    says: "what came back. A refusal is named, not numbered",
  },
  {
    head: "us", max: 8, of: (s) => s.took,
    says: "microseconds from enter to return. An em dash is not zero",
  },
];

/* The column boundaries, as seam rows, declared HERE because they are derived from `COLUMNS` and a
   `const` read above its own declaration is a temporal dead zone (constraint 301). The band is the
   column head's row. `src/views/columns.mjs` carries the rest. */
/* The head row is GRABBABLE down to the steps, and DRAWN in down to the rule above them -- the two
   last numbers. A boundary is a divider the full height of the header; it stops above the rule so
   the two marks do not overlap, and the grab zone reaches past it so a press on the rule still
   grabs the boundary. `src/views/seams.mjs` carries why the pair rides the span, and why a column
   boundary carries no grip. */
const COL_BAND = Object.freeze([
  COLHEAD_Y - 3, STEPS_TOP - 1, COLHEAD_Y - 3, STEPS_TOP - 3,
]);
const SEAM_COLS = colSeams(
  COLUMNS,
  (box) => (Number.isFinite(box.right) ? box.right : box.w - PAD - PANE_W - PANE_GAP),
  () => COL_BAND,
  TEXT_PX - 1,
  PAD,
);

/* Every seam this view draws and hit-tests, the two SECTION dividers first so a press where a
   column boundary meets one of their hairlines goes to the section. */
const ALL_SEAMS = Object.freeze([...SEAMS, ...SEAM_COLS]);

/* HOW MANY ROWS ONE DRAW CAN CARRY, derived rather than chosen — `top`'s derivation, for its
   reason: `winDraw` splits a batch at `DL_MAX_OPS` and the kernel refuses a batch whose `DL_TEXT`
   header is parted from its data (constraint 293), so a list over the limit does not scroll, it
   goes BLANK. `CHROME_OPS` covers the clear, the census, the headers, the rules, the clips, the
   right pane's rows, the whole bottom band and the key line, with slack. */
const OPS_PER_ROW = COLUMNS.reduce((n, c) => n + textOpCount(c.max), 0) + 2;
/**
 * THE TIMELINE'S TWO TICK LAYERS, AND WHY THEY ARE IN THE BUDGET RATHER THAN OUTSIDE IT.
 *
 * `CHROME_OPS` used to be 220 "with slack" and the tick layers were not in it, because they were
 * drawn ONE OP PER RECORD. That is bounded by the HISTORY — up to `HISTORY_MAX` — against a batch
 * of `DL_MAX_OPS` = 2043, so at a full history one paint asked for about ten batches' worth.
 *
 * **THE SYMPTOM WAS THE ONE THE COMMENT BELOW PREDICTED, AND IT TOOK A SCREEN RECORDING TO SEE.**
 * The step list went BLANK in the drill-down while the title, the census and the track still drew:
 * everything pushed BEFORE the ticks survived and everything after them was lost. The track's
 * focused-process mark also crept — its right edge sat at a different pixel on each capture —
 * which is the op budget running out at a different record each time, not a moving measurement.
 *
 * SO A TICK LAYER IS BOUNDED BY THE TRACK AND NOT BY THE HISTORY: `tickRuns` collapses records to
 * pixel-column COVERAGE and emits one op per contiguous run, which is what a reader can see anyway.
 * `TICK_OPS_MAX` is the per-layer ceiling and `tickRuns` merges its smallest gaps until it fits,
 * reporting how many it merged rather than silently coarsening.
 */
const TICK_LAYERS = 2;
const TICK_OPS_MAX = 240;
/* The seams are counted with the rest of the chrome and not left to the slack: a batch ONE op over
 * `DL_MAX_OPS` draws nothing at all (constraint 293), so an uncounted hairline blanks the window at
 * the widest row count rather than losing a line. `SEAM_OPS_EACH` is `src/views/seams.mjs`' own
 * figure, derived from what it draws. */
const SEAM_OPS = ALL_SEAMS.length * SEAM_OPS_EACH;
const CHROME_OPS = 220 + TICK_LAYERS * TICK_OPS_MAX + SEAM_OPS;
/** This view's row cap, leaving `reserve` ops for whatever draws after the table. The unified
 *  window passes its tab strip's cost; a standalone command passes nothing. */
export const rowsCapWith = (reserve = 0) => rowsCapFor(CHROME_OPS, OPS_PER_ROW, reserve);
const ROWS_CAP = rowsCapWith(0);

/**
 * WHERE A SET OF RECORDS FALLS ON THE TRACK, AS CONTIGUOUS RUNS OF PIXEL COLUMNS.
 *
 * **BOUNDED BY THE TRACK AND NEVER BY THE HISTORY**, which is the whole point of it: the caller used
 * to push one `DL_FILL_RECT` per matching record, so a full history asked for `HISTORY_MAX` ops
 * against a batch of `DL_MAX_OPS`, and everything pushed after the ticks was lost. A track is at
 * most a few thousand CSS px wide however long the history gets.
 *
 * IT IS ALSO THE HONEST RESOLUTION. Two records that land on one pixel column are one mark to a
 * reader, so drawing them as two ops draws a distinction nobody can see — and 20,000 one-pixel
 * ticks across a 1,300 px track is not a measurement, it is a solid block that flickers.
 *
 * THE MERGE IS REPORTED RATHER THAN SILENT. If the runs exceed `cap` the smallest GAPS close first,
 * since a gap of one pixel is already invisible, and `merged` says how many closed. A view that
 * coarsened its own mark without saying so would be the defect this program exists to show.
 *
 * `keep` decides the layer; it is called once per record and must not allocate.
 */
function tickRuns(records, keep, wCss, off, cap = TICK_OPS_MAX) {
  const n = records.length;
  const width = STRACE_METRICS.trackWidthFor(wCss, off);
  if (!n) return { runs: [], merged: 0 };
  const hit = new Uint8Array(width + 1);
  for (let i = 0; i < n; i += 1) {
    if (!keep(records[i])) continue;
    const col = STRACE_METRICS.xOfStep(i, n, wCss, off) - PAD;
    if (col >= 0 && col <= width) hit[col] = 1;
  }
  const runs = [];
  for (let i = 0; i <= width;) {
    if (!hit[i]) { i += 1; continue; }
    let j = i;
    while (j <= width && hit[j]) j += 1;
    runs.push({ x: PAD + i, w: j - i });
    i = j;
  }
  let merged = 0;
  while (runs.length > cap) {
    let at = 0;
    let best = Infinity;
    for (let k = 0; k + 1 < runs.length; k += 1) {
      const gap = runs[k + 1].x - (runs[k].x + runs[k].w);
      if (gap < best) { best = gap; at = k; }
    }
    const a = runs[at];
    const b = runs[at + 1];
    a.w = b.x + b.w - a.x;
    runs.splice(at + 1, 1);
    merged += 1;
  }
  return { runs, merged };
}

/** How many step rows a client box of `hCss` CSS px fits. The inverse of `DEFAULT_H`. */
const maxRowsFor = (hCss, bandH = LEARN_BAND_H) => Math.max(1, Math.min(ROWS_CAP,
  Math.floor((hCss - STEPS_TOP - bandH - FOOT_H) / ROW_H)));

/** The furthest the step list may scroll, in CSS px: the rows that do not fit and not one more. */
export const maxScrollFor = (n, rowsFit) => Math.max(0, (n - rowsFit) * ROW_H);

/* ── what a key does here ───────────────────────────────────────────────────────────────── */

/** The keys this view answers. `src/views/debugfs.mjs` carries why the binding is data. */
export const KEYS = Object.freeze([
  Object.freeze({ sym: WKEY_RIGHT, verb: "next" }),
  Object.freeze({ sym: WKEY_LEFT, verb: "prev" }),
  Object.freeze({ sym: WKEY_PAGE_DOWN, verb: "pageNext" }),
  Object.freeze({ sym: WKEY_PAGE_UP, verb: "pagePrev" }),
  Object.freeze({ sym: WKEY_HOME, verb: "first" }),
  Object.freeze({ sym: WKEY_END, verb: "last" }),
  Object.freeze({ sym: WKEY_DOWN, verb: "markDown" }),
  Object.freeze({ sym: WKEY_UP, verb: "markUp" }),
  Object.freeze({ byte: " ", verb: "pause" }),
  Object.freeze({ byte: "r", verb: "reread" }),
  Object.freeze({ byte: "\r", verb: "into" }),
  Object.freeze({ byte: "\n", verb: "into" }),
  Object.freeze({ byte: "\u001b", verb: "back" }),
  Object.freeze({ byte: "b", verb: "back" }),
  Object.freeze({ byte: "]", verb: "nextLesson" }),
  Object.freeze({ byte: "[", verb: "prevLesson" }),
  Object.freeze({ byte: "\\", verb: "unpinLesson" }),
]);

/** Which verb an event asks for, or "". A keysym first: the two spaces are disjoint. */
export function verbOf(ev) {
  const sym = keysymOf(ev);
  if (sym) {
    const row = KEYS.find((k) => k.sym === sym);
    return row ? row.verb : "";
  }
  const text = new TextDecoder().decode(keyBytesOf(ev));
  const row = KEYS.find((k) => k.byte === text);
  return row ? row.verb : "";
}

/** The processes alive at the frozen step, in the order the pane draws them. One definition, so the
 *  mark the reader sees and the pid a drill-down opens cannot come apart. */
export const procListAt = (records, step) =>
  [...stateAt(records, step).values()].sort((a, b) => a.pid - b.pid);

/**
 * Which verb a press at `xCss`/`yCss` asks for, or "". Four targets in order: the transport button,
 * the timeline band, the process pane and a table row.
 *
 * `down` SEPARATES A PRESS FROM A HELD BUTTON AND IT IS LOAD-BEARING. Every target here accepts a
 * held button, so a drag goes on working and a timeline can be scrubbed rather than only jumped to
 * -- except the transport, which must take the DOWN only, or one drag across it toggles the tail on
 * every motion sample the queue delivers. `ev.c` carries `event.buttons` (`pointerAt` in
 * src/abi.mjs), so a move with a button still held arrives as a drag with no new event.
 *
 * `st.bandTop` is the bottom band's top edge for the band the CALLER is drawing, which is `--learn`'s
 * taller one or the plain one. It is passed rather than derived because the band's height is the
 * caller's own mode.
 */
export function pressVerb(st, xCss, yCss, down = true) {
  const tableW = st.tableW || TABLE_W;
  /* The seams first, for `src/views/syscount.mjs`' reason: each divider sits over a section's own
     last row or last column, so a row or pane test running first would answer that section's verb
     for every press on the line and the seam could never be grabbed. */
  const seam = seamPressVerb(
    st,
    seamFrameOf({ w: tableW, h: st.viewH || DEFAULT_H, bandH: st.bandH }, st.seamOffset),
    xCss, yCss, down,
  );
  if (seam) return seam;
  if (down && STRACE_METRICS.inTransport(xCss, yCss, tableW, st.seamOffset)) return "pause";
  if (yCss >= CENSUS_H && yCss < STEPS_TOP - COLHEAD_H
      && xCss >= PAD - 4
      && xCss <= PAD + STRACE_METRICS.trackWidthFor(tableW, st.seamOffset) + 4) {
    return `stepTo:${STRACE_METRICS.stepAtX(xCss, st.records.length, tableW, st.seamOffset)}`;
  }
  if (st.mode === "steps" && xCss >= STRACE_METRICS.paneLeftFor(tableW, st.seamOffset) - PANE_GAP
      && yCss < (st.bandTop || 0)) {
    /* The pane's own line stepping -- the first process row sits one line below the heading plus
     * its 2 px gap -- so a press lands on the line it looks like it lands on. */
    const n = Math.floor((yCss - (CENSUS_H + 6 + LESSON_LEAD + 2)) / LESSON_LEAD);
    return n >= 0 && n < procListAt(st.records, st.step).length ? `markTo:${n}` : "";
  }
  if (yCss < STEPS_TOP || yCss >= STEPS_TOP + st.maxRows * ROW_H) return "";
  const rows = visibleIn(st.records, st);
  const i = STRACE_METRICS.rowAt(yCss, st.scroll);
  return i >= 0 && i < rows.length ? `stepTo:${rows[i]}` : "";
}

/**
 * `verb` applied to `st`, the caller's own state object and the only thing mutated.
 *
 * `st` carries `{records, step, mode, intoPid, filterPid, paneCursor, scroll, maxRows,
 * pinnedSubject, lessonScroll, subjectOrder, account}`.
 *
 * THREE THINGS COME BACK FOR THE CALLER AND NONE IS DONE HERE, because each is a capability a view
 * may not hold: `anatomy` is a `/proc` read, `snapshot` is a trace read, and `tail` toggles a
 * sampling loop that owns a clock. `changed` is whether the picture moved.
 */
/** The verb a RELEASE asks for, which is the only thing that ends a seam drag. See
 *  `seamPressVerb` in `src/views/seams.mjs` for why the drag is sticky. */
export function releaseVerb(st) {
  return st.seamHeld ? "seamDrop" : "";
}

export function applyVerb(st, verb) {
  /* The seam verbs are `src/views/seams.mjs`' and are answered there, so the four views do not
     carry four copies of what a drag is. It returns `null` for anything that is not one. */
  const seam = applySeamVerb(st, verb);
  if (seam) return seam;
  const none = { changed: false, anatomy: false, snapshot: false, tail: false };
  const moved = (anatomy = true) => ({ changed: true, anatomy, snapshot: false, tail: false });
  const rows = () => visibleIn(st.records, st);
  const clamp = (v) => Math.min(Math.max(0, v), maxScrollFor(rows().length, st.maxRows));
  const setScroll = (v) => {
    st.scroll = v;
    if (st.account) {
      st.account.scrollCss = v;
      st.account.firstRow = STRACE_METRICS.firstRowAt(v);
    }
  };
  const setLessonScroll = (v) => {
    st.lessonScroll = Math.max(0, v);
    if (st.account) st.account.lessonScroll = st.lessonScroll;
  };
  const ensureVisible = (i) => {
    const top = i * ROW_H;
    if (top < st.scroll) setScroll(clamp(top));
    else if (top + ROW_H > st.scroll + st.maxRows * ROW_H) {
      setScroll(clamp(top + ROW_H - st.maxRows * ROW_H));
    }
  };
  const moveStep = (delta) => {
    const list = rows();
    if (!list.length) return none;
    let at = list.indexOf(st.step);
    if (at < 0) {
      /* THE CURSOR IS OUTSIDE THE FILTER, so a step moves it to the first visible record rather
       * than refusing: entering a drill-down from a record of another process must land
       * somewhere. */
      at = 0;
      st.step = list[0];
    } else {
      const to = Math.max(0, Math.min(list.length - 1, at + delta));
      if (to === at) return none;
      at = to;
      st.step = list[at];
    }
    ensureVisible(at);
    setLessonScroll(0);
    return moved();
  };
  const setStepTo = (recordIndex) => {
    const list = rows();
    const at = list.indexOf(recordIndex);
    if (at < 0 || st.step === recordIndex) return none;
    st.step = recordIndex;
    ensureVisible(at);
    setLessonScroll(0);
    return moved();
  };
  const stepLesson = (delta) => {
    const order = st.subjectOrder || [];
    if (!order.length) return none;
    if (!st.pinnedSubject) {
      st.pinnedSubject = delta > 0 ? order[0] : order[order.length - 1];
    } else {
      const at = order.indexOf(st.pinnedSubject);
      st.pinnedSubject = order[(at + delta + order.length) % order.length];
    }
    setLessonScroll(0);
    return moved();
  };
  if (verb.startsWith("stepTo:")) return setStepTo(Number(verb.slice(7)));
  if (verb.startsWith("markTo:")) {
    const to = Number(verb.slice(7));
    if (to === st.paneCursor || to < 0 || to >= procListAt(st.records, st.step).length) return none;
    st.paneCursor = to;
    return { changed: true, anatomy: false, snapshot: false, tail: false };
  }
  switch (verb) {
    case "next": return moveStep(1);
    case "prev": return moveStep(-1);
    case "pageNext": return moveStep(st.maxRows);
    case "pagePrev": return moveStep(-st.maxRows);
    case "first": {
      const list = rows();
      return list.length ? setStepTo(list[0]) : none;
    }
    case "last": {
      const list = rows();
      return list.length ? setStepTo(list[list.length - 1]) : none;
    }
    case "markDown":
    case "markUp": {
      /* UP AND DOWN MOVE THE **PROCESS** MARK, NOT THE STEP, and that is the drill-down's whole
       * affordance: left/right walk TIME and up/down walk the processes alive at this moment in it.
       * In PROCESS mode there is one process, so they step instead. */
      const d = verb === "markDown" ? 1 : -1;
      if (st.mode === "process") return moveStep(d);
      const n = procListAt(st.records, st.step).length;
      const to = Math.max(0, Math.min(n - 1, st.paneCursor + d));
      if (to === st.paneCursor) return none;
      st.paneCursor = to;
      return { changed: true, anatomy: false, snapshot: false, tail: false };
    }
    case "into": {
      /* GO INTO THE MARKED PROCESS -- the owner's second sentence. `procListAt` is what the pane
       * drew, so the mark and the pid cannot come apart. */
      if (st.mode !== "steps") return none;
      const pick = procListAt(st.records, st.step)[st.paneCursor];
      if (!pick) return none;
      st.mode = "process";
      st.intoPid = pick.pid;
      const list = rows();
      if (list.length && !list.includes(st.step)) st.step = list[list.length - 1];
      setScroll(clamp(maxScrollFor(list.length, st.maxRows)));
      return moved();
    }
    case "back":
      if (st.mode !== "process") return none;
      st.mode = "steps";
      st.intoPid = 0;
      setScroll(clamp(st.scroll));
      return moved();
    case "nextLesson": return stepLesson(1);
    case "prevLesson": return stepLesson(-1);
    case "unpinLesson":
      if (!st.pinnedSubject) return none;
      st.pinnedSubject = "";
      setLessonScroll(0);
      return moved();
    case "pause":
      return { changed: false, anatomy: false, snapshot: false, tail: true };
    case "reread":
      return { changed: false, anatomy: false, snapshot: true, tail: false };
    default: return none;
  }
}

/** How many characters of MONOSPACE text fit `wCss` CSS px at `sizeCss`. The one wrap arithmetic,
 *  and it is ratio-free because `MONO_ADVANCE_PER_PX` is (see its docstring in `src/abi.mjs`).
 *  Re-exported under the name this program's callers already use; the definition moved to
 *  `src/abi.mjs` when `src/views/syscount.mjs` became its second reader. */
export const monoFit = abiMonoFit;

/** `text` truncated to `cols` characters, with three dots where it was cut. The definition and the
 *  measurement behind it are in `src/abi.mjs`, which is where it moved when
 *  `src/views/syscount.mjs` became its second reader. */
const clipTo = abiClipTo;

/** How many lesson prose lines the bottom band shows. DERIVED, so `BOTTOM_H` is the only number to
 *  change: FIVE of the band's lines are chrome — the anatomy line, the subject-and-verdict line,
 *  the citations, "try it" and the line counter — and the prose gets the rest. Getting this wrong
 *  does not throw; it draws prose over the "try it" line, which is why it is spelled out.
 *
 *  IT IS DECLARED ABOVE `STRACE_METRICS`, WHICH PUBLISHES IT, and that is constraint 301 and not a
 *  preference: a `const` read by an object literal above its own declaration is a temporal dead
 *  zone, which `node --check` parses happily and which throws at module load. */
export const LESSON_LEAD = 14;
const LESSON_CHROME_LINES = 5;
export const LESSON_LINES = Math.max(1,
  Math.floor((LEARN_BAND_H - LESSON_CHROME_LINES * LESSON_LEAD - 6) / LESSON_LEAD));

/**
 * GREEDY WORD WRAP to `cols` characters. A word longer than the line is broken rather than allowed
 * to overrun, because the renderer does not wrap and a run drawn past the edge is a line a reader
 * cannot see. Returns an array of lines.
 *
 * **A PARAGRAPH IS SEPARATED BY A BLANK LINE AND NOT BY EVERY NEWLINE, AND THE DIFFERENCE WAS
 * MEASURED ON THE SHIPPED CORPUS.** The lesson files are hard-wrapped at 93-100 columns, as every
 * authored file in this repository is, and the pane's own width is 94 — so splitting on `\n`
 * re-wrapped each physical line into a full line plus a 5-to-7 character remnant. Measured on
 * `windows-are-files.txt`: 43 lines of 91, 7, 91, 7, 91, 7, 50, 0, 89, 7, 94, 5 … so the viewport
 * showed about four lines of prose and four orphans. Joining a paragraph's physical lines before
 * wrapping is what makes the file's own line breaks invisible to the reader.
 */
export function wrap(text, cols) {
  const out = [];
  /* SPLIT ON BLANK LINES. `\n\s*\n` and not `\n\n`, because a "blank" line in an authored file may
   * carry trailing spaces, and one that did would otherwise glue two paragraphs together. */
  for (const block of String(text).split(/\n\s*\n/)) {
    if (!block.trim()) continue;
    // A BLANK LINE BETWEEN PARAGRAPHS AND NEVER BEFORE THE FIRST, so the pane opens on prose
    // rather than on an empty row and two paragraphs do not run together mid-viewport.
    if (out.length) out.push("");
    // THE PHYSICAL LINE BREAKS GO FIRST. Everything after this is one stream of words.
    const para = block.replace(/\s*\n\s*/g, " ").trim();
    if (!para) continue;
    let line = "";
    for (const word of para.split(/\s+/)) {
      if (!word) continue;
      if (!line.length) line = word;
      else if (line.length + 1 + word.length <= cols) line += ` ${word}`;
      else { out.push(line); line = word; }
      while (line.length > cols) {
        out.push(line.slice(0, cols));
        line = line.slice(cols);
      }
    }
    if (line.length) out.push(line);
  }
  return out;
}

/**
 * `key:\tvalue` lines into an object, which is the shape `/proc/<pid>/status` and a lesson file are
 * both written in — `src/kernel/procfs.mjs` chose it so "grep needs no parser".
 *
 * IT STOPS AT THE FIRST BLANK LINE AND RETURNS THE REST AS `body`, which is the one thing it adds
 * over `src/bin/top.mjs`' `parseStatus`: a `/proc` file is all header and a lesson file is a header
 * and then prose. A `/proc` read through this gets an empty body and is unaffected.
 */
export function parseKeyed(text) {
  const head = Object.create(null);
  const lines = String(text).split("\n");
  let at = 0;
  for (; at < lines.length; at += 1) {
    const line = lines[at];
    if (!line.trim()) { at += 1; break; }
    const cut = line.indexOf(":");
    if (cut < 0) continue;
    head[line.slice(0, cut).trim()] = line.slice(cut + 1).trim();
  }
  return { head, body: lines.slice(at).join("\n").trim() };
}

/**
 * THE RENDERED TRACE, PARSED BACK. `renderTrace` writes seven `key:\tvalue` header lines and then
 * one tab-separated row per record: `seq pid nr name kind r0 extra t`.
 *
 * IT PARSES THE SERVED TEXT AND NEVER A STRUCTURE, because the text is the only thing a process can
 * see — which is also what makes this program evidence about the boundary rather than a view with a
 * private channel.
 */
export function parseTrace(text) {
  const head = Object.create(null);
  const rows = [];
  for (const line of String(text).split("\n")) {
    if (!line) continue;
    const parts = line.split("\t");
    if (parts.length === 2 && parts[0].endsWith(":")) {
      head[parts[0].slice(0, -1)] = parts[1];
      continue;
    }
    if (parts.length < 8) continue;
    rows.push({
      seq: Number(parts[0]), pid: Number(parts[1]), nr: Number(parts[2]), name: parts[3],
      kind: parts[4], r0: Number(parts[5]), extra: Number(parts[6]), t: Number(parts[7]),
    });
  }
  return { head, rows };
}

/**
 * ENTER/EXIT RECORDS INTO DURATIONS, SO AN EXIT CAN CARRY THE `us` IT TOOK.
 *
 * It is NOT the display unit — a step is a RECORD, see the header — but a pair is the only thing a
 * duration can be computed from, so this walk exists to hand each exit its figure and to count the
 * records a window could not account for. `tookAt` is aligned with `rows` BY INDEX, which is what
 * lets the draw loop stay a map over records.
 *
 * IT ALSO HANDS EACH EXIT ITS CALL'S FIRST ARGUMENT, as `arg0At`, for the same reason and off the
 * same join. **An exit record does not carry `a0`**: `src/kernel/kernel.mjs`' `reply` writes `r0`
 * and the reply length into those two fields, so the fd a `read` was issued on exists only on the
 * enter record. Without this a return row could name no argument and `return read` would be the
 * most any exit could say, however many reads were open. An ENTER's entry stays `null` because the
 * record carries its own `r0`, and `sentenceFor` reads it from there rather than from here — one
 * value, one source. An ORPHAN exit keeps `null` and is drawn unnamed, which is the honest answer:
 * the window never saw the call being made.
 *
 * THE JOIN IS `(pid, nr)` AND NOT `callid`, BECAUSE THE RENDERED ROW HAS NO `callid` — the 32-byte
 * record carries `TR_CALLID` and `renderTrace` does not print it. It is correct for every overlap
 * this kernel can produce (a process is parked in the one call it issued, which is the same fact
 * `stateAt` rests on) and it is the one assumption here that a change elsewhere could break
 * silently, which is why it is written down.
 *
 * `naive` IS THE NEGATIVE CONTROL AND NOT A MODE. It dates an orphan from the window's start stamp,
 * which the probe measured as producing `0.0 us` — a call that reads as instantaneous.
 */
export function pairCalls(rows, { naive = false } = {}) {
  const open = new Map();
  const t0 = rows.length ? rows[0].t : 0;
  const tookAt = new Array(rows.length).fill(null);
  const arg0At = new Array(rows.length).fill(null);
  let orphanExits = 0;
  let orphansDated = 0;
  /** Exits whose stamp did not advance on their enter's, so the pair is not a duration. Counted
   *  apart from `orphanExits`: that is a record the window never saw, this is a record it saw and
   *  could not price. */
  let unstamped = 0;
  let inflight = 0;

  rows.forEach((r, i) => {
    const key = `${r.pid}:${r.nr}`;
    if (r.kind === "enter") {
      open.set(key, { at: i, t: r.t, r0: r.r0 });
      inflight += 1;
      return;
    }
    const had = open.get(key);
    if (!had) {
      orphanExits += 1;
      if (naive) {
        tookAt[i] = (r.t - t0) * 1000;
        orphansDated += 1;
      }
      return;
    }
    open.delete(key);
    inflight -= 1;
    arg0At[i] = had.r0;
    /* The pair is only a duration where the exit's stamp advanced, which is
       `src/views/syscount.mjs`' own test at the same join, and the guard this function shipped
       without. `reply` used to write
       the call's ENTRY time into its exit record, so this differenced a value against itself and
       every cell read `0.0 us` -- the exact figure `naive` above exists to demonstrate, so the
       honest branch and its own negative control had identical output and no clause could tell them
       apart. The kernel now stamps its exits (`src/kernel/kernel.mjs`' `reply`); the guard stays,
       because what it reports in that world is "not measured" and not a plausible zero. */
    if (r.t > had.t) tookAt[i] = (r.t - had.t) * 1000;
    else unstamped += 1;
  });

  return {
    tookAt, arg0At, orphanExits, orphansDated, unstamped, inflight: Math.max(0, inflight),
  };
}

/** What a pid with no name reads. One spelling, so the table and the pane agree. Declared ABOVE its
 *  readers: a `const` below the function that names it is only safe while nothing calls that
 *  function at module scope, which is a property of the callers and not of this file (301). */
export const UNKNOWN_PROG = "?";

/**
 * **The program behind a pid, after the process is gone.**
 *
 * The history outlives the snapshot. `records` only ever grows -- the program keeps what it has
 * seen and appends what is new, bounded by `HISTORY_MAX` -- while `procs` is a fresh reading of
 * `/proc` per sample. So a name resolved at DRAW time is resolved against a snapshot that no
 * longer has a row for any process that has since exited, and every record belonging to one reads
 * `?`. The longer a window stays open the larger that share, which is what a reader sees as an
 * empty column.
 *
 * Resolving at CAPTURE fixes it for one reason: when a record is first folded, the process that
 * issued it is usually still alive, so its name is in that sample's `procs`. The cost is one Map
 * entry per pid ever seen, against a history already bounded.
 *
 * One definition for two programs. `src/bin/strace.mjs` and `src/bin/inspect.mjs` each had their
 * own three-line `progOf` closing over their own `procs`, which is the shape a fix lands in one of.
 *
 * A pid that was ALREADY gone when its first record arrived still answers `?`, and should: that is
 * an honest unknown rather than a guess, and it is rare.
 */
export function rememberProgs(seen, procs) {
  if (!procs) return seen;
  for (const [pid, row] of procs) {
    if (row && typeof row.prog === "string" && row.prog) seen.set(pid, row.prog);
  }
  return seen;
}

/** The name, live snapshot first and the remembered one behind it. `UNKNOWN_PROG` and not an empty
 *  string: a blank cell is indistinguishable from a column that drew nothing. */
export function progOfIn(seen, procs, pid) {
  const row = procs && procs.get(pid);
  if (row && row.prog) return row.prog;
  return seen.get(pid) || UNKNOWN_PROG;
}

/**
 * **WHAT EVERY PROCESS IS DOING AT STEP `i`, RECONSTRUCTED FROM THE RECORDS.**
 *
 * This is the function the owner's ask turns on — *"go into a given process and see what is running
 * in it at any given step"* — and it is a REPLAY and not a sample: walk records 0..i, and a process
 * is INSIDE a call if its last record was an `enter` that no `exit` has closed.
 *
 * IT RESTS ON ONE FACT ABOUT THIS KERNEL: a process issues one syscall at a time, because it is
 * parked in the one it issued (`src/libos/syscall.mjs`). That is what makes "the call it is inside"
 * a single value rather than a stack, and it is the same assumption `pairCalls`' `(pid, nr)` join
 * makes — so if it ever stops being true, both read wrong together and this says so.
 *
 * IT COSTS NO SYSCALLS. Every step is arithmetic over bytes already in hand, which is the whole
 * difference between a frozen snapshot and the refreshing version this replaced: a reader browsing
 * does not perturb what they are browsing.
 *
 * `sinceStep` IS WHAT MAKES A PARKED CALL LEGIBLE: "inside `read` since step 86" at step 91 is five
 * steps of a process waiting, which is most of what a blocking system does and what a call-per-row
 * view draws as one line.
 */
export function stateAt(rows, i) {
  const byPid = new Map();
  const upto = Math.min(i, rows.length - 1);
  for (let n = 0; n <= upto; n += 1) {
    const r = rows[n];
    let row = byPid.get(r.pid);
    if (!row) {
      row = { pid: r.pid, inside: null, nr: -1, sinceStep: -1, calls: 0, errors: 0, records: 0 };
      byPid.set(r.pid, row);
    }
    row.records += 1;
    if (r.kind === "enter") {
      row.inside = r.name;
      row.nr = r.nr;
      row.sinceStep = n;
      row.calls += 1;
    } else {
      row.inside = null;
      row.nr = -1;
      row.sinceStep = -1;
      if (r.r0 < 0) row.errors += 1;
    }
  }
  return byPid;
}

/**
 * ONE RECORD AS A CALL: `{what, result, took, failed, entering}`.
 *
 * **HUMAN READABLE IS THE WHOLE REQUIREMENT HERE**, and the first version of this window failed it:
 * it drew `SEQ PID NR NAME KIND R0 EXTRA T` as seven numeric columns, which is the record's layout
 * and not a reading of it. A reader should not have to know that `kind: 2` is an exit or that a
 * negative `r0` is an errno.
 *
 * **IT IS WRITTEN AS CODE AND NOT AS PROSE ABOUT CODE**, which is the owner's own correction: this
 * drew `calls read(fd 7)` and `read returns`, a sentence with the call quoted inside it. A reader
 * of a trace already knows what a syscall is and reads a list of them, so the narrating verb was
 * six characters of the `OPERATION` budget spent on telling them. An enter is now the call as it
 * would be written — `read(fd 7)` — and an exit is that call with `return` in front of it.
 *
 * `return` is the one word left, and it is load-bearing rather than decorative. The two records
 * of one call are two rows a reader steps between one at a time, so they MUST NOT read alike; the
 * colour says so too (an enter is amber), but a colour is not a reading and `--text` has none.
 *
 * An argument is named only where `ARG0_IS` knows what it is, on both halves. An enter reads its
 * own `r0`; an exit reads `arg0`, which is `pairCalls`' `arg0At` for that record, because an exit
 * record carries the RETURN in `r0` and the first argument nowhere. `arg0` absent — an orphan
 * exit, or a caller with no pairing to offer — drops the argument and never guesses one.
 *
 * An EXIT says what came back, with an errno BY NAME out of the ABI's own table. A figure that was
 * not measured is the unknown mark and never a zero.
 */
export function sentenceFor(r, took, arg0 = null) {
  if (r.kind === "enter") {
    const names = ARG0_IS[r.name];
    const what = names ? `${r.name}(${names} ${r.r0})` : r.name;
    /* `IN CALL` AND NOT `...`, BECAUSE `clipTo` ALREADY SPENDS `...` ON TRUNCATION. An enter whose
     * exit is not in this window read as three dots in a column whose neighbours were also
     * truncated with three dots, so the one glyph meant both "no return seen" and "there is more
     * text here". It says what it means now: no exit record for this call is in the window, which
     * covers a call still running and a call whose exit was missed — two causes a reader cannot
     * distinguish from a record and which this field must therefore not claim to. */
    return { what, result: "in call", took: UNKNOWN_CELL, failed: false, entering: true };
  }
  /* AN EXIT'S `r0` IS THE RETURN, AND A NEGATIVE ONE IS `-errno`. `errName` is the ABI's own table,
   * so a refusal reads `EROFS` and not `-69` — and the numbers here are WASI preview1's and not
   * Linux's, which is exactly why no caller may spell one. */
  const failed = r.r0 < 0;
  const names = ARG0_IS[r.name];
  return {
    what: names && arg0 !== null ? `return ${r.name}(${names} ${arg0})` : `return ${r.name}`,
    result: failed ? errName(-r.r0) : String(r.r0),
    took: took === null ? UNKNOWN_CELL : took.toFixed(1),
    failed,
    entering: false,
  };
}

/**
 * THIS PROGRAM'S GEOMETRY AND ITS ALGORITHMS, EXPORTED, IN CSS PIXELS — for the reason
 * `FILES_METRICS` and `TOP_METRICS` are: a driver outside the process has to know where a row is,
 * and a copy of these numbers is a copy that drifts.
 *
 * `rowAt` is the declared inverse of `rowTopAt` and takes the same scroll offset, so a driver that
 * aims at step N of a scrolled list MUST use the offset the program reports (`scrollCss` in its
 * account) rather than assume 0.
 *
 * `stateAt`, `pairCalls`, `parseTrace`, `wrap` AND `sentenceFor` ARE HERE BECAUSE A CLAUSE MUST NOT
 * RESTATE THEM. A check that wrote its own state reconstruction would assert its own belief about
 * what a process is doing; one that wrote its own sentence would assert its own belief about what
 * human-readable means.
 */
export const STRACE_METRICS = Object.freeze({
  CENSUS_H, COLHEAD_H, STEPS_TOP, ROW_H, LEARN_BAND_H, PLAIN_BAND_H, FOOT_H, PAD, TABLE_W,
  /* THE BAND BASELINES, EXPORTED so a check can assert the bands do not overlap without
     re-deriving them. The collision this closes was found by a reader watching a screen
     recording, which is the most expensive instrument available. */
  TITLE_Y, STATS_Y, CENSUS_Y, COLHEAD_Y, TIMELINE_H, TEXT_PX_TITLE: TEXT_PX + 1,
  TRANSPORT_W, TRANSPORT_H, TICK_OPS_MAX, TICK_LAYERS, CHROME_OPS, OPS_PER_ROW,
  PANE_W, PANE_GAP,
  ROWS_WANTED, ROWS_CAP, DEFAULT_H, TEXT_PX, UNKNOWN_CELL, NO_SELECTION,
  TRACE_PATH, MONO_ADVANCE_PER_PX, LESSON_LINES, LESSON_LEAD,
  rowTop: (i) => STEPS_TOP + i * ROW_H,
  rowMid: (i) => STEPS_TOP + i * ROW_H + ROW_H / 2,
  rowTopAt: (i, scroll = 0) => STEPS_TOP + i * ROW_H - scroll,
  rowMidAt: (i, scroll = 0) => STEPS_TOP + i * ROW_H + ROW_H / 2 - scroll,
  rowAt: (yCss, scroll = 0) => Math.floor((yCss + scroll - STEPS_TOP) / ROW_H),
  firstRowAt: (scroll = 0) => Math.max(0, Math.floor(scroll / ROW_H)),
  maxRows: maxRowsFor,
  maxScroll: (n, hCss, bandH = LEARN_BAND_H) => maxScrollFor(n, maxRowsFor(hCss, bandH)),
  /** Where the bottom band starts, given the live client height and WHICH band is in play — the
   *  boundary a wheel's aim is tested against to decide which region it scrolls. `bandH` defaults
   *  to the LEARN band, because that is the view the registered proofs assert in. */
  /** Where the bottom band begins, given the box, which band is drawn, and what a reader has
   *  dragged. Derived from the seam frame and not beside it: two derivations of one divider is how
   *  the hairline and the sections it separates come apart. */
  bottomTopFor: (hCss, bandH = LEARN_BAND_H, off) =>
    seamFrameOf({ w: TABLE_W, h: hCss, bandH }, off)[0].pos,
  /** Where the right-hand pane starts, given the live grid width. */
  paneLeftFor: (wCss, off, hCss = DEFAULT_H, bandH = LEARN_BAND_H) =>
    seamFrameOf({ w: Math.max(TABLE_W, wCss), h: hCss, bandH }, off)[1].pos + PANE_GAP / 2,
  SEAMS, SEAM_FLOOR,
  /* The column boundaries and each column's character budget, published for a driver. */
  ALL_SEAMS, COL_BAND, COL_MIN_GAP, COL_MIN_CHARS,
  /* Floored at `TABLE_W`, for the reason `seamFrameFor` below floors there and `render` floors its
     own `gridW`: a budget resolved against an unfloored width and a frame resolved against a
     floored one are two readings of two different tables, and the hairline then sits away from the
     column edge it divides. `src/views/syscount.mjs`' own row carries the measurement. */
  colBudgetFor: (wCss, hCss, off) =>
    colFrameOf({ w: Math.max(TABLE_W, wCss), h: hCss }, off),
  /** Both dividers, their positions and their bounds, resolved against one box. The hit test, the
   *  drawing and every geometry above read this one answer. */
  seamFrameFor: (wCss, hCss, off, bandH = LEARN_BAND_H) =>
    seamFrameOf({ w: Math.max(TABLE_W, wCss), h: hCss, bandH }, off),
  /* ── THE TIMELINE, IN BOTH DIRECTIONS, AND THE INVERSE HOLDS ONE WAY ROUND ──────────────────
   * `xOfStep` DRAWS the thumb and `stepAtX` reads a SCRUB, which is the pairing this project
   * requires of any geometry a gesture touches (`FILES_METRICS`' `itemBox`/`itemAtPoint`,
   * `crumbSegments`/`crumbHit`). **THEY ARE NOT INVERSES IN BOTH DIRECTIONS AND SAYING SO WOULD BE
   * WRONG**, which was measured rather than reasoned:
   *
   *   `x -> step -> x -> step` IS STABLE FOR EVERY PIXEL OF THE TRACK, at every history size —
   *   467 of 467 pixels at 500 records, 987 of 987 at 20,000. That is the property a scrub needs:
   *   pressing one pixel twice lands on one step, and the thumb drawn for that step reads back as
   *   the same step.
   *
   *   `step -> x -> step` IS EXACT ONLY WHILE THE STEPS FIT THE TRACK. 50 records over a 466 px
   *   track: 50 of 50. **20,000 records over a 986 px track: 987 of 20,000** — because a bar
   *   cannot address more records than it has pixels. So the bar is for REACHING A MOMENT and the
   *   arrow keys are for reaching a RECORD, and a reader who needs the exact one steps to it.
   *
   * A ONE-RECORD HISTORY HAS NO SPAN, so `xOfStep` puts it at the left edge rather than dividing
   * by zero — and `stepAtX` CLAMPS and ROUNDS, because a press owes an answer for every pixel of
   * the track (`cellAtPoint`'s rule, and its reason for rounding rather than flooring). */
  TIMELINE_H,
  timelineTopFor: () => CENSUS_H,
  /** Where the step list's own right edge is, which is the pane seam less the gutter. Every
   *  geometry below reads THIS and never `PANE_W`: the pane is draggable, so a second expression
   *  spelling the constant width reports the undragged edge forever. Measured before the fix —
   *  at `w = 900` a pane dragged 150 px left leaves the table's edge at 474 and the timeline, the
   *  ticks, the thumb and the transport button all at 624, so the track ran under the pane and the
   *  button sat inside it (`bench/seams/probe.mjs`, `--control track-ignores-the-seam`). */
  tableRightFor: (wCss, off) => STRACE_METRICS.paneLeftFor(wCss, off) - PANE_GAP,
  trackWidthFor: (wCss, off) => Math.max(1, STRACE_METRICS.tableRightFor(wCss, off) - PAD),
  /**
   * THE PAUSE/PLAY BOX, AND ITS HIT TEST, AS A DECLARED PAIR.
   *
   * The owner asked for *"a pause/play button for starting and stopping live tail"*, so it is a
   * BOX a press can land in and not only a key — and the box and the test come from one expression,
   * because a control drawn in one place and hit-tested in another is a live-looking button that
   * does nothing, which this project treats as the defect (`CLAUDE.md` §Deliberate decisions).
   *
   * It sits on the TITLE row at the list's right edge. That row is the only one with room: the
   * accounting line and the census fill their own, and the timeline band belongs to the track,
   * whose width `xOfStep` and `stepAtX` are both derived from — moving its right edge would move
   * every tick and every scrub answer with it.
   */
  transportBoxFor: (wCss, off) => {
    const right = STRACE_METRICS.tableRightFor(wCss, off);
    return {
      x: right - TRANSPORT_W, y: TITLE_Y - 1, w: TRANSPORT_W, h: TRANSPORT_H,
    };
  },
  inTransport: (xCss, yCss, wCss, off) => {
    const b = STRACE_METRICS.transportBoxFor(wCss, off);
    return xCss >= b.x && xCss <= b.x + b.w && yCss >= b.y && yCss <= b.y + b.h;
  },
  xOfStep: (i, n, wCss, off) => {
    const w = STRACE_METRICS.trackWidthFor(wCss, off);
    return n <= 1 ? PAD : PAD + Math.round((i / (n - 1)) * w);
  },
  stepAtX: (xCss, n, wCss, off) => {
    const w = STRACE_METRICS.trackWidthFor(wCss, off);
    if (n <= 1) return 0;
    return Math.max(0, Math.min(n - 1, Math.round(((xCss - PAD) / w) * (n - 1))));
  },
  COLUMNS, ARG0_IS,
  columnOfX: (xCss, right) => colOfX(COLUMNS, right, TEXT_PX - 1, xCss, PAD),
  monoFit, clipTo, wrap, parseTrace, parseKeyed, pairCalls, stateAt, sentenceFor,
  /* THE VERDICT TABLE AS AN ACCESSOR AND NOT AS A VALUE, because this object is FROZEN AT MODULE
   * LOAD and the scheme is not. `bindPalette` rebuilds `VERDICTS`, so a shorthand property here
   * would hold the table the FIRST scheme built and every verdict would be inked for the scheme
   * the program started in. A getter reads the live binding and leaves `www/m32.html` and
   * `bench/m32-strace/probe.mjs` reading `STRACE_METRICS.VERDICTS` exactly as they already do —
   * `src/bin/files.mjs`' `bandColours` is the same fix, as a function because its readers were
   * new. `HONESTIES` is a frozen list of words and carries no colour, so it stays a value. */
  get VERDICTS() { return VERDICTS; },
  HONESTIES,
});

/**
 * EVERY LESSON IN THE BASE, AND THE SYSCALL MAP DERIVED FROM THEM. Read once at startup: the lesson
 * corpus is on a read-only provider mount (`src/kernel/providerfs.mjs`), so re-reading it would
 * spend calls on bytes that cannot have changed.
 *
 * A FILE THAT WILL NOT PARSE IS SKIPPED AND COUNTED, never fatal — `std.parseDesktopEntry`'s rule
 * and the spec's behind it: a reader walking a directory of entries must skip a bad one and keep
 * going. `lessons.bad` is what says it happened, so a corpus half-installed is visible rather than
 * silently thin.
 */
export function readLessons(env) {
  const dir = env.std.LESSON_DIR;
  const names = env.std.listDir(env, dir);
  if (typeof names === "number") {
    return { bySubject: new Map(), byNr: new Map(), bad: 0, dir, errno: names };
  }
  const bySubject = new Map();
  const byNr = new Map();
  let bad = 0;
  for (const entry of names) {
    if (!/\.txt$/.test(entry.name)) continue;
    /* THROUGH `std.lessonPathFor` AND NOT BY INTERPOLATION, which makes that function's own claim
     * to be "the ONE place a program spells a path under `LESSON_DIR`" true rather than
     * aspirational. The stem is the filename's, because the `subject:` INSIDE the file is prose. */
    const stem = entry.name.replace(/\.txt$/, "");
    const text = env.std.readFileText(env, env.std.lessonPathFor(stem));
    if (typeof text === "number") { bad += 1; continue; }
    const { head, body } = parseKeyed(text);
    /* THE THREE REQUIRED FIELDS, AND A FILE MISSING ONE IS SKIPPED. `subject` is the key, `verdict`
     * is the claim about the system and `honesty` the claim about the view — a lesson without both
     * of the last two is exactly what `docs/LEARNING-MODE.md` §2 forbids, a view that does not say
     * what kind of view it is. Refusing it is cheaper than rendering it with a default, which would
     * put the word "instrumented" under a page nobody vouched for. */
    if (!head.subject || !head.honesty || !head.verdict) { bad += 1; continue; }
    if (!VERDICTS[head.verdict] || !HONESTIES.includes(head.honesty)) { bad += 1; continue; }
    const lesson = {
      file: env.std.lessonPathFor(stem),
      subject: head.subject,
      verdict: head.verdict,
      honesty: head.honesty,
      reads: head.reads || "",
      constraints: head.constraints || "",
      check: head.check || "",
      try: head.try || "",
      ostep: head.ostep || "",
      body,
    };
    bySubject.set(lesson.subject, lesson);
    /* THE MAP IS BUILT FROM THE FILE'S OWN `calls:` FIELD, so this program holds no syscall table.
     * A name the ABI does not know is skipped and counted: a lesson claiming a call that does not
     * exist is a stale lesson, and silently indexing it under nothing would hide that. */
    for (const want of String(head.calls || "").split(",")) {
      const callName = want.trim();
      if (!callName) continue;
      const nr = SYS_NAME.indexOf(callName);
      if (nr < 0) { bad += 1; continue; }
      byNr.set(nr, lesson);
    }
  }
  return { bySubject, byNr, bad, dir, errno: 0 };
}

/**
 * THE DRAWING, AS A TOTAL FUNCTION OF A STATE RECORD. It returns a display list and performs no
 * syscall, so the standalone program and the unified window draw the same picture from the same
 * expression and neither owns it. THE CALLER DRAWS: `render` must not know which window it is for.
 *
 * EVERY FIELD IS REQUIRED and there are no defaults. A missing one is a throw at the first read
 * rather than a panel drawn from `undefined` -- and a missing one is exactly what shipped when
 * `wchan` was split, so this is not a hypothetical (446).
 */
/**
 * THE ANATOMY PANE'S READING: the kernel structure the step's call touched, out of `/proc`.
 *
 * The PATH comes from the lesson's `reads:` field with `<pid>` substituted, so no program and no
 * view holds a map from a syscall to a kernel structure -- the corpus does, beside the prose that
 * explains it.
 *
 * THE RECORD AND THE LESSON ARRIVE AS VALUES. `readAnatomy` was a closure over `records`, `step`
 * and `lessonAt`, and injecting that closure would hand a view a function closed over a window's
 * cursor -- which is the thing a view may not hold. The caller resolves both and passes them.
 */
/**
 * WHICH RECORDS THE LIST IS SHOWING, as indices into the history.
 *
 * A total function of the history and the three filters, which is why it may live here: the
 * program's `visible()` closed over `records`, `mode`, `intoPid` and `filterPid`, and `capture`
 * needs the same answer about the history it is itself producing. Two copies of this would be two
 * answers to "which row is the cursor on".
 */
export function visibleIn(records, { mode, intoPid, filterPid }) {
  const want = mode === "process" ? intoPid : filterPid;
  if (!want) return records.map((r, i) => i);
  const out = [];
  records.forEach((r, i) => { if (r.pid === want) out.push(i); });
  return out;
}


/**
 * THE WHOLE READING OF A FROZEN TRACE: the ring, the history's append, the pairing and the
 * `/proc` walk.
 *
 * IT RETURNS WHERE THE CURSOR SHOULD GO; IT DOES NOT PUT IT THERE. The six sites that made this
 * unextractable were all one question -- where does the viewport belong now the reading changed
 * -- answered by CALLING the window's `setScroll`, `ensureVisible` and `setLessonScroll`. They
 * are now one `intent` value the caller switches on, so a second window over the same readings
 * keeps its own viewport and this function knows about neither.
 *
 * `scrollRow` arrives as a NUMBER and not as a scroll: the trim anchors the viewport by the
 * SCREEN ROW the cursor occupied, which is the only thing a reader is actually looking at, and
 * computing it needs `ROW_H` and a live scroll that belong to the caller.
 */
export function capture(ctx, { first = false } = {}) {
  const {
    env, std, account, mode, intoPid, filterPid, windowCap, naivePairing, selfPid, scrollRow,
  } = ctx;
  let { records, seenSeq, step, traceHead, tookAt, arg0At, procs, paneCursor } = ctx;
  let intent = null;
  /** The visible list over the history being built here, not over the caller's stale copy. */
  const vis = () => visibleIn(records, { mode, intoPid, filterPid });
  const done = (code, got) => {
    Object.assign(ctx, {
      records, seenSeq, step, traceHead, tookAt, arg0At, procs, paneCursor,
    });
    return { code, intent: got };
  };
    let spent = 0;
    const text = std.readFileText(env, TRACE_PATH);
    spent += 3;
    if (typeof text === "number") return done(text, null);

    const parsedFull = parseTrace(text);
    /* THE NARROWED READING, under `--window` only. Dropping the OLDEST rows is exactly what a
     * narrower render limit does, so the pairing sees a genuine wrap: the surviving oldest row is
     * an exit whose enter this reader never had.
     *
     * IT LANDS ON AN EXIT, AND THAT IS THE FLAG'S WHOLE JOB RATHER THAN A TIDY-UP. A slice at a
     * fixed offset lands on an enter or an exit by PARITY, so a cap that only counted records
     * produced an orphan on some readings and not others — the probe's own fixture had exactly
     * that bug, passing at a 256-record limit and measuring `0 orphan exit(s)` at 693. An edge
     * this reader cannot be sure is an edge is not a control. */
    let parsed = parsedFull;
    if (windowCap && parsedFull.rows.length > windowCap) {
      const rows = parsedFull.rows.slice(parsedFull.rows.length - windowCap);
      parsed = { ...parsedFull, rows: rows[0] && rows[0].kind === "enter" ? rows.slice(1) : rows };
    }
    traceHead = parsed.head;

    /* **THE HISTORY GROWS; A READING DOES NOT REPLACE IT.** The owner's ask is to scroll "all the
     * steps, including the ones since opening strace", and `/dev/trace` only ever renders the
     * newest 256 records — so the program keeps what it has already seen and APPENDS what is new.
     *
     * THE JOIN IS `seq` AND NOTHING ELSE. It is monotonic and survives the ring's wrap
     * (`src/kernel/trace.mjs`), so "new" is exactly `seq > seenSeq` — no timestamps, no content
     * comparison, no guessing at overlap. Two readings of an idle system append nothing and cost
     * three calls, which is why the cadence is affordable.
     *
     * AND THE OLDEST ARE DROPPED AT `HISTORY_MAX`, counted. A buffer that silently forgot its
     * beginning would be the census defect this window exists to refuse, one layer up. */
    const fresh = parsed.rows.filter((r) => r.seq > seenSeq);
    records = first ? parsed.rows : records.concat(fresh);
    if (records.length > HISTORY_MAX) {
      const drop = records.length - HISTORY_MAX;
      /* THE READER'S WINDOW IS ANCHORED BY IDENTITY AND NOT BY INDEX, and this is the trim's whole
       * difficulty. A trim renumbers every record under the cursor, so `step - drop` is correct
       * only while the cursor's OWN record survives and answers 0 — the OLDEST record — when it
       * does not: a silent jump to a different call, which is the live version's defect arriving
       * through a new door a second time.
       *
       * AND THE SCROLL CANNOT BE CORRECTED BY THE SAME NUMBER. `scroll` is a position in the
       * VISIBLE list, and under `--pid` or a drill-down the number of VISIBLE rows trimmed is not
       * `drop` — it is however many of the dropped records belonged to that process, which is any
       * value from 0 to `drop`. Subtracting `drop` there would slide the viewport by up to a
       * screenful while the cursor stayed put.
       *
       * So both are restored from identity: the cursor from its `seq`, and the viewport from the
       * SCREEN ROW the cursor occupied, which is the thing a reader is actually looking at. */
      const anchorSeq = records[step] ? records[step].seq : -1;
      const atBefore = vis().indexOf(step);
      const heldRow = atBefore >= 0 ? atBefore - scrollRow : -1;
      records = records.slice(drop);
      account.trimmed += drop;
      const found = anchorSeq >= 0 ? records.findIndex((r) => r.seq === anchorSeq) : -1;
      if (found >= 0) {
        step = found;
        const atAfter = vis().indexOf(step);
        if (atAfter >= 0 && heldRow >= 0) intent = { kind: "hold", atAfter, heldRow };
        else if (atAfter >= 0) intent = { kind: "ensure", at: atAfter };
      } else {
        /* THE ONE CASE THAT CANNOT BE PRESERVED: the cursor's own record was trimmed. It is
         * COUNTED and never silently absorbed — a reader whose step moved because the history
         * outran them is owed that fact, and `cursorTrimmed` is what a clause asserts on. */
        account.cursorTrimmed += 1;
        step = 0;
        intent = { kind: "top" };
      }
    }
    account.appended = fresh.length;
    account.history = records.length;

    const paired = pairCalls(records, { naive: naivePairing });
    tookAt = paired.tookAt;
    arg0At = paired.arg0At;

    account.snapshots += 1;
    account.records = records.length;
    account.enters = records.filter((r) => r.kind === "enter").length;
    account.windowRecords = parsed.rows.length;
    account.windowRecordsOffered = parsedFull.rows.length;
    account.shown = Number(traceHead.shown || 0);
    account.written = Number(traceHead.written || 0);
    account.dropped = Number(traceHead.dropped || 0);
    account.undersized = Number(traceHead.undersized || 0);
    account.orphanExits = paired.orphanExits;
    account.orphansDated = paired.orphansDated;
    account.inflight = paired.inflight;
    account.mine = records.filter((r) => r.pid === selfPid).length;
    account.minePct = records.length ? (account.mine / records.length) * 100 : 0;
    account.spanMs = records.length ? records[records.length - 1].t - records[0].t : 0;
    /* THE TWO OLDEST `seq`s: THE HISTORY'S AND THIS READING'S. They are what tell APPENDING from
     * REPLACING without needing anything to have been lost. A replacing reader's history begins
     * where its last reading begins, always; an appending one keeps records the window has since
     * scrolled past, so `historyOldestSeq <= windowOldestSeq` — equal while the window still holds
     * everything, strictly less once it does not.
     *
     * The clause this replaces asserted `history > windowRecords`, which REQUIRES records to have
     * scrolled out, so widening the window to stop losing them turned it red. A clause that can
     * only pass while the thing it is about is going wrong is a clause about the wrong thing. */
    account.historyOldestSeq = records.length ? records[0].seq : -1;
    account.windowOldestSeq = parsed.rows.length ? parsed.rows[0].seq : -1;

    /* `missed` — THE LOSS THE RING CANNOT SEE. The window is contiguous, so a gap can only be
     * between two snapshots: the oldest record of this one minus one past the newest of the last.
     * It is CUMULATIVE because the question a reader has is "has this history been continuous". */
    if (parsed.rows.length) {
      /* `missed` IS MEASURED AGAINST THE READING AND NOT THE HISTORY. The gap that matters is
       * between what this program had already seen and the oldest record the ring still offers:
       * if the window lapped between two captures, those records are gone from the ring and were
       * never in the history. `dropped` cannot see it — the RING dropped nothing. */
      const oldest = parsed.rows[0].seq;
      if (seenSeq >= 0 && oldest > seenSeq + 1) account.missed += oldest - (seenSeq + 1);
      seenSeq = parsed.rows[parsed.rows.length - 1].seq;
    }

    /* THE `/proc` WALK, AFTER THE TRACE. Every pid the TRACE mentions, so a process that exited
     * before the snapshot is in the list with its absence recorded — the trace outlives the
     * process, and a drill-down into a dead pid must say so rather than draw nothing. */
    procs = new Map();
    const pids = [...new Set(records.map((r) => r.pid))].sort((a, b) => a - b);
    for (const pid of pids) {
      const row = { pid, prog: "?", state: "gone", fds: [], wins: [], status: null };
      const status = std.readFileText(env, `/proc/${pid}/status`);
      spent += 3;
      if (typeof status === "string") {
        const { head } = parseKeyed(status);
        row.status = head;
        row.state = head.state || "?";
        const cmdline = std.readFileText(env, `/proc/${pid}/cmdline`);
        spent += 3;
        if (typeof cmdline === "string") {
          row.prog = (cmdline.split("\u0000").filter((s) => s.length)[0] || "?")
            .replace(/^.*\//, "");
        }
        const fds = std.listDir(env, `/proc/${pid}/fd`);
        spent += 3;
        if (Array.isArray(fds)) row.fds = fds.map((e) => e.name).sort();
        const wins = std.listDir(env, `/proc/${pid}/win`);
        spent += 3;
        if (Array.isArray(wins)) row.wins = wins.map((e) => e.name).sort();
      }
      procs.set(pid, row);
    }
    account.snapshotCalls = spent;

    /* **ONLY THE FIRST READING MOVES THE CURSOR.** It goes to the newest record, which is where a
     * reader asking "what is going on" starts before walking backward. Every later capture leaves
     * the step, the scroll, the mark and the drill-down exactly as the reader left them — that is
     * what keeps browsing frozen while the history behind it grows, and it is the whole reason an
     * append is not a refresh. */
    if (first) {
      const rows = vis();
      step = rows.length ? rows[rows.length - 1] : 0;
      account.openedAtStep = step;
      paneCursor = 0;
      intent = { kind: "bottom", rows: rows.length };
    } else {
      // The scroll is re-clamped only because the list got LONGER, which cannot move it.
      intent = { kind: "reclamp" };
    }
    account.captureCalls += spent;
    return done(0, intent);
}


export function readAnatomy(ctx) {
  const { env, std, account, record: r, lesson, mode, intoPid } = ctx;
  let { anatomy } = ctx;
  const done = () => {
    Object.assign(ctx, { anatomy });
    return anatomy;
  };
    const pid = mode === "process" && intoPid ? intoPid : (r ? r.pid : 0);
    if (!lesson || !lesson.reads || !pid) {
      anatomy = { path: "", lines: [], errno: 0 };
      account.anatomyPath = "";
      account.anatomyKind = "";
      account.anatomyOk = 0;
      account.anatomyErrno = 0;
      account.anatomyFields = 0;
      return done();
    }
    const path = lesson.reads.replace(/<pid>/g, String(pid));
    account.anatomyPath = path;

    /* A `reads:` PATH MAY NAME A FILE **OR** A DIRECTORY, AND BOTH ARE REAL KERNEL STRUCTURES.
     * `/proc/<pid>/status` and `/proc/mounts` are files; `/proc/<pid>/fd` and `/proc/<pid>/win` are
     * DIRECTORIES whose entries are the descriptors and the windows — which is precisely the
     * structure those two lessons are about, so pointing them at a file would aim them away from
     * their own subject. The read is tried as a file and then as a listing. */
    const text = std.readFileText(env, path);
    if (typeof text !== "number") {
      const { head } = parseKeyed(text);
      const fields = Object.keys(head);
      if (fields.length) {
        anatomy = { path, lines: fields.map((k) => `${k}: ${head[k]}`), errno: 0 };
        account.anatomyKind = "file";
        account.anatomyOk = 1;
        account.anatomyErrno = 0;
        account.anatomyFields = fields.length;
        return done();
      }
      /* **A `/proc` FILE THAT IS NOT `key:\tvalue` IS SHOWN AS ITS ROWS.** `/proc/mounts` is
       * TAB-SEPARATED WITH NO COLON — `type\tpath\tro|rw\tdev=N` (`src/kernel/procfs.mjs`) — so
       * `parseKeyed` returns an empty head for it, and without this branch the two lessons that
       * point there drew the PATH and nothing else with `anatomyFields: 0` beside `anatomyOk: 1`. */
      const rows = String(text).split("\n").map((l) => l.trim()).filter((l) => l.length);
      anatomy = { path, lines: rows.map((x) => x.replace(/\t+/g, " ")), errno: 0 };
      account.anatomyKind = "file";
      account.anatomyOk = rows.length ? 1 : 0;
      account.anatomyErrno = 0;
      account.anatomyFields = rows.length;
      return done();
    }

    const names = std.listDir(env, path);
    if (Array.isArray(names)) {
      const entries = names.map((e) => e.name).sort();
      anatomy = {
        path,
        lines: [`${entries.length} entr${entries.length === 1 ? "y" : "ies"}: `
          + `${entries.join(" ") || "(none)"}`],
        errno: 0,
      };
      account.anatomyKind = "dir";
      account.anatomyOk = 1;
      account.anatomyErrno = 0;
      account.anatomyFields = entries.length;
      return done();
    }

    /* A STRUCTURE THAT IS GONE IS REPORTED BY NAME AND IS NOT A BLANK PANE. The trace outlives the
     * process, so a record's pid is routinely one `/proc` no longer has — ENOENT here is the NORMAL
     * case rather than a fault, and a reader who sees it has learnt that a trace is a record and
     * `/proc` is a snapshot. */
    anatomy = { path, lines: [`${std.errnoName(names)} — the structure is gone`], errno: names };
    account.anatomyKind = "gone";
    account.anatomyOk = 0;
    account.anatomyErrno = -names;
    account.anatomyFields = 0;
  return done();
}


export function render(state) {
  const {
    account, anatomy, bandH, bandTop, filterPid,
    intoPid, learn, lessonAt, lessonScroll, lessons,
    made, maxRows, mode, noCensus, paneCursor,
    paused, pinnedSubject, procList, procs, progOf,
    px, records, scroll, seamHeld, seamOffset, selfPid, std,
    step, tableW, tookAt, arg0At, viewH, visible,
  } = state;
  const rows = visible();
  const first = STRACE_METRICS.firstRowAt(scroll);
  const shown = rows.slice(first, first + maxRows + 1);
  /* One resolution of both dividers, read by the geometry below AND by the hairlines drawn over
     it at the end, so a reader grabs the line that is actually between the sections. */
  const seamBox = { w: tableW, h: viewH, bandH };
  const frame = seamFrameOf(seamBox, seamOffset);
  const paneLeft = frame[1].pos + PANE_GAP / 2;
  const listRight = paneLeft - PANE_GAP;
  const hair = Math.max(1, px(1));
  const bottomTop = bandTop();
  const live = stateAt(records, step);
  const ops = [{ op: DL_CLEAR, a0: PAPER }];

  /* THE CENSUS, AND IT IS THE ONE THING ON THIS WINDOW THAT IS NEVER OMITTED. D7's negative
   * control is the rule — "a trace view that silently drops records shows a clean picture of a
   * broken system". `--no-census` is that world. */
  /* **THE COUNT IS THE LIST'S, NOT THE HISTORY'S.** It read `step + 1 of records.length` in both
   * modes, and in the drill-down those are two different lists: `step` indexes the whole history
   * and the rows shown are only the focused process's. Measured on a real desktop at a full
   * history, the title read `strace(7) — step 1 of 20000` over a body with NOTHING in it — a view
   * claiming twenty thousand steps and drawing none. The honest numerator is the cursor's place
   * in the list a reader is looking at, which is what `visible` returns. */
  const at = rows.indexOf(step);
  const place = rows.length === 0
    ? "no records held"
    : at >= 0
      ? `step ${at + 1} of ${rows.length}`
      : `cursor outside this list, ${rows.length} records`;
  const title = mode === "process"
    ? `${progOf(intoPid)}(${intoPid}) — ${place}`
    : `snapshot — ${place}`;
  /* CLIPPED TO 44 AND NOT 60, because the transport box now holds the right end of this row. The
   * figure is derived from what is left: at 13 px mono the box plus its margin takes 86 CSS px of
   * a 482 px row, and 44 characters is what fits the rest. A longer clip would reach under the
   * button, which is how this row came to overlap in the first place. */
  ops.push(...encodeTextRun(clipTo(title, 44), {
    x: px(PAD), y: px(TITLE_Y), size: px(TEXT_PX + 1), rgba: INK, flags: DLT_BOLD | DLT_MONO,
  }));
  /* ── THE PAUSE/PLAY BUTTON ───────────────────────────────────────────────────────────────
   * The owner's ask, in as many words: *"a pause/play button for starting and stopping live
   * tail"*. It is drawn from `transportBoxFor`, which `inTransport` hit-tests, so the box a
   * reader presses and the box drawn are one expression.
   *
   * IT SAYS WHICH STATE IT IS IN AND NOT WHICH ACTION IT OFFERS. A button labelled `pause` while
   * the tail is already stopped is the ambiguity every transport control has; this one reads
   * `live` or `paused`, which is the thing a reader came to the window to find out. */
  const tbox = STRACE_METRICS.transportBoxFor(tableW, seamOffset);
  ops.push({
    op: DL_FILL_RECT, a0: px(tbox.x), a1: px(tbox.y), a2: px(tbox.w), a3: px(tbox.h),
    a4: paused ? FAIL_INK : TRACK_FILL,
  });
  ops.push(...encodeTextRun(clipTo(paused ? "|| paused" : "> live", 12), {
    x: px(tbox.x + tbox.w - 5), y: px(TITLE_Y + 2), size: px(TEXT_PX - 2),
    rgba: paused ? PAPER : OUTLINE, flags: DLT_MONO | DLT_BOLD | DLT_RIGHT,
  }));
  const span = account.spanMs > 0 ? `${account.spanMs.toFixed(0)} ms` : UNKNOWN_CELL;
  ops.push(...encodeTextRun(clipTo(`${records.length} records · ${account.enters} calls · `
    + `${span} · newest ${account.shown} of ${account.written} ever written`, 74), {
    x: px(listRight), y: px(STATS_Y), size: px(TEXT_PX - 2), rgba: INK_DIM,
    flags: DLT_MONO | DLT_RIGHT,
  }));

  /* ── WHAT THE SECOND LINE SAYS, AND IT IS TWO DIFFERENT KINDS OF FACT ────────────────────
   *
   * **INTEGRITY stays in every view and TEACHING moved to `--learn`**, which is the owner's
   * split applied to a line that had both in it. The old line always read
   * `N of M records are mine · ring dropped 0 · I missed 0 · snapshot cost N calls · stepping
   * costs 0`, and most of that is interesting exactly once.
   *
   * THE LOSS LINE IS SILENT WHEN NOTHING IS LOST, and that is not a weakening of D7's control —
   * *"a trace view that silently drops records shows a clean picture of a broken system"*. A
   * line that appears ONLY when records went missing is strictly more legible than one that
   * always reads zero: a reader learns to ignore a permanent `0`, and cannot ignore a warm
   * sentence that was not there a moment ago. `--no-census` suppresses it even when there IS
   * loss, which is the world that control names.
   *
   * THREE LOSSES AND EACH IS NAMED SEPARATELY, because they are three different failures: the
   * RING overwrote records, this reader's captures were too far apart, and this program trimmed
   * its own history at `HISTORY_MAX`. */
  const lost = [];
  if (!noCensus) {
    if (account.dropped) lost.push(`the ring overwrote ${account.dropped}`);
    if (account.missed) lost.push(`${account.missed} went past between captures`);
    if (account.trimmed) lost.push(`${account.trimmed} trimmed from this history`);
    if (account.undersized) lost.push("THE RING IS UNDERSIZED");
  }
  const censusBits = [];
  if (lost.length) censusBits.push(`RECORDS LOST: ${lost.join(" · ")}`);
  if (learn && !noCensus) {
    /* THE OBSERVER'S OWN FIGURES, which are the teaching half: reading a trace costs syscalls and
     * they land in the ring being read, so a reader is owed the SPLIT — and `stepping costs 0` is
     * the figure that says browsing a frozen history is free. */
    censusBits.push(`${account.mine} of ${records.length} records are mine`);
    censusBits.push(`captures cost ${account.captureCalls} calls`);
    censusBits.push(`stepping costs ${account.stepCalls}`);
    if (account.orphanExits) censusBits.push(`${account.orphanExits} enter(s) lost`);
  }
  if (filterPid && mode !== "process") censusBits.push(`pid ${filterPid} only`);
  if (censusBits.length) {
    ops.push(...encodeTextRun(
      clipTo(censusBits.join(" · "), monoFit(tableW - PAD * 2, TEXT_PX - 2)), {
        x: px(PAD), y: px(CENSUS_Y), size: px(TEXT_PX - 2),
        rgba: lost.length ? FAIL_INK : INK_DIM, flags: DLT_MONO,
      }));
  }

  /* ── THE TIMELINE: THE WHOLE HISTORY, ONE GESTURE WIDE ───────────────────────────────────
   * A track, a tick for every refusal, and a thumb at the cursor. The ticks are what make
   * scrubbing useful rather than merely possible: a reader looking for where something went
   * wrong can see the failures before deciding where to land.
   *
   * THE TICKS ARE DRAWN FROM THE SAME `xOfStep` THE THUMB USES, so a tick cannot sit somewhere a
   * press would not reach — the pairing `STRACE_METRICS`' own docstring measures. */
  const trackY = CENSUS_H + 4;
  const trackH = 8;
  const trackW = STRACE_METRICS.trackWidthFor(tableW, seamOffset);
  ops.push({
    op: DL_FILL_RECT, a0: px(PAD), a1: px(trackY), a2: px(trackW), a3: px(trackH),
    a4: TRACK_FILL,
  });
  /* ── THE FOCUSED PROCESS'S OWN RECORDS, AS TICKS ────────────────────────────────────────
   * WHERE IN THE HISTORY DID THIS PROCESS RUN? The step list cannot answer it: the list is one
   * screenful of rows and the history is up to `HISTORY_MAX` records, so a process that was busy
   * early and idle since looks identical to one that has only just started. On the track it is
   * one glance.
   *
   * DRAWN BEFORE THE REFUSAL TICKS, so a failure is never hidden behind its own process's mark —
   * the ticks share a track and the later fill wins. Same `xOfStep` as the thumb and the
   * refusals, so a tick cannot sit where a press would not land. */
  const litPid = mode === "process" ? intoPid : filterPid;
  let tickMerges = 0;
  if (litPid) {
    const lit = tickRuns(records, (r) => r.pid === litPid, tableW, seamOffset);
    tickMerges += lit.merged;
    for (const run of lit.runs) {
      ops.push({
        op: DL_FILL_RECT, a0: px(run.x), a1: px(trackY),
        a2: Math.max(1, px(run.w)), a3: px(trackH), a4: INSIDE_INK,
      });
    }
  }
  const refused = tickRuns(records, (r) => r.kind === "exit" && r.r0 < 0, tableW,
    seamOffset);
  tickMerges += refused.merged;
  for (const run of refused.runs) {
    ops.push({
      op: DL_FILL_RECT, a0: px(run.x), a1: px(trackY),
      a2: Math.max(1, px(run.w)), a3: px(trackH), a4: FAIL_INK,
    });
  }
  account.tickRunsMerged = tickMerges;
  const thumbX = STRACE_METRICS.xOfStep(step, records.length, tableW, seamOffset);
  ops.push({
    op: DL_FILL_RECT, a0: px(thumbX - 1), a1: px(trackY - 3), a2: Math.max(1, px(3)),
    a3: px(trackH + 6), a4: OUTLINE,
  });
  /* THE ENDS, LABELLED, because a bar with no scale is a bar a reader cannot aim with. The left
   * is the oldest record the history still holds and the right is the newest it has seen. */
  ops.push(...encodeTextRun(clipTo(`${records.length} records held`, 24), {
    x: px(PAD), y: px(trackY + trackH + 2), size: px(TEXT_PX - 3), rgba: INK_DIM,
    flags: DLT_MONO,
  }));
  ops.push(...encodeTextRun(clipTo(learn ? "newest · drag to scrub" : "newest", 24), {
    x: px(PAD + trackW), y: px(trackY + trackH + 2), size: px(TEXT_PX - 3), rgba: INK_DIM,
    flags: DLT_MONO | DLT_RIGHT,
  }));

  /* Where each column sits NOW and how much of its cell survives, from the one frame resolved
     above. This view already clipped to `col.max`; the budget is that cap AND the room, whichever
     is smaller, so a column a reader narrows clips where the boundary was put -- and `RETURN`,
     whose 14 characters reach 6.9 px PAST the table's right edge and 59.9 px into `us` at every
     window width, is bounded by its room rather than by an anchor nothing checked. */
  const budget = colFrame(COLUMNS, frame, listRight, TEXT_PX - 1, PAD);
  const budgetOf = (head) => budget.find((b) => b.head === head);
  for (const col of COLUMNS) {
    ops.push(...encodeTextRun(colCell(col.head, budgetOf(col.head)), {
      x: px(budgetOf(col.head).at), y: px(COLHEAD_Y), size: px(TEXT_PX - 1), rgba: HEAD_INK,
      flags: DLT_BOLD | DLT_MONO,
    }));
  }
  ops.push({
    op: DL_FILL_RECT, a0: px(PAD), a1: px(STEPS_TOP - 3), a2: px(listRight - PAD), a3: hair,
    a4: RULE,
  });

  /* THE STEP LIST'S VIEWPORT. Both extents floor at one surface px: the kernel refuses a
   * degenerate clip and the refusal takes the WHOLE batch, so the window would go blank with no
   * error anywhere. */
  ops.push({
    op: DL_CLIP,
    a0: 0, a1: px(STEPS_TOP), a2: Math.max(1, px(listRight)),
    a3: Math.max(1, px(maxRows * ROW_H)),
  });

  /* The process name is drawn where it changes, and the change is the subject. A trace is mostly
   * runs of one process, so the column was the same sixteen glyphs repeated down thirty rows —
   * and the rows where it differs are exactly the context switches, which is the one thing a trace
   * show that no other view in this system can. Repeating the name hides them inside a wall of
   * their own text; drawing it only where it changes makes each switch a mark a reader sees
   * without reading anything.
   *
   * The topmost visible row always carries its name, whatever the row above it held. A scroll that
   * suppressed it would leave a reader looking at rows belonging to a process the view does not
   * name anywhere, which is worse than the repetition. So the mark means "this row begins a run in
   * view", and the top row begins one by construction. */
  let prevPid = -1;
  shown.forEach((recordIndex, n) => {
    const i = first + n;
    const top = STRACE_METRICS.rowTopAt(i, scroll);
    const r = records[recordIndex];
    const switched = n === 0 || r.pid !== prevPid;
    prevPid = r.pid;
    const say = sentenceFor(r, tookAt[recordIndex], arg0At[recordIndex]);
    const cell = {
      seq: r.seq, pid: r.pid, prog: progOf(r.pid),
      what: say.what, result: say.result, took: say.took,
    };
    if (recordIndex === step) {
      ops.push({
        op: DL_FILL_RECT, a0: px(PAD), a1: px(top), a2: px(listRight - PAD), a3: px(ROW_H),
        a4: CURSOR_FILL,
      });
      ops.push({
        op: DL_STROKE_RECT, a0: px(PAD), a1: px(top), a2: px(listRight - PAD), a3: px(ROW_H),
        a4: OUTLINE, a5: hair,
      });
    }
    /* FOUR INKS, AND EACH SAYS ONE THING. The observer's own records are dimmed, a refusal is
     * warm, an ENTER is amber because the process is inside that call from here on, and
     * everything else is the paper's ink. */
    const rowInk = r.pid === selfPid
      ? SELF_INK
      : (say.failed ? FAIL_INK : (say.entering ? INSIDE_INK : INK));
    for (const col of COLUMNS) {
      if (col.head === "COMMAND" && !switched) continue;
      ops.push(...encodeTextRun(colCell(col.of(cell), budgetOf(col.head)), {
        x: px(budgetOf(col.head).at), y: px(top + TEXT_DY), size: px(TEXT_PX - 1),
        rgba: col.head === "OPERATION" ? rowInk : (rowInk === INK ? INK_DIM : rowInk),
        flags: DLT_MONO,
      }));
    }
  });

  ops.push({ op: DL_CLIP, flags: DLC_RESET });

  /* ── THE RIGHT PANE ──────────────────────────────────────────────────────────────────────
   * In STEPS mode: every process the snapshot saw, and WHAT IT IS DOING AT THIS STEP. That is
   * the owner's own sentence, and `stateAt` is what answers it.
   * In PROCESS mode: the one process a reader went into, with its `/proc` facts. */
  ops.push({
    op: DL_FILL_RECT, a0: px(paneLeft - PANE_GAP / 2), a1: px(CENSUS_H),
    a2: Math.max(1, px(tableW - paneLeft + PANE_GAP / 2)),
    a3: Math.max(1, px(bottomTop - CENSUS_H)), a4: BAND_PAPER,
  });
  const paneCols = monoFit(PANE_W - PAD, TEXT_PX - 2);
  let paneY = CENSUS_H + 6;
  const paneLine = (text, rgba, bold = false) => {
    ops.push(...encodeTextRun(clipTo(text, paneCols), {
      x: px(paneLeft), y: px(paneY), size: px(TEXT_PX - 2), rgba,
      flags: DLT_MONO | (bold ? DLT_BOLD : 0),
    }));
    paneY += LESSON_LEAD;
  };

  if (mode === "process") {
    const row = procs.get(intoPid);
    const inside = live.get(intoPid);
    paneLine(`pid ${intoPid}  ${row ? row.prog : "?"}`, INK, true);
    paneLine(`state: ${row ? row.state : "gone"}`, INK_DIM);
    paneLine(inside && inside.inside
      ? `INSIDE ${inside.inside} since step ${inside.sinceStep + 1}`
      : "not inside a call at this step",
    inside && inside.inside ? INSIDE_INK : INK_DIM);
    paneLine(`calls by this step: ${inside ? inside.calls : 0}`, INK_DIM);
    paneLine(`refusals by this step: ${inside ? inside.errors : 0}`, INK_DIM);
    paneLine("", INK_DIM);
    if (row && row.status) {
      paneLine(`fds now: ${row.fds.join(" ") || "(none)"}`, INK_DIM);
      paneLine(`windows now: ${row.wins.join(" ") || "(none)"}`, INK_DIM);
      paneLine(`kernel ms: ${row.status.kernelms ?? UNKNOWN_CELL}`, INK_DIM);
      paneLine(`calls (lifetime): ${row.status.calls ?? UNKNOWN_CELL}`, INK_DIM);
      paneLine(`parked in syscall: ${row.status.syscall ?? UNKNOWN_CELL}`, INK_DIM);
    } else {
      /* A PID THE TRACE HAS AND `/proc` DOES NOT, said in a sentence. The trace outlives the
       * process, so this is the ordinary case for anything short-lived — and it is the clearest
       * demonstration in the window that a trace is a RECORD and `/proc` is a SNAPSHOT. */
      paneLine("this process had already exited", FAIL_INK);
      paneLine("when the snapshot was taken, so", INK_DIM);
      paneLine("/proc has no row for it. Its", INK_DIM);
      paneLine("records are still here: a trace", INK_DIM);
      paneLine("outlives the process.", INK_DIM);
    }
    paneLine("", INK_DIM);
    paneLine("[esc] back to all processes", HEAD_INK);
  } else {
    paneLine(`PROCESSES AT STEP ${step + 1}`, HEAD_INK, true);
    paneY += 2;
    const list = procList();
    list.forEach((p, n) => {
      const row = procs.get(p.pid);
      const mark = n === paneCursor ? ">" : " ";
      const what = p.inside
        ? `inside ${p.inside}`
        : (row && row.status ? "idle" : "idle (exited)");
      paneLine(`${mark} ${p.pid} ${row ? row.prog : "?"}`.padEnd(15).slice(0, 15) + ` ${what}`,
        p.inside ? INSIDE_INK : INK_DIM, n === paneCursor);
    });
    paneY += 4;
    paneLine("[enter] go into the marked one", HEAD_INK);
    paneLine("[up/down] move that mark", INK_DIM);
  }

  /* ── THE BOTTOM BAND: the anatomy, then the lesson ──────────────────────────────────────── */
  ops.push({
    op: DL_FILL_RECT, a0: 0, a1: px(bottomTop), a2: Math.max(1, px(tableW)),
    a3: Math.max(1, px(bandH)), a4: BAND_PAPER,
  });
  ops.push({
    op: DL_FILL_RECT, a0: px(PAD), a1: px(bottomTop), a2: px(tableW - PAD * 2), a3: hair,
    a4: RULE,
  });

  const bandCols = monoFit(tableW - PAD * 2, TEXT_PX - 2);
  const lesson = lessonAt();

  const anatomyText = anatomy.path
    ? `${anatomy.path}  ${anatomy.lines.join("  ")}`
    : (lesson ? "no structure declared for this subject" : "no lesson for this call");
  ops.push(...encodeTextRun(clipTo(anatomyText, bandCols), {
    x: px(PAD), y: px(bottomTop + 4), size: px(TEXT_PX - 2),
    rgba: anatomy.errno ? FAIL_INK : INK_DIM, flags: DLT_MONO,
  }));

  /* **THE LESSON IS `--learn`'s AND THE ANATOMY LINE IS EVERY VIEW'S.** The structure a call
   * touched is inspector data; the principle behind it is a tutorial. That is the separation the
   * owner asked for, and it is why the plain band is one line tall. */
  if (learn && lesson) {
    const vd = VERDICTS[lesson.verdict] || VERDICTS.absent;
    /* THE SUBJECT AND THE VERDICT ARE ONE LINE AND THE CITATIONS ARE A SECOND BELOW — a
     * correction to a MEASURED overlap. The first version right-anchored the citations on the
     * verdict's own baseline with `DLT_ELLIPSIS` to keep them apart; the renderer ignores that
     * flag (see `clipTo`), and measured at dpr 2 the two runs occupied x=[479,828] and
     * x=[485,1280] — on top of each other, for eleven of the twelve lessons. Two runs on two
     * baselines cannot overlap, which is the whole reason for the shape. */
    const head = `${lesson.subject}  —  `;
    ops.push(...encodeTextRun(clipTo(head, bandCols), {
      x: px(PAD), y: px(bottomTop + LESSON_LEAD + 2), size: px(TEXT_PX),
      rgba: INK, flags: DLT_BOLD | DLT_MONO,
    }));
    ops.push(...encodeTextRun(
      clipTo(`${lesson.verdict} here · ${lesson.honesty} view`,
        Math.max(4, bandCols - head.length)), {
        x: px(PAD + head.length * TEXT_PX * MONO_ADVANCE_PER_PX),
        y: px(bottomTop + LESSON_LEAD + 3), size: px(TEXT_PX - 2),
        rgba: vd.ink, flags: DLT_MONO | DLT_BOLD,
      }));
    const tag = [];
    if (lesson.constraints) tag.push(`constraints ${lesson.constraints}`);
    if (lesson.ostep && lesson.ostep !== "—") tag.push(`OSTEP ${lesson.ostep}`);
    if (lesson.check) tag.push(lesson.check);
    ops.push(...encodeTextRun(clipTo(tag.join("  ·  "), bandCols), {
      x: px(PAD), y: px(bottomTop + LESSON_LEAD * 2 + 3), size: px(TEXT_PX - 2),
      rgba: INK_DIM, flags: DLT_MONO,
    }));

    /* THE PROSE IS WRAPPED AT THE SIZE IT IS DRAWN AT, and that is a fix the layout pass
     * caught: `bandCols` is priced at `TEXT_PX - 2` for the band's small chrome, and the prose
     * draws one point larger — so every wrapped line was about 10% too long and ran past the
     * surface edge. Measured by `bench/m32-strace/drive.py`'s layout pass:
     * `x=[16,1634] outside [0,1536]`. One size, one width. */
    const proseCols = monoFit(tableW - PAD * 2, TEXT_PX - 1);
    const body = wrap(lesson.body, proseCols);
    const from = Math.floor(Math.min(lessonScroll, Math.max(0, body.length - 1)));
    body.slice(from, from + LESSON_LINES).forEach((line, n) => {
      ops.push(...encodeTextRun(clipTo(line, proseCols), {
        x: px(PAD), y: px(bottomTop + LESSON_LEAD * 3 + 4 + n * LESSON_LEAD),
        size: px(TEXT_PX - 1), rgba: INK_DIM, flags: DLT_MONO,
      }));
    });

    if (lesson.try) {
      ops.push(...encodeTextRun(clipTo(`try it:  ${lesson.try}`, proseCols), {
        x: px(PAD), y: px(bottomTop + bandH - LESSON_LEAD * 2),
        size: px(TEXT_PX - 1), rgba: HEAD_INK, flags: DLT_MONO,
      }));
    }
    if (body.length > LESSON_LINES) {
      ops.push(...encodeTextRun(clipTo(
        `lines ${from + 1}-${Math.min(body.length, from + LESSON_LINES)} of ${body.length}`
        + ` · wheel here to read on · ${lesson.file}`, bandCols), {
        x: px(PAD), y: px(bottomTop + bandH - LESSON_LEAD),
        size: px(TEXT_PX - 2), rgba: INK_DIM, flags: DLT_MONO,
      }));
    }
  } else if (learn) {
    const why = records.length
      ? `no lesson claims ${records[step] ? records[step].name : "this call"} — `
        + `add a calls: row under ${lessons.dir}`
      : "take a snapshot with r";
    ops.push(...encodeTextRun(clipTo(why, bandCols), {
      x: px(PAD), y: px(bottomTop + LESSON_LEAD + 2), size: px(TEXT_PX - 1),
      rgba: INK_DIM, flags: DLT_MONO,
    }));
    if (lessons.bySubject.size === 0) {
      ops.push(...encodeTextRun(clipTo(
        `${lessons.dir}: ${lessons.errno ? std.errnoName(lessons.errno) : "no lessons"}`,
        bandCols), {
        x: px(PAD), y: px(bottomTop + LESSON_LEAD * 2 + 4), size: px(TEXT_PX - 2),
        rgba: FAIL_INK, flags: DLT_MONO,
      }));
    }
  }

  ops.push(...encodeTextRun(clipTo(
    /* THE HINT COMES EARLY, BECAUSE THE LINE IS CLIPPED AND NOT WRAPPED. It sat last and was
     * cut off at the default width — measured by `bench/m32-strace/drive.py`, whose clause looked
     * for it and could not find it. A discoverability hint a reader cannot see is the
     * live-looking-button defect in text. */
    (learn ? "" : "--learn for lessons · ")
    + "left/right step · home/end ends · drag bar to scrub · enter into a process · esc back"
    + " · space live/paused"
    + ` · r capture${learn ? ` · [ ] lessons${pinnedSubject ? " · \\ unpin" : ""}` : ""}`
    + ` · q quit · ${std.docPathFor(NAME)}`, monoFit(tableW - PAD * 2, TEXT_PX - 2)), {
    x: px(PAD), y: px(viewH - FOOT_H + 2), size: px(TEXT_PX - 2), rgba: INK_DIM,
    flags: DLT_MONO,
  }));

  /* The seams LAST, over everything, because they divide what is already drawn: the band and the
     pane both fill their own paper, and a hairline under a fill is a hairline that is not there. */
  ops.push(...seamOps(frame, seamBox, px, seamHeld));

  return ops;
}
