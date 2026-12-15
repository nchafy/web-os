// CAN A READER MARK A RUN OF TEXT, AND WALK BACK THROUGH WHAT THEY TYPED?
//
// Two subjects that arrived together and share no code: the editor's SELECTION — which did not
// exist, so this is the measurement that goes with it — and the shell's HISTORY, which the up arrow
// reaches through bytes the terminal translates. Both are arithmetic over characters, so both run
// under plain node with no browser and no kernel:
//
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/text-select/probe.mjs
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/text-select/probe.mjs --controls
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/text-select/probe.mjs \
//     --control <name>
//
// WHAT IS NOT HERE, and it is the visual half: whether a FILL is drawn where the keyboard is and an
// OUTLINE where it is not. That is a picture, and a window manager cannot be checked by screenshot
// (`CLAUDE.md`) — what a probe can assert is the geometry behind it, which is `selectionSpans`, and
// which op each state emits, which is `src/bin/editor.mjs`'s own `account.selFilled`. The first is
// below; the second belongs to a driven page.
//
// EVERY CONTROL PATCHES THE REAL SOURCE and re-imports it. A control that re-implemented the broken
// arithmetic locally would pass over a module that had been deleted (`CLAUDE.md`'s four species),
// so each names a NEEDLE, asserts it appears exactly once, and refuses the run with exit 4 if the
// text has drifted.

import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { EDITOR_METRICS as M } from "/src/bin/editor.mjs";
import { historyStep, remember, MAX_HISTORY } from "/src/bin/sh.mjs";
import { csiForKeysym, keysymForCsiFinal, CSI } from "/src/libos/std.mjs";
import { WKEY_UP, WKEY_DOWN, WKEY_LEFT } from "/src/abi.mjs";

const args = process.argv.slice(2);
const LIST = args.includes("--controls");
const CONTROL = (() => {
  const i = args.indexOf("--control");
  return i >= 0 ? args[i + 1] : null;
})();

/**
 * THE CONTROLS, each with the file it breaks, the needle it replaces, and the clause tags it
 * declares it must move. The declaration is the gate: a control that moves a clause it did not name
 * — or fails to move one it did — fails the run, which is what makes it a control on the control.
 */
const CONTROLS = {
  "anchor-first": {
    what: "`selectionOf` returns the anchor as the start whatever the caret did, so a drag "
      + "upwards selects nothing or the wrong run",
    file: "src/bin/editor.mjs",
    find: "  const first = anchor.cy < cy || (anchor.cy === cy && anchor.cx < cx);",
    with: "  const first = true;",
    moves: ["drag-up-orders", "drag-back-orders"],
  },
  "no-tail": {
    what: "a span never reports that the line's newline is inside the selection, so a multi-line "
      + "mark is drawn as separate runs and an empty line inside one is drawn as nothing",
    file: "src/bin/editor.mjs",
    find: "    out.push({ line: i, from, to, tail: i < end });",
    with: "    out.push({ line: i, from, to, tail: false });",
    moves: ["spans-three-lines", "spans-empty-line", "spans-windowed"],
  },
  "cut-drops-tail": {
    what: "a cut keeps the head of the first line and loses the tail of the last",
    file: "src/bin/editor.mjs",
    find: "  lines.splice(top, bottom - top + 1, head + tail);",
    with: "  lines.splice(top, bottom - top + 1, head);",
    moves: ["cut-joins", "cut-one-line", "cut-length"],
  },
  "history-wraps": {
    what: "a step past either end of the history wraps instead of stopping",
    file: "src/bin/sh.mjs",
    find: "  if (next < 0 || next > history.length) return null;",
    with: "  if (next < 0 || next > history.length) return { at, text: String(typed), draft };",
    moves: ["history-stops-at-top", "history-stops-at-live"],
  },
  "history-forgets-draft": {
    what: "the half-typed line is not kept, so walking up and back down loses it",
    file: "src/bin/sh.mjs",
    find: "  const keep = at === history.length ? String(typed) : draft;",
    with: "  const keep = draft;",
    moves: ["history-restores-draft"],
  },
};

