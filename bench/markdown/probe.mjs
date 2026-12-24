// Does the markdown parse read what the document says, and does it measure what it cannot read?
//
//     node --experimental-loader ./bench/m20-verbs/loader.mjs bench/markdown/probe.mjs
//     node --experimental-loader ./bench/m20-verbs/loader.mjs bench/markdown/probe.mjs --controls
//     node --experimental-loader ./bench/m20-verbs/loader.mjs bench/markdown/probe.mjs \
//         --control NAME
//
// It needs the loader because `src/views/markdown.mjs` imports `/src/abi.mjs` by a server-absolute
// path, which is the spelling a program's module must use (`bench/m20-verbs/loader.mjs`).
//
// -- What it is pointed at ---------------------------------------------------------------------
//
// `src/views/markdown.mjs` itself, never a copy. The whole reason the parse is a view and not a
// block inside `src/bin/mdview.mjs` is that a view holds no capability and so can be driven here
// with no kernel, no browser and no window: every clause below is a total function over a string.
//
// `src/bin/mdview.mjs` is a subject too, for `statusLine` -- a total function over a state object,
// exported for exactly that reason. A viewer's honesty lives in that sentence, so a rig that could
// only reach the parse could not score the thing the parse's counters exist for.
//
// -- Where the numbers in the view come from ----------------------------------------------------
//
// `MD_DERIVED_SLACK` cites this file, and these are the clauses that produce it. The advance table
// is `src/kernel/advance.mjs`'s own and the corpus is this repository's committed prose, so both
// figures re-run rather than being trusted:
//
//   - `advance / size` is constant across `TEXT_SIZES` for the MONOSPACE rows and is NOT for the
//     proportional ones. `src/bin/editor.mjs` derives an unpriced mono size by scaling and argues
//     the factor is exact; this clause is why that argument does not carry to prose.
//   - Scaling the nearest priced row UNDER-states a real word by at most a bounded fraction, which
//     is the number `MD_DERIVED_SLACK` has to clear. A per-CHARACTER figure would be the wrong
//     measurement -- a wrap prices words -- and is 28 percent, so quoting it would have sized the
//     slack ten times too large.
//
// -- The controls -------------------------------------------------------------------------------
//
// Each patches `src/views/markdown.mjs` itself, in a copy that is then imported, and NO clause
// below knows which world it is in. Each declares the clause labels it must move; a run asserts
// that those moved AND that every other clause held, because a control satisfied by any failure
// verifies nothing. A needle that no longer appears exactly once is fatal rather than quiet: a
// control that patches nothing scores the healthy world as the fault world.
//
// Two of them are defects this parse really shipped, found by running it over a document rather
// than by inspection, and each is the world before its fix.

import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { TEXT_SIZES, ADV_CP_MIN, ADV_CP_MAX, ADV_CP_COUNT, DLT_BOLD, DLT_MONO } from "/src/abi.mjs";

const argv = process.argv.slice(2);
const control = (() => {
  const i = argv.indexOf("--control");
  return i < 0 ? "" : String(argv[i + 1] || "");
})();

/**
 * Every control: what it replaces in the real view, and the clause labels it MUST move.
 *
 * `moves` is the declaration `CLAUDE.md` requires. It is checked both ways -- a declared clause
 * that still passes is a control that reached nothing, and an undeclared clause that fails is a
 * control that reaches further than it claims. Either is a refusal.
 */
