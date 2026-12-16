// M29: CAN THE EXISTING TEXT BE EDITED, AND DOES THE CARET ARITHMETIC INVERT?
//
// The owner's report was three sentences: "i can't edit the existing text. i can only append. it
// also loads at bottom of file instead of top. also, we should introduce scrolling." Those are one
// defect — `src/bin/editor.mjs` was a TRANSCRIPT and not a document — and this probe asserts the
// three readings that defect had, one clause each, against the program that ships.
//
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m29-editor/probe.mjs
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m29-editor/probe.mjs --control

import { EDITOR_METRICS as M } from "/src/bin/editor.mjs";

const args = process.argv.slice(2);
const CONTROL = args.includes("--control");

let ok = 0;
let bad = 0;
const failures = [];
/** Which clauses fired, by TAG, so a control can be scored on a NAMED subset rather than on "some
 *  of them failed" — a control satisfied by any failure verifies nothing. */
const fired = new Set();

function clause(tag, what, got, want) {
  const pass = JSON.stringify(got) === JSON.stringify(want);
  if (pass) { ok += 1; return; }
  bad += 1;
  fired.add(tag);
  failures.push(`  ${tag}  ${what}\n      got  ${JSON.stringify(got)}`
    + `\n      want ${JSON.stringify(want)}`);
}

const state = (text, cy, cx) => {
  const doc = M.splitDoc(text);
  const at = M.clampCaret(doc.lines, cy, cx);
  return { lines: doc.lines, cy: at.cy, cx: at.cx, eol: doc.eol };
};
const textOf = (st) => M.joinDoc(st.lines, st.eol || "\n");

/* "i can't edit the existing text. i can only append." The test is an insert in the MIDDLE of an
 * existing line, and the clause asserts the WHOLE document — a clause on the caret alone would
 * pass for a program that moved a cursor and appended anyway. */
{
  const st = state("hello world\nsecond line\n", 0, 5);
  const got = M.insertText(st, " THERE");
  clause("insert-mid", "a character typed in the middle of an existing line appears there",
    { text: M.joinDoc(got.lines, "\n"), cx: got.cx, changed: got.changed },
    { text: "hello THERE world\nsecond line\n", cx: 11, changed: true });
}

/* AND THE SAME EDIT AT THE CARET THE CLICK LEFT, which is the gesture a reader makes: the insert
 * goes where the caret is and nowhere else. Asserted at THREE columns of one line, because an
 * off-by-one that put the character after the caret passes a single mid-line case. */
{
  const want = ["Xabcdef", "aXbcdef", "abcdefX"];
  const got = [0, 1, 6].map((at) => M.joinDoc(M.insertText(state("abcdef", 0, at), "X").lines, "\n"));
  clause("insert-at-caret", "an insert lands at the caret and not after it", got, want);
}

/* "it also loads at bottom of file instead of top." A LOADED DOCUMENT OPENS AT LINE 1, COLUMN 1,
 * SCROLL 0 — and the clause reads all three, because a caret at the top of a scrolled viewport is
 * the same picture as a caret at the bottom of an unscrolled one for the first screen of a short
 * file. `splitDoc` plus `clampCaret(_, 0, 0)` is exactly what `run` does at load. */
{
  const long = Array.from({ length: 400 }, (_, i) => `line ${i}`).join("\n");
  const st = state(long, 0, 0);
  const box = M.viewBox(520, 340);
  clause("opens-at-top", "a loaded file opens at line 1, column 1, with the viewport at the top",
    { ln: st.cy + 1, col: st.cx + 1, scroll: 0, lines: st.lines.length,
      firstVisible: Math.floor(0 / M.LINE_H) },
    { ln: 1, col: 1, scroll: 0, lines: 400, firstVisible: 0 });
  /* AND THE FILE IS LONGER THAN ITS VIEWPORT, which is what makes the clause above about a CHOICE
   * rather than about a document that happens to fit. */
  clause("opens-at-top", "and that document does not fit the window it opened in",
    M.scrollMax(st.lines.length, box.h) > 0, true);
}

/* "also, we should introduce scrolling." BOTH CLAMP EDGES, and they are two clauses because a
 * clamp written once at the top is a clamp missing at the bottom. */
{
  const box = M.viewBox(520, 340);
  const max = M.scrollMax(400, box.h);
  const clamp = (v) => Math.min(Math.max(0, v), max);
  clause("scroll-clamps", "the scroll clamps at the top and at the bottom",
    { atTop: clamp(-500), past: clamp(max + 500), max },
    { atTop: 0, past: max, max });
  /* A SHORT DOCUMENT HAS NO SCROLL AT ALL, which is the degenerate edge and the one a `max` of
   * `n * LINE_H` without the subtraction gets wrong. */
  clause("scroll-clamps", "and a document shorter than its viewport does not scroll",
    M.scrollMax(3, box.h), 0);
}

{
  const got = M.deleteBack(state("abcdef\ntail", 0, 3));
  clause("backspace-at-caret", "Backspace removes the character before the caret",
    { text: M.joinDoc(got.lines, "\n"), cy: got.cy, cx: got.cx },
    { text: "abdef\ntail", cy: 0, cx: 2 });
}
/* AT COLUMN 0 IT JOINS THE LINE ABOVE, and the caret lands AT THE JOIN — not at column 0 of the
 * merged line, which is where an implementation that forgot the length of the line above puts it. */
{
  const got = M.deleteBack(state("above\nbelow", 1, 0));
  clause("backspace-joins", "Backspace at column 0 joins onto the line above, at the join",
    { text: M.joinDoc(got.lines, "\n"), cy: got.cy, cx: got.cx },
    { text: "abovebelow", cy: 0, cx: 5 });
}
/* AND AT THE VERY START IT IS A NO-OP THAT SAYS SO. `changed: false` is what lets the program
 * count a swallowed key rather than repaint for nothing. */
{
  const got = M.deleteBack(state("abc", 0, 0));
  clause("backspace-noop", "Backspace at the start of the document changes nothing and says so",
    { text: M.joinDoc(got.lines, "\n"), changed: got.changed }, { text: "abc", changed: false });
}

{
  const mid = M.deleteForward(state("abcdef", 0, 2));
  const join = M.deleteForward(state("one\ntwo", 0, 3));
  const end = M.deleteForward(state("one", 0, 3));
  clause("delete-forward", "Delete removes the character after the caret, joins at a line end, "
    + "and is a no-op at the end of the document",
    { mid: M.joinDoc(mid.lines, "\n"), join: M.joinDoc(join.lines, "\n"),
      endText: M.joinDoc(end.lines, "\n"), endChanged: end.changed },
    { mid: "abdef", join: "onetwo", endText: "one", endChanged: false });
}

{
  const got = M.splitLine(state("hello world", 0, 5));
  clause("enter-splits", "Enter splits the line at the caret and lands at column 0 below",
    { text: M.joinDoc(got.lines, "\n"), cy: got.cy, cx: got.cx },
    { text: "hello\n world", cy: 1, cx: 0 });
}

