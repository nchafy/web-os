// M35's TRANSLATOR, under plain node. Every branch of `TouchTrack` against synthetic sample
// streams, plus the phone test and the wheel conversion.
//
// why this exists beside `probe.py`. The page half can prove that a long press raises a menu and
// that a swipe scrolls — it cannot cheaply prove that a 7 px wander is still a hold while an 8 px
// one is a drag, that a scroll can never become a grab however long the finger stays down, or that
// an exactly-fitting window is not told to fill. Each of those is a real browser gesture with real
// timing, so the browser half would be minutes per edge; here the whole space is milliseconds.
//
// it imports the module that ships. `../../src/wm/touch.mjs` and never a copy — `bench/m20-verbs/`
// established that rule and the reason is the same: a probe scoring a rewritten copy scores the
// rewrite. `src/wm/touch.mjs` reads no clock and touches no DOM precisely so that this import needs
// no loader hook and no fake.
//
//   node bench/m35-touch/probe.mjs
//   node bench/m35-touch/probe.mjs --control slop-is-zero
//   node bench/m35-touch/probe.mjs --control hold-never-marks
//   node bench/m35-touch/probe.mjs --control count-from-event-only
//   node bench/m35-touch/probe.mjs --control fill-on-exact-fit

import {
  TouchTrack, TapCounter, wireLongPress, wheelDeltaFor, screenMustFill, isCoarsePrimary,
  LONG_PRESS_MS, DOUBLE_TAP_MS, DOUBLE_TAP_SLOP_PX, SLOP_PX, TARGET_MIN_PX, TARGET_MIN_AA_PX,
  T_UNDECIDED, T_TAP, T_LONG, T_SCROLL, T_PRESS_DRAG,
} from "../../src/wm/touch.mjs";

const args = process.argv.slice(2);
const controls = new Set();
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === "--control" && args[i + 1]) { controls.add(args[i + 1]); i += 1; }
}

/**
 * The three controls, and what each is declared to move.
 *
 * A control satisfied by any failure verifies nothing (CLAUDE.md §Verification), so each names the
 * clauses it must break and the run FAILS if it breaks a different set — including a larger one.
 */
