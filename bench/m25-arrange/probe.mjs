// M25's ONE FEATURE, UNDER PLAIN NODE: AN ICON STAYS WHERE A READER PUT IT.
//
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m25-arrange/probe.mjs
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m25-arrange/probe.mjs --control
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m25-arrange/probe.mjs --prove-failure
//
// WHAT IT ASKS. `src/wm/desktop.mjs` is the only thing in this tree that lets a reader put an item
// where they want it: `this.placed` holds a CELL per icon and a resize re-lays the rest out around
// it (constraint 284). `src/bin/files.mjs`' grid views were auto-layout by index. This measures the
// port — not that the code looks the same, but that the four behaviours hold:
//
//   an item holds a CELL and never a pixel;
//   a dropped item takes the NEAREST FREE cell, DETERMINISTICALLY;
//   a FULL grid keeps the asked-for cell rather than losing the gesture;
//   the arrangement survives a re-list where the item survives, and does NOT resurrect one that is
//   gone (the M21 F5 distinction, applied to a cell instead of a selection).
//
// IT IMPORTS THE PROGRAM THAT SHIPS, through `bench/m20-verbs/loader.mjs` — the resolve hook that
// makes `/src/abi.mjs` mean this repository's. A probe that rewrote the import would be testing its
// own copy, which is the stale-copy dishonesty CLAUDE.md names.
//
// THE FILESYSTEM HERE IS A DOUBLE AND THE GRID IS NOT. Constraint 98 says a double must not be
// gentler than the thing it stands for ABOUT THE THING UNDER TEST, and the thing under test is the
// layout: no verb runs in this probe, nothing is renamed, nothing is clobbered, and the only
// filesystem facts it needs are "these names are in this directory" and "one of them went away
// between two polls". `bench/m21-files/probe.mjs` is where the real `src/fs/vfs.mjs` is driven,
// for the facts that genuinely need it.
//
// EVERY GEOMETRY NUMBER COMES OUT OF `FILES_METRICS` AND THE PROGRAM'S OWN ACCOUNT. A probe that
// restated `cellW + CELL_GAP` would assert the right square at one window width and the wrong one
// at every other, with every expectation green — which is the ratio-shaped class of defect
// CLAUDE.md records three times over.
//
// `--control` SUBSTITUTES `--arrange-loose` FOR `--arrange` and scores the run against the clause
// set declared in `LOOSE_TURNS`: the world where the arrangement holds the raw PIXEL of the drop,
// which is constraint 284's defect and `src/wm/desktop.mjs`'s `snapToGrid` off. It exits 4 when the
// world moved a different set than it claims to, because a control satisfied by any failure
// verifies nothing.
//
// `--prove-failure` inverts every expectation, so a run that reports no failures has not been
// checked. It exits 0 when the proof SUCCEEDED.
import { run as runFiles, FILES_METRICS } from "../../src/bin/files.mjs";
import * as std from "../../src/libos/std.mjs";
import {
  E, S_IFDIR, S_IFREG, O_DIRECTORY, O_ACCMODE, O_RDONLY, POLLIN,
  WEV_KEY, WEV_POINTER, WEV_DROP, WPTR_DOWN, WPTR_MOVE, WPTR_CLICK2, WKEY_F5,
  packKeyBytes, DOBJ_PATHS, fmtBit,
} from "../../src/abi.mjs";

const INVERT = process.argv.includes("--prove-failure");
const CONTROL = process.argv.includes("--control");

const results = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  results.push({ name, ok, got: ok ? undefined : got, want: ok ? undefined : want });
};
const checkThat = (name, cond, detail) =>
  results.push({ name, ok: !!cond, detail: cond ? undefined : detail });

/* ---- the filesystem double ----------------------------------------------------------------- */

const DIR_MODE = S_IFDIR | 0o755;
const FILE_MODE = S_IFREG | 0o644;
const norm = (p) => {
  const one = String(p).replace(/\/+/g, "/");
  return one.length > 1 ? one.replace(/\/$/, "") : one;
};
const nameOf = (p) => norm(p).slice(norm(p).lastIndexOf("/") + 1);

/** Names in a directory, and the bytes behind them. Enough for a LISTING and nothing else: the
 *  arrangement is a layout over names and asks the filesystem for no more than that. */
class FakeFs {
  constructor() {
    this.nodes = new Map([["/", { type: "dir", mode: DIR_MODE }]]);
    this.fds = new Map();
    this.nextFd = 3;
    this.stamp = 1700000000000n * 1000000n;
  }