/* `lineAtY` IS `yOfLine`'S INVERSE, AT EVERY LINE AND AT EVERY SCROLL — swept rather than sampled,
 * because a hit test that is right at scroll 0 and off by one at scroll 7 is the defect that is
 * invisible until a reader scrolls. */
{
  const box = M.viewBox(520, 340);
  const wrong = [];
  for (let scroll = 0; scroll <= 64; scroll += 1) {
    for (let i = 0; i < 40; i += 1) {
      if (M.lineAtY(M.yOfLine(i, scroll, box), scroll, box) !== i) wrong.push([scroll, i]);
    }
  }
  clause("line-inverse", "lineAtY inverts yOfLine at every line and every scroll offset",
    { checked: 65 * 40, wrong: wrong.length, first: wrong[0] || null },
    { checked: 2600, wrong: 0, first: null });
}

{
  const box = M.viewBox(520, 340);
  const scroll = 11;
  const top = M.yOfLine(5, scroll, box);
  const inside = [];
  for (let d = 0; d < M.LINE_H; d += 1) inside.push(M.lineAtY(top + d, scroll, box));
  clause("line-band", "every y inside a line's box answers that line",
    { distinct: [...new Set(inside)], h: inside.length }, { distinct: [5], h: M.LINE_H });
  clause("line-band", "and the pixel above it answers the line above",
    M.lineAtY(top - 1, scroll, box), 4);
}

/* `cxOfVisCol` IS `visColOf`'S INVERSE, INCLUDING ACROSS TABS. The tab is the case that matters:
 * `advanceWidth` prices no tab at all, so a model that counted one as a single cell would put the
 * caret in the wrong place for the whole rest of an indented line. */
{
  /* THE ASTRAL SAMPLES ARE WHAT CAUGHT A REAL DEFECT and they are here for that reason rather than
   * for completeness. `visColOf` returned `expand(...).length` — CODE UNITS — so every column after
   * an astral character was one cell too far right and this inverse did not hold; the samples that
   * were here when the clause was written had no surrogate pair in them, so it passed.
   * `visWidthOf`'s clause in section 6 is what found it, and these two rows are the regression
   * test. */
  const samples = ["plain text", "\tindented", "a\tb\tc", "\t\t", "", "x", "ends\t",
    "a\u{1f600}b", "\u{1f600}\t\u{1f600}"];
  const wrong = [];
  let checked = 0;
  for (const line of samples) {
    for (let cx = 0; cx <= M.chars(line).length; cx += 1) {
      checked += 1;
      if (M.cxOfVisCol(line, M.visColOf(line, cx)) !== cx) wrong.push([line, cx]);
    }
  }
  clause("col-inverse", "cxOfVisCol inverts visColOf at every column of every sample, tabs and "
    + "astral characters included",
    { checked, wrong: wrong.length, first: wrong[0] || null },
    { checked: 47, wrong: 0, first: null });
}

{
  clause("tab-expands", "a tab expands to the next stop and is drawn as what the caret counts",
    { indent: M.visColOf("\tx", 1), midline: M.visColOf("ab\tx", 3),
      drawn: M.expand("ab\tx"), width: M.TAB_W },
    { indent: 8, midline: 8, drawn: "ab      x", width: 8 });
}

/* `joinDoc(splitDoc(t))` IS `t` FOR EITHER TERMINATOR. A CRLF file normalised to LF on save is
 * every line of a reader's file changed by a program they asked to edit one character of — and the
 * byte count in the status strip would agree with itself. */
{
  const samples = [
    "", "one", "one\n", "one\ntwo", "one\ntwo\n", "\n", "\n\n",
    "one\r\ntwo\r\n", "one\r\ntwo", "\r\n",
  ];
  const wrong = samples.filter((t) => {
    const d = M.splitDoc(t);
    return M.joinDoc(d.lines, d.eol) !== t;
  });
  clause("round-trip", "a document splits and joins back to the bytes it came from, LF or CRLF",
    { checked: samples.length, wrong }, { checked: 10, wrong: [] });
}
{
  clause("trailing-line", "a file ending in a newline has an empty last line",
    M.splitDoc("a\nb\n").lines, ["a", "b", ""]);
}

/* THE ARITHMETIC `ensureVisible` IS, RESTATED HERE AS THE ONE THING THIS PROBE CANNOT IMPORT —
 * `ensureVisible` closes over the live caret and the live window, so it is inside `run`. What is
 * importable is every term it is built from, and the clause asserts the PROPERTY rather than the
 * function: a caret on any line, at any scroll, must end inside the viewport.
 *
 * SAID PLAINLY: this is the one clause here whose subject is a RULE and not a callee, so
 * `www/m29.html` drives the real one with real keys. Both are needed and neither replaces the
 * other. */
{
  const box = M.viewBox(520, 340);
  const n = 400;
  const max = M.scrollMax(n, box.h);
  const outside = [];
  for (let cy = 0; cy < n; cy += 1) {
    for (const from of [0, 40, max, Math.floor(max / 2)]) {
      const top = cy * M.LINE_H;
      let s = from;
      if (top < s) s = top;
      else if (top + M.LINE_H > s + box.h) s = top + M.LINE_H - box.h;
      s = Math.min(Math.max(0, s), max);
      if (top < s || top + M.LINE_H > s + box.h) outside.push([cy, from, s]);
    }
  }
  clause("caret-visible", "a caret on any line ends inside the viewport from any scroll",
    { checked: n * 4, outside: outside.length, first: outside[0] || null },
    { checked: 1600, outside: 0, first: null });
}

/* THE RESERVED GUTTERS ARE IN THE VIEWPORT'S OWN ARITHMETIC, which is what makes the bars free of
 * the feedback loop `BAR_W`'s block describes: the decision is not a decision. */
{
  const wCss = 520;
  const hCss = 340;
  const b = M.viewBox(wCss, hCss);
  clause("bars-reserved", "the viewport reserves a gutter for each bar, on both axes",
    { w: b.w, h: b.h,
      wantW: wCss - M.PAD * 2 - M.BAR_W, wantH: hCss - M.PAD - M.FOOT_H - M.BAR_W },
    { w: wCss - M.PAD * 2 - M.BAR_W, h: hCss - M.PAD - M.FOOT_H - M.BAR_W,
      wantW: wCss - M.PAD * 2 - M.BAR_W, wantH: hCss - M.PAD - M.FOOT_H - M.BAR_W });
  /* AND THE TWO BARS AND THE CORNER TILE THE GUTTERS EXACTLY, with no overlap: a bar that overlapped
   * its neighbour would be two hit targets for one pixel, and `barAt` returns the FIRST match. */
  const boxes = M.barBoxes(b);
  clause("bars-reserved", "and the two bars and the corner meet without overlapping",
    { vRight: boxes.v.x + boxes.v.w, hBottom: boxes.h.y + boxes.h.h,
      vMeetsH: boxes.v.y + boxes.v.h === boxes.h.y,
      hMeetsV: boxes.h.x + boxes.h.w === boxes.v.x,
      cornerAtBoth: boxes.corner.x === boxes.v.x && boxes.corner.y === boxes.h.y },
    { vRight: b.x + b.w + M.BAR_W, hBottom: b.y + b.h + M.BAR_W,
      vMeetsH: true, hMeetsV: true, cornerAtBoth: true });
}

