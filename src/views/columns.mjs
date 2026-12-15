/**
 * A table's columns, as boundaries a reader may drag -- one definition for every view with a grid.
 *
 * The owner asked that *"user should be able to clik and trag the columns to change the column
 * width"*. A column boundary IS a seam: a line at an x, grabbable in a zone wider than the line,
 * holding a stored displacement, sticky until a release. So this file declares NO drag machinery of
 * its own and builds `src/views/seams.mjs`' rows instead -- the displacement rule, the hit test,
 * the
 * stickiness and the drawing all come from there, and a column boundary and a pane divider cannot
 * behave differently.
 *
 * What this adds over a seam is the part a seam has no opinion about: turning a `COLUMNS` table
 * into
 * boundaries, and reading the resolved frame back as a character budget per column.
 *
 * ── Why a drag must clip, measured before this file existed ──────────────────────────────────
 *
 * Nothing clips a cell today. `max` is a hand-set character cap that prices the op budget and, in
 * `src/views/syscount.mjs` alone, an overlap assertion at the design width -- the renderer itself
 * draws a run whole (`DLT_ELLIPSIS` is declared and implemented by nothing, constraint 355). So the
 * grid holds together because the anchors were chosen to hold it together, and the slack between
 * two columns at their widest is what a drag has to spend:
 *
 *     syscount   24.1, 10.2, 20.8, 14.3, 20.9, 10.3, 28.2 px     128.9 px over a 560 px table
 *     wchan       6.0, 12.3, 10.2, 12.0,  9.2, 217.2 px          266.9 px over 884 px
 *     xray      -10.3, 10.0, 11.9,  0.1, -59.9 px                 22.0 px over 606 px
 *
 * Two readings decide the design. First, the gaps are 6 to 28 px, so a drag bounded by its
 * neighbours' widest renderings can move about a character and a half -- a control that moves and
 * does nothing. Second, the tables are already full width: every one of these ends in a column
 * anchored at `fromRight: 0`, so there is no room to the right to reflow INTO, and widening one
 * column must narrow another whatever model is chosen.
 *
 * Both point the same way: a boundary IS the anchor of the column to its right, so dragging it
 * moves that column and re-prices the room of the one to its LEFT, and a column narrowed past its
 * content CLIPS. Nothing else in the table moves -- every other column keeps the anchor the view
 * gave it. Narrowing is then always available, the reader decides which column is worth the room,
 * and no arithmetic can produce an overlap because the budget each cell is clipped to IS the
 * distance to the next boundary.
 *
 * Which column the grip belongs to is worth stating, because both answers are defensible and only
 * one is built. A reader grabbing the line under `CALLS` is moving `CALLS`; what they SEE is the
 * column to the left of it getting wider or narrower, because that is the side with the slack.
 *
 * `xray`'s two NEGATIVE figures are the same point made against the current tree: `RESULT` is
 * `fromRight: 86` and 14 characters wide, so its ink ends 6.9 px past the table's right edge and
 * runs 59.9 px into `us`, at every window width. Only `syscount` carries the overlap assertion, so
 * nothing refused it. Clipping to the gap removes that by construction rather than by re-choosing
 * the anchor, which is the repair this project prefers -- but it is a PRE-EXISTING defect and not
 * one this change introduced, and it is reported rather than quietly absorbed.
 *
 * ── The boundary is the column's own anchor, and `fromRight` is not an alignment ───────────────
 *
 * A column declares exactly one of `x` (from the left edge) or `fromRight`, and separately whether
 * its text is `right`-aligned. The two are independent: `src/views/xray.mjs`' `RESULT` is
 * `fromRight: 86, right: false`, anchored to the right edge and drawn leftward from it. So a
 * boundary is derived from the resolved ANCHOR and the alignment decides only which side of the
 * anchor the ink falls on. Keying off `right` instead puts two of xray's six boundaries on the
 * wrong side of their own text.
 *
 * ── Keyed by head, because the column set is not fixed ─────────────────────────────────────────
 *
 * `syscount` drops four columns over a table with nothing timed (`timedOnly`) and `debugfs` drops
 * one whose values are all equal (`dropWhenUniform`). An offset stored against an INDEX therefore
 * lands on a different boundary the moment a column appears or leaves -- a reader who widened
 * `CALL` would find `FAIL%` widened instead the first time a call was timed. The offset is keyed by
 * the column's `head`, which is constraint 284's rule for the desktop's arrangement one dimension
 * over: an arrangement is keyed by NAME and holds a position.
 */

