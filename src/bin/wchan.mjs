// `wchan`: who is parked, in which call, and on whom — live, in a window.
//
// A userland client of `/proc` and `/dev/trace` with no privilege of its own: the same files `cat`
// reads. `top` prices what a process has cost and `xray` steps a frozen trace; neither answers what
// is blocked on what right now, which is this window's one subject.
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
} from "/src/abi.mjs";

import {
  CEILING_MS, DEFAULT_H, FD_KINDS, NAME,
  POLL_MS, REFRESH_MS, ROWS_TOP, ROWS_WANTED,
  ROW_H, SCAN_SHARE, TABLE_W, TRACE_PATH,
  WCHAN_METRICS, accountFor, makeLastSeen, maxScrollFor,
  parseKeyed, parseTrace, rendezvous, treeOrder,
  render,
} from "/src/views/wchan.mjs";

export function run(env) {
  const std = env.std;
  /* The long OPTIONS come off argv before `getopt`, which knows single letters only — a long option
   * reaching it is refused as an unknown `-`. `src/bin/top.mjs`, `src/bin/xray.mjs` and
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
   * `src/bin/xray.mjs`' order and is what makes the skew above a known direction rather than an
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
     *  against it, and never against this process's own clock.
     *
     *  A maximum and not the last row by seq, because `t` is not monotonic in seq order: `reply`
     *  stamps an exit with its call's ENTRY time (`src/kernel/kernel.mjs`), so an exit written now
     *  can carry a stamp older than an enter written before it, and exits are half the records.
     *  Taking `rows[rows.length - 1].t` let a long call's exit date the window, and a process that
     *  entered later and is still parked then drew a NEGATIVE `WAITED/ms`. `src/bin/syscount.mjs`
     *  already took the maximum for the same question, so the two siblings disagreed. */
    let newestT = NaN;
    for (const r of trace.rows) if (!(r.t <= newestT)) newestT = r.t;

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

  /* The drawing is `render` in `src/views/wchan.mjs`: a total function of the record below that
   * performs no syscall. This is the ONE place a window fd meets it, which is what lets the
   * unified window draw the same picture into a window of its own. */
  const paint = () => env.win.draw(made.fd, render({
    account, assumeEnter, cursorPid, cursorRow, edges, made, maxRows,
    noPeers, paused, px, rows, scroll, std, tableW, viewH, visible,
  }));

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
           * paying for it visibly is the honest behaviour (`src/bin/xray.mjs`' `toggleTail`). */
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