/* A THUMB THAT FILLS ITS TRACK IS HOW THIS PROGRAM SAYS "THERE IS NOWHERE TO GO", which is the one
 * answer an ABSENT bar cannot be told from a program that forgot to draw one. */
{
  const full = M.barAxis(300, 100, 300, 0);
  clause("thumb-fills", "a document that fits has a thumb the length of its track and no travel",
    { thumb: full.thumb, at: full.at, travel: full.travel, max: full.max },
    { thumb: 300, at: 0, travel: 0, max: 0 });
  /* AND A ZERO-LENGTH TRACK ANSWERS ZEROS RATHER THAN DIVIDING. A window dragged to nothing is
   * exactly that case, and `barAxis` is called on every paint. */
  const none = M.barAxis(0, 4000, 300, 120);
  clause("thumb-fills", "and a track with no length answers zeros rather than dividing",
    { len: none.thumb, at: none.at, travel: none.travel }, { len: 0, at: 0, travel: 0 });
}

/* THE THUMB IS AT BOTH ENDS WHEN THE VIEW IS, EXACTLY — which is the clause the owner's report is,
 * and the one a reader checks by looking. Swept over four content lengths rather than sampled. */
{
  const wrong = [];
  let checked = 0;
  for (const content of [301, 1000, 4000, 100000]) {
    const a0 = M.barAxis(300, content, 300 - 0, 0);
    const view = 300;
    const max = Math.max(0, content - view);
    const top = M.barAxis(300, content, view, 0);
    const bottom = M.barAxis(300, content, view, max);
    checked += 2;
    if (top.at !== 0) wrong.push(["top", content, top.at]);
    if (bottom.at !== bottom.travel) wrong.push(["bottom", content, bottom.at, bottom.travel]);
    void a0;
  }
  clause("thumb-both-ends", "the thumb sits at the start of its track at the top and at the end "
    + "at the bottom, for every content length",
    { checked, wrong }, { checked: 8, wrong: [] });
}

/* THE THUMB IS FLOORED AND THE TRAVEL KNOWS IT. A 100,000-px document's thumb would be under a
 * pixel of a 300-px track, and a thumb a reader cannot see is a thumb they cannot grab — so the
 * length is floored at `THUMB_MIN` and `travel` is the track LESS THE FLOORED thumb, which is what
 * stops a drag reaching the end of the file before the end of the track. */
{
  const a = M.barAxis(300, 100000, 300, 0);
  clause("thumb-floored", "a huge document's thumb is floored and the travel is measured from the "
    + "floored length",
    { thumb: a.thumb, travel: a.travel, min: M.THUMB_MIN },
    { thumb: M.THUMB_MIN, travel: 300 - M.THUMB_MIN, min: M.THUMB_MIN });
}

/* `offsetFor` IS `barAxis`'S DECLARED PARTNER, AND THE PROPERTY IS THE ONE A READER FEELS: A GRAB
 * THAT MOVES NOTHING SCROLLS NOTHING. It holds by construction because the conversion is a DELTA —
 * see `offsetFor` — and the sweep is what says the construction was not undone. */
{
  const wrong = [];
  let checked = 0;
  for (const content of [301, 1000, 4000, 100000]) {
    for (const offset of [0, 7, 160, Math.max(0, content - 300)]) {
      const a = M.barAxis(300, content, 300, offset);
      checked += 1;
      if (M.offsetFor(a, 0) !== 0) wrong.push([content, offset, M.offsetFor(a, 0)]);
    }
  }
  clause("grab-moves-nothing", "a thumb grabbed and not moved scrolls by exactly nothing",
    { checked, wrong }, { checked: 16, wrong: [] });
  /* AND A FULL-TRACK THUMB CONVERTS EVERY DELTA TO NOTHING, rather than dividing by a zero travel. */
  const full = M.barAxis(300, 100, 300, 0);
  clause("grab-moves-nothing", "and a thumb with no travel converts every delta to nothing",
    [M.offsetFor(full, 0), M.offsetFor(full, 50), M.offsetFor(full, -50)], [0, 0, 0]);
  /* AND A DRAG ACROSS THE WHOLE TRAVEL REACHES EXACTLY THE WHOLE SCROLL RANGE, which is the other
   * end of the same conversion: a factor that was off would make the bottom of the track mean
   * somewhere short of the bottom of the file. */
  const a = M.barAxis(300, 4000, 300, 0);
  clause("drag-spans-the-file", "a drag across the whole travel is the whole scroll range",
    { got: M.offsetFor(a, a.travel), max: a.max }, { got: a.max, max: 3700 });
}

/* `barAt` IS `barBoxes`' DECLARED INVERSE, AND THE CORNER BELONGS TO NEITHER BAR. Swept over the
 * whole gutter on a 1-px lattice rather than sampled, because an off-by-one at a bar's edge is the
 * press that scrolls the wrong axis. */
{
  const b = M.viewBox(520, 340);
  const axes = { v: M.barAxis(b.h, 4000, b.h, 0), h: M.barAxis(b.w, 2000, b.w, 0) };
  const boxes = M.barBoxes(b);
  const wrong = [];
  let checked = 0;
  let onV = 0;
  let onH = 0;
  let onCorner = 0;
  for (let y = b.y - 2; y < boxes.corner.y + boxes.corner.h + 2; y += 1) {
    for (let x = b.x - 2; x < boxes.corner.x + boxes.corner.w + 2; x += 1) {
      checked += 1;
      const hit = M.barAt({ x, y }, b, axes);
      const inV = x >= boxes.v.x && x < boxes.v.x + boxes.v.w
        && y >= boxes.v.y && y < boxes.v.y + boxes.v.h;
      const inH = x >= boxes.h.x && x < boxes.h.x + boxes.h.w
        && y >= boxes.h.y && y < boxes.h.y + boxes.h.h;
      const inCorner = x >= boxes.corner.x && y >= boxes.corner.y
        && x < boxes.corner.x + boxes.corner.w && y < boxes.corner.y + boxes.corner.h;
      if (inCorner) { onCorner += 1; if (hit !== null) wrong.push(["corner", x, y, hit]); continue; }
      if (inV) { onV += 1; if (!hit || hit.axis !== "v") wrong.push(["v", x, y, hit]); continue; }
      if (inH) { onH += 1; if (!hit || hit.axis !== "h") wrong.push(["h", x, y, hit]); continue; }
      if (hit !== null) wrong.push(["outside", x, y, hit]);
    }
  }
  clause("bar-hit-test", "barAt answers the bar a point is in, and NULL for the corner, over the "
    + "whole gutter on a 1-px lattice",
    { checked, wrong: wrong.length, first: wrong[0] || null, onV, onH, onCorner },
    { checked, wrong: 0, first: null, onV, onH, onCorner });
  /* AND THE THUMB IS TOLD FROM THE TRACK BY THE AXES THE PAINT DREW, not by a second arithmetic:
   * `barAt` reads `at`/`thumb` off what it was handed, so a press lands on the pixels a reader is
   * looking at. Asserted at the thumb's own two edges and at the pixel past each. */
  /* AT A NON-ZERO OFFSET, DELIBERATELY. At offset 0 the thumb is at the track's start, so there IS
   * no track pixel before it and the clause read `before: undefined` — the probe asserting
   * something about a pixel outside the bar rather than about the thumb's edge. Half way down the
   * travel there is track on both sides, which is the state the clause is about. */
  const zero = M.barAxis(b.h, 4000, b.h, 0);
  const mid = M.barAxis(b.h, 4000, b.h, Math.round(zero.max / 2));
  const midAxes = { v: mid, h: axes.h };
  const atY = (d) => M.barAt({ x: boxes.v.x + 1, y: boxes.v.y + d }, b, midAxes);
  clause("bar-hit-test", "and the thumb's own edges are where the paint put them",
    { aboveZero: mid.at > 0,
      before: (atY(mid.at - 1) || {}).part, first: (atY(mid.at) || {}).part,
      last: (atY(mid.at + mid.thumb - 1) || {}).part,
      after: (atY(mid.at + mid.thumb) || {}).part },
    { aboveZero: true, before: "track", first: "thumb", last: "thumb", after: "track" });
}

