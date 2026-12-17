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
 *      every boundary in every view. There is no case analysis on the alignment and none on which
 *      anchor a column declares.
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
 * and in all six of these tables that column is the figure (`TIMED`, `WAITED/ms`, `us`, `FILES`),
 * so a reading would be destroyed silently -- or the drag stops where the tail reaches the edge,
 * which makes a boundary immovable on account of a distant column, which is reading 2 again at a
 * new address. The trade is what `NSTableView` and GTK's `GtkTreeView` do at a fixed total width.
 * **The reason is the absence of a scroll, not a preference.**
 *
 * ── What a resting box is derived from ─────────────────────────────────────────────────────────
 *
 * A view declares anchors, not widths: `x` from the table's left edge or `fromRight` from its right
 * one, plus an alignment. So the boxes are derived from the anchors, and the derivation is chosen
 * to leave every resting budget exactly as the view designed it -- a reader's default layout is
 * hand-tuned and a new width model must not re-space it.
 *
 * A left-aligned column's ink starts at its anchor, so the division before it IS its anchor. A
 * right-aligned column's ink ends at its anchor, so the division before it is the previous column's
 * anchor where that column is right-aligned too, and otherwise the point where this column's own
 * declared ink begins. That is the whole rule, and it reproduces every resting character count in
 * `syscount`, `wchan` and `xray` at 900 px, including the two the tables are over-subscribed by:
 * `SEQ` draws 8 of the 10 it declares and `OPERATION` 34 of 44, at every width, both before this
 * model and after it.
 *
 * ── A pad, because the slack has to live in somebody's box ─────────────────────────────────────
 *
 * Adjacent columns are not drawn edge to edge. A right-aligned column followed by a left-aligned
 * one leaves a gap between the first one's last glyph and the second one's first -- 6 px between
 * `wchan`'s `PID` and `PROCESS`, 10 between `xray`'s `SEQ` and `PROCESS`, 12 between `SID` and
 * `WCHAN`. Under a box model that gap belongs to exactly one column, so each column carries a
 * `pad`: the distance from its box edge to its ink on the side the ink is flush to. The pad is
 * derived from the resting divisions, held in pixels, and carried through a drag, which is what a
 * cell's padding does in every toolkit that has one.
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
 *     its declared `max`, and four of `xray`'s six do, so that is 19 of 21 boundaries drawn, zoned
 *     and unable to move -- the live-looking control this project treats as the defect.
 *   - Where a column owns the slack between its own ink and its neighbour's -- `CALL` owns 38 px of
 *     it at a 900 px window -- its box is wider than `colInk(max)`, so the ceiling sits below the
 *     resting position and moves a boundary nobody touched.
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
 * `wchan`'s first boundary `col:PID` and not `col:PROCESS`.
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
 * `CALL` would find `FAIL%` widened instead the first time a call was timed. The offset is keyed by
 * the column's `head`, which is constraint 284's rule for the desktop's arrangement one dimension
 * over: an arrangement is keyed by name and holds a position.
 */

import { CLIP_MARK, MONO_ADVANCE_PER_PX, clipTo } from "/src/abi.mjs";
import { SEAM_GRAB, SEAM_FLOOR } from "/src/views/seams.mjs";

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
 *  its width from its ink and 7 after, so `xray`'s `us` lost a digit at 900 and 1280 px and
 *  `wchan`'s `WAITED/ms` lost one at 1280 and 1600 -- both figure columns, both silently. The
 *  tolerance is a billionth of a character: it can only admit a glyph whose ink already fits to
 *  within a nanometre, and it cannot admit one that does not. */
const CHAR_EPSILON = 1e-9;
export const colChars = (w, size) => Math.max(0,
  Math.floor(w / (size * MONO_ADVANCE_PER_PX) + CHAR_EPSILON));

/** A column's resolved anchor, from whichever of the two it declares. The one expression, so a
 *  second reader cannot disagree about which anchor wins. */
export const anchorOf = (col, right) => (col.fromRight === undefined
  ? col.x : right - col.fromRight);

