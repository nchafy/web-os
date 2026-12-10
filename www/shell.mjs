// THE ONE DEFINITION OF "STAGE THE FULL DESKTOP SHELL", page-side, beside `www/pagekernel.mjs`.
//
// `www/m14.html`'s `bootHost()` and its `live()` were that definition, and every other page carried
// its own copy — so "the landing page is always up to date with the latest features" was a promise
// kept by hand. A feature that lands here appears on every page that imports this file, which is
// the whole point: the next milestone's window, program or wait goes in `PROGRAMS`, `DESKTOP_HELP`
// or the staging below, ONCE.
//
// THERE IS NO KERNEL PLUMBING AND NO PROOF IN THIS FILE. `www/pagekernel.mjs` owns the message
// transport, the boot retry and the GESTURE PROTOCOL with its driver banner (constraint 283); this
// file owns the order in which a desktop is assembled and what is on it. The four names a page
// still needs from there are RE-EXPORTED AT THE BOTTOM, not redefined — a second `gestureAsker`
// would be a second banner and a second handshake for `scripts/check.py` to agree with by hand.

import { WinHost, setHostControls } from "/src/wm/winhost.mjs";
import { setGeometryControls } from "/src/wm/window.mjs";
import { Taskbar, setShellControls, inWindowList } from "/src/wm/taskbar.mjs";
import * as aero from "/src/wm/aero.mjs";
/* THE ONE READER OF A DRAWN `files` GRID, and the one aim every driver asks. A desktop's icons are
 * a process's drawing now (D43), so "which icons are there" and "where is the one called Computer"
 * have no DOM answer — see `www/deskgrid.mjs`. */
import {
  gridOf, labelPoints, namesOf, cellOfItem, cellMid, selectedNames, boxOf, allCells,
} from "/www/deskgrid.mjs";
import { FILES_METRICS } from "/src/bin/files.mjs";
import { HOME_DIR, LEGACY_HOME_DIR } from "/src/libos/std.mjs";
import {
  bootKernel, spawnProgram, until, sleep, gestureAsker, resultOf,
} from "/www/pagekernel.mjs";

/** A desktop is meant to outlive the reader, so its programs get an hour. `src/bin/term.mjs`'s own
 *  comment records why every page spawns with this: the default relay ceiling is 30 s and `term &`
 *  died under a reader's hands. */
export const LIVE_CEILING_MS = 3600000;

/** What a page of PROOFS gives the same programs: long enough to outlast nine driven gestures,
 *  short enough that an abandoned run reaps itself. */
export const PROOF_CEILING_MS = 600000;

/** How long any one staging step may take. All three of the extracted path's waits were this
 *  number, so it is one constant; `stageDesktop({ waitMs })` raises it for a slower run. */
const STAGE_WAIT_MS = 10000;

/**
 * THE PROGRAMS A STAGED DESKTOP MAY RUN, AS DATA — which is what makes "a feature lands once"
 * mechanical rather than remembered. A milestone that adds a program adds a row here and names it
 * in a page's `programs`, and no page learns a URL or an argv.
 *
 * `argv` takes the ceiling in ms because two of these spell the same flag differently
 * (`desktop -c`, `term --ceiling`) and a caller must not have to know which.
 * `windows` is how many frames the program opens — a number, or a function of the spec's `count`
 * for a program that takes the number as an argument. The staging waits for exactly that many, so a
 * program whose window never arrived is a timeout that names it rather than a desktop that is
 * quietly short one window.
 * `box` is the shell PLACING a window it opened itself, in work-area terms.
 */