  seedDir(path) {
    let at = "";
    for (const part of norm(path).split("/").filter((s) => s !== "")) {
      at = `${at}/${part}`;
      if (!this.nodes.has(at)) this.nodes.set(at, { type: "dir", mode: DIR_MODE });
    }
    return norm(path);
  }

  seedFile(path, text) {
    this.nodes.set(norm(path), { type: "file", mode: FILE_MODE, bytes: std.bytes(text) });
    return norm(path);
  }

  remove(path) { return this.nodes.delete(norm(path)); }

  childrenOf(path) {
    const p = norm(path);
    const prefix = p === "/" ? "/" : `${p}/`;
    const out = [];
    for (const key of this.nodes.keys()) {
      if (key === p || !key.startsWith(prefix)) continue;
      if (key.slice(prefix.length).includes("/")) continue;
      out.push(key);
    }
    return out.sort();
  }

  lstat(path) {
    const n = this.nodes.get(norm(path));
    if (!n) return -E.ENOENT;
    return { mode: n.mode, size: n.type === "file" ? n.bytes.length : 64, mtimeNs: this.stamp };
  }

  stat(path) { return this.lstat(path); }

  open(path, flags) {
    const p = norm(path);
    if ((flags & O_ACCMODE) !== O_RDONLY) return -E.EROFS;
    const n = this.nodes.get(p);
    if (!n) return -E.ENOENT;
    if ((flags & O_DIRECTORY) && n.type !== "dir") return -E.ENOTDIR;
    if (!(flags & O_DIRECTORY) && n.type === "dir") return -E.EISDIR;
    const fd = this.nextFd;
    this.nextFd += 1;
    this.fds.set(fd, { path: p, node: n, at: 0 });
    return fd;
  }

  close(fd) { return this.fds.delete(fd) ? 0 : -E.EBADF; }

  read(fd, into, at = 0, want = into.length - at) {
    const h = this.fds.get(fd);
    if (!h) return -E.EBADF;
    if (h.node.type === "dir") return -E.EISDIR;
    const n = Math.max(0, Math.min(want, h.node.bytes.length - h.at));
    into.set(h.node.bytes.subarray(h.at, h.at + n), at);
    h.at += n;
    return n;
  }

  readdir(fd, cookie = 0) {
    const h = this.fds.get(fd);
    if (!h) return -E.EBADF;
    if (h.node.type !== "dir") return -E.ENOTDIR;
    const kids = this.childrenOf(h.path);
    if (cookie >= kids.length) return { entries: [], cookie, done: true };
    return {
      entries: kids.slice(cookie).map((key) => ({
        name: nameOf(key), type: this.nodes.get(key).type === "dir" ? 4 : 8, ino: 0,
      })),
      cookie: kids.length,
      done: false,
    };
  }
}

/** The drag session, with the one lifetime this probe needs: a published object is SEALED, and the
 *  mask the source asked for is recorded rather than narrowed. */
class FakeData {
  constructor() {
    this.objects = new Map();
    this.nextFd = 100;
    this.drags = [];
  }

  create(formats) {
    let mask = 0;
    for (const f of formats) mask |= fmtBit(f);
    const fd = this.nextFd;
    this.nextFd += 1;
    this.objects.set(fd, { offer: mask, payload: new Map(), sealed: false });
    return { fd, offer: mask };
  }

  set(fd, format, bytes) {
    const o = this.objects.get(fd);
    if (!o) return -E.EBADF;
    if (o.sealed) return -E.EPERM;
    if (!(o.offer & fmtBit(format))) return -E.ENOTSUP;
    o.payload.set(format, new Uint8Array(bytes));
    return 0;
  }

  get(fd, format) {
    const o = this.objects.get(fd);
    if (!o) return -E.EBADF;
    const got = o.payload.get(format);
    return got ? new Uint8Array(got) : -E.ENOTSUP;
  }

  toClipboard() { return -E.ENOSYS; }

  drag(fd, win, effects) {
    const o = this.objects.get(fd);
    if (!o) return -E.EBADF;
    o.sealed = true;
    this.drags.push({ win, effects });
    return 0;
  }

  open() { return -E.ENOENT; }
}

/* ---- the window, and the scripted stream --------------------------------------------------- */

const WIN_ID = 7;

class FakeWin {
  constructor(script) {
    this.script = [...script, [keyEvent("q")]];
    this.draws = [];
  }

  create() { return { win: WIN_ID, fd: 3 }; }
  destroy() { return [WIN_ID]; }
  setTitle() { return 0; }
  surface() { return 0; }
  draw(fd, ops) { this.draws.push(ops); return 0; }
  menu(fd, x, y, items) { return items.length; }
  read() { return this.script.length > 0 ? this.script.shift() : []; }
  pending() { return this.script.length > 0; }
}

