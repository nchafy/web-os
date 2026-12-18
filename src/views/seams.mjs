// The seam: where two sections of one window meet, and what a reader may do to it.
//
// The owner's ask: "each section in dashboard should be expandable at the seams. all the dashboard
// in inspect should be resizable at seams". Every tab of `src/bin/inspect.mjs` is two or three
// sections sharing one client box, and until now every division between them was a pure function
// of the window size -- `paneLeftFor(wCss)`, `censusTopFor(viewH)`, `bandTopOf`. A reader who
// wanted more table and less pane had one lever, the window's own edge, which moves both.
//
// One definition for four views. A seam is the same object in each: a line, a grab zone wider than
// the line, a floor under each of the two sections, and a stored displacement. Four copies of that
// would be four answers to "how far may this be dragged", and the first divergence would be
// invisible from any one file -- which is the shape `bench/m25-grid/` measured on the two icon
// grids (constraint 320).
//
// The position is a default plus an OFFSET, and not an absolute. Each view already derives its
// seam from the extent it is drawn into, so storing the dragged position outright would freeze it:
// a window widened by 400 px would leave the pane where it was and give the whole gain to the
// table. The offset is a displacement from that derived default, so a resize moves a dragged seam
// by the same arithmetic it moves an untouched one, and zero is the reset.
//
// This module parses nothing, accounts nothing and draws through the caller's own `px`. It issues
// no syscall and holds no capability, which is `src/views/`' contract.

import { DL_FILL_RECT } from "/src/abi.mjs";

/**
 * The drawn line, and the zone a finger or a pointer may grab it in.
 *
 * They are two constants and MUST NOT be merged. The line is a hairline because a thick divider is
 * chrome where the sections' own paper already reads as a division; the zone is eight CSS px
 * because a one-pixel target is not hittable -- GTK's own `gtk-dnd-drag-threshold` is 8 px for the
 * same reason the pointer cannot be aimed that finely (`src/wm/touch.mjs` cites it). Drawing the
 * grab zone would be drawing a 17 px band, and sampling only the line would be a control nothing
 * can take hold of.
 */
export const SEAM_W = 1;
export const SEAM_GRAB = 8;

/**
 * The smallest either section may be squeezed to, in CSS px.
 *
 * Not zero, and not a view's own row height: a section dragged to nothing is a section a reader
 * cannot get back, because the seam that would restore it is then under the window's own edge.
 * Forty px is two rows of the smallest table here plus its rule, so whatever is left is still
 * recognisable as the section it is.
 */
export const SEAM_FLOOR = 40;

/** The seam's own colours, named so a view does not pick two more. */
export const SEAM_INK = Object.freeze({
  /* The line itself, at rest. */
  LINE: 0x3c4a58ff,
  /* The line while a reader is holding it, so a drag is visibly a drag and not a redraw. */
  HELD: 0x7fb2ffff,
  /* The grip: three short marks at the seam's midpoint, which is how a reader LEARNS a SECTION
   * divider is draggable at all. A horizontal hairline across a pane is indistinguishable from a
   * rule without it. A column boundary declares `grip: false` and carries no marks; `seamOps` has
   * the reason. */
  GRIP: 0x6a7f94ff,
});

/** The grip's marks: how many, how wide they are across the seam, and their pitch along it. */
const GRIP_MARKS = 3;
const GRIP_LEN = 10;
const GRIP_GAP = 4;

