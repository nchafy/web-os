// `wchan`: who is parked, in which call, and on whom — live, in a window.
//
// A userland client of `/proc` and `/dev/trace` with no privilege of its own: the same files `cat`
// reads. `top` prices what a process has cost and `strace` steps a frozen trace; neither answers
// what is blocked on what right now, which is this window's one subject.
//
// **What it shows, what it refuses to show, and what every column means is in the man page**, at
// `/usr/doc/wchan.txt` (`std.docPathFor`) — including why there is no run queue, no time slice and
// no CPU column, which is `src/doc/top.txt`'s refusal honoured here for its own reason.
//
// The name is Linux's. `/proc/<pid>/wchan` is "the symbol that the process is currently waiting in"
// (proc(5), <https://man7.org/linux/man-pages/man5/proc_pid_wchan.5.html>) and `ps -o wchan` is how
// a reader asks for it. The wait channel here is a syscall number rather than a kernel symbol,
// published as `syscall:` in `/proc/<pid>/status` — that file's own comment says why the field
// exists: `state` reads `running` for everything that is not a zombie, so without it "blocked in
// `read`" cannot be told from "has not exited".
//
// What stays in this header is what a reader of the code needs. Three facts are load-bearing and
// are commented where they bite rather than summarised here:
//
//   The wait channel is authoritative and the argument is corroborated. `syscall:` says which call
//   a process is parked in and nothing about its arguments; the trace's enter record carries `a0`.
//   So the two instruments are read against each other and a figure is published only when they
//   agree — see `accountFor`.
//
//   A park with no enter record gets no duration. Not a zero (constraints 353, 354). The brief case
//   of this program is a process parked for longer than one trace window, which is most of them.
//
//   The join is a published field and NOT an inference. `/proc/<pid>/fd/<n>` names the pipe or the
//   pty an fd is on, which is Linux's `pipe:[inode]`. Without it two parked processes on two pipe
//   ends are two unrelated readings; see `rendezvous`.
//
// USAGE
//
//   Wchan [-c MS]           MS is how long an idle window stays open
//   wchan --parked-only     open with the list filtered to processes that are parked
//   wchan --no-peers        A reader's flag for a busy system: skip the descriptor scan, so no
//                           blocking relationship is joined and the window says so. It is also what
//                           makes the scan's cost measurable, since the two worlds differ by
//                           exactly that scan.
//   Wchan --assume-enter    A negative control and nothing else: a held enter record is believed
//                           without being corroborated against `syscall:`, which is how a stale
//                           record gets drawn as the call a process is in now.
//
// The contract this program is written against is in src/bin/true.mjs.

import {
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EINTR, EHOSTGONE,
  WEV_KEY, WEV_CLOSE, WEV_DESTROYED, WEV_RESIZE, WEV_FOCUS, WEV_POINTER, WEV_CLIENT, WEV_WHEEL,
  WPTR_DOWN, WPTR_LEAVE, WWHEEL_PAGE, WWHEEL_COALESCED,
  WKEY_UP, WKEY_DOWN, WKEY_HOME, WKEY_END, WKEY_PAGE_UP, WKEY_PAGE_DOWN,
  keyBytesOf, keysymOf, wheelAt,
  DL_CLEAR, DL_FILL_RECT, DL_STROKE_RECT, DL_CLIP, DLC_RESET,
  DLT_BOLD, DLT_MONO, DLT_RIGHT, encodeTextRun,
  DL_MAX_OPS, textOpCount, MONO_ADVANCE_PER_PX,
  SYS_NAME, unpackI64,
  F_SINK, F_FILE, F_PIPE_R, F_PIPE_W, F_TTY, F_WIN, F_SYNTH, F_TMP, F_PTY_M, F_DATA,
  REARM_MS, HB_MISS_LIMIT, HB_PERIOD_MS,
  paletteFor, SCHEME_DEFAULT,
  SIGUSR1, SIG_HANDLE,
} from "/src/abi.mjs";

const NAME = "wchan";

const POLL_MS = 100;
const CEILING_MS = 600000;

/** How often `/proc` is re-walked. `src/bin/top.mjs`' interval, for its reason: Windows 7's own
 *  task manager refreshes about once a second, and a faster one mostly measures this program's own
 *  syscalls — which land in the very trace it reads. */
const REFRESH_MS = 1000;