const keyEvent = (ch) => {
  const packed = packKeyBytes(std.bytes(ch));
  return { type: WEV_KEY, mods: 0, a: packed.a, b: packed.b, c: 0 };
};
const keysymEvent = (sym, mods = 0) => ({ type: WEV_KEY, mods, a: 0, b: 0, c: sym });
const pressEvent = (xCss, yCss) => ({
  type: WEV_POINTER, mods: WPTR_DOWN, a: Math.round(xCss), b: Math.round(yCss), c: 1,
});
const moveEvent = (xCss, yCss) => ({
  type: WEV_POINTER, mods: WPTR_MOVE, a: Math.round(xCss), b: Math.round(yCss), c: 1,
});
/** `a` IS THE X AND `b` IS THE Y, which is `WEV_POINTER`'s own order and the order the program
 *  unpacks a drop in (`rowUnder(ev.b / S, ev.a / S)`). */
const dropEvent = (xCss, yCss) => ({
  type: WEV_DROP, mods: 0, a: Math.round(xCss), b: Math.round(yCss), c: fmtBit(DOBJ_PATHS),
});

/** Run `files` to completion over a scripted stream. `S` is 1 for the whole run — no `WEV_CLIENT`
 *  is delivered — so a CSS pixel and a surface pixel are the same number.
 *
 *  AWAITED, BECAUSE `run` IS ASYNC SINCE M23. `const account = runFiles(env)` hands back a PROMISE
 *  and every field read off it is `undefined`. */
async function drive(fs, data, argv, script, hooks = {}) {
  const out = [];
  const win = new FakeWin(script);
  const env = {
    argv: ["files", ...argv],
    fs,
    data,
    win,
    proc: { spawn: () => 42, nanosleep: () => 0 },
    tty: {
      poll: () => {
        if (hooks.beforePoll) hooks.beforePoll(win);
        return { fds: [{ revents: POLLIN }] };
      },
    },
    std,
    write: (fd, bytes) => { out.push(std.text(bytes)); return bytes.length; },
  };
  const account = await runFiles(env);
  return { account, win, stdout: out.join("") };
}

const HOME = "/Users/Default";
const VIEW = "medium";

/** A directory of FILES ONLY, plus one folder for the navigation case. The files are `.txt` so
 *  `std.formatForPath` gives every row a format: a row with none cannot be DRAGGED at all, and the
 *  drag is the gesture under test. */
const freshFs = () => {
  const fs = new FakeFs();
  fs.seedDir("/Users");
  fs.seedDir(HOME);
  for (const name of ["a.txt", "b.txt", "c.txt", "d.txt", "e.txt", "f.txt"]) {
    fs.seedFile(`${HOME}/${name}`, `${name}\n`);
  }
  fs.seedDir(`${HOME}/sub`);
  fs.seedFile(`${HOME}/sub/inner.txt`, "inner\n");
  return fs;
};

/* =====================================================================================
   1. THE ARITHMETIC, WITH NO PROGRAM IN IT
   ===================================================================================== */
const M = FILES_METRICS;
const V = M.VIEW_BY_ID[VIEW];
/* A WINDOW SIZE WIDE ENOUGH FOR SEVERAL LANES AND SHORT ENOUGH TO SCROLL, so the clauses below are
 * about a grid and not about a single lane. The numbers are only a window box; everything derived
 * from them comes out of `FILES_METRICS`. */
