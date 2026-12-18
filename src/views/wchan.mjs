// `wchan`'s view: the readings, and the one drawing made from them.
//
// WHAT LIVES HERE AND WHAT DOES NOT. This module parses `/proc` and `/dev/trace` text, accounts a
// park, joins two ends of a pipe, and draws. It opens nothing, polls nothing and issues no
// syscall. `src/bin/wchan.mjs` is the process that does those things and `src/bin/inspect.mjs` is
// the unified window that does them differently; both import this file, so the picture and the
// readings behind it have ONE definition and neither program owns it.
//
// It is NOT `src/libos/` and it is NOT kernel code. A view holds no capability: it may import
// `/src/abi.mjs` and nothing else, which is a reviewable property of a short file and is the only
// reason `PROGRAM_IMPORTS` can name it -- `linkProgram` scans a program's own text and not its
// imports, so a view's import list is reviewed here or nowhere.
//
// The subject, the columns and every refusal are in the man page at `/usr/doc/wchan.txt`.

import {
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EINTR, EHOSTGONE,
  WEV_KEY, WEV_CLOSE, WEV_DESTROYED, WEV_RESIZE, WEV_FOCUS, WEV_POINTER, WEV_CLIENT, WEV_WHEEL,
  WPTR_DOWN, WPTR_LEAVE, WWHEEL_PAGE, WWHEEL_COALESCED,
  WKEY_UP, WKEY_DOWN, WKEY_HOME, WKEY_END, WKEY_PAGE_UP, WKEY_PAGE_DOWN,
  keyBytesOf, keysymOf, wheelAt,
  DL_CLEAR, DL_FILL_RECT, DL_STROKE_RECT, DL_CLIP, DLC_RESET,
  DLT_BOLD, DLT_MONO, DLT_RIGHT, encodeTextRun,
  DL_MAX_OPS, rowsCapFor, textOpCount, MONO_ADVANCE_PER_PX,
  SYS_NAME, unpackI64,
  F_SINK, F_FILE, F_PIPE_R, F_PIPE_W, F_TTY, F_WIN, F_SYNTH, F_TMP, F_PTY_M, F_DATA,
  REARM_MS, HB_MISS_LIMIT, HB_PERIOD_MS,
  clipTo as abiClipTo,
  paletteFor, SCHEME_DEFAULT,
} from "/src/abi.mjs";

import {
  SEAM_FLOOR, SEAM_OPS_EACH, applySeamVerb, seamFrame, seamOps, seamPressVerb,
} from "/src/views/seams.mjs";
import {
  COL_MIN_CHARS, COL_MIN_GAP, COL_SEED, colCell, colFrame, colOfX, colSeams,
} from "/src/views/columns.mjs";

export const NAME = "wchan";

export const POLL_MS = 100;
export const CEILING_MS = 600000;

/** How often `/proc` is re-walked. `src/bin/top.mjs`' interval, for its reason: Windows 7's own
 *  task manager refreshes about once a second, and a faster one mostly measures this program's own
 *  syscalls — which land in the very trace it reads. */
export const REFRESH_MS = 1000;

/** Where the trace is. `src/kernel/devfs.mjs`' own row, and this program holds no other route. */
export const TRACE_PATH = "/dev/trace";

/**
 * The share of one refresh interval the descriptor scan MAY spend.
 *
 * The scan is what joins two processes to one pipe, and it is the only unbounded cost here: the
 * table caps a process at `OPEN_MAX` descriptors and the process table at `PROC_CAP`, so a
 * pathological system is 131,072 fd reads in one sample — a window that stops answering.
 *
 * **The budget is measured and NOT chosen.** The previous sample's own cost per fd read is divided
 * into this share of the interval, so the bound is in the unit that actually bit (milliseconds) and
 * corrects itself on a slow machine. The first sample has no measurement and scans unbounded,
 * because the alternative is a seed figure invented here.
 *
 * When it bites it is reported, and it changes what the rendezvous MAY claim: a pipe whose peer
 * scan was cut short is drawn as peers incomplete and never as a pipe with one end.
 */
export const SCAN_SHARE = 0.5;

/* ── the layout, in CSS pixels ──────────────────────────────────────────────────────────────────
 * Every number in this block is CSS px and `px` below is the one place they become surface px —
 * `src/bin/top.mjs`' rule, for its reason: a table is read, so its metrics belong in the reader's
 * unit, and the same integer handed to `win_surface` is half the size on the reference display. */

/** `DL_TEXT`'s `y` is the top of the text and NOT its baseline (`src/wm/surface.mjs` sets
 *  `textBaseline = "top"`), so a row's extent is `y .. Y + size` and every figure here is derived
 *  against that. */
const LEAD = 15;
const TITLE_Y = 4;
/** The live/paused box on the title row. Wide enough for `paused` with its mark. */
const TRANSPORT_W = 78;
const TRANSPORT_H = 15;
const STATS_Y = TITLE_Y + LEAD;
const FUTEX_Y = STATS_Y + LEAD;
const CENSUS_Y = FUTEX_Y + LEAD;
const CENSUS_H = CENSUS_Y + 12;
/** The column header over the process list. */
const COLHEAD_H = 17;
const HEAD_TOP = CENSUS_H;
export const ROWS_TOP = HEAD_TOP + COLHEAD_H;
const COLHEAD_Y = ROWS_TOP - COLHEAD_H + 2;
export const ROW_H = 16;
/** The cursor row's own facts: two lines and a rule. */
const DETAIL_H = 2 * LEAD + 6;
/** How many rendezvous lines the band holds, and the band derived from it. One lead and NOT two
 *  constants, so the band cannot grow without the rows above it moving. */
const REND_LINES = 6;
const REND_H = (REND_LINES + 1) * LEAD + 6;
const BAND_H = DETAIL_H + REND_H;
/** The clear space between the last row and the band, where the band has followed the rows up
 *  rather than sitting on its bottom anchor. One row's worth, so the gap reads as a break in the
 *  list and not as a missing row. */
const BAND_GAP = ROW_H;
/** The key-line strip at the very bottom. */
const FOOT_H = 16;
const PAD = 8;
const TEXT_PX = 12;
const TEXT_DY = 3;

/** The list's designed width and the floor the grid is laid out at. A narrower client area clips
 *  the right of the table rather than squeezing it: the glyphs do not shrink with the box, so a
 *  squeezed grid draws its figures over each other and under the wrong headers. */
export const TABLE_W = 760;
/** How many process rows the default window is sized to fit. */
export const ROWS_WANTED = 14;
export const DEFAULT_H = ROWS_TOP + ROWS_WANTED * ROW_H + BAND_H + FOOT_H;

/* ── the one seam ──────────────────────────────────────────────────────────────────────────────
 * This view is two sections -- the row list and the detail band under it -- so it has one divider.
 * `src/views/seams.mjs` carries what a seam IS; this row carries only where it rests.
 *
 * The default is content-aware and the dragged position is NOT, and the asymmetry is the decision.
 * `bandTopFor` floats the band up to meet a short list, which is right while nobody has an opinion:
 * a two-row table with a band pinned to the bottom is a window of empty paper. Once a reader has
 * dragged the seam they have stated the band's size, so the float stops -- otherwise a process
 * parking would move a divider the reader had just placed, and dragging on a short list would do
 * nothing at all, because the float would win the `Math.min` every time. `bandHeldAt` is the one
 * expression of that choice and both `render` and `pressVerb` read it.
 */
const SEAM_BAND = Object.freeze({
  id: "band",
  axis: "y",
  of: (box) => box.h - FOOT_H - BAND_H,
  /* One row below the column heads, and one line of the detail band above the footer: the band
   * carries `REND_LINES` of rendering and a dragged seam must not cut the first of them. */
  lo: ROWS_TOP + ROW_H,
  hi: (box) => box.h - FOOT_H - REND_LINES * ROW_H,
});
const SEAMS = Object.freeze([SEAM_BAND]);

/**
 * Where the band's top is, given the box, the rows drawn, and what a reader has dragged.
 *
 * `cols` is the columns actually DRAWN. `columnsFor` withholds `ON` whenever no row in view names a
 * resource -- the state on a quiet desktop -- and `SEAM_COLS` is built from `COLUMNS` at module
 * scope, so its boundary stayed in the frame: drawn, answered by `seamAt`, and ignored by the clip.
 * `src/views/syscount.mjs`' `seamFrameOf` carries the measurement for the same defect.
 */
function bandHeldAt(box, off, rowsShown, cols = COLUMNS) {
  /* The column boundaries ride in the same frame as the band, so one resolution serves the drawing,
     the hit test and the clip. They do not depend on the band -- this table has no pane and its
     right edge is the window's -- so they resolve in one stage with it. */
  const held = off && Number.isFinite(off[SEAM_BAND.id]);
  const drawn = new Set(cols.map((c) => c.head));
  /**
   * The float, as a DISPLACEMENT fed through the frame, and not as a `Math.min` applied after it.
   *
   * The band used to be drawn at `Math.min(frame[0].pos, <float>)` while the hairline, the grab
   * zone and every bound went on reading `frame[0].pos` -- so on a short list the line a reader
   * could grab was nowhere near the band they could see. Measured at the default height, with the
   * seam untouched: the band drawn at 126 and its hairline at 302 on a two-row list, `seamAt`
   * answering `null` for a press on the band's own top edge and `band` for one 176 px below it.
   * Pressing the line a reader CAN see did nothing; pressing the one they could find moved the band
   * 177 px on the first sample. The owner: *"the bottom tab view teleports the tab on first move"*.
   *
   * Going through `seamFrame` is the whole repair: `pos` IS the band's top, so the drawing, the hit
   * test and the bounds are one number by construction rather than three readings that agree while
   * the list is long. It also gets the float clamped by the seam's own `lo`, which the `Math.min`
   * never was -- a list short enough to float the band above `ROWS_TOP + ROW_H` would have drawn it
   * over the column heads.
   *
   * `Math.min(0, ...)` because the float only ever lifts the band to meet a short list; a list
   * longer than the window must not push the band down past where the box puts it. A `rowsShown`
   * that is not a number floats nothing, which is the honest answer to "how many rows are drawn?"
   * asked by a caller that does not know -- the `Math.min` answered `NaN` and drew the band
   * nowhere.
   */
  const floatOff = Number.isFinite(rowsShown)
    ? Math.min(0, ROWS_TOP + rowsShown * ROW_H + BAND_GAP - SEAM_BAND.of(box))
    : 0;
  /* `colOff` stays the reader's own offsets: the band's float is the band's, and a column boundary
     resolving against it would read a displacement belonging to another seam. */
  /* `colHeads` is the drawn set, which the column rows resolve their own divisions over: a
     content-sized table closes up over a withheld column, so a row resolved against `COLUMNS`
     publishes a position the budget does not agree with (`src/views/columns.mjs`' `colSeams`). */
  const frame = seamFrame(
    ALL_SEAMS.filter((r) => !r.id.startsWith("col:") || drawn.has(r.id.slice(4))),
    { ...box, colOff: off, colHeads: [...drawn] },
    held || !floatOff ? off : { ...off, [SEAM_BAND.id]: floatOff },
  );
  return { frame, top: frame[0].pos };
}