if (LIST) {
  for (const [name, c] of Object.entries(CONTROLS)) {
    console.log(`${name}\n  ${c.what}\n  moves: ${c.moves.join(", ")}`);
  }
  process.exit(0);
}

let ok = 0;
let bad = 0;
const failures = [];
const fired = new Set();

function clause(tag, what, got, want) {
  const pass = JSON.stringify(got) === JSON.stringify(want);
  if (pass) { ok += 1; return; }
  bad += 1;
  fired.add(tag);
  failures.push(`  ${tag}  ${what}\n      got  ${JSON.stringify(got)}`
    + `\n      want ${JSON.stringify(want)}`);
}

/**
 * THE PATCHED MODULE, built from the real file's own bytes.
 *
 * The temp file keeps the `/src/...` specifiers it was written with, which the loader resolves
 * against the repository root wherever the file sits — so a copy outside the tree imports the same
 * `abi.mjs` the real program does, and only the patched expression differs.
 */
async function patched(control) {
  const src = readFileSync(control.file, "utf8");
  const hits = src.split(control.find).length - 1;
  if (hits !== 1) {
    console.error(`text-select: the needle for this control appears ${hits} times in `
      + `${control.file}, not once — the source has drifted and the control would verify nothing`);
    process.exit(4);
  }
  const out = join(tmpdir(), `text-select-${process.pid}-${Date.now()}.mjs`);
  writeFileSync(out, src.replace(control.find, control.with));
  try {
    return await import(pathToFileURL(out).href);
  } finally {
    rmSync(out, { force: true });
  }
}

let SEL = M;
let HIST = { historyStep, remember, MAX_HISTORY };
if (CONTROL) {
  const c = CONTROLS[CONTROL];
  if (!c) {
    console.error(`text-select: no such control: ${CONTROL}`);
    process.exit(2);
  }
  const mod = await patched(c);
  if (c.file.endsWith("editor.mjs")) SEL = mod.EDITOR_METRICS;
  else HIST = mod;
}

const doc = (text) => M.splitDoc(text).lines;

/* ---- THE SELECTION AS AN ORDERED PAIR ----------------------------------------------------------
 *
 * THE BACKWARDS DRAG IS THE CLAUSE THAT MATTERS. A selection held as an anchor plus a caret is two
 * points in no order, and a reader dragging up the page produces the pair the wrong way round — so
 * a program that trusted the order would mark nothing, or mark a run below where the hand went.
 */
{
  const down = SEL.selectionOf({ cy: 0, cx: 1 }, 2, 3);
  clause("drag-down-orders", "a drag down the page selects from the press to the caret",
    down, { from: { cy: 0, cx: 1 }, to: { cy: 2, cx: 3 } });

  const up = SEL.selectionOf({ cy: 2, cx: 3 }, 0, 1);
  clause("drag-up-orders", "a drag UP the page selects the same run, ordered the same way",
    up, { from: { cy: 0, cx: 1 }, to: { cy: 2, cx: 3 } });

  // WITHIN one line too, where the inversion is a column comparison and not a line one.
  const back = SEL.selectionOf({ cy: 1, cx: 7 }, 1, 2);
  clause("drag-back-orders", "a drag leftwards along one line orders by column",
    back, { from: { cy: 1, cx: 2 }, to: { cy: 1, cx: 7 } });
}

/* AN EMPTY RANGE IS NOT A SELECTION, and the two ways of having none are asserted apart: a click
 * leaves an anchor ON the caret, which is not nothing and must not draw. */
{
  clause("empty-is-none", "no anchor and an anchor on the caret are both no selection",
    [SEL.selectionOf(null, 1, 1), SEL.selectionOf({ cy: 1, cx: 1 }, 1, 1)], [null, null]);
}

/* ---- WHAT GETS DRAWN, LINE BY LINE ------------------------------------------------------------- */
{
  const lines = doc("hello world\nsecond line\nthird\n");
  const sel = SEL.selectionOf({ cy: 0, cx: 6 }, 2, 3);
  clause("spans-three-lines", "a three-line selection is three spans: the press column to the end, "
    + "the whole middle line, and the start to the caret — with the newline marked on all but the "
    + "last",
    SEL.selectionSpans(sel, lines),
    [
      { line: 0, from: 6, to: 11, tail: true },
      { line: 1, from: 0, to: 11, tail: true },
      { line: 2, from: 0, to: 3, tail: false },
    ]);
}

