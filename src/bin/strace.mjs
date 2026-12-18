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
//   the ring's `dropped`, this reader's `missed` between captures, and this history's own `trimmed`.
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
//                           dated from the window's start instead of having its figure withheld,
//                           which draws it as a 0.0 us call. Measured as the naive reading's real
//                           output in `bench/m32-strace/probe.mjs`.
//   strace --paused           open with the live tail STOPPED. History is captured once and does
//                           not grow until a reader presses space or the button on the title row.
//   strace --window N         A NEGATIVE CONTROL AND NOTHING ELSE: keep the newest N records of
//                           each reading, so this reader sits at a window's EDGE on demand. It is
//                           the only way to get there: a process cannot ask `/dev/trace` for a
//                           narrower limit. Widening the real window to 693 records (352) made
//                           every orphan clause depend on how busy the desktop happened to be, and
//                           `--negative naive-pairing` reported proving nothing over a tree it had
//                           correctly altered. N must be 2 or more.
//   strace --no-census        A NEGATIVE CONTROL AND NOTHING ELSE: the census omits `dropped` and
//                           `missed`, which is D7's own control — "a trace view that silently drops
//                           records shows a clean picture of a broken system"
//                           (`MILESTONES.md` §D7).
//
// KEYS are in `/usr/doc/strace.txt` (`std.docPathFor`), for the reason `top`'s are: a legend that
// can only be written in the space left over is a legend that will be wrong.
//
// The contract this program is written against is in src/bin/true.mjs.

import { SEAM_SEED } from "/src/views/seams.mjs";
import { COL_SEED } from "/src/views/columns.mjs";
import {
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EINTR, EHOSTGONE,
  WEV_KEY, WEV_CLOSE, WEV_DESTROYED, WEV_RESIZE, WEV_FOCUS, WEV_POINTER, WEV_CLIENT, WEV_WHEEL,
  WPTR_DOWN, WPTR_LEAVE, WWHEEL_PAGE, WWHEEL_COALESCED,
  keyBytesOf, keysymOf, wheelAt,
  DL_CLEAR, DL_FILL_RECT, DL_STROKE_RECT, DL_CLIP, DLC_RESET,
  DLT_BOLD, DLT_MONO, DLT_RIGHT, encodeTextRun,
  DL_MAX_OPS, textOpCount, MONO_ADVANCE_PER_PX, SYS_NAME, errName,
  SCHEME_DEFAULT,
  SIGUSR1, SIG_HANDLE,
} from "/src/abi.mjs";