const CONTROLS = {
  /* The world this tree shipped: definitions were never gathered, so a link list under a paragraph
   * was drawn as prose reading `[ref]: https://example.com/a` and every reference stayed the
   * source the writer typed. It moves the resolution clause AND the fence clause, because with no
   * pass at all there is nothing for a fence to protect. */
  "definitions-are-content": {
    needle: "  const refs = collectRefs(lines);",
    replacement: "  const refs = { links: new Map(), notes: new Map(), taken: new Set() };",
    /* The fence clause is deliberately NOT declared, and the reason is the useful half: with no
     * definitions gathered at all, a `[ref]: url` inside a fence is still code and the reference
     * citing it is still unresolved, so every one of that clause's assertions holds. A control
     * that claimed it would be claiming a clause its own world leaves correct. */
    moves: ["all three reference forms resolve, and no definition is drawn",
      "a defined footnote is marked and moved to the foot, an undefined one is left alone"],
    why: "no definition is gathered, so a link list is drawn as prose and nothing resolves",
  },
  /* The definition pass without its fence tracking: a `[ref]: url` a writer is SHOWING a reader
   * inside a code block is taken as a definition, which deletes the line from the listing and
   * declares a destination the document never had. It moves the fence clause alone -- the
   * resolution clause's definitions are in prose, where this control changes nothing. */
  "a-fence-holds-no-code": {
    needle: "    if (open && open[2].length >= 3) {\n      fence = open[2][0].repeat(3);",
    replacement: "    if (false) {\n      fence = open[2][0].repeat(3);",
    moves: ["a definition inside a fenced block stays code and defines nothing"],
    why: "a definition inside a fenced block is collected, so the line vanishes from the listing",
  },
  /* Entities decoded over the whole source rather than in the text buffer, which is the obvious
   * shortcut and is wrong in exactly one place: a code span is where a writer puts `&amp;` to show
   * the five characters, and decoding there replaces what they were pointing at. */
  "entities-decode-inside-code": {
    needle: "    const piece = decodeEntities(buf);",
    replacement: "    const piece = buf;\n"
      + "    for (const s of out) s.text = decodeEntities(s.text);",
    moves: ["named and numeric entities decode in prose and stay literal in code"],
    why: "a code span's `&amp;` is decoded, so the thing the writer was quoting is gone",
  },
  /* Raw inline HTML left as the literal characters, which is the tree as it shipped: `Inline
   * <b>HTML</b> too` drew the angle brackets, putting markup on the page where the writer meant a
   * word. The count stays right in both worlds, which is why the clause reads the TEXT. */
  "a-tag-is-drawn-as-text": {
    needle: "        if (/^br\\s*\\/?$/i.test(inner)) "
      + "out.push({ text: \"\\u0000\", marks, href });\n"
      + "        i = close + 1;\n        continue;",
    replacement: "        void 0;",
    moves: ["an image, a raw tag and an unresolved reference are each counted and left readable"],
    why: "a raw tag is drawn as angle brackets rather than as the words it wrapped",
  },
  /* the defect as it was written, found by running the parse over a document with a list and a
   * blockquote in it: a `>` line two lines under a list item was absorbed INTO that item, so
   * `> a quote` came out as the tail of `[x] done`. The blank line between them did not stop it
   * because a loose list is still one list, so the indent stack could not carry the rule. */
  "lazy-continuation-eats-the-next-block": {
    needle: "    if (!para && !wasBlank && stack.length > 0 && prev && prev.kind === B_ITEM\n"
      + "        && prev.quote === quote) {",
    replacement: "    if (!para && stack.length > 0 && prev && prev.kind === B_ITEM) {",
    moves: ["a blockquote under a list item is its own block",
      "a paragraph under a blank line is not swallowed by the list above it"],
    why: "a block after a blank line is appended to the list item above it",
  },
  /* The second defect, and the one that makes a viewer look broken on prose it should not have
   * touched: an unclosed `*` marked everything after it to the end of the paragraph. */
  "unclosed-emphasis-runs-to-the-end": {
    needle: "  flush();\n  while (open.length > 0) {",
    replacement: "  flush();\n  while (false) {",
    /* `an unmatched asterisk stays an asterisk` is deliberately NOT declared: `a * b` never opens
     * a delimiter at all, so the flanking rule answers it and the restore loop is not on its path.
     * Declaring it would make this control refuse a run that behaved correctly -- and leaving it
     * declared is what first hid the fact that nothing exercised the loop. */
    moves: ["an unmatched delimiter marks nothing after it",
      "a closed span survives an unclosed one later in the line"],
    why: "an unclosed delimiter emphasises the rest of the paragraph",
  },
  /* `_` inside an identifier. This tree's prose is full of them, so without the guard
   * `read_file_text` renders as `readfiletext` with one emphasised word inside it. */
  "underscore-splits-an-identifier": {
    needle: 'const wordish = (ch) => ch !== undefined && /[A-Za-z0-9]/.test(ch);',
    replacement: "const wordish = () => false;",
    moves: ["an underscore inside a word is not emphasis"],
    why: "an underscore between letters opens emphasis, so identifiers lose their underscores",
  },
  /* The slack that makes a derived width an UPPER bound. Set to 1 it is a bare linear scale, which
   * under-states a real word and lets a wrapped line be drawn past the column it was measured
   * into. */
  "derived-width-has-no-slack": {
    needle: "export const MD_DERIVED_SLACK = 1.04;",
    replacement: "export const MD_DERIVED_SLACK = 1;",
    moves: ["the slack in the view clears the worst measured under-estimate",
      "the ruler widens a derived row by the slack and not by some other factor"],
    why: "an unpriced size is scaled with no margin, so a word may be priced narrower"
      + " than it draws",
  },
  /* A code point the table does not price. Measured as nothing, it wraps as nothing: a paragraph of
   * accented prose would be laid out as though it were empty. */
  "an-unpriced-character-is-free": {
    needle: "      else { w += sub; ledger.substituted += 1; }",
    replacement: "      else { ledger.substituted += 1; }",
    moves: ["a character outside the priced range is measured as a substitute"],
    why: "a character the table does not price is measured as zero width",
  },
  /* A table without its delimiter row. Accepting any line with a pipe in it turns a paragraph about
   * `a | b` into a one-column table, which is the commonest false positive in markdown. */
  "any-pipe-makes-a-table": {
    needle: "    if (line.includes(\"|\") && i + 1 < lines.length\n"
      + "        && RE_TDELIM.test(lines[i + 1].replace(RE_QUOTE, \"\"))) {",
    replacement: "    if (line.includes(\"|\")) {",
    moves: ["a paragraph containing a pipe is a paragraph"],
    why: "a line with a pipe is read as a table even with no delimiter row",
  },
  /* A code block's lines run through the inline parse. Its asterisks and underscores would then be
   * emphasis marks, so the code on screen would not be the code in the file. */
  "code-is-inline-parsed": {
    needle: "        const tw = ruler.width(ln, m.codePx, DLT_MONO);",
    replacement: "        const tw = ruler.width(ln, m.codePx, 0);",
    moves: ["a code line is measured in the monospace face"],
    why: "a code line is priced against the proportional face it is not drawn in",
  },
};

