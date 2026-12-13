// THE TOUCHSCREEN AS A DEVICE, and the one translator from a finger to the gestures this shell
// already has. Nothing below is a new interaction: a long press IS a right press, a one-finger
// drag IS a wheel, and a tap is left to the browser's own compatibility mouse events. The kernel
// and every process see exactly the records they see from a mouse, which is what makes "the same
// behaviour as the desktop" a structural claim rather than a promise kept by hand.
//
// THIS IS THE LAYER LINUX CALLS `libinput`, AND THE SPLIT IS ITS SPLIT. libinput does not invent a
// touch event for the toolkit: it translates a tap into BTN_LEFT, a two-finger drag into
// REL_WHEEL, and hands the stack pointer events it cannot tell from a mouse's
// <https://wayland.freedesktop.org/libinput/doc/latest/gestures.html>. The gesture vocabulary a
// toolkit adds on top — long press, slop, the drag threshold — is GTK's `GtkGestureLongPress` and
// `GtkGestureDrag`, and the numbers below are theirs.
//
// WHY A SEPARATE FILE AND NOT A BRANCH IN `winhost.mjs`: the decision is a total function over a
// sequence of samples, so it is checkable under plain node in milliseconds, and `src/wm/winhost.mjs`
// is not — it needs a document, a kernel and a window. `bench/m35-touch/probe.mjs` scores every
// branch of `TouchTrack` against synthetic sample streams; the page half only has to prove the
// wiring. Decision separated from execution, which is this repo's own rule.

/**
 * HOW LONG A FINGER MUST BE STILL BEFORE THE PRESS IS A RIGHT PRESS, in ms.
 *
 * CITED AND NOT MEASURED, because it is a platform convention rather than a property of this
 * machine: a number measured here would be this machine's reflexes and not a reader's. Both
 * toolkits a reader arrives from agree on 500 —
 * GTK's `gtk-long-press-time` <https://docs.gtk.org/gtk4/property.Settings.gtk-long-press-time.html>
 * and Android's `ViewConfiguration.getLongPressTimeout()`
 * <https://developer.android.com/reference/android/view/ViewConfiguration#getLongPressTimeout()>.
 */
export const LONG_PRESS_MS = 500;

/**
 * HOW FAR A FINGER MAY WANDER AND STILL BE HOLDING STILL, in CSS px — and the same distance that
 * turns a press into a drag. ONE number for both questions deliberately: a slop smaller than the
 * drag threshold leaves a band of movement that is neither a hold nor a drag, and a finger inside
 * it reaches nothing at all.
 *
 * GTK's `gtk-dnd-drag-threshold`, default 8
 * <https://docs.gtk.org/gtk4/property.Settings.gtk-dnd-drag-threshold.html>. Android's
 * `ViewConfiguration.getScaledTouchSlop()` is 8 dp, which is the same number in the same unit once
 * dp and CSS px are both "a pixel at a reference density".
 */
export const SLOP_PX = 8;

/**
 * THE SMALLEST A TARGET A FINGER MUST HIT MAY BE, in CSS px.
 *
 * WCAG 2.2 SC 2.5.5 Target Size (Enhanced): "at least 44 by 44 CSS pixels"
 * <https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html>. The 24 px of SC 2.5.8
 * (Minimum) is the AA floor and is not used here, because the targets this governs are RESIZE
 * GRIPS — a 4 px border a reader is expected to catch at the first attempt, measured at 4 and 6 px
 * on this skin (constraint 366).
 *
 * IT IS A HIT BOX AND NEVER A DRAWN SIZE. The grip grows under the frame rather than over it, so
 * the Aero edge a reader sees is unchanged and the ring the blur governor accounts is unchanged —
 * a grip drawn 44 px wide would put 44 px of opaque nothing over the glass.
 */
export const TARGET_MIN_PX = 44;