/* THE PALETTE, BOUND AND NOT OWNED — `PALETTE` in `src/abi.mjs`, which every program and the
 * chrome read. The local names are what keep each draw site reading as prose about its own
 * surfaces.
 *
 * The seed call below is module-scope work `CLAUDE.md` §`src/views/` forbids, and it is permitted
 * on the measurement `src/views/syscount.mjs`' own palette comment carries. */
let pal = paletteFor(SCHEME_DEFAULT);
let PAPER, INK, INK_DIM, HEAD_INK, RULE, CURSOR_FILL, OUTLINE, BAND_PAPER, TRACK_FILL;
let WARN_INK, PARKED_INK, SELF_INK, JOIN_INK;

/**
 * BIND THIS MODULE'S COLOUR NAMES TO `scheme`'S PALETTE. THE ONE PLACE THE MAPPING IS WRITTEN.
 *
 * `let` AND NOT `const`, WHICH IS WHAT MAKES A SCHEME A SETTING RATHER THAN A DEFAULT: these were
 * read once at module load, so a reader who switched got it on the next program they opened and on
 * nothing already on screen. `src/bin/editor.mjs`'s own `bindPalette` carries the full argument.
 * A declaration split from its assignment is not a second copy -- each role is written here once.
 *
 * IT IS EXPORTED BECAUSE THE PROCESS OWNS THE SIGNAL AND THIS FILE OWNS THE COLOURS. A view issues
 * no syscall and reads no setting, so `src/bin/wchan.mjs` and `src/bin/inspect.mjs` each read the
 * scheme and call this; the drawing stays one definition and neither program holds a colour.
 */
export function bindPalette(scheme, prefersDark = false) {
  pal = paletteFor(scheme, prefersDark);
  PAPER = pal.PAPER;
  INK = pal.INK;
  INK_DIM = pal.INK_DIM;
  HEAD_INK = pal.HEAD_INK;
  RULE = pal.RULE;
  CURSOR_FILL = pal.SELECT_PLATE;
  OUTLINE = pal.FOCUS_RING;
  /** The bottom band's paper, a shade off `PAPER` so a split reads as two regions without a second
   *  rule. */
  BAND_PAPER = pal.PLATE;
  TRACK_FILL = pal.PLATE_LIT;
  /** A zombie, and a figure that contradicts itself. `src/bin/top.mjs`' zombie ink and
   *  `src/bin/strace.mjs`' refusal ink are the same warm orange, for the same reason: it is the one
   *  thing in the table a reader scans for. */
  WARN_INK = pal.FAIL_INK;
  /** A process that is parked — the amber of a thing in flight, `src/bin/strace.mjs`'
   *  `INSIDE_INK`. */
  PARKED_INK = pal.INSIDE_INK;
  /** The observer's own row, dimmer than everything else. It is an honest row and not noise, so it
   *  is drawn rather than hidden — but a reader looking for what the system is waiting on should
   *  not have to subtract this program by eye. */
  SELF_INK = pal.SELF_INK;
  /** A joined blocking relationship: both ends named, which is the one thing here no other view can
   *  show. */
  JOIN_INK = pal.JOIN_INK;
}
bindPalette(SCHEME_DEFAULT);

/** The mark for a figure that is NOT measured, and it is `src/bin/top.mjs`' and
 *  `src/bin/strace.mjs`' mark for the same question. An empty cell reads as a broken column and a
 *  `0` reads as a measurement. `CLAUDE.md` §Known second copies carries the copies and what blocks
 *  the move: no program imports `src/libos/` statically — std arrives as `env.std` at run time —
 *  and this copy is needed at module scope, inside the frozen `WCHAN_METRICS`. */
const UNKNOWN_CELL = "—";

/** `/proc/<pid>/status` publishes -1 for a process that is in no call. A named constant because the
 *  test appears three times and `-1` is also a legitimate `r0`. */
const NOT_PARKED = -1;

/**
 * What a file description is, by the ABI's own kind number.
 *
 * `/proc/<pid>/fd/<n>` publishes `kind:` as an integer, because the number is what the ABI defines
 * (`src/kernel/procfs.mjs`, `src/abi.mjs`'s `F_*`). A reader cannot be shown `kind: 2`.
 *
 * `field` names the published field that identifies the resource, or is empty where there is none.
 * `pairs` is whether two holders of that resource are a blocking relationship — and the two are
 * separate because a window is not. A window fd names its winid and a winid is worth drawing, but a
 * process parked on a window's event queue is waiting for input from the page, not for the other
 * holder of that window: drawing the two holders as `A <-> B` would assert a relationship that does
 * not exist. So `ON` names the window and the rendezvous does not claim it.
 *
 * `bench/wchan/probe.mjs` asserts this table covers every `F_*` the ABI declares — a kind with no
 * row would draw as a bare number, which is the one thing this table exists to stop.
 */
export const FD_KINDS = Object.freeze({
  [F_SINK]: { what: "sink", field: "", pairs: false },
  [F_FILE]: { what: "file", field: "", pairs: false },
  [F_PIPE_R]: { what: "pipe read end", field: "pipe", pairs: true },
  [F_PIPE_W]: { what: "pipe write end", field: "pipe", pairs: true },
  [F_TTY]: { what: "pty slave", field: "pty", pairs: true },
  [F_WIN]: { what: "window", field: "win", pairs: false },
  [F_SYNTH]: { what: "generated file", field: "", pairs: false },
  [F_TMP]: { what: "tmpfs file", field: "", pairs: false },
  [F_PTY_M]: { what: "pty master", field: "pty", pairs: true },
  [F_DATA]: { what: "data object", field: "", pairs: false },
});

/**
 * Which end of a paired resource a kind is. A pipe and a pty each have two, and a view that could
 * not tell them apart would draw "reader and reader" for a pipe nobody is writing to.
 *
 * Declared here and derived from nothing, because the ABI publishes no direction: `F_PIPE_R` and
 * `F_PIPE_W` are separate kinds precisely so the ops table can refuse the wrong verb
 * (`src/kernel/files.mjs`), and the pairing of the two halves is this view's own reading. Every
 * kind whose row declares `pairs` must have an entry, which `bench/wchan/probe.mjs` asserts.
 */
const FD_END = Object.freeze({
  [F_PIPE_R]: "reader", [F_PIPE_W]: "writer",
  [F_PTY_M]: "master", [F_TTY]: "slave",
});

/**
 * What a parking call's first argument names, so a wait channel can be written as a sentence.
 *
 * **The trace carries `a0` and not its meaning** (`src/kernel/trace.mjs` stores the first argument
 * on entry), and what `a0` is depends entirely on the call: a descriptor for `read`, a pid for
 * `waitpid`, a count for `poll`, the low half of an i64 for `clock_nanosleep`, and a pointer into
 * the shared buffer for `open`. So this table names the ones that are meaningful and says nothing
 * about the rest.
 *
 * **A row is omitted rather than guessed.** A call with no row here is drawn with its name and an
 * unknown mark where its object would be — the refusal `src/bin/top.mjs` makes for a CPU column.
 *
 * It is a narrower second copy of `src/bin/strace.mjs`' `ARG0_IS`, and the overlap is three rows.
 * `CLAUDE.md` §Known second copies carries it with the blocker: `PROGRAM_IMPORTS` in
 * `src/kernel/exec.mjs` is a one-entry allowlist, so a program may not import another program's
 * exported table, however published. This one is keyed by the calls that can park and carries two
 * meanings `ARG0_IS` has no use for.
 *
 * `bench/wchan/probe.mjs` derives the set of handlers that can return `PENDING` out of
 * `src/kernel/calls.mjs` and asserts every one of them is either a row here or a declared refusal
 * in `NO_OBJECT`, so a parking call added later cannot arrive unexplained.
 */
const WAITS_ON = Object.freeze({
  read: "fd", write: "fd", pread: "fd", pwrite: "fd",
  fsync: "fd", fstat: "fd", seek: "fd", ftruncate: "fd", truncate: "fd", dup2: "fd",
  waitpid: "pid",
  poll: "nfds",
  clock_nanosleep: "ns",
});

/**
 * The parking calls whose object is deliberately NOT named, each with the reason. A refusal with a
 * reason beside it is what keeps `WAITS_ON`'s omissions from reading as an oversight.
 */
const NO_OBJECT = Object.freeze({
  open: "a0 is a pointer into the shared buffer, not a path",
  exit: "a0 is the exit status; the caller is already gone",
});

/* ── the columns, as data ───────────────────────────────────────────────────────────────────────
 * A column is a header, a character budget and a function of a row — `src/bin/top.mjs`' shape, so
 * the header cannot drift from the cell under it. It declares no position: `src/views/columns.mjs`
 * sizes each box from its own `max` and lays them out left to right.
 *
 * `max` is in characters and is NOT decoration: the renderer does not clip (see `clipTo`), so a
 * cell longer than its room overruns its neighbour in silence. It is also the box's width, so a
 * `max` wider than the widest cell is paper a reader has to scan across. */