const CONTROLS = {
  "slop-is-zero": {
    why: "the slop collapses to 0, so a press is a drag at once and no hold can survive one "
      + "sample of jitter — which is what the slop is for",
    moves: ["a 7 px wander is still a hold", "a hold that wandered inside the slop still menus"],
  },
  "hold-never-marks": {
    /* The threshold goes to an hour and NOT to `Infinity`, and the first spelling was `Infinity`
     * And moved nothing. `TouchTrack`'s constructor takes an override only when it is
     * `Number.isFinite`, so `Infinity` fell back to the real 500 ms and the control ran the clean
     * world with every clause green — a control that proved nothing, caught by the subset scoring
     * and not by the run passing. */
    why: "the long press threshold goes to an hour, so no hold a reader could perform ever marks "
      + "and the context menu is unreachable by finger — the world this milestone found",
    /* Four and NOT three. The first declaration listed three and the run reported a fourth — "a
     * hold that wandered inside the slop still menus" — which is correct and was an incomplete
     * DECLARATION rather than an over-broad control: if no hold ever marks, a hold that wandered
     * cannot menu either. The scoring is what found it. */
    moves: ["a still hold ends as a right press", "a hold then a move is a press-drag",
            "the synthesised press is at the landing point",
            "a hold that wandered inside the slop still menus"],
  },
  "count-from-event-only": {
    /* The tree as it shipped, and it is the reader's report rather than a gate's finding: on iOS
     * Safari no double tap ever opened an icon, however fast. Blink sets `mousedown.detail` to 1
     * then 2 across a double tap and WebKit leaves it at 1, so a shell that reads only the event
     * works in the engine the suite drives and in no other (constraint 390). */
    why: "there is no finger count and the engine's is the only one, so on WebKit — where a "
      + "touch-derived press carries no count at all — no double tap can open anything",
    /* THREE, and the three that stay green carry the floor's own safety. A single tap must count 1
     * in both worlds or the floor would open a row a reader aimed to select, and the two "is a
     * single again" clauses assert exactly that in the world where every answer is 1 — so they are
     * satisfied by the control for the wrong reason and must not be declared. That is a property of
     * asserting an absence, and `end-ignores-elapsed` has the same shape one block down. */
    moves: ["a second tap at the same place is a double",
            "a long contact does not cost the double",
            "a run of taps saturates at three and starts again"],
  },
  "fill-by-window-size": {
    /* The world that actually shipped for an hour, which is why it is the control rather than an
     * invented one: the fill test asked about the WINDOW's requested box instead of the screen's
     * size. `scripts/check.py --only m16` is what found it — a desktop window deliberately sized
     * bigger than its 1280x820 desktop was mapped maximized, its grips went to `display: none`, and
     * four driven resizes came back identical (constraint 372). */
    why: "the fill test asks about the WINDOW's requested box instead of the SCREEN's size, so a "
      + "desktop reader who opens a window bigger than the screen gets it maximized and its "
      + "resize grips hidden — the regression M16 caught",
    /* One clause, and that precision is the point. The superseded test agrees with the correct one
     * about every DEFAULT window on every device — 160+560 fits a 1280 px desktop either way — so
     * the only world where the two differ is a window bigger than its screen. A control that moved
     * the phone and tablet clauses too would mean the two tests disagreed about ordinary windows,
     * which they never did: that is exactly why the defect was invisible until M16 drove an
     * oversized frame. */
    moves: ["m16's own oversized window does not fill its desktop"],
  },
  "end-ignores-elapsed": {
    /* The world this file's own double found, and it is a control rather than an invented mutation
     * for that reason: `end` read only `this.kind`, so a hold was a right press only if the host's
     * `setTimeout` had run. The `FakeEl` block sends its events synchronously — no timer can fire
     * between them — and every chrome clause went red at once (constraint 374). */
    why: "`end` trusts the mark instead of re-reading the clock, so a hold whose timer never ran "
      + "is a tap — and the main thread this OS runs on takes long tasks by construction",
    /* SEVEN, and the one that stays green is the informative part. "sends NO mouse event" asserts
     * an absence, and an absence survives a world where NOTHING is dispatched — so it is a clause
     * about the shape of the press and not about whether there is one, which is what it should be.
     * The `TouchTrack` clauses above call `tick` explicitly and so are blind to this defect by
     * construction: that blindness is why the double had to exist. */
    moves: ["a hold on chrome sends a down and an up", "a hold on chrome sends BUTTON 2",
            "the down carries buttons 2 and the up carries 0",
            "the down is a touch pointer, so a reader can tell",
            "a hold on chrome is ONE press", "the hold is reported to its counter",
            "a 7 px wander on chrome still menus",
            /* Eight and NOT seven, and the eighth is causation one step downstream: the swallower
             * is installed BY the lift that fires the press, so a world with no press has no
             * swallower and the click is not cancelled. An incomplete declaration, caught by the
             * subset scoring rather than by the run — which is the third time in this file. */
            "the click after a hold is swallowed"],
  },
};

/* The control patches the real class, which is the only honest way to reach this line: `end` is
 * called from inside `wireLongPress`, so there is no seam to pass an option through. The replaced
 * body is the superseded one, verbatim, as `fill-by-window-size` above is. */
if (controls.has("end-ignores-elapsed")) {
  TouchTrack.prototype.end = function endWithoutClock(t) {
    this.t = t;
    if (this.kind === T_UNDECIDED) this.kind = T_TAP;
    return {
      kind: this.kind,
      tapIsOurs: this.kind !== T_TAP,
      rightPress: this.kind === T_LONG,
      px: this.x0, py: this.y0, x: this.x, y: this.y,
    };
  };
}

/* The world that shipped and that a reader met on iOS: there is no finger count, so the only
 * count is the engine's. Patching the real class is the only seam — `count` is called from inside
 * `WinHost`'s own `lift`, and `src/wm/winhost.mjs` needs a DOM this file does not have, so what is
 * reachable here is the decision and not the wiring. `bench/m35-touch/probe.py` serves a patched
 * `src/wm/touch.mjs` to reach the other end of it. */
if (controls.has("count-from-event-only")) {
  TapCounter.prototype.count = function countNothing() { return 1; };
}

