// `xray`: the system, seen through — the syscall stream, the structure each call touched, and the
// principle it is an instance of, against the RUNNING kernel.
//
// WHAT THIS IS FOR. `docs/LEARNING-MODE.md` §1 argues that every interactive OS tutorial animates a
// fiction, and that this project's views can read actual state instead. It then specifies 35 web
// PAGES. This program is that argument taken one step further, and the step matters: **a page that
// reads kernel state proves nothing about the boundary, because a page is not a process.** It sits
// in the window agent beside the kernel's own Worker and can be handed any structure the host
// chooses. A PROCESS cannot. So the teaching layer is a program in `/usr/bin` with no privilege at
// all — `/dev/trace` and `/proc` through `open`/`read`/`close`, the same files `cat` reads — and
// `docs/LEARNING-MODE.md` §1's second consequence becomes a measurement rather than a claim:
//
//     "The views prove the boundary. Every view is an ordinary userland process using the same
//      syscalls as any app. If the debugger needs a privilege it cannot express as a normal
//      syscall, the boundary is fiction."
//
// If this program ever needs a capability `true.mjs`'s contract does not give it, that is the
// finding, and it is a finding about the kernel rather than about this file.
//
// WHY IT IS NOT `taskmgr`. `src/bin/taskmgr.mjs` answers "which process is busy now" — a table of
// rates over the process table. This answers "what just happened, to what, and why is it shaped
// like that" — a stream of CALLS, the structure under the selected one, and the lesson. Neither
// subsumes the other and the division is the same one `top` and `strace` have.
//
// ── THE FOUR THINGS THE MEASUREMENT CHANGED, before a line of this was written ──────────────────
//
// `bench/m32-xray/probe.mjs` ran first, against the real `TraceRing` and the real `renderTrace`.
// Every one of these is a way a trace viewer draws a clean picture of a wrong reading:
//
//   1. THE VIEW IS A WINDOW OF 128 CALLS, NOT A LOG. `/dev/trace` renders the newest
//      `TRACE_RENDER_LIMIT` = 256 records and the ring holds 524,288, so one read shows 0.049% of
//      the ring — and two records per syscall makes that 128 COMPLETE calls. A viewer that called
//      itself a trace would be claiming the other 99.95%. `CENSUS` says so on screen, always.
//      **128 IS NOT A BOUND ON ROWS**: the window's edge splits pairs, so an exit whose enter was
//      overwritten and an enter whose exit has not happened are each one row from one record, and a
//      window of N records carries between N/2 and N rows. Measured on a real desktop: 256 records,
//      130 rows, 3 enters lost and 3 in flight.
//      **And the limit is not where it has to be**: 740 worst-case rows fit `MAX_INLINE`, so 256 is
//      34.6% of what one reply can carry. Raising it is a real 2.9x and it is NOT taken here — it is
//      a shared constant two of M3's proofs read, and spending it inside a milestone whose own
//      proofs are new would let an M3 regression arrive attributed to M32. `MILESTONES.md` §M32
//      carries the number as owed work.
//   2. THE RENDERED ROW OMITS `callid`, SO THE JOIN IS BY `(pid, nr)`. The 32-byte record HAS
//      `TR_CALLID` and `renderTrace` does not print it, so a reader of the text cannot tell two
//      concurrent calls of the same pid and syscall apart. `pairCalls` joins an exit to the most
//      recent OPEN enter of its `(pid, nr)`, which is correct for every call this kernel can
//      actually overlap — a process issues one syscall at a time (it is parked in the one it is in)
//      — and the limit is DECLARED rather than hidden, because a second kernel-side issuer would
//      break it silently.
//   3. AN ORPHAN EXIT GETS NO DURATION, AND THE NAIVE READING INVENTS **ZERO**. The window's oldest
//      rows can be exits whose enters were overwritten. Dating them from the window's own start
//      stamp gives `0.0 us` — measured — which reads as a call that returned instantly, where a
//      withheld figure reads as a call the window cannot account for. `--naive-pairing` is that
//      world as a flag.
//   4. TWO DIFFERENT LOSSES, AND `dropped` SEES ONLY ONE. The ring's `dropped` counts records the
//      RING overwrote. A reader that sampled slower than its window is wide loses records the ring
//      never dropped, so `dropped` stays 0 while the reader's own picture has a hole. `seq` closes
//      it: it is monotonic and survives the wrap, so `missed` is this program's own figure and sits
//      beside the kernel's. Reporting one and not the other is a trace view that lies by omission.
//
// ── THE OBSERVER IS IN ITS OWN WINDOW, AND THAT IS THE DEEPEST LESSON AVAILABLE HERE ───────────
//
// Reading the trace costs syscalls, and those syscalls land in the ring being read. `strace` shows
// itself; `htop` is in its own table (`src/bin/taskmgr.mjs` §THIS PROGRAM IS IN ITS OWN TABLE).
// What a viewer owes a reader is the SPLIT, so the census publishes `mine` as a count and a
// percentage of the window. Steady state is six calls per refresh — three for `/dev/trace`, three
// for the anatomy pane's `/proc` read — which is 4.7% of a 128-call window.
//
// `f` HIDES THEM AND DOES NOT RECOVER THEM, which is the point rather than a shortcoming: a filter
// runs in this program, after the ring has already been written, so the records the observation
// cost are gone from the window whether or not they are drawn. A reader who presses `f` and sees the
// window stay the same size has learnt what instrumentation costs.
//
// ── THE TWO HONESTY AXES, AND THEY ARE THE MOCKUP'S OWN ────────────────────────────────────────
//
// `mockups/learning-mode.html` and `docs/LEARNING-MODE.md` §7 specify a page template, and this
// program RENDERS THAT TEMPLATE INSIDE THE OS rather than inventing a layout. Its six sections map
// onto a lesson file's fields one for one:
//
//   1 The principle       the file's body
//   2 Verdict             `verdict:` AND `honesty:` — two different claims, see below
//   3 Drill-down          the live stream and the anatomy pane, against the running kernel
//   4 Try it              `try:`, a real command for the terminal already on the desktop
//   5 On real hardware    the body's `on real hardware:` section
//   6 The check           `check:`, the assertion that fails if the lesson stops being true
//
// **THE TWO AXES ARE NOT ONE AND COLLAPSING THEM IS THE DEFECT.** `verdict:` is a claim about THE
// SYSTEM — does web-os have this mechanism: `live`, `partial`, `inverted`, `absent`
// (§7 line 2; §8 counts 22/8/2/3). `honesty:` is a claim about THE VIEW — is it reading or
// modelling: `instrumented`, `emulated`, `simulated` (§2). A page can be an honest INSTRUMENTED
// reading of a mechanism that is ABSENT, and that page is an essay about what is missing and what
// it costs — which is the mockup's second page type and the most valuable thing here, because a
// teaching tool that only shows what it has is a brochure.
//
// Both are DRAWN, from the file's own fields, so a view cannot quietly present a model as a reading
// or a gap as a feature.
//
// ── THE LESSONS ARE FILES, AND THE SYSCALL MAP IS DERIVED FROM THEM ────────────────────────────
//
// `/usr/lessons/<subject>.txt` (`std.LESSON_DIR`), one file per subject, each carrying a `calls:`
// field naming the
// syscalls it covers. The syscall-to-subject map is BUILT FROM THAT FIELD at startup and is written
// down nowhere in this file — so adding a lesson is a file in the base and a row in
// `src/kernel/providerfs.mjs`, and a subject cannot come to disagree with the calls it claims.
// It is the same rule freedesktop applies to a menu: "Information about each application (menu item)
// is stored in a desktop entry" — the listing is built from files on disk, not from a table in a
// program (<http://specifications.freedesktop.org/menu/latest/>).
//
// THE FORMAT IS `/proc/<pid>/status`'s, deliberately, and is not a new one: `key:\tvalue` lines, a
// blank line, then prose. `src/kernel/procfs.mjs` chose that shape so "grep needs no parser", and a
// lesson is read by the same four lines `src/bin/taskmgr.mjs`' `parseStatus` is. `CLAUDE.md`
// §Known second copies carries the resulting 6-line copy.
//
// USAGE
//
//   xray [-c MS]            MS is how long an idle window stays open
//   xray --pid N            open with the stream filtered to pid N
//   xray --naive-pairing    A NEGATIVE CONTROL AND NOTHING ELSE: an orphan exit is dated from the
//                           window's start stamp instead of being withheld, which draws it as a
//                           0.0 us call. Measured as the naive reading's real output in
//                           `bench/m32-xray/probe.mjs`.
//   xray --no-census        A NEGATIVE CONTROL AND NOTHING ELSE: the census omits `dropped` and
//                           `missed`, which is D7's own control — "a trace view that silently drops
//                           records shows a clean picture of a broken system"
//                           (`MILESTONES.md` §D7).
//
// KEYS are in `/usr/doc/xray.txt` (`std.docPathFor`), for the reason `taskmgr`'s are: a legend that
// can only be written in the space left over is a legend that will be wrong.
//
// The contract this program is written against is in src/bin/true.mjs.

