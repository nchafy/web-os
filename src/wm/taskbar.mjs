// THE SUPERBAR: the taskbar, its grouped buttons, their hover thumbnails and jump lists, the
// start menu, and the tray with its clock and Show desktop.
//
// THERE IS NO SYSCALL IN THIS FILE. It is handed a `WinHost` and talks to the kernel only through
// it: `askState` to minimize or restore, `win-raise` to bring a window up, `activateItem` to report
// that one of a window's published rows was clicked. Every one of those is an ASK — the kernel owns
// the stack, the show state and the meaning of a row (constraints 226, 271).
//
// The one thing this file decides for itself is WHICH BUTTON IS WHICH: windows are grouped by the
// program behind them, which the kernel reports in `win-create` (`prog`) because the page cannot
// learn it — a title is whatever a program says it is.

import {
  WST_NORMAL, WST_MIN, WST_MAX, WITEM_DESKTOP, WITEM_JUMP, WITEM_MENU, WITEM_SEPARATOR,
  WITEM_DISABLED, WITEM_CONTEXT, WITEM_TRAY, WROLE_NORMAL, WROLE_DESKTOP, WROLE_DOCK,
  WICON_PROGRAM, WICON_GENERIC,
  isTrayRow, isPinnedRow,
  // A THUMBNAIL IS A PICTURE OF A WINDOW, so it must draw in the families the window's own renderer
  // resolves. One definition, in the module the kernel and a process both import.
  UI_FAMILY, MONO_FAMILY,
} from "../abi.mjs";
import { iconMarkup, iconForProgram, progName } from "./icons.mjs";
import { modifierBits } from "./winhost.mjs";
import { TASKBAR_H, THUMB_W, THUMB_H, TASK_BTN_MIN_W } from "./aero.mjs";
import {
  SWITCH_NEXT, SWITCH_PREV, SELECT_SLOTS, slotChord, takeChord,
  CHORD_SWITCH, CHORD_SELECT,
} from "./chords.mjs";
import { wireLongPress, hasHover } from "./touch.mjs";

/** How long the pointer must rest on a button before its thumbnails appear. Windows 7 waits about
 *  this long; shorter and the previews flash past as the pointer crosses the bar. */
const HOVER_MS = 120;

/**
 * HOW LONG A THUMBNAIL PANEL SURVIVES THE POINTER LEAVING THE BUTTON.
 *
 * WITHOUT IT THE PANEL IS UNREACHABLE. It sits `TASKBAR_H + 6` px above the bar, so moving the
 * pointer up from the button to a thumbnail crosses a gap where it is over neither — and a
 * `pointerleave` that closed the panel at once would close it in that gap every time.
 *
 * Windows 7 gives the same flyout a grace period and so does this: the close is scheduled rather
 * than done, and entering either the button or the panel cancels it. 400 ms is long enough to
 * cross 6 px with a hand and short enough that a panel does not linger over the desktop.
 */
const HOVER_CLOSE_MS = 400;

/**
 * THE `no-group` NEGATIVE CONTROL: the bar draws one button per WINDOW instead of one per program.
 */
let shellControls = { noGroup: false, bandClips: false };

export function setShellControls(opts = {}) {
  shellControls = {
    noGroup: opts.noGroup === true,
    /* `band-clips`: the band keeps `overflow: hidden`. MEASURED, because the control's world is
     * narrower than it looks: `overflow: hidden` still permits a PROGRAMMATIC `scrollLeft` —
     * 237 px of 237 in Chrome 157 (`bench/m22-band/probe.py`) — so the chevrons go on working and
     * the clause that dies is the DRIVEN WHEEL. */
    bandClips: opts.bandClips === true,
  };
  return { ...shellControls };
}

export function shellControlsInForce() {
  return { ...shellControls };
}

/* What a thumbnail is drawn out of. A preview at `THUMB_W`x`THUMB_H` is a picture of a window and
 * not a readable page, so these are sized to make it RECOGNISABLE: a caption strip deep enough for
 * a title, and a body line height small enough that a terminal's text reads as the texture it is.
 * How MANY lines fit is derived from the space left, never written — see `#drawThumb`. */
const THUMB_CAP_H = 15;
const THUMB_TITLE_PX = 9;
const THUMB_TEXT_PX = 6;
const THUMB_LEAD = 7;
const THUMB_COLS = 62;

/** An element's box in client CSS px, as plain numbers. A `DOMRect` survives neither
 *  `JSON.stringify` nor a CDP `returnByValue`, so a report that handed one back would hand back
 *  `{}` — which reads as "measured, and empty". */
function rectOf(el) {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height, right: r.right, bottom: r.bottom };
}

/**
 * Whether a window belongs in the SHELL'S WINDOW LIST: a taskbar button, a hover preview, Show
 * Desktop, the switch chord. EWMH's `_NET_CLIENT_LIST` is the same idea — a desktop and a dock are
 * windows, and neither is one a reader switches to.
 *
 * IT TESTS FOR `WROLE_NORMAL` RATHER THAN LISTING WHAT TO EXCLUDE, which is the safe direction:
 * EWMH has fourteen window types and a new one must not appear in a reader's taskbar by default
 * (`docs/research/10-freedesktop-shell.md`).
 */
export const inWindowList = (entry) => Boolean(entry) && (entry.role | 0) === WROLE_NORMAL;

export class Taskbar {
  /**
   * `spec.into` is the desktop element and `spec.host` the `WinHost` whose frames this shell
   * renders — and nothing else.
   *
   * THERE IS NO LAUNCH CALLBACK. A start-menu row posts `win-item-ask` and the PUBLISHING PROCESS
   * spawns, which is the whole point of `win_items` — so a second route would be a way for the
   * page to start programs on its own.
   */
  constructor(spec) {
    this.into = spec.into;
    this.host = spec.host;
    /** The popup that is open, as `{kind, win}` or null. ONE AT A TIME, because every one of them
     *  is a menu and two open menus is a state a user cannot get out of by clicking elsewhere. */
    this.open = null;
    this.hoverTimer = 0;
    /** A SCHEDULED close, so the button and its panel are one hover target. HOVER_CLOSE_MS. */
    this.closeTimer = 0;
    this.peeking = false;
    this.stats = {
      syncs: 0, buttonClicks: 0, raises: 0, minimizes: 0, restores: 0,
      jumpOpens: 0, jumpClicks: 0, menuOpens: 0, windowMenus: 0, launches: 0, thumbOpens: 0,
      peeks: 0, showDesktops: 0, closes: 0,
      // Context menus a PROCESS raised, rows clicked in them, and menus closed without a
      // choice. `contextDismissals` counts the GESTURE and `WinHost`'s `menuDismisses` counts the
      // REPORT.
      contextOpens: 0, contextClicks: 0, contextDismissals: 0,
      /* A Published row'S Own actions — the `WIT_OWNER` menu. Counted apart from `contextOpens`,
       * which is `win_menu`'s: that one is a menu a PROCESS raised and answers an index into the
       * menu's own rows, this one is drawn by the shell from rows already published and answers an
       * index into `items`. A clause about either must not read the other's count. */
      rowActionOpens: 0, rowActionClicks: 0, rowActionEmpty: 0, touchRowActions: 0,
      // The chord actions, the pinned launches, a click on a tray icon, and a chevron press.
      switches: 0, selects: 0, pinLaunches: 0, trayClicks: 0, bandScrolls: 0,
      /* CHORDS THIS SHELL TOOK, SPLIT BY `isTrusted`, and the split is a harness-honesty
       * requirement rather than a statistic. */
      trustedChords: 0, syntheticChords: 0,
      /* Jump lists A finger opened. A separate count from `jumpOpens`, which this gesture also
       * bumps: the press is synthesised, so `jumpOpens` alone cannot tell a hand from a mouse and
       * a clause about a MOUSE must read `jumpOpens` MINUS this (constraint 367's rule, applied to
       * the shell's own chrome). */
      touchJumpOpens: 0,
    };
    /** What the band is showing, left to right, as `{kind, group, pin, btn}` — the index a
     *  chord's slot number selects. REBUILT BY `sync`, and 1-based at the ABI boundary: `Alt+1` is
     *  `slots[0]`. */
    this.slots = [];
    this.#build();
    /* THE STRIP IS RESERVED BEFORE THE FIRST SYNC, so the work area is right from the first frame:
     * a maximized window laid out before this call is a window covering the taskbar. `reserve`
     * re-clamps every existing frame, which is what `WinHost.relayout` exists for. */
    this.host.reserve(TASKBAR_H);
    /** The watcher, KEPT so `dispose` can take it off again. */
    this.watcher = this.host.watch(() => this.sync());
    this.host.useShell(this);
    this.sync();
    this.#startClock();
  }