export const PROGRAMS = Object.freeze({
  desktop: {
    url: "/src/bin/desktop.mjs",
    argv: (ms) => ["desktop", "-c", String(ms)],
    // It takes `WROLE_DOCK` — EWMH's `_NET_WM_WINDOW_TYPE_DOCK`, a window that publishes rows and
    // renders nothing (`.is-dock` is `display: none`). Not an app frame, never placed or counted.
    windows: 0,
  },
  /**
   * THE DESKTOP'S ICONS, AS A PROCESS (M25, D43). `files --desktop` takes `WROLE_DESKTOP`, suppresses
   * its chrome, opens in the grid `DESKTOP_VIEW` names and draws `${sessionDir}/Desktop` onto a
   * kernel-owned surface. It is the file manager drawing the desktop, which is what every Linux
   * desktop does — `nautilus --force-desktop`, `pcmanfm --desktop`.
   *
   * `windows: 0` FOR THE DOCK'S REASON AND NOT THE SAME ONE. A `WROLE_DESKTOP` frame is not an app
   * frame either, so `appFrames` does not count it and `stageDesktop` must not wait for it there —
   * it waits for the ROLE instead, which is the fact that says the desktop is up. A `windows: 1`
   * here would wait for a frame that arrives and then stops counting the moment the role lands,
   * which is a race rather than a wait.
   *
   * NO DIRECTORY ARGUMENT, for `files`' reason below: the program resolves `std.sessionDir` itself
   * and then appends `Desktop`. A page that passed a path would be the second definition of where a
   * reader's desktop is.
   */
  deskicons: {
    url: "/src/bin/files.mjs",
    /* THE CEILING IS PASSED, and the arrow MUST take `ms`. It read `() => [...]` and so dropped
     * the `ceilingMs` its caller hands it, leaving the desktop on `files`' own five-minute default
     * while the dock beside it got an hour — so the icons vanished after five minutes with no
     * error. An arrow that ignores its argument is the one shape this table cannot show. */
    argv: (ms) => ["files", "--desktop", "-c", String(ms)],
    windows: 0,
  },
  term: {
    url: "/src/bin/term.mjs",
    argv: (ms) => ["term", "--ceiling", String(ms)],
    /* IT SPAWNS `sh` BY SYSCALL, which is why it MUST BE STAGED LAST. `G_READY` is cumulative over
     * every process the kernel has started, children included, and `spawnBatch` reads it before the
     * batch — so a child that readies after `term`'s own `ready` satisfies the NEXT spawn's wait.
     * `www/pagekernel.mjs`'s `spawnProgram` then posts `go` to a worker still inside `init`, where
     * `program` is null, and the kernel faults it with
     * `TypeError: Cannot read properties of null (reading 'run')`.
     *
     * MEASURED: staging `['term', 'files']` faults in `src/libos/process.mjs:244`, and
     * `['files', 'taskmgr', 'term']` does not. `stageDesktop` refuses the first order rather than
     * reordering it, because the defect is in the kernel's ready accounting
     * (`src/kernel/kernel.mjs` `spawnBatch`/`awaitReady`) and a silent reorder would hide it. */
    spawnsChildren: true,
    /* CLEAR OF THE ICON COLUMN, because a first-run desktop should show what is on it. `term` asks
     * for its own geometry and gets it; this is the SHELL placing the one window it opened itself,
     * and it is a decision rather than a default — the icon column is at the desktop's left edge,
     * which is exactly where a fresh window opens (constraint 289).
     *
     * It cost two screenshots and a Firefox run to notice: "4 icons drawn" and a desktop with no
     * icons on it are both true when a window is sitting on top of them. */
    box: (wa) => ({ x: Math.max(120, Math.round(wa.w * 0.45)), y: 40 }),
    focus: true,
  },
  files: {
    url: "/src/bin/files.mjs",
    /* M19a. NO DIRECTORY, SO THE PROGRAM RESOLVES ITS OWN — `std.sessionDir`, which is the session's
     * writable copy of the base (D40) and `/usr/share` on a volume that has none. It was
     * `/usr/bin`: a READ-ONLY provider mount, so the file manager the landing page opens for a
     * reader was one where nothing could be renamed or deleted.
     *
     * THE PAGE DOES NOT PASS THE PUBLISHED `fs.seed.dest` HERE, and that is a measurement rather
     * than a shortcut. `dest` is non-null in worlds where the tree is NOT on the volume — a seed
     * that rolled back, a volume that predates the seed — and all of them report `ran: false`
     * identically, so the dest alone cannot say whether the directory exists. A page cannot `stat`;
     * the program can, and an operand a program was handed must not be second-guessed. What the
     * page does with the report is `seedState` below: publish it, and say so when it disagrees with
     * the name userland opens. */
    /* AND THE CEILING, which this row did not pass either. `src/bin/files.mjs` breaks out of its
     * event loop at `ceilingMs` unconditionally and defaults to 300000, so a `files` window a
     * reader opened from the start menu — or the one this table stages — vanished after five
     * minutes with its window reaped and no error. The same shape as `deskicons`' dropped
     * parameter, in a row nobody looked at because the desktop's disappearance was louder. */
    argv: (ms) => ["files", "-c", String(ms)],
  },
  taskmgr: {
    url: "/src/bin/taskmgr.mjs",
    /* THE CEILING, for `files`' reason and with `taskmgr`'s own default: 600000, so a task manager
     * a reader left open died after ten minutes. Its flag is `-c` and it REFUSES a bad value
     * (`src/bin/taskmgr.mjs`), so a mistyped ceiling is a usage complaint and not a silent five
     * minutes. */
    argv: (ms) => ["taskmgr", "-c", String(ms)],
  },
  winopen: {
    url: "/src/bin/winopen.mjs",
    argv: (ms, n = 1) => ["winopen", "-n", String(n), "-c", String(ms)],
    // Two windows of ONE program is what a taskbar GROUP is, so `count` is a staging knob and the
    // frames to wait for are derived from it rather than written twice.
    windows: (n = 1) => n,
  },
});

/** What the desktop can do, printed. A second engine gives no other channel — these pages print
 *  their own log for that reason (`CLAUDE.md`'s second-engine rule) — and a feature a reader cannot
 *  find is a feature that did not land. A milestone adds its line HERE and every page shows it. */
export const DESKTOP_HELP = Object.freeze([
  "A LIVE WINDOWS 7 DESKTOP.",
  "  double-click an icon — the desktop is ~/Desktop drawn by `files --desktop`, so an icon is a",
  "  file and a shortcut is a .desktop entry you can open in the editor and edit",
  "  drag an icon anywhere on the desktop and it stays on the square you dropped it on",
  "  use the Start orb — those rows are the `desktop` process's, read from the filesystem, so the",
  "  menu is a listing of /usr/bin",
  "  drag a caption to an edge to snap, to the top to maximize; 20 px of drag-out releases",
  "  drag a window's edge or corner to resize it; the surface follows in device pixels",
  "  right-click a taskbar button for its jump list; hover one for a thumbnail",
  "  hover the strip at the far right to peek, click it to minimize everything",
  "  turn the wheel over a file list or the task table: the rows move and the header stays",
  "  `files` opens the session's own tree — a writable copy of the read-only base, made once",
  "  DRAG A FILE IN FROM YOUR OWN COMPUTER and drop it on the desktop or on a folder window: the",
  "  bytes are staged by the kernel and the file lands where you dropped it, and it is still there",
  "  after a reload because ~/Desktop is on the volume",
  /* THE PICKER HAS NO CLICKABLE AFFORDANCE YET AND THIS LINE IS THE ONLY WAY TO REACH IT.
   * Every honest home for one is a row a PROCESS publishes (`win_items`/`win_menu`), and a process
   * has no way to ask the page to open a file dialog — that would be a new syscall, which is the
   * one thing this change set out not to add. So the method is reachable and the button is owed;
   * `MILESTONES.md` carries what it costs. A printed line is how this desktop already tells a
   * reader what it can do, and it is the only channel a second engine has. */
  "  no drag? run `INDEX.host.pickHostFiles()` in the console for a file dialog — the same path,",
  "  aimed at the desktop. A clickable button for it is still owed",
  "  type `files /usr`, `taskmgr` or `paint` at the prompt for more to open",
]);

/* ---- the abort gate ------------------------------------------------------------------------- */