const opts = () => ({
  slopPx: controls.has("slop-is-zero") ? 0 : SLOP_PX,
  longPressMs: controls.has("hold-never-marks") ? 3600000 : LONG_PRESS_MS,
});

/** The skin's FIGURES, passed in. `src/wm/winhost.mjs` imports them from `src/wm/window.mjs` and
 *  this file states them once, so the function under test is exercised with the product's terms
 *  without this probe importing a module that needs a DOM. */
const W = 560;
const H = 360;
const VIS = 72;

/** `box` is what a window asked for and `area` is the work area. The clean world ignores `box`
 *  entirely, which is the whole of what `screenMustFill` corrected. */
const fills = (box, area) => {
  if (!controls.has("fill-by-window-size")) return screenMustFill(area, W, H, VIS);
  /* The control is the superseded implementation, kept verbatim, which is the most honest control
   * available: it is not an invented mutation but the code that was really here and really wrong.
   * `bench/m21-bin/sidecar.mjs` is the precedent — the design that lost, kept as evidence. */
  if (!(area.w > 0) || !(area.h > 0)) return false;
  return box.x + box.w > area.w || box.y + box.h > area.h;
};

const results = [];
const clause = (name, got, want = true) => {
  results.push({ name, ok: got === want, got, want });
};

// ---- the five decisions, each reached by its own stream ----

{
  const t = new TouchTrack(100, 100, 0, opts());
  clause("a press alone decides nothing", t.kind === T_UNDECIDED);
  clause("a lift with no move is a tap", t.end(120).kind === T_TAP);
}

{
  const t = new TouchTrack(100, 100, 0, opts());
  clause("a tap is the browser's to deliver", t.end(120).tapIsOurs, false);
}

{
  // A 7 px wander is still A HOLD. The clause the slop exists for, and the one `slop-is-zero`
  // breaks: a finger resting on glass moves, and a hold that any movement cancelled would be a
  // context menu nobody can raise.
  const t = new TouchTrack(100, 100, 0, opts());
  t.move(104, 105, 100);
  clause("a 7 px wander is still a hold", t.kind === T_UNDECIDED);
  t.tick(LONG_PRESS_MS);
  clause("a hold that wandered inside the slop still menus", t.end(LONG_PRESS_MS + 10).rightPress);
}

{
  const t = new TouchTrack(100, 100, 0, opts());
  t.tick(LONG_PRESS_MS);
  const got = t.end(LONG_PRESS_MS + 20);
  clause("a still hold ends as a right press", got.rightPress);
  clause("the right press is at the landing point", got.px === 100 && got.py === 100);
}

{
  const t = new TouchTrack(100, 100, 0, opts());
  t.tick(LONG_PRESS_MS);
  const first = t.move(100, 160, LONG_PRESS_MS + 16);
  clause("a hold then a move is a press-drag", first.kind === T_PRESS_DRAG);
  clause("the synthesised press is at the landing point",
    first.promote === true && first.px === 100 && first.py === 100);
  const second = t.move(100, 200, LONG_PRESS_MS + 32);
  /* `!== true` and NOT `=== undefined`. The field is simply absent on a move after the promotion,
   * and a clause asserting the absent VALUE asserts how the module spells "no" rather than what it
   * means — `clause`'s own `want = true` default swallowed an explicit `undefined` here and read
   * the clause as green, which is the shape of mistake this file exists to catch in other code. */
  clause("the press is synthesised exactly once", second.promote !== true);
  clause("a press-drag does not also menu", t.end(LONG_PRESS_MS + 50).rightPress, false);
}

{
  const t = new TouchTrack(100, 100, 0, opts());
  const got = t.move(100, 140, 16);
  clause("a drag with no hold is a scroll", got.kind === T_SCROLL);
  // A scroll can never become A GRAB. The one-way door: the finger is already scrolling, so a
  // menu or a press arriving later would be a second gesture inside one.
  clause("a scroll never becomes a hold", t.tick(LONG_PRESS_MS * 10), null);
  clause("a scroll does not menu on the lift", t.end(LONG_PRESS_MS * 10).rightPress, false);
}

