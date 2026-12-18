// `inspect`: the four observability windows as one window, with a tab strip.
//
// The owner's ask: "i feel like these views should all be unified into one single app. that is,
// debugfs, arena, wchan, and strace." With `arena` removed and `syscount` added, the tabs are
// syscount, debugfs, wchan and strace -- and the four commands stay runnable, because the owner
// chose "keep them as commands, add the unified window". This is a second front door and not a
// replacement.
//
// It holds no picture and no reading of its own. Every tab's bytes are read by that view's own
// reader and drawn by that view's own `render`, so a subject has one definition and this program
// owns only the window, the loop and the cursor. The design is `docs/designs/unified-inspector.md`.
//
// Why a tab strip and not four child processes: a window fd is inherited across `spawn` and
// `winOf` applies no owner test, so a child really could draw into this window -- but parent and
// child would then both read one event queue and race for the tab keys, with no route from a
// window event to a child except a pipe. The extraction is the simpler runtime contract.
//
// USAGE
//
//   inspect              open on the syscount tab
//   inspect -t <id>      open on a named tab: syscount, debugfs, wchan or strace
//   inspect -c MS        MS is how long an idle window stays open
//
// KEYS
//
//   Tab / Shift+Tab      the next or previous tab
//   1 2 3 4              that tab directly
//   Up Down PgUp PgDn    scroll the active tab's list
//   Home End             its ends
//   r                    re-read the active tab now
//   q                    close
//
// The contract this program is written against is in src/bin/true.mjs.

import {
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EINTR, EHOSTGONE,
  WEV_KEY, WEV_CLOSE, WEV_DESTROYED, WEV_RESIZE, WEV_FOCUS, WEV_POINTER, WEV_CLIENT, WEV_WHEEL,
  WPTR_DOWN, WPTR_LEAVE, WWHEEL_PAGE, WWHEEL_COALESCED,
  WKEY_UP, WKEY_DOWN, WKEY_HOME, WKEY_END, WKEY_PAGE_UP, WKEY_PAGE_DOWN,
  keyBytesOf, keysymOf, wheelAt,
  DL_FILL_RECT, DL_CLIP, DLC_RESET,
  DLT_BOLD, DLT_CENTER, DLT_MONO, clipTo, encodeTextRun, monoFit, textOpCount,
  DL_MAX_OPS,
  SCHEME_DEFAULT,
  SIGUSR1, SIG_HANDLE,
} from "/src/abi.mjs";

import { SEAM_SEED } from "/src/views/seams.mjs";
import { COL_SEED } from "/src/views/columns.mjs";
import * as SYSCOUNT from "/src/views/syscount.mjs";
import * as DEBUGFS from "/src/views/debugfs.mjs";
import * as WCHAN from "/src/views/wchan.mjs";
import * as STRACE from "/src/views/strace.mjs";

const NAME = "inspect";
const CEILING_MS = 120000;
const POLL_MS = 120;
const REFRESH_MS = 1000;

/* The strip's colours come from the views' own published palette rather than from five new
 * literals -- `VIEW_INK` in `src/views/strace.mjs`, which the four views' colour names agree with.
 *
 * THEY ARE READ WHERE THEY ARE DRAWN AND NEVER HOISTED TO MODULE SCOPE. A scheme is a setting, so
 * `VIEW_INK` is rebuilt whenever the view rebinds its palette; five `const`s read once at load
 * would pin the strip to whichever scheme this process started in and draw it beside panes that
 * had moved, with nothing raised anywhere. `stripOps` is a function body, so the read costs
 * nothing a repaint does not already pay. */

/** The strip's own geometry, in CSS px. */
const STRIP_H = 26;
const TAB_PAD = 10;
const TAB_GAP = 2;
const LABEL_PX = 11;
/* The label's own top, derived and never a nudge from the strip's bottom edge. `DL_TEXT`'s `y` is
 * the TOP of the glyph box and not its baseline (`textBaseline = "top"` in src/wm/surface.mjs), so
 * a y measured up from the bottom puts the box below the strip: `STRIP_H - 8` drew the labels at
 * 18..29 of a 26 px band and every one of them lost its bottom third, descenders first. */
const LABEL_DY = Math.round((STRIP_H - LABEL_PX) / 2);

/**
 * What the strip costs a batch, derived from what it draws rather than counted by hand.
 *
 * It matters because a view's row cap spends the whole of `DL_MAX_OPS` by construction, and a
 * batch one op over the limit draws nothing at all rather than clipping (constraint 293). The
 * reserve is passed to each view's `rowsCapWith`, so the table gives these ops up instead.
 */
/* A tab label is clipped to `LABEL_MAX` glyphs however wide the window is, so the cap is DERIVED
 * from the labels rather than set beside them: 10 was hand-written and happened to be the length of
 * the longest label at the time, which made it invisible until a label grew. The declaration sits
 * here and not in the geometry block above because `TABS` is what it reads, and `STRIP_OPS` must be
 * recomputed from it -- a text run packs 20 code points per record, so a label under that costs the
 * same ops as a one-glyph one and the budget does not move. */

/**
 * The tabs, as data. Adding one is a row here plus a view module, never a branch below.
 *
 * `seed` is the account fields that view ACCUMULATES rather than assigns -- derived by scanning
 * each view for `account.x +=`, because a reader that increments an absent field publishes NaN and
 * a window draws "NaN" at its reader where a figure belongs. `stepCalls` and `lastSampleMs` are
 * read by a render and written by no reader, so they are seeded for the same reason.
 */