  #build() {
    const bar = document.createElement("div");
    bar.className = "taskbar aero-strip";
    bar.dataset.taskbar = "1";
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "Taskbar");
    for (const cls of ["aero-sheen", "aero-light"]) {
      const layer = document.createElement("div");
      layer.className = cls;
      layer.style.position = "absolute";
      layer.setAttribute("aria-hidden", "true");
      bar.append(layer);
    }

    this.startBtn = document.createElement("button");
    this.startBtn.type = "button";
    this.startBtn.className = "taskbar-start";
    this.startBtn.dataset.start = "1";
    this.startBtn.setAttribute("aria-label", "Start");
    this.startBtn.innerHTML = iconMarkup(WICON_PROGRAM, 22);
    this.startBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggleStart();
    });

    this.band = document.createElement("div");
    this.band.className = "taskbar-band";
    this.band.dataset.band = "1";

    /**
     * THE BAND IS A SCROLLER WITH TWO CHEVRONS BESIDE IT. Past the `TASK_BTN_MIN_W` shrink floor
     * the buttons stop narrowing, so the band overflows — and clipping that overflow is how a
     * running program becomes unreachable with nothing reported: the button is in the DOM, has a
     * non-zero rect, and cannot be clicked.
     *
     * DO NOT "FIX" THE VERTICAL WHEEL by scrolling the band from a `wheel` listener. That would be
     * a programmatic scroll, which `overflow: hidden` does NOT stop — so it would also take away
     * `band-clips`'s only world and leave the reachability clause passing over a clipped band.
     */
    const bandWrap = document.createElement("div");
    bandWrap.className = "taskbar-bandwrap";
    bandWrap.dataset.bandwrap = "1";
    this.chevrons = [-1, 1].map((dir) => {
      const chev = document.createElement("button");
      chev.type = "button";
      chev.className = `band-chev ${dir < 0 ? "is-prev" : "is-next"}`;
      chev.dataset.bandChev = dir < 0 ? "prev" : "next";
      chev.setAttribute("aria-label", dir < 0 ? "Earlier buttons" : "Later buttons");
      chev.textContent = dir < 0 ? "‹" : "›";
      chev.hidden = true;
      chev.addEventListener("click", (e) => {
        e.stopPropagation();
        this.scrollBand(dir);
      });
      return chev;
    });
    bandWrap.append(this.chevrons[0], this.band, this.chevrons[1]);
    // THE DISABLED STATE FOLLOWS THE SCROLL ITSELF and not only a click, because a trackpad moves
    // the band without going through `scrollBand`.
    this.band.addEventListener("scroll", () => this.#syncChevrons());
    /* AND A VIEWPORT RESIZE IS AN OVERFLOW-CHANGING EVENT. `sync()` runs on a window-table change,
     * so without this listener narrowing the browser overflows the band with NO chevron shown
     * until the next window opens or the reader scrolls by some other means. Measured at a 234 px
     * viewport: the band read `over: 6` with both chevrons still hidden, and they appeared only
     * once a driven wheel fired the listener above. */
    this.onViewportResize = () => this.#syncChevrons();
    const view = this.into.ownerDocument.defaultView;
    if (view) view.addEventListener("resize", this.onViewportResize);

    const tray = document.createElement("div");
    tray.className = "tray";
    tray.dataset.tray = "1";
    /** The notification area. Rows a PROCESS published with `WITEM_TRAY` and nothing else —
     *  so an icon is withdrawn by its process dying, which is what `sync` rebuilding from
     *  `host.frames` means (constraint 14: teardown takes a dead process's windows, and its items
     *  go with them). */
    this.trayIcons = document.createElement("div");
    this.trayIcons.className = "tray-icons";
    this.trayIcons.dataset.trayIcons = "0";
    this.clockEl = document.createElement("div");
    this.clockEl.className = "clock";
    this.clockEl.dataset.clock = "1";
    this.clockEl.setAttribute("role", "status");
    this.showBtn = document.createElement("button");
    this.showBtn.type = "button";
    this.showBtn.className = "show-desktop";
    this.showBtn.dataset.showDesktop = "1";
    this.showBtn.setAttribute("aria-label", "Show desktop");
    /* HOVER PEEKS AND CLICK MINIMIZES, which is Windows 7's own pair and is why both are wired to
     * this one button: peek is a look and the click is the action. */
    /* THE POINTER HALF IS WIRED ONLY WHERE A POINTER CAN HOVER. On a touchscreen `pointerenter`
     * arrives when a FINGER LANDS, so peek would fire on the way to the click — and WebKit withholds
     * a first tap that mutates the DOM, treating it as the hover, so a reader had to tap twice to
     * minimize anything (`hasHover` in src/wm/touch.mjs). The KEYBOARD half below stays wired on
     * every device: focus is not hover, and a reader who tabbed here has asked to look. */
    if (hasHover(this.showBtn.ownerDocument.defaultView)) {
      this.showBtn.addEventListener("pointerenter", () => this.peek(true));
      this.showBtn.addEventListener("pointerleave", () => this.peek(false));
    }
    this.showBtn.addEventListener("focus", () => this.peek(true));
    this.showBtn.addEventListener("blur", () => this.peek(false));
    this.showBtn.addEventListener("click", () => this.showDesktop());
    tray.append(this.trayIcons, this.clockEl, this.showBtn);

    bar.append(this.startBtn, bandWrap, tray);
    this.el = bar;
    this.into.append(bar);

    /** The one popup element, reused by the jump list, the window list and the start menu: they
     *  are one panel in Windows 7 too, and one element means one thing to close. */
    this.popup = document.createElement("div");
    this.popup.className = "shell-popup";
    this.popup.dataset.popup = "0";
    this.popup.hidden = true;
    this.into.append(this.popup);

    /* THE PANEL IS PART OF ITS OWN HOVER TARGET. Without these two the grace period above would
     * only delay the problem: the panel would close 400 ms after the pointer reached it. */
    this.popup.addEventListener("pointerenter", () => this.#holdHover());
    this.popup.addEventListener("pointerleave", () => this.#hoverOut());

    /* A CLICK ANYWHERE ELSE CLOSES THE MENU, and Escape does too. On the DESKTOP and not the
     * document: this shell may be one of several on a page, and a listener on the document would
     * close another desktop's menu. */
    this.into.addEventListener("pointerdown", (e) => {
      if (this.popup.hidden) return;
      if (this.popup.contains(e.target)) return;
      if (this.el.contains(e.target)) return;
      this.closePopup();
    }, true);
    this.into.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !this.popup.hidden) {
        e.preventDefault();
        this.closePopup();
      }
    });
    /* A14's CHORDS, ON THE CAPTURE PHASE, AND THE PHASE IS THE WHOLE POINT.
     *
     * A switcher belongs to the SHELL, not to whichever window has the keyboard. The listener above
     * bubbles, and `src/wm/terminal.mjs` listens on its own `pre` — which is deeper in the tree, so
     * it runs FIRST and turns the keystroke into bytes for the focused program. Measured before this
     * existed: `--only m22`'s switch proof read `prevented: True` with `switches: 0`, `where:
     * 'terminal'` and `screenGrew: 1` — the chord was cancelled and the terminal had already eaten
     * it. Capture runs ancestor-first, so the shell sees the chord before any window can.
     *
     * `stopPropagation` GOES WITH IT. `takeChord` calls `preventDefault`, which stops the BROWSER
     * and not the page: without stopping propagation the terminal's own listener still fires and
     * Alt+` arrives in the reader's shell as a backtick.
     *
     * A CHORD THE TABLE DOES NOT HOLD IS NOT TOUCHED. `takeChord` returns null and this returns,
     * so every other key reaches the window that has focus exactly as before. */
    this.into.addEventListener("keydown", (e) => {
      const chord = takeChord(e, modifierBits(e));
      if (!chord) return;
      e.stopPropagation();
      // COUNTED BEFORE IT ACTS, so a chord that throws downstream is still counted as arriving.
      if (e.isTrusted) this.stats.trustedChords += 1;
      else this.stats.syntheticChords += 1;
      if (chord.action === CHORD_SWITCH) this.switchWindow(chord.arg);
      else if (chord.action === CHORD_SELECT) this.selectSlot(chord.arg);
    }, true);
  }

  /** The tray clock, on a one-second interval. */
  #startClock() {
    const tick = () => {
      const now = new Date();
      this.clockEl.textContent = "";
      const time = document.createElement("div");
      time.className = "clock-time";
      time.textContent = now.toLocaleTimeString(undefined,
        { hour: "2-digit", minute: "2-digit" });
      const date = document.createElement("div");
      date.className = "clock-date";
      date.textContent = now.toLocaleDateString(undefined,
        { day: "2-digit", month: "2-digit", year: "numeric" });
      this.clockEl.append(time, date);
      this.clockEl.dataset.epoch = String(now.getTime());
    };
    tick();
    this.clockTimer = setInterval(tick, 1000);
  }

  /**
   * The window groups this bar is showing: one row per program, each holding its windows in winid
   * order.
   *
   * THE DESKTOP IS NOT IN IT. A desktop window has no button — it is the surface the buttons sit
   * over — and `WROLE_DESKTOP` is how this file knows that without a convention about titles.
   */
  groups() {
    const by = new Map();
    for (const [id, entry] of this.host.frames) {
      if (!inWindowList(entry)) continue;
      // THE KEY IS THE PROGRAM, which is what makes this a Superbar. The control keys by WINDOW
      // instead, which is the pre-Windows-7 bar: one button each, and no window list.
      const key = shellControls.noGroup
        ? `${progName(entry.prog) || "window"} ${id}`
        : (progName(entry.prog) || `pid ${entry.pid}`);
      if (!by.has(key)) by.set(key, { key, prog: entry.prog, wins: [] });
      by.get(key).wins.push({ id, entry });
    }
    for (const group of by.values()) group.wins.sort((a, b) => a.id - b.id);
    return [...by.values()];
  }

  /** The window the kernel has on top, or 0. The order is the KERNEL's — `host.order` is what it
   *  last sent — because a button's "active" cue must agree with what is actually in front. */
  topmost() {
    for (let i = this.host.order.length - 1; i >= 0; i -= 1) {
      const entry = this.host.get(this.host.order[i]);
      if (!inWindowList(entry)) continue;
      if (entry.state === WST_MIN) continue;
      return entry.id;
    }
    return 0;
  }

  /** The rendered button standing for a group, found by WALKING the band rather than by querying
   *  with a string a program chose. */
  #buttonFor(group) {
    for (const btn of this.band.querySelectorAll("[data-task-btn]")) {
      if (btn.dataset.taskBtn === group.key) return btn;
    }
    return null;
  }

  /**
   * THE PINNED ROWS, from the DESKTOP window's published items.
   *
   * A PINNED ROW'S LABEL IS THE PROGRAM'S NAME, as `progName` reports it, because that is this
   * bar's group key — it is how a pinned button and the window that program later opens become ONE
   * button rather than two.
   */
  pinnedRows() {
    const desk = this.dockEntry();
    if (!desk) return [];
    return (desk.items || [])
      .map((row, index) => ({ ...row, index, win: desk.id }))
      .filter((row) => isPinnedRow(row.flags));
  }

  /**
   * THE TRAY'S ROWS: every window's items that are `WITEM_TRAY` status icons, from EVERY
   * process and not just the desktop's.
   */
  trayRows() {
    const out = [];
    for (const [id, entry] of this.host.frames) {
      (entry.items || []).forEach((row, index) => {
        if (isTrayRow(row.flags)) out.push({ ...row, index, win: id, pid: entry.pid });
      });
    }
    return out;
  }

  /** Rebuild the band. Called on every window-table change, which is what `WinHost.watch` is. */
  sync() {
    this.stats.syncs += 1;
    const top = this.topmost();
    this.band.textContent = "";
    this.slots = [];
    /* PINNED FIRST AND IN THE PUBLISHED ORDER, which is what makes a slot number worth binding a
     * chord to: a position that moved every time a window opened would make `Alt+3` a different
     * program each minute. A pinned program that is RUNNING is its own button and not a second one
     * beside it — Windows 7's own merge, and the reason a pinned row's label is the group key. */
    const groups = this.groups();
    const byKey = new Map(groups.map((g) => [g.key, g]));
    const merged = new Set();
    const plan = [];
    for (const pin of this.pinnedRows()) {
      const group = byKey.get(pin.label);
      if (group) {
        merged.add(group.key);
        plan.push({ kind: "group", group, pin });
      } else {
        plan.push({ kind: "pin", pin });
      }
    }
    for (const group of groups) {
      if (!merged.has(group.key)) plan.push({ kind: "group", group });
    }
    for (const slot of plan) {
      const no = this.slots.length + 1;
      const btn = slot.kind === "group"
        ? this.#groupButton(slot.group, top)
        : this.#pinButton(slot.pin);
      /* THE ACCELERATOR IS ON THE BUTTON ITSELF, as `aria-keyshortcuts` and as the tooltip, and it
       * is `slotChord`'s label and never a string built here. Past `SELECT_SLOTS` there is no
       * chord, so there is no label — a button advertising `Alt+10` would be the live-looking
       * button defect in its purest form. */
      const chord = slotChord(no);
      btn.dataset.slot = String(no);
      if (chord) {
        btn.setAttribute("aria-keyshortcuts", chord.label);
        btn.title = `${btn.dataset.taskBtn || slot.pin.label} (${chord.label})`;
      }
      this.band.append(btn);
      this.slots.push({ ...slot, btn });
    }
    this.#syncTray();
    this.#syncChevrons();
    // A POPUP OUTLIVES A REBUILD ONLY IF ITS WINDOW DOES. A jump list for a window that has just
    // closed is a menu of commands nothing can carry out.
    if (this.open && this.open.win && !this.host.get(this.open.win)) this.closePopup();
    return this.band.children.length;
  }

  /** A pinned program with no window: an icon, a label, and one route to start it — the
   *  `WITEM_MENU` activation that the start menu already uses, so the shell gains no second way to
   *  run a program. */
  #pinButton(pin) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "task-btn is-pinned";
    btn.dataset.pinBtn = pin.label;
    btn.dataset.pinIndex = String(pin.index);
    btn.dataset.state = "pinned";
    btn.innerHTML = iconMarkup(pin.icon, 20);
    const label = document.createElement("span");
    label.className = "task-label";
    label.textContent = pin.label;
    btn.append(label);
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.launchPin(pin);
    });
    btn.addEventListener("contextmenu", (e) => e.preventDefault());
    return btn;
  }

  /** Start the program a pinned button stands for, through the process that published the row. */
  launchPin(pin) {
    this.stats.pinLaunches += 1;
    this.stats.launches += 1;
    this.closePopup();
    this.host.activateItem(pin.win, pin.index, WITEM_MENU);
    return pin.label;
  }

  /** The tray's status icons, rebuilt from `trayRows()`. */
  #syncTray() {
    const rows = this.trayRows();
    this.trayIcons.textContent = "";
    for (const row of rows) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tray-icon";
      btn.dataset.trayIcon = String(row.win);
      btn.dataset.trayIndex = String(row.index);
      // THE LABEL IS A PROGRAM'S, so it reaches the DOM as an attribute value and as nothing else:
      // an icon has no room for text, and `aria-label`/`title` are what a reader and a screen
      // reader get instead.
      btn.setAttribute("aria-label", row.label);
      btn.title = row.label;
      btn.disabled = (row.flags & WITEM_DISABLED) !== 0;
      btn.innerHTML = iconMarkup(row.icon, 16);
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.stats.trayClicks += 1;
        this.host.activateItem(row.win, row.index, WITEM_TRAY);
      });
      btn.addEventListener("contextmenu", (e) => e.preventDefault());
      this.trayIcons.append(btn);
    }
    this.trayIcons.dataset.trayIcons = String(rows.length);
    return rows.length;
  }

  /** How far the band's content exceeds its box, in CSS px. 0 when everything fits. */
  bandOverflow() {
    return Math.max(0, this.band.scrollWidth - this.band.clientWidth);
  }

  /**
   * Show or hide the chevrons, and disable the one that has nowhere to go.
   *
   * THE `is-clipped` CLASS IS THE CONTROL and it is applied here rather than in `#build`, because
   * `setShellControls` may be called after the bar exists — a control that needs the page rebuilt
   * is a control nobody re-runs.
   */
  #syncChevrons() {
    this.band.classList.toggle("is-clipped", shellControls.bandClips === true);
    const over = this.bandOverflow();
    const at = this.band.scrollLeft;
    const states = [];
    for (const chev of this.chevrons) {
      const back = chev.dataset.bandChev === "prev";
      chev.hidden = over <= 1;
      chev.disabled = over <= 1 || (back ? at <= 0 : at >= over - 1);
      states.push({ dir: chev.dataset.bandChev, shown: !chev.hidden, enabled: !chev.disabled });
    }
    return { over, at, chevrons: states };
  }

  /**
   * Scroll the band by a page, less one button's floor width so a partly-visible button is not
   * stepped over — the defect a whole-page scroll has at exactly the position a reader stops at.
   */
  scrollBand(dir) {
    const step = Math.max(TASK_BTN_MIN_W, this.band.clientWidth - TASK_BTN_MIN_W);
    const want = this.band.scrollLeft + (dir < 0 ? -step : step);
    this.band.scrollLeft = Math.max(0, Math.min(want, this.bandOverflow()));
    this.stats.bandScrolls += 1;
    this.#syncChevrons();
    return this.band.scrollLeft;
  }

  /**
   * Bring a slot's button WHOLLY inside the band's box and report where it landed, in client CSS
   * px.
   */
  revealSlot(n) {
    const slot = this.slots[n - 1];
    if (!slot) return null;
    const btn = slot.btn;
    const band = this.band.getBoundingClientRect();
    const before = btn.getBoundingClientRect();
    if (before.left < band.left) {
      this.band.scrollLeft -= band.left - before.left;
    } else if (before.right > band.right) {
      this.band.scrollLeft += before.right - band.right;
    }
    this.#syncChevrons();
    const after = btn.getBoundingClientRect();
    return {
      slot: n,
      scrollLeft: this.band.scrollLeft,
      box: rectOf(btn),
      inView: after.left >= band.left - 0.5 && after.right <= band.right + 0.5,
      /* AND WHAT THE HIT TEST FINDS AT ITS CENTRE, which is `M15_PANEL`'s own reading applied to a
       * button: a button inside the band's box but under the tray or a popup is still a button a
       * hand cannot click. */
      reachable: (() => {
        const cx = Math.round(after.left + after.width / 2);
        const cy = Math.round(after.top + after.height / 2);
        const el = this.into.ownerDocument.elementFromPoint(cx, cy);
        return Boolean(el && el.closest && el.closest(".task-btn") === btn);
      })(),
    };
  }

  /**
   * SWITCH WINDOWS, forward or backward: A14's substitute for Alt+Tab.
   *
   * THE ORDER IS THE KERNEL'S. `host.order` is what `win-stack` last sent, so "the next one" means
   * the next one down the real stack and not the next one this file happened to render. A MINIMIZED
   * WINDOW IS IN THE CYCLE and is restored on the way — Alt+Tab reaches a minimized window, and a
   * switcher that skipped them would leave a reader unable to get back to anything they put away.
   *
   * THE DESKTOP IS NOT IN THE CYCLE, for `groups()`'s reason: it is the surface the windows sit on.
   */
  switchWindow(dir = 1) {
    const ids = this.host.order.filter((id) => {
      const entry = this.host.get(id);
      return inWindowList(entry);
    });
    if (ids.length === 0) return 0;
    const top = this.topmost();
    const from = ids.indexOf(top) >= 0 ? ids.indexOf(top) : ids.length - 1;
    // FORWARD GOES DOWN THE STACK, because the window in front is the one you are leaving.
    const step = dir >= 0 ? -1 : 1;
    const want = ids[((from + step) % ids.length + ids.length) % ids.length];
    this.stats.switches += 1;
    if (want === top) return top;
    const entry = this.host.get(want);
    if (entry && entry.state === WST_MIN) this.host.askState(want, WST_NORMAL);
    this.host.post({ t: "win-raise", win: want });
    this.stats.raises += 1;
    return want;
  }

  /**
   * SELECT A SUPERBAR BUTTON BY ITS SLOT, 1-based: A14's direct-select set, `Alt+1`..`Alt+9`.
   *
   * A pinned slot with no window LAUNCHES and a live one goes through `clickGroup`, so the chord
   * and the click are one behaviour — including the three-way click rule, which is what makes
   * `Alt+1` twice minimize and restore the way the button does.
   */
  selectSlot(n) {
    const slot = this.slots[n - 1];
    if (!slot) return null;
    this.stats.selects += 1;
    this.revealSlot(n);
    if (slot.kind === "pin") return this.launchPin(slot.pin);
    return this.clickGroup(slot.group, slot.btn);
  }

  /** A group's Superbar button. */
  #groupButton(group, top) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "task-btn";
    btn.dataset.taskBtn = group.key;
    btn.dataset.wins = group.wins.map((w) => w.id).join(",");
    const icon = iconForProgram(group.prog);
    const live = group.wins.filter((w) => w.entry.state !== WST_MIN);
    const active = group.wins.some((w) => w.id === top);
    const allMin = live.length === 0;
    btn.classList.toggle("is-active", active);
    btn.classList.toggle("is-minimized", allMin);
    btn.classList.toggle("is-group", group.wins.length > 1);
    btn.dataset.state = allMin ? "min" : (active ? "active" : "idle");
    // THE ICON IS MARKUP AND THE LABEL IS TEXT. The label comes from a program's own title, so it
    // is set as `textContent` and never as HTML — one assignment is the whole of what keeps a
    // window title from being a script.
    btn.innerHTML = iconMarkup(icon, 20);
    const label = document.createElement("span");
    label.className = "task-label";
    label.textContent = group.wins.length === 1
      ? (group.wins[0].entry.win.titleText || group.key)
      : group.key;
    btn.append(label);
    if (group.wins.length > 1) {
      const count = document.createElement("span");
      count.className = "task-count";
      count.textContent = String(group.wins.length);
      btn.append(count);
    }
    /* THE BUTTON TRAVELS WITH THE CLICK, rather than being found again by a selector built from
     * the group's key. The key is `progName(prog)`, which is the basename of ARGV[0] — chosen by
     * whatever process called `spawn` — so interpolating it into a `querySelector` lets a program
     * with a quote in its argv throw a SyntaxError inside this handler. */
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.clickGroup(group, btn);
    });
    /* THE JUMP LIST OPENS ON THE RIGHT BUTTON'S PRESS, which is Windows 7's own timing: the menu
     * is up before the button is released. The `contextmenu` listener below does the other half
     * and refuses the browser's own menu — the two are disjoint because a right press delivers
     * BOTH events for one gesture (constraint 279, `bench/m14-shell/input-probe.py`), so acting on
     * each would open the jump list twice. */
    btn.addEventListener("pointerdown", (e) => {
      if (e.button !== 2) return;
      e.preventDefault();
      e.stopPropagation();
      this.openJumpList(group, btn);
    });
    // And the browser's own menu is refused, or a right-click would show Chrome's.
    btn.addEventListener("contextmenu", (e) => e.preventDefault());
    /* AND A FINGER's SPELLING, beside the keyboard's below. `wireLongPress` dispatches the right
     * press on this button, so the handler above is what opens the list and the jump list has one
     * definition. On the button and NOT on the band: the band is a real scroller whose
     * `touch-action` is `pan-x`, and a hold that never moves past the slop leaves that pan
     * untouched. (constraint 373) */
    wireLongPress(btn, () => { this.stats.touchJumpOpens += 1; });
    /* AND IT HAS A KEYBOARD SPELLING, because every gesture in this shell does: Shift+F10 and
     * the Menu key are the platform's own bindings for "the context menu of what has focus", and
     * a taskbar button is a real `<button>` that can take focus. */
    btn.addEventListener("keydown", (e) => {
      const wants = e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey);
      if (!wants) return;
      e.preventDefault();
      this.openJumpList(group, btn);
    });
    /* The thumbnail is a HOVER affordance and is wired only where hovering exists, for the reason
     * Show desktop's own pair carries: on a finger this opened a popup OVER the button the tap was
     * aimed at, and WebKit withheld that tap as the hover. */
    if (hasHover(btn.ownerDocument.defaultView)) {
      btn.addEventListener("pointerenter", () => this.#hoverIn(group, btn));
      btn.addEventListener("pointerleave", () => this.#hoverOut());
    }
    return btn;
  }

  /**
   * A click on a group's button. Windows 7's own three-way behaviour:
   *
   *   every window minimized  -> restore them and raise the last one
   *   the group is in front   -> minimize it
   *   otherwise               -> raise it
   *
   * A GROUP OF SEVERAL IN FRONT SHOWS ITS WINDOW LIST instead of minimizing, because "which of
   * these three" is a question a click cannot answer.
   */
  clickGroup(group, anchor = null) {
    this.stats.buttonClicks += 1;
    this.closePopup();
    const top = this.topmost();
    const live = group.wins.filter((w) => w.entry.state !== WST_MIN);
    if (live.length === 0) {
      for (const w of group.wins) this.host.askState(w.id, WST_NORMAL);
      this.host.post({ t: "win-raise", win: group.wins[group.wins.length - 1].id });
      this.stats.restores += 1;
      return "restore";
    }
    const inFront = group.wins.some((w) => w.id === top);
    if (inFront && group.wins.length > 1) {
      this.openWindowList(group, anchor);
      return "list";
    }
    if (inFront) {
      this.host.askState(top, WST_MIN);
      this.stats.minimizes += 1;
      return "minimize";
    }
    const want = live[live.length - 1];
    this.host.post({ t: "win-raise", win: want.id });
    this.stats.raises += 1;
    return "raise";
  }

  /**
   * A CLOSE THAT CHOSE NOTHING IS AN ANSWER, and it is reported from here because closing is
   * the one thing Esc, a click away and opening something else all do. The `onDismiss` is taken off
   * `this.open` BEFORE the popup is torn down, so a handler that opens another popup — which is
   * exactly what a second right-click does — cannot be fired twice by the reentrant close.
   *
   * It is a no-op for every popup but a context menu: a jump list nobody picked from owes a program
   * nothing, because no program is waiting on one.
   */
  closePopup() {
    // BOTH TIMERS GO WITH IT. A pending open would re-create the panel after it was closed, and a
    // pending close would fire against whatever is open next.
    clearTimeout(this.hoverTimer);
    clearTimeout(this.closeTimer);
    this.closeTimer = 0;
    const was = this.open;
    this.open = null;
    this.popup.hidden = true;
    this.popup.textContent = "";
    this.popup.dataset.popup = "0";
    if (was && typeof was.onDismiss === "function") was.onDismiss();
    /* And then whatever the opener wants done once the popup is gone, which for a process's context
     * menu is the keyboard going back to the window that raised it (`WinHost.focusWindow`, 475).
     * `onDismiss` cannot carry it: the row's own `onClick` sets `answered` before closing, so the
     * click path — the one a reader actually takes to reach Rename — skips that hook
     * entirely. A per-open hook and not a test on `was.kind` here: the opener is what knows. */
    if (was && typeof was.onClosed === "function") was.onClosed();
  }

  /** Put the popup above a button, kept inside the desktop. A menu that opened off the edge of the
   *  screen would be a menu with rows nobody can reach. */
  #placeAbove(anchor) {
    const desk = this.into.getBoundingClientRect();
    const at = anchor.getBoundingClientRect();
    this.popup.hidden = false;
    const box = this.popup.getBoundingClientRect();
    const x = Math.min(Math.max(at.left - desk.left, 4), Math.max(desk.width - box.width - 4, 4));
    this.popup.style.left = `${Math.round(x)}px`;
    this.popup.style.bottom = `${TASKBAR_H + 6}px`;
    this.popup.style.top = "auto";
  }

  /**
   * Put the popup AT A POINT in client (viewport) CSS px, kept inside the desktop.
   *
   * THE CLAMP IS THE WHOLE REASON THIS IS A METHOD. The kernel bounds neither coordinate a process
   * passed to `win_menu` (`src/kernel/wins.mjs`) — only the page knows where the frame is and how
   * big the popup turned out — so a menu raised near an edge would run off the desktop and lose its
   * last rows, which is the same defect as drawing it inside the surface.
   *
   * It must be measured UNHIDDEN: a `display: none` element has a zero rect, so the clamp would
   * have nothing to subtract and every menu would sit at the point it was asked for.
   */
  #placeAt(at) {
    this.popup.hidden = false;
    const desk = this.into.getBoundingClientRect();
    const box = this.popup.getBoundingClientRect();
    const x = Math.min(Math.max(at.x - desk.left, 4), Math.max(desk.width - box.width - 4, 4));
    const y = Math.min(Math.max(at.y - desk.top, 4), Math.max(desk.height - box.height - 4, 4));
    this.popup.style.left = `${Math.round(x)}px`;
    this.popup.style.top = `${Math.round(y)}px`;
    this.popup.style.bottom = "auto";
    return { x: Math.round(x), y: Math.round(y) };
  }

  /** One row of a popup: an icon, a label, and what to do. Returns the button so a caller can mark
   *  it. */
  #row(parent, {
    icon, label, disabled = false, onClick = null, data = {}, accel = "", onContext = null,
  }) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "shell-row";
    if (icon !== undefined && icon !== null) row.innerHTML = iconMarkup(icon, 16);
    const text = document.createElement("span");
    text.className = "shell-label";
    // TEXT, NOT HTML: every label here came from a program.
    text.textContent = label;
    row.append(text);
    /* THE ACCELERATOR, DRAWN WHERE WINDOWS 7 DRAWS IT — right-aligned, after the label. It is
     * a `src/wm/chords.mjs` row's own `label` at every call site and never a string written here. */
    if (accel) {
      const key = document.createElement("span");
      key.className = "shell-accel";
      key.textContent = accel;
      row.append(key);
      row.setAttribute("aria-keyshortcuts", accel);
    }
    for (const [key, value] of Object.entries(data)) row.dataset[key] = String(value);
    if (disabled) row.disabled = true;
    if (onClick && !disabled) {
      row.addEventListener("click", (e) => {
        e.stopPropagation();
        onClick();
      });
    }
    /* A ROW'S Own context menu, Spelled the way this shell already spells one. The taskbar button
     * is the precedent and these are its four handlers, for its reasons:
     *
     *   - The press opens it, not the release — Windows 7's own timing.
     *   - `contextmenu` is refused and does not open. A right press delivers BOTH events for one
     *     gesture (constraint 279), so acting on each would open the menu twice. The refusal is
     *     unconditional, because the browser's own menu over a popup is wrong even on a row that
     *     owns no actions.
     *   - Shift+F10 and the Menu key, because every gesture in this shell has a keyboard spelling
     *     and a `.shell-row` is a real `<button>` that takes focus.
     *   - A finger's, through `wireLongPress`, which dispatches the right press on this element so
     *     the press handler above stays the one definition (constraint 373).
     *
     * The point is the POINTER's for a press and the ROW's for a key, because a keyboard gesture
     * has no pointer and a menu at the last mouse position would open away from the focused row. */
    row.addEventListener("contextmenu", (e) => e.preventDefault());
    if (onContext && !disabled) {
      row.addEventListener("pointerdown", (e) => {
        if (e.button !== 2) return;
        e.preventDefault();
        e.stopPropagation();
        onContext({ x: e.clientX, y: e.clientY }, row);
      });
      row.addEventListener("keydown", (e) => {
        if (!(e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey))) return;
        e.preventDefault();
        e.stopPropagation();
        const box = row.getBoundingClientRect();
        onContext({ x: Math.round(box.left + box.width / 2), y: Math.round(box.bottom) }, row);
      });
      wireLongPress(row, () => { this.stats.touchRowActions += 1; });
    }
    parent.append(row);
    return row;
  }

  /**
   * A14's TWO SWITCH ROWS, LABELLED AND LIVE. ONE DEFINITION, drawn in two places — the start
   * menu's foot, which is the shell's own menu and is always one click away, and the window list,
   * whose whole subject is "which of these windows".
   *
   * THE ROW DOES WHAT THE CHORD DOES. `switchWindow` is reached from both, so a reader who cannot
   * remember the accelerator still has the gesture and the accelerator they are shown is the one
   * `takeChord` listens for.
   */
  #switchRows(parent) {
    for (const [chord, label] of [[SWITCH_NEXT, "Next window"], [SWITCH_PREV, "Previous window"]]) {
      this.#row(parent, {
        icon: null,
        label,
        accel: chord.label,
        data: { switchDir: chord.arg },
        onClick: () => {
          this.switchWindow(chord.arg);
          this.closePopup();
        },
      });
    }
    return 2;
  }

  #separator(parent) {
    const line = document.createElement("div");
    line.className = "shell-sep";
    line.setAttribute("aria-hidden", "true");
    parent.append(line);
    return line;
  }

  /**
   * The jump list: the rows this group's windows published with `WITEM_JUMP`, then Close.
   *
   * THE ROWS ARE THE PROGRAM'S AND THE CLOSE IS THE SHELL'S, and the division is not cosmetic: a
   * row posts `win-item-ask` and the program decides what it means, where Close posts a `WEV_CLOSE`
   * the program may REFUSE (constraint 44). A jump list that could kill a window would be a way
   * around the close contract.
   */
  openJumpList(group, anchor) {
    this.closePopup();
    this.stats.jumpOpens += 1;
    this.popup.dataset.popup = "jump";
    this.popup.className = "shell-popup";
    const title = document.createElement("div");
    title.className = "shell-title";
    title.textContent = group.key;
    this.popup.append(title);
    /* THE FIRST WINDOW THAT PUBLISHED ROWS owns the list, and never the newest: a program
     * publishes its jump list once, on the window it opened first, so the newest window's list is
     * empty. A jump list belongs to a PROGRAM in Windows 7 and this is the nearest honest reading
     * of that in an ABI where rows hang off a window. */
    const target = group.wins.find(
      (w) => (w.entry.items || []).some((row) => (row.flags & WITEM_JUMP) !== 0))
      || group.wins[group.wins.length - 1];
    const rows = (target.entry.items || [])
      .map((row, index) => ({ ...row, index }))
      .filter((row) => (row.flags & WITEM_JUMP) !== 0);
    for (const row of rows) {
      if (row.flags & WITEM_SEPARATOR) {
        this.#separator(this.popup);
        continue;
      }
      this.#row(this.popup, {
        icon: row.icon,
        label: row.label,
        disabled: (row.flags & WITEM_DISABLED) !== 0,
        data: { jumpIndex: row.index },
        onClick: () => {
          this.stats.jumpClicks += 1;
          this.host.activateItem(target.id, row.index, WITEM_JUMP);
          this.closePopup();
        },
      });
    }
    if (!rows.length) {
      this.#row(this.popup, {
        icon: null, label: "This program published no tasks", disabled: true,
        data: { jumpEmpty: 1 },
      });
    }
    this.#separator(this.popup);
    this.#row(this.popup, {
      icon: null,
      label: group.wins.length > 1 ? "Close all windows" : "Close window",
      data: { jumpClose: 1 },
      onClick: () => {
        this.stats.closes += 1;
        for (const w of group.wins) this.host.requestClose(w.id);
        this.closePopup();
      },
    });
    this.open = { kind: "jump", win: target.id };
    this.#placeAbove(anchor || this.el);
    return rows.length;
  }

  /** The window list: one thumbnail per window of a group. What a click on a group of several
   *  opens, and what hovering one shows. */
  openWindowList(group, anchor) {
    this.closePopup();
    this.stats.thumbOpens += 1;
    this.popup.dataset.popup = "thumbs";
    const strip = document.createElement("div");
    strip.className = "task-thumbs";
    for (const w of group.wins) {
      const cell = document.createElement("div");
      cell.className = "task-thumb";
      cell.dataset.thumbWin = String(w.id);
      const title = document.createElement("div");
      title.className = "thumb-title";
      title.textContent = w.entry.win.titleText || group.key;
      const canvas = document.createElement("canvas");
      canvas.width = THUMB_W;
      canvas.height = THUMB_H;
      cell.append(title, canvas);
      this.#drawThumb(w.entry, canvas);
      cell.addEventListener("click", (e) => {
        e.stopPropagation();
        if (w.entry.state === WST_MIN) this.host.askState(w.id, WST_NORMAL);
        this.host.post({ t: "win-raise", win: w.id });
        this.stats.raises += 1;
        this.closePopup();
      });
      strip.append(cell);
    }
    this.popup.append(strip);
    this.#separator(this.popup);
    this.#switchRows(this.popup);
    this.open = { kind: "thumbs", win: group.wins[0].id, group: group.key };
    // NO SELECTOR BUILT FROM A PROGRAM'S OWN STRING: see the click handler in `sync`.
    this.#placeAbove(anchor || this.#buttonFor(group) || this.el);
    return group.wins.length;
  }

  /**
   * A window's thumbnail, drawn into a canvas.
   *
   * WHAT A THUMBNAIL CAN AND CANNOT BE HERE, stated rather than discovered. A SURFACED window is
   * its own canvas, so `drawImage` is exact. A TEXT window is a DOM widget, and there is no way to
   * rasterise one from script — so its preview is its last few lines drawn small, which is a
   * READING of the window rather than a picture of it. Windows 7 gets a real DWM thumbnail; this is
   * the honest approximation, and it is labelled as one in `MILESTONES.md`.
   */
  #drawThumb(entry, canvas) {
    const g = canvas.getContext("2d");
    g.fillStyle = "#f4f7fb";
    g.fillRect(0, 0, canvas.width, canvas.height);
    if (entry.surface && entry.surface.el) {
      try {
        g.drawImage(entry.surface.el, 0, 0, canvas.width, canvas.height);
        canvas.dataset.thumb = "surface";
        return "surface";
      } catch (error) {
        // A canvas that cannot be read is not a reason to show nothing; fall through to the text
        // path, which at least names the window.
        canvas.dataset.thumbError = String(error && error.name);
      }
    }
    const cap = THUMB_CAP_H;
    const grad = g.createLinearGradient(0, 0, 0, cap);
    grad.addColorStop(0, "#dceaf7");
    grad.addColorStop(1, "#9ec0dd");
    g.fillStyle = grad;
    g.fillRect(0, 0, canvas.width, cap);
    g.fillStyle = "rgba(10,30,52,.35)";
    g.fillRect(0, cap - 1, canvas.width, 1);
    g.fillStyle = "#13293d";
    g.font = `${THUMB_TITLE_PX}px ${UI_FAMILY}`;
    g.fillText(String(entry.win.titleText || "").slice(0, 34), 4, cap - 4);

    const body = canvas.height - cap;
    g.fillStyle = "#fff";
    g.fillRect(0, cap, canvas.width, body);
    const fits = Math.max(1, Math.floor((body - 4) / THUMB_LEAD));
    const lines = entry.term ? entry.term.screen().split("\n").slice(-fits) : [];
    g.fillStyle = "#1d2b36";
    g.font = `${THUMB_TEXT_PX}px ${MONO_FAMILY}`;
    lines.forEach((line, i) => {
      g.fillText(line.slice(0, THUMB_COLS), 3, cap + THUMB_LEAD + i * THUMB_LEAD);
    });
    canvas.dataset.thumb = entry.term ? "text" : "blank";
    return canvas.dataset.thumb;
  }

  /** Cancel a scheduled close. The pointer is on the button or on the panel, which are one
   *  hover target even though they are two elements with a gap between them. */
  #holdHover() {
    clearTimeout(this.closeTimer);
    this.closeTimer = 0;
  }

  #hoverIn(group, btn) {
    clearTimeout(this.hoverTimer);
    this.#holdHover();
    // ALREADY SHOWING THIS GROUP: hold it rather than tear it down and build it again, which
    // would flicker and reset the pointer's target mid-gesture.
    if (this.open && this.open.kind === "thumbs" && this.open.group === group.key) return;
    this.hoverTimer = setTimeout(() => {
      // A HOVER MUST NOT STEAL AN OPEN MENU. A jump list the user opened on purpose outranks a
      // preview they got by moving the pointer.
      if (this.open && this.open.kind === "jump") return;
      this.openWindowList(group, btn);
    }, HOVER_MS);
  }

  #hoverOut() {
    clearTimeout(this.hoverTimer);
    // SCHEDULED, NOT IMMEDIATE: see `HOVER_CLOSE_MS`. A jump list is never closed this way,
    // because it was asked for rather than hovered into existence.
    clearTimeout(this.closeTimer);
    this.closeTimer = setTimeout(() => {
      this.closeTimer = 0;
      if (this.open && this.open.kind === "thumbs") this.closePopup();
    }, HOVER_CLOSE_MS);
  }

  /**
   * THE WINDOW MENU: what Windows 7 shows for a right-click on a caption.
   *
   * EVERY ROW IS A STATE ASK OR A CLOSE REQUEST, so there is nothing here the caption buttons
   * cannot already do — which is the point: a menu that could do MORE than the buttons would be a
   * second authority on a window's state. A row that does not apply is DRAWN AND DISABLED, which
   * is Windows 7's own rule for an inapplicable command and this project's for a caption button.
   */
  openWindowMenu(entry, at) {
    clearTimeout(this.hoverTimer);
    this.closePopup();
    this.stats.windowMenus += 1;
    this.popup.className = "shell-popup";
    this.popup.dataset.popup = "window";
    const title = document.createElement("div");
    title.className = "shell-title";
    title.textContent = entry.win.titleText;
    this.popup.append(title);
    const docked = entry.state !== WST_NORMAL;
    this.#row(this.popup, {
      icon: null, label: "Restore", disabled: !docked, data: { winMenu: "restore" },
      onClick: () => { this.host.askState(entry.id, WST_NORMAL); this.closePopup(); },
    });
    this.#row(this.popup, {
      icon: null, label: "Minimize", disabled: entry.state === WST_MIN,
      data: { winMenu: "minimize" },
      onClick: () => { this.host.askState(entry.id, WST_MIN); this.closePopup(); },
    });
    this.#row(this.popup, {
      icon: null, label: "Maximize", disabled: entry.state === WST_MAX,
      data: { winMenu: "maximize" },
      onClick: () => { this.host.askState(entry.id, WST_MAX); this.closePopup(); },
    });
    /* THE ON-SCREEN CONTROL PAD, OFFERED ONLY WHERE IT IS REACHABLE AND ONLY WHERE IT FITS.
     *
     * `host.touchPadAvailable` is the one place that question is answered — a coarse PRIMARY pointer
     * and a client area with room for the eight keys — so this menu cannot come to a different
     * conclusion about what fits than the pad being laid out. A mouse-and-keyboard host never sees
     * the row at all rather than seeing it disabled: there is nothing a reader there could do about
     * it, and a permanently greyed row is the affordance M7's own not-responding defect was.
     *
     * ON THE WINDOW MENU AND NOT IN THE TRAY, because the pad costs the client area eight squares
     * and that is a per-window trade: a reader playing `doom` wants them and the same reader with a
     * PDF open beside it does not. A tray switch would mean "every window at once".
     *
     * AND THE WINDOW MENU IS REACHABLE BY FINGER, which is what makes this discoverable on the one
     * device it is for: a hold on the title bar raises it (`wireLongPress`, constraint 373), and
     * that is the gesture a reader on a phone has already had to learn. */
    if (this.host && typeof this.host.touchPadAvailable === "function"
        && this.host.touchPadAvailable(entry.id)) {
      const up = this.host.touchPadOn(entry.id);
      this.#separator(this.popup);
      this.#row(this.popup, {
        icon: null,
        label: up ? "Hide touch controls" : "Touch controls",
        data: { winMenu: "touch-pad" },
        onClick: () => { this.host.setTouchPad(entry.id, !up); this.closePopup(); },
      });
    }
    this.#separator(this.popup);
    this.#row(this.popup, {
      icon: null, label: "Close", data: { winMenu: "close" },
      onClick: () => { this.host.requestClose(entry.id); this.closePopup(); },
    });
    this.open = { kind: "window", win: entry.id };
    this.#placeAt(at);
    return this.open;
  }

  /**
   * THE MENU A PROCESS RAISED: `win_menu`'s rows, drawn at the point the process named.
   *
   * IT IS THE SAME POPUP AND THE SAME ROWS AS THE START MENU AND A JUMP LIST — `#row`, `#separator`
   * and `#placeAt`, reused rather than a second menu renderer, because one fact gets one renderer
   * and a menu's rows are the item record `encodeWinItems` already defines. What differs is only
   * where the rows came from and where the answer goes: `WITEM_CONTEXT` indexes the OPEN MENU's
   * rows and not the published `items`, which are two lists in the kernel.
   *
   * `at` IS CLIENT CSS PX, converted by `WinHost` from the window's own unit. This file does no
   * unit arithmetic: it has no way to know whether the window is surfaced.
   *
   * EVERY EXIT REPORTS EXACTLY ONE THING. A click reports its row and clears the dismissal first,
   * so `closePopup` does not then report a dismissal for the same menu — the kernel closes the menu
   * on the first report and counts a second against the same one as `badItems`, which is precisely
   * the double-report this ordering prevents.
   */
  openContextMenu(entry, rows, at) {
    /* A SECOND MENU ON THE SAME WINDOW IS NOT A DISMISSAL OF THE FIRST. The kernel has already
     * replaced `win.menu` by the time this runs, so reporting the old menu's dismissal would close
     * the NEW one and leave its rows unanswerable. */
    if (this.open && this.open.kind === "context" && this.open.win === entry.id) {
      this.open.onDismiss = null;
    }
    this.closePopup();
    this.stats.contextOpens += 1;
    this.popup.className = "shell-popup";
    this.popup.dataset.popup = "context";
    let answered = false;
    const open = {
      kind: "context",
      win: entry.id,
      rows: rows.length,
      onDismiss: () => {
        if (answered) return;
        answered = true;
        this.stats.contextDismissals += 1;
        this.host.activateItem(entry.id, -1, WITEM_CONTEXT);
      },
      /* The keyboard goes back to the window whose menu this was, on every path out of the popup
       * (475).
       *
       * Only the click path loses it, measured: this method focuses nothing when it opens — the
       * start menu's `first.focus()` has no counterpart here — so while a menu is up the keyboard
       * is still on the window the press came from, and Esc takes nothing away. It is a row's own
       * `onClick` that puts the keyboard on a `<button>`, and `closePopup` that then destroys it.
       * So this hook is load-bearing on one path and idempotent on the other, which is why it is
       * here rather than in `onClick`: one call that cannot be forgotten beats a second call site
       * that has to stay in step with however the popup comes down next. */
      onClosed: () => { this.host.focusWindow(entry.id); },
    };
    rows.forEach((row, index) => {
      if (row.flags & WITEM_SEPARATOR) {
        this.#separator(this.popup);
        return;
      }
      this.#row(this.popup, {
        // `row.icon` RAW and not `row.icon || null`: `WICON_GENERIC` is 0 (src/abi.mjs), so a
        // falsy test drops the one icon a program gets by publishing nothing in particular.
        icon: row.icon,
        label: row.label,
        disabled: (row.flags & WITEM_DISABLED) !== 0,
        data: { contextIndex: index },
        onClick: () => {
          answered = true;
          this.stats.contextClicks += 1;
          this.host.activateItem(entry.id, index, WITEM_CONTEXT);
          this.closePopup();
        },
      });
    });
    this.open = open;
    this.#placeAt(at);
    return open;
  }

  /**
   * The start menu: the rows the DESKTOP window published with `WITEM_MENU`, a search box that
   * filters them, and Log off.
   *
   * THE ROWS COME FROM A PROCESS. `src/bin/desktop.mjs` reads `/usr/bin` through the filesystem and
   * publishes what it found — so this menu lists what is actually installed rather than what the
   * page was written to expect, and a program added to `/usr/bin` appears in it with no change
   * here. That is the whole reason `win_items` exists.
   */
  toggleStart() {
    if (this.open && this.open.kind === "start") {
      this.closePopup();
      return false;
    }
    this.openStart();
    return true;
  }

  /** The desktop SURFACE's entry, or null — the window whose inside a reader sees as the desktop. */
  desktopEntry() {
    for (const entry of this.host.frames.values()) {
      if (entry.role === WROLE_DESKTOP) return entry;
    }
    return null;
  }

  /**
   * The window this shell reads its ROWS from — the start menu, the jump lists, the tray and the
   * pins — or null.
   *
   * IT IS NOT `desktopEntry()`, AND THAT SPLIT IS THE WHOLE OF `WROLE_DOCK`'s REASON. The icons
   * and the shell's menus are two clients: `src/bin/desktop.mjs` takes `WROLE_DOCK` and publishes
   * the rows, and `files --desktop` takes `WROLE_DESKTOP` and draws the grid (D43). Linux names the
   * same pair `_NET_WM_WINDOW_TYPE_DOCK` and `_NET_WM_WINDOW_TYPE_DESKTOP`
   * (`docs/research/10-freedesktop-shell.md`).
   *
   * NO FALLBACK TO THE DESKTOP WINDOW, because that window publishes no rows at all. Handed one,
   * `openStart()` renders an EMPTY start menu rather than reporting a missing dock, `pinnedRows()`
   * and `trayRows()` answer `[]` the same way, and an activation against a window that published no
   * list is refused by the kernel as `badItems` — so a reader's click does nothing with no error
   * anywhere. A missing dock is a staging fault and must read as one.
   */
  dockEntry() {
    for (const entry of this.host.frames.values()) {
      if (entry.role === WROLE_DOCK) return entry;
    }
    return null;
  }

  /**
   * The actions A Published row owns, drawn where the reader right-clicked it.
   *
   * The rows are already published and the shell only chooses where to put them, which is the whole
   * of D39's seam and the reason this needs no new syscall: `WIT_OWNER` names the row an action
   * belongs to (`src/abi.mjs`), the page filters by it, and the answer that goes back is the same
   * `WITEM_MENU` index an inline row would have sent. The process cannot hear a right-click on a
   * start-menu row — that row is the page's DOM — and with this it does not need to.
   *
   * IT IS NOT `openContextMenu` And must not be merged with it. That one draws the rows of an open
   * `win_menu` and answers `WITEM_CONTEXT`, which indexes the MENU's rows; this draws rows from
   * `items` and answers `WITEM_MENU`, which indexes the published list. They are two lists in the
   * kernel, so one renderer over both would need a parameter telling the cases apart — and getting
   * it wrong sends an index into the wrong list, which is a row that launches the wrong thing.
   *
   * It replaces the start menu rather than nesting inside it, which is where this departs from
   * Windows 7 and the reason is this file's own: there is ONE popup element, reused by the jump
   * list, the window list and the start menu, and a second would be a second dismissal path to keep
   * in step. The reader right-clicks a program, gets its actions at the pointer, and the menu they
   * came from is gone — one surface at a time, which is also what every row in it already does.
   *
   * No dismissal is reported because no process is waiting for one: these rows came from `items`,
   * which the kernel holds with no open menu to answer. `closePopup` calls `onDismiss` only when a
   * popup set one, and this one deliberately does not.
   */
  openRowActions(desk, owner, at) {
    /* `WITEM_MENU` Is required and not assumed, because the owner is read by the start menu alone.
     * Filtering on the owner by itself would draw a row published as `WITEM_TRAY` with an owner in
     * BOTH places — the notification area, which is what its flags ask for, and this menu — and
     * then activate it with `where = WITEM_MENU`, which `WinMgr.activateItem` accepts because it
     * validates the index and not the surface. No publisher does that today; this is what keeps the
     * flags the statement of where a row belongs. */
    const actions = (desk.items || [])
      .map((row, index) => ({ ...row, index }))
      .filter((row) => row.owner === owner.index
        && (row.flags & WITEM_MENU) !== 0
        && (row.flags & WITEM_SEPARATOR) === 0);
    /* Nothing drawn for A Row that owns nothing, and the start menu is left open. An empty popup at
     * the pointer would read as a menu that failed to load; no popup reads as "this row has no
     * actions", which is the truth. Counted, so a check can tell the two apart. */
    if (!actions.length) {
      this.stats.rowActionEmpty += 1;
      return null;
    }
    this.closePopup();
    this.stats.rowActionOpens += 1;
    this.popup.className = "shell-popup";
    this.popup.dataset.popup = "row-actions";
    const title = document.createElement("div");
    title.className = "shell-title";
    title.textContent = owner.label;
    this.popup.append(title);
    let first = null;
    for (const row of actions) {
      const el = this.#row(this.popup, {
        icon: row.icon,
        label: row.label,
        disabled: (row.flags & WITEM_DISABLED) !== 0,
        data: { actionIndex: row.index, actionOf: owner.index },
        onClick: () => {
          this.stats.rowActionClicks += 1;
          // Through the process that published it, by the index it was published at. The shell does
          // not pin anything: it reports which row was picked and `src/bin/desktop.mjs` acts.
          this.host.activateItem(desk.id, row.index, WITEM_MENU);
          this.closePopup();
        },
      });
      if (!first && !el.disabled) first = el;
    }
    this.open = { kind: "row-actions", win: desk.id, rows: actions.length };
    this.#placeAt(at);
    /* The first action takes the keyboard, and without it Escape does nothing. The dismissal
     * listener BUBBLES on `this.into`, so it only sees a keydown whose target is inside it — and
     * the `closePopup` above detached whatever had focus, which for a start-menu right-click is
     * `openStart`'s search box. Focus then falls to `document.body`, an ANCESTOR of `this.into`, so
     * the key never reaches the handler and the popup could only be dismissed by clicking away.
     * `openJumpList` needs no such line: its anchor button survives in the band and keeps focus.
     *
     * It is also what makes the keyboard spelling honest — Shift+F10 opened a menu the keyboard
     * could neither reach nor close. `preventScroll` because the popup is already placed, and
     * letting the browser scroll to the row would move it off the point it was opened at. */
    if (first) first.focus({ preventScroll: true });
    return this.open;
  }

  openStart() {
    this.closePopup();
    this.stats.menuOpens += 1;
    this.popup.dataset.popup = "start";
    this.popup.className = "shell-popup startmenu";
    const desk = this.dockEntry();
    /* An owned row is not drawn inline. It is an action ON another row (`WIT_OWNER` in
     * `src/abi.mjs`) and belongs on that row's right-click, which `openRowActions` draws — so the
     * pin toggles are published with the menu and are not rows of it. Without this filter they are
     * both: once here and once in the popup. */
    const rows = (desk ? desk.items : [])
      .map((row, index) => ({ ...row, index }))
      .filter((row) => (row.flags & WITEM_MENU) !== 0 && row.owner === null);
    const list = document.createElement("div");
    list.className = "start-list";
    /* A MISSING DOCK IS SAID AND NOT DRAWN AS AN EMPTY MENU. Every row in this menu is a process's
     * (D39), so with no `WROLE_DOCK` window there is nothing to list — and an empty list is
     * indistinguishable from a dock that published nothing, which is a desktop a reader cannot
     * open anything from (constraints 289-292). `dockEntry()` answers null rather than falling
     * back, so this is the one place that can tell the two apart.
     *
     * ONE DISABLED ROW AND NOT A SILENT BLANK, which is the same rule the caption's inapplicable
     * buttons follow: it is a diagnosis rather than a command, so it must not look pressable. */
    if (!desk) {
      list.dataset.noDock = "1";
      this.#row(list, {
        icon: WICON_GENERIC,
        label: "no dock process — nothing published a menu row",
        disabled: true,
        data: { noDock: 1 },
        onClick: () => {},
      });
    }
    const render = (filter) => {
      list.textContent = "";
      const needle = filter.trim().toLowerCase();
      const shown = rows.filter((row) => !needle || row.label.toLowerCase().includes(needle));
      for (const row of shown) {
        if (row.flags & WITEM_SEPARATOR) {
          this.#separator(list);
          continue;
        }
        this.#row(list, {
          icon: row.icon,
          label: row.label,
          disabled: (row.flags & WITEM_DISABLED) !== 0,
          data: { menuIndex: row.index },
          onClick: () => {
            this.stats.launches += 1;
            // THROUGH THE DESKTOP PROCESS, which published the row and knows what it means. The
            // shell does not run programs: the kernel validates the index and the process acts.
            this.host.activateItem(desk.id, row.index, WITEM_MENU);
            this.closePopup();
          },
          // RIGHT-Click gives the row'S Own actions — Pin or Unpin, published by the desktop as
          // rows owning this one. A program that owns none opens nothing (`openRowActions`).
          onContext: (at) => this.openRowActions(desk, row, at),
        });
      }
      if (!shown.length) {
        this.#row(list, {
          icon: null,
          label: desk ? "No programs match" : "No desktop process is publishing a menu",
          disabled: true,
          data: { menuEmpty: 1 },
        });
      }
      list.dataset.rows = String(shown.length);
      return shown.length;
    };
    /* WINDOWS 7's RIGHT COLUMN, which is the same list under a different flag: the rows the
     * desktop published for ITSELF are the places a reader goes — Computer, the folders, a
     * terminal — and Windows 7 puts exactly those on the right of its menu. */
    const places = (desk ? desk.items : [])
      .map((row, index) => ({ ...row, index }))
      .filter((row) => (row.flags & WITEM_DESKTOP) !== 0 && (row.flags & WITEM_SEPARATOR) === 0);
    const right = document.createElement("div");
    right.className = "start-places";
    right.dataset.places = String(places.length);
    for (const row of places) {
      this.#row(right, {
        icon: row.icon,
        label: row.label,
        disabled: (row.flags & WITEM_DISABLED) !== 0,
        data: { placeIndex: row.index },
        onClick: () => {
          this.stats.launches += 1;
          this.host.activateItem(desk.id, row.index, WITEM_DESKTOP);
          this.closePopup();
        },
      });
    }

    const title = document.createElement("div");
    title.className = "shell-title";
    title.textContent = "All Programs";
    const search = document.createElement("input");
    search.type = "search";
    search.className = "start-search";
    search.dataset.startSearch = "1";
    search.placeholder = "Search programs";
    search.setAttribute("aria-label", "Search programs");
    search.addEventListener("input", () => render(search.value));
    const foot = document.createElement("div");
    foot.className = "start-foot";
    this.#switchRows(foot);
    this.#row(foot, {
      icon: null,
      label: "Log off",
      data: { logOff: 1 },
      onClick: () => {
        // EVERY PROCESS, THROUGH THE PAGE'S OWN SUPERVISOR ROUTE. There is no `shutdown` syscall
        // and there should not be: ending every process is a thing the page does, and the kernel's
        // own teardown closes their fds and takes their windows with them (constraint 14).
        const pids = new Set([...this.host.frames.values()].map((e) => e.pid));
        for (const pid of pids) this.host.post({ t: "end-process", pid });
        this.closePopup();
      },
    });
    const columns = document.createElement("div");
    columns.className = "start-columns";
    const left = document.createElement("div");
    left.className = "start-left";
    left.append(title, list);
    columns.append(left, right);
    this.popup.append(columns, search, foot);
    render("");
    this.open = { kind: "start", win: desk ? desk.id : 0 };
    this.#placeAbove(this.startBtn);
    // THE SEARCH BOX TAKES THE KEYBOARD, which is where a Windows 7 user starts typing the moment
    // the menu opens.
    search.focus();
    return rows.length;
  }

  /** Aero Peek: every window becomes an outline while the pointer rests on Show desktop. A LOOK
   *  AND NOT AN ACTION — nothing is minimized and no state changes, so there is nothing to undo. */
  peek(on) {
    const want = on === true;
    if (want === this.peeking) return this.peeking;
    this.peeking = want;
    if (want) this.stats.peeks += 1;
    this.into.classList.toggle("is-peeking", want);
    this.into.dataset.peeking = want ? "1" : "0";
    return this.peeking;
  }

  /**
   * Show desktop: minimize everything, or put it all back if everything is already minimized.
   *
   * A TOGGLE, which is Windows 7's own behaviour and is what makes the button usable: a one-way
   * "minimize all" leaves a user clicking every taskbar button to recover.
   */
  showDesktop() {
    this.stats.showDesktops += 1;
    const windows = [...this.host.frames.values()].filter(inWindowList);
    const anyUp = windows.some((e) => e.state !== WST_MIN);
    for (const entry of windows) {
      this.host.askState(entry.id, anyUp ? WST_MIN : WST_NORMAL);
    }
    this.peek(false);
    return anyUp ? "minimized" : "restored";
  }

  /** The client area of the window the open popup belongs to, or null. */
  #openBodyEl() {
    if (!this.open || !this.open.win) return null;
    const entry = this.host.get(this.open.win);
    return entry ? entry.win.bodyEl : null;
  }

  /**
   * HOW FAR THE OPEN POPUP REACHES PAST ITS WINDOW'S CLIENT AREA, in CSS px, 0 for none.
   *
   * The MAXIMUM over the four edges, because a menu raised near the top of a frame escapes upwards
   * and one raised near the bottom escapes downwards — a single edge would make the clause depend
   * on where the check happened to click.
   */
  #pastBody() {
    const body = this.#openBodyEl();
    if (!body || this.popup.hidden) return 0;
    const p = this.popup.getBoundingClientRect();
    const b = body.getBoundingClientRect();
    return Math.max(0, b.top - p.top, p.bottom - b.bottom, b.left - p.left, p.right - b.right);
  }

  report() {
    const groups = this.groups().map((g) => ({
      key: g.key,
      prog: g.prog,
      wins: g.wins.map((w) => w.id),
      state: (this.#buttonFor(g) || { dataset: {} }).dataset.state || "",
    }));
    return {
      ...this.stats,
      controls: shellControlsInForce(),
      height: TASKBAR_H,
      reserved: this.host.reserved,
      workArea: this.host.workArea(),
      /* THE SUPERBAR'S OWN BUTTONS, counted by the attribute and never by the band's child count:
       * a pinned program with no window is a band child and is not a window group. `pins` is the
       * other count. */
      buttons: this.band.querySelectorAll("[data-task-btn]").length,
      groups,
      topmost: this.topmost(),
      // THE CALLBACK IS NOT PART OF THE REPORT. `onDismiss` is a function, which `JSON.stringify`
      // drops silently — so a reader of the serialized report would see a key that is sometimes
      // absent for no stated reason. Named here instead.
      open: this.open ? { ...this.open, onDismiss: undefined } : null,
      popupKind: this.popup.dataset.popup || "0",
      /* WHERE THE POPUP IS AND WHERE THE ANCHOR WINDOW'S CLIENT AREA IS, both in client CSS
       * px, and how far the popup reaches past the bottom of that client area. A menu drawn into a
       * surface cannot have `pastBody > 0`: `.window-body` is `overflow: hidden`, so the clause
       * `menu-in-surface` breaks is read HERE and not off a screenshot. Null when nothing is open,
       * because a zero rect and no popup are not the same reading. */
      popupBox: this.popup.hidden ? null : rectOf(this.popup),
      anchorBody: this.#openBodyEl() ? rectOf(this.#openBodyEl()) : null,
      pastBody: this.#pastBody(),
      popupRows: [...this.popup.querySelectorAll(".shell-row")].map(
        (row) => row.querySelector(".shell-label")?.textContent || ""),
      thumbs: [...this.popup.querySelectorAll("[data-thumb-win]")].map((cell) => ({
        win: Number(cell.dataset.thumbWin),
        kind: cell.querySelector("canvas")?.dataset.thumb || "",
      })),
      /*
       * THE BAND AS A SCROLLER, so "is every button reachable" is a number and not a picture.
       * `over` is how far the content exceeds the box; `fits` is the whole claim. A button is in
       * `slots` whether it fits or not — the DOM always has them all, which is why a reading off
       * the DOM cannot answer the question.
       */
      band: {
        clientW: this.band.clientWidth,
        scrollW: this.band.scrollWidth,
        scrollLeft: this.band.scrollLeft,
        over: this.bandOverflow(),
        fits: this.bandOverflow() <= 1,
        minBtnW: TASK_BTN_MIN_W,
        // THE COMPUTED VALUE AND NOT THE CONTROL FLAG, because the flag says what was asked and
        // this says what the stylesheet did. `band-clips` is only a world if the two agree.
        overflowX: this.into.ownerDocument.defaultView
          ? this.into.ownerDocument.defaultView.getComputedStyle(this.band).overflowX
          : "",
        chevrons: this.chevrons.map((c) => ({
          dir: c.dataset.bandChev, shown: !c.hidden, enabled: !c.disabled,
        })),
      },
      slots: this.slots.map((slot, i) => {
        const chord = slotChord(i + 1);
        const box = slot.btn.getBoundingClientRect();
        const band = this.band.getBoundingClientRect();
        return {
          slot: i + 1,
          kind: slot.kind,
          key: slot.kind === "group" ? slot.group.key : slot.pin.label,
          accel: chord ? chord.label : "",
          inView: box.left >= band.left - 0.5 && box.right <= band.right + 0.5,
        };
      }),
      pins: this.band.querySelectorAll("[data-pin-btn]").length,
      pinned: this.pinnedRows().map((row) => ({ label: row.label, index: row.index })),
      tray: this.trayRows().map((row) => ({
        label: row.label, icon: row.icon, win: row.win, index: row.index, pid: row.pid,
      })),
      // THE LABELS THE MENUS PUBLISHED, read off the DOM and not off the chord table, because the
      // requirement is that the MENU shows the real accelerator — asserting the table against
      // itself would pass over a menu that printed nothing.
      accels: [...this.popup.querySelectorAll(".shell-accel")].map((el) => el.textContent),
      slotAccels: [...this.band.querySelectorAll("[aria-keyshortcuts]")]
        .map((el) => el.getAttribute("aria-keyshortcuts")),
      chords: { next: SWITCH_NEXT.label, prev: SWITCH_PREV.label, slots: SELECT_SLOTS },
      trustedChords: this.stats.trustedChords, syntheticChords: this.stats.syntheticChords,
      peeking: this.peeking,
      clock: this.clockEl.textContent,
      clockEpoch: Number(this.clockEl.dataset.epoch || 0),
    };
  }

  /** Stop the clock and take the bar down. A page that boots a second kernel builds a second shell
   *  and an interval nobody cleared keeps ticking against an element that has gone. */
  dispose() {
    clearInterval(this.clockTimer);
    clearTimeout(this.hoverTimer);
    /* THE WIRING GOES WITH THE ELEMENTS. Left behind, the host goes on calling `sync()` into a
     * detached band on every window-table change, and the WORK AREA stays `TASKBAR_H` shorter than
     * the desktop with no taskbar occupying it — so every maximized window is laid out against a
     * strip reserved for nothing. */
    const view = this.into.ownerDocument.defaultView;
    if (view && this.onViewportResize) view.removeEventListener("resize", this.onViewportResize);
    this.host.unwatch(this.watcher);
    this.host.useShell(null);
    this.host.reserve(0);
    this.el.remove();
    this.popup.remove();
    this.into.classList.remove("is-peeking");
  }
}