const COLUMNS = [
  {
    head: "PID", max: 6, of: (r) => String(r.pid),
    says: "the process id",
  },
  {
    head: "COMMAND", max: 22, of: (r) => `${"  ".repeat(r.depth)}${r.prog}`,
    says: "the program, indented under the process that spawned it",
  },
  {
    head: "PGID", max: 6, of: (r) => String(r.pgid),
    says: "its process group -- a pipeline shares one",
  },
  {
    head: "SID", max: 6, of: (r) => String(r.sid),
    says: "its session, which is one terminal's worth of processes",
  },
  {
    head: "WCHAN", max: 17, of: (r) => r.wchan,
    says: "the call it is parked in. - means it is in no call",
  },
  {
    head: "ON", max: 26, of: (r) => r.on,
    says: "what it is waiting for: a pipe, a pty, a window or a pid",
  },
  {
    head: "WAITED (ms)", max: 11, of: (r) => r.waited,
    says: "how long it has been parked, in milliseconds",
  },
];

/* The column boundaries, as seam rows, declared HERE because they are derived from `COLUMNS` and a
   `const` read above its own declaration is a temporal dead zone (constraint 301). The band is the
   column head's row: a divider down every row turns a list into a ruled grid.
   `src/views/columns.mjs` carries the rest. */
/* The head row is GRABBABLE down to the rows, and DRAWN in down to the rule above them -- the two
   last numbers. A boundary is a divider the full height of the header; it stops above the rule so
   the two marks do not overlap, and the grab zone reaches past it so a press on the rule still
   grabs the boundary. `src/views/seams.mjs` carries why the pair rides the span, and why a column
   boundary carries no grip. */
const COL_BAND = Object.freeze([
  COLHEAD_Y - 3, ROWS_TOP - 1, COLHEAD_Y - 3, ROWS_TOP - 3,
]);
const SEAM_COLS = colSeams(
  COLUMNS, (box) => Math.max(TABLE_W, box.w) - PAD, () => COL_BAND, TEXT_PX - 1, PAD,
);

/* Every seam this view draws and hit-tests, the SECTION divider first so a press where a column
   boundary meets the band's hairline goes to the band. */
const ALL_SEAMS = Object.freeze([...SEAMS, ...SEAM_COLS]);

/**
 * How this view budgets a frame it has already resolved. The ONE expression, called by the metrics
 * below and by `render`, which holds its own frame and may not resolve a second one.
 *
 * It exists because those two carried a copy each and the copies drifted within one change, and a
 * repair applied to the metrics copy alone left `bench/columns/probe.mjs` green over a `render`
 * that was still wrong -- this project's `shadowed` control hazard arriving in source, since the
 * probe asks the metrics and the reader looks at the drawing.
 *
 * `cols` is the subset drawn, and the frame handed in MUST have been resolved over that same
 * subset. `bandHeldAt` puts it on the box as `colHeads`; a budget over a different subset is a
 * second table (`src/views/columns.mjs`' `colLayout`).
 */
const colBudgetWith = (frame, box, cols) => colFrame(cols, frame,
  Math.max(TABLE_W, box.w) - PAD, TEXT_PX - 1, PAD);

/** The column boundaries resolved for a box, as `src/views/columns.mjs`' budget rows. */
function colFrameOf(box, off, rowsShown, cols = COLUMNS) {
  return colBudgetWith(bandHeldAt(box, off, rowsShown, cols).frame, box, cols);
}

/** What the `ON` cell says for a row. The one expression, so the predicate that decides whether
 *  the column holds a reading cannot read a different rule from the cell it decides about. */
const onCellOf = (row) => row.resourceKey
  || (row.acct.object && row.acct.object.means === "pid" ? `pid ${row.acct.object.a0}` : "")
  || (row.acct.kind === "parked" ? UNKNOWN_CELL : "-");

/**
 * The columns that have a datum, given the list.
 *
 * `ON` names the pipe, the pty or the pid a parked process is waiting on, and it is empty whenever
 * nothing in view is joined to a named resource — which on a quiet desktop is always. A column
 * holding the unknown mark in every row is not a reading: it is 26 characters of width spent
 * saying what the census line above already says, in a count, with the reason.
 *
 * `ON` is the only column this applies to. `WAITED (ms)` holds the mark for a park with no enter
 * record and a real figure for every other, so dropping it would take a reading away; the pid, the
 * group and the session are always known. Nothing re-anchors: `ON` is a middle column and the one
 * after it is right-anchored, so its room becomes clear space between `WCHAN` and the figure.
 */
export const columnsFor = (list) =>
  (list.some((r) => { const t = onCellOf(r); return t !== UNKNOWN_CELL && t !== "-"; })
    ? COLUMNS
    : COLUMNS.filter((c) => c.head !== "ON"));

/* How many rows one draw can carry, derived rather than chosen — `src/bin/top.mjs`' derivation for
   its reason: `winDraw` splits a batch at `DL_MAX_OPS` and the kernel refuses a batch whose
   `DL_TEXT` header is parted from its data (constraint 293), so a list over the limit does not
   scroll, it goes blank. `CHROME_OPS` covers the clear, the four census lines, the transport box,
   the column headers, the rules, the clip and its reset, the whole bottom band and the key line,
   with slack. The final `- 1` is the partial row a mid-row scroll offset exposes. */
const OPS_PER_ROW = COLUMNS.reduce((n, c) => n + textOpCount(c.max), 0) + 2;
/* The seams are counted with the rest of the chrome and not left to the slack: a batch ONE op over
 * `DL_MAX_OPS` draws nothing at all (constraint 293), so an uncounted hairline blanks the window at
 * the widest row count rather than losing a line. `SEAM_OPS_EACH` is `src/views/seams.mjs`' own
 * figure, derived from what it draws. */
const SEAM_OPS = ALL_SEAMS.length * SEAM_OPS_EACH;
const CHROME_OPS = 140 + (REND_LINES + 4) * textOpCount(120) + SEAM_OPS;
/** This view's row cap, leaving `reserve` ops for whatever draws after the table. The unified
 *  window passes its tab strip's cost; a standalone command passes nothing. */
export const rowsCapWith = (reserve = 0) => rowsCapFor(CHROME_OPS, OPS_PER_ROW, reserve);
const ROWS_CAP = rowsCapWith(0);

/** How many process rows a client box of `hCss` CSS px fits. The inverse of `DEFAULT_H`. */
const maxRowsFor = (hCss) =>
  Math.max(1, Math.min(ROWS_CAP, Math.floor((hCss - ROWS_TOP - BAND_H - FOOT_H) / ROW_H)));

/** The furthest the list may scroll, in CSS px: the rows that do not fit and not one more. */
export const maxScrollFor = (n, rowsFit) => Math.max(0, (n - rowsFit) * ROW_H);

/* ── what a key does here ───────────────────────────────────────────────────────────────── */

/** The keys this view answers. `src/views/debugfs.mjs` carries why the binding is data: a window
 *  that draws a legend and routes none of it is a row of live-looking buttons. */
