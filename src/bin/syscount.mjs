// `syscount`: the kernel as the subject — what it is being asked to do, how much of it it has
// lost, and which processes are sitting inside it right now.
//
// A userland client of `/dev/trace` and `/proc` with no privilege of its own: `open`/`read`/
// `close`, the same files `cat` reads. `src/bin/top.mjs` prices what each process costs; this
// prices what the kernel is doing, which is a different subject and not a second renderer of the
// first — the one figure both could claim is kernel service time, and this program does not draw
// it (see `/usr/doc/syscount.txt` §LATENCY).
//
// What it shows, what it refuses to show, and why each figure means what it means are in the man
// page, at `/usr/doc/syscount.txt` (`std.docPathFor`) — `src/bin/top.mjs`' rule, and the owner's
// words behind it: *"remove the comment about what top is. If anything, that should all be in a
// man page."*
//
// What stays here is what a reader of the code needs, beside the code that needs it. Four facts are
// load-bearing and are commented where they bite:
//
//   A call is counted at its exit, never at its enter. The kernel writes two records per syscall
//   (`src/kernel/trace.mjs`), and an enter with no exit is a call with no result — counting it
//   would put a call that may still fail into the denominator of `FAIL%`. In flight is its own
//   column.
//
//   The open map is keyed by pid alone, which is a deliberate difference from `src/bin/xray.mjs`'
//   `(pid, nr)` join and is strictly more diagnostic. Both rest on the same fact — a process is
//   parked in the one call it issued (`src/libos/syscall.mjs`) — but a pid-keyed map can see a lost
//   exit, because a second enter for a pid that already has one open is evidence that the first
//   one's exit never arrived. A `(pid, nr)` map stores the second beside the first and reports
//   nothing. `--pair-by-nr` is that world.
//
//   A latency is wall time inside the call and not kernel service time. A blocking `read` on an
//   empty pipe is mostly a parked process. The service figure is `/proc/<pid>/status`' `kernelms`
//   and `top`'s `KRNL%`; this is `syscount -L`'s quantity, and the two must never be read as one.
//
//   A duration that cannot be measured is withheld and counted, never rendered as `0` (constraints
//   353, 354). `TIMED` beside `CALLS` is what makes the latency columns' coverage a reading.
//
// The name is bcc's `syscount(8)` — "Summarize syscall counts and latencies"
// (<https://github.com/iovisor/bcc/blob/v0.30.0/man/man8/syscount.8>), whose columns are a syscall,
// a count and a time. That is this window's table. What bcc's tool has no analogue for is the ring
// census, and it is not decoration here: the instrument is readable from inside the system, so its
// loss is a fact a reader is owed (`MILESTONES.md` §D7 — "a trace view that silently drops records
// shows a clean picture of a broken system").
//
// Usage
//
//   syscount [-c ms]          ms is how long an idle window stays open
//   syscount --naive-latency  a negative control and nothing else: an exit whose enter was never
//                             seen is dated from the oldest record of the reading instead of having
//                             its figure withheld. Constraints 353/354's defect, as a world.
//   syscount --zero-untimed   a negative control and nothing else: a latency cell with no timed
//                             call in it draws `0.0` instead of the unknown mark, so "not measured"
//                             and "instantaneous" become one claim.
//   syscount --pair-by-nr     a negative control and nothing else: the open map is keyed by
//                             `(pid, nr)`, which cannot see a lost exit. `lostExits` goes to 0 and
//                             two calls of one process are held open at once.
//   syscount --no-census      a negative control and nothing else: the ring band omits `dropped`
//                             and this reader's own `missed`, which is D7's own control.
//
// Keys are in `/usr/doc/syscount.txt`, for the reason `top`'s and `xray`'s are: a legend that can
// only be written in the space left over is a legend that will be wrong.
//
// The contract this program is written against is in src/bin/true.mjs.

import {
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EINTR, EHOSTGONE,
  WEV_KEY, WEV_CLOSE, WEV_DESTROYED, WEV_RESIZE, WEV_FOCUS, WEV_POINTER, WEV_CLIENT, WEV_WHEEL,
  WPTR_DOWN, WPTR_LEAVE, WWHEEL_PAGE, WWHEEL_COALESCED,
  WKEY_UP, WKEY_DOWN, WKEY_HOME, WKEY_END, keyBytesOf, keysymOf, wheelAt,
  DL_CLEAR, DL_FILL_RECT, DL_CLIP, DLC_RESET,
  DLT_BOLD, DLT_MONO, DLT_RIGHT, encodeTextRun,
  DL_MAX_OPS, textOpCount, MONO_ADVANCE_PER_PX, SYS_NAME,
} from "/src/abi.mjs";

const NAME = "syscount";

const POLL_MS = 100;
const CEILING_MS = 600000;

/**
 * How often the trace and `/proc` are re-read. One second, as `src/bin/top.mjs`' is, and for its
 * reason: A faster cadence would mostly measure this program's own syscalls, which land in the very
 * ring it is reading.
 *
 * It is NOT A window the figures are per. The table is cumulative from the moment the window opened
 * — bcc's `syscount` with no `-i` is too — so a slipped interval costs coverage and never a wrong
 * rate. `sampleMs` is published so the slip is a reading; `missed` is what says it cost anything.
 */
const SAMPLE_MS = 1000;

/** Where the trace is. `src/kernel/devfs.mjs`' own row, and this program holds no other route to
 *  It.
 *
 *  A second copy of A path `src/bin/xray.mjs` ALSO spells, and the move is blocked for the reason
 *  `CLAUDE.md` §Known second copies gives for `UNKNOWN_CELL`: The one definition belongs in
 *  `src/libos/std.mjs`, no program may import that statically (`PROGRAM_IMPORTS` in
 *  `src/kernel/exec.mjs` has one entry), and this is needed at module scope. `/usr/doc` is the
 *  counter-example that shows the shape when it is reachable — `std.docPathFor` is called at run
 *  time off `env.std`, and so is derived here rather than spelled. */
const TRACE_PATH = "/dev/trace";

/* ── the layout, in CSS pixels ──────────────────────────────────────────────────────────────────
 * Every number in this block is CSS px and `px` below is the one place they become surface px —
 * `src/bin/top.mjs`' rule, for its reason: A table is read, so its metrics belong in the reader's
 * unit, and the same integer handed to `win_surface` is half the size on the reference display. */

/** The lead between the four census baselines. `DL_TEXT`'s `y` is the top of the text and not its
 *  Baseline (`src/wm/surface.mjs` sets `textBaseline = "top"`), so a row's extent is
 *  `y .. Y + size` and 13 px of lead over 11 px of text is two pixels of gap. */
const LEAD = 13;
const TITLE_Y = 4;
const RING_Y = TITLE_Y + 15;
const SEEN_Y = RING_Y + LEAD;
const LIVE_Y = SEEN_Y + LEAD;
/** Where the table rows start, and therefore the height of the whole census-and-header band. The
 *  Column header's baseline and the rule are derived back from it, which is the rule
 *  `src/bin/xray.mjs`' `COLHEAD_Y` carries its own incident for: A band's content positioned from
 *  the band above it moves on its own when any height between them changes. */
const HEAD_H = 78;
const COLHEAD_Y = HEAD_H - 16;
const RULE_Y = HEAD_H - 3;
const ROW_H = 18;
const FOOT_H = 30;
const PAD = 8;
const TEXT_PX = 12;
const TEXT_DY = 3;

/** The right-hand pane: The processes that are inside a call. Fixed rather than proportional, for
 *  `top`'s column reason — the glyphs do not shrink with the box, so a pane that narrowed with the
 *  window would draw its rows over each other rather than showing fewer. */
const PANE_W = 250;
const PANE_GAP = 10;

/** The table's designed width, and the floor it is laid out at. A narrower client area clips the
 *  Right of the grid instead of squeezing it: The glyphs do not shrink with the box. */
const TABLE_W = 560;
/** The whole grid at its design width: Both pads, the table, the gap and the pane. */
const GRID_W = PAD + TABLE_W + PANE_GAP + PANE_W + PAD;
/** How many table rows the default window is sized to fit. The live count is `maxRows`, derived
 *  From the client box. It is NOT how many rows are reachable — the wheel reaches the rest. */
const ROWS_WANTED = 20;
const DEFAULT_H = HEAD_H + ROWS_WANTED * ROW_H + FOOT_H;

const PAPER = 0x10151bff;
const INK = 0xe8edf4ff;
const INK_DIM = 0x9aa5b4ff;
const HEAD_INK = 0xbcc8d6ff;
const RULE = 0x29313cff;
const CURSOR_FILL = 0x2d4a6bff;
/** A loss's ink, and `src/bin/top.mjs`' zombie ink and `src/bin/xray.mjs`' failed-call ink are the
 *  Same colour for the same reason: It is the one thing in the window a reader scans for, and a
 *  colour is the only way a table says that at a glance. */
const LOSS_INK = 0xe8946cff;
/** A row whose calls all failed, or A process inside A call — the amber of a thing in flight. */
const INSIDE_INK = 0xc8b06cff;
/** The observer's own row, dimmer than the rest. An honest row and not noise, so it is drawn rather
 *  Than hidden — but a reader looking for what the system is doing should not have to subtract this
 *  window by eye. `m` is the key that takes it out of the figures. */
const SELF_INK = 0x6b7684ff;

/** The mark for A figure that was NOT measured, and it is `src/bin/files.mjs`', `src/bin/top.mjs`'
 *  And `src/bin/xray.mjs`' mark for the same question. An empty cell reads as a broken column and a
 *  `0` reads as a measurement. `CLAUDE.md` §Known second copies carries the copy and what blocks
 *  the move; this is the fourth site and the block is unchanged — no program imports
 *  `src/libos/` statically, and this is needed at module scope by `COLUMNS`. */
const UNKNOWN_CELL = "—";

/** The unit letters for a count, and the index into them is the power of 1000. */
const COUNT_UNITS = ["", "K", "M", "G"];

/**
 * A count as at most five glyphs, which is the width the figure columns are priced for. Base 1000
 * and not 1024: A thousand syscalls is a thousand syscalls, which is the same split
 * `src/bin/top.mjs`' `perSec` makes between a count and a byte figure.
 *
 * A measured zero prints `0` and is NOT the unknown mark. The two are different claims and
 * collapsing them is the defect constraint 354 names, so the test is `== null` and never falsy.
 */