import { CLIP_MARK, MONO_ADVANCE_PER_PX, clipTo } from "/src/abi.mjs";
import { SEAM_GRAB, SEAM_FLOOR } from "/src/views/seams.mjs";

/**
 * The least a column may be squeezed to, in CHARACTERS.
 *
 * DERIVED from the clip mark and not chosen: one character of content, plus the mark. A cell at
 * exactly `CLIP_MARK.length` is cut UNMARKED -- `clipTo` has no room to say it cut anything -- and
 * a cut that does not say so is the one reading a resizable column must never produce, so a floor
 * at the mark's own width would admit the defect the floor exists for. It was spelled 3 while the
 * mark was one character wide, and widening the mark to the three ASCII dots `src/abi.mjs` already
 * measured moved this number with it.
 *
 * It is a floor on what SURVIVES rather than on what is asked for: a one-character column shows
 * the first glyph of a figure, which reads as a value rather than as a truncation.
 *
 * It is NOT `SEAM_FLOOR`. That floor is 40 px and guards a whole SECTION of a window from being
 * squeezed out of existence; a 40 px column is already six characters, so borrowing it would make
 * the narrowest half of every table unreachable. Two floors for two subjects, and the import above
 * is deliberate: this file reads `SEAM_FLOOR` only to assert in `selfTest` that the two have not
 * been made equal by a later edit.
 */
export const COL_MIN_CHARS = CLIP_MARK.length + 1;

/**
 * The narrowest a column boundary's grab zone may be squeezed to, in CSS px either side.
 *
 * Three, which is `SEAM_W` plus one pixel of reach on each side of the line. A zone below that is a
 * one-pixel target, which this project already treats as not hittable -- it is why `SEAM_GRAB`
 * exists at all. A table whose anchors are closer than six pixels apart would need its columns
 * moved rather than its zones narrowed further, and `bench/columns/probe.mjs` is what says whether
 * any real table is in that position.
 */
export const COL_GRAB_MIN = 3;

/** The ink a run of `n` characters takes at `size`, as an upper bound. `MONO_ADVANCE_PER_PX` is per
 *  CHARACTER and ratio-free, so this is CSS px in and CSS px out. */
export const colInk = (n, size) => n * size * MONO_ADVANCE_PER_PX;

/**
 * The largest size a view draws a CELL at, in CSS px. Every view draws its cells at `TEXT_PX - 1`
 * and the four disagree about `TEXT_PX`, so this is the ceiling over all of them rather than any
 * one view's figure. `bench/columns/probe.mjs` reads each view's own size and refuses a view that
 * draws above it -- asserting it here would mean importing four views into a module they import,
 * and a ceiling checked against nothing is a ceiling.
 */
export const COL_SIZE_MAX = 13;

/**
 * The least two boundaries may be apart, in CSS px. DERIVED from both bounds that constrain it, and
 * the derivation is the point: choosing it broke `selfTest` at once, because the two bounds are
 * within a few pixels of each other and which one binds depends on the text size.
 *
 *   - Twice the grab zone, plus one. `seamAt` walks the rows in order and answers the FIRST whose
 *     zone holds the point, so two boundaries inside one zone leave the later one drawn where a
 *     reader can see it and grabbable nowhere.
 *   - The character floor at the largest size any view draws: 3 characters at size 13 is 23.5 px,
 *     which is wider than the 17 px the grab zone asks for. A gap at 17 would let a column be
 *     squeezed below the floor this file declares.
 */
