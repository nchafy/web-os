// the touchscreen as A DEVICE, and the one translator from a finger to the gestures this shell
// already has. Nothing below is a new interaction: a long press IS a right press, a one-finger
// drag IS a wheel, and a tap is left to the browser's own compatibility mouse events. The kernel
// and every process see exactly the records they see from a mouse, which is what makes "the same
// behaviour as the desktop" a structural claim rather than a promise kept by hand.
//
// this is the layer linux calls `libinput`, and the split is its split. libinput does not invent a
// touch event for the toolkit: it translates a tap into BTN_LEFT, a two-finger drag into
// REL_WHEEL, and hands the stack pointer events it cannot tell from a mouse's
// <https://wayland.freedesktop.org/libinput/doc/latest/gestures.html>. The gesture vocabulary a
// toolkit adds on top — long press, slop, the drag threshold — is GTK's `GtkGestureLongPress` and
// `GtkGestureDrag`, and the numbers below are theirs.
//
// WHY A separate file and NOT A branch in `winhost.mjs`: the decision is a total function over a
// sequence of samples, so it is checkable under plain node in milliseconds, and
// `src/wm/winhost.mjs`
// is not — it needs a document, a kernel and a window. `bench/m35-touch/probe.mjs` scores every
// branch of `TouchTrack` against synthetic sample streams; the page half only has to prove the
// wiring. Decision separated from execution, which is this repo's own rule.

/**
 * How long A finger MUST be still before the press is A right press, in ms.
 *
 * Cited and NOT measured, because it is a platform convention rather than a property of this
 * machine: a number measured here would be this machine's reflexes and not a reader's. Both
 * toolkits a reader arrives from agree on 500 —
 * GTK's `gtk-long-press-time`
 * <https://docs.gtk.org/gtk4/property.Settings.gtk-long-press-time.html>
 * and Android's `ViewConfiguration.getLongPressTimeout()`
 * <https://developer.android.com/reference/android/view/ViewConfiguration#getLongPressTimeout()>.
 */
export const LONG_PRESS_MS = 500;

/**
 * How far A finger MAY wander and still be holding still, in CSS px — and the same distance that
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
 * The smallest A TARGET A finger MUST hit MAY be, in CSS px.
 *
 * WCAG 2.2 SC 2.5.5 Target Size (Enhanced): "at least 44 by 44 CSS pixels"
 * <https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html>. The 24 px of SC 2.5.8
 * (Minimum) is the AA floor and is not used here, because the targets this governs are RESIZE
 * GRIPS — a 4 px border a reader is expected to catch at the first attempt, measured at 4 and 6 px
 * on this skin (constraint 366).
 *
 * It is A hit box and never A drawn size. The grip grows under the frame rather than over it, so
 * the Aero edge a reader sees is unchanged and the ring the blur governor accounts is unchanged —
 * a grip drawn 44 px wide would put 44 px of opaque nothing over the glass.
 */
export const TARGET_MIN_PX = 44;

/**
 * The smallest A target MAY be where the enhanced figure would cost too much, in CSS px.
 *
 * WCAG 2.2 SC 2.5.8 Target Size (Minimum): "at least 24 by 24 CSS pixels"
 * <https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html>. It is the AA floor where
 * `TARGET_MIN_PX` is the AAA one, and both are here because the resize grips need BOTH: a corner
 * gets the enhanced figure because it is the target a hand aims for, and an EDGE gets this one
 * because the enhanced figure on two opposing edges would eat 88 CSS px of a narrow window's client
 * area and a tap meant for a program would resize the window instead.
 *
 * It is NOT `TARGET_MIN_PX / 2`, and that is what it was first. Half of 44 is 22, which is UNDER
 * this floor — so the edges were below the AA minimum while a comment beside them claimed they
 * cleared it. `bench/m35-touch/probe.py`'s own clause is what found it, by asserting the figure
 * against 24 rather than against the number the stylesheet had computed (constraint 371). Two cited
 * floors and no arithmetic between them is the shape that cannot drift like that.
 */
export const TARGET_MIN_AA_PX = 24;

/**
 * How many CSS px of finger travel make one wheel notch.
 *
 * Derived and NOT chosen: a notch is one LINE of content, and a touch scroll that moved content
 * faster or slower than the finger would be a scroll that does not track the hand. One notch per
 * line of travel is the identity that makes the content follow the finger 1:1, which is the one
 * property a touch scroll has that a wheel does not.
 *
 * WHAT A line is worth is NOT A constant and is NOT restated here. It is the host's MEASURED text
 * cell height — `WinHost.cell.h`, from `measureCell` — and this module takes it as the `linePx`
 * argument, because a second copy is how the two come to disagree about what a notch is worth, and
 * the host is the side that owns the browser's unit (constraint 297). A named constant would be
 * worse than an argument here: the figure depends on the font the renderer actually got.
 */
