// THE ONE DEFINITION OF "STAGE THE FULL DESKTOP SHELL", page-side, beside `www/pagekernel.mjs`.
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
import {
  gridOf, labelPoints, namesOf, cellOfItem, cellMid, selectedNames, boxOf, allCells,
} from "/www/deskgrid.mjs";
import { FILES_METRICS } from "/src/bin/files.mjs";
/* `fbtest`'s own pace, for the `fbtest` row below. Imported for `FILES_METRICS`' reason — the
 * figure is the program's to declare, not this table's to restate. */
import { INTERVAL_MS_DEFAULT } from "/src/bin/fbtest.mjs";
import { HOME_DIR } from "/src/libos/std.mjs";
/* THE DEFAULT SCHEME, for a boot report that carried none. From the ABI because that is its
 * one definition and the page is one of its three readers. */
import { SCHEME_DEFAULT } from "/src/abi.mjs";
import {
  bootKernel, spawnProgram, until, sleep, gestureAsker, resultOf, ask,
} from "/www/pagekernel.mjs";
/* THE VERDICT WORDS, IMPORTED AND NOT RESTATED. A stale manifest and a mixed object refuse
 * identically and want OPPOSITE remedies, so the page must compare against the thrower's own
 * table; a string literal here is the drift that would send a reader to reload forever.
 * `www/m3.html` is the precedent for the page reading this module — the no-kernel-imports rule is
 * a PROCESS's, and the page already hosts the kernel. */
import { BUILD } from "/src/kernel/providers.mjs";

/** A desktop is meant to outlive the reader, so its programs get an hour. The default relay ceiling
 *  is 30 s, which is not one — `src/bin/term.mjs`'s own comment carries the measurement. */
export const LIVE_CEILING_MS = 3600000;

