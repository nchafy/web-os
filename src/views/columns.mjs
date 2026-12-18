/**
 * A table's columns, as boundaries a reader may drag -- one definition for every view with a grid.
 *
 * The owner asked that *"user should be able to clik and trag the columns to change the column
 * width"*, and then that *"all the column changing should follow the same justification in terms of
 * which column moves"*. A column boundary IS a seam: a line at an x, grabbable in a zone wider than
 * the line, holding a stored displacement, sticky until a release. So this file declares no drag
 * machinery of its own and builds `src/views/seams.mjs`' rows instead -- the displacement rule, the
 * hit test, the stickiness and the drawing all come from there, and a column boundary and a pane
 * divider cannot behave differently.
 *
 * What this adds over a seam is the part a seam has no opinion about: turning a `COLUMNS` table
 * into boundaries, and reading the resolved frame back as a character budget per column.
 *
 * ── A column has a width, and the positions are its prefix sum ─────────────────────────────────
 *
 * This is a spreadsheet's model, and the three readings it is built from are the three the owner
 * reported. Each column owns a box: `div[i]` to `div[i + 1]`, where `div[0]` is the table's left
 * edge and `div[n]` its right one. A boundary is `div[i]`. Dragging it moves `d` of width from the
 * column on its right to the column on its left, and nothing else in the table moves.
 *
 *   1. One justification. The column left of the line grows and the one right of it shrinks, at
 *      every boundary in every view. There is no case analysis: every column is drawn flush to
 *      its box's left edge, so there is no alignment to analyse.
 *   2. One stop. A boundary stops where its right neighbour reaches `COL_MIN_CHARS`, and going the
 *      other way where its left neighbour does. No bound mentions a column that is not touching the
 *      line, so no distant column can hold a boundary still.
 *   3. No overlap, and by construction rather than by a clamp. Widths are non-negative and their
 *      sum is conserved, so `div` is monotonic for any sequence of drags; a column's ink is placed
 *      inside its own box, so two columns cannot reach one pixel.
 *
 * ── Where this diverges from a spreadsheet, and why it has to ──────────────────────────────────
 *
 * Excel does not trade with the neighbour. It translates every column to the right of the line and
 * pays for the translation with a horizontal scroll: the table's total width grows and the viewport
 * slides. There is no horizontal scroll in a view's table section, nothing here stores a scroll
 * offset, and the renderer does not clip a text run (constraint 355), so a glyph pushed past the
 * table's edge would be drawn over whatever is beyond it. With the total fixed by the window,
 * translating leaves two outcomes and both are refused: the rightmost column slides off the edge --
 * and in all six of these tables that column is the figure (`us/CALL`, `WAITED (ms)`, `us`,
 * `FILES`), so a reading would be destroyed silently -- or the drag stops where the tail reaches
 * the edge, which makes a boundary immovable on account of a distant column -- reading 2 at a new
 * address. The trade is what `NSTableView` and GTK's `GtkTreeView` do at a fixed total width.
 * **The reason is the absence of a scroll, not a preference.**
 *
 * ── A resting box is its own content, and nothing else ─────────────────────────────────────────
 *
 * A column declares `max`: the widest cell it can draw. Its resting box is exactly that, plus one
 * `colGutter` of paper before the next column. The table starts at the view's own inset and the
 * boxes are the prefix sum. No column declares a position.
 *
 * It replaced a table of hand-tuned `x` and `fromRight` anchors per column, and the owner reported
 * what those cost three separate ways -- two heads reading as one word, a grip resting in open
 * paper, and *"some columns move the cells on the right, where some move the columns on the
 * left"*. `restDivisions` carries each symptom beside the adjacency that produced it.
 *
 * ── One justification, which is the other half of the same answer ──────────────────────────────
 *
 * Every head and every cell is drawn at its box's left edge. The numbers-right convention is gone
 * with the anchors, by the owner's choice, and the two go together: a right-flush figure is only
 * legible beside a box sized for it, and the moment a box is wider than its content the figure
 * retreats to the far edge while its left-flush neighbour stays at the near one. That is the
 * picture the third complaint describes. A content-sized box has no far edge to retreat to, so the
 * convention would be invisible on a resting table and misleading on a widened one.
 *
 * `pad` therefore reads zero for every column, and is published rather than deleted because `room`
 * and `width` remain two separate readings.
 *
 * ── `max` caps the characters and not the box ──────────────────────────────────────────────────
 *
 * `max` is the op ceiling: a row is priced at `textOpCount(c.max)` a cell and a batch one op over
 * `DL_MAX_OPS` draws nothing at all (constraint 293). So `chars` is capped at it and the price is
 * never exceeded. It is deliberately not a ceiling on the box, and a ceiling of
 * `pad + colInk(max)` is wrong in both directions rather than one:
 *
 *   - Where a column rests at its `max` the ceiling equals its resting width, so the boundary has
 *     no rightward travel at all. At rest every column of `syscount` and of `wchan` draws exactly
 *     its declared `max`, and four of `strace`'s six do, so that is 19 of 21 boundaries drawn,
 *     zoned and unable to move -- the live-looking control this project treats as the defect.
 *   - Where a column owns the slack between its own ink and its neighbour's -- `SYSCALL` owns
 *     38 px of it at a 900 px window -- its box is wider than `colInk(max)`, so the ceiling sits
 *     below the resting position and moves a boundary nobody touched.
 *
 * A bound that is either inert or retroactive is not a bound. What is left is a reader dragging
 * past a column's `max` and gaining blank room, and that is a true statement about the column
 * rather than a dead control: `CALL.max` is 16 because the longest syscall name is 15 characters,
 * so there is no further ink in existence to reveal. The column is already showing everything it
 * has, and the drag is not inert even there -- the right neighbour narrows visibly, six characters
 * to four, with `CLIP_MARK` saying so.
 *
 * ── The identifier names the column to the line's right, which is the off-by-one ───────────────
 *
 * A boundary is `col:${head}` of the column that begins at it, so the line is drawn at that
 * column's leading edge. A rightward drag grows the column on the other side and shrinks the one
 * the identifier names. A spreadsheet names the grip after the column it grows, which would make
 * `wchan`'s first boundary `col:PID` and not `col:COMMAND`.
 *
 * The divergence is stated rather than corrected because the identifiers are fixed from outside
 * this file: `bench/seams/probe.mjs` builds a clause name per seam id and spells `wchan`'s five in
 * a control's declared subset, so renaming them is a cosmetic change that reopens a frozen probe.
 * No reader sees an identifier, so the cost is a later reader correcting it, and this paragraph is
 * what the correction has to get past.
 *
 * ── Keyed by head, because the column set is not fixed ─────────────────────────────────────────
 *
 * `syscount` drops four columns over a table with nothing timed (`timedOnly`) and `debugfs` drops
 * one whose values are all equal (`dropWhenUniform`). An offset stored against an index therefore
 * lands on a different boundary the moment a column appears or leaves -- a reader who widened
 * `SYSCALL` would find `FAIL%` widened instead the first time a call was timed. The offset is keyed
 * by the column's `head`, which is constraint 284's rule for the desktop's arrangement one
 * dimension
 * over: an arrangement is keyed by name and holds a position.
 */

