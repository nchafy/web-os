// `debugfs`: the filesystem's own structure, in a window — mounts, inodes, blobs, superblock,
// journal.
//
// Named for ext2's interactive debugger and not for `dumpe2fs`, which was the other candidate.
// debugfs(8) is "an interactive file system debugger" used "to examine and change the state of an
// ext2 file system" (<https://man7.org/linux/man-pages/man8/debugfs.8.html>), and its command set is
// this window's five views almost exactly: `ncheck` turns inode numbers into the names that reach
// them, `show_super_stats` prints the superblock, `logdump` prints the journal, `blocks` prints
// where a file's bytes are. `dumpe2fs` prints the same superblock once and exits, so it is the
// wrong shape for a window; `findmnt` and `lsof` each answer a fraction. The command-to-view
// mapping is in the man page, where it can be read beside a citation.
//
// It changes nothing, which is the one place the name overstates. debugfs(8) can write; this is
// read-only and has no route to anything else — `/proc` is mounted `MNT_RO` and the kernel refuses
// every mutation on it with EROFS (`src/kernel/synth.mjs`). The man page says so where a reader
// meets it.
//
// A userland client of `/proc` and `statfs` with no privilege of its own: `open`/`read`/`close`
// and `lstat`, the same calls `cat`, `ls` and `stat` make. `src/bin/top.mjs` is the same claim
// about the process table, and the reason it matters is the same — a view needing a capability is
// evidence the syscall boundary leaks.
//
// **What each view shows, what it refuses to show, and why a figure can be an em dash is in
// the man page**, at `/usr/doc/debugfs.txt` (`std.docPathFor`), for `top`'s stated reason: a
// legend that can only be written in the space left over is a legend that will be wrong.
//
// What stays here is what a reader of the code needs. Three facts are load-bearing and are
// commented where they bite:
//
//   The walk is a gesture and never a timer. It costs one `lstat` per entry and one `readdir` round
//   per directory, so nothing here refreshes on a clock — `top` samples because a rate needs two
//   readings, and nothing in this window is a rate. See `WALK_MAX`.
//
//   A name count is not a link count. `FOUND` is how many names this walk saw and `LINKS` is
//   the inode's own `nlink`; when they differ a name lives outside the walked subtree, and the
//   view says that rather than claiming the inode has `FOUND` names. See `nameRows`.
//
//   An inode number is only unique within its device. `/proc`'s numbers are a hash of the path
//   (`synthIno` in `src/kernel/synth.mjs`) and the root volume's are allocated, so the index is
//   keyed by `dev:ino` and the blob join is filtered to the durable volume's device. See `inoKey`.
//
// Usage
//
//   debugfs [-c MS] [-m MAX] [PATH]
//                           PATH is the subtree the inode index is built from, `/` by default.
//                           MS is how long an idle window stays open; MAX bounds the walk.
//   debugfs --no-walk       A negative control and nothing else: the inode index is built from the
//                           walk's root entry alone, so every blob row loses the names that reach
//                           it. It is the picture a reader gets when the walk could not reach the
//                           volume, held permanently, and it is what tells a drawn name from a
//                           name this program invented.
//   debugfs --assume-names  A negative control and nothing else: `FOUND` is reported as the
//                           inode's `nlink` instead of as the number of names the walk saw. That
//                           is the figure a reader would write by reflex, and it reads as a
//                           complete answer over a subtree that holds half the links.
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
  DL_MAX_OPS, textOpCount, NAME_MAX,
  S_IFMT, S_IFDIR, S_IFREG, S_IFLNK,
} from "/src/abi.mjs";

import {
  CEILING_MS, DEBUGFS_METRICS, DEFAULT_H, FSSTAT_PATH,
  JOURNAL_ROWS, MOUNTS_PATH, NAME, POLL_MS,
  ROWS_WANTED, ROW_H, STEPS_TOP, SUPER_ROWS,
  TABLE_W, UNKNOWN_CELL, VIEWS, VIEW_BY_DIGIT,
  WALK_MAX, blobRows, factRows, indexByInode,
  keyCell, maxScrollFor, mountRows, nameRows,
  parseBlobTable, parseKeyed, parseMounts, render,
  underLinkedIn, walk,
} from "/src/views/debugfs.mjs";