/**
 * Every seam's position, resolved against one box and one set of offsets.
 *
 * `seams` is a view's own frozen table, one row per division:
 *
 *   { id, axis: "x" | "y", of: (box) => cssDefault, lo?, hi?, span?: (box) => [from, to] }
 *
 * `axis` is the axis the seam MOVES along, so an `"x"` seam is a vertical line. `of` is the
 * view's existing derivation, handed the box so it keeps tracking the window. `lo` and `hi` bound
 * the seam within the box, defaulting to `SEAM_FLOOR` from each edge -- a view states them only
 * where a section has chrome of its own that cannot shrink.
 *
 * `span` is how far the seam REACHES across the other axis, and it is why that axis is tested at
 * all. A seam between a table and a pane runs the window's full height; a seam between two
 * sections OF that pane runs only the pane's width, and a press in the table at the same y is the
 * table's press. Without it the second seam is grabbable from the first section, measured: a press
 * at x = 10 on the census seam's own y answered `census` across the whole table.
 *
 * `span` MAY return two more numbers, `[from, to, inkFrom, inkTo]`: the part of the band the mark
 * is DRAWN in, where the whole band stays grabbable. A COLUMN boundary declares one. Its hairline
 * is a divider between two heads and must stop above the header rule, or the two marks overlap and
 * the rule reads as thickening at every boundary; its grab zone reaches past the rule, because a
 * press on the rule is a press on the boundary a reader is aiming at.
 *
 * It arrives on `span` and not as a field of its own because `src/views/columns.mjs` builds a
 * boundary's row and passes the view's band through verbatim: the band is the only channel a
 * column boundary has. The pair is CLAMPED into `[from, to]` here, so a view cannot draw a mark
 * where its seam cannot be grabbed -- which is the live-looking control this file already refuses
 * in the other direction.
 *
 * Returns one frozen row per seam: `{ id, axis, pos, lo, hi, at, from, to, inkFrom, inkTo }`,
 * where `pos` is the clamped position and `at` is the unclamped default, so a caller can tell a
 * seam at its floor from one that was never moved.
 */
function bound(v, box, fallback) {
  const n = typeof v === "function" ? v(box) : v;
  return Number.isFinite(n) ? n : fallback;
}

export function seamFrame(seams, box, offsets) {
  const off = offsets || {};
  return Object.freeze(seams.map((s) => {
    const extent = s.axis === "x" ? box.w : box.h;
    /* `lo` and `hi` may each be a number or a function of the box, because a floor is sometimes a
     * constant (a pad) and sometimes derived (one panel's height off the bottom). Two spellings and
     * not two fields: a view that states the wrong one gets a NaN bound, which clamps to NaN and
     * hit-tests nothing -- so `bound` refuses a non-finite answer rather than passing it on. */
    const lo = bound(s.lo, box, SEAM_FLOOR);
    /* Floored at `lo`, because a box too small for two sections and a seam would otherwise answer
     * `hi < lo` -- a clamp that inverts, which pins the seam to the side a reader did not drag it
     * to and reads as a seam moving by itself. A window that small has no legal position for the
     * seam, so the honest answer is the only one left: both sections at their floor, the seam
     * against the near edge. The `hi` a view states is floored the same way. */
    const hi = Math.max(lo, bound(s.hi, box, extent - SEAM_FLOOR));
    const at = s.of(box);
    const want = at + (Number.isFinite(off[s.id]) ? off[s.id] : 0);
    const across = s.axis === "x" ? box.h : box.w;
    const span = s.span ? s.span(box) : [0, across];
    /* Clamped into the grabbable band and never trusted as given, because a mark outside the zone
       it belongs to is a control that does nothing along the part a reader can see -- the defect
       `seamOps` names one axis over. An absent or non-finite pair is the whole band, which is
       every section divider and every view that has not been told where its gutter is. */
    const inkLo = Number.isFinite(span[2]) ? Math.max(span[0], span[2]) : span[0];
    const inkHi = Number.isFinite(span[3]) ? Math.min(span[1], span[3]) : span[1];
    /* Ordered as well as clamped, and in that order: a pair whose ends are the wrong way round
       answers a negative length, which draws nothing and reports nothing -- a mark that vanished
       is the same picture as a seam that was never there. `inkFrom` is capped at the band's far
       end first, so the floor under `inkTo` cannot carry it back outside. */
    const inkFrom = Math.min(inkLo, span[1]);
    return Object.freeze({
      id: s.id, axis: s.axis, at, lo, hi, from: span[0], to: span[1],
      grip: s.grip !== false,
      inkFrom, inkTo: Math.max(inkHi, inkFrom),
      /* A row MAY declare a narrower zone than `SEAM_GRAB`, and only one kind of seam does. Two
         section dividers are never close together, but COLUMN boundaries can be: a right-aligned
         column followed by a left-aligned one puts their anchors 10 to 12 px apart with their ink
         nowhere near each other, and `seamAt` answers the FIRST row whose zone holds the point --
       so
         at a flat 8 px each side the second boundary is drawn where a reader can see it and
         grabbable only on one edge. Measured: wchan's `SID`@302 beside `WCHAN`@314, and strace's
         `RECORD`@108 beside `COMMAND`@118. The alternative was moving those columns, which would
         correct a layout that is right. */
      grab: Number.isFinite(s.grab) ? s.grab : SEAM_GRAB,
      pos: Math.max(lo, Math.min(hi, want)),
    });
  }));
}

