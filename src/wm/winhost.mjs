// The page's half of every window: one frame per kernel window, and the one route between a
// browser event and a window's event queue.
//
// THERE IS NO SYSCALL IN THIS FILE: a window agent cannot `Atomics.wait` (constraint 1), so this
// module draws and listens while the page holds the one route to the kernel. It is handed a `post`
// and nothing else.
//
// A process creates its own windows and may create several, so the mapping
// winid -> {frame, widget} is a table — and that table is the whole of this file.

import {
  Win, geometryControlsInForce, DEFAULT_W, DEFAULT_H, MIN_VISIBLE,
} from "./window.mjs";
// `bytesForKey` is the TERMINAL's key translation, reused for a surface rather than written
// again: a Ctrl-C is 0x03 whatever is inside the window (constraint 161's file is where it lives).
import { Terminal, bytesForKey } from "./terminal.mjs";
import { Surface, surfaceControlsInForce } from "./surface.mjs";
// the touchscreen's TRANSLATION, as a decision this file executes and does not make. `TouchTrack`
// is a reducer over samples and reads no clock and no DOM, which is what lets
// `bench/m35-touch/probe.mjs` score every branch of it under plain node.
import {
  TouchTrack, TapCounter, wireLongPress, wheelDeltaFor, screenMustFill, isCoarsePrimary,
  T_SCROLL, T_PRESS_DRAG, T_TAP,
} from "./touch.mjs";
import { wirePad, padFits } from "./touchpad.mjs";
import { iconMarkup, iconForProgram } from "./icons.mjs";
import {
  WEV_KEY, WEV_CLOSE, WEV_FOCUS, WEV_POINTER, WMOD_SHIFT, WMOD_CTRL, WMOD_ALT, WMOD_META,
  WMOD_RELEASE,
  WPTR_DOWN, WPTR_UP, WPTR_MOVE, WPTR_CLICK2, WPTR_CLICK3, WPTR_LEAVE, packKeyBytes,
  WCUR_DEFAULT, WCUR_CSS,
  WKEY_LEFT, WKEY_RIGHT, WKEY_UP, WKEY_DOWN, WKEY_HOME, WKEY_END,
  WKEY_PAGE_UP, WKEY_PAGE_DOWN, WKEY_DELETE, WKEY_INSERT, WKEY_MENU,
  WKEY_F1, WKEY_F2, WKEY_F3, WKEY_F4, WKEY_F5, WKEY_F6,
  WKEY_F7, WKEY_F8, WKEY_F9, WKEY_F10, WKEY_F11, WKEY_F12,
  WEV_WHEEL, WWHEEL_PAGE, packWheelPoint,
  WITEM_CONTEXT,
  WMODAL_SYSTEM, WMODE_BLOCKING,
  WST_NORMAL, WST_MIN, WST_MAX, WROLE_NORMAL, WROLE_DESKTOP, WROLE_SCREENSAVER,
} from "../abi.mjs";
/* THE ONE NUMBER THIS FILE TAKES FROM THE SKIN, and it is taken rather than spelled because the
 * saver's layer has two writers — the stylesheet rule and the inline z-index `#stack` writes — and
 * two literals would be the drift `CLAUDE.md`'s single-source table forbids. `src/wm/aero.mjs`
 * declares the whole chrome ladder and asserts its order at module load. */
import { SCREENSAVER_Z } from "./aero.mjs";

/** The modifiers held, as `mods` bits. ONE mapping for every event type that carries them — a key,
 *  a pointer and a wheel had three copies of these three lines, and `mods` is one namespace
 *  (src/abi.mjs). An absent event is no modifiers, which is `#keys`'s synthetic-caller case. */
export function modifierBits(event) {
  let mods = 0;
  if (!event) return mods;
  if (event.shiftKey) mods |= WMOD_SHIFT;
  if (event.ctrlKey) mods |= WMOD_CTRL;
  if (event.altKey) mods |= WMOD_ALT;
  // The fourth modifier. `metaKey` is Command on a Mac and the Windows key elsewhere; the BIT
  // is one thing and which physical key sets it is the platform's business (src/abi.mjs).
  if (event.metaKey) mods |= WMOD_META;
  return mods;
}

/**
 * `KeyboardEvent.key` -> a `WKEY_*` keysym.
 *
 * WHY A TABLE AND NOT A SWITCH: adding the next key is adding a row. `event.key` is the right
 * source rather than `code` or the long-deprecated `keyCode`, because it is the key's MEANING on
 * the reader's own layout — `code` is a physical position and would make an AZERTY keyboard send
 * the wrong keysym.
 *
 * IT IS CONSULTED ONLY WHEN `bytesForKey` RETURNED NOTHING, which is what keeps the two disjoint
 * at the source as well as in the record (`src/abi.mjs`'s `keysymOf`/`keyBytesOf`). Enter, Tab and
 * Backspace are deliberately ABSENT: `bytesForKey` already turns them into bytes (10, 9, 127) and a
 * row here would take them away from every program that reads them as bytes today — which is also
 * why M18's proof does not rest on Enter. `src/wm/terminal.mjs` is the one place that mapping
 * lives.
 */
const KEYSYM_BY_KEY = new Map([
  ["ArrowLeft", WKEY_LEFT], ["ArrowRight", WKEY_RIGHT],
  ["ArrowUp", WKEY_UP], ["ArrowDown", WKEY_DOWN],
  ["Home", WKEY_HOME], ["End", WKEY_END],
  ["PageUp", WKEY_PAGE_UP], ["PageDown", WKEY_PAGE_DOWN],
  ["Delete", WKEY_DELETE], ["Insert", WKEY_INSERT],
  // `ContextMenu` is the spelling in the UI Events key values table; Firefox has historically also
  // produced `Apps`, so both map to the one keysym rather than one engine losing the key.
  ["ContextMenu", WKEY_MENU], ["Apps", WKEY_MENU],
  ["F1", WKEY_F1], ["F2", WKEY_F2], ["F3", WKEY_F3], ["F4", WKEY_F4],
  ["F5", WKEY_F5], ["F6", WKEY_F6], ["F7", WKEY_F7], ["F8", WKEY_F8],
  ["F9", WKEY_F9], ["F10", WKEY_F10], ["F11", WKEY_F11], ["F12", WKEY_F12],
]);

/** The keysym a browser key event carries, or 0. Exported so a check can assert the mapping
 *  without dispatching a key, and so `selfTest`-style coverage has one table to read. */
export function keysymForKey(event) {
  if (!event || typeof event.key !== "string") return 0;
  return KEYSYM_BY_KEY.get(event.key) || 0;
}

/** The click count on a DOWN record, from the browser's own `detail`.
 *
 *  THE COUNT IS THE PLATFORM'S. A double-click has a threshold the reader configured, and a program
 *  that timed two presses itself would disagree with every other application on their machine.
 *  `detail` is 1, 2, 3 across the presses of a triple-click, and anything past 3 is still a third
 *  click as far as this ABI goes — there is no `WPTR_CLICK4` and a quadruple-click is not a gesture
 *  Windows 7 has. */
function clickBits(event, floor = 0) {
  const own = event && typeof event.detail === "number" ? event.detail : 0;
  /* The larger of the two, so `floor` is a floor and never a REPLACEMENT. Where an engine
   * publishes a click count the count is still the engine's and constraint 300 stands unedited;
   * where one does not — WebKit, on every touch-derived press — the finger's own count is all
   * there is, and without it no double tap on iOS ever opened anything (constraint 390).
   * `Math.max` and not a conditional, because the two can only disagree by the floor being the
   * smaller: `DOUBLE_TAP_MS` is the most generous cited window, so an engine that counts at all
   * counts at least as far. */
  const n = Math.max(own, floor | 0);
  if (n >= 3) return WPTR_CLICK3;
  if (n === 2) return WPTR_CLICK2;
  return 0;
}

/** How far apart the two probe points of `#wheel`'s scale reading are, in CSS px.
 *
 *  IT IS LONG ON PURPOSE. `#dropPointAt` rounds to the window's own unit, so differencing it over a
 *  short span quantizes the answer: a text window's cell is ~16 CSS px, and a notch differenced
 *  across one cell boundary is worth 7 cells at one pointer position and 6 a pixel lower. Over a
 *  thousand px the converter's ±1 unit is under a tenth of a percent of the scale. */
const WHEEL_SCALE_SPAN_PX = 1000;

/** An already-scaled delta rounded to whole units, and NEVER zero where the gesture was not.
 *
 *  A notch below one unit must still move the list by one, or a trackpad's fine scrolling leaves a
 *  window looking dead — and the host cannot carry the remainder instead, because the kernel sums
 *  records and a remainder held here would be state outside the thing that resets. One cell IS the
 *  quantum of a text window, so one is the honest answer rather than a rounding up. */
function wheelUnits(scaled) {
  const n = Math.round(scaled);
  if (n !== 0) return n;
  if (scaled > 0) return 1;
  return scaled < 0 ? -1 : 0;
}

/** Cell metrics, measured once per host from a real rendered glyph rather than assumed: the cell
 *  count is what a resize event carries, and a hard-coded 8×16 would make every `stty size` wrong
 *  on a display that is not this one. */
function measureCell(into) {
  const probe = document.createElement("pre");
  probe.className = "terminal";
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  probe.style.whiteSpace = "pre";
  // Ten columns and two rows, so one glyph's fractional advance is divided out rather than rounded.
  probe.textContent = `${"M".repeat(10)}\n${"M".repeat(10)}`;
  into.append(probe);
  const r = probe.getBoundingClientRect();
  probe.remove();
  const w = r.width / 10;
  const h = r.height / 2;
  // A zero would make every cell count Infinity. Falling back SAYS SO rather than looking measured.
  if (!(w > 0) || !(h > 0)) return { w: 8, h: 16, measured: false };
  return { w, h, measured: true };
}

/**
 * THE NEGATIVE CONTROLS THIS FILE OWNS, one named subset each. Module-level and page-side, which is
 * `setGeometryControls`'s shape and for its reason: nothing here is reachable from a process.
 *
 * `staleGeom`: `#report` tells the kernel the box the process ASKED FOR instead of the box the
 * clamp settled on, so the kernel's record is a geometry no frame ever had.
 *
 * `noRelayout`: the desktop changing size re-clamps nothing, so frames hang outside a desktop that
 * shrank with their captions out of reach, and the kernel accounts boxes no frame still has.
 *
 * `rawWheel`: `#wheel` posts the BROWSER's delta rather than the window's own unit. A wheel's delta
 * and its position must be in one unit (constraint 248), and the position is converted by
 * `#dropPointAt` whether or not the delta is — so the run still aims at the right row and still
 * clamps at both ends, and scrolls by the wrong amount. At dpr 2 a surfaced window moves half as
 * far as the reader asked, and a text window moves a cell per pixel.
 *
 * `noMenuGuard`: the `contextmenu` handler does not refuse the host browser's own menu, so a
 * foreign menu is drawn over pixels a process rendered. The record is still written, so the control
 * is readable as `defaultPrevented: false` rather than as an absence, and the `WEV_POINTER` a right
 * press sends is untouched: ONE clause moves.
 *
 * `silentDismiss`: a context menu closed without a choice reports nothing. What it costs is the
 * program: it is parked in `poll` on the fd it raised the menu on, so Esc leaves a window that
 * never comes back. See `activateItem`.
 */
let hostControls = {
  staleGeom: false, noRelayout: false, rawWheel: false, noMenuGuard: false, silentDismiss: false,
};

export function setHostControls(opts = {}) {
  hostControls = {
    staleGeom: opts.staleGeom === true,
    noRelayout: opts.noRelayout === true,
    rawWheel: opts.rawWheel === true,
    noMenuGuard: opts.noMenuGuard === true,
    silentDismiss: opts.silentDismiss === true,
  };
  return { ...hostControls };
}

export class WinHost {
  /** `spec.into` is the desktop element, `spec.post` sends one message to the kernel. */
  constructor(spec) {
    this.into = spec.into;
    this.post = spec.post;
    /** winid -> {win: Win, term: Terminal, meta}. */
    this.frames = new Map();
    this.cell = measureCell(this.into);
    /* THE DEVICE-PIXEL RATIO, REPORTED ONCE. The kernel accounts blur in device px and has no
     * way to learn the ratio — it is a property of the display and the kernel is a worker. Same
     * division as the terminal cell above: the page measures what only the page can see. */
    this.post({ t: "win-dpr", dpr: window.devicePixelRatio || 1 });
    /** Every win-create the host saw, in order, so a check can assert on what the kernel asked for
     *  rather than on what survived. */
    this.created = [];
    this.destroyed = [];
    /** TRUSTED AND SYNTHETIC KEYS ARE COUNTED BY THE WIDGET, not here: `isTrusted` is a property
     *  of the browser's own event and `src/wm/terminal.mjs` is where it is read, so a second count
     *  in this file would be the same fact with two renderers. See `keyCounts`. */
    this.stats = { creates: 0, destroys: 0, keys: 0, cells: 0, geoms: 0, closes: 0, focus: 0,
      dropped: 0, unknown: 0,
      // Surfaces created, batches replayed, ops in them, and pointer events sent back.
      surfaces: 0, batches: 0, ops: 0, pointers: 0,
      // Stacks applied, raises asked for, and raises the kernel refused.
      stacks: 0, raiseAsks: 0, blocked: 0,
      // Drags begun, pointer reports sent, releases sent, target changes rendered, and
      // clipboard publishes seen.
      drags: 0, dragAts: 0, dragDrops: 0, dragTargets: 0, copies: 0,
      // How many times the governor changed the flat set, and how many frames are flat now.
      blurs: 0, flat: 0,
      // Show-state changes rendered, roles rendered, item lists rendered, item activations
      // reported, and faults in a watcher.
      shows: 0, roles: 0, itemLists: 0, itemAsks: 0, watcherFaults: 0,
      // Surfaces rebuilt at a new size (as against created), geometry reports coalesced into
      // an animation frame, and right-clicks whose browser menu was refused.
      resurfaces: 0, geomFrames: 0, contextmenus: 0,
      // Wheel records routed into a window's queue.
      wheels: 0,
      /* WHAT A finger did, counted apart from what a mouse did, and the division is honesty rather
       * than curiosity. `#wireTouch` reaches a program by DISPATCHING a real mouse event, so the
       * record it produces is indistinguishable downstream — which is the design — and that makes
       * these four the only place a run can tell the two inputs apart. A clause asserting "a mouse
       * can still right-click" must read `rightPresses` MINUS `touchMenus`, or it is satisfiable by
       * the page talking to itself (constraint 367).
       *
       * `touchWheels` is a SUBSET of `wheels`, `touchPresses` and `touchMenus` are SUBSETS of
       * `pointers`, and `touchSuppressed` is a count of records that NEVER reached a program —
       * which is the one that is not a subset of anything. */
      touchWheels: 0, touchPresses: 0, touchMenus: 0, touchSuppressed: 0,
      /* Holds on A CAPTION, counted apart from `touchMenus`. Two different menus and two different
       * wirings: `touchMenus` is a hold inside a window BODY, which ends in a process's
       * `win_menu` rows, and this is a hold on the title bar, which ends in `Win.onMenu` and the
       * shell's own window menu. One counter could not tell a run which gesture it had made
       * (constraint 373). */
      touchCaptionMenus: 0,
      /* The on-Screen CONTROL PAD: how many times it was raised, dropped, and how many key events
       * it dispatched. `touchPadKeys` is counted HERE and not instead of `softKeys`, which the
       * helper's own listener increments for every key however it arrived: the pad's keys are a
       * SUBSET of that count by construction, and a run where the two are equal is a run where
       * nothing else typed. Counting them apart is what lets a clause say the pad reached a program
       * rather than that some key did. */
      touchPadsOn: 0, touchPadsOff: 0, touchPadKeys: 0,
      /* Windows mapped maximized because they did NOT fit, which is a count of ASKS and not of
       * answers: the kernel decides, so a run where this is 1 and the window is still floating is a
       * run where the ask was refused — two readings and not one. */
      fillAsks: 0,
      /* Keys and text through the on-Screen keyboard's HELPER, counted apart for the reason the
       * touch counters are: `#keys` cannot tell them from a physical key, which is the design, so
       * these are the only place a run can. `softKeys` is a KEY (Enter, an arrow, a chord) and
       * `softText` is a CHARACTER that arrived with no key behind it — a composition, an
       * autocorrect, a swipe — which is the distinction `beforeinput` exists for. */
      softKeys: 0, softText: 0, softFocus: 0,
      /* Wheel notches this host spent scrolling a TEXT window's own scrollback, and the ones it
       * had nowhere to spend. */
      termScrolls: 0, termScrollable: 0,
      // Buttonless moves and leaves sent, and cursors rendered. `hovers` is a SUBSET of
      // `pointers`, counted in addition to it rather than instead of it.
      hovers: 0, leaves: 0, cursors: 0,
      // Context menus the kernel asked for, rows in them, choices reported, dismissals
      // reported, and menus NOTHING COULD DRAW.
      menus: 0, menuRows: 0, menuChoices: 0, menuDismisses: 0, menusUnrendered: 0,
      // Right presses. A SUBSET of `pointers`: the record travels through `send` like any other
      // press, so summing the two double-counts it.
      rightPresses: 0,
      // A FILE FROM THE READER'S OWN COMPUTER.
      hostDragOvers: 0, hostNavigationsRefused: 0, hostDrops: 0, hostDelivered: 0,
      hostFilesRead: 0, hostFilesEmpty: 0, hostDropsNoTarget: 0, hostReadFailed: 0,
      hostPicks: 0,
      // ANSWERS THE KERNEL GAVE, which is what a driver must wait on rather than on
      // `lastHostResult` becoming non-null.
      hostResults: 0 };
    /** The live drag, as the KERNEL announced it: `{win, obj, offer, formats, effects}` or null.
     *  The page never decides that one is live — it reports where the pointer is (constraint 243). */
    this.drag = null;
    /** The winid the kernel says is the current drop target, or 0. RENDERED AND NOT COMPUTED: the
     *  page hit-tests, but only the kernel knows a window is blocked, so a highlight the page chose
     *  for itself would promise a drop that will not happen (constraint 226's rule). */
    this.dragTarget = 0;
    /** The last drag the kernel ended, and what it reported: `{effect, target, why}`. */
    this.lastDrag = null;
    /** What the clipboard holds, as the kernel announced it. For a reader; nothing here acts on it. */
    this.clipboard = null;
    /** The drag image: one element per host, built on the first drag and hidden between them. A
     *  cursor is a picture, so it is the page's — the kernel owns no pixels. */
    this.dragEl = null;
    /** The last host-file gesture this page sent, and the last result the kernel posted for one:
     *  `{win, x, y, names, bytes}` and `{ok, obj, staged, refusals, why}`. */
    this.lastHostFiles = null;
    this.lastHostResult = null;
    /** The one `<input type="file">` for this host, built on first use, and the winid the pick in
     *  flight is aimed at. See `pickHostFiles`. */
    this.pickEl = null;
    this.pickFor = 0;
    /** The last stack the kernel sent, bottom first, and the last refusal it reported. */
    this.order = [];
    this.lastBlocked = null;
    /** Which windows the KERNEL says are blocked, as of its last order. */
    this.blockedSet = new Set();
    /** Which windows the GOVERNOR took the glass from, as the kernel decided it, plus the
     *  arithmetic it decided on. */
    this.flatSet = new Set();
    this.lastBlur = null;
    /** The last `WEV_WHEEL` this file sent, with the browser delta it came from. Declared
     *  here rather than left absent so "no wheel yet" and "a wheel whose conversion failed" are not
     *  the same reading. See `#wheel`. */
    this.lastWheel = null;
    /** The last `win-menu` this file rendered: the point the kernel sent in the WINDOW's unit,
     *  the client point it converted to, the row count, and whether a shell drew it. */
    this.lastMenu = null;
    /** The last item report this file sent for a context menu, as `{win, index, where}`. A
     *  DISMISSAL is `index < 0`, and it is here because the `silentDismiss` control's whole
     *  subject is whether the report went out at all. */
    this.lastMenuReport = null;
    /** The last right press on a surface, and whether the browser's own menu was refused. The
     *  `defaultPrevented` is read back OFF THE EVENT rather than inferred from the control, so a
     *  check asserts what the browser concluded and not what this file intended. */
    this.lastContextMenu = null;
    /** The kernel's receipt for each batch of events: offered against queued. SOMETHING READS IT —
     *  an unread receipt is how input loss goes unnoticed (constraint 160). */
    this.fed = { offered: 0, queued: 0 };
    /** The key counts of windows that have GONE. Summed into `keyCounts` so a check that reads the
     *  count after a session ended does not read zero for keys that were really pressed. */
    this.retired = { trusted: 0, synthetic: 0 };
    /** How many times the desktop changed size and every frame was re-clamped, and what the last
     *  one did. Set before the observer below, which fires once on `observe`. */
    this.relayouts = 0;
    this.skippedRelayouts = 0;
    this.lastRelayout = null;
    /**
     * THE DESKTOP CHANGING SIZE IS A GEOMETRY EVENT.
     *
     * `Win.apply` clamps against the desktop's CURRENT rect, so a clamp correct at the gesture is
     * stale at the next resize: without this, a desktop that shrinks leaves frames hanging outside
     * it with their title bars out of reach and reports a box that has stopped being true.
     *
     * `reserve` is the second caller, for a reason that is not a resize: the taskbar takes a strip
     * off the bottom, so the WORK AREA changes when the shell appears.
     */
    this.observer = typeof ResizeObserver === "function"
      ? new ResizeObserver(() => this.relayout("resize"))
      : null;
    if (this.observer) this.observer.observe(this.into);
    this.#wireHostFiles();
    /**
     * HOW MUCH OF THE DESKTOP'S BOTTOM EDGE THE SHELL HAS TAKEN, in CSS px.
     */
    this.reserved = 0;
    /** Whoever wants to know when the window table changed: the shell, so a taskbar button appears
     *  the moment a window does. ONE list of callbacks and no DOM events — a CustomEvent would put
     *  the shell's wiring in the document, where two hosts over one desktop would both answer. */
    this.watchers = [];
  }

