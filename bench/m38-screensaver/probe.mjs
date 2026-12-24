// M38: DOES A desktop notice that nobody is there, and does the saver stay up once it is?
//
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m38-screensaver/probe.mjs
// node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m38-screensaver/probe.mjs
// --controls
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m38-screensaver/probe.mjs \
//        --control idle-from-any-syscall
//
// Under plain node, over the REAL `src/kernel/wins.mjs` with an injected clock, the REAL
// `src/abi.mjs` codec, the REAL `Win.boxForState` expression and the REAL `src/bin/screensaver.mjs`
// emitter. No browser, no DOM, no kernel worker.
//
// WHY A clock can be injected at all: `installWindowKernel` takes `now`, which is what
// `bench/m7-win/probe.mjs` already uses — so both edges of a ten-minute timeout are reachable in
// microseconds instead of being structurally untestable. A probe that had to WAIT for its subject
// would be a probe nobody runs.
//
// The loader is load-BEARING. `src/bin/screensaver.mjs` imports `/src/abi.mjs` by a server-absolute
// path, which node resolves against the filesystem root — so without the hook the program cannot be
// imported at all and the op-count clauses are silently absent. A plain `node` run of this file
// fails to resolve rather than reporting a smaller number, which is the honest direction.
//
// What this cannot cover, and what does: a real surface, a real frame, the z-index that takes the
// saver over the taskbar, and whether a reader's own mouse dismisses it. Those need a browser and a
// hand, and `scripts/check.py --only m38` and `bench/m38-screensaver/firefox-saver.py` drive them.

import {
  WEV_KEY, WEV_POINTER, WEV_WHEEL, WEV_DRAG_ENTER, WEV_CLOSE,
  WPTR_DOWN, WPTR_UP, WPTR_MOVE, WPTR_LEAVE,
  WMOD_RELEASE,
  WROLE_NORMAL, WROLE_DESKTOP, WROLE_SCREENSAVER,
  WST_MAX, WST_MIN,
  WMODAL_SYSTEM, WMODE_BLOCKING,
  EBUSY, EINVAL,
  MAX_INLINE, DL_MAX_OPS, DL_CLEAR, DL_LINE,
  formatIdleText, parseIdleText, IDLE_PATH,
} from "../../src/abi.mjs";

const argv = process.argv.slice(2);
const control = (() => {
  const i = argv.indexOf("--control");
  return i < 0 ? "" : String(argv[i + 1] || "");
})();

/**
 * What each control breaks in the real source, and the clauses it declares it must move.
 *
 * The patch is to the shipped file, in a copy that is then imported, and no clause below knows which
 * world it is in. A control that re-implemented the broken rule locally would assert against its own
 * copy and would pass over a tree in which the rule had been DELETED — `CLAUDE.md`'s "attached to
 * nothing" species.
 *
 * Every needle MUST appear exactly once or the run exits 2. A half-matched needle scores a
 * half-broken tree as the broken one, which is the species that is invisible from the number.
 */