/** Where the trace is. `src/kernel/devfs.mjs`' own row, and this program holds no other route. */
const TRACE_PATH = "/dev/trace";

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
const SCAN_SHARE = 0.5;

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
const ROWS_TOP = HEAD_TOP + COLHEAD_H;
const COLHEAD_Y = ROWS_TOP - COLHEAD_H + 2;
const ROW_H = 16;
/** The cursor row's own facts: two lines and a rule. */
const DETAIL_H = 2 * LEAD + 6;
/** How many rendezvous lines the band holds, and the band derived from it. One lead and NOT two
 *  constants, so the band cannot grow without the rows above it moving. */
const REND_LINES = 6;
const REND_H = (REND_LINES + 1) * LEAD + 6;
const BAND_H = DETAIL_H + REND_H;
/** The key-line strip at the very bottom. */
const FOOT_H = 16;
const PAD = 8;
const TEXT_PX = 12;
const TEXT_DY = 3;

/** The list's designed width and the floor the grid is laid out at. A narrower client area clips
 *  the right of the table rather than squeezing it: the glyphs do not shrink with the box, so a
 *  squeezed grid draws its figures over each other and under the wrong headers. */
const TABLE_W = 760;
/** How many process rows the default window is sized to fit. */
const ROWS_WANTED = 14;
const DEFAULT_H = ROWS_TOP + ROWS_WANTED * ROW_H + BAND_H + FOOT_H;

/* THE PALETTE, BOUND AND NOT OWNED — `PALETTE` in `src/abi.mjs`, which every program and the
 * chrome read. The local names are what keep each draw site reading as prose about its own
 * surfaces. */
let pal = paletteFor(SCHEME_DEFAULT);
let PAPER, INK, INK_DIM, HEAD_INK, RULE, CURSOR_FILL, OUTLINE, BAND_PAPER, TRACK_FILL, WARN_INK, PARKED_INK, SELF_INK, JOIN_INK;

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
  /** A process that is parked — the amber of a thing in flight, `src/bin/strace.mjs`' `INSIDE_INK`. */
  PARKED_INK = pal.INSIDE_INK;
  /** The observer's own row, dimmer than everything else. It is an honest row and not noise, so it is
   *  drawn rather than hidden — but a reader looking for what the system is waiting on should not
   *  have to subtract this program by eye. */
  SELF_INK = pal.SELF_INK;
  /** A joined blocking relationship: both ends named, which is the one thing here no other view can
   *  show. */
  JOIN_INK = pal.JOIN_INK;
}
bindPalette(SCHEME_DEFAULT);