export function run(env) {
  const std = env.std;
  /* The two controls come off argv before `getopt`, which knows single letters only — a long option
   * reaching it is refused as an unknown `-`. `src/bin/top.mjs` strips its two the same way. */
  let noWalk = false;
  let assumeNames = false;
  const rest = [];
  let endOfOptions = false;
  for (const arg of (env.argv || []).slice(1).map(String)) {
    if (!endOfOptions) {
      if (arg === "--") { endOfOptions = true; rest.push(arg); continue; }
      if (arg === "--no-walk") { noWalk = true; continue; }
      if (arg === "--assume-names") { assumeNames = true; continue; }
    }
    rest.push(arg);
  }
  const { flags, operands, bad, why } = std.getopt(rest, "c:m:");
  if (bad) {
    return {
      exit: std.complain(env, NAME, null,
        `${why === "missing-argument" ? "option needs an argument" : "unknown option"} ${bad}`,
        std.EXIT_USAGE),
    };
  }
  let ceiling = CEILING_MS;
  if (flags.c !== undefined) {
    const ms = std.wholeNumber(flags.c);
    if (ms === null || ms === 0) {
      return { exit: std.complain(env, NAME, null, `bad ceiling: ${flags.c}`, std.EXIT_USAGE) };
    }
    ceiling = ms;
  }
  let walkMax = WALK_MAX;
  if (flags.m !== undefined) {
    const n = std.wholeNumber(flags.m);
    if (n === null || n === 0) {
      return { exit: std.complain(env, NAME, null, `bad walk bound: ${flags.m}`, std.EXIT_USAGE) };
    }
    walkMax = n;
  }
  if (operands.length > 1) {
    return {
      exit: std.complain(env, NAME, null, "takes at most one path", std.EXIT_USAGE),
    };
  }
  const root = operands.length ? operands[0] : "/";

  const account = {
    program: NAME, win: 0, fd: 0, why: "",
    // Which world this run is in, so a control that forgot to pass its flag cannot read as a pass.
    noWalk, assumeNames,
    root, walkMax,
    view: VIEWS[0].id, views: VIEWS.map((v) => v.id), viewSwitches: 0,
    reads: 0, refreshes: 0,
    // The walk, as figures. `truncated` is whether the bound bit; `walkRefusals` is how many
    // entries refused a call and were recorded rather than dropped silently.
    walked: 0, walkDirs: 0, truncated: false, walkRefusals: 0,
    // The structure the walk found. `multiNamed` is the count of inodes this walk reached by more
    // than one name, which is the hard-link reading; `devices` is how many filesystems it crossed.
    inodes: 0, multiNamed: 0, symlinks: 0, devices: 0, underLinked: 0,
    // The volume. `groups` is `/proc/fsstat`'s own census of which halves it published, so
    // "the kernel had no reading" is distinguishable from "this program failed to parse".
    groups: [], volume: "", volumeDev: "", fsstatKeys: 0,
    mounts: 0, statfsRefused: 0,
    blobs: UNKNOWN_CELL, blobsShown: 0, blobsLimit: UNKNOWN_CELL, blobsNamed: 0,
    // How many cells this window refused to invent, over the last paint. A figure and not a claim:
    // a build that printed `0` or an empty string where it has no reading drives this to zero with
    // every other count unchanged.
    unknownCells: 0,
    rows: 0, cursorRow: -1, scrollCss: 0, firstRow: 0, maxRows: ROWS_WANTED,
    wheels: 0, wheelsCoalesced: 0, wheelPages: 0, clampTop: 0, clampEnd: 0, scrolledPx: 0,
    presses: 0, tabPresses: 0,
    resurfaces: 0, refusedSurface: 0, clientW: 0, clientH: 0, dpr: 1,
  };

  /* ── the state a read produces ────────────────────────────────────────────────────────────────
     Five row lists and the facts behind them, all replaced together by `reread` — so no view can
     be drawn from one read's index and another read's table. */
  let facts = Object.create(null);
  let rowsByView = Object.create(null);
  let viewAt = 0;

  /**
   * One read, and it is the only writer of the state above.
   *
   * The order is load-bearing in one place: `/proc/fsstat` is read before the walk, because its
   * `volume` field is what the blob join and the MOUNTS view's `JOURNAL` column are filtered by,
   * and a walk whose device filter came from a later read could be filtered by a volume that was
   * not mounted when the walk ran.
   */
  const reread = () => {
    account.reads += 1;
    const fsstat = std.readFileText(env, FSSTAT_PATH);
    if (typeof fsstat === "number") {
      // The file is the only route to the volume's state, so a refusal here is reported and the
      // three views that do not need it still work: the mount table and the inode index are
      // readable without it. An empty `facts` makes every fact cell the unknown mark by
      // construction, which is the honest picture rather than a blank window.
      facts = Object.create(null);
      std.warn(env, `${NAME}: ${FSSTAT_PATH}: ${std.errnoName(fsstat)}\n`);
    } else {
      facts = parseKeyed(fsstat);
    }
    account.fsstatKeys = Object.keys(facts).length;
    account.groups = (facts.groups || "").split(" ").filter(Boolean);
    account.volume = facts.volume === undefined ? "" : facts.volume;

    const mountsText = std.readFileText(env, MOUNTS_PATH);
    const mounts = typeof mountsText === "number" ? [] : parseMounts(mountsText);
    if (typeof mountsText === "number") {
      std.warn(env, `${NAME}: ${MOUNTS_PATH}: ${std.errnoName(mountsText)}\n`);
    }
    account.mounts = mounts.length;
    const volumeRow = mounts.find((m) => m.path === account.volume);
    // The durable volume's device number, from the mount table and never from a row's own `dev`:
    // the blob join needs the device of the filesystem the blob table is about, which is a fact
    // about the mount and not about whichever file the walk happened to see first.
    const volumeDev = volumeRow ? volumeRow.dev : undefined;
    account.volumeDev = volumeDev === undefined ? UNKNOWN_CELL : volumeDev;

    const mounted = mountRows(env, mounts, facts.volume);
    account.statfsRefused = mounted.refused;

    /* `--no-walk` builds the index from the root entry alone, which is the control. It is not
     * "skip the walk": an empty index would leave the NAMES view with no rows at all, and a view
     * with nothing in it is a world almost any defect satisfies. One row keeps the view drawn and
     * takes every name away from the blob table, which is the narrow thing the control is about. */
    const walked = walk(env, root, noWalk ? 1 : walkMax);
    account.walked = walked.entries.length;
    account.walkDirs = walked.dirs;
    account.truncated = walked.truncated;
    account.walkRefusals = walked.refusals.length;
    account.symlinks = walked.entries.filter((e) => e.t === "l").length;
    account.devices = new Set(walked.entries.map((e) => e.dev)).size;

    const index = indexByInode(walked.entries);
    account.inodes = index.size;
    const names = nameRows(index, { assumeNames });
    account.multiNamed = names.filter((r) => r.foundCount > 1).length;
    account.underLinked = underLinkedIn(index);

    const table = parseBlobTable(typeof fsstat === "number" ? "" : fsstat);
    const blobs = blobRows(table, index, volumeDev);
    account.blobs = keyCell(facts, "blobs");
    account.blobsShown = blobs.length;
    account.blobsLimit = keyCell(facts, "blobslimit");
    account.blobsNamed = blobs.filter((b) => b.names !== UNKNOWN_CELL).length;

    rowsByView = {
      mounts: mounted.rows,
      names,
      blobs,
      super: factRows(SUPER_ROWS, facts),
      journal: factRows(JOURNAL_ROWS, facts),
    };
  };

  reread();

  const made = env.win.create({
    title: `${NAME} ${root}`, w: TABLE_W + 20, h: DEFAULT_H + 40,
    x: std.WIN_ORIGIN_X, y: std.WIN_ORIGIN_Y,
  });
  if (typeof made === "number") {
    return { exit: 2, ...account, why: `win_create: ${std.errnoName(made)}`, errno: -made };
  }
  account.win = made.win;
  account.fd = made.fd;
  /* The first surface is asked for at scale 1 and it has to be: `win_surface` takes device pixels
   * and the only route to the ratio is a `WEV_CLIENT` this window has not had yet, so the opening
   * store is a CSS-px box read as device px. `S` stays 1 until the first client event, which makes
   * the opening display list self-consistent rather than merely small. */
  const surf = env.win.surface(made.fd, TABLE_W, DEFAULT_H);
  if (surf < 0) {
    env.win.destroy(made.fd);
    return { exit: 3, ...account, why: `win_surface: ${std.errnoName(surf)}`, errno: -surf };
  }

  /* The live layout. `relayout` is the only writer, and it is called with what `std.resurface`
     returns — so these follow the client box and nothing else does arithmetic on it. */
  let tableW = TABLE_W;
  let viewH = DEFAULT_H;
  /** Surface px per CSS px. One factor, and it is the dpr only because `std.resurface` asks for
   *  exactly the client box in device px. */
  let S = 1;
  let maxRows = ROWS_WANTED;
  /** How far the table is scrolled, in CSS px, and it may be fractional: a notch is surface px
   *  divided by `S`, so at dpr 2 an odd delta is half a CSS pixel. Keeping the remainder is what
   *  makes a slow trackpad gesture move the list at all. `setScroll` is the only writer. */
  let scroll = 0;
  /** The cursor, per view, so switching away and back puts a reader where they were. An index and
   *  not a row identity: unlike `top`'s table these rows do not come and go under the reader —
   *  nothing here refreshes on a timer, so the list a cursor indexes is the list it was set on. */
  const cursorByView = Object.create(null);
  for (const v of VIEWS) cursorByView[v.id] = 0;

  const view = () => VIEWS[viewAt];
  const rows = () => rowsByView[view().id] || [];

  /** CSS px to surface px. The one place the factor is applied: a per-constant scaling is how two
   *  of them come to disagree. */
  const px = (v) => Math.round(v * S);

  const clamp = (v) => Math.min(Math.max(0, v), maxScrollFor(rows().length, maxRows));

  /** The one writer of `scroll`, so the account cannot disagree with the pixels. It takes an
   *  already-clamped offset — the clamp is separate because its two ends are counted. */
  const setScroll = (v) => {
    scroll = v;
    account.scrollCss = scroll;
    account.firstRow = DEBUGFS_METRICS.firstRowAt(scroll);
  };

  const publish = () => {
    account.view = view().id;
    account.rows = rows().length;
    account.cursorRow = rows().length ? cursorByView[view().id] : -1;
  };

  const relayout = (wCss, hCss, dpr) => {
    tableW = Math.max(wCss, TABLE_W);
    viewH = hCss;
    S = dpr;
    maxRows = DEBUGFS_METRICS.maxRows(hCss);
    account.maxRows = maxRows;
    // A taller box shortens the scroll range, so an offset that was legal is now past the end and
    // the table would be drawn against empty space below its last row.
    setScroll(clamp(scroll));
  };

  /** The inverse of `rowTopAt`, in CSS px, and the bounds are the viewport band and not the table:
   *  a press on the tabs, on the column heads or below the last drawn row must find nothing. */
  const rowAt = (y) => {
    if (y < STEPS_TOP || y >= STEPS_TOP + maxRows * ROW_H) return -1;
    const i = DEBUGFS_METRICS.rowAt(y, scroll);
    return i >= 0 && i < rows().length ? i : -1;
  };

  /** Scroll the least that puts row `i` wholly inside the viewport. */
  const ensureVisible = (i) => {
    const top = i * ROW_H;
    if (top < scroll) setScroll(clamp(top));
    else if (top + ROW_H > scroll + maxRows * ROW_H) {
      setScroll(clamp(top + ROW_H - maxRows * ROW_H));
    }
  };

  const moveCursor = (delta) => {
    const list = rows();
    if (!list.length) return false;
    const at = cursorByView[view().id];
    const to = Math.max(0, Math.min(list.length - 1, at + delta));
    if (to === at) return false;
    cursorByView[view().id] = to;
    ensureVisible(to);
    publish();
    return true;
  };

  const selectView = (i) => {
    if (i === viewAt || i < 0 || i >= VIEWS.length) return false;
    viewAt = i;
    account.viewSwitches += 1;
    // The offset is re-clamped against the new list, which is shorter in four of the five cases.
    // Left alone, switching from a 400-row index to an 18-row journal draws a viewport of nothing.
    setScroll(clamp(scroll));
    ensureVisible(cursorByView[view().id]);
    publish();
    return true;
  };

  /* The drawing is `render` in `src/views/debugfs.mjs`: a total function of the
   * record below that performs no syscall. This is the ONE place a window fd meets it,
   * which is what lets the unified window draw the same picture into a window of its own.
   */
  const paint = () => env.win.draw(made.fd, render({
    account, cursorByView, facts, made, maxRows, px, root,
    rows, scroll, std, tableW, view, viewAt, viewH,
    walkMax,
  }));

  const refresh = () => {
    reread();
    account.refreshes += 1;
    // Every cursor is re-clamped, not just the live view's: a read that shortened a list a reader
    // is not looking at would leave that view's cursor past its end, and the defect would only
    // appear when they switched to it.
    for (const v of VIEWS) {
      const n = (rowsByView[v.id] || []).length;
      cursorByView[v.id] = Math.max(0, Math.min(cursorByView[v.id], n - 1));
    }
    publish();
    setScroll(clamp(scroll));
    paint();
  };

  publish();
  paint();
  std.say(env, `${NAME}: win ${made.win}, ${account.inodes} inode(s) under ${root}, `
    + `${account.multiNamed} reached by more than one name\n`);
  std.say(env, `keys and what each view refuses to show: ${std.docPathFor(NAME)}\n`);

  let lastWake = performance.now();
  let whyStop = "";
  for (;;) {
    if (performance.now() - lastWake > ceiling) {
      whyStop = `idle for ${ceiling} ms`;
      break;
    }
    /* No refresh timer, and that is a decision. A walk is one `lstat` per entry, so a timer here
     * would spend thousands of syscalls a second on a window nobody is looking at — and nothing on
     * screen is a rate, so there is no figure that needs two readings. `r` is the gesture. */
    const got = env.tty.poll([{ fd: made.fd, events: POLLIN }], POLL_MS);
    if (typeof got === "number") {
      if (got === -EINTR) continue;
      if (got < 0) { whyStop = `poll: ${std.errnoName(got)}`; break; }
      continue;
    }
    const rev = got.fds[0].revents;
    if (rev & (POLLHUP | POLLERR | POLLNVAL)) { whyStop = "the window went away"; break; }
    if (!(rev & POLLIN)) continue;
    const evs = env.win.read(made.fd);
    if (evs === -EHOSTGONE) { whyStop = "the window was destroyed"; break; }
    if (typeof evs === "number") {
      if (evs < 0 && evs !== -EINTR) { whyStop = `read(win): ${std.errnoName(evs)}`; break; }
      continue;
    }
    /* One re-surface per drained batch: `win_surface` destroys and rebuilds the canvas page-side,
     * so re-surfacing per event pays a rebuild for every intermediate size of a drag. */
    const client = std.lastClientEvent(evs);
    for (const ev of evs) {
      lastWake = performance.now();
      if (ev.type === WEV_KEY) {
        /* A keysym first, because a keysym and a key's bytes are disjoint and exhaustive
         * (`keysymOf` in src/abi.mjs), so the byte reader below never sees an arrow. */
        const sym = keysymOf(ev);
        if (sym) {
          const page = Math.max(1, maxRows - 1);
          if (sym === WKEY_DOWN) { if (moveCursor(1)) paint(); }
          else if (sym === WKEY_UP) { if (moveCursor(-1)) paint(); }
          else if (sym === WKEY_PAGE_DOWN) { if (moveCursor(page)) paint(); }
          else if (sym === WKEY_PAGE_UP) { if (moveCursor(-page)) paint(); }
          else if (sym === WKEY_HOME) { if (moveCursor(-rows().length)) paint(); }
          else if (sym === WKEY_END) { if (moveCursor(rows().length)) paint(); }
          continue;
        }
        const text = new TextDecoder().decode(keyBytesOf(ev));
        if (text === "q") { whyStop = "the reader asked to quit"; break; }
        if (VIEW_BY_DIGIT[text]) {
          if (selectView(VIEWS.indexOf(VIEW_BY_DIGIT[text]))) paint();
        } else if (text === "r") refresh();
        // `n`/`p` are the tabs' twins and not a second rule: both go through `selectView`. They
        // exist because a shifted digit is a different character, so there is no Shift+`1`.
        else if (text === "n") { if (selectView((viewAt + 1) % VIEWS.length)) paint(); }
        else if (text === "p") {
          if (selectView((viewAt + VIEWS.length - 1) % VIEWS.length)) paint();
        } else if (text === "j") { if (moveCursor(1)) paint(); }
        else if (text === "u") { if (moveCursor(-1)) paint(); }
      } else if (ev.type === WEV_WHEEL) {
        /* The wheel, in the record's own unit. `wheelAt` restores the sign — a scroll up is a
         * negative `dy` and an unsigned read turns it into four billion (constraint 225) — and the
         * deltas are surface px for a surfaced window, so `/ S` is the border `px` guards in the
         * other direction. A `WWHEEL_PAGE` delta is in pages and must not be divided. A
         * coalesced record is a sum and is added whole, which is what makes a fast gesture
         * follow the hand. */
        const w = wheelAt(ev);
        const paged = (ev.mods & WWHEEL_PAGE) !== 0;
        account.wheels += 1;
        if (ev.mods & WWHEEL_COALESCED) account.wheelsCoalesced += 1;
        if (paged) account.wheelPages += 1;
        const by = paged ? w.dy * maxRows * ROW_H : w.dy / S;
        if (!by) continue;
        const want = scroll + by;
        const next = clamp(want);
        // The two ends are counted separately, because they are two clauses: a run that only ever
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
         * page reported for a point outside the surface, so this branch MUST NOT hit-test
         * (`WPTR_LEAVE` in src/abi.mjs). Tested before the press, because `mods` is exactly that
         * bit and matches neither of the other shapes. */
        if (ev.mods & WPTR_LEAVE) continue;
        if (!(ev.mods & WPTR_DOWN)) continue;
        /* CSS pixels, and `rowAt` and `tabAt` have no other unit. A `WEV_POINTER` carries surface
         * pixels (constraint 223) and this program's rows are CSS px, so an undivided y aims at the
         * wrong row by a margin that grows down the table. `std.cssPointAt` is the one converter
         * and it restores the sign too, which an inlined divide would not. */
        const at = std.cssPointAt(ev, S);
        const tab = DEBUGFS_METRICS.tabAt(at.x, at.y);
        if (tab >= 0) {
          account.tabPresses += 1;
          if (selectView(tab)) paint();
          continue;
        }
        const hit = rowAt(at.y);
        if (hit < 0) continue;
        account.presses += 1;
        cursorByView[view().id] = hit;
        publish();
        paint();
      } else if (ev.type === WEV_CLIENT) {
        if (ev !== client) continue;
        const gotSurface = std.resurface(env, made.fd, ev);
        if (!gotSurface.ok) {
          /* A refused surface does not close the window. `-ENOMEM` is the surface budget and
           * `-EINVAL` the ceiling, and both leave the previous surface in place — so the layout and
           * `S` are still correct for the canvas that is still there. Said once and then counted:
           * during a drag the page reports per animation frame. */
          if (account.refusedSurface === 0) {
            std.say(env, `${NAME}: win_surface ${std.errnoName(gotSurface.errno)} at `
              + `${gotSurface.w}x${gotSurface.h} device px — keeping the surface it has\n`);
          }
          account.refusedSurface += 1;
          continue;
        }
        account.resurfaces += 1;
        account.clientW = gotSurface.w;
        account.clientH = gotSurface.h;
        account.dpr = gotSurface.dpr;
        relayout(gotSurface.wCss, gotSurface.hCss, gotSurface.dpr);
        paint();
      } else if (ev.type === WEV_CLOSE) {
        whyStop = "the window asked to close";
      } else if (ev.type === WEV_DESTROYED) {
        whyStop = "the window was destroyed";
      } else if (ev.type === WEV_RESIZE) {
        /* Discarded. `WEV_RESIZE` carries cells and this program renders no cell grid;
         * `WEV_CLIENT` is the signal that the frame moved, in the unit a surface is measured in. */
        continue;
      } else if (ev.type === WEV_FOCUS) {
        paint();
      }
    }
    if (whyStop) break;
  }

  env.win.destroy(made.fd);
  return { exit: 0, ...account, why: whyStop || "done" };
}