{
  // the delta is per notch and NOT since the press. A cumulative delta accelerates the content
  // away from the finger, and every individual frame still looks plausible.
  const t = new TouchTrack(0, 0, 0, opts());
  const a = t.move(0, 20, 16);
  const b = t.move(0, 40, 32);
  const c = t.move(0, 60, 48);
  clause("three equal moves report three equal deltas",
    a.dy === 20 && b.dy === 20 && c.dy === 20);
}

{
  // the sign. A finger moving up scrolls the content down, and getting this backwards is the one
  // defect a reader notices instantly and a clause reading only magnitude never would.
  const up = wheelDeltaFor(0, -30, 16);
  const down = wheelDeltaFor(0, 30, 16);
  clause("a finger up scrolls down", up.deltaY > 0);
  clause("a finger down scrolls up", down.deltaY < 0);
  clause("a notch is one line of travel", Math.abs(up.lines.y - 30 / 16) < 1e-9);
  clause("a horizontal finger scrolls horizontally",
    wheelDeltaFor(-25, 0, 16).deltaX > 0 && wheelDeltaFor(-25, 0, 16).deltaY === 0);
}

// ---- the phone test ----

{
  // the default window, on four devices. Every clause passes the SAME window, so what separates
  // them is the screen and nothing else — which is the property `screenMustFill` has and the
  // superseded per-window test did not.
  const dflt = { x: 160, y: 48, w: W, h: H };
  clause("a portrait phone is told to fill", fills(dflt, { w: 390, h: 804 }));
  // A landscape phone is the clause A WIDTH-Only test fails. 844 px wide passes any width
  // threshold ever written, and 350 px tall still cannot show a 360 px window below a 48 px origin.
  clause("a landscape phone is told to fill", fills(dflt, { w: 844, h: 350 }));
  clause("a tablet is not told to fill", fills(dflt, { w: 1024, h: 1326 }), false);
  clause("a desktop is not told to fill", fills(dflt, { w: 1280, h: 780 }), false);
  // M16's own world, which is the regression this shape exists to prevent: a window DELIBERATELY
  // bigger than its desktop, on a desktop-sized screen, must float and keep its resize grips.
  clause("m16's own oversized window does not fill its desktop",
    fills({ x: 0, y: 0, w: 1600, h: 900 }, { w: 1264, h: 780 }), false);
  clause("an unlaid-out desktop is not a small screen", fills(dflt, { w: 0, h: 0 }), false);
}

// ---- the two media questions are ONE question asked two ways ----

{
  const phone = { matchMedia: (q) => ({ matches: q === "(pointer: coarse)" }) };
  const laptopWithTouch = { matchMedia: () => ({ matches: true }) };
  const desktop = { matchMedia: (q) => ({ matches: q === "(any-pointer: fine)" }) };
  clause("a phone has a coarse primary pointer", isCoarsePrimary(phone));
  clause("a touch laptop does NOT", isCoarsePrimary(laptopWithTouch), false);
  clause("a desktop does not", isCoarsePrimary(desktop), false);
  // A host with no `matchMedia` is NOT A TOUCHSCREEN. node is one, and a throw here would make
  // this file unimportable under the runtime it is checked in.
  clause("a host with no matchMedia answers false", isCoarsePrimary({}), false);
}

// ---- the thresholds are the cited ones ----

{
  clause("the long press is the toolkits' 500 ms", LONG_PRESS_MS === 500);
  clause("the slop is GTK's 8 px", SLOP_PX === 8);
  clause("the enhanced target floor is WCAG 2.5.5's 44 px", TARGET_MIN_PX === 44);
  // two cited floors and no arithmetic between them. The AA figure was `TARGET_MIN_PX / 2` first,
  // which computes 22 and is UNDER the 24 it claimed to clear (constraint 371).
  clause("the AA target floor is WCAG 2.5.8's 24 px", TARGET_MIN_AA_PX === 24);
  clause("the AA floor is below the enhanced one", TARGET_MIN_AA_PX < TARGET_MIN_PX);
}

// ---- the tap count, which is the finger's where the engine publishes none ----