/**
 * WHY THERE CAN BE NO KERNEL HERE, or `""` when there can.
 *
 * `Atomics.wait` throws in a window agent and the syscall SAB is not CONSTRUCTIBLE without
 * COOP/COEP, so a page served without the headers has no kernel, no process and no window. It must
 * REFUSE AND SAY SO: an empty desktop with no message is the failure `www/index.html`'s preflight
 * exists to prevent, and `scripts/serve.py --no-isolation` is the run that proves this path.
 */
export function isolationFailure() {
  if (self.crossOriginIsolated === true && typeof SharedArrayBuffer === "function") return "";
  return `crossOriginIsolated === ${self.crossOriginIsolated}`
    + `; SharedArrayBuffer is ${typeof SharedArrayBuffer}. No kernel, no windows, no shell.`;
}

/**
 * The gate as every page applies it: record the refusal on the page's globals, say it, and answer
 * whether to proceed. `log` is the page's own log element and is marked `bad` when given — the
 * class lives in the page's stylesheet, so the element is passed rather than looked up.
 */
export function requireIsolation(report, say = () => {}, log = null) {
  const why = isolationFailure();
  if (!why) return true;
  report.state = "aborted";
  report.why = why;
  if (log) log.className = "bad";
  say(why);
  return false;
}

/** The globals object every page publishes for a driver, in one shape. A page SHOULD still create
 *  its own in a classic `<script>` before the module runs: a module that fails to parse publishes
 *  nothing, and a harness with no object to read reports a timeout where there was a syntax error. */
export function newReport(extra = {}) {
  return {
    state: "starting",
    isolated: self.crossOriginIsolated === true,
    proofs: {},
    errors: [],
    faults: [],
    notes: [],
    phase: "",
    fetches: { kernels: 0, fetches: 0, retries: 0, timeouts: 0, transport: 0 },
    bootRetries: 0,
    ...extra,
  };
}

/* ---- the controls -------------------------------------------------------------------------- */

/**
 * Every page-side negative control, set in one call.
 *
 * The three setters live in the three modules that own the behaviour and MUST all be called: a page
 * that sets two leaves the third holding whatever the last page in this realm asked for. Keys
 * absent from `cfg` are the OFF switch, which is what `CLAUDE.md`'s one-knob rule asks of them.
 *
 * THERE WERE FOUR AND `setViewControls` WENT WITH THE VIEW (M25). Its one switch flipped
 * `snapToGrid` in the page-side `IconView` — the `no-icon-grid` control — and there is no page-side
 * icon view to flip. The world it built is reachable through the program's own `--arrange-loose`
 * instead, which is `--negative arrange-holds-pixel` on `check_m25`: a PROCESS flag rather than a
 * page one, because the arrangement is the process's now.
 */
export function applyControls(cfg = {}) {
  setGeometryControls({
    noClamp: cfg.noClamp === true,
    noSnapHysteresis: cfg.noSnapHysteresis === true,
    noWorkArea: cfg.noWorkArea === true,
  });
  setHostControls({
    staleGeom: cfg.staleGeom === true,
    noRelayout: cfg.noRelayout === true,
    rawWheel: cfg.rawWheel === true,
  });
  setShellControls({ noGroup: cfg.noGroup === true });
}

/* ---- the session's tree (M19a, D40) --------------------------------------------------------- */

/**
 * THE SENTENCE A RETURNING READER MEETS WHEN THE OLD TREE IS STILL THERE, or `""`.
 *
 * `""` IS THE COMMON CASE AND IS THE WHOLE REQUIREMENT. A fresh volume has no `/Users` at all, so
 * this must say nothing on every tree but the one it is about — a notice that fires for everyone is
 * a notice nobody reads, and `bench/legacy-home/probe.py`'s silence clause is what holds it to that.
 *
 * IT NAMES THE COUNT AND THE NAMES, because neither alone decides anything. The owner's question was
 * "is there anything relevant in it", and a tree holding only `bin include lib share skel` is a
 * seeded copy nobody edited while one holding `notes.txt` is not — a count says how much and the
 * names say whose.
 *
 * AND IT NAMES THE COMMAND RATHER THAN DOING IT. `oldhome` reports, `oldhome --merge` moves what does
 * not collide; a boot that migrated the tree itself would be constraint 28's silent install facing
 * the other way, over the files the reader has now.
 */
function legacyNotice(legacy) {
  if (!legacy || legacy.present !== true) return "";
  const where = `${legacy.dir} is still on this volume`;
  // SOMETHING THAT IS NOT A DIRECTORY GETS THE KERNEL'S OWN REASON and not a count: there are no
  // entries to count, and a sentence that said "0 entries" would read as an empty folder.
  if (legacy.why) {
    return `${where}, and ${legacy.why}. Nothing here will touch it; this session's tree is `
      + `${HOME_DIR}.`;
  }
  const shown = (legacy.names || []).join(", ");
  const more = legacy.more > 0 ? `, and ${legacy.more} more` : "";
  return `${where} — ${legacy.entries} entr${legacy.entries === 1 ? "y" : "ies"} (${shown}${more}).`
    + ` Nothing has been moved: this session's tree is ${HOME_DIR}. Run \`oldhome\` at a prompt to`
    + " look inside it, then `oldhome --merge` to move what does not collide.";
}

/**
 * WHAT THE KERNEL SAID ABOUT THE SESSION'S TREE, out of the boot report, and whether it agrees with
 * the name userland opens.
 *
 * `up` is the kernel's `up` message. The seed report is never null once a mount has been attempted,
 * so a null here is a kernel that did not report one at all — an older page-side transport — and is
 * said rather than treated as "no seed".
 *
 * THE DISAGREEMENT IS THE POINT. `src/kernel/seed.mjs`'s `SEED_DEST` is where the copy LANDS and
 * `src/libos/std.mjs`'s `HOME_DIR` is where every program OPENS; a process may not import kernel
 * code, so the two cannot be one constant, and this page is the only place that holds both. If they
 * ever drift, every program opens a directory the seed did not create and the symptom is an empty
 * file manager with no error anywhere — so it is said, noted, and published for a driver.
 */