const W = 420;
const H = 300;
{
  const lanes = M.lanesIn(V, W, H);
  checkThat("the window under test has more than one lane", lanes > 1, { lanes });
  check("`cellOfSlot` is `slotOfCell`'s inverse over every slot of a 4-run grid",
    Array.from({ length: lanes * 4 }, (_, s) => M.slotOfCell(M.cellOfSlot(s, lanes), lanes)),
    Array.from({ length: lanes * 4 }, (_, s) => s));
  /* THE IDENTITY THAT KEEPS THE TWO LAYOUTS ONE ARITHMETIC: an arranged cell is on exactly the
   * pixels the auto-layout would have used for the item that sits there. */
  check("`cellBox` at a slot's cell IS `itemBox` at that slot",
    Array.from({ length: lanes * 3 }, (_, i) =>
      M.cellBox(V, M.cellOfSlot(i, lanes), 0, W, H)),
    Array.from({ length: lanes * 3 }, (_, i) => M.itemBox(V, i, 0, W, H)));
}
{
  // THE QUANTIZER AND THE HIT TEST ARE DIFFERENT QUESTIONS, which is the survey's own finding.
  const n = 12;
  const lanes = M.lanesIn(V, W, H);
  const box = M.itemBox(V, 0, 0, W, H);
  const gutter = { x: box.x + box.w + 1, y: box.y + 1 };
  check("a point in the gutter is NO item", M.itemAtPoint(V, gutter.x, gutter.y, 0, W, H), -1);
  check("and the same point still QUANTIZES to a cell",
    M.cellAtPoint(V, gutter.x, gutter.y, 0, W, H, n), { lane: 1, run: 0 });
  check("a point past the last lane is CLAMPED into the grid",
    M.cellAtPoint(V, W * 4, box.y + 1, 0, W, H, n).lane, lanes - 1);
  check("a point above the viewport is CLAMPED to run 0",
    M.cellAtPoint(V, box.x + 1, 0, 0, W, H, n).run, 0);
  check("a point past a cell's MIDPOINT takes the next cell, which `itemAtPoint` would not",
    [M.cellAtPoint(V, box.x + box.w - 1, box.y + 1, 0, W, H, n).lane,
      M.itemAtPoint(V, box.x + box.w - 1, box.y + 1, 0, W, H)],
    [1, 0]);
  check("the `rows` flow has no cell to arrange",
    M.cellAtPoint(M.VIEW_BY_ID.details, box.x, box.y, 0, W, H, n), null);
}
{
  // THE NEAREST FREE CELL, AND THE TIE-BREAK, AS A RULE AND NOT AS WHAT THE SCAN FOUND FIRST.
  const grid = { lanes: 3, runs: 3 };
  const key = M.cellKey;
  check("a free cell is given back untouched",
    M.nearestFreeCell({ lane: 1, run: 1 }, new Set(), grid), { lane: 1, run: 1 });
  check("an occupied cell goes to a NEIGHBOUR at distance 1",
    M.nearestFreeCell({ lane: 1, run: 1 }, new Set([key({ lane: 1, run: 1 })]), grid),
    { lane: 1, run: 0 });
  /* A TIE: `{lane:0,run:1}` and `{lane:1,run:0}` are both at distance 1 from `{lane:0,run:0}`, and
   * the rule is the LOWER SLOT — `slotOfCell` order, which is the flow's own fill order. */
  check("a tie goes to the LOWER SLOT",
    M.nearestFreeCell({ lane: 0, run: 0 }, new Set([key({ lane: 0, run: 0 })]), grid),
    M.cellOfSlot(1, grid.lanes));
  const full = new Set();
  for (let r = 0; r < grid.runs; r += 1) {
    for (let l = 0; l < grid.lanes; l += 1) full.add(key({ lane: l, run: r }));
  }
  check("a FULL grid keeps the asked-for cell rather than losing the gesture",
    M.nearestFreeCell({ lane: 2, run: 1 }, full, grid), { lane: 2, run: 1 });
}
{
  /* THE LAYOUT'S TWO INVARIANTS, OVER EVERY ARRANGEMENT OF A SMALL LISTING: every cell is inside
   * the grid the listing itself needs, and no two items share a square. This is the clause that
   * would have caught a reservation pass that let an auto item land on an arranged cell. */
  const names = ["a", "b", "c", "d", "e", "f", "g"];
  const grid = M.gridOf(V, names.length, W, H);
  let worst = null;
  let cases = 0;
  for (let mask = 0; mask < 1 << names.length; mask += 1) {
    const held = new Map();
    names.forEach((name, i) => {
      if (!(mask & (1 << i))) return;
      // A SPREAD OF ASKS, including lanes and runs PAST the grid, which is what a resize produces.
      held.set(name, { lane: (i * 3) % (grid.lanes + 2), run: (i * 5) % (grid.runs + 2) });
    });
    const cells = M.arrangeCells(V, names, held, W, H);
    cases += 1;
    const seen = new Set();
    for (const cell of cells) {
      const inside = cell.lane >= 0 && cell.lane < grid.lanes
        && cell.run >= 0 && cell.run < grid.runs;
      if (!inside || seen.has(M.cellKey(cell))) { worst = { mask, cells }; break; }
      seen.add(M.cellKey(cell));
    }
    if (worst) break;
  }
  check("every arrangement of 7 names lays out inside the grid with no two on one cell",
    [cases, worst], [1 << names.length, null]);
}
{
  /* A RESIZE RE-LAYS THE ARRANGEMENT OUT INSTEAD OF STRANDING IT, and the held cell is NOT rewritten
   * — so narrowing the window and widening it again returns the item to the cell its reader chose.
   * That is the whole of why the arrangement holds a cell and not a pixel. */
  const names = ["a", "b", "c", "d"];
  const held = new Map([["d", { lane: M.lanesIn(V, W, H) - 1, run: 0 }]]);
  const wide = M.arrangeCells(V, names, held, W, H);
  const narrowW = M.itemBox(V, 0, 0, W, H).x + M.VIEW_BY_ID[VIEW].cellW + M.PAD;
  const narrow = M.arrangeCells(V, names, held, narrowW, H);
  check("narrowed to one lane, the arranged item is INSIDE the lane that is left",
    [M.lanesIn(V, narrowW, H), narrow[3].lane], [1, 0]);
  check("and widening again gives it back the cell it was dropped on",
    M.arrangeCells(V, names, held, W, H)[3], wide[3]);
  check("and `held` was never rewritten by either layout",
    [...held], [["d", { lane: M.lanesIn(V, W, H) - 1, run: 0 }]]);
}