/** How long any one staging step may take — one constant for every wait below;
 *  `stageDesktop({ waitMs })` raises it for a slower run. */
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
   */
  deskicons: {
    url: "/src/bin/files.mjs",
    /* THE ARROW MUST TAKE `ms`. One that ignores its argument leaves the program on its own
     * default — `files`' is five minutes — and is the one shape this table cannot show. */
    argv: (ms) => ["files", "--desktop", "-c", String(ms)],
    windows: 0,
  },
  /**
   * THE SCREEN SAVER, AS A DAEMON, AND ITS ABSENCE HERE WAS THE WHOLE DEFECT (473). M38 built the
   * program, proved it on `www/m38.html` — which spawns it itself — and never staged it on the
   * product. So the bare URL ran no saver at all: a reader who set the timeout to twenty seconds
   * and waited got nothing, at any timeout, for ever, with every m38 clause green and nothing
   * raised anywhere. The timings were a setting nothing read.
   *
   * `windows: 0` FOR A THIRD REASON, and it is not the dock's or the desktop's. Those two take a
   * role and so have a frame this must not wait for; this one holds NO WINDOW while nothing is
   * blanked, which is its design (constraint 456) — there is no frame to wait for at any point, and
   * a `windows: 1` here would hang the whole boot for `STAGE_WAIT_MS` and then throw on every load.
   *
   * IT IS STAGED AND NOT LISTED, which is `src/bin/desktop.mjs`'s separate and still-correct
   * decision: a start-menu row must promise a window on a click and a saver cannot, so it has no
   * row. Being unlistable as an application and being unrunnable as a daemon are different claims,
   * and the comment there answers only the first.
   */
  screensaver: {
    url: "/src/bin/screensaver.mjs",
    /* NO `-t` AND NO `-w`. A flag beats the file permanently (constraint 471), so passing either
     * here would make `~/.config/screensaver` unreadable for the whole session and the control
     * panel a window that writes a file nothing obeys — the defect this row exists to fix, wearing
     * a different hat. The program reads its own setting. */
    argv: (ms) => ["screensaver", "-c", String(ms)],
    windows: 0,
  },
  term: {
    url: "/src/bin/term.mjs",
    argv: (ms) => ["term", "--ceiling", String(ms)],
    /* IT SPAWNS `sh` BY SYSCALL, which is why it SHOULD BE STAGED LAST. `stageDesktop` records a
     * note when it is not, and the note carries the evidence for why that is not a refusal. */
    spawnsChildren: true,
    /* CLEAR OF THE ICON COLUMN, because a first-run desktop should show what is on it. `term` asks
     * for its own geometry and gets it; this is the SHELL placing the one window it opened itself,
     * and it is a decision rather than a default — the icon column is at the desktop's left edge,
     * which is exactly where a fresh window opens (constraint 289). "4 icons drawn" and a desktop
     * with no icons on it are both true when a window is sitting on top of them. */
    box: (wa) => ({ x: Math.max(120, Math.round(wa.w * 0.45)), y: 40 }),
    focus: true,
  },
  files: {
    url: "/src/bin/files.mjs",
    /* NO DIRECTORY, SO THE PROGRAM RESOLVES ITS OWN — `std.sessionDir`, which is the session's
     * writable copy of the base (D40) and `/usr/share` on a volume that has none.
     *
     * THE PAGE DOES NOT PASS THE PUBLISHED `fs.seed.dest` HERE, and that is a measurement rather
     * than a shortcut. `dest` is non-null in worlds where the tree is NOT on the volume — a seed
     * that rolled back, a volume that predates the seed — and all of them report `ran: false`
     * identically, so the dest alone cannot say whether the directory exists. A page cannot `stat`;
     * the program can, and an operand a program was handed must not be second-guessed. What the
     * page does with the report is `seedState` below: publish it, and say so when it disagrees with
     * the name userland opens.
     *
     * THE CEILING IS PASSED for `deskicons`' reason: `src/bin/files.mjs` breaks out of its event
     * loop at `ceilingMs` unconditionally and defaults to 300000. */
    argv: (ms) => ["files", "-c", String(ms)],
  },
  top: {
    url: "/src/bin/top.mjs",
    /* THE CEILING, for `files`' reason and against `top`'s own default of 600000. Its flag is
     * `-c` and it REFUSES a bad value (`src/bin/top.mjs`), so a mistyped ceiling is a usage
     * complaint and not a silent ten minutes. */
    argv: (ms) => ["top", "-c", String(ms)],
  },
  /**
   * THE SYSCALL STREAM, THE STRUCTURE EACH CALL TOUCHED, AND THE LESSON (M32).
   *
   * NOT IN THE LANDING PAGE'S STAGED LIST, and that is deliberate rather than an omission. That
   * list is `DESKTOP_PROGRAMS` and a third window on a first-run desktop would sit on the
   * icon column it is there to show (constraint 289's lesson, which `term`'s own `box` already
   * answers for one window). It is reachable from the Start menu — `OPENS_OWN_WINDOW` in
   * `src/bin/desktop.mjs` names it, which is both what puts a row in the menu and what makes that
   * row spawn its own window (constraint 290) — and from a prompt. The row is HERE so a page or a
   * bench can stage it by name, and so the ceiling rule below covers it when one does.
   *
   * THE CEILING, for `top`'s reason and against `strace`'s own default of 600000: its flag is
   * `-c` and it REFUSES a bad value, so a mistyped ceiling is a usage complaint and not a silent
   * ten minutes.
   */
  strace: {
    url: "/src/bin/strace.mjs",
    argv: (ms) => ["strace", "-c", String(ms)],
  },
  /** The control panel: two pages, Appearance and Screen saver, which are windows over
   *  `color-scheme` and `screensaver`. Staged by a page that wants to drive the third switch; the
   *  shell reaches it from the desktop's own context menu and the start menu without a row here. */
  control: {
    url: "/src/bin/control.mjs",
    argv: (ms) => ["control", "-c", String(ms)],
  },
  /**
   * The filesystem's own structure: which inode a name reaches, which names reach one inode, which
   * blob holds its bytes, and what the superblock and the journal said at mount.
   *
   * Not staged, for `strace`'s reason — a third window on a first-run desktop sits on the icon
   * column — and reachable the same two ways: the Start menu, because `OPENS_OWN_WINDOW` in
   * `src/bin/desktop.mjs` names it, and a prompt. The row is here so a page or a bench can stage it
   * by name and be covered by the ceiling rule.
   *
   * The ceiling, for `top`'s reason: its flag is `-c` and it refuses a value `std.wholeNumber`
   * rejects or a zero, so a mistyped ceiling is a usage complaint and not a silent default.
   */
  debugfs: {
    url: "/src/bin/debugfs.mjs",
    argv: (ms) => ["debugfs", "-c", String(ms)],
  },
  /**
   * A frame of a process's own pixels, as fast as the channel will take it (M33).
   *
   * The ceiling becomes a frame count, because this is the one program here with no ceiling flag:
   * it draws `-n` frames at `-f` ms and exits, so a ms budget only reaches it as the number of
   * frames that budget buys at the pace it is paced at. `INTERVAL_MS_DEFAULT` is imported for the
   * division — a page that wrote 28 here would silently stage a program that ran for the wrong
   * length the moment the program's own default moved.
   *
   * The pace is the program's own default and is not passed: `-f 0` would draw flat out, which
   * keeps a core busy for as long as the window is up and is a ceiling measurement rather than a
   * desktop. `bench/m33-fb/probe.mjs` and `www/m33.html` are where the ceiling is asked for.
   */
  /**
   * The frame count is not the lifetime, which is why this row carries both numbers. `-n` is how
   * many frames to draw and `-c` is how long the process may live; `fbtest` holds its window up
   * with the last frame on it until the ceiling, because returning would exit the process and
   * `reapPid` would take the window and the surface with it.
   *
   * An earlier form of this row passed only `-n ms / INTERVAL_MS_DEFAULT`, converting the ceiling
   * into a frame count. That bounded the run correctly at the paced interval and still turned
   * `check_landing` red, which was the right outcome: a frame has no fixed cost — `-s 1` recopies
   * 392,424 bytes of it, and `-f 0` has no interval at all — so the conversion was only true for
   * the default pacing, and the clause reads the argv rather than trusting the arithmetic.
   */
  fbtest: {
    url: "/src/bin/fbtest.mjs",
    argv: (ms) => ["fbtest", "-n", String(Math.max(1, Math.round(ms / INTERVAL_MS_DEFAULT))),
                   "-c", String(ms)],
  },
  /* No frame budget, unlike `fbtest`. `doom` reads `-n` as a stopping condition and absent means
   * "until the ceiling", which is what a reader wants: a staged window that stops drawing is a
   * window a reader meets frozen. `fbtest`'s row derives a count because its whole subject is a
   * fixed number of frames and its report is the half a reader came for. */
  doom: {
    url: "/src/bin/doom.mjs",
    argv: (ms) => ["doom", "-c", String(ms)],
  },
  winopen: {
    url: "/src/bin/winopen.mjs",
    argv: (ms, n = 1) => ["winopen", "-n", String(n), "-c", String(ms)],
    // Two windows of ONE program is what a taskbar GROUP is, so `count` is a staging knob and the
    // frames to wait for are derived from it rather than written twice.
    windows: (n = 1) => n,
  },
});

/**
 * WHAT THE PRODUCT STAGES, as `PROGRAMS` keys in order — the bare URL's list and nothing else's.
 *
 * SEPARATE FROM `stageDesktop`'s OWN DEFAULT, and the separation is the point. That default is
 * `["term"]` and `www/m29.html` is the one page still relying on it, so widening it to carry a
 * daemon would put a saver on a proof page whose measurement never asked for one — and this list
 * grows with the product. Every other page passes its own.
 *
 * `term` IS LAST BECAUSE IT SPAWNS `sh`, which is the one ordering rule `stageDesktop` enforces.
 * Everything before it is a daemon holding no window a reader meets at boot.
 */