{
  clause("the double-tap window is Windows' 500 ms", DOUBLE_TAP_MS === 500);
  /* The distance is DOUBLE_TAP_SLOP_PX and IS a second constant. It was SLOP_PX, on the claim that
   * Android answers both questions with its touch slop; it does not — `getScaledTouchSlop()` is
   * "how far a touch may wander before we think the user is scrolling" and is 8,
   * `getScaledDoubleTapSlop()` is "distance between the first touch and second touch to still be
   * considered a double tap" and is 100 (ViewConfiguration.java:181 and :214). These three clauses
   * are what the one-number version passed: every one of them asks about a tap that did NOT double,
   * so a threshold tightened to a mouse's accuracy satisfied all three while no reader on a phone
   * could open anything. The clause after them is the one that fails in that world. */
  const taps = new TapCounter();
  clause("the first tap is a single", taps.count(100, 100, 0) === 1);
  clause("a second tap at the same place is a double", taps.count(100, 100, 200) === 2);

  const late = new TapCounter();
  late.count(0, 0, 0);
  clause("a tap past the window is a single again",
    late.count(0, 0, DOUBLE_TAP_MS + 1) === 1);

  const far = new TapCounter();
  far.count(0, 0, 0);
  clause("a tap outside the double-tap slop is a single again",
    far.count(DOUBLE_TAP_SLOP_PX + 1, 0, 10) === 1);
  clause("the double-tap slop is Android's 100 dip", DOUBLE_TAP_SLOP_PX === 100);
  /* THE CLAUSE THE DEFECT WOULD HAVE FAILED, and it is about a HAND rather than about a constant.
   * MEASURED on a 390x844 phone with real `Input.dispatchTouchEvent`: two taps 10 CSS px apart
   * stopped incrementing `WinHost.stats.touchDoubles`, so the finger's own count — the only count
   * WebKit leaves a reader, constraint 390 — was gone at a spacing every hand makes. Asserted
   * against `SLOP_PX` and not against a literal, so it stays the question "is a double tap a
   * finger's gesture or a mouse's" however either figure is next edited. */
  const hand = new TapCounter();
  hand.count(0, 0, 0);
  clause("two taps a finger's width apart still double", hand.count(SLOP_PX + 2, 0, 200) === 2);
  clause("the double-tap slop is wider than the drag threshold",
    DOUBLE_TAP_SLOP_PX > SLOP_PX);

  /* The clause the real defect's shape demands, and the reason the count is taken from the PRESS.
   * A reader aiming at a 48 px icon holds each contact a few hundred ms; taking the lift would
   * charge that contact's own length against the window, so two 400 ms contacts 100 ms apart would
   * be 500 ms press to press and 900 ms lift to lift — the second failing for the length of a
   * contact that is by definition not a hold, since anything over LONG_PRESS_MS is a menu. */
  const slow = new TapCounter();
  slow.count(50, 50, 0);
  clause("a long contact does not cost the double", slow.count(50, 50, 480) === 2);

  /* A menu between two taps breaks the run, which is `reset` and is the host's to call. The two
   * taps either side of a hold are 500 ms apart at their presses, so without it the menu's own
   * gesture hands the next tap a 2 and a reader opens a row they meant to select. */
  const menu = new TapCounter();
  menu.count(0, 0, 0);
  menu.reset();
  clause("a gesture between two taps breaks the run", menu.count(0, 0, 100) === 1);

  // Three is the last count the ABI spells (`WPTR_CLICK3`), and a fourth starts again rather than
  // sticking: a reader tapping a row gets single, double, triple, single and never a stuck triple.
  const run = new TapCounter();
  clause("a run of taps saturates at three and starts again",
    [0, 100, 200, 300, 400].map((t) => run.count(0, 0, t)).join() === "1,2,3,1,2");
}