/* AN EMPTY LINE INSIDE A SELECTION IS THE SHARP CASE. Its span has nothing to measure — `from` and
 * `to` are both 0 — so `tail` is the only thing that puts a mark on it, and without one a reader
 * sees a selection with a hole in it exactly where a blank line is. */
{
  const lines = doc("a\n\nb\n");
  const sel = SEL.selectionOf({ cy: 0, cx: 0 }, 2, 1);
  clause("spans-empty-line", "an empty line inside a selection is marked by its newline",
    SEL.selectionSpans(sel, lines)[1], { line: 1, from: 0, to: 0, tail: true });
}

/* A TAB IS EIGHT CELLS WIDE AND ONE CHARACTER LONG, and the spans are in CHARACTERS — the unit the
 * document is edited in. The drawing multiplies by `visColOf`, which is where the expansion lives,
 * so a span that reported cells would be expanded twice. */
{
  const lines = doc("\tabc");
  const sel = SEL.selectionOf({ cy: 0, cx: 0 }, 0, 2);
  const span = SEL.selectionSpans(sel, lines)[0];
  clause("spans-are-characters", "a span counts characters, and the drawing expands the tab",
    { span, visFrom: M.visColOf(lines[0], span.from), visTo: M.visColOf(lines[0], span.to) },
    { span: { line: 0, from: 0, to: 2, tail: false }, visFrom: 0, visTo: 9 });
}

/* A SELECTION OVER A DOCUMENT THAT HAS SINCE SHRUNK NAMES LINES THAT ARE GONE. Clamped and not
 * trusted: the alternative is `rows[i]` being `undefined` inside the paint, which is a window that
 * stops repainting with no error a reader can see. */
{
  // `"only"` AND NOT `"only\n"`: a trailing newline is a second, empty line here (`splitDoc`
  // splits on the terminator), so the second document has a line 1 and the clamp is not reached.
  const lines = doc("only");
  const sel = { from: { cy: 0, cx: 0 }, to: { cy: 9, cx: 4 } };
  clause("spans-clamped", "a span never names a line the document does not have",
    SEL.selectionSpans(sel, lines).map((s) => s.line), [0]);
}

/* THE VIEWPORT'S BOUNDS BOUND THE WORK AND NOT THE MEANING. The paint asks for the lines it is
 * drawing, so a selection over a long file does not cost one `Array.from` per selected line on
 * every frame — and the last VISIBLE line of a selection that continues below still carries its
 * newline mark, or the drawing would say the selection ends where the screen does. */
{
  const lines = doc("one\ntwo\nthree\nfour\nfive");
  const sel = SEL.selectionOf({ cy: 0, cx: 0 }, 4, 4);
  const windowed = SEL.selectionSpans(sel, lines, 1, 2);
  clause("spans-windowed", "only the asked-for lines come back, and the last one still runs on",
    windowed,
    [{ line: 1, from: 0, to: 3, tail: true }, { line: 2, from: 0, to: 5, tail: true }]);
  clause("spans-window-matches-whole", "a window covering everything answers what no window does",
    SEL.selectionSpans(sel, lines, 0, 99), SEL.selectionSpans(sel, lines));
}

/* ---- CUTTING IT --------------------------------------------------------------------------------
 *
 * THE WHOLE DOCUMENT IS ASSERTED AND NOT THE CARET. A cut that removed the right number of
 * characters from the wrong place leaves a caret in the right column.
 */
{
  const lines = doc("hello world\nsecond line\nthird");
  const sel = SEL.selectionOf({ cy: 0, cx: 6 }, 2, 3);
  const got = SEL.cutSelection({ lines, cy: 2, cx: 3 }, sel);
  clause("cut-joins", "a multi-line cut joins the head of the first line to the tail of the last",
    { text: M.joinDoc(got.lines, "\n"), cy: got.cy, cx: got.cx, changed: got.changed },
    { text: "hello rd", cy: 0, cx: 6, changed: true });
}
{
  const lines = doc("abcdef");
  const got = SEL.cutSelection({ lines, cy: 0, cx: 4 }, SEL.selectionOf({ cy: 0, cx: 1 }, 0, 4));
  clause("cut-one-line", "a cut inside one line removes exactly the marked characters",
    { text: M.joinDoc(got.lines, "\n"), cx: got.cx }, { text: "aef", cx: 1 });
}