export const DESKTOP_PROGRAMS = Object.freeze(["screensaver", "term"]);

/** What the desktop can do, printed. A second engine gives no other channel — these pages print
 *  their own log for that reason (`CLAUDE.md`'s second-engine rule) — and a feature a reader cannot
 *  find is a feature that did not land. A milestone adds its line HERE and every page shows it. */
export const DESKTOP_HELP = Object.freeze([
  "A LIVE WINDOWS 7 DESKTOP.",
  "  double-click an icon — the desktop is ~/Desktop drawn by `files --desktop`, so an icon is a",
  "  file and a shortcut is a .desktop entry you can open in the editor and edit",
  "  drag an icon anywhere on the desktop and it stays on the square you dropped it on",
  "  use the Start orb — those rows are the `desktop` process's, read from the filesystem; it",
  "  lists the programs that draw a window, and the rest of /usr/bin is a prompt away",
  "  drag a caption to an edge to snap, to the top to maximize; 20 px of drag-out releases",
  "  drag a window's edge or corner to resize it; the surface follows in device pixels",
  "  right-click a taskbar button for its jump list; hover one for a thumbnail",
  "  hover the strip at the far right to peek, click it to minimize everything",
  "  turn the wheel over a file list or the task table: the rows move and the header stays",
  /* ON A TOUCHSCREEN THE GESTURES ABOVE STILL READ AS A MOUSE'S, and this is the one line that
   * names what a finger does differently. It is here rather than only in `src/doc/doom.txt` for
   * this list's own reason: a feature a reader cannot find is a feature that did not land, and the
   * pad is reached through the WINDOW MENU, which nothing else advertises (constraint 482). */
  "  on a touchscreen: hold a title bar for the window menu, and choose Touch controls for a pad",
  "  of arrows and four keys that STAY DOWN — several at once, which is what `doom` needs",
  /* AND THE ONE GESTURE A READER GUESSES WRONG. A one-finger drag is the only scroll a finger has,
   * so `src/wm/touch.mjs` spends it on scrolling and a DRAG has to be asked for — press, wait, then
   * move. Android and GNOME Files resolve it the same way round. It was reported as "click and drag
   * doesn't work", which is what an undiscoverable gesture looks like from outside: the behaviour
   * was right and nothing said so anywhere a reader would look. */
  "  ...and to DRAG with a finger — an icon, a selection band, a paint stroke — press and HOLD",
  "  first, then move: a plain drag is the only scroll a finger has, so it scrolls",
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
  /* M32's LINE. The trace view is the one window that explains the rest of the system, so the help
   * names what it is FOR rather than what it is called — and it names the keys that reach the
   * lessons no syscall can select, because those are the pages that say what this OS does not
   * have. */
  "  run `strace` to watch the syscalls the desktop is making right now, select one, and read the",
  "  principle it is an instance of — `]` and `[` step the lessons, including the ones about what",
  "  this system does NOT have (no scheduler, no virtual memory, no fork)",
  /* The filesystem, looked at. The lesson is the separation of a name from an inode, so the line
   * names the pair of commands that produces it rather than the window: `ln` makes the second name
   * and the NAMES view is where one inode is seen wearing both. */
  "  run `debugfs` to see the filesystem's own structure — one row per inode and the names that",
  "  reach it, the blob each one's bytes live in, and what the journal did with its tail at mount.",
  "  `ln a b` gives a file a second name; the NAMES view shows one inode with both on it",
  "  type `files /usr`, `top`, `strace`, `debugfs` or `paint` at the prompt for more to open",
]);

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
    /* WHICH BUILD THIS PAGE THINKS IT IS, or `null` for a page that did not look.
     *
     * THE FLOOR AND NOT THE READER. The read has to survive this module failing to link — that
     * mismatch is the whole subject (358) — so it belongs in the page's classic block, and
     * `www/index.html` is the one place it is done. A page that does not read one publishes
     * `null`, which is neither "absent" nor an id. */
    build: null,
    ...extra,
  };
}

/**
 * Every page-side negative control, set in one call.
 *
 * The three setters live in the three modules that own the behaviour and MUST all be called: a page
 * that sets two leaves the third holding whatever the last page in this realm asked for. Keys
 * absent from `cfg` are the OFF switch, which is what `CLAUDE.md`'s one-knob rule asks of them.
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
  /* THE HOME DIRECTORY'S OWN REPORT, which is a SECOND field and not part of the seed's.
   *
   * THE SEED RUNS ONCE PER VOLUME AND THE HOME IS ENSURED ON EVERY WRITABLE BOOT, so "nothing was
   * copied" and "there is nowhere to open" are two states — and the volume a reader comes back to
   * reports the first and must not report the second. `maySeed` declines on a volume that is not
   * fresh (constraint 28), so the ensure is the only thing that makes the name exist there.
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
  /* WHICH DEVICE THE VOLUME IS ON, carried through because this is already the one place the page
   * reads `up.fs` and a second reader of the boot report is a second thing to keep in step. It is
   * DATA FOR A GATE AND IS NEVER SAID: `say` is the reader's log, and constraint 364 is explicit
   * that the fallback is not mentioned in the interface. What asserts on it is
   * `bench/shell-landing/firefox-storage-mode.py`, which needs to tell a desktop that came up on
   * OPFS from one that came up on the ramdisk — two worlds that look identical on screen, which
   * is the whole reason the field has to exist. */
  const store = (up && up.fs && up.fs.store) || null;
  return { seed, dest, home: HOME_DIR, drifted, homeReport: home, homeDrift, why,
    store, storeWhy: (up && up.fs && up.fs.storeWhy) || "" };
}