export const COL_MIN_GAP = Math.max(2 * SEAM_GRAB + 1,
  Math.ceil(colInk(COL_MIN_CHARS, COL_SIZE_MAX)));

/** How many whole characters fit in `w` CSS px at `size`. The inverse of `colInk`, floored, because
 *  a partial glyph is a glyph the reader cannot identify. */
export const colChars = (w, size) => Math.max(0, Math.floor(w / (size * MONO_ADVANCE_PER_PX)));

/**
 * `columns` as seam rows, in the order their anchors resolve, left to right.
 *
 * `rightOf(box)` is the view's own table edge -- the views disagree about it (one subtracts a pane,
 * one does not), so it arrives as a function rather than being derived here. `band(box)` is the
 * span the boundary is grabbable and DRAWN in, and the caller passes the HEADER's band and not the
 * rows': a divider down the whole table turns a list into a ruled grid, and Explorer draws it in
 * the header too. The seam's `span` is what confines both, so there is no way for the drawn line
 * and the grabbable zone to disagree about which band they are in.
 *
 * The FIRST column has no boundary. Its anchor is the table's left edge and a line there divides
 * the table from the window, which is not a column width.
 *
 * Neither does a column anchored at the table's own right edge, for the same reason read the
 * way,
 * and leaving it out is a repair. Every one of these tables ends at `fromRight: 0`, so that
 * column's anchor IS the edge, and the edge is the section seam's -- `syscount`'s `col:TIMED` came
 * out 5 px from its `pane` seam and `xray`'s `col:us` likewise. Section seams are declared first,
 * so `seamAt` answered `pane` for every press in those zones: the hairline was drawn and grabbable
 * nowhere, which is exactly what `COL_MIN_GAP` exists to prevent. `bench/columns/probe.mjs`'
 * collision clause could not see it, because it filtered the frame to `col:` rows and the
 * swallowing seam is not one.
 */
/** Whether a column is anchored at the table's own right edge, which is the section seam's line
 *  and not a column boundary. `fromRight: 0` is the whole test: an `x` column is measured from the
 *  left and can never be it. */
const atRightEdge = (c) => c.fromRight === 0;

export function colSeams(columns, rightOf, band) {
  const ordered = [...columns];
  /* Each boundary's own grab zone: half the distance to the nearer neighbouring boundary, capped at
     `SEAM_GRAB` and floored at `COL_GRAB_MIN`. HALF, so two adjacent zones meet and never
 *     overlap --
     every pixel between two boundaries belongs to exactly one of them, and `seamAt`'s first-match
     walk can no longer hide the later row. The distance is taken from the DEFAULT anchors, which is
     the right reading: it is a property of the table's design, and resolving it per drag would
     change a reader's target while they were aiming at it. */
  const zoneOf = (i) => {
    const mine = anchorOf(ordered[i + 1], 0);
    const near = [ordered[i], ordered[i + 2]]
      .filter(Boolean)
      .map((n) => Math.abs(anchorOf(n, 0) - mine))
      .filter((d) => d > 0);
    const half = near.length ? Math.min(...near) / 2 : SEAM_GRAB;
    return Math.max(COL_GRAB_MIN, Math.min(SEAM_GRAB, Math.floor(half)));
  };
  return Object.freeze(ordered.slice(1).map((c, i) => (atRightEdge(c) ? null : Object.freeze({
    grab: zoneOf(i),
    id: `col:${c.head}`,
    axis: "x",
    of: (box) => anchorOf(c, rightOf(box)),
    /* The near bound keeps the column BEFORE this boundary at its floor, and the far bound keeps
       THIS one at its floor -- two different columns, which is why the pair is not symmetric. Both
       are resolved against the live box, so a narrower window tightens both rather than letting a
       boundary sit outside the table. */
    lo: (box) => bound(ordered, i, c, rightOf(box), 1),
    hi: (box) => bound(ordered, i + 2, c, rightOf(box), -1),
    span: band,
  }))).filter(Boolean));
}