/* THE HORIZONTAL AXIS'S CONTENT LENGTH IS THE WIDEST LINE, AND `visWidthOf` IS `visColOf`'S OWN
 * ANSWER WITHOUT THE ALLOCATION. The pair is asserted rather than assumed, because the fast path is
 * the one that runs over every line on every edit. */
{
  const samples = ["plain text", "\tindented", "a\tb\tc", "\t\t", "", "x", "ends\t",
    "surrogate \u{1f600} pair"];
  const disagree = samples.filter((line) =>
    M.visWidthOf(line) !== M.visColOf(line, M.chars(line).length));
  clause("widest-line", "visWidthOf is visColOf's answer at the end of the line, tabs and "
    + "surrogate pairs included",
    { checked: samples.length, disagree }, { checked: 8, disagree: [] });
  clause("widest-line", "and the document's width is its widest line",
    { widest: M.widestVisCol(["ab", "abcdef", "abc", ""]),
      withTab: M.widestVisCol(["ab", "\tx"]) },
    { widest: 6, withTab: 9 });
  /* AND IT IS RECOMPUTED RATHER THAN PATCHED, which is the clause a `max` maintained incrementally
   * would fail: deleting the longest line must SHRINK the width. */
  clause("widest-line", "and deleting the longest line shrinks it",
    M.widestVisCol(["ab", "abc"]), 3);
}

/* ---- THE CLOSE DIALOG'S ANSWER ROW -----------------------------------------------------------
 *
 * THE DIALOG IS A SURFACE NOW, so its three buttons are a drawn box and a hit test, and the pair is
 * exactly what `barBoxes`/`barAt` already owe a clause each: two readings of one rectangle are how a
 * press comes to land somewhere the paint is not. These run under plain node because the geometry is
 * PURE — no window, no surface, no event.
 */
{
  const boxes = M.askButtonBoxes(M.ASK_W, M.ASK_H);
  /* THE ROW IS RIGHT-ALIGNED, IN ORDER, AND INSIDE THE PADDING. Three facts and one clause, because
   * a row that was ordered but overflowing, or inset but reversed, is the same wrong picture. */
  clause("ask-row", "the three answer boxes are in order, right-aligned inside the padding",
    { count: boxes.length,
      ordered: boxes.every((b, i) => i === 0 || b.x > boxes[i - 1].x),
      rightEdge: boxes[boxes.length - 1].x + boxes[boxes.length - 1].w,
      leftInside: boxes[0].x >= M.ASK_PAD,
      gaps: boxes.slice(1).map((b, i) => b.x - (boxes[i].x + boxes[i].w)) },
    { count: 3, ordered: true, rightEdge: M.ASK_W - M.ASK_PAD, leftInside: true,
      gaps: [M.ASK_BTN_GAP, M.ASK_BTN_GAP] });
  /* AND EACH BOX IS WIDE ENOUGH FOR ITS OWN LABEL, which is the clause a shared width would fail —
   * and the one that catches a label edited without its box. */
  clause("ask-row", "every box holds its own label plus both insets",
    boxes.map((b, i) => b.w >= M.monoRunW(M.ASK_ANSWERS[i].label) + M.ASK_BTN_PAD * 2),
    [true, true, true]);
  /* THE HIT TEST IS THE BOXES' DECLARED INVERSE, asserted at the CENTRE of each box and at the two
   * pixels either side of the whole row. The edges matter more than the centres: an off-by-one on
   * the right edge of `Cancel` is a press in the window's corner that answers nothing, and an
   * off-by-one on the left of `Yes` is the gap between two buttons answering one of them. */
  clause("ask-hit", "a point in each box answers that box, and the row's own edges are exclusive",
    { centres: boxes.map((b) => M.buttonAt(boxes, b.x + b.w / 2, b.y + b.h / 2)),
      leftOfRow: M.buttonAt(boxes, boxes[0].x - 1, boxes[0].y + 1),
      rightEdge: M.buttonAt(boxes, M.ASK_W - M.ASK_PAD, boxes[0].y + 1),
      lastInside: M.buttonAt(boxes, M.ASK_W - M.ASK_PAD - 1, boxes[0].y + 1),
      aboveRow: M.buttonAt(boxes, boxes[0].x + 1, boxes[0].y - 1),
      belowRow: M.buttonAt(boxes, boxes[0].x + 1, boxes[0].y + boxes[0].h) },
    { centres: [0, 1, 2], leftOfRow: -1, rightEdge: -1, lastInside: 2, aboveRow: -1,
      belowRow: -1 });
  /* THE GAP BETWEEN TWO BUTTONS ANSWERS NEITHER. A row drawn with no gap and hit-tested with one
   * reads as a dead pixel between two live controls; this is the clause that says there is a gap
   * and that it is inert. */
  clause("ask-hit", "the gap between two buttons answers neither",
    M.buttonAt(boxes, boxes[0].x + boxes[0].w + 1, boxes[0].y + 1), -1);
}

