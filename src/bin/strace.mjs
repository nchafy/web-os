// `strace`: a FROZEN SNAPSHOT of the running system, stepped through one syscall record at a time.
//
// A userland client of `/dev/trace` and `/proc` with no privilege of its own — `open`/`read`/
// `close`, the same files `cat` reads. That is the point of it being a program rather than a page:
// `docs/LEARNING-MODE.md` §1 argues these views PROVE the syscall boundary, and a page cannot be
// evidence for that claim because a page is not a process. It sits beside the kernel's Worker and
// can be handed whatever the host chooses.
//
// **WHAT IT SHOWS, WHY IT IS A SNAPSHOT AND NOT A TAIL, AND WHAT EACH COLUMN MEANS IS IN THE MAN
// PAGE**, at `/usr/doc/strace.txt` (`std.docPathFor`). It lived in this header until the owner
// moved it, for `top`'s reason: *"remove the comment about what top is. if anything, that should
// all be in a man page."*
//
// What stays here is what a reader of the CODE needs, beside the code that needs it. Three facts
// are load-bearing and are commented where they bite rather than summarised here:
//
//   A STEP IS ONE RECORD, not one call. The kernel writes two per syscall (`src/kernel/trace.mjs`),
//   so the trace is a log of STATE TRANSITIONS and `stateAt` replays 0..i to reconstruct what every
//   process is INSIDE at step i — the question a one-row-per-call view cannot answer.
//
//   THE VIEW IS FROZEN AND THE HISTORY GROWS. `/dev/trace` serves a window, so capture appends by
//   `seq` and an append touches nothing a reader owns. See `HISTORY_MAX` for the trim, and the trim
//   block itself for why the cursor is anchored by `seq` and the scroll by its screen row.
//
//   THE CENSUS IS NEVER OMITTED. Three losses, counted separately because they have three owners:
//   the ring's `dropped`, this reader's `missed` between captures, and this history's own
//   `trimmed`.
//
// The lesson corpus is files: `/usr/lessons/<subject>.txt` (`std.LESSON_DIR`), each naming the
// syscalls it covers in its own `calls:` field, so no program carries a syscall-to-subject table.
// The format is `/proc/<pid>/status`' — `key:\tvalue`, a blank line, then prose — so `grep` needs
// no parser; `CLAUDE.md` §Known second copies carries the resulting 6-line parser copy.
//
// USAGE
//
//   strace [-c MS]            MS is how long an idle window stays open
//   strace --pid N            open with the step list filtered to pid N
//   strace --naive-pairing    A NEGATIVE CONTROL AND NOTHING ELSE: an exit whose enter was lost is
//                             dated from the window's start instead of having its figure withheld,
//                             which draws it as a 0.0 us call. Measured as the naive reading's real
//                             output in `bench/m32-strace/probe.mjs`.
//   strace --paused           open with the live tail STOPPED. The history is captured once and
//                             does not grow until a reader presses space or the button on the
//                             title row.
//   strace --window N         A NEGATIVE CONTROL AND NOTHING ELSE: keep only the newest N records
//                             of each reading, so this reader sits at a window's EDGE on demand. It
//                             is the only way to get there: a process cannot ask `/dev/trace` for a
//                             narrower limit. Widening the real window to 693 records (352) made
//                             every orphan clause depend on how busy the desktop happened to be,
//                             and `--negative naive-pairing` reported proving nothing over a tree
//                             it had correctly altered. N must be 2 or more.
//   strace --no-census        A NEGATIVE CONTROL AND NOTHING ELSE: the census omits `dropped` and
//                             `missed`, which is D7's own control — "a trace view that silently
//                             drops records shows a clean picture of a broken system"
//                             (`MILESTONES.md` §D7).
//
// KEYS are in `/usr/doc/strace.txt` (`std.docPathFor`), for the reason `top`'s are: a legend that
// can only be written in the space left over is a legend that will be wrong.
//
// The contract this program is written against is in src/bin/true.mjs.

import {
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EINTR, EHOSTGONE,
  WEV_KEY, WEV_CLOSE, WEV_DESTROYED, WEV_RESIZE, WEV_FOCUS, WEV_POINTER, WEV_CLIENT, WEV_WHEEL,
  WPTR_DOWN, WPTR_LEAVE, WWHEEL_PAGE, WWHEEL_COALESCED,
  WKEY_UP, WKEY_DOWN, WKEY_LEFT, WKEY_RIGHT, WKEY_HOME, WKEY_END,
  WKEY_PAGE_UP, WKEY_PAGE_DOWN, keyBytesOf, keysymOf, wheelAt,
  DL_CLEAR, DL_FILL_RECT, DL_STROKE_RECT, DL_CLIP, DLC_RESET,
  DLT_BOLD, DLT_MONO, DLT_RIGHT, encodeTextRun,
  DL_MAX_OPS, textOpCount, MONO_ADVANCE_PER_PX, SYS_NAME, errName,
  paletteFor, SCHEME_DEFAULT,
  SIGUSR1, SIG_HANDLE,
} from "/src/abi.mjs";

const NAME = "strace";

const POLL_MS = 100;
const CEILING_MS = 600000;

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
const CAPTURE_MS = 500;

/**
 * THE MOST RECORDS THE HISTORY KEEPS, and dropping the oldest is a THIRD kind of loss that this
 * program owns — distinct from the ring's `dropped` and from the reader's `missed`.
 *
 * A window left open for an hour on a busy desktop would otherwise grow without bound inside a
 * process whose whole premise is that it holds only integers. 20,000 records is about 40 times a
 * render window and is counted in `trimmed` when it bites, because a history that silently forgot
 * its beginning is the same defect as a census that silently drops records.
 */
const HISTORY_MAX = 20000;

/** WHERE THE TRACE IS. `src/kernel/devfs.mjs`' own row, and this program holds no other route to
 *  it. The LESSON directory is `std.LESSON_DIR` and is not spelled here: it is a userland
 *  convention with two readers (this program and `openerForPath`'s double-click route), so its one
 *  definition is `src/libos/std.mjs` beside `DOC_DIR`. */
const TRACE_PATH = "/dev/trace";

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
const CENSUS_H = CENSUS_Y + 11;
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
const COLHEAD_H = 17;
/** Where the step rows start. */
const STEPS_TOP = CENSUS_H + TIMELINE_H + COLHEAD_H;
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
const ROW_H = 16;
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
const LEARN_BAND_H = 176;
const PLAIN_BAND_H = 26;
/** The key-line strip at the very bottom. */
const FOOT_H = 16;
const PAD = 8;
const TEXT_PX = 12;
const TEXT_DY = 3;

/** THE RIGHT-HAND PANE'S WIDTH, CSS px: the process list in STEPS mode and the selected process's
 *  own facts in PROCESS mode. Fixed rather than proportional, for `top`'s column reason — the
 *  glyphs do not shrink with the box, so a pane that narrowed with the window would draw its rows
 *  over each other rather than showing fewer. */
const PANE_W = 268;
/** The gap between the step list and the pane. */
const PANE_GAP = 10;