const CONTROLS = {
  "idle-from-any-syscall": {
    why: "the idle clock is reset by ANY syscall rather than by an input record — the obvious "
       + "design, and the one that cannot work. A screen saver repaints every frame and every "
       + "repaint is a `win_draw`, so the saver resets the clock it is waiting on and blanks for "
       + "exactly zero frames. Nothing throws and `/proc/idle` reads correctly the whole time",
    /* the patch puts the reset in `draw`, which is where "any syscall" actually bites. The first
     * version of this control renamed `noteInput` and defined an identical one beside it, which
     * changed NOTHING: the gate caught it as two declared clauses that held, which is `CLAUDE.md`'s
     * "inert" species and is invisible from the clause count alone. */
    patch: {
      at: "src/kernel/wins.mjs",
      find: "  draw(win, ops, blits = null) {\n    if (win.destroyed || !win.attached) {",
      with: "  draw(win, ops, blits = null) {\n    this.noteInput();\n"
          + "    if (win.destroyed || !win.attached) {",
    },
    moves: [
      "a saver's own repaint does not reset the idle clock",
      "...so a saver that has blanked is still blanked a thousand frames later",
    ],
  },
  "idle-on-a-still-pointer": {
    why: "a buttonless pointer move to the point the pointer is already at counts as a reader. "
       + "A full-screen window appearing under a stationary cursor makes the browser report that "
       + "cursor again, and a saver blanking IS a full-screen window appearing — so the saver is "
       + "dismissed by its own arrival, blanks again at the next timeout, and cycles for ever",
    patch: {
      at: "src/kernel/wins.mjs",
      find: "    if (!same) return true;",
      with: "    if (true) return true;",
    },
    moves: [
      "a buttonless move to the same point is not a reader",
      "...and is counted as a still move rather than silently dropped",
      "a saver survives a stationary cursor being reported again",
    ],
  },
  "saver-sized-to-the-work-area": {
    why: "`Win.boxForState` answers the WORK AREA for a saver instead of the whole surface, which "
       + "is `WST_MAX`'s rule applied to a role it is wrong for. The saver then stops exactly at "
       + "the top of the taskbar: the strip stays on screen, lit, under a screen that is otherwise "
       + "blank. It is the single word that separates this role from a maximized window",
    patch: {
      at: "src/wm/window.mjs",
      find: "    if (this.role === WROLE_SCREENSAVER) return { x: 0, y: 0, ...this.surface() };",
      with: "    if (this.role === WROLE_SCREENSAVER) return { ...wa };",
    },
    moves: [
      "a saver covers the whole surface and not the work area",
      "...so the strip the shell reserved is covered too",
    ],
  },
  "every-input-is-a-press": {
    why: "`keys` counts every input record rather than only an `EV_KEY`-class press, so the press "
       + "count and the input count are one number written twice. The saver reads `keys` and is "
       + "therefore dismissed by a mouse nudged on a desk, by a pointer crossing the window the "
       + "blank put under it, and by the release of the keystroke that was the reader's last act — "
       + "which is the tree before the field existed, wearing the new field's name. Nothing "
       + "throws, `/proc/idle` parses, and both counts read plausibly",
    /* THE PREDICATE AND NOT THE CALL SITE, deliberately. Patching `feed` to pass `true` would also
     * be this world, but `#readerPressed` is what the clauses are about — a control on the call
     * site would pass over a predicate that had been deleted. */
    patch: {
      at: "src/kernel/wins.mjs",
      find: "    if (ev.type === WEV_KEY) return ((ev.mods | 0) & WMOD_RELEASE) === 0;",
      with: "    if (ev.type === WEV_KEY) return true;",
    },
    moves: [
      "a key coming up is a reader and not a press",
      "the press count counts the presses and the input count counts the rest",
    ],
  },
  "a-move-is-a-press": {
    why: "the pointer half of the same mistake, which the key half's control cannot reach: every "
       + "pointer record counts as a press rather than only a button going down. This is the "
       + "owner's stated requirement inverted — a mouse moved across a blanked desktop wakes it — "
       + "and it is the half a reader meets first, a mouse being the thing on a desk that moves "
       + "without a hand on it",
    patch: {
      at: "src/kernel/wins.mjs",
      find: "    if (ev.type === WEV_POINTER) return ((ev.mods | 0) & WPTR_DOWN) !== 0;",
      with: "    if (ev.type === WEV_POINTER) return true;",
    },
    moves: [
      "a mouse button coming up is a reader and not a press",
      "a buttonless move is a reader and not a press",
      "a mouse moved across a blanked desktop never moves the press count",
      "the press count counts the presses and the input count counts the rest",
    ],
  },
  "no-raise-pin": {
    why: "a window raised under a live saver is left above it. `win_raise` is a syscall, so a "
       + "program on a timer can raise a window with nobody at the keyboard — and the first thing "
       + "a returning reader sees is half a screen saver with somebody's terminal through it",
    patch: {
      at: "src/kernel/wins.mjs",
      find: "    this.#pinScreensaver();\n    this.postStack();",
      with: "    this.postStack();",
    },
    moves: [
      "a window raised under a live saver lands below it",
      "...and the kernel counts having put it back",
    ],
  },
};

if (argv.includes("--controls")) {
  for (const [name, spec] of Object.entries(CONTROLS)) {
    console.log(`--control ${name}`);
    console.log(`    ${spec.why}`);
    console.log(`    patches ${spec.patch.at}`);
    for (const m of spec.moves) console.log(`    moves: ${m}`);
  }
  process.exit(0);
}

/**
 * Import the real modules, or patched copies of them.
 *
 * The whole graph is copied and not just the patched file. `src/kernel/wins.mjs` imports
 * `../abi.mjs` and `../fs/ring.mjs` by relative path, so a copy written to a temp directory cannot
 * resolve them — and a copy written BESIDE the original would overwrite the shipped file. The copy
 * therefore goes in a sibling directory of `src/` with the imports left exactly as they are, under a
 * name the repository ignores, and is removed in a `finally`.
 */
async function loadModules() {
  if (!control) {
    return {
      wins: await import("../../src/kernel/wins.mjs"),
      window: await import("../../src/wm/window.mjs"),
      cleanup: () => {},
    };
  }
  const spec = CONTROLS[control];
  if (!spec) {
    console.error(`no such control ${control}; have ${Object.keys(CONTROLS).join(", ")}`);
    process.exit(2);
  }
  const { readFileSync, writeFileSync, rmSync, copyFileSync } = await import("node:fs");
  const { join, dirname, basename } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const target = join(root, spec.patch.at);
  const text = readFileSync(target, "utf8");
  const hits = text.split(spec.patch.find).length - 1;
  if (hits !== 1) {
    console.error(`STALE AS A RIG: control ${control} needs its needle exactly once in `
      + `${spec.patch.at} and found ${hits}.\n  needle: ${JSON.stringify(spec.patch.find)}`);
    process.exit(2);
  }
  /* the shipped file is edited in place and reverted in A `finally`, which is what
   * `scripts/check_probes.py --prove-failure` and `bench/theme/firefox-switch.py --prove-failure`
   * both do. The alternative — a copy elsewhere — cannot resolve this module's own relative
   * imports, and a copy beside it would not be the module the importers import. The original bytes
   * are held here and the backup file is the belt: a crash between the write and the revert leaves
   * `<file>.m38-backup` on disk with the real contents in it. */
  const backup = join(dirname(target), `${basename(target)}.m38-backup`);
  copyFileSync(target, backup);
  writeFileSync(target, text.replace(spec.patch.find, spec.patch.with));
  const cleanup = () => {
    writeFileSync(target, text);
    rmSync(backup, { force: true });
  };
  try {
    return {
      wins: await import("../../src/kernel/wins.mjs"),
      window: await import("../../src/wm/window.mjs"),
      cleanup,
    };
  } catch (e) {
    cleanup();
    throw e;
  }
}