import {
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EINTR, EHOSTGONE,
  WEV_KEY, WEV_CLOSE, WEV_DESTROYED, WEV_RESIZE, WEV_FOCUS, WEV_POINTER, WEV_CLIENT, WEV_WHEEL,
  WPTR_DOWN, WPTR_LEAVE, WWHEEL_PAGE, WWHEEL_COALESCED,
  WKEY_UP, WKEY_DOWN, WKEY_PAGE_UP, WKEY_PAGE_DOWN, keyBytesOf, keysymOf, wheelAt,
  DL_CLEAR, DL_FILL_RECT, DL_STROKE_RECT, DL_CLIP, DLC_RESET,
  DLT_BOLD, DLT_MONO, DLT_RIGHT, DLT_ELLIPSIS, encodeTextRun,
  DL_MAX_OPS, textOpCount, MONO_ADVANCE_PER_PX, SYS_NAME, errName,
} from "/src/abi.mjs";

const NAME = "xray";

const POLL_MS = 100;
const CEILING_MS = 600000;

/** How often the trace is re-read and the window redrawn. A faster refresh would mostly measure
 *  this program's own syscalls — `taskmgr`'s reason for the same figure, and here it is sharper,
 *  because this program's refresh lands in the very window it is reading. */
const REFRESH_MS = 1000;

/** WHERE THE TRACE IS. `src/kernel/devfs.mjs`' own row, and this program holds no other route to
 *  it. The LESSON directory is `std.LESSON_DIR` and is not spelled here: it is a userland
 *  convention with two readers (this program and `openerForPath`'s double-click route), so its one
 *  definition is `src/libos/std.mjs` beside `DOC_DIR`. */
const TRACE_PATH = "/dev/trace";

/* ── THE LAYOUT, IN CSS PIXELS ──────────────────────────────────────────────────────────────────
 * Every number in this block is CSS px and `px` below is the one place they become surface px —
 * `src/bin/taskmgr.mjs`' rule, for its reason: a table is READ, so its metrics belong in the
 * reader's unit, and the same integer handed to `win_surface` is half the size on the reference
 * display. */

/** The census band: the title line and the window's own accounting under it. */
const CENSUS_H = 38;
/** The stream's column header. */
const COLHEAD_H = 18;
/** Where the stream's rows start. */
const STREAM_TOP = CENSUS_H + COLHEAD_H;
const ROW_H = 16;
/** The bottom band: one anatomy line, then the lesson. A FIXED height rather than a fraction,
 *  because prose wrapped to a width that changes with every resize re-wraps under the reader.
 *
 *  IT IS SIZED FROM `LESSON_LINES`' DERIVATION AND NOT THE OTHER WAY ROUND: four of the band's
 *  lines are chrome — the anatomy, the subject-and-verdict, "try it" and the line counter — so the
 *  prose gets what is left, and 190 is the smallest height that leaves it nine lines. */
const BOTTOM_H = 190;
/** The key-line strip at the very bottom. */
const FOOT_H = 16;
const PAD = 8;
const TEXT_PX = 12;
const TEXT_DY = 3;

/** The column grid's designed width and the FLOOR it is laid out at, for `taskmgr`'s reason: the
 *  glyphs do not shrink with the box, so a narrower client area CLIPS the right of the stream
 *  rather than squeezing its figures over each other. */
const TABLE_W = 640;
/** How many stream rows the DEFAULT window is sized to fit. */
const ROWS_WANTED = 18;
const DEFAULT_H = STREAM_TOP + ROWS_WANTED * ROW_H + BOTTOM_H + FOOT_H;

const PAPER = 0x0e1217ff;
const INK = 0xe8edf4ff;
const INK_DIM = 0x9aa5b4ff;
const HEAD_INK = 0xbcc8d6ff;
const RULE = 0x29313cff;
const SELECT_FILL = 0x2d4a6bff;
const OUTLINE = 0x9fc6f0ff;
/** The lesson band's paper, a shade off `PAPER` so the split reads as two regions without a
 *  second rule. */
const LESSON_PAPER = 0x141a21ff;
/** A FAILED CALL'S INK. A negative `r0` is an errno and is the one thing in the stream a reader
 *  scans for, so it gets the one warm colour — `src/bin/taskmgr.mjs`' zombie ink, for the same
 *  reason: the colour is the only way a table says that at a glance. */
const FAIL_INK = 0xe8946cff;
/** THE OBSERVER'S OWN CALLS, dimmer than everything else. They are honest rows and not noise, so
 *  they are drawn rather than hidden by default — but a reader scanning for what the SYSTEM did
 *  should not have to subtract this program by eye. */
const SELF_INK = 0x6b7684ff;
/** A call still in flight: no exit, so no duration and no result. */
const INFLIGHT_INK = 0xc8b06cff;

/**
 * THE FOUR VERDICTS AND THEIR MARKS, which are `docs/LEARNING-MODE.md` §7's own — `● live
 * ◐ partial ◑ inverted ○ absent`. A claim about THE SYSTEM.
 *
 * THE GLYPHS ARE NOT DRAWN AND THE WORD IS. `advanceWidth` prices printable ASCII only
 * (`ADV_CP_MIN..ADV_CP_MAX`), so `●` has no advance and a run containing one cannot be laid out —
 * the same reason `UNKNOWN_CELL`'s fit is argued rather than summed in `src/bin/taskmgr.mjs`. The
 * marks are kept here because they are the document's vocabulary and a reader of this file should
 * find them; `ink` is what the window actually distinguishes them by.
 *
 * `inverted` IS THE ONE THAT NEEDS SAYING: the mechanism exists here but runs the other way round
 * from a native system — not missing, not faithful, reversed. It gets its own ink because a reader
 * who read it as `live` would carry the wrong lesson away.
 */
const VERDICTS = Object.freeze({
  live: { mark: "●", ink: 0x8fd49bff },
  partial: { mark: "◐", ink: 0xe3cc74ff },
  inverted: { mark: "◑", ink: 0xd99adeff },
  absent: { mark: "○", ink: 0x8f9aa8ff },
});

/** THE THREE HONESTY CATEGORIES, `docs/LEARNING-MODE.md` §2's own. A claim about THE VIEW. An
 *  array because the order is the document's and a lesson's value is matched against it, not
 *  looked up. */
const HONESTIES = Object.freeze(["instrumented", "emulated", "simulated"]);

/** "NOTHING IS SELECTED", and it is -1 because **0 IS A REAL RECORD NUMBER** — `TR_SEQ` counts from
 *  zero (`src/kernel/trace.mjs`), so a boot's first record is `seq: 0` and sits in the window for
 *  the first 256 records. `src/bin/taskmgr.mjs` can use 0 for the same job because no process has
 *  pid 0; a trace record numbered 0 does exist. */
const NO_SELECTION = -1;

/** THE MARK FOR A FIGURE THAT IS NOT MEASURED, and it is `src/bin/files.mjs`' and
 *  `src/bin/taskmgr.mjs`' mark for the same question — a cell whose figure was never taken. An
 *  empty cell reads as a broken column and a `0` reads as a measurement. `CLAUDE.md` §Known second
 *  copies carries the third copy and what blocks the move. */
const UNKNOWN_CELL = "—";

/* ── THE STREAM'S COLUMNS, AS DATA ──────────────────────────────────────────────────────────────
 * A column is a header, an ANCHOR, an alignment and a function of a call — `taskmgr`'s shape, so
 * the header cannot drift from the cell under it. `x` is a distance from the left edge and
 * `fromRight` from the right; a column declares exactly one and `colX` resolves it.
 *
 * `CALL` ABSORBS THE SLACK. `SEQ`, `PID` and `PROG` are left-anchored and the three figure columns
 * right-anchored, so a wider window grows the gap after the syscall name — where a long `ARG` goes
 * — and every figure keeps the glyph room it was priced for. */
const COLUMNS = [
  { head: "SEQ", x: 58, right: true, max: 10, of: (c) => String(c.seq) },
  { head: "PID", x: 88, right: true, max: 4, of: (c) => String(c.pid) },
  { head: "PROG", x: 96, right: false, max: 12, of: (c) => c.prog },
  { head: "CALL", x: 184, right: false, max: 22, of: (c) => c.name },
  {
    head: "ARG", fromRight: 196, right: true, max: 11,
    of: (c) => (c.a0 === null ? UNKNOWN_CELL : String(c.a0)),
  },
  { head: "RESULT", fromRight: 188, right: false, max: 20, of: (c) => resultCell(c) },
  {
    head: "us", fromRight: 0, right: true, max: 8,
    of: (c) => (c.us === null ? UNKNOWN_CELL : c.us.toFixed(1)),
  },
];

/** A column's x in CSS px given the table's right anchor. The ONE resolver, so a header and the
 *  cells under it cannot resolve the same entry two ways. */
const colX = (col, right) => (col.fromRight === undefined ? col.x : right - col.fromRight);

/**
 * WHAT A CALL RETURNED, AND AN ERRNO BY NAME. A negative `r0` is `-errno` and `errName` is the
 * ABI's own table, so a refusal reads `EROFS` and not `-69`.
 *
 * THE THREE STATES ARE THREE CELLS AND NOT ONE. `done` has a result; `inflight` has none YET and
 * says `…`; `orphan` has one but no entry, and says so — see §4 of the header. A single "no result"
 * cell for all three is the collapse the measurement was taken to prevent.
 */
function resultCell(c) {
  if (c.state === "inflight") return "... in flight";
  if (c.state === "orphan") return `${fmtResult(c.r0)} (enter lost)`;
  return fmtResult(c.r0);
}

function fmtResult(r0) {
  if (r0 === null) return UNKNOWN_CELL;
  return r0 < 0 ? errName(-r0) : String(r0);
}