if (argv.includes("--controls")) {
  console.log("controls, and the clause subset each declares:\n");
  for (const [name, c] of Object.entries(CONTROLS)) {
    console.log(`  --control ${name}`);
    console.log(`      ${c.why}`);
    for (const m of c.moves) console.log(`      moves: ${m}`);
    console.log("");
  }
  process.exit(0);
}

/**
 * The subjects for this run: the real files, or one patched copy imported from a temp file.
 *
 * A patched copy keeps its server-absolute imports, so the loader resolves them exactly as it does
 * for the real file. A rewritten import would be testing a rewritten copy.
 */
async function loadSubjects() {
  const real = {
    md: await import("/src/views/markdown.mjs"),
    mdview: await import("/src/bin/mdview.mjs"),
    advance: await import("/src/kernel/advance.mjs"),
  };
  if (!control) return real;
  const c = CONTROLS[control];
  if (!c) {
    console.error(`no such control ${control}; have ${Object.keys(CONTROLS).join(", ")}`);
    process.exit(2);
  }
  const rel = c.file || "src/views/markdown.mjs";
  const src = new URL(`../../${rel}`, import.meta.url);
  const text = readFileSync(src, "utf8");
  const hits = text.split(c.needle).length - 1;
  if (hits !== 1) {
    console.error(`STALE AS A RIG: control ${control} needs its needle exactly once in `
      + `${rel} and found ${hits}.\n  needle: ${JSON.stringify(c.needle)}`);
    process.exit(2);
  }
  const dir = mkdtempSync(join(tmpdir(), "webos-md-control-"));
  const out = join(dir, rel.split("/").pop());
  writeFileSync(out, text.replace(c.needle, c.replacement));
  const patched = await import(`file://${out}`);
  return { ...real, md: patched };
}

const subjects = await loadSubjects();
const md = subjects.md;
const { ADVANCES } = subjects.advance;

/* -- scoring ------------------------------------------------------------------------------------
 *
 * A clause is a LABEL and a boolean, and the label is what a control declares. `is` prints what it
 * got beside what it wanted, because "a clause failed" with no figures is a clause a reader cannot
 * act on.
 */
const results = new Map();
const failures = [];
function clause(label, cond, saw) {
  if (results.has(label)) {
    console.error(`STALE AS A RIG: the clause ${JSON.stringify(label)} is scored twice`);
    process.exit(2);
  }
  results.set(label, cond === true);
  if (cond !== true) failures.push(`${label}: ${saw}`);
}
const is = (label, got, want) => clause(
  label,
  JSON.stringify(got) === JSON.stringify(want),
  `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`,
);

/** A document's blocks, for a clause that wants them and nothing else. */
const blocksOf = (src) => md.parseMarkdown(src).blocks;
const kindsOf = (src) => blocksOf(src).map((b) => b.kind);
const flatOf = (spans) => (spans || []).map((s) => s.text).join("");

/* -- the block parse ---------------------------------------------------------------------------*/

{
  const b = blocksOf("# one\n\n### three\n\n####### seven hashes is not a heading\n");
  is("an ATX heading carries its level and its words",
    b.map((x) => [x.kind, x.level || 0, flatOf(x.spans)]),
    [["heading", 1, "one"], ["heading", 3, "three"],
      ["para", 0, "####### seven hashes is not a heading"]]);
}

{
  /* A setext underline turns the paragraph above it into a heading, so it is recognised where the
   * paragraph is still open. The same `---` under a blank line is a thematic break, and the two
   * readings are what this clause separates. */
  const b = blocksOf("Title\n=====\n\nSub\n---\n\n---\n");
  is("an underline is a heading and a bare rule is a rule",
    b.map((x) => [x.kind, x.level || 0, flatOf(x.spans)]),
    [["heading", 1, "Title"], ["heading", 2, "Sub"], ["rule", 0, ""]]);
}

{
  const src = "- [x] done\n\n> a quote\n> over two lines\n";
  const b = blocksOf(src);
  is("a blockquote under a list item is its own block",
    b.map((x) => [x.kind, x.quote || 0, flatOf(x.spans)]),
    [["item", 0, "done"], ["para", 1, "a quote over two lines"]]);
}

{
  const b = blocksOf("- one\n\nA new paragraph.\n");
  is("a paragraph under a blank line is not swallowed by the list above it",
    b.map((x) => [x.kind, flatOf(x.spans)]),
    [["item", "one"], ["para", "A new paragraph."]]);
}