/** The step list's designed width and the FLOOR the whole grid is laid out at. */
const TABLE_W = 760;
/** How many step rows the DEFAULT window is sized to fit. */
const ROWS_WANTED = 17;
const DEFAULT_H = STEPS_TOP + ROWS_WANTED * ROW_H + LEARN_BAND_H + FOOT_H;

/* THE PALETTE, BOUND AND NOT OWNED. `PALETTE` in `src/abi.mjs` holds these roles once, for every
 * program and for the chrome; this file names them locally so each draw site still reads as prose
 * about its own surfaces. */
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
let pal = paletteFor(SCHEME_DEFAULT);
let PAPER, INK, INK_DIM, HEAD_INK, RULE, CURSOR_FILL, OUTLINE, BAND_PAPER, TRACK_FILL, FAIL_INK, SELF_INK, INSIDE_INK;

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
 * A column is a header, an ANCHOR, an alignment, a character budget and a function of a step —
 * `top`'s shape, so the header cannot drift from the cell under it. `x` is a distance from the
 * left edge and `fromRight` from the right; a column declares exactly one and `colX` resolves it.
 *
 * `max` IS IN CHARACTERS AND IS NOT DECORATION: the renderer does not clip (see `clipTo`), so a
 * cell longer than its room overruns its neighbour in silence. Measured on a real desktop before
 * these budgets existed: `2340 (enter lost)` ran out of a `RESULT` column priced for 16.5.
 *
 * `OPERATION` ABSORBS THE SLACK, because it is the sentence and the only cell that is prose. */
const COLUMNS = [
  { head: "STEP", x: 52, right: true, max: 7, of: (s) => String(s.step) },
  { head: "SEQ", x: 108, right: true, max: 10, of: (s) => String(s.seq) },
  { head: "PROCESS", x: 118, right: false, max: 16, of: (s) => `${s.prog}(${s.pid})` },
  { head: "OPERATION", x: 236, right: false, max: 44, of: (s) => s.what },
  { head: "RESULT", fromRight: 86, right: false, max: 14, of: (s) => s.result },
  { head: "us", fromRight: 0, right: true, max: 8, of: (s) => s.took },
];

/** A column's x in CSS px given the list's right anchor. The ONE resolver, so a header and the
 *  cells under it cannot resolve the same entry two ways. */
const colX = (col, right) => (col.fromRight === undefined ? col.x : right - col.fromRight);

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
const CHROME_OPS = 220 + TICK_LAYERS * TICK_OPS_MAX;
const ROWS_CAP = Math.floor((DL_MAX_OPS - CHROME_OPS) / OPS_PER_ROW) - 1;

/**
 * WHERE A SET OF RECORDS FALLS ON THE TRACK, AS CONTIGUOUS RUNS OF PIXEL COLUMNS.
 *
 * **BOUNDED BY THE TRACK AND NEVER BY THE HISTORY**, which is the whole point of it: the caller
 * used to push one `DL_FILL_RECT` per matching record, so a full history asked for `HISTORY_MAX`
 * ops against a batch of `DL_MAX_OPS`, and everything pushed after the ticks was lost. A track is
 * at most a few thousand CSS px wide however long the history gets.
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
function tickRuns(records, keep, wCss, cap = TICK_OPS_MAX) {
  const n = records.length;
  const width = STRACE_METRICS.trackWidthFor(wCss);
  if (!n) return { runs: [], merged: 0 };
  const hit = new Uint8Array(width + 1);
  for (let i = 0; i < n; i += 1) {
    if (!keep(records[i])) continue;
    const col = STRACE_METRICS.xOfStep(i, n, wCss) - PAD;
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
const maxScrollFor = (n, rowsFit) => Math.max(0, (n - rowsFit) * ROW_H);

/** How many characters of MONOSPACE text fit `wCss` CSS px at `sizeCss`. The one wrap arithmetic,
 *  and it is ratio-free because `MONO_ADVANCE_PER_PX` is (see its docstring in `src/abi.mjs`). */
const monoFit = (wCss, sizeCss) =>
  Math.max(8, Math.floor(wCss / (sizeCss * MONO_ADVANCE_PER_PX)));

/**
 * `text` TRUNCATED TO `cols` CHARACTERS, WITH THREE DOTS WHERE IT WAS CUT.
 *
 * **IT EXISTS BECAUSE `DLT_ELLIPSIS` IS DECLARED IN THE ABI AND NOT IMPLEMENTED BY THE RENDERER,
 * AND THAT WAS MEASURED HERE RATHER THAN ASSUMED.** `src/abi.mjs` says of a `DL_TEXT` run that
 * "a5 IS READ ONLY UNDER `DLT_ELLIPSIS`, where it is the run's maximum width in surface px", and
 * `src/wm/surface.mjs`'s draw path is a bare `fillText(got.text, op.a0, op.a1)` — nothing there
 * reads `op.a5` for a text op at all. So a run carrying the flag and a `maxWidth` is bounded by
 * NOTHING, and it overruns its room, its neighbour and the surface edge in silence.
 *
 * **THIS IS NOT THIS PROGRAM'S DEFECT AND IT IS NOT THIS PROGRAM'S TO FIX**: `src/bin/files.mjs`
 * (a filename in a column), `src/bin/editor.mjs` (a line past the viewport) and
 * `src/bin/imgview.mjs` all pass the flag and believe it, so Explorer's columns overflow today.
 * `MILESTONES.md` §M32 and constraint 355 carry it with the address. What this function does is
 * make THIS program correct whether or not that is fixed — and if the renderer learns the flag,
 * this clips to the same width and nothing moves.
 *
 * THREE ASCII DOTS AND NOT `…`: `advanceWidth` prices printable ASCII, so an ellipsis character has
 * no advance and cannot be priced by any caller measuring the result.
 */
const clipTo = (text, cols) => {
  const s = String(text);
  if (cols <= 3) return s.slice(0, Math.max(0, cols));
  return s.length <= cols ? s : `${s.slice(0, cols - 3)}...`;
};

/** How many lesson prose lines the bottom band shows. DERIVED, so `BOTTOM_H` is the only number to
 *  change: FIVE of the band's lines are chrome — the anatomy line, the subject-and-verdict line,
 *  the citations, "try it" and the line counter — and the prose gets the rest. Getting this wrong
 *  does not throw; it draws prose over the "try it" line, which is why it is spelled out.
 *
 *  IT IS DECLARED ABOVE `STRACE_METRICS`, WHICH PUBLISHES IT, and that is constraint 301 and not a
 *  preference: a `const` read by an object literal above its own declaration is a temporal dead
 *  zone, which `node --check` parses happily and which throws at module load. */