/* HOW MANY ROWS ONE DRAW CAN CARRY, derived rather than chosen — `taskmgr`'s derivation, for its
   reason: `winDraw` splits a batch at `DL_MAX_OPS` and the kernel refuses a batch whose `DL_TEXT`
   header is parted from its data (constraint 293), so a list over the limit does not scroll, it
   goes BLANK. The worst case per row is one text run per cell plus the selection fill and the
   cursor outline. `CHROME_OPS` covers the clear, the two census lines, the seven column headers,
   two rules, the clip and its reset, the two band papers, the anatomy line, the lesson's own
   `LESSON_LINES` runs and the key line, with slack. */
const OPS_PER_ROW = COLUMNS.length * textOpCount(24) + 2;
const CHROME_OPS = 140;
const ROWS_CAP = Math.floor((DL_MAX_OPS - CHROME_OPS) / OPS_PER_ROW) - 1;

/** How many stream rows a client box of `hCss` CSS px fits. The inverse of `DEFAULT_H`. */
const maxRowsFor = (hCss) => Math.max(1, Math.min(ROWS_CAP,
  Math.floor((hCss - STREAM_TOP - BOTTOM_H - FOOT_H) / ROW_H)));

/** The furthest the stream may scroll, in CSS px: the rows that do not fit and not one px more. */
const maxScrollFor = (n, rowsFit) => Math.max(0, (n - rowsFit) * ROW_H);

/** How many lesson lines the bottom band can show. DERIVED, so `BOTTOM_H` is the only number to
 *  change: FIVE of the band's lines are chrome — the anatomy line, the subject-and-verdict line,
 *  the citations line, "try it" and the line counter — and the prose gets the rest. It was FOUR
 *  until the citations stopped sharing a baseline with the verdict (see the overlap `paint` records). Getting this wrong does not throw;
 *  it draws prose over the "try it" line, which is why the subtrahend is spelled out.
 *
 *  IT IS DECLARED **ABOVE** `XRAY_METRICS`, WHICH PUBLISHES IT, and that is constraint 301 and not
 *  a preference: a `const` read by an object literal above its own declaration is a temporal dead
 *  zone, which `node --check` parses happily and which throws at module load — the defect
 *  `www/m17.html` shipped with, where the bare URL threw in both engines while the suite was green. */
const LESSON_LEAD = 14;
const LESSON_CHROME_LINES = 5;
const LESSON_LINES = Math.max(1,
  Math.floor((BOTTOM_H - LESSON_CHROME_LINES * LESSON_LEAD - 6) / LESSON_LEAD));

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
 * `MILESTONES.md` §M32 §What this change found carries it with the address. What this function
 * does is make THIS program correct whether or not that is fixed — and if the renderer learns the
 * flag, this clips to the same width and nothing moves.
 *
 * THREE ASCII DOTS AND NOT `…`: `advanceWidth` prices `ADV_CP_MIN..ADV_CP_MAX` — printable ASCII —
 * so an ellipsis character has no advance and cannot be priced by any caller measuring the result.
 */
const clipTo = (text, cols) => {
  const s = String(text);
  if (cols <= 3) return s.slice(0, Math.max(0, cols));
  return s.length <= cols ? s : `${s.slice(0, cols - 3)}...`;
};

/**
 * GREEDY WORD WRAP to `cols` characters. A word longer than the line is broken rather than allowed
 * to overrun, because the renderer does not wrap and a run drawn past the edge is a line a reader
 * cannot see. Returns an array of lines.
 *
 * **A PARAGRAPH IS SEPARATED BY A BLANK LINE AND NOT BY EVERY NEWLINE, AND THE DIFFERENCE WAS
 * MEASURED ON THE SHIPPED CORPUS.** The lesson files are hard-wrapped at 93-100 columns, as every
 * authored file in this repository is, and the pane's own width is 94 — so splitting on `\\n`
 * re-wrapped each physical line into a full line plus a 5-to-7 character remnant. Measured on
 * `windows-are-files.txt`: 43 lines of 91, 7, 91, 7, 91, 7, 50, 0, 89, 7, 94, 5 … so an 8-line
 * viewport showed about four lines of prose and four orphans. Joining a paragraph's physical lines
 * before wrapping is what makes the file's own line breaks invisible to the reader, which is what a
 * reader expects of prose.
 */