{
  /* the indent stack and not `indent / 2`: both conventions are in use, and dividing picks one of
   * them. Two spaces and four spaces must both read as one level of nesting. */
  const two = blocksOf("- a\n  - b\n    - c\n").map((x) => x.depth);
  const four = blocksOf("- a\n    - b\n        - c\n").map((x) => x.depth);
  is("nesting depth comes from the indent stack, not from a divisor", [two, four],
    [[0, 1, 2], [0, 1, 2]]);
}

{
  /* A list renumbers from its own start and ignores what the source wrote after it, which is what
   * makes a list whose source is all `1.` come out numbered. */
  const b = blocksOf("3. three\n1. four\n1. five\n");
  is("an ordered list counts from its own start", b.map((x) => x.number), [3, 4, 5]);
}

{
  const fence = "```sh\necho *not emphasis*\n```\n";
  const b = blocksOf(fence);
  is("a fenced block keeps its lines verbatim",
    [b.length, b[0].kind, b[0].lang, b[0].lines],
    [1, "code", "sh", ["echo *not emphasis*"]]);
}

{
  const got = md.parseMarkdown("```\nnever closed\n");
  is("an unclosed fence is counted rather than dropped",
    [got.counts.truncated, got.blocks[0].closed, got.blocks[0].lines],
    [1, false, ["never closed"]]);
}

{
  const b = blocksOf("a | b\nnot a delimiter row\n");
  is("a paragraph containing a pipe is a paragraph", kindsOf("a | b\nnot a delimiter row\n"),
    ["para"]);
  void b;
}

{
  const b = blocksOf("| a | b | c |\n|:--|:-:|--:|\n| 1 | 2 | 3 |\n");
  is("a table reads its delimiter row's alignment",
    [b.length, b[0].kind, b[0].align, b[0].head.map(flatOf), b[0].rows.map((r) => r.map(flatOf))],
    [1, "table", [-1, 0, 1], ["a", "b", "c"], [["1", "2", "3"]]]);
}

{
  /* A hard break is A line boundary, and `docText` is where it has to become one: the inline parse
   * does not see lines, so the mark rides the span text and is resolved by each consumer. */
  const b = blocksOf("one  \ntwo\n");
  is("two trailing spaces are a line break and not a control character",
    md.docText(b), ["one", "two"]);
}

/* -- the inline parse --------------------------------------------------------------------------*/

{
  /* two separate reasons an asterisk stays an asterisk, and an earlier draft of this rig scored
   * only the first -- so the restore loop, which is the half that matters, was never run.
   * `--control unclosed-emphasis-runs-to-the-end` found that: it patched the loop out and every
   * clause still passed.
   *
   *   1. FLANKING. `a * b` has a space after the asterisk, so it never opens at all.
   *   2. The restore loop. `a *start` DOES open -- the next character is a letter -- and nothing
   *      closes it, so the literal must be put back and the run after it un-marked. Without it,
   *      everything to the end of the paragraph is emphasised, which is what makes a viewer look
   *      broken on prose it should not have touched.
   */
  const flanked = md.parseInline("a * b and 2 * 3", null);
  is("an unmatched asterisk stays an asterisk", flatOf(flanked), "a * b and 2 * 3");
  const opened = md.parseInline("a *start that never ends", null);
  is("an unmatched delimiter marks nothing after it",
    [flatOf(opened), opened.map((x) => x.marks)], ["a *start that never ends", [0]]);
  /* A CLOSED span beside an unclosed one, so the restore cannot be a blanket "mark nothing". */
  const mixed = md.parseInline("x *a* y *z", null);
  is("a closed span survives an unclosed one later in the line",
    mixed.map((x) => [x.text, x.marks]),
    [["x ", 0], ["a", md.SP_ITALIC], [" y *z", 0]]);
}

{
  const spans = md.parseInline("read_file_text and _real emphasis_", null);
  const emphasised = spans.filter((s) => s.marks & md.SP_ITALIC).map((s) => s.text);
  is("an underscore inside a word is not emphasis",
    [flatOf(spans), emphasised], ["read_file_text and real emphasis", ["real emphasis"]]);
}

{
  const spans = md.parseInline("``a ` b`` and `plain`", null);
  is("a backtick run closes on a run of its own length",
    spans.filter((s) => s.marks & md.SP_CODE).map((s) => s.text), ["a ` b", "plain"]);
}

{
  const spans = md.parseInline("[a [b] c](https://example.com/x)", null);
  is("a link label may contain brackets",
    spans.map((s) => [s.text, Boolean(s.marks & md.SP_LINK), s.href]),
    [["a [b] c", true, "https://example.com/x"]]);
}

{
  const counts = { italics: 0, images: 0, html: 0, references: 0, truncated: 0 };
  const spans = md.parseInline("![a cat](cat.png) and <b> and [x][ref]", counts);
  /* The tag is dropped and what it wrapped is kept; the image and the unresolvable reference are
   * left readable. Each is still counted, and the count is the band's: a reader has to be able to
   * tell a document this parse honoured from one it only partly did. The reference here resolves to
   * nothing -- `parseInline` was given no definitions -- which is the case that must still COUNT,
   * since the resolution needs the map and noticing the form does not. */
  is("an image, a raw tag and an unresolved reference are each counted and left readable",
    [flatOf(spans), counts.images, counts.html, counts.references],
    ["[image: a cat] and  and [x][ref]", 1, 1, 1]);
}