/**
 * Every control's needle is checked on every run, and not only the one being used.
 *
 * `loadModules` already refuses a needle it cannot find exactly once — but only for the control it
 * was asked for, so a control nobody ran could rot indefinitely while the plain run stayed 65 of 65
 * green. That is what happened: `--control saver-sized-to-the-work-area` was written against
 * `return { ...this.surface() };`, the fix for a separate defect made that line
 * `return { x: 0, y: 0, ...this.surface() };`, and the control exited 2 for two days of commits
 * with nothing saying so. `--controls` only LISTS them and `scripts/check_probes.py` runs this file
 * without `--control`, so neither could see it.
 *
 * A clause with a dead negative control is a clause with no negative control, and inversion alone
 * does not close that (`CLAUDE.md` §Verification). So the plain run now refuses to report a verdict
 * while any control is unrunnable: it is the control ON the controls that this file's own header
 * asks of every other rig.
 */
async function auditControls() {
  const { readFileSync } = await import("node:fs");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const bad = [];
  for (const [name, spec] of Object.entries(CONTROLS)) {
    let text = "";
    try {
      text = readFileSync(join(root, spec.patch.at), "utf8");
    } catch (e) {
      bad.push(`${name}: ${spec.patch.at} could not be read (${e.code || e.message})`);
      continue;
    }
    const hits = text.split(spec.patch.find).length - 1;
    if (hits !== 1) {
      bad.push(`${name}: its needle appears ${hits} time(s) in ${spec.patch.at}, wanted exactly `
        + `1\n      needle: ${JSON.stringify(spec.patch.find)}`);
    }
  }
  if (bad.length) {
    console.error("STALE AS A RIG: %d of %d control(s) cannot run, so the clauses they declare "
      + "have no negative control:", bad.length, Object.keys(CONTROLS).length);
    for (const row of bad) console.error("  - " + row);
    process.exit(2);
  }
}

await auditControls();

const loaded = await loadModules();
const { Window, WinMgr, installWindowKernel } = loaded.wins;
const { Win } = loaded.window;
/** The program, imported through the loader hook so it is the file that ships. */
const saver = await import("/src/bin/screensaver.mjs");

// ---- the harness ------------------------------------------------------------------------------