/**
 * THE SMALLEST A TARGET MAY BE WHERE THE ENHANCED FIGURE WOULD COST TOO MUCH, in CSS px.
 *
 * WCAG 2.2 SC 2.5.8 Target Size (Minimum): "at least 24 by 24 CSS pixels"
 * <https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html>. It is the AA floor where
 * `TARGET_MIN_PX` is the AAA one, and both are here because the resize grips need BOTH: a corner
 * gets the enhanced figure because it is the target a hand aims for, and an EDGE gets this one
 * because the enhanced figure on two opposing edges would eat 88 CSS px of a narrow window's client
 * area and a tap meant for a program would resize the window instead.
 *
 * IT IS NOT `TARGET_MIN_PX / 2`, AND THAT IS WHAT IT WAS FIRST. Half of 44 is 22, which is UNDER
 * this floor — so the edges were below the AA minimum while a comment beside them claimed they
 * cleared it. `bench/m35-touch/probe.py`'s own clause is what found it, by asserting the figure
 * against 24 rather than against the number the stylesheet had computed (constraint 371). Two cited
 * floors and no arithmetic between them is the shape that cannot drift like that.
 */
export const TARGET_MIN_AA_PX = 24;

/**
 * HOW MANY CSS PX OF FINGER TRAVEL MAKE ONE WHEEL NOTCH.
 *
 * DERIVED AND NOT CHOSEN: a notch is one LINE of content, and a touch scroll that moved content
 * faster or slower than the finger would be a scroll that does not track the hand. One notch per
 * line of travel is the identity that makes the content follow the finger 1:1, which is the one
 * property a touch scroll has that a wheel does not.
 *
 * WHAT A LINE IS WORTH IS NOT A CONSTANT AND IS NOT RESTATED HERE. It is the host's MEASURED text
 * cell height — `WinHost.cell.h`, from `measureCell` — and this module takes it as the `linePx`
 * argument, because a second copy is how the two come to disagree about what a notch is worth, and
 * the host is the side that owns the browser's unit (constraint 297). A named constant would be
 * worse than an argument here: the figure depends on the font the renderer actually got.
 */
export const SCROLL_UNIT_RATIO = 1;

/** What a sample stream has been decided to be. One of these, and never two at once. */
export const T_UNDECIDED = "undecided";
export const T_TAP = "tap";
export const T_LONG = "long";
export const T_SCROLL = "scroll";
export const T_PRESS_DRAG = "press-drag";

/**
 * ONE FINGER'S LIFE, as a reducer.
 *
 * The four decisions and the order they can be reached in:
 *
 *   down                     -> T_UNDECIDED
 *   move past SLOP_PX        -> T_SCROLL        (a one-finger drag scrolls, as it does everywhere)
 *   held LONG_PRESS_MS still -> T_LONG          (a right press: the menu)
 *   T_LONG then move         -> T_PRESS_DRAG    (the rubber band, the row drag, the paint stroke)
 *   up while T_UNDECIDED     -> T_TAP           (left to the compat mouse events; see `tapIsOurs`)
 *
 * WHY A LONG PRESS CAN BECOME A DRAG AND A SCROLL CANNOT BECOME ONE. A one-finger drag has to
 * scroll — it is the only scroll a finger has, and `src/wm/winhost.mjs`'s `#wheel` is the only
 * route a window has to one. That takes the press-drag away from the finger, and a press-drag is
 * not optional: it is the rubber band, a row dragged between two windows, and every stroke in
 * `paint`. Android resolves the same conflict the same way round — a list scrolls on a drag and
 * enters drag mode on a long press — and so does GNOME Files. So the long press is overloaded, and
 * the overload is resolved on MOVEMENT and not on time: lift without moving and it was a menu,
 * move and it was a grab.
 *
 * THE MENU IS RAISED ON THE LIFT AND NOT AT THE THRESHOLD, and the alternative was written first.
 * Firing at the threshold means a hold that then moves has already raised a menu the promotion has
 * to take back down — a dismissal path, a second state bit, and a popup that flickers up under a
 * finger that was reaching for a drag. Waiting for the lift costs a reader no feedback during the
 * hold, which is real; Windows draws a ring there and this shell has nothing to draw one with. It
 * is the cheaper of the two, and it is also what Windows itself does with the MENU: press-and-hold
 * raises it on release. So `tick` MARKS the hold and `end` is what the host acts on.
 *
 * TIME ARRIVES AS AN ARGUMENT AND IS NEVER READ HERE. `performance.now()` inside this module would
 * make the stream above untestable — a probe cannot hold a finger still for 500 ms of real time
 * without being 500 ms slower per case — and constraint 72's rule about the trace ring is the same
 * rule: a pure function does not read a clock.
 */