/* ---- the colour scheme, as the chrome reads it ----------------------------------------------- */

/**
 * WHAT SCHEME THE CHROME MUST DRAW IN, out of the boot report: `{scheme, fromFile, why, prefersDark}`.
 *
 * `seedState`'s shape and for its reason: the kernel publishes what it found and the page reads it
 * in ONE place, so a second reader of the boot report is not a second thing to keep in step.
 *
 * `prefersDark` IS THE PAGE'S OWN AND IS READ HERE AND NOT IN THE KERNEL. `SCHEME_NO_PREFERENCE`
 * resolves against the browser's preference and `matchMedia` exists on the page and nowhere else —
 * not in a kernel worker and not in a process realm (M6 strips it). So `auto` means the browser's
 * answer for the chrome, and `SCHEME_DEFAULT` for every program, and that asymmetry is stated rather
 * than hidden: a reader on `auto` with a dark browser gets dark frames around light interiors until
 * a process has a way to ask, which needs a syscall nobody has argued for.
 *
 * It is SAID only when something was wrong, because a scheme that loaded is not news.
 */
export function schemeState(up, say = () => {}, report = null) {
  const got = (up && up.scheme) || null;
  const scheme = got && Number.isInteger(got.scheme) ? got.scheme : SCHEME_DEFAULT;
  const why = (got && got.why) || "";
  if (why) {
    say(`SCHEME: ${why}`);
    if (report && Array.isArray(report.notes)) report.notes.push(`scheme: ${why}`);
  }
  return {
    scheme,
    fromFile: !!(got && got.fromFile),
    why,
    path: (got && got.path) || "",
    prefersDark: prefersDarkNow(),
  };
}

/** Whether the BROWSER prefers dark, right now. Asked per call and never cached, `#focusKeyboard`'s
 *  rule (370): a reader can change their system theme while this page is open, and a value read at
 *  load says nothing about one read an hour later. `matchMedia`'s absence answers false rather than
 *  throwing — a page with no media query still has to draw. */
export function prefersDarkNow() {
  return typeof matchMedia === "function"
    && matchMedia("(prefers-color-scheme: dark)").matches === true;
}

/**
 * Hand the chrome a scheme, and say whether anything moved: `{scheme, prefersDark, sheets}`.
 *
 * THE ONE ROUTE FROM A SETTING TO A FRAME. `aero.applyScheme` rebinds the module's palette and
 * rewrites every generated `style#aero-skin`; this wraps it so the page has one call to make from
 * three places — the boot, the poll below, and a switch.
 */
export function wearScheme(state, doc = document) {
  const sheets = aero.applyScheme(state.scheme, state.prefersDark, doc);
  return { scheme: state.scheme, prefersDark: state.prefersDark, sheets: sheets.length };
}

/**
 * HOW OFTEN THE CHROME RE-READS THE SETTING, in ms.
 *
 * A POLL AND NOT AN EVENT, AND THE REASON IS THE DIVISION THIS OS IS BUILT ON. The setting is
 * changed by a PROCESS — `color-scheme` at a prompt, or the control panel — and a process reaches
 * the system only through the syscall channel, which has no route to the page. The kernel could be
 * made to notice a write to one path and post about it, and that would be the kernel holding a
 * userland convention: it would have to know which file is a colour scheme.
 *
 * So the page asks. One `scheme-read` per second, the interval the Superbar's clock already ticks
 * at, because a reader who types `color-scheme dark` should not watch the frames lag the windows by
 * longer than it takes to look up. The cost is one `postMessage` pair and one 256-byte read per
 * second; what it buys is that the chrome has no second source for this fact.
 */
export const SCHEME_POLL_MS = 1000;

/**
 * Watch the setting and re-skin the chrome when it moves. Returns `{stop, state, reskins}` — a live
 * object, because a caller that wants to know whether the poll ever fired has nowhere else to read
 * it and a check that cannot see the count would pass over a poll that never ran.
 *
 * THE POLL IS SKIPPED WHILE ONE IS IN FLIGHT. `expect` splices the first matching message out of a
 * shared queue, so two overlapping `scheme-read` waits would race for one reply and leave the loser
 * to time out on a reply that had already been delivered and consumed — `resultOf`'s own hazard, one
 * verb along.
 */
export function watchScheme(k, state, opts = {}) {
  const doc = opts.doc || document;
  const every = opts.everyMs || SCHEME_POLL_MS;
  const out = { stop: () => {}, state, reskins: 0, polls: 0, failures: 0 };
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      k.post({ t: "scheme-read" });
      const m = await k.expect("scheme-read", every * 4);
      out.polls += 1;
      const next = schemeState({ scheme: m.scheme });
      // THE BROWSER'S PREFERENCE IS PART OF THE TEST AND NOT ONLY THE FILE'S WORD: a reader on
      // `auto` who flips their system theme has changed what the chrome must draw without touching
      // the file at all, and a comparison on `scheme` alone would never notice.
      if (next.scheme !== out.state.scheme || next.prefersDark !== out.state.prefersDark) {
        out.state = next;
        wearScheme(next, doc);
        out.reskins += 1;
      }
    } catch (e) {
      // COUNTED AND NOT SWALLOWED. A poll that stopped answering means the chrome is frozen at
      // whatever it last wore, which is a working-looking desktop with a dead switch.
      out.failures += 1;
    } finally {
      busy = false;
    }
  }, every);
  out.stop = () => clearInterval(timer);
  return out;
}

/* ---- the provider mounts, and whether their bytes are one build (358) ----------------------- */