const TABS = Object.freeze([
  Object.freeze({
    id: "syscount",
    /* The name this program's own window already carries (`src/bin/syscount.mjs`'s `win_create`),
       in the strip's lower case. The reading is what the kernel is spending itself on, which is
       wider than a count per call: the pane names who is inside a call right now. */
    label: "kernel activity",
    view: SYSCOUNT,
    metrics: SYSCOUNT.SYSCOUNT_METRICS,
    /* The module constant this view's own width floors at. Named per row because it is not one
       name: syscount publishes `GRID_W` -- a table plus a pane plus their gap -- where the other
       three publish `TABLE_W`, so reading `view.TABLE_W` for all four makes `Math.max(wCss,
       undefined)` NaN for this one, and a NaN width hit-tests nothing and draws nothing. */
    minW: SYSCOUNT.GRID_W,
    /* `series` is the census history the band graphs, declared here as absent rather than left to
       `pushSeries` to create. The seed is frozen and the account is a copy of it, so a key the seed
       does not name is a key `src/views/syscount.mjs` adds to the copy on its first sample -- which
       works, and leaves nothing in this file saying the account carries a history at all. */
    seed: Object.freeze({
      procReadFailures: 0, procUnread: 0, samples: 0, totalCalls: 0, lastSampleMs: 0,
      series: null,
    }),
  }),
  Object.freeze({
    id: "debugfs",
    label: "filesystem metadata",
    view: DEBUGFS,
    metrics: DEBUGFS.DEBUGFS_METRICS,
    minW: DEBUGFS.TABLE_W,
    seed: Object.freeze({ reads: 0 }),
  }),
  Object.freeze({
    id: "wchan",
    label: "wait channels",
    view: WCHAN,
    metrics: WCHAN.WCHAN_METRICS,
    minW: WCHAN.TABLE_W,
    seed: Object.freeze({ samples: 0 }),
  }),
  Object.freeze({
    id: "strace",
    label: "syscall trace",
    view: STRACE,
    metrics: STRACE.STRACE_METRICS,
    minW: STRACE.TABLE_W,
    /* The height of the bottom band this window DRAWS, and the one number both the row count and
       the band's own top edge are derived from. `strace` has two bands -- `--learn`'s tall lesson
       band and the plain one -- and `maxRows` defaults to the LEARN band, which is the taller.
       This window draws the plain band and asked for the row count with no argument, so it fitted
       35 rows under a 176 px band and then drew a 26 px one: 10 rows' worth of blank paper under
       the last call, measured at 880 CSS px of window. A tab with no band leaves this absent and
       the view's own default stands.

       Two heights, because `--learn` draws the OTHER band and the spec is frozen at module load.
       `bandHOf` picks between them per run, and the pair is here rather than a flag inside the view
       for the same reason the single figure was: the row count, the band's top edge and the seam's
       own default are all derived from it, so a window drawing one band and declaring the other is
       three wrong numbers from one field. */
    bandH: STRACE.PLAIN_BAND_H,
    learnBandH: STRACE.LEARN_BAND_H,
    seed: Object.freeze({
      captureCalls: 0, cursorTrimmed: 0, missed: 0, snapshots: 0, trimmed: 0, stepCalls: 0,
    }),
  }),
]);

const LABEL_MAX = Math.max(...TABS.map((t) => t.label.length));
const STRIP_OPS = 2 + 4 * (1 + textOpCount(LABEL_MAX));

/** Where each tab button sits, in CSS px, given the strip's width. One definition, two readers:
 *  the drawing and the hit test, which is `tabAt`'s declared inverse. */
export function tabBoxes(wCss) {
  const each = Math.max(40, Math.floor((wCss - TAB_GAP * (TABS.length - 1)) / TABS.length));
  return TABS.map((t, i) => ({
    id: t.id, label: t.label, x: i * (each + TAB_GAP), w: each,
  }));
}

/** Which tab a press at `xCss` is aimed at, or -1. The declared inverse of `tabBoxes`. */
export function tabAt(xCss, wCss) {
  const boxes = tabBoxes(wCss);
  for (let i = 0; i < boxes.length; i += 1) {
    if (xCss >= boxes[i].x && xCss < boxes[i].x + boxes[i].w) return i;
  }
  return -1;
}

/** The height the active view may draw into, given a client box: the box less the strip, floored.
 *  One definition, read by `run`'s own `viewHOf` and published on `INSPECT_METRICS` so a driver
 *  reads the same number the renderer did. */
const viewHFor = (hCss) => Math.max(40, hCss - STRIP_H);

export const INSPECT_METRICS = Object.freeze({
  STRIP_H, STRIP_OPS, TAB_PAD, TAB_GAP, LABEL_MAX, REFRESH_MS, POLL_MS, CEILING_MS,
  TAB_IDS: Object.freeze(TABS.map((t) => t.id)),
  tabBoxes,
  tabAt,
  /** The strip's top edge for a client box of `hCss`, which is what a press is tested against. */
  stripTopFor: (hCss) => hCss - STRIP_H,
  /** The height the active view may draw into, which is NOT the client box: the strip takes a band
   *  off the bottom. Published because a driver outside the process cannot otherwise work out
   *  which `viewH` a view was rendered at, and every y a view derives from its own height -- a
   *  bottom-anchored band, a footer line -- is wrong by exactly the strip if it guesses the client
   *  box instead. `bench/inspect/probe.py` sampled the census stack 52 device px low that way,
   *  found no text at any baseline it wanted, and reported the stack missing. */
  viewHFor,
});