export class TouchTrack {
  /** `x`/`y` in CSS px, `t` in ms from any monotonic source the caller keeps. */
  constructor(x, y, t, opts = {}) {
    this.x0 = x;
    this.y0 = y;
    this.t0 = t;
    this.x = x;
    this.y = y;
    this.t = t;
    this.kind = T_UNDECIDED;
    this.longPressMs = Number.isFinite(opts.longPressMs) ? opts.longPressMs : LONG_PRESS_MS;
    this.slopPx = Number.isFinite(opts.slopPx) ? opts.slopPx : SLOP_PX;
    /** Where the last scroll delta was taken from, so a stream of moves is a stream of notches and
     *  not one ever-growing one. Reset on every `move` that scrolls. */
    this.sx = x;
    this.sy = y;
  }

  /** Furthest the finger has been from where it landed, in CSS px. Not the path length: a finger
   *  that wanders out and back has not held still, and a total-distance test would read it as a
   *  hold that never moved. */
  #travel(x, y) {
    const dx = x - this.x0;
    const dy = y - this.y0;
    return Math.sqrt(dx * dx + dy * dy);
  }

  /**
   * TIME PASSED WITH THE FINGER DOWN. Returns `T_LONG` the one time it crosses the threshold, and
   * null otherwise, so a caller polling on a timer cannot mark one hold twice.
   *
   * MARKING IS ALL IT DOES. The right press is `end`'s, for the reason the class comment gives.
   */
  tick(t) {
    this.t = t;
    if (this.kind !== T_UNDECIDED) return null;
    if (t - this.t0 < this.longPressMs) return null;
    this.kind = T_LONG;
    return T_LONG;
  }

  /**
   * THE FINGER MOVED. Returns what the caller must do with it:
   *
   *   `{ kind: T_UNDECIDED }`                      inside the slop: nothing yet
   *   `{ kind: T_SCROLL, dx, dy }`                 CSS px to turn into notches, since the last one
   *   `{ kind: T_PRESS_DRAG, promote: true, px, py, x, y }` the hold became a grab: press at px/py
   *   `{ kind: T_PRESS_DRAG, x, y }`               already a grab: just a move
   *
   * `promote` IS TRUE EXACTLY ONCE PER TRACK. The press the host has to synthesise is the one the
   * browser never sent, and sending it twice gives a program two downs for one finger — which
   * `src/kernel/wins.mjs`'s pointer record reads as a second gesture (constraint 244).
   */
  move(x, y, t) {
    this.t = t;
    const far = this.#travel(x, y) >= this.slopPx;
    if (this.kind === T_UNDECIDED) {
      if (!far) { this.x = x; this.y = y; return { kind: T_UNDECIDED }; }
      this.kind = T_SCROLL;
    }
    if (this.kind === T_LONG) {
      if (!far) { this.x = x; this.y = y; return { kind: T_LONG }; }
      this.kind = T_PRESS_DRAG;
      this.x = x; this.y = y;
      /* THE PRESS IS AT WHERE THE FINGER LANDED AND NOT AT WHERE IT IS NOW. A rubber band anchors
       * on the press, so a band whose press was reported at the first move past the slop is a band
       * 8 px short in both axes — and a row drag would pick up whatever is under the finger after
       * it moved rather than what it was held on. */
      return { kind: T_PRESS_DRAG, promote: true, px: this.x0, py: this.y0, x, y };
    }
    if (this.kind === T_PRESS_DRAG) {
      this.x = x; this.y = y;
      return { kind: T_PRESS_DRAG, x, y };
    }
    // T_SCROLL. The delta is since the LAST notch and never since the press.
    const dx = x - this.sx;
    const dy = y - this.sy;
    this.sx = x; this.sy = y;
    this.x = x; this.y = y;
    return { kind: T_SCROLL, dx, dy };
  }

  /**
   * THE FINGER LIFTED. Returns the decision the stream ended on.
   *
   * `tapIsOurs` IS THE FIELD THE HOST ACTS ON, and it is false for a tap. MEASURED, and it is the
   * reason this module does not emit a press for one: a tap delivers `mousedown` with
   * `event.detail` already set — 1 then 2 for a double tap — and `WinHost`'s `mousedown` listener
   * turns that into `WPTR_CLICK2`. A press synthesised here would be a SECOND down for the same
   * finger and would carry no count, so a double tap would stop opening anything. A committed drag
   * delivers no compat mouse events at all, which is what makes the split safe
   * (`bench/m35-touch/`, constraint 365).
   */
  end(t) {
    this.t = t;
    /* THE THRESHOLD IS RE-TESTED HERE, AND `tick` IS THEREFORE AN OPTIMISATION RATHER THAN A
     * REQUIREMENT. Without this line a hold is a right press only if the host's `setTimeout`
     * actually ran, so a main thread blocked across the whole hold turns a context menu into a tap
     * — silently, and on exactly the machine this OS is built for: the kernel is a Worker
     * precisely because the main thread takes long tasks (constraint 3). `tick` still earns its
     * keep, because `move` needs the track already marked to promote a hold into a grab.
     * (constraint 374) */
    if (this.kind === T_UNDECIDED && t - this.t0 >= this.longPressMs) this.kind = T_LONG;
    if (this.kind === T_UNDECIDED) this.kind = T_TAP;
    return {
      kind: this.kind,
      tapIsOurs: this.kind !== T_TAP,
      /* THE ONE THING THE HOST HAS TO DO ON A LIFT, and it is true for exactly one of the five
       * decisions: a hold that never moved is a right press, synthesised at the LANDING point. A
       * scroll and a press-drag have already had their events; a tap is the browser's. */
      rightPress: this.kind === T_LONG,
      px: this.x0,
      py: this.y0,
      x: this.x,
      y: this.y,
    };
  }
}