export const SCROLL_UNIT_RATIO = 1;

/**
 * How long after one tap a second one is still the same gesture, in ms, measured press to press.
 *
 * Windows' `GetDoubleClickTime()`, whose default is 500
 * <https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getdoubleclicktime>. The
 * surface this OS presents is Windows 7's, so its own figure is the one to borrow. GTK's
 * `gtk-double-click-time` is 400
 * <https://docs.gtk.org/gtk4/property.Settings.gtk-double-click-time.html> and Android's
 * `ViewConfiguration.getDoubleTapTimeout()` is 300
 * <https://developer.android.com/reference/android/view/ViewConfiguration#getDoubleTapTimeout()>;
 * both are tighter and both are rejected, because a finger aiming at an icon is slower than a mouse
 * already resting on it. The most generous CITED figure is taken rather than a wider one invented
 * for a finger, which is the rule the two target floors are under as well.
 *
 * The distance is `DOUBLE_TAP_SLOP_PX` and is a second constant deliberately. It was `SLOP_PX`,
 * on the claim that Android answers both questions with its touch slop; it does not, and that
 * constant's own docstring carries the two figures and what the conflation cost a reader.
 */
export const DOUBLE_TAP_MS = 500;

/**
 * How far apart the two taps of A double tap MAY land, in CSS px.
 *
 * IT IS NOT `SLOP_PX`, AND IT WAS, WHICH IS WHY IT IS SPELLED SEPARATELY. The two answer different
 * questions and the platforms that supply them say so in as many words. Android's
 * `getScaledTouchSlop()` is "Distance in pixels a touch can wander before we think the user is
 * scrolling"
 * <https://developer.android.com/reference/android/view/ViewConfiguration#getScaledTouchSlop()>,
 * and that one IS 8. `getScaledDoubleTapSlop()` is "Distance in pixels between the first touch and
 * second touch to still be considered a double tap"
 * <https://developer.android.com/reference/android/view/ViewConfiguration#getScaledDoubleTapSlop()>
 * and it is a different figure: `DOUBLE_TAP_SLOP = 100` dips, against `TOUCH_SLOP = 8`, in
 * `ViewConfiguration.java`
 * <https://android.googlesource.com/platform/frameworks/base/+/refs/tags/android-14.0.0_r1/core/java/android/view/ViewConfiguration.java#214>.
 *
 * WHAT THE ONE-NUMBER VERSION COST. `TapCounter`'s docstring claimed Android answered both questions
 * with its touch slop, citing `DOUBLE_TAP_TOUCH_SLOP = TOUCH_SLOP`
 * (`ViewConfiguration.java:195`) — a real constant, and the wrong one: it bounds how far the SECOND
 * TAP ITSELF may wander, not how far the second tap may land from the first. So a reader's two taps
 * had to land inside 8 CSS px of each other to count as a double, which is a mouse's accuracy and
 * not a hand's, and on a phone nothing a reader double-tapped opened. A long press still raised its
 * menu, so the shell looked alive and only the open was dead.
 *
 * 12.5x `SLOP_PX` IS WIDER THAN A DESKTOP ICON, and that is answered where the targets are known
 * rather than by shrinking this. The desktop grid's pitch is 86 CSS px (`src/bin/files.mjs`'s
 * `DESKTOP_VIEW.cellW` 80 plus `CELL_GAP` 6), so two taps this far apart can straddle two icons —
 * and `files` activates whatever row the SECOND press landed on, which would open a neighbour from
 * one tap each on two icons. Android has the same figure and not the same defect because its
 * `GestureDetector` is per-`View`: both taps are the same target by construction. The equivalent
 * scoping here is the item, and the item is the program's, so `src/bin/files.mjs` requires the two
 * presses to resolve to the SAME row before it opens one. A narrower distance here would be the
 * same guard expressed as a number that only approximately holds. (constraint 478)
 */
export const DOUBLE_TAP_SLOP_PX = 100;

/** What a sample stream has been decided to be. One of these, and never two at once. */
export const T_UNDECIDED = "undecided";
export const T_TAP = "tap";
export const T_LONG = "long";
export const T_SCROLL = "scroll";
export const T_PRESS_DRAG = "press-drag";