/** What a column declares it needs, as ink. A column with no `max` -- `debugfs`' prose tables had
 *  none -- is priced at its own head, which is the shortest thing it can legibly draw. */
const needOf = (col, size) =>
  colInk(col.max === undefined ? col.head.length : col.max, size);

/**
 * What a column must be able to DRAW to count as legible, in characters, which is a different
 * question from how narrow its box may be dragged.
 *
 * `debugfs`' `T` declares `max: 2`, so it can never reach `COL_MIN_CHARS` whatever room it is
 * given, and a width search asking it to would never terminate. The drag floor is not relaxed the
 * same way and MUST NOT be: a box narrower than `COL_MIN_CHARS` characters is a box whose cut
 * cannot carry the mark, and `clipTo` answers an unmarked slice below `CLIP_MARK.length` -- the one
 * reading a resizable column may never produce. The margin there is exactly one character and
 * `COL_MIN_CHARS` is the whole of it.
 */
const legibleCharsOf = (col) =>
  Math.min(COL_MIN_CHARS, col.max === undefined ? COL_MIN_CHARS : col.max);

/**
 * A column's resting ink, as the interval its own cells occupy: from its anchor, in the direction
 * its text runs, for as many characters as it declares.
 *
 * The one expression both neighbours of a boundary are measured with, which is what lets
 * `restDivisions` state one rule instead of four. It is the column's WIDEST cell and not its head:
 * `PROCESS` declares 22 characters and spells 7, and a boundary placed off the head would sit
 * inside the cells below it.
 */
const inkLoOf = (col, right, size) => (col.right
  ? anchorOf(col, right) - needOf(col, size) : anchorOf(col, right));
const inkHiOf = (col, right, size) => (col.right
  ? anchorOf(col, right) : anchorOf(col, right) + needOf(col, size));

/** Whether two columns are anchored from the same edge. One expression, because the pack below and
 *  the gutters it measures must agree about which pairs move together. */
const sameEdge = (a, b) => (a.fromRight === undefined) === (b.fromRight === undefined);

/**
 * How far the right-anchored columns are pulled left, in CSS px, so no gutter grows with the
 * window. The owner's item 3: *"the column justification, where some columns move the cells on the
 * right, where some move the columns on the left. see mount table (TARGET vs BLOCKS)."*
 *
 * ── Where a table's spare width actually goes ──────────────────────────────────────────────────
 *
 * A view declares a prefix of columns from the table's left edge and a suffix from its right one,
 * so exactly one gutter has an `x` column on one side and a `fromRight` column on the other -- and
 * that gutter, alone in the table, grows a pixel for every pixel the window does. Measured over the
 * six real tables at 700 to 1600 px, as the widest room no character can reach: `debugfs`' mount
 * table 50 px at 700 and 440 at 1600, `wchan` 39 and 459, `syscount` 14 and 369, `xray` 6 and 320.
 * Every other gutter in every table is the same figure at every width.
 *
 * That gutter is what made a boundary inert. `colLayout` moves a neighbour only as far as its floor
 * requires, so a column whose box is wider than its own declared ink absorbs a drag without drawing
 * anything differently: at 1000 px a 24 px drag on `debugfs`' `col:BSIZE` answered nothing either
 * way, nor did `wchan`'s `col:WAITED/ms`, nor `syscount`'s `col:CALLS` -- the owner's *"BSIZE
 * column cant be moved"*. Below each table's own floor width the same three answer, which is what
 * says the gutter and not the boundary is the subject.
 *
 * ── The pack, and why the target is measured rather than chosen ────────────────────────────────
 *
 * The join gutter is brought down to a NORMAL one, and normal is the median of the table's other
 * gutters. The tables do not agree on their spacing -- 6 px between `xray`'s `SEQ` and `PROCESS`,
 * 13 between `debugfs`' `INO` and `T` -- so a constant here would be this file's opinion about six
 * hand-tuned layouts. The median is a property of the table that declared it, and it is
 * width-independent: every pair it is taken over is anchored from one edge, so both ink spans move
 * together or neither does.
 *
 * Only the gutters that do not cross the join are counted. Including the join would average the
 * defect into its own repair, and the join is the one gutter whose figure depends on the window.
 *
 * A table anchoring nothing from the right has no join and is not packed: `debugfs`' `names` and
 * `blobs` are that table, and their spare width already lands in a left-flush `NAMES` whose `max`
 * is `NAME_MAX`, which is a column absorbing it rather than a gutter holding it.
 *
 * ── What this costs, which is the whole of the owner's choice ──────────────────────────────────
 *
 * A figure column is no longer flush with the window's right edge. `TIMED`, `WAITED/ms`, `us` and
 * `FILES` sit at the end of the CONTENT and the remainder is margin, so a wide window draws a table
 * narrower than itself. The option that keeps them flush -- a drag composed onto every division to
 * its right, Explorer's propagation -- was built and drawn beside this one and leaves the LAST
 * boundary of each table inert at every width: there is no division to the right of it to carry a
 * displacement, and a displacement is the only thing a seam has. The owner chose this one. Both
 * strips, and the audit over every box either draws, are at `bench/columns/options.*` in commit
 * 1357ff1; they are not in the tree, because a rig that draws TODAY's layout beside a preview of
 * what today already does is a rig drawing a picture nobody can read.
 *
 * The chrome is NOT packed with the columns, and that is a decision rather than an oversight. A
 * header rule and a cursor row span the table REGION -- `PAD` to the view's own right edge -- so at
 * a 1600 px window `wchan` rules and highlights from 14 to 1592 while its columns occupy 48 to 685.
 * A highlight marks a ROW and not a set of cells, which is what every list view does and what a
 * reader expects of a selection; stopping it at the last column would read as a row that had been
 * cut. The margin is paper, and nothing is drawn in it that could be mistaken for a column: every
 * hairline and every grip is at a division, and no division is past `div[n]`.
 */