/* ---- `wireLongPress`, over a double no gentler than an element
 *
 * The double records and refuses nothing, which is the rule a test double has to meet here
 * (constraint 98): it dispatches whatever it is given and keeps every event, so a clause reads
 * what the real caption would have received and not what this file hoped for. It deliberately has
 * no `preventDefault` and no capture phase — those are the browser's, and asserting them here
 * would be asserting the double. `bench/m35-touch/probe.py` is where they are read off a real one.
 *
 * WHY A node clause at all, when a real caption is two viewports away in `probe.py`: a browser
 * cannot cheaply hold a finger within one pixel of the slop. The 7-vs-8 px pair below is the whole
 * reason the slop is a named constant, and it is unreachable with `Input.dispatchTouchEvent`
 * without timing that is this machine's and not a reader's. */
{
  class FakeEl {
    constructor() {
      this.listeners = new Map();
      this.seen = [];
      const self = this;
      // `PointerEvent` is reached as `el.ownerDocument.defaultView.PointerEvent`, so the double
      // must carry that whole chain rather than a bare constructor — a shorter fake would pass a
      // clause that the real `wireLongPress` cannot.
      /* The event stub carries `preventDefault` AND `stopPropagation`, because the code under test
       * calls both and a stub without them is gentler than the thing it stands for -- it would
       * throw rather than record, and a clause about a swallowed click could not exist (98). */
      this.ownerDocument = {
        defaultView: {
          PointerEvent: class {
            constructor(type, init) {
              Object.assign(this, { type, defaultPrevented: false, propagationStopped: false },
                init);
            }
            preventDefault() { if (this.cancelable !== false) this.defaultPrevented = true; }
            stopPropagation() { this.propagationStopped = true; }
          },
        },
      };
      this.dispatchEvent = (ev) => { self.seen.push(ev); return true; };
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const a = this.listeners.get(type) || [];
      const i = a.indexOf(fn);
      if (i >= 0) a.splice(i, 1);
    }
    send(type, ev) { for (const fn of this.listeners.get(type) || []) fn(ev); }
  }
  const touch = (x, y) => ({ clientX: x, clientY: y });
  const ev = (pts, t) => ({ touches: pts, timeStamp: t });

  // A hold that never moved: the gesture the caption's window menu is made of.
  {
    const el = new FakeEl();
    let held = 0;
    wireLongPress(el, () => { held += 1; });
    el.send("touchstart", ev([touch(200, 10)], 0));
    /* The menu fires on the lift and NOT at the threshold, which is the decision constraint 367
     * records: a popup that appeared under a finger still reaching for a drag would need a
     * dismissal path, and there is none. So nothing has been dispatched yet. */
    clause("a hold on chrome sends nothing before the lift", el.seen.length === 0);
    el.send("touchend", ev([], LONG_PRESS_MS + 40));
    clause("a hold on chrome sends a down and an up", el.seen.length === 2);
    /* `every` over an empty array is true, so the length is part of the claim. Without it this
     * clause is green in a world where no press is sent at all — which `end-ignores-elapsed` is,
     * and which the subset scoring caught: the control moved six of its declared seven. */
    clause("a hold on chrome sends BUTTON 2",
      el.seen.length > 0 && el.seen.every((e) => e.button === 2));
    clause("the down carries buttons 2 and the up carries 0",
      el.seen[0] && el.seen[0].buttons === 2 && el.seen[1] && el.seen[1].buttons === 0);
    /* The readers key on `pointerdown`, so `mousedown` must NOT also be sent: `src/wm/window.mjs`
     * and `src/wm/taskbar.mjs` each say in their own comments that a right press delivers two
     * events for one gesture and that acting on both opens the menu twice (constraint 279). */
    clause("a hold on chrome sends NO mouse event",
      el.seen.some((e) => e.type.startsWith("mouse")), false);
    clause("the down is a touch pointer, so a reader can tell",
      el.seen[0] && el.seen[0].pointerType === "touch");
    /* Read through A GUARD, because a control must make a clause go RED and not make this file
     * THROW: a crash reports no subset at all, so the scoring that catches an over-broad control
     * cannot run. `end-ignores-elapsed` dispatches nothing, which is exactly that case. */
    clause("a hold on chrome is ONE press", !!el.seen[0] && el.seen[0].detail === 1);
    clause("the hold is reported to its counter", held === 1);
    /* And the browser's own click is swallowed. Measured on a real taskbar button: a hold opened
     * the jump list AND minimized the window, because the compatibility click for a stationary
     * touch is dispatched after `touchend` and the element's own handler runs on top of the menu
     * (381). The double records a dispatch, so a swallowed click is one whose `defaultPrevented`
     * is true -- the element's listener is the thing being protected and this double has none. */
    const click = new (el.ownerDocument.defaultView.PointerEvent)("click", { cancelable: true });
    let reached = 0;
    el.addEventListener("click", () => { reached += 1; });
    el.send("click", click);
    /* Its control is in `bench/m35-touch/probe.py` and NOT here, and that is a statement about
     * what each rig can reach. The swallow lives inside `wireLongPress`, so disabling it needs the
     * SOURCE patched -- which the browser probe does by serving a patched tree, and which this
     * file cannot do without a knob on the function for a case that does not exist. A control that
     * patched this double instead would be a control over the double (`no-click-swallow`). */
    clause("the click after a hold is swallowed", click.defaultPrevented === true);
  }

  // the pair the slop is A named constant for, and the reason this block is in node.
  {
    const el = new FakeEl();
    wireLongPress(el);
    el.send("touchstart", ev([touch(200, 10)], 0));
    el.send("touchmove", ev([touch(204, 15)], 100));
    el.send("touchend", ev([], LONG_PRESS_MS + 40));
    clause("a 7 px wander on chrome still menus", el.seen.length === 2);
  }
  {
    const el = new FakeEl();
    wireLongPress(el);
    el.send("touchstart", ev([touch(200, 10)], 0));
    el.send("touchmove", ev([touch(212, 10)], 100));
    el.send("touchend", ev([], LONG_PRESS_MS + 40));
    clause("a 12 px drag on chrome menus NOTHING", el.seen.length === 0);
  }

  // A quick tap is the browser's, exactly as it is inside a window body.
  {
    const el = new FakeEl();
    wireLongPress(el);
    el.send("touchstart", ev([touch(200, 10)], 0));
    el.send("touchend", ev([], 120));
    clause("a tap on chrome menus NOTHING", el.seen.length === 0);
  }

  // A cancelled stream menus nothing, and a second finger abandons the track.
  {
    const el = new FakeEl();
    wireLongPress(el);
    el.send("touchstart", ev([touch(200, 10)], 0));
    el.send("touchcancel", ev([], 200));
    el.send("touchend", ev([], LONG_PRESS_MS + 40));
    clause("a cancelled hold on chrome menus NOTHING", el.seen.length === 0);
  }
  {
    const el = new FakeEl();
    wireLongPress(el);
    el.send("touchstart", ev([touch(200, 10), touch(300, 10)], 0));
    el.send("touchend", ev([], LONG_PRESS_MS + 40));
    clause("two fingers on chrome menu NOTHING", el.seen.length === 0);
  }

  // The unwire is real, which is what keeps a destroyed frame from holding its listeners.
  {
    const el = new FakeEl();
    const off = wireLongPress(el);
    off();
    el.send("touchstart", ev([touch(200, 10)], 0));
    el.send("touchend", ev([], LONG_PRESS_MS + 40));
    clause("an unwired element menus NOTHING", el.seen.length === 0);
  }
}