import {
  CAPTURE_MS, CEILING_MS,
  DEFAULT_H, HISTORY_MAX, LEARN_BAND_H, LESSON_LEAD,
  LESSON_LINES, NAME, PAD,
  PLAIN_BAND_H, POLL_MS, ROWS_WANTED, ROW_H,
  STEPS_TOP, TABLE_W, TEXT_PX, TRACE_PATH,
  STRACE_METRICS, applyVerb, maxScrollFor, monoFit, pairCalls,
  pressVerb, procListAt, progOfIn, rememberProgs, verbOf,
  parseKeyed, parseTrace, readLessons, render,
  readAnatomy as viewReadAnatomy,
  capture as viewCapture,
  visibleIn,
  stateAt, wrap,
  bindPalette,
} from "/src/views/strace.mjs";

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
    /* What a reader did to the seams, seeded rather than created on the first drag: a field a
       render reads and a reducer increments publishes NaN if it is absent, and a window draws
       "NaN" where a figure belongs. `src/views/seams.mjs` names them because it writes them. */
    ...SEAM_SEED,
    ...COL_SEED,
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

  /* ── THE SNAPSHOT: FROZEN STATE ─────────────────────────────────────────────────────────────── */

  /** Every record of the last reading, oldest first. FROZEN between snapshots. */
  let records = [];
  /** `pairCalls`' per-record durations, aligned with `records` by index. */
  let tookAt = [];
  /** `pairCalls`' per-record first arguments, aligned the same way. An EXIT carries its call's
   *  `a0`, which its own record does not hold; everything else is `null`. */
  let arg0At = [];
  /** The trace header of the last reading, as served. */
  let traceHead = Object.create(null);
  /** pid → `/proc` facts as they were AT SNAPSHOT TIME. */
  let procs = new Map();
  /** pid → the program name, kept across snapshots. `procs` is replaced per sample and the
   *  record history is not, so this is what stops an exited process's rows reading `?`. */
  const progSeen = new Map();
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
  /* The filter is `visibleIn` in `src/views/strace.mjs`: `capture` needs the same answer about the
   * history it is producing, and two copies would be two answers to which row the cursor is on. */
  const visible = () => visibleIn(records, { mode, intoPid, filterPid });

  const clamp = (v) => Math.min(Math.max(0, v), maxScrollFor(visible().length, maxRows));
  /* The seams a reader has dragged, and whether one is held. The view draws the hairlines whether
   * or not this exists, so without it the dividers would be drawn and would not move -- a
   * live-looking control that does nothing. */
  const seam = { seamOffset: {}, seamHeld: null };
  /* Declared ABOVE `bandTop`, which closes over it: the entry point is at the bottom of the module
     but `relayout` runs on the first client event, so a declaration below the reader would be a
     temporal dead zone reached only once a window exists (constraint 301). */

  /** The bottom band's top edge, in CSS px, for the band this run is drawing, after whatever a
   *  reader has dragged. The offsets ride along for `src/bin/inspect.mjs`'s reason: a divider drawn
   *  where the default was while the hairline sits where the pointer left it is two answers to one
   *  boundary. */
  const bandTop = () => STRACE_METRICS.bottomTopFor(viewH, bandH, seam.seamOffset);
  /** The band the rows must clear, which is the drawn one and not the declared one -- the distance
   *  the divider moved from its default, through the clamped answer twice. `inspect`'s `relayout`
   *  carries why it is not the raw offset. */
  const drawnBandH = () => bandH
    + (STRACE_METRICS.bottomTopFor(viewH, bandH, {}) - bandTop());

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
    maxRows = STRACE_METRICS.maxRows(hCss, drawnBandH());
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

  /* ── THE ANATOMY PANE ──────────────────────────────────────────────────────────────────────────
   * The kernel structure the step's call touched, read out of `/proc`. The PATH comes from the
   * lesson's `reads:` field with `<pid>` substituted, so this program holds no map from a syscall to
   * a kernel structure — the corpus does, beside the prose that explains it. */
  let anatomy = { path: "", lines: [], errno: 0 };

  /* The reading is `readAnatomy` in `src/views/strace.mjs`. The record and the lesson are resolved
   * here, so the view is handed values and never a closure over this window's cursor. */
  const anatomyCtx = { env, std, account, mode, intoPid, anatomy };
  const readAnatomy = () => {
    anatomyCtx.record = records[step];
    anatomyCtx.lesson = lessonAt();
    anatomyCtx.mode = mode;
    anatomyCtx.intoPid = intoPid;
    anatomyCtx.anatomy = anatomy;
    anatomy = viewReadAnatomy(anatomyCtx);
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

  /** One verb through the view's own reducer, which is the single definition of what a key or a
   *  press does to this view -- the unified inspector applies the same verbs to its own state.
   *  The locals are handed over and taken back, because every one of them is a `let` binding an
   *  object cannot alias. `publish` and `readAnatomy` are performed HERE and not in the reducer:
   *  the first writes this program's account and the second is a `/proc` read, which is a
   *  capability `src/views/` may not hold. */
  const navigate = (verb, { down = true } = {}) => {
    const st = {
      records, step, mode, intoPid, filterPid, paneCursor, scroll, maxRows,
      pinnedSubject, lessonScroll, subjectOrder, tableW, bandTop: bandTop(), account,
      /* The seams ride in and the held id rides back out. `seamOffset` is mutated in place by the
         reducer, so the one object persists across calls; `seamHeld` is reassigned, so it is in
         the destructure below -- a sticky grab that was not copied back would be forgotten between
         two samples of one drag. */
      seamOffset: seam.seamOffset, seamHeld: seam.seamHeld, bandH, viewH,
    };
    const done = typeof verb === "function" ? verb(st, down) : applyVerb(st, verb);
    ({ step, mode, intoPid, paneCursor, scroll, pinnedSubject, lessonScroll } = st);
    seam.seamHeld = st.seamHeld;
    if (done.changed) publish();
    if (done.anatomy) readAnatomy();
    return done;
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
  /* The reading is `capture` in `src/views/strace.mjs`. It returns WHERE the cursor should go and
   * this applies it: a second window over the same readings keeps its own viewport. `publish` and
   * `readAnatomy` stay here too -- the first writes this window's account fields. */
  const captureCtx = {
    env, std, account, selfPid: env.pid,
    records, seenSeq, step, traceHead, tookAt, arg0At, procs, paneCursor,
  };
  const applyIntent = (intent) => {
    if (!intent) return;
    if (intent.kind === "hold") setScroll(clamp((intent.atAfter - intent.heldRow) * ROW_H));
    else if (intent.kind === "ensure") ensureVisible(intent.at);
    else if (intent.kind === "top") setScroll(0);
    else if (intent.kind === "bottom") {
      setScroll(clamp(maxScrollFor(intent.rows, maxRows)));
      setLessonScroll(0);
    } else if (intent.kind === "reclamp") setScroll(clamp(scroll));
  };
  const snapshot = ({ first = false } = {}) => {
    Object.assign(captureCtx, {
      mode, intoPid, filterPid, windowCap, naivePairing, selfPid: env.pid,
      scrollRow: Math.round(scroll / ROW_H),
      records, seenSeq, step, traceHead, tookAt, arg0At, procs, paneCursor,
    });
    const { code, intent } = viewCapture(captureCtx, { first });
    ({
      records, seenSeq, step, traceHead, tookAt, arg0At, procs, paneCursor,
    } = captureCtx);
    // BEFORE the next capture replaces `procs`: fold this sample's names into the memory, so a
    // process that exits between two samples keeps its name on every record it already issued.
    rememberProgs(progSeen, procs);
    if (code < 0) return code;
    applyIntent(intent);
    publish();
    readAnatomy();
    return 0;
  };

  /** A process's program name: this snapshot's, or the last snapshot that had one. The history
   *  outlives `procs`, so a name resolved against the live snapshot alone reads `?` for every
   *  record whose process has exited -- `rememberProgs` in `src/views/strace.mjs` carries why. */
  const progOf = (pid) => progOfIn(progSeen, procs, pid);

  /** The process list the pane draws and `enter` indexes — ONE definition, so the mark and the pid
   *  a drill-down takes cannot come apart. */
  /** The processes alive at the frozen step, in the order the pane draws them. The view's own
   *  `procListAt`, so the mark a reader sees, the pid a drill-down opens and the rows drawn
   *  are one list. */
  const procList = () => procListAt(records, step);

  /* ── THE PAINT ─────────────────────────────────────────────────────────────────────────────── */

  /* The drawing is `render` in `src/views/strace.mjs`: a total function of the
   * record below that performs no syscall. This is the ONE place a window fd meets it,
   * which is what lets the unified window draw the same picture into a window of its own.
   */
  const paint = () => env.win.draw(made.fd, render({
    account, anatomy, bandH, bandTop, filterPid, intoPid,
    learn, lessonAt, lessonScroll, lessons, made, maxRows,
    mode, noCensus, paneCursor, paused, pinnedSubject, procList,
    procs, progOf, px, records, scroll, seamHeld: seam.seamHeld, seamOffset: seam.seamOffset,
    selfPid: env.pid, std, step, tableW, tookAt, arg0At, viewH, visible,
  }));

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
        /* `q` is this PROGRAM's -- it ends a process, where the unified inspector hosting the same
         * view has a window to close. A keysym is tested first because a keysym and a key's bytes
         * are disjoint and exhaustive (`keysymOf` in src/abi.mjs), so the byte reader never sees
         * an arrow. Every other key is the view's, through its own `verbOf` and `navigate`. */
        if (!keysymOf(ev)) {
          const text = new TextDecoder().decode(keyBytesOf(ev));
          if (text === "q") { why = "the reader asked to quit"; break; }
        }
        const verb = verbOf(ev);
        if (!verb) continue;
        {
          const done = navigate(verb);
          if (done.tail) { toggleTail(); continue; }
          if (done.snapshot) {
            /* A NEW SNAPSHOT, WHICH IS THE ONLY THING IN THIS WINDOW THAT COSTS SYSCALLS. `missed`
             * will move if more than a window went by since the last one, which is the honest
             * record of a reader's own gap in history. */
            const r = snapshot();
            if (r < 0 && r !== -EINTR) { why = `${TRACE_PATH}: ${std.errnoName(r)}`; break; }
            paint();
            continue;
          }
          if (done.changed) paint();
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
        if (!(ev.mods & WPTR_DOWN) && !(ev.c | 0)) {
          /* The buttonless record is the RELEASE, and it is the only thing that ends a sticky seam
           * grab. It was a bare `continue`, which is right for every other target here: none of
           * them holds state across samples. */
          if (seam.seamHeld && navigate("seamDrop").changed) paint();
          continue;
        }
        /* CSS PIXELS, AND `rowAt` HAS NO OTHER UNIT. A `WEV_POINTER` carries SURFACE px
         * (constraint 223) and this program's rows are CSS px, so an undivided y picks the wrong
         * row by a margin that grows down the list. `std.cssPointAt` is the one converter and it
         * restores the sign too, which an inlined divide would not. */
        const at = std.cssPointAt(ev, S);
        /* The view says which of its four targets the press hit -- the transport, the timeline, the
         * process pane or a row -- and the same reducer applies it. This program does no hit
         * testing of its own: a second reading of this view's geometry is how a press lands on the
         * neighbouring row (constraint 320's shape). `down` separates a press from a held button
         * and only the transport reads it; `pressVerb`'s docstring carries why. */
        const down = (ev.mods & WPTR_DOWN) !== 0;
        const pressed = navigate((st) => {
          const verb = pressVerb(st, at.x, at.y, down);
          if (verb.startsWith("stepTo:") && at.y < STEPS_TOP) account.scrubs += 1;
          return verb ? applyVerb(st, verb) : { changed: false, anatomy: false, tail: false };
        }, { down });
        if (pressed.tail) { toggleTail(); continue; }
        if (pressed.changed) paint();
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

