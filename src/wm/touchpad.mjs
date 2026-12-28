// THE ON-SCREEN CONTROL PAD: KEYS THAT STAY DOWN, AND SEVERAL AT ONCE.
//
// It exists for the one thing a phone's own keyboard cannot give a program, and `src/wm/touch.mjs`
// cannot either. That module translates a finger into the gestures this shell already has — a tap
// is a click, a hold is a right press, a drag is a wheel — and every one of them is an INSTANT:
// even the hold reaches a process as a press and a release in the same turn
// (`src/wm/winhost.mjs`'s `lift`). A program built on "which keys are down right now" receives
// nothing it can use from any of them.
//
// `src/bin/doom.mjs` is that program and says so in its own terms: `HELD_ACTIONS` is the six
// directions, `BUTTON_ACTIONS` is the trigger, `makeHolds`/`noteHold`/`releaseHold` keep the set,
// and `thrustHeld` walks it once a tic. Constraint 394 records three failed attempts at smooth
// movement while a hold was INFERRED from platform key repeat, and the fix was to ask for real
// releases (`WINF_KEY_RELEASE`). The platform keyboard a phone offers cannot serve that: it has no
// arrows, it cannot deliver a bare modifier at all, and for a character that arrives as TEXT rather
// than as `keydown` it delivers a press with NO release (`src/wm/winhost.mjs`'s `beforeinput`
// path) — which drops the program straight back onto the inference 394 removed.
//
// WHAT THIS IS NOT. It is not a keyboard: a keyboard is the platform's and already exists. It is
// not a gamepad for one program either — nothing here names Doom, and a shell that did would be the
// boundary this project is built to keep. It is a KEYPAD of the keys a hand needs to hold, offered
// to whatever window the reader turns it on for.
//
// WHY A separate file and NOT A branch in `winhost.mjs`: the layout and the key table are a total
// function over a box, so they are checkable under plain node in milliseconds, and
// `src/wm/winhost.mjs` is not — it needs a document, a kernel and a window. The split is
// `src/wm/touch.mjs`'s, for its reason. (constraint 482)

// A RELATIVE import, which is what every other module under `src/wm/` uses. The server-absolute
// spelling is a PROGRAM's (`docs/PROGRAMS.md`); page-side modules are loaded by the page and a
// `/src/...` specifier here would need the loader every probe would then have to install.
import { TARGET_MIN_PX } from "./touch.mjs";

/**
 * The gap between two keys of the pad, in CSS px.
 *
 * NOT ZERO AND NOT DECORATION. Two 44 px targets that touch are one 88 px target with a seam a
 * reader cannot feel, and the whole point of the figure beside it is that a finger lands where it
 * aimed. WCAG 2.2 SC 2.5.8 counts spacing as part of a target's size — an undersized control passes
 * when "a 24 CSS pixel diameter circle centered on the bounding box of each ... does not intersect"
 * its neighbour's <https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html> — so the
 * gap is the same kind of quantity as the side and is declared beside it.
 */
export const PAD_GAP_PX = 8;

/** How far the pad sits from the client area's edges, in CSS px. The same figure as the gap: a key
 *  flush against the frame is a key whose outer half is the window border. */
export const PAD_MARGIN_PX = 8;

/**
 * One key's side, in CSS px — `TARGET_MIN_PX`, imported and not restated.
 *
 * The AAA figure and not the AA one, for the reason `src/wm/touch.mjs` gives where both are
 * declared: these are the targets a hand AIMS at, under time pressure, while the other hand holds
 * the device. The resize grips take the AA floor on their edges because two opposing 44 px grips
 * would eat a narrow window's client area; a pad has no such pressure, because it is drawn only
 * where a reader asked for it.
 */
export const PAD_KEY_PX = TARGET_MIN_PX;