/**
 * CSS PX OF FINGER TRAVEL -> THE `deltaX`/`deltaY` OF A WHEEL EVENT.
 *
 * SIGN INVERTED, and that is the whole of this function. A finger dragging UP moves the content up,
 * which is a scroll DOWN — the same inversion every touch platform makes and the one thing a caller
 * gets wrong by hand. `linePx` is the host's measured cell height (`WinHost.cell.h`), passed
 * rather than imported for the reason `SCROLL_UNIT_RATIO` gives.
 */
export function wheelDeltaFor(dx, dy, linePx) {
  const px = Number.isFinite(linePx) && linePx > 0 ? linePx : 1;
  return {
    deltaX: -dx * SCROLL_UNIT_RATIO,
    deltaY: -dy * SCROLL_UNIT_RATIO,
    // The notch count the host's own `wheelUnits` would arrive at, published so a clause can assert
    // the conversion rather than the pixels.
    lines: { x: (-dx * SCROLL_UNIT_RATIO) / px, y: (-dy * SCROLL_UNIT_RATIO) / px },
  };
}

/**
 * IS THIS A TOUCHSCREEN, AND IS IT THE READER'S ONLY POINTER?
 *
 * TWO QUESTIONS AND BOTH ARE ASKED, because a laptop with a touchscreen is not a phone: it has a
 * trackpad, hover works, and growing its resize grips to 44 px would take 44 px of glass away from
 * a reader who never touches the screen. `pointer: coarse` alone is true on that laptop;
 * `any-pointer: fine` is what says a precise pointer also exists.
 *
 * NOT `navigator.maxTouchPoints`, and not a user-agent string. A touch-capable device whose reader
 * is using a mouse reports touch points all the same, and `(pointer: coarse)` is the only query
 * that answers about the PRIMARY pointer — which is the one whose size the targets have to suit
 * <https://drafts.csswg.org/mediaqueries-4/#pointer>.
 *
 * TAKES THE WINDOW, so a probe can score both worlds in one document without a reload.
 */