  /**
   * Reserve a strip off the bottom of the desktop for the shell, and re-lay-out every frame.
   *
   * IT RE-CLAMPS, which is the half that is easy to leave out: a maximized window laid out before
   * the taskbar appeared is a maximized window covering it.
   */
  reserve(px) {
    const want = Math.max(0, px | 0);
    if (want === this.reserved) return this.reserved;
    this.reserved = want;
    this.relayout("reserve");
    return this.reserved;
  }

  /** The work area, in desktop coordinates: everything the shell has not taken. */
  workArea() {
    const r = this.into.getBoundingClientRect();
    return {
      x: 0,
      y: 0,
      w: Math.round(r.width),
      h: Math.max(1, Math.round(r.height) - this.reserved),
    };
  }

  /** THE SHELL, if a page built one. It is set rather than constructed here because a shell is
   *  optional: M7 through M13's pages have frames and no taskbar, and a window menu that threw on
   *  those pages would make a right-click on a caption a page error. */
  useShell(shell) {
    this.shell = shell || null;
    return this.shell;
  }

  /** Subscribe to "the window table changed". Returns the watcher, so a caller can keep it — and
   *  `unwatch` it, which a shell taken down has to do. */
  watch(fn) {
    if (typeof fn === "function") this.watchers.push(fn);
    return fn;
  }

  /** Stop telling a watcher. A SHELL THAT WAS DISPOSED MUST NOT KEEP RENDERING: a page that boots
   *  a second kernel builds a second shell, and a callback nobody removed keeps rebuilding buttons
   *  inside a band that is no longer in the document. */
  unwatch(fn) {
    const at = this.watchers.indexOf(fn);
    if (at >= 0) this.watchers.splice(at, 1);
    return at >= 0;
  }