/**
 * EVERY KEY THE PAD OFFERS, AS DATA.
 *
 * `key` is a `KeyboardEvent.key` value and nothing else, because that is the one field this shell's
 * two translators read: `keysymForKey` in `src/wm/winhost.mjs` maps `ArrowUp` and its three
 * siblings to `WKEY_*`, and `bytesForKey` in `src/wm/terminal.mjs` turns `Enter`, `Tab`, `Escape`
 * and any single character into bytes. So a row here needs no mapping of its own and CANNOT
 * disagree with a physical key — which is the same reason `src/wm/touch.mjs` dispatches real mouse
 * events rather than building records (constraint 367).
 *
 * WHY THESE EIGHT. The four arrows are what a phone's keyboard does not have at all, and they are
 * also the only non-character keys anything in this tree binds as a DIRECTION. The four actions are
 * each the canonical spelling of a thing a program needs from a hand and `bytesForKey` already
 * carries: a trigger, a confirm, a cancel, and the one spare named key.
 *
 * `use` IS REACHABLE AND THAT IS WHY `Tab` IS HERE. A pad with a letter on it would be a pad built
 * for one program; `src/bin/doom.mjs`'s `KEY_TOKENS` spells `TAB`, and since the `map` row was
 * removed (its own §17 note) nothing in that program binds it — so `use` takes `TAB` as a second
 * token beside `e`, the way `forward` has always taken `UP` beside `w`. The pad stays general and
 * the door still opens.
 *
 * NO MODIFIER ROW. `src/bin/doom.mjs`'s `MOD_TOKENS` comment carries the reason and it is the ABI's,
 * not a choice here: a bare modifier press reaches a process as NOTHING AT ALL (constraint 393).
 * A Shift key on this pad would be a key that looks held and delivers nothing, which is worse than
 * its absence.
 *
 * `lane`/`rank` place a key in its own group's grid, counted from the group's corner. They are
 * DATA and not geometry: `padBoxes` turns them into pixels, so a layout change is a number there
 * and never a re-spelled table here.
 *
 * `name` IS THE ACCESSIBLE NAME AND `label` IS THE GLYPH, and they are two fields because a screen
 * reader announcing "black up-pointing triangle" has told a reader nothing. The four arrows are the
 * case that forces the split; the actions happen to read the same either way, and are spelled out
 * rather than aliased so the table has one shape.
 */
export const PAD_KEYS = Object.freeze([
  Object.freeze({ id: "up", label: "▲", name: "Up", key: "ArrowUp",
    group: "dpad", lane: 1, rank: 0 }),
  Object.freeze({ id: "left", label: "◀", name: "Left", key: "ArrowLeft",
    group: "dpad", lane: 0, rank: 1 }),
  Object.freeze({ id: "down", label: "▼", name: "Down", key: "ArrowDown",
    group: "dpad", lane: 1, rank: 1 }),
  Object.freeze({ id: "right", label: "▶", name: "Right", key: "ArrowRight",
    group: "dpad", lane: 2, rank: 1 }),
  Object.freeze({ id: "fire", label: "Fire", name: "Fire", key: " ",
    group: "act", lane: 1, rank: 0 }),
  Object.freeze({ id: "use", label: "Use", name: "Use", key: "Tab",
    group: "act", lane: 0, rank: 1 }),
  Object.freeze({ id: "enter", label: "OK", name: "OK", key: "Enter",
    group: "act", lane: 1, rank: 1 }),
  Object.freeze({ id: "menu", label: "Esc", name: "Escape", key: "Escape",
    group: "act", lane: 2, rank: 1 }),
]);

/** How many lanes and ranks a group spans, derived from the table rather than written twice. */
function groupSpan(group) {
  let lanes = 0;
  let ranks = 0;
  for (const k of PAD_KEYS) {
    if (k.group !== group) continue;
    lanes = Math.max(lanes, k.lane + 1);
    ranks = Math.max(ranks, k.rank + 1);
  }
  return { lanes, ranks };
}

/**
 * WHERE EVERY KEY SITS IN A `w` x `h` CLIENT AREA, CSS px: `[{id, key, label, x, y, side}]`.
 *
 * The d-pad takes the BOTTOM LEFT and the actions the BOTTOM RIGHT, which is where two thumbs
 * already are on a device held in two hands, and is what every handheld since the Game Boy has
 * done. The top of the client area is left alone entirely: it is the program's picture, and a pad
 * across the middle of it would be a pad over the thing being played.
 *
 * IT RETURNS AN EMPTY LIST RATHER THAN OVERLAPPING KEYS when the client area cannot hold both
 * groups side by side. A pad drawn into a box too small for it puts the d-pad under the actions and
 * every press lands on two keys; answering "nothing fits" lets the caller say so instead. The test
 * is the two groups plus one gap between them, because that is the arrangement — not the sum of the
 * keys, which would fit in a box that cannot hold the margins.
 *
 * Both axes, and the second is not symmetry for its own sake: a landscape phone is about 350 CSS px
 * tall and a window on it has well under 200 px of client area below its caption.
 */