/** A column's resolved anchor, from whichever of the two it declares. The one expression, so a
 *  second reader cannot disagree about which anchor wins. */
export const anchorOf = (col, right) => (col.fromRight === undefined
  ? col.x : right - col.fromRight);

/**
 * The furthest a boundary may be DRAGGED in one direction. `at` indexes `ordered`, `self` is the
 * boundary's own column and `dir` is +1 for the near side, -1 for the far.
 *
 * The bound never excludes the resting position, and that clause is the whole of what was wrong
 * when it was absent. A seam's default is the view's own design; the bound exists to stop a DRAG
 * going somewhere useless, so a bound that does not contain the default silently relocates a column
 * nobody touched. Measured on `src/views/wchan.mjs`, whose anchors are legitimately close together
 * because adjacent columns are aligned in opposite directions -- `PID` at 48 is right-aligned, so
 * its ink ends AT 48 and runs leftward, and `PROCESS` at 54 starts 6 px later with no overlap at
 * all. A flat `COL_MIN_GAP` between anchors moved four of its six columns at rest: `PROCESS`
 * 54 to 72, `SID` 302 to 290, `WCHAN` 314 to 326 and `WAITED/ms` 892 to 868, with no drag and
 * nothing reporting it.
 *
 * So the clamp is relaxed to admit `self`'s own anchor, in both directions. A table whose anchors
 * are closer than the gap simply has a boundary that can be dragged one way and not the other,
 * which is a true statement about that table rather than a correction applied to it.
 */
function bound(ordered, at, self, right, dir) {
  const edge = dir > 0 ? ordered[0] : ordered[ordered.length - 1];
  const neighbour = ordered[at] || edge;
  const want = anchorOf(neighbour, right)
    + dir * (COL_MIN_GAP + reserved(dir > 0 ? self : neighbour));
  const mine = anchorOf(self, right);
  return dir > 0 ? Math.min(want, mine) : Math.max(want, mine);
}

/**
 * The ink the OTHER column in a bound's gap puts inside it, as an upper bound in CSS px.
 *
 * A bound leaves one column its floor, and the gap it measures is shared with a second column whose
 * ink can fall inside it. A right-aligned column draws LEFTWARD from its anchor, so its ink sits
 * between that anchor and the boundary before it. Without this term a bound is a floor on the
 * distance between two ANCHORS and not on the room a column actually gets, which is a floor that
 * does not floor anything.
 *
 * Which column intrudes is the direction's, and the pair is not symmetric:
 *
 *   near (`dir > 0`)  protects the column BEFORE the boundary; the intruder is the boundary's own
 *   far  (`dir < 0`)  protects the boundary's own column; the intruder is the one AFTER it
 *
 * Measured on `syscount`, through the real view at its real window width: `col:CALLS` declares
 * `lo: 40`, and dragging it to 48 -- eight px INSIDE its own declared bound -- leaves `CALL` a
 * budget of 0 characters. The column drew nothing at all: no head, no cells, 26 rows of table gone,
 * with the boundary resting at a position the module said was legal. `bench/inspect/probe.py`'s
 * `aDragOnAColumnBoundaryNarrowsThatColumn` is what found it, over a tree where every one of this
 * file's own 60 clauses was green, because every one of them scored a drag the view chose rather
 * than the extreme the bound admits.
 *
 * `COL_SIZE_MAX` and the column's declared `max`, so it is an upper bound and never a reading: the
 * real figure depends on the budget the second pass of `colFrame` has not computed yet, and a floor
 * derived from the thing it constrains is no floor. A table whose anchors are closer than the sum
 * simply has a boundary that cannot be dragged that way -- `bound`'s own relaxation above keeps the
 * resting position admissible either way.
 *
 * The far bound was found the same way one fix later, by the clause the near one bought: dragging
 * `wchan`'s `col:PROCESS` to its own `hi` left `PROCESS` at 0 characters, and `xray`'s `col:RESULT`
 * likewise. Only a left-aligned column shrinks when its boundary moves right, and only a
 * right-aligned successor's ink is there to shrink it into.
 */