import { CLIP_MARK, MONO_ADVANCE_PER_PX, clipTo } from "/src/abi.mjs";
import { SEAM_GRAB, SEAM_FLOOR, SEAM_W } from "/src/views/seams.mjs";

/**
 * The least a column may be squeezed to, in characters.
 *
 * Derived from the clip mark and not chosen: one character of content, plus the mark. A cell at
 * exactly `CLIP_MARK.length` is cut unmarked -- `clipTo` has no room to say it cut anything -- and
 * a cut that does not say so is the one reading a resizable column must never produce, so a floor
 * at the mark's own width would admit the defect the floor exists for. It was spelled 3 while the
 * mark was one character wide, and widening the mark to the three ASCII dots `src/abi.mjs` already
 * measured moved this number with it.
 *
 * It is a floor on what survives rather than on what is asked for: a one-character column shows
 * the first glyph of a figure, which reads as a value rather than as a truncation.
 *
 * It is not `SEAM_FLOOR`. That floor is 40 px and guards a whole section of a window from being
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
 * exists at all. A table whose boundaries are closer than six pixels apart would need its columns
 * moved rather than its zones narrowed further, and `bench/columns/probe.mjs` is what says whether
 * any real table is in that position.
 */
export const COL_GRAB_MIN = 3;

/** The ink a run of `n` characters takes at `size`, as an upper bound. `MONO_ADVANCE_PER_PX` is per
 *  character and ratio-free, so this is CSS px in and CSS px out. */
export const colInk = (n, size) => n * size * MONO_ADVANCE_PER_PX;

/**
 * The largest size a view draws a cell at, in CSS px. Every view draws its cells at `TEXT_PX - 1`
 * and the four disagree about `TEXT_PX`, so this is the ceiling over all of them rather than any
 * one view's figure. `bench/columns/probe.mjs` reads each view's own size and refuses a view that
 * draws above it -- asserting it here would mean importing four views into a module they import,
 * and a ceiling checked against nothing is a ceiling.
 */
export const COL_SIZE_MAX = 13;

/**
 * The least a column's box may hold, in CSS px, before its own pad. Derived from both requirements
 * that constrain it, and the derivation is the point: choosing it broke `selfTest` at once, because
 * the two are within a few pixels of each other and which one binds depends on the text size.
 *
 *   - Twice the grab zone, plus one. `seamAt` walks the rows in order and answers the first whose
 *     zone holds the point, so two boundaries inside one zone leave the later one drawn where a
 *     reader can see it and grabbable nowhere. Two adjacent boundaries are the two edges of one
 *     column, so this is a floor on that column's box and not a second quantity.
 *   - The character floor at the size the cell is drawn at. A box at 17 px would let a column be
 *     squeezed below the floor this file declares.
 *
 * They are requirements on one quantity and not terms of a sum, so this is a `max`.
 */
export const colMinBox = (size) => Math.max(2 * SEAM_GRAB + 1,
  Math.ceil(colInk(COL_MIN_CHARS, size)));

/** The least two boundaries may be apart, which under a box model is the least a column may be.
 *  One quantity with one derivation, published at the ceiling because that is the worst case a view
 *  can draw at. `colMinBox` carries the derivation. */
export const COL_MIN_GAP = colMinBox(COL_SIZE_MAX);

/** How many whole characters fit in `w` CSS px at `size`. The inverse of `colInk`, floored, because
 *  a partial glyph is a glyph the reader cannot identify.
 *
 *  The epsilon is the declared inverse and not a fudge. `needOf` sizes a column at exactly
 *  `colInk(max, size)`, and this divides by the same product -- so the round trip is a
 *  multiplication undone by a division, which binary floating point does not close exactly.
 *  Measured: `colInk(8, 10)` is 48.239999999999995, and 48.239999999999995 / 6.0299999999999994
 *  floors to 7. A column sized to hold exactly 8 characters reported 8 before this model derived
 *  its width from its ink and 7 after, so `strace`'s `us` lost a digit at 900 and 1280 px and
 *  `wchan`'s `WAITED (ms)` lost one at 1280 and 1600 -- both figure columns, both silently. The
 *  tolerance is a billionth of a character: it can only admit a glyph whose ink already fits to
 *  within a nanometre, and it cannot admit one that does not. */