export function fmtCount(v) {
  if (v == null) return UNKNOWN_CELL;
  if (!(v > 0)) return "0";
  let n = v;
  let u = 0;
  while (n >= 1000 && u < COUNT_UNITS.length - 1) { n /= 1000; u += 1; }
  return (u === 0 ? String(Math.round(n)) : (n < 10 ? n.toFixed(1) : String(Math.round(n))))
    + COUNT_UNITS[u];
}

/**
 * A duration in microseconds, as at most eight glyphs including a decimal.
 *
 * `null` is the unknown mark and never A zero, which is this program's whole honesty claim about
 * the latency columns — and `--zero-untimed` is the world where it is not, scored as its own
 * control. A measured zero is impossible here (`performance.now()` is sub-microsecond and two
 * records of one call are never the same reading), so a `0.0` in a latency cell is evidence of the
 * defect rather than of a fast call.
 */
export function fmtUs(v, { zeroUntimed = false } = {}) {
  if (v == null) return zeroUntimed ? "0.0" : UNKNOWN_CELL;
  if (v >= 100000) return String(Math.round(v));
  return v < 10 ? v.toFixed(2) : v.toFixed(1);
}

/** A percentage as four glyphs, or the unknown mark when the denominator is 0. A share of nothing
 *  Is not 0% — it is a share that was never taken — and `0.0` there would claim every call
 *  succeeded in a row that has no calls in it. */
export function fmtPct(part, whole) {
  if (!(whole > 0)) return UNKNOWN_CELL;
  const v = (part / whole) * 100;
  return v >= 99.95 ? "100" : v.toFixed(1);
}

/* ── the table's columns, as data ───────────────────────────────────────────────────────────────
 * A column is a header, an anchor, an alignment, a character budget and a function of a row —
 * `top`'s and `xray`'s shape, so a header cannot drift from the cell under it. `x` is a distance
 * from the table's left edge and `fromRight` a distance from its right edge; a column declares
 * exactly one and `colX` resolves it.
 *
 * One left anchor and seven right ones, so a window made wider grows the one gap that benefits
 * from the room — after `CALL`, where the longest syscall name goes — and every figure keeps the
 * glyph room it was priced for. `max` is in characters and is what `SYSCOUNT_METRICS.cellFits`
 * prices the grid against; the renderer does not clip, so a cell longer than its room overruns its
 * neighbour in silence (`src/bin/xray.mjs`' `clipTo` carries the measurement behind that).
 *
 * `TIMED` is NOT A spare column. It is how many of `CALLS` had a measurable duration, so it is the
 * denominator of `LAT/ms`, `us/CALL` and `MAX/us` — and without it a reader cannot tell a quiet
 * call from a call whose enters were all lost. It is constraint 353's third loss made into a cell.
 */
const COLUMNS = [
  { head: "CALL", x: PAD, right: false, max: 16, of: (r) => r.name },
  { head: "CALLS", fromRight: 390, right: true, max: 6, of: (r) => fmtCount(r.calls) },
  { head: "FAIL", fromRight: 340, right: true, max: 6, of: (r) => fmtCount(r.fails) },
  { head: "FAIL%", fromRight: 286, right: true, max: 5, of: (r) => fmtPct(r.fails, r.calls) },
  {
    head: "LAT/ms",
    fromRight: 212,
    right: true,
    max: 9,
    of: (r, o) => (r.timed ? r.latMs.toFixed(1) : fmtUs(null, o)),
  },
  {
    head: "us/CALL",
    fromRight: 138,
    right: true,
    max: 8,
    of: (r, o) => fmtUs(r.timed ? (r.latMs * 1000) / r.timed : null, o),
  },
  { head: "MAX/us", fromRight: 68, right: true, max: 9, of: (r, o) => fmtUs(r.maxUs, o) },
  { head: "TIMED", fromRight: 0, right: true, max: 6, of: (r) => fmtCount(r.timed) },
];

/**
 * The first order at or after `from` that the table can actually be put in.
 *
 * A `SORTS` row with no `availableOver` is always offered; one that declares the predicate is
 * offered only where it holds. The walk is bounded by `SORTS.length` and falls back to `from`,
 * because an empty table satisfies no predicate and a cycle that could not stop would hang the
 * window — `calls` has no predicate, so in practice the fallback is unreachable and it is here as a
 * bound rather than as a case.
 */
export function nextAvailableSort(from, table) {
  for (let i = 0; i < SORTS.length; i += 1) {
    const at = (from + i) % SORTS.length;
    const s = SORTS[at];
    if (!s.availableOver || s.availableOver(table)) return at;
  }
  return from;
}

/** A column's x in CSS px, given the table's right anchor. The one resolver, so a header and the
 *  Cells under it cannot resolve the same entry two ways. */
const colX = (col, right) => (col.fromRight === undefined ? col.x : right - col.fromRight);

/** Every column head, so a lookup of one is a membership test and not a scan written twice. */
const HEADS = new Set(COLUMNS.map((c) => c.head));

/**
 * The sort orders, as data, and the call count is first because it is bcc `syscount`'s default.
 *
 * A `cmp`, a label and the column head it orders by. The label is drawn, because a table whose
 * order a reader cannot read is a table whose top row means nothing; the head is drawn too, as the
 * one column lit brighter than the rest.
 *
 * **`head` is asserted against `COLUMNS` at module load** (`selfTest`), which is constraint 380's
 * rule applied to a mark rather than to a path: The first version of this derived the lit column by
 * prefix-matching the sort's id against the head's text, and `"call"` matched both `CALL` and
 * `CALLS` — two columns lit for one order. A string a program draws must be derived from what it
 * names or asserted against it, and a prefix match is neither.
 *
 * `LAT` ranks by total and NOT by mean, which is `syscount -L`'s own choice: The question "what is
 * the kernel spending its time on" is answered by a total, and a mean ranks a single slow call
 * above ten thousand fast ones.
 *
 * Sorting by NAME lights `CALL`, because that is the column the order is a property of.
 */
const SORTS = Object.freeze([
  Object.freeze({ id: "calls", label: "calls", head: "CALLS", cmp: (a, b) => b.calls - a.calls }),
  Object.freeze({
    id: "lat",
    label: "total latency",
    head: "LAT/ms",
    cmp: (a, b) => b.latMs - a.latMs,
    /**
     * An order is offered only where its column has a reading, and this is the one that can lack
     * one. On a kernel that stamps an exit with its call's entry time no call has a duration, so
     * every `latMs` is the same value and `cmp` returns 0 for every pair: the table does not move,
     * the title row says "by total latency", and a reader reads the top row as the kernel's
     * costliest call. That is the live-looking control that silently does nothing — `CLAUDE.md`
     * names it, and Windows 7 draws an inapplicable caption command disabled rather than drawing it
     * live. Here the equivalent is to pass over it in the cycle.
     *
     * Measured and not declared: the predicate reads the table, so the order comes back by itself
     * on a kernel that answers, and no constant here has to be edited to let it.
     */
    availableOver: (table) => table.some((r) => r.timed > 0),
  }),
  Object.freeze({ id: "fails", label: "failures", head: "FAIL", cmp: (a, b) => b.fails - a.fails }),
  Object.freeze({
    id: "name", label: "name", head: "CALL", cmp: (a, b) => (a.name < b.name ? -1 : 1),
  }),
]);

/* How many rows one draw can carry, derived rather than chosen — `top`'s derivation, for its
   reason: `winDraw` splits a batch at `DL_MAX_OPS` and the kernel refuses a batch whose `DL_TEXT`
   header is parted from its data records (constraint 293), so a list over the limit does not
   scroll, the window goes BLANK.

   `CHROME_OPS` covers the clear, the four census lines, the eight column headers, the rule, the
   clip and its reset, the pane's own rows at `PANE_ROWS_CAP`, the position line and the mode line,
   with slack. The final `- 1` is the PARTIAL row a mid-row scroll offset exposes: a viewport that
   fits N rows draws N+1 whenever the offset is not a multiple of `ROW_H`. */
const OPS_PER_ROW = COLUMNS.reduce((n, c) => n + textOpCount(c.max), 0) + 1;
/** The most rows the pane will draw, so the op budget is bounded by a constant and not by the
 *  Process count. A pane that drew one op per live process would put the table's own ops at the
 *  mercy of how many processes the desktop happens to have — which is `src/bin/xray.mjs`'
 *  `TICK_OPS_MAX` incident, where the step list went blank because the ticks were unbounded. */
const PANE_ROWS_CAP = 24;
/**
 * The widest left-hand pane cell: a pid padded to four glyphs, a space, and the longest name the
 * ABI's own syscall table holds. Read out of `SYS_NAME` rather than written as a number, because a
 * syscall added with a longer name would otherwise cost an op nothing had budgeted.
 */
const PANE_LEFT_MAX = 4 + 1 + SYS_NAME.reduce((n, s) => Math.max(n, s ? s.length : 0), 0);
/** The widest right-hand pane cell: `fmtUs`' own ceiling, which its docstring states as eight
 *  glyphs including the decimal, and `UNKNOWN_CELL` is shorter than that. */
const PANE_RIGHT_MAX = 8;
/**
 * What ONE pane row costs, derived from the two runs it emits — `OPS_PER_ROW`'s derivation, for
 * `OPS_PER_ROW`'s reason.
 *
 * **This term was `PANE_ROWS_CAP * 2`, and it was a live blank window.** Each pane row emits two
 * `encodeTextRun`s, and `textOpCount` is `1 + ceil(len / DL_TEXT_BYTES_PER_OP)` — so a row is four
 * ops, not two. Measured against the real constants: the fixed chrome plus 24 pane rows plus a full
 * table at `ROWS_CAP + 1` came to 2077 ops against `DL_MAX_OPS` of 2043, and a batch over the limit
 * is a batch the kernel refuses, which is a window that draws NOTHING. It needed a full table, 24
 * processes inside a call, and a mid-row scroll offset at once, which is why it was never seen.
 *
 * `bench/syscount/probe.mjs` could not catch it either: its grid clause computed the row budget
 * FROM `CHROME_OPS`, so it asserted the constant against itself and would have passed over any
 * value at all. The clause now derives the pane's cost from the same two strings this does.
 */
const PANE_OPS_PER_ROW = textOpCount(PANE_LEFT_MAX) + textOpCount(PANE_RIGHT_MAX);
/** The chrome that is not the pane: the clear, the four census lines, the eight column headers, the
 *  rule, the clip and its reset, the pane's own two headers and its rule, the position line and the
 *  mode line, with slack. A measured figure sits beside it in `selfTest`, which refuses to load the
 *  module if the worst batch this file can build does not fit `DL_MAX_OPS`. */