function wrap(text, cols) {
  const out = [];
  /* SPLIT ON BLANK LINES. `\\n\\s*\\n` and not `\\n\\n`, because a "blank" line in an authored file
   * may carry trailing spaces, and one that did would otherwise glue two paragraphs together. */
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
      if (!line.length) {
        line = word;
      } else if (line.length + 1 + word.length <= cols) {
        line += ` ${word}`;
      } else {
        out.push(line);
        line = word;
      }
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
 * over `src/bin/taskmgr.mjs`' `parseStatus`: a `/proc` file is all header and a lesson file is a
 * header and then prose. A `/proc` read through this gets an empty body and is unaffected.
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
 * ENTER/EXIT RECORDS INTO CALLS — the whole of §2, §3 and §5 of the header, in one walk.
 *
 * OLDEST FIRST. An ENTER opens a call in `inflight`; an EXIT closes the most recent OPEN call of
 * its `(pid, nr)`. An EXIT with no open enter is an ORPHAN: its enter was overwritten before this
 * window began, so it has a result and NO duration.
 *
 * THE JOIN IS `(pid, nr)` AND NOT `callid`, BECAUSE THE RENDERED ROW HAS NO `callid` — the 32-byte
 * record carries `TR_CALLID` and `renderTrace` does not print it. It is correct for every overlap
 * this kernel can produce (a process is parked in the one call it has issued) and it is the one
 * assumption here that a change elsewhere could break silently, which is why it is written down.
 *
 * A CALL STILL IN FLIGHT IS ITS PID'S LAST RECORD, which is how it is told from a call whose exit
 * the reader lost: the kernel writes the exit as soon as the handler returns, so nothing of that pid
 * can sit between an enter and its exit. `lastSeqOfPid` is that test and `parked` is its answer.
 *
 * `naive` IS THE NEGATIVE CONTROL AND NOT A MODE. It dates an orphan from the window's start stamp,
 * which the probe measured as producing `0.0 us` — a call that reads as instantaneous.
 */
export function pairCalls(rows, { naive = false } = {}) {
  const calls = [];
  const lastSeqOfPid = new Map();
  for (const r of rows) lastSeqOfPid.set(r.pid, r.seq);
  const t0 = rows.length ? rows[0].t : 0;
  let orphanExits = 0;
  let inflight = 0;
  /** ORPHANS GIVEN A DURATION, which is 0 in every honest run and non-zero only under `naive`.
   *  It is the figure `--naive-pairing` is scored on: `orphanExits` moves in BOTH worlds, so a
   *  clause reading it could not tell them apart. */
  let orphansDated = 0;

  for (const r of rows) {
    if (r.kind === "enter") {
      calls.push({
        seq: r.seq, pid: r.pid, nr: r.nr, name: r.name, a0: r.r0, extra: r.extra,
        enterT: r.t, exitT: null, r0: null, us: null, state: "inflight",
        parked: lastSeqOfPid.get(r.pid) === r.seq,
      });
      inflight += 1;
      continue;
    }
    let at = -1;
    for (let i = calls.length - 1; i >= 0; i -= 1) {
      const c = calls[i];
      if (c.state === "inflight" && c.pid === r.pid && c.nr === r.nr) { at = i; break; }
    }
    if (at < 0) {
      orphanExits += 1;
      calls.push({
        seq: r.seq, pid: r.pid, nr: r.nr, name: r.name,
        a0: null, extra: r.extra,
        enterT: naive ? t0 : null, exitT: r.t, r0: r.r0,
        us: naive ? (r.t - t0) * 1000 : null,
        state: naive ? "done" : "orphan", parked: false,
      });
      if (naive) orphansDated += 1;
      continue;
    }
    const c = calls[at];
    c.exitT = r.t;
    c.r0 = r.r0;
    c.us = (r.t - c.enterT) * 1000;
    c.state = "done";
    c.parked = false;
    inflight -= 1;
  }
  return { calls, orphanExits, inflight, orphansDated };
}

/**
 * THIS PROGRAM'S GEOMETRY AND ITS TWO ALGORITHMS, EXPORTED, IN CSS PIXELS — for the reason
 * `FILES_METRICS` and `TASKMGR_METRICS` are: a driver outside the process has to know where a row
 * is, and a copy of these numbers is a copy that drifts.
 *
 * `rowAt` is the declared inverse of `rowTopAt` and takes the same scroll offset, so a driver that
 * aims at call N of a scrolled stream MUST use the offset the program reports (`scrollCss` in its
 * account) rather than assume 0.
 *
 * `pairCalls`, `parseTrace` AND `wrap` ARE HERE BECAUSE A CLAUSE MUST NOT RESTATE THEM. A check
 * that wrote its own pairing would assert its own belief about orphans; one that wrote its own
 * wrap would assert its own belief about the lesson pane's line count.
 */
export const XRAY_METRICS = Object.freeze({
  CENSUS_H, COLHEAD_H, STREAM_TOP, ROW_H, BOTTOM_H, FOOT_H, PAD, TABLE_W,
  ROWS_WANTED, ROWS_CAP, DEFAULT_H, TEXT_PX, UNKNOWN_CELL, REFRESH_MS,
  TRACE_PATH, MONO_ADVANCE_PER_PX,
  rowTop: (i) => STREAM_TOP + i * ROW_H,
  rowMid: (i) => STREAM_TOP + i * ROW_H + ROW_H / 2,
  rowTopAt: (i, scroll = 0) => STREAM_TOP + i * ROW_H - scroll,
  rowMidAt: (i, scroll = 0) => STREAM_TOP + i * ROW_H + ROW_H / 2 - scroll,
  rowAt: (yCss, scroll = 0) => Math.floor((yCss + scroll - STREAM_TOP) / ROW_H),
  firstRowAt: (scroll = 0) => Math.max(0, Math.floor(scroll / ROW_H)),
  maxRows: maxRowsFor,
  maxScroll: (n, hCss) => maxScrollFor(n, maxRowsFor(hCss)),
  /** Where the bottom band starts, given the live client height — the boundary a wheel's aim is
   *  tested against to decide WHICH pane it scrolls. */
  bottomTopFor: (hCss) => hCss - FOOT_H - BOTTOM_H,
  COLUMNS, colX,
  columnOfX: (xCss, right) => COLUMNS.find((c) => Math.abs(colX(c, right) - xCss) < 0.5) || null,
  monoFit, wrap, parseTrace, pairCalls, parseKeyed,
  /* THE TWO VOCABULARIES, EXPORTED, so a check that audits the corpus does not restate them. A
   * clause that spelled `["live","partial","inverted","absent"]` itself would pass against a
   * program that had quietly accepted a fifth verdict — `TASKMGR_METRICS`' reason for publishing
   * `UNKNOWN_CELL` rather than letting a driver write the glyph. */
  VERDICTS, HONESTIES, LESSON_LINES, LESSON_LEAD, NO_SELECTION, clipTo,
});

/**
 * EVERY LESSON IN THE BASE, AND THE SYSCALL MAP DERIVED FROM THEM. Read once at startup: the lesson
 * corpus is on a read-only provider mount (`src/kernel/providerfs.mjs`), so re-reading it per
 * refresh would spend the window on bytes that cannot have changed.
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
     * to be "the ONE place a program spells a path under `LESSON_DIR`" true rather than aspirational
     * — it had NO callers and said that, which is a dead export asserting a rule it does not hold.
     * The stem is the filename's, because the `subject:` INSIDE the file is prose. */
    const stem = entry.name.replace(/\.txt$/, "");
    const text = env.std.readFileText(env, env.std.lessonPathFor(stem));
    if (typeof text === "number") { bad += 1; continue; }
    const { head, body } = parseKeyed(text);
    /* THE THREE REQUIRED FIELDS, AND A FILE MISSING ONE IS SKIPPED. `subject` is the key,
     * `verdict` is the claim about the system and `honesty` the claim about the view — a lesson
     * without both of the last two is exactly the thing `docs/LEARNING-MODE.md` §2 forbids, a view
     * that does not say what kind of view it is. Refusing it here is cheaper than rendering it with
     * a default, which would put the word "instrumented" under a page nobody vouched for. */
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
   * reaching it is refused as an unknown `-`. `src/bin/taskmgr.mjs` and `src/bin/files.mjs` strip
   * theirs the same way; `src/bin/term.mjs` is where the convention comes from. */
  let naivePairing = false;
  let noCensus = false;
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
      if (arg === "--pid") {
        const n = std.wholeNumber(argv[i + 1]);
        if (n === null) {
          return { exit: std.complain(env, NAME, null, `--pid wants a number`, std.EXIT_USAGE) };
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
    /* THE WINDOW'S OWN CENSUS, which is what §1 and §4 of the header are about as figures.
       `windowCalls` is how many calls one read showed, `windowRecords` the records behind them,
       `mine` the observer's own share, and `dropped` AND `missed` are the TWO losses — the ring's
       and this reader's. They are separate fields because they are separate claims and a view that
       published one would be the control's own world. */
    reads: 0, windowCalls: 0, windowRecords: 0, shown: 0, written: 0,
    dropped: 0, missed: 0, mine: 0, minePct: 0, undersized: 0,
    orphanExits: 0, orphansDated: 0, inflight: 0, spanMs: 0,
    /* THE SELECTION, AS A `seq` AND NOT AN INDEX. `src/bin/taskmgr.mjs` holds a pid for this
       reason and the reason transfers: the stream is re-read every second and every row's index
       moves, so a selection held by index names a different call a second later. `seq` is the
       kernel's own record number, it is monotonic and it survives the ring's wrap. */
    selectedSeq: NO_SELECTION, selectedSubject: "", selectedHonesty: "", selectedVerdict: "",
    cursorRow: -1,
    /* THE PINNED SUBJECT, which is how an `absent` lesson is reachable at all — it claims no
       syscall, so nothing in the stream can select it. "" means the pane follows the selection. */
    pinnedSubject: "", subjects: 0,
    /* THE FILTERS. `filterSelf` is `f` and `filterPid` is `p`; both run in THIS program, after the
       ring has been written, which is the header's point about what a filter cannot recover. */
    filterSelf: false, filterPid: wantPid, filtered: 0,
    /* THE GEOMETRY, as figures a harness can read. */
    resurfaces: 0, refusedSurface: 0, clientW: 0, clientH: 0, dpr: 1, maxRows: ROWS_WANTED,
    scrollCss: 0, firstRow: 0, lessonScroll: 0,
    wheels: 0, wheelsCoalesced: 0, wheelPages: 0, wheelsOnStream: 0, wheelsOnLesson: 0,
    clampTop: 0, clampEnd: 0,
    /* THE LESSON CORPUS, as figures: how many files parsed, how many syscalls they claim between
       them, and how many were skipped. A corpus that failed to mount reads as `lessons: 0` rather
       than as a program with no lessons in it. */
    lessons: lessons.bySubject.size, lessonCalls: lessons.byNr.size, lessonsBad: lessons.bad,
    lessonsDir: lessons.dir, lessonLines: LESSON_LINES,
    /* THE ANATOMY PANE: the path it read and whether it answered. `anatomyPath` is DERIVED from the
       selected lesson's `reads:` field, so this program holds no table of structures either. */
    anatomyPath: "", anatomyKind: "", anatomyOk: 0, anatomyErrno: 0, anatomyFields: 0,
    /* WHICH WORLD THIS RUN IS IN, so a control that forgot its flag cannot read as a pass. */
    naivePairing, noCensus,
    selfPid: env.pid,
  };

  if (lessons.errno) {
    /* A CORPUS THAT WILL NOT LIST IS SAID ONCE AND IS NOT FATAL. The stream is the half of this
     * program that needs no lesson, and a window that refused to open because the corpus
     * was missing would take the trace view away over the teaching text. */
    std.say(env, `${NAME}: ${lessons.dir}: ${std.errnoName(lessons.errno)}`
      + ` — the stream works, the lessons are absent\n`);
  }

  const made = env.win.create({
    title: "X-ray", w: TABLE_W + 20, h: DEFAULT_H + 40,
    x: std.WIN_ORIGIN_X, y: std.WIN_ORIGIN_Y,
  });
  if (typeof made === "number") {
    return { exit: 2, ...account, why: `win_create: ${std.errnoName(made)}`, errno: -made };
  }
  account.win = made.win;
  account.fd = made.fd;
  /* THE FIRST SURFACE IS ASKED FOR AT SCALE 1 AND IT HAS TO BE — `src/bin/taskmgr.mjs`' reason:
   * `win_surface` takes device px and the only route to the ratio is a `WEV_CLIENT` this window has
   * not had yet, so the opening store is a CSS-px box read as device px. The kernel initialises a
   * client box to -1, so the page's first geometry report raises the event and this is replaced
   * within a frame. */
  const surf = env.win.surface(made.fd, TABLE_W, DEFAULT_H);
  if (surf < 0) {
    env.win.destroy(made.fd);
    return { exit: 3, ...account, why: `win_surface: ${std.errnoName(surf)}`, errno: -surf };
  }

  /* ── LIVE STATE ─────────────────────────────────────────────────────────────────────────────── */

  /** Every call in the newest window, oldest first, as `pairCalls` built it. */
  let calls = [];
  /** The rows actually drawn, after the filters. SEPARATE from `calls` because the census counts
   *  the WINDOW and the stream draws the FILTERED view, and conflating them is how a filter comes
   *  to look like a smaller window. */
  let view = [];
  /** The trace header of the last read, as served. */
  let traceHead = Object.create(null);
  /** The highest `seq` any read has seen, which is what makes `missed` computable: the ring's own
   *  `dropped` cannot see a record this reader skipped (header §4). */
  let seenSeq = -1;

  /** THE SELECTED CALL'S RECORD NUMBER, OR `NO_SELECTION`.
   *
   *  **THE SENTINEL IS -1 AND NOT 0, BECAUSE 0 IS A REAL `seq`.** `src/kernel/trace.mjs` writes
   *  `TR_SEQ` from `written`, which starts at ZERO — so record 0 exists, and for the first 256
   *  records of a boot it is still inside the window. With 0 as the sentinel, a reader who arrowed
   *  onto the oldest row of a freshly booted kernel selected record 0, and the next re-read one
   *  second later took the "nothing is selected" branch and yanked the selection to the newest
   *  call. `account.selectedSeq > 0` — the page's own clause — would have read false beside it.
   *  Not reachable on `www/m32.html`, whose desktop writes far more than 256 records before `xray`
   *  starts; reachable on a bare kernel, which is where a reader of this file would meet it. */
  let selectedSeq = NO_SELECTION;
  let scroll = 0;
  let lessonScroll = 0;
  let filterSelf = false;
  let filterPid = wantPid;

  /** pid → program name, from `/proc/<pid>/cmdline`.
   *
   *  CACHED, AND IT CAN NEVER BE WRONG: pids in this kernel are MONOTONIC AND NEVER REUSED
   *  (`src/kernel/table.mjs`), so a pid names one process for ever. Re-reading every pid in the
   *  window each refresh would cost three syscalls per distinct pid — twelve percent of a 128-call
   *  window for five processes — and those syscalls land in the window being read, so the cost is
   *  not merely time. First sighting costs three calls; steady state costs none.
   *
   *  THE CAP IS THE LEAK'S ANSWER. A map only ever written to grows by one entry per process the
   *  system has ever spawned, in a window whose whole point is to be left open. Past the cap it is
   *  cleared wholesale rather than evicted one by one: every entry is re-derivable from a file, so
   *  the cost of being wrong is three syscalls and never a wrong name. */
  const PROG_CACHE_MAX = 256;
  const progByPid = new Map();

  const progOf = (pid) => {
    const got = progByPid.get(pid);
    if (got !== undefined) return got;
    if (progByPid.size >= PROG_CACHE_MAX) progByPid.clear();
    const cmdline = std.readFileText(env, `/proc/${pid}/cmdline`);
    /* A PID THAT HAS EXITED IS `?` AND IS CACHED AS `?`. The trace outlives the process — that is
     * what a trace is for — so a window routinely names pids `/proc` no longer has, and retrying
     * the read every refresh would spend the window on a file that will never come back. */
    const name = typeof cmdline === "string"
      ? ((cmdline.split("\u0000").filter((s) => s.length)[0] || "?").replace(/^.*\//, ""))
      : "?";
    progByPid.set(pid, name);
    return name;
  };

  /**
   * THE PINNED SUBJECT, OR "" TO FOLLOW THE SELECTION.
   *
   * IT EXISTS BECAUSE AN `absent` LESSON HAS NO SYSCALL, AND THOSE ARE THE HONEST ONES. A lesson is
   * reached from the stream by the call it claims, so a subject the system does NOT have — no
   * scheduler, no virtual memory — claims no call and would be unreachable in this window, leaving
   * the view able to show only what web-os happens to implement. That is the brochure failure
   * `docs/LEARNING-MODE.md` §8 spends three of its 35 pages refusing, and the mockup's second page
   * type is precisely the essay on a gap.
   *
   * `]` and `[` step the corpus in subject order and `\` unpins. The corpus is also reachable with
   * `cat` and in the file manager, because the lessons are FILES — but a reader in this window
   * should not have to leave it to find the three pages that say what is missing.
   */
  let pinnedSubject = "";
  /** Subject order for `[`/`]`: sorted, so stepping is the same walk twice and a new lesson file
   *  lands in a predictable place rather than wherever the directory listing put it. */
  const subjectOrder = [...lessons.bySubject.keys()].sort();

  /** The lesson for a call, or null. DERIVED from the corpus's `calls:` fields. */
  const lessonForCall = (c) => (c ? lessons.byNr.get(c.nr) || null : null);

  /** THE ONE RESOLVER OF WHICH LESSON IS ON SCREEN: the pin outranks the selection. One function,
   *  so the pane, the anatomy read and the account cannot disagree about which lesson is showing. */
  const lessonFor = (c) => (pinnedSubject
    ? lessons.bySubject.get(pinnedSubject) || null
    : lessonForCall(c));

  /** Step the corpus. From unpinned, `]` pins the first subject and `[` the last, so one keypress
   *  always lands somewhere rather than needing a pin first. */
  const stepLesson = (delta) => {
    if (!subjectOrder.length) return false;
    if (!pinnedSubject) {
      pinnedSubject = delta > 0 ? subjectOrder[0] : subjectOrder[subjectOrder.length - 1];
    } else {
      const at = subjectOrder.indexOf(pinnedSubject);
      const to = (at + delta + subjectOrder.length) % subjectOrder.length;
      pinnedSubject = subjectOrder[to];
    }
    setLessonScroll(0);
    return true;
  };

  const selectedCall = () => view.find((c) => c.seq === selectedSeq) || null;

  /* ── THE LAYOUT, FOLLOWING THE WINDOW ──────────────────────────────────────────────────────── */
  let tableW = TABLE_W;
  let viewH = DEFAULT_H;
  /** Surface px per CSS px — the dpr, because `std.resurface` asks for exactly the client box in
   *  device px. */
  let S = 1;
  let maxRows = ROWS_WANTED;

  /** CSS px to surface px. THE ONE PLACE THE FACTOR IS APPLIED: a per-constant scaling is how two
   *  of them come to disagree (constraint 264's shape). */
  const px = (v) => Math.round(v * S);

  const clamp = (v) => Math.min(Math.max(0, v), maxScrollFor(view.length, maxRows));

  const setScroll = (v) => {
    scroll = v;
    account.scrollCss = scroll;
    account.firstRow = XRAY_METRICS.firstRowAt(scroll);
  };

  const setLessonScroll = (v) => {
    lessonScroll = Math.max(0, v);
    account.lessonScroll = lessonScroll;
  };

  const relayout = (wCss, hCss, dpr) => {
    tableW = Math.max(wCss, TABLE_W);
    viewH = hCss;
    S = dpr;
    maxRows = XRAY_METRICS.maxRows(hCss);
    account.maxRows = maxRows;
    // A TALLER BOX SHORTENS THE SCROLL RANGE, so an offset that was legal is now past the end and
    // the stream would be drawn against empty space below its last row.
    setScroll(clamp(scroll));
  };

  /** The inverse of `rowTopAt`, bounded by the VIEWPORT BAND and not by the stream: a press on the
   *  census, on a column header or in the bottom band must find nothing. */
  const rowAt = (yCss) => {
    if (yCss < STREAM_TOP || yCss >= STREAM_TOP + maxRows * ROW_H) return -1;
    const i = XRAY_METRICS.rowAt(yCss, scroll);
    return i >= 0 && i < view.length ? i : -1;
  };

  /** THE ONE WRITER OF THE ACCOUNT'S SELECTION FIELDS, so a figure a driver reads cannot disagree
   *  with what was drawn. */
  const publish = () => {
    account.selectedSeq = selectedSeq;
    account.cursorRow = view.findIndex((c) => c.seq === selectedSeq);
    const lesson = lessonFor(selectedCall());
    account.selectedSubject = lesson ? lesson.subject : "";
    account.selectedHonesty = lesson ? lesson.honesty : "";
    account.selectedVerdict = lesson ? lesson.verdict : "";
    account.pinnedSubject = pinnedSubject;
    account.subjects = subjectOrder.length;
    account.filterSelf = filterSelf;
    account.filterPid = filterPid;
    account.filtered = calls.length - view.length;
  };

  /** Scroll the least that puts row `i` wholly inside the viewport. */
  const ensureVisible = (i) => {
    const top = i * ROW_H;
    if (top < scroll) setScroll(clamp(top));
    else if (top + ROW_H > scroll + maxRows * ROW_H) {
      setScroll(clamp(top + ROW_H - maxRows * ROW_H));
    }
  };

  const selectRow = (i) => {
    const c = view[i];
    if (!c) return false;
    if (c.seq === selectedSeq) return false;
    selectedSeq = c.seq;
    // A NEW SUBJECT STARTS AT THE TOP OF ITS OWN TEXT. Carrying the offset over would open the next
    // lesson halfway down a paragraph a reader has not seen.
    setLessonScroll(0);
    publish();
    return true;
  };

  const moveCursor = (delta) => {
    if (!view.length) return false;
    const at = view.findIndex((c) => c.seq === selectedSeq);
    const to = Math.max(0, Math.min(view.length - 1, (at >= 0 ? at : 0) + delta));
    if (to === at) return false;
    if (!selectRow(to)) return false;
    ensureVisible(to);
    return true;
  };

  /** THE FILTERS, APPLIED HERE AND NOWHERE ELSE. A filter is a VIEW over the window and never a
   *  second read, which is the header's point: the records this program's own reads cost are in the
   *  ring whether or not they are drawn. */
  const applyFilters = () => {
    view = calls.filter((c) => {
      if (filterSelf && c.pid === env.pid) return false;
      if (filterPid && c.pid !== filterPid) return false;
      return true;
    });
  };

  /* ── THE ANATOMY PANE ──────────────────────────────────────────────────────────────────────────
   * The live structure the selected call touched, read out of `/proc`. The PATH comes from the
   * lesson's `reads:` field with `<pid>` substituted, so this program holds no map from a syscall to
   * a kernel structure — the corpus does, beside the prose that explains it.
   *
   * IT IS RE-READ PER REFRESH WHILE A CALL IS SELECTED, and that is deliberate rather than
   * incidental: a structure drawn once is a screenshot, and the thing an X-ray is for is watching it
   * move. It costs three syscalls per refresh, which the census publishes as part of `mine`. */
  let anatomy = { path: "", lines: [], errno: 0 };

  const readAnatomy = () => {
    const c = selectedCall();
    const lesson = lessonFor(c);
    if (!c || !lesson || !lesson.reads) {
      anatomy = { path: "", lines: [], errno: 0 };
      account.anatomyPath = "";
      account.anatomyKind = "";
      account.anatomyOk = 0;
      account.anatomyErrno = 0;
      account.anatomyFields = 0;
      return;
    }
    const path = lesson.reads.replace(/<pid>/g, String(c.pid));
    account.anatomyPath = path;

    /* A `reads:` PATH MAY NAME A FILE **OR** A DIRECTORY, AND BOTH ARE REAL KERNEL STRUCTURES.
     * `/proc/<pid>/status` and `/proc/mounts` are files of `key:\tvalue` lines; `/proc/<pid>/fd`
     * and `/proc/<pid>/win` are DIRECTORIES whose entries are the descriptors and the windows —
     * which is precisely the structure those two lessons are about, so pointing them at a file
     * instead would be pointing them away from their own subject.
     *
     * SO THE READ IS TRIED AS A FILE AND THEN AS A LISTING, and the FAILED first call is left in
     * place deliberately rather than avoided with a `stat`: it costs one syscall, it appears in the
     * stream above as a refusal with its errno, and a reader who notices `xray` refusing its own
     * read of a directory has been shown the file/directory distinction by the window whose subject
     * that is. A `stat` first would cost the same call and show less.
     *
     * `anatomyKind` IS WHAT A CLAUSE READS, because "the pane is empty" has three causes — a file,
     * a listing, and a structure that is gone — and one boolean cannot tell them apart. */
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
      /* **A `/proc` FILE THAT IS NOT `key:\tvalue` IS SHOWN AS ITS ROWS, AND THIS BRANCH IS A FIX
       * RATHER THAN A FALLBACK.** `/proc/mounts` is TAB-SEPARATED WITH NO COLON —
       * `type\tpath\tro|rw\tdev=N` (`src/kernel/procfs.mjs`) — so `parseKeyed` returns an empty
       * head for it. Without this, the two lessons that point there (`the-namespace`, which claims
       * every path call, and `durability`, which claims `fsync`) drew the PATH and nothing else,
       * with `anatomyFields: 0` beside `anatomyOk: 1` and no error ink: "the live structure the
       * selected call touched" rendered as a bare string, on the rows a live desktop produces most.
       * It is NOT a different KIND of structure — it is a file — so the rows are the fields and
       * the count is the count. */
      const rows = String(text).split("\n").map((l) => l.trim()).filter((l) => l.length);
      anatomy = { path, lines: rows.map((r) => r.replace(/\t+/g, " ")), errno: 0 };
      account.anatomyKind = "file";
      account.anatomyOk = rows.length ? 1 : 0;
      account.anatomyErrno = 0;
      account.anatomyFields = rows.length;
      return;
    }

    const names = std.listDir(env, path);
    if (Array.isArray(names)) {
      /* A DIRECTORY'S ENTRIES, WITH ITS OWN COUNT. `fd` and `win` are both namespaces of small
       * integers, so the listing IS the answer — "this process is holding 7, 8 and 9" — and the
       * count is what a reader watches for a leak. */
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
     * process, so a call's pid is routinely one `/proc` no longer has — ENOENT here is the NORMAL
     * case rather than a fault, and a reader who sees it has learnt that a trace is a record and
     * `/proc` is a snapshot. The errno reported is the LISTING's, because that is the call that
     * decided: the file read's own refusal may only have meant "this is a directory". */
    anatomy = { path, lines: [`${std.errnoName(names)} — the structure is gone`], errno: names };
    account.anatomyKind = "gone";
    account.anatomyOk = 0;
    account.anatomyErrno = -names;
    account.anatomyFields = 0;
  };

  /* ── THE READ ──────────────────────────────────────────────────────────────────────────────── */

  const reread = () => {
    const text = std.readFileText(env, TRACE_PATH);
    if (typeof text === "number") return text;
    account.reads += 1;
    const parsed = parseTrace(text);
    traceHead = parsed.head;
    const paired = pairCalls(parsed.rows, { naive: naivePairing });
    for (const c of paired.calls) c.prog = progOf(c.pid);
    calls = paired.calls;

    account.windowRecords = parsed.rows.length;
    account.windowCalls = calls.length;
    account.shown = Number(traceHead.shown || 0);
    account.written = Number(traceHead.written || 0);
    account.dropped = Number(traceHead.dropped || 0);
    account.undersized = Number(traceHead.undersized || 0);
    account.orphanExits = paired.orphanExits;
    account.orphansDated = paired.orphansDated;
    account.inflight = paired.inflight;
    account.mine = calls.filter((c) => c.pid === env.pid).length;
    account.minePct = calls.length ? (account.mine / calls.length) * 100 : 0;
    account.spanMs = parsed.rows.length
      ? parsed.rows[parsed.rows.length - 1].t - parsed.rows[0].t
      : 0;

    /* `missed` — THE LOSS THE RING CANNOT SEE. The window is contiguous, so a gap can only be
     * between two reads: the oldest record of this window minus one past the newest of the last.
     * It is CUMULATIVE because the question a reader has is "has this view been continuous", and a
     * per-read figure that went back to 0 would answer it only for the last second. */
    if (parsed.rows.length) {
      const oldest = parsed.rows[0].seq;
      if (seenSeq >= 0 && oldest > seenSeq + 1) account.missed += oldest - (seenSeq + 1);
      seenSeq = parsed.rows[parsed.rows.length - 1].seq;
    }

    applyFilters();
    /* A SELECTION WHOSE CALL HAS LEFT THE WINDOW IS DROPPED, and nothing slides into its place.
     * A trace window moves on its own, so the selected call leaving is the normal case rather than
     * an error — and re-pointing the selection at whatever now occupies that row would put the
     * lesson pane on a subject the reader never chose. */
    if (selectedSeq !== NO_SELECTION && !view.some((c) => c.seq === selectedSeq)) {
      selectedSeq = NO_SELECTION;
    }
    if (selectedSeq === NO_SELECTION && view.length) {
      /* THE NEWEST CALL IS SELECTED WHEN NOTHING IS, which is what makes the window useful without
       * a gesture: the lesson pane shows the principle behind the most recent thing the system did.
       * `taskmgr` selects row 0 at startup for the kindred reason. */
      selectedSeq = view[view.length - 1].seq;
      /* THE LESSON'S OWN SCROLL IS RESET ONLY WHEN THE LESSON ON SCREEN CAN HAVE CHANGED, AND A
       * PINNED ONE CANNOT.
       *
       * THE UNGUARDED VERSION WAS A DEFECT A READER WOULD HIT IN THE FIRST MINUTE: the trace window
       * moves on its own, so a selected call lapses out of it about once a second on a busy
       * desktop, and this branch then fires. With a lesson PINNED the pane is showing the pinned
       * subject — `lessonFor` ignores the selection entirely — so resetting the offset scrolled a
       * reader back to line 1 of a nine-line viewport over a forty-line text, every second,
       * while nothing on screen had changed. The pin exists so the `absent` lessons can be READ,
       * and they are the longest in the corpus. */
      if (!pinnedSubject) setLessonScroll(0);
    }
    setScroll(clamp(scroll));
    publish();
    readAnatomy();
    return 0;
  };

  /* ── THE PAINT ─────────────────────────────────────────────────────────────────────────────── */

  const paint = () => {
    const first = XRAY_METRICS.firstRowAt(scroll);
    const shown = view.slice(first, first + maxRows + 1);
    const right = tableW - PAD;
    const hair = Math.max(1, px(1));
    const bottomTop = XRAY_METRICS.bottomTopFor(viewH);
    const ops = [{ op: DL_CLEAR, a0: PAPER }];

    /* THE CENSUS, AND IT IS THE ONE THING ON THIS WINDOW THAT IS NEVER OMITTED. §1 and §4 of the
     * header are the argument; D7's negative control is the rule — "a trace view that silently
     * drops records shows a clean picture of a broken system". `--no-census` is that world. */
    ops.push(...encodeTextRun(
      `${view.length} call${view.length === 1 ? "" : "s"} in the window`, {
        x: px(PAD), y: px(PAD - 3), size: px(TEXT_PX + 1), rgba: INK, flags: DLT_BOLD,
      }));
    const span = account.spanMs > 0 ? `${account.spanMs.toFixed(0)} ms` : UNKNOWN_CELL;
    ops.push(...encodeTextRun(`window ${span} · newest ${account.shown} of ${account.written}`
      + ` records ever written`, {
      x: px(right), y: px(PAD - 2), size: px(TEXT_PX - 2), rgba: INK_DIM, flags: DLT_RIGHT,
    }));

    /* THE SECOND CENSUS LINE: the observer's share and BOTH losses. The two losses are named
     * separately because they are two claims — see the header's §4. */
    const censusBits = [
      `${account.mine} of ${calls.length} calls here are mine (${account.minePct.toFixed(0)}%)`,
    ];
    if (!noCensus) {
      censusBits.push(`ring dropped ${account.dropped}`);
      censusBits.push(`I missed ${account.missed}`);
      if (account.undersized) censusBits.push("RING UNDERSIZED");
    }
    if (account.orphanExits) censusBits.push(`${account.orphanExits} enter(s) lost`);
    if (account.inflight) censusBits.push(`${account.inflight} in flight`);
    if (filterSelf) censusBits.push("self hidden (f)");
    if (filterPid) censusBits.push(`pid ${filterPid} only (p)`);
    ops.push(...encodeTextRun(censusBits.join(" · "), {
      x: px(PAD), y: px(CENSUS_H - 17), size: px(TEXT_PX - 2),
      rgba: account.undersized && !noCensus ? FAIL_INK : INK_DIM, flags: DLT_MONO,
    }));

    for (const col of COLUMNS) {
      ops.push(...encodeTextRun(clipTo(col.head, col.max), {
        x: px(colX(col, right)), y: px(CENSUS_H + 2), size: px(TEXT_PX - 1), rgba: HEAD_INK,
        flags: DLT_BOLD | DLT_MONO | (col.right ? DLT_RIGHT : 0),
      }));
    }
    ops.push({
      op: DL_FILL_RECT, a0: px(PAD), a1: px(STREAM_TOP - 3), a2: px(tableW - PAD * 2), a3: hair,
      a4: RULE,
    });

    /* THE VIEWPORT, AND THE ROWS MAY ONLY PAINT INSIDE IT. Both extents floor at one surface px:
     * the kernel refuses a degenerate clip and the refusal takes the WHOLE batch, so the window
     * would go blank with no error anywhere (`src/bin/taskmgr.mjs`' note, same hazard). */
    ops.push({
      op: DL_CLIP,
      a0: 0, a1: px(STREAM_TOP), a2: Math.max(1, px(tableW)),
      a3: Math.max(1, px(maxRows * ROW_H)),
    });

    shown.forEach((c, n) => {
      const i = first + n;
      const top = XRAY_METRICS.rowTopAt(i, scroll);
      if (c.seq === selectedSeq) {
        ops.push({
          op: DL_FILL_RECT, a0: px(PAD), a1: px(top), a2: px(tableW - PAD * 2), a3: px(ROW_H),
          a4: SELECT_FILL,
        });
        ops.push({
          op: DL_STROKE_RECT, a0: px(PAD), a1: px(top), a2: px(tableW - PAD * 2), a3: px(ROW_H),
          a4: OUTLINE, a5: hair,
        });
      }
      /* FOUR INKS, AND EACH SAYS ONE THING. The observer's own rows are dimmed, a refusal is warm,
       * a call still in flight is amber, and everything else is the paper's ink. A reader scanning
       * for what the SYSTEM did should not have to subtract this program by eye. */
      const rowInk = c.pid === env.pid
        ? SELF_INK
        : (c.state === "inflight"
          ? INFLIGHT_INK
          : (c.r0 !== null && c.r0 < 0 ? FAIL_INK : INK));
      for (const col of COLUMNS) {
        /* EVERY CELL IS CLIPPED TO ITS COLUMN'S OWN ROOM, and that is a fix rather than a belt:
         * `bench/m32-xray/drive.py`'s layout pass measured `'2340 (enter lost)'` — 17 characters in
         * a column priced for 16.5 — running INTO the right-anchored `us` column beside it. It is
         * intermittent by nature, because only an ORPHAN produces a result cell that long, which is
         * why a clean run had already passed over it. `max` is in characters and is derived from the
         * gap to the next anchor; `clipTo` is what the renderer will not do. */
        ops.push(...encodeTextRun(clipTo(col.of(c), col.max), {
          x: px(colX(col, right)), y: px(top + TEXT_DY), size: px(TEXT_PX - 1),
          rgba: col.head === "CALL" ? rowInk : (rowInk === INK ? INK_DIM : rowInk),
          flags: DLT_MONO | (col.right ? DLT_RIGHT : 0),
        }));
      }
    });

    // THE CLIP IS DROPPED BEFORE THE BOTTOM BAND, because a clip only ever intersects and the band
    // sits below the rows — it would be clipped away entirely.
    ops.push({ op: DL_CLIP, flags: DLC_RESET });

    /* ── THE BOTTOM BAND: the anatomy, then the lesson ──────────────────────────────────────── */
    ops.push({
      op: DL_FILL_RECT, a0: 0, a1: px(bottomTop), a2: Math.max(1, px(tableW)),
      a3: Math.max(1, px(BOTTOM_H)), a4: LESSON_PAPER,
    });
    ops.push({
      op: DL_FILL_RECT, a0: px(PAD), a1: px(bottomTop), a2: px(tableW - PAD * 2), a3: hair,
      a4: RULE,
    });

    const cols = monoFit(tableW - PAD * 2, TEXT_PX - 1);
    const sel = selectedCall();
    const lesson = lessonFor(sel);

    /* THE ANATOMY LINE: the path and the fields, on ONE line, truncated by the renderer. A pane of
     * stacked fields was the alternative and it costs the lesson half its lines; the whole file is
     * `cat`-able at the path this line names, which is the same division `taskmgr` makes with its
     * doc file. */
    /** How many characters a full-width line of the band's small mono text fits. Every run below is
     *  clipped to it, because the renderer does not clip (see `clipTo`). */
    const bandCols = monoFit(tableW - PAD * 2, TEXT_PX - 2);
    const anatomyText = anatomy.path
      ? `${anatomy.path}  ${anatomy.lines.join("  ")}`
      : (sel ? "no structure declared for this subject" : "nothing selected");
    ops.push(...encodeTextRun(clipTo(anatomyText, bandCols), {
      x: px(PAD), y: px(bottomTop + 4), size: px(TEXT_PX - 2),
      rgba: anatomy.errno ? FAIL_INK : INK_DIM,
      flags: DLT_MONO,
    }));

    /* THE SUBJECT AND ITS HONESTY CATEGORY, which `docs/LEARNING-MODE.md` §2 requires every view to
     * state. It is drawn and not inferred: the category is the lesson file's own `honesty:` field,
     * so a view cannot quietly present a model as a reading. */
    if (lesson) {
      /* THE SUBJECT AND THE VERDICT ON ONE LINE, the verdict's WORD in the verdict's own ink. It
       * leads because it is the sentence that decides how everything to its right should be read:
       * an `absent` lesson's prose is an essay about a gap and a `live` one's is a description of
       * what the stream above just did. */
      const vd = VERDICTS[lesson.verdict] || VERDICTS.absent;
      /* THE SUBJECT AND THE VERDICT ARE **ONE RUN**, AND THE CITATIONS ARE A SECOND LINE BELOW —
       * WHICH IS A CORRECTION TO A MEASURED OVERLAP.
       *
       * The first version drew three runs: the subject at the left, the verdict positioned after it
       * by `subject.length * TEXT_PX * MONO_ADVANCE_PER_PX`, and the citations RIGHT-ANCHORED on the
       * same baseline with `DLT_ELLIPSIS` to keep them apart. Measured on the live page at dpr 2
       * (1296 px surface, lesson `windows-are-files`): the verdict run occupied x=[479,828] and the
       * citation run x=[485,1280] — **on top of each other, at the same y, for eleven of the twelve
       * lessons.** Two causes: the renderer ignores `maxWidth` entirely (see `clipTo`), and the
       * right-anchored run's LEFT edge lands wherever its own length puts it, which no `x` on the
       * other run can be chosen to avoid.
       *
       * Two runs on two baselines cannot overlap, and that is the whole reason for the shape. The
       * verdict keeps its own ink, so a separate run is still needed — the colour is the fastest
       * thing on the window to read — but it is now the only other run on that line and it follows
       * a string whose width this program computed, in a face it chose MONO for exactly that. */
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
      /* THE CITATIONS, ON THEIR OWN LINE AND LEFT-ALIGNED. `OSTEP —` is dropped rather than drawn:
       * two of the twelve lessons have no OSTEP chapter and an em dash there is a citation to
       * nothing. */
      const tag = [];
      if (lesson.constraints) tag.push(`constraints ${lesson.constraints}`);
      if (lesson.ostep && lesson.ostep !== "—") tag.push(`OSTEP ${lesson.ostep}`);
      if (lesson.check) tag.push(lesson.check);
      ops.push(...encodeTextRun(clipTo(tag.join("  ·  "), bandCols), {
        x: px(PAD), y: px(bottomTop + LESSON_LEAD * 2 + 3), size: px(TEXT_PX - 2),
        rgba: INK_DIM, flags: DLT_MONO,
      }));

      const body = wrap(lesson.body, cols);
      /* A WHOLE NUMBER OF LINES. `lessonScroll` accumulates fractionally on purpose — a notch is
       * surface px over `S` over the leading, so at dpr 2 a small gesture is a fraction of a line
       * and rounding each notch would lose it, which is the stream's own reason for keeping the
       * remainder. What `slice` must be handed is an integer: it truncates silently, so the floor
       * is written rather than relied on. */
      const from = Math.floor(Math.min(lessonScroll, Math.max(0, body.length - 1)));
      const slice = body.slice(from, from + LESSON_LINES);
      slice.forEach((line, n) => {
        ops.push(...encodeTextRun(line, {
          x: px(PAD), y: px(bottomTop + LESSON_LEAD * 3 + 4 + n * LESSON_LEAD),
          size: px(TEXT_PX - 1), rgba: INK_DIM, flags: DLT_MONO,
        }));
      });

      /* ── "TRY IT", AND IT IS THE ONE SECTION THAT MAKES THIS A SHELL AND NOT A BOOK ──────────
       * A real command, for the terminal that is already on the desktop. The mockup's own fourth
       * section, and the reason it belongs INSIDE the OS rather than on a web page: a reader can
       * read the principle, see the call in the stream above, and then type the command — in one
       * place, against the one running system. The web page could only ever have shown the text. */
      if (lesson.try) {
        ops.push(...encodeTextRun(`try it:  ${lesson.try}`, {
          x: px(PAD), y: px(bottomTop + BOTTOM_H - LESSON_LEAD * 2),
          size: px(TEXT_PX - 1), rgba: HEAD_INK,
          flags: DLT_MONO | DLT_ELLIPSIS, maxWidth: px(tableW - PAD * 2),
        }));
      }
      /* HOW MUCH OF THE LESSON IS OFF SCREEN, and the FILE. A pane that showed four lines of a
       * twenty-line text with nothing saying so is a lesson a reader believes they have read. */
      if (body.length > LESSON_LINES) {
        ops.push(...encodeTextRun(
          `lines ${from + 1}-${Math.min(body.length, from + LESSON_LINES)} of ${body.length}`
          + ` · wheel here to read on · ${lesson.file}`, {
            x: px(right), y: px(bottomTop + BOTTOM_H - LESSON_LEAD),
            size: px(TEXT_PX - 2), rgba: INK_DIM,
            flags: DLT_MONO | DLT_RIGHT | DLT_ELLIPSIS, maxWidth: px(tableW - PAD * 2),
          }));
      }
    } else {
      /* NO LESSON IS A SENTENCE AND NOT AN EMPTY PANE, and it names the two reasons it can happen:
       * nothing selected, or a call no lesson in the corpus claims. The second is a gap in the
       * corpus and saying so is what makes it fixable — a blank pane reads as a broken program. */
      const why = sel
        ? `no lesson claims ${sel.name} — add a calls: row under ${lessons.dir}`
        : "select a call to see the principle it is an instance of";
      ops.push(...encodeTextRun(why, {
        x: px(PAD), y: px(bottomTop + LESSON_LEAD + 2), size: px(TEXT_PX - 1),
        rgba: INK_DIM, flags: DLT_MONO | DLT_ELLIPSIS, maxWidth: px(tableW - PAD * 2),
      }));
      if (lessons.bySubject.size === 0) {
        ops.push(...encodeTextRun(
          `${lessons.dir}: ${lessons.errno ? std.errnoName(lessons.errno) : "no lessons"}`, {
            x: px(PAD), y: px(bottomTop + LESSON_LEAD * 2 + 4), size: px(TEXT_PX - 2),
            rgba: FAIL_INK, flags: DLT_MONO,
          }));
      }
    }

    /* THE KEY LINE. It is the one piece of chrome that is a LEGEND, and it fits because it is one
     * short line of mono at a known width — `taskmgr` refused its legend on a measurement, and the
     * refusal there was about a legend that needed two lines of prose. The full set is the doc. */
    ops.push(...encodeTextRun(
      `q quit · r reread · up/down select · f ${filterSelf ? "show" : "hide"} mine`
      + ` · p pid · a all · [ ] lessons${pinnedSubject ? " · \\ unpin" : ""}`
      + ` · ${std.docPathFor(NAME)}`, {
        x: px(PAD), y: px(viewH - FOOT_H + 2), size: px(TEXT_PX - 2), rgba: INK_DIM,
        flags: DLT_MONO | DLT_ELLIPSIS, maxWidth: px(tableW - PAD * 2),
      }));

    return env.win.draw(made.fd, ops);
  };

  /* ── THE OPENING READ ──────────────────────────────────────────────────────────────────────── */
  const opening = reread();
  if (opening < 0) {
    env.win.destroy(made.fd);
    return {
      exit: 4, ...account, why: `${TRACE_PATH}: ${std.errnoName(opening)}`, errno: -opening,
    };
  }
  paint();
  std.say(env, `${NAME}: win ${made.win}, ${account.windowCalls} call(s) in the window, `
    + `${account.mine} mine, ${lessons.bySubject.size} lesson(s)\n`);
  std.say(env, `the keys, the columns and what the window is: ${std.docPathFor(NAME)}\n`);

  /* ── THE LOOP ──────────────────────────────────────────────────────────────────────────────── */
  let lastRefresh = performance.now();
  let lastWake = performance.now();
  let why = "";
  for (;;) {
    if (performance.now() - lastWake > ceiling) {
      why = `idle for ${ceiling} ms`;
      break;
    }
    if (performance.now() - lastRefresh >= REFRESH_MS) {
      lastRefresh = performance.now();
      const r = reread();
      if (r < 0 && r !== -EINTR) { why = `${TRACE_PATH}: ${std.errnoName(r)}`; break; }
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
    /* ONE RE-SURFACE PER DRAINED BATCH — `std.lastClientEvent`'s reason: `win_surface` destroys and
     * rebuilds the canvas page-side, so re-surfacing per event pays a rebuild for every
     * intermediate size of a drag and throws all but the last away. */
    const client = std.lastClientEvent(evs);
    for (const ev of evs) {
      lastWake = performance.now();
      if (ev.type === WEV_KEY) {
        // A KEYSYM FIRST, because a keysym and a key's bytes are disjoint and exhaustive
        // (`keysymOf` in src/abi.mjs), so the byte reader below never sees an arrow.
        const sym = keysymOf(ev);
        if (sym) {
          if (sym === WKEY_DOWN) { if (moveCursor(1)) paint(); }
          else if (sym === WKEY_UP) { if (moveCursor(-1)) paint(); }
          else if (sym === WKEY_PAGE_DOWN) { if (moveCursor(maxRows)) paint(); }
          else if (sym === WKEY_PAGE_UP) { if (moveCursor(-maxRows)) paint(); }
          continue;
        }
        const text = new TextDecoder().decode(keyBytesOf(ev));
        if (text === "q") { why = "the reader asked to quit"; break; }
        if (text === "r") { reread(); paint(); }
        else if (text === "f") {
          /* HIDING THE OBSERVER DOES NOT RECOVER THE WINDOW IT COST, which is the header's lesson
           * and is visible precisely here: the census goes on counting `mine` out of the whole
           * window, so a reader watches the row count fall while the window's span does not grow. */
          filterSelf = !filterSelf;
          applyFilters();
          if (selectedSeq !== NO_SELECTION && !view.some((c) => c.seq === selectedSeq)) {
            selectedSeq = NO_SELECTION;
          }
          if (selectedSeq === NO_SELECTION && view.length) {
            selectedSeq = view[view.length - 1].seq;
          }
          setScroll(clamp(scroll));
          publish();
          readAnatomy();
          paint();
        } else if (text === "p") {
          const c = selectedCall();
          if (c) {
            filterPid = filterPid === c.pid ? 0 : c.pid;
            applyFilters();
            setScroll(clamp(scroll));
            publish();
            paint();
          }
        } else if (text === "a") {
          filterSelf = false;
          filterPid = 0;
          applyFilters();
          setScroll(clamp(scroll));
          publish();
          paint();
        } else if (text === "]" || text === "[") {
          /* STEPPING THE CORPUS, which is the only route to a lesson no call can select. The
           * anatomy pane is re-read because a pinned lesson declares its own `reads:` and the
           * structure it names is read against the SELECTED call's pid — so pinning changes what
           * the pane is pointed at even though the selection did not move. */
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
        /* THE WHEEL, AND **THE AIM DECIDES WHICH PANE IT SCROLLS**. `src/bin/taskmgr.mjs` discards
         * the aim point and says why — it has exactly one scrollable region — and its note names
         * this case: "It rides the record for the program that has two (a Details view's panes)".
         * This is that program. The deltas are SURFACE px for a surfaced window, so `/ S` is the
         * same border `px` guards in the other direction; a `WWHEEL_PAGE` delta is in PAGES and
         * must NOT be divided. A COALESCED record is a SUM and is added whole, or a fast gesture
         * loses everything but its last notch. */
        const w = wheelAt(ev);
        const paged = (ev.mods & WWHEEL_PAGE) !== 0;
        account.wheels += 1;
        if (ev.mods & WWHEEL_COALESCED) account.wheelsCoalesced += 1;
        if (paged) account.wheelPages += 1;
        const aimY = w.y / S;
        if (aimY >= XRAY_METRICS.bottomTopFor(viewH)) {
          account.wheelsOnLesson += 1;
          const by = paged ? w.dy * LESSON_LINES : w.dy / S / LESSON_LEAD;
          if (!by) continue;
          const lesson = lessonFor(selectedCall());
          if (!lesson) continue;
          const body = wrap(lesson.body, monoFit(tableW - PAD * 2, TEXT_PX - 1));
          const most = Math.max(0, body.length - LESSON_LINES);
          const next = Math.min(Math.max(0, lessonScroll + by), most);
          if (next === lessonScroll) continue;
          setLessonScroll(next);
          paint();
          continue;
        }
        account.wheelsOnStream += 1;
        const by = paged ? w.dy * maxRows * ROW_H : w.dy / S;
        if (!by) continue;
        const want = scroll + by;
        const next = clamp(want);
        // THE TWO ENDS ARE COUNTED SEPARATELY, because they are two clauses: a run that only ever
        // reached one end has not shown the other clamps.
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
        if (!(ev.mods & WPTR_DOWN)) continue;
        /* CSS PIXELS, AND `rowAt` HAS NO OTHER UNIT. A `WEV_POINTER` carries SURFACE px
         * (constraint 223) and this program's rows are CSS px, so an undivided y selects the wrong
         * row by a margin that grows down the stream. `std.cssPointAt` is the one converter and it
         * restores the sign too, which an inlined divide would not. */
        const at = std.cssPointAt(ev, S);
        const hit = rowAt(at.y);
        if (hit < 0) continue;
        if (selectRow(hit)) { readAnatomy(); paint(); }
      } else if (ev.type === WEV_CLIENT) {
        if (ev !== client) continue;
        const got2 = std.resurface(env, made.fd, ev);
        if (!got2.ok) {
          /* A REFUSED SURFACE DOES NOT CLOSE THE WINDOW — `src/bin/taskmgr.mjs`' reason: `-ENOMEM`
           * is the surface budget and `-EINVAL` the ceiling, and both leave the PREVIOUS surface in
           * place, so the existing layout and `S` are still right for the canvas that is still
           * there. Said once and then counted: during a drag the page reports per animation frame. */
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