/* ---- THE SAVE AS DIALOG'S ROWS -----------------------------------------------------------------
 *
 * THE SUBJECT IS THE ANCHOR MORE THAN THE PICTURE. `win_menu` takes a POINT in the window's own unit
 * (constraint 248), so a type menu that opens anywhere but under the field it changes is a popup
 * about nothing — and nothing throws when it is wrong: the kernel happily opens a correct popup at a
 * point nobody is looking at. `saveAsBoxes` is the one definition the paint, the hit test and the
 * anchor all read, and these clauses are what make that a check rather than a comment.
 *
 * TWO CLIENT BOXES AND NOT ONE, since a surfaced dialog is resized by `WEV_CLIENT` and the rows have
 * to still be rows at the other size. The narrow one is deliberately below the button row's own
 * width, which is the world `saveAsLive` declines to draw.
 */
{
  const W = 420;
  const H = 210;
  const box = M.saveAsBoxes(W, H);
  const btns = M.saveAsButtonBoxes(W, H);
  /* THE THREE FIELDS SHARE ONE LEFT EDGE AND ONE WIDTH, and they step by exactly `SA_ROW_H`. A row
   * stack whose rows drift is a dialog whose labels stop lining up with their values, which no
   * single-row assertion would catch. */
  clause("sa-rows", "the three rows share a left edge and a width and step by one row height",
    { lefts: [box.folder.x, box.type.x, box.name.x],
      widths: [box.folder.w, box.type.w, box.name.w],
      steps: [box.type.y - box.folder.y, box.name.y - box.type.y],
      insideLabel: box.folder.x >= box.labelX + M.SA_LABEL_W,
      rightInset: box.name.x + box.name.w },
    { lefts: [box.folder.x, box.folder.x, box.folder.x],
      widths: [box.folder.w, box.folder.w, box.folder.w],
      steps: [M.SA_ROW_H, M.SA_ROW_H],
      insideLabel: true, rightInset: W - M.ASK_PAD });
  /* THE LABEL COLUMN IS WIDE ENOUGH FOR EVERY LABEL, which is the clause that catches a label edited
   * without its column — the value would be drawn over the end of the longest one. */
  clause("sa-rows", "the label column clears the widest label",
    M.SA_LABEL_W >= Math.max(...["folder", "type", "name"].map((s) => M.monoRunW(s))), true);
  /* THE ANCHOR'S UNIT, WHICH IS THE DEFECT RATHER THAN ITS POSITION. `win_menu` takes SURFACE px
   * and `saveAsBoxes` answers in CSS px, so an unconverted corner is wrong BY THE RATIO — right at
   * dpr 1, about 45 px off at this project's own dpr 2, and nothing raises either way: the kernel
   * opens a correct popup over the title instead of under the field.
   *
   * SCORED AT THREE SCALES, AND dpr 1 IS WHY. At scale 1 the converted and unconverted answers are
   * IDENTICAL, so a clause taken only there agrees with both worlds — which is exactly how the
   * defect shipped past a clause that read `saveAsBoxes` alone. The pair of scales is the reading.
   *
   * A FIRST VERSION OF THIS CLAUSE COMPARED AN EXPRESSION WITH ITSELF — `{x: box.type.x}` on both
   * sides — which cannot fail for any `saveAsBoxes` and still inverts under `--prove-failure`.
   * That is `CLAUDE.md`'s "an assertion over a constant still inverts and still fires". */
  clause("sa-anchor", "the type menu's point is in SURFACE px and scales with the ratio",
    { one: M.saveAsMenuAt(W, H, 1),
      two: M.saveAsMenuAt(W, H, 2),
      half: M.saveAsMenuAt(W, H, 1.5) },
    { one: { x: box.type.x, y: box.type.y + box.type.h },
      two: { x: box.type.x * 2, y: (box.type.y + box.type.h) * 2 },
      half: { x: Math.round(box.type.x * 1.5),
        y: Math.round((box.type.y + box.type.h) * 1.5) } });
  /* AND IT IS THE TYPE ROW'S CORNER AND NOT THE NAME ROW'S. The two are one `SA_ROW_H` apart, so an
   * anchor taken from the wrong row opens the type list under the name being typed — a plausible
   * picture, and the exact defect a derived anchor exists to prevent. Asserted at dpr 2, where both
   * this and the unit can be wrong, so one clause cannot pass by sitting at the scale-free end. */
  clause("sa-anchor", "the anchor is the type row's corner and not the name row's",
    { onTheTypeRow: M.saveAsMenuAt(W, H, 2).y === (box.type.y + box.type.h) * 2,
      onTheNameRow: M.saveAsMenuAt(W, H, 2).y === (box.name.y + box.name.h) * 2,
      rowsDiffer: box.type.y !== box.name.y,
      insideClient: M.saveAsMenuAt(W, H, 2).y <= (H - M.ASK_FOOT_H) * 2 },
    { onTheTypeRow: true, onTheNameRow: false, rowsDiffer: true, insideClient: true });
  /* THE FIELD HIT TEST IS HALF-OPEN AND DOES NOT OVERLAP THE BUTTONS. `SA_HIT_TYPE` sits below
   * `buttonAt`'s own -1 so a press can be told apart from a press on nothing; a point in the type
   * field must not be a button and a point on a button must not be the field. */
  clause("sa-hit", "a point in the type field is the field, and its edges are half-open",
    { centre: M.inBox(box.type, box.type.x + box.type.w / 2, box.type.y + box.type.h / 2),
      leftEdge: M.inBox(box.type, box.type.x, box.type.y),
      rightEdge: M.inBox(box.type, box.type.x + box.type.w, box.type.y),
      bottomEdge: M.inBox(box.type, box.type.x, box.type.y + box.type.h),
      onNameRow: M.inBox(box.type, box.name.x + 1, box.name.y + 1),
      onAButton: M.inBox(box.type, btns[0].x + 1, btns[0].y + 1) },
    { centre: true, leftEdge: true, rightEdge: false, bottomEdge: false,
      onNameRow: false, onAButton: false });
  /* THE TWO ANSWERS SIT IN THE SAME FOOTER THE CLOSE DIALOG'S THREE DO, which is what makes the two
   * windows one design: the row is `buttonRowBoxes` over a different list and not a second layout. */
  clause("sa-rows", "the two answers are the close dialog's own row over two labels",
    { count: btns.length,
      rightEdge: btns[1].x + btns[1].w,
      gap: btns[1].x - (btns[0].x + btns[0].w),
      height: btns[0].h,
      holdsLabels: btns.every((b, i) =>
        b.w >= M.monoRunW(M.SA_ANSWERS[i].label) + M.ASK_BTN_PAD * 2),
      sameY: btns[0].y === M.askButtonBoxes(W, H)[0].y },
    { count: 2, rightEdge: W - M.ASK_PAD, gap: M.ASK_BTN_GAP, height: M.ASK_BTN_H,
      holdsLabels: true, sameY: true });
  /* NEITHER ANSWER CARRIES AN ACCELERATOR, and that is asserted rather than left to the comment: an
   * underline here would advertise a letter that types itself into the filename. */
  clause("sa-rows", "no Save As answer advertises a letter key",
    M.SA_ANSWERS.map((a) => a.accel), [-1, -1]);
  /* A DIALOG DRAGGED NARROWER THAN ITS ROW still answers for its boxes and is not DRAWN with them,
   * which is `askLive`'s division. The width is chosen from the row's own measured cost so the
   * clause cannot be satisfied by a size that happens to fit. */
  {
    const rowW = btns[1].x + btns[1].w - btns[0].x + M.ASK_PAD * 2;
    const narrow = M.saveAsButtonBoxes(Math.floor(rowW) - 1, H);
    clause("sa-rows", "a client narrower than the row leaves the first box outside the padding",
      { answered: narrow.length, outside: narrow[0].x < M.ASK_PAD },
      { answered: 2, outside: true });
  }
}