/* AND THE LENGTH, WHICH IS THE PROPERTY RATHER THAN THE STRING: whatever the document was, a cut
 * removes the characters between the two points and no others. Asserted over four ranges of one
 * document, because a single case passes for an off-by-one at one end only. */
{
  const text = "alpha\nbeta\ngamma\n";
  /* FIVE RANGES, AND THE SAMPLE IS CHOSEN BY WHAT A BREAK WOULD CHANGE rather than by what the
   * clause is about. Three of these end on a line's LAST character, where the tail is empty and a
   * cut that dropped the tail is indistinguishable from one that kept it — so the two that end
   * mid-line are the ones carrying the clause, and a sample of only the first three would invert,
   * fire, and verify nothing (`CLAUDE.md`). */
  const cases = [[0, 0, 0, 5], [0, 2, 1, 2], [1, 0, 2, 5], [0, 0, 3, 0], [0, 2, 2, 2]];
  const got = cases.map(([ay, ax, cyy, cxx]) => {
    const lines = doc(text);
    const sel = SEL.selectionOf({ cy: ay, cx: ax }, cyy, cxx);
    const cut = SEL.cutSelection({ lines, cy: cyy, cx: cxx }, sel);
    return M.joinDoc(cut.lines, "\n").length;
  });
  /* The figures are derived from the document and not written out: each is the original length
   * less the characters between the two points, counted by walking the same text a reader would. */
  const want = cases.map(([ay, ax, cyy, cxx]) => {
    const rows = doc(text);
    const sel = { from: { cy: Math.min(ay, cyy), cx: ay <= cyy ? ax : cxx },
      to: { cy: Math.max(ay, cyy), cx: ay <= cyy ? cxx : ax } };
    let n = 0;
    for (let i = sel.from.cy; i <= sel.to.cy; i += 1) {
      const len = M.chars(rows[i]).length;
      const from = i === sel.from.cy ? sel.from.cx : 0;
      const to = i === sel.to.cy ? sel.to.cx : len;
      n += to - from;
      if (i < sel.to.cy) n += 1; // the newline between this line and the next
    }
    return text.length - n;
  });
  clause("cut-length", "a cut removes exactly the characters between the two points", got, want);
}

/* A CUT OVER A RANGE THE DOCUMENT NO LONGER HAS, which is not a hypothetical: an anchor left on the
 * caret by a Shift press that moved nothing survived an edit that joined two lines, and the stale
 * range then named a line that was gone. `chars` is `Array.from(String(s))`, so the missing line
 * decoded as the nine characters of the word `undefined` rather than throwing — the document became
 * `aundefined` and ctrl-S wrote it to the reader's file. The cut is total over any pair of points
 * for that reason, and the program drops the anchor on every committed edit. */
{
  const lines = doc("ab");
  const got = SEL.cutSelection({ lines, cy: 0, cx: 1 },
    { from: { cy: 0, cx: 1 }, to: { cy: 1, cx: 0 } });
  clause("cut-past-the-end", "a cut naming a line the document does not have writes no text",
    { text: M.joinDoc(got.lines, "\n"), cy: got.cy, cx: got.cx },
    { text: "a", cy: 0, cx: 1 });
}

/* ---- THE SHELL'S HISTORY ------------------------------------------------------------------------ */
{
  const sh = { history: [] };
  remember(sh, "ls");
  remember(sh, "ls");
  remember(sh, "   ");
  remember(sh, "pwd");
  clause("history-keeps", "a blank line and a repeat of the last line are not recorded",
    sh.history, ["ls", "pwd"]);
}
{
  const sh = { history: [] };
  for (let i = 0; i < MAX_HISTORY + 5; i += 1) remember(sh, `cmd${i}`);
  clause("history-capped", "the cap drops the OLDEST line and keeps recording",
    { n: sh.history.length, first: sh.history[0], last: sh.history[sh.history.length - 1] },
    { n: MAX_HISTORY, first: "cmd5", last: `cmd${MAX_HISTORY + 4}` });
}