function reserved(intruder) {
  if (!intruder || !intruder.right) return 0;
  return colInk(intruder.max === undefined ? intruder.head.length : intruder.max, COL_SIZE_MAX);
}

/**
 * The columns resolved against a box and a reader's drags: where each is anchored NOW, and how many
 * characters of its cell survive.
 *
 * `frame` is the seam frame for `colSeams`' rows, already resolved -- this does not resolve it
 * again. One frame, read by the drawing, by the hit test and by the clip, is the whole point: a
 * budget derived from a second resolution is a cell clipped to a width nothing was drawn at.
 *
 * The budget is the distance from this column's anchor to the NEXT one, in the direction the text
 * runs. For a `right`-aligned column the ink falls to the LEFT of its anchor, so its room is
 * bounded
 * by the boundary before it; for a left-aligned one, by the boundary after it. That is the only
 * place the alignment is read, and it is read for the direction and never for the anchor.
 *
 * Two passes, and the second one is a defect repair rather than an optimisation. A left-aligned
 * column followed by a right-aligned one grow toward each other in one gap, so budgeting each from
 * the anchors alone hands the same span to both and their ink can sum to twice it. Measured before
 * the second pass existed: `syscount`'s `CALL` and `CALLS` overlapped by 5.9 px after a 30 px drag
 * and 35.9 px after 60, breaking the invariant `bench/syscount/probe.mjs` asserts at rest, in a
 * state no check covered. The right-aligned column is resolved first and takes what it declares,
 * and the left-aligned one gets the remainder up to that column's own INK edge -- a figure is
 * fixed-width and only means anything whole, while prose absorbs slack, which is `src/views/
 * xray.mjs`' own stated rule for `OPERATION`.
 *
 * It does NOT make every overlap unreachable, and the module used to claim it did. A table can be
 * over-subscribed at rest: `xray` declares `RESULT` 14 characters and `us` 8 in a gap of 86 px
 * that holds 13, so something there is clipped at every width whatever the reader does. What the
 * pass guarantees is that no DRAG creates an overlap, and that two columns of the same alignment
 * never overlap at all.
 */
export function colFrame(columns, frame, right, size) {
  const posOf = (head) => {
    const row = frame.find((s) => s.id === `col:${head}`);
    return row ? row.pos : null;
  };
  const ordered = [...columns];
  const at = ordered.map((c, i) => (i === 0 ? anchorOf(c, right) : posOf(c.head)));
  const anchors = ordered.map((c, i) => (at[i] === null ? anchorOf(c, right) : at[i]));
  const charsOf = (c, room) => {
    const fit = colChars(Math.max(0, room), size);
    return c.max === undefined ? fit : Math.min(fit, c.max);
  };
  /* Pass one: the right-aligned columns, whose room depends only on the anchor before them. Their
     left ink edge is what pass two reads, so it is computed here and not inferred there. */
  const inkLeft = ordered.map((c, i) => {
    if (!c.right) return null;
    const prev = i === 0 ? anchors[i] - colInk(c.max || c.head.length, size) : anchors[i - 1];
    return anchors[i] - colInk(charsOf(c, anchors[i] - prev), size);
  });
  return Object.freeze(ordered.map((c, i) => {
    const mine = anchors[i];
    /* The room runs to the neighbour on the side the ink falls, and to the table's own edge at
       either end. A right-aligned first column and a left-aligned last one both reach an edge. */
    const prev = i === 0 ? anchors[i] - colInk(c.max || c.head.length, size) : anchors[i - 1];
    const nextAnchor = i + 1 < anchors.length ? anchors[i + 1] : right;
    /* A left-aligned column stops at the next column's INK, not at its anchor, when that column
       draws leftward into the same gap. */
    const next = i + 1 < anchors.length && inkLeft[i + 1] !== null ? inkLeft[i + 1] : nextAnchor;
    const room = c.right ? mine - prev : next - mine;
    const fit = colChars(Math.max(0, room), size);
    return Object.freeze({
      head: c.head,
      at: mine,
      right: Boolean(c.right),
      room: Math.max(0, room),
      /* The budget never EXCEEDS what the column declares it can need. `max` prices the op budget
         (`textOpCount(c.max)` a cell), so a cell allowed to grow past it would cost ops the row
         was never priced for and a batch one op over `DL_MAX_OPS` draws NOTHING (293). A column
         with no `max` -- every `debugfs` column -- is bounded by the room alone. */
      chars: c.max === undefined ? fit : Math.min(fit, c.max),
    });
  }));
}

