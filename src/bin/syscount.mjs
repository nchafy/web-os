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
//   The open map is keyed by pid alone, which is a deliberate difference from `src/bin/strace.mjs`'
//   `(pid, nr)` join and is strictly more diagnostic. Both rest on the same fact — a process is
//   parked in the one call it issued (`src/libos/syscall.mjs`) — but a pid-keyed map can see a lost
//   exit, because a second enter for a pid that already has one open is evidence that the first
//   one's exit never arrived. A `(pid, nr)` map stores the second beside the first and reports
//   nothing. `--pair-by-nr` is that world.
//
//   A latency is wall time inside the call and not kernel service time. A blocking `read` on an
//   empty pipe is mostly a parked process. The service figure is `/proc/<pid>/status`' `kernelms`
//   and `top`'s `SYS%`; this is `syscount -L`'s quantity, and the two must never be read as one.
//
//   A duration that cannot be measured is withheld and counted, never rendered as `0` (constraints
//   353, 354). `TIMED` beside `COUNT` is what makes the latency columns' coverage a reading.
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
//   syscount --no-census      a negative control and nothing else: the trace ring buffer meter
//                             omits `overwritten` and the trace coverage meter omits its own
//                             `missed`, which is D7's own control.
//
// Keys are in `/usr/doc/syscount.txt`, for the reason `top`'s and `strace`'s are: a legend that can
// only be written in the space left over is a legend that will be wrong.
//
// The contract this program is written against is in src/bin/true.mjs.

import { SEAM_SEED } from "/src/views/seams.mjs";
import { COL_SEED } from "/src/views/columns.mjs";
import {
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EINTR, EHOSTGONE,
  WEV_KEY, WEV_CLOSE, WEV_DESTROYED, WEV_RESIZE, WEV_FOCUS, WEV_POINTER, WEV_CLIENT, WEV_WHEEL,
  WPTR_DOWN, WPTR_LEAVE, WWHEEL_PAGE, WWHEEL_COALESCED,
  keyBytesOf, keysymOf, wheelAt,
  DL_CLEAR, DL_FILL_RECT, DL_CLIP, DLC_RESET,
  DLT_BOLD, DLT_MONO, DLT_RIGHT, encodeTextRun,
  DL_MAX_OPS, textOpCount, MONO_ADVANCE_PER_PX, SYS_NAME,
  SCHEME_DEFAULT,
  SIGUSR1, SIG_HANDLE,
} from "/src/abi.mjs";

import {
  CEILING_MS, DEFAULT_H, GRID_W,
  NAME, POLL_MS, ROWS_WANTED, ROW_H,
  SAMPLE_MS, SORTS, SYSCOUNT_METRICS, TRACE_PATH,
  applyVerb, makeCounter, maxScrollFor, nextAvailableSort, parseTrace,
  glossColAt, pressVerb, releaseVerb, verbOf,
  render, statusOf, sample as viewSample,
  bindPalette,
} from "/src/views/syscount.mjs";