const FIXED_CHROME_OPS = 60;
const CHROME_OPS = FIXED_CHROME_OPS + PANE_ROWS_CAP * PANE_OPS_PER_ROW;
const ROWS_CAP = Math.floor((DL_MAX_OPS - CHROME_OPS) / OPS_PER_ROW) - 1;

/**
 * The invariants that hold this file's data tables together, asserted at module load — the shape
 * `src/abi.mjs`, `src/kernel/trace.mjs` and `src/wm/chords.mjs` all use, and for `chords.mjs`'
 * reason: A table whose rows can disagree with each other refuses to load rather than drawing a
 * mark nobody can explain.
 *
 * Throws rather than returning, because a program that failed this would draw a wrong column lit
 * and nothing anywhere would say so. A thrown module is a process that does not start, which is the
 * loud failure.
 */
export function selfTest() {
  const fail = (why) => {
    throw new Error(`syscount.mjs selfTest: ${why}`);
  };
  // 380: Every sort's lit column must be a column that exists.
  for (const s of SORTS) {
    if (!HEADS.has(s.head)) {
      fail(`sort ${JSON.stringify(s.id)} lights ${JSON.stringify(s.head)}, which is not a column`);
    }
  }
  // Exactly one head per sort, or two columns light for one order — the defect this exists for.
  for (const s of SORTS) {
    const lit = COLUMNS.filter((c) => c.head === s.head);
    if (lit.length !== 1) fail(`sort ${s.id} lights ${lit.length} columns`);
  }
  // A column declares exactly one anchor, or `colX` resolves it by the silent precedence of a
  // ternary rather than by the table saying which.
  for (const c of COLUMNS) {
    const has = (c.x === undefined ? 0 : 1) + (c.fromRight === undefined ? 0 : 1);
    if (has !== 1) fail(`column ${c.head} declares ${has} anchors; exactly one is the rule`);
  }
  // The head MUST fit its own cell budget. `max` is what the grid's gaps were priced against, and a
  // head wider than it overruns the column to its left at every ratio with nothing refused.
  for (const c of COLUMNS) {
    if (c.head.length > c.max) fail(`column ${c.head}'s head is wider than its max of ${c.max}`);
  }
  // The columns MUST NOT overlap at their widest, measured with the program's own mono arithmetic
  // at the design width. The renderer does not clip a text run, so an overlap is two figures drawn
  // over each other and a reader who cannot read either.
  const right = GRID_W - PAD - PANE_W - PANE_GAP;
  const size = TEXT_PX - 1;
  const spans = COLUMNS.map((c) => {
    const w = c.max * size * MONO_ADVANCE_PER_PX;
    const at = colX(c, right);
    return { head: c.head, lo: c.right ? at - w : at, hi: c.right ? at : at + w };
  }).sort((a, b) => a.lo - b.lo);
  for (let i = 1; i < spans.length; i += 1) {
    if (spans[i].lo < spans[i - 1].hi) {
      fail(`${spans[i - 1].head} ends at ${spans[i - 1].hi.toFixed(1)} and ${spans[i].head} `
        + `starts at ${spans[i].lo.toFixed(1)} CSS px at the design width`);
    }
  }
  // A row MUST fit the op budget. `ROWS_CAP` below zero would mean one row of the table cannot be
  // drawn at all, and the symptom is a blank window (constraint 293).
  if (!(ROWS_CAP >= 1)) fail(`ROWS_CAP is ${ROWS_CAP}: one batch cannot carry a row`);
  /* A pane row MUST cost what the budget says it costs, counted by asking the encoder rather than
   * by deriving the figure a second time.
   *
   * The obvious assertion here — that `CHROME_OPS + (ROWS_CAP + 1) * OPS_PER_ROW` fits
   * `DL_MAX_OPS` — is INERT and was written first. `ROWS_CAP` is `floor((DL_MAX_OPS - CHROME_OPS) /
   * OPS_PER_ROW) - 1`, so that sum is bounded by `DL_MAX_OPS` whatever `CHROME_OPS` holds: it
   * loaded cleanly with `PANE_ROWS_CAP` at 400, and it would have loaded cleanly over the
   * under-count it was written to catch. A lever that cannot move reports the same green as a
   * passing check (`CLAUDE.md` §Verification).
   *
   * This one can move, because the two sides come from different places: `PANE_OPS_PER_ROW` adds up
   * `textOpCount`, and the right-hand side is the length of what `encodeTextRun` actually returns
   * for the widest strings a pane row can hold. The shipped budget of two ops a row fails it. */
  const paneWorst = encodeTextRun("9".repeat(PANE_LEFT_MAX), { x: 0, y: 0, size: 12, rgba: 0 })
    .length
    + encodeTextRun("9".repeat(PANE_RIGHT_MAX), { x: 0, y: 0, size: 12, rgba: 0 }).length;
  if (PANE_OPS_PER_ROW !== paneWorst) {
    fail(`a pane row is budgeted ${PANE_OPS_PER_ROW} ops and the encoder emits ${paneWorst} for `
      + `the widest row it can hold; ${PANE_ROWS_CAP} of them is `
      + `${PANE_ROWS_CAP * (paneWorst - PANE_OPS_PER_ROW)} ops nothing accounted for, and a batch `
      + `over DL_MAX_OPS draws NOTHING (constraint 293)`);
  }
  return true;
}

selfTest();

/** How many rows a client box of `hCss` CSS px fits. The inverse of `DEFAULT_H`. */
const maxRowsFor = (hCss) =>
  Math.max(1, Math.min(ROWS_CAP, Math.floor((hCss - HEAD_H - FOOT_H) / ROW_H)));

/** The furthest the table MAY scroll, in CSS px: The rows that do not fit, and not one pixel more.
 *  One arithmetic with two callers — the live clamp and `SYSCOUNT_METRICS.maxScroll` for a driver
 *  outside the process — because a clamp a driver computes differently is a driver that aims past
 *  the end and reports the program wrong. */
const maxScrollFor = (n, rowsFit) => Math.max(0, (n - rowsFit) * ROW_H);

/**
 * `renderTrace`'s output, parsed back. `src/kernel/devfs.mjs` writes seven `key:\tvalue` header
 * lines and then one tab-separated row per record: `seq pid nr name kind r0 extra t`.
 *
 * It parses the served text and never A structure, because the text is the only thing a process can
 * see — which is also what makes this program evidence about the boundary rather than a view with a
 * private channel. `src/bin/xray.mjs` parses the same bytes with the same six lines, and the copy
 * is forced by the same allowlist: A shared parser would have to live somewhere both programs may
 * import. Since 391 that place exists -- a view module -- and this copy is left standing until the
 * two programs are unified rather than closed as a side effect of the directory appearing.
 *
 * A row with fewer than eight fields is skipped rather than partially read. `Number("")` is 0, so a
 * truncated row read field by field becomes a record about pid 0 doing syscall 0 — a plausible row
 * that never happened.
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

/** `key:\tvalue` lines into an object, which is the shape `/proc/<pid>/status` is written in for
 *  Exactly this reason: No parser (`src/kernel/procfs.mjs`). */