export function padBoxes(w, h, side = PAD_KEY_PX, gap = PAD_GAP_PX, margin = PAD_MARGIN_PX) {
  const dpad = groupSpan("dpad");
  const act = groupSpan("act");
  const pitch = side + gap;
  const widthOf = (span) => span.lanes * pitch - gap;
  const heightOf = (span) => span.ranks * pitch - gap;
  const needW = margin * 2 + widthOf(dpad) + gap + widthOf(act);
  const needH = margin * 2 + Math.max(heightOf(dpad), heightOf(act));
  if (!(w >= needW) || !(h >= needH)) return [];
  const out = [];
  for (const k of PAD_KEYS) {
    const span = k.group === "dpad" ? dpad : act;
    // The d-pad is measured from the left edge and the actions from the RIGHT, so a wider window
    // puts the two groups further apart rather than leaving the right-hand thumb reaching inwards.
    const x0 = k.group === "dpad" ? margin : w - margin - widthOf(span);
    const y0 = h - margin - heightOf(span);
    out.push({
      id: k.id, key: k.key, label: k.label, group: k.group, side,
      x: Math.round(x0 + k.lane * pitch),
      y: Math.round(y0 + k.rank * pitch),
    });
  }
  return out;
}

/** Does a `w` x `h` client area have room for the pad at all? One function, so a caller cannot ask
 *  the question a second way and get a second answer. */
export const padFits = (w, h, side = PAD_KEY_PX, gap = PAD_GAP_PX, margin = PAD_MARGIN_PX) =>
  padBoxes(w, h, side, gap, margin).length > 0;

/**
 * BUILD THE PAD INTO `into`, AND ANSWER A HANDLE: `{el, layout(w, h), destroy()}`.
 *
 * `onKey(key, down)` is called with a `KeyboardEvent.key` value and whether it has just gone down.
 * WHAT TO DO WITH IT IS THE CALLER'S, and that division is the point: this file decides what a
 * press IS and `src/wm/winhost.mjs` decides what it DOES, so the record a program receives comes
 * off the same line of code a physical key's does.
 *
 * MULTI-TOUCH IS THE POINTER EVENTS' OWN, not something counted here. Each finger is its own
 * `pointerId` with its own `pointerdown`/`pointerup` on its own element, so three keys held at once
 * are three independent downs and no release until each of the three lifts. That is the whole
 * feature, and it is the reason the pad is DOM elements rather than hit-tested regions of one
 * canvas: one element would see one pointer stream and would have to re-derive which keys a hand
 * was covering.
 *
 * THE CONTAINER PASSES PRESSES THROUGH AND THE KEYS DO NOT. `pointer-events: none` on the box and
 * `auto` on each key means the gaps between keys, and the whole picture above them, still belong to
 * the program — so turning the pad on costs a reader the eight squares and nothing else.
 *
 * AND THE TOUCHES ARE KEPT FROM `#wireTouch`. A key is inside `win.bodyEl`, so without this a hold
 * on `Fire` would ALSO start a `TouchTrack` and raise a context menu into the program under it. The
 * `touchstart` listener stops propagation, so no track is ever created for a finger that landed on
 * a key — which is also why nothing needs to be stopped in the capture phase: `#wireTouch`'s
 * `touchmove` is a capture listener and runs first, but it returns at once when there is no track.
 */