/* =====================================================================================
   2. THE PROGRAM, DRIVEN — AND THE CONTROL IS THE SAME CLAUSES IN THE LOOSE WORLD
   ===================================================================================== */

/** The clauses `--arrange-loose` MUST turn, and no others. A control satisfied by any failure
 *  verifies nothing (CLAUDE.md), so this is declared rather than observed. */
const LOOSE_TURNS = [
  "the drop landed exactly ON the cell it asked for",
  "the arrangement holds a CELL and never a pixel",
  "and nothing else was given that square",
  "a drop on an OCCUPIED cell takes the nearest free one",
];
/* WHAT THE CONTROL MUST *NOT* MOVE, and this is the half that makes it a control rather than a
 * switch. `and the item is still reachable at the cell it was given` stays GREEN: a loose item is
 * drawn at a point and the hit test tests the box it was DRAWN in, so it is still reachable — the
 * defect this world restores is placement BETWEEN cells and the overlap that follows a resize, not
 * an item nobody can click. A control that also took reachability away would be proving that
 * clause against "the mode works at all" instead of against the snapping. */

/** Where item `name` is drawn, from the program's OWN report: its cell out of `account.cells`, put
 *  through the exported geometry at the box the program said it has. Never a constant of this file. */
/**
 * WHERE EVERY ITEM SITS, name and cell, FOR EITHER LAYOUT.
 *
 * AN UNARRANGED WINDOW REPORTS NO CELLS AT ALL — `account.cells` is the ARRANGED layout, and an
 * empty one is the window's statement that the auto-layout is in force. The auto-layout's cell for
 * item `i` is `cellOfSlot(i, lanes)`, which is not a restatement: it is the identity part 1 asserts
 * `itemBox` against, so reading it here is reading the program's own arithmetic.
 */
const cellsOf = (account) => {
  if (account.cells.length > 0) return account.cells;
  const lanes = M.lanesIn(M.VIEW_BY_ID[account.view], account.client.w, account.client.h);
  return account.rows.map((r, i) => ({ name: r.name, ...M.cellOfSlot(i, lanes) }));
};
const cellOf = (account, name) => {
  const got = cellsOf(account).find((c) => c.name === name);
  return got ? { lane: got.lane, run: got.run } : null;
};
const boxOf = (account, name) => {
  const got = cellsOf(account).find((c) => c.name === name);
  return got ? M.boxOfCell(M.VIEW_BY_ID[account.view], got, account.scroll,
    account.client.w, account.client.h) : null;
};
const midOf = (account, name) => {
  const b = boxOf(account, name);
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
};

/** THE FIRST CELL NO ITEM HOLDS, derived from the window's own report and the exported grid rather
 *  than written down. A target cell spelled as `{lane: 1, run: 1}` is free in one fixture and
 *  occupied in the next, and a clause that asserted "the drop landed where it asked" would then be
 *  asserting the nearest-free rule instead — two different clauses wearing one name. */
const freeCellIn = (account) => {
  const grid = M.gridOf(M.VIEW_BY_ID[account.view], account.rows.length,
    account.client.w, account.client.h);
  const taken = new Set(cellsOf(account).map((c) => M.cellKey(c)));
  for (let slot = 0; slot < grid.lanes * grid.runs; slot += 1) {
    const cell = M.cellOfSlot(slot, grid.lanes);
    if (!taken.has(M.cellKey(cell))) return cell;
  }
  return null;
};