export function seedState(up, say = () => {}, report = null) {
  const seed = (up && up.fs && up.fs.seed) || null;
  const dest = (seed && seed.dest) || null;
  const drifted = Boolean(dest) && dest !== HOME_DIR;
  /* M26. AND THE HOME DIRECTORY'S OWN REPORT, which is a SECOND field and not part of the seed's.
   *
   * THE SEED RUNS ONCE PER VOLUME AND THE HOME IS ENSURED ON EVERY WRITABLE BOOT, so "nothing was
   * copied" and "there is nowhere to open" are two states — and the volume a reader comes back to
   * reports the first and must not report the second. The defect this carries out of the kernel:
   * `maySeed` correctly declines on a volume that is not fresh (constraint 28), so before M26 the
   * home was created LAZILY by `src/bin/desktop.mjs` and `src/bin/sh.mjs` — which resolves its home
   * ONCE at startup — had already fallen back to `BASE_DIR`. `pwd` read `/usr/share` while the file
   * manager was in the session tree, measured at a real prompt.
   *
   * `homeDrift` IS CHECKED FROM THE OTHER END THAN `drifted`. That one compares the SEED's
   * destination with `HOME_DIR`; this compares the directory the kernel says it ensured with the
   * same constant, so a rename that moved one of the three and not the others is caught whichever
   * one was missed. */
  const home = (up && up.fs && up.fs.home) || null;
  const homeDrift = Boolean(home && home.dir) && home.dir !== HOME_DIR;
  const why = !seed
    ? "the kernel reported no seed at all"
    : (drifted
      ? `the kernel seeded ${dest} and userland opens ${HOME_DIR}: every program is pointed at a `
        + "directory the seed did not create"
      : (homeDrift
        ? `the kernel ensured ${home.dir} and userland opens ${HOME_DIR}: every program will `
          + "resolve ~ to a directory nothing created"
        : ""));
  if (why) {
    say(`SEED: ${why}`);
    if (report && Array.isArray(report.notes)) report.notes.push(`seed: ${why}`);
  }
  /* A HOME THAT COULD NOT BE MADE IS SAID SEPARATELY FROM A DRIFT, because it is a different
   * failure with the same symptom: every program falls back to the read-only base and nothing is
   * refused anywhere. It is not folded into `why` above, which is the DRIFT's field. */
  if (home && home.why && !home.existed && !home.made) {
    say(`HOME: ${home.dir || HOME_DIR} was not created — ${home.why}`);
    if (report && Array.isArray(report.notes)) report.notes.push(`home: ${home.why}`);
  }
  /* M26b. AND THE TREE AT THE NAME THE HOME USED TO HAVE, which is SAID ONLY WHEN THERE IS ONE.
   *
   * THE DEFECT THIS CLOSES IS THAT BOOT SAID NOTHING. `/Users/Default` was `SEED_DEST` until M26;
   * the seed runs once per volume and constraint 28 forbids installing over an edited tree, so an
   * existing volume was never migrated and the only way to find out was to read the filesystem. The
   * no-migration half was right and this is the half that was missing.
   *
   * `legacyDrift` IS `drifted`'S THIRD READING. The kernel's `LEGACY_DEST` and userland's
   * `LEGACY_HOME_DIR` must agree or the notice names a directory `oldhome` never looks in, and the
   * two cannot be one constant for `SEED_DEST`/`HOME_DIR`'s reason. */
  const legacy = (up && up.fs && up.fs.legacy) || null;
  const legacyDrift = Boolean(legacy && legacy.dir) && legacy.dir !== LEGACY_HOME_DIR;
  const legacyWhy = legacyNotice(legacy);
  if (legacyWhy) {
    say(`LEGACY: ${legacyWhy}`);
    if (report && Array.isArray(report.notes)) report.notes.push(`legacy: ${legacyWhy}`);
  }
  if (legacyDrift) {
    say(`LEGACY: the kernel looked in ${legacy.dir} and \`oldhome\` moves ${LEGACY_HOME_DIR}: the `
      + "notice and the command are about different directories");
  }
  return { seed, dest, home: HOME_DIR, drifted, homeReport: home, homeDrift, why,
    legacy, legacyHome: LEGACY_HOME_DIR, legacyDrift, legacyWhy };
}

/* ---- the assembly -------------------------------------------------------------------------- */

/**
 * BOOT A KERNEL AND BUILD THE SHELL: the window host, the skin, the taskbar.
 *
 * THE ORDER IS THE WHOLE CONTENT OF THIS FUNCTION, and each step is here because doing it later
 * cost a defect:
 *
 *  - `liveClass` goes on BEFORE the kernel, because the desktop's size is what the shell reserves
 *    its strip out of and what every frame is clamped into. A window laid out against a 560 px
 *    desktop and then handed a 740 px one is M13's own lesson (`WinHost.relayout`), and the cheap
 *    way not to need it is to be the right size before anything is placed.
 *  - `tap` is registered BEFORE the host's listener, because `kernelBoot` calls its listeners in
 *    order: a listener added first sees every batch the host is about to replay.
 *  - THE SHELL IS BUILT AFTER THE SKIN AND BEFORE ANY WINDOW. The taskbar reserves its strip in its
 *    constructor, and a window laid out before that reservation is a maximized window covering the
 *    bar.
 *
 * Returns `{ k, host, shell }`. `shell` is `null` only when `taskbar: false` was asked for.
 */