/**
 * The cell text a column may draw, clipped to its budget. The ONE place a COLUMN's cell is
 * bounded, so a view cannot clip to a width it did not draw at.
 *
 * The clipping itself is `src/abi.mjs`' `clipTo` and is NOT re-implemented here. A clipped cell
 * must say it was clipped -- `clock_nanosleep` cut to `clock_nano` reads as a syscall of that name
 * and `1234567` cut to `1234` as a figure a reader can act on, so a silent cut publishes a WRONG
 * reading where it owes a partial one -- and that mark already existed, with a measurement behind
 * both the mark and its three-ASCII-dot form. A fourth definition of it was written here first and
 * spelled `…`, which `CLIP_MARK`'s own docstring rules out: `advanceWidth` prices printable ASCII
 * and an ellipsis character cannot be priced by any caller measuring the result.
 *
 * What this adds is only the budget. `clipTo` takes a character count; `colFrame` is what turns a
 * dragged boundary into one.
 *
 * The op budget is untouched. `max` prices a cell at `textOpCount(c.max)` and a clipped cell is
 * never longer than `chars`, which `colFrame` caps at `max`.
 */
export function colCell(text, col) {
  return clipTo(text === undefined || text === null ? "" : text,
    Math.max(0, col.chars | 0));
}

/**
 * The narrowest the table region may be and still have every column above its floor, in CSS px.
 *
 * A SECTION seam's own floor is about the section, not about what is in it, so a pane divider
 * dragged left shrinks the table's right edge and takes every `fromRight` anchor with it --
 * including past the table's left edge. Measured before this existed: `syscount`'s pane seam has
 * `lo: PAD + SEAM_FLOOR`, so a reader may drag it about 325 px left, and at only 200
 * `colBudgetFor` reported `CALL:0 CALLS:0` -- the syscall name and its count drawing NOTHING while
 * every later column kept its figure. A table with its subject missing and its figures intact is
 * the clean picture of a wrong reading, and no column boundary's own bound can prevent it: the
 * drag is on a different seam.
 *
 * The first column's anchor plus its floor ink, plus one gap per boundary after it. Derived, so a
 * view asks rather than choosing a number beside its own seam.
 */
const MIN_WIDTH_CACHE = new Map();

export const colMinWidth = (columns, size) => {
  if (!columns.length) return 0;
  const key = `${size}|${columns.map((c) => `${c.head}:${c.x}:${c.fromRight}:${c.max}`).join(",")}`;
  const seen = MIN_WIDTH_CACHE.get(key);
  if (seen !== undefined) return seen;
  /* SEARCHED through `colFrame` itself rather than derived in closed form, and the closed forms are
     why. "Deepest `fromRight` plus the first column's floor" answered 425 and still drew `CALL:0`,
     because the two-pass budget gives the right-aligned column of a facing pair what it DECLARES
     before the left one gets the remainder -- so the reserve owes that column's `max` and not its
     floor, per pair, and a table may have several. A closed form has to restate the budget's own
     rule and the two then drift; this asks it.
     The result is memoised on the table and the size, because `SEAM_PANE.lo` reads it per frame
     resolution and the answer is a property of the table rather than of the box. */
  const frameFor = (w) =>
    columns.slice(1).map((c) => ({ id: `col:${c.head}`, pos: anchorOf(c, w) }));
  const fits = (w) => colFrame(columns, frameFor(w), w, size)
    .every((b2) => b2.chars >= COL_MIN_CHARS);
  let lo = 1;
  let hi = 64;
  while (hi < 1 << 15 && !fits(hi)) hi *= 2;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (fits(mid)) hi = mid; else lo = mid + 1;
  }
  MIN_WIDTH_CACHE.set(key, lo);
  return lo;
};