  /** Tell the watchers, naming what happened. A THROW IN ONE WATCHER MUST NOT STOP THE OTHERS or
   *  the rest of this message's handling — the shell is a renderer and the window table is the
   *  product. */
  #changed(why) {
    for (const fn of this.watchers) {
      try {
        fn(why, this);
      } catch (error) {
        this.stats.watcherFaults += 1;
        this.lastWatcherFault = `${why}: ${error && error.message}`;
      }
    }
  }

  /**
   * Re-clamp every frame against the desktop as it is NOW, and tell the kernel what each settled
   * on. Returns how many frames moved.
   *
   * IT REPORTS, which is the half that is easy to leave out: a re-clamp the kernel is not told
   * about leaves `/proc` and the blur governor accounting a box nobody renders — the ~17× under-read
   * constraint 49 exists to forbid, arrived at from the other direction.
   */
  relayout(why = "") {
    // COUNTED, NOT SILENT: "the re-clamp was skipped" and "there was nothing to re-clamp" are
    // different facts, and a control that cannot be seen to have taken effect is a control nobody
    // can tell from a green run over an unmodified world.
    if (hostControls.noRelayout) {
      this.skippedRelayouts += 1;
      return 0;
    }
    this.relayouts += 1;
    let moved = 0;
    for (const entry of this.frames.values()) {
      const before = { ...entry.win.placed };
      entry.win.apply();
      const after = entry.win.placed;
      if (before.x !== after.x || before.y !== after.y
        || before.w !== after.w || before.h !== after.h) moved += 1;
      this.#report(entry);
    }
    this.lastRelayout = { why: String(why), moved, frames: this.frames.size };
    return moved;
  }

  /** Stop watching the desktop. A page that boots a second kernel builds a second host over the
   *  same element, and an observer nobody disconnected keeps re-clamping frames for a kernel that
   *  is gone. */
  dispose() {
    if (this.observer) this.observer.disconnect();
    this.observer = null;
  }

  /** Every kernel message this host owns. Returns true if it handled it, so a page can keep its
   *  own `expect` for the rest. */
  handle(m) {
    if (m.t === "win-create") { this.#create(m); return true; }
    if (m.t === "win-out") { this.#out(m); return true; }
    if (m.t === "win-destroy") { this.#destroy(m); return true; }
    if (m.t === "win-title") { this.#title(m); return true; }
    if (m.t === "win-box") { this.#box(m); return true; }
    if (m.t === "win-health") { this.#health(m); return true; }
    if (m.t === "win-surface") { this.#surface(m); return true; }
    if (m.t === "win-draw") { this.#draw(m); return true; }
    if (m.t === "win-blur") { this.#blur(m); return true; }
    if (m.t === "win-show") { this.#show(m); return true; }
    if (m.t === "win-role") { this.#role(m); return true; }
    if (m.t === "win-items") { this.#items(m); return true; }
    if (m.t === "win-menu") { this.#menu(m); return true; }
    if (m.t === "win-cursor") { this.#cursor(m); return true; }
    if (m.t === "win-stack") { this.#stack(m); return true; }
    if (m.t === "win-blocked") { this.#blocked(m); return true; }
    if (m.t === "win-modal") { this.#modal(m); return true; }
    if (m.t === "win-drag") { this.#dragBegan(m); return true; }
    if (m.t === "win-drag-target") { this.#dragTarget(m); return true; }
    if (m.t === "win-drag-end") { this.#dragEnded(m); return true; }
    /* The kernel's answer to a host-file gesture. `win-host-drop` is the DELIVERY and `host-files`
     * is the RESULT. */
    if (m.t === "host-files") { this.#hostFilesResult(m); return true; }
    if (m.t === "win-host-drop") { this.stats.hostDelivered += 1; return true; }
    if (m.t === "clipboard") {
      this.clipboard = { obj: m.obj | 0, formats: (m.formats || []).map(Number) };
      this.stats.copies += 1;
      return true;
    }
    if (m.t === "win-fed") {
      this.fed.offered += m.offered | 0;
      this.fed.queued += m.queued | 0;
      if (m.window) this.stats.dropped = m.window.dropped | 0;
      return true;
    }
    return false;
  }

  get(id) {
    return this.frames.get(id | 0) || null;
  }

  /**
   * ASK A WINDOW TO CLOSE. The X button's route and a jump list's "Close window" row, which is why
   * it is a method: the second caller is what justifies the name.
   *
   * IT ASKS AND DOES NOT ACT (constraint 44): `WEV_CLOSE` is posted and nothing else — no
   * `win-gone` — so the frame stays until the window's own process calls `win_destroy`. A shell
   * that could close a window would be a way around the close contract, and the unsaved work that
   * contract exists for.
   */
  requestClose(id) {
    this.stats.closes += 1;
    this.post({ t: "win-in", win: id | 0, evs: [{ type: WEV_CLOSE }] });
    return true;
  }

  /**
   * Put the keyboard back on a window, through the one decider.
   *
   * The shell's popup is a real `<button>`, and `closePopup` empties the popup element — so the
   * focused element stops existing and the keyboard lands on `<body>`, where it reaches no window
   * at all. A reader who chose Rename from a desktop icon's own context menu was then shown a field
   * that took no keys, measured (constraint 475). The press that raises a menu focuses the window,
   * so every verb that leaves a window wanting the keyboard needs it handed back.
   *
   * `entry.surface` and not the role, which is `#clientPointAt`'s rule: the natural element is the
   * canvas for a surfaced window and the terminal's `pre` for a text one, and that is the same pair
   * `#create` and `#surface` already pass. Both of them are the reason this is public rather than a
   * third spelling of `natural` beside the two in this file.
   */
  focusWindow(id) {
    const entry = this.get(id);
    if (!entry) { this.stats.unknown += 1; return false; }
    const natural = entry.surface ? entry.surface.el : (entry.term ? entry.term.el : null);
    if (!natural) return false;
    this.stats.handBacks = (this.stats.handBacks | 0) + 1;
    this.#focusKeyboard(entry, natural);
    return true;
  }

  /** The widget of the newest live window, which is what a page wants to focus. */
  newest() {
    let best = null;
    for (const entry of this.frames.values()) if (!best || entry.id > best.id) best = entry;
    return best;
  }

  #create(m) {
    const id = m.win | 0;
    if (this.frames.has(id)) { this.stats.unknown += 1; return; }
    const win = new Win({
      id: `win-${id}`,
      title: m.title || `window ${id}`,
      into: this.into,
      x: m.x, y: m.y, w: m.w, h: m.h,
      /* THE CAPTION BUTTONS AND THE SNAP GESTURE ASK, and this is the one route: the kernel
       * owns the show state, so a frame that minimized itself would be a second authority on what
       * is on screen. `win-show` comes back and `Win.setState` renders it. */
      onState: (state) => this.askState(id, state),
      /* AND A RIGHT-CLICK ON THE CAPTION ASKS THE SHELL FOR A MENU. The host is the side that has
       * both the frame and the shell, so it is the one place the two are joined — `watch` is the
       * same arrangement in the other direction. A page with no shell gets no menu rather than a
       * broken one. */
      onMenu: (at) => {
        const entry = this.get(id);
        if (!entry || !this.shell || typeof this.shell.openWindowMenu !== "function") return;
        this.shell.openWindowMenu(entry, at);
      },
      workArea: () => this.workArea(),
      /* EVERY SAMPLE OF A GESTURE REPORTS, coalesced to one per animation frame. The frame changes
       * its own box on every pointermove, so without this the kernel learns nothing until the
       * release and `/proc` and the blur governor describe the pre-drag rectangle for the whole
       * drag — constraint 49's under-read in the direction constraint 49 exists to forbid. `this.get`
       * and not the `entry` below, which is still in its temporal dead zone here. */
      onGeom: () => this.#reportSoon(this.get(id)),
      /* THE CLOSE EVENT IS A REQUEST, NOT AN ORDER (constraint 44; the contract is on
       * `requestClose`). A PROCESS THAT IGNORES IT IS NOT A TRAP, and it needs nothing new: the
       * close event sits
       * uncollected, the not-responding detector's clock starts,
       * the caption greys at 1,000 ms and End Process appears at 5,000 ms. The user's escape hatch
       * is the one that was already there. */
      onClose: () => {
        this.requestClose(id);
        return false;
      },
      /* AND THAT ESCAPE HATCH KILLS THE PROCESS, not the frame. Removing the frame would leave the
       * process running with a window it still thinks it has; the kernel's own end-process path
       * reaps it, teardown closes its fds, and the window goes with them (constraint 14). */
      onEndProcess: () => {
        win.el.dataset.endPressed = "1";
        this.post({ t: "end-process", pid: entry.pid });
      },
    });
    const term = new Terminal({
      into: win.bodyEl,
      onKeys: (bytes, event, sym = 0) => this.#keys(id, bytes, event, sym),
      /* THE ARROWS, HOME, END AND THE PAGES, which `bytesForKey` answers null for. The widget asks
       * rather than imports: this module imports the widget, so the table going the other way
       * would close the cycle, and `keysymForKey` stays the one definition (constraint 299). */
      symFor: (event) => keysymForKey(event),
      /* WHERE A press on the screen puts the keyboard. The widget focuses its own `pre` by
       * default and must keep doing so for a mouse; on a touchscreen the `pre` is not an editing
       * host and the helper takes it instead. `#focusKeyboard` is the one place that is decided,
       * and it is asked here rather than answered here — `this.get(id)` and not `entry`, which is
       * still in its temporal dead zone at this point in `#create`. */
      focusTarget: () => {
        const e = this.get(id);
        if (!e || !e.softKeys) return null;
        return isCoarsePrimary(this.into.ownerDocument.defaultView) ? e.softKeys : null;
      },
    });
    // `surface` is null until the process asks for one, and `term` becomes null when it does.
    // Exactly one of the two is set; see `#surface`.
    const entry = {
      id, win, term, surface: null, pid: m.pid | 0, owner: m.owner | 0, health: [],
      // What the shell needs about this window, as the KERNEL last said it: its show state,
      // its role, the rows it published, and the program behind it — which is what a Superbar
      // groups buttons by. `prog` comes from the kernel's own `win-create`, because the page has
      // no way to learn what a pid is running.
      state: WST_NORMAL, role: WROLE_NORMAL, items: [],
      prog: String(m.prog || ""),
      // The cursor the kernel last set, as a `WCUR_*` and never a keyword. A NUMBER FROM
      // BIRTH, so no reader has to tell `undefined` from a value: `WCUR_DEFAULT` is 0 precisely
      // because that is what a window nobody has set carries (`src/abi.mjs`). The STYLE is left
      // unwritten until a process asks, which keeps the stylesheet in charge of a window that
      // never asks — so `data-cursor` absent means "never set" and "0" means "set to the arrow".
      cursor: WCUR_DEFAULT,
      /* The on-Screen control pad's handle, or null for "not up". A FIELD FROM BIRTH, so no reader
       * has to tell `undefined` from a value, and `null` rather than `false` because what it holds
       * when it is up is the handle itself (`src/wm/touchpad.mjs`). */
      pad: null,
      // The animation frame a gesture's geometry report is waiting on, or 0. Per entry and
      // not per host, because two windows can be resized by two pointers.
      geomRaf: 0,
      /* WHETHER A pointer is currently down on this window's SURFACE. False from birth, so the
       * `mousedown` handler has no `undefined` to tell from a value. It is what separates a real
       * mouse press from the compatibility press a tap delivers AFTER its `pointerup` (378). */
      pointerLive: false,
      /* How many taps in a row the finger has made HERE, offered to `clickBits` as a floor and to
       * nothing else. 0 from birth and 0 for every mouse, so the field is inert until a finger
       * sets it (390). */
      tapClicks: 0,
    };
    this.frames.set(id, entry);
    /* The on-Screen keyboard's HELPER, before anything focuses anything. `term.focus()` runs at the
     * end of this method and `#focusKeyboard` reads `entry.softKeys`, so a helper created after it
     * would be a helper the first focus could not reach — and the first focus is the one a reader
     * who taps the terminal and types gets. */
    this.#softKeys(entry, win);
    /* NOT FLAT UNTIL THE KERNEL SAYS SO, and the flag is WRITTEN rather than left absent: "this
     * window is on glass" and "nobody has said" look identical in the DOM otherwise, which is the
     * reason `src/wm/window.mjs` builds its hidden buttons rather than omitting them. */
    win.el.dataset.flat = "0";
    // THE CAPTION'S ICON, from the program the KERNEL named: the page cannot learn what a pid is
    // running, which is why `win-create` carries `prog` at all.
    if (entry.prog) win.setIconMarkup(iconMarkup(iconForProgram(entry.prog), 16));
    this.created.push({ win: id, pid: m.pid | 0, owner: m.owner | 0, title: m.title,
      prog: entry.prog });
    this.stats.creates += 1;
    // The box the CLAMP settled on, reported straight back: the kernel asked for a geometry and
    // records only what the page actually did with it.
    this.#report(entry);
    /**
     * A window that does NOT fit the screen is mapped maximized, which is what a phone shell does.
     *
     * It asks and does NOT do it. `askState` posts `win-show-ask` and the kernel answers with
     * `win-show`, which `Win.setState` renders — the same route the caption buttons and the snap
     * gesture take. A page that set `WST_MAX` itself would be a second authority on the show state,
     * which is constraint 226's own rule and the reason `onState` exists at all. So this is a
     * Shell policy expressed as an ask, and the kernel remains the only side that decides.
     *
     * The test is about the screen and NOT about this window — `src/wm/touch.mjs`'s
     * `screenMustFill`, and the argument for that shape, plus the regression that earned it, is
     * there. A per-window test was written first and took M16's whole subject out: one of the four
     * sizes it drives is bigger than its 1280x820 desktop, so that window was mapped maximized, its
     * grips went to `display: none`, and all four driven resizes came back identical (372).
     *
     * Normal windows only, and the role is the reason rather than the size. A `WROLE_DESKTOP`
     * window already fills the work area by `boxForState`, and a `WROLE_DOCK` one is never seen —
     * asking either to maximize would be asking for the state it is already in. The role here is
     * `WROLE_NORMAL` because `#role` has not run yet; a window the kernel is about to re-role gets
     * the ask and then its role, and `boxForState` makes the second one win.
     *
     * And it is NOT gated on A TOUCHSCREEN. A narrow browser window on a desktop gets this layout
     * and keeps its mouse, which is correct: the defect is the geometry, and the geometry does not
     * know what is pointing at it.
     */
    if (entry.role === WROLE_NORMAL
        && screenMustFill(this.workArea(), DEFAULT_W, DEFAULT_H, MIN_VISIBLE)) {
      this.stats.fillAsks = (this.stats.fillAsks | 0) + 1;
      this.askState(id, WST_MAX);
    }
    this.#focusKeyboard(entry, term.el);
    /* A CLICK ANYWHERE IN THE FRAME ASKS THE KERNEL TO RAISE IT, and the kernel decides — it is the
     * only side that knows whether a modal blocks it (constraint 226). `pointerdown` in the
     * CAPTURE phase, so a click on the close box or inside a surface asks too: a user who clicks a
     * buried window expects it to come up whatever they hit. */
    win.el.addEventListener("pointerdown", () => {
      this.stats.raiseAsks += 1;
      this.post({ t: "win-raise", win: id });
    }, true);
    /* THE WHEEL, ON THE CLIENT AREA AND NOT ON THE CANVAS. `bodyEl` outlives every content
     * mode — a text widget, a surface, the desktop's icon view, and a surface replaced by the next
     * resize — so one listener here is the one route a wheel takes whatever is inside the window,
     * and `#wheel` asks `#dropPointAt` which unit that is. Wiring it beside the pointer listeners
     * would need re-wiring on every `#surface` and would reach a text window never.
     *
     * NOT PASSIVE, AND THE `preventDefault` IS THE REASON. A wheel inside a window is the window's
     * gesture; without this the host document ALSO acts on it — the page scrolls under the desktop,
     * a terminal's `overflow: auto` pre scrolls itself (src/wm/aero.mjs), and Ctrl+wheel zooms the
     * browser — so one notch gets two responders and the frames move out from under the pointer
     * that aimed at them. */
    win.bodyEl.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.#wheel(entry, e);
    }, { passive: false });
    // and the finger's half of the same gesture, on the same element and for the same reason.
    this.#wireTouch(entry, win);
    /* The caption is A separate wiring because it is A separate element. `#wireTouch` is on
     * `win.bodyEl` and the caption is its SIBLING, so a hold on the title bar reached nothing and
     * the window menu was the one gesture in this shell no finger could make (constraint 373).
     * `wireLongPress` dispatches a right press on the bar, so `src/wm/window.mjs`'s own
     * `button === 2` branch is what runs and the menu has one definition. */
    wireLongPress(win.barEl, () => {
      this.stats.touchCaptionMenus = (this.stats.touchCaptionMenus | 0) + 1;
    }, () => {
      // A double tap on the caption maximizes and restores, which `src/wm/window.mjs` binds to
      // `dblclick` and which WebKit does not synthesise from touch — the same engine split as the
      // tap count one method down, and counted apart from it so a clause can tell them apart (390).
      this.stats.touchCaptionDoubles = (this.stats.touchCaptionDoubles | 0) + 1;
    });
    // Drag and arrow-key moves both end in `apply()`, so one listener per frame covers both.
    win.el.addEventListener("pointerup", () => this.#report(entry));
    win.barEl.addEventListener("keyup", () => this.#report(entry));
    term.el.addEventListener("focus", () => this.#focus(id, 1));
    term.el.addEventListener("blur", () => this.#focus(id, 0));
    // The shell learns of the window here, and of its title and death below: a taskbar button
    // that appeared a message late would be a button for a window that is already gone.
    this.#changed("create");
    return entry;
  }

  /**
   * The on-Screen keyboard's only route in, and the reason it has to exist at all.
   *
   * MEASURED, and it is A total absence rather than A rough edge (constraint 370). At 390x844 the
   * live desktop contains ZERO `input` and ZERO `textarea` elements and nothing with
   * `contenteditable`; `document.activeElement` is `PRE.terminal`, which is `tabIndex = 0` and
   * `role = "textbox"` and is NOT editable. No mobile browser raises a keyboard for a focused
   * element it cannot edit — the keyboard is a property of an editing host, not of focus — so the
   * terminal, the shell, and every program that reads a key were unreachable by hand. Not slow, not
   * awkward: unreachable.
   *
   * So there is one real editing host per window, and it is never read as text. The textarea is
   * focus, nothing else. Its `value` is cleared on every event, so it holds no state and there is
   * no cursor in it for a reader to lose; every byte leaves through `#keys`, which is the same
   * function the physical keyboard's `keydown` already calls. This is xterm.js's helper textarea
   * and VS Code's hidden input, and it is the only arrangement a browser offers.
   *
   * Two listeners and they are NOT redundant. `keydown` carries Enter, Backspace, Tab, the arrows
   * and every chord — `bytesForKey` and `keysymForKey` already decide all of that, and this adds
   * nothing to their vocabulary. But a software keyboard commonly reports `key: "Unidentified"` or
   * fires no `keydown` at all for an ordinary character, because the text arrives from a
   * composition
   * or an autocorrect rather than from a key: the character is in `beforeinput`'s `data` and
   * nowhere
   * else. So `keydown` is the KEYS and `beforeinput` is the TEXT, and a run can tell which arrived
   * because they are counted apart.
   *
   * Why NOT on the desktop, one per host. Because then "which window do these bytes belong to" is a
   * question this file would have to answer, with its own notion of a focused window beside the
   * DOM's. One helper per window makes the DOM the answer, as it already is for the `pre` and the
   * canvas: the frame's `:focus-within` still lights the caption, and `#focus` still posts
   * `WEV_FOCUS` for the right window.
   *
   * It is NOT gated on `isCoarsePrimary`, and the gate would be A DEFECT. A reader plugs in a
   * keyboard, rotates a tablet, or opens the desktop in a narrow browser window on a machine with
   * both — and `matchMedia` answers at construction time, which is the one moment that tells you
   * nothing about the rest of the session. The element costs one 1x1 node per window, the physical
   * keyboard's own `keydown` listeners are untouched, and `who is focused` below is what keeps the
   * two from both firing.
   */
  /**
   * Where the keyboard goes when A window is touched, and it is ONE decision in one place.
   *
   * `natural` is the element that would have taken focus — the surface canvas, or the terminal's
   * `pre`. On a device whose PRIMARY pointer is coarse the helper takes it instead, because neither
   * of those is an editing host and a browser raises no keyboard for one (constraint 370). On every
   * other device `natural` keeps it, so a mouse-and-keyboard reader's focus path is byte for byte
   * what it was.
   *
   * Asked per focus and NOT once at construction, which is the whole reason this is a method. A
   * reader rotates a tablet, docks a keyboard, or drags a desktop browser window narrow; a decision
   * cached at `#create` would describe the device as it was when the window opened. `matchMedia` is
   * live and costs a hash lookup.
   *
   * Exactly one element per window is ever focused, which is what keeps `#focus` honest: if both
   * the `pre` and the helper could hold focus, moving between them would post a blur and a focus
   * for a window that never stopped being focused, and a program that dims a caret on blur would
   * flicker on every tap.
   */
  #focusKeyboard(entry, natural) {
    const soft = entry.softKeys;
    if (soft && isCoarsePrimary(this.into.ownerDocument.defaultView)) {
      this.stats.softFocus = (this.stats.softFocus | 0) + 1;
      soft.focus();
      return soft;
    }
    if (natural) natural.focus();
    return natural || null;
  }

  #softKeys(entry, win) {
    const doc = win.bodyEl.ownerDocument;
    const el = doc.createElement("textarea");
    el.className = "soft-keys";
    /* NOT `hidden`, NOT `display: none`, NOT `visibility: hidden` and NOT negative-OFFSCREEN. Every
     * one of those makes the element unfocusable or makes the browser decline to raise the keyboard
     * for it, and the last one makes the page scroll to an element 9999 px away on focus. A 1x1
     * transparent box inside the client area is the one arrangement that is both focusable and
     * invisible. The geometry is INLINE rather than in `src/wm/aero.mjs` for the reason the resize
     * grips are: a host that does not install the skin still has to be typeable. */
    el.setAttribute("aria-hidden", "true");
    /* And out of the tab order, WHICH `aria-hidden` alone does NOT do. A `textarea` is focusable by
     * default, so without this there is one invisible, aria-hidden stop per window in the
     * sequential order: `Tab` from a taskbar button lands on an element a screen reader announces
     * nothing for, and the reader has no way to see where focus went. `-1` keeps `.focus()` working
     * -- which is the only way this element is ever meant to be reached (constraint 379). */
    el.setAttribute("tabindex", "-1");
    el.setAttribute("autocapitalize", "off");
    el.setAttribute("autocorrect", "off");
    el.setAttribute("autocomplete", "off");
    el.setAttribute("spellcheck", "false");
    /* `pointer-events: none` is not cosmetic. `opacity: 0` does NOT take an element out of hit
     * testing, and a positioned `z-index: 1` element paints above a static canvas, so without
     * this the 1x1 px at the client's own (0,0) belongs to the helper in every window — for a
     * MOUSE as well as a finger. Measured: the rect is one CSS pixel at the content corner, and
     * on the desktop that corner is inside the first icon cell. This element is reached only by
     * `.focus()`, which is programmatic and unaffected (constraint 379). */
    el.style.cssText = "position:absolute;left:0;top:0;width:1px;height:1px;padding:0;border:0;"
      + "margin:0;opacity:0;resize:none;overflow:hidden;background:transparent;color:transparent;"
      + "caret-color:transparent;z-index:1;pointer-events:none";
    win.bodyEl.append(el);
    entry.softKeys = el;

    /* `keyup` beside `keydown`, and the two are NOT symmetric in what they mean. A press is a
     * character or a command; a release is only ever the end of a hold, which is why nothing reads
     * one unless it asked (389). `preventDefault` is NOT called on a release: there is no default
     * action on a key going up to suppress, and calling it anyway would be cargo. */
    el.addEventListener("keyup", (e) => {
      const bytes = bytesForKey(e);
      const sym = bytes ? 0 : keysymForKey(e);
      if (!bytes && !sym) return;
      this.#keys(entry.id, bytes, e, sym, true);
    });

    el.addEventListener("keydown", (e) => {
      const bytes = bytesForKey(e);
      const sym = bytes ? 0 : keysymForKey(e);
      if (!bytes && !sym) return;
      e.preventDefault();
      if (e.isTrusted) this.retired.trusted += 1; else this.retired.synthetic += 1;
      this.stats.softKeys = (this.stats.softKeys | 0) + 1;
      this.#keys(entry.id, bytes, e, sym);
      // the field never holds anything. A `keydown` the browser went on to insert would leave a
      // character behind for the next `beforeinput` to send a second time.
      el.value = "";
    });

    /* The text A software keyboard actually delivers. `beforeinput` and not `input`, because only
     * the former is cancelable — an uncancelled insertion puts the character into the textarea and
     * the next event sends the whole accumulated value.
     *
     * `insertLineBreak` AND `insertParagraph` are enter, which is the one `inputType` that is not
     * just its `data`: a software Return sends no `data` at all, so a handler reading `data` alone
     * drops the one key that submits a command line. The byte is line feed and
     * `src/wm/terminal.mjs`'s `bytesForKey` is why — `src/kernel/pty.mjs` commits on 10 and
     * implements no `ICRNL` — so this asks that function rather than spelling 10.
     *
     * `deleteContentBackward` is backspace, for the same reason and with the same owner. */
    el.addEventListener("beforeinput", (e) => {
      const type = String(e.inputType || "");
      let bytes = null;
      if (type === "insertLineBreak" || type === "insertParagraph") {
        bytes = bytesForKey({ key: "Enter" });
      } else if (type === "deleteContentBackward") {
        bytes = bytesForKey({ key: "Backspace" });
      } else if (typeof e.data === "string" && e.data.length) {
        /* A whole string and NOT A CHARACTER. An autocorrect or a swipe keyboard inserts a word in
         * one event, and `packKeyBytes` is bounded — so this goes through `#keys` one code point at
         * A TIME, which is what the kernel's record is shaped for. Code points and not UTF-16 code
         * units: a `for..of` over a string iterates code points, so an emoji arrives as one key
         * rather than as two halves of a surrogate pair. */
        e.preventDefault();
        el.value = "";
        for (const ch of e.data) {
          /* Encoded here and NOT through `bytesForKey`, which would drop it. That function ends in
           * `if (key.length === 1) return encode(key); return null`, and `length` is UTF-16 code
           * UNITS — so every non-BMP code point is two units, answered null, and was silently
           * skipped without even bumping `softText`. The comment above promised the opposite. A
           * code point that is not a named key IS just its own UTF-8 bytes, so `bytesForKey` has
           * nothing to add here; the `keydown` path still uses it, because there a key may be
           * `Enter` or `Backspace` and those are not characters at all (constraint 379). */
          const one = new TextEncoder().encode(ch);
          if (!one.length) continue;
          this.stats.softText = (this.stats.softText | 0) + 1;
          this.#keys(entry.id, one, e, 0);
        }
        return;
      }
      if (!bytes) return;
      e.preventDefault();
      el.value = "";
      this.stats.softText = (this.stats.softText | 0) + 1;
      this.#keys(entry.id, bytes, e, 0);
    });

    /* Who is focused, and the pair is the same pair the `pre` and the canvas already post. Without
     * these a window whose keyboard is the helper never reports a focus change, and a program that
     * dimmed a caret on blur never recovers — which is `#wirePointer`'s own note, one element over.
     *
     * `silentFocus` is honoured by `#focus` and is not re-tested here: `#surface` sets it while it
     * moves the keyboard back to a canvas it has just replaced, and a focus this host caused itself
     * is not an event whichever element receives it. */
    el.addEventListener("focus", () => this.#focus(entry.id, 1));
    el.addEventListener("blur", () => this.#focus(entry.id, 0));
    return el;
  }

  /**
   * The finger's half of the client area. Three listeners, and every one of them ends in a route
   * this file already had: `#wheel` for a scroll, and a synthesised mouse event for a press.
   *
   * Why the client area and nothing else. The caption, the four strips and the eight grips are
   * SIBLINGS of `bodyEl`, so none of them is touched here — and none of them needs to be: a drag by
   * the caption and a resize by a grip are `pointerdown` gestures in `src/wm/window.mjs` that a
   * finger already satisfies, once `touch-action: none` stops the browser taking the stream away
   * (measured: 2 px against 168 px, constraint 365). This is for the one thing a finger genuinely
   * cannot do, which is produce a wheel and a second button.
   *
   * Why the events are synthesised and the records are NOT built by hand. `send` and `#wheel` are
   * the one route from an event into a window's queue, and a second builder here would be a second
   * definition of what a press is — it would have to spell `WPTR_DOWN`, re-derive `clickBits`, and
   * ask `#dropPointAt` for the unit all over again. Dispatching a real `MouseEvent` on the element
   * a hand would have hit means the record a process receives comes off the SAME line of code a
   * mouse's does, so "the same behaviour as the desktop" is structural. The price is
   * `isTrusted: false`, which is counted rather than hidden: `stats.touchPresses` and
   * `stats.touchWheels` are what a clause reads, and `retired.synthetic` already exists for the
   * keyboard's version of this honesty (constraint 367).
   *
   * The pointer stream is suppressed while the gesture is A SCROLL, in the CAPTURE phase, and this
   * is the one subtle thing in the method. A surfaced window's canvas has its own `pointermove`
   * listener that posts `WPTR_MOVE` with `c = event.buttons`; during a finger drag that is a stream
   * of moves with a button held and no down in front of it, because the compat `mousedown` never
   * fires for a committed drag (measured). A program reading that sees a drag it never saw begin.
   * So a scroll's moves are stopped before they reach the canvas, and a press-drag's are let
   * through — after `promote` has dispatched the press that was missing.
   */
  #wireTouch(entry, win) {
    const body = win.bodyEl;
    /** The live track, or null. ONE finger: a second touch is ignored rather than tracked, because
     *  every gesture this translates is a one-finger gesture and a pinch has nothing to mean on a
     *  surface whose extent the kernel owns.
     *
     *  IGNORED MEANS IGNORED, AND IT USED TO MEAN CANCELLED. Both listeners tested
     *  `e.touches.length !== 1` and dropped the track, so a second contact — a thumb resting on the
     *  glass, a finger landing mid-scroll — ended the gesture outright, and only a fresh
     *  `touchstart` with exactly one touch could start another: the content stopped dead under a
     *  finger that was still moving and stayed dead until EVERY finger lifted. `trackId` is what
     *  makes the first finger the subject instead of the count: the track follows one
     *  `Touch.identifier` and the rest of the stream is not its business. (constraint 479) */
    let track = null;
    /** `Touch.identifier` of the finger `track` is following, or `-1`. Identity and not position,
     *  which is `~/.claude/rules/code-design.md`'s own rule: a repeating event may not be used to
     *  recognise a thing. */
    let trackId = -1;
    /** The touch `track` is following in `list`, or null — by identity, never by index. A browser
     *  reorders `touches` freely as fingers land and lift, so `touches[0]` is not a finger. */
    const mine = (list) => {
      for (let i = 0; i < list.length; i += 1) if (list[i].identifier === trackId) return list[i];
      return null;
    };
    let timer = 0;
    const clearTimer = () => { if (timer) { clearTimeout(timer); timer = 0; } };
    /* One run per WINDOW, and not one per host: two taps on two windows are two gestures however
     * close together, and a host-wide counter would call the second of them a double on nothing but
     * timing. It outlives each `track`, which is the point — a run is what spans them (390). */
    const taps = new TapCounter();

    /** A real event of `kind` at a viewport point, dispatched where a hand would have landed.
     *
     *  `document.elementFromPoint` and NOT `body`, because the listener that matters is on the
     *  canvas or the terminal inside it — `send` is wired in `#wirePointer` on the surface element
     *  — and an event dispatched on the body would bubble UP and never reach it. A point outside
     *  every element answers null and the press is dropped rather than retargeted, which is the
     *  honest outcome: there is nothing under the finger. */
    const fire = (kind, x, y, button, buttons) => {
      const el = body.ownerDocument.elementFromPoint(x, y);
      if (!el || !body.contains(el)) return false;
      const Ctor = kind.startsWith("pointer")
        ? body.ownerDocument.defaultView.PointerEvent
        : body.ownerDocument.defaultView.MouseEvent;
      el.dispatchEvent(new Ctor(kind, {
        bubbles: true, cancelable: true, composed: true,
        clientX: x, clientY: y, button, buttons,
        // A synthesised press is one press. `detail` is the click count and `clickBits` reads it,
        // so 1 is what keeps a long press from arriving as a double-click (constraint 368).
        detail: 1,
        ...(kind.startsWith("pointer") ? { pointerId: 1, pointerType: "touch", isPrimary: true } :
        {}),
      }));
      return true;
    };

    body.addEventListener("touchstart", (e) => {
      /* A SECOND FINGER LANDING IS NOT THIS GESTURE'S BUSINESS. While a track is live the extra
       * contact is dropped on the floor and the track is left exactly as it was — the first finger
       * keeps scrolling. Only a press with no track in flight starts one. */
      if (track) return;
      const t = e.changedTouches[0];
      if (!t) return;
      trackId = t.identifier;
      track = new TouchTrack(t.clientX, t.clientY, e.timeStamp);
      /* The hold is A timer and NOT A POLL. `tick` is pure and needs calling, and the only thing
       * that happens while a finger is still is time passing — so there is nothing to poll. The
       * timeout only MARKS the track; the right press is dispatched on the lift, which is
       * `src/wm/touch.mjs`'s own decision and the reason there is no dismissal path here. */
      clearTimer();
      timer = setTimeout(() => {
        timer = 0;
        if (track) track.tick(track.t0 + track.longPressMs);
      }, track.longPressMs);
    }, { passive: true });

    /* Capture phase, and NOT passive. Capture is what puts this in front of the canvas's own
     * `pointermove`, which is the suppression this method's header describes; `preventDefault`
     * needs
     * the listener to be cancelable. */
    body.addEventListener("touchmove", (e) => {
      if (!track) return;
      // The tracked finger's own sample, or nothing. A move that carries only another finger is
      // another finger's move.
      const t = mine(e.changedTouches) || mine(e.touches);
      if (!t) return;
      const got = track.move(t.clientX, t.clientY, e.timeStamp);
      if (got.kind === T_SCROLL) {
        clearTimer();
        /* The delta goes through `#wheel`, which is the one place A scroll becomes A RECORD. A
         * REAL `WheelEvent` and not an object literal: `#wheel` reads `deltaMode` against the
         * event's OWN `DOM_DELTA_*` constants rather than against integers copied into that file,
         * and a literal would have to carry copies of them — which is the drift the comment there
         * refuses. `deltaMode: 0` is pixels, which is what a finger measures in. */
        const d = wheelDeltaFor(got.dx, got.dy, this.cell.h);
        this.stats.touchWheels = (this.stats.touchWheels | 0) + 1;
        this.#wheel(entry, new (body.ownerDocument.defaultView.WheelEvent)("wheel", {
          deltaX: d.deltaX, deltaY: d.deltaY, deltaMode: 0,
          clientX: t.clientX, clientY: t.clientY,
        }));
        return;
      }
      if (got.kind === T_PRESS_DRAG && got.promote) {
        clearTimer();
        /* The press the browser never sent, at the LANDING point. After this the canvas's own
         * listeners carry the gesture: `pointermove` posts the moves and `pointerup` posts the up
         * and ends the drag, exactly as they do for a mouse. */
        if (fire("mousedown", got.px, got.py, 0, 1)) {
          this.stats.touchPresses = (this.stats.touchPresses | 0) + 1;
        }
      }
    }, { capture: true, passive: false });

    /* The suppression itself, and it is a separate listener from the one above deliberately: the
     * decision is `touchmove`'s and the cancelling is `pointermove`'s, and a single listener could
     * not be both — a `touchmove` cannot stop a `pointermove` that the browser derives from a
     * DIFFERENT event. `stopPropagation` and not `preventDefault`: the event is the browser's to
     * deliver and ours to withhold from the canvas. */
    body.addEventListener("pointermove", (e) => {
      if (!track || e.pointerType !== "touch") return;
      if (track.kind === T_SCROLL) {
        this.stats.touchSuppressed = (this.stats.touchSuppressed | 0) + 1;
        e.stopPropagation();
      }
    }, true);

    const lift = (e) => {
      // ANOTHER FINGER LIFTING IS NOT THIS GESTURE ENDING. Without the identity test a thumb coming
      // off the glass ended the scroll the index finger was still making — the mirror of the
      // `touchstart` defect `trackId` records.
      if (!track || !mine(e.changedTouches)) return;
      clearTimer();
      const downAt = track.t0;
      const got = track.end(e.timeStamp);
      track = null;
      trackId = -1;
      /* The finger's own click COUNT, counted here because the engine's is not a fact everywhere.
       * `taps.count` is handed the PRESS's timestamp and not this lift's, which is the conventional
       * definition and the one a long contact cannot skew (`src/wm/touch.mjs`). Every other
       * decision breaks the run: a tap, a menu and a tap are 500 ms apart at their ends, and
       * without the reset the menu's own gesture would hand the next tap a count of 2 (390). */
      if (got.kind === T_TAP) {
        entry.tapClicks = taps.count(got.x, got.y, downAt);
        this.stats.touchTaps = (this.stats.touchTaps | 0) + 1;
        if (entry.tapClicks >= 2) this.stats.touchDoubles = (this.stats.touchDoubles | 0) + 1;
      } else {
        taps.reset();
        entry.tapClicks = 0;
      }
      if (!got.rightPress) return;
      /* A hold that never moved is A right press, which is the whole of the context menu on a
       * touchscreen. BOTH events, because the two readers are different: `src/wm/window.mjs`'s
       * caption handler tests `pointerdown` with `button === 2` and this file's `mousedown`
       * listener is what puts button 2 into a `WEV_POINTER`'s `c` for a process (constraint 279's
       * pair, from the other input). The UP goes with it, or a program is left with a button it
       * was never told was released. */
      const ok = fire("pointerdown", got.px, got.py, 2, 2)
        && fire("mousedown", got.px, got.py, 2, 2);
      fire("mouseup", got.px, got.py, 2, 0);
      fire("pointerup", got.px, got.py, 2, 0);
      if (ok) this.stats.touchMenus = (this.stats.touchMenus | 0) + 1;
    };
    body.addEventListener("touchend", lift, { passive: true });
    /* A cancelled touch is NOT A LIFT. The browser took the gesture away, so a right press from it
     * would be a menu for a hold the reader never finished — the same rule `pointercancel` already
     * follows one method up. */
    body.addEventListener("touchcancel", (e) => {
      if (!track || !mine(e.changedTouches)) return;
      clearTimer();
      track = null;
      trackId = -1;
    }, { passive: true });
  }

  /**
   * IS THE ON-SCREEN CONTROL PAD UP FOR THIS WINDOW?
   *
   * A question and not a field, so the shell has one place to ask and cannot read a half-built pad.
   */
  touchPadOn(id) {
    const entry = this.get(id);
    return Boolean(entry && entry.pad);
  }

  /**
   * MAY THIS WINDOW HAVE A PAD AT ALL? A coarse PRIMARY pointer and a client area with room.
   *
   * `isCoarsePrimary` and not `maxTouchPoints`, for the reason that function carries: a laptop with
   * a touchscreen has a trackpad and hover, and offering it eight squares over its client area
   * would be answering a question nobody asked. The room test is the pad's own (`padFits`), so the
   * shell cannot come to a different conclusion about what fits than the thing being laid out.
   */
  touchPadAvailable(id) {
    const entry = this.get(id);
    if (!entry || !entry.win) return false;
    if (!isCoarsePrimary(this.into.ownerDocument.defaultView)) return false;
    return padFits(entry.win.bodyEl.clientWidth, entry.win.bodyEl.clientHeight);
  }

  /**
   * TURN THE PAD ON OR OFF FOR ONE WINDOW. Answers whether it is up afterwards.
   *
   * PER WINDOW AND NOT PER HOST, because the pad costs the client area eight squares: a reader
   * playing Doom wants it and the same reader reading a PDF beside it does not. The shell offers it
   * on the WINDOW menu for that reason — `src/wm/taskbar.mjs`'s `openWindowMenu` — rather than as a
   * tray switch that would mean "every window at once".
   *
   * THE KEY EVENT IS DISPATCHED AND THE RECORD IS NOT BUILT HERE. `onKey` sends a real
   * `KeyboardEvent` at `entry.softKeys`, whose `keydown`/`keyup` listeners are the ones a PHYSICAL
   * key already arrives through, so `bytesForKey`, `keysymForKey`, the modifier word and
   * `WMOD_RELEASE` all come off the same lines of code. A second builder here would be a second
   * definition of what a key is — the rule `#wireTouch` follows for a press, for its reason
   * (constraint 367). The honesty cost is `isTrusted: false`, which that listener already counts as
   * `retired.synthetic`.
   *
   * AT THE HELPER AND NOT AT THE FOCUSED ELEMENT. `dispatchEvent` does not need focus, which is what
   * makes the pad work while the reader has never tapped the window: a canvas is not an editing host
   * and focusing it raises no keyboard, so there is no "focused element" to type into on a phone
   * (constraint 370).
   */
  setTouchPad(id, on) {
    const entry = this.get(id);
    if (!entry || !entry.win) return false;
    if (!on) {
      if (entry.pad) {
        // `destroy` releases every key the pad is holding BEFORE it removes itself, or a window
        // whose pad vanished mid-press is left holding a trigger for ever.
        entry.pad.destroy();
        entry.pad = null;
        this.stats.touchPadsOff = (this.stats.touchPadsOff | 0) + 1;
        this.#changed("touch-pad");
      }
      return false;
    }
    if (entry.pad) return true;
    const view = this.into.ownerDocument.defaultView;
    entry.pad = wirePad(entry.win.bodyEl, (key, down) => {
      const el = entry.softKeys;
      if (!el) return;
      el.dispatchEvent(new view.KeyboardEvent(down ? "keydown" : "keyup", {
        key, bubbles: true, cancelable: true, composed: true,
      }));
      this.stats.touchPadKeys = (this.stats.touchPadKeys | 0) + 1;
    }, view);
    entry.pad.layout(entry.win.bodyEl.clientWidth, entry.win.bodyEl.clientHeight);
    this.stats.touchPadsOn = (this.stats.touchPadsOn | 0) + 1;
    this.#changed("touch-pad");
    return true;
  }

  /** One key press into one window. `sym` is the keysym and is used only when there are no
   *  bytes — the two are disjoint at the source as well as in the record. */
  #keys(id, bytes, event, sym = 0, release = false) {
    const entry = this.get(id);
    if (!entry) return;
    /* A release is the same record with one bit set (389, `WMOD_RELEASE`). The page sends every
     * one it sees and the kernel drops those no window asked for, which is constraint 226's split:
     * the page decides nothing about who may hear what.
     *
     * A release is not counted as a key, and that is not bookkeeping. `stats.keys` and
     * `stats.keysyms` are what checks read to say how many presses a reader made, so counting a
     * release in them doubles every figure: m18 asserts a process saw two keysyms and the page's
     * own counter went to four, against a process that correctly saw two. The releases have their
     * own counter. */
    const mods = modifierBits(event) | (release ? WMOD_RELEASE : 0);
    if (release) {
      this.stats.keyReleases = (this.stats.keyReleases | 0) + 1;
    } else {
      this.stats.keys += 1;
    }
    /* A KEYSYM RECORD IS `a = 0` WITH THE SYM IN `c`, which is what `keysymOf` reads and what makes
     * `keyBytesOf` answer empty for it. Counted apart from the byte keys, because "the arrows
     * arrived" and "the keyboard works" are different claims and a check asserting the first should
     * not be satisfiable by the second. */
    if (!bytes && sym) {
      if (!release) this.stats.keysyms = (this.stats.keysyms | 0) + 1;
      this.post({ t: "win-in", win: id, evs: [{ type: WEV_KEY, mods, a: 0, b: 0, c: sym }] });
      return;
    }
    if (!bytes) return;
    // ONE RECORD PER KEY, with its UTF-8 bytes inline: a key that needed a second read to collect
    // its payload would be a second readiness edge for one press.
    this.post({ t: "win-in", win: id, evs: [{ type: WEV_KEY, mods, ...packKeyBytes(bytes) }] });
  }

  #focus(id, inward) {
    if (!this.frames.has(id)) return;
    /* THE TEXT WIDGET IS TOLD EVEN WHEN THE PROCESS IS NOT. A selection is drawn filled while the
     * keyboard is here and outlined while it is elsewhere, and this is the one place that is
     * known: on a coarse-pointer device the focus lives in the 1x1 helper and the `pre` never has
     * it (constraint 370), so the widget cannot read its own. Before the suppression below,
     * because a silent focus still moved the keyboard — what it suppresses is the EVENT to the
     * process, not the fact. */
    const held = this.get(id);
    if (held && held.term) held.term.setFocused(!!inward);
    /* A FOCUS THIS HOST CAUSED ITSELF IS NOT AN EVENT. `#surface` restores the keyboard to a
     * canvas it has just replaced, and a program must not be told its focus changed when it did
     * not — the one that would be told is mid-resize, and the record lands between two
     * `WEV_CLIENT`s and defeats their coalescing. Counted, so a run can see it happened. */
    if (this.get(id) && this.get(id).silentFocus) {
      this.stats.silentFocus = (this.stats.silentFocus | 0) + 1;
      return;
    }
    this.stats.focus += 1;
    this.post({ t: "win-in", win: id, evs: [{ type: WEV_FOCUS, a: inward }] });
  }

  #out(m) {
    const entry = this.get(m.win | 0);
    if (!entry) { this.stats.unknown += 1; return; }
    const bytes = m.bytes instanceof Uint8Array ? m.bytes : new Uint8Array(m.bytes || 0);
    this.stats.cells += bytes.length;
    // A SURFACED WINDOW HAS NO TEXT WIDGET, so there is nowhere for cells to go. The kernel
    // refuses `write` on one (see `src/kernel/files.mjs`), so arriving here means the two sides
    // disagree — counted rather than dropped, because silent loss is the one failure a user
    // cannot diagnose.
    if (!entry.term) { this.stats.unknown += 1; return; }
    entry.term.write(bytes);
  }

  /**
   * THE WINDOW CHANGES CONTENT MODE, once, and this is the only place it happens. A window is a
   * TEXT window until its process asks for a surface, and a surface window afterwards: the text
   * widget goes, a canvas takes its place, and `write(2)` on the fd is refused from then on.
   *
   * One content mode per window. */
  #surface(m) {
    const entry = this.get(m.win | 0);
    if (!entry) { this.stats.unknown += 1; return; }
    /* A RE-SURFACE MUST NOT STEAL FOCUS, AND MUST NOT DROP IT EITHER (A2d). Both facts are taken
     * before the destroy below, because removing the focused element moves focus to the body.
     *
     * A program re-asks for a surface on every resize, so an unconditional `focus()` would yank the
     * keyboard to this window on every animation frame of somebody else's drag — and focusing only
     * a FIRST surface is the mirror defect, because the resized window's own canvas held the
     * keyboard and its program would never receive a key again. `hadFocus` is what distinguishes
     * the two: the keyboard goes back where it was, and nowhere else. */
    const resurface = !!entry.surface;
    const hadFocus = resurface
      && entry.surface.el.ownerDocument.activeElement === entry.surface.el;
    /**
     * WHETHER THE RESTORE AT THE END OF THIS METHOD IS ANNOUNCED, AND IT IS A FIRST SURFACE THAT
     * MUST BE.
     *
     * A FIRST surface removes the focused `pre` below, which moves focus to the body and fires its
     * `blur` listener — so the program is told `WEV_FOCUS a: 0`. Restoring the keyboard silently
     * after that leaves it believing it is unfocused FOR THE REST OF ITS LIFE, because no second
     * event is ever due: the canvas already holds the focus, so no later press produces one.
     * Measured on `src/bin/editor.mjs`, whose selection drew as the idle outline on a window that
     * had the keyboard (`bench/text-select/editor.py`); it had no symptom before, because no
     * program read the event. The blur is real and the focus that follows it is real, so both are
     * announced and the program's last reading is the true one.
     *
     * A RE-SURFACE IS THE OPPOSITE CASE AND KEEPS ITS SILENCE, for the reason the restore's own
     * paragraph gives: a program re-asks on every resize, and two records per animation frame lap
     * a 256-record ring. There is no `pre` to blur by then either, so a re-surface has nothing to
     * balance — which is why one flag cannot serve both and this is a question rather than a
     * constant.
     */
    entry.silentFocus = resurface;
    if (entry.surface) {
      // A RESIZE, which the kernel has already accounted. The old canvas goes rather than being
      // resized in place: a canvas's `width` assignment clears it anyway, so keeping it would
      // only hide that the pixels are gone.
      entry.surface.destroy();
      entry.surface = null;
    }
    if (entry.term) {
      /* THE WIDGET'S KEY COUNTS ARE RETIRED, NOT LOST. `keyCounts()` skips an entry whose `term`
       * is null, so without this a window that printed a banner, took a keystroke and then
       * surfaced drops that keystroke out of both the live sum and the retired one — and the
       * trusted count is what every real-key clause in this suite asserts on. */
      this.retired.trusted += entry.term.trustedKeys;
      this.retired.synthetic += entry.term.synthKeys;
      entry.term.destroy();
      entry.term = null;
    }
    entry.surface = new Surface({
      into: entry.win.bodyEl, w: m.w, h: m.h, label: entry.win.titleText,
    });
    this.stats.surfaces += 1;
    this.stats.resurfaces += resurface ? 1 : 0;
    // `#wirePointer` attaches to the NEW element, so a re-surface leaks no listener and delivers
    // nothing twice: the old canvas and its listeners went together above.
    this.#wirePointer(entry);
    if (!resurface || hadFocus) {
      /* THE FOCUS IS RESTORED WITHOUT ANNOUNCING IT, and that is the whole of this branch's
       * subtlety. `.focus()` fires the canvas `focus` listener `#wirePointer` just installed,
       * which posts a `WEV_FOCUS` — so an announced focus makes a resize queue `WEV_CLIENT` then
       * `WEV_FOCUS` per frame, and `Window.pushClient`'s tail replacement finds a focus record at
       * the tail and appends instead of coalescing. Two records per frame against a 256-record
       * ring, with `push` dropping the NEWEST when it laps — which is the final client box. The
       * keyboard must still come back to a window whose canvas was replaced under it, so the focus
       * happens and the event does not — ON A RE-SURFACE. `silentFocus` is set at the top of this
       * method to exactly that condition, and a FIRST surface announces this focus because it has
       * just announced the blur that preceded it. */
      this.#focusKeyboard(entry, entry.surface.el);
    }
    entry.silentFocus = false;
  }

  #draw(m) {
    const entry = this.get(m.win | 0);
    if (!entry) { this.stats.unknown += 1; return; }
    if (!entry.surface) { this.stats.unknown += 1; return; }
    const bytes = m.ops instanceof Uint8Array ? m.ops : new Uint8Array(m.ops || 0);
    this.stats.batches += 1;
    /* THE BLIT PAYLOADS RIDE THE SAME MESSAGE, `Map<fd, Uint8Array>` or absent. Forwarded and
     * never inspected, which is this file's whole rule: the kernel resolved the fds and validated
     * the headers (`src/kernel/calls.mjs`), `src/wm/surface.mjs` is the one renderer, and the page
     * decides nothing. A message carrying no map replays as a batch with no images in it. */
    this.stats.ops += entry.surface.replay(bytes, m.blits instanceof Map ? m.blits : null);
  }

  /**
   * Pointer events, in SURFACE pixels, as window events on the window's own fd.
   *
   * A BUTTONLESS MOVE IS SENT, AND IT IS THE APPEND AND NOT THE HOVER THAT OVERFLOWS. Measured
   * over 500 driven moves into one window: appended into a program that is not draining, the
   * stream queues 501 records and drops 247 at `WIN_EVENT_CAP`'s 256; tail-replaced, the same
   * stream queues 2 and coalesces 499. A DRAINING program drops nothing either way
   * (constraint 223, `bench/m19-hover/probe.py`).
   *
   * THE COALESCING IS THE KERNEL'S AND NOT THIS FILE'S. `Window.pushPointer` replaces a tail
   * buttonless move the way `pushClient` replaces a tail client box; a page that merged samples
   * itself would be deciding what a program was told it received (constraint 226).
   */
  #wirePointer(entry) {
    /** Posts one `WEV_POINTER` and answers whether it went. The answer is read by the hover count:
     *  a sample whose point fell outside the backing store is not a hover the program was told
     *  about, and counting it would make the page's figure disagree with the kernel's. */
    /** `buttons` OVERRIDES `event.buttons` FOR THE ONE CASE THE EVENT CANNOT DESCRIBE: see the
     *  tap's own UP below. Omitted everywhere else, so every other record is byte-identical to the
     *  one it was before this parameter existed. */
    const send = (flags, event, buttons = null) => {
      if (!entry.surface) return false;
      const at = entry.surface.pointAt(event);
      if (!at) return false;
      const mods = flags | modifierBits(event);
      this.stats.pointers += 1;
      this.post({
        t: "win-in",
        win: entry.id,
        evs: [{ type: WEV_POINTER, mods, a: at.x, b: at.y,
          c: buttons === null ? (event.buttons | 0) : (buttons | 0) }],
      });
      return true;
    };
    const el = entry.surface.el;
    el.addEventListener("pointerdown", (e) => {
      /* A live pointer owns this surface until its up, and the `mousedown` handler below reads
       * this to tell a real press from a tap's compatibility press (378). Set here and nowhere
       * else: `pointerdown` is the only event that means a button has just gone down. */
      entry.pointerLive = true;
      // The capture is what makes a drag that leaves the canvas keep arriving, and it may THROW
      // for a pointerId no live pointer owns — Firefox does, Chrome does not (constraint 175). A
      // throw here would leave the surface dead to the mouse and silent.
      try {
        el.setPointerCapture(e.pointerId);
      } catch (error) {
        this.stats.unknown += 1;
      }
      // the keyboard MAY NOT be this element. On a touchscreen a canvas is not an editing host and
      // focusing it raises no keyboard, so `#focusKeyboard` is the one place that choice is made.
      this.#focusKeyboard(entry, el);
    });
    /* THE DOWN RECORD IS SENT FROM `mousedown`, BECAUSE THAT IS THE EVENT THAT CARRIES THE CLICK
     * COUNT (constraint 300). Measured in both engines over a driven double-click:
     * `pointerdown.detail` is `[0, 0]` across the two presses and `mousedown.detail` is `[1, 2]`
     * (`bench/m18-keys/clickcount.py`), so a record built from a pointer event carries no count at
     * all and no double-click reaches any program.
     *
     * `pointerdown` KEEPS the capture and the focus, and that split is what makes this safe:
     * `setPointerCapture` must be taken on the pointer event that owns the `pointerId`, and it is
     * what makes a drag that leaves the canvas keep arriving (constraint 279). `send` reads only
     * `clientX`/`clientY`/`buttons` and the modifier flags, all present on a MouseEvent, and
     * `pointerdown` fires BEFORE `mousedown`, so the DOWN-then-UP order a program sees is
     * unchanged and the capture is already held when this record goes out. */
    el.addEventListener("mousedown", (e) => {
      /* A RIGHT PRESS TRAVELS AS AN ORDINARY DOWN RECORD, and that is the whole of what a
       * program needs to ask for a menu: `c` carries `event.buttons`, so button 2 is already in the
       * record (`pointerAt(ev).buttons`, src/abi.mjs) and there is no second event type. A right
       * press delivers BOTH this and `contextmenu` (constraint 279), which is why the two handlers
       * do disjoint things — this one is the report and that one is the refusal. */
      if ((e.buttons | 0) & 2) this.stats.rightPresses += 1;
      /* `entry.tapClicks` is the FINGER's count and it is offered only to a tap's compatibility
       * press — `pointerLive` is the same discriminator the UP below uses, so a mouse reaches
       * `clickBits` with a floor of 0 and its record is byte-identical to the one it had before
       * this existed (constraint 390). It is cleared where it is consumed, in that branch. */
      send(WPTR_DOWN | clickBits(e, entry.pointerLive ? 0 : entry.tapClicks), e);
      /* AND A TAP's up MUST go out here, because by now the pointer is already gone.
       *
       * Measured event order for A TAP: `pointerdown`, `touchstart`, `pointerup`, `touchend`, and
       * only THEN the compatibility `mousedown`, `mouseup`, `click`. So the UP this file sends from
       * `pointerup` goes out BEFORE the DOWN above, a program receives UP-then-DOWN for one tap,
       * and no UP ever follows — `WinMgr.feed` is left holding `{down: true}` for ever, which is
       * the field `DataObjects.beginDrag` gates on, so constraint 244's "a drag needs a live press"
       * passes with nothing on the screen (constraint 378).
       *
       * `entry.pointerLive` is the discriminator and NOT `e.sourceCapabilities` OR A touch flag: a
       * compat `mousedown` is indistinguishable from a real one by its own fields in both engines,
       * but it is the only one that arrives when no pointer is down. A real mouse press has had
       * `pointerdown` immediately before it and has not had its `pointerup` yet.
       *
       * The click count is still the browser's, which is why the DOWN above is untouched: this
       * adds the missing half of the pair rather than moving where a press comes from. */
      if (!entry.pointerLive) {
        this.stats.tapPairs = (this.stats.tapPairs | 0) + 1;
        /* AND IT REPORTS THE BUTTON AS RELEASED, WHICH THE EVENT IT IS BUILT FROM DOES NOT.
         *
         * This UP is sent from the compatibility `mousedown` handler, and on THAT event
         * `buttons` is 1 — the press is what it describes. `send` copies `event.buttons` into the
         * record's `c`, so the last thing a program saw for a whole tap was an UP saying the
         * primary button is still HELD. The kernel was fine (`WinMgr.feed` reads the UP FLAG), and
         * so was every program that reads the flag; a program that reads `c` for a BUTTON STATE
         * latched on it. MEASURED, one tap on a surface: `UP c=0`, `LEAVE c=0`, `DOWN c=1`,
         * `UP c=1`. `src/bin/doom.mjs` sets `player.mouseFire` from exactly that bit and nothing
         * else ever clears it, so one tap on a phone made the gun fire for ever — which is how this
         * was found, by a reader, and not by the 378 clause that added the record.
         *
         * `~(1 << e.button)` AND NOT A HARDCODED ZERO. An UP reports the mask AFTER the named
         * button came up, so a release of the primary during a held right button must still say
         * the right button is down. A tap's compat `mousedown` names button 0 and carries mask 1,
         * which this turns into 0 — the only case it has to answer today, expressed as the rule
         * rather than as its one answer. (constraint 485) */
        send(WPTR_UP, e, (e.buttons | 0) & ~(1 << (e.button | 0)));
        // The floor is spent on the one press it was counted for. A tap that reaches no compat
        // press leaves it set, and the next tap overwrites it, so no count can outlive its gesture.
        entry.tapClicks = 0;
      }
      /* And the browser's own focus is refused when the keyboard is elsewhere. The canvas is
       * `tabIndex = 0`, so pressing it focuses it by default action — after `pointerdown` has
       * already moved focus to the on-screen keyboard's helper, which leaves the helper blurred and
       * the window untypeable. `src/wm/terminal.mjs` carries the same two lines for the `pre` and
       * the measurement that earned them.
       *
       * AFTER `send` and NOT before: the record is already out, so this cancels the DEFAULT and
       * never the report. And it is conditional, so a mouse-and-keyboard host's focus path is
       * untouched. */
      const soft = entry.softKeys;
      if (soft && isCoarsePrimary(this.into.ownerDocument.defaultView)) e.preventDefault();
    });
    el.addEventListener("pointermove", (e) => {
      const sent = send(WPTR_MOVE, e);
      /* A HOVER IS A MOVE WITH NO BUTTON HELD, and `c` carries `event.buttons` — so the record
       * itself says which it is and no flag is needed. That is the same test the kernel's tail
       * replacement makes, deliberately: two tests over one field cannot disagree. */
      if (!(e.buttons | 0)) {
        if (sent) this.stats.hovers += 1;
        // AND NO DRAG. `#dragMove` returns at once without a live session, but a drag cannot
        // outlive its button (constraint 244), so a buttonless sample is never one of its own.
        return;
      }
      // THE SAME CAPTURE CARRIES THE DRAG. `setPointerCapture` above is what makes a move
      // that left the canvas keep arriving, which is exactly what a drag across the desktop needs
      // — so there is no second capture and no page-wide listener.
      this.#dragMove(entry, e);
    });
    /* THE POINTER LEFT, AND IT IS THE ONE RECORD WITH NO POSITION. Without it the last hover a
     * window ever receives is the one nearest the edge, so a lit row stays lit for ever.
     *
     * IT CANNOT GO THROUGH `send`. `Surface.pointAt` answers null for a point outside the backing
     * store and a leave fires exactly there, so `send` would drop the one record that clears the
     * hover. `a`/`b` are 0 and a program MUST NOT hit-test them (`src/abi.mjs`'s `WPTR_LEAVE`).
     *
     * `mods` IS `WPTR_LEAVE` AND NOTHING ELSE — no modifier bits, unlike every other record here.
     * A leave carries no gesture, so there is nothing a Shift could modify, and the kernel's tail
     * replacement compares the WHOLE `mods` word: an exact value is what lets two leaves collapse
     * into one while keeping a leave from being swallowed by the hover after it.
     *
     * A CAPTURED POINTER FIRES NO LEAVE. Boundary events go to the capture target while a drag
     * holds it, which is why this does not interrupt one. */
    el.addEventListener("pointerleave", (e) => {
      if (!entry.surface) return;
      this.stats.pointers += 1;
      this.stats.leaves += 1;
      this.post({
        t: "win-in",
        win: entry.id,
        evs: [{ type: WEV_POINTER, mods: WPTR_LEAVE, a: 0, b: 0, c: e.buttons | 0 }],
      });
    });
    el.addEventListener("pointerup", (e) => {
      // THE UP GOES FIRST, so the kernel's record of the pointer is down=false before the drop is
      // reported: the next drag must need a new press (constraint 244).
      entry.pointerLive = false;
      send(WPTR_UP, e);
      this.#dragRelease(entry, e);
    });
    // A cancelled pointer is an UP as far as a program is concerned: a drag the browser took away
    // must not leave a program drawing for ever.
    el.addEventListener("pointercancel", (e) => {
      entry.pointerLive = false;
      send(WPTR_UP, e);
      // AND IT ENDS THE DRAG AS A RELEASE OVER NOTHING. A cancelled pointer is a gesture the
      // browser took away, so reporting it as a drop wherever the pointer happened to be would
      // deliver a payload the user never let go of.
      this.#dragRelease(entry, e, true);
    });
    /* `keyup` on the SURFACED window's own element, which is the route a game uses. The soft-key
     * textarea has its own pair; this is the one a desktop reader's keyboard reaches, and without
     * it a program that asked for releases would be told about them on a touchscreen only.
     *
     * No `preventDefault`: a key going up has no default action to suppress. */
    el.addEventListener("keyup", (e) => {
      const bytes = bytesForKey(e);
      const sym = bytes ? 0 : keysymForKey(e);
      if (!bytes && !sym) return;
      this.#keys(entry.id, bytes, e, sym, true);
    });
    el.addEventListener("keydown", (e) => {
      const bytes = bytesForKey(e);
      /* A KEY THAT IS NOT BYTES TRAVELS AS A KEYSYM, and must not be dropped here. `bytesForKey`
       * answers null for every arrow, Home, End, Page and function key, so a `return` on `!bytes`
       * alone makes all of them unreachable to a process — a list nothing can walk with the arrow
       * keys, with nothing downstream ever hearing the press.
       *
       * `preventDefault` IS CALLED FOR A KEYSYM TOO, and it has to be: an unprevented Page Down or
       * F5 is the BROWSER's, and a reader walking a file list with Page Down would scroll the host
       * document or reload the page out from under the desktop. */
      const sym = bytes ? 0 : keysymForKey(e);
      if (!bytes && !sym) return;
      e.preventDefault();
      /* COUNTED HERE, because the widget that counts them is gone. A synthesised `KeyboardEvent`
       * exercises this handler and nothing in front of it, and `isTrusted` is the only way to tell
       * the two apart. Without this a surfaced window could satisfy a "real keystroke" clause with
       * a key the page dispatched to itself. */
      if (e.isTrusted) this.retired.trusted += 1; else this.retired.synthetic += 1;
      this.#keys(entry.id, bytes, e, sym);
    });
    /* AND FOCUS, WHICH ONLY THIS FILE CAN EMIT FOR A SURFACE. The other focus/blur pair is on the
     * TERMINAL widget and `#surface` removes it, so without these a surfaced window never reports
     * another focus change and a program that dimmed a caret on blur never recovers. Focus is an
     * EVENT and not a query, because the process that wants it is asleep in `poll`. */
    el.addEventListener("focus", () => this.#focus(entry.id, 1));
    el.addEventListener("blur", () => this.#focus(entry.id, 0));
    /* THIS HANDLER DOES EXACTLY ONE THING — REFUSE THE BROWSER'S OWN MENU. Without it a
     * right-click inside a window raises a foreign menu over pixels a process drew, which is the
     * clearest breach of the surface available.
     *
     * IT SENDS NO REPORT. The `mousedown` above already sends a `WEV_POINTER` whose `c` is
     * `event.buttons`, so a right press is a DOWN record carrying button 2 and a program reads the
     * gesture off the record it already receives. The two arrive as separate events for one press
     * (constraint 279), so a report from here would be a second DOWN.
     *
     * `defaultPrevented` IS READ BACK OFF THE EVENT. `noMenuGuard` skips the `preventDefault` and
     * keeps the record, so the control reads as `false` rather than as a missing reading — an
     * absent record and a refusal that did not happen are not the same world. */
    el.addEventListener("contextmenu", (e) => {
      if (!hostControls.noMenuGuard) e.preventDefault();
      this.stats.contextmenus += 1;
      this.lastContextMenu = {
        win: entry.id,
        defaultPrevented: e.defaultPrevented === true,
        button: e.button | 0,
        trusted: e.isTrusted === true,
      };
    });
  }

  #destroy(m) {
    const ids = Array.isArray(m.ids) ? m.ids : [];
    // IN REVERSE, so a child's frame goes before its parent's: the other order leaves a dialog on
    // screen over a desktop whose window has gone, which is the picture constraint 179 forbids.
    for (const id of [...ids].reverse()) {
      const entry = this.get(id);
      if (!entry) continue;
      if (entry.term) {
        this.retired.trusted += entry.term.trustedKeys;
        this.retired.synthetic += entry.term.synthKeys;
        /* AND THE WIDGET'S OWN TEARDOWN, which `entry.win.destroy()` below cannot do: the frame
         * takes the `pre` with it, but the widget also holds a `selectionchange` listener on the
         * DOCUMENT, and that outlives any element. Ten opened and closed terminals left ten of
         * them, each retaining a widget and its unbounded transcript. */
        entry.term.destroy();
      }
      if (entry.surface) entry.surface.destroy();
      /* BEFORE THE FRAME GOES, because `destroy` releases every key the pad is holding and a
       * release needs a helper to dispatch at — `entry.win.destroy()` takes `bodyEl` and the helper
       * inside it. The records go nowhere, the process being on its way out, and that is fine: what
       * must not happen is the pad's `held` set surviving into a reused entry. `entry.win.destroy()`
       * would remove the element either way; this is about the ORDER, not the removal. */
      if (entry.pad) { entry.pad.destroy(); entry.pad = null; }
      entry.win.destroy();
      this.frames.delete(id);
      this.destroyed.push(id);
      this.stats.destroys += 1;
    }
    this.#changed("destroy");
  }

  #title(m) {
    const entry = this.get(m.win | 0);
    if (!entry) { this.stats.unknown += 1; return; }
    entry.win.setTitle(m.title || "");
    this.#changed("title");
  }

  /**
   * The cursor over the window's CLIENT AREA, as the kernel set it.
   *
   * ON `bodyEl` AND NOT ON THE CANVAS, and that is the whole of this method's subtlety: `#surface`
   * replaces the canvas on every resize to a new size, so a cursor written there would be lost by
   * the next resize with nothing reporting it. `cursor` is an inherited property and the body is
   * the client area, so the canvas gets it and the frame's own grips — which are outside the body
   * and set their own (`src/wm/window.mjs`) — do not.
   *
   * THE KEYWORD COMES FROM `WCUR_CSS`, indexed by the number (constraint 226): the page renders a
   * name out of the ABI's table and never one a process handed it, which is what keeps `url(...)`
   * — a fetch — out of a syscall argument. An index with no row is counted and dropped rather
   * than written: `style.cursor = undefined` is a silent no-op that leaves the previous cursor in
   * place, so the frame would show a cursor nothing asked for. The kernel range-checks too; this
   * is the renderer refusing to render what it cannot name.
   */
  #cursor(m) {
    const entry = this.get(m.win | 0);
    if (!entry) { this.stats.unknown += 1; return; }
    const cur = m.cursor | 0;
    const css = WCUR_CSS[cur];
    if (typeof css !== "string") { this.stats.unknown += 1; return; }
    entry.cursor = cur;
    entry.win.bodyEl.style.cursor = css;
    entry.win.el.dataset.cursor = String(cur);
    this.stats.cursors += 1;
  }

  #box(m) {
    const entry = this.get(m.win | 0);
    if (!entry) { this.stats.unknown += 1; return; }
    entry.win.box = { x: m.x | 0, y: m.y | 0, w: m.w | 0, h: m.h | 0 };
    entry.win.apply();
    this.#report(entry);
  }

  #health(m) {
    const entry = this.get(m.win | 0);
    if (!entry) { this.stats.unknown += 1; return; }
    entry.health.push({ level: m.level, staleMs: m.staleMs });
    // THE KERNEL DECIDES AND THE WINDOW DISPLAYS. The page does not compute the condition: that is
    // `src/kernel/wins.mjs`'s job, because it is the side that can see the queue.
    entry.win.setHealth(m.level);
  }

  /**
   * Tell the kernel the box, the CELL COUNT and the CLIENT CONTENT BOX the frame settled on. The
   * cell count is the page's to compute — it is the side with the font — and it is what a terminal
   * needs for TIOCSWINSZ.
   *
   * THE CLIENT BOX IS MEASURED AND NEVER MODELLED (A2, PRD §2). `(w - 2*WIN_INSET) by
   * (h - WIN_CAP_H - WIN_INSET)` is wrong twice over: `.aero-desktop .window-body` carries a
   * `border-top: 1px solid` and is not `box-sizing: border-box`, so the content box the canvas
   * fills is a pixel shorter than the model — and four of the five pages that render a surface do
   * not load that stylesheet at all, so on those hosts the constants describe no element.
   * Constraint 264's rule: a geometry derived from a measured rect survives a second engine, and
   * one derived from a constant does not.
   *
   * `clientWidth`/`clientHeight` and NOT the bounding rect, which is the border box and so carries
   * that 1 px. The `cols`/`rows` above keep reading the rect, unchanged: a cell count off by a
   * pixel of border is not a defect, and moving it would move M4's expectations for nothing.
   *
   * IN DEVICE PIXELS, which is the unit `win_surface` takes and the unit `SURFACE_MAX_PX` is sized
   * in, with the ratio sent beside them — a program holds CSS-px layout constants and the record
   * is its only route to the factor.
   */
  #report(entry) {
    // THE BOX THE CLAMP SETTLED ON, which is the whole contract. `staleGeom` reports the REQUESTED
    // one instead, so the kernel believes a geometry no frame ever had (see `setHostControls`).
    // It does not reach the client box below: that is a reading of a live element, and the control
    // is about the box the page claims to have placed.
    const placed = hostControls.staleGeom ? entry.win.box : entry.win.placed;
    const body = entry.win.bodyEl.getBoundingClientRect();
    /* AND THE PAD IS RE-LAID-OUT HERE, which is where every settled geometry already arrives. A pad
     * placed only at the moment it was switched on is a pad in the old corner after a maximize, and
     * the keys would sit over the picture reporting boxes they no longer occupy. `layout` MOVES the
     * elements it built rather than rebuilding them, so a key a finger is holding keeps its identity
     * and its release still arrives (`src/wm/touchpad.mjs`). */
    if (entry.pad) {
      entry.pad.layout(entry.win.bodyEl.clientWidth, entry.win.bodyEl.clientHeight);
    }
    // Read per report and not once per host: a window dragged to a second display changes it.
    const dpr = window.devicePixelRatio || 1;
    this.stats.geoms += 1;
    this.post({
      t: "win-geom",
      win: entry.id,
      x: placed.x, y: placed.y, w: placed.w, h: placed.h,
      cols: Math.max(1, Math.floor(body.width / this.cell.w)),
      rows: Math.max(1, Math.floor(body.height / this.cell.h)),
      clientW: Math.round(entry.win.bodyEl.clientWidth * dpr),
      clientH: Math.round(entry.win.bodyEl.clientHeight * dpr),
      dpr,
    });
  }

  /**
   * Report at most once per animation frame. The route a GESTURE takes, because no direct call to
   * `#report` sits inside a motion loop: the drag and the resize end in `apply()` and post nothing,
   * so without this the kernel holds the pre-drag rectangle for the whole gesture — and permanently
   * when `setPointerCapture` throws, since the release then never reaches the frame's own
   * `pointerup` (constraint 175, A2b).
   *
   * ONE POST PER FRAME IS THE CEILING AND NOT ONE PER SAMPLE. A `win-geom` per `pointermove` is
   * the traffic constraint 243 refuses for a drag, and each one raises a client event into a
   * 256-record queue; the kernel coalesces what does arrive into a single tail record.
   *
   * A FRAME DESTROYED BETWEEN THE SCHEDULE AND THE CALLBACK MUST NOT REPORT: the kernel has no
   * window left to record it against and counts the message as unknown, so the identity is
   * re-checked rather than assumed to have survived the frame.
   */
  #reportSoon(entry) {
    if (!entry || entry.geomRaf) return;
    this.stats.geomFrames += 1;
    entry.geomRaf = requestAnimationFrame(() => {
      entry.geomRaf = 0;
      if (this.frames.get(entry.id) !== entry) return;
      this.#report(entry);
    });
  }

  /** What is on every screen, for a check that wants to read a window's text back. */
  screens() {
    const out = {};
    for (const [id, entry] of this.frames) {
      out[id] = entry.term ? entry.term.screen() : null;
    }
    return out;
  }


  /**
   * THE KERNEL'S ORDER, APPLIED. `z-index` from the position in the list, so the DOM's own
   * insertion order stops mattering — and the page never decides what is on top, because only the
   * kernel knows what a modal is blocking.
   */
  #stack(m) {
    const ids = Array.isArray(m.ids) ? m.ids : [];
    this.order = [...ids];
    this.stats.stacks += 1;
    // WHICH WINDOWS ARE BLOCKED TRAVELS WITH THE ORDER, so the page never computes it: suppression
    // has to reach the frame's own chrome, which is drag and arrow-key moves, and those are
    // page-side from end to end (constraint 233).
    this.blockedSet = new Set((Array.isArray(m.blocked) ? m.blocked : []).map((id) => id | 0));
    this.#changed("stack");
    ids.forEach((id, at) => {
      const entry = this.get(id);
      if (!entry) return;
      /* From 1, so a frame the kernel does not know about (there should be none) is visibly
       * behind every frame it does.
       *
       * A SCREEN SAVER IS LIFTED OVER THE SHELL'S OWN CHROME, AND IT HAS TO BE DONE HERE. The role's
       * stylesheet rule cannot do it: this line writes an INLINE z-index, which outranks every
       * stylesheet rule, so `.is-screensaver { z-index: … }` was overridden on every stack post and
       * the saver painted at depth 3 under a taskbar at 2147482000 — found by `www/m38.html`, which
       * is the clause no node probe could have, and invisible to a reader only because the saver
       * covered the rest of the screen.
       *
       * THE KERNEL'S ORDER IS STILL APPLIED, which is what keeps constraint 226 intact: `at` is the
       * saver's own position in the list the kernel posted, and `WinMgr.#pinScreensaver` is what
       * puts it last. This adds a BASE to that position for one role and decides nothing about the
       * order itself — a saver the kernel had not pinned would still be lifted, and would still be
       * below any window the kernel had put above it. */
      this.#depth(entry, at);
    });
    this.#applyBlocked();
  }

  /**
   * One frame's place in the order, as a `z-index` and a `data-depth`.
   *
   * IT IS A METHOD AND NOT TWO LINES INSIDE `#stack` BECAUSE `#role` MUST CALL IT TOO, and the
   * message order is why: `WinMgr.setRole` raises the window and posts the whole stack BEFORE it
   * posts `win-role`, so when `#stack` runs the entry's role is still `WROLE_NORMAL` and the lift
   * below does not apply. Measured by `www/m38.html`, which read `z saver 4 vs taskbar 2147482000`
   * over a saver the kernel had correctly pinned to the top of its own stack — the order was right
   * and the paint was not. Re-applying it when the role arrives is a local fix that does not depend
   * on the two posts keeping any particular order.
   *
   * THE KERNEL'S ORDER IS STILL THE ORDER. `at` is the window's own position in the list the kernel
   * posted and this adds a BASE to it for one role, deciding nothing about the sequence itself
   * (constraint 226). A saver the kernel had not pinned would still be lifted over the chrome and
   * would still sit below any window the kernel had put above it.
   *
   * From 1, so a frame the kernel does not know about (there should be none) is visibly behind
   * every frame it does.
   */
  #depth(entry, at) {
    const lift = (entry.role | 0) === WROLE_SCREENSAVER ? SCREENSAVER_Z : 0;
    entry.win.el.style.zIndex = String(lift + at + 1);
    entry.win.el.dataset.depth = String(at);
  }

  /**
   * Write the kernel's blocked set onto the frames.
   *
   * CALLED FROM TWO PLACES because the facts arrive in two messages and in this order: `win_set`
   * re-evaluates the stack, so `win-stack` is posted BEFORE the `win-modal` that says what the
   * window became. Applying only on the order would read a stale mode and never offer the
   * system-modal escape hatch.
   */
  #applyBlocked() {
    const blocked = this.blockedSet || new Set();
    for (const [id, entry] of this.frames) {
      entry.win.setBlocked({
        blocked: blocked.has(id),
        systemModal: entry.mode === WMODE_BLOCKING && entry.scope === WMODAL_SYSTEM,
      });
    }
  }

  /**
   * The governor took glass from some windows, or gave it back.
   *
   * THE WHOLE SET AND NOT A DELTA, which is why this assigns rather than toggles: a page applying
   * a delta can come to disagree with the kernel about the current state and nothing would say so
   * — the same reason `win-stack` carries the whole order (constraint 226).
   */
  #blur(m) {
    this.flatSet = new Set((Array.isArray(m.flat) ? m.flat : []).map((id) => id | 0));
    this.lastBlur = {
      blurPx: m.blurPx | 0, budget: m.budget | 0, restore: m.restore | 0,
      why: String(m.why || ""), flat: [...this.flatSet],
    };
    this.stats.blurs += 1;
    this.stats.flat = this.flatSet.size;
    for (const [id, entry] of this.frames) {
      const on = this.flatSet.has(id);
      entry.win.el.classList.toggle("is-flat", on);
      entry.win.el.dataset.flat = on ? "1" : "0";
    }
  }

  /**
   * The kernel changed a window's SHOW STATE. The frame follows, and the box it settled on is
   * reported back.
   *
   * THE REPORT IS THE HALF THAT MATTERS BEYOND THE PIXELS: a maximize is an area-changing event,
   * and constraint 49's admission controller sees it exactly because the page says what geometry
   * it settled on — the same route a drag takes. A minimized frame is NOT reported, because its
   * client area is 0x0 while hidden and a cell grid of zero would be a lie about a terminal that
   * is still perfectly alive; the kernel already knows the state, and `blurCost` charges it
   * nothing.
   */
  #show(m) {
    const entry = this.get(m.win | 0);
    if (!entry) { this.stats.unknown += 1; return; }
    this.stats.shows += 1;
    entry.state = m.state | 0;
    entry.win.setState(m.state | 0, m.restore || null);
    if (entry.state !== WST_MIN) this.#report(entry);
    this.#changed("show");
  }

  /** The kernel changed a window's ROLE. A desktop window loses its frame and takes the work
   *  area; what goes INSIDE it is the shell's business, which is why this only renders the frame
   *  and then tells the watchers. */
  #role(m) {
    const entry = this.get(m.win | 0);
    if (!entry) { this.stats.unknown += 1; return; }
    this.stats.roles += 1;
    entry.role = m.role | 0;
    entry.win.setRole(m.role | 0);
    /* AND THE DEPTH IS RE-APPLIED, because the stack post that carried this window's position
     * arrived BEFORE this message and was applied against the role it had then. `#depth` carries
     * the measurement that earned this line. The position comes from the order the host is holding
     * — it is not recomputed — so this re-renders one fact and invents none. */
    const at = this.order.indexOf(entry.id);
    if (at >= 0) this.#depth(entry, at);
    /**
     * A ROLE DOES NOT DECIDE WHAT IS INSIDE A WINDOW. The PROCESS does: `files --desktop` asks for
     * a surface and draws its own grid (D43), and a live surface here is left alone — a role that
     * replaced one would leave the kernel charging `SURFACE_BUDGET_PX` and accepting `win_draw`
     * into a canvas that had gone, with nothing refused anywhere.
     *
     * THE TEXT WIDGET IS STILL RETIRED when a role arrives, because a window about to be the
     * desktop or a dock must not keep a second thing able to take the keyboard.
     * `src/bin/desktop.mjs` holds `WROLE_DOCK` and never surfaces — its frame is `display: none`,
     * so a kept widget would be a keyboard target a reader cannot see.
     */
    if (entry.role !== WROLE_NORMAL && entry.term && !entry.surface) {
      this.retired.trusted += entry.term.trustedKeys;
      this.retired.synthetic += entry.term.synthKeys;
      entry.term.destroy();
      entry.term = null;
    }
    this.#report(entry);
    this.#changed("role");
  }

  /** A window published its rows. STORED AND NOT DRAWN HERE: this file owns frames, and where a
   *  row appears — the start menu, a jump list, the tray, the start menu's places column — is the
   *  shell's reading of the flags on it.
   *
   *  NOTHING IS REDRAWN SYNCHRONOUSLY. Every rendering of these rows is a menu or a band that
   *  reads them when it opens, so `#changed` is the whole of what this owes. */
  #items(m) {
    const entry = this.get(m.win | 0);
    if (!entry) { this.stats.unknown += 1; return; }
    this.stats.itemLists += 1;
    /* `owner` Is carried and normalised to `null`, never left `undefined`. It is the row an action
     * belongs to (`WIT_OWNER` in `src/abi.mjs`) and `src/wm/taskbar.mjs` filters the start menu on
     * `row.owner === null` — so a row arriving without the field would read as owned by nothing in
     * one place and as not-unowned in another, and the strict test would drop EVERY row from the
     * menu. The kernel's decoder already answers a 0-based index or `null`; this only refuses to
     * lose it. */
    entry.items = (Array.isArray(m.items) ? m.items : []).map((row) => ({
      icon: row.icon | 0,
      flags: row.flags | 0,
      label: String(row.label || ""),
      owner: Number.isInteger(row.owner) ? row.owner : null,
    }));
    this.#changed("items");
  }

  /**
   * A PROCESS ASKED FOR A MENU AT A POINT, and the SHELL draws it.
   *
   * WHY IT IS NOT THE PROCESS'S TO DRAW: `.window-body` is `overflow: hidden` (`src/wm/aero.mjs`),
   * so a popup drawn into the surface is clipped to the client area and a menu raised near the
   * bottom of a frame loses its last rows. The shell's one popup element lives on the DESKTOP, so
   * it extends past the frame — which is the clause `menu-in-surface` breaks.
   *
   * `m.x`/`m.y` ARE IN THE WINDOW'S OWN UNIT — surface px for a surfaced window, cells for a text
   * one (constraint 248) — because they came from the `WEV_POINTER` that asked for the menu.
   * `#clientPointAt` is the one conversion back, and it is `#dropPointAt`'s declared inverse.
   *
   * A PAGE WITH NO SHELL REPORTS THE DISMISSAL instead of dropping the menu. The program is parked
   * in `poll` on the fd it called on, so a menu nothing can draw and nobody answers is a window
   * frozen with no error anywhere; a dismissal is the truthful outcome and `menusUnrendered` is how
   * a reader tells it from a reader who pressed Esc. M7-M13's pages have frames and no shell.
   */
  #menu(m) {
    const entry = this.get(m.win | 0);
    if (!entry) { this.stats.unknown += 1; return; }
    const rows = (Array.isArray(m.items) ? m.items : []).map((row) => ({
      icon: row.icon | 0, flags: row.flags | 0, label: String(row.label || ""),
    }));
    const at = this.#clientPointAt(entry, m.x | 0, m.y | 0);
    this.stats.menus += 1;
    this.stats.menuRows += rows.length;
    this.lastMenu = {
      win: entry.id,
      x: m.x | 0,
      y: m.y | 0,
      clientX: at.x,
      clientY: at.y,
      rows: rows.length,
      drawn: false,
    };
    if (!this.shell || typeof this.shell.openContextMenu !== "function") {
      this.stats.menusUnrendered += 1;
      this.activateItem(entry.id, -1, WITEM_CONTEXT);
      return;
    }
    this.lastMenu.drawn = true;
    this.shell.openContextMenu(entry, rows, at);
  }

  /**
   * A point in a window's OWN unit, back into client (viewport) CSS px.
   *
   * THE DECLARED INVERSE OF `#dropPointAt`, and declared because that is what makes a menu land
   * under the pointer that asked for it: the process was handed surface px or cells by a
   * `WEV_POINTER` and hands the same numbers back, so any disagreement between the two conversions
   * is a menu that opens somewhere the reader did not click. `Surface.clientAt` is itself
   * `pointAt`'s inverse, so a surfaced window's half is one call and not arithmetic here.
   *
   * THE CENTRE OF THE CELL, like `clientAt`'s centre of the surface pixel: a cell is `cell.w` wide
   * and its left edge is the boundary between two of them.
   *
   * THE ROLE MUST NOT BE USED TO PICK THE CELL PATH. A `WROLE_DESKTOP` window IS surfaced, so a
   * test on the role would send it down the cell branch and answer in a unit nobody handed it. The
   * only branch is `entry.surface`, which is the fact the unit depends on.
   */
  #clientPointAt(entry, x, y) {
    if (entry.surface) {
      const got = entry.surface.clientAt(x | 0, y | 0);
      if (got) return got;
    }
    const r = entry.win.bodyEl.getBoundingClientRect();
    return {
      x: Math.round(r.left + ((x | 0) + 0.5) * this.cell.w),
      y: Math.round(r.top + ((y | 0) + 0.5) * this.cell.h),
    };
  }

  /**
   * The shell says one of a window's rows was activated. Reported, never acted on.
   *
   * `where` is the `WITEM_*` bit saying which rendering it came from, because a row on the desktop
   * and the same row in a jump list are the same row and a program may care which was clicked.
   * The kernel validates the index against the list it holds — a page cannot name a row nothing
   * published.
   *
   * A NEGATIVE INDEX FROM A CONTEXT MENU IS A DISMISSAL and it goes out like any other
   * report, because the program is parked on the answer: a swallowed dismissal is a window that
   * never wakes (`src/kernel/wins.mjs` holds the other half of that argument). It is the ONE route
   * for both, so the `silentDismiss` control has one place to sit — Esc and a click away are two
   * gestures and must not be two code paths that can disagree.
   */
  activateItem(win, index, where) {
    const i = index | 0;
    const w = where | 0;
    const dismissal = i < 0 && (w & WITEM_CONTEXT) !== 0;
    if (dismissal && hostControls.silentDismiss) return;
    this.stats.itemAsks += 1;
    if (w & WITEM_CONTEXT) {
      if (dismissal) this.stats.menuDismisses += 1; else this.stats.menuChoices += 1;
      this.lastMenuReport = { win: win | 0, index: i, where: w };
    }
    this.post({ t: "win-item-ask", win: win | 0, index: i, where: w });
  }

  /** Ask the kernel for a show state. The one route a shell has, and the same shape as
   *  `win-raise`: the page says what the user did and the kernel decides. */
  askState(win, state) {
    this.post({ t: "win-show-ask", win: win | 0, state: state | 0 });
  }

  /** A raise the kernel refused, with the window that refused it. FLASHED AND NOT SWALLOWED: a
   *  click that does nothing reads as a broken window, and the modal is where the user has to go. */
  #blocked(m) {
    this.stats.blocked += 1;
    this.lastBlocked = { win: m.win | 0, by: m.by | 0 };
    const blocker = this.get(m.by | 0);
    if (!blocker) return;
    blocker.win.el.dataset.blocking = "1";
    // The class is removed on the next frame, so a check reading the DOM sees the state and a
    // person sees a flash. `requestAnimationFrame` and not a timer: one frame is the shortest
    // thing a person can see and the longest a check should have to wait.
    blocker.win.el.classList.add("is-blocking");
    requestAnimationFrame(() => {
      requestAnimationFrame(() => blocker.win.el.classList.remove("is-blocking"));
    });
  }

  /** A window's modality changed. Recorded on the frame so a check can read it out of the DOM,
   *  which is the only place a reader can see it. */
  #modal(m) {
    const entry = this.get(m.win | 0);
    if (!entry) { this.stats.unknown += 1; return; }
    entry.scope = m.scope | 0;
    entry.mode = m.mode | 0;
    entry.win.el.dataset.modalScope = String(m.scope | 0);
    entry.win.el.dataset.windowMode = String(m.mode | 0);
    this.#applyBlocked();
  }

  /*
   * THE DIVISION IS M9's, APPLIED TO A SECOND GESTURE. The page has the DOM, so it is the only
   * side that can hit-test a pointer against a frame; the kernel has the window table, so it is the
   * only side that knows a window is blocked, what the payload is, and who may receive it. So this
   * file reports WHERE and renders WHAT IT IS TOLD, and `src/kernel/dataobj.mjs` decides
   * (constraints 226, 243).
   */

  /** The frame under a point, TOP FIRST IN THE KERNEL'S OWN ORDER — not the DOM's, because the DOM
   *  order is only what `#stack` did with the order it was handed. The CLIENT AREA and not the
   *  frame: a title bar is not a drop area. */
  #frameAt(clientX, clientY) {
    for (let i = this.order.length - 1; i >= 0; i -= 1) {
      const entry = this.get(this.order[i]);
      if (!entry) continue;
      const r = entry.win.bodyEl.getBoundingClientRect();
      if (clientX >= r.left && clientX < r.right && clientY >= r.top && clientY < r.bottom) {
        return entry;
      }
    }
    return null;
  }

  /**
   * Where a drop landed INSIDE a window, in that window's own unit: SURFACE PIXELS for a surfaced
   * window and CHARACTER CELLS for a text one.
   *
   * ONE FUNCTION, because those are the two units this ABI already has — `WEV_POINTER` is surface
   * pixels and `WEV_RESIZE` is cells — and a third would be a coordinate system no program asked
   * for. A program's own inside is the only frame of reference it has (constraint 248).
   */
  #dropPointAt(entry, event) {
    if (entry.surface) return entry.surface.pointAt(event) || { x: 0, y: 0 };
    const r = entry.win.bodyEl.getBoundingClientRect();
    return {
      x: Math.floor((event.clientX - r.left) / this.cell.w),
      y: Math.floor((event.clientY - r.top) / this.cell.h),
    };
  }

  /**
   * THE WHEEL TURNED INSIDE A WINDOW: one `WEV_WHEEL` on that window's own fd.
   *
   * THE UNIT CONVERSION IS THE WHOLE OF THIS METHOD. A `wheel` event's `deltaX`/`deltaY` and its
   * `clientX`/`clientY` are CSS px; a `WEV_WHEEL` carries SURFACE px for a surfaced window and
   * CELLS for a text one, deltas and position alike (constraint 248). `#dropPointAt` is already the
   * one place that choice is made, so the position comes straight out of it and THE SCALE IS READ
   * BACK OUT OF IT TOO — differenced over `WHEEL_SCALE_SPAN_PX`. */
  #wheel(entry, event) {
    /* `deltaMode`'s values are read off the EVENT, which carries them as its own interface
     * constants, rather than copied into this file as two integers nothing here can check. An event
     * carrying neither is pixels, which is `deltaMode`'s own default. */
    const mode = event.deltaMode | 0;

    /**
     * A TEXT WINDOW'S SCROLLBACK IS SCROLLED HERE, BECAUSE NOTHING ELSE CAN DO IT.
     *
     * The listener that calls this method calls `preventDefault` first — rightly, or the host
     * document ALSO acts on the notch and a pre with `overflow: auto` scrolls itself, so one
     * gesture gets two responders. That cancel refuses the native scroll, and
     * `src/wm/terminal.mjs` installs no wheel listener, so without this branch the notch is
     * consumed and dropped: a scrollport that exists, is styled `overflow: auto`, and is
     * unreachable by any route.
     *
     * THIS RUNS BEFORE THE UNIT CONVERSION BELOW AND NOT AFTER IT, deliberately: that path returns
     * early when a window's scale probe is unmeasurable (`scaleX === 0 && scaleY === 0`), and a
     * terminal mid-resurface would then eat the gesture on the way past.
     *
     * THERE IS NO HORIZONTAL HALF, and that is the stylesheet's decision rather than an omission:
     * `.terminal` is `white-space: pre-wrap` (`src/wm/aero.mjs`), so a long line WRAPS and the
     * element has no horizontal overflow for a `deltaX` to consume. Switching it to `pre` is what
     * would earn a `scrollLeft` here, and it is a different change with a different gate.
     */
    if (!entry.surface && entry.term && entry.term.el) {
      const el = entry.term.el;
      const room = el.scrollHeight - el.clientHeight;
      if (room > 0) this.stats.termScrollable += 1;
      // The step is the unit the EVENT is in: a page is this viewport, a line is the one measured
      // glyph cell this host already owns, and a pixel is itself.
      const step = mode === event.DOM_DELTA_PAGE ? el.clientHeight
        : mode === event.DOM_DELTA_LINE ? this.cell.h : 1;
      const want = (event.deltaY || 0) * step;
      if (want !== 0) {
        const was = el.scrollTop;
        el.scrollTop = Math.max(0, Math.min(room, was + want));
        if (el.scrollTop !== was) this.stats.termScrolls += 1;
      }
    }
    const at = this.#dropPointAt(entry, event);
    let mods = modifierBits(event);
    let dx;
    let dy;
    if (mode === event.DOM_DELTA_PAGE) {
      /* A PAGE DELTA PASSES THROUGH UNSCALED, and `WWHEEL_PAGE` is what says so: the delta is in
       * pages, so multiplying it by a surface scale would turn a viewport-sized jump into a
       * different gesture (src/abi.mjs, WWHEEL_PAGE). */
      mods |= WWHEEL_PAGE;
      dx = Math.round(event.deltaX || 0);
      dy = Math.round(event.deltaY || 0);
    } else {
      /* A LINE DELTA BECOMES CSS PX THROUGH THE ONE LINE HEIGHT THIS HOST MEASURED — the terminal
       * cell, taken from a real rendered glyph (`measureCell`). There is no `WWHEEL_LINE`, so a
       * line left as a line would be a record whose unit nothing in the ABI names. */
      const line = mode === event.DOM_DELTA_LINE;
      const cssX = (event.deltaX || 0) * (line ? this.cell.w : 1);
      const cssY = (event.deltaY || 0) * (line ? this.cell.h : 1);
      const far = this.#dropPointAt(entry, {
        clientX: event.clientX + WHEEL_SCALE_SPAN_PX,
        clientY: event.clientY + WHEEL_SCALE_SPAN_PX,
      });
      const scaleX = (far.x - at.x) / WHEEL_SCALE_SPAN_PX;
      const scaleY = (far.y - at.y) / WHEEL_SCALE_SPAN_PX;
      // NO BOX, NO CONVERSION, AND IT SAYS SO. `Surface.pointAt` answers null for a canvas with no
      // measurable rect, which `#dropPointAt` renders as 0,0 for both probes — a window
      // mid-resurface.
      // Posting a record from it would be a delta of 0 aimed at 0,0, which is a lie about a gesture
      // the reader made. Counted, like `#wirePointer`'s own unmeasurable pointer.
      if (scaleX === 0 && scaleY === 0) { this.stats.unknown += 1; return; }
      // THE SCALE IS THE CONTROL'S SUBJECT, so it is the one thing dropped and nothing else is.
      const sx = hostControls.rawWheel ? 1 : scaleX;
      const sy = hostControls.rawWheel ? 1 : scaleY;
      dx = wheelUnits(cssX * sx);
      dy = wheelUnits(cssY * sy);
    }
    this.stats.wheels += 1;
    /** What the PAGE sent, with the browser's own delta beside it. A driver cannot assert a
     *  dispatched delta against a scrolled offset — a CDP wheel delta is in DEVICE px and the
     *  `wheel` event delivers `deltaY / devicePixelRatio` (constraint 297) — so this is the reading
     *  it asserts against instead.
     *
     *  `rawX`/`rawY` ARE IN `mode`'s UNIT and not in CSS px: pixels at `DOM_DELTA_PIXEL`, lines at
     *  `DOM_DELTA_LINE`, pages at `DOM_DELTA_PAGE`. The mode is published beside them because
     *  without it a reader cannot tell a 3-line scroll from a 3-pixel one. */
    this.lastWheel = { win: entry.id, mode, mods, dx, dy, x: at.x, y: at.y,
      rawX: event.deltaX || 0, rawY: event.deltaY || 0 };
    this.post({
      t: "win-in",
      win: entry.id,
      // `WWHEEL_COALESCED` IS NEVER SET HERE. It is the kernel's claim to make and `WinMgr.feed`
      // masks it out of anything this page posts; a page that could assert it would be a page that
      // could tell a program two notches were one.
      evs: [{ type: WEV_WHEEL, mods, a: dx, b: dy, c: packWheelPoint(at.x, at.y) }],
    });
  }

  /** The kernel accepted a `dataobj_offer(DOBJ_WHERE_DRAG)`: a gesture is live. The drag image's
   *  PIXELS are the page's, because a cursor is a picture and the kernel owns none; its WORDS are
   *  not, and that is `win_items`' division at a third moment (D39) — the kernel derives the name
   *  from the payload it owns and this file draws it and decides nothing. */
  #dragBegan(m) {
    this.drag = {
      win: m.win | 0, obj: m.obj | 0, offer: m.offer | 0,
      formats: (m.formats || []).map(Number), effects: m.effects | 0,
      /** THE WORDS, AS THE KERNEL DERIVED THEM, and `""` where it sent none. NOT a fallback: the
       *  name comes from the object's `DOBJ_PATHS` payload, which is kernel-owned and reached by fd
       *  (constraints 240, 241), so this file has no route to it and a name invented here would be
       *  the page deciding what a gesture carries (constraint 226). */
      name: typeof m.name === "string" ? m.name : "",
    };
    this.stats.drags += 1;
    if (!this.dragEl) {
      this.dragEl = document.createElement("div");
      this.dragEl.className = "drag-image";
      this.dragEl.dataset.dragImage = "1";
      // POSITION IS BEHAVIOUR AND LOOK IS THE PAGE'S: the geometry is set here because this file
      // is what follows the pointer, and `pointer-events:none` is load-bearing rather than
      // decorative — a drag image that swallowed the pointer would hit-test as the target.
      this.dragEl.style.position = "fixed";
      this.dragEl.style.pointerEvents = "none";
      this.dragEl.style.zIndex = "9999";
      document.body.append(this.dragEl);
    }
    this.dragEl.textContent = this.drag.name;
    this.dragEl.hidden = false;
  }

  /** The kernel says the target changed. A window the kernel REFUSED as a target — blocked, or
   *  gone — arrives here as 0, which is why this is rendered rather than computed. */
  #dragTarget(m) {
    this.dragTarget = m.win | 0;
    this.stats.dragTargets += 1;
    for (const [id, entry] of this.frames) {
      if (id === this.dragTarget) entry.win.el.dataset.dropTarget = "1";
      else delete entry.win.el.dataset.dropTarget;
    }
  }

  #dragEnded(m) {
    this.lastDrag = { effect: m.effect | 0, target: m.target | 0, why: String(m.why || "") };
    this.drag = null;
    this.dragTarget = 0;
    for (const entry of this.frames.values()) delete entry.win.el.dataset.dropTarget;
    if (this.dragEl) this.dragEl.hidden = true;
  }

  /*
   * WHY THE PAGE READS THE BYTES. `File.arrayBuffer()` is a promise, and constraint 318 measured
   * that a promise does not settle in a process that is parked or spinning — only in an awaited
   * turn. The page is not a process: it has an event loop, no `Atomics.wait` and nothing to park,
   * so it is the one side that can await the read at all. A kernel that took the `File` instead
   * would be holding a host object a process must never see (constraint 15) and awaiting it on the
   * thread every syscall is dispatched from.
   *
   * THERE IS NO DROP-TARGET HIGHLIGHT DURING A HOST DRAG, and that is a stated gap rather than an
   * omission. A highlight is a promise that a drop will be accepted, and only the kernel knows a
   * window is blocked — so the page deciding one for itself is exactly what constraint 226 forbids,
   * and the kernel has no session to decide one from until the drop arrives. Promising nothing is
   * the honest state; `MILESTONES.md` carries what closing it would cost.
   */

  /**
   * `dragover` MUST BE PREVENTED OR THE BROWSER NAVIGATES TO THE FILE.
   *
   * This is the defect that looks like a crash and is not: the default action for a dropped file is
   * to open it, so an un-prevented `dragover` replaces the whole document with the file's contents.
   * The desktop is gone, the kernel worker is gone with it, and nothing is thrown anywhere — there
   * is no error to find because the page did exactly what the platform told it to.
   *
   * BOTH EVENTS NEED IT. `dragenter` and `dragover` each have the navigate as their default, and
   * preventing only `dragover` leaves a drop refused in some engines. `dropEffect` is set because
   * without it the cursor says "no" over a page that will in fact take the file.
   */
  #wireHostFiles() {
    const allow = (e) => {
      this.stats.hostDragOvers += 1;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      // READ BACK OFF THE EVENT and not inferred: a check asserts what the browser concluded about
      // the default action, which is the only reading that can fail if this line is removed.
      if (e.defaultPrevented) this.stats.hostNavigationsRefused += 1;
    };
    this.into.addEventListener("dragenter", allow);
    this.into.addEventListener("dragover", allow);
    this.into.addEventListener("drop", (e) => {
      e.preventDefault();
      const files = e.dataTransfer ? [...(e.dataTransfer.files || [])] : [];
      this.dropHostFiles(files, e.clientX, e.clientY);
    });
  }

  /**
   * DELIVER TO A WINDOW THAT IS ALREADY RESOLVED, with no second hit test.
   *
   * `dropHostFiles` takes a POINT because a drop is aimed with a pointer. The file PICKER has no
   * pointer and already knows its target, and converting that back into a coordinate would send
   * `#frameAt` walking the stack top-first to whatever overlaps it — a maximized window covers the
   * whole work area, so the pick would land in its directory, or nowhere at all if its program
   * takes no drop.
   */
  async sendHostFilesTo(entry, files) {
    this.stats.hostDrops += 1;
    const list = [...(files || [])];
    if (list.length === 0) {
      this.stats.hostFilesEmpty += 1;
      this.lastHostFiles = { win: 0, names: [], bytes: 0, why: "the pick carried no files" };
      return 0;
    }
    if (!entry) {
      this.stats.hostDropsNoTarget += 1;
      this.lastHostFiles = { win: 0, names: list.map((f) => f.name), bytes: 0,
        why: "the picker's target window is gone" };
      return 0;
    }
    // The window's own origin, which is the one point inside it that cannot be over another.
    return this.#sendHostFiles(entry.id, 0, 0, list);
  }

  /**
   * Read `files` and offer them to whatever window is under the point. Returns a promise for the
   * count OFFERED — not the count landed, which is the receiving program's to report.
   *
   * THE TARGET IS RESOLVED BEFORE THE AWAIT AND THAT IS LOAD-BEARING. `#frameAt` reads live DOM
   * rectangles, so resolving it after reading the bytes would hit-test against a desktop the reader
   * may have rearranged in the meantime — a file landing in a window that was not under the pointer
   * when they let go. The point is taken once, here, for the same reason `files.mjs` takes its drop
   * target once.
   */
  async dropHostFiles(files, clientX, clientY) {
    this.stats.hostDrops += 1;
    const list = [...(files || [])];
    if (list.length === 0) {
      this.stats.hostFilesEmpty += 1;
      this.lastHostFiles = { win: 0, names: [], bytes: 0, why: "the drop carried no files" };
      return 0;
    }
    const over = this.#frameAt(clientX, clientY);
    if (!over) {
      /* NOTHING IS READ AND NOTHING IS SENT. A drop on the taskbar, or past the desktop's own edge,
       * is a gesture aimed at no window — and the kernel would refuse it anyway, so reading
       * megabytes first would be work done to be told what this already knows. */
      this.stats.hostDropsNoTarget += 1;
      this.lastHostFiles = { win: 0, names: list.map((f) => f.name), bytes: 0,
        why: "no window under the pointer" };
      return 0;
    }
    const at = this.#dropPointAt(over, { clientX, clientY });
    return this.#sendHostFiles(over.id, at.x, at.y, list);
  }

  /** Read every file's bytes and post one message. ONE MESSAGE FOR THE WHOLE GESTURE, because a
   *  selection is one drop: a message per file would arrive as several drops and a target keeps only
   *  the newest (`DataMgr.hostDrop`), so all but the last would be lost. */
  async #sendHostFiles(win, x, y, list) {
    const files = [];
    for (const f of list) {
      let bytes;
      try {
        bytes = new Uint8Array(await f.arrayBuffer());
      } catch (e) {
        /* A FILE THE HOST WOULD NOT GIVE US. It happens: a file moved or unmounted between the drop
         * and the read. Counted and named, never silent — the rest of the selection still goes. */
        this.stats.hostReadFailed += 1;
        this.lastHostFiles = { win, names: list.map((g) => g.name), bytes: 0,
          why: `reading ${f.name}: ${e && e.message ? e.message : e}` };
        continue;
      }
      this.stats.hostFilesRead += 1;
      // A ZERO-BYTE FILE IS A FILE AND IS SENT. `name` is what the reader sees afterwards, and a
      // file with no bytes still has one.
      files.push({ name: f.name, bytes });
    }
    if (files.length === 0) return 0;
    this.lastHostFiles = {
      win, x, y, names: files.map((f) => f.name),
      bytes: files.reduce((n, f) => n + f.bytes.length, 0),
    };
    this.post({ t: "host-files", win, x, y, files });
    return files.length;
  }

  /**
   * THE FILE PICKER, WHICH IS THE ROUTE FOR EVERYONE DRAG DOES NOT REACH.
   *
   * `<input type="file">` AND NOT `showOpenFilePicker`. The second is Chromium-only — measured in
   * `docs/research/gap-06.md`, undefined in both Firefox and Safari — so it could only ever be a
   * progressive enhancement over this, and a second route would be a second code path for the same
   * gesture. This one works in every engine and is what a keyboard reaches.
   *
   * IT AIMS AT THE DESKTOP'S FAR CORNER, and that is a heuristic stated rather than hidden. A
   * picker has no pointer, so there is no point to convert — and `files` resolves a drop through
   * `dropTargetAt`, which lands a drop on a FOLDER row *inside* that folder. The icon grid fills
   * from the first lane, so the far corner is empty paper unless the desktop is full; a picked file
   * then lands in the directory the window has open, which is what a reader asked for.
   */
  pickHostFiles(win = 0) {
    const target = win || this.desktopWin();
    if (!target) return false;
    this.stats.hostPicks += 1;
    if (!this.pickEl) {
      const el = document.createElement("input");
      el.type = "file";
      el.multiple = true;
      // OFF SCREEN AND NOT `display: none`: a hidden input cannot be clicked in some engines, and
      // `click()` on it is the only way to open a picker without a visible control.
      el.style.position = "fixed";
      el.style.left = "-9999px";
      el.setAttribute("aria-hidden", "true");
      el.addEventListener("change", () => {
        const list = [...(el.files || [])];
        // THE VALUE IS CLEARED so picking the same file twice fires `change` twice. Without it the
        // second pick is silent and reads as a broken control.
        el.value = "";
        if (list.length === 0) return;
        // THE RESOLVED ENTRY, NOT A POINT: see `sendHostFilesTo`.
        this.sendHostFilesTo(this.get(this.pickFor) || null, list);
      });
      document.body.append(el);
      this.pickEl = el;
    }
    this.pickFor = target;
    this.pickEl.click();
    return true;
  }

  /** The winid of the window that IS the desktop, or 0. The role is the fact — a desktop is
   *  whichever window the kernel gave `WROLE_DESKTOP`, and there is only ever one. */
  desktopWin() {
    for (const [id, entry] of this.frames) {
      if (entry.role === WROLE_DESKTOP) return id;
    }
    return 0;
  }

  /** The kernel's answer to a host-file gesture: what it staged, and every refusal by errno name. */
  #hostFilesResult(m) {
    this.stats.hostResults += 1;
    this.lastHostResult = {
      ok: m.ok === true, obj: m.obj | 0, win: m.win | 0, staged: m.staged | 0,
      names: m.names || [], refusals: m.refusals || [], why: String(m.why || ""),
      detail: String(m.detail || ""), errno: m.errno | 0,
    };
  }

  /** One pointer report per motion sample. The kernel answers nothing unless the target changed. */
  #dragMove(entry, event) {
    if (!this.drag || this.drag.win !== entry.id) return;
    if (this.dragEl) {
      this.dragEl.style.left = `${event.clientX + 12}px`;
      this.dragEl.style.top = `${event.clientY + 12}px`;
    }
    const over = this.#frameAt(event.clientX, event.clientY);
    const at = over ? this.#dropPointAt(over, event) : { x: 0, y: 0 };
    this.stats.dragAts += 1;
    this.post({ t: "drag-at", win: over ? over.id : 0, x: at.x, y: at.y });
  }

  /** The pointer was released. `cancelled` reports it over NOTHING, because a gesture the browser
   *  took away is not a drop the user made. */
  #dragRelease(entry, event, cancelled = false) {
    if (!this.drag || this.drag.win !== entry.id) return;
    const over = cancelled ? null : this.#frameAt(event.clientX, event.clientY);
    const at = over ? this.#dropPointAt(over, event) : { x: 0, y: 0 };
    this.stats.dragDrops += 1;
    this.post({ t: "drag-drop", win: over ? over.id : 0, x: at.x, y: at.y });
  }

  /** Every surface's own report, keyed by winid. What a check reads to ask how many ops the page
   *  actually replayed — as against how many the process sent, which is the kernel's count. */
  surfaces() {
    const out = {};
    for (const [id, entry] of this.frames) {
      if (entry.surface) out[id] = entry.surface.report();
    }
    return out;
  }

  /** The widget's own key counts, summed. A SYNTHESISED KeyboardEvent exercises the handler and
   *  nothing in front of it, so a check that asserts a real key press must assert on `trusted`. */
  keyCounts() {
    let trusted = this.retired.trusted;
    let synthetic = this.retired.synthetic;
    for (const entry of this.frames.values()) {
      if (!entry.term) continue;
      trusted += entry.term.trustedKeys;
      synthetic += entry.term.synthKeys;
    }
    return { trusted, synthetic };
  }

  report() {
    return {
      ...this.stats,
      keyCounts: this.keyCounts(),
      order: [...this.order],
      lastBlocked: this.lastBlocked,
      // The blocked set as the KERNEL sent it, and as the FRAMES now carry it. Two readings of one
      // fact on purpose: the second is what a drag actually consults, so a check that read only the
      // first would pass against a frame this file never marked.
      blocked: [...this.blockedSet],
      frameBlocked: [...this.frames].filter(([, e]) => e.win.blocked).map(([id]) => id),
      endOffered: [...this.frames].filter(([, e]) => !e.win.endBtn.hidden).map(([id]) => id),
      // What the DOM actually has, so a check can compare the kernel's order against the page's
      // rendering of it rather than trusting that this file applied it.
      zIndex: Object.fromEntries([...this.frames].map(
        ([id, e]) => [id, Number(e.win.el.style.zIndex || 0)])),
      cell: this.cell,
      // What the shell is working from: the reserved strip, the work area it leaves, and the
      // show state, role, program and row count of every live frame.
      reserved: this.reserved,
      workArea: this.workArea(),
      shell: Object.fromEntries([...this.frames].map(([id, e]) => [id, {
        state: e.state, role: e.role, prog: e.prog, items: e.items.length,
        hidden: e.win.el.hidden === true,
        frameState: Number(e.win.el.dataset.state || 0),
        armed: Number(e.win.el.dataset.armed || 0),
      }])),
      lastWatcherFault: this.lastWatcherFault || null,
      // The desktop-resize re-clamp: how many times it ran, and what the last one moved.
      relayouts: this.relayouts,
      skippedRelayouts: this.skippedRelayouts,
      lastRelayout: this.lastRelayout || null,
      // The CONTROLS in force, read back out of the module that owns them rather than from the
      // page's own query parsing: a control a check believed was on and was not is a green run
      // over an unmodified world.
      controls: { ...hostControls, ...geometryControlsInForce(), ...surfaceControlsInForce() },
      // The drag as the kernel announced it, the target as this file RENDERED it, and the
      // end it reported.
      drag: this.drag ? { ...this.drag } : null,
      dragTarget: this.dragTarget,
      /* A FILE FROM OUTSIDE THE OS: what this page OFFERED, and what the kernel ANSWERED. */
      hostFiles: this.lastHostFiles,
      hostResult: this.lastHostResult,
      desktopWin: this.desktopWin(),
      frameDropTarget: [...this.frames]
        .filter(([, e]) => e.win.el.dataset.dropTarget === "1").map(([id]) => id),
      lastDrag: this.lastDrag,
      clipboard: this.clipboard,
      // The kernel's flat set, and what the FRAMES now carry.
      flatSet: [...this.flatSet],
      frameFlat: [...this.frames].filter(([, e]) => e.win.el.dataset.flat === "1").map(([id]) => id),
      lastBlur: this.lastBlur,
      // The last wheel record this file sent, and the browser delta it came from: what a
      // driver asserts against, because a dispatched delta is not what the page received
      // (constraint 297).
      lastWheel: this.lastWheel,
      // The menu the kernel asked for in the WINDOW's unit and the client point it was drawn
      // at, the item report that answered it, and the right press that asked.
      lastMenu: this.lastMenu,
      lastMenuReport: this.lastMenuReport,
      lastContextMenu: this.lastContextMenu,
      dragImage: this.dragEl ? !this.dragEl.hidden : false,
      live: [...this.frames.keys()],
      created: this.created,
      destroyed: this.destroyed,
      fed: { ...this.fed },
    };
  }
}