export function isCoarsePrimary(view = globalThis) {
  const mm = view && typeof view.matchMedia === "function"
    ? (q) => view.matchMedia(q).matches
    : null;
  if (!mm) return false;
  return mm("(pointer: coarse)") && !mm("(any-pointer: fine)");
}

/**
 * IS THIS WORK AREA TOO SMALL TO FLOAT A WINDOW AT ALL?
 *
 * THE PHONE TEST. It is a question about the SCREEN and not about any one window, and the first
 * version of it asked about the window — "does the box this window requested fit?" — which was
 * wrong in a way a phone could never show. `scripts/check.py --only m16` found it: m16 drives a real
 * resize grip at four frame sizes on a 1280x820 desktop, and one of those sizes is deliberately
 * BIGGER than the desktop. Under a per-window test that window was mapped maximized,
 * `.is-maximized .window-grip` is `display: none`, and all four sizes came back identical — 46
 * expectations and the whole of M16's subject, taken out by a mobile layout rule (constraint 372).
 *
 * A DESKTOP READER WHO ASKS FOR A WINDOW BIGGER THAN THE SCREEN GETS IT CLAMPED, which is what
 * `clampBox` has always done and is the correct answer. Maximizing is for the reader who has no
 * room for a floating window AT ALL, and that is a property of the device.
 *
 * THE TWO TERMS ARE THE PAGE'S OWN AND NOTHING NEW IS INVENTED. A default frame is `DEFAULT_W` x
 * `DEFAULT_H` and `MIN_VISIBLE` is how much of a caption `clampBox` guarantees stays grabbable — so
 * "the work area cannot hold a default window plus the margin that makes it reachable" is the
 * condition spelled in the constants that already decide both. On this skin it answers at 632 x 432
 * CSS px, which puts every phone in portrait AND in landscape inside it and every tablet and
 * desktop outside: 390x804 fills, 844x350 (the same phone turned sideways) fills, 1024x1326 floats.
 * Material 3's compact window class ends at 600 dp
 * <https://m3.material.io/foundations/layout/applying-layout/window-size-classes>, which brackets
 * the width term rather than setting it.
 *
 * BOTH AXES, AND THE SECOND ONE IS NOT SYMMETRY FOR ITS OWN SAKE. A landscape phone is 844 CSS px
 * wide and about 350 tall: it passes any width test ever written and still cannot show a 360 px
 * window below a 48 px origin.
 *
 * IT DECIDES NOTHING ABOUT INPUT. A tablet wide enough to float windows still needs the long press
 * and the touch scroll, which is why `isCoarsePrimary` is a separate question asked separately — and
 * a narrow BROWSER WINDOW on a desktop gets the phone layout and keeps its mouse, which is correct
 * rather than a side effect.
 */
export function screenMustFill(workArea, defaultW, defaultH, minVisible) {
  if (!workArea) return false;
  const w = Number.isFinite(workArea.w) ? workArea.w : 0;
  const h = Number.isFinite(workArea.h) ? workArea.h : 0;
  // A WORK AREA OF ZERO IS NOT A SMALL ONE. A `Win` built before its desktop is laid out really
  // does measure {w: 0, h: 0} (`src/wm/window.mjs`'s `clampBox` says so), and reading that as "the
  // screen is tiny" would maximize every window on every host for one frame.
  if (!(w > 0) || !(h > 0)) return false;
  return w < defaultW + minVisible || h < defaultH + minVisible;
}