export async function bootShell(opts) {
  const {
    into, report, say = () => {}, label = "shell", cfg = {},
    tap = null, taskbar = true, liveClass = "",
  } = opts;
  if (!into) throw new Error("bootShell needs `into`: the desktop element");
  if (!report) throw new Error("bootShell needs `report`: the page's globals object");
  if (liveClass) document.body.classList.add(liveClass);
  const k = await bootKernel({ label, bench: 1, ...cfg }, report, say);
  /* M19a. THE SEED REPORT, READ OFF THE BOOT MESSAGE. `up` is solicited, so `kernelBoot` keeps it
   * in `k.events` — `expect` splices out of `pending` and leaves that log alone. Published on the
   * page's globals because the live desktop has no assertions on it and this is what a driver reads
   * the session's tree back through; `seedState` says anything wrong with it. */
  report.seed = seedState(k.events.find((m) => m.t === "up"), say, report);
  if (tap) k.on(tap);
  const host = new WinHost({ into, post: (m) => k.post(m) });
  k.on((m) => { host.handle(m); });
  aero.install(into);
  const shell = taskbar ? new Taskbar({ into, host }) : null;
  report.host = host;
  if (shell) report.shell = shell;
  return { k, host, shell };
}

/**
 * The windows a reader would call windows: the `WROLE_NORMAL` ones.
 *
 * `inWindowList` AND NOT `role !== WROLE_DESKTOP`, which is what this was and which M25 made wrong.
 * The shell is two processes now — a `WROLE_DOCK` publishing rows and a `WROLE_DESKTOP` drawing the
 * icons — so an exclusion list has to name both, and the dock's `display: none` frame counted as an
 * app frame: every `windows:` wait in `stageDesktop` would have been satisfied one frame early, by a
 * window nothing can see. The predicate tests FOR `WROLE_NORMAL` and is imported from the module
 * that owns it, so a fifteenth EWMH type inherits the rule (`src/wm/taskbar.mjs`).
 */
export function appFrames(host) {
  return [...host.frames.values()]
    .filter(inWindowList)
    .sort((a, b) => a.id - b.id);
}

/** Put a frame where the shell wants it and tell it so. The synthetic `keyup` is the frame's own
 *  route for "your box changed outside a drag", which is what re-reports the geometry. */
export function place(entry, box) {
  entry.win.box = { x: box.x | 0, y: box.y | 0, w: box.w | 0, h: box.h | 0 };
  entry.win.apply();
  entry.win.barEl.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
  return { ...entry.win.placed };
}

/** One program spec, from a `PROGRAMS` key or an inline object. An unknown key is a THROW and not a
 *  default: a page asking for a program that does not exist should say so, not stage a short desk. */
function specFor(want) {
  if (typeof want !== "string") return want;
  const row = PROGRAMS[want];
  if (!row) {
    throw new Error(`no such staged program \`${want}\`; PROGRAMS has `
      + `${Object.keys(PROGRAMS).join(", ")}`);
  }
  return { name: want, ...row };
}

/**
 * STAGE THE LIVE DESKTOP, and return the handles a caller needs.
 *
 * THE DESKTOP PROCESS GOES FIRST, because the shell's icons, its start menu and every jump list are
 * rows that process publishes: a taskbar with no desktop behind it is a taskbar with an empty menu,
 * and a page should never be rendering that state by accident.
 *
 * IT WAITS FOR THE ROWS AND NOT ONLY THE WINDOW. The extracted live path waited for the window
 * alone, and a menu with no items in it is indistinguishable from a dock process that published
 * nothing — which is exactly what a reader reported twice (constraints 289-292). The stricter of
 * the two extracted waits is the one that survives, with the `noItems` control exempt because its
 * whole subject is rows that never arrive.
 *
 * M25: AND THE SHELL IS TWO PROCESSES, so there are two waits and they are about different facts.
 * The DOCK (`src/bin/desktop.mjs`, `WROLE_DOCK`) owes ROWS — the start menu, the jump lists, the
 * tray. The DESKTOP (`files --desktop`, `WROLE_DESKTOP`) owes a ROLE, because its icons are the
 * filesystem's and its drawing is its own; a row count would say nothing about it.
 *
 * `programs` is a list of `PROGRAMS` keys or inline specs, staged in order; `livePid` is the last
 * one's pid, which is what a bench script holds to keep the session alive. A program that spawns a
 * child — `term` — MUST come last, and a list that breaks that is refused below.
 */
