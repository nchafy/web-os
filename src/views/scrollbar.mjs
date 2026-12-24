// A SCROLL BAR, AS NUMBERS: the track, the thumb, the travel between them, and the two
// conversions that relate a reader's drag to a view's offset.
//
// One subject and one axis's worth of arithmetic, which a vertical bar and a horizontal one share
// by being handed different lengths. It holds no capability, issues no syscall, reads no clock and
// closes over nothing — every function here is total over its arguments, which is what lets
// `src/bin/editor.mjs` and `src/bin/pdfview.mjs` both name it in `PROGRAM_IMPORTS`.
//
// IT IS A VIEW AND NOT A PROGRAM'S TABLE. `src/bin/editor.mjs` held all of it, and a program may
// not import another program however it is published (`PROGRAM_IMPORTS` in `src/kernel/exec.mjs`),
// so the second window that needed a thumb had the choice of a copy or this file. A copy is how two
// bars come to disagree about where "the end" is, which is the defect the one-source table in
// `CLAUDE.md` exists to prevent — and `src/views/seams.mjs` and `src/views/columns.mjs` already
// carry the same shape of geometry for the same reason (446).
//
// WHAT IS NOT HERE: the colours, the gutter's paper, and the ops. A bar is drawn by its caller out
// of `PALETTE`'s `BAR_THUMB`/`BAR_THUMB_EDGE` roles, because where the gutter sits inside a window
// is the window's own layout and not this file's.

/**
 * BOTH BARS ARE ALWAYS RESERVED.
 *
 * THE OBVIOUS DESIGN IS A FEEDBACK LOOP. Showing a bar only when its axis overflows makes the
 * viewport SMALLER, which can make the other axis overflow, which shows the other bar, which makes
 * the viewport smaller again — the input to the decision is the decision's own output, which is the
 * shape that settles into a stuck state (`CLAUDE.md`, the blur governor). The correction is to make
 * the input independent of the action, and a reserved gutter is that in one line, with no settling
 * pass and no hysteresis.
 */
export const BAR_W = 14;

/** The shortest a thumb may be drawn, CSS px. A 50,000-line file's thumb is a fraction of a pixel
 *  of its track, and a thumb a reader cannot see is a thumb they cannot grab — so the length is
 *  floored and the POSITION arithmetic is told about it (`travel`). */
export const THUMB_MIN = 18;

/**
 * ONE AXIS OF A SCROLL BAR, AS NUMBERS: `{len, thumb, at, travel, max}`, all CSS px.
 *
 * ONE FUNCTION FOR BOTH BARS, AND THE AXES DIFFER ONLY IN WHAT IS HANDED TO IT. A vertical bar and
 * a horizontal one are the same arithmetic over a different content length, so a second copy is how
 * the two come to disagree about what "at the end" means — which is the defect the one-source table
 * in `CLAUDE.md` exists to prevent, stated for a thumb.
 *
 * `travel` IS THE TRACK LESS THE THUMB and is the denominator of every conversion in both
 * directions. It is returned rather than recomputed by the callers because `THUMB_MIN` makes it
 * NOT `len - len * view / content`: a floored thumb shortens the travel, and a drag that converted
 * with the unfloored figure would reach the bottom of the file before the bottom of the track.
 *
 * `max` IS DERIVED HERE AS `contentLen - viewLen`, AND IT IS A SECOND DERIVATION OF THE CALLER'S
 * CLAMP. This said it was passed in — carried verbatim out of `src/bin/editor.mjs`, where it was
 * equally untrue — and the signature takes no such argument. Stated correctly because the cost is
 * real: `src/bin/pdfview.mjs` clamps with `scrollMax`, which is `fit.h - paper.h` in SURFACE px,
 * while this computes the same quantity in CSS px, so the two agree only up to `px()`'s rounding.
 * A caller whose clamp is not exactly `content - view` would get a thumb that bottoms out at a
 * scroll its own wheel cannot reach, and nothing would raise.
 *
 * Closing it means taking `max` as an argument and having both callers hand their clamp over. That
 * is a signature change in two programs and is deliberately not bundled into the move that made
 * this file; it is recorded as owed in `MILESTONES.md` rather than left as a comment that reads
 * like the problem is solved.
 */