/** A POINT JUST INSIDE A CELL, which is what a drop is aimed with. Inside and not at the middle,
 *  because `cellAtPoint` ROUNDS: the far half of a cell quantizes to its neighbour, which is the
 *  quantizer's own rule and is asserted in part 1. */
const insideCell = (account, cell) => {
  const b = M.cellBox(M.VIEW_BY_ID[account.view], cell, account.scroll,
    account.client.w, account.client.h);
  return { x: b.x + 2, y: b.y + 2 };
};

/**
 * THE GESTURE: a press on `from`'s cell, a move to publish the drag, then a DROP at `at`.
 *
 * TWO BATCHES, because the press and the move must both be seen before the drop: the drag session
 * is published by the move past the threshold, and `dragged` is what the drop branch reads.
 */
const dragWithin = async (flags, from, at, extra = []) => {
  const fs = freshFs();
  const data = new FakeData();
  const seen = await drive(fs, data, ["--view", VIEW, HOME], []);
  const start = midOf(seen.account, from);
  const target = typeof at === "function" ? at(seen.account) : at;
  const run = await drive(fs, data, [...flags, "--view", VIEW, HOME], [
    [pressEvent(start.x, start.y), moveEvent(target.x, target.y)],
    [dropEvent(target.x, target.y)],
    ...extra,
  ]);
  return { fs, data, seen, run, target };
};