/* ---- WHAT THE DESTINATION LINE DOES WHEN IT DOES NOT FIT --------------------------------------
 *
 * `DLT_ELLIPSIS` IS A NO-OP IN THE RENDERER, measured: `src/wm/surface.mjs`'s `DL_TEXT` branch
 * reads `a5` nowhere and draws `fillText(got.text, ...)` — the whole string — so a run handed a
 * `maxWidth` overflows its box silently. `fitMono` is the program doing the cut itself, and these
 * clauses are what make that claim a check rather than a comment.
 */
{
  const cell = M.TEXT_PX * M.MONO_ADVANCE_PER_PX;
  const inner = M.ASK_W - M.ASK_PAD * 2;
  const room = Math.floor(inner / cell);
  const longPath = `/home/nchafy/${"d".repeat(80)}/notes.txt`;
  const cut = M.fitMono(longPath, inner);
  clause("ask-fit", "a path too long for the dialog is cut to the width, marked, and keeps its leaf",
    { fits: M.chars(cut).length <= room,
      marked: cut.startsWith("…"),
      keepsLeaf: cut.endsWith("/notes.txt"),
      untouched: M.fitMono("/home/nchafy/notes.txt", inner) },
    { fits: true, marked: true, keepsLeaf: true, untouched: "/home/nchafy/notes.txt" });
  /* THE DEGENERATE WIDTHS, because a dialog dragged to nothing must not throw and must not return a
   * run wider than the room it was given. One cell of room is the ellipsis alone. */
  clause("ask-fit", "a width of one cell is the mark alone, and a width of none is empty",
    { one: M.fitMono("abcdef", cell), none: M.fitMono("abcdef", 0),
      negative: M.fitMono("abcdef", -10) },
    { one: "…", none: "", negative: "" });
  /* AND THE WIDTH IT REPORTS IS THE WIDTH IT DREW. `monoRunW` is what the boxes are sized from, so a
   * cut run whose own width still exceeded the box would be the overflow moved one function along. */
  clause("ask-fit", "the cut run's own measured width is inside the box",
    M.monoRunW(cut) <= inner, true);
}

/**
 * FIVE MUTATIONS, EACH NAMING THE CLAUSES IT MUST MOVE.
 *
 * A control is run as a SEPARATE scoring pass over the same inputs: the mutation is applied to a
 * local copy of the rule, the clause's own expectation is re-scored against it, and the control
 * passes only when the clauses that turned are exactly the ones declared. A control satisfied by
 * any failure verifies nothing, which is why `moves` is a set and not a count.
 */