export async function stageDesktop(opts = {}) {
  const {
    say = () => {}, ceilingMs = LIVE_CEILING_MS, programs = ["term"],
    waitMs = STAGE_WAIT_MS, help = DESKTOP_HELP, diagnose = true, noItems = false,
  } = opts;
  const report = opts.report;
  if (!report) throw new Error("stageDesktop needs `report`: the page's globals object");
  const specs = programs.map(specFor);
  /* THE ORDERING RULE THAT USED TO BE A REFUSAL IS NOW A NOTE, because the reason for it did not
   * survive being measured.
   *
   * This threw when a program with `spawnsChildren` was staged before another, on the argument that
   * the kernel's cumulative ready count let that child satisfy the next spawn's wait so the `go`
   * reached a process still in `init` (`src/libos/process.mjs:244`). That fault was reported while
   * this module was being extracted and `['term', 'files']` was said to produce it.
   *
   * `bench/kernel-ready/probe.py` could not reproduce it. Four orders — including that one and the
   * `desktop`-first sequences this function actually stages — came up clean against a kernel whose
   * wait was deliberately restored to the cumulative counter, with every edit verified present. The
   * same probe DOES catch a kernel that skips the wait entirely, reporting the exact
   * `Cannot read properties of null (reading 'run')` fault four times, so it is coupled to the
   * symptom and the counter simply does not cause it here.
   *
   * `src/kernel/kernel.mjs`'s `awaitReady` now waits on the batch's own pids regardless, because a
   * counter shared with every other process cannot tell "mine came up" from "one more came up".
   * That is an argument about the accounting and it stands on its own.
   *
   * SO THE ORDER IS RECORDED AND NOT ENFORCED. A guard that refuses a working order is its own
   * defect: it would have constrained every later milestone's staging on evidence that did not
   * hold. The note travels in `report.notes` so a future fault has somewhere to be read from. */
  const early = specs.slice(0, -1).filter((s) => s.spawnsChildren);
  if (early.length && Array.isArray(report.notes)) {
    report.notes.push(`${early.map((s) => s.url).join(", ")} spawns a child by syscall and is `
      + "staged before another program. That was once refused; bench/kernel-ready/probe.py could "
      + "not reproduce the fault it was refused for, and awaitReady now waits on its own pids.");
  }
  const booted = opts.booted || await bootShell(opts);
  const { k, host, shell } = booted;

  /* TWO PROCESSES MAKE A SHELL NOW, and they are staged in this order for one reason: the dock
   * publishes the rows every menu is built from, and a taskbar with an empty menu is a state a page
   * should not be rendering by accident. The icons do not depend on it — `files --desktop` reads the
   * filesystem — so the order is the menu's requirement and not a dependency between the two. */
  const desk = specFor("desktop");
  const pids = {};
  pids.desktop = (await spawnProgram(k, desk.url, desk.argv(ceilingMs))).pid;
  if (shell) {
    /* `dockEntry()` AND NOT `desktopEntry()`, which is the whole of M25's wiring in one line. The
     * rows are the DOCK's; `desktopEntry()` now finds the `files` process, which publishes none, so
     * this wait would have timed out against a working shell and thrown the message below — "the
     * desktop process published no rows" — about the wrong process. */
    const got = await until(() => {
      const d = shell.dockEntry();
      return Boolean(d) && (noItems || d.items.length > 0);
    }, waitMs);
    if (got < 0) {
      throw new Error(`the dock process published no ${noItems ? "window" : "rows"} within `
        + `${waitMs} ms; the start menu, the jump lists and the tray are those rows, so there is `
        + "nothing to show");
    }
  }

  /* AND THEN THE ICONS. `files --desktop` takes `WROLE_DESKTOP` and surfaces, so the wait is on the
   * ROLE: its frame arrives as an ordinary window and stops being one a moment later, which is a
   * race for `appFrames` to count and a fact for `desktopEntry` to report. `windows: 0` on the spec
   * keeps the generic loop below from waiting for an app frame that will never be one.
   *
   * IT IS STAGED HERE RATHER THAN IN `programs`, for `desktop`'s reason: a page asking for a live
   * desktop is asking for the shell, and the shell is these two. A page that wanted neither would
   * pass `taskbar: false` and stage its own. */
  const icons = specFor("deskicons");
  pids.deskicons = (await spawnProgram(k, icons.url, icons.argv(ceilingMs))).pid;
  if (shell) {
    const got = await until(() => Boolean(shell.desktopEntry()), waitMs);
    if (got < 0) {
      /* THE PROGRAM'S OWN ACCOUNT, BECAUSE AN ERROR PATH MUST NAME WHAT FAILED. A desktop process
       * that did not take the role has EXITED, and its account says which call refused and with
       * which errno — `win_create`, `win_surface` or `win_set ROLE`, each reported separately by
       * `src/bin/files.mjs`. Without this the only reading is "nothing took the role within 10 s",
       * which is a timeout standing in for a refusal the program already described. `resultOf` is
       * given a short budget: the process is already gone, so there is nothing to wait for. */
      let account = null;
      try {
        account = await resultOf(k, pids.deskicons, 2000);
      } catch (error) {
        account = { why: `its account could not be collected: ${(error && error.message) || error}` };
      }
      throw new Error(`no process took WROLE_DESKTOP within ${waitMs} ms. The desktop's icons are `
        + "a `files --desktop` process drawing ${sessionDir}/Desktop, so there is nothing on the "
        + `desktop. Its account: ${JSON.stringify(account && {
          exit: account.exit, why: account.why, errno: account.errno,
          dir: account.dir, rows: (account.rows || []).length,
        })}`);
    }
  }

  let livePid = pids.deskicons;
  for (const spec of specs) {
    const wanted = typeof spec.windows === "function"
      ? spec.windows(spec.count)
      : (spec.windows === undefined ? 1 : spec.windows);
    const before = appFrames(host).length;
    const row = await spawnProgram(k, spec.url, spec.argv(ceilingMs, spec.count));
    if (spec.name) pids[spec.name] = row.pid;
    livePid = row.pid;
    if (wanted > 0) {
      const got = await until(() => appFrames(host).length >= before + wanted, waitMs);
      if (got < 0) {
        throw new Error(`${spec.url} opened ${appFrames(host).length - before} of ${wanted} `
          + `window(s) within ${waitMs} ms`);
      }
      const entry = host.newest();
      if (entry && spec.box) {
        const wa = host.workArea();
        const b = spec.box(wa, entry);
        place(entry, { w: entry.win.placed.w, h: entry.win.placed.h, ...b });
      }
      if (entry && spec.focus && entry.term) entry.term.focus();
    }
  }

  /* TWO ENTRIES AND THEY ARE DIFFERENT WINDOWS (M25). `deskEntry` is the surfaced `WROLE_DESKTOP`
   * window whose canvas the icons are drawn on; `dockEntry` is the `WROLE_DOCK` window whose
   * `items` every menu is built from. A page handed one and told it is "the desktop" is a page that
   * reads a row count off a window that publishes none. */
  const deskEntry = shell ? shell.desktopEntry() : null;
  const dockEntry = shell ? shell.dockEntry() : null;
  /* PUBLISHED FOR A DRIVER, because the live desktop is a path with no assertions on it and this is
   * the handle a probe reads the drawn desktop back through. It carries no capability a page did not
   * already have: `Surface` is a canvas the page built, and `deskText` is its own read-back of what
   * it drew (see `Surface.runs`) rather than a second decoder.
   *
   * `report.view` IS GONE AND NOT RENAMED. It was the page-side `IconView` instance, and every
   * reader of it reached into a DOM widget; there is no widget now. A driver asks `deskText()`. */
  report.deskText = () => deskLabels(deskEntry);
  /**
   * WHERE AN ICON IS, FOR A DRIVER IN ANY ENGINE: `{at: {x, y}, cell, names}` or `{error}`.
   *
   * ONE PUBLISHED AIM AND NO DRIVER GROWS ITS OWN, which is the shape `M19.aimAt` and
   * `M23.aimAt` set and which `CLAUDE.md` states as the rule: a driver with its own copy of "where
   * the icon is" asserts the wrong pixel the first time the grid changes. Nine bench scripts used
   * to find a desktop icon with `querySelectorAll('.desk-icon')` and take its rect; a surfaced
   * desktop has no such node, and this is what replaces all nine.
   *
   * `{error}` AND NEVER A THROW, for `M23.aimAt`'s measured reason: a thrown exception arrives at a
   * CDP or BiDi driver as `null`, which reads as "the page has no aim" rather than as "that icon is
   * not there". The error names what IS drawn.
   */
  report.deskAimAt = (name) => {
    if (!deskEntry || !deskEntry.surface) return { error: "no surfaced desktop window" };
    try {
      const geom = deskGeomOf(deskEntry);
      const names = namesOf(deskEntry, geom);
      const cell = cellOfItem(deskEntry, geom, String(name));
      if (!cell) return { error: `no icon named ${name}`, names };
      /* THE RECTANGLE AS WELL AS THE POINT, in VIEWPORT coordinates. A driver that wants to park a
       * window OVER an icon needs its top-left, and deriving one from the centre means restating
       * half a cell — which is a number that goes stale the first time the grid changes. `boxOf`
       * is the program's own `cellBox` through `www/deskgrid.mjs`'s one chrome correction. */
      const b = boxOf(geom, cell);
      const r = deskEntry.surface.el.getBoundingClientRect();
      return {
        at: cellMid(deskEntry, geom, cell, `the icon named ${name}`),
        cell,
        names,
        rect: {
          left: Math.round(r.left + b.x), top: Math.round(r.top + b.y),
          w: Math.round(b.w), h: Math.round(b.h),
        },
      };
    } catch (error) {
      return { error: String((error && error.message) || error) };
    }
  };
  /**
   * M26. EVERY EMPTY SQUARE AN ICON CAN BE DRAGGED ONTO — `{cells: [{cell, at}], grid, names}` or
   * `{error}`.
   *
   * ONE PUBLISHED AIM, FOR `deskAimAt`'s OWN REASON: a driver that worked a free cell out from an
   * icon's rect and a pitch it differenced itself is a second copy of the grid's arithmetic, and it
   * aims at the wrong square the first time the pitch changes. `allCells` is the grid the PROGRAM
   * laid out and `cellOfItem` is where it drew each item, so "free" means "no item is drawn there"
   * and never "the index is past the listing" — an arrangement is a permutation of the auto
   * layout's own cells (constraint 322), so a cell can be free at a low slot.
   *
   * THE WHOLE LIST AND NOT ONE CELL, BECAUSE THE TWO ENDS OF IT ARE DIFFERENT QUESTIONS. The FIRST
   * free cell is one lane from the icon column and reaches every arrangement clause that only needs
   * the icon to move; the LAST is the far corner of the wallpaper, which is the only aim that can
   * tell "an icon can be placed" from "an icon can be placed in the first column" — the whole of
   * what `DESKTOP_VIEW.fills` is about. `grid` rides the answer so a clause that found no cell it
   * could use can say what the grid offered instead of reporting an aim that failed.
   *
   * IN SLOT ORDER, which is a CHOICE and the caller is told which cell it got: a clause asserting
   * where a drop landed must compare against the cell it aimed at, so the aim has to be nameable.
   * `{error}` and never a throw, for `deskAimAt`'s measured reason.
   */
  report.deskFreeCells = () => {
    if (!deskEntry || !deskEntry.surface) return { error: "no surfaced desktop window" };
    try {
      const geom = deskGeomOf(deskEntry);
      const names = namesOf(deskEntry, geom);
      const grid = { lanes: geom.lanes, runs: geom.runs };
      const taken = new Set(names
        .map((n) => cellOfItem(deskEntry, geom, n))
        .filter(Boolean)
        .map((c) => FILES_METRICS.cellKey(c)));
      const cells = allCells(geom)
        .filter((c) => !taken.has(FILES_METRICS.cellKey(c)))
        .map((cell) => ({ cell, at: cellMid(deskEntry, geom, cell, "an empty desktop cell") }));
      if (!cells.length) {
        return { error: `every cell of the ${geom.lanes}x${geom.runs} grid holds an icon`, grid, names };
      }
      return { cells, grid, names };
    } catch (error) {
      return { error: String((error && error.message) || error) };
    }
  };
  /** THE FIRST FREE SQUARE — `{cell, at}` or `{error}`. `deskFreeCells`' head, because two aims
   *  that found "a free cell" by two scans would be two opinions about which squares are free. */
  report.deskFreeCell = () => {
    const got = report.deskFreeCells();
    if (got.error) return got;
    return { cell: got.cells[0].cell, at: got.cells[0].at, names: got.names };
  };
  /** WHICH ICONS ARE SELECTED, by name — the drawn marks, not a DOM class. See `markedCells`. */
  report.deskSelected = () => {
    if (!deskEntry || !deskEntry.surface) return [];
    return selectedNames(deskEntry, deskGeomOf(deskEntry));
  };
  report.pids = pids;
  if (diagnose) sayState({ say, host, shell, deskEntry, dockEntry, seed: report.seed || null });
  for (const line of help) say(line);
  report.phase = "live";
  report.livePid = livePid;
  return { k, host, shell, deskEntry, dockEntry, pids, livePid };
}