const results = [];
const seen = new Set();
const clause = (name, cond, detail = "") => {
  if (seen.has(name)) {
    console.error(`DUPLICATE CLAUSE NAME ${JSON.stringify(name)}: a control declares a subset by `
      + "name, so two clauses sharing one cannot both be scored");
    process.exit(2);
  }
  seen.add(name);
  results.push({ name, ok: !!cond, detail: cond ? "" : String(detail) });
};
const is = (name, got, want) => clause(
  name, JSON.stringify(got) === JSON.stringify(want),
  `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

let clock = 0;
const posts = [];
installWindowKernel({
  reply: (slot) => { slot.seq += 1; },
  post: (m) => { posts.push(m); },
  now: () => clock,
  pollWake: () => {},
});

let nextPid = 1;
/** A pid, as `WinMgr.create` takes one. `Window`'s own slot plumbing is `bench/m7-win/probe.mjs`'
 *  subject and nothing here reads an event back, so a pid is all this needs. */
const makeSlot = () => ({ pid: nextPid++ });

function freshMgr() {
  posts.length = 0;
  clock = 0;
  return new WinMgr();
}

/** Create a window on the manager, as `win_create` does. `create` returns the `Window` — not a
 *  `{fd, win}` row, which is `src/kernel/calls.mjs`' shape one layer up — so a probe that indexed
 *  `.win` here would be reading `undefined` and every stack clause would compare `undefined`
 *  against `undefined` and pass. */
function spawnWin(mgr, slot, opts = {}) {
  const w = mgr.create(slot.pid, { title: "w", w: 400, h: 300, x: 0, y: 0, ...opts });
  if (typeof w === "number") {
    console.error(`gate: win_create answered ${w}, so this probe has no window to measure`);
    process.exit(2);
  }
  return w;
}

// ---- the idle clock ----------------------------------------------------------------------------

{
  const mgr = freshMgr();
  clock = 12345;
  is("with no input ever, idle is the time since the kernel came up", mgr.idleMs(), 12345);
  is("...and `inputs` is zero, which is what says so", mgr.idleReport().inputs, 0);

  const slot = makeSlot();
  const w = spawnWin(mgr, slot);
  clock = 20000;

  const inputAt = (type, mods, a = 0, b = 0) => {
    mgr.feed(w.id, { type, mods, a, b });
  };

  // Each kind, from a clock that has run on, asserted by the idle reading going back to zero.
  for (const [what, type, mods] of [
    ["a key", WEV_KEY, 0],
    ["a pointer press", WEV_POINTER, WPTR_DOWN],
    ["a pointer release", WEV_POINTER, WPTR_UP],
    ["a wheel notch", WEV_WHEEL, 0],
  ]) {
    clock += 60000;
    const before = mgr.idleMs();
    inputAt(type, mods, 10 + mgr.inputs, 20);
    clause(`${what} is a reader`, mgr.idleMs() === 0 && before > 0,
      `idle went ${before} -> ${mgr.idleMs()}`);
  }
  is("and each of them was counted", mgr.idleReport().inputs, 4);
}

// A key SUPPRESSED by a modal is still a reader. The sharp one: suppression is about which program
// may act on an event, and this is about whether a person is there.
{
  const mgr = freshMgr();
  const a = makeSlot();
  const b = makeSlot();
  const owner = spawnWin(mgr, a);
  const dialog = spawnWin(mgr, b, { owner: owner.id });
  is("the dialog took its owner", dialog.owner, owner.id);
  is("the dialog is system-modal and blocking",
    mgr.setModal(dialog, WMODAL_SYSTEM, WMODE_BLOCKING), 0);
  clause("...so the owner's input really is suppressed",
    mgr.blockingFor(owner) !== null, "nothing blocks the owner, so this measures nothing");
  clock = 300000;
  const before = mgr.stats.suppressed;
  const delivered = mgr.feed(owner.id, { type: WEV_KEY, mods: 0, a: 0, b: 0 });
  clause("a key a modal suppressed is still a reader",
    mgr.idleMs() === 0 && delivered === false && mgr.stats.suppressed === before + 1,
    `idle ${mgr.idleMs()}, delivered ${delivered}, suppressed ${before} -> ${mgr.stats.suppressed}`);
}

// A key RELEASE no window asked for is dropped before delivery, and is still a reader.
{
  const mgr = freshMgr();
  const slot = makeSlot();
  const w = spawnWin(mgr, slot);
  clause("this window did not ask for key releases", w.wantsKeyRelease !== true,
    "it asked, so the drop below is not exercised");
  clock = 300000;
  const before = mgr.stats.releasesDropped | 0;
  const delivered = mgr.feed(w.id, { type: WEV_KEY, mods: WMOD_RELEASE, a: 0, b: 0 });
  clause("a key release nothing asked for is still a reader",
    mgr.idleMs() === 0 && delivered === false
      && (mgr.stats.releasesDropped | 0) === before + 1,
    `idle ${mgr.idleMs()}, delivered ${delivered}, dropped ${before} -> `
      + `${mgr.stats.releasesDropped | 0}`);
}

// What is NOT a reader.
//
// Every clause here compares idle before against idle after, and never idle against the clock. The
// first draft did the second and three clauses failed over correct code: each earlier clause in
// this
// block legitimately resets `lastInputAt`, so `idleMs()` is the time since the LAST of them and not
// since zero. A before/after pair is also the sharper assertion — it says the record changed
// nothing, which is the claim — where equality with the clock only says the clock is where the
// probe put it.
{
  const mgr = freshMgr();
  const slot = makeSlot();
  const w = spawnWin(mgr, slot);
  // Put the pointer somewhere first, so the still-move test below has a mark to compare against.
  mgr.feed(w.id, { type: WEV_POINTER, mods: WPTR_MOVE, a: 100, b: 100 });

  /** Feed one record across a 60-second gap and report what the idle reading did. */
  const across = (ev) => {
    clock += 60000;
    const before = mgr.idleMs();
    const took = mgr.feed(w.id, ev);
    return { before, after: mgr.idleMs(), took };
  };
  /** The record left the clock alone, AND the gap was real — a zero gap would make "unchanged"
   *  true of an input record too, which is the tautology this guards against. */
  const untouched = (name, r) => clause(name, r.after === r.before && r.before >= 60000,
    `idle ${r.before} -> ${r.after} (took it: ${r.took})`);

  untouched("a pointer leave is not a reader",
    across({ type: WEV_POINTER, mods: WPTR_LEAVE, a: 0, b: 0 }));

  const stillBefore = mgr.stats.stillMoves | 0;
  untouched("a buttonless move to the same point is not a reader",
    across({ type: WEV_POINTER, mods: WPTR_MOVE, a: 100, b: 100 }));
  is("...and is counted as a still move rather than silently dropped",
    (mgr.stats.stillMoves | 0) - stillBefore, 1);

  const forged = across({ type: WEV_DRAG_ENTER, mods: 0, a: 0, b: 0 });
  clause("a drag record only the kernel may produce is not a reader",
    forged.after === forged.before && forged.took === false,
    `idle ${forged.before} -> ${forged.after}, took it ${forged.took}`);

  const bad = across({ type: WEV_POINTER, mods: WPTR_LEAVE | WPTR_DOWN, a: 5, b: 5 });
  clause("a pointer record claiming a leave AND a press is not a reader",
    bad.after === bad.before && bad.took === false,
    `idle ${bad.before} -> ${bad.after}, took it ${bad.took}`);

  untouched("a close request is not a reader", across({ type: WEV_CLOSE, mods: 0, a: 0, b: 0 }));

  // ...and the two that ARE, from the same still mark, so the pair is measured against one state.
  const moved = across({ type: WEV_POINTER, mods: WPTR_MOVE, a: 101, b: 100 });
  clause("a buttonless move of one pixel IS a reader",
    moved.after === 0 && moved.before >= 60000, `idle ${moved.before} -> ${moved.after}`);

  const pressed = across({ type: WEV_POINTER, mods: WPTR_DOWN, a: 101, b: 100 });
  clause("a press at the point the pointer already occupies is a reader",
    pressed.after === 0 && pressed.before >= 60000,
    `idle ${pressed.before} -> ${pressed.after}`);
}

// ---- what is a PRESS, which is a different question from what is a reader ----------------------
//
// `inputs` answers "did a person do something" and `keys` answers "did they press something", and
// the gap between the two is the whole of why the saver wakes on one and not the other. Every
// clause here reads BOTH counts across one record, because a field written into both is the defect
// a clause reading `keys` alone cannot see: it would move correctly on every press and also on
// every move, and the saver would be back to being dismissed by a mouse on a desk.
{
  const mgr = freshMgr();
  const slot = makeSlot();
  const w = spawnWin(mgr, slot);
  // The window asks for releases, so a release REACHES a window here and the clause below is about
  // the count and not about delivery. Without it `feed` drops the release and the two readings
  // would agree for the wrong reason.
  w.wantsKeyRelease = true;
  mgr.feed(w.id, { type: WEV_POINTER, mods: WPTR_MOVE, a: 200, b: 200 });

  /** Feed one record and report what BOTH counts did. */
  const counts = (ev) => {
    const r0 = mgr.idleReport();
    mgr.feed(w.id, ev);
    const r1 = mgr.idleReport();
    return { inputs: r1.inputs - r0.inputs, keys: r1.keys - r0.keys };
  };
  /* WHAT THIS BLOCK FED, ACCUMULATED AS IT GOES, so the total clause below is derived from the
   * records rather than written out. A hand-written total is the figure a seventh clause added here
   * silently falsifies, and `docs/PRACTICES.md` P9 is about exactly that species of stale count. */
  const want = { inputs: 0, keys: 0 };
  /** A record that is a reader AND a press: both counts move by one. */
  const isPress = (name, ev) => {
    const d = counts(ev);
    want.inputs += 1;
    want.keys += 1;
    clause(name, d.inputs === 1 && d.keys === 1, `inputs +${d.inputs}, keys +${d.keys}`);
  };
  /** A record that is a reader and NOT a press: `inputs` moves and `keys` does not. The second half
   *  is the claim; the first is what stops the clause passing over a record nothing counted. */
  const notPress = (name, ev) => {
    const d = counts(ev);
    want.inputs += 1;
    clause(name, d.inputs === 1 && d.keys === 0, `inputs +${d.inputs}, keys +${d.keys}`);
  };

  isPress("a key going down is a press", { type: WEV_KEY, mods: 0, a: 97, b: 0 });
  isPress("a mouse button going down is a press",
    { type: WEV_POINTER, mods: WPTR_DOWN, a: 201, b: 200, c: 1 });

  notPress("a key coming up is a reader and not a press",
    { type: WEV_KEY, mods: WMOD_RELEASE, a: 97, b: 0 });
  notPress("a mouse button coming up is a reader and not a press",
    { type: WEV_POINTER, mods: WPTR_UP, a: 202, b: 200 });
  notPress("a buttonless move is a reader and not a press",
    { type: WEV_POINTER, mods: WPTR_MOVE, a: 203, b: 200 });
  notPress("a wheel is a reader and not a press",
    { type: WEV_WHEEL, mods: 0, a: 0, b: 1 });

  /* THE TOTALS, AND THE FIRST DRAFT OF THIS CLAUSE WAS `keys > 0 && keys < inputs` — which HELD
   * under both of the controls aimed at it, because each breaks one half of `#readerPressed` and
   * the other half still separates the counts. The gate refused the run and said so, which is the
   * "a control satisfied by any failure verifies nothing" rule arriving from the clause's side:
   * an inequality with two thousand records of slack cannot be crossed by breaking half a
   * predicate. The exact pair can, and is derived from what was fed rather than written out.
   *
   * `+ 1` is the positioning move at the top of the block, which is an input and not a press. */
  const end = mgr.idleReport();
  clause("the press count counts the presses and the input count counts the rest",
    end.keys === want.keys && end.inputs === want.inputs + 1,
    `keys ${end.keys} of wanted ${want.keys}, inputs ${end.inputs} of wanted ${want.inputs + 1}`);
}