const CHAR_EPSILON = 1e-9;
export const colChars = (w, size) => Math.max(0,
  Math.floor(w / (size * MONO_ADVANCE_PER_PX) + CHAR_EPSILON));

/**
 * The paper between two columns, in CSS px at `size`.
 *
 * Derived from the two requirements that bind it, which is `colMinBox`' shape: two characters of
 * the text the table is set in, and the boundary's own target -- `COL_GRAB_MIN` of reach either
 * side of a `SEAM_W` mark. They are requirements on one quantity rather than terms of a sum, so
 * this is a `max`.
 *
 * TWO characters and not one. One closes to 6.6 px at 11 px text, which clears the grab zone by
 * nothing a reader can see: `names` drew `LINKS` and `FOUND` a character apart and the pair read as
 * one word with an underscore in it, which is what the owner reported as a phantom.
 */
export const colGutter = (size) => Math.max(2 * COL_GRAB_MIN + SEAM_W, colInk(2, size));

/** What a column declares it needs, as ink. A column with no `max` -- `debugfs`' prose tables had
 *  none -- is priced at its own head, which is the shortest thing it can legibly draw. */
const needOf = (col, size) =>
  colInk(col.max === undefined ? col.head.length : col.max, size);

/**
 * What a column must be able to DRAW to count as legible, in characters, which is a different
 * question from how narrow its box may be dragged.
 *
 * A column may declare fewer characters than `COL_MIN_CHARS`, and then it can never reach the
 * floor whatever room it is given -- a width search asking it to would not terminate. No table
 * declares one today, the narrowest being `debugfs`' `TYPE` at exactly four; the `min`
 * is what keeps a two-character column from being a non-terminating search rather than a narrow
 * one. The drag floor is not relaxed the
 * same way and MUST NOT be: a box narrower than `COL_MIN_CHARS` characters is a box whose cut
 * cannot carry the mark, and `clipTo` answers an unmarked slice below `CLIP_MARK.length` -- the one
 * reading a resizable column may never produce. The margin there is exactly one character and
 * `COL_MIN_CHARS` is the whole of it.
 */
const legibleCharsOf = (col) =>
  Math.min(COL_MIN_CHARS, col.max === undefined ? COL_MIN_CHARS : col.max);


/**
 * The resting divisions, in CSS px: `div[i]` is where column `i` begins and `div[n]` is the table's
 * right edge. One rule, and the header carries what it replaced and why.
 *
 * ── A column is as wide as its own content, and every gutter is the same ───────────────────────
 *
 * `div[i] = div[i - 1] + needOf(i - 1) + colGutter(size)`. A prefix sum over what each column
 * declared it can need, with one gutter between every pair. There are no anchors: the table starts
 * at `left`, each box holds its own widest cell, and the window's spare width is whatever is past
 * the last one.
 *
 * This replaced a table of hand-tuned `x` and `fromRight` anchors, one pair per column, which the
 * owner reported three separate ways.
 *
 *   - *"INO and T are together"*, and the same of `SIZE`/`NAMES`, `DEVICE`/`FSTYPE`, `GEN`/`BLOB`,
 *     `PID`/`COMMAND`, `SID`/`WCHAN`, `RECORD`/`COMMAND`. Each pair's anchors were a character or
 *     two apart, so the gutter between them was narrower than the mark that divides them.
 *   - *"a random phantom column mover that doesn't correlate to either"*, between `TYPE`/`LINKS`,
 *     `JOURNAL` and `BLOCKSIZE`, `COMMAND` and `PGID`, `RETURN` and `us`. The mirror case: those
 *     anchors were far enough apart that the boundary sat in open paper, attached to neither head.
 *   - *"some columns move the cells on the right, where some move the columns on the left"*. The
 *     anchors were set against a narrower table than any that ships, so every box was wider than
 *     its content and the two justifications pulled their cells to opposite ends of it --
 *     `mounts` drew four columns crammed into its left half, 100 px of paper, `BLOCKSIZE` alone,
 *     another 100 px, then `BLOCKS` and `FILES` against the right edge.
 *
 * All three are one defect: a position declared independently of the content it holds. A box sized
 * from its content cannot be too wide for it, and a gutter that is one quantity cannot be wide in
 * one place and absent in another.
 *
 * The three reports name the heads as they were spelled then, which is why `INO`, `T`, `SIZE`,
 * `GEN` and `JOURNAL` appear above and in no table: the first two were renamed to the facts they
 * name, and the last three were removed as columns. The words are the owner's and are left as
 * spoken; a grep for one of them belongs here and not in a view.
 *
 * `left` is the table's own inset and `right` its own edge -- the views disagree about both, so
 * neither is derived here. `div[n]` is `right` and not the content's end, because it is the bound a
 * drag runs into: the last column's box reaches the table edge and its cell, being left-justified
 * like every other, is drawn at the box's left.
 *
 * The last pass is a monotonic floor, which under this rule can only fire where `right` is left of
 * the content. A negative width is a box whose ink is drawn outside it.
 */