/* THE WALK. `at` starts past the end of the list, which is the live line's own slot, so one Up is
 * the LAST command and not the second to last. */
{
  const history = ["one", "two", "three"];
  const up1 = HIST.historyStep(history, 3, null, -1, "half");
  const up2 = HIST.historyStep(history, up1.at, up1.draft, -1, "half");
  clause("history-walks-back", "the first Up is the last command and the second is the one before",
    [up1.text, up2.text], ["three", "two"]);

  clause("history-stops-at-top", "Up at the oldest line stays there rather than wrapping",
    HIST.historyStep(history, 0, "half", -1, "one"), null);

  /* THE DRAFT, WHICH IS THE CLAUSE A HISTORY USUALLY GETS WRONG: walking up and back down must
   * return the half-typed line, not the oldest command and not an empty prompt. */
  const down1 = HIST.historyStep(history, up2.at, up2.draft, 1, "two");
  const down2 = HIST.historyStep(history, down1.at, down1.draft, 1, "three");
  clause("history-restores-draft", "walking back down returns the line that was being typed",
    [down1.text, down2.text, down2.at], ["three", "half", 3]);

  clause("history-stops-at-live", "Down at the live line stays there",
    HIST.historyStep(history, 3, "half", 1, "half"), null);

  /* AN EMPTY DRAFT IS A DRAFT. A reader who pressed Up at an empty prompt and walked back down gets
   * the empty prompt, which is distinguishable from never having taken one. */
  const e1 = HIST.historyStep(history, 3, null, -1, "");
  const e2 = HIST.historyStep(history, e1.at, e1.draft, 1, "three");
  clause("history-empty-draft", "an empty prompt walked away from and back to is empty",
    e2.text, "");
}

/* ---- THE BYTES AN ARROW BECOMES ----------------------------------------------------------------- */
{
  clause("csi-up-down", "the two keys the shell binds carry ECMA-48's own finals",
    [[...csiForKeysym(WKEY_UP)], [...csiForKeysym(WKEY_DOWN)]],
    [[...CSI, 0x41], [...CSI, 0x42]]);

  clause("csi-nothing-else", "a keysym this convention does not carry answers null, so `term` "
    + "drops it rather than writing bytes nothing acts on",
    csiForKeysym(WKEY_LEFT), null);

  /* DECLARED INVERSES, asserted as inverses: the final byte the writer emits is the one the reader
   * resolves back to the same keysym. */
  const round = [WKEY_UP, WKEY_DOWN].map((sym) => {
    const seq = csiForKeysym(sym);
    return keysymForCsiFinal(seq[seq.length - 1]);
  });
  clause("csi-inverts", "`keysymForCsiFinal` is `csiForKeysym`'s inverse", round,
    [WKEY_UP, WKEY_DOWN]);

  clause("csi-unknown-final", "a final byte this convention never writes resolves to no keysym",
    keysymForCsiFinal(0x43), 0);
}

/* ---- THE SCORE, AND A CONTROL SCORED ON ITS OWN DECLARATION ------------------------------------ */
if (CONTROL) {
  const c = CONTROLS[CONTROL];
  const declared = new Set(c.moves);
  const missed = c.moves.filter((t) => !fired.has(t));
  const extra = [...fired].filter((t) => !declared.has(t));
  console.log(`text-select --control ${CONTROL}: ${ok} ok, ${bad} failed`);
  if (failures.length) console.log(failures.join("\n"));
  if (missed.length || extra.length) {
    if (missed.length) console.error(`  DECLARED BUT DID NOT MOVE: ${missed.join(", ")}`);
    if (extra.length) console.error(`  MOVED BUT NOT DECLARED: ${extra.join(", ")}`);
    process.exit(4);
  }
  console.log(`  moved exactly what it declared: ${c.moves.join(", ")}`);
  process.exit(0);
}

console.log(`text-select: ${ok} ok, ${bad} failed`);
if (failures.length) {
  console.log(failures.join("\n"));
  process.exit(1);
}