export function barAxis(trackLen, contentLen, viewLen, offset) {
  const len = Math.max(0, trackLen);
  const max = Math.max(0, contentLen - viewLen);
  if (len <= 0) return { len: 0, thumb: 0, at: 0, travel: 0, max };
  /* A THUMB IS THE VIEWPORT'S SHARE OF THE CONTENT, and it FILLS THE TRACK when there is no
   * content past the viewport — which is how a window says "there is nowhere to go". */
  const share = contentLen > 0 ? Math.min(1, viewLen / contentLen) : 1;
  const thumb = max <= 0 ? len : Math.min(len, Math.max(THUMB_MIN, Math.round(len * share)));
  const travel = Math.max(0, len - thumb);
  const at = max <= 0 || travel <= 0 ? 0 : Math.round(travel * (Math.min(offset, max) / max));
  return { len, thumb, at, travel, max };
}

/**
 * HOW FAR THE VIEW MOVES FOR A THUMB DRAGGED `dPos` ALONG ITS TRACK — `barAxis`'s declared partner.
 *
 * A DELTA AND NOT AN ABSOLUTE POSITION, AND THAT IS WHY THE VIEW DOES NOT JUMP WHEN YOU GRAB. A
 * scrollbar that recomputed the offset from the pointer's absolute position would have to know
 * where inside the thumb the reader took hold of it, and any rounding in that round trip is a view
 * that lurches on a press that moved nothing. Against a delta the press is exactly `offset0` by
 * construction: `offsetFor(axis, 0) === 0` for every axis, which is the property a reader feels and
 * which `bench/m29-editor/probe.mjs` sweeps.
 *
 * `travel <= 0` ANSWERS 0 rather than dividing. A thumb that fills its track has nowhere to go, and
 * so has the view.
 */
export function offsetFor(axis, dPos) {
  if (!axis || axis.travel <= 0 || axis.max <= 0) return 0;
  return (dPos * axis.max) / axis.travel;
}

/**
 * THE TWO BARS' RECTANGLES AND THE CORNER BETWEEN THEM, CSS px, from ONE viewport.
 *
 * THE DRAWING AND THE HIT TEST READ THIS AND NOTHING ELSE, which is `columnBoxes`/`columnAt`'s
 * rule in `src/bin/files.mjs`: two readings of one rectangle are how a press comes to land
 * somewhere the paint is not. `barAt` below is the inverse and it takes these same boxes.
 */
export function barBoxes(box) {
  return {
    v: { x: box.x + box.w, y: box.y, w: BAR_W, h: box.h },
    h: { x: box.x, y: box.y + box.h, w: box.w, h: BAR_W },
    corner: { x: box.x + box.w, y: box.y + box.h, w: BAR_W, h: BAR_W },
  };
}

/**
 * WHICH PART OF WHICH BAR A POINT IS IN: `{axis, part, pos}`, or null for a point in neither.
 *
 * `barBoxes`'S DECLARED INVERSE. `axis` is `"v"` or `"h"`, `part` is `"thumb"` or `"track"`, and
 * `pos` is the point's distance ALONG that bar's track — the one number a drag needs, in the one
 * unit `barAxis` speaks.
 *
 * THE CORNER BELONGS TO NEITHER BAR AND ANSWERS NULL. A press there is a press on chrome, and
 * giving it to one of the two axes would make a reader aiming at the bottom-right of a window
 * scroll sideways by the height of a bar.
 *
 * THE THUMB IS TESTED AGAINST THE SAME `at`/`thumb` THE PAINT USED, passed in rather than recomputed
 * — so "on the thumb" means the pixels a reader is looking at and not a second arithmetic that
 * happens to agree today.
 */
export function barAt(pointCss, box, axes) {
  const boxes = barBoxes(box);
  const inside = (r) => pointCss.x >= r.x && pointCss.x < r.x + r.w
    && pointCss.y >= r.y && pointCss.y < r.y + r.h;
  if (inside(boxes.corner)) return null;
  for (const axis of ["v", "h"]) {
    if (!inside(boxes[axis])) continue;
    const pos = axis === "v" ? pointCss.y - boxes.v.y : pointCss.x - boxes.h.x;
    const a = axes[axis];
    const onThumb = Boolean(a) && pos >= a.at && pos < a.at + a.thumb;
    return { axis, part: onThumb ? "thumb" : "track", pos };
  }
  return null;
}

/* WHAT A PRESS ON THE TRACK MEANS IS DELIBERATELY NOT HERE. Both callers page towards the press,
 * by their own viewport, through their own clamp — `src/bin/editor.mjs`'s `scrollYBy` and
 * `src/bin/pdfview.mjs`'s `scrollBy`. A `offsetAtTrack` here would be a second idea of how far a
 * page is, living in the one file that must not hold one: `hit.part === "track"` plus the side,
 * which is `pos >= axis.at`, is all either caller needs from this module to answer it. */