function restDivisions(columns, right, size, left = 0) {
  const n = columns.length;
  const div = new Array(n + 1);
  const gutter = colGutter(size);
  div[0] = left;
  for (let i = 1; i < n; i += 1) div[i] = div[i - 1] + needOf(columns[i - 1], size) + gutter;
  div[n] = right;
  for (let i = 1; i <= n; i += 1) if (div[i] < div[i - 1]) div[i] = div[i - 1];
  return div;
}

/**
 * Each column's pad: the distance from its box edge to its ink, on the flush side.
 *
 * HALF a gutter, for every column, which is what centres the boundary in the paper between two
 * columns. The box is `needOf + colGutter`, so a pad of zero would put the division exactly on the
 * next column's first glyph and the hairline would be drawn through it -- the "INO and T are
 * together" the owner reported, reproduced by the model that replaced the anchors. Half at each
 * end of the box means each boundary clears both its neighbours' ink by the same amount, and the
 * grip's own reach is derived from that clearance rather than from the gutter.
 *
 * It is `colGutter(size) / 2` and not a second constant, so the clearance either side of a mark and
 * the paper between two columns cannot drift apart.
 */
const padsOf = (columns, size) => columns.map(() => colGutter(size) / 2);

/**
 * The least each column's box may be dragged to, in CSS px.
 *
 * The content term is `colMinBox(size)` and the derivation runs from characters to pixels, never
 * back: `COL_MIN_CHARS` is derived from `CLIP_MARK.length` and this is derived from it. A floor
 * expressed as a pixel constant, a gap or a share would let a box reach `CLIP_MARK.length`
 * characters, where `clipTo` cuts without the mark -- a cell one character short of marked, the
 * same length as a marked one, which only a clause reading the cell's own text can see.
 *
 * Capped at the resting width, which is what keeps a drag from relocating a column nobody touched:
 * a table whose resting box is already narrower than the floor has a boundary that may be dragged
 * one way and not the other, and that is a true statement about that table rather than a correction
 * applied to it. A flat floor would widen such a column at rest, with no drag and nothing
 * reporting it. No table rests under the floor today -- `bench/columns/probe.mjs` asserts that per
 * view -- so the cap is what keeps the next narrow column from being silently widened rather than
 * a correction any current table needs.
 */
const floorsOf = (columns, div, pad, size) => columns.map((c, i) => Math.min(
  div[i + 1] - div[i], pad[i] + colMinBox(size),
));

const NO_OFFSETS = Object.freeze({});

/**
 * Every division resolved against one table, one right edge and one set of drags.
 *
 * Returns `{ div, pad, floor, at, want }`: the resting divisions, the pads and floors derived from
 * them, `at` -- the divisions as a reader's drags leave them -- and `want`, each division's raw
 * request before any clamp, which is what a boundary's far bound reads.
 *
 * Left to right, so each boundary's own
 * floor is measured against where the boundary before it actually ended up and not against where it
 * would rest. The upper bound reads the next boundary's raw request instead, because the next
 * boundary has not been resolved yet and its own clamp is what settles any contest: a boundary
 * dragged into a neighbour that was dragged first stops at that neighbour's floor.
 *
 * `seamFrame` applies exactly this clamp to `of(box) + off[id]`, so the frame it publishes and the
 * `at` here are the same number by construction rather than by agreement.
 *
 * `left` is the table's own inset, which the views disagree about; it reaches `restDivisions`
 * unchanged.
 *
 * `columns` is the subset the view DREW and never its whole table, and the distinction is
 * load-bearing wherever a view withholds a column: `syscount` drops its four `timedOnly` columns on
 * a quiet desktop and `debugfs` a `dropWhenUniform` one. Under a content-sized table a withheld
 * column's room is not a hole -- the columns after it close up -- so every resolution of one table
 * MUST be over the same subset, or the frame and the budget are two tables. `colSeams` reads the
 * drawn set off the box for exactly this reason; its own docstring carries the measurement.
 */
export function colLayout(columns, right, size, offsets, left = 0) {
  const off = offsets || NO_OFFSETS;
  const n = columns.length;
  const div = restDivisions(columns, right, size, left);
  const pad = padsOf(columns, size);
  const floor = floorsOf(columns, div, pad, size);
  const want = (i) => {
    if (i >= n) return div[n];
    const d = off[`col:${columns[i].head}`];
    return div[i] + (Number.isFinite(d) ? d : 0);
  };
  /* The room every column from `i` rightward needs at its own floor. A boundary's far bound is the
     table's right edge less this, and NOT the next boundary's request less one floor: the latter
     stops a drag at its undragged neighbour's resting position however much room the columns beyond
     that have, which is the inexplicable wall a reader meets. Measured at 900 px before this was
     derived -- `syscount`'s `col:FAIL` had 36 px of travel, `wchan`'s `col:SID` 36 and `strace`'s
     `col:RECORD` 48, each stopping against one neighbour while the rest of the table was slack. */
  const tailFloor = new Float64Array(n + 1);
  for (let i = n - 1; i >= 0; i -= 1) tailFloor[i] = tailFloor[i + 1] + floor[i];
  const headFloor = new Float64Array(n + 1);
  for (let i = 1; i <= n; i += 1) headFloor[i] = headFloor[i - 1] + floor[i - 1];

  /* Two passes, and the second one is not a correction to the first. Going right, each division is
     pushed off the one before it so every column left of it clears its floor; going left, each is
     pulled back off the one after it so every column right of it clears its own. One pass cascades
     in one direction only: with the rightward pass alone a boundary dragged LEFT stops against its
     undragged neighbour's resting position, because that neighbour is resolved first and never
     learns a drag is coming -- `col:FAIL` had 241 px of rightward travel and 13 px of leftward,
     the same wall the far bound had, mirrored. `colMinWidth` is what makes the pair consistent: the
     table is never narrower than every floor summed, so the second pass can always be satisfied. */
  const at = div.slice();
  for (let i = 1; i < n; i += 1) at[i] = Math.max(at[i - 1] + floor[i - 1], want(i));
  for (let i = n - 1; i >= 1; i -= 1) at[i] = Math.min(at[i], at[i + 1] - floor[i]);
  for (let i = 1; i < n; i += 1) at[i] = Math.max(at[i], at[i - 1] + floor[i - 1]);
  return { div, pad, floor, at, want, tailFloor, headFloor };
}