/** THE DESKTOP'S LIVE GRID, as the program's own functions answer it — the one place this module
 *  builds it, so `deskLabels`, `deskAimAt` and `deskSelected` cannot disagree about the layout. */
function deskGeomOf(entry) {
  return gridOf(entry, FILES_METRICS.VIEW_BY_ID.desktop, labelPoints(entry).size);
}

/**
 * WHICH ICONS ARE ON THE DESKTOP, by the name a reader sees, in layout order.
 *
 * ONE DEFINITION FOR EVERY READER OF THIS FACT. A surfaced window's contents are not in the DOM, so
 * this used to be `querySelectorAll('.desk-icon .desk-label')`; it is now `namesOf` over the runs
 * `src/wm/surface.mjs` recorded as it drew them.
 *
 * THE ITEM LABELS AND NOT EVERY RUN, which a SECOND ENGINE caught and is worth keeping: this first
 * answered `report().runs.map(r => r.text)` — every string on the surface, so a grid cell's second
 * line came back as an icon called `text · 1 KB`. `deskAimAt` resolves only item labels (`cellItem`
 * draws the type line with `DLT_MONO` and `labelPoints` excludes it), so the two published handles
 * DISAGREED about what is on the desktop and `bench/shell-landing/firefox-landing.py` asked one for
 * a point the other had named. Both go through `namesOf` now.
 *
 * `[]` FOR NO DESKTOP AND FOR ONE THAT DREW NOTHING, and the two are told apart by the caller:
 * `sayState` prints the entry separately, so an empty list beside a live window is "it drew
 * nothing" and an empty list beside no window is "there is no desktop".
 */