// A moving mouse over a blanked desktop, which is the gesture the owner asked NOT to wake it. One
// real move per frame for a simulated minute: `inputs` must climb every frame — these are real
// reader movements and the idle clock is right to believe them — and `keys` must not move at all.
{
  const mgr = freshMgr();
  const slot = makeSlot();
  const w = spawnWin(mgr, slot);
  clock = 600000;
  const at = mgr.idleReport();
  let moved = 0;
  for (let f = 0; f < 1200; f += 1) {
    clock += 50;
    // A DIFFERENT point each frame, so `#readerMoved` takes every one. A still move would make this
    // clause hold for constraint 457's reason instead of this one, which is the wrong measurement.
    mgr.feed(w.id, { type: WEV_POINTER, mods: WPTR_MOVE, a: 100 + (f % 400), b: 400 });
    moved += 1;
  }
  const after = mgr.idleReport();
  clause("a mouse moved across a blanked desktop never moves the press count",
    after.keys === at.keys && after.inputs === at.inputs + moved,
    `keys ${at.keys} -> ${after.keys} over ${moved} real moves, inputs ${at.inputs} -> `
      + `${after.inputs}`);
}

// The design the `idle-from-any-syscall` control restores. A blanked saver repaints; if drawing
// counted, the clock would never reach the timeout again — so the saver that is up comes straight
// down. Measured as frames-still-blanked over a thousand frames.
{
  const mgr = freshMgr();
  const slot = makeSlot();
  const w = spawnWin(mgr, slot);
  is("the window took the saver role", mgr.setRole(w, WROLE_SCREENSAVER), 0);
  clock = 600000;
  const idleAtBlank = mgr.idleMs();
  const inputsAtBlank = mgr.idleReport().inputs;
  let blankedFrames = 0;
  for (let f = 0; f < 1000; f += 1) {
    clock += 50;
    // What a frame IS: a draw and an idle read. Neither is an input record.
    mgr.draw(w, [{ op: DL_CLEAR, a0: 0 }]);
    const reading = parseIdleText(formatIdleText(mgr.idleReport()));
    if (reading.inputs === inputsAtBlank) blankedFrames += 1;
  }
  clause("a saver's own repaint does not reset the idle clock",
    mgr.idleReport().inputs === inputsAtBlank && mgr.idleMs() > idleAtBlank,
    `inputs ${inputsAtBlank} -> ${mgr.idleReport().inputs}, idle ${idleAtBlank} -> `
      + `${mgr.idleMs()}`);
  is("...so a saver that has blanked is still blanked a thousand frames later", blankedFrames, 1000);
}