/** The seed a program's account carries, so a drag is countable. `src/views/seams.mjs`' `SEAM_SEED`
 *  covers the drag itself; this is only what a reader did to a COLUMN. */
export const COL_SEED = Object.freeze({ colDrags: 0, colAt: "" });

/**
 * Asserts this file against itself at module load, for `src/views/seams.mjs`' reason: a table that
 * contradicts its own bounds draws a clean picture of a broken grid, and the cheapest moment to
 * refuse it is before a window exists.
 */
export function selfTest() {
  const failed = [];
  const fail = (m) => failed.push(m);
  if (!(COL_MIN_CHARS >= 3)) {
    fail(`COL_MIN_CHARS is ${COL_MIN_CHARS}; a cell below three characters is not recognisably `
      + "clipped");
  }
  if (COL_MIN_GAP === SEAM_FLOOR) {
    fail(`COL_MIN_GAP has been made equal to SEAM_FLOOR (${SEAM_FLOOR}); they are floors on two `
      + "different subjects and a 40 px column is already six characters");
  }
  /* The gap MUST clear BOTH bounds it is derived from, at every size up to the ceiling. This is an
     assertion over a derivation and so inverts trivially -- `bench/columns/probe.mjs` is what makes
     it mean something, by reading each view's real cell size rather than this list. It is kept
     because it is what caught the figure when it was CHOSEN rather than derived. */
  for (let size = 1; size <= COL_SIZE_MAX; size += 1) {
    if (!(COL_MIN_GAP >= colInk(COL_MIN_CHARS, size))) {
      fail(`at size ${size} the character floor is ${colInk(COL_MIN_CHARS, size).toFixed(1)} px, `
        + `which is wider than COL_MIN_GAP (${COL_MIN_GAP})`);
    }
  }
  if (!(COL_MIN_GAP > 2 * SEAM_GRAB)) {
    fail(`COL_MIN_GAP (${COL_MIN_GAP}) is not wider than two grab zones (${2 * SEAM_GRAB}), so `
      + "two boundaries can share one zone and the later is unreachable");
  }
  /* `colChars` and `colInk` are declared inverses one way round: characters that fit, re-inked,
     never exceed the width they were fitted to. */
  for (const size of [10, 11, 12, 13]) {
    for (const w of [0, 7, 20, 51, 140, 606]) {
      if (colInk(colChars(w, size), size) > w + 1e-9) {
        fail(`colChars(${w}, ${size}) re-inks to ${colInk(colChars(w, size), size)}, over ${w}`);
      }
    }
  }
  /* A column with no `max` takes the room, and one with a `max` is never given more than it. Both
     directions, because a budget that ignored `max` would overrun the op count the row was priced
     for and one that ignored the room would overlap its neighbour. */
  const cols = [
    { head: "A", x: 0, right: false, max: 4 },
    { head: "B", x: 300, right: false },
  ];
  const frame = [{ id: "col:B", pos: 300 }];
  const got = colFrame(cols, frame, 600, 11);
  if (got[0].chars !== 4) fail(`a capped column took ${got[0].chars} characters, not its max of 4`);
  if (got[1].chars !== colChars(300, 11)) {
    fail(`an uncapped column took ${got[1].chars} characters of a 300 px room`);
  }
  return failed;
}

const FAILED = selfTest();
if (FAILED.length) throw new Error(`src/views/columns.mjs: ${FAILED.join("; ")}`);