const CONTROLS = [
  /**
   * THE BUTTON WIDTH, ROUNDED INSTEAD OF CEILED — AND THIS IS A DEFECT THAT WAS REALLY THERE.
   *
   * `askButtonBoxes` sized each box with `Math.round(monoRunW(label) + ASK_BTN_PAD * 2)`, and
   * `monoRunW` is an UPPER BOUND, so rounding spent the slack that keeps the label inside its box:
   * `No` measures 34.472 px and rounded to 34. `ask-row` caught it on the first run of these
   * clauses and went green only after the fix — this control is that run, made RE-RUNNABLE, because
   * a control nobody can re-run is a control nobody re-runs.
   *
   * IT MOVES ONE CLAUSE AND NOT TWO. The boxes stay ordered, gapped and right-aligned under the
   * mutation — a pixel off a width does not disturb the row's shape — so `ask-hit` keeps passing
   * and only the label-fits clause turns. That is the useful reading: this control scores the
   * width and nothing else.
   */
  {
    name: "button-width-rounded",
    why: "a button box is `round`ed rather than `ceil`ed off its label's upper-bound width, so the "
      + "label is a glyph-fraction wider than the box drawn for it",
    moves: ["ask-row"],
    run: (label) => Math.round(M.monoRunW(label) + M.ASK_BTN_PAD * 2),
    score: () => {
      const turned = new Set();
      const bent = byName("button-width-rounded").run;
      const fits = M.ASK_ANSWERS.map((a) =>
        bent(a.label) >= M.monoRunW(a.label) + M.ASK_BTN_PAD * 2);
      if (fits.some((f) => !f)) turned.add("ask-row");
      return turned;
    },
  },
  /**
   * THE HIT TEST READING THE EDGES INCLUSIVELY — the off-by-one that is invisible on screen.
   *
   * `buttonAt` is `askButtonBoxes`' declared inverse, and an inverse that admits `x === r.x + r.w`
   * claims a column of pixels the paint did not fill. The visible cost is a press in the gap between
   * two buttons answering the left one, and a press one pixel past `Cancel` answering `Cancel` —
   * which on this dialog destroys a document from a gesture that missed.
   */
  {
    name: "hit-edges-inclusive",
    why: "the hit test admits a point on a box's far edge, so the gap between two buttons answers "
      + "the one to its left and the pixel past the row answers the last button",
    moves: ["ask-hit"],
    run: (boxes, x, y) => {
      for (let i = 0; i < boxes.length; i += 1) {
        const r = boxes[i];
        if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return i;
      }
      return -1;
    },
    score: () => {
      const turned = new Set();
      const bent = byName("hit-edges-inclusive").run;
      const boxes = M.askButtonBoxes(M.ASK_W, M.ASK_H);
      const y = boxes[0].y + 1;
      const last = boxes.length - 1;
      if (bent(boxes, M.ASK_W - M.ASK_PAD, y) !== -1
        || bent(boxes, boxes[0].x + boxes[0].w + 1, y) !== -1
        || bent(boxes, boxes[last].x + boxes[last].w, y) !== last) turned.add("ask-hit");
      return turned;
    },
  },
  /**
   * THE DESTINATION TRUSTING `DLT_ELLIPSIS` — the renderer's unimplemented flag, as a world.
   *
   * This is the defect the real `src/wm/surface.mjs` would hand any caller that believed its own
   * `maxWidth`: the run is returned WHOLE and overflows its box. `fitMono` exists because of it, so
   * the control is "do what the flag promises" — return the string untouched — and the clause that
   * must turn is the one asserting a long path is cut and marked.
   */
  {
    name: "ellipsis-trusted",
    why: "the destination is handed to the renderer with a maxWidth instead of being cut, which is "
      + "what `DLT_ELLIPSIS` promises and `src/wm/surface.mjs` does not implement",
    moves: ["ask-fit"],
    run: (s) => s,
    score: () => {
      const turned = new Set();
      const bent = byName("ellipsis-trusted").run;
      const inner = M.ASK_W - M.ASK_PAD * 2;
      const room = Math.floor(inner / (M.TEXT_PX * M.MONO_ADVANCE_PER_PX));
      const longPath = `/home/nchafy/${"d".repeat(80)}/notes.txt`;
      const cut = bent(longPath, inner);
      if (M.chars(cut).length > room || !cut.startsWith("…")) turned.add("ask-fit");
      return turned;
    },
  },
  /**
   * THE TYPE MENU ANCHORED ON THE NAME ROW — the defect a surfaced dialog makes available, as a
   * world.
   *
   * THIS IS THE SHARP ONE. Nothing raises: `win_menu` opens a correct popup, with the right rows and
   * the right icons, at a point one row below the control it changes — so the type list appears over
   * the name a reader is in the middle of typing. A screenshot of it looks like a working menu, and
   * every clause about the menu's CONTENT passes. What catches it is that the anchor is DERIVED from
   * `saveAsBoxes`, and that the two rows are one `SA_ROW_H` apart.
   *
   * IT MOVES `sa-anchor` AND NOT `sa-rows`, which is the division: the rows are still a correct
   * stack, and only the point taken out of them is wrong.
   */
  {
    name: "anchor-on-the-name-row",
    why: "the type menu's point is taken from the name field instead of the type field, so the "
      + "popup opens over the name being typed rather than under the control it changes",
    run: (box) => ({ x: box.name.x, y: box.name.y + box.name.h }),
    moves: ["sa-anchor"],
    score: () => {
      const turned = new Set();
      const bent = byName("anchor-on-the-name-row").run;
      const box = M.saveAsBoxes(420, 210);
      const at = bent(box);
      /* BOTH CLAUSES OF THE TAG ARE RE-SCORED, not just the one the mutation is aimed at: the second
       * asserts the anchor is not the name row's corner, and under this world it IS. */
      if (at.x !== box.type.x || at.y !== box.type.y + box.type.h) turned.add("sa-anchor");
      if (at.y === box.name.y + box.name.h) turned.add("sa-anchor");
      return turned;
    },
  },
  /**
   * THE ROW STACK DRAWN FROM A SHARED CONSTANT INSTEAD OF STEPPING — the stack that drifts.
   *
   * `SA_FIELD_H` is a field's height and `SA_ROW_H` is the pitch between two of them; they differ by
   * the air under a field, so stepping by the wrong one puts the rows 6 px closer together than the
   * labels beside them. The picture is a dialog whose values sit slightly above their labels, which
   * reads as a font problem rather than a layout one.
   */
  /**
   * THE TYPE MENU'S POINT LEFT IN CSS px — the unit error, as a world, and the sharpest of the three.
   *
   * THIS IS THE CONTROL THE FIRST VERSION OF THIS PROBE DID NOT HAVE, and the defect shipped into
   * the working tree because of it: the anchor clause read `saveAsBoxes`, which is CSS px and
   * CORRECT in both worlds, so the clause and its control agreed about a dialog whose popup landed
   * 45 px above the field it changes. A critic found it, not a run.
   *
   * IT MOVES NOTHING AT dpr 1, WHICH IS THE POINT. `Math.round(v * 1)` is `v`, so the converted and
   * unconverted answers are identical there — the control has to be scored at a ratio, and a clause
   * taken only at the project's screenshot scale would be satisfied by either world.
   */
  {
    name: "menu-anchored-in-css-px",
    why: "the type menu's point is passed in CSS px where `win_menu` takes SURFACE px, so the popup "
      + "opens at half the offset on a dpr 2 display — over the title instead of under the field",
    run: (clientW, clientH) => {
      const box = M.saveAsBoxes(clientW, clientH);
      return { x: box.type.x, y: box.type.y + box.type.h };
    },
    moves: ["sa-anchor"],
    score: () => {
      const turned = new Set();
      const bent = byName("menu-anchored-in-css-px").run;
      const want = M.saveAsMenuAt(420, 210, 2);
      const got = bent(420, 210);
      if (got.x !== want.x || got.y !== want.y) turned.add("sa-anchor");
      /* AND THE CONTROL ON THE CONTROL: at scale 1 it must agree, or this world is not the unit
       * error at all but some other difference that happens to show up at 2. */
      const flat = M.saveAsMenuAt(420, 210, 1);
      if (got.x !== flat.x || got.y !== flat.y) {
        throw new Error("menu-anchored-in-css-px differs from the correct answer at dpr 1, so it "
          + "is not the unit error it declares");
      }
      return turned;
    },
  },
  {
    name: "rows-stepped-by-the-field",
    why: "the row stack steps by a field's HEIGHT rather than by the row pitch, so the fields "
      + "close up and stop lining up with the labels drawn beside them",
    run: (i, top, left, w) => ({ x: left, y: top + M.SA_FIELD_H * i, w, h: M.SA_FIELD_H }),
    moves: ["sa-rows"],
    score: () => {
      const turned = new Set();
      const bent = byName("rows-stepped-by-the-field").run;
      const box = M.saveAsBoxes(420, 210);
      const rows = [0, 1, 2].map((i) => bent(i, box.folder.y, box.folder.x, box.folder.w));
      if (rows[1].y - rows[0].y !== M.SA_ROW_H) turned.add("sa-rows");
      return turned;
    },
  },
  /**
   * THE FIELD TEST ADMITTING ITS OWN BOTTOM EDGE — `hit-edges-inclusive`, one dialog over.
   *
   * A field whose bottom edge answers is a field that overlaps the row under it, so a press aimed at
   * the name lands on the type and opens a popup. It is a separate control from the button row's
   * because it is a separate function: `inBox` and `buttonAt` are two tests, and a fix to one does
   * not reach the other.
   */
  {
    name: "field-edges-inclusive",
    why: "the field test admits a point on the box's far edge, so the type field answers for the "
      + "first pixel of the row below it",
    run: (r, x, y) => !!r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h,
    moves: ["sa-hit"],
    score: () => {
      const turned = new Set();
      const bent = byName("field-edges-inclusive").run;
      const box = M.saveAsBoxes(420, 210);
      if (bent(box.type, box.type.x + box.type.w, box.type.y)
        || bent(box.type, box.type.x, box.type.y + box.type.h)) turned.add("sa-hit");
      return turned;
    },
  },
  {
    name: "append-only",
    why: "insertText appends to the line instead of splicing at the caret — the defect the owner "
      + "reported, as a world",
    moves: ["insert-mid", "insert-at-caret"],
    run: (st, s) => ({ lines: st.lines.map((l, i) => (i === st.cy ? l + s : l)),
      cy: st.cy, cx: st.cx + M.chars(s).length, changed: true }),
    score: () => {
      const turned = new Set();
      const bent = byName("append-only").run;
      if (M.joinDoc(bent(state("hello world\nsecond line\n", 0, 5), " THERE").lines, "\n")
        !== "hello THERE world\nsecond line\n") turned.add("insert-mid");
      const got = [0, 1, 6].map((at) =>
        M.joinDoc(bent(state("abcdef", 0, at), "X").lines, "\n"));
      if (JSON.stringify(got) !== JSON.stringify(["Xabcdef", "aXbcdef", "abcdefX"])) {
        turned.add("insert-at-caret");
      }
      return turned;
    },
  },
  {
    name: "opens-at-bottom",
    why: "the document opens with the caret on the LAST line — the second thing the owner reported",
    moves: ["opens-at-top"],
    score: () => {
      const long = Array.from({ length: 400 }, (_, i) => `line ${i}`).join("\n");
      const doc = M.splitDoc(long);
      const at = M.clampCaret(doc.lines, doc.lines.length - 1, 0);
      return at.cy === 0 ? new Set() : new Set(["opens-at-top"]);
    },
  },
  {
    name: "unclamped-scroll",
    why: "the scroll is not bounded above, so a wheel runs the document off the bottom of the "
      + "window and the caret is never seen again",
    moves: ["scroll-clamps"],
    score: () => {
      const box = M.viewBox(520, 340);
      const max = M.scrollMax(400, box.h);
      const bent = (v) => Math.max(0, v);
      return bent(max + 500) === max ? new Set() : new Set(["scroll-clamps"]);
    },
  },
  {
    name: "backspace-at-end",
    why: "Backspace deletes the last character of the document rather than the one before the "
      + "caret — the transcript's own erase, as a world",
    moves: ["backspace-at-caret", "backspace-joins", "backspace-noop"],
    score: () => {
      const turned = new Set();
      const bent = (st) => {
        const last = st.lines.length - 1;
        const cs = M.chars(st.lines[last]);
        if (cs.length === 0) return { ...st, changed: false };
        const lines = st.lines.slice();
        lines[last] = cs.slice(0, -1).join("");
        return { lines, cy: st.cy, cx: st.cx, changed: true };
      };
      const a = bent(state("abcdef\ntail", 0, 3));
      if (M.joinDoc(a.lines, "\n") !== "abdef\ntail" || a.cx !== 2) {
        turned.add("backspace-at-caret");
      }
      const b = bent(state("above\nbelow", 1, 0));
      if (M.joinDoc(b.lines, "\n") !== "abovebelow") turned.add("backspace-joins");
      const c = bent(state("abc", 0, 0));
      if (c.changed !== false || M.joinDoc(c.lines, "\n") !== "abc") {
        turned.add("backspace-noop");
      }
      return turned;
    },
  },
  {
    name: "thumb-ignores-offset",
    why: "the thumb is drawn at its track's start whatever the offset is — the owner's fourth "
      + "report as a world: two bars that are there and say nothing about where in the file you "
      + "are. The PROGRAM's half of it is `editor --thumb-at-top`",
    moves: ["thumb-both-ends"],
    score: () => {
      const turned = new Set();
      /* THE MUTATION IS `at: 0` AND NOTHING ELSE, so the thumb's LENGTH, its floor and both travel
       * conversions are untouched — which is what makes the clause set one clause rather than six. */
      const bent = (track, content, view) => ({ ...M.barAxis(track, content, view, 0), at: 0 });
      for (const content of [301, 1000, 4000, 100000]) {
        const view = 300;
        const max = Math.max(0, content - view);
        const bottom = bent(300, content, view);
        if (bottom.at !== bottom.travel) turned.add("thumb-both-ends");
        void max;
      }
      return turned;
    },
  },
  {
    name: "thumb-unfloored-travel",
    why: "the travel is computed from the UNFLOORED thumb — `len - len * view / content` — so a "
      + "drag down a huge document's track reaches the end of the file before the end of the "
      + "track, and the last screenful is unreachable by the bar.\n"
      + "IT MOVES ONE CLAUSE AND THE DECLARATION WAS CORRECTED ON THE MEASUREMENT. It was declared "
      + "as two, with `drag-spans-the-file` — and that clause uses a 4,000-px document in a 300-px "
      + "viewport, where the thumb is 23 px and `THUMB_MIN` is 18, so the floor does not bite and "
      + "the mutation is arithmetically nothing. Which is the useful reading rather than a "
      + "disappointment: the defect this world restores is reachable ONLY past the content length "
      + "where the floor applies, so a clause set that claimed otherwise would have been claiming "
      + "coverage it does not have.",
    moves: ["thumb-floored"],
    score: () => {
      const turned = new Set();
      const bent = (track, content, view, offset) => {
        const a = M.barAxis(track, content, view, offset);
        const share = content > 0 ? Math.min(1, view / content) : 1;
        return { ...a, travel: Math.max(0, track - Math.round(track * share)) };
      };
      const huge = bent(300, 100000, 300, 0);
      if (huge.travel !== 300 - M.THUMB_MIN) turned.add("thumb-floored");
      const a = bent(300, 4000, 300, 0);
      if (M.offsetFor(a, M.barAxis(300, 4000, 300, 0).travel) !== a.max) {
        turned.add("drag-spans-the-file");
      }
      return turned;
    },
  },
  {
    name: "tab-is-one-cell",
    why: "a tab counts as one column, so the caret sits eight cells left of the glyphs for the "
      + "whole rest of an indented line",
    moves: ["col-inverse", "tab-expands"],
    score: () => {
      const turned = new Set();
      const visCol = (line, cx) => Math.max(0, Math.min(cx, M.chars(line).length));
      const samples = ["plain text", "\tindented", "a\tb\tc", "\t\t", "", "x", "ends\t"];
      for (const line of samples) {
        for (let cx = 0; cx <= M.chars(line).length; cx += 1) {
          if (M.cxOfVisCol(line, visCol(line, cx)) !== cx) turned.add("col-inverse");
        }
      }
      if (visCol("\tx", 1) === 8) return turned;
      turned.add("tab-expands");
      return turned;
    },
  },
];