export function colPack(columns, right, size) {
  const n = columns.length;
  let join = -1;
  for (let i = 1; i < n && join < 0; i += 1) {
    if (columns[i].fromRight !== undefined && columns[i - 1].fromRight === undefined) join = i;
  }
  if (join < 0) return 0;
  const gutterAt = (i) => inkLoOf(columns[i], right, size) - inkHiOf(columns[i - 1], right, size);
  const others = [];
  for (let i = 1; i < n; i += 1) {
    if (i !== join && sameEdge(columns[i - 1], columns[i])) others.push(gutterAt(i));
  }
  others.sort((a, b) => a - b);
  const normal = others.length ? Math.max(0, others[Math.floor(others.length / 2)]) : 0;
  return Math.max(0, gutterAt(join) - normal);
}

/**
 * The resting divisions, in CSS px: `div[i]` is where column `i` begins and `div[n]` is the table's
 * right edge. Derived from the anchors so that every column's resting ink lands where the view put
 * it; the header carries the rule and the tables it was checked against.
 *
 * ── The boundary is the GUTTER's midpoint, and that is the whole of this derivation ────────────
 *
 * A division is the midpoint between the left column's last possible glyph and the right column's
 * first. One rule for every adjacency, where this used to case-analyse all four, and the case
 * analysis is what the owner reported: *"INO and T are together"*, and the same of `SIZE`/`NAMES`,
 * `DEV`/`TYPE`, `GEN`/`BLOB`, `PID`/`PROCESS`, `SID`/`WCHAN` and `SEQ`/`PROCESS`.
 *
 * Every one of those pairs is a right-aligned column followed by a left-aligned one, and the old
 * rule gave such a boundary the right column's own anchor -- so the hairline landed on that
 * column's first glyph and `GRIP_LEN`'s ticks reached 5 px into it either side. The whole gutter
 * sat on one side of the line, which is what makes two heads read as one column with a grip stuck
 * to it. Measured at a 1000 px table: `col:T`@126 against `T`'s own ink at 126, `col:PROCESS`@54
 * against `PROCESS`@54, `col:WCHAN`@314 against `WCHAN`@314 -- eight boundaries, eight exact
 * collisions, in four views. Under the midpoint they rest at 118, 51 and 308, with the gutter
 * split evenly and neither head touched.
 *
 * The mirror case was reported as the other symptom: *"a random phantom column mover that doesn't
 * correlate to either"*, between `T` and `LINKS`, `JOURNAL` and `BSIZE`, `PROCESS` and `PGID`, and
 * `RESULT` and `us`. Each is a left-aligned column followed by a right-aligned one, where the old
 * rule spelled `a(i) - needOf(i)` -- the far END of the legal range, giving every pixel of slack to
 * the left column. The midpoint centres it. Where the two columns are already touching the
 * midpoint IS that position and the boundary does not move: `RESULT` draws 14 characters to 660.9
 * and `us` 8 back to the same pixel, so a grip anywhere else would be drawn through a cell.
 *
 * The resting ink is untouched by construction, which is the requirement this had to meet: a
 * division is placed between two columns' ink and never through it, so `padsOf` recovers each
 * column's anchor as its own flush edge and a reader's hand-tuned default layout is re-spaced by
 * nothing. `selfTest` asserts that over every real table.
 *
 * The last pass is a monotonic floor and not a correction to a view's table. A table whose anchors
 * cross -- `debugfs`' prose tables put `says` to the left of `value` on purpose -- would otherwise
 * publish a negative width, and a negative width is a box whose ink is drawn outside it.
 */