// ---- the report ----

const failed = results.filter((r) => !r.ok);
const names = new Set(failed.map((r) => r.name));
for (const r of results) {
  console.log(`${r.ok ? "  ok  " : " FAIL "} ${r.name}` + (r.ok ? "" : `  (got ${r.got})`));
}
console.log(`\n${results.length - failed.length} of ${results.length} clauses`);

if (!controls.size) {
  if (failed.length) {
    console.log("\nthe clean run must be 100%");
    process.exit(1);
  }
  console.log("clean");
  process.exit(0);
}

// A control is scored against its declared subset, and a control that moved MORE than it declared
// is a control that proved less: it may have broken the clause it was about by breaking something
// underneath it.
let bad = 0;
for (const name of controls) {
  const spec = CONTROLS[name];
  if (!spec) { console.log(`\nunknown control ${name}`); process.exit(2); }
  const want = new Set(spec.moves);
  const missing = [...want].filter((c) => !names.has(c));
  const extra = [...names].filter((c) => !want.has(c));
  console.log(`\ncontrol ${name}: ${spec.why}`);
  console.log(`  declared ${want.size}, moved ${names.size}`);
  if (missing.length) { console.log(`  did NOT move: ${missing.join("; ")}`); bad += 1; }
  if (extra.length) { console.log(`  ALSO moved: ${extra.join("; ")}`); bad += 1; }
  if (!missing.length && !extra.length) console.log("  moved exactly its declared subset");
}
process.exit(bad ? 3 : 0);