/** The provider mounts a boot makes, as DATA: where each lands, and its field in `m3-state`.
 *  A fourth provider mount is a row here. */
const PROVIDER_MOUNTS = Object.freeze([
  Object.freeze({ where: "/usr", field: "usr" }),
  Object.freeze({ where: "/etc", field: "etc" }),
  Object.freeze({ where: "/bench", field: "bench" }),
]);

/**
 * THE ERRNO A MIXED DEPLOY REFUSES WITH, and the only one a reload answers.
 *
 * `src/kernel/providerfs.mjs` answers EFBIG for a digest that disagreed on a read that stopped at
 * the read ceiling — a truncated object, where "reload" is the wrong instruction — so the CODE is
 * the discriminator and the message is never parsed for one.
 */
const MIXED_BUILD_ERRNO = "ESTALE";

/**
 * WHETHER THE BYTES THIS BOOT MOUNTED BELONG TO ONE BUILD, and whether the page agrees.
 *
 * THE FACT AND NEVER THE SENTENCE. A reader's one instruction is `www/index.html`'s `midUpdate`,
 * which has to be reachable when THIS module did not load, so it cannot live here. This publishes
 * what that sentence is about.
 *
 * ASKED RATHER THAN READ OFF `up`: the mount reports are in `m3-state` and the `up` message carries
 * only `fsState()`, whose `noteTexts` hold the same refusal as prose. A code is a fact and a note
 * is a string, so the round trip buys structure.
 *
 * `idDrift` IS THE ONE DETECTION NEITHER SIDE CAN MAKE ALONE, and it is the reason both readings are
 * kept. A mount verifies its objects against a manifest IT fetched; the page fetched that manifest
 * separately for its own report. Two reads of one no-store file in one page load can land on two
 * builds, and then every object agrees with the manifest beside it while the page's modules came
 * from somewhere else — a mount that reports `verified` over bytes from another build. So the two
 * readings CAN disagree, by construction, and the disagreement is the finding rather than a defect
 * in the reading.
 */
export async function mountState(k, say = () => {}, report = null) {
  let st = null;
  let why = "";
  try {
    /* `|| {}` AS SIX SIBLING CALL SITES DO. `st[field]` below is outside this try, so a reply
     * carrying no `m3` threw out of here, out of `bootShell`, and killed the boot of every page
     * that stages a desktop — a mount reading taking down the product it reports on. */
    st = (await ask(k, "m3-state")).m3 || {};
  } catch (error) {
    why = `the kernel did not answer m3-state, so no mount could be read: ${
      (error && error.message) || error}`;
    say(`MOUNTS: ${why}`);
    if (report && Array.isArray(report.notes)) report.notes.push(`mounts: ${why}`);
    return { rows: [], stale: [], mixed: false, ids: [], pageId: null, idDrift: false, why };
  }
  /* A MOUNT THE KERNEL DID NOT ATTEMPT IS DROPPED AND NOT REPORTED REFUSED. `cfg.usrMount: false`
   * and `etcMount: false` leave the field null, and a page that asked for no `/usr` must not be
   * told one failed. */
  const rows = PROVIDER_MOUNTS
    .map(({ where, field }) => ({ where, ...(st[field] || {}) }))
    .filter((row) => row.ok !== undefined);
  for (const row of rows) {
    if (row.ok) continue;
    /* EVERY REFUSAL IS SAID, not only a mixed build — and it is PRINTED rather than noted. The
     * kernel already notes it; what nothing did was print it, so a `/usr` that did not mount was a
     * desktop with an empty start menu and no sentence on screen anywhere. A second note would be
     * the kernel's own, reworded. */
    say(`MOUNT: ${row.where} not mounted — ${row.code} ${row.why}`);
  }
  const stale = rows.filter((row) => row.ok === false && row.code === MIXED_BUILD_ERRNO);
  /* WHICH REMEDY, read off a FIELD and never off the sentence. `every-row-disagrees` means the
   * manifest itself is from another build, so a reload refetches the same one and the desktop dies
   * again — the reader needs the cache purged, not the page reloaded. A subset disagreeing is a
   * deploy in flight, where a reload does land inside one build. The two were byte-identical
   * refusals and the banner gave both the wrong half of that. */
  const purge = stale.filter((row) => row.buildFault === BUILD.ALL_MISMATCH);
  const reloadable = stale.filter((row) => row.buildFault === BUILD.MISMATCH);
  const ids = [...new Set(rows.map((row) => row.buildId).filter(Boolean))];
  const pageId = (report && report.build && report.build.id) || null;
  /* DRIFT IS SCOPED TO ONE ORIGIN, because `src/kernel/kernel.mjs` reads the manifest PER PROVIDER
   * and says two origins carrying two build ids is correct and not a mix. A flat `ids.length > 1`
   * restated that rule backwards: it would raise a RELOAD banner over a correct boot the moment
   * `cfg.usrProvider` points `/usr` at a second origin. Not reachable from this page today, which
   * is why it is a drift risk rather than a live defect.
   *
   * The page's own id is `local`'s, since that is the origin this document came from. */
  const byProvider = new Map();
  for (const row of rows) {
    if (!row.buildId) continue;
    if (!byProvider.has(row.provider)) byProvider.set(row.provider, new Set());
    byProvider.get(row.provider).add(row.buildId);
  }
  const split = [...byProvider].filter(([, seen]) => seen.size > 1).map(([id]) => id);
  const localIds = [...(byProvider.get("local") || [])];
  const idDrift = split.length > 0
    || (pageId !== null && localIds.some((id) => id !== pageId));
  /* BOTH FINDINGS, IN ORDER, because they are independent and `why` must not describe one of two.
   * A refused mount is a mismatch INSIDE one reading; a drift is two readings disagreeing, and a
   * boot can have either, both or neither. */
  const found = [];
  if (stale.length) found.push(stale.map((row) => `${row.where}: ${row.why}`).join("; "));
  if (idDrift) {
    /* SAID HERE AND NOWHERE ELSE: this is the one finding the kernel cannot reach, so unlike a
     * refusal it has no note of its own already. */
    const drift = `the page read build ${pageId || "none"} and the mounts read ${ids.join(", ")}`;
    found.push(drift);
    say(`MOUNTS: ${drift}`);
    if (report && Array.isArray(report.notes)) report.notes.push(`mounts: ${drift}`);
  }
  /* A MOUNT THAT CHECKED NOTHING WHILE THERE WAS SOMETHING TO CHECK. Three worlds reach it — the
   * KERNEL's manifest read failed where the page's succeeded, the kernel realm has no
   * `crypto.subtle`, or no row covered any object — and all three mounted cleanly and silently, so
   * the gate was disarmed with nothing on screen. The test needs no verdict word: the page holding
   * a manifest while a mount took zero digests over a non-empty tree is the fault.
   *
   * SAID AND NOTED, NOT BANNERED. "Could not verify" is not "was served two builds", and telling a
   * reader to reload on it would be the overclaim the mixed-build wording already had. */
  const pageHasManifest = !!(report && report.build && report.build.manifest === "present");
  const unverified = pageHasManifest
    ? rows.filter((row) => row.ok && row.entries > 0 && !row.verified)
    : [];
  if (unverified.length) {
    const blind = `this origin publishes a build manifest but ${
      unverified.map((row) => row.where).join(", ")} verified none of its objects`;
    say(`MOUNTS: ${blind}`);
    if (report && Array.isArray(report.notes)) report.notes.push(`mounts: ${blind}`);
  }
  why = found.join(" — and ");
  return {
    rows, stale, purge, reloadable, mixed: stale.length > 0, ids, pageId, idDrift, unverified, why,
  };
}