/**
 * A HOLD ON A PIECE OF PAGE-SIDE CHROME, DISPATCHED AS A RIGHT PRESS ON THE ELEMENT ITSELF.
 *
 * THE ONLY DOM-TOUCHING FUNCTION IN THIS FILE, and it reaches the DOM strictly when CALLED — never
 * at module load — which is what keeps `bench/m35-touch/probe.mjs` able to import this module under
 * plain node. Do not move a DOM read into module scope or that gate stops running.
 *
 * WHY IT IS SEPARATE FROM `WinHost.#wireTouch` RATHER THAN THE SAME CODE. A window BODY owes a
 * finger four gestures — scroll, press-drag, the suppression that keeps a committed scroll from
 * also posting `WPTR_MOVE`, and the menu — and it dispatches at a VIEWPORT POINT through
 * `elementFromPoint`, because the listener that matters is the canvas inside the body and not the
 * body. The caption and a taskbar button owe exactly ONE gesture and own their own listener, so
 * they dispatch ON THEMSELVES. Folding them together would mean a parameter that tells the two
 * cases apart, which `~/.claude/rules/code-design.md` calls the signal to split.
 *
 * WHAT IS SHARED IS THE DECISION, and that is the part that must not have two definitions:
 * `TouchTrack` says what a hold is, so the caption, the taskbar and a window body cannot disagree
 * about 500 ms or 8 px. The fire-on-LIFT rule is `TouchTrack`'s too (constraint 367).
 *
 * THE CAPTION'S DRAG IS ALREADY RUNNING WHEN THIS FIRES, and that is why the press is safe to send.
 * `Win`'s caption `pointerdown` starts a drag for any non-right button, so a held finger has an
 * open drag — but `pointerup` precedes `touchend`, so the drag has ENDED by the time `onHold` runs,
 * and a hold that never moved past the slop armed no snap. (constraint 373)
 *
 * @param el      the element whose own `pointerdown` handler reads `button === 2`
 * @param onHold  called after the synthesised press, for accounting. MAY be omitted
 * @returns a function that unwires the three listeners
 */
export function wireLongPress(el, onHold = null) {
  let track = null;
  let timer = 0;
  const clearTimer = () => { if (timer) { clearTimeout(timer); timer = 0; } };

  const start = (e) => {
    if (e.touches.length !== 1) { clearTimer(); track = null; return; }
    const t = e.touches[0];
    track = new TouchTrack(t.clientX, t.clientY, e.timeStamp);
    clearTimer();
    timer = setTimeout(() => {
      timer = 0;
      if (track) track.tick(track.t0 + track.longPressMs);
    }, track.longPressMs);
  };

  const move = (e) => {
    if (!track || e.touches.length !== 1) return;
    const t = e.touches[0];
    /* A WANDER PAST THE SLOP IS NOT A HOLD, and the timer goes with it. `TouchTrack` would answer
     * `T_SCROLL` here; this element has no scroll to give, so the decision is simply dropped and
     * the browser keeps whatever gesture it was making — on the caption that is the drag already
     * in flight, on the taskbar band it is the pan `touch-action: pan-x` allows. */
    const got = track.move(t.clientX, t.clientY, e.timeStamp);
    if (got.kind !== T_UNDECIDED && got.kind !== T_LONG) { clearTimer(); track = null; }
  };

  const end = (e) => {
    clearTimer();
    if (!track) return;
    const got = track.end(e.timeStamp);
    track = null;
    if (!got.rightPress) return;
    /* BOTH `pointerdown` AND `contextmenu` ARE REFUSED BY THE READERS ALREADY, so only the press
     * is needed: `Win`'s caption handler and `Taskbar`'s button handler both key on `pointerdown`
     * with `button === 2` (constraint 279), and neither reads `mousedown`. Sending a `mousedown`
     * too would be a second delivery of one gesture, which is the defect those two files' own
     * comments say they split the listeners to avoid. */
    const view = el.ownerDocument.defaultView;
    el.dispatchEvent(new view.PointerEvent("pointerdown", {
      bubbles: true, cancelable: true, composed: true,
      clientX: got.px, clientY: got.py, button: 2, buttons: 2, detail: 1,
      pointerId: 1, pointerType: "touch", isPrimary: true,
    }));
    el.dispatchEvent(new view.PointerEvent("pointerup", {
      bubbles: true, cancelable: true, composed: true,
      clientX: got.px, clientY: got.py, button: 2, buttons: 0, detail: 1,
      pointerId: 1, pointerType: "touch", isPrimary: true,
    }));
    if (onHold) onHold({ x: got.px, y: got.py });
  };

  const cancel = () => { clearTimer(); track = null; };

  el.addEventListener("touchstart", start, { passive: true });
  el.addEventListener("touchmove", move, { passive: true });
  el.addEventListener("touchend", end, { passive: true });
  el.addEventListener("touchcancel", cancel, { passive: true });
  return () => {
    clearTimer();
    el.removeEventListener("touchstart", start);
    el.removeEventListener("touchmove", move);
    el.removeEventListener("touchend", end);
    el.removeEventListener("touchcancel", cancel);
  };
}