{
  /* A reference link resolves against A definition written after it, which is the case that forces
   * the definitions into a pass of their own: a single-pass inline parse cannot see a destination
   * it has not read, so a viewer built that way resolves a link only when the writer happened to
   * put the list above the prose. All three CommonMark forms, and the definitions MUST NOT be drawn
   * -- this tree shipped them as visible paragraphs reading `[ref]: https://example.com/a`. */
  const got = md.parseMarkdown("See [full][ref], [collapsed][] and [short].\n\n"
    + "[ref]: https://example.com/a\n[collapsed]: https://example.com/b\n"
    + "[short]: https://example.com/c\n");
  const spans = got.blocks[0].spans;
  is("all three reference forms resolve, and no definition is drawn",
    [got.blocks.length, flatOf(spans),
      spans.filter((s) => s.marks & md.SP_LINK).map((s) => s.href), got.counts.references],
    [1, "See full, collapsed and short.",
      ["https://example.com/a", "https://example.com/b", "https://example.com/c"], 0]);
}

{
  /* A definition inside A fence is A line of code. Collecting it would both delete the line from
   * the listing a writer is showing a reader AND create a destination the document never declared,
   * so the pass that gathers definitions tracks fences. */
  /* The blank line inside the fence is what makes this A TEST. Without it the opening ``` is
   * itself a non-blank line, so the definition is not at a block start and the pass skips it for a
   * reason that has nothing to do with fences -- the fixture passed in a world with the fence
   * tracking deleted, and the control that deleted it moved nothing. A blank line is the only way
   * a line inside a fence reaches the definition test at all. */
  const got = md.parseMarkdown("```\nshowing a link list:\n\n[ref]: https://example.com/a\n```"
    + "\n\nSee [x][ref].\n");
  is("a definition inside a fenced block stays code and defines nothing",
    [got.blocks[0].kind === md.B_CODE, got.blocks[0].lines.length,
      got.blocks[0].lines[2], flatOf(got.blocks[1].spans), got.counts.references],
    [true, 3, "[ref]: https://example.com/a", "See [x][ref].", 1]);
}

{
  /* A FOOTNOTE'S BODY GOES TO THE FOOT, under a rule, and its reference becomes its own number in
   * brackets. There is no superscript in the display list, so `[1]` is the honest mark. An
   * UNDEFINED reference stays the characters the writer typed, GFM's own rule: `[^todo]` in a note
   * is prose. */
  const got = md.parseMarkdown("A claim[^a] and another[^b].\n\n[^a]: First body.\n\n"
    + "An undefined[^gone] one.\n");
  const kinds = got.blocks.map((b) => b.kind);
  is("a defined footnote is marked and moved to the foot, an undefined one is left alone",
    [flatOf(got.blocks[0].spans), flatOf(got.blocks[1].spans),
      kinds[kinds.length - 2] === md.B_RULE,
      flatOf(got.blocks[got.blocks.length - 1].spans)],
    ["A claim[1] and another[^b].", "An undefined[^gone] one.", true, "[1] First body."]);
}

{
  /* ENTITIES ARE DECODED IN PROSE AND NOT IN CODE, which is CommonMark's rule and the reason the
   * decode sits in the text buffer rather than over the source. An `&` that opens nothing is the
   * character it is: `AT&T` is a company, not a broken entity. */
  const got = md.parseMarkdown("A &amp; B, &#65;, &#x42;, AT&T, &nope; and `&amp;` kept.\n");
  is("named and numeric entities decode in prose and stay literal in code",
    flatOf(got.blocks[0].spans), "A & B, A, B, AT&T, &nope; and &amp; kept.");
}

{
  const got = md.parseMarkdown("*emphasis* here\n");
  is("an italic span is parsed and counted, because it cannot be drawn",
    [got.counts.italics, got.blocks[0].spans.some((s) => s.marks & md.SP_ITALIC)], [1, true]);
  /* The flags are where the gap is visible: `textFlagsOf` must not turn italic into a face, because
   * the only faces the display list has are bold and monospace. Drawing it bold would be a weight
   * the document did not ask for. */
  is("italic resolves to no display-list face at all",
    [md.textFlagsOf(md.SP_ITALIC), md.textFlagsOf(md.SP_BOLD), md.textFlagsOf(md.SP_CODE)],
    [0, DLT_BOLD, DLT_MONO]);
}

/* -- the ruler, and the figures `MD_DERIVED_SLACK` is derived from -----------------------------*/

/** One run's width off a raw advance row, used by the measurement clauses so they do not depend on
 *  the ruler they are measuring the need for. */
const widthWith = (row, word) =>
  [...word].reduce((a, ch) => a + row[ch.codePointAt(0) - ADV_CP_MIN], 0);

/** The spread of `advance / size` across `TEXT_SIZES`, as a fraction of the mean, worst code point.
 *  A face whose advances are linear in size answers ~0 and one whose are not does not. */