/**
 * BOOT A KERNEL AND BUILD THE SHELL: the window host, the skin, the taskbar.
 *
 * THE ORDER IS THE WHOLE CONTENT OF THIS FUNCTION:
 *
 *  - `liveClass` goes on BEFORE the kernel, because the desktop's size is what the shell reserves
 *    its strip out of and what every frame is clamped into. A window laid out against one size and
 *    then handed another needs `WinHost.relayout`; the cheap way not to need it is to be the right
 *    size before anything is placed.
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
  /* THE SEED REPORT, READ OFF THE BOOT MESSAGE. `up` is solicited, so `kernelBoot` keeps it
   * in `k.events` — `expect` splices out of `pending` and leaves that log alone. Published on the
   * page's globals because the live desktop has no assertions on it and this is what a driver reads
   * the session's tree back through; `seedState` says anything wrong with it. */
  report.seed = seedState(k.events.find((m) => m.t === "up"), say, report);
  /* AND WHETHER THE MOUNTED BYTES ARE ONE BUILD, HERE AND NOT AFTER THE STAGING. A refused `/usr`
   * is known at boot and its only symptom later is a dock with no rows — a 10 s timeout standing in
   * for a refusal the kernel already named (358). */
  report.mounts = await mountState(k, say, report);
  if (tap) k.on(tap);
  const host = new WinHost({ into, post: (m) => k.post(m) });
  k.on((m) => { host.handle(m); });
  aero.install(into);
  /* THE STORED SCHEME, WORN BEFORE THE FIRST FRAME AND AFTER `install`. `aero.applyScheme` rewrites
   * the generated sheet, so there has to be one to rewrite; and it runs before any window exists so
   * no frame is ever painted in a scheme the reader did not choose and then corrected on screen. */
  report.scheme = schemeState(k.events.find((m) => m.t === "up"), say, report);
  report.schemeWorn = wearScheme(report.scheme);
  const shell = taskbar ? new Taskbar({ into, host }) : null;
  report.host = host;
  if (shell) report.shell = shell;
  /* AND THEN THE CHROME FOLLOWS THE FILE. Started here rather than in `stageDesktop` because a page
   * that boots a shell without staging programs still has frames to re-skin, and stopped by nobody:
   * it is one timer for the life of the document, as the Superbar's clock is. */
  report.schemeWatch = watchScheme(k, report.scheme);
  return { k, host, shell };
}

/**
 * The windows a reader would call windows: the `WROLE_NORMAL` ones.
 *
 * `inWindowList` AND NEVER AN EXCLUSION LIST. The shell is two processes — a `WROLE_DOCK`
 * publishing rows and a `WROLE_DESKTOP` drawing the icons — and the dock's frame is `display: none`,
 * so a list that misses either counts a window nothing can see and satisfies every `windows:` wait
 * in `stageDesktop` one frame early. The predicate tests FOR `WROLE_NORMAL` and is imported from the
 * module that owns it, so a fifteenth EWMH type inherits the rule (`src/wm/taskbar.mjs`).
 */
export function appFrames(host) {
  return [...host.frames.values()]
    .filter(inWindowList)
    .sort((a, b) => a.id - b.id);
}

/**
 * ONE PROGRAM'S OWN ACCOUNT, FOR A STAGING WAIT THAT HAS ALREADY FAILED.
 *
 * EVERY PROGRAM HERE NAMES THE CALL THAT REFUSED IT AND THE ERRNO IT GOT — `src/bin/term.mjs`
 * answers `{exit: 2, why: "win_create: EMFILE"}` and `src/bin/files.mjs` reports `win_create`,
 * `win_surface` and `win_set ROLE` separately — and a wait that reports only "0 of 1 window(s)
 * within 10000 ms" THROWS THAT AWAY. A reader on the deployed origin hit exactly that for `term`
 * and the panel carried no reason anywhere, which is a timeout standing in for a refusal the
 * program had already described (the harness-honesty rule: an error path must name what failed).
 *
 * THE BUDGET IS SHORT BECAUSE OF WHEN THIS IS ASKED. It is only reached once a wait has failed, so
 * a program that never opened its window has exited and there is nothing to wait for. A program
 * that is still alive produces the collection failure instead, and that is itself an answer: it did
 * not refuse, so the wait was about something other than a refusal.
 *
 * `fields` maps a name onto a reader over the result row, for the per-program keys a caller wants
 * beyond the four every program publishes. It is here rather than at the two call sites so the
 * collection, its budget and both fallback strings have one definition.
 */