/** A CONTROL'S OWN MUTATION, BY NAME. The `score` bodies reached for `CONTROLS[0]` and friends, and
 *  an index is a reference that silently moves: inserting a control at the front re-pointed
 *  `append-only`'s `bent` at a different mutation entirely, and every control still reported `ok`
 *  because each one only asserts WHICH CLAUSES TURNED — and a wrong mutation that turns nothing
 *  looks exactly like a correct one that was declared to turn nothing. Found by inserting three.
 *  A name cannot drift from the thing it names. */
const byName = (name) => {
  const got = CONTROLS.find((c) => c.name === name);
  if (!got) throw new Error(`no control named ${name}`);
  return got;
};

if (CONTROL) {
  console.log("\n== controls: each must move EXACTLY the clauses it declares ==");
  let badControls = 0;
  for (const c of CONTROLS) {
    const turned = [...c.score()].sort();
    const want = [...c.moves].sort();
    const agree = JSON.stringify(turned) === JSON.stringify(want);
    if (!agree) badControls += 1;
    console.log(`${agree ? "ok  " : "BAD "} ${c.name}`);
    console.log(`       ${c.why}`);
    console.log(`       moved ${JSON.stringify(turned)}`);
    if (!agree) console.log(`       declared ${JSON.stringify(want)}`);
  }
  console.log(`\n${CONTROLS.length - badControls} / ${CONTROLS.length} controls agree`);
  if (badControls > 0) process.exit(4);
}

console.log(`\nm29-editor: ${ok} ok, ${bad} failed`);
if (bad > 0) {
  console.log(failures.join("\n"));
  console.log(`clauses that fired: ${JSON.stringify([...fired].sort())}`);
  process.exit(1);
}