/**
 * Which seam a point grabs, or `null`.
 *
 * It REFUSES a point rather than answering the nearest seam, which is `itemAtPoint`'s rule and not
 * `cellAtPoint`'s: a press that lands in a section is that section's press, and a quantizer here
 * would hand every press in a window to whichever divider was closest (constraint 320).
 *
 * The cross axis is tested against the seam's declared `span` and not against the box, because a
 * seam that divides one section does not reach the others -- see `seamFrame`.
 */
export function seamAt(frame, xCss, yCss) {
  for (const s of frame) {
    const v = s.axis === "x" ? xCss : yCss;
    const w = s.axis === "x" ? yCss : xCss;
    const grab = Number.isFinite(s.grab) ? s.grab : SEAM_GRAB;
    if (Math.abs(v - s.pos) <= grab && w >= s.from && w <= s.to) return s.id;
  }
  return null;
}

/**
 * The offset `id` needs to sit under a pointer at `(xCss, yCss)`.
 *
 * The caller stores what this returns and hands it back through `seamFrame`, so the clamp happens
 * in one place. Returning the offset and not the position is what keeps a dragged seam tracking a
 * resize: a position would have to be re-derived against the new box by whoever stored it, which
 * is the second derivation this module exists to prevent.
 */
export function seamOffsetFor(frame, id, xCss, yCss) {
  const s = frame.find((r) => r.id === id);
  if (!s) return null;
  const v = s.axis === "x" ? xCss : yCss;
  return Math.round(Math.max(s.lo, Math.min(s.hi, v)) - s.at);
}

/**
 * The seams, as display-list ops: a hairline across the box and a grip at its midpoint.
 *
 * `held` is the id a reader is dragging, or null. `px` is the caller's own scaler -- this module
 * never reads a ratio, because a view's ops are in device px and the ratio belongs to the process
 * that owns the surface.
 */
export function seamOps(frame, box, px, held) {
  const ops = [];
  const thick = Math.max(1, px(SEAM_W));
  for (const s of frame) {
    const ink = s.id === held ? SEAM_INK.HELD : SEAM_INK.LINE;
    /* Drawn over `inkFrom`..`inkTo`, which `seamFrame` has already clamped inside the zone the
     * seam is grabbable in: a line longer than its hit zone is a control that does nothing along
     * most of its length, which is the live-looking button this repo treats as the defect. The
     * other direction -- a zone longer than the mark -- is `SEAM_GRAB`'s own rule across the
     * seam, applied along it, and is what keeps a 3 px gutter mark hittable. */
    const along = s.inkTo - s.inkFrom;
    if (s.axis === "x") {
      ops.push({
        op: DL_FILL_RECT, a0: px(s.pos), a1: px(s.inkFrom), a2: thick, a3: px(along), a4: ink,
      });
    } else {
      ops.push({
        op: DL_FILL_RECT, a0: px(s.inkFrom), a1: px(s.pos), a2: px(along), a3: thick, a4: ink,
      });
    }
    /* The grip, centred in the drawn band. Its marks reach ACROSS the seam and are spaced ALONG
     * it, so the mark for an `"x"` seam is a short horizontal tick and the seam is vertical.
     *
     * The pitch is the declared gap or as much of it as the band can hold, whichever is smaller,
     * so the marks are always INSIDE the band they belong to. Without that a gutter three pixels
     * deep is drawn with marks six pixels above and below it -- back over the text the band was
     * chosen to clear, with the module reporting nothing. At a long span it is the declared gap
     * and the picture is unchanged; at a short one the marks close up into one block, which is
     * the honest degrade: a handle a reader can see is better than three they cannot. */
    /* A row MAY refuse the grip, and every COLUMN boundary does. The marks reach ACROSS the seam,
       so a grip on a column boundary is a 10 px horizontal tick in a header gutter a few pixels
       deep -- which is an underscore between two column names. The owner reported exactly that,
       as a *"random phantom column mover"* and then as marks that *"read as typos"*. A vertical
       hairline between two heads needs no grip: it is what Explorer, `NSTableView` and every
       spreadsheet draw, so the convention carries the affordance where a pane divider has none.
       `SEAM_OPS_EACH` is unchanged and still prices the marks, because it is a worst case over a
       frame of mixed rows and a view's batch may not depend on which kind it holds. */
    if (s.grip === false) continue;
    const mid = s.inkFrom + along / 2;
    const gap = Math.min(GRIP_GAP, Math.max(0, along - SEAM_W) / GRIP_MARKS);
    const span = GRIP_MARKS * gap;
    for (let i = 0; i < GRIP_MARKS; i += 1) {
      const a = mid - span / 2 + i * gap;
      if (s.axis === "x") {
        ops.push({
          op: DL_FILL_RECT, a0: px(s.pos - GRIP_LEN / 2), a1: px(a),
          a2: px(GRIP_LEN), a3: thick, a4: s.id === held ? SEAM_INK.HELD : SEAM_INK.GRIP,
        });
      } else {
        ops.push({
          op: DL_FILL_RECT, a0: px(a), a1: px(s.pos - GRIP_LEN / 2),
          a2: thick, a3: px(GRIP_LEN), a4: s.id === held ? SEAM_INK.HELD : SEAM_INK.GRIP,
        });
      }
    }
  }
  return ops;
}