/* Every column after the first gets a boundary, the last one included. A column's boundary is its
   own LEFT division, which under a content-sized table is nowhere near the table's right edge:
   measured 2026-12-18 at 900x560 from each row's `pos` -- the field `seamAt` tests, and not `at`,
   which for a section seam is its undragged anchor and sits elsewhere -- `col:us/CALL` rests 307.0
   px clear of the nearest SPAN-SHARING section seam and `strace`'s `col:us` 46.8 px, against the
   17 px two grab zones need. A seam whose span does not meet the boundary's cannot contend for a
   point at all, so it is not a neighbour however close its line looks. The figures this replaces
   (73 px and 58 px) were taken off `at` and were already wrong before the column set changed: the
   same reading at HEAD gives 94.8 px and 47.1 px. Excluding the last column instead leaves one per
   table -- `us/CALL`, `WAITED (ms)`, `us`, `FILES`, the figure column in each -- with no grip. */

/**
 * `columns` as seam rows, in the order their divisions resolve, left to right.
 *
 * `rightOf(box)` is the view's own table edge -- the views disagree about it (one subtracts a pane,
 * one does not), so it arrives as a function rather than being derived here. `band(box)` is the
 * span the boundary is grabbable and drawn in, and the caller passes the header's band and not the
 * rows': a divider down the whole table turns a list into a ruled grid, and Explorer draws it in
 * the header too. The seam's `span` is what confines both, so there is no way for the drawn line
 * and the grabbable zone to disagree about which band they are in. `size` is the size the view
 * draws a cell at, which the floors and the pads are priced in.
 *
 * `lo` and `hi` read the drags off `box.colOff`, which is the one channel a seam row has: a seam's
 * `of` is handed the box and nothing else, so a bound that depends on where a neighbouring boundary
 * was dragged to has to be told through it. `src/views/syscount.mjs` already carries its resolved
 * pane edge the same way.
 *
 * The first column has no boundary. Its division is the table's left edge and a line there divides
 * the table from the window, which is not a column width.
 *
 * `box.colHeads` is the second channel, beside `colOff`, and it carries which columns the view
 * actually DREW. The rows are built once at module scope over the whole table -- they must be, or
 * the grab zones move under a reader's hand -- but a content-sized table closes up over a withheld
 * column, so a row resolved against the whole table publishes a position the budget does not agree
 * with. Measured on `names`, where `NAMEMAX` is withheld on every mount this tree has: resolved
 * over the declared table the three columns after it sit 176 px right of where their cells are
 * drawn, with a hairline over `NAMES`' text and 176 px of empty paper where `NAMEMAX` is not. A
 * view that withholds nothing may omit it; an absent set means the whole table.
 */