async function accountSays(k, pid, fields = {}) {
  let row = null;
  try {
    row = await resultOf(k, pid, 2000);
  } catch (error) {
    return `its account could not be collected: ${(error && error.message) || error}`;
  }
  /* `resultOf` DOES NOT THROW FOR A MISSING ROW — IT RETURNS A SYNTHETIC ONE, and printing that as
   * the program's account is this function's own defect wearing the harness's words. Its tail
   * answers `{why: "no row for pid 7 in 2000 ms (budget 2000 ms)", pid, pidsSeen, results, state,
   * windows}`, which is a statement about the COLLECTION and not about the program; a reader shown
   * it as `Its account:` is told the program said something it never said.
   *
   * `exit` IS THE DISCRIMINATOR, because every program in `/usr/bin` returns one and the synthetic
   * row has none. It is also the whole diagnostic value of this call: a program that EXITED names
   * the call that refused it, and a program that filed no row HAS NOT EXITED — so it did not
   * refuse, and the missing window has some other cause. Those are the two branches of the reader's
   * bug and they must not be rendered as one.
   *
   * `fields` IS NOT APPLIED TO A SYNTHETIC ROW. The readers are unconditional by construction, so
   * on a missing row the `deskicons` call site printed `"rows":0` — a fabricated measurement
   * reading as "the desktop process found no icons", which is worse than the bare timeout it
   * replaced. */
  /* THIS BRANCH IS NOT EXERCISED BY A CONTROL, AND THAT IS A STATED GAP RATHER THAN AN OVERSIGHT.
   * `bench/shell-landing/stale-volume.py --control term-refused` drives the EXIT branch below by
   * refusing `win_create`; reaching this one needs a process that is ALIVE with no window, and
   * every cheap patch for that was worse than the gap. Skipping the create and letting the relay
   * run gives it fd 0 — `/dev/zero`, always readable — so it spins, reads zeros and writes them to
   * the pty master without bound; and a patch that makes the process FAULT files a row, which is
   * the other branch. The honest statement is that the discrimination is asserted in one direction
   * and reasoned in the other. */
  if (!row || typeof row.exit !== "number") {
    return "THE PROCESS FILED NO ACCOUNT, so it has not exited — it did not refuse, and the window "
      + "is missing for some reason other than a syscall saying no"
      + (row && row.why ? ` (the collector said: ${row.why})` : "");
  }
  const seen = {};
  for (const key of ["program", "exit", "why", "errno"]) {
    if (row[key] !== undefined) seen[key] = row[key];
  }
  for (const [key, read] of Object.entries(fields)) seen[key] = read(row);
  return JSON.stringify(seen);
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
 * IT WAITS FOR THE ROWS AND NOT ONLY THE WINDOW, because a menu with no items in it is
 * indistinguishable from a dock process that published nothing (constraints 289-292). The `noItems`
 * control is exempt, its whole subject being rows that never arrive.
 *
 * THE SHELL IS TWO PROCESSES, so there are two waits and they are about different facts. The DOCK
 * (`src/bin/desktop.mjs`, `WROLE_DOCK`) owes ROWS — the start menu, the jump lists, the tray. The
 * DESKTOP (`files --desktop`, `WROLE_DESKTOP`) owes a ROLE, because its icons are the filesystem's
 * and its drawing is its own; a row count would say nothing about it.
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
  const early = specs.slice(0, -1).filter((s) => s.spawnsChildren);
  if (early.length && Array.isArray(report.notes)) {
    report.notes.push(`${early.map((s) => s.url).join(", ")} spawns a child by syscall and is `
      + "staged before another program. That was once refused; bench/kernel-ready/probe.py could "
      + "not reproduce the fault it was refused for, and awaitReady now waits on its own pids.");
  }
  const booted = opts.booted || await bootShell(opts);
  const { k, host, shell } = booted;

  const desk = specFor("desktop");
  const pids = {};
  pids.desktop = (await spawnProgram(k, desk.url, desk.argv(ceilingMs))).pid;
  if (shell) {
    /* `dockEntry()` AND NOT `desktopEntry()`. The rows are the DOCK's; `desktopEntry()` finds the
     * `files` process, which publishes none, so this wait would time out against a working shell
     * and throw the message below about the wrong process. */
    const got = await until(() => {
      const d = shell.dockEntry();
      return Boolean(d) && (noItems || d.items.length > 0);
    }, waitMs);
    if (got < 0) {
      /* AND THE ACCOUNT HERE, WHICH IS THE THIRD OF THREE WAITS AND WAS THE ONE LEFT OUT. The fix
       * below covered the role wait and the program loop, and this branch kept the bare timeout —
       * which is the same asymmetry one wait further along, and `bench/shell-landing/
       * stale-volume.py`'s `everyFailureNamedTheProgramsOwnAccount` asserts over EVERY failing
       * load, so a run that died here scored that clause red with nothing to fix. `src/bin/
       * desktop.mjs` reports `win_create` and `win_items` separately, so there is a real answer to
       * print. */
      /* `refusals` AND NOT ONLY `items`. `src/bin/desktop.mjs:409` publishes `items: 0` as a COUNT
       * and pushes the reason onto `refusals` as `win_items: <errno>` (`:800`), so the count says a
       * row was not published and the array says why. */
      const account = await accountSays(k, pids.desktop, {
        items: (row) => row.items,
        refusals: (row) => row.refusals,
      });
      throw new Error(`the dock process published no ${noItems ? "window" : "rows"} within `
        + `${waitMs} ms; the start menu, the jump lists and the tray are those rows, so there is `
        + `nothing to show. Its account: ${account}`);
    }
  }

  /* AND THEN THE ICONS. `files --desktop` takes `WROLE_DESKTOP` and surfaces, so the wait is on the
   * ROLE: its frame arrives as an ordinary window and stops being one a moment later, which is a
   * race for `appFrames` to count and a fact for `desktopEntry` to report. `windows: 0` on the spec
   * keeps the generic loop below from waiting for an app frame that will never be one. */
  const icons = specFor("deskicons");
  pids.deskicons = (await spawnProgram(k, icons.url, icons.argv(ceilingMs))).pid;
  if (shell) {
    const got = await until(() => Boolean(shell.desktopEntry()), waitMs);
    if (got < 0) {
      /* THE PROGRAM'S OWN ACCOUNT, BECAUSE AN ERROR PATH MUST NAME WHAT FAILED. A desktop process
       * that did not take the role has EXITED, and its account says which call refused and with
       * which errno — `win_create`, `win_surface` or `win_set ROLE`, each reported separately by
       * `src/bin/files.mjs`. Without this the only reading is "nothing took the role within 10 s",
       * which is a timeout standing in for a refusal the program already described. The collection
       * and its budget are `accountSays`', which the generic loop below reaches too. */
      const account = await accountSays(k, pids.deskicons, {
        dir: (row) => row.dir,
        rows: (row) => (row.rows || []).length,
      });
      throw new Error(`no process took WROLE_DESKTOP within ${waitMs} ms. The desktop's icons are `
        + "a `files --desktop` process drawing ${sessionDir}/Desktop, so there is nothing on the "
        + `desktop. Its account: ${account}`);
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
        /* AND THE PROGRAM'S OWN ACCOUNT HERE TOO, for the `WROLE_DESKTOP` wait's reason above.
         * This branch carried the bare count for two milestones, and a reader on the deployed
         * origin met it as `/src/bin/term.mjs opened 0 of 1 window(s) within 10000 ms` with no
         * reason on the page, in the kernel's notes or in the console — while `term` itself had
         * already returned the call that refused it and its errno. The asymmetry was the defect:
         * one wait in this function collected the account and the other discarded it. */
        /* THE COUNT IS READ BEFORE THE ACCOUNT IS COLLECTED, and that order is the message's
         * honesty. `accountSays` awaits, and `resultOf`'s own tail asks the kernel for `m4-state`
         * and `win-state` at 5 s each, so the collection can take ~12 s — long enough for a window
         * that was merely LATE to arrive while it runs. Read afterwards, the branch that exists to
         * report an insufficient count would print `opened 1 of 1 window(s) within 10000 ms`,
         * contradicting itself in the one sentence a reader gets. */
        const opened = appFrames(host).length - before;
        const account = await accountSays(k, row.pid);
        throw new Error(`${spec.url} opened ${opened} of ${wanted} `
          + `window(s) within ${waitMs} ms. Its account: ${account}`);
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

  /* TWO ENTRIES AND THEY ARE DIFFERENT WINDOWS. `deskEntry` is the surfaced `WROLE_DESKTOP`
   * window whose canvas the icons are drawn on; `dockEntry` is the `WROLE_DOCK` window whose
   * `items` every menu is built from. A page handed one and told it is "the desktop" is a page that
   * reads a row count off a window that publishes none. */
  const deskEntry = shell ? shell.desktopEntry() : null;
  const dockEntry = shell ? shell.dockEntry() : null;
  /* PUBLISHED FOR A DRIVER, because the live desktop is a path with no assertions on it and this is
   * the handle a probe reads the drawn desktop back through. It carries no capability a page did not
   * already have: `Surface` is a canvas the page built, and `deskText` is its own read-back of what
   * it drew (see `Surface.runs`) rather than a second decoder. */
  report.deskText = () => deskLabels(deskEntry);
  /**
   * WHERE AN ICON IS, FOR A DRIVER IN ANY ENGINE: `{at: {x, y}, cell, names}` or `{error}`.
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
   * EVERY EMPTY SQUARE AN ICON CAN BE DRAGGED ONTO — `{cells: [{cell, at}], grid, names}` or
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
 * the answer is `namesOf` over the runs `src/wm/surface.mjs` recorded as it drew them.
 *
 * THE ITEM LABELS AND NOT EVERY RUN. Every string on the surface includes a grid cell's second
 * line, which would come back as an icon called `text · 1 KB`; `deskAimAt` resolves only item
 * labels (`cellItem` draws the type line with `DLT_MONO` and `labelPoints` excludes it), so both
 * published handles go through `namesOf` or they disagree about what is on the desktop.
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
 * a reader can see" are different claims, which is constraint 40 in the small, and a PNG cannot say
 * whether a box is empty or elsewhere. Every value reaches the page through the caller's `say`,
 * which is `textContent`, so a filename on the desktop is text and never markup.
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
  if (seed && seed.homeReport) {
    const h = seed.homeReport;
    say(`home:     ${h.dir || "(none)"} — ${h.made
      ? "created by this boot"
      : (h.existed ? "already there" : `NOT CREATED: ${h.why || "no reason given"}`)}`);
  }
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
    /* THE CANVAS IS THE EVIDENCE, and the surface's own extent against it: a backing store that
     * does not match its client box is M16's whole subject. */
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

export { gestureAsker, spawnProgram, until, sleep };