// A stationary cursor reported again, which is what blanking provokes. One still move per frame for
// a simulated minute, and the saver must survive every one of them.
{
  const mgr = freshMgr();
  const slot = makeSlot();
  const w = spawnWin(mgr, slot);
  mgr.feed(w.id, { type: WEV_POINTER, mods: WPTR_MOVE, a: 640, b: 400 });
  clock = 600000;
  const inputsAtBlank = mgr.idleReport().inputs;
  let dismissals = 0;
  for (let f = 0; f < 1200; f += 1) {
    clock += 50;
    mgr.feed(w.id, { type: WEV_POINTER, mods: WPTR_MOVE, a: 640, b: 400 });
    if (mgr.idleReport().inputs !== inputsAtBlank) dismissals += 1;
  }
  is("a saver survives a stationary cursor being reported again", dismissals, 0);
}

// ---- the file ----------------------------------------------------------------------------------

{
  const mgr = freshMgr();
  clock = 4821;
  const text = formatIdleText(mgr.idleReport());
  const back = parseIdleText(text);
  is("the kernel's reading survives the file it is published in",
    [back.why, back.idleMs, back.inputs], ["", 4821, 0]);
  clause("the file is the `key:\\tvalue` shape the rest of /proc uses",
    /^idlems:\t\d+\ninputs:\t\d+\nkeys:\t\d+\n$/.test(text), JSON.stringify(text));
  clause("a reader that cannot parse it is told so rather than given a zero",
    parseIdleText("idlems: not-a-number\ninputs:\t3\nkeys:\t0\n").why.startsWith(IDLE_PATH),
    JSON.stringify(parseIdleText("idlems: not-a-number\ninputs:\t3\nkeys:\t0\n")));
  /* THE PRESS COUNT IS REFUSED THE SAME WAY, and this clause is not the one above restated: a
   * parser that defaulted `keys` to 0 refuses nothing and holds a BLANKED screen over a reader
   * pressing keys, which is the opposite failure to the one `idlems` guards and the worse of the
   * two — a desktop that never blanks is a cosmetic loss. */
  clause("a file with no press count is refused rather than read as no presses",
    parseIdleText("idlems:\t10\ninputs:\t3\n").why.startsWith(IDLE_PATH),
    JSON.stringify(parseIdleText("idlems:\t10\ninputs:\t3\n")));
}

// ---- the role -----------------------------------------------------------------------------------

{
  const mgr = freshMgr();
  const a = makeSlot();
  const b = makeSlot();
  const first = spawnWin(mgr, a);
  const second = spawnWin(mgr, b);
  is("one window may be the saver", mgr.setRole(first, WROLE_SCREENSAVER), 0);
  is("a second is refused as busy", mgr.setRole(second, WROLE_SCREENSAVER), -EBUSY);
  is("...and the refusal is counted", mgr.stats.refusedRole > 0, true);
  is("the saver is the live saver the manager reports", mgr.screensaver().id, first.id);
  is("the role is one-way: a saver cannot become an ordinary window",
    mgr.setRole(first, WROLE_NORMAL), -EINVAL);
  is("a saver cannot be maximized", mgr.setState(first, WST_MAX), -EINVAL);
  is("a saver cannot be minimized", mgr.setState(first, WST_MIN), -EINVAL);
  is("a saver cannot also be the desktop", mgr.setRole(first, WROLE_DESKTOP), -EINVAL);
}

{
  const mgr = freshMgr();
  const a = makeSlot();
  const owner = spawnWin(mgr, a);
  const owned = spawnWin(mgr, a, { owner: owner.id });
  is("an owned window may not be the saver", mgr.setRole(owned, WROLE_SCREENSAVER), -EINVAL);
  is("nor may one that owns another", mgr.setRole(owner, WROLE_SCREENSAVER), -EINVAL);
}

// A window that was MINIMIZED when it took the role comes back to normal, and both sides are told.
{
  const mgr = freshMgr();
  const slot = makeSlot();
  const w = spawnWin(mgr, slot);
  is("the window minimized", mgr.setState(w, WST_MIN), WST_MIN);
  posts.length = 0;
  is("a minimized window may still take the role", mgr.setRole(w, WROLE_SCREENSAVER), 0);
  is("...and it is normal again", w.state, 0);
  clause("...and the page was told, or the frame would stay hidden for ever",
    posts.some((m) => m.t === "win-show" && m.win === w.id && m.state === 0),
    JSON.stringify(posts.map((m) => m.t)));
}

// ---- the stack
// ------------------------------------------------------------------------------------