export function colSeams(columns, rightOf, band, size, left = 0) {
  const ordered = [...columns];
  /* Each boundary's own grab zone: half the distance to the nearer neighbouring boundary, capped at
     `SEAM_GRAB` and floored at `COL_GRAB_MIN`. Half, so two adjacent zones meet and never overlap:
     every pixel between two boundaries belongs to exactly one of them, and `seamAt`'s first-match
     walk can no longer hide the later row.
     It is a property of the table's design, so it is read once off the resting divisions and never
     resolved per drag -- a zone that moved under a reader would change their target while they were
     aiming at it, and under a content-sized table it is one: every box is its own content at every
     width. Read at a zero right edge, which leaves the LAST division on the monotonic floor and so
     reports no distance for the final boundary; that one falls back to the full zone, which is
     correct because the box floor is wider than two zones. What the real tables are actually spaced at, at two real widths, is
     `bench/columns/probe.mjs`' own clause, and it has to be -- a spacing checked against the
     arithmetic that produced it is checked against nothing. */
  const resting = restDivisions(ordered, 0, size, left);
  const zoneOf = (i) => {
    const near = [resting[i], resting[i + 2]]
      .filter((v) => Number.isFinite(v))
      .map((v) => Math.abs(v - resting[i + 1]))
      .filter((d) => d > 0);
    const half = near.length ? Math.min(...near) / 2 : SEAM_GRAB;
    return Math.max(COL_GRAB_MIN, Math.min(SEAM_GRAB, Math.floor(half)));
  };
  /* Resolved over the columns the view drew, with each row finding its OWN division by head rather
     than by its position in the declared table. Two different indices once a column is withheld,
     and the header carries what reading the declared one publishes. A row whose column is not drawn
     has no division at all and answers its resting one; the views filter such a row out of the
     frame before it is resolved, so this is the belt and not the braces. */
  const resolve = (box, head) => {
    const heads = box.colHeads ? new Set(box.colHeads) : null;
    const live = heads ? ordered.filter((col) => heads.has(col.head)) : ordered;
    return {
      r: colLayout(live, rightOf(box), size, box.colOff, left),
      j: live.findIndex((col) => col.head === head),
    };
  };
  return Object.freeze(ordered.slice(1).map((c, i) => (Object.freeze({
    grab: zoneOf(i),
    id: `col:${c.head}`,
    axis: "x",
    /* No grip, which is a property of a COLUMN boundary and not of this table: the marks reach
       across the seam into the heads either side, where a section divider has nothing beside it.
       `src/views/seams.mjs`' `seamOps` carries the measurement and what carries the affordance
       instead. */
    grip: false,
    /* The JOINTLY resolved division, less this seam's own displacement, because `seamFrame` adds
       that displacement back: `pos = clamp(of(box) + off[id], lo, hi)`. Net of it here, so the
       published position is `at[i + 1]` exactly and the frame every view draws, hit-tests and
       budgets from is the same number the resolution computed -- not a second number that happens
       to agree. Publishing the RESTING division here instead is what forced the ordering
       constraint into `lo`/`hi`, and an ordering constraint expressed as two independent
       per-seam bounds cannot hold: each boundary satisfies its own bound and a pair still
       crosses, measured at 331 px on `syscount`, 649.8 on `wchan` and 409.4 on `strace`. */
    of: (box) => {
      const { r, j } = resolve(box, c.head);
      const d = (box.colOff || NO_OFFSETS)[`col:${c.head}`];
      return (j < 0 ? resting[i + 1] : r.at[j]) - (Number.isFinite(d) ? d : 0);
    },
    /* The near bound keeps the column before this boundary at its floor. The far bound is the
       table's right edge less the room every column from here rightward needs at its own floor --
       so a drag pushes its neighbour, and its neighbour's neighbour, and stops only when the whole
       tail is at its floors.
       The far bound used to name one column, `want(i + 2) - floor[i + 1]`, on the reasoning that a
       stop naming a single neighbour is the explicable one. It is the opposite: it stops a drag at
       an undragged neighbour's RESTING position however slack the rest of the table is, which is a
       wall with no visible cause. Measured at 900 px -- `col:FAIL` 36 px of travel, `col:SID` 36,
       `col:RECORD` 48, each against a tail with hundreds of pixels to give. A bound that names the
       tail is still explicable, because the reader can see the tail.
       Both are resolved against the live box, so a narrower window tightens both rather than
       letting a boundary sit outside the table. */
    lo: (box) => {
      const { r, j } = resolve(box, c.head);
      return r.div[0] + r.headFloor[j < 0 ? i + 1 : j];
    },
    hi: (box) => {
      const { r, j } = resolve(box, c.head);
      return r.div[r.div.length - 1] - r.tailFloor[j < 0 ? i + 1 : j];
    },
    span: band,
  }))).filter(Boolean));
}

/**
 * The columns resolved against a box and a reader's drags: where each column's ink begins, how wide
 * its box is, and how many characters of its cell survive.
 *
 * `frame` is the seam frame for `colSeams`' rows, already resolved -- this does not resolve it
 * again. One frame, read by the drawing, by the hit test and by the clip, is the whole point: a
 * budget derived from a second resolution is a cell clipped to a width nothing was drawn at. A
 * division the frame does not carry -- the one at the table's right edge, or a dropped column's --
 * falls back to its resting position, which is where it sits when no neighbour has been dragged
 * into it.
 *
 * `at` is the ink's flush edge and is what a view draws the run at: the box's left edge plus the
 * column's pad, which is zero. One justification, so there is one such edge.
 *
 * `width` is the box and `room` is the box less the pad, which is what the characters are fitted
 * into. The two are published separately because a drag is about the width and a clip is about the
 * room: a column whose pad is 28 px gains room more slowly than it gains width, and a clause that
 * read one for the other would score a cell against a figure nothing was fitted to.
 *
 * No pass over the alignment, and no second pass at all. Two columns cannot reach one pixel here
 * because each one's ink is placed inside its own box and the boxes are a prefix sum of
 * non-negative widths -- the property the header's reading 3 states. The two-pass budget this
 * replaced derived each column's room from the position beside it, which handed one gap to both of
 * its columns and needed a second pass to take it back.
 *
 * `columns` is the subset the view drew, and the frame MUST have been resolved over that same
 * subset -- `colSeams` reads it off `box.colHeads` for this reason.
 */
