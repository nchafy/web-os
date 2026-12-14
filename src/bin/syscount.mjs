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

import {
  CEILING_MS, DEFAULT_H, GRID_W, HEAD_H,
  NAME, POLL_MS, ROWS_WANTED, ROW_H,
  SAMPLE_MS, SORTS, SYSCOUNT_METRICS, TRACE_PATH,
  makeCounter, maxScrollFor, nextAvailableSort, parseTrace,
  render, statusOf,
} from "/src/views/syscount.mjs";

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

  /* The drawing is `render` in `src/views/syscount.mjs`: a total function of the
   * record below that performs no syscall. This is the ONE place a window fd meets it,
   * which is what lets the unified window draw the same picture into a window of its own.
   */
  const paint = () => env.win.draw(made.fd, render({
    account, counter, cursor, excludeSelf, fmt, gridW,
    made, maxRows, mib, noCensus, procRows, px,
    scroll, selfPid: env.pid, sortAt, table, viewH,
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

