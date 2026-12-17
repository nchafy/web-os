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

import { SEAM_SEED } from "/src/views/seams.mjs";
import { COL_SEED } from "/src/views/columns.mjs";
import {
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EINTR, EHOSTGONE,
  WEV_KEY, WEV_CLOSE, WEV_DESTROYED, WEV_RESIZE, WEV_FOCUS, WEV_POINTER, WEV_CLIENT, WEV_WHEEL,
  WPTR_DOWN, WPTR_LEAVE, WWHEEL_PAGE, WWHEEL_COALESCED,
  keyBytesOf, keysymOf, wheelAt,
  DL_CLEAR, DL_FILL_RECT, DL_STROKE_RECT, DL_CLIP, DLC_RESET,
  DLT_BOLD, DLT_MONO, DLT_RIGHT, encodeTextRun,
  DL_MAX_OPS, textOpCount, MONO_ADVANCE_PER_PX,
  SYS_NAME, unpackI64,
  F_SINK, F_FILE, F_PIPE_R, F_PIPE_W, F_TTY, F_WIN, F_SYNTH, F_TMP, F_PTY_M, F_DATA,
  REARM_MS, HB_MISS_LIMIT, HB_PERIOD_MS,
  SCHEME_DEFAULT,
  SIGUSR1, SIG_HANDLE,
} from "/src/abi.mjs";

import {
  CEILING_MS, DEFAULT_H, FD_KINDS, NAME, readSample,
  POLL_MS, REFRESH_MS, ROWS_WANTED,
  ROW_H, SCAN_SHARE, TABLE_W, TRACE_PATH,
  WCHAN_METRICS, accountFor, applyVerb, makeLastSeen, maxScrollFor,
  parseKeyed, parseTrace, pressVerb, releaseVerb, rendezvous, treeOrder, verbOf,
  visibleRows,
  render,
  bindPalette,
} from "/src/views/wchan.mjs";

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
    /* What a reader did to the seams, seeded rather than created on the first drag: a field a
       render reads and a reducer increments publishes NaN if it is absent, and a window draws
       "NaN" where a figure belongs. `src/views/seams.mjs` names them because it writes them. */
    ...SEAM_SEED,
    ...COL_SEED,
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
  /** The rows a reader can see. The filter is the view's `visibleRows`, so the cursor and the
   *  drawing index one list -- two filters is a cursor pointing into the wrong one. */
  const visible = () => visibleRows({ rows, parkedOnly });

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
  /* The reading is `readSample` in `src/views/wchan.mjs`; the cursor and the scroll are this
   * window's and stay here. A second window over the same readings keeps its own cursor. */
  const sampleCtx = {
    env, std, account, assumeEnter, noPeers, lastSeen,
    rows, ends, edges, peersComplete, lastSampleAt,
  };
  const sample = (now) => {
    sampleCtx.account = account;
    sampleCtx.lastSampleAt = lastSampleAt;
    const code = readSample(sampleCtx, now);
    ({ rows, ends, edges, peersComplete, lastSampleAt } = sampleCtx);
    if (code < 0) return code;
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

  /** One verb through the view's own reducer, which is the single definition of what a key or a
   *  press does to this view -- the unified inspector applies the same verbs to its own state.
   *  The locals are handed over and taken back, because `cursorPid`, `scroll`, `paused` and
   *  `parkedOnly` are `let` bindings an object cannot alias. */
  const navigate = (verb) => {
    const st = { rows, parkedOnly, paused, cursorPid, scroll, maxRows, account };
    const done = applyVerb(st, verb);
    ({ parkedOnly, paused, cursorPid, scroll } = st);
    if (done.resume) lastSampleAt = 0;
    return done;
  };

  /* ── the paint ─────────────────────────────────────────────────────────────────────────────── */

  /* The drawing is `render` in `src/views/wchan.mjs`: a total function of the record below that
   * performs no syscall. This is the ONE place a window fd meets it, which is what lets the
   * unified window draw the same picture into a window of its own. */
  /* The seam a reader has dragged, and whether it is held. A LIVING object and not a fresh literal
   * per press: `src/views/seams.mjs` makes a drag sticky by storing the held id, so a state rebuilt
   * each sample would grab the divider and forget it between two records. The view draws the
   * hairline whether or not this exists, so without it the divider would be drawn and would not
   * move -- a live-looking control that does nothing. */
  const seam = { seamOffset: {}, seamHeld: null, account };

  const paint = () => env.win.draw(made.fd, render({
    account, assumeEnter, cursorPid, cursorRow, edges, made, maxRows,
    noPeers, paused, px, rows, scroll, seamHeld: seam.seamHeld, seamOffset: seam.seamOffset,
    std, tableW, viewH, visible,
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
          const r = sample(performance.now());
          if (r < 0 && r !== -EINTR) { why = `sample: ${std.errnoName(r)}`; break; }
          paint();
          continue;
        }
        if (navigate(verb).changed) paint();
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
        /* A press OR a drag sample. `WPTR_DOWN` is on the down record only and a move with the
         * button still held carries `event.buttons` in `ev.c` (`pointerAt` in src/abi.mjs), so the
         * bit alone drops every motion sample -- a seam that cannot be dragged. The buttonless
         * record is the RELEASE, and it is the only thing that ends a sticky grab. */
        if (!(ev.mods & WPTR_DOWN) && !(ev.c | 0)) {
          const up = releaseVerb(seam);
          if (up && applyVerb(seam, up).changed) paint();
          continue;
        }
        /* CSS pixels, and `pressVerb` has no other unit. A `WEV_POINTER` carries surface px
         * (constraint 223) and this program's rows are CSS px. `std.cssPointAt` is the one
         * converter and it restores the sign too, which an inlined divide would not. */
        const at = std.cssPointAt(ev, S);
        /* The view says what the press hit -- the transport band or a row -- and the same reducer
         * applies it. This program does no hit testing of its own: a second reading of this view's
         * geometry is how a press lands on the neighbouring row (constraint 320's shape). */
        /* `seam` IS the state object here, carrying the view's own fields beside its two: the
         * reducer owns both, so a press on the divider and a press on a row come back as two verbs
         * from one call. Two state objects would mean two calls and a press answered twice. */
        const pressed = pressVerb(
          Object.assign(seam, { rows, parkedOnly, cursorPid, scroll, maxRows, tableW, viewH }),
          at.x, at.y, (ev.mods & WPTR_DOWN) !== 0);
        if (!pressed) continue;
        if (pressed.startsWith("seam")) {
          if (applyVerb(seam, pressed).changed) paint();
          continue;
        }
        if (navigate(pressed).changed) paint();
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