{
  const mgr = freshMgr();
  const a = makeSlot();
  const b = makeSlot();
  const c = makeSlot();
  const under = spawnWin(mgr, a);
  const sav = spawnWin(mgr, b);
  is("taking the role puts the saver on top", (() => {
    mgr.setRole(sav, WROLE_SCREENSAVER);
    return mgr.stack[mgr.stack.length - 1];
  })(), sav.id);

  const pinnedBefore = mgr.stats.pinnedSaver | 0;
  const raisesBefore = mgr.stats.raises | 0;
  const blockedBefore = mgr.stats.blocked | 0;
  mgr.raise(under);
  is("a window raised under a live saver lands below it",
    mgr.stack[mgr.stack.length - 1], sav.id);
  clause("...and the kernel counts having put it back",
    (mgr.stats.pinnedSaver | 0) === pinnedBefore + 1,
    `pinnedSaver ${pinnedBefore} -> ${mgr.stats.pinnedSaver | 0}`);
  /* Granted is read off the counters and not off the window's POSITION, and that is the second
   * thing `--control no-raise-pin` taught. Written as "second from the top" this clause ALSO failed
   * under that control — so the control read as wider than its declaration when in fact the clause
   * was measuring the pin a second time under a different name. The raise being granted and the
   * saver being on top are two claims, and only one of them is the pin's. */
  clause("...and the raise itself was GRANTED, not refused",
    (mgr.stats.raises | 0) === raisesBefore + 1 && (mgr.stats.blocked | 0) === blockedBefore,
    `raises ${raisesBefore} -> ${mgr.stats.raises | 0}, `
      + `blocked ${blockedBefore} -> ${mgr.stats.blocked | 0}`);

  const made = spawnWin(mgr, c);
  is("a window created under a live saver lands below it too",
    mgr.stack[mgr.stack.length - 1], sav.id);
  clause("...and it is still above the windows that were already there",
    mgr.stack.indexOf(made.id) > mgr.stack.indexOf(under.id),
    `stack ${JSON.stringify(mgr.stack)}`);
  is("the report names the saver so a check need not guess which window it is",
    mgr.report().screensaver, sav.id);
}

// With no saver the pin does nothing, which is what says the clauses above are about the saver and
// not about raising in general.
{
  const mgr = freshMgr();
  const a = makeSlot();
  const b = makeSlot();
  const first = spawnWin(mgr, a);
  const second = spawnWin(mgr, b);
  mgr.raise(first);
  is("with no saver, a raised window is on top as it always was",
    mgr.stack[mgr.stack.length - 1], first.id);
  is("...and nothing was pinned", mgr.stats.pinnedSaver | 0, 0);
  is("...and the report says there is no saver", mgr.report().screensaver, 0);
  clause("the second window is where the raise left it",
    mgr.stack.indexOf(second.id) === 0, JSON.stringify(mgr.stack));
}

// ---- the geometry
// ----------------------------------------------------------------------------------

// `Win.boxForState` is called on its own prototype over a hand-built receiver, because the `Win`
// constructor builds DOM elements and there is no DOM here. It reads exactly four things — `role`,
// `state`, `workAreaOf` and `surface` — so the expression under test is the shipped one and not a
// transcription of it. A probe that recomputed the rule locally would pass over a deleted rule.
{
  const SURFACE = { x: 0, y: 0, w: 1280, h: 820 };
  const STRIP = 40;
  const WORK = { x: 0, y: 0, w: 1280, h: 820 - STRIP };
  /* `workArea` is the prototype's TOO AND NOT A STUB, because `boxForState` calls it and it is
   * where the `noWorkArea` geometry control and the positive-extent guard live. Stubbing it would
   * leave this measuring an expression one call shallower than the one that ships. */
  /* `surface()` ANSWERS `{w, h}` and no origin, because that is what the real one answers
   * (`src/wm/window.mjs`'s `surface()` returns `{w: …, h: …}` off a bounding rect and nothing
   * else). A double that handed back an origin would be gentler than the thing it stands for,
   * which is constraint 98 — and specifically gentler about the defect this clause is now the guard
   * for: `boxForState` spread `surface()` bare, so the box had no `x`/`y`, `Win.apply` wrote
   * `data-x="undefined"` and every reader of the frame's geometry got `NaN`. With an origin in the
   * double, reverting that fix leaves this probe 65 of 65 green. */
  const receiverFor = (role) => ({
    role,
    state: 0,
    surface: () => ({ w: SURFACE.w, h: SURFACE.h }),
    workAreaOf: () => ({ ...WORK }),
    workArea: Win.prototype.workArea,
  });
  const boxOf = (role) => Win.prototype.boxForState.call(receiverFor(role));

  const sav = boxOf(WROLE_SCREENSAVER);
  is("a saver covers the whole surface and not the work area", sav, SURFACE);
  is("...so the strip the shell reserved is covered too", sav.h - WORK.h, STRIP);
  is("a desktop is still the work area, which is the role this one is not",
    boxOf(WROLE_DESKTOP), WORK);
  clause("and a maximized ordinary window is still the work area",
    JSON.stringify(Win.prototype.boxForState.call(
      { ...receiverFor(WROLE_NORMAL), state: WST_MAX })) === JSON.stringify(WORK),
    "a maximized window grew past the taskbar, which would break M16");
}

// ---- the picture
// ------------------------------------------------------------------------------------