async function programClauses(flags) {
  const loose = flags.includes("--arrange-loose");
  {
    /* THE HEADLINE. `f.txt` is dragged onto the cell `a.txt`'s row does NOT hold — an EMPTY cell
     * past the last item — and the drop must put it there and leave it there. */
    const n = 6;
    const { seen, run } = await dragWithin(flags, "f.txt",
      (account) => insideCell(account, freeCellIn(account)));
    const want = freeCellIn(seen.account);
    checkThat("the fixture has a free cell for the drop to ask for", want !== null,
      { cells: cellsOf(seen.account) });
    check("the drag was published, so there was a gesture to arrange",
      [seen.account.rows.length, run.account.drags], [n + 1, 1]);
    check("the drop was counted as an arrangement", run.account.arrangements, 1);
    check("the drop landed exactly ON the cell it asked for", cellOf(run.account, "f.txt"), want);
    check("the arrangement holds a CELL and never a pixel",
      run.account.arranged.map((a) => Object.keys(a).sort().join(",")), ["lane,name,run"]);
    check("and nothing else was given that square",
      run.account.cells.filter((c) => c.lane === want.lane && c.run === want.run)
        .map((c) => c.name),
      ["f.txt"]);
    check("and every item still has a cell of its own",
      new Set(run.account.cells.map((c) => M.cellKey(c))).size, run.account.cells.length);
  }
  {
    /* AN OCCUPIED CELL. `f.txt` is dropped on the square `b.txt` is auto-laid-out in, so the ask
     * cannot be honoured and the rule is the NEAREST FREE cell — asserted as the cell the exported
     * arithmetic names for that occupancy, not as "somewhere else". */
    const { seen, run } = await dragWithin(flags, "f.txt",
      (account) => midOf(account, "b.txt"));
    const occupied = cellOf(seen.account, "b.txt");
    const got = cellOf(run.account, "f.txt");
    check("a drop on an OCCUPIED cell takes the nearest free one",
      [got, M.cellKey(got) === M.cellKey(occupied)],
      [M.nearestFreeCell(occupied,
        new Set(cellsOf(seen.account).filter((c) => c.name !== "f.txt").map((c) => M.cellKey(c))),
        M.gridOf(M.VIEW_BY_ID[VIEW], seen.account.rows.length,
          seen.account.client.w, seen.account.client.h)), false]);
    check("and the item that was already there did not move",
      cellOf(run.account, "b.txt"), occupied);
  }
  {
    /* THE HIT TEST FOLLOWS THE DRAWING. A press at the middle of the box the frame drew must select
     * the item that is drawn there — which is what `itemBox`/`itemAtPoint` promise for the
     * auto-layout and what an arrangement would otherwise break. */
    const fs = freshFs();
    const data = new FakeData();
    const seen = await drive(fs, data, ["--view", VIEW, HOME], []);
    const start = midOf(seen.account, "f.txt");
    const want = freeCellIn(seen.account);
    const at = insideCell(seen.account, want);
    const b = M.cellBox(M.VIEW_BY_ID[VIEW], want, 0,
      seen.account.client.w, seen.account.client.h);
    const run = await drive(fs, data, [...flags, "--view", VIEW, HOME], [
      [pressEvent(start.x, start.y), moveEvent(at.x, at.y)],
      [dropEvent(at.x, at.y)],
      [pressEvent(b.x + b.w / 2, b.y + b.h / 2)],
    ]);
    check("and the item is still reachable at the cell it was given",
      run.account.selected.map((i) => run.account.rows[i].name), ["f.txt"]);
  }
  if (!loose) {
    /* THE RE-LIST RULE, AND IT IS TWO FACTS. A name that SURVIVES keeps its cell; a name that is
     * GONE loses it, so a file created later with that name is not resurrected onto a square its
     * reader never chose. The removal is done by the FILESYSTEM between two polls, so the listing
     * in hand is genuinely stale — M21's own F5 rig.
     */
    const fs = freshFs();
    const data = new FakeData();
    const seen = await drive(fs, data, ["--view", VIEW, HOME], []);
    const start = midOf(seen.account, "f.txt");
    const want = freeCellIn(seen.account);
    const b = insideCell(seen.account, want);
    let gone = false;
    const run = await drive(fs, data, [...flags, "--view", VIEW, HOME], [
      [pressEvent(start.x, start.y), moveEvent(b.x, b.y)],
      [dropEvent(b.x, b.y)],
      [{ type: 0, mods: 0, a: 0, b: 0, c: 0 }],
      [keysymEvent(WKEY_F5)],
    ], {
      beforePoll: (win) => {
        if (win.script.length === 2 && !gone) {
          gone = true;
          fs.remove(`${HOME}/e.txt`);
          fs.seedFile(`${HOME}/g.txt`, "g\n");
        }
      },
    });
    check("the directory really changed under the window",
      [gone, run.account.refreshes], [true, 1]);
    check("the arranged item kept its cell across the re-read",
      cellOf(run.account, "f.txt"), want);
    check("and the listing really was re-read",
      [run.account.rows.some((r) => r.name === "e.txt"),
        run.account.rows.some((r) => r.name === "g.txt")],
      [false, true]);
  }
  if (!loose) {
    /* A NAME THAT LEFT THE LISTING LOSES ITS CELL. The arranged item is removed by the filesystem
     * and a NEW file is given its name, which is the one case an arrangement could resurrect. */
    const fs = freshFs();
    const data = new FakeData();
    const seen = await drive(fs, data, ["--view", VIEW, HOME], []);
    const start = midOf(seen.account, "f.txt");
    const b = insideCell(seen.account, freeCellIn(seen.account));
    let swapped = false;
    const run = await drive(fs, data, [...flags, "--view", VIEW, HOME], [
      [pressEvent(start.x, start.y), moveEvent(b.x, b.y)],
      [dropEvent(b.x, b.y)],
      [{ type: 0, mods: 0, a: 0, b: 0, c: 0 }],
      [keysymEvent(WKEY_F5)],
      [{ type: 0, mods: 0, a: 0, b: 0, c: 0 }],
      [keysymEvent(WKEY_F5)],
    ], {
      beforePoll: (win) => {
        if (win.script.length === 4 && !swapped) {
          swapped = true;
          fs.remove(`${HOME}/f.txt`);
        }
        // THE NAME COMES BACK AFTER THE PRUNE, which is the resurrection this asserts against.
        if (win.script.length === 2 && swapped) fs.seedFile(`${HOME}/f.txt`, "new f\n");
      },
    });
    check("the name went away and came back", [swapped, run.account.refreshes], [true, 2]);
    check("the arrangement was dropped with the name",
      run.account.arranged.map((a) => a.name), []);
    check("and the new file of that name is laid out by the grid, not by a cell nobody chose",
      cellOf(run.account, "f.txt"),
      M.cellOfSlot(run.account.rows.findIndex((r) => r.name === "f.txt"),
        M.lanesIn(M.VIEW_BY_ID[VIEW], run.account.client.w, run.account.client.h)));
  }
  if (loose) {
    /* THE CONTROL'S OWN READING, so the world is MEASURED and not only asserted against. A loose
     * entry holds a point, which is what every clause above is turning on. */
    const { run } = await dragWithin(flags, "f.txt",
      (account) => insideCell(account, freeCellIn(account)));
    check("`--arrange-loose` holds a POINT and not a cell",
      run.account.arranged.map((a) => Object.keys(a).sort().join(",")), ["loose,name,x,y"]);
  }
}

/* =====================================================================================
   3. THE MODE IS OFF BY DEFAULT, AND IT HAS NO GRID IN DETAILS
   ===================================================================================== */