export function colFrame(columns, frame, right, size, left = 0) {
  const ordered = [...columns];
  const n = ordered.length;
  const { div, pad } = colLayout(ordered, right, size, NO_OFFSETS, left);
  /* No floor pass over the frame's own numbers, and that is a property of the frame rather than an
     omission. `colSeams`' `of` resolves the WHOLE table against the live offsets and returns
     `at[j]` net of this boundary's own displacement, so `seamFrame`'s `pos` IS `colLayout`'s
     cascaded division -- every floor already applied, by the one derivation. A second pass here
     would be a second answer to what a floor is, and measured over every drag the three views
     admit it changed no division: `--control frame-unfloored` reported 92 of 92 clauses intact,
     which is what a dead lever looks like.
     A division the frame names no row for falls back to its resting one, which is floored too. */
  const at = div.slice();
  for (let i = 1; i < n; i += 1) {
    const row = frame.find((s) => s.id === `col:${ordered[i].head}`);
    if (row && Number.isFinite(row.pos)) at[i] = row.pos;
  }
  return Object.freeze(ordered.map((c, i) => {
    const width = at[i + 1] - at[i];
    const room = Math.max(0, width - pad[i]);
    const fit = colChars(room, size);
    return Object.freeze({
      head: c.head,
      at: at[i] + pad[i],
      width,
      pad: pad[i],
      room,
      /* What the column DECLARED, beside what it got. `chars` is already capped at it, so this adds
         no arithmetic -- it adds the ability to tell "clipped" from "drawing everything it has",
         which `chars` alone cannot: `CALL.max` is 16 because the longest syscall name is 15, so
         `chars: 16` is a full column and `chars: 16` on `NAMES` would be a cut one.
         It is also the quantity a DIVISION is bounded by. `restDivisions` holds a boundary off each
         neighbour's declared ink and not its achieved ink, so a reader outside this module asking
         "could this boundary have been anywhere else" has to ask about `max`; asking about `chars`
         answers no every time, because `chars` is the budget that was already fitted to the box.
         `bench/columns/probe.mjs` exempts a pair whose declared cells abut, and read `chars` for it
         first -- which found no abutting pair in any table and demanded a line be drawn through
         strace's `RECORD`. */
      max: c.max,
      /* The budget never exceeds what the column declares it can need. `max` prices the op budget
         (`textOpCount(c.max)` a cell), so a cell allowed to grow past it would cost ops the row
         was never priced for and a batch one op over `DL_MAX_OPS` draws nothing (293). A column
         with no `max` is bounded by the room alone. The header carries why this is not also a
         ceiling on `width`. */
      chars: c.max === undefined ? fit : Math.min(fit, c.max),
    });
  }));
}

/**
 * Which column a text run at `xCss` belongs to, or `null`. The declared inverse of the budget's
 * `at`, which is where a run is actually drawn.
 *
 * It resolves the RESTING budget -- an empty frame -- so it answers for an undragged table and not
 * for whatever a reader has since done to it.
 *
 * It reads the budget rather than a column's own declaration, because a column declares no position
 * at all: the box is a prefix sum over the whole table, so only a resolution can say where one
 * begins. Each of the four views spelled its own `COLUMNS.find((c) => Math.abs(colX(c, right) -
 * xCss) < 0.5)` against the anchors, and once the anchors stopped being addresses all three copies
 * answered `null` while still claiming to be an inverse. A published lookup that silently answers
 * nothing is the live-looking control this project treats as the defect, and three copies of a
 * wrong one is why this is a function rather than three repairs.
 *
 * `src/bin/top.mjs` keeps its own, and that is not this copy: `top` declares its own columns and
 * reaches no part of this module.
 */
export const colOfX = (columns, right, size, xCss, left = 0) => {
  const i = colFrame(columns, [], right, size, left)
    .findIndex((b) => Math.abs(b.at - xCss) < 0.5);
  return i < 0 ? null : columns[i];
};

/**
 * Which column a point is inside, which is NOT `colOfX` and MUST NOT be merged with it.
 *
 * `colOfX` matches an ANCHOR within half a pixel: it answers "is this x a column's left edge",
 * which is what a drag and a seam lookup ask. A hover asks "which column is this x in", and over
 * the whole table every x but six has no anchor within 0.5 px -- so `colOfX` answers `null` for
 * essentially every point a pointer can occupy. This is `cellAtPoint` against `itemAtPoint` again
 * (constraint 320): one of them owes an answer for a region and the other for a position, and
 * collapsing them breaks whichever one did not win.
 *
 * The region is the column's own box INCLUDING its right-hand gap, so no x between two columns is
 * unclaimed -- a reader moving along the head band gets a continuous answer rather than one that
 * blinks out over the paper. The last column runs to `right`.
 *
 * Returns the INDEX, because a caller that wants the box already has the frame and a caller that
 * wants the row has `columns`. Returns -1 outside the table.
 */
export const colAtX = (columns, frame, right, size, xCss, left = 0) => {
  if (!columns.length || xCss < left || xCss > right) return -1;
  const box = colFrame(columns, frame, right, size, left);
  for (let i = 0; i < box.length; i += 1) {
    const from = i === 0 ? left : box[i].at - box[i].pad;
    const to = i === box.length - 1 ? right : box[i + 1].at - box[i + 1].pad;
    if (xCss >= from && xCss < to) return i;
  }
  return box.length - 1;
};

/**
 * The cell text a column may draw, clipped to its budget. The one place a column's cell is
 * bounded, so a view cannot clip to a width it did not draw at.
 *
 * The clipping itself is `src/abi.mjs`' `clipTo` and is not re-implemented here. A clipped cell
 * must say it was clipped -- `clock_nanosleep` cut to `clock_nano` reads as a syscall of that name
 * and `1234567` cut to `1234` as a figure a reader can act on, so a silent cut publishes a wrong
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
 * A section seam's own floor is about the section, not about what is in it, so a pane divider
 * dragged left shrinks the table's right edge without regard for what is in the table. Measured
 * before this existed: `syscount`'s pane seam has `lo: PAD + SEAM_FLOOR`, so a reader may drag it
 * about 325 px left, and at only 200 `colBudgetFor` reported `CALL:0 CALLS:0` -- the syscall name
 * and its count drawing nothing while every later column kept its figure. A table with its subject
 * missing and its figures intact is the clean picture of a wrong reading, and no column boundary's
 * own bound can prevent it: the drag is on a different seam.
 */
const MIN_WIDTH_CACHE = new Map();