// The batch is priced from the emitter and not estimated. The kernel refuses an oversize batch
// WHOLE, so a count that disagrees with `paintOps` by one op is a window that draws nothing at all
// rather than most of itself (M37's own finding). The INEQUALITY against DL_MAX_OPS is not the gate
// — 2,043 ops of margin cannot be crossed by any plausible edit to that file — so what is asserted
// is that the constant and the emitter AGREE.
{
  const W = 1280;
  const H = 780;
  let s = 99;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  // `step` is exported and `makeShapes` is not, so the shapes are built the way the program builds
  // them: by stepping from the first frame. TRAIL frames fills every trail.
  const shapes = [0, 1].map(() => ({
    vertices: [0, 1, 2, 3].map(() => ({
      x: rnd() * W, y: rnd() * H, dx: 2.6, dy: -2.6,
    })),
    trail: [],
  }));
  for (let f = 0; f < 40; f += 1) saver.step(shapes, W, H);

  const ops = saver.paintOps(shapes, 1);
  /* NO `??` Fallback on the constant. An absent `OPS_PER_FRAME` would then be scored against a
   * literal written here, which is a second definition of the thing under test and would pass over
   * a program that stopped publishing it at all. `undefined` fails loudly instead. */
  is("one frame is the number of ops the program says it is", ops.length, saver.OPS_PER_FRAME);
  clause("...and that is inside the batch ceiling", ops.length < DL_MAX_OPS,
    `${ops.length} ops against ${DL_MAX_OPS}`);
  is("a frame clears before it draws", ops[0].op, DL_CLEAR);
  clause("every other op is a line", ops.slice(1).every((o) => o.op === DL_LINE),
    JSON.stringify([...new Set(ops.map((o) => o.op))]));

  // Every polygon is closed. Four vertices and four lines, with the fourth running back to the
  // first: a loop that stopped at `VERTICES - 1` draws three sides and looks deliberate.
  const lines = ops.slice(1);
  let closed = 0;
  for (let i = 0; i + 4 <= lines.length; i += 4) {
    const quad = lines.slice(i, i + 4);
    const endsWhereItBegan = quad[3].a2 === quad[0].a0 && quad[3].a3 === quad[0].a1;
    const joins = quad.every((l, n) => n === 0
      || (l.a0 === quad[n - 1].a2 && l.a1 === quad[n - 1].a3));
    if (endsWhereItBegan && joins) closed += 1;
  }
  is("every trailed polygon is a closed loop", closed, lines.length / 4);

  // The trail is copies and not aliases. Pushing the live array gives TRAIL views of one polygon,
  // every entry identical — and it still draws, as a single bright quadrilateral.
  const head = shapes[0].trail[shapes[0].trail.length - 1];
  const tail = shapes[0].trail[0];
  clause("a trail holds distinct past positions and not aliases of the live one",
    head[0].x !== tail[0].x || head[0].y !== tail[0].y,
    `head ${JSON.stringify(head[0])} tail ${JSON.stringify(tail[0])}`);

  // No vertex ever leaves the box, over long enough for every corner to meet every wall.
  let worst = 0;
  for (let f = 0; f < 4000; f += 1) {
    saver.step(shapes, W, H);
    for (const shape of shapes) {
      for (const v of shape.vertices) {
        worst = Math.max(worst, -v.x, -v.y, v.x - W, v.y - H);
      }
    }
  }
  is("no corner ever leaves the screen, over four thousand frames", worst <= 0, true);

  // AND A shrinking box pulls them back in, which is the resize case: the walls move under a vertex
  // that was legally inside the old ones.
  saver.step(shapes, 200, 120);
  const outside = shapes.flatMap((sh) => sh.vertices)
    .filter((v) => v.x < 0 || v.y < 0 || v.x > 200 || v.y > 120);
  is("a box that shrank under them pulls every corner back inside it", outside.length, 0);
}

// ---- the report
// ------------------------------------------------------------------------------------

loaded.cleanup();

const failed = results.filter((r) => !r.ok);
for (const r of results) {
  console.log(`  [${r.ok ? " ok " : "FAIL"}] ${r.name}${r.ok ? "" : `  -- ${r.detail}`}`);
}
console.log(`${results.length - failed.length} of ${results.length} clause(s) as wanted`);

if (!control) {
  console.log(failed.length ? "FAILED" : "ok");
  process.exit(failed.length ? 1 : 0);
}

/* A control run is scored against its own declaration, both ways. The declared clauses must have
 * moved and every other clause must have HELD — a control satisfied by any failure verifies
 * nothing, and one that takes the whole suite down with it proves only that it broke something. */
const spec = CONTROLS[control];
const declared = new Set(spec.moves);
for (const name of declared) {
  if (!seen.has(name)) {
    console.error(`\ngate: control ${control} declares a clause this probe does not have: `
      + JSON.stringify(name));
    process.exit(4);
  }
}
const movedWrong = results.filter((r) => declared.has(r.name) && r.ok);
const brokeExtra = results.filter((r) => !declared.has(r.name) && !r.ok);
console.log(`\n--control ${control}`);
console.log(`  ${spec.why}`);
for (const r of results.filter((x) => declared.has(x.name))) {
  console.log(`  ${r.ok ? "DID NOT MOVE" : "moved"}: ${r.name}`);
}
if (movedWrong.length) {
  console.error(`\ngate: ${movedWrong.length} declared clause(s) HELD under this control, so `
    + "whatever it breaks is not what it is named for:");
  for (const r of movedWrong) console.error(`  ${r.name}`);
}
if (brokeExtra.length) {
  console.error(`\ngate: ${brokeExtra.length} clause(s) outside the declaration also failed, so `
    + "this control is wider than it says:");
  for (const r of brokeExtra) console.error(`  ${r.name}  -- ${r.detail}`);
}
const bad = movedWrong.length + brokeExtra.length;
console.log(bad ? "FAILED" : "ok");
process.exit(bad ? 4 : 0);