/**
 * One finger's LIFE, as a reducer.
 *
 * The four decisions and the order they can be reached in:
 *
 *   down                     -> T_UNDECIDED
 *   move past SLOP_PX        -> T_SCROLL        (a one-finger drag scrolls, as it does everywhere)
 *   held LONG_PRESS_MS still -> T_LONG          (a right press: the menu)
 *   T_LONG then move         -> T_PRESS_DRAG    (the rubber band, the row drag, the paint stroke)
 *   up while T_UNDECIDED     -> T_TAP           (left to the compat mouse events; see `tapIsOurs`)
 *
 * WHY A long press can become A drag and A scroll cannot become one. A one-finger drag has to
 * scroll — it is the only scroll a finger has, and `src/wm/winhost.mjs`'s `#wheel` is the only
 * route a window has to one. That takes the press-drag away from the finger, and a press-drag is
 * not optional: it is the rubber band, a row dragged between two windows, and every stroke in
 * `paint`. Android resolves the same conflict the same way round — a list scrolls on a drag and
 * enters drag mode on a long press — and so does GNOME Files. So the long press is overloaded, and
 * the overload is resolved on MOVEMENT and not on time: lift without moving and it was a menu,
 * move and it was a grab.
 *
 * The menu is raised on the lift and NOT at the threshold, and the alternative was written first.
 * Firing at the threshold means a hold that then moves has already raised a menu the promotion has
 * to take back down — a dismissal path, a second state bit, and a popup that flickers up under a
 * finger that was reaching for a drag. Waiting for the lift costs a reader no feedback during the
 * hold, which is real; Windows draws a ring there and this shell has nothing to draw one with. It
 * is the cheaper of the two, and it is also what Windows itself does with the MENU: press-and-hold
 * raises it on release. So `tick` MARKS the hold and `end` is what the host acts on.
 *
 * Time arrives as an argument and is never read here. `performance.now()` inside this module would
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
   * Time passed with the finger down. Returns `T_LONG` the one time it crosses the threshold, and
   * null otherwise, so a caller polling on a timer cannot mark one hold twice.
   *
   * Marking is all it does. The right press is `end`'s, for the reason the class comment gives.
   */
  tick(t) {
    this.t = t;
    if (this.kind !== T_UNDECIDED) return null;
    if (t - this.t0 < this.longPressMs) return null;
    this.kind = T_LONG;
    return T_LONG;
  }

  /**
   * The finger moved. Returns what the caller must do with it:
   *
   *   `{ kind: T_UNDECIDED }`                      inside the slop: nothing yet
   *   `{ kind: T_SCROLL, dx, dy }`                 CSS px to turn into notches, since the last one
   *   `{ kind: T_PRESS_DRAG, promote: true, px, py, x, y }` the hold became a grab: press at px/py
   *   `{ kind: T_PRESS_DRAG, x, y }`               already a grab: just a move
   *
   * `promote` is true exactly once per track. The press the host has to synthesise is the one the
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
      /* The press is at where the finger landed and NOT at where it is now. A rubber band anchors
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
   * The finger lifted. Returns the decision the stream ended on.
   *
   * `tapIsOurs` is the field the host acts on, and it is false for a tap. MEASURED, and it is the
   * reason this module does not emit a press for one: a tap delivers `mousedown` and `WinHost`'s
   * `mousedown` listener turns it into a down record. A press synthesised here would be a SECOND
   * down for the same finger. A committed drag delivers no compat mouse events at all, which is
   * what makes the split safe (`bench/m35-touch/`, constraint 365).
   *
   * What the compat press does not carry everywhere is the COUNT, and this docstring said it did.
   * Blink sets `event.detail` to 1 then 2 across a double tap, which is where that came from;
   * WebKit leaves it at 1 for every tap however the two are spaced, so on iOS no double tap ever
   * opened anything (constraint 390). `TapCounter` below is what answers that, and it answers it as
   * a FLOOR rather than as a replacement — the count is still the browser's wherever the browser
   * has one, which is what keeps constraint 300 true as written.
   */
  end(t) {
    this.t = t;
    /* The threshold is re-Tested here, AND `tick` is therefore an optimisation rather than A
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
      /* The one thing the host has to do on A LIFT, and it is true for exactly one of the five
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
 * How many taps in a row the finger has made at one place, as a reducer.
 *
 * It exists because the compat click count is not a fact every engine publishes. Blink sets
 * `mousedown.detail` to 1 then 2 across a double tap and WebKit leaves it at 1, so a shell that
 * reads only the event opens a row on a double tap in one engine and in the other never opens one
 * at all — which is what a reader on iOS Safari reported, and the Chrome gate could not see it
 * because Chrome is the engine that counts (constraint 390).
 *
 * A floor and NOT a replacement. `clickBits` in `src/wm/winhost.mjs` takes the larger of this and
 * the event's own `detail`, so where an engine counts, the count is still the engine's and
 * constraint 300 holds unedited; where one does not, the gesture still reaches a program. The two
 * can only disagree by this being the smaller, since this window is the most generous cited figure.
 *
 * It reads no clock and holds no element. The host passes the press's own timestamp, so a double
 * tap is decided from the stream and not from when a listener happened to run — `TouchTrack`'s rule
 * (constraint 374), for its reason.
 *
 * The run is broken by any other GESTURE, which is `reset` and is the host's to call. Without it a
 * tap, a hold and a tap are three records whose first and third are 500 ms apart, so the menu's own
 * gesture would hand the next tap a count of 2 and a reader would open a row they aimed to select.
 */
export class TapCounter {
  constructor(windowMs = DOUBLE_TAP_MS, slopPx = DOUBLE_TAP_SLOP_PX) {
    this.windowMs = Number.isFinite(windowMs) ? windowMs : DOUBLE_TAP_MS;
    this.slopPx = Number.isFinite(slopPx) ? slopPx : DOUBLE_TAP_SLOP_PX;
    this.reset();
  }

  /** Forget the run. Called for every lift that was not a tap. */
  reset() {
    this.n = 0;
    this.x = 0;
    this.y = 0;
    this.t = -Infinity;
  }

  /**
   * One tap landed at `x`,`y` and pressed at `t`. Returns 1, 2 or 3.
   *
   * The distance is `DOUBLE_TAP_SLOP_PX` and NOT `SLOP_PX`; that constant carries both figures and
   * what taking the wrong one cost a reader on a phone.
   *
   * `t` is the PRESS and never the lift, which is the conventional definition and is also the one
   * that cannot be gamed by how long the finger stayed down: two 400 ms contacts 100 ms apart are
   * 500 ms press to press and 500 ms lift to lift, but a 90 ms contact followed by a 400 ms one is
   * 490 and 800. Taking the lift would make the second pair fail for the length of a contact that
   * is by definition not a hold.
   *
   * Capped at 3 because `WPTR_CLICK3` is the last count the ABI spells. A fourth tap starts a new
   * run rather than saturating, so a reader tapping a row repeatedly gets single, double, triple,
   * single — never a stuck triple.
   */
  count(x, y, t) {
    const near = Math.hypot(x - this.x, y - this.y) <= this.slopPx;
    const soon = t - this.t <= this.windowMs;
    this.n = (near && soon && this.n < 3) ? this.n + 1 : 1;
    this.x = x;
    this.y = y;
    this.t = t;
    return this.n;
  }
}

/**
 * CSS px of finger travel -> THE `deltaX`/`deltaY` OF A wheel event.
 *
 * Sign inverted, and that is the whole of this function. A finger dragging UP moves the content up,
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
 * Is this A TOUCHSCREEN, and is it the reader's only pointer?
 *
 * Two questions and both are asked, because a laptop with a touchscreen is not a phone: it has a
 * trackpad, hover works, and growing its resize grips to 44 px would take 44 px of glass away from
 * a reader who never touches the screen. `pointer: coarse` alone is true on that laptop;
 * `any-pointer: fine` is what says a precise pointer also exists.
 *
 * NOT `navigator.maxTouchPoints`, and not a user-agent string. A touch-capable device whose reader
 * is using a mouse reports touch points all the same, and `(pointer: coarse)` is the only query
 * that answers about the PRIMARY pointer — which is the one whose size the targets have to suit
 * <https://drafts.csswg.org/mediaqueries-4/#pointer>.
 *
 * Takes the window, so a probe can score both worlds in one document without a reload.
 */
export function isCoarsePrimary(view = globalThis) {
  const mm = view && typeof view.matchMedia === "function"
    ? (q) => view.matchMedia(q).matches
    : null;
  if (!mm) return false;
  return mm("(pointer: coarse)") && !mm("(any-pointer: fine)");
}

/**
 * CAN THIS READER HOVER AT ALL?
 *
 * `(hover: none)` is the query, and it is about the PRIMARY pointer exactly as `isCoarsePrimary`'s
 * `(pointer: coarse)` is <https://drafts.csswg.org/mediaqueries-4/#hover>. A touchscreen answers it:
 * a finger has no resting position, so there is no state between "not touching" and "pressing".
 *
 * IT IS A SEPARATE QUESTION FROM `isCoarsePrimary` AND IS ASKED SEPARATELY. A coarse pointer that
 * CAN hover exists — a stylus with detection, a TV remote — and so does a fine pointer that cannot.
 * Collapsing the two would be deciding one from the other, which is what `isCoarsePrimary`'s own
 * docstring refuses for `pointer` and `any-pointer`.
 *
 * WHAT IT IS FOR, and it is not cosmetic. A hover affordance on a device with no hover is dead
 * weight at best. At worst it takes the reader's press: WebKit delivers `pointerover`/`pointerenter`
 * to the element a finger lands on BEFORE the compatibility click, so a handler that opens or
 * mutates something on hover runs first — and a first tap that changes the DOM is the pattern that
 * makes Safari treat that tap as a HOVER and withhold the click entirely, so a reader must tap
 * twice. Reported from an iPhone, in those words: "a press is a hover because I'm still unable to
 * use buttons" (constraint 487). `src/wm/taskbar.mjs` arms three of these — Aero Peek, the jump-list grace and the
 * window thumbnails — and each now asks this first.
 *
 * Takes the window, so a probe can score both worlds in one document without a reload.
 */
export function hasHover(view = globalThis) {
  const mm = view && typeof view.matchMedia === "function"
    ? (q) => view.matchMedia(q).matches
    : null;
  // NO MEDIA QUERIES IS NOT "NO HOVER". A host that cannot answer is a host where the affordance
  // should behave as it always did, which is the direction that loses nothing.
  if (!mm) return true;
  return !mm("(hover: none)");
}

/**
 * Is this work area too small to float A window at all?
 *
 * The phone test. It is a question about the SCREEN and not about any one window, and the first
 * version of it asked about the window — "does the box this window requested fit?" — which was
 * wrong in a way a phone could never show. `scripts/check.py --only m16` found it: m16 drives a
 * real
 * resize grip at four frame sizes on a 1280x820 desktop, and one of those sizes is deliberately
 * BIGGER than the desktop. Under a per-window test that window was mapped maximized,
 * `.is-maximized .window-grip` is `display: none`, and all four sizes came back identical — 46
 * expectations and the whole of M16's subject, taken out by a mobile layout rule (constraint 372).
 *
 * A desktop reader who asks for A window bigger than the screen gets it clamped, which is what
 * `clampBox` has always done and is the correct answer. Maximizing is for the reader who has no
 * room for a floating window at all, and that is a property of the device.
 *
 * The two terms are the page's own and nothing new is invented. A default frame is `DEFAULT_W` x
 * `DEFAULT_H` and `MIN_VISIBLE` is how much of a caption `clampBox` guarantees stays grabbable — so
 * "the work area cannot hold a default window plus the margin that makes it reachable" is the
 * condition spelled in the constants that already decide both. On this skin it answers at 632 x 432
 * CSS px, which puts every phone in portrait AND in landscape inside it and every tablet and
 * desktop outside: 390x804 fills, 844x350 (the same phone turned sideways) fills, 1024x1326 floats.
 * Material 3's compact window class ends at 600 dp
 * <https://m3.material.io/foundations/layout/applying-layout/window-size-classes>, which brackets
 * the width term rather than setting it.
 *
 * Both axes, and the second one is NOT symmetry for its own sake. A landscape phone is 844 CSS px
 * wide and about 350 tall: it passes any width test ever written and still cannot show a 360 px
 * window below a 48 px origin.
 *
 * It decides nothing about input. A tablet wide enough to float windows still needs the long press
 * and the touch scroll, which is why `isCoarsePrimary` is a separate question asked separately —
 * and
 * a narrow browser window on a desktop gets the phone layout and keeps its mouse, which is correct
 * rather than a side effect.
 */
export function screenMustFill(workArea, defaultW, defaultH, minVisible) {
  if (!workArea) return false;
  const w = Number.isFinite(workArea.w) ? workArea.w : 0;
  const h = Number.isFinite(workArea.h) ? workArea.h : 0;
  // A work area of zero is NOT A small one. A `Win` built before its desktop is laid out really
  // does measure {w: 0, h: 0} (`src/wm/window.mjs`'s `clampBox` says so), and reading that as "the
  // screen is tiny" would maximize every window on every host for one frame.
  if (!(w > 0) || !(h > 0)) return false;
  return w < defaultW + minVisible || h < defaultH + minVisible;
}

/**
 * A hold on A piece of page-Side chrome, dispatched as A right press on the element itself.
 *
 * The only DOM-Touching function in this file, and it reaches the DOM strictly when CALLED — never
 * at module load — which is what keeps `bench/m35-touch/probe.mjs` able to import this module under
 * plain node. Do not move a DOM read into module scope or that gate stops running.
 *
 * Why it is separate from `WinHost.#wireTouch` rather than the same code. A window BODY owes a
 * finger four gestures — scroll, press-drag, the suppression that keeps a committed scroll from
 * also posting `WPTR_MOVE`, and the menu — and it dispatches at a viewport point through
 * `elementFromPoint`, because the listener that matters is the canvas inside the body and not the
 * body. The caption and a taskbar button owe exactly ONE gesture and own their own listener, so
 * they dispatch on themselves. Folding them together would mean a parameter that tells the two
 * cases apart, which `~/.claude/rules/code-design.md` calls the signal to split.
 *
 * What is shared is the decision, and that is the part that must not have two definitions:
 * `TouchTrack` says what a hold is, so the caption, the taskbar and a window body cannot disagree
 * about 500 ms or 8 px. The fire-on-LIFT rule is `TouchTrack`'s too (constraint 367).
 *
 * The caption's drag is already running when this fires, and that is why the press is safe to send.
 * `Win`'s caption `pointerdown` starts a drag for any non-right button, so a held finger has an
 * open drag — but `pointerup` precedes `touchend`, so the drag has ENDED by the time `onHold` runs,
 * and a hold that never moved past the slop armed no snap. (constraint 373)
 *
 * @param el      the element whose own `pointerdown` handler reads `button === 2`
 * @param onHold  called after the synthesised press, for accounting. MAY be omitted
 * @param onDouble called after the synthesised `dblclick`, for accounting. MAY be omitted
 * @returns a function that unwires the three listeners
 */
export function wireLongPress(el, onHold = null, onDouble = null) {
  let track = null;
  let timer = 0;
  const clearTimer = () => { if (timer) { clearTimeout(timer); timer = 0; } };
  const taps = new TapCounter();

  const start = (e) => {
    if (e.touches.length !== 1) { clearTimer(); track = null; taps.reset(); return; }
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
    /* A wander past the slop is NOT A HOLD, and the timer goes with it. `TouchTrack` would answer
     * `T_SCROLL` here; this element has no scroll to give, so the decision is simply dropped and
     * the browser keeps whatever gesture it was making — on the caption that is the drag already
     * in flight, on the taskbar band it is the pan `touch-action: pan-x` allows. */
    const got = track.move(t.clientX, t.clientY, e.timeStamp);
    if (got.kind !== T_UNDECIDED && got.kind !== T_LONG) { clearTimer(); track = null; }
  };

  const end = (e) => {
    clearTimer();
    if (!track) return;
    const downAt = track.t0;
    const got = track.end(e.timeStamp);
    track = null;
    /* A double tap is a double-CLICK, and on the caption that is maximize and restore — the gesture
     * a Windows reader tries before they find the button (`src/wm/window.mjs`). It is dispatched
     * rather than reported, so the caption's own `dblclick` listener stays the one definition of
     * what the gesture DOES and this file keeps deciding only what it IS.
     *
     * The same engine split as everywhere in this module: Blink synthesises `dblclick` from a touch
     * double tap and WebKit does not, so a listener reading only the event works in the engine the
     * suite drives and in no other. The caption's own comment said "the browser already owns the
     * timing", which was true of the engine it was written against (constraint 390). */
    if (got.kind === T_TAP) {
      if (taps.count(got.x, got.y, downAt) === 2) {
        const win = el.ownerDocument.defaultView;
        el.dispatchEvent(new win.MouseEvent("dblclick", {
          bubbles: true, cancelable: true, composed: true,
          clientX: got.x, clientY: got.y, button: 0, buttons: 0, detail: 2,
        }));
        if (onDouble) onDouble({ x: got.x, y: got.y });
        /* And the engine's own `dblclick` is swallowed, for the reason the click below is: where
         * an engine does send one it arrives AFTER `touchend`, so the gesture would toggle twice
         * and a reader would see nothing happen at all — the failure that looks exactly like the
         * one this fixes. One-shot, capture phase, gone on the next macrotask (constraint 381). */
        const eat = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          el.removeEventListener("dblclick", eat, true);
        };
        el.addEventListener("dblclick", eat, true);
        setTimeout(() => el.removeEventListener("dblclick", eat, true), 0);
      }
    } else {
      taps.reset();
    }
    if (!got.rightPress) return;
    /* BOTH `pointerdown` AND `contextmenu` are refused by the readers already, so only the press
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
    /* And the browser's own click is swallowed, or the gesture does two things.
     *
     * MEASURED on a taskbar button: a hold moved `jumpOpens` to 1 AND `buttonClicks` to 1 AND
     * `minimizes` to 1 — the jump list opened and the window minimized, from one finger. The
     * compatibility `mousedown`/`mouseup`/`click` for a stationary touch are dispatched AFTER
     * `touchend`, and `touch-action` does not suppress them for a press that never moved, so the
     * element's own `click` handler runs on top of the menu this just opened.
     *
     * ONE-Shot and capture-PHASE: capture so it runs before the element's own bubble-phase
     * `click`, and one-shot so a later real click is untouched. `setTimeout(0)` removes it in case
     * the browser sends no click at all — which is the case for a hold the browser DID treat as a
     * gesture, and leaving a live swallower there would eat a reader's next tap. (constraint 381)
     * */
    const swallow = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      el.removeEventListener("click", swallow, true);
    };
    el.addEventListener("click", swallow, true);
    setTimeout(() => el.removeEventListener("click", swallow, true), 0);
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
 * The module's own audit, run at load for `src/abi.mjs`'s `selfTest`'s reason: a threshold table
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
  // A tap is never ours and A drag always is. The one invariant the host's wiring rests on: it
  // decides whether to synthesise a press off this field alone.
  const tap = new TouchTrack(10, 10, 0);
  if (tap.end(100).tapIsOurs !== false) fail.push("a tap must be left to the compat mouse events");
  const drag = new TouchTrack(10, 10, 0);
  drag.move(10 + SLOP_PX, 10, 16);
  if (drag.end(100).tapIsOurs !== true) fail.push("a committed drag must not also be a tap");
  // the slop is A floor and NOT A CEILING: exactly SLOP_PX commits, which is the edge a
  // `>` would move by one pixel and nothing would notice.
  const edge = new TouchTrack(0, 0, 0);
  if (edge.move(SLOP_PX - 1, 0, 8).kind !== T_UNDECIDED) fail.push("inside the slop decided early");
  if (edge.move(SLOP_PX, 0, 16).kind !== T_SCROLL) fail.push("the slop edge did not commit");
  // A hold fires once. A caller polling at 60 Hz must not raise a menu per frame.
  const hold = new TouchTrack(0, 0, 0);
  if (hold.tick(LONG_PRESS_MS - 1) !== null) fail.push("the hold fired early");
  if (hold.tick(LONG_PRESS_MS) !== T_LONG) fail.push("the hold did not fire at the threshold");
  if (hold.tick(LONG_PRESS_MS + 500) !== null) fail.push("the hold fired twice");
  // and the promotion is once too, with the press at the LANDING point.
  const grab = new TouchTrack(100, 100, 0);
  if (grab.tick(LONG_PRESS_MS) !== T_LONG) fail.push("the hold did not mark");
  const first = grab.move(100 + SLOP_PX, 140, 600);
  if (first.promote !== true) fail.push("the hold did not promote to a press-drag");
  if (first.px !== 100 || first.py !== 100) {
    fail.push("the synthesised press is not at the landing point");
  }
  if (grab.move(120, 180, 620).promote) fail.push("the press-drag promoted twice");
  // A scroll never becomes A GRAB, however long the finger stays down afterwards.
  const scrolled = new TouchTrack(0, 0, 0);
  scrolled.move(0, SLOP_PX, 16);
  if (scrolled.tick(LONG_PRESS_MS * 4) !== null) fail.push("a scroll became a long press");
  // the scroll delta is since the last notch. Two equal moves must report equal deltas; a delta
  // taken from the press grows without bound and the content accelerates away from the finger.
  const notches = new TouchTrack(0, 0, 0);
  notches.move(0, 20, 16);
  const second = notches.move(0, 40, 32);
  if (Math.abs(second.dy - 20) > 1e-9) fail.push("the scroll delta is cumulative, not per notch");
  // the wheel sign. A finger moving up scrolls down.
  if (!(wheelDeltaFor(0, -10, 10).deltaY > 0)) fail.push("a finger up must scroll down");
  /* The phone test, and the four devices it has to separate. The skin's own figures are passed in
   * rather than imported, so this audit is about the FUNCTION and `src/wm/winhost.mjs` is where the
   * terms come from — which is what keeps one definition of each. */
  const fill = (area) => screenMustFill(area, 560, 360, 72);
  if (fill({ w: 390, h: 804 }) !== true) fail.push("a portrait phone was not told to fill");
  if (fill({ w: 844, h: 350 }) !== true) fail.push("a landscape phone was not told to fill");
  if (fill({ w: 1024, h: 1326 }) !== false) fail.push("a tablet was told to fill");
  if (fill({ w: 1280, h: 780 }) !== false) fail.push("a desktop was told to fill");
  // the regression that earned this shape: m16's desktop is 1280x820 and one of the four window
  // sizes it drives is BIGGER than the desktop. The screen is what is asked about, so the size of
  // any one window cannot reach this answer (constraint 372).
  if (fill({ w: 1264, h: 780 }) !== false) fail.push("m16's own desktop was told to fill");
  if (screenMustFill({ w: 0, h: 0 }, 560, 360, 72) !== false) {
    fail.push("an unlaid-out desktop read as a small screen");
  }
  /* HOVER IS ASKED ABOUT SEPARATELY FROM COARSENESS, and these four worlds are why: all four
   * combinations exist on real hardware, so neither answer may be derived from the other. A host
   * that cannot answer at all keeps hovering, which is the direction that loses nothing. */
  const world = (q) => ({ matchMedia: (s) => ({ matches: Boolean(q[s]) }) });
  if (hasHover(world({ "(hover: none)": true })) !== false) {
    fail.push("a touchscreen was told it can hover");
  }
  if (hasHover(world({})) !== true) fail.push("a mouse was told it cannot hover");
  if (hasHover({}) !== true) fail.push("a host with no media queries lost its hover");
  // A COARSE POINTER THAT HOVERS, which is a stylus with detection: coarse and hovering at once.
  const stylus = world({ "(pointer: coarse)": true });
  if (isCoarsePrimary(stylus) !== true || hasHover(stylus) !== true) {
    fail.push("a hovering coarse pointer was answered from one query instead of two");
  }
  // A hold that never moved is A right press, and nothing else is. The host branches on this one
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
  // The tap count, whose edges are both ends of the window and both ends of the slop. A first tap
  // is 1 on an engine that counts and on one that does not, which is the clause that keeps the
  // floor from turning a single tap into an open.
  const taps = new TapCounter();
  if (taps.count(100, 100, 0) !== 1) fail.push("the first tap was not a single");
  if (taps.count(100, 100, DOUBLE_TAP_MS) !== 2) fail.push("the window's far edge did not double");
  const late = new TapCounter();
  late.count(0, 0, 0);
  if (late.count(0, 0, DOUBLE_TAP_MS + 1) !== 1) fail.push("a tap past the window still doubled");
  const far = new TapCounter();
  far.count(0, 0, 0);
  if (far.count(DOUBLE_TAP_SLOP_PX + 1, 0, 10) !== 1) {
    fail.push("a tap outside the double-tap slop still doubled");
  }
  const near = new TapCounter();
  near.count(0, 0, 0);
  if (near.count(DOUBLE_TAP_SLOP_PX, 0, 10) !== 2) {
    fail.push("the double-tap slop's own edge did not double");
  }
  /* AND THE FIGURE A HAND ACTUALLY MAKES, asserted against the two constants rather than against a
   * number written here: a second tap `SLOP_PX + 1` away is a different gesture only if this
   * counter is using the drag threshold, which is the defect. MEASURED on a 390x844 phone with real
   * `Input.dispatchTouchEvent`: at 10 px of spread `WinHost.stats.touchDoubles` stopped
   * incrementing, so the finger's own count — the ONLY count WebKit leaves a reader (390) — was
   * lost at a spacing every hand makes. */
  const hand = new TapCounter();
  hand.count(0, 0, 0);
  if (hand.count(SLOP_PX + 2, 0, 10) !== 2) {
    fail.push("two taps a finger's width apart did not double");
  }
  if (!(DOUBLE_TAP_SLOP_PX > SLOP_PX)) {
    fail.push("the double-tap slop is not wider than the drag threshold, which is the defect "
      + "that made a double tap a mouse's gesture");
  }
  // Three is the last count the ABI spells, and a fourth tap starts again rather than sticking.
  const run = new TapCounter();
  const counts = [0, 100, 200, 300, 400].map((t) => run.count(0, 0, t));
  if (counts.join() !== "1,2,3,1,2") fail.push(`a run of five taps counted ${counts.join()}`);
  // and any other gesture breaks the run, which is the host's `reset` and the menu's own case.
  const broken = new TapCounter();
  broken.count(0, 0, 0);
  broken.reset();
  if (broken.count(0, 0, 10) !== 1) fail.push("a reset run still doubled");
  if (fail.length) throw new Error(`src/wm/touch.mjs selfTest: ${fail.join("; ")}`);
  return true;
}

selfTest();