/**
 * THE MODULE'S OWN AUDIT, run at load for `src/abi.mjs`'s `selfTest`'s reason: a threshold table
 * that disagrees with itself must not load at all.
 */
export function selfTest() {
  const fail = [];
  if (!(SLOP_PX > 0)) fail.push("the slop must be positive or a press is a drag at once");
  if (!(LONG_PRESS_MS > 0)) fail.push("the long press must take time");
  if (!(TARGET_MIN_PX >= TARGET_MIN_AA_PX)) {
    fail.push("the enhanced target floor is under the AA minimum, which inverts the two");
  }
  if (!(TARGET_MIN_AA_PX >= 24)) {
    fail.push("the AA target floor is under WCAG 2.5.8's 24 CSS px");
  }
  // A TAP IS NEVER OURS AND A DRAG ALWAYS IS. The one invariant the host's wiring rests on: it
  // decides whether to synthesise a press off this field alone.
  const tap = new TouchTrack(10, 10, 0);
  if (tap.end(100).tapIsOurs !== false) fail.push("a tap must be left to the compat mouse events");
  const drag = new TouchTrack(10, 10, 0);
  drag.move(10 + SLOP_PX, 10, 16);
  if (drag.end(100).tapIsOurs !== true) fail.push("a committed drag must not also be a tap");
  // THE SLOP IS A FLOOR AND NOT A CEILING: exactly SLOP_PX commits, which is the edge a
  // `>` would move by one pixel and nothing would notice.
  const edge = new TouchTrack(0, 0, 0);
  if (edge.move(SLOP_PX - 1, 0, 8).kind !== T_UNDECIDED) fail.push("inside the slop decided early");
  if (edge.move(SLOP_PX, 0, 16).kind !== T_SCROLL) fail.push("the slop edge did not commit");
  // A HOLD FIRES ONCE. A caller polling at 60 Hz must not raise a menu per frame.
  const hold = new TouchTrack(0, 0, 0);
  if (hold.tick(LONG_PRESS_MS - 1) !== null) fail.push("the hold fired early");
  if (hold.tick(LONG_PRESS_MS) !== T_LONG) fail.push("the hold did not fire at the threshold");
  if (hold.tick(LONG_PRESS_MS + 500) !== null) fail.push("the hold fired twice");
  // AND THE PROMOTION IS ONCE TOO, with the press at the LANDING point.
  const grab = new TouchTrack(100, 100, 0);
  if (grab.tick(LONG_PRESS_MS) !== T_LONG) fail.push("the hold did not mark");
  const first = grab.move(100 + SLOP_PX, 140, 600);
  if (first.promote !== true) fail.push("the hold did not promote to a press-drag");
  if (first.px !== 100 || first.py !== 100) fail.push("the synthesised press is not at the landing point");
  if (grab.move(120, 180, 620).promote) fail.push("the press-drag promoted twice");
  // A SCROLL NEVER BECOMES A GRAB, however long the finger stays down afterwards.
  const scrolled = new TouchTrack(0, 0, 0);
  scrolled.move(0, SLOP_PX, 16);
  if (scrolled.tick(LONG_PRESS_MS * 4) !== null) fail.push("a scroll became a long press");
  // THE SCROLL DELTA IS SINCE THE LAST NOTCH. Two equal moves must report equal deltas; a delta
  // taken from the press grows without bound and the content accelerates away from the finger.
  const notches = new TouchTrack(0, 0, 0);
  notches.move(0, 20, 16);
  const second = notches.move(0, 40, 32);
  if (Math.abs(second.dy - 20) > 1e-9) fail.push("the scroll delta is cumulative, not per notch");
  // THE WHEEL SIGN. A finger moving up scrolls down.
  if (!(wheelDeltaFor(0, -10, 10).deltaY > 0)) fail.push("a finger up must scroll down");
  /* THE PHONE TEST, AND THE FOUR DEVICES IT HAS TO SEPARATE. The skin's own figures are passed in
   * rather than imported, so this audit is about the FUNCTION and `src/wm/winhost.mjs` is where the
   * terms come from — which is what keeps one definition of each. */
  const fill = (area) => screenMustFill(area, 560, 360, 72);
  if (fill({ w: 390, h: 804 }) !== true) fail.push("a portrait phone was not told to fill");
  if (fill({ w: 844, h: 350 }) !== true) fail.push("a landscape phone was not told to fill");
  if (fill({ w: 1024, h: 1326 }) !== false) fail.push("a tablet was told to fill");
  if (fill({ w: 1280, h: 780 }) !== false) fail.push("a desktop was told to fill");
  // THE REGRESSION THAT EARNED THIS SHAPE: m16's desktop is 1280x820 and one of the four window
  // sizes it drives is BIGGER than the desktop. The screen is what is asked about, so the size of
  // any one window cannot reach this answer (constraint 372).
  if (fill({ w: 1264, h: 780 }) !== false) fail.push("m16's own desktop was told to fill");
  if (screenMustFill({ w: 0, h: 0 }, 560, 360, 72) !== false) {
    fail.push("an unlaid-out desktop read as a small screen");
  }
  // A HOLD THAT NEVER MOVED IS A RIGHT PRESS, AND NOTHING ELSE IS. The host branches on this one
  // field, so all five decisions are asserted against it rather than the one that must be true.
  const held = new TouchTrack(5, 7, 0);
  held.tick(LONG_PRESS_MS);
  const lift = held.end(LONG_PRESS_MS + 20);
  if (lift.rightPress !== true) fail.push("a hold did not end as a right press");
  if (lift.px !== 5 || lift.py !== 7) fail.push("the right press is not at the landing point");
  if (new TouchTrack(0, 0, 0).end(10).rightPress !== false) fail.push("a tap became a right press");
  const scrolledUp = new TouchTrack(0, 0, 0);
  scrolledUp.move(0, 40, 16);
  if (scrolledUp.end(30).rightPress !== false) fail.push("a scroll became a right press");
  const grabbed = new TouchTrack(0, 0, 0);
  grabbed.tick(LONG_PRESS_MS);
  grabbed.move(0, 40, LONG_PRESS_MS + 10);
  if (grabbed.end(LONG_PRESS_MS + 50).rightPress !== false) {
    fail.push("a hold that became a grab also raised a menu");
  }
  if (fail.length) throw new Error(`src/wm/touch.mjs selfTest: ${fail.join("; ")}`);
  return true;
}

selfTest();