export function wirePad(into, onKey, view = null) {
  const doc = into.ownerDocument;
  const win = view || doc.defaultView;
  const el = doc.createElement("div");
  el.className = "touch-pad";
  el.dataset.touchPad = "1";
  /* NOT `aria-hidden`, AND IT WAS. These are eight visible controls and the only route a reader on
   * this device has to a held key, so hiding them from the accessibility tree would leave a screen
   * reader on the one device class this feature exists for with no path at all. The precedent that
   * misled it is `#softKeys`, where `aria-hidden` is right because the element is an invisible 1x1
   * helper reached only by `.focus()` — the opposite case. Constraint 379 records this same class of
   * defect for that helper, and each key carries `role` and `aria-label` below. */
  /* The geometry is INLINE for `#softKeys`' reason: a host that does not install `src/wm/aero.mjs`
   * still has to be playable, so the pad may not depend on a skin for being POSITIONED. What the
   * skin owns is how it LOOKS, which is the `.touch-pad` rule there. */
  el.style.cssText = "position:absolute;left:0;top:0;right:0;bottom:0;pointer-events:none;"
    + "touch-action:none;z-index:2";
  /* AND THE CONTAINER NEEDS A POSITIONED ANCESTOR, which only the SKIN was providing.
   * `position: absolute` resolves against the nearest positioned ancestor, and `bodyEl` is
   * positioned by `.aero-desktop .window-body` — a stylesheet four of the five surface pages do not
   * load (`src/wm/winhost.mjs`). On those the pad would anchor to the initial containing block while
   * its keys were placed from `bodyEl.clientWidth`, putting the pad outside the window it belongs
   * to — the exact dependency the comment above says it does not have.
   *
   * ONLY WHEN THE COMPUTED POSITION IS `static`, never unconditionally: `bodyEl` is `absolute` on a
   * skinned host, and writing `relative` inline would OVERRIDE that and move every window's client
   * area. */
  if (win.getComputedStyle(into).position === "static") into.style.position = "relative";

  /** The key elements by id, so `layout` moves what it built rather than rebuilding it: a pad
   *  rebuilt on every resize would drop a key a finger was holding, and the release would never
   *  come. */
  const cells = new Map();
  /** Which keys are down BY THIS PAD, so `destroy` can release them. A pad removed while a finger
   *  held `Fire` would leave the program holding a trigger for ever — the mirror of the missing-up
   *  defect constraint 378 records for a tap. */
  const held = new Set();

  const send = (key, down) => {
    if (down) {
      if (held.has(key)) return;
      held.add(key);
    } else if (!held.delete(key)) {
      return;
    }
    onKey(key, down);
  };

  /**
   * WHICH POINTERS ARE ON EACH KEY — a SET per key and not a boolean, which it was.
   *
   * MEASURED AGAINST THE CLAIM THIS FILE MAKES. With one flag, a second finger landing on a key
   * already held is correctly suppressed (`send` returns early), and then its LIFT clears the flag
   * and dispatches the release while the first finger is still down. The program sees the trigger
   * let go with a finger on it, which is the opposite of "no release until each of them lifts".
   * Two fingers on one key is not a contrived gesture on a 44 px target under a thumb.
   *
   * The key is released when the set EMPTIES, so the order the fingers land and lift in does not
   * matter — which is the property a boolean cannot have.
   */
  const onKeyNow = new Map(PAD_KEYS.map((k) => [k.id, new Set()]));
  /** Each key's own release, so `layout` can let go of a key it is about to hide. */
  const releasers = new Map();

  for (const k of PAD_KEYS) {
    const b = doc.createElement("div");
    b.className = "touch-pad-key";
    b.dataset.padKey = k.id;
    b.textContent = k.label;
    /* A CONTROL A SCREEN READER CAN FIND. `div` and not `button` because a button's own default
     * actions — focus on press, activate on Enter or Space — are exactly what this must not do: a
     * pad key is a HOLD, and Space is one of the keys it sends. So the role is declared instead,
     * and the name is the key rather than the glyph: "Fire" reads as a word and "▲" reads as
     * nothing at all. */
    b.setAttribute("role", "button");
    b.setAttribute("aria-label", k.name);
    /* `box-sizing: border-box` IS GEOMETRY AND SO IT IS INLINE. `.aero-desktop .touch-pad-key`
     * adds a 1 px border, and without this a key laid out at 44 renders a 46 px border box — so the
     * rendered gap between two keys of a group is 6 px against a declared 8, and `PAD_GAP_PX`'s own
     * WCAG spacing argument does not hold for the thing on the screen. With it, the skin may add any
     * border it likes and the figures in this file stay the figures a finger meets.
     *
     * `display` IS NOT HERE, AND THAT IS CONSTRAINT 477 AGAIN. An inline declaration outranks every
     * stylesheet rule, so `display:grid` written here made `b.hidden` inert — a key with nowhere to
     * go stayed drawn at its stale position, still `pointer-events: auto`, delivering keys over the
     * program's picture, while `el.dataset.padKeys` said 0 and any probe filtering on `!k.hidden`
     * agreed with it. That is the same trap `.window` had, inside the change that fixed `.window`.
     * Centring a label is appearance, so it belongs to the skin, where a `[hidden]` rule can
     * outrank it. An unskinned host gets an off-centre glyph and a pad that still hides. */
    b.style.cssText = "position:absolute;box-sizing:border-box;pointer-events:auto;"
      + "touch-action:none;user-select:none;-webkit-user-select:none";
    b.addEventListener("pointerdown", (e) => {
      /* The default action is refused so the press does not move focus. Nothing here needs focus —
       * the key event is dispatched AT the window's keyboard helper by the caller rather than typed
       * into whatever is focused — and taking it would blur the helper and stop the platform
       * keyboard working for the same window. */
      e.preventDefault();
      try {
        b.setPointerCapture(e.pointerId);
      } catch (error) {
        /* A capture may throw for a pointerId no live pointer owns, which Firefox does and Chrome
         * does not (constraint 175). Without the capture a finger that slides off the key never
         * delivers its `pointerup` to this element, so the catch counts for nothing and the release
         * below is what must not be lost — `pointercancel` and `pointerleave` are both wired. */
      }
      onKeyNow.get(k.id).add(e.pointerId);
      b.dataset.padDown = "1";
      send(k.key, true);
    });
    /** One pointer came off this key. The key is released when the LAST of them does. */
    const up = (e) => {
      const on = onKeyNow.get(k.id);
      // `e` MAY BE ABSENT: `release` below calls this with no event to force a key up.
      if (e && e.pointerId !== undefined) {
        if (!on.delete(e.pointerId)) return;
      } else {
        on.clear();
      }
      if (on.size) return;
      delete b.dataset.padDown;
      send(k.key, false);
    };
    b.addEventListener("pointerup", up);
    b.addEventListener("pointercancel", up);
    /* AND A FINGER THAT SLID OFF. With a capture held this cannot fire, but a capture that THREW
     * leaves it as the only release there is — and a key stuck down is the one failure this pad may
     * not have. */
    b.addEventListener("pointerleave", up);
    releasers.set(k.id, up);
    // See the header: this is what keeps a press on a key out of `#wireTouch`'s gesture translator.
    for (const kind of ["touchstart", "touchmove", "touchend", "touchcancel"]) {
      b.addEventListener(kind, (e) => e.stopPropagation(), { passive: true });
    }
    el.append(b);
    cells.set(k.id, b);
  }
  into.append(el);

  /** Place the keys for the client area as it is now. Answers how many were placed, so a caller can
   *  tell "laid out" from "there was no room". */
  const layout = (w, h) => {
    const boxes = padBoxes(w, h);
    const placed = new Set();
    for (const box of boxes) {
      const b = cells.get(box.id);
      if (!b) continue;
      b.style.left = `${box.x}px`;
      b.style.top = `${box.y}px`;
      b.style.width = `${box.side}px`;
      b.style.height = `${box.side}px`;
      b.hidden = false;
      placed.add(box.id);
    }
    /* A key with nowhere to go is HIDDEN and not left at its last position, which would be a key
     * drawn over the program's picture reporting a box it no longer occupies.
     *
     * AND IT IS RELEASED BEFORE IT IS HIDDEN. A window resized small while a finger held `Fire`
     * would otherwise take the key off the screen with the program still holding the trigger, and
     * no later event could clear it: the element is gone, so its own `pointerup` never arrives.
     * This is `destroy`'s rule applied to one key rather than to the pad. */
    for (const [id, b] of cells) {
      if (placed.has(id)) continue;
      const release = releasers.get(id);
      if (release) release();
      b.hidden = true;
    }
    el.dataset.padKeys = String(placed.size);
    return placed.size;
  };

  const destroy = () => {
    /* Every key this pad is holding is released FIRST, while the caller's `onKey` still has a
     * window to send to.
     *
     * THROUGH EACH KEY'S OWN `up` AND NOT THROUGH `send` DIRECTLY, so there is ONE release path:
     * `up` clears the key's pointer set and its `data-pad-down` as well as sending, and a second
     * route that only sent would leave both behind on a pad that is about to be dropped. */
    for (const release of releasers.values()) release();
    el.remove();
  };

  return { el, layout, destroy, held, win };
}