export function deskLabels(entry) {
  if (!entry || !entry.surface) return [];
  return namesOf(entry, deskGeomOf(entry));
}

/**
 * WHAT THE SHELL ACTUALLY HAS, PRINTED — including the RECTS, because "4 icons drawn" and "4 icons
 * a reader can see" are different claims, which is constraint 40 in the small. The first Firefox run
 * of this desktop reported four icons drawn and showed none, and a PNG cannot say whether a box is
 * empty or elsewhere. Every value reaches the page through the caller's `say`, which is
 * `textContent`, so a filename on the desktop is text and never markup.
 */
export function sayState({
  say, host, shell, deskEntry = null, dockEntry = null, seed = null,
}) {
  const r = (el) => {
    if (!el) return "none";
    const b = el.getBoundingClientRect();
    return `${Math.round(b.width)}x${Math.round(b.height)} at `
      + `${Math.round(b.left)},${Math.round(b.top)}`;
  };
  say("");
  /* THE SESSION'S TREE, PRINTED, because in a second engine the log is the only channel there is
   * (CLAUDE.md's second-engine rule) — and a seed that was refused looks from the outside exactly
   * like one that ran. `ran: true` WITH a `why` is a real state: the tree landed and the closing
   * snapshot did not. */
  if (seed && seed.seed) {
    const s = seed.seed;
    // A REFUSED SEED CARRIES ONLY `why` — `cfg.noSeed`'s report has no counts at all — so the two
    // states are printed as two sentences rather than one with `undefined` in it.
    say(`seed:     ${s.ran
      ? `ran — ${s.files} file(s), ${s.bytes} byte(s) from ${s.base} into ${s.dest} in ${s.ms} ms`
        + (s.why ? `; ${s.why}` : "")
      : `did not run — ${s.why || "no reason given"}`}`
      + (s.partial ? `; a half-copy is at ${s.partial}` : ""));
  }
  /* M26. AND THE HOME DIRECTORY, ON ITS OWN LINE, for the seed line's reason: in a second engine
   * the log is the only channel, and a home that was not created looks from the outside exactly
   * like one that was — every program simply opens the read-only base. */
  if (seed && seed.homeReport) {
    const h = seed.homeReport;
    say(`home:     ${h.dir || "(none)"} — ${h.made
      ? "created by this boot"
      : (h.existed ? "already there" : `NOT CREATED: ${h.why || "no reason given"}`)}`);
  }
  /* TWO LINES BECAUSE TWO PROCESSES (M25). The DOCK's number is a row count and the DESKTOP's is
   * what it DREW, and neither answers for the other — a dock publishing twenty rows beside a
   * desktop drawing nothing is a real and reportable state, and it is the one the switchover can
   * fail into. */
  say("dock:     " + (dockEntry
    ? `win ${dockEntry.id}, ${dockEntry.items.length} rows published (start menu, jump lists, tray)`
    : "NO DOCK PROCESS — nothing published a row, so every menu is empty"));
  const labels = deskLabels(deskEntry);
  say("desktop:  " + (deskEntry
    ? `win ${deskEntry.id}, ${deskEntry.surface ? "surfaced" : "NOT SURFACED"}, `
      + `${labels.length} icon(s): ${labels.join(", ") || "(none)"}`
    : "NO DESKTOP PROCESS — nothing holds WROLE_DESKTOP, so there are no icons"));
  if (shell) {
    say("shell:    " + shell.report().buttons + " taskbar button(s), work area "
      + JSON.stringify(host.workArea()));
  }
  if (deskEntry) {
    /* THE RECTS STILL, FOR THE REASON THEY WERE ADDED: "5 text runs drawn" and "5 icons a reader
     * can see" are different claims (constraint 40), and the first Firefox run of this desktop
     * reported four icons drawn and showed none. What changed is WHICH box is the evidence — the
     * canvas, and the surface's own extent against it, because a backing store that does not match
     * its client box is M16's whole subject. */
    const surf = deskEntry.surface ? deskEntry.surface.report() : null;
    say("rects:    frame " + r(deskEntry.win.el) + " | body " + r(deskEntry.win.bodyEl)
      + " | canvas " + r(deskEntry.surface && deskEntry.surface.el));
    say("surface:  " + (surf
      ? `${surf.w}x${surf.h} device px, ${surf.batches} batch(es), ${surf.ops} op(s), `
        + `${surf.text} text, ${surf.blits} blit(s) (${surf.blitsUnbacked} unbacked), `
        + `${surf.unknown} unknown, extent ${JSON.stringify(surf.extent)}`
      : "NONE — the desktop process asked for no surface, so nothing it draws can land"));
  }
  say("");
}

/* RE-EXPORTED, NOT REDEFINED. A page that stages a desktop and asks for a gesture needs these four
 * and nothing else from the transport, and `gestureAsker` above all MUST stay one definition: it is
 * half of a handshake `scripts/check.py` is the other half of, and it owns the banner a page paints
 * when nothing is driving it (constraint 283). Everything else a page needs from the kernel —
 * `shutdown`, `resultOf`, `ask`, `typeSynthetic` — stays in `www/pagekernel.mjs`. */
export { gestureAsker, spawnProgram, until, sleep };