/** What `seamOps` costs a batch, per seam. Derived, because `DL_MAX_OPS` is spent by construction
 *  and a batch one op over it draws nothing at all (constraint 293). */
export const SEAM_OPS_EACH = 1 + GRIP_MARKS;

/**
 * The verb a press produces, or "", and the verb a release produces.
 *
 * A seam drag is STICKY, and that is not a convenience. The grab zone is 8 px and a pointer sample
 * arrives per frame, so a reader dragging at any speed leaves the zone between two samples: a seam
 * that only moved while the pointer was over it would stop dead under a normal drag and look
 * broken. `st.seamHeld` is the whole of that stickiness, and `seamRelease` is what ends it -- which
 * is why `src/bin/inspect.mjs` forwards a buttonless pointer record at all.
 */
export function seamPressVerb(st, frame, xCss, yCss, down) {
  if (st.seamHeld) {
    const off = seamOffsetFor(frame, st.seamHeld, xCss, yCss);
    return off === null ? "" : `seamTo:${st.seamHeld}:${off}`;
  }
  if (!down) return "";
  const id = seamAt(frame, xCss, yCss);
  if (!id) return "";
  const off = seamOffsetFor(frame, id, xCss, yCss);
  return off === null ? "" : `seamGrab:${id}:${off}`;
}

/**
 * `verb` applied to `st`, or `null` if it is not a seam verb.
 *
 * The three verbs are one mechanism and are kept apart so a harness can tell them apart: a grab
 * that did not move the seam is still a state change (the line changes colour), a move is the
 * drag, and a drop is the only thing that clears the hold.
 */
export function applySeamVerb(st, verb) {
  const moved = { changed: true, reread: false, rebuild: false, zero: false };
  if (verb === "seamDrop") {
    if (!st.seamHeld) return { changed: false, reread: false, rebuild: false, zero: false };
    st.seamHeld = null;
    return moved;
  }
  /* The id MAY contain a colon, so the offset is taken from the LAST one and not by a greedy field
     match. A column boundary is `col:FAIL%`, which carries a colon, capitals and a per cent sign --
     against the `[a-z]+` this used to spell, every column drag produced a verb the press answered
     and the reducer did not, so a boundary moved under the pointer and snapped back on release
     with nothing reporting it. `bench/seams/probe.mjs`' per-seam wiring clauses are what found it,
     which is why they loop over the frame rather than over a list of ids. */
  const m = /^seam(Grab|To):(.+):(-?\d+)$/.exec(verb);
  if (!m) return null;
  const [, kind, id, raw] = m;
  if (!id) return null;
  const to = Number(raw);
  if (!st.seamOffset) st.seamOffset = {};
  const was = st.seamOffset[id];
  if (kind === "Grab") st.seamHeld = id;
  st.seamOffset[id] = to;
  if (st.account) {
    st.account.seamDrags = (st.account.seamDrags | 0) + (kind === "Grab" ? 1 : 0);
    st.account.seamMoves = (st.account.seamMoves | 0) + (was === to ? 0 : 1);
    st.account.seamAt = `${id}:${to}`;
    /* A COLUMN drag is counted apart from a SECTION drag, because they are two readings of what a
       reader did: `seamDrags` says a divider moved, `colDrags` says which KIND. One counter cannot
       tell a reader who re-divided the window from one who re-sized a column. Counted HERE and not
       in each view, because every view delegates to this reducer and three copies of the test would
       be three chances to disagree about what a column id looks like. */
    if (id.startsWith("col:")) {
      st.account.colDrags = (st.account.colDrags | 0) + (kind === "Grab" ? 1 : 0);
      st.account.colAt = id.slice(4);
    }
  }
  return was === to && kind === "To"
    ? { changed: false, reread: false, rebuild: false, zero: false }
    : moved;
}