export function run(env) {
  const std = env.std;
  let openAt = 0;
  const rest = [];
  let endOfOptions = false;
  /* ONE flag for every tab that has a learning mode, and not one per tab. The trace tab's lesson
     band and the metadata tab's two fact views are the same decision -- prose explaining the
     mechanism rather than a reading of the live system -- so a reader who wants one wants both, and
     two flags would make the window's mode a per-tab property nothing on screen could show. */
  let learn = false;
  const argv = (env.argv || []).slice(1).map(String);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!endOfOptions && arg === "--") { endOfOptions = true; rest.push(arg); continue; }
    if (!endOfOptions && arg === "--learn") { learn = true; continue; }
    rest.push(arg);
  }
  const { flags, bad } = std.getopt(rest, "c:t:");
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
  if (flags.t !== undefined) {
    openAt = TABS.findIndex((t) => t.id === flags.t);
    if (openAt < 0) {
      const names = TABS.map((t) => t.id).join(", ");
      return {
        exit: std.complain(env, NAME, null, `no such tab: ${flags.t} (have ${names})`,
          std.EXIT_USAGE),
      };
    }
  }

  const account = {
    program: NAME, win: 0, fd: 0, why: "",
    /* Which tab is drawn and how often a reader moved, so a driver outside the process can assert
       the strip did something rather than photograph it. */
    tab: TABS[openAt].id, tabIndex: openAt, switches: 0, reads: 0, refusedReads: 0,
    /* What the strip costs and what it left the table, which is the reserve actually taken. */
    stripOps: STRIP_OPS, rowsCapReserved: 0, lastOps: 0, overBudget: 0,
    clientW: 0, clientH: 0, dpr: 1, resurfaces: 0, refusedSurface: 0,
    wheels: 0, scrollCss: 0,
    /* How many keys and presses the ACTIVE VIEW answered, as against the strip's own two.
       A window that draws four views' legends owes a reader a count of what it routed. */
    verbs: 0, viewPresses: 0,
  };

  const made = env.win.create({
    title: "Inspector", w: 900, h: 600, x: std.WIN_ORIGIN_X, y: std.WIN_ORIGIN_Y,
  });
  if (typeof made === "number") {
    return { exit: 2, ...account, why: `win_create: ${std.errnoName(made)}`, errno: -made };
  }
  account.win = made.win;
  account.fd = made.fd;
  /* Asked for at scale 1 for `src/bin/top.mjs`' reason: `win_surface` takes device px and the only
   * route to the ratio is a `WEV_CLIENT` this window has not had yet. */
  const surf = env.win.surface(made.fd, 900, 600);
  if (surf < 0) {
    env.win.destroy(made.fd);
    return { exit: 3, ...account, why: `win_surface: ${std.errnoName(surf)}`, errno: -surf };
  }

  let wCss = 900;
  let hCss = 600;
  let S = 1;
  const px = (v) => Math.round(v * S);
  /** The height the active view may draw into: the client box less the strip. */
  const viewHOf = () => viewHFor(hCss);

  /* ── per-tab state ─────────────────────────────────────────────────────────────────────────
   * One object per tab, each holding exactly what that view's reader writes back and what its
   * render reads. The cursor and the scroll are per tab on purpose: switching away and back is the
   * same window, so a reader expects to find their place.
   */
  const tabs = TABS.map((t) => ({
    spec: t,
    account: {
      program: t.id, win: made.win, fd: made.fd, why: "",
      ...t.seed, ...SEAM_SEED, ...COL_SEED,
    },
    scroll: 0,
    maxRows: 1,
    read: 0,
    lastErrno: 0,
    /* The seams a reader has dragged on THIS tab, and the one being held. Per tab for the cursor's
       reason: switching away and back is the same window, so a reader expects to find the layout
       they left. `seamOffset` is a displacement from each view's derived default, so a window
       resized while another tab was in front still moves this one's seams. */
    seamOffset: {},
    seamHeld: null,
  }));

  /* Each block below names the fields that view's OWN `applyVerb` reads and writes, so the tab
   * object IS the state object the reducer is handed. The alternative -- building a per-tab state
   * from a mapping here -- would be a second description of what each view's state is, one layer
   * away from the reducer that defines it.
   */

  /* syscount's own state. */
  const sc = tabs[0];
  sc.counter = SYSCOUNT.makeCounter({ selfPid: env.pid, naiveLatency: false, pairByNr: false });
  sc.fmt = { zeroUntimed: false };
  /** Which column head the pointer is resting on, or -1. The gloss box is drawn from this
   *  and nothing else, so clearing it is how the box goes away. */
  sc.glossCol = -1;
  sc.table = [];
  sc.procRows = [];
  sc.traceHead = Object.create(null);
  sc.sortAt = 0;
  sc.cursor = 0;
  sc.excludeSelf = false;
  sc.mib = (b) => (b / (1024 * 1024)).toFixed(1);

  /* debugfs' own state. */
  const dbg = tabs[1];
  dbg.facts = Object.create(null);
  dbg.rowsByView = Object.create(null);
  dbg.viewAt = 0;
  dbg.cursorByView = Object.create(null);
  dbg.root = "/";
  dbg.walkMax = DEBUGFS.WALK_MAX;
  for (const v of DEBUGFS.VIEWS) dbg.cursorByView[v.id] = 0;

  /* wchan's own state. */
  const wc = tabs[2];
  wc.lastSeen = WCHAN.makeLastSeen();
  wc.rows = [];
  wc.ends = new Map();
  wc.edges = [];
  wc.peersComplete = false;
  wc.cursorPid = 0;
  wc.lastSampleAt = 0;
  wc.parkedOnly = false;
  /* The same fact for `wchan`: its header draws `> live` or `|| paused`, and the timed read below
   * tests this field, so the two cannot disagree. */
  wc.paused = false;

  /* strace's own state. */
  const xr = tabs[3];
  xr.lessons = STRACE.readLessons(env);
  xr.records = [];
  xr.procs = new Map();
  /** pid -> the program name, kept across snapshots, so an exited process's rows keep theirs. */
  xr.progSeen = new Map();
  xr.step = 0;
  xr.tookAt = [];
  xr.arg0At = [];
  xr.seenSeq = -1;
  xr.paneCursor = 0;
  xr.anatomy = { path: "", lines: [], errno: 0 };
  xr.lessonScroll = 0;
  xr.first = true;
  xr.mode = "steps";
  xr.intoPid = 0;
  xr.filterPid = 0;
  /* NOT `true`. The banner drew `|| paused` while this loop re-read on its timer every second,
   * which is a window asserting a freeze it is not performing -- the same class of defect the views
   * exist to prevent. `paused` is now the state the pause verb toggles AND the state the timed read
   * tests, so the mark and the behaviour are one fact. */
  xr.paused = false;
  xr.pinnedSubject = "";
  xr.subjectOrder = [...xr.lessons.bySubject.keys()].sort();

  const active = () => tabs[account.tabIndex];

  /** The bottom band's top edge for a tab that draws one, in CSS px, or 0 for a tab that does not.
   *  One definition, read by the drawing and by `pressVerb`'s process-pane bound. */
  /* The offsets ride along, so a dragged band moves the rows fitted under it. Without them the
     seam would be drawn where a reader put it and the step list would still end where the default
     was -- a divider that moves and divides nothing. */
  /** Which band a tab DRAWS on this run: the learning one where the mode has one, the plain one
   *  otherwise, and nothing for a tab with no band at all. */
  const bandHOf = (tab) => (learn && tab.spec.learnBandH ? tab.spec.learnBandH : tab.spec.bandH);

  const bandTopOf = (tab) => (bandHOf(tab)
    ? tab.spec.metrics.bottomTopFor(viewHOf(), bandHOf(tab), tab.seamOffset)
    : 0);

  /** The row cap this window leaves each view, with the strip's ops already given up. */
  const capFor = (tab) => {
    const cap = tab.spec.view.rowsCapWith(STRIP_OPS);
    account.rowsCapReserved = cap;
    return cap;
  };

  const relayout = () => {
    for (const tab of tabs) {
      /* The band the rows are fitted under is the band that is DRAWN. `bandTopOf` already passed
         the plain band's height and this call passed nothing, so the two disagreed by 150 px --
         the same defect as the hit test reading a different width from the drawing, one axis
         over. A tab with no band passes `undefined` and gets its view's own default. */
      /* ...and the band that is drawn is the band after a reader has DRAGGED it, which the spec's
         own height cannot say. The rows are fitted under the divider, so a band dragged up must
         cost rows and one dragged down must pay them back. Derived as the distance the divider
         moved from its default, through the view's own clamped answer twice rather than by
         subtracting the raw offset: the seam clamps at both floors, so an offset of -400 on a short
         window moves the divider less than 400 and rows fitted to the raw figure would end short of
         it. An empty offset makes the two calls equal and the band the spec's. */
      const bandH = bandHOf(tab)
        ? bandHOf(tab) + (tab.spec.metrics.bottomTopFor(viewHOf(), bandHOf(tab), {})
          - bandTopOf(tab))
        : bandHOf(tab);
      const want = tab.spec.metrics.maxRows(viewHOf(), bandH);
      tab.maxRows = Math.max(1, Math.min(want, capFor(tab)));
      /* The width and the band a hit test reads, on the tab itself.
       *
       * `pressVerb` is handed the tab object, so every width-dependent target it tests -- the
       * transport button, the timeline track, the process pane -- is positioned from these. They
       * were computed only inside `stateFor`, where the DRAWING reads them, so the two views fell
       * back to their own module `TABLE_W` and hit-tested 140 px left of what was drawn: the
       * drawn transport answered nothing and blank chrome beside it toggled the tail. `bandTop` was
       * worse, because `pressVerb` defaults it to 0 and `y < 0` is never true, so the process pane
       * took no press at all. One assignment per relayout, beside the row cap, because a default
       * inside the view turns a field the host forgot into a plausible wrong number. */
      tab.tableW = Math.max(wCss, tab.spec.minW);
      /* The height a seam's own bound is resolved against, published for `tableW`'s reason: a
         horizontal seam's floor is derived from the client box, and `pressVerb` is handed the tab
         and not the client. Undefined here would default to the view's design height, which is a
         seam hit-tested at a y the window does not have. */
      tab.viewH = viewHOf();
      /* WHICH band is drawn, published for the same reason and found the same way. A horizontal
         seam's default is the band's own height, so a view handed no `bandH` falls back to the
         LEARN band and hit-tests the divider 148 px above the hairline it drew -- the trace tab's
         band looked draggable and the grab zone was up in the step rows. Measured at viewH 538:
         drawn 494, hit-tested 346. `bandTop` above already passed the right band, which is what
         made this one invisible: the DRAWING was right in both axes and only the press was lost. */
      tab.bandH = bandHOf(tab);
      tab.bandTop = bandTopOf(tab);
    }
  };
  relayout();

  /* ── the readings ──────────────────────────────────────────────────────────────────────────
   * Each tab's reader is that view's own. This program composes none of them: a second
   * composition would be a second answer to the question the view already answers.
   */
  const readSyscount = () => {
    const ctx = {
      env, std, account: sc.account, counter: sc.counter,
      procRows: sc.procRows, traceHead: sc.traceHead,
    };
    const code = SYSCOUNT.sample(ctx);
    sc.procRows = ctx.procRows;
    sc.traceHead = ctx.traceHead;
    if (code < 0) return code;
    rebuildSyscount();
    return 0;
  };

  /** The one place syscount's table is built here, for `rebuild`'s reason in
   *  `src/bin/syscount.mjs`: the row count, the cursor's clamp and the pixels come out of one call
   *  and cannot disagree. The sort is RE-RESOLVED every time, because what a column can answer is a
   *  property of the table and changes under a running window -- a sample that first observes a
   *  timed call makes the latency order available, and a `z` can take it away again. */
  const rebuildSyscount = () => {
    sc.table = sc.counter.rows({ excludeSelf: sc.excludeSelf });
    sc.sortAt = SYSCOUNT.nextAvailableSort(sc.sortAt, sc.table);
    sc.table.sort(SYSCOUNT.SORTS[sc.sortAt].cmp);
    sc.cursor = sc.table.length ? Math.min(Math.max(0, sc.cursor), sc.table.length - 1) : 0;
    sc.account.rows = sc.table.length;
    sc.account.cursorRow = sc.table.length ? sc.cursor : -1;
    sc.account.cursorCall = sc.table.length ? sc.table[sc.cursor].name : "";
    sc.account.sort = SYSCOUNT.SORTS[sc.sortAt].id;
    sc.account.sortLabel = SYSCOUNT.SORTS[sc.sortAt].label;
    sc.account.excludeSelf = sc.excludeSelf ? 1 : 0;
  };

  const readDebugfs = () => {
    const ctx = {
      env, std, account: dbg.account, root: dbg.root, noWalk: false,
      walkMax: dbg.walkMax, assumeNames: false,
      facts: dbg.facts, rowsByView: dbg.rowsByView,
    };
    DEBUGFS.reread(ctx);
    dbg.facts = ctx.facts;
    dbg.rowsByView = ctx.rowsByView;
    return 0;
  };

  const readWchan = (now) => {
    const ctx = {
      env, std, account: wc.account, assumeEnter: false, noPeers: false, lastSeen: wc.lastSeen,
      rows: wc.rows, ends: wc.ends, edges: wc.edges,
      peersComplete: wc.peersComplete, lastSampleAt: wc.lastSampleAt,
    };
    const code = WCHAN.readSample(ctx, now);
    wc.rows = ctx.rows;
    wc.ends = ctx.ends;
    wc.edges = ctx.edges;
    wc.peersComplete = ctx.peersComplete;
    wc.lastSampleAt = ctx.lastSampleAt;
    if (code < 0) return code;
    if (!wc.cursorPid && wc.rows.length) {
      const first = wc.rows.find((r) => r.acct.kind === "parked" && !r.mine) || wc.rows[0];
      if (first) wc.cursorPid = first.pid;
    }
    wc.account.cursorPid = wc.cursorPid;
    return 0;
  };

  const readStrace = () => {
    const ctx = {
      env, std, account: xr.account, mode: xr.mode, intoPid: xr.intoPid,
      filterPid: xr.filterPid,
      windowCap: 0, naivePairing: false, selfPid: env.pid,
      scrollRow: Math.round(xr.scroll / xr.spec.metrics.ROW_H),
      records: xr.records, seenSeq: xr.seenSeq, step: xr.step, traceHead: xr.traceHead,
      tookAt: xr.tookAt, arg0At: xr.arg0At, procs: xr.procs, paneCursor: xr.paneCursor,
    };
    const { code, intent } = STRACE.capture(ctx, { first: xr.first });
    xr.records = ctx.records;
    xr.seenSeq = ctx.seenSeq;
    xr.step = ctx.step;
    xr.traceHead = ctx.traceHead;
    xr.tookAt = ctx.tookAt;
    xr.arg0At = ctx.arg0At;
    xr.procs = ctx.procs;
  // The names, before the next capture replaces the snapshot they came from. See
  // `rememberProgs` in `src/views/strace.mjs`: the record history outlives `procs`.
  STRACE.rememberProgs(xr.progSeen, xr.procs);
    xr.paneCursor = ctx.paneCursor;
    if (code < 0) return code;
    /* The intent is applied here, which is the whole point of its being a value: this window's
     * viewport is its own and the view knows nothing about it. */
    if (intent && intent.kind === "bottom") {
      xr.scroll = maxScrollOf(xr);
      xr.lessonScroll = 0;
    } else if (intent && intent.kind === "top") {
      xr.scroll = 0;
    } else if (intent && intent.kind === "hold") {
      xr.scroll = clampOf(xr, (intent.atAfter - intent.heldRow) * xr.spec.metrics.ROW_H);
    } else {
      xr.scroll = clampOf(xr, xr.scroll);
    }
    xr.first = false;
    readStraceAnatomy();
    return 0;
  };

  /** The anatomy of the record under the step, re-read. A `/proc` read, which is why
   *  `src/views/strace.mjs`' reducer hands it back rather than performing it. Called from the
   *  capture and from every verb that moved the step, so the band below the table describes the row
   *  the cursor is actually on. */
  const readStraceAnatomy = () => {
    xr.anatomy = STRACE.readAnatomy({
      env, std, account: xr.account, record: xr.records[xr.step] || null,
      lesson: lessonOf(), mode: xr.mode, intoPid: xr.intoPid, anatomy: xr.anatomy,
    });
  };

  const lessonOf = () => {
    const r = xr.records[xr.step];
    return r ? xr.lessons.byNr.get(r.nr) || null : null;
  };

  const READERS = [readSyscount, readDebugfs, readWchan, readStrace];

  /** How many rows the active tab's list has, which is what its scroll is bounded by. */
  const rowCountOf = (tab) => {
    if (tab === sc) return sc.table.length;
    if (tab === dbg) return (dbg.rowsByView[DEBUGFS.VIEWS[dbg.viewAt].id] || []).length;
    /* The FILTERED count, because `p` is reachable here now: clamping against the whole list
       lets the one parked row scroll off the top into blank space. The reducer clamps
       against `visibleRows` too, so these two must be the same list. */
    if (tab === wc) return WCHAN.visibleRows(wc).length;
    return STRACE.visibleIn(xr.records, xr).length;
  };

  const maxScrollOf = (tab) => tab.spec.view.maxScrollFor(rowCountOf(tab), tab.maxRows);
  const clampOf = (tab, v) => Math.min(Math.max(0, v), maxScrollOf(tab));

  const readActive = (now) => {
    const tab = active();
    const code = READERS[account.tabIndex](now);
    account.reads += 1;
    tab.read += 1;
    tab.lastErrno = code < 0 ? -code : 0;
    if (code < 0) account.refusedReads += 1;
    tab.scroll = clampOf(tab, tab.scroll);
    account.scrollCss = tab.scroll;
    return code;
  };

  /* ── the drawing ───────────────────────────────────────────────────────────────────────────
   * The view's own ops, then the strip over them. The strip is LAST so it paints over anything a
   * view drew into that band, and it is in the SAME batch because two batches would leave
   * `Surface.runs` holding only whichever was drawn last -- which is what every harness reads.
   */
  const stateFor = (tab) => {
    /* `tableW` and `bandTop` come off the TAB and are not recomputed here. They are what
     * `pressVerb` tests against, so a second expression for either is the drawing and the hit test
     * disagreeing -- which is how the drawn transport button came to answer nothing. */
    const shared = {
      account: tab.account, made, maxRows: tab.maxRows, px, scroll: tab.scroll,
      /* The seams come off the TAB for `tableW`'s reason, one line up: `pressVerb` is handed the
         tab, so a render that resolved them from anything else would hit-test one divider and draw
         another. */
      seamHeld: tab.seamHeld, seamOffset: tab.seamOffset,
      viewH: viewHOf(), std,
    };
    if (tab === sc) {
      return {
        ...shared, counter: sc.counter, cursor: sc.cursor, excludeSelf: sc.excludeSelf,
        fmt: sc.fmt,
        gridW: tab.tableW, mib: sc.mib, noCensus: false,
        procRows: sc.procRows, selfPid: env.pid, sortAt: sc.sortAt, table: sc.table,
        glossCol: sc.glossCol,
      };
    }
    if (tab === dbg) {
      const view = DEBUGFS.VIEWS[dbg.viewAt];
      return {
        ...shared, cursorByView: dbg.cursorByView, facts: dbg.facts, learn, root: dbg.root,
        rows: () => dbg.rowsByView[view.id] || [], tableW: tab.tableW,
        view: () => view, viewAt: dbg.viewAt, walkMax: dbg.walkMax,
      };
    }
    if (tab === wc) {
      return {
        ...shared, assumeEnter: false, cursorPid: wc.cursorPid,
        cursorRow: () => WCHAN.visibleRows(wc).find((r) => r.pid === wc.cursorPid) || null,
        edges: wc.edges, noPeers: false, paused: wc.paused, rows: wc.rows,
        parkedOnly: wc.parkedOnly,
        tableW: tab.tableW, visible: () => WCHAN.visibleRows(wc),
      };
    }
    return {
      ...shared, anatomy: xr.anatomy, bandH: bandHOf(xr),
      bandTop: () => bandTopOf(xr),
      filterPid: xr.filterPid, intoPid: xr.intoPid, learn, lessonAt: lessonOf,
      lessonScroll: xr.lessonScroll, lessons: xr.lessons, mode: xr.mode, noCensus: false,
      paneCursor: xr.paneCursor, paused: xr.paused, pinnedSubject: xr.pinnedSubject,
      procList: () => STRACE.procListAt(xr.records, xr.step),
      procs: xr.procs, progOf: (pid) => STRACE.progOfIn(xr.progSeen, xr.procs, pid),
      records: xr.records, selfPid: env.pid, step: xr.step,
      tableW: tab.tableW, tookAt: xr.tookAt, arg0At: xr.arg0At,
      visible: () => STRACE.visibleIn(xr.records, xr),
    };
  };

  /** The strip, as display-list ops. It draws itself from `tabBoxes`, so the picture and the hit
   *  test cannot come apart. The clip is reset first because the view it is drawn over may have
   *  left one set, and a clip left set would make every op below draw nothing. */
  const stripOps = () => {
    const ink = STRACE.VIEW_INK;
    const top = px(hCss - STRIP_H);
    const ops = [
      { op: DL_CLIP, flags: DLC_RESET, a0: 0, a1: 0, a2: 0, a3: 0 },
      { op: DL_FILL_RECT, a0: 0, a1: top, a2: px(wCss), a3: px(STRIP_H), a4: ink.BAND_PAPER },
    ];
    for (const box of tabBoxes(wCss)) {
      const on = box.id === account.tab;
      ops.push({
        op: DL_FILL_RECT,
        a0: px(box.x), a1: top + px(2), a2: px(box.w), a3: px(STRIP_H - 4),
        a4: on ? ink.CURSOR_FILL : ink.RULE,
      });
      /* Centred in its own box and CUT to it. A tab is as wide as the window divided four ways, so
       * a label pinned to the left pad sits in the corner of a wide button; and at the frame's
       * `MIN_W` floor a tab is 52 px while "filesystem" is about 66, so a centred label that was
       * not cut spans into BOTH neighbours. The bound is `clipTo` and NOT a `maxWidth` under
       * `DLT_ELLIPSIS`: the renderer reads `a5` for no text op (`clipTo` in src/abi.mjs), so that
       * flag bounds nothing -- which this very strip asserted in a comment for one commit. */
      ops.push(...encodeTextRun(
        clipTo(box.label, Math.min(LABEL_MAX, monoFit(box.w - TAB_PAD * 2, LABEL_PX))), {
          x: px(box.x + box.w / 2), y: top + px(LABEL_DY), size: px(LABEL_PX),
          rgba: on ? ink.INK : ink.INK_DIM,
          flags: DLT_CENTER | (on ? DLT_BOLD : DLT_MONO),
        },
      ));
    }
    return ops;
  };

  const paint = () => {
    const tab = active();
    const ops = tab.spec.view.render(stateFor(tab)).concat(stripOps());
    account.lastOps = ops.length;
    /* Asserted and not assumed. `winDraw` splits a batch at `DL_MAX_OPS`, and a split resets the
     * clip and empties `Surface.runs` -- so the strip would be the only text any harness could
     * read, and the view's own clip would be dropped mid-picture. The reserve above exists to stop
     * this; `overBudget` is what says it failed to, rather than a window quietly losing its text. */
    if (ops.length > DL_MAX_OPS) account.overBudget += 1;
    return env.win.draw(made.fd, ops);
  };

  /** The errno of a read a VERB asked for, or 0. `applyAndSettle` cannot break the event loop from
   *  where it stands, so it records the failure and the loop reports it on the next turn -- which
   *  is the same sentence every other read site produces, rather than a silent freeze. */
  let readFailed = 0;

  /** When the active tab was last read, which `applyAndSettle` resets when a verb asks for a
   *  reading now. DECLARED ABOVE ITS FIRST READER and not beside the loop: a `let` read from a
   *  closure defined earlier is a temporal dead zone, and `node --check` parses that happily
   *  (constraint 301). */
  let lastRead = performance.now();

  /**
   * One verb against a tab, and then the work its reducer HANDED BACK.
   *
   * Each view's reducer is pure, so anything costing a syscall or a clock comes back as a flag for
   * this program to perform: `rebuild` re-reads the counter's table, `anatomy` is a `/proc` read,
   * `zero` clears the counter, and `snapshot` is a fresh trace read. One place, because a second
   * caller that forgot one of them would draw a table that had not been rebuilt -- a picture, not an
   * error, so nothing would throw.
   *
   * Answers whether the window needs repainting.
   */
  const applyAndSettle = (tab, verb) => {
    const done = tab.spec.view.applyVerb(tab, verb);
    account.scrollCss = tab.scroll;
    if (done.rebuild) rebuildSyscount();
    if (done.zero) sc.counter.zero();
    if (done.anatomy) readStraceAnatomy();
    if (done.tail) tab.paused = !tab.paused;
    /* A reading NOW, and its errno is kept. `readFailed` is what the loop breaks on: every other
     * call site in this program reports a failed read, and these two swallowed it -- so a reader who
     * unpaused onto a broken `/dev/trace` got a frozen picture with nothing said, for at least
     * another refresh interval, because `lastRead` had been reset under it. */
    if (done.zero || done.snapshot || (done.tail && !tab.paused)) {
      const r = readActive(performance.now());
      lastRead = performance.now();
      if (r < 0 && r !== -EINTR) readFailed = r;
    }
    return done.changed || done.rebuild === true || done.zero === true
      || done.tail === true || done.snapshot === true;
  };

  const switchTo = (i) => {
    if (i < 0 || i >= TABS.length || i === account.tabIndex) return false;
    account.tabIndex = i;
    account.tab = TABS[i].id;
    account.switches += 1;
    if (!active().read) readActive(performance.now());
    return true;
  };

  /* ── the opening reading ───────────────────────────────────────────────────────────────────── */
  const opening = readActive(performance.now());
  if (opening < 0) {
    env.win.destroy(made.fd);
    return {
      exit: 4, ...account, why: `first read: ${std.errnoName(opening)}`, errno: -opening,
    };
  }
  paint();
  std.say(env, `${NAME}: win ${made.win}, ${TABS.length} tab(s), on ${account.tab}\n`);
  std.say(env, `tabs: ${TABS.map((t) => t.id).join(", ")}`
    + " — Tab switches; every other key is the view's own\n");

  /* ---- THE COLOUR SCHEME THIS PROCESS DRAWS IN ------------------------------------------------
   *
   * THE PATH IS RESOLVED ONCE AND THE VALUE IS RE-READ. `sessionDir` is a `stat`, so resolving it
   * per signal would charge a syscall for an answer that cannot change inside one process; the FILE
   * is what changes. `src/bin/editor.mjs` carries the full argument for all of this.
   *
   * `prefersDark` IS FALSE AND THAT IS STATED RATHER THAN DEFAULTED: `auto` means "follow the
   * browser" and `matchMedia` does not exist in a process realm, so a process resolves it to light
   * and the page's own chrome resolves it properly.
   *
   * ALL FOUR VIEWS ARE REBOUND AND NOT ONLY THE ACTIVE ONE. This window holds four panes behind one
   * tab strip and a reader switches between them without the program re-reading anything, so a
   * rebind confined to the tab on screen would leave the other three drawing the previous scheme
   * the moment they were shown -- and the switch that caused it would be several keystrokes behind.
   * Each view owns its own colours, so this is four calls and not one; a loop over the modules would
   * need them in a table, and `TABS` holds a tab's readings rather than its module.
   */
  const schemePath = std.schemePathFor(std.sessionDir(env).dir);
  let scheme = SCHEME_DEFAULT;

  /** Re-read the setting and rebind every pane. Answers whether the scheme actually CHANGED. */
  const applyScheme = () => {
    const got = std.readScheme(env, schemePath);
    if (got.scheme === scheme) return false;
    scheme = got.scheme;
    SYSCOUNT.bindPalette(scheme, false);
    DEBUGFS.bindPalette(scheme, false);
    WCHAN.bindPalette(scheme, false);
    STRACE.bindPalette(scheme, false);
    return true;
  };

  /* ARMED BEFORE THE FIRST READ, so a switch thrown between the two is not lost: `SIGUSR1` is
   * absent from `FATAL_DEFAULT`, so a process still on `SIG_DFL` DISCARDS it at the next syscall
   * entry and would stay on the old scheme until something else woke it. */
  env.proc.sigaction(SIGUSR1, SIG_HANDLE);
  applyScheme();

  /* ── the loop ──────────────────────────────────────────────────────────────────────────────── */
  let lastWake = performance.now();
  let why = "";
  for (;;) {
    if (readFailed) { why = `read: ${std.errnoName(readFailed)}`; break; }
    if (performance.now() - lastWake > ceiling) {
      why = `idle for ${ceiling} ms`;
      break;
    }
    /* A PAUSED TAB IS NOT RE-READ, which is what makes its own `|| paused` mark true. `paused` is
     * absent on the two tabs that have no transport, and `!== true` is deliberate: an absent field
     * must read as running rather than as frozen. */
    if (performance.now() - lastRead >= REFRESH_MS && active().paused !== true) {
      const r = readActive(performance.now());
      lastRead = performance.now();
      if (r < 0 && r !== -EINTR) { why = `read: ${std.errnoName(r)}`; break; }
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
        const sym = keysymOf(ev);
        const tab = active();
        /* ── the host's own two keys, and only two ────────────────────────────────────────────
         * `q` ends the process and Tab walks the strip. EVERY OTHER KEY BELONGS TO THE ACTIVE
         * VIEW, and a bare digit above all: `debugfs` draws `1 MOUNTS 2 NAMES …` as its own tab
         * row, so a strip that took the digits one layer out left five drawn buttons answering
         * nothing. A window that draws a legend it does not honour is the defect, so the host
         * keeps the smallest set it can and hands the rest down. */
        if (!sym) {
          const text = new TextDecoder().decode(keyBytesOf(ev));
          if (text === "q") { why = "the reader asked to quit"; break; }
          if (text === "\t") {
            /* Tab is BYTES and not a keysym (constraint 299 -- Enter, Tab and Backspace are
             * spelled 10, 9 and 127 by `bytesForKey`), so the shift is read off the record's own
             * mods. */
            const back = (ev.mods & 1) !== 0;
            if (switchTo((account.tabIndex + (back ? TABS.length - 1 : 1)) % TABS.length)) paint();
            continue;
          }
        }
        /* The active view's own verb, through the view's own reducer. The tab object IS the state
         * object -- its fields are named for what each reducer reads -- so there is no second
         * description of what a key does to this view anywhere in this program. */
        if (typeof tab.spec.view.verbOf === "function") {
          /* The mode rides into the key reader, so a digit cannot name a view this run does not
             draw. Only `debugfs` reads the second argument; the others ignore it. */
          const verb = tab.spec.view.verbOf(ev, learn);
          if (verb) {
            if (verb === "reread") {
              const r = readActive(performance.now());
              lastRead = performance.now();
              if (r < 0 && r !== -EINTR) { why = `read: ${std.errnoName(r)}`; break; }
              paint();
              continue;
            }
            account.verbs += 1;
            if (applyAndSettle(tab, verb)) paint();
            continue;
          }
        }
        /* The fallback, for a tab whose view has no reducer yet: scroll the table. It is NOT a
         * second cursor -- it moves the viewport and leaves the view's own state alone, which is
         * the most a host can honestly do for a view that has not published its verbs. */
        if (sym) {
          const step = (d) => {
            const next = clampOf(tab, tab.scroll + d);
            if (next === tab.scroll) return;
            tab.scroll = next;
            account.scrollCss = next;
            paint();
          };
          const rowH = tab.spec.metrics.ROW_H;
          if (sym === WKEY_DOWN) step(rowH);
          else if (sym === WKEY_UP) step(-rowH);
          else if (sym === WKEY_PAGE_DOWN) step(tab.maxRows * rowH);
          else if (sym === WKEY_PAGE_UP) step(-tab.maxRows * rowH);
          else if (sym === WKEY_HOME) step(-maxScrollOf(tab) - rowH);
          else if (sym === WKEY_END) step(maxScrollOf(tab) + rowH);
          continue;
        }
        if (new TextDecoder().decode(keyBytesOf(ev)) === "r") {
          const r = readActive(performance.now());
          lastRead = performance.now();
          if (r < 0 && r !== -EINTR) { why = `read: ${std.errnoName(r)}`; break; }
          paint();
        }
      } else if (ev.type === WEV_WHEEL) {
        const tab = active();
        const w = wheelAt(ev);
        const paged = (ev.mods & WWHEEL_PAGE) !== 0;
        account.wheels += 1;
        if (ev.mods & WWHEEL_COALESCED) account.wheels += 0;
        const by = paged ? w.dy * tab.maxRows * tab.spec.metrics.ROW_H : w.dy / S;
        if (!by) continue;
        const next = clampOf(tab, tab.scroll + by);
        if (next === tab.scroll) continue;
        tab.scroll = next;
        account.scrollCss = next;
        paint();
      } else if (ev.type === WEV_POINTER) {
        if (ev.mods & WPTR_LEAVE) {
          // The gloss goes with the pointer, and this record has no position to re-test.
          const gone = active();
          if (gone.glossCol >= 0) { gone.glossCol = -1; paint(); }
          continue;
        }
        /* A press or a drag SAMPLE, and the second test is what makes a drag reachable at all.
           `WPTR_DOWN` is set on the DOWN record only; a move with a button still held carries
           `event.buttons` in `ev.c` and no down bit (`pointerAt` in src/abi.mjs). Testing the bit
           alone dropped every motion sample, so the timeline that the footer says to "drag to
           scrub" answered a click and nothing else. `src/bin/strace.mjs` has always tested both. */
        const held = Boolean(ev.c | 0);
        const down = Boolean(ev.mods & WPTR_DOWN);
        if (!down && !held) {
          /* The release, which is the only record that ends a seam drag. A seam grab is sticky --
             the grab zone is 8 px and a drag leaves it between two samples -- so without this the
             first seam a reader touched would follow the pointer for the rest of the session. A
             buttonless move takes the same branch, and that is harmless: a hover after a release
             clears a hold that is already clear, and `applySeamVerb` answers `changed: false`
             there, so an idle pointer costs no repaint. */
          const idle = active();
          /* The header gloss, on the same record and before the release: a buttonless move is the
             only thing that says a pointer is RESTING on a head, and a view that has no
             `releaseVerb` would otherwise `continue` past it. Repainted only when the answer
             CHANGED -- a still pointer delivers a sample per animation frame. */
          let lit = false;
          if (typeof idle.spec.view.glossColAt === "function") {
            const g = std.cssPointAt(ev, S);
            const was = idle.glossCol;
            idle.glossCol = idle.spec.view.glossColAt(g.x, g.y, idle.table, idle.tableW, idle.fmt);
            lit = idle.glossCol !== was;
          }
          if (typeof idle.spec.view.releaseVerb !== "function") {
            if (lit) paint();
            continue;
          }
          const up = idle.spec.view.releaseVerb(idle);
          if ((up && applyAndSettle(idle, up)) || lit) paint();
          continue;
        }
        const at = std.cssPointAt(ev, S);
        if (at.y >= hCss - STRIP_H) {
          if (!down) continue;
          const hit = tabAt(at.x, wCss);
          if (hit >= 0 && switchTo(hit)) paint();
          continue;
        }
        /* Above the strip the press is the view's, and the view says what it hit. The host does no
         * hit testing of its own inside the client area: a second reading of a view's geometry is
         * how a press selects the neighbouring row (constraint 320's shape, one level out). */
        const tab = active();
        if (typeof tab.spec.view.pressVerb !== "function") continue;
        /* `down` is passed, and it is not decoration: a view's press-only targets -- a transport
           button, a view tab -- would otherwise fire on every sample of a drag that merely passed
           over them. The views that have none ignore the argument. */
        const verb = tab.spec.view.pressVerb(tab, at.x, at.y, down);
        if (!verb) continue;
        account.viewPresses += 1;
        const moved = applyAndSettle(tab, verb);
        /* A seam drag changes how much room a section has, so the row cap and the band's top edge
           are both stale the moment the divider moves -- the same fields a resize re-derives. Only
           a seam verb needs it: a cursor move or a scrub leaves every boundary where it was, and
           relayout walks every tab. Without it, dragging the band up left the step list still
           fitted to the band's old height, so the rows stopped short of the divider a reader had
           just moved and the gained room drew nothing. */
        if (moved && verb.startsWith("seam")) {
          relayout();
          for (const t of tabs) t.scroll = clampOf(t, t.scroll);
        }
        if (moved) paint();
      } else if (ev.type === WEV_CLIENT) {
        if (ev !== client) continue;
        const got2 = std.resurface(env, made.fd, ev);
        if (!got2.ok) {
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
        wCss = got2.wCss;
        hCss = got2.hCss;
        S = got2.dpr;
        relayout();
        for (const tab of tabs) tab.scroll = clampOf(tab, tab.scroll);
        paint();
      } else if (ev.type === WEV_CLOSE) {
        why = "the window asked to close";
      } else if (ev.type === WEV_DESTROYED) {
        why = "the window was destroyed";
      } else if (ev.type === WEV_RESIZE) {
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