const LESSON_LEAD = 14;
const LESSON_CHROME_LINES = 5;
const LESSON_LINES = Math.max(1,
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
function wrap(text, cols) {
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
function parseKeyed(text) {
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
function parseTrace(text) {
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
  let orphanExits = 0;
  let orphansDated = 0;
  let inflight = 0;

  rows.forEach((r, i) => {
    const key = `${r.pid}:${r.nr}`;
    if (r.kind === "enter") {
      open.set(key, { at: i, t: r.t });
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
    tookAt[i] = (r.t - had.t) * 1000;
  });

  return { tookAt, orphanExits, orphansDated, inflight: Math.max(0, inflight) };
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
 * ONE RECORD AS A SENTENCE: `{what, result, took, failed, entering}`.
 *
 * **HUMAN READABLE IS THE WHOLE REQUIREMENT HERE**, and the first version of this window failed it:
 * it drew `SEQ PID NR NAME KIND R0 EXTRA T` as seven numeric columns, which is the record's layout
 * and not a reading of it. A reader should not have to know that `kind: 2` is an exit or that a
 * negative `r0` is an errno.
 *
 * SO: an ENTER says what was asked and names its first argument ONLY where `ARG0_IS` knows what
 * that argument is; an EXIT says what came back, with an errno BY NAME out of the ABI's own table.
 * A figure that was not measured is the unknown mark and never a zero.
 */
export function sentenceFor(r, took) {
  if (r.kind === "enter") {
    const names = ARG0_IS[r.name];
    const what = names ? `calls ${r.name}(${names} ${r.r0})` : `calls ${r.name}`;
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
  return {
    what: `${r.name} returns`,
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
  bottomTopFor: (hCss, bandH = LEARN_BAND_H) => hCss - FOOT_H - bandH,
  /** Where the right-hand pane starts, given the live grid width. */
  paneLeftFor: (wCss) => Math.max(TABLE_W, wCss) - PAD - PANE_W,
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
  trackWidthFor: (wCss) => Math.max(1, Math.max(TABLE_W, wCss) - PAD - PANE_W - PANE_GAP - PAD),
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
  transportBoxFor: (wCss) => {
    const right = STRACE_METRICS.paneLeftFor(wCss) - PANE_GAP;
    return {
      x: right - TRANSPORT_W, y: TITLE_Y - 1, w: TRANSPORT_W, h: TRANSPORT_H,
    };
  },
  inTransport: (xCss, yCss, wCss) => {
    const b = STRACE_METRICS.transportBoxFor(wCss);
    return xCss >= b.x && xCss <= b.x + b.w && yCss >= b.y && yCss <= b.y + b.h;
  },
  xOfStep: (i, n, wCss) => {
    const w = Math.max(1, Math.max(TABLE_W, wCss) - PAD - PANE_W - PANE_GAP - PAD);
    return n <= 1 ? PAD : PAD + Math.round((i / (n - 1)) * w);
  },
  stepAtX: (xCss, n, wCss) => {
    const w = Math.max(1, Math.max(TABLE_W, wCss) - PAD - PANE_W - PANE_GAP - PAD);
    if (n <= 1) return 0;
    return Math.max(0, Math.min(n - 1, Math.round(((xCss - PAD) / w) * (n - 1))));
  },
  COLUMNS, colX, ARG0_IS,
  columnOfX: (xCss, right) => COLUMNS.find((c) => Math.abs(colX(c, right) - xCss) < 0.5) || null,
  monoFit, clipTo, wrap, parseTrace, parseKeyed, pairCalls, stateAt, sentenceFor,
  VERDICTS, HONESTIES,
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
function readLessons(env) {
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

export function run(env) {
  const std = env.std;
  /* THE LONG OPTIONS COME OFF ARGV BEFORE `getopt`, which knows single letters only — a long option
   * reaching it is refused as an unknown `-`. `src/bin/top.mjs` and `src/bin/files.mjs` strip
   * theirs the same way; `src/bin/term.mjs` is where the convention comes from. */
  let naivePairing = false;
  let windowCap = 0;
  let startPaused = false;
  let noCensus = false;
  let learn = false;
  let wantPid = 0;
  const rest = [];
  let endOfOptions = false;
  const argv = (env.argv || []).slice(1).map(String);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!endOfOptions) {
      if (arg === "--") { endOfOptions = true; rest.push(arg); continue; }
      if (arg === "--naive-pairing") { naivePairing = true; continue; }
      if (arg === "--no-census") { noCensus = true; continue; }
      /* `--paused` OPENS WITH THE TAIL STOPPED, which is a reader's flag and not a control: the
       * owner asked for a pause/play button, and a window that has to be caught mid-growth before
       * it can be stopped is a button arriving too late to use. It also makes the paused state
       * assertable from a cold start, so a clause need not race the first capture. */
      if (arg === "--paused") { startPaused = true; continue; }
      /* `--window N` NARROWS THIS READER'S OWN WINDOW TO THE NEWEST N RECORDS OF EACH READING.
       * A DECLARED CONTROL FLAG AND NOT A FEATURE: a process cannot ask `/dev/trace` for a
       * different limit, so this is the only way a reader can be put at a window's EDGE on demand.
       *
       * IT EXISTS BECAUSE WIDENING THE REAL WINDOW MADE THE ORPHAN PROOFS NON-DETERMINISTIC. An
       * orphan exit needs a LOST enter, which needs more records between two captures than the
       * window holds; at 693 a quiet desktop never gets there, so `--negative naive-pairing`
       * reported PROVING NOTHING over a tree the control had correctly altered (352). The clauses
       * had been passing on how busy the desktop happened to be. Now they do not. */
      if (arg === "--window") {
        const n = std.wholeNumber(argv[i + 1]);
        if (n === null || n < 2) {
          return {
            exit: std.complain(env, NAME, null, "--window wants 2 or more", std.EXIT_USAGE),
          };
        }
        windowCap = n;
        i += 1;
        continue;
      }
      /* `--learn` IS A VIEW AND NOT A VERBOSITY. It adds the lesson band and the observer's own
       * figures; without it this window is an inspector and says nothing a reader did not ask
       * about. The default is the TOOL, which is the owner's split. */
      if (arg === "--learn") { learn = true; continue; }
      if (arg === "--pid") {
        const n = std.wholeNumber(argv[i + 1]);
        if (n === null) {
          return { exit: std.complain(env, NAME, null, "--pid wants a number", std.EXIT_USAGE) };
        }
        wantPid = n;
        i += 1;
        continue;
      }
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

  const lessons = readLessons(env);

  const account = {
    program: NAME, win: 0, fd: 0, why: "",
    /* THE SNAPSHOT'S OWN CENSUS. `snapshots` is how many readings have been taken — `r` retakes one
       — and `snapshotCalls` is what the last one COST in syscalls, which is the figure that
       replaces the live version's per-second drip. `stepCalls` is 0 and is published BECAUSE it is
       0: stepping is arithmetic over bytes in hand, and a reader should be able to read that off
       the account rather than take this file's word for it. */
    snapshots: 0, snapshotCalls: 0, stepCalls: 0,
    /* THE HISTORY, AND THE THREE THINGS THAT CAN BE LOST FROM IT. `history` is how many records are
       held, `appended` what the last capture added, `windowRecords` what one reading of
       `/dev/trace` offered, and `trimmed` what this program dropped at `HISTORY_MAX` — which is a
       THIRD loss beside the ring's `dropped` and the reader's `missed`, and is counted for the same
       reason both of those are. `captureCalls` is the running cost of keeping the history whole;
       `stepCalls` stays 0 however long a reader browses. */
    /* `windowRecordsOffered` IS WHAT `/dev/trace` HANDED OVER AND `windowRecords` WHAT THIS READER
       KEPT. The two differ only under `--window`, and both are published because the narrowing is
       a control: a clause about the KERNEL's render limit must read the offered figure, or it is a
       page asserting a bound against a cap the page itself chose. */
    history: 0, appended: 0, windowRecords: 0, windowRecordsOffered: 0,
    trimmed: 0, cursorTrimmed: 0,
    historyOldestSeq: -1, windowOldestSeq: -1,
    captureCalls: 0, scrubs: 0,
    /* THE TRANSPORT, AS FIGURES. `paused` is the state and `pauses` counts the toggles, so a clause
       can assert that a gesture reached the program and not merely that a flag has a value.
       `tickRunsMerged` is how many invisible gaps the track's marks closed to stay inside the op
       budget -- reported rather than silent, because a coarsened mark is still a claim. */
    paused: 0, pauses: 0, tickRunsMerged: 0,
    records: 0, enters: 0, shown: 0, written: 0,
    dropped: 0, missed: 0, mine: 0, minePct: 0, undersized: 0,
    orphanExits: 0, orphansDated: 0, inflight: 0, spanMs: 0,
    /* THE CURSOR. `step` is the record the reader is on and is the ONE piece of state the whole
       window is a function of. It is an INDEX INTO A FROZEN ARRAY and so cannot slide under the
       reader, which is the live version's defect removed by construction rather than guarded.
       `insideAtStep` is `stateAt`'s answer for the step's own process — the owner's sentence as a
       figure a clause can read. */
    step: 0, steps: 0, seqAtStep: 0, insideAtStep: "", pidAtStep: 0, sinceStep: -1,
    /* WHERE THE CURSOR OPENED. Published so that "a later capture does not move it" is a reading
       and not a promise: the history grows behind the reader, so `step === steps - 1` stops being
       true the moment anything is appended — which is the design working, not a defect. */
    openedAtStep: -1,
    /* THE MODE AND THE DRILL-DOWN. `mode` is `steps` or `process`; `pid` is the process a reader
       went INTO, which is the owner's second sentence. */
    /* `intoPid` AND NOT `pid`, AND `enters` AND NOT `calls`, BECAUSE THE KERNEL RESERVES BOTH.
       `src/kernel/kernel.mjs` builds a result row as `{...m.data, pid, calls, replies, errors,
       sinkBytes, sinkSum, sinkWrites}` with its own comment saying "THE KERNEL'S OWN FIELDS GO
       LAST, so a program cannot forge them". So an account field called `pid` comes back as the
       process's OWN pid and one called `calls` as its lifetime syscall count — both plausible
       figures standing where this program's answers should be, which is the worst shape a wrong
       number can have. Measured: `pid` read 3 where this program had set 0. */
    mode: "steps", intoPid: 0, procs: 0, paneCursor: 0,
    /* THE LESSON, and the two axes it carries. */
    subject: "", verdict: "", honesty: "", pinnedSubject: "", subjects: 0,
    lessons: lessons.bySubject.size, lessonCalls: lessons.byNr.size, lessonsBad: lessons.bad,
    lessonsDir: lessons.dir, lessonLines: LESSON_LINES,
    /* THE CORPUS'S OWN ERRNO, PUBLISHED. It was said with `std.say` and nothing else — and a
       program the page spawns has NO fd map, so fd 1 does not exist and that sentence went
       nowhere. An absent corpus then read as `lessons: 0` with no reason attached, which is the
       swallowed-failure shape this project treats as a defect. */
    lessonsErrno: lessons.errno ? -lessons.errno : 0,
    /* THE ANATOMY PANE: the path it read and whether it answered. `anatomyPath` is DERIVED from the
       lesson's `reads:` field, so this program holds no table of structures either. */
    anatomyPath: "", anatomyKind: "", anatomyOk: 0, anatomyErrno: 0, anatomyFields: 0,
    /* THE GEOMETRY, as figures a harness can read. */
    resurfaces: 0, refusedSurface: 0, clientW: 0, clientH: 0, dpr: 1, maxRows: ROWS_WANTED,
    scrollCss: 0, firstRow: 0, lessonScroll: 0,
    wheels: 0, wheelsCoalesced: 0, wheelPages: 0, wheelsOnSteps: 0, wheelsOnLesson: 0,
    clampTop: 0, clampEnd: 0, filterPid: wantPid,
    /* WHICH WORLD THIS RUN IS IN, so a control that forgot its flag cannot read as a pass. */
    naivePairing, noCensus, learn, windowCap, startPaused,
    selfPid: env.pid,
  };

  if (lessons.errno) {
    /* A CORPUS THAT WILL NOT LIST IS SAID ONCE AND IS NOT FATAL. The step list is the half of this
     * program that needs no lesson, and a window that refused to open because the corpus was
     * missing would take the trace view away over the teaching text. */
    std.say(env, `${NAME}: ${lessons.dir}: ${std.errnoName(lessons.errno)}`
      + " — the snapshot works, the lessons are absent\n");
  }

  const made = env.win.create({
    title: "strace", w: TABLE_W + 20, h: DEFAULT_H + 40,
    x: std.WIN_ORIGIN_X, y: std.WIN_ORIGIN_Y,
  });
  if (typeof made === "number") {
    return { exit: 2, ...account, why: `win_create: ${std.errnoName(made)}`, errno: -made };
  }
  account.win = made.win;
  account.fd = made.fd;
  /* THE FIRST SURFACE IS ASKED FOR AT SCALE 1 AND IT HAS TO BE — `src/bin/top.mjs`' reason:
   * `win_surface` takes device px and the only route to the ratio is a `WEV_CLIENT` this window has
   * not had yet, so the opening store is a CSS-px box read as device px. The kernel initialises a
   * client box to -1, so the page's first geometry report raises the event and this is replaced
   * within a frame. */
  const surf = env.win.surface(made.fd, TABLE_W, DEFAULT_H);
  if (surf < 0) {
    env.win.destroy(made.fd);
    return { exit: 3, ...account, why: `win_surface: ${std.errnoName(surf)}`, errno: -surf };
  }

  /* ── THE SNAPSHOT: FROZEN STATE ───────────────────────────────────────────────────────────── */

  /** Every record of the last reading, oldest first. FROZEN between snapshots. */
  let records = [];
  /** `pairCalls`' per-record durations, aligned with `records` by index. */
  let tookAt = [];
  /** The trace header of the last reading, as served. */
  let traceHead = Object.create(null);
  /** pid → `/proc` facts as they were AT SNAPSHOT TIME. */
  let procs = new Map();
  /** The highest `seq` any snapshot has seen, which is what makes `missed` computable. */
  let seenSeq = -1;

  /** THE CURSOR: which record the reader is on. */
  let step = 0;
  /** `steps` or `process`. */
  let mode = "steps";
  /** The process a reader went INTO, or 0. */
  let intoPid = 0;
  let filterPid = wantPid;
  /** Which row of the process pane the mark is on. */
  let paneCursor = 0;
  /**
   * WHETHER THE LIVE TAIL IS RUNNING. The owner's ask: *"a pause/play button for starting and
   * stopping live tail"*.
   *
   * **PAUSING STOPS THE CAPTURE, NOT THE RING**, and the difference is the whole honesty of it. The
   * kernel keeps writing while this is paused, so records go past that this reader will never hold
   * — and that is a GAP IN THIS READER'S HISTORY, counted by the same `seq` arithmetic that counts
   * a gap between two captures. So a pause lights the loss line, deliberately. A transport control
   * that silently cost a reader history would be exactly the defect D7 names.
   *
   * IT DOES NOT FREEZE THE VIEW, because the view is already frozen — stepping costs no syscalls
   * and never did. What it freezes is the HISTORY GROWING UNDER the reader, which is the thing a
   * reader actually wants held still while they read.
   */
  let paused = startPaused;

  let scroll = 0;
  let lessonScroll = 0;
  let pinnedSubject = "";

  /* ── THE LAYOUT, FOLLOWING THE WINDOW ──────────────────────────────────────────────────────── */
  let tableW = TABLE_W;
  let viewH = DEFAULT_H;
  /** Surface px per CSS px — the dpr, because `std.resurface` asks for exactly the client box in
   *  device px. */
  let S = 1;
  let maxRows = ROWS_WANTED;
  /** WHICH BOTTOM BAND IS IN PLAY, decided once by the flag. Every geometry below reads this
   *  rather than a constant, so the plain view's extra rows are not a second layout. */
  const bandH = learn ? LEARN_BAND_H : PLAIN_BAND_H;

  /** CSS px to surface px. THE ONE PLACE THE FACTOR IS APPLIED: a per-constant scaling is how two
   *  of them come to disagree (constraint 264's shape). */
  const px = (v) => Math.round(v * S);

  /** THE ROWS THE STEP LIST SHOWS, as indices into `records`: every record, or one process's under
   *  `--pid` or the drill-down. */
  const visible = () => {
    const want = mode === "process" ? intoPid : filterPid;
    if (!want) return records.map((r, i) => i);
    const out = [];
    records.forEach((r, i) => { if (r.pid === want) out.push(i); });
    return out;
  };

  const clamp = (v) => Math.min(Math.max(0, v), maxScrollFor(visible().length, maxRows));
  /** The bottom band's top edge, in CSS px, for the band this run is drawing. */
  const bandTop = () => STRACE_METRICS.bottomTopFor(viewH, bandH);

  const setScroll = (v) => {
    scroll = v;
    account.scrollCss = scroll;
    account.firstRow = STRACE_METRICS.firstRowAt(scroll);
  };

  const setLessonScroll = (v) => {
    lessonScroll = Math.max(0, v);
    account.lessonScroll = lessonScroll;
  };

  const relayout = (wCss, hCss, dpr) => {
    tableW = Math.max(wCss, TABLE_W);
    viewH = hCss;
    S = dpr;
    maxRows = STRACE_METRICS.maxRows(hCss, bandH);
    account.maxRows = maxRows;
    setScroll(clamp(scroll));
  };

  /** The lesson for the record at the cursor, or the pinned one. DERIVED from the corpus. */
  const lessonAt = () => {
    if (pinnedSubject) return lessons.bySubject.get(pinnedSubject) || null;
    const r = records[step];
    return r ? lessons.byNr.get(r.nr) || null : null;
  };

  /**
   * THE PINNED SUBJECT, OR "" TO FOLLOW THE CURSOR.
   *
   * IT EXISTS BECAUSE AN `absent` LESSON HAS NO SYSCALL, AND THOSE ARE THE HONEST ONES. A lesson is
   * reached from the list by the call it claims, so a subject the system does NOT have — no
   * scheduler, no virtual memory — claims no call and would be unreachable in this window, leaving
   * the view able to show only what web-os happens to implement. That is the brochure failure
   * `docs/LEARNING-MODE.md` §8 spends three of its 35 pages refusing.
   */
  const subjectOrder = [...lessons.bySubject.keys()].sort();

  const stepLesson = (delta) => {
    if (!subjectOrder.length) return false;
    if (!pinnedSubject) {
      pinnedSubject = delta > 0 ? subjectOrder[0] : subjectOrder[subjectOrder.length - 1];
    } else {
      const at = subjectOrder.indexOf(pinnedSubject);
      pinnedSubject = subjectOrder[(at + delta + subjectOrder.length) % subjectOrder.length];
    }
    setLessonScroll(0);
    return true;
  };

  /* ── THE ANATOMY PANE ──────────────────────────────────────────────────────────────────────────
   * The kernel structure the step's call touched, read out of `/proc`. The PATH comes from the
   * lesson's `reads:` field with `<pid>` substituted, so this program holds no map from a syscall
   * to a kernel structure — the corpus does, beside the prose that explains it. */
  let anatomy = { path: "", lines: [], errno: 0 };

  const readAnatomy = () => {
    const r = records[step];
    const lesson = lessonAt();
    const pid = mode === "process" && intoPid ? intoPid : (r ? r.pid : 0);
    if (!lesson || !lesson.reads || !pid) {
      anatomy = { path: "", lines: [], errno: 0 };
      account.anatomyPath = "";
      account.anatomyKind = "";
      account.anatomyOk = 0;
      account.anatomyErrno = 0;
      account.anatomyFields = 0;
      return;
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
        return;
      }
      /* **A `/proc` FILE THAT IS NOT `key:\tvalue` IS SHOWN AS ITS ROWS.** `/proc/mounts` is
       * TAB-SEPARATED WITH NO COLON — `type\tpath\tro|rw\tdev=N` (`src/kernel/procfs.mjs`) — so
       * `parseKeyed` returns an empty head for it, and without this branch the two lessons that
       * point there drew the PATH and nothing else with `anatomyFields: 0` beside
       * `anatomyOk: 1`. */
      const rows = String(text).split("\n").map((l) => l.trim()).filter((l) => l.length);
      anatomy = { path, lines: rows.map((x) => x.replace(/\t+/g, " ")), errno: 0 };
      account.anatomyKind = "file";
      account.anatomyOk = rows.length ? 1 : 0;
      account.anatomyErrno = 0;
      account.anatomyFields = rows.length;
      return;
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
      return;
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
  };

  /** THE ONE WRITER OF THE ACCOUNT'S CURSOR FIELDS, so a figure a driver reads cannot disagree with
   *  what was drawn. */
  const publish = () => {
    const rows = visible();
    const r = records[step] || null;
    const live = stateAt(records, step);
    const inside = r ? live.get(r.pid) : null;
    account.step = step;
    account.steps = rows.length;
    account.seqAtStep = r ? r.seq : 0;
    account.pidAtStep = r ? r.pid : 0;
    account.insideAtStep = inside && inside.inside ? inside.inside : "";
    account.sinceStep = inside && inside.inside ? inside.sinceStep : -1;
    account.mode = mode;
    account.paused = paused ? 1 : 0;
    account.intoPid = intoPid;
    account.procs = live.size;
    account.paneCursor = paneCursor;
    account.filterPid = filterPid;
    const lesson = lessonAt();
    account.subject = lesson ? lesson.subject : "";
    account.verdict = lesson ? lesson.verdict : "";
    account.honesty = lesson ? lesson.honesty : "";
    account.pinnedSubject = pinnedSubject;
    account.subjects = subjectOrder.length;
  };

  /** Scroll the least that puts row `i` of the visible list wholly inside the viewport. */
  const ensureVisible = (i) => {
    const top = i * ROW_H;
    if (top < scroll) setScroll(clamp(top));
    else if (top + ROW_H > scroll + maxRows * ROW_H) {
      setScroll(clamp(top + ROW_H - maxRows * ROW_H));
    }
  };

  /** Move the cursor by `delta` POSITIONS IN THE VISIBLE LIST, which is not the same as by `delta`
   *  records: under a filter the next visible step may be fifty records away, and a reader stepping
   *  through one process's history wants ITS next record and not the system's. */
  /**
   * START OR STOP THE LIVE TAIL. ONE DEFINITION FOR BOTH GESTURES — the key and the button.
   *
   * RESUMING CAPTURES AT ONCE rather than waiting out the rest of the interval, because a reader
   * who presses play expects the window to catch up now. The catch-up cannot recover what went past
   * while it was stopped: `snapshot`'s own `seq` arithmetic sees the gap and `missed` moves, which
   * is what puts the loss on screen. Paying for the pause is the honest behaviour and hiding it
   * would be the dishonest one.
   */
  const toggleTail = () => {
    paused = !paused;
    account.pauses += 1;
    if (!paused) lastCapture = 0;
    publish();
    paint();
  };

  const moveStep = (delta) => {
    const rows = visible();
    if (!rows.length) return false;
    let at = rows.indexOf(step);
    if (at < 0) {
      /* THE CURSOR IS OUTSIDE THE FILTER, so a step moves it to the first visible record rather
       * than refusing: entering a drill-down from a record of another process must land
       * somewhere. */
      at = 0;
      step = rows[0];
    } else {
      const to = Math.max(0, Math.min(rows.length - 1, at + delta));
      if (to === at) return false;
      at = to;
      step = rows[at];
    }
    ensureVisible(at);
    setLessonScroll(0);
    publish();
    readAnatomy();
    return true;
  };

  const setStepTo = (recordIndex) => {
    const rows = visible();
    const at = rows.indexOf(recordIndex);
    if (at < 0 || step === recordIndex) return false;
    step = recordIndex;
    ensureVisible(at);
    setLessonScroll(0);
    publish();
    readAnatomy();
    return true;
  };

  /* ── THE SNAPSHOT ──────────────────────────────────────────────────────────────────────────── */

  /**
   * ONE READING, FROZEN. The trace FIRST and the `/proc` walk second — see the header: the walk is
   * four reads per process and reading it first would make the observer the largest thing in the
   * window it is meant to explain.
   *
   * `spent` IS COUNTED AND NOT ESTIMATED, so `account.snapshotCalls` is a figure rather than a
   * comment's claim. Each `std.readFileText` is an open, at least one read and a close, so THREE is
   * its floor — the number is labelled a floor in the doc rather than dressed as exact.
   */
  const snapshot = ({ first = false } = {}) => {
    let spent = 0;
    const text = std.readFileText(env, TRACE_PATH);
    spent += 3;
    if (typeof text === "number") return text;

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
      const atBefore = visible().indexOf(step);
      const heldRow = atBefore >= 0 ? atBefore - Math.round(scroll / ROW_H) : -1;
      records = records.slice(drop);
      account.trimmed += drop;
      const found = anchorSeq >= 0 ? records.findIndex((r) => r.seq === anchorSeq) : -1;
      if (found >= 0) {
        step = found;
        const atAfter = visible().indexOf(step);
        if (atAfter >= 0 && heldRow >= 0) setScroll(clamp((atAfter - heldRow) * ROW_H));
        else if (atAfter >= 0) ensureVisible(atAfter);
      } else {
        /* THE ONE CASE THAT CANNOT BE PRESERVED: the cursor's own record was trimmed. It is
         * COUNTED and never silently absorbed — a reader whose step moved because the history
         * outran them is owed that fact, and `cursorTrimmed` is what a clause asserts on. */
        account.cursorTrimmed += 1;
        step = 0;
        setScroll(0);
      }
    }
    account.appended = fresh.length;
    account.history = records.length;

    const paired = pairCalls(records, { naive: naivePairing });
    tookAt = paired.tookAt;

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
    account.mine = records.filter((r) => r.pid === env.pid).length;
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
      const rows = visible();
      step = rows.length ? rows[rows.length - 1] : 0;
      account.openedAtStep = step;
      paneCursor = 0;
      setScroll(clamp(maxScrollFor(rows.length, maxRows)));
      setLessonScroll(0);
    } else {
      // The scroll is re-clamped only because the list got LONGER, which cannot move it.
      setScroll(clamp(scroll));
    }
    account.captureCalls += spent;
    publish();
    readAnatomy();
    return 0;
  };

  /** A process's program name as the snapshot has it. */
  const progOf = (pid) => {
    const row = procs.get(pid);
    return row ? row.prog : "?";
  };

  /** The process list the pane draws and `enter` indexes — ONE definition, so the mark and the pid
   *  a drill-down takes cannot come apart. */
  const procList = () => [...stateAt(records, step).values()].sort((a, b) => a.pid - b.pid);

  /* ── THE PAINT ─────────────────────────────────────────────────────────────────────────────── */

  const paint = () => {
    const rows = visible();
    const first = STRACE_METRICS.firstRowAt(scroll);
    const shown = rows.slice(first, first + maxRows + 1);
    const paneLeft = STRACE_METRICS.paneLeftFor(tableW);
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
    const tbox = STRACE_METRICS.transportBoxFor(tableW);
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
    const trackW = STRACE_METRICS.trackWidthFor(tableW);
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
      const lit = tickRuns(records, (r) => r.pid === litPid, tableW);
      tickMerges += lit.merged;
      for (const run of lit.runs) {
        ops.push({
          op: DL_FILL_RECT, a0: px(run.x), a1: px(trackY),
          a2: Math.max(1, px(run.w)), a3: px(trackH), a4: INSIDE_INK,
        });
      }
    }
    const refused = tickRuns(records, (r) => r.kind === "exit" && r.r0 < 0, tableW);
    tickMerges += refused.merged;
    for (const run of refused.runs) {
      ops.push({
        op: DL_FILL_RECT, a0: px(run.x), a1: px(trackY),
        a2: Math.max(1, px(run.w)), a3: px(trackH), a4: FAIL_INK,
      });
    }
    account.tickRunsMerged = tickMerges;
    const thumbX = STRACE_METRICS.xOfStep(step, records.length, tableW);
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

    for (const col of COLUMNS) {
      ops.push(...encodeTextRun(clipTo(col.head, col.max), {
        x: px(colX(col, listRight)), y: px(COLHEAD_Y), size: px(TEXT_PX - 1), rgba: HEAD_INK,
        flags: DLT_BOLD | DLT_MONO | (col.right ? DLT_RIGHT : 0),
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

    shown.forEach((recordIndex, n) => {
      const i = first + n;
      const top = STRACE_METRICS.rowTopAt(i, scroll);
      const r = records[recordIndex];
      const say = sentenceFor(r, tookAt[recordIndex]);
      const cell = {
        step: recordIndex + 1, seq: r.seq, pid: r.pid, prog: progOf(r.pid),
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
      const rowInk = r.pid === env.pid
        ? SELF_INK
        : (say.failed ? FAIL_INK : (say.entering ? INSIDE_INK : INK));
      for (const col of COLUMNS) {
        ops.push(...encodeTextRun(clipTo(col.of(cell), col.max), {
          x: px(colX(col, listRight)), y: px(top + TEXT_DY), size: px(TEXT_PX - 1),
          rgba: col.head === "OPERATION" ? rowInk : (rowInk === INK ? INK_DIM : rowInk),
          flags: DLT_MONO | (col.right ? DLT_RIGHT : 0),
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

    return env.win.draw(made.fd, ops);
  };

  /* ── THE OPENING SNAPSHOT ──────────────────────────────────────────────────────────────────── */
  const opening = snapshot({ first: true });
  if (opening < 0) {
    env.win.destroy(made.fd);
    return {
      exit: 4, ...account, why: `${TRACE_PATH}: ${std.errnoName(opening)}`, errno: -opening,
    };
  }
  paint();
  std.say(env, `${NAME}: win ${made.win}, ${account.records} record(s) in the snapshot, `
    + `${account.mine} mine, ${account.procs} process(es), ${lessons.bySubject.size} lesson(s)\n`);
  std.say(env, `the keys and what a step is: ${std.docPathFor(NAME)}\n`);

  /* ── THE LOOP. IT WAITS; IT DOES NOT POLL A CLOCK ────────────────────────────────────────────
   * There is no refresh timer. The window is a function of a frozen snapshot and a cursor, so
   * nothing redraws unless a key, a wheel or a resize asks — which is what makes `stepCalls` 0. */
  let lastWake = performance.now();
  let lastCapture = performance.now();
  let why = "";

  /* ---- THE COLOUR SCHEME THIS PROCESS DRAWS IN ------------------------------------------------
   *
   * THE PATH IS RESOLVED ONCE AND THE VALUE IS RE-READ. `sessionDir` is a `stat`, so resolving it
   * per signal would charge a syscall for an answer that cannot change inside one process; the FILE
   * is what changes. `src/bin/editor.mjs` carries the full argument for all of this.
   *
   * `prefersDark` IS FALSE AND THAT IS STATED RATHER THAN DEFAULTED: `auto` means "follow the
   * browser" and `matchMedia` does not exist in a process realm, so a process resolves it to light
   * and the page's own chrome resolves it properly.
   */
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

  /* ARMED BEFORE THE FIRST READ, so a switch thrown between the two is not lost: `SIGUSR1` is
   * absent from `FATAL_DEFAULT`, so a process still on `SIG_DFL` DISCARDS it at the next syscall
   * entry and would stay on the old scheme until something else woke it. */
  env.proc.sigaction(SIGUSR1, SIG_HANDLE);
  applyScheme();

  for (;;) {
    if (performance.now() - lastWake > ceiling) {
      why = `idle for ${ceiling} ms`;
      break;
    }
    /* **THE HISTORY IS TOPPED UP ON A TIMER AND THE CURSOR IS NOT TOUCHED.** This is the only
     * thing here that spends syscalls without a reader asking, and it is what makes "scroll
     * through all the steps, including the ones since opening strace" possible at all: the ring
     * renders 256 records and anything nobody collected is gone.
     *
     * IT REPAINTS, because the timeline's extent and the step count changed — and a repaint costs
     * one `win_draw` and no reading, which is why `stepCalls` can stay 0 while this runs. */
    if (!paused && performance.now() - lastCapture >= CAPTURE_MS) {
      lastCapture = performance.now();
      const r = snapshot();
      if (r < 0 && r !== -EINTR) { why = `${TRACE_PATH}: ${std.errnoName(r)}`; break; }
      paint();
    }
    const got = env.tty.poll([{ fd: made.fd, events: POLLIN }], POLL_MS);
    if (typeof got === "number") {
      if (got === -EINTR) {
        // A SIGNAL MEANS THE SETTING MAY HAVE MOVED. `applyScheme` answers whether it
        // DID, so an unrelated signal costs a file read and not a repaint.
        if (applyScheme()) paint();
        continue;
      }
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
    const client = std.lastClientEvent(evs);
    for (const ev of evs) {
      lastWake = performance.now();
      if (ev.type === WEV_KEY) {
        // A KEYSYM FIRST, because a keysym and a key's bytes are disjoint and exhaustive
        // (`keysymOf` in src/abi.mjs), so the byte reader below never sees an arrow.
        const sym = keysymOf(ev);
        if (sym) {
          const rows = visible();
          if (sym === WKEY_RIGHT) { if (moveStep(1)) paint(); }
          else if (sym === WKEY_LEFT) { if (moveStep(-1)) paint(); }
          else if (sym === WKEY_PAGE_DOWN) { if (moveStep(maxRows)) paint(); }
          else if (sym === WKEY_PAGE_UP) { if (moveStep(-maxRows)) paint(); }
          else if (sym === WKEY_HOME) { if (rows.length && setStepTo(rows[0])) paint(); }
          else if (sym === WKEY_END) {
            if (rows.length && setStepTo(rows[rows.length - 1])) paint();
          } else if (sym === WKEY_DOWN || sym === WKEY_UP) {
            /* UP AND DOWN MOVE THE **PROCESS** MARK, NOT THE STEP, and that is the drill-down's
             * whole affordance: left/right walk TIME and up/down walk the processes alive at this
             * moment in it. In PROCESS mode there is one process, so they step instead. */
            if (mode === "process") {
              if (moveStep(sym === WKEY_DOWN ? 1 : -1)) paint();
            } else {
              const n = procList().length;
              const to = Math.max(0, Math.min(n - 1, paneCursor + (sym === WKEY_DOWN ? 1 : -1)));
              if (to !== paneCursor) { paneCursor = to; publish(); paint(); }
            }
          }
          continue;
        }
        const text = new TextDecoder().decode(keyBytesOf(ev));
        if (text === "q") { why = "the reader asked to quit"; break; }
        if (text === " ") { toggleTail(); continue; }
        if (text === "r") {
          /* A NEW SNAPSHOT, WHICH IS THE ONLY THING IN THIS WINDOW THAT COSTS SYSCALLS. `missed`
           * will move if more than a window went by since the last one, which is the honest record
           * of a reader's own gap in history. */
          const r = snapshot();
          if (r < 0 && r !== -EINTR) { why = `${TRACE_PATH}: ${std.errnoName(r)}`; break; }
          paint();
        } else if (text === "\r" || text === "\n") {
          /* GO INTO THE MARKED PROCESS — the owner's second sentence. `procList` is what the pane
           * drew, so the mark and the pid cannot come apart. */
          if (mode === "steps") {
            const pick = procList()[paneCursor];
            if (pick) {
              mode = "process";
              intoPid = pick.pid;
              const rows = visible();
              if (rows.length && !rows.includes(step)) step = rows[rows.length - 1];
              setScroll(clamp(maxScrollFor(rows.length, maxRows)));
              publish();
              readAnatomy();
              paint();
            }
          }
        } else if (text === "\u001b" || text === "b") {
          if (mode === "process") {
            mode = "steps";
            intoPid = 0;
            setScroll(clamp(scroll));
            publish();
            readAnatomy();
            paint();
          }
        } else if (text === "]" || text === "[") {
          if (stepLesson(text === "]" ? 1 : -1)) { publish(); readAnatomy(); paint(); }
        } else if (text === "\\") {
          if (pinnedSubject) {
            pinnedSubject = "";
            setLessonScroll(0);
            publish();
            readAnatomy();
            paint();
          }
        }
      } else if (ev.type === WEV_WHEEL) {
        /* THE WHEEL, AND **THE AIM DECIDES WHICH PANE IT SCROLLS**. `src/bin/top.mjs` discards the
         * aim point and says why — it has exactly one scrollable region — and its note names this
         * case: "It rides the record for the program that has two". The deltas are SURFACE px for a
         * surfaced window, so `/ S` is the same border `px` guards in the other direction; a
         * `WWHEEL_PAGE` delta is in PAGES and must NOT be divided. A COALESCED record is a SUM and
         * is added whole, or a fast gesture loses everything but its last notch. */
        const w = wheelAt(ev);
        const paged = (ev.mods & WWHEEL_PAGE) !== 0;
        account.wheels += 1;
        if (ev.mods & WWHEEL_COALESCED) account.wheelsCoalesced += 1;
        if (paged) account.wheelPages += 1;
        const aimY = w.y / S;
        if (aimY >= bandTop()) {
          account.wheelsOnLesson += 1;
          const by = paged ? w.dy * LESSON_LINES : w.dy / S / LESSON_LEAD;
          if (!by) continue;
          const lesson = lessonAt();
          if (!lesson) continue;
          const body = wrap(lesson.body, monoFit(tableW - PAD * 2, TEXT_PX - 1));
          const most = Math.max(0, body.length - LESSON_LINES);
          const next = Math.min(Math.max(0, lessonScroll + by), most);
          if (next === lessonScroll) continue;
          setLessonScroll(next);
          paint();
          continue;
        }
        account.wheelsOnSteps += 1;
        const by = paged ? w.dy * maxRows * ROW_H : w.dy / S;
        if (!by) continue;
        const want = scroll + by;
        const next = clamp(want);
        if (next !== want) {
          if (want < 0) account.clampTop += 1;
          else account.clampEnd += 1;
        }
        if (next === scroll) continue;
        setScroll(next);
        paint();
      } else if (ev.type === WEV_POINTER) {
        /* THE POINTER LEFT, AND IT IS THE ONE RECORD WITH NO POSITION (constraint 304). This window
         * lights no row on hover, so there is nothing to clear — the branch exists to keep the
         * leave OUT of the press test below, whose `mods` shape it does not match. */
        if (ev.mods & WPTR_LEAVE) continue;
        /* A DOWN **OR** A HELD BUTTON. The original test took only the DOWN record, which makes a
         * press work and a drag do nothing — and a timeline you cannot drag is a jump bar. */
        if (!(ev.mods & WPTR_DOWN) && !(ev.c | 0)) continue;
        /* CSS PIXELS, AND `rowAt` HAS NO OTHER UNIT. A `WEV_POINTER` carries SURFACE px
         * (constraint 223) and this program's rows are CSS px, so an undivided y picks the wrong
         * row by a margin that grows down the list. `std.cssPointAt` is the one converter and it
         * restores the sign too, which an inlined divide would not. */
        const at = std.cssPointAt(ev, S);
        const paneLeft = STRACE_METRICS.paneLeftFor(tableW);
        /* **THE PAUSE/PLAY BUTTON, AND IT TAKES THE DOWN ONLY.** Every other target in this window
         * accepts a held button so a drag keeps working; a transport control must not, or one drag
         * across it toggles the tail on every motion sample the queue delivers. `inTransport` is
         * the hit test `transportBoxFor` declares, so this cannot drift from what was drawn. */
        if ((ev.mods & WPTR_DOWN) && STRACE_METRICS.inTransport(at.x, at.y, tableW)) {
          toggleTail();
          continue;
        }
        /* **A SCRUB IS A PRESS OR A DRAG ON THE TIMELINE BAND.** The drag half is what makes it a
         * scrub rather than a jump, and it needs no new event: `ev.c` carries `event.buttons`
         * (`pointerAt` in src/abi.mjs), so a MOVE with a button still held is a drag and arrives
         * here already — the same field `src/bin/top.mjs` uses to tell a hover from a drag. */
        if (at.y >= CENSUS_H && at.y < STEPS_TOP - COLHEAD_H
            && at.x >= PAD - 4 && at.x <= PAD + STRACE_METRICS.trackWidthFor(tableW) + 4) {
          const to = STRACE_METRICS.stepAtX(at.x, records.length, tableW);
          account.scrubs += 1;
          if (setStepTo(to)) paint();
          continue;
        }
        if (mode === "steps" && at.x >= paneLeft - PANE_GAP
            && at.y < bandTop()) {
          /* A PRESS IN THE PROCESS PANE MOVES THE MARK, which is the pointer's half of up/down. The
           * arithmetic is the pane's own line stepping — the first process row sits one line below
           * the heading plus its 2 px gap — so a press lands on the line it looks like it lands
           * on. */
          const firstLineY = CENSUS_H + 6 + LESSON_LEAD + 2;
          const n = Math.floor((at.y - firstLineY) / LESSON_LEAD);
          if (n >= 0 && n < procList().length && n !== paneCursor) {
            paneCursor = n;
            publish();
            paint();
          }
          continue;
        }
        if (at.y < STEPS_TOP || at.y >= STEPS_TOP + maxRows * ROW_H) continue;
        const rows = visible();
        const hit = STRACE_METRICS.rowAt(at.y, scroll);
        if (hit < 0 || hit >= rows.length) continue;
        if (setStepTo(rows[hit])) paint();
      } else if (ev.type === WEV_CLIENT) {
        if (ev !== client) continue;
        const got2 = std.resurface(env, made.fd, ev);
        if (!got2.ok) {
          /* A REFUSED SURFACE DOES NOT CLOSE THE WINDOW — `src/bin/top.mjs`' reason: `-ENOMEM` is
           * the surface budget and `-EINVAL` the ceiling, and both leave the PREVIOUS surface in
           * place, so the existing layout and `S` are still right for the canvas that is still
           * there. Said once and then counted: during a drag the page reports per frame. */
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
        // DISCARDED. `WEV_RESIZE` carries CELLS and this program renders no cell grid; `WEV_CLIENT`
        // is the signal that the frame moved, in the unit a surface is measured in.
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