/**
 * The module's own audit, run at load for `src/abi.mjs`'s `selfTest`'s reason: a layout table that
 * disagrees with itself must not load at all.
 */
export function selfTest() {
  const fail = [];
  if (PAD_KEY_PX !== TARGET_MIN_PX) {
    fail.push("a pad key is not the target floor it claims to be");
  }
  if (!(PAD_GAP_PX > 0)) fail.push("two keys with no gap are one key with a seam");
  const ids = new Set(PAD_KEYS.map((k) => k.id));
  if (ids.size !== PAD_KEYS.length) fail.push("two pad keys share an id");
  const keys = new Set(PAD_KEYS.map((k) => k.key));
  if (keys.size !== PAD_KEYS.length) fail.push("two pad keys send the same key");
  /* EVERY KEY MUST BE ONE THIS SHELL CAN ACTUALLY TRANSLATE, asserted against the two translators'
   * own vocabulary rather than against a copy: a row naming a key `bytesForKey` and `keysymForKey`
   * both answer nothing for is a button that does nothing, which is the defect constraint 393
   * records for Doom's own `map` row — advertised for a whole milestone and wired to nothing. */
  const NAMED_BYTES = new Set(["Enter", "Tab", "Backspace", "Escape"]);
  const ARROWS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);
  for (const k of PAD_KEYS) {
    const ok = ARROWS.has(k.key) || NAMED_BYTES.has(k.key) || k.key.length === 1;
    if (!ok) fail.push(`the pad offers ${JSON.stringify(k.key)}, which no translator here answers`);
    if (!k.label) fail.push(`the pad key ${k.id} has no label`);
    // AND AN ACCESSIBLE NAME, because a glyph is not one. A key reached only by a screen reader
    // announcing its Unicode name has no name a reader can act on.
    if (!k.name) fail.push(`the pad key ${k.id} has no accessible name`);
  }
  // A modifier would look held and deliver nothing (393), so the table must not name one.
  for (const k of PAD_KEYS) {
    if (["Shift", "Control", "Alt", "Meta"].includes(k.key)) {
      fail.push(`the pad offers the bare modifier ${k.key}, which reaches a process as nothing`);
    }
  }
  /* The layout, and the two things it owes: every key placed once, and no two keys overlapping.
   * Overlap is tested over the REAL boxes rather than argued from the pitch, because the pitch is
   * what a mistake would be in. */
  const boxes = padBoxes(1280, 800);
  if (boxes.length !== PAD_KEYS.length) fail.push("a desktop-sized client area did not fit the pad");
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i];
      const b = boxes[j];
      const apart = a.x + a.side <= b.x || b.x + b.side <= a.x
        || a.y + a.side <= b.y || b.y + b.side <= a.y;
      if (!apart) fail.push(`pad keys ${a.id} and ${b.id} overlap`);
    }
  }
  // AND EVERY KEY IS INSIDE THE BOX. A key at a negative offset is a key half under the frame.
  for (const b of padBoxes(390, 500)) {
    if (b.x < 0 || b.y < 0 || b.x + b.side > 390 || b.y + b.side > 500) {
      fail.push(`pad key ${b.id} is outside a 390x500 client area`);
    }
  }
  // the gap is a FLOOR between neighbours in a group, which is what the WCAG spacing clause is
  // about: two keys of one group must never be closer than the declared gap.
  const dpad = padBoxes(1280, 800).filter((b) => b.group === "dpad");
  const upKey = dpad.find((b) => b.id === "up");
  const downKey = dpad.find((b) => b.id === "down");
  if (upKey && downKey && downKey.y - (upKey.y + upKey.side) !== PAD_GAP_PX) {
    fail.push("two keys of the d-pad are not the declared gap apart");
  }
  // A box too small answers NOTHING rather than a pile. Both axes, for the landscape phone.
  if (padBoxes(100, 800).length !== 0) fail.push("a narrow client area still laid out a pad");
  if (padBoxes(1280, 40).length !== 0) fail.push("a short client area still laid out a pad");
  if (padFits(100, 800) !== false) fail.push("padFits disagrees with padBoxes about a narrow box");
  if (padFits(1280, 800) !== true) fail.push("padFits disagrees with padBoxes about a wide box");
  /* EVERY KEY HAS AN ACCESSIBLE NAME AND A GLYPH, AND THEY ARE NOT THE SAME FIELD. The arrows are
   * the case: a reader announcing "▲" has been told nothing. */
  for (const k of PAD_KEYS) {
    if (!k.name || !k.label) fail.push(`the pad key ${k.id} is missing a name or a label`);
  }
  if (new Set(PAD_KEYS.map((k) => k.name)).size !== PAD_KEYS.length) {
    fail.push("two pad keys answer to the same name");
  }
  if (fail.length) throw new Error(`src/wm/touchpad.mjs selfTest: ${fail.join("; ")}`);
  return true;
}

selfTest();