export const colMinWidth = (columns, size, left = 0) => {
  if (!columns.length) return 0;
  const key = `${size}|${left}|${columns.map((c) => `${c.head}:${c.max}`).join(",")}`;
  const seen = MIN_WIDTH_CACHE.get(key);
  if (seen !== undefined) return seen;
  /* Searched through `colFrame` itself rather than derived in closed form. A closed form has to
     restate the budget's own rule -- the monotonic floor, the per-column cap and the cascade -- and
     the two then drift; this asks it. An earlier closed form answered 425 for `syscount` and still
     drew `CALL:0`.
     The result is memoised on the table, the size and the inset, because `SEAM_PANE.lo` reads it
     per frame resolution and the answer is a property of the table rather than of the box. */
  const frameFor = (w) => {
    const { div } = colLayout(columns, w, size, NO_OFFSETS, left);
    return columns.slice(1).map((c, i) => ({ id: `col:${c.head}`, pos: div[i + 1] }));
  };
  const fits = (w) => colFrame(columns, frameFor(w), w, size, left)
    .every((b2, i) => b2.chars >= legibleCharsOf(columns[i]));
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
 *  covers the drag itself; this is only what a reader did to a column. */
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
  /* The box floor must clear both bounds it is derived from, at every size up to the ceiling. This
     is an assertion over a derivation and so inverts trivially -- `bench/columns/probe.mjs` is what
     makes it mean something, by reading each view's real cell size rather than this list. It is
     kept because it is what caught the figure when it was chosen rather than derived. */
  for (let size = 1; size <= COL_SIZE_MAX; size += 1) {
    if (!(colMinBox(size) >= colInk(COL_MIN_CHARS, size))) {
      fail(`at size ${size} the character floor is ${colInk(COL_MIN_CHARS, size).toFixed(1)} px, `
        + `which is wider than colMinBox (${colMinBox(size)})`);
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
  /* The boxes are a partition of the table, which is what makes an overlap inexpressible. Asserted
     over a table whose declared widths differ, because the box is derived from each column's own
     content and a rule that shared one width across a pair would publish ink outside its box. */
  const mixed = [
    { head: "A", max: 4 },
    { head: "B", max: 4 },
    { head: "C", max: 6 },
    { head: "D", max: 6 },
    { head: "E", max: 5 },
  ];
  for (const size of [10, 11, 12, 13]) {
    const { div, pad } = colLayout(mixed, 400, size, NO_OFFSETS);
    for (let i = 0; i < mixed.length; i += 1) {
      if (div[i + 1] < div[i]) fail(`at size ${size} column ${mixed[i].head} has a negative width`);
      if (pad[i] < 0 || pad[i] > div[i + 1] - div[i]) {
        fail(`at size ${size} column ${mixed[i].head}'s pad of ${pad[i].toFixed(1)} falls outside `
          + "its own box");
      }
    }
    const b = colFrame(mixed, [], 400, size);
    for (let i = 0; i < b.length; i += 1) {
      const lo = b[i].at;
      const hiEdge = lo + colInk(b[i].chars, size);
      if (lo < div[i] - 1e-9 || hiEdge > div[i + 1] + 1e-9) {
        fail(`at size ${size} column ${mixed[i].head} draws ${lo.toFixed(1)}..`
          + `${hiEdge.toFixed(1)} outside its box ${div[i].toFixed(1)}..${div[i + 1].toFixed(1)}`);
      }
    }
  }
  /* A drag takes room from one column and gives it to the other, and no third column moves. The
     invariant the whole model rests on, asserted here over a fixture because the views are what
     `bench/columns/probe.mjs` asks it of -- and a module that could not hold it over five columns
     would hold it over none. */
  const rest = colFrame(mixed, [], 400, 11).map((c) => c.width);
  for (const d of [-12, -4, 4, 12]) {
    const { at } = colLayout(mixed, 400, 11, { "col:D": d });
    const got = mixed.map((c, i) => at[i + 1] - at[i]);
    const moved = got.map((w, i) => (Math.abs(w - rest[i]) > 1e-9 ? mixed[i].head : null))
      .filter(Boolean);
    const want = ["C", "D"];
    if (moved.some((h) => !want.includes(h))) {
      fail(`a ${d} px drag on col:D changed ${moved.join(",")}, not only C and D`);
    }
  }
  /* A column with no `max` takes the room, and one with a `max` is never given more than it. Both
     directions, because a budget that ignored `max` would overrun the op count the row was priced
     for and one that ignored the room would overlap its neighbour. */
  const cols = [
    { head: "A", max: 4 },
    { head: "B" },
  ];
  /* The RESTING frame, which an empty row list is: `colFrame` falls back to the resting division
     for any boundary the frame does not carry. A literal row here would be this module's own
     derivation written out by hand, and the invariant is what is wanted: a column with no `max`
     takes whatever room its box has, wherever the box turns out to be. */
  const got = colFrame(cols, [], 600, 11);
  if (got[0].chars !== 4) fail(`a capped column took ${got[0].chars} characters, not its max of 4`);
  if (got[1].chars !== colChars(got[1].room, 11)) {
    fail(`an uncapped column took ${got[1].chars} characters of a ${got[1].room.toFixed(1)} px `
      + "room");
  }
  /* And the room is the whole of what is left, so "it took the room" cannot be satisfied by a
     column that was given none. Without this the clause above holds over a zero-width box. */
  if (!(got[1].room > 0 && got[1].chars > COL_MIN_CHARS)) {
    fail(`an uncapped column was given ${got[1].room.toFixed(1)} px `
      + `and ${got[1].chars} characters`);
  }
  return failed;
}

const FAILED = selfTest();
if (FAILED.length) throw new Error(`src/views/columns.mjs: ${FAILED.join("; ")}`);