/** The mark for a figure that is NOT measured, and it is `src/bin/top.mjs`' and
 * `src/bin/strace.mjs`' mark for the same question. An empty cell reads as a broken column and a
 * `0` reads as a measurement. `CLAUDE.md` §Known second copies carries the copies and what blocks
 * the move: no program imports `src/libos/` statically — std arrives as `env.std` at run time — and
 * this copy is needed at module scope, inside the frozen `WCHAN_METRICS`. */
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
const FD_KINDS = Object.freeze({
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
 * A column is a header, an anchor, an alignment, a character budget and a function of a row —
 * `src/bin/top.mjs`' shape, so the header cannot drift from the cell under it. `x` is a distance
 * from the left edge and `fromRight` from the right; a column declares exactly one and `colX`
 * resolves it.
 *
 * `max` is in characters and is NOT decoration: the renderer does not clip (see `clipTo`), so a
 * cell longer than its room overruns its neighbour in silence.
 *
 * `ON` absorbs the slack, because it is the sentence and the only cell that is prose. */
const COLUMNS = [
  { head: "PID", x: 48, right: true, max: 6, of: (r) => String(r.pid) },
  { head: "PROCESS", x: 54, right: false, max: 22, of: (r) => `${"  ".repeat(r.depth)}${r.prog}` },
  { head: "PGID", x: 252, right: true, max: 6, of: (r) => String(r.pgid) },
  { head: "SID", x: 302, right: true, max: 6, of: (r) => String(r.sid) },
  { head: "WCHAN", x: 314, right: false, max: 17, of: (r) => r.wchan },
  { head: "ON", x: 436, right: false, max: 26, of: (r) => r.on },
  { head: "WAITED/ms", fromRight: 0, right: true, max: 10, of: (r) => r.waited },
];

/** A column's x in CSS px given the list's right anchor. The one resolver, so a header and the
 *  cells under it cannot resolve the same entry two ways. */
const colX = (col, right) => (col.fromRight === undefined ? col.x : right - col.fromRight);

/* How many rows one draw can carry, derived rather than chosen — `src/bin/top.mjs`' derivation for
   its reason: `winDraw` splits a batch at `DL_MAX_OPS` and the kernel refuses a batch whose
   `DL_TEXT` header is parted from its data (constraint 293), so a list over the limit does not
   scroll, it goes blank. `CHROME_OPS` covers the clear, the four census lines, the transport box,
   the column headers, the rules, the clip and its reset, the whole bottom band and the key line,
   with slack. The final `- 1` is the partial row a mid-row scroll offset exposes. */
const OPS_PER_ROW = COLUMNS.reduce((n, c) => n + textOpCount(c.max), 0) + 2;
const CHROME_OPS = 140 + (REND_LINES + 4) * textOpCount(120);
const ROWS_CAP = Math.floor((DL_MAX_OPS - CHROME_OPS) / OPS_PER_ROW) - 1;

/** How many process rows a client box of `hCss` CSS px fits. The inverse of `DEFAULT_H`. */
const maxRowsFor = (hCss) =>
  Math.max(1, Math.min(ROWS_CAP, Math.floor((hCss - ROWS_TOP - BAND_H - FOOT_H) / ROW_H)));

/** The furthest the list may scroll, in CSS px: the rows that do not fit and not one more. */
const maxScrollFor = (n, rowsFit) => Math.max(0, (n - rowsFit) * ROW_H);

/** How many characters of monospace text fit `wCss` CSS px at `sizeCss`. The one wrap arithmetic,
 *  and it is ratio-free because `MONO_ADVANCE_PER_PX` is (see its docstring in `src/abi.mjs`). */
const monoFit = (wCss, sizeCss) =>
  Math.max(8, Math.floor(wCss / (sizeCss * MONO_ADVANCE_PER_PX)));

/**
 * `text` truncated to `cols` characters, with three dots where it was cut.
 *
 * `DLT_ELLIPSIS` is declared in the ABI and not implemented by the renderer — `src/wm/surface.mjs`'
 * draw path never reads `op.a5` for a text op — so a run carrying the flag is bounded by nothing
 * and overruns its room, its neighbour and the surface edge in silence (constraint 355).
 * `src/bin/strace.mjs`' `clipTo` carries the full measurement.
 *
 * Three ascii dots and NOT `…`: `advanceWidth` prices printable ascii only, so an ellipsis
 * character has no advance and cannot be priced by any caller measuring the result.
 */
const clipTo = (text, cols) => {
  const s = String(text);
  if (cols <= 3) return s.slice(0, Math.max(0, cols));
  return s.length <= cols ? s : `${s.slice(0, cols - 3)}...`;
};

/** `key:\tvalue` lines into an object, which is the shape `/proc/<pid>/status` and `/proc/<pid>/fd/
 *  <n>` are both written in — `src/kernel/procfs.mjs` chose it so "grep needs no parser". */
function parseKeyed(text) {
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
  const waited = Number.isFinite(newestT) ? (newestT - record.t) : null;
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
  FD_KINDS, FD_END, WAITS_ON, NO_OBJECT, COLUMNS, colX,
  rowTop: (i) => ROWS_TOP + i * ROW_H,
  rowMid: (i) => ROWS_TOP + i * ROW_H + ROW_H / 2,
  rowTopAt: (i, scroll = 0) => ROWS_TOP + i * ROW_H - scroll,
  rowMidAt: (i, scroll = 0) => ROWS_TOP + i * ROW_H + ROW_H / 2 - scroll,
  rowAt: (yCss, scroll = 0) => Math.floor((yCss + scroll - ROWS_TOP) / ROW_H),
  firstRowAt: (scroll = 0) => Math.max(0, Math.floor(scroll / ROW_H)),
  maxRows: maxRowsFor,
  maxScroll: (n, hCss) => maxScrollFor(n, maxRowsFor(hCss)),
  /** Where the bottom band starts, given the live client height: the boundary a press is tested
   *  against to decide whether it is aimed at the list. */
  bandTopFor: (hCss) => hCss - FOOT_H - BAND_H,
  /** Which column a text run at `xCss` belongs to, by its resolved anchor, or `null`. The declared
   *  inverse of `colX`: a right-aligned cell's x is its anchor, so the match is exact. */
  columnOfX: (xCss, right) => COLUMNS.find((c) => Math.abs(colX(c, right) - xCss) < 0.5) || null,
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
  monoFit, clipTo, parseKeyed, parseTrace, makeLastSeen, accountFor, wchanText, rendezvous,
  treeOrder,
});

export function run(env) {
  const std = env.std;
  /* The long OPTIONS come off argv before `getopt`, which knows single letters only — a long option
   * reaching it is refused as an unknown `-`. `src/bin/top.mjs`, `src/bin/strace.mjs` and
   * `src/bin/files.mjs` strip theirs the same way. */
  let assumeEnter = false;
  let noPeers = false;
  let parkedOnly = false;
  const rest = [];
  let endOfOptions = false;
  const argv = (env.argv || []).slice(1).map(String);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!endOfOptions) {
      if (arg === "--") { endOfOptions = true; rest.push(arg); continue; }
      if (arg === "--assume-enter") { assumeEnter = true; continue; }
      if (arg === "--no-peers") { noPeers = true; continue; }
      if (arg === "--parked-only") { parkedOnly = true; continue; }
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

  const account = {
    program: NAME, win: 0, fd: 0, why: "",
    /* The sample's own cost, so the observer is answerable from the window rather than from this
       comment. `sampleCalls` is the floor — each `std.readFileText` is an open, at least one read
       and a close — and `fdLines` is the half of it the peer scan is responsible for. */
    samples: 0, sampleCalls: 0, fdLines: 0, fdSkipped: 0, fdBudget: 0, msPerFdRead: 0,
    /* The measured interval, which is what a figure per second would have to be divided by. It is
       published even though nothing here is a rate: the window says when it last looked, and a
       nominal `REFRESH_MS` would over-report by exactly the slip (constraint 333's shape). */
    intervalMs: 0,
    /* What the trace offered and what this reader kept. `missed` is the loss the ring cannot see:
       records that went past between two samples, with `dropped` still 0. */
    records: 0, mine: 0, minePct: 0, dropped: 0, missed: 0, undersized: 0, held: 0,
    /* The subject, as figures. `parked` is how many processes are in a call, `accounted` how many
       of those have a corroborated first argument, and `skew` how many held records named a
       different call than `syscall:` did — which is the ordinary consequence of reading the trace
       before `/proc` and is counted rather than hidden. */
    procs: 0, parked: 0, accounted: 0, unaccounted: 0, skew: 0, zombies: 0,
    /* The integrity figure. `calls` minus `replies` is the depth of a process's syscall channel and
       must be exactly 1 for a parked process and 0 for a running one. Anything else is a dispatch
       defect, not a reading (constraint 98's shape), so it is counted and drawn warm. */
    badDepth: 0,
    /* The rendezvous. `edges` is how many blocking relationships were derived, `joined` how many
       name both ends, and `incomplete` how many could not be completed because the descriptor scan
       was skipped or budgeted out. */
    edges: 0, joined: 0, incomplete: 0, resources: 0,
    /* The cursor and the view. */
    cursorPid: 0, rows: 0, scrollCss: 0, firstRow: 0, maxRows: ROWS_WANTED, paused: 0, pauses: 0,
    resurfaces: 0, refusedSurface: 0, clientW: 0, clientH: 0, dpr: 1,
    wheels: 0, wheelsCoalesced: 0, wheelPages: 0, clampTop: 0, clampEnd: 0,
    /* Which world this run is in, so a control that forgot its flag cannot read as a pass. */
    assumeEnter, noPeers, parkedOnly,
    selfPid: env.pid,
  };

  const made = env.win.create({
    title: "Wait channels", w: TABLE_W + 20, h: DEFAULT_H + 40,
    x: std.WIN_ORIGIN_X, y: std.WIN_ORIGIN_Y,
  });
  if (typeof made === "number") {
    return { exit: 2, ...account, why: `win_create: ${std.errnoName(made)}`, errno: -made };
  }
  account.win = made.win;
  account.fd = made.fd;
  /* The first surface is asked for at scale 1 and it has to be — `src/bin/top.mjs`' reason:
   * `win_surface` takes device px and the only route to the ratio is a `WEV_CLIENT` this window has
   * not had yet. The kernel initialises a client box to -1, so the page's first geometry report
   * raises the event and this is replaced within a frame. */
  const surf = env.win.surface(made.fd, TABLE_W, DEFAULT_H);
  if (surf < 0) {
    env.win.destroy(made.fd);
    return { exit: 3, ...account, why: `win_surface: ${std.errnoName(surf)}`, errno: -surf };
  }

  /* ── the sample: the state one reading produces ─────────────────────────────────────────── */

  const lastSeen = makeLastSeen();
  /** Every process row of the last sample, in tree order. */
  let rows = [];
  /** Resource key -> the descriptor rows found on it, which is what `rendezvous` joins. */
  let ends = new Map();
  /** The rendezvous lines of the last sample. */
  let edges = [];
  /** Whether the peer scan finished, which decides what the rendezvous may claim. */
  let peersComplete = false;
  /** The cursor is held by PID and NOT by row position. The table is re-read every second and a
   *  process that exits slides every row below it up by one, so a cursor held by position would
   *  name a different process a second later — `src/doc/top.txt`'s rule, and this window's verbs
   *  are reads rather than kills, so the cost is a reader following the wrong row. */
  let cursorPid = 0;
  let paused = false;
  let scroll = 0;

  let tableW = TABLE_W;
  let viewH = DEFAULT_H;
  /** Surface px per CSS px — the dpr, because `std.resurface` asks for exactly the client box in
   *  device px. */
  let S = 1;
  let maxRows = ROWS_WANTED;

  /** CSS px to surface px. The one place the factor is applied: a per-constant scaling is how two
   *  of them come to disagree (constraint 264's shape). */
  const px = (v) => Math.round(v * S);

  /** When the last sample was taken, in this process's agent. Declared above `sample`, which reads
   *  and writes it: a `let` referenced by an arrow above its own declaration is a temporal dead
   *  zone that `node --check` parses happily (constraint 301). */
  let lastSampleAt = 0;

  /** The rows the list shows: every process, or the parked ones under `--parked-only`. */
  const visible = () => (parkedOnly ? rows.filter((r) => r.acct.kind === "parked") : rows);

  const clamp = (v) => Math.min(Math.max(0, v), maxScrollFor(visible().length, maxRows));

  const setScroll = (v) => {
    scroll = v;
    account.scrollCss = scroll;
    account.firstRow = WCHAN_METRICS.firstRowAt(scroll);
  };

  const relayout = (wCss, hCss, dpr) => {
    tableW = Math.max(wCss, TABLE_W);
    viewH = hCss;
    S = dpr;
    maxRows = WCHAN_METRICS.maxRows(hCss);
    account.maxRows = maxRows;
    setScroll(clamp(scroll));
  };

  /**
   * One reading of the whole system. The trace first and the `/proc` walk second, which is
   * `src/bin/strace.mjs`' order and is what makes the skew above a known direction rather than an
   * unknown one: every held record is at least as old as every `syscall:` field read after it.
   *
   * `spent` is counted and NOT estimated. Each `std.readFileText` is an open, at least one read and
   * a close, so three is its floor — the number is labelled a floor in the man page rather than
   * dressed as exact.
   */
  const sample = (now) => {
    let spent = 0;
    account.intervalMs = account.samples ? now - lastSampleAt : 0;
    lastSampleAt = now;

    const traceText = std.readFileText(env, TRACE_PATH);
    spent += 3;
    if (typeof traceText === "number") return traceText;
    const trace = parseTrace(traceText);
    const absorbed = lastSeen.absorb(trace.rows);
    account.records = trace.rows.length;
    account.mine = trace.rows.filter((r) => r.pid === env.pid).length;
    account.minePct = trace.rows.length ? (account.mine / trace.rows.length) * 100 : 0;
    account.dropped = Number(trace.head.dropped || 0);
    account.undersized = Number(trace.head.undersized || 0);
    account.missed = absorbed.missed;
    /** The newest stamp in the trace, in the kernel's agent. Every duration below is measured
     *  against it, and never against this process's own clock. */
    const newestT = trace.rows.length ? trace.rows[trace.rows.length - 1].t : NaN;

    const names = std.listDir(env, "/proc");
    spent += 3;
    if (typeof names === "number") return names;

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
    account.rows = visible().length;
    if (!cursorPid && rows.length) {
      /* The cursor opens on the first parked process that is NOT this one, because that is the row
       * a reader opened this window to look at. This program is always parked — in the `read` it is
       * making to ask — so opening on it would open on the observer every time. */
      const first = visible().find((r) => r.acct.kind === "parked" && !r.mine)
        || visible()[0];
      if (first) cursorPid = first.pid;
    }
    account.cursorPid = cursorPid;
    setScroll(clamp(scroll));
    return 0;
  };

  /** The cursor's row, or null when the process it named has gone. */
  const cursorRow = () => visible().find((r) => r.pid === cursorPid) || null;

  const moveCursor = (delta) => {
    const list = visible();
    if (!list.length) return false;
    let at = list.findIndex((r) => r.pid === cursorPid);
    if (at < 0) at = 0;
    const to = Math.max(0, Math.min(list.length - 1, at + delta));
    if (to === at && list[at].pid === cursorPid) return false;
    cursorPid = list[to].pid;
    account.cursorPid = cursorPid;
    const top = to * ROW_H;
    if (top < scroll) setScroll(clamp(top));
    else if (top + ROW_H > scroll + maxRows * ROW_H) {
      setScroll(clamp(top + ROW_H - maxRows * ROW_H));
    }
    return true;
  };

  /* ── the paint ─────────────────────────────────────────────────────────────────────────────── */

  const paint = () => {
    const list = visible();
    const first = WCHAN_METRICS.firstRowAt(scroll);
    const shown = list.slice(first, first + maxRows + 1);
    const right = tableW - PAD;
    const hair = Math.max(1, px(1));
    const bandTop = WCHAN_METRICS.bandTopFor(viewH);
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

    for (const col of COLUMNS) {
      ops.push(...encodeTextRun(clipTo(col.head, col.max), {
        x: px(colX(col, right)), y: px(COLHEAD_Y), size: px(TEXT_PX - 1), rgba: HEAD_INK,
        flags: DLT_BOLD | DLT_MONO | (col.right ? DLT_RIGHT : 0),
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
        on: row.resourceKey || (row.acct.object && row.acct.object.means === "pid"
          ? `pid ${row.acct.object.a0}` : "") || (row.acct.kind === "parked" ? UNKNOWN_CELL : "-"),
        /* A park with no enter record carries no duration. Not a zero: `0.0` reads as an
         * instantaneous call, which is exactly the figure constraints 353 and 354 were written
         * about. A measured zero is a real reading and prints as one. */
        waited: row.acct.waited === null ? UNKNOWN_CELL : row.acct.waited.toFixed(1),
      };
      for (const col of COLUMNS) {
        ops.push(...encodeTextRun(clipTo(col.of(cell), col.max), {
          x: px(colX(col, right)), y: px(top + TEXT_DY), size: px(TEXT_PX - 1),
          rgba: col.head === "ON" || col.head === "WCHAN" ? ink : (ink === INK ? INK_DIM : ink),
          flags: DLT_MONO | (col.right ? DLT_RIGHT : 0),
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

    return env.win.draw(made.fd, ops);
  };

  /* ── the opening sample ──────────────────────────────────────────────────────────────────── */
  const opening = sample(performance.now());
  if (opening < 0) {
    env.win.destroy(made.fd);
    return {
      exit: 4, ...account, why: `first sample: ${std.errnoName(opening)}`, errno: -opening,
    };
  }
  paint();
  std.say(env, `${NAME}: win ${made.win}, ${account.parked} of ${account.procs} process(es) `
    + `parked, ${account.joined} of ${account.edges} relationship(s) joined\n`);
  std.say(env, `what a wait channel is, and what this refuses to show: ${std.docPathFor(NAME)}\n`);

  /* ── the loop ──────────────────────────────────────────────────────────────────────────────── */
  let lastWake = performance.now();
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
    if (!paused && performance.now() - lastSampleAt >= REFRESH_MS) {
      const r = sample(performance.now());
      if (r < 0 && r !== -EINTR) { why = `sample: ${std.errnoName(r)}`; break; }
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
        // A keysym first, because a keysym and a key's bytes are disjoint and exhaustive
        // (`keysymOf` in src/abi.mjs), so the byte reader below never sees an arrow.
        const sym = keysymOf(ev);
        if (sym) {
          const list = visible();
          if (sym === WKEY_DOWN) { if (moveCursor(1)) paint(); }
          else if (sym === WKEY_UP) { if (moveCursor(-1)) paint(); }
          else if (sym === WKEY_PAGE_DOWN) { if (moveCursor(maxRows)) paint(); }
          else if (sym === WKEY_PAGE_UP) { if (moveCursor(-maxRows)) paint(); }
          else if (sym === WKEY_HOME) { if (list.length && moveCursor(-list.length)) paint(); }
          else if (sym === WKEY_END) { if (list.length && moveCursor(list.length)) paint(); }
          continue;
        }
        const text = new TextDecoder().decode(keyBytesOf(ev));
        if (text === "q") { why = "the reader asked to quit"; break; }
        if (text === " ") {
          paused = !paused;
          account.paused = paused ? 1 : 0;
          account.pauses += 1;
          /* Resuming samples at once rather than waiting out the rest of the interval. The pause
           * costs this reader records the ring never dropped, and `missed` is what says so —
           * paying for it visibly is the honest behaviour (`src/bin/strace.mjs`' `toggleTail`). */
          if (!paused) lastSampleAt = 0;
          paint();
          continue;
        }
        if (text === "r") {
          const r = sample(performance.now());
          if (r < 0 && r !== -EINTR) { why = `sample: ${std.errnoName(r)}`; break; }
          paint();
        } else if (text === "p") {
          parkedOnly = !parkedOnly;
          account.parkedOnly = parkedOnly;
          account.rows = visible().length;
          setScroll(clamp(scroll));
          paint();
        }
      } else if (ev.type === WEV_WHEEL) {
        /* The aim is discarded, because this window has exactly one scrollable region —
         * `src/bin/top.mjs`' note and its reason. The deltas are surface px for a surfaced window,
         * so `/ S` is the same border `px` guards in the other direction; a `WWHEEL_PAGE` delta is
         * in pages and must NOT be divided. A coalesced record is a sum and is added whole, or a
         * fast gesture loses everything but its last notch. */
        const w = wheelAt(ev);
        const paged = (ev.mods & WWHEEL_PAGE) !== 0;
        account.wheels += 1;
        if (ev.mods & WWHEEL_COALESCED) account.wheelsCoalesced += 1;
        if (paged) account.wheelPages += 1;
        const by = paged ? w.dy * maxRows * ROW_H : w.dy / S;
        if (!by) continue;
        const want = scroll + by;
        const next = clamp(want);
        if (next !== want) {
          if (want < 0) account.clampTop += 1; else account.clampEnd += 1;
        }
        if (next === scroll) continue;
        setScroll(next);
        paint();
      } else if (ev.type === WEV_POINTER) {
        /* The pointer left, and it is the one record with no position (constraint 304). This window
         * lights no row on hover, so there is nothing to clear — the branch exists to keep the
         * leave out of the press test below, whose `mods` shape it does not match. */
        if (ev.mods & WPTR_LEAVE) continue;
        if (!(ev.mods & WPTR_DOWN)) continue;
        /* CSS pixels, and `rowAt` has no other unit. A `WEV_POINTER` carries surface px
         * (constraint 223) and this program's rows are CSS px. `std.cssPointAt` is the one
         * converter and it restores the sign too, which an inlined divide would not. */
        const at = std.cssPointAt(ev, S);
        if (WCHAN_METRICS.inTransport(at.x, at.y, tableW)) {
          paused = !paused;
          account.paused = paused ? 1 : 0;
          account.pauses += 1;
          if (!paused) lastSampleAt = 0;
          paint();
          continue;
        }
        if (at.y < ROWS_TOP || at.y >= ROWS_TOP + maxRows * ROW_H) continue;
        const list = visible();
        const hit = WCHAN_METRICS.rowAt(at.y, scroll);
        if (hit < 0 || hit >= list.length) continue;
        if (list[hit].pid !== cursorPid) {
          cursorPid = list[hit].pid;
          account.cursorPid = cursorPid;
          paint();
        }
      } else if (ev.type === WEV_CLIENT) {
        if (ev !== client) continue;
        const got2 = std.resurface(env, made.fd, ev);
        if (!got2.ok) {
          /* A refused surface does NOT close the window — `src/bin/top.mjs`' reason: `-ENOMEM` is
           * the surface budget and `-EINVAL` the ceiling, and both leave the previous surface in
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
        // Discarded. `WEV_RESIZE` carries cells and this program renders no cell grid; `WEV_CLIENT`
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