function restDivisions(columns, right, size) {
  const n = columns.length;
  const div = new Array(n + 1);
  div[0] = inkLoOf(columns[0], right, size);
  for (let i = 1; i < n; i += 1) {
    const prev = columns[i - 1];
    const here = columns[i];
    const mid = (inkHiOf(prev, right, size) + inkLoOf(here, right, size)) / 2;
    /* The midpoint, held off whichever FLUSH edges the pair actually has. A column's flush edge is
       the side its ink is pinned to, and `padsOf` recovers it as the distance from the box edge --
       so a division placed PAST a flush edge clamps that pad to zero and the column's resting ink
       moves. That is the one outcome this derivation may not produce, and the midpoint alone
       produces it wherever the two columns' declared ink OVERLAPS: measured on xray, `STEP` ends at
       52 and `SEQ`'s ten declared characters begin at 41.7, so the midpoint fell 5.2 px inside
       `STEP`'s own figures and moved the column at every width. `RESULT` moved 61.9 px the other
       way at 760 px, for the mirror reason.
       Only two of the four adjacencies constrain anything, which is why this is a pair of bounds
       and not a second case analysis: a left-aligned column's flush edge is its own LEFT, so it is
       threatened by the division before it and not the one after, and a right-aligned column's is
       its RIGHT. Where neither is in the way -- a left-aligned column followed by a right-aligned
       one, which is every boundary the owner called a phantom -- both bounds are absent and the
       midpoint stands.
       Where both are in the way the table is over-subscribed and one column must lose. `atMost`
       wins, which is what the anchor rule did in the same position, so no table is re-spaced by
       this change: `FOUND` keeps its 238 and `SIZE` goes on drawing the 10 characters of its
       declared 12 that the table has ever had room for. */
    const atLeast = prev.right ? inkHiOf(prev, right, size) : -Infinity;
    const atMost = here.right ? Infinity : inkLoOf(here, right, size);
    const want = Math.min(atMost, Math.max(mid, atLeast));
    /* ...and then held off the ink it came to rest against, by the mark's OWN reach, wherever the
       other bound leaves room for it. A bound is a limit and not a resting place: where a flush
       edge wins, the division lands exactly ON it and the hairline is drawn through the first or
       last glyph of that column, which is the "these two columns are together" this derivation
       exists to remove -- just moved to the one pair where the bound bites. Measured in Chrome on
       the `names` table: `FOUND` is right-flush at 238 and `SIZE`'s declared twelve characters
       begin at 230.4, so the midpoint falls inside `FOUND` and `atLeast` wins; the mark then rests
       0.2 px off `FOUND`'s last digit at every width, with nothing in the arithmetic to say so.
       `COL_GRAB_MIN` and not a new constant: it is `SEAM_W` plus one pixel of reach on each side,
       so this is the ink staying out of the zone the mark is grabbed in, and the two numbers
       cannot drift apart.
       Clamped INSIDE both bounds and skipped when they cannot both be honoured, so a doubly
       over-subscribed pair keeps the answer above rather than being pushed through a flush edge --
       pushing left off `atMost` takes the room out of the previous column's own ink, which is the
       one outcome this derivation may not produce. */
    const safeLo = atLeast + COL_GRAB_MIN;
    const safeHi = atMost - COL_GRAB_MIN;
    div[i] = safeLo <= safeHi ? Math.min(safeHi, Math.max(want, safeLo)) : want;
  }
  div[n] = right;
  for (let i = 1; i <= n; i += 1) if (div[i] < div[i - 1]) div[i] = div[i - 1];
  return div;
}