async function modeClauses() {
  {
    const { run } = await dragWithin([], "f.txt",
      (account) => insideCell(account, freeCellIn(account)));
    check("without `--arrange` the same gesture arranges nothing",
      [run.account.arranging, run.account.arrangements, run.account.arranged], [false, 0, []]);
    check("and the window still reports the self-drop it has always reported",
      run.account.dropWhere.map((d) => d.self), [true]);
  }
  {
    // DETAILS HAS NO CELL, so the flag is on and the behaviour is absent — two different facts.
    const fs = freshFs();
    const data = new FakeData();
    const seen = await drive(fs, data, [HOME], []);
    const y = M.rowMid(seen.account.rows.findIndex((r) => r.name === "f.txt"));
    const run = await drive(fs, data, ["--arrange", HOME], [
      [pressEvent(40, y), moveEvent(80, y)],
      [dropEvent(80, y)],
    ]);
    check("`--arrange` in the `rows` flow is on and arranges nothing",
      [run.account.arranging, run.account.viewFlow, run.account.arrangements, run.account.cells],
      [true, "rows", 0, []]);
  }
  {
    // A NAVIGATION IS A DIFFERENT DIRECTORY, so the arrangement goes with the one it was about.
    const fs = freshFs();
    const data = new FakeData();
    const seen = await drive(fs, data, ["--view", VIEW, HOME], []);
    const start = midOf(seen.account, "f.txt");
    const sub = midOf(seen.account, "sub");
    const b = insideCell(seen.account, freeCellIn(seen.account));
    const run = await drive(fs, data, ["--arrange", "--view", VIEW, HOME], [
      [pressEvent(start.x, start.y), moveEvent(b.x, b.y)],
      [dropEvent(b.x, b.y)],
      [pressEvent(sub.x, sub.y)],
      [{ ...pressEvent(sub.x, sub.y), mods: WPTR_DOWN | WPTR_CLICK2 }],
    ]);
    // THE DOUBLE-CLICK BIT IS IMPORTED AND NEVER SPELLED (`WPTR_CLICK2`), and the re-list is
    // asserted rather than assumed: an arrangement cleared by a navigation that did not happen is
    // a clause about nothing.
    check("a navigation cleared the arrangement with the directory it belonged to",
      [run.account.relists >= 1, run.account.arranged], [true, []]);
  }
}

/* ---- the report ---------------------------------------------------------------------------- */

await programClauses(CONTROL ? ["--arrange-loose"] : ["--arrange"]);
if (!CONTROL) await modeClauses();

const scored = results.map((r) => ({ ...r, ok: INVERT ? !r.ok : r.ok }));
for (const r of scored) {
  const mark = r.ok ? "ok  " : "FAIL";
  const detail = r.ok ? "" : `  got ${JSON.stringify(r.got ?? r.detail)} want ${JSON.stringify(r.want)}`;
  process.stdout.write(`${mark} ${r.name}${detail}\n`);
}
const failed = scored.filter((r) => !r.ok);
process.stdout.write(`\n${scored.length - failed.length} of ${scored.length} ok`
  + `${INVERT ? " (inverted)" : ""}${CONTROL ? " (control: --arrange-loose)" : ""}\n`);

if (CONTROL && !INVERT) {
  /* THE CONTROL IS SCORED AGAINST WHAT IT CLAIMS TO MOVE. A world that moved a different set than
   * `LOOSE_TURNS` names has not demonstrated what it says it has, so it exits 4 rather than
   * reporting a number — `bench/m23-page/drive.py`'s rule. */
  const turned = failed.map((r) => r.name).sort();
  const want = [...LOOSE_TURNS].sort();
  const same = JSON.stringify(turned) === JSON.stringify(want);
  process.stdout.write(`control turned: ${JSON.stringify(turned)}\n`);
  if (!same) {
    process.stdout.write(`control DECLARED: ${JSON.stringify(want)}\n`);
    process.stdout.write("the control did not move the set it names\n");
    process.exit(4);
  }
  process.stdout.write("the control moved exactly the set it names\n");
  process.exit(0);
}
if (INVERT) {
  /* A PROOF THAT SUCCEEDED EXITS 0, which is `scripts/check.py --prove-failure`'s convention and
   * `bench/m21-files/probe.mjs`'s: non-zero is reserved for a proof that failed to fail. What
   * matters is how many clauses were ALREADY failing, because those are the ones inverting cannot
   * show capable of failing. */
  const already = results.filter((r) => !r.ok).length;
  process.stdout.write(`--prove-failure: ${results.length} expectation(s) inverted, `
    + `${already} were already failing\n`);
  process.exit(already === 0 ? 0 : 1);
}
process.exit(failed.length > 0 ? 1 : 0);