export function run(env) {
  const std = env.std;
  /* The long OPTIONS come off argv before `getopt`, which knows single letters only — a long option
   * Reaching it is refused as an unknown `-`. `src/bin/top.mjs`, `src/bin/files.mjs` and
   * `src/bin/strace.mjs` strip theirs the same way; `src/bin/term.mjs` is where the convention
   * comes from. */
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
    /* What a reader did to the seams, seeded rather than created on the first drag: a field a
       render reads and a reducer increments publishes NaN if it is absent, and a window draws
       "NaN" where a figure belongs. `src/views/seams.mjs` names them because it is what writes
       them. */
    ...SEAM_SEED,
    ...COL_SEED,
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
    procUnread: 0,
    /* The census history the band graphs, one entry per meter per sample. Declared absent and
       filled by `pushSeries` on the first sample, so the window's first frame draws four empty
       tracks and not four graphs of a reading nobody has taken. */
    series: null,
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
  /** Which column head the pointer is resting on, or -1. The gloss box is drawn from it and
   *  nothing else, so clearing it is how the box goes away. */
  let glossCol = -1;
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

  /** One verb through the view's own reducer, which is the single definition of what a key or a
   *  press does to this view -- the unified inspector applies the same verbs to its own state.
   *  The locals are handed over and taken back, because `cursor`, `sortAt`, `excludeSelf` and
   *  `scroll` are `let` bindings an object cannot alias. `table` is replaced wholesale by
   *  `rebuild`, so it is read in and never written back. */
  const navigate = (verb) => {
    const st = { table, cursor, sortAt, excludeSelf, scroll, maxRows, account };
    const done = applyVerb(st, verb);
    ({ cursor, sortAt, excludeSelf, scroll } = st);
    return done;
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

  /* The reading is `sample` in `src/views/syscount.mjs`. `rebuild()` stays here: it is the
   * window's ordering and cursor, and the reading must not reach them. */
  const sampleCtx = { env, std, account, counter, procRows, traceHead };
  const sample = () => {
    const code = viewSample(sampleCtx);
    ({ procRows, traceHead } = sampleCtx);
    if (code < 0) return code;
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

  /* The seams a reader has dragged, and the one being held. It is a LIVING object and not a fresh
   * literal per press, which is what the hit test below is handed: `src/views/seams.mjs` makes a
   * drag sticky by storing the held id, so a state rebuilt each sample would grab a seam and
   * forget it between two records. The view draws the hairlines whether or not this exists, so
   * without it the divider would be drawn and would not move -- a live-looking control that does
   * nothing, which this repo treats as the defect and not as a missing feature. */
  const seam = { seamOffset: {}, seamHeld: null, account };

  /* The drawing is `render` in `src/views/syscount.mjs`: a total function of the
   * record below that performs no syscall. This is the ONE place a window fd meets it,
   * which is what lets the unified window draw the same picture into a window of its own.
   */
  const paint = () => env.win.draw(made.fd, render({
    account, counter, cursor, excludeSelf, fmt, gridW,
    made, maxRows, mib, noCensus, procRows, px,
    scroll, seamHeld: seam.seamHeld, seamOffset: seam.seamOffset,
    selfPid: env.pid, sortAt, table, viewH, glossCol,
  }));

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
    /* One re-surface per drained batch, which is what `lastClientEvent` is for: `win_surface`
     * Destroys and rebuilds the canvas page-side, so re-surfacing per event pays a rebuild for
     * every intermediate size of a drag and throws all but the last away. */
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
        if (verb === "reread") {
          /* An immediate sample, and the timer is reset with it. Leaving `lastSample` alone would
           * Make the next timed sample arrive a fraction of a second later and publish a
           * `lastSampleMs` that describes neither interval. */
          const at = performance.now();
          account.lastSampleMs = at - lastSample;
          lastSample = at;
          sample();
          paint();
          continue;
        }
        if (verb === "zero") {
          /* The ring's own figures are *NOT* zeroed, and that is the point of the key: `written`
           * And `dropped` are the kernel's counters and this program does not own them. What `z`
           * clears is this table. A view that zeroed the ring's own meter too would be claiming the
           * kernel had forgotten something. */
          counter.zero();
          navigate(verb);
          sample();
          paint();
          continue;
        }
        {
          const done = navigate(verb);
          if (done.rebuild) { rebuild(); ensureVisible(cursor); }
          if (done.changed) paint();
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
        if (ev.mods & WPTR_LEAVE) {
          account.leaves += 1;
          // The gloss goes with the pointer. A box left behind by a pointer that has gone
          // is a box explaining a head nobody is on, and this record carries NO position,
          // so it cannot be resolved by hit-testing it (constraint 304).
          if (glossCol >= 0) { glossCol = -1; paint(); }
          continue;
        }
        /* A press OR a drag sample. `WPTR_DOWN` is set on the down record only and a move with
         * the button still held carries `event.buttons` in `ev.c` (`pointerAt` in src/abi.mjs), so
         * the bit alone drops every motion sample -- which is a seam that cannot be dragged. The
         * buttonless record is the RELEASE, and it is the only thing that ends a sticky grab. */
        if (!(ev.mods & WPTR_DOWN) && !(ev.c | 0)) {
          account.hovers += 1;
          const up = releaseVerb(seam);
          let moved = Boolean(up && applyVerb(seam, up).changed);
          /* The header gloss. A buttonless move is the only record that can say a pointer is
           * RESTING on a head, and this branch already receives every one of them -- so the
           * hover costs no new event, no new syscall and no second route from the page. The
           * view does the hit test (`glossColAt`); this holds the answer and repaints only when
           * it CHANGED, because a pointer sitting still delivers a sample per animation frame
           * and a repaint per sample is a draw storm over a window nothing moved in. */
          const was = glossCol;
          const at0 = std.cssPointAt(ev, S);
          glossCol = glossColAt(at0.x, at0.y, table, gridW, fmt);
          if (glossCol !== was) moved = true;
          if (moved) paint();
          continue;
        }
        /* CSS pixels, and `pressVerb` has no other unit. A `WEV_POINTER` carries surface px
         * (constraint 223) and this program's rows are CSS px, so an undivided y selects the wrong
         * row by a margin that grows down the table. `std.cssPointAt` is the one converter, and it
         * restores the sign too, which an inlined divide would not. */
        const at = std.cssPointAt(ev, S);
        /* The view says which row the press landed on, and the same reducer moves the cursor
         * there. This program does no hit testing of its own: a second reading of this view's
         * geometry is how a press selects the neighbouring row (constraint 320's shape). */
        /* `seam` IS the state object here, carrying the table's fields beside its own: the view's
         * reducer owns both, and a press on a divider and a press on a row come back as two verbs
         * from one call. Two state objects would mean two calls and a press answered twice. */
        const pressed = pressVerb(
          Object.assign(seam, { table, cursor, scroll, maxRows, tableW: gridW, viewH }),
          at.x, at.y, Boolean(ev.mods & WPTR_DOWN),
        );
        if (!pressed) continue;
        account.presses += 1;
        if (pressed.startsWith("seam")) {
          if (applyVerb(seam, pressed).changed) paint();
          continue;
        }
        if (navigate(pressed).changed) paint();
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