function sizeLinearity(family) {
  let worst = 0;
  for (let i = 0; i < ADV_CP_COUNT; i += 1) {
    const ratios = TEXT_SIZES.map((s) => ADVANCES.adv[family][s][i] / s);
    const lo = Math.min(...ratios);
    const hi = Math.max(...ratios);
    worst = Math.max(worst, (hi - lo) / ((hi + lo) / 2));
  }
  return worst;
}

{
  const mono = sizeLinearity("mono");
  const ui = sizeLinearity("ui");
  /* The clause that says why `src/bin/editor.mjs`'S argument does not carry. Its linear derivation
   * is measured on the mono rows and is exact there; the proportional rows move by a quarter of
   * their own value across the same sizes, so a prose width scaled off a neighbouring row is an
   * approximation and must be labelled one. */
  clause("the monospace advance is linear in size and the proportional one is not",
    mono < 0.0001 && ui > 0.1,
    `mono spread ${(mono * 100).toFixed(4)}%, ui spread ${(ui * 100).toFixed(2)}%`);
}

/** The committed prose this repository is wrapped from, as distinct printable-ASCII words. A real
 *  corpus and not a word list: the figure has to describe the text the viewer will meet. */
const CORPUS_FILES = ["CLAUDE.md", "docs/PROGRAMS.md", "README.md", "MILESTONES.md"];
const WORDS = (() => {
  const text = CORPUS_FILES
    .map((f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8"))
    .join("\n");
  return [...new Set(text.split(/\s+/).filter((w) => w.length > 0 && w.length < 40
    && [...w].every((c) => {
      const cp = c.codePointAt(0);
      return cp >= ADV_CP_MIN && cp <= ADV_CP_MAX;
    })))];
})();

{
  /**
   * the number `MD_DERIVED_SLACK` has to clear, measured the way a wrap actually prices text.
   *
   * For every priced size, the nearest OTHER priced row is scaled to it and every corpus word is
   * priced both ways. The worst UNDER-estimate is what matters: a word priced too wide wraps one
   * word early and costs nothing, where one priced too narrow is drawn past the column.
   *
   * The doubled case is measured too, because that is the heading case -- at a two-times display
   * scale a 24 CSS px heading is 48 surface px and the table stops at 26, so every heading is an
   * extrapolation beyond the measured range rather than an interpolation inside it.
   */
  let worstUnder = 0;
  let worstAt = "";
  const score = (family, from, to) => {
    const k = to / from;
    for (const w of WORDS) {
      const real = widthWith(ADVANCES.adv[family][to], w);
      if (!(real > 0)) continue;
      const err = (widthWith(ADVANCES.adv[family][from], w) * k - real) / real;
      if (err < worstUnder) { worstUnder = err; worstAt = `${family} ${from}->${to} ${w}`; }
    }
  };
  for (const family of ["ui", "ui-bold"]) {
    for (const to of TEXT_SIZES) {
      const near = TEXT_SIZES.filter((s) => s !== to)
        .reduce((b, s) => (Math.abs(s - to) < Math.abs(b - to) ? s : b), TEXT_SIZES[0]);
      score(family, near, to);
      const half = TEXT_SIZES.find((s) => s * 2 === to);
      if (half) score(family, half, to);
    }
  }
  const needed = 1 / (1 + worstUnder);
  clause("the slack in the view clears the worst measured under-estimate",
    md.MD_DERIVED_SLACK >= needed,
    `worst under-estimate ${(worstUnder * 100).toFixed(3)}% at ${worstAt}, `
      + `so the slack must be at least ${needed.toFixed(5)} and MD_DERIVED_SLACK is `
      + `${md.MD_DERIVED_SLACK}`);
  console.log(`  measured: ${WORDS.length} distinct corpus words from `
    + `${CORPUS_FILES.join(", ")}; worst under-estimate ${(worstUnder * 100).toFixed(3)}% `
    + `(${worstAt}); slack needed ${needed.toFixed(5)}, slack set ${md.MD_DERIVED_SLACK}`);
}

{
  /**
   * the slack actually reaching A MEASUREMENT, which is a different claim from the one above.
   *
   * The clause above says the CONSTANT is large enough. This one says the ruler APPLIES it: for
   * every unpriced size a window is likely to ask for, a corpus word must come out exactly the
   * bare linear scale times `MD_DERIVED_SLACK`.
   *
   * Asserted against the factor and not against "NOT NARROWER THAN THE LINEAR SCALE", which is
   * what an earlier draft asserted and which is a tie: with the slack set to 1 the two are equal to
   * float noise, so the clause moved by -0.000% and read as a pass or a fail by rounding.
   * `--control derived-width-has-no-slack` is what exposed it.
   */
  const ruler = md.makeRuler(ADVANCES);
  const unpriced = [19, 21, 48, 40];
  let worst = 0;
  let at = "";
  for (const size of unpriced) {
    const near = TEXT_SIZES.reduce(
      (b, s) => (Math.abs(s - size) < Math.abs(b - size) ? s : b), TEXT_SIZES[0],
    );
    for (const w of WORDS.slice(0, 2000)) {
      const want = widthWith(ADVANCES.adv.ui[near], w) * (size / near) * md.MD_DERIVED_SLACK;
      const got = ruler.width(w, size, 0);
      const err = Math.abs(got - want) / Math.max(1e-9, want);
      if (err > worst) { worst = err; at = `${size} ${w} got ${got} want ${want}`; }
    }
  }
  clause("the ruler widens a derived row by the slack and not by some other factor",
    worst < 1e-9 && md.MD_DERIVED_SLACK > 1,
    `worst disagreement ${(worst * 100).toFixed(6)}% at ${at}, `
      + `slack ${md.MD_DERIVED_SLACK}`);
  is("an unpriced size is recorded as derived rather than reported as measured",
    [...ruler.ledger.derivedSizes].sort((a, c) => a - c), [19, 21, 40, 48]);
}

{
  const ruler = md.makeRuler(ADVANCES);
  const plain = ruler.width("nn", 13, 0);
  const accented = ruler.width("\u00e9\u00e9", 13, 0);
  clause("a character outside the priced range is measured as a substitute",
    accented > 0 && Math.abs(accented - plain) < 1e-9 && ruler.ledger.substituted === 2,
    `priced ${plain}, unpriced ${accented}, substituted ${ruler.ledger.substituted}`);
}

{
  /* A ruler over A table that did not decode MUST say so, because it measures every run at zero and
   * a document laid out at zero width is a window of overlapping text with nothing saying why.
   * `src/bin/mdview.mjs` refuses on this and does not draw. */
  const dead = md.makeRuler({ adv: {} });
  is("a ruler over an undecodable table reports itself unusable",
    [dead.usable(), md.makeRuler(ADVANCES).usable()], [false, true]);
}

/* -- the layout --------------------------------------------------------------------------------*/

/** The corpus prose as a markdown document, laid out at a realistic surface size. */
function layoutOf(src, { width = 1120, scale = 2 } = {}) {
  const ruler = md.makeRuler(ADVANCES);
  const metrics = md.scaleMetrics(md.MD_METRICS, scale);
  return { laid: md.layoutDoc(blocksOf(src), { width, metrics, ruler }), metrics, ruler };
}

{
  const prose = readFileSync(new URL("../../README.md", import.meta.url), "utf8");
  const { laid, metrics } = layoutOf(prose);
  /* No run MAY end past the column it was wrapped into. A code line is excluded BY NAME and not
   * quietly: it is clipped on purpose and carries its own `over` figure, which the status band
   * reports. Excluding it silently is how a clause comes to pass over the thing it is about. */
  const over = laid.runs
    .filter((r) => !(r.marks & md.SP_CODE))
    .filter((r) => r.x + r.w > laid.left + laid.colW + 1);
  clause("no wrapped run is drawn past the column",
    over.length === 0,
    `${over.length} of ${laid.runs.length} run(s) overrun, worst `
      + `${over.reduce((n, r) => Math.max(n, r.x + r.w - laid.left - laid.colW), 0)
        .toFixed(2)} px`);
  /* A code line that DOES overrun must be reported, which is the other half of the same honesty:
   * the band counts `over`, so a clipped line is a line a reader is told about. */
  const clipped = laid.runs.filter((r) => (r.over || 0) > 0);
  clause("a code line too wide for the column carries the figure the band reports",
    clipped.every((r) => r.over === Math.max(0,
      Math.round(r.w - (laid.colW - 2 * metrics.codePadPx)))),
    `${clipped.length} clipped line(s)`);
  /* The column is the narrower of the measure and the window less its margins, and it is centred.
   * At a two-times scale the measure is 1520 surface px, so a 1120 px window is the binding
   * constraint here and the margin is what is left -- which is the case worth asserting, because a
   * clause written against the measure alone would pass only on a window nobody has. */
  const wantCol = Math.min(1120 - 2 * metrics.padPx, metrics.measurePx);
  is("the column is the narrower of the measure and the window, and is centred",
    [laid.colW, laid.left],
    [wantCol, Math.max(metrics.padPx, Math.round((1120 - wantCol) / 2))]);
}

{
  /* A scheme change MUST need no relayout, which is why the model names roles and not colours.
   * `src/bin/mdview.mjs` answers `SIGUSR1` by rebinding its palette and repainting; a layout
   * carrying rgba would have to be rebuilt, and rebuilding it is what re-wraps 15,000 lines. */
  const { laid } = layoutOf("# h\n\ntext with [a link](u) in it\n\n```\ncode\n```\n");
  const roles = new Set([...laid.runs.map((r) => r.role),
    ...laid.rects.map((r) => r.role), ...laid.rules.map((r) => r.role)]);
  clause("the layout names roles and carries no colour at all",
    laid.runs.every((r) => r.rgba === undefined) && roles.size > 1,
    `roles ${JSON.stringify([...roles].sort())}`);
  /* A LINK'S underline is drawn at the run's measured width, so the width has to be on the run.
   * Without it the program would re-measure at draw time, which is a second definition of a number
   * the wrap already produced. */
  const link = laid.runs.find((r) => r.marks & md.SP_LINK);
  clause("a link run carries the measured width its underline is drawn at",
    Boolean(link) && link.w > 0, `link=${JSON.stringify(link && link.w)}`);
}

{
  /* A code line is priced in the face it is drawn in. Priced against the proportional face its
   * `over` figure is wrong, so the band would report a clip that did not happen or miss one that
   * did. */
  const { laid, ruler } = layoutOf("```\n" + "x".repeat(60) + "\n```\n");
  const run = laid.runs.find((r) => r.marks & md.SP_CODE);
  const mono = ruler.width(run.text, run.size, DLT_MONO);
  clause("a code line is measured in the monospace face",
    Boolean(run) && Math.abs(run.w - mono) < 1e-9 && (run.flags & DLT_MONO) !== 0,
    `w=${run && run.w}, mono=${mono}, flags=${run && run.flags}`);
}

/* -- the status band ----------------------------------------------------------------------------
 *
 * The sentence is the mechanism the counters exist for. A count that is not drawn is the same as no
 * count at all, so the clause walks the counter keys rather than naming the ones a past reading
 * remembered -- `src/bin/pdfview.mjs` shipped a band that named six of its eight.
 */
{
  const { statusLine } = subjects.mdview;
  const base = { scroll: 0, height: 100, view: 1000, blocks: 3, counts: {}, why: "" };
  is("a clean document says so rather than listing zeros",
    statusLine(base), "all of it  3 block(s)  all drawn");
  const keys = ["italics", "images", "html", "references", "truncated"];
  const silent = keys.filter((k) => {
    const said = statusLine({ ...base, counts: { [k]: 1 } });
    return said === statusLine(base);
  });
  is("every counter the parse keeps reaches the band", silent, []);
  const quiet = ["clipped", "substituted", "derived"].filter((k) =>
    statusLine({ ...base, [k]: 1 }) === statusLine(base));
  is("every figure the ruler and the clip produce reaches the band", quiet, []);
  clause("a refusal replaces the notes rather than joining them",
    statusLine({ ...base, why: "ENOENT" }).endsWith("ENOENT")
      && !statusLine({ ...base, why: "ENOENT" }).includes("all drawn"),
    statusLine({ ...base, why: "ENOENT" }));
}

/* -- the contrast of a token borrowed for a second role -----------------------------------------
 *
 * `FOCUS_RING` is a RING in every other program and carries TEXT here, so it owes SC 1.4.3's 4.5
 * against the paper rather than SC 1.4.11's 3.0. A token borrowed for a second role is exactly
 * where a floor goes unchecked.
 */
{
  const abi = await import("/src/abi.mjs");
  const lum = (rgba) => {
    const ch = [(rgba >>> 24) & 255, (rgba >>> 16) & 255, (rgba >>> 8) & 255]
      .map((v) => v / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };
  const ratio = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const scored = [abi.SCHEME_LIGHT, abi.SCHEME_DARK].map((s) => {
    const p = abi.paletteFor(s);
    return { scheme: s, link: ratio(p.FOCUS_RING, p.PAPER), ink: ratio(p.INK, p.PAPER) };
  });
  clause("a link's ink clears the 4.5 text floor against the paper in both schemes",
    scored.every((r) => r.link >= 4.5),
    scored.map((r) => `scheme ${r.scheme}: link ${r.link.toFixed(2)}, ink ${r.ink.toFixed(2)}`)
      .join("; "));
}

/* -- the report ---------------------------------------------------------------------------------*/

const total = results.size;
const failed = failures.length;

if (control) {
  const declared = CONTROLS[control].moves;
  const unknown = declared.filter((d) => !results.has(d));
  if (unknown.length) {
    console.error(`STALE AS A RIG: control ${control} declares clause(s) nothing scores: `
      + `${JSON.stringify(unknown)}`);
    process.exit(2);
  }
  const held = declared.filter((d) => results.get(d) === true);
  const extra = [...results.entries()]
    .filter(([label, pass]) => !pass && !declared.includes(label))
    .map(([label]) => label);
  console.log(`control ${control}: ${CONTROLS[control].why}`);
  console.log(`  ${total} clause(s), ${failed} failed`);
  for (const f of failures) console.log(`  moved: ${f}`);
  let bad = false;
  if (held.length) {
    console.log(`  DECLARED BUT STILL PASSING: ${JSON.stringify(held)}`);
    bad = true;
  }
  if (extra.length) {
    console.log(`  MOVED BUT NOT DECLARED: ${JSON.stringify(extra)}`);
    bad = true;
  }
  if (bad) {
    console.log("  the control does not move exactly what it claims");
    process.exit(1);
  }
  console.log("  ok: every declared clause moved and every other clause held");
  process.exit(0);
}

console.log(`${total} clause(s), ${failed} failed`);
for (const f of failures) console.log(`  FAIL ${f}`);
if (failed === 0) {
  console.log("ok: the parse reads the blocks and spans a document declares, the ruler bounds "
    + "what it could not measure, the layout carries no colour, and the band names every count");
}
process.exit(failed === 0 ? 0 : 1);