/** Each column's pad: the distance from its box edge to its ink, on the side the ink is flush to.
 *  Clamped into the box, because an over-subscribed gap can put an anchor outside the box derived
 *  for it and a pad wider than its own box would draw the cell past the next division. */
const padsOf = (columns, div, right) => columns.map((c, i) => {
  const at = anchorOf(c, right);
  return Math.max(0, Math.min(c.right ? div[i + 1] - at : at - div[i], div[i + 1] - div[i]));
});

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
 * applied to it. Measured on `wchan`, whose anchors are legitimately close together because
 * adjacent columns are aligned in opposite directions -- a flat floor between anchors moved four of
 * its six columns at rest, with no drag and nothing reporting it.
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
 * `declared` is the table the VIEW declared, where `columns` is the subset it drew, and the two
 * differ wherever a view withholds a column: `syscount` drops its four `timedOnly` columns on a
 * quiet desktop and `debugfs` a `dropWhenUniform` one. Only `colPack` reads it, and it must:
 *
 *   - The seam ROWS are built once, at module scope, over the whole table (`colSeams`' own
 *     docstring carries why the grab zones may not be re-resolved per drag), so a row's position is
 *     resolved at the declared table's pack. A budget packing the drawn subset instead puts the
 *     frame and the budget on two different tables. Measured on `wchan` with `ON` withheld, which
 *     `columnsFor` calls the usual state: the reduced pack is 246.9 px at a 700 px window against
 *     the declared table's 67.0, so the frame published `col:WAITED/ms` at 613.6 where the reduced
 *     `div[n]` was 505.1, and the re-floor pinned the figure column to `colMinBox` -- 27 px and
 *     4 of its 10 characters, at every width, head and cells both. `1234.5` read `1...`.
 *   - A column appearing or leaving must not re-space the table under a reader's hand. It is the
 *     reason the offsets are keyed by head and not by index, one quantity over.
 *
 * It defaults to `columns`, because a view with a fixed table has one table and restating it at
 * every call site is a second copy that can disagree.
 */
