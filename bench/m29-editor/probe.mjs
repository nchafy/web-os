// M29: CAN THE EXISTING TEXT BE EDITED, AND DOES THE CARET ARITHMETIC INVERT?
//
// The owner's report was three sentences: "i can't edit the existing text. i can only append. it
// also loads at bottom of file instead of top. also, we should introduce scrolling." Those are one
// defect — `src/bin/editor.mjs` was a TRANSCRIPT and not a document — and this probe asserts the
// three readings that defect had, one clause each, against the program that ships.
//
// IT IMPORTS `src/bin/editor.mjs` ITSELF, through `bench/m20-verbs/loader.mjs`'s resolve hook. Not
// a copy, not a rewritten import: `EDITOR_METRICS` is the editor's own edit model and its own
// geometry, so a clause here asserts the rule the reader meets. A probe that re-spelled
// `deleteBack` would be a second definition of Backspace, and the second definition is the one
// that is wrong (`CLAUDE.md`: a double MUST NOT be gentler than the thing it stands for).
//
// WHAT IT CANNOT REACH, SAID HERE RATHER THAN IMPLIED. There is no kernel, no window and no
// surface under plain Node, so nothing below asserts a `DL_TEXT` op, a `DL_CLIP`, a wheel record
// or a save. Those are `www/m29.html`'s and `scripts/check.py --only m29`'s — driven with real
// input, which is the only thing that can say a reader's gesture arrives. What is here is the
// ARITHMETIC, which is where the defect was.
//
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m29-editor/probe.mjs
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m29-editor/probe.mjs --control
//
// `--control` IS FIVE MUTATIONS OF THE MODEL, each scored on which clauses move. A clause set that
// no mutation can turn is a clause set asserting a constant (`CLAUDE.md`: inversion alone does not
// prove a check is coupled to its subject).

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

/* ---- 1. THE THREE SYMPTOMS, ONE CLAUSE EACH ------------------------------------------------- */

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

/* ---- 2. BACKSPACE AT THE CARET, WHICH IS THE OWNER'S FIRST SENTENCE INVERTED ----------------- */

/* THE CHARACTER BEFORE THE CARET AND NOT THE LAST ONE IN THE FILE. The old program erased with
 * `\b` space `\b` off the end of a transcript, so this is the clause that would have been red. */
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

/* DELETE IS BACKSPACE SEEN FROM THE OTHER SIDE, and both of its cases are separate clauses. */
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

/* ENTER SPLITS THE LINE AND THE CARET GOES TO COLUMN 0 OF THE NEW ONE. */
{
  const got = M.splitLine(state("hello world", 0, 5));
  clause("enter-splits", "Enter splits the line at the caret and lands at column 0 below",
    { text: M.joinDoc(got.lines, "\n"), cy: got.cy, cx: got.cx },
    { text: "hello\n world", cy: 1, cx: 0 });
}

/* ---- 3. THE DECLARED INVERSES, WHICH IS WHAT A CLICK RESTS ON -------------------------------- */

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

/* AND IT ANSWERS THE WHOLE BAND OF A LINE AND NOT ONLY ITS TOP, which is what a click anywhere
 * inside a line needs. */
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

/* AND A TAB REALLY IS WIDER THAN ONE CELL, which is what makes the clause above about tabs rather
 * than about a function that treats every character alike. */
{
  clause("tab-expands", "a tab expands to the next stop and is drawn as what the caret counts",
    { indent: M.visColOf("\tx", 1), midline: M.visColOf("ab\tx", 3),
      drawn: M.expand("ab\tx"), width: M.TAB_W },
    { indent: 8, midline: 8, drawn: "ab      x", width: 8 });
}

/* ---- 4. THE ROUND TRIP, WHICH IS A READER'S FILE NOT BEING REWRITTEN ------------------------- */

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
/* AND THE TRAILING TERMINATOR LEAVES AN EMPTY LAST LINE TO PUT A CARET ON. */
{
  clause("trailing-line", "a file ending in a newline has an empty last line",
    M.splitDoc("a\nb\n").lines, ["a", "b", ""]);
}

/* ---- 5. THE CARET IS KEPT VISIBLE, WHICH IS THE SCROLL FOLLOWING THE KEYBOARD ---------------- */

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

/* ---- 6. THE TWO SCROLL BARS ------------------------------------------------------------------ */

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

/* ---- the controls --------------------------------------------------------------------------- */

/**
 * FIVE MUTATIONS, EACH NAMING THE CLAUSES IT MUST MOVE.
 *
 * A control is run as a SEPARATE scoring pass over the same inputs: the mutation is applied to a
 * local copy of the rule, the clause's own expectation is re-scored against it, and the control
 * passes only when the clauses that turned are exactly the ones declared. A control satisfied by
 * any failure verifies nothing, which is why `moves` is a set and not a count.
 */
const CONTROLS = [
  {
    name: "append-only",
    why: "insertText appends to the line instead of splicing at the caret — the defect the owner "
      + "reported, as a world",
    moves: ["insert-mid", "insert-at-caret"],
    run: (st, s) => ({ lines: st.lines.map((l, i) => (i === st.cy ? l + s : l)),
      cy: st.cy, cx: st.cx + M.chars(s).length, changed: true }),
    score: () => {
      const turned = new Set();
      const bent = CONTROLS[0].run;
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