export function parseStatus(text) {
  const out = Object.create(null);
  for (const line of String(text).split("\n")) {
    const at = line.indexOf(":");
    if (at < 0) continue;
    out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return out;
}

/** A fresh tally. Two per row — see `makeCounter`: One over every process and one over every
 *  Process but the observer, because `MAX/us` cannot be recovered by subtraction and a view that
 *  subtracted the rest would be right about four columns and wrong about one. */
const newTally = () => ({ calls: 0, fails: 0, timed: 0, untimed: 0, latMs: 0, maxUs: null });

/**
 * **the accumulator: Every reading of `/dev/trace` folded into one table.**
 *
 * It holds a tally per syscall NAME and an open-enter map, and nothing else — no record history. A
 * window left open for an hour therefore costs memory bounded by the ABI's syscall table and the
 * live process count, where keeping records would grow without bound inside a process whose whole
 * premise is that it holds only integers (constraint 15). `src/bin/xray.mjs` keeps records because
 * it must — a reader steps through them — and pays `HISTORY_MAX` for it; this program needs the
 * sums, so it keeps the sums.
 *
 * **the join is `seq` and nothing else.** It is monotonic and survives the ring's wrap
 * (`src/kernel/trace.mjs`), so "new" is exactly `seq > seenSeq` — no timestamps, no content
 * comparison, no guessing at overlap. Two readings of an idle system fold nothing in and cost three
 * calls, which is what makes the cadence affordable.
 *
 * **it carries open enters across readings**, which is the whole reason a cumulative counter can
 * time a call at all: `/dev/trace` serves a window, so a call that enters in one reading and exits
 * in the next has its two records in two different windows. A counter that paired within a reading
 * would withhold the duration of every call that straddled a boundary and report the withholding as
 * A lost enter.
 *
 * `selfPid` is A constructor argument and NOT A flag, because the `other` tallies have to be
 * maintained as the records arrive: A reader pressing `m` an hour in must get a figure that covers
 * the whole hour, not the records since the keystroke.
 */
export function makeCounter({
  selfPid = 0, naiveLatency = false, pairByNr = false,
} = {}) {
  /** The newest `seq` this counter has ever been fed. -1 for "nothing yet", which is a value no
   *  Record can have — `TR_SEQ` is a u32. */
  let seenSeq = -1;
  /** Name -> { name, nr, all, other }. Keyed by NAME and not by number, so it reads against
   *  `src/abi.mjs`' own table rather than against a column of integers, and a syscall that is
   *  renumbered does not silently merge with another's tally. */
  const by = new Map();
  /** The calls that have entered and not exited: Key -> { pid, nr, name, t }. */
  const open = new Map();

  let records = 0;
  let enters = 0;
  let exits = 0;
  let mine = 0;
  /* The four losses, each counted separately because they have four causes and A reader can act on
     the difference.
     `missed` — records the RING still had and this reader never asked for, because the window
       lapped between two readings. `dropped` in the ring's own header cannot see it: the ring
       dropped nothing (constraint 353).
     `lostEnters` — an exit with no open enter. Its latency is withheld.
     `lostExits` — a second enter for a pid that already had one open. Under this kernel a process
       is parked in the one call it issued, so the first call's exit record is gone. visible only
       because the map is PID-KEYED; `--pair-by-nr` is the world where it reads 0 for ever.
     `mismatched` — an exit whose open enter names a DIFFERENT call. One lost enter and one lost
       exit at once, and it is counted apart from both so that "the pairing is sound" is a reading
       of three zeros rather than of one. */
  let missed = 0;
  let lostEnters = 0;
  let lostExits = 0;
  let mismatched = 0;
  /**
   * A call that paired correctly and still carried no duration, because its exit's stamp did not
   * advance on its enter's.
   *
   * The fourth loss, and the only one that is not a loss at all. The other three are records the
   * reader did not get. This one is a record the reader got, holding a field the kernel does not
   * fill: `reply` in `src/kernel/kernel.mjs` writes `p.inflight.t` into the exit — its call's ENTRY
   * time — under a comment that names the consequence -- syscall duration is not in the trace --
   * a clock read per syscall having been judged more expensive than the record.
   *
   * So on this kernel it equals the number of paired calls, and `LAT/ms`, `us/CALL` and `MAX/us`
   * are the unknown mark down the whole table. It is counted rather than asserted so the window
   * can SAY that, and so the three columns light up by themselves if a kernel ever stamps a real
   * exit — the alternative was a program that hardcoded its own blankness and would go on drawing
   * it over a kernel that had started answering.
   */
  let unstamped = 0;
  /** The kernel-clock stamps of the oldest and newest records ever folded in. Kernel agent ms and
   *  Comparable only with each other — `src/kernel/trace.mjs` states the rule and `src/abi.mjs`
   *  carries it: Each agent has its own time origin, so only durations cross the boundary. Nothing
   *  here is ever compared with this program's own `performance.now()`. */
  let oldestT = null;
  let newestT = null;

  const rowFor = (name, nr) => {
    let row = by.get(name);
    if (!row) {
      row = { name, nr, all: newTally(), other: newTally() };
      by.set(name, row);
    }
    return row;
  };

  /** Add one completed call to a tally. `us` is `null` for a call whose duration was not
   *  Measurable, and the tally keeps the two apart rather than adding zero. */
  const charge = (t, failed, us) => {
    t.calls += 1;
    if (failed) t.fails += 1;
    if (us === null) { t.untimed += 1; return; }
    t.timed += 1;
    t.latMs += us / 1000;
    if (t.maxUs === null || us > t.maxUs) t.maxUs = us;
  };

  return {
    /**
     * Fold one parsed reading in. Returns what this reading contributed, so a caller can publish a
     * figure rather than a belief about one.
     */
    feed(parsed) {
      const rows = Array.isArray(parsed && parsed.rows) ? parsed.rows : [];
      if (!rows.length) return { folded: 0, missedHere: 0 };
      /* The gap is measured against what this reader had already seen, and the window is
       * Contiguous — so a hole can only be between two readings: The oldest `seq` of this one,
       * minus one past the newest of the last. Taken before the fold, because the fold moves
       * `seenSeq`. */
      let missedHere = 0;
      const oldest = rows[0].seq;
      if (seenSeq >= 0 && oldest > seenSeq + 1) missedHere = oldest - (seenSeq + 1);
      missed += missedHere;

      const fresh = rows.filter((r) => r.seq > seenSeq);
      seenSeq = rows[rows.length - 1].seq;
      /* The naive world's basis, and it is the oldest record of the reading rather than of the
       * History: That is what a reader writes first, and it is the figure
     * `bench/m32-xray/probe.mjs`
       * measured as producing `0.0 us` for a record at the window's edge. Computed here so the
       * control's arithmetic is in one place and cannot drift from the honest branch beside it. */
      const t0 = fresh.length ? fresh[0].t : 0;

      for (const r of fresh) {
        records += 1;
        if (r.pid === selfPid) mine += 1;
        if (oldestT === null) oldestT = r.t;
        if (newestT === null || r.t > newestT) newestT = r.t;
        const key = pairByNr ? `${r.pid}:${r.nr}` : String(r.pid);
        if (r.kind === "enter") {
          enters += 1;
          /* The row is created here as well as at the EXIT, and that is NOT A tidy-up. A call that
           * Has entered and not returned had no row at all in the first version of this, because
           * only `charge` created one — so a process parked in `poll` was invisible in a table
           * whose subject is what the kernel is doing right now, and `rows()`' `inflight` figure
           * was computed and then thrown away for want of a row to put it on. Measured:
           * `bench/syscount/probe.mjs`'s in-flight clause threw on the absent row. Its tallies
           * stay at zero, which is correct — an enter has no result to charge. */
          rowFor(r.name, r.nr);
          /* A second enter over an open one is A lost EXIT, and this is the branch
           * `--pair-by-nr` removes: With the key carrying `nr` the two live side by side and
           * nothing here can tell that a record went missing. */
          if (open.has(key)) lostExits += 1;
          open.set(key, { pid: r.pid, nr: r.nr, name: r.name, t: r.t });
          continue;
        }
        exits += 1;
        const had = open.get(key);
        open.delete(key);
        let us = null;
        if (had && had.nr === r.nr) {
          /* Measured and not assumed: the pair is correct, and the subtraction is still only a
           * duration where the exit's stamp advanced on the enter's — which on this kernel it never
           * does, `reply` writing the call's own entry time into its exit. Without this test the
           * expression differences a value against itself and every latency cell reads `0.0`,
           * which `fmtUs`'s docstring four hundred lines up declares impossible and therefore
           * evidence of exactly this defect. It shipped that way, with 40 of 40 clauses green,
           * because the fixture stamped its exits later than its enters (constraint 98). */
          if (r.t > had.t) us = (r.t - had.t) * 1000;
          else unstamped += 1;
        } else {
          if (had) mismatched += 1;
          else lostEnters += 1;
          /* The defect, as A world: An orphan dated from the window's start. Constraints 353/354 —
           * The invented figure is near 0.0 us for a record at the edge, which reads as an
           * instantaneous call rather than as a call nobody measured. */
          if (naiveLatency) us = (r.t - t0) * 1000;
        }
        const row = rowFor(r.name, r.nr);
        /* A call is charged at its EXIT, in both tallies, and `other` skips the observer's own.
         * See the header: An enter has no result, so counting it would put a call that may still
         * fail into `FAIL%`'s denominator. */
        charge(row.all, r.r0 < 0, us);
        if (r.pid !== selfPid) charge(row.other, r.r0 < 0, us);
      }
      return { folded: fresh.length, missedHere };
    },

    /**
     * The table, one row per syscall NAME seen, with `inflight` taken from the open map at report
     * time rather than accumulated — it is a live quantity and not a count of events, and a
     * cumulative "in flight" would only ever grow.
     *
     * `excludeSelf` picks the `other` tally, which was maintained alongside. It does NOT subtract:
     * `MAX/us` is not recoverable from two maxima, so a subtracting view would be right about four
     * columns and silently wrong about one.
     */
    rows({ excludeSelf = false } = {}) {
      const inflight = new Map();
      for (const o of open.values()) {
        if (excludeSelf && o.pid === selfPid) continue;
        inflight.set(o.name, (inflight.get(o.name) || 0) + 1);
      }
      const out = [];
      for (const row of by.values()) {
        const t = excludeSelf ? row.other : row.all;
        out.push({
          name: row.name,
          nr: row.nr,
          calls: t.calls,
          fails: t.fails,
          timed: t.timed,
          untimed: t.untimed,
          latMs: t.latMs,
          maxUs: t.maxUs,
          inflight: inflight.get(row.name) || 0,
        });
      }
      /* A row whose only calls were the observer's is dropped under `excludeSelf`, and is dropped
       * Rather than drawn as a line of zeros: A row reading `0 calls` in a table of calls made is a
       * row claiming the kernel was asked for something it was not. In-flight alone keeps a row,
       * because a call that has entered and not exited is a real thing the kernel is doing now. */
      return excludeSelf ? out.filter((r) => r.calls > 0 || r.inflight > 0) : out;
    },

    /** Every call currently open, so the caller can match a `/proc` `syscall:` field against the
     *  Record that opened it. A copy, because a view must not hold the counter's own map. */
    openCalls() {
      return [...open.values()].map((o) => ({ ...o }));
    },

    /** The counter's own census. `newestT` is the only stamp a duration may be measured against —
     *  See the declaration. */
    census() {
      return {
        records, enters, exits, mine, missed, lostEnters, lostExits, mismatched,
        unstamped,
        seenSeq, oldestT, newestT, openNow: open.size, names: by.size,
        minePct: records ? (mine / records) * 100 : 0,
        spanMs: oldestT === null || newestT === null ? 0 : newestT - oldestT,
      };
    },

    /** Start the accumulation over. The `z` key, and bcc's `syscount -i` resets the same way. The
     *  Open map goes too: An enter kept across a zero would time a call against records the table
     *  no longer counts. `seenSeq` is kept, because the records between the zero and the next
     *  reading were still seen — forgetting it would re-fold the whole current window and charge
     *  every call in it twice. */
    zero() {
      by.clear();
      open.clear();
      records = 0; enters = 0; exits = 0; mine = 0;
      missed = 0; lostEnters = 0; lostExits = 0; mismatched = 0; unstamped = 0;
      oldestT = null; newestT = null;
    },
  };
}

/**
 * **how long A process has been inside its call — as A floor, or NOT at all.**
 *
 * This is the one figure in the window that could not be measured the obvious way, and the refusal
 * is the interesting part. "Parked for N ms" wants `now - enterT`, and `now` in this process's
 * agent is not comparable with `enterT`, which is `performance.now()` in the kernel's agent: Each
 * agent has its own time origin, so only durations cross the boundary (`src/kernel/trace.mjs`'s
 * `TR_TIME` declaration states it, and `src/abi.mjs` carries the rule). Subtracting them would
 * produce a plausible number with no meaning at all.
 *
 * So it is measured against the newest record in the trace, which is the kernel's own clock on both
 * sides and therefore a real duration. It is a floor and is labelled one: Nothing has been written
 * since that record, so the process has been inside its call for at least this long.
 *
 * And it is withheld on any disagreement. `/proc` is read after the trace, so a process may have
 * entered a different call in between; if the open enter names a different `nr` than the status
 * file does, the two readings are about different calls and no figure is honest. Withheld, not
 * guessed.
 */
export function parkedSince(open, newestT, pid, nr) {
  if (newestT === null || !(nr >= 0)) return null;
  const had = open.find((o) => o.pid === pid);
  if (!had || had.nr !== nr) return null;
  /* Strictly greater, and the `>= 0` this replaces is the same defect `src/bin/wchan.mjs`'
   * `waitedFrom` carries the long form of. `newestT` is the newest record in the WINDOW and not
   * "now", so equality means this process's own enter IS the newest record: no later record exists,
   * so no elapsed time has been observed. That is not a floor of zero, it is no evidence of a floor
   * — and this function's own heading says the figure is "a floor, or not at all".
   *
   * It is also the common case rather than the rare one, because parking is what stops records
   * being produced: a process parks, nothing else runs, and its enter stays newest. So the process
   * that has been parked longest is exactly the one whose cell read `0.00 us`. */
  const us = (newestT - had.t) * 1000;
  return us > 0 ? us : null;
}

/**
 * This program's geometry and its arithmetic, exported, in CSS pixels — for the reason
 * `FILES_METRICS`, `TOP_METRICS` and `XRAY_METRICS` are: A driver outside the process has to know
 * where a row is, and a copy of these numbers is a copy that drifts.
 *
 * `makeCounter`, `parseTrace`, `parkedSince`, `fmtUs` and `fmtPct` are here because A clause MUST
 * NOT restate them. A check that wrote its own accumulator would assert its own belief about what
 * the kernel is doing; one that wrote its own formatter would assert its own belief about what the
 * unknown mark is.
 */
export const SYSCOUNT_METRICS = Object.freeze({
  HEAD_H, ROW_H, FOOT_H, PAD, TABLE_W, GRID_W, PANE_W, PANE_GAP, PANE_ROWS_CAP,
  TITLE_Y, RING_Y, SEEN_Y, LIVE_Y, COLHEAD_Y, RULE_Y, LEAD,
  ROWS_WANTED, ROWS_CAP, DEFAULT_H, TEXT_PX, OPS_PER_ROW, CHROME_OPS, PANE_OPS_PER_ROW,
  UNKNOWN_CELL, SAMPLE_MS, TRACE_PATH, MONO_ADVANCE_PER_PX,
  COLUMNS, colX, SORTS,
  rowTop: (i) => HEAD_H + i * ROW_H,
  rowMid: (i) => HEAD_H + i * ROW_H + ROW_H / 2,
  rowTopAt: (i, scroll = 0) => HEAD_H + i * ROW_H - scroll,
  rowMidAt: (i, scroll = 0) => HEAD_H + i * ROW_H + ROW_H / 2 - scroll,
  rowAt: (yCss, scroll = 0) => Math.floor((yCss + scroll - HEAD_H) / ROW_H),
  firstRowAt: (scroll = 0) => Math.max(0, Math.floor(scroll / ROW_H)),
  maxRows: maxRowsFor,
  maxScroll: (n, hCss) => maxScrollFor(n, maxRowsFor(hCss)),
  /** Where the right pane starts, given the live grid width. */
  paneLeftFor: (wCss) => Math.max(GRID_W, wCss) - PAD - PANE_W,
  /** The table's right anchor, which is what every `fromRight` column resolves against. */
  tableRightFor: (wCss) => Math.max(GRID_W, wCss) - PAD - PANE_W - PANE_GAP,
  /** Which column a text run at `xCss` belongs to, by its resolved anchor, or `null`. The declared
   *  Inverse of `colX`: A right-aligned cell's x is its anchor, so the match is exact and not a
   *  nearest-neighbour search — a tolerance here would let a 1 px rounding pick the column next
   *  door, and the columns are tens of CSS px apart, not one. */
  columnOfX: (xCss, right) => COLUMNS.find((c) => Math.abs(colX(c, right) - xCss) < 0.5) || null,
  /** How wide `cols` characters of monospace are at `sizeCss`, in CSS px. Ratio-free, because
   *  `MONO_ADVANCE_PER_PX` is (see its docstring in `src/abi.mjs`). The one arithmetic the grid's
   *  own fit is argued from, so a clause prices the columns with the program's expression and not
   *  with its own. */
  monoWidth: (cols, sizeCss) => cols * sizeCss * MONO_ADVANCE_PER_PX,
  makeCounter, parseTrace, parseStatus, parkedSince, fmtCount, fmtUs, fmtPct,
});

/** One live pid's facts, or `null` for a pid that exited between the listing and the read. That is
 *  Not an error — it is the normal case for a sampler that ran while something exited — and a row
 *  of zeros for it would report a gone process as an idle one. */
function statusOf(env, pid) {
  const text = env.std.readFileText(env, `/proc/${pid}/status`);
  if (typeof text !== "string") return null;
  const st = parseStatus(text);
  return {
    pid,
    state: st.state || "?",
    calls: Number(st.calls || 0),
    replies: Number(st.replies || 0),
    errors: Number(st.errors || 0),
    /* The call this process is parked in, or -1. `src/kernel/procfs.mjs` publishes it precisely
     * Because `state` is `running` for everything that is not a zombie, so without it "blocked in
     * `read`" is indistinguishable from "has not exited". `src/bin/ps.mjs` derives its `S`/`R`
     * column from it and `src/bin/xray.mjs` prints the number; this is the first reader to resolve
     * the number to a NAME, which `SYS_NAME` does and no table here. */
    syscall: Number(st.syscall ?? -1),
  };
}

export function run(env) {
  const std = env.std;
  /* The long OPTIONS come off argv before `getopt`, which knows single letters only — a long option
   * Reaching it is refused as an unknown `-`. `src/bin/top.mjs`, `src/bin/files.mjs` and
   * `src/bin/xray.mjs` strip theirs the same way; `src/bin/term.mjs` is where the convention comes
   * from. */
  let naiveLatency = false;
  let zeroUntimed = false;
  let pairByNr = false;
  let noCensus = false;
  const rest = [];
  let endOfOptions = false;
  for (const arg of (env.argv || []).slice(1).map(String)) {
    if (!endOfOptions) {
      if (arg === "--") { endOfOptions = true; rest.push(arg); continue; }
      if (arg === "--naive-latency") { naiveLatency = true; continue; }
      if (arg === "--zero-untimed") { zeroUntimed = true; continue; }
      if (arg === "--pair-by-nr") { pairByNr = true; continue; }
      if (arg === "--no-census") { noCensus = true; continue; }
    }
    rest.push(arg);
  }
  const { flags, bad } = std.getopt(rest, "c:");
  if (bad) {
    return { exit: std.complain(env, NAME, null, `unknown option ${bad}`, std.EXIT_USAGE) };
  }
  let ceiling = CEILING_MS;
  if (flags.c !== undefined) {
    const ms = std.wholeNumber(flags.c);
    if (ms === null || ms === 0) {
      return { exit: std.complain(env, NAME, null, `bad ceiling: ${flags.c}`, std.EXIT_USAGE) };
    }
    ceiling = ms;
  }

  const counter = makeCounter({ selfPid: env.pid, naiveLatency, pairByNr });
  /** The formatting options every cell reads, as one object: A per-call-site spread is how two
   *  Cells come to disagree about what an unmeasured figure looks like. */
  const fmt = { zeroUntimed };

  const account = {
    program: NAME, win: 0, fd: 0, why: "", selfPid: env.pid,
    /* The sampling, as figures. `sampleMs` is what this program was told and `lastSampleMs` what it
       measured, and they are two fields for `src/bin/top.mjs`' decision-2 reason: a clause reads
       the
       nominal figure as DATA rather than waiting a second to find it out, and the measured one is
       what says the cadence actually held. `sampleCalls` is what one sample COST in syscalls,
       counted and not estimated. */
    sampleMs: SAMPLE_MS, lastSampleMs: 0, samples: 0, sampleCalls: 0, totalCalls: 0,
    folded: 0,
    /* The ring, as its own header reports it. `src/kernel/devfs.mjs` puts `dropped` in the header
       so a reader cannot obtain the records without the number it is missing, and these are that
       header read back. */
    ringBytes: 0, ringCapacity: 0, ringWritten: 0, ringDropped: 0, ringAvailable: 0,
    ringUndersized: 0, windowShown: 0,
    /* The four losses and the coverage. `coveragePct` is `records / ringWritten`: How much of
       everything the kernel has ever recorded this table is built on. It is the figure that makes
       the histogram a measurement rather than a claim — and it is PUBLISHED rather than asserted
       to be 100, because a window opened an hour after boot starts well below it. */
    records: 0, enters: 0, exits: 0, missed: 0, lostEnters: 0, lostExits: 0, mismatched: 0,
    coveragePct: 0, mine: 0, minePct: 0, openNow: 0, names: 0, traceSpanMs: 0,
    /* `/proc`'s own totals, over live processes only — which is the whole of what makes them
       honest. An exited process's counters go with it, so this is not the system's lifetime total
       and the view says so where it draws them. `inflight` is `calls - replies` summed, which is
       the DEPTH `src/kernel/procfs.mjs` names beside `syscall:`'s IDENTITY. */
    procs: 0, procCalls: 0, procReplies: 0, procErrors: 0, procInflight: 0, parked: 0,
    procReadFailures: 0,
    /* The view. `sort` is the order and `excludeSelf` whether the observer is in the figures —
       both published, because both change what every cell MEANS and a clause that could not read
       them would be asserting against an unknown mode. */
    unstamped: 0,
    sort: SORTS[0].id, sortLabel: SORTS[0].label, sorts: 0, excludeSelf: 0, zeros: 0,
    rows: 0, cursorRow: 0, cursorCall: "",
    /* The geometry, as figures a harness can read. */
    resurfaces: 0, refusedSurface: 0, clientW: 0, clientH: 0, dpr: 1, maxRows: ROWS_WANTED,
    scrollCss: 0, firstRow: 0, wheels: 0, wheelsCoalesced: 0, wheelPages: 0,
    clampTop: 0, clampEnd: 0, scrolledPx: 0, hovers: 0, leaves: 0, presses: 0,
    /* Which world this run is in, so a control that forgot to pass its flag cannot read as a
       pass. */
    naiveLatency, zeroUntimed, pairByNr, noCensus,
  };

  /* ── the live layout. `relayout` is the only writer. ──────────────────────────────────────── */
  let gridW = GRID_W;
  let viewH = DEFAULT_H;
  /** Surface px per CSS px. One factor, and it is the dpr only because `std.resurface` asks for
   *  Exactly the client box in device px — see its docstring. */
  let S = 1;
  let maxRows = ROWS_WANTED;
  /** How far the table is scrolled, in CSS px, and it may be fractional: A notch is surface px
   *  Divided by `S`, so at dpr 2 an odd delta is half a CSS pixel. Keeping the remainder is what
   *  makes a slow trackpad gesture move the list at all. `setScroll` is the only writer. */
  let scroll = 0;
  let sortAt = 0;
  let excludeSelf = false;
  /** The cursor, as an index into the sorted table — and unlike `top`'s it cannot be a pid or a
   *  Name held across a re-sort, because `s` is allowed to move every row. It is clamped on every
   *  sample; `cursorCall` in the account is the NAME it landed on, which is what a driver asserts
   *  on. */
  let cursor = 0;
  /** The last reading's `/proc` rows and the trace head, held so a repaint needs no syscall. */
  let procRows = [];
  let traceHead = Object.create(null);
  let table = [];

  /** CSS px to surface px. The one place the factor is applied: A per-constant scaling is how two
   *  Of them come to disagree. */
  const px = (v) => Math.round(v * S);

  const clamp = (v) => Math.min(Math.max(0, v), maxScrollFor(table.length, maxRows));

  /** The one writer of `scroll`, so the account cannot disagree with the pixels. */
  const setScroll = (v) => {
    scroll = v;
    account.scrollCss = scroll;
    account.firstRow = SYSCOUNT_METRICS.firstRowAt(scroll);
  };

  const relayout = (wCss, hCss, dpr) => {
    gridW = Math.max(wCss, GRID_W);
    viewH = hCss;
    S = dpr;
    maxRows = SYSCOUNT_METRICS.maxRows(hCss);
    account.maxRows = maxRows;
    setScroll(clamp(scroll));
  };

  /** The inverse of `rowTopAt`, in CSS px, and the bounds are the viewport band and not the table:
   *  A press on the census, on the column header or below the last drawn row must find nothing. */
  const rowAt = (y) => {
    if (y < HEAD_H || y >= HEAD_H + maxRows * ROW_H) return -1;
    const i = SYSCOUNT_METRICS.rowAt(y, scroll);
    return i >= 0 && i < table.length ? i : -1;
  };

  /** Scroll the least that puts row `i` wholly inside the viewport. */
  const ensureVisible = (i) => {
    const top = i * ROW_H;
    if (top < scroll) setScroll(clamp(top));
    else if (top + ROW_H > scroll + maxRows * ROW_H) {
      setScroll(clamp(top + ROW_H - maxRows * ROW_H));
    }
  };

  /** The one writer of the account's cursor fields, for `setScroll`'s reason: A figure a driver
   *  Reads must not be able to disagree with what the program drew. An empty table leaves
   *  `cursorRow` at -1 and `cursorCall` empty, which is the honest reading of "there is no row to
   *  be on" — a cursor drawn on a table with no rows is a mark a reader could not explain. */
  const publishCursor = () => {
    cursor = table.length ? Math.min(Math.max(0, cursor), table.length - 1) : 0;
    account.cursorRow = table.length ? cursor : -1;
    account.cursorCall = table.length ? table[cursor].name : "";
  };

  /** The one place the table is built, so the account's row count, the cursor's clamp and the
   *  Pixels all come out of one call and cannot disagree. Called when the table could have changed
   *  — a sample, a re-sort, an exclude, a zero — and never on a cursor move, which cannot reorder
   *  anything and whose repaint `publishCursor` is enough for. */
  const rebuild = () => {
    table = counter.rows({ excludeSelf });
    /* An order whose column has no reading is passed over rather than applied. `sortAt` is moved
     * here and not only at the keypress, because what a column can answer is a property of the
     * TABLE and changes under a running window: a sample that first observes a timed call makes the
     * latency order available, and one that is re-read after a `z` can take it away again. Resolved
     * where the table is built, which is the one place both are in hand. */
    sortAt = nextAvailableSort(sortAt, table);
    table.sort(SORTS[sortAt].cmp);
    account.rows = table.length;
    publishCursor();
    account.excludeSelf = excludeSelf ? 1 : 0;
    account.sort = SORTS[sortAt].id;
    account.sortLabel = SORTS[sortAt].label;
    setScroll(clamp(scroll));
  };

  /**
   * One reading: The trace first and the `/proc` walk second.
   *
   * The order is NOT arbitrary. The walk is one read per live process and the trace is one read
   * full stop, so reading `/proc` first would put this program's own calls into the window it is
   * about to ask for — making the observer the largest thing in its own table. It is
   * `src/bin/xray.mjs`' ordering and its reason.
   *
   * `spent` is counted and NOT estimated. Each `std.readFileText` is an open, at least one read and
   * A close, so three is its floor and the figure is labelled one in the man page rather than
   * dressed as exact.
   */
  const sample = () => {
    let spent = 0;
    const text = std.readFileText(env, TRACE_PATH);
    spent += 3;
    if (typeof text === "number") return text;
    const parsed = parseTrace(text);
    traceHead = parsed.head;
    const got = counter.feed(parsed);

    const names = std.listDir(env, "/proc");
    spent += 3;
    const next = [];
    let failures = 0;
    if (Array.isArray(names)) {
      for (const entry of names) {
        if (!/^\d+$/.test(entry.name)) continue;
        const row = statusOf(env, Number(entry.name));
        spent += 3;
        if (row) next.push(row);
        else failures += 1;
      }
      next.sort((a, b) => a.pid - b.pid);
      procRows = next;
    } else {
      /* `/proc` itself refused, which is not the same as there being no processes. The previous
       * Reading is kept and the refusal is counted: Replacing the rows with an empty list would
       * draw a system with no processes in it, which is a picture no running system can have. */
      failures += 1;
    }
    account.procReadFailures += failures;

    const c = counter.census();
    account.samples += 1;
    account.folded = got.folded;
    account.sampleCalls = spent;
    account.totalCalls += spent;
    account.ringBytes = Number(traceHead.bytes || 0);
    account.ringCapacity = Number(traceHead.capacity || 0);
    account.ringWritten = Number(traceHead.written || 0);
    account.ringDropped = Number(traceHead.dropped || 0);
    account.ringAvailable = Number(traceHead.available || 0);
    account.ringUndersized = Number(traceHead.undersized || 0);
    account.windowShown = Number(traceHead.shown || 0);
    account.records = c.records;
    account.enters = c.enters;
    account.exits = c.exits;
    account.missed = c.missed;
    account.lostEnters = c.lostEnters;
    account.lostExits = c.lostExits;
    account.mismatched = c.mismatched;
    account.unstamped = c.unstamped;
    account.mine = c.mine;
    account.minePct = c.minePct;
    account.openNow = c.openNow;
    account.names = c.names;
    account.traceSpanMs = c.spanMs;
    /* The coverage: This table's records against every record the kernel has ever written. NOT
     * Clamped and not expected to reach 100 — a window opened after boot can never cover the
     * records written before it, and a figure that pretended otherwise would be the one reading
     * that hides exactly what `missed` is for. */
    account.coveragePct = account.ringWritten ? (c.records / account.ringWritten) * 100 : 0;
    account.procs = procRows.length;
    account.procCalls = procRows.reduce((n, r) => n + r.calls, 0);
    account.procReplies = procRows.reduce((n, r) => n + r.replies, 0);
    account.procErrors = procRows.reduce((n, r) => n + r.errors, 0);
    account.procInflight = procRows.reduce((n, r) => n + Math.max(0, r.calls - r.replies), 0);
    account.parked = procRows.filter((r) => r.syscall >= 0).length;
    rebuild();
    return 0;
  };

  const first = sample();
  if (first < 0) {
    return {
      exit: std.complainErrno(env, NAME, TRACE_PATH, first), program: NAME, errno: -first,
    };
  }

  const made = env.win.create({
    title: "Kernel activity", w: GRID_W + 20, h: DEFAULT_H + 40,
    x: std.WIN_ORIGIN_X, y: std.WIN_ORIGIN_Y,
  });
  if (typeof made === "number") {
    return { exit: 2, ...account, why: `win_create: ${std.errnoName(made)}`, errno: -made };
  }
  account.win = made.win;
  account.fd = made.fd;
  /* The first surface is asked for at scale 1, and it has to be — `src/bin/top.mjs`' reason:
   * `win_surface` takes device pixels and the only route to the ratio is a `WEV_CLIENT` this window
   * has not had yet, so the opening store is a CSS-px box read as device px. The kernel initialises
   * A window's client box to -1, so the page's first geometry report raises the event and the paint
   * below is replaced within a frame. */
  const surf = env.win.surface(made.fd, GRID_W, DEFAULT_H);
  if (surf < 0) {
    env.win.destroy(made.fd);
    return { exit: 3, ...account, why: `win_surface: ${std.errnoName(surf)}`, errno: -surf };
  }

  /** The ring's size as a reader's figure. MiB because the ring's own floor is stated in MiB
   *  (`TRACE_FLOOR_BYTES` is `16 * 1024 * 1024`), so the unit is the kernel's and not this view's
   *  preference. */
  const mib = (b) => (b / (1024 * 1024)).toFixed(1);

  const paint = () => {
    const first_ = SYSCOUNT_METRICS.firstRowAt(scroll);
    const shown = table.slice(first_, first_ + maxRows + 1);
    const bandH = Math.min(table.length * ROW_H - scroll, maxRows * ROW_H);
    const paneLeft = SYSCOUNT_METRICS.paneLeftFor(gridW);
    const right = SYSCOUNT_METRICS.tableRightFor(gridW);
    const hair = Math.max(1, px(1));
    const ops = [{ op: DL_CLEAR, a0: PAPER }];

    /* ── the title row: What the window is, and which mode the figures are in ───────────────────
     * The sort order and the self-inclusion both change what every cell means, so neither may be
     * invisible: A table ordered by total latency with its top row read as "the commonest call" is
     * A reader drawing the wrong conclusion from a correct figure. The strings are derived from
     * `SORTS` and from `env.pid` and are not written twice (constraint 380). */
    ops.push(...encodeTextRun("the kernel's own activity", {
      x: px(PAD), y: px(TITLE_Y), size: px(TEXT_PX + 1), rgba: INK, flags: DLT_BOLD,
    }));
    ops.push(...encodeTextRun(
      `by ${SORTS[sortAt].label} · ${excludeSelf ? `excluding pid ${env.pid}, this window`
        : "every process, this window included"}`, {
        x: px(right), y: px(TITLE_Y + 2), size: px(TEXT_PX - 2), rgba: INK_DIM, flags: DLT_RIGHT,
      },
    ));

    /* ── the ring: The instrument's own size and what it has lost ───────────────────────────────
     * `dropped` is drawn only when there is one, and in the loss ink when there is. A permanent
     * `dropped: 0` trains a reader to stop reading the line; a figure that appears when it is
     * non-zero is a figure they will see. It is the same rule `src/bin/xray.mjs`' census follows
     * and D7's own requirement that the loss is never omitted — `--no-census` is the world where it
     * is, and the undersized mark goes with it because an undersized ring is the other way the
     * instrument can be the problem. */
    const ring = `ring ${mib(account.ringBytes)} MiB · ${account.ringCapacity} records`
      + ` · holding ${account.ringAvailable} · ${account.ringWritten} written since boot`;
    ops.push(...encodeTextRun(ring, {
      x: px(PAD), y: px(RING_Y), size: px(TEXT_PX - 1), rgba: INK_DIM, flags: DLT_MONO,
    }));
    if (!noCensus && (account.ringDropped > 0 || account.ringUndersized)) {
      ops.push(...encodeTextRun(
        `${account.ringDropped} overwritten in the ring`
        + `${account.ringUndersized ? " · ring undersized" : ""}`, {
          x: px(right), y: px(RING_Y), size: px(TEXT_PX - 1), rgba: LOSS_INK,
          flags: DLT_MONO | DLT_RIGHT,
        },
      ));
    }

    /* ── what this table is built on, and what it is missing ────────────────────────────────────
     * The coverage figure is what turns the histogram from a claim into a measurement, so it sits
     * directly above the column headers. The three reader-side losses are drawn beside it and only
     * when there is one, for the ring line's reason. */
    const seen = `counted ${account.records} records`
      + ` (${account.enters} enter, ${account.exits} exit) · ${account.names} call(s)`
      + ` · ${fmtPct(account.records, account.ringWritten)}% of everything written`;
    ops.push(...encodeTextRun(seen, {
      x: px(PAD), y: px(SEEN_Y), size: px(TEXT_PX - 1), rgba: INK_DIM, flags: DLT_MONO,
    }));
    const lost = [];
    if (!noCensus && account.missed) lost.push(`${account.missed} missed between samples`);
    if (account.lostEnters) lost.push(`${account.lostEnters} enter(s) lost`);
    if (account.lostExits) lost.push(`${account.lostExits} exit(s) lost`);
    if (account.mismatched) lost.push(`${account.mismatched} mismatched`);
    if (lost.length) {
      ops.push(...encodeTextRun(lost.join(" · "), {
        x: px(right), y: px(SEEN_Y), size: px(TEXT_PX - 1), rgba: LOSS_INK,
        flags: DLT_MONO | DLT_RIGHT,
      }));
    }

    /* ── `/proc`'s own totals, labelled for what they cover ─────────────────────────────────────
     * "live processes" is not a hedge: An exited process's counters are reaped with it, so these
     * are not the system's lifetime totals and a line that said `calls: N` without the
     * qualification would claim they were. */
    const live = `live processes: ${account.procs} · ${account.parked} inside a call`
      + ` · ${account.procCalls} calls, ${account.procReplies} replies,`
      + ` ${account.procErrors} errors (live processes only)`;
    ops.push(...encodeTextRun(live, {
      x: px(PAD), y: px(LIVE_Y), size: px(TEXT_PX - 1),
      rgba: account.procReadFailures ? LOSS_INK : INK_DIM, flags: DLT_MONO,
    }));

    /* ── why the three latency columns are empty ────────────────────────────────────────────────
     * Not on the loss line above, and the separation is the point: those three are records the
     * reader did not get, and this is a field the kernel does not fill. A reader who cannot tell
     * them apart looks for a bigger ring to fix something no ring can fix.
     *
     * Drawn only when there is one, which is the ring line's rule — and on this kernel there always
     * is, so the line is always up. That is the honest state of affairs and not a defect in the
     * line: `reply` stamps an exit with its call's entry time, so a paired call differences a value
     * against itself. If a kernel ever stamps a real exit, the count falls to zero, the line goes
     * away and the columns fill, with nothing here to edit. */
    if (account.unstamped > 0) {
      ops.push(...encodeTextRun(
        `${account.unstamped} call(s) carry no duration: the kernel stamps an exit with its`
        + ` call's entry time, so a syscall's length is not in the trace`, {
          x: px(right), y: px(LIVE_Y), size: px(TEXT_PX - 1), rgba: INK_DIM,
          flags: DLT_MONO | DLT_RIGHT,
        },
      ));
    }

    for (const col of COLUMNS) {
      ops.push(...encodeTextRun(col.head, {
        x: px(colX(col, right)), y: px(COLHEAD_Y), size: px(TEXT_PX - 1),
        // The lit column is the sort's own `head`, compared exactly. `selfTest` asserts it names a
        // column that exists, which is what a prefix match could not.
        rgba: col.head === SORTS[sortAt].head ? INK : HEAD_INK,
        flags: DLT_BOLD | DLT_MONO | (col.right ? DLT_RIGHT : 0),
      }));
    }
    ops.push({
      op: DL_FILL_RECT, a0: px(PAD), a1: px(RULE_Y), a2: px(right - PAD), a3: hair, a4: RULE,
    });

    /* The viewport, and the rows MAY only paint inside it. It starts at `HEAD_H` and not at the
     * Rule three pixels above it, so a row scrolled up cannot touch the header or the rule. Both
     * extents floor at one surface pixel: The kernel refuses a degenerate clip and the refusal
     * takes the whole batch, so the window would go blank with no error anywhere
     * (`src/kernel/calls.mjs`). */
    ops.push({
      op: DL_CLIP,
      a0: 0, a1: px(HEAD_H), a2: Math.max(1, px(right)), a3: Math.max(1, px(maxRows * ROW_H)),
    });

    shown.forEach((row, n) => {
      const i = first_ + n;
      const top = SYSCOUNT_METRICS.rowTopAt(i, scroll);
      if (i === cursor) {
        ops.push({
          op: DL_FILL_RECT, a0: px(PAD), a1: px(top), a2: px(right - PAD), a3: px(ROW_H),
          a4: CURSOR_FILL,
        });
      }
      /* Three inks, and each is about A different fact. A row with a call in flight is amber —
       * Something is happening now; a row whose every call failed is the loss ink — the thing a
       * reader scans for; everything else is the dim figure ink with the NAME brighter, which is
       * `src/bin/top.mjs`' treatment of its own `PROG` column. */
      const allFailed = row.calls > 0 && row.fails === row.calls;
      const figureInk = allFailed ? LOSS_INK : (row.inflight ? INSIDE_INK : INK_DIM);
      for (const col of COLUMNS) {
        ops.push(...encodeTextRun(col.of(row, fmt), {
          x: px(colX(col, right)), y: px(top + TEXT_DY), size: px(TEXT_PX - 1),
          rgba: col.head === "CALL" ? (allFailed ? LOSS_INK : INK) : figureInk,
          flags: DLT_MONO | (col.right ? DLT_RIGHT : 0),
        }));
      }
    });

    /* The clip is dropped before the pane and the foot are drawn. A canvas clip only ever
     * Intersects, so the pane — which is to the right of the clip's width — would be cut away
     * entirely. The renderer also resets at the top of every batch, so this is not about leaking
     * state into the next paint; it is about the rest of this one. */
    ops.push({ op: DL_CLIP, flags: DLC_RESET });

    /* ── the pane: Who is inside the kernel right now ───────────────────────────────────────────
     * The one question `src/bin/top.mjs` cannot answer, because `state` reads `running` for
     * everything that is not a zombie. The `SINCE` figure is a floor against the newest trace
     * record — `parkedSince` carries why it cannot be anything else — and is the unknown mark
     * wherever the two readings disagree about which call it is. */
    const open = counter.openCalls();
    const newestT = counter.census().newestT;
    ops.push(...encodeTextRun("INSIDE A CALL", {
      x: px(paneLeft), y: px(COLHEAD_Y), size: px(TEXT_PX - 1), rgba: HEAD_INK,
      flags: DLT_BOLD | DLT_MONO,
    }));
    /* The figure's unit *and* the fact that it is A floor, both in the head, because a column of
     * Durations with no "at least" on it is a column claiming an exact measurement. `parkedSince`
     * carries why no exact one is available. */
    ops.push(...encodeTextRun("us, at least", {
      x: px(paneLeft + PANE_W), y: px(COLHEAD_Y), size: px(TEXT_PX - 1), rgba: HEAD_INK,
      flags: DLT_BOLD | DLT_MONO | DLT_RIGHT,
    }));
    ops.push({
      op: DL_FILL_RECT,
      a0: px(paneLeft), a1: px(RULE_Y), a2: px(PANE_W), a3: hair, a4: RULE,
    });
    const parked = procRows.filter((r) => r.syscall >= 0);
    if (!parked.length) {
      ops.push(...encodeTextRun("nothing is inside a call", {
        x: px(paneLeft), y: px(HEAD_H + TEXT_DY), size: px(TEXT_PX - 1), rgba: INK_DIM,
        flags: DLT_MONO,
      }));
    }
    parked.slice(0, Math.min(PANE_ROWS_CAP, maxRows)).forEach((r, n) => {
      const y = HEAD_H + n * ROW_H + TEXT_DY;
      /* The NAME comes out of `SYS_NAME` and NOT out of A table here, which is what makes this the
       * First view in the system to say which call a process is parked in: `src/bin/ps.mjs` derives
       * an `S`/`R` letter from the same field and `src/bin/xray.mjs` prints the bare number. A
       * number with no name attached is the unknown mark, not a guess — `nr` is a u16 and the
       * table has 65 rows, so a number outside it is a record this program cannot read. */
      const call = SYS_NAME[r.syscall] || UNKNOWN_CELL;
      const since = parkedSince(open, newestT, r.pid, r.syscall);
      ops.push(...encodeTextRun(`${String(r.pid).padStart(4)} ${call}`, {
        x: px(paneLeft), y: px(y), size: px(TEXT_PX - 1),
        rgba: r.pid === env.pid ? SELF_INK : INSIDE_INK, flags: DLT_MONO,
      }));
      ops.push(...encodeTextRun(fmtUs(since, fmt), {
        x: px(paneLeft + PANE_W), y: px(y), size: px(TEXT_PX - 1),
        rgba: r.pid === env.pid ? SELF_INK : INK_DIM, flags: DLT_MONO | DLT_RIGHT,
      }));
    });

    /* Where the reader is in the table. It goes when it would not fit the client box — a run drawn
     * Past the bottom edge is a line a reader cannot see. */
    const footY = HEAD_H + Math.max(0, bandH) + 6;
    if (table.length > maxRows && footY + TEXT_PX <= viewH) {
      const last = Math.min(table.length, first_ + maxRows);
      ops.push(...encodeTextRun(`rows ${first_ + 1}-${last} of ${table.length}`, {
        x: px(PAD), y: px(footY), size: px(TEXT_PX - 1), rgba: INK_DIM, flags: DLT_MONO,
      }));
    }
    /* There is no key legend, and the refusal is `src/bin/top.mjs`' and length-bound: A legend that
     * Can only be written in the space left over is a legend that will be wrong. What is drawn is
     * the sample's own measured interval, because a cumulative table owes a reader the cadence it
     * was built at — `missed` is only legible beside it. The keys are in the man page and the path
     * is printed on stdout, derived from the program's own name. */
    const spanLine = account.lastSampleMs > 0
      ? `sampling every ${(account.lastSampleMs / 1000).toFixed(1)}s`
        + ` · ${account.sampleCalls} calls per sample, this window's own`
      : `sampling every ${(SAMPLE_MS / 1000).toFixed(1)}s, nominal — no interval measured yet`;
    ops.push(...encodeTextRun(spanLine, {
      x: px(right), y: px(viewH - 14), size: px(TEXT_PX - 2), rgba: SELF_INK,
      flags: DLT_MONO | DLT_RIGHT,
    }));
    return env.win.draw(made.fd, ops);
  };

  paint();
  std.say(env, `${NAME}: win ${made.win}, ${account.names} call(s) in `
    + `${account.records} record(s)\n`);
  /* The address and NOT the DESCRIPTION — `src/bin/top.mjs`' line, for its reason: A file nobody
   * Can find is worse than the sentence it replaced. The path is derived from the program's own
   * name, so a rename cannot leave it pointing at nothing (constraint 380). */
  std.say(env, `keys, the columns and what LAT is not: ${std.docPathFor(NAME)}\n`);

  let lastSample = performance.now();
  let lastWake = performance.now();
  let why = "";
  for (;;) {
    if (performance.now() - lastWake > ceiling) {
      why = `idle for ${ceiling} ms`;
      break;
    }
    if (performance.now() - lastSample >= SAMPLE_MS) {
      /* The measured interval and NOT the nominal one. The loop samples when at least `SAMPLE_MS`
       * Has passed, so the two differ whenever anything slipped — and `missed` is only
       * interpretable beside the real figure. `src/bin/top.mjs`' decision 2, with the difference
       * that nothing here is divided by it: This table is cumulative, so a slip costs coverage
       * rather than producing a wrong rate. */
      const at = performance.now();
      account.lastSampleMs = at - lastSample;
      lastSample = at;
      const r = sample();
      if (r < 0 && r !== -EINTR) { why = `sample: ${std.errnoName(r)}`; break; }
      paint();
    }
    const got = env.tty.poll([{ fd: made.fd, events: POLLIN }], POLL_MS);
    if (typeof got === "number") {
      if (got === -EINTR) continue;
      if (got < 0) { why = `poll: ${std.errnoName(got)}`; break; }
      continue;
    }
    const rev = got.fds[0].revents;
    if (rev & (POLLHUP | POLLERR | POLLNVAL)) { why = "the window went away"; break; }
    if (!(rev & POLLIN)) continue;
    const evs = env.win.read(made.fd);
    if (evs === -EHOSTGONE) { why = "the window was destroyed"; break; }
    if (typeof evs === "number") {
      if (evs < 0 && evs !== -EINTR) { why = `read(win): ${std.errnoName(evs)}`; break; }
      continue;
    }
    /* One re-surface per drained batch, which is what `lastClientEvent` is for: `win_surface`
     * Destroys and rebuilds the canvas page-side, so re-surfacing per event pays a rebuild for
     * every intermediate size of a drag and throws all but the last away. */
    const client = std.lastClientEvent(evs);
    for (const ev of evs) {
      lastWake = performance.now();
      if (ev.type === WEV_KEY) {
        /* A keysym first, because a keysym and a key's bytes are disjoint and exhaustive
         * (`keysymOf` in src/abi.mjs), so the byte reader below never sees an arrow. */
        const sym = keysymOf(ev);
        if (sym) {
          /* The cursor indexes the table and NOT the viewport, so a reader can reach and read a
           * Row below the fold. `moveCursorTo` answers whether anything moved, so an unmodified
           * key at either end of the table costs no repaint. */
          const moveCursorTo = (to) => {
            if (!table.length) return false;
            const want = Math.max(0, Math.min(table.length - 1, to));
            if (want === cursor) return false;
            cursor = want;
            publishCursor();
            ensureVisible(cursor);
            return true;
          };
          if (sym === WKEY_DOWN) { if (moveCursorTo(cursor + 1)) paint(); }
          else if (sym === WKEY_UP) { if (moveCursorTo(cursor - 1)) paint(); }
          else if (sym === WKEY_HOME) { if (moveCursorTo(0)) paint(); }
          else if (sym === WKEY_END) { if (moveCursorTo(table.length - 1)) paint(); }
          continue;
        }
        const text = new TextDecoder().decode(keyBytesOf(ev));
        if (text === "q") { why = "the reader asked to quit"; break; }
        if (text === "r") {
          /* An immediate sample, and the timer is reset with it. Leaving `lastSample` alone would
           * Make the next timed sample arrive a fraction of a second later and publish a
           * `lastSampleMs` that describes neither interval. */
          const at = performance.now();
          account.lastSampleMs = at - lastSample;
          lastSample = at;
          sample();
          paint();
        } else if (text === "s") {
          sortAt = (sortAt + 1) % SORTS.length;
          account.sorts += 1;
          rebuild();
          ensureVisible(cursor);
          paint();
        } else if (text === "m") {
          excludeSelf = !excludeSelf;
          rebuild();
          paint();
        } else if (text === "z") {
          counter.zero();
          account.zeros += 1;
          /* The ring's own figures are *NOT* zeroed, and that is the point of the key: `written`
           * And `dropped` are the kernel's counters and this program does not own them. What `z`
           * clears is this table. A view that zeroed the ring line too would be claiming the
           * kernel had forgotten something. */
          sample();
          setScroll(0);
          paint();
        }
      } else if (ev.type === WEV_WHEEL) {
        /* The wheel, in the record's own unit. `wheelAt` restores the sign — a scroll up is a
         * Negative `dy` and an unsigned read turns it into four billion (constraint 225) — and the
         * deltas are surface px for a surfaced window, so `/ S` is the same border `px` guards in
         * the other direction. A `WWHEEL_PAGE` delta is in pages and must NOT be divided: It is not
         * A length in any unit. A coalesced record is a sum and is added whole, or a fast gesture
         * loses everything but its last notch. */
        const w = wheelAt(ev);
        const paged = (ev.mods & WWHEEL_PAGE) !== 0;
        account.wheels += 1;
        if (ev.mods & WWHEEL_COALESCED) account.wheelsCoalesced += 1;
        if (paged) account.wheelPages += 1;
        const by = paged ? w.dy * maxRows * ROW_H : w.dy / S;
        if (!by) continue;
        const want = scroll + by;
        const next = clamp(want);
        // The two ends are counted separately, because they are two clauses: A run that only ever
        // reached the end has not shown that the top clamps, and vice versa.
        if (next !== want) {
          if (want < 0) account.clampTop += 1;
          else account.clampEnd += 1;
        }
        if (next === scroll) continue;
        account.scrolledPx += Math.abs(next - scroll);
        setScroll(next);
        paint();
      } else if (ev.type === WEV_POINTER) {
        /* The pointer left, and it is the one record with no position: `a`/`b` are whatever the
         * Page reported for a point outside the surface, so this branch MUST NOT hit-test
         * (`WPTR_LEAVE` in src/abi.mjs). It is tested first because `mods` is exactly that bit and
         * matches neither of the shapes below — a masked test lets a following hover swallow the
         * leave (constraint 304). */
        if (ev.mods & WPTR_LEAVE) { account.leaves += 1; continue; }
        if (!(ev.mods & WPTR_DOWN)) { account.hovers += 1; continue; }
        /* CSS pixels, and `rowAt` has no other unit. A `WEV_POINTER` carries surface pixels
         * (constraint 223) and this program's rows are CSS px, so an undivided y selects the wrong
         * row by a margin that grows down the table. `std.cssPointAt` is the one converter, and it
         * restores the sign too, which an inlined divide would not. */
        const at = std.cssPointAt(ev, S);
        const hit = rowAt(at.y);
        if (hit < 0) continue;
        account.presses += 1;
        if (hit === cursor) continue;
        cursor = hit;
        publishCursor();
        paint();
      } else if (ev.type === WEV_CLIENT) {
        if (ev !== client) continue;
        const got2 = std.resurface(env, made.fd, ev);
        if (!got2.ok) {
          /* A refused surface does NOT close the window. `-ENOMEM` is the surface budget and
           * `-EINVAL` the ceiling (`WinMgr.surface`), and both leave the previous surface in place
           * — so the existing layout and `S` are still correct for the canvas that is still there.
           * Said once and then counted: During a drag the page reports per animation frame, and a
           * line per frame on stdout is a terminal nobody can read. */
          if (account.refusedSurface === 0) {
            std.say(env, `${NAME}: win_surface ${std.errnoName(got2.errno)} at `
              + `${got2.w}x${got2.h} device px — keeping the surface it has\n`);
          }
          account.refusedSurface += 1;
          continue;
        }
        account.resurfaces += 1;
        account.clientW = got2.w;
        account.clientH = got2.h;
        account.dpr = got2.dpr;
        relayout(got2.wCss, got2.hCss, got2.dpr);
        paint();
      } else if (ev.type === WEV_CLOSE) {
        why = "the window asked to close";
      } else if (ev.type === WEV_DESTROYED) {
        why = "the window was destroyed";
      } else if (ev.type === WEV_RESIZE) {
        /* Discarded. `WEV_RESIZE` carries cells (src/kernel/wins.mjs) and this program renders no
         * Cell grid; `WEV_CLIENT` is the signal that the frame moved, in the unit a surface is
         * measured in. */
        continue;
      } else if (ev.type === WEV_FOCUS) {
        paint();
      }
    }
    if (why) break;
  }

  env.win.destroy(made.fd);
  return { exit: 0, ...account, why: why || "done" };
}