export function colLayout(columns, right, size, offsets, declared) {
  const off = offsets || NO_OFFSETS;
  const n = columns.length;
  /* The table ends where its CONTENT ends, which is `colPack`'s whole effect: one reduced edge,
     resolving the `fromRight` anchors and standing as `div[n]`. The two cannot come apart, and that
     is why this is one quantity rather than a translation applied to a group -- a reduced anchor
     with `div[n]` left at the window's edge gives the last column the packed gutter back as dead
     room of its own, which is the boundary this repairs, moved one column over. */
  const edge = right - colPack(declared || columns, right, size);
  const div = restDivisions(columns, edge, size);
  const pad = padsOf(columns, div, edge);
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
     derived -- `syscount`'s `col:FAIL` had 36 px of travel, `wchan`'s `col:SID` 36 and `xray`'s
     `col:SEQ` 48, each stopping against one neighbour while the rest of the table was slack. */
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

/* A column at the table's own right edge USED to be excluded here, and under the width model that
   exclusion was wrong: it left one column per table -- `TIMED`, `WAITED/ms`, `us`, `FILES`, the
   figure column in each -- with no grip at all, which is the complaint the cascade was fixing.
   The exclusion's reason was real and is now spent. Under the ANCHOR model such a column's
   boundary WAS the table's right edge, which is the section seam's line: `syscount`'s `col:TIMED`
   resolved 5 px from its `pane` seam, section seams are declared first, and `seamAt` answers the
   first zone holding the point -- so the hairline was drawn and grabbable nowhere. Under the width
   model the boundary is that column's own LEFT division, which is nowhere near the edge: measured
   at 900 px, `col:TIMED` rests 73 px clear of the nearest section seam and `col:us` 58 px, against
   the 17 px two grab zones need. The probe's own clauses agree -- no section seam swallows a
   column boundary in any of the three views, at four widths, with the exclusion gone.
   Kept as a note and not as code, because the condition it tested is now a boundary like any
   other. Restoring it is how one column per view loses its grip again. */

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
 * Neither does a column anchored at the table's own right edge, and leaving it out is a repair.
 * That column's anchor is the edge, and the edge is the section seam's -- `syscount`'s `col:TIMED`
 * came out 5 px from its `pane` seam and `xray`'s `col:us` likewise. Section seams are declared
 * first, so `seamAt` answered `pane` for every press in those zones: the hairline was drawn and
 * grabbable nowhere, which is exactly what `COL_MIN_GAP` exists to prevent. That division still
 * moves when a neighbour is dragged into it, down to its own column's floor; what it does not have
 * is a grip of its own.
 */
export function colSeams(columns, rightOf, band, size) {
  const ordered = [...columns];
  /* Each boundary's own grab zone: half the distance to the nearer neighbouring boundary, capped at
     `SEAM_GRAB` and floored at `COL_GRAB_MIN`. Half, so two adjacent zones meet and never overlap:
     every pixel between two boundaries belongs to exactly one of them, and `seamAt`'s first-match
     walk can no longer hide the later row.
     It is a property of the table's design, so it is read once off the resting divisions and never
     resolved per drag -- a zone that moved under a reader would change their target while they were
     aiming at it. Read at a zero right edge, which resolves an `x`-anchored table exactly and
     collapses a `fromRight` one onto the monotonic floor: a collapsed pair reports no distance and
     falls back to the full zone, which is correct here because the box floor is wider than two
     zones. What the real tables are actually spaced at, at two real widths, is
     `bench/columns/probe.mjs`' own clause, and it has to be -- a spacing checked against the
     arithmetic that produced it is checked against nothing. */
  const resting = restDivisions(ordered, 0, size);
  const zoneOf = (i) => {
    const near = [resting[i], resting[i + 2]]
      .filter((v) => Number.isFinite(v))
      .map((v) => Math.abs(v - resting[i + 1]))
      .filter((d) => d > 0);
    const half = near.length ? Math.min(...near) / 2 : SEAM_GRAB;
    return Math.max(COL_GRAB_MIN, Math.min(SEAM_GRAB, Math.floor(half)));
  };
  const resolve = (box) => colLayout(ordered, rightOf(box), size, box.colOff);
  return Object.freeze(ordered.slice(1).map((c, i) => (Object.freeze({
    grab: zoneOf(i),
    id: `col:${c.head}`,
    axis: "x",
    /* The JOINTLY resolved division, less this seam's own displacement, because `seamFrame` adds
       that displacement back: `pos = clamp(of(box) + off[id], lo, hi)`. Net of it here, so the
       published position is `at[i + 1]` exactly and the frame every view draws, hit-tests and
       budgets from is the same number the resolution computed -- not a second number that happens
       to agree. Publishing the RESTING division here instead is what forced the ordering
       constraint into `lo`/`hi`, and an ordering constraint expressed as two independent
       per-seam bounds cannot hold: each boundary satisfies its own bound and a pair still
       crosses, measured at 331 px on `syscount`, 649.8 on `wchan` and 409.4 on `xray`. */
    of: (box) => {
      const r = resolve(box);
      const d = (box.colOff || NO_OFFSETS)[`col:${c.head}`];
      return r.at[i + 1] - (Number.isFinite(d) ? d : 0);
    },
    /* The near bound keeps the column before this boundary at its floor. The far bound is the
       table's right edge less the room every column from here rightward needs at its own floor --
       so a drag pushes its neighbour, and its neighbour's neighbour, and stops only when the whole
       tail is at its floors.
       The far bound used to name one column, `want(i + 2) - floor[i + 1]`, on the reasoning that a
       stop naming a single neighbour is the explicable one. It is the opposite: it stops a drag at
       an undragged neighbour's RESTING position however slack the rest of the table is, which is a
       wall with no visible cause. Measured at 900 px -- `col:FAIL` 36 px of travel, `col:SID` 36,
       `col:SEQ` 48, each against a tail with hundreds of pixels to give. A bound that names the
       tail is still explicable, because the reader can see the tail.
       Both are resolved against the live box, so a narrower window tightens both rather than
       letting a boundary sit outside the table. */
    lo: (box) => {
      const r = resolve(box);
      return r.div[0] + r.headFloor[i + 1];
    },
    hi: (box) => {
      const r = resolve(box);
      return r.div[r.div.length - 1] - r.tailFloor[i + 1];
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
 * `at` is the ink's flush edge and is what a view draws the run at: the box edge on the side the
 * text runs from, less the column's pad. At rest it is the anchor the view declared, for every
 * column of every table here.
 *
 * `width` is the box and `room` is the box less the pad, which is what the characters are fitted
 * into. The two are published separately because a drag is about the width and a clip is about the
 * room: a column whose pad is 28 px gains room more slowly than it gains width, and a clause that
 * read one for the other would score a cell against a figure nothing was fitted to.
 *
 * No pass over the alignment, and no second pass at all. Two columns cannot reach one pixel here
 * because each one's ink is placed inside its own box and the boxes are a prefix sum of
 * non-negative widths -- the property the header's reading 3 states. The two-pass budget this
 * replaced derived each column's room from the anchor beside it, which handed one gap to both of
 * its columns and needed a second pass to take it back.
 *
 * `declared` is the view's whole table where `columns` is the subset it drew, and a view that
 * withholds a column MUST pass it: the frame it hands in was resolved over the whole table, and
 * `colLayout` carries what the two disagreeing about the pack did to `wchan`'s figure column.
 */
export function colFrame(columns, frame, right, size, declared) {
  const ordered = [...columns];
  const n = ordered.length;
  const { div, pad, floor } = colLayout(ordered, right, size, NO_OFFSETS,
    declared || columns);
  const at = div.slice();
  for (let i = 1; i < n; i += 1) {
    const row = frame.find((s) => s.id === `col:${ordered[i].head}`);
    if (row && Number.isFinite(row.pos)) at[i] = row.pos;
  }
  /* Then the floors again, over the frame's own numbers. Not a second resolution and not a
     correction to the frame: it is how a division the frame does not carry learns that a drag
     cascaded into it. A column at the table's right edge has no boundary of its own, so no frame
     row names it, so the fallback above leaves it at its RESTING position -- and a neighbour
     dragged into it is then measured against a division that has actually moved. Measured on
     `xray` at 1600 px: `col:RESULT` at its own far bound left RESULT one pixel wide and ZERO
     characters, the whole column gone, while the resolution that set the bound had it at its
     25 px floor. 764 such states across the three views, every one of them reachable.
     A floor is the same constraint `colLayout` applies, so this re-derives nothing; monotonicity
     alone was the weaker test that let a zero-width column through. */
  for (let i = 1; i <= n; i += 1) {
    const least = at[i - 1] + (i <= n ? floor[i - 1] : 0);
    if (at[i] < least) at[i] = least;
  }
  return Object.freeze(ordered.map((c, i) => {
    const width = at[i + 1] - at[i];
    const room = Math.max(0, width - pad[i]);
    const fit = colChars(room, size);
    return Object.freeze({
      head: c.head,
      at: c.right ? at[i + 1] - pad[i] : at[i] + pad[i],
      right: Boolean(c.right),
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
         xray's `SEQ`. */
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
 * for whatever a reader has since done to it. That is the contract the four views published before
 * this existed: each spelled `COLUMNS.find((c) => Math.abs(colX(c, right) - xCss) < 0.5)`, and
 * `colX` ignores the offsets too.
 *
 * It is here, and reads the budget, because `colX` stopped being an address the moment `colPack`
 * existed: a `fromRight` column's ink is at the CONTENT's edge less its `fromRight`, not the
 * table's, so the match missed every right-anchored column -- `wchan`'s `WAITED/ms` by 315 px at a
 * 1000 px window -- and the three copies answered `null` while still claiming to be an inverse. A
 * published lookup that silently answers nothing is the live-looking control this project treats as
 * the defect, and three copies of a wrong one is why this is a function rather than three repairs.
 *
 * `src/bin/top.mjs` keeps its own, and that is not this copy: `top` declares its own columns and
 * reaches no part of this module, so there is no pack to be wrong about.
 */
export const colOfX = (columns, right, size, xCss) => {
  const i = colFrame(columns, [], right, size)
    .findIndex((b) => Math.abs(b.at - xCss) < 0.5);
  return i < 0 ? null : columns[i];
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
 * dragged left shrinks the table's right edge and takes every `fromRight` anchor with it --
 * including past the table's left edge. Measured before this existed: `syscount`'s pane seam has
 * `lo: PAD + SEAM_FLOOR`, so a reader may drag it about 325 px left, and at only 200
 * `colBudgetFor` reported `CALL:0 CALLS:0` -- the syscall name and its count drawing nothing while
 * every later column kept its figure. A table with its subject missing and its figures intact is
 * the clean picture of a wrong reading, and no column boundary's own bound can prevent it: the
 * drag is on a different seam.
 */
const MIN_WIDTH_CACHE = new Map();

export const colMinWidth = (columns, size) => {
  if (!columns.length) return 0;
  const key = `${size}|${columns.map((c) => `${c.head}:${c.x}:${c.fromRight}:${c.max}`).join(",")}`;
  const seen = MIN_WIDTH_CACHE.get(key);
  if (seen !== undefined) return seen;
  /* Searched through `colFrame` itself rather than derived in closed form, and the closed forms are
     why. "Deepest `fromRight` plus the first column's floor" answered 425 and still drew `CALL:0`,
     because a column's budget is its box less its own pad and the pad of an `x` column facing a
     `fromRight` one grows with the window -- so the reserve owes a figure that is not a property of
     the table alone. A closed form has to restate the budget's own rule and the two then drift;
     this asks it.
     The result is memoised on the table and the size, because `SEAM_PANE.lo` reads it per frame
     resolution and the answer is a property of the table rather than of the box. */
  const frameFor = (w) => {
    const { div } = colLayout(columns, w, size, NO_OFFSETS);
    return columns.slice(1).map((c, i) => ({ id: `col:${c.head}`, pos: div[i + 1] }));
  };
  const fits = (w) => colFrame(columns, frameFor(w), w, size)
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
     over a table carrying all four adjacencies -- right beside right, right beside left, left
     beside left and left beside right -- because the resting division is derived per adjacency and
     a rule that got one of them wrong would publish a box whose ink falls outside it. */
  const mixed = [
    { head: "A", x: 40, right: true, max: 4 },
    { head: "B", x: 60, right: true, max: 4 },
    { head: "C", x: 90, right: false, max: 6 },
    { head: "D", x: 160, right: false, max: 6 },
    { head: "E", fromRight: 0, right: true, max: 5 },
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
      const lo = b[i].right ? b[i].at - colInk(b[i].chars, size) : b[i].at;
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
    { head: "A", x: 0, right: false, max: 4 },
    { head: "B", x: 300, right: false },
  ];
  /* The RESTING frame, which an empty row list is: `colFrame` falls back to the resting division
     for any boundary the frame does not carry. It used to spell `[{ id: "col:B", pos: 300 }]`,
     and that literal was the old anchor derivation written out by hand -- B's anchor doubling as
     its box edge, which is true only while a division IS an anchor. Asserting the room against it
     tested that one derivation rather than the invariant, and the invariant is what is wanted here:
     a column with no `max` takes whatever room its box has, wherever the box turns out to be. */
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