/** The account fields `applySeamVerb` INCREMENTS, so a host seeds them rather than publishing NaN
 *  at the first drag. Named here because this module is what writes them. */
export const SEAM_SEED = Object.freeze({ seamDrags: 0, seamMoves: 0, seamAt: "" });

/** Asserted at module load, like every other view's. A seam table whose floors cannot both be met
 *  is a seam that cannot be dragged anywhere, and the symptom is a line that does not move. */
export function selfTest() {
  const bad = [];
  if (SEAM_GRAB <= SEAM_W) bad.push("the grab zone must be wider than the line it grabs");
  if (SEAM_FLOOR <= SEAM_GRAB) {
    bad.push("a section at its floor must still be wider than the grab zone, or the seam at the "
      + "floor overlaps the window's own edge");
  }
  /* A box too small for two floors and a seam has no legal position. The clamp MUST NOT invert
   * there: `Math.max(lo, Math.min(hi, want))` with `hi < lo` answers `lo` for every input, which
   * is a seam that jumps to the far side of the window the moment a reader narrows it. */
  const tiny = seamFrame([{ id: "t", axis: "x", of: () => 50 }], { w: 60, h: 60 }, { t: -400 });
  if (tiny[0].hi < tiny[0].lo) bad.push("a box smaller than two floors inverts the clamp");
  if (tiny[0].pos !== SEAM_FLOOR) {
    bad.push(`a seam with no legal position must sit at its floor, not at ${tiny[0].pos}`);
  }
  if (GRIP_LEN <= 0 || GRIP_MARKS <= 0) bad.push("the grip must have marks");
  /* A drawn band is clamped into the grabbable one, and a mark drawn in it stays inside it. Both
   * are asserted over a band DEEPER than the grip's own reach and one SHALLOWER than it, because
   * the two are different arithmetic: the first is a clamp and the second is the pitch. A view's
   * gutter is three pixels deep and the declared pitch spans twelve, so a module that drew the
   * marks at their nominal spacing would put two of three back over the text. */
  const band = (lo, hi) => seamFrame(
    [{ id: "g", axis: "x", of: () => 50, span: () => [0, 100, lo, hi] }], { w: 200, h: 200 }, {},
  )[0];
  for (const [lo, hi] of [[-40, 400], [400, 500], [80, 20]]) {
    const row = band(lo, hi);
    if (row.inkFrom < row.from || row.inkTo > row.to || row.inkTo < row.inkFrom) {
      bad.push(`a drawn band of ${lo}..${hi} was published as ${row.inkFrom}..${row.inkTo} inside `
        + `${row.from}..${row.to}, which is not a span the seam can be grabbed over`);
    }
  }
  for (const [lo, hi] of [[40, 43], [10, 90]]) {
    const row = band(lo, hi);
    const out = seamOps([row], { w: 200, h: 200 }, (n) => n, null)
      .filter((o) => o.a4 === SEAM_INK.GRIP)
      .filter((o) => o.a1 < row.inkFrom || o.a1 + o.a3 > row.inkTo);
    if (out.length) {
      bad.push(`${out.length} of ${GRIP_MARKS} grip marks fall outside a ${hi - lo} px drawn band`);
    }
  }
  return bad;
}

const FAILED = selfTest();
if (FAILED.length) throw new Error(`src/views/seams.mjs: ${FAILED.join("; ")}`);