export const KEYS = Object.freeze([
  Object.freeze({ sym: WKEY_DOWN, verb: "down" }),
  Object.freeze({ sym: WKEY_UP, verb: "up" }),
  Object.freeze({ sym: WKEY_PAGE_DOWN, verb: "pageDown" }),
  Object.freeze({ sym: WKEY_PAGE_UP, verb: "pageUp" }),
  Object.freeze({ sym: WKEY_HOME, verb: "first" }),
  Object.freeze({ sym: WKEY_END, verb: "last" }),
  Object.freeze({ byte: " ", verb: "pause" }),
  Object.freeze({ byte: "p", verb: "parkedOnly" }),
  Object.freeze({ byte: "r", verb: "reread" }),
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

/** Which verb a press at `xCss`/`yCss` asks for, or "". The transport band first, then a row; the
 *  row bounds are the viewport band, so a press on the head, the column heads or below the last
 *  drawn row finds nothing. `st.tableW` is what `inTransport` measures against. */
export function pressVerb(st, xCss, yCss, down = true) {
  /* The seam first, for `src/views/syscount.mjs`' reason: the divider sits over the row band's
     last row, so a row test running first would answer `cursorTo:` for every press on it and the
     seam could never be grabbed. */
  const box = { w: st.tableW || TABLE_W, h: st.viewH || DEFAULT_H };
  const seam = seamPressVerb(
    /* The SAME column set the render drew, or the press answers a boundary that is not drawn. */
    st, bandHeldAt(box, st.seamOffset, Math.min(visibleRows(st).length, st.maxRows || 1),
      columnsFor(visibleRows(st))).frame,
    xCss, yCss, down,
  );
  if (seam) return seam;
  /* `down` guards the TOGGLE and nothing else, which is `src/views/strace.mjs`'s rule here: a host
     that delivers motion samples while a button is held would toggle the tail once per sample
     for a drag that happened to cross this button. Selecting a row on a drag is wanted. */
  if (down && WCHAN_METRICS.inTransport(xCss, yCss, st.tableW || TABLE_W)) return "pause";
  if (yCss < ROWS_TOP || yCss >= ROWS_TOP + st.maxRows * ROW_H) return "";
  const i = WCHAN_METRICS.rowAt(yCss, st.scroll);
  const list = visibleRows(st);
  return i >= 0 && i < list.length ? `cursorTo:${list[i].pid}` : "";
}

/** The rows a reader can see, which is the whole list or only what is parked. The one definition:
 *  the cursor indexes THIS list, so a second filter is a cursor pointing into the wrong one. */
export const visibleRows = (st) =>
  (st.parkedOnly ? (st.rows || []).filter((r) => r.acct.kind === "parked") : (st.rows || []));

/**
 * `verb` applied to `st`, the caller's own state object and the only thing mutated.
 *
 * `st` carries `{rows, parkedOnly, paused, cursorPid, scroll, maxRows, account}`. The reducer
 * issues no syscall and reads no clock: `reread` and `resume` come back for the caller to act on.
 *
 * `resume` is separate from `changed` because resuming SAMPLES AT ONCE rather than waiting out the
 * rest of the interval -- a pause costs this reader records the ring never dropped, and paying for
 * that visibly is the honest behaviour (`src/bin/strace.mjs`' `toggleTail`).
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
  const none = { changed: false, reread: false, resume: false };
  const clamp = (v) => Math.min(Math.max(0, v), maxScrollFor(visibleRows(st).length, st.maxRows));
  const setScroll = (v) => {
    st.scroll = v;
    if (st.account) {
      st.account.scrollCss = v;
      st.account.firstRow = WCHAN_METRICS.firstRowAt(v);
    }
  };
  const moveTo = (to, list) => {
    st.cursorPid = list[to].pid;
    if (st.account) st.account.cursorPid = st.cursorPid;
    const top = to * ROW_H;
    if (top < st.scroll) setScroll(clamp(top));
    else if (top + ROW_H > st.scroll + st.maxRows * ROW_H) {
      setScroll(clamp(top + ROW_H - st.maxRows * ROW_H));
    }
    return { changed: true, reread: false, resume: false };
  };
  const moveCursor = (delta) => {
    const list = visibleRows(st);
    if (!list.length) return none;
    let at = list.findIndex((r) => r.pid === st.cursorPid);
    if (at < 0) at = 0;
    const to = Math.max(0, Math.min(list.length - 1, at + delta));
    if (to === at && list[at].pid === st.cursorPid) return none;
    return moveTo(to, list);
  };
  if (verb.startsWith("cursorTo:")) {
    const pid = Number(verb.slice(9));
    const list = visibleRows(st);
    const to = list.findIndex((r) => r.pid === pid);
    if (to < 0 || list[to].pid === st.cursorPid) return none;
    return moveTo(to, list);
  }
  const list = visibleRows(st);
  switch (verb) {
    case "down": return moveCursor(1);
    case "up": return moveCursor(-1);
    case "pageDown": return moveCursor(st.maxRows);
    case "pageUp": return moveCursor(-st.maxRows);
    case "first": return list.length ? moveCursor(-list.length) : none;
    case "last": return list.length ? moveCursor(list.length) : none;
    case "pause":
      st.paused = !st.paused;
      if (st.account) {
        st.account.paused = st.paused ? 1 : 0;
        st.account.pauses = (st.account.pauses || 0) + 1;
      }
      return { changed: true, reread: false, resume: !st.paused };
    case "parkedOnly":
      st.parkedOnly = !st.parkedOnly;
      if (st.account) {
        st.account.parkedOnly = st.parkedOnly;
        st.account.rows = visibleRows(st).length;
      }
      setScroll(clamp(st.scroll));
      return { changed: true, reread: false, resume: false };
    case "reread": return { changed: false, reread: true, resume: false };
    default: return none;
  }
}

/** How many characters of monospace text fit `wCss` CSS px at `sizeCss`. The one wrap arithmetic,
 *  and it is ratio-free because `MONO_ADVANCE_PER_PX` is (see its docstring in `src/abi.mjs`). */
const monoFit = (wCss, sizeCss) =>
  Math.max(8, Math.floor(wCss / (sizeCss * MONO_ADVANCE_PER_PX)));

/** `text` truncated to `cols` characters, with the clip mark where it was cut. `src/abi.mjs`' own,
 *  under the name this file's callers already use; the measurement behind both the clipping and
 *  the mark's three-ASCII-dot form is there. It was a verbatim copy of it here, with a docstring
 *  that claimed the measurement rather than citing it. */
const clipTo = abiClipTo;

/** `key:\tvalue` lines into an object, which is the shape `/proc/<pid>/status` and `/proc/<pid>/fd/
 *  <n>` are both written in — `src/kernel/procfs.mjs` chose it so "grep needs no parser". */
export function parseKeyed(text) {
  const out = Object.create(null);
  for (const line of String(text).split("\n")) {
    const cut = line.indexOf(":");
    if (cut < 0) continue;
    out[line.slice(0, cut).trim()] = line.slice(cut + 1).trim();
  }
  return out;
}

/**
 * The rendered trace, parsed back. `renderTrace` writes seven `key:\tvalue` header lines and then
 * one tab-separated row per record: `seq pid nr name kind r0 extra t`.
 *
 * It parses the served text and never a structure, because the text is the only thing a process can
 * see — which is also what makes this program evidence about the boundary rather than a view with a
 * private channel. `src/bin/strace.mjs` parses the same bytes with the same fields; the two are
 * separate readers of one format and neither may import the other (`PROGRAM_IMPORTS`).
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
 * **The newest record per PID, and whether it can still be believed.**
 *
 * This is the whole of what this program keeps between samples, and it is a map and not a history:
 * a wait channel needs one record per process — the enter of the call it is in now — so keeping
 * twenty thousand of them (`src/bin/strace.mjs`' `HISTORY_MAX`) would be holding records to answer
 * a question nobody asks of them. A map keyed by pid is bounded by the live process count.
 *
 * `gapSeq` is what makes a held record refusable. `/dev/trace` serves a window: if more records
 * went past between two samples than the window holds, this reader's view of a pid has a hole in
 * it, and the newest record it holds may have been superseded by an enter it never saw. So the
 * highest `seq` at which a gap was detected is kept, and a record at or below it is NOT evidence
 * about the present. `dropped` cannot see this — the ring dropped nothing — which is the loss
 * `src/bin/strace.mjs`' census calls `missed`, one layer down.
 *
 * It returns the fields a caller needs and nothing else, so the sample loop stays a walk over
 * `/proc`.
 */
export function makeLastSeen() {
  const byPid = new Map();
  let seenSeq = -1;
  let gapSeq = -1;
  let missed = 0;
  return {
    /** Fold one reading's rows in, oldest first. Returns what this reading added and lost. */
    absorb(rows) {
      if (!rows.length) return { added: 0, missed: 0 };
      const oldest = rows[0].seq;
      let gained = 0;
      if (seenSeq >= 0 && oldest > seenSeq + 1) {
        /* The window lapped between two samples. Every held record is now older than a gap, so none
         * of them may be read as "the call this process is in" until a fresh record replaces it. */
        missed += oldest - (seenSeq + 1);
        gapSeq = oldest - 1;
      }
      for (const r of rows) {
        if (r.seq <= seenSeq) continue;
        byPid.set(r.pid, r);
        gained += 1;
      }
      if (rows.length) seenSeq = rows[rows.length - 1].seq;
      return { added: gained, missed };
    },
    /** The newest record held for `pid`, or null when there is none or a gap has invalidated it. */
    get(pid) {
      const r = byPid.get(pid);
      if (!r) return null;
      return r.seq > gapSeq ? r : null;
    },
    /** A pid this reader has forgotten about, so a reaped process does not hold a record for ever.
     *  Pids are monotonic and never reused (`src/kernel/table.mjs`), so a dropped entry can never
     *  be re-created by a different process. */
    forget(keep) {
      for (const pid of [...byPid.keys()]) if (!keep.has(pid)) byPid.delete(pid);
    },
    get stats() {
      return { held: byPid.size, seenSeq, gapSeq, missed };
    },
  };
}

/**
 * **What a parked process is waiting on, and whether that can be said at all.**
 *
 * `status` is the authority on which call: `syscall:` is `slot.inflight.nr` and is read at the
 * moment `/proc` is generated. The trace's enter record is the only route to the call's first
 * argument, and it is a record of the past.
 *
 * **So the two are read against each other and neither is trusted alone.** A held record is used
 * only when it is an `enter` whose `nr` equals `syscall:` — and a disagreement is the ordinary
 * case, not a fault: the trace is read before the `/proc` walk, so a process that returned from one
 * call and entered another in between is correctly reported as uncorroborated. `skew` counts it.
 *
 * `assume` is the negative control and not a mode. It believes the held record without the
 * corroboration, which draws a stale enter as the call a process is in now — the figure this
 * function exists to withhold.
 *
 * Returns `{object, kind, waited, why}`. `object` is a resource reference for `rendezvous` to join
 * on, or null; `waited` is a duration in milliseconds or null, never a zero standing in for one
 * (constraints 353, 354).
 */
/**
 * How long a process has been parked, or null where the trace does not say.
 *
 * `newest` is the newest ENTRY stamp in the window and not "now", which is the whole of why this is
 * a function rather than a subtraction. Three cases, and only the first is a duration:
 *
 *   - `newest > since` — a record was written after this process entered its call, so that much
 *     time is observed to have passed. The figure is a LOWER bound and not the wait: nothing has
 *     been written since, and the process is still parked.
 *   - `newest === since` — this process's own enter IS the newest row. No later record exists, so
 *     no elapsed time has been observed. That is not zero; it is no evidence, which this file
 *     answers with `UNKNOWN_CELL` (constraints 333, 353).
 *   - `newest < since` — the window holds only exits of older calls, and `reply` stamps an exit
 *     with its call's ENTRY time (`src/kernel/kernel.mjs`), so a maximum over it can predate a
 *     held enter from an earlier sample. A difference here is negative and means nothing.
 *
 * The equality case is the common one, and it is worst for the longest wait. Parking is what stops
 * records being produced: a process parks in `read`, nothing else runs, and its own enter stays the
 * newest row in the trace — so the process that has waited longest is exactly the one whose cell
 * would read `0.0`. `accountFor`'s contract says `waited` is "never a zero standing in for one",
 * and a subtraction violated it on the row a reader cares most about.
 */
export function waitedFrom(newest, since) {
  if (!Number.isFinite(newest) || !Number.isFinite(since)) return null;
  return newest > since ? newest - since : null;
}

export function accountFor(status, record, newestT, { assume = false } = {}) {
  const nr = Number(status.syscall);
  if (!Number.isFinite(nr) || nr === NOT_PARKED) {
    return { object: null, kind: "running", waited: null, why: "" };
  }
  const call = SYS_NAME[nr] || `#${nr}`;
  if (!record) {
    return { object: null, kind: "parked", call, waited: null, why: "no enter record held" };
  }
  if (record.kind !== "enter") {
    return { object: null, kind: "parked", call, waited: null, why: "last record is a return" };
  }
  if (!assume && record.nr !== nr) {
    return { object: null, kind: "parked", call, waited: null,
      why: "the held record is a different call" };
  }
  /* The duration is measured to the newest record in the trace and NOT to this program's clock.
   * `TR_TIME` is `performance.now()` in the kernel's agent, and `src/abi.mjs` states the rule: each
   * agent has its own time origin, so only durations cross the boundary. Subtracting a reader's own
   * `performance.now()` from a kernel stamp is two clocks differenced, which produces a plausible
   * number and no error anywhere. */
  const waited = waitedFrom(newestT, record.t);
  const means = WAITS_ON[call];
  if (!means) {
    return {
      object: null, kind: "parked", call, waited,
      why: NO_OBJECT[call] || "this call's first argument has no published meaning",
    };
  }
  return { object: { means, a0: record.r0, a1: record.extra },
    kind: "parked", call, waited, why: "" };
}

/**
 * One wait channel as a sentence: `wchan(object)`.
 *
 * A reader should not have to know that `syscall: 17` is a `read` or that `poll`'s first argument
 * is a count. `fd` resolves through the descriptor row the caller already read; everything else is
 * said in its own terms or not at all.
 */
export function wchanText(acct, fdRow) {
  if (acct.kind === "running") return "-";
  const means = acct.object ? acct.object.means : null;
  if (means === "fd") {
    const n = acct.object.a0;
    if (!fdRow) return `${acct.call}(fd ${n})`;
    const kindRow = FD_KINDS[fdRow.kind];
    return `${acct.call}(fd ${n} ${kindRow ? kindRow.what : `kind ${fdRow.kind}`})`;
  }
  if (means === "pid") return `${acct.call}(pid ${acct.object.a0})`;
  /* A poll over no descriptors is a sleep, and `HANDLERS.poll` honours it rather than refusing —
   * POSIX's own behaviour. It is worth naming, because "parked in poll over 0 fds" and "parked in
   * poll over 4 fds" are two different states and the count is the only part of the set that is
   * published. */
  if (means === "nfds") {
    const n = acct.object.a0;
    return n === 0 ? `${acct.call}(no fds: a sleep)` : `${acct.call}(${n} fd${n === 1 ? "" : "s"})`;
  }
  /* `clock_nanosleep` takes an i64 as two words, and the trace carries both: `r0` is `a0` and
   * `extra` is `a1` on an enter record (`src/kernel/trace.mjs`). `unpackI64` is the ABI's own
   * reader, so the figure is not re-derived here. A negative request is refused by the handler, so
   * the high word is never a negative i32 and the u32 the trace published is the same bits. */
  if (means === "ns") {
    const ns = unpackI64(acct.object.a0 | 0, acct.object.a1 | 0);
    return `${acct.call}(${(Number(ns) / 1e6).toFixed(0)} ms)`;
  }
  return acct.call;
}

/**
 * **The blocking relationships, joined by a published field.**
 *
 * This is the one thing in this program that no existing view can show, and it is a derivation over
 * two readings and nothing else: every descriptor row carries the pipe or pty it is on
 * (`src/kernel/procfs.mjs`' `pipe:`/`pty:`, which is Linux's `pipe:[inode]`), and every process
 * carries the call it is parked in. Group by the resource and both ends are in one row.
 *
 * **A resource whose scan was cut short is `incomplete` and never "one end".** The descriptor scan
 * is budgeted (`SCAN_SHARE`), so a pipe may have peers this sample did not read — and a view that
 * drew that as a pipe with a single end would be asserting the absence of something it did not look
 * for. The same holds when `--no-peers` skipped the scan entirely.
 *
 * **Both ends of a pipe are never parked at once on this kernel, which was measured and is not
 * what the shape suggests.** `Pipe.read` parks only on an empty ring with a live writer, and
 * `Pipe.write` hands its bytes to a parked reader before it considers the ring at all
 * (`#handToReaders` in `src/kernel/pipe.mjs`) — so while a reader is parked the ring is empty and
 * no writer can park, and while a writer is parked the ring is full and no reader can. The two
 * states are mutually exclusive, asserted in `bench/wchan/probe.mjs`. So a joined pipe is one
 * parked end and one named end whose state is reported: `parked` is a count and never an
 * assumption, and a row reading `reader ... parked in read <-> writer ... not parked` is the
 * correct picture rather than a half-finished one.
 *
 * **A `waitpid` is a process-to-process edge and needs no resource.** The waited pid is the call's
 * own first argument, so the edge is named directly — and whether the awaited process is a zombie
 * is the fact that says the wait is about to return rather than hanging.
 *
 * `rows` is every process row; `ends` maps a resource key to the descriptor rows found on it.
 */
export function rendezvous(rows, ends, { complete = true } = {}) {
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const out = [];

  /* The resource edges, one per pipe or pty that any parked process is waiting on. A resource
   * nobody is parked on is not a blocking relationship and is deliberately not listed: this window
   * is about what is blocked, and a listing of every open pipe is `lsof`. */
  const wanted = new Set();
  for (const r of rows) {
    if (r.acct.kind !== "parked" || !r.pairKey) continue;
    wanted.add(r.pairKey);
  }
  for (const key of [...wanted].sort()) {
    const holders = (ends.get(key) || []).slice()
      .sort((a, b) => a.pid - b.pid || a.fd - b.fd);
    const parts = holders.map((h) => {
      const who = byPid.get(h.pid);
      const end = FD_END[h.kind] || (FD_KINDS[h.kind] ? FD_KINDS[h.kind].what : `kind ${h.kind}`);
      const what = who && who.acct.kind === "parked"
        ? `parked in ${who.acct.call}`
        : "not parked";
      return `${end} ${who ? who.prog : "?"}(${h.pid}) fd ${h.fd} ${what}`;
    });
    const parked = holders.filter((h) => {
      const who = byPid.get(h.pid);
      return who && who.acct.kind === "parked";
    }).length;
    out.push({
      key,
      joined: complete && holders.length > 1,
      incomplete: !complete,
      parked,
      text: `${key}: ${parts.join("  <->  ") || "no descriptor rows read"}`
        + (complete ? "" : "  (peers incomplete: the descriptor scan did not finish)"),
    });
  }

  /* The process edges. A `waitpid` names its target, so the edge needs no resource — and the
   * target's own state is what separates a wait that is about to return from one that is not. */
  for (const r of rows) {
    if (r.acct.kind !== "parked" || !r.acct.object || r.acct.object.means !== "pid") continue;
    const target = r.acct.object.a0;
    const who = byPid.get(target);
    /* A negative or zero `a0` is `waitpid`'s any-child form and names no process, so it must not be
     * drawn as a pid. POSIX spells it -1; this kernel's handler takes the same shape. */
    if (target <= 0) {
      out.push({
        key: `pid ${r.pid}`, joined: false, incomplete: false, parked: 1,
        text: `${r.prog}(${r.pid}) is parked in ${r.acct.call} for any child, so no one process is `
          + "named",
      });
      continue;
    }
    const state = who ? who.state : "gone";
    out.push({
      key: `pid ${r.pid}->${target}`,
      joined: Boolean(who),
      incomplete: false,
      parked: 1,
      text: `${r.prog}(${r.pid}) parked in ${r.acct.call}  <->  `
        + `${who ? who.prog : "?"}(${target}) is ${state}`
        + (state === "zombie" ? " — the wait will return" : ""),
    });
  }
  return out;
}

/**
 * The process tree as a flat list, each row carrying its depth.
 *
 * There is no `fork` here (constraint 20), so every process arrived through `spawn` and the parent
 * link is the only structure there is — which is why this is a tree over `ppid` and not over
 * anything richer. A root is a process whose parent is not in the live set: the shell's own parent
 * is the page, which has no pid.
 *
 * `pgid` and `sid` are columns and not a second tree. A process group is a flat set within a
 * session and both are published per row, so a reader can see that a pipeline shares a pgid without
 * this function claiming to draw three nested structures at once.
 *
 * Pids are monotonic (`src/kernel/table.mjs`), so `ppid < pid` always and a cycle is impossible —
 * the `seen` guard is kept anyway, because a flat list built from a cyclic parent map does not
 * throw, it loops.
 */
export function treeOrder(rows) {
  const kids = new Map();
  const have = new Set(rows.map((r) => r.pid));
  const roots = [];
  for (const r of rows) {
    if (r.ppid && have.has(r.ppid) && r.ppid !== r.pid) {
      if (!kids.has(r.ppid)) kids.set(r.ppid, []);
      kids.get(r.ppid).push(r);
    } else {
      roots.push(r);
    }
  }
  const out = [];
  const seen = new Set();
  const walk = (row, depth) => {
    if (seen.has(row.pid)) return;
    seen.add(row.pid);
    out.push({ ...row, depth });
    for (const kid of (kids.get(row.pid) || []).sort((a, b) => a.pid - b.pid)) walk(kid, depth + 1);
  };
  for (const root of roots.sort((a, b) => a.pid - b.pid)) walk(root, 0);
  // A row reachable from no root — impossible while pids are monotonic, drawn rather than dropped.
  for (const r of rows.sort((a, b) => a.pid - b.pid)) if (!seen.has(r.pid)) walk(r, 0);
  return out;
}

/**
 * This program's geometry and its algorithms, exported, in CSS pixels — for the reason
 * `FILES_METRICS`, `TOP_METRICS` and `STRACE_METRICS` are: a driver outside the process has to know
 * where a row is, and a copy of these numbers is a copy that drifts.
 *
 * `rowAt` is the declared inverse of `rowTopAt` and takes the same scroll offset, so a driver that
 * aims at row N of a scrolled list MUST use the offset the program reports (`scrollCss` in its
 * account) rather than assume 0.
 *
 * `accountFor`, `wchanText`, `rendezvous`, `treeOrder`, `parseTrace` and `makeLastSeen` are here
 * because a clause MUST NOT restate them. A check that wrote its own wait-channel reconstruction
 * would assert its own belief about what a process is blocked on.
 */
export const WCHAN_METRICS = Object.freeze({
  CENSUS_H, COLHEAD_H, HEAD_TOP, ROWS_TOP, ROW_H, DETAIL_H, REND_H, REND_LINES, BAND_H, FOOT_H,
  PAD, TABLE_W, ROWS_WANTED, ROWS_CAP, DEFAULT_H, TEXT_PX, LEAD,
  TITLE_Y, STATS_Y, FUTEX_Y, CENSUS_Y, COLHEAD_Y, TRANSPORT_W, TRANSPORT_H,
  OPS_PER_ROW, CHROME_OPS, UNKNOWN_CELL, NOT_PARKED, TRACE_PATH, REFRESH_MS, SCAN_SHARE,
  MONO_ADVANCE_PER_PX,
  REARM_MS, HB_MISS_LIMIT, HB_PERIOD_MS,
  FD_KINDS, FD_END, WAITS_ON, NO_OBJECT, COLUMNS,
  rowTop: (i) => ROWS_TOP + i * ROW_H,
  rowMid: (i) => ROWS_TOP + i * ROW_H + ROW_H / 2,
  rowTopAt: (i, scroll = 0) => ROWS_TOP + i * ROW_H - scroll,
  rowMidAt: (i, scroll = 0) => ROWS_TOP + i * ROW_H + ROW_H / 2 - scroll,
  rowAt: (yCss, scroll = 0) => Math.floor((yCss + scroll - ROWS_TOP) / ROW_H),
  firstRowAt: (scroll = 0) => Math.max(0, Math.floor(scroll / ROW_H)),
  maxRows: maxRowsFor,
  maxScroll: (n, hCss) => maxScrollFor(n, maxRowsFor(hCss)),
  /**
   * Where the band starts, given the live client height and how many rows are drawn under the
   * headers.
   *
   * The band is about the cursor's row, so it follows the rows and is pinned to the bottom only
   * when they reach it. A desktop holds a handful of processes and a maximized window is most of a
   * screen tall, so the bottom anchor alone put the panel describing the selected process about
   * 700 CSS px below it, with nothing in between — a reader has to hold the row in their head
   * while they travel to the sentence about it, which is the one thing a small working memory
   * cannot do.
   *
   * `Math.min` is what makes the bottom position a ceiling rather than the answer: a list long
   * enough to scroll fills to `maxRows` and the band is where it always was, so nothing about a
   * full window changes.
   *
   * The band is not a hit test target, and saying otherwise was wrong in the first version of this
   * docstring. `pressVerb` bounds a press by `ROWS_TOP + maxRows * ROW_H` and never calls this, so
   * once the band follows the rows up it sits INSIDE the press region — harmless only because
   * `rowAt` there answers an index past `visibleRows(st).length` and the press resolves to no verb.
   * A row the band covers would be selectable through it, which is why the band must stay below
   * the last drawn row and the gap must stay positive.
   *
   * `rowsShown` is required and has no default. A default would turn a caller that forgot it into
   * the old bottom anchor — a plausible wrong number rather than a failure — which is the
   * incident `src/bin/inspect.mjs` records costing the process pane every press. `Infinity` was
   * that default. The throw is the loud form: the only caller is `render`, so it fires on a
   * programming error and never on a reader.
   */
  SEAMS, SEAM_FLOOR,
  /* The column boundaries and each column's character budget, published for a driver. */
  ALL_SEAMS, COL_BAND, COL_MIN_GAP, COL_MIN_CHARS,
  colBudgetFor: (wCss, hCss, off, rowsShown = 20, cols) => colFrameOf(
    { w: wCss, h: hCss }, off, rowsShown, cols),
  /** The divider, its position and its bounds, resolved against one box and the rows drawn. The
   *  hit test, the drawing and the band's own geometry all read this one answer. */
  seamFrameFor: (wCss, hCss, off, rowsShown, cols) =>
    bandHeldAt({ w: wCss, h: hCss }, off, rowsShown, cols).frame,
  /** Where the band's top IS, which is not always its seam: an undragged seam floats up to meet a
   *  short list and a dragged one does not. See `SEAM_BAND` for why. */
  bandTopHeld: (wCss, hCss, off, rowsShown) =>
    bandHeldAt({ w: wCss, h: hCss }, off, rowsShown).top,
  bandTopFor: (hCss, rowsShown) => {
    if (!Number.isFinite(rowsShown)) {
      throw new Error(`wchan bandTopFor: rowsShown is ${rowsShown}; the caller must pass how many `
        + "rows it drew, because a band placed from a guess is drawn where no row ends");
    }
    return Math.min(hCss - FOOT_H - BAND_H, ROWS_TOP + rowsShown * ROW_H + BAND_GAP);
  },
  /** Which column a text run at `xCss` belongs to, or `null`. `src/views/columns.mjs`'
   *  `colOfX` carries the derivation, and why a column's own table cannot answer it. */
  columnOfX: (xCss, right) => colOfX(COLUMNS, right, TEXT_PX - 1, xCss, PAD),
  /**
   * The live/paused box, and its hit test, as a declared pair. `src/bin/strace.mjs`' transport, for
   * its reason: a control drawn in one place and hit-tested in another is a live-looking button
   * that does nothing, which this project treats as the defect.
   */
  transportBoxFor: (wCss) => ({
    x: Math.max(TABLE_W, wCss) - PAD - TRANSPORT_W, y: TITLE_Y - 1,
    w: TRANSPORT_W, h: TRANSPORT_H,
  }),
  inTransport: (xCss, yCss, wCss) => {
    const b = WCHAN_METRICS.transportBoxFor(wCss);
    return xCss >= b.x && xCss <= b.x + b.w && yCss >= b.y && yCss <= b.y + b.h;
  },
  monoFit, clipTo, parseKeyed, parseTrace, makeLastSeen, accountFor, waitedFrom, wchanText,
  rendezvous,
  treeOrder,
});

/**
 * THE READING: everything this window learns about the system, and nothing about how it is drawn.
 * It issues syscalls through the `env` it is HANDED and closes over none, which is the whole of a
 * view's relationship to capability -- it receives one per call exactly as a program does, and
 * holds nothing between calls.
 *
 * Returns 0, or a negative errno from the first file it could not read. `ctx` is read for `env`,
 * `std`, `account`, `assumeEnter`, `noPeers` and `lastSeen`, and the five readings are written
 * back onto it so one call advances a caller's whole world.
 *
 * WHAT IS DELIBERATELY NOT HERE: the cursor and the scroll. The sampler used to pick an opening
 * cursor and re-clamp the scroll in its last eleven lines, which made the reading depend on
 * `visible`, `setScroll` and `clamp` -- three functions a window owns and a reading has no
 * business holding. Those eleven lines stayed with the caller, so a second window over the same
 * readings keeps its own cursor instead of fighting this one for it.
 */
export function readSample(ctx, now) {
  const { env, std, account, assumeEnter, noPeers, lastSeen } = ctx;
  let { rows, ends, edges, peersComplete, lastSampleAt } = ctx;
  /* One write-back for three exits, so an early errno cannot leave the caller holding half a
   * sample it has no way to detect. */
  const done = (code) => {
    Object.assign(ctx, { rows, ends, edges, peersComplete, lastSampleAt });
    return code;
  };
  let spent = 0;
  account.intervalMs = account.samples ? now - lastSampleAt : 0;
  lastSampleAt = now;

  const traceText = std.readFileText(env, TRACE_PATH);
  spent += 3;
  if (typeof traceText === "number") return done(traceText);
  const trace = parseTrace(traceText);
  const absorbed = lastSeen.absorb(trace.rows);
  account.records = trace.rows.length;
  account.mine = trace.rows.filter((r) => r.pid === env.pid).length;
  account.minePct = trace.rows.length ? (account.mine / trace.rows.length) * 100 : 0;
  account.dropped = Number(trace.head.dropped || 0);
  account.undersized = Number(trace.head.undersized || 0);
  account.missed = absorbed.missed;
  /** The newest stamp in the trace, in the kernel's agent. Every duration below is measured
   *  against it, and never against this process's own clock.
   *
   *  A maximum and not the last row by seq, because `t` is not monotonic in seq order: `reply`
   *  stamps an exit with its call's ENTRY time (`src/kernel/kernel.mjs`), so an exit written now
   *  can carry a stamp older than an enter written before it, and exits are half the records.
   *  Taking `rows[rows.length - 1].t` let a long call's exit date the window, and a process that
   *  entered later and is still parked then drew a NEGATIVE `WAITED (ms)`. `src/bin/syscount.mjs`
   *  already took the maximum for the same question, so the two siblings disagreed. */
  let newestT = NaN;
  for (const r of trace.rows) if (!(r.t <= newestT)) newestT = r.t;

  const names = std.listDir(env, "/proc");
  spent += 3;
  if (typeof names === "number") return done(names);

  /* The descriptor scan's budget for this sample, from the previous sample's measured cost. The
   * first sample has none and scans unbounded, which is stated rather than seeded with a figure
   * invented here. */
  const budget = account.msPerFdRead > 0
    ? Math.max(1, Math.floor((REFRESH_MS * SCAN_SHARE) / account.msPerFdRead))
    : Infinity;
  account.fdBudget = Number.isFinite(budget) ? budget : 0;

  const flat = [];
  const nextEnds = new Map();
  let fdLines = 0;
  let fdSkipped = 0;
  let scanMs = 0;
  let parked = 0;
  let accounted = 0;
  let unaccounted = 0;
  let skew = 0;
  let zombies = 0;
  let badDepth = 0;

  for (const entry of names) {
    if (!/^\d+$/.test(entry.name)) continue;
    const pid = Number(entry.name);
    const statusText = std.readFileText(env, `/proc/${pid}/status`);
    spent += 3;
    /* A PID that exits between the listing and the read is skipped and not reported as a zero
     * row: it is gone, not idle. `src/bin/top.mjs`' rule and `src/bin/ps.mjs`' before it. */
    if (typeof statusText === "number") continue;
    const status = parseKeyed(statusText);
    const cmdline = std.readFileText(env, `/proc/${pid}/cmdline`);
    spent += 3;
    // nul-separated, as `/proc/<pid>/cmdline` says it is; the first entry is the program.
    const prog = typeof cmdline === "string"
      ? ((cmdline.split("\u0000").filter((s) => s.length)[0] || "?").replace(/^.*\//, ""))
      : "?";

    const record = lastSeen.get(pid);
    const acct = accountFor(status, record, newestT, { assume: assumeEnter });
    if (record && record.kind === "enter" && record.nr !== Number(status.syscall)) skew += 1;
    if (acct.kind === "parked") parked += 1;

    /* The depth of the syscall channel, which is the futex half of this window as a figure.
     * `calls - replies` is 1 while a process is parked in `Atomics.wait` on its own seq word and
     * 0 between calls; nothing else is reachable, and a second reply for one call is exactly the
     * defect constraint 98 records. So a depth that disagrees with `syscall:` is drawn warm. */
    const depth = Number(status.calls || 0) - Number(status.replies || 0);
    const wantDepth = acct.kind === "parked" ? 1 : 0;
    if (depth !== wantDepth) badDepth += 1;
    if ((status.state || "") === "zombie") zombies += 1;

    /* The descriptor the parked call named, read only when the wait channel says there is one.
     * A row for every fd would be the peer scan, which is budgeted below. */
    let fdRow = null;
    if (acct.object && acct.object.means === "fd") {
      const t0 = performance.now();
      const text = std.readFileText(env, `/proc/${pid}/fd/${acct.object.a0}`);
      scanMs += performance.now() - t0;
      spent += 3;
      fdLines += 1;
      if (typeof text !== "number") fdRow = parseKeyed(text);
    }

    /* The resource this process is parked on, and separately whether it is a pairing. Both are
     * derived from the kind's own row and the published id, so a kind that names no field
     * produces no key and a reader is told nothing rather than something false.
     *
     * `pairKey` is empty for a window and `resourceKey` is NOT, which is the distinction
     * `FD_KINDS`' `pairs` carries: the window is named in `ON` and is not drawn as a blocking
     * relationship, because the other holder of a window is not what a parked reader is waiting
     * for. */
    let resourceKey = "";
    let pairKey = "";
    if (fdRow) {
      const kindRow = FD_KINDS[Number(fdRow.kind)];
      const field = kindRow ? kindRow.field : "";
      if (field && fdRow[field] !== undefined) {
        resourceKey = `${field} ${fdRow[field]}`;
        if (kindRow.pairs) pairKey = resourceKey;
      }
    }
    /* Accounted means the object is known, NOT that it is joinable. A park on a regular file has
     * a known object and no peer — `FD_KINDS` declares no join for `F_FILE`, correctly — so
     * counting it as unaccounted would make an honest reading look like a missing one.
     * `resources` is the separate figure for how many joins were found. */
    if (acct.object) accounted += 1;
    else if (acct.kind === "parked") unaccounted += 1;

    flat.push({
      pid,
      ppid: Number(status.ppid || 0),
      pgid: Number(status.pgid || 0),
      sid: Number(status.sid || 0),
      state: status.state || "?",
      prog,
      status,
      acct,
      depth,
      badDepth: depth !== wantDepth,
      fdRow,
      resourceKey,
      pairKey,
      mine: pid === env.pid,
    });
  }

  /* The peer scan: every descriptor of every process, which is the only way to find the other end
   * of a resource a parked process named. Budgeted, and what it could not read is reported — a
   * pipe whose peers were not all read must not be drawn as a pipe with one end. */
  peersComplete = !noPeers;
  if (!noPeers) {
    for (const row of flat) {
      const fds = std.listDir(env, `/proc/${row.pid}/fd`);
      spent += 3;
      if (!Array.isArray(fds)) continue;
      for (const e of fds) {
        if (!/^\d+$/.test(e.name)) continue;
        if (fdLines >= budget) { fdSkipped += 1; peersComplete = false; continue; }
        const fd = Number(e.name);
        const t0 = performance.now();
        const text = std.readFileText(env, `/proc/${row.pid}/fd/${fd}`);
        scanMs += performance.now() - t0;
        spent += 3;
        fdLines += 1;
        if (typeof text === "number") continue;
        const line = parseKeyed(text);
        const kind = Number(line.kind);
        const kindRow = FD_KINDS[kind];
        // Only a pairing kind is collected. A window's holders are not two ends of a blocking
        // relationship, so gathering them here would give `rendezvous` a resource to draw.
        const field = kindRow && kindRow.pairs ? kindRow.field : "";
        if (!field || line[field] === undefined) continue;
        const key = `${field} ${line[field]}`;
        if (!nextEnds.has(key)) nextEnds.set(key, []);
        nextEnds.get(key).push({ pid: row.pid, fd, kind });
      }
    }
  }
  /* The cost per descriptor read, measured, which is what next sample's budget is derived from.
   * A sample that read none leaves the previous measurement in place rather than resetting it to
   * zero, which would make the next budget infinite. */
  if (fdLines > 0) account.msPerFdRead = scanMs / fdLines;

  rows = treeOrder(flat);
  ends = nextEnds;
  edges = rendezvous(rows, ends, { complete: peersComplete });
  lastSeen.forget(new Set(flat.map((r) => r.pid)));

  account.samples += 1;
  account.sampleCalls = spent;
  account.fdLines = fdLines;
  account.fdSkipped = fdSkipped;
  account.procs = rows.length;
  account.parked = parked;
  account.accounted = accounted;
  account.unaccounted = unaccounted;
  account.skew = skew;
  account.zombies = zombies;
  account.badDepth = badDepth;
  account.held = lastSeen.stats.held;
  account.edges = edges.length;
  account.joined = edges.filter((e) => e.joined).length;
  account.incomplete = edges.filter((e) => e.incomplete).length;
  account.resources = ends.size;
  return done(0);
}

/**
 * THE DRAWING, AS A TOTAL FUNCTION OF A STATE RECORD. It returns a display list and performs no
 * syscall, so `src/bin/wchan.mjs` and the unified window both draw the same picture from the same
 * expression and neither owns it. The caller draws: `render` must not know which window it is for.
 *
 * EVERY FIELD IS REQUIRED and there are no defaults. A missing one is a `TypeError` at the first
 * read rather than a panel drawn from `undefined`, which is the failure this shape exists to make
 * loud -- a view that silently drew a blank band is the defect `top` and `strace` both shipped.
 *
 * The top level of this module MUST stay cheap. Every process preloads it (`PROGRAM_IMPORTS` in
 * `src/kernel/exec.mjs` requires it), and 331 KB of function bodies costs 0.16 ms per process
 * against 5.60 ms for the same bytes executed at module scope -- measured under node workers,
 * 31 reps, median, with an empty module as the baseline. Frozen tables are fine; work is not.
 */
export function render(state) {
  const {
    account, assumeEnter, cursorPid, cursorRow, edges,
    made, maxRows, noPeers, paused, px,
    rows, scroll, seamHeld, seamOffset, std, tableW, viewH,
    visible,
  } = state;
  const list = visible();
  const first = WCHAN_METRICS.firstRowAt(scroll);
  const shown = list.slice(first, first + maxRows + 1);
  const right = tableW - PAD;
  const hair = Math.max(1, px(1));
  /* One resolution of the divider, read by the band's own geometry below AND by the hairline
     drawn over it at the end, so a reader grabs the line that is actually between the sections. */
  const box = { w: tableW, h: viewH };
  /* The drawn column set is resolved BEFORE the frame, because the frame carries one boundary per
     drawn column and `ON` is withheld on a quiet desktop (`bandHeldAt`). */
  const tableCols = columnsFor(list);
  const held = bandHeldAt(box, seamOffset, Math.min(list.length, maxRows), tableCols);
  const bandTop = held.top;
  const cols = monoFit(tableW - PAD * 2, TEXT_PX - 2);
  const ops = [{ op: DL_CLEAR, a0: PAPER }];

  /* ── the title: the one figure this window exists for ──────────────────────────────────── */
  ops.push(...encodeTextRun(clipTo(
    `${account.parked} of ${account.procs} processes parked`
    + `${account.edges ? ` · ${account.joined} of ${account.edges} relationships joined` : ""}`,
    44), {
    x: px(PAD), y: px(TITLE_Y), size: px(TEXT_PX + 1), rgba: INK, flags: DLT_BOLD | DLT_MONO,
  }));
  const tbox = WCHAN_METRICS.transportBoxFor(tableW);
  ops.push({
    op: DL_FILL_RECT, a0: px(tbox.x), a1: px(tbox.y), a2: px(tbox.w), a3: px(tbox.h),
    a4: paused ? WARN_INK : TRACK_FILL,
  });
  /* It says which state it is in and NOT which action it offers. A button labelled `pause` while
   * the sampler is already stopped is the ambiguity every transport control has; this one reads
   * `live` or `paused`, which is what a reader came to find out. */
  ops.push(...encodeTextRun(clipTo(paused ? "|| paused" : "> live", 12), {
    x: px(tbox.x + tbox.w - 5), y: px(TITLE_Y + 2), size: px(TEXT_PX - 2),
    rgba: paused ? PAPER : OUTLINE, flags: DLT_MONO | DLT_BOLD | DLT_RIGHT,
  }));

  /* The sample's own cost, right-anchored. The interval is measured and not `REFRESH_MS`: the
   * loop samples when at least that has passed, so the nominal figure under-reports the slip. */
  ops.push(...encodeTextRun(clipTo(
    `sample ${account.samples} · ${account.intervalMs ? `${account.intervalMs.toFixed(0)} ms ago`
      : "first"} · ${account.sampleCalls} calls, ${account.fdLines} fd rows · `
    + `${account.minePct.toFixed(0)}% of the trace is mine`, 78), {
    x: px(right), y: px(STATS_Y), size: px(TEXT_PX - 2), rgba: INK_DIM,
    flags: DLT_MONO | DLT_RIGHT,
  }));

  /* ── the futex line, and every number in it is the ABI's own ───────────────────────────────
   * Blocking here is `Atomics.wait` on a `SharedArrayBuffer` word, which is a real futex: the
   * park is finite and re-arms, and the kernel's heartbeat is the liveness signal rather than
   * elapsed time (constraint 46). A process parked in it cannot service `postMessage`, which is
   * why signals arrive through the SAB control word (constraint 16) — and that is why this window
   * can show a parked process at all rather than a hung one.
   *
   * The figures are imported from `src/abi.mjs` and NOT written down, because a reader-facing
   * number has to be derived from what it names (constraint 380). */
  ops.push(...encodeTextRun(clipTo(
    `every park is Atomics.wait on the SAB: re-arms every ${REARM_MS} ms, gives up after `
    + `${HB_MISS_LIMIT} missed heartbeats at ${HB_PERIOD_MS} ms`, cols), {
    x: px(PAD), y: px(FUTEX_Y), size: px(TEXT_PX - 2), rgba: INK_DIM, flags: DLT_MONO,
  }));

  /* ── the census: what could NOT be said, and it is silent when there is nothing ────────────
   * D7's rule — "a trace view that silently drops records shows a clean picture of a broken
   * system" — applied to a view whose whole subject is a figure that may be absent. A line that
   * appears only when something is missing is strictly more legible than one that always reads
   * zero: a reader learns to ignore a permanent `0`. */
  const notes = [];
  if (account.unaccounted) {
    notes.push(`${account.unaccounted} park(s) with no object: `
      + "the enter record is outside the window");
  }
  if (account.missed) notes.push(`${account.missed} record(s) went past between samples`);
  if (account.dropped) notes.push(`the ring overwrote ${account.dropped}`);
  if (account.skew) notes.push(`${account.skew} held record(s) name another call`);
  if (account.fdSkipped) {
    notes.push(`${account.fdSkipped} descriptor(s) unread: over the ${account.fdBudget}-row `
      + "budget for this sample");
  }
  if (noPeers) notes.push("--no-peers: nothing is joined");
  if (account.badDepth) {
    notes.push(`${account.badDepth} process(es) disagree about channel depth`);
  }
  if (account.undersized) notes.push("the trace ring is undersized");
  if (assumeEnter) notes.push("--assume-enter: held records are NOT corroborated");
  if (notes.length) {
    ops.push(...encodeTextRun(clipTo(notes.join(" · "), cols), {
      x: px(PAD), y: px(CENSUS_Y), size: px(TEXT_PX - 2), rgba: WARN_INK, flags: DLT_MONO,
    }));
  }

  /* The columns that have a datum, read once by the heads and by the cells, so a head cannot be
   * drawn over a column the rows leave empty. */
  /* Where each column sits NOW and how much of its cell survives, from the frame already resolved
     above. Given `tableCols` and not `COLUMNS`, so a dropped column leaves no gap in the budgets --
     and the boundary it owned goes with it, since the frame only carries rows the table still has.
     This view already clipped to `col.max`; the budget is that cap AND the room, whichever is
     smaller, so a column a reader narrowed clips where they put the boundary.
     Through `colBudgetWith`, which the metrics call too: a budget written out a second time here is
     how the drawn table and the measured one came apart once already. */
  const budget = colBudgetWith(held.frame, box, tableCols);
  const budgetOf = (head) => budget.find((b) => b.head === head);
  for (const col of tableCols) {
    ops.push(...encodeTextRun(colCell(col.head, budgetOf(col.head)), {
      x: px(budgetOf(col.head).at), y: px(COLHEAD_Y), size: px(TEXT_PX - 1), rgba: HEAD_INK,
      flags: DLT_BOLD | DLT_MONO,
    }));
  }
  ops.push({
    op: DL_FILL_RECT, a0: px(PAD), a1: px(ROWS_TOP - 3), a2: px(right - PAD), a3: hair,
    a4: RULE,
  });

  /* The list's viewport. Both extents floor at one surface px: the kernel refuses a degenerate
   * clip and the refusal takes the whole batch, so the window would go blank with no error. */
  ops.push({
    op: DL_CLIP, a0: 0, a1: px(ROWS_TOP), a2: Math.max(1, px(tableW)),
    a3: Math.max(1, px(maxRows * ROW_H)),
  });

  shown.forEach((row, n) => {
    const i = first + n;
    const top = WCHAN_METRICS.rowTopAt(i, scroll);
    if (row.pid === cursorPid) {
      ops.push({
        op: DL_FILL_RECT, a0: px(PAD), a1: px(top), a2: px(right - PAD), a3: px(ROW_H),
        a4: CURSOR_FILL,
      });
      ops.push({
        op: DL_STROKE_RECT, a0: px(PAD), a1: px(top), a2: px(right - PAD), a3: px(ROW_H),
        a4: OUTLINE, a5: hair,
      });
    }
    /* Four inks, and each says one thing. A figure that contradicts itself is warm, a zombie is
     * warm, a parked process is amber, this program's own row is dim, and a running process is
     * the paper's ink. */
    const ink = row.badDepth || row.state === "zombie"
      ? WARN_INK
      : (row.mine ? SELF_INK : (row.acct.kind === "parked" ? PARKED_INK : INK));
    const cell = {
      pid: row.pid, prog: row.prog, depth: row.depth, pgid: row.pgid, sid: row.sid,
      wchan: wchanText(row.acct, row.fdRow),
      on: onCellOf(row),
      /* A park with no enter record carries no duration. Not a zero: `0.0` reads as an
       * instantaneous call, which is exactly the figure constraints 353 and 354 were written
       * about. A measured zero is a real reading and prints as one. */
      waited: row.acct.waited === null ? UNKNOWN_CELL : row.acct.waited.toFixed(1),
    };
    for (const col of tableCols) {
      ops.push(...encodeTextRun(colCell(col.of(cell), budgetOf(col.head)), {
        x: px(budgetOf(col.head).at), y: px(top + TEXT_DY), size: px(TEXT_PX - 1),
        rgba: col.head === "ON" || col.head === "WCHAN" ? ink : (ink === INK ? INK_DIM : ink),
        flags: DLT_MONO,
      }));
    }
  });

  ops.push({ op: DL_CLIP, flags: DLC_RESET });

  /* ── the bottom band: the cursor's own facts, then the rendezvous ────────────────────────── */
  ops.push({
    op: DL_FILL_RECT, a0: 0, a1: px(bandTop), a2: Math.max(1, px(tableW)),
    a3: Math.max(1, px(BAND_H)), a4: BAND_PAPER,
  });
  ops.push({
    op: DL_FILL_RECT, a0: px(PAD), a1: px(bandTop), a2: px(tableW - PAD * 2), a3: hair,
    a4: RULE,
  });

  const cur = cursorRow();
  const line = (text, y, rgba, bold = false) => {
    ops.push(...encodeTextRun(clipTo(text, cols), {
      x: px(PAD), y: px(y), size: px(TEXT_PX - 2), rgba,
      flags: DLT_MONO | (bold ? DLT_BOLD : 0),
    }));
  };
  if (cur) {
    line(`pid ${cur.pid}  ${cur.prog}  ppid ${cur.ppid}  pgid ${cur.pgid}  sid ${cur.sid}  `
      + `state ${cur.state}  depth ${cur.depth}  kernel ${cur.status.kernelms ?? UNKNOWN_CELL} ms`
      + `  calls ${cur.status.calls ?? UNKNOWN_CELL}`
      + `  errors ${cur.status.errors ?? UNKNOWN_CELL}`,
    bandTop + 4, INK, true);
    const sentence = cur.acct.kind === "running"
      ? `in no call: syscall ${NOT_PARKED}, so this process is running its own code or between `
        + "calls"
      : `parked in ${wchanText(cur.acct, cur.fdRow)}`
        + (cur.resourceKey ? ` on ${cur.resourceKey}` : "")
        + (cur.acct.waited === null
          ? ` · waited ${UNKNOWN_CELL}${cur.acct.why ? ` (${cur.acct.why})` : ""}`
          : ` · waited ${cur.acct.waited.toFixed(1)} ms`)
        + (cur.acct.why && cur.acct.waited !== null ? ` · ${cur.acct.why}` : "");
    line(sentence, bandTop + 4 + LEAD,
      cur.acct.kind === "parked" ? PARKED_INK : INK_DIM);
  } else {
    line("no process selected", bandTop + 4, INK_DIM);
    line(rows.length ? "press up or down" : "no processes in this sample",
      bandTop + 4 + LEAD, INK_DIM);
  }

  const rendTop = bandTop + DETAIL_H;
  ops.push({
    op: DL_FILL_RECT, a0: px(PAD), a1: px(rendTop), a2: px(tableW - PAD * 2), a3: hair,
    a4: RULE,
  });
  line(edges.length
    ? `Blocked on what — ${account.joined} of ${edges.length} with both ends named`
    : "Blocked on what — nothing is waiting on a named resource",
  rendTop + 4, HEAD_INK, true);
  edges.slice(0, REND_LINES).forEach((edge, n) => {
    line(edge.text, rendTop + 4 + (n + 1) * LEAD,
      edge.incomplete ? WARN_INK : (edge.joined ? JOIN_INK : INK_DIM));
  });
  if (edges.length > REND_LINES) {
    line(`... and ${edges.length - REND_LINES} more`,
      rendTop + 4 + REND_LINES * LEAD, INK_DIM);
  }

  ops.push(...encodeTextRun(clipTo(
    "up/down select · home/end ends · space live/paused · r sample now · p parked only"
    + ` · q quit · ${std.docPathFor(NAME)}`, cols), {
    x: px(PAD), y: px(viewH - FOOT_H + 2), size: px(TEXT_PX - 2), rgba: INK_DIM,
    flags: DLT_MONO,
  }));

  /* The seam LAST, over everything, because it divides what is already drawn: the band fills its
     own paper, and a hairline under a fill is a hairline that is not there. */
  ops.push(...seamOps(held.frame, box, px, seamHeld));

  return ops;
}
