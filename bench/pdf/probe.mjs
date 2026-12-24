// Can a PDF be read without a font rasterizer, and does it say what it could not read?
//
//     node --experimental-loader ./bench/m20-verbs/loader.mjs bench/pdf/probe.mjs
//     node --experimental-loader ./bench/m20-verbs/loader.mjs bench/pdf/probe.mjs --controls
//     node --experimental-loader ./bench/m20-verbs/loader.mjs bench/pdf/probe.mjs --control NAME
//
// It needs the loader because `src/views/pdf.mjs` imports `/src/abi.mjs` by a server-absolute
// path, which is the spelling a program's module must use (`bench/m20-verbs/loader.mjs`).
//
// ── What it is pointed at ──────────────────────────────────────────────────────────────────────
//
// `src/views/pdf.mjs` itself, never a copy. The whole reason the parse is a view and not a block
// inside `src/bin/pdfview.mjs` is that a view holds no capability and so can be driven here with
// no kernel, no browser and no window -- every clause below is a total function over bytes.
//
// Two corpora, and both are needed:
//
//   1. `src/share/sample.pdf`, whose every figure comes from `scripts/mkpdf.py`. A document whose
//      content is known is the only way to assert that a POSITION is right rather than merely
//      present.
//   2. Fixtures built here, in memory, for the three structures that cannot be written legibly by
//      hand: a cross-reference STREAM with a PNG predictor, an OBJECT stream, and a subset font
//      with a `ToUnicode` CMap. `scripts/mkpdf.py` names those three as its own gap.
//
// ── What the hard clauses are asserted against ─────────────────────────────────────────────────
//
// Not the decoder's own arithmetic. The inflate is scored by round-tripping bytes that
// `node:zlib` compressed: an independent encoder is the strongest available check on a decoder,
// and a decoder scored against its own encoder agrees with itself about a format neither
// implements. The text extraction is scored against the strings `scripts/mkpdf.py` wrote, which
// no part of the parse has seen.
//
// ── The controls ───────────────────────────────────────────────────────────────────────────────
//
// Each patches `src/views/pdf.mjs` itself, in a copy that is then imported, and NO clause below
// knows which world it is in. Each declares the clause labels it must move; a run asserts that
// those moved AND that every other clause held, because a control satisfied by any failure
// verifies nothing. A needle that no longer appears exactly once is fatal rather than quiet: a
// control that patches nothing scores the healthy world as the fault world.
//
// Four of the five are defects this tree really shipped, found by reading real documents rather
// than by inspection, and each is the world before its fix.

import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { deflateSync } from "node:zlib";
import {
  DL_MAX_OPS, DOBJ_MAX_BYTES, TEXT_SIZES, encodeTextRun, textOpCount,
} from "/src/abi.mjs";


/** One encoder for the whole run. `textOpCount` takes a BYTE length and not a string: handed a
 *  string it computes `string | 0`, which is 0, and answers 1 for every run however long. */
const ENCODER = new TextEncoder();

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
  /* THE ASCII FOLD, AS IT SHIPPED. `markUnmapped` in `src/views/pdf.mjs` carries the argument for
   * its removal; this is the world where the parse replaces every character the advance table
   * cannot price.
   *
   * IT STANDS FOR THE FOLD RATHER THAN BEING IT. The real table had some sixty rows, each with its
   * own chosen stand-in -- `•` to `*`, `◦` to `o`, `—` to `--` -- and transcribing
   * them back would be a second copy of deleted code. What the clauses are about is that a
   * character is REPLACED at all, so one branch reproduces the class. A reader should know the
   * stand-ins differed; the replacement did not.
   *
   * IT MOVES THE UNMAPPED-NAME CLAUSE TOO, and the first version of this declaration said it would
   * not. The reasoning was that `�` is outside printable ASCII in both worlds and so is counted
   * 1 either way -- which is true of the COUNT and says nothing about the TEXT, and that clause
   * asserts both: under the fold the mark itself is rewritten to `?`. The gate caught it. What is
   * left of the original point is still worth having: that clause's COUNT is the half that does
   * not move, which is what makes it a clause about a glyph the document NAMES. */
  "ascii-fold": {
    needle: '  for (const ch of text) if (ch === "\\ufffd") substituted += 1;\n'
      + "  return { text, substituted };",
    replacement: '  let out = "";\n  for (const ch of text) {\n'
      + "    const cp = ch.codePointAt(0);\n"
      + "    if (cp >= 0x20 && cp <= 0x7e) { out += ch; continue; }\n"
      + '    out += "?";\n    substituted += 1;\n  }\n'
      + "  return { text: out, substituted };",
    moves: [
      "WinAnsi's high bytes reach a reader as the characters the document wrote",
      "and nothing on this page is a character the parse invented",
      "a glyph name with no mapping becomes a counted mark and never a guessed letter",
      "a real document's own bullets, dashes and arrows reach a reader unchanged",
      "...and the parse invents nothing on that page",
    ],
    why: "the parse replaces every character outside printable ASCII, so a document's own "
      + "bullets, dashes and quotation marks never reach a reader",
  },
  /* The defect as it was written. `peekToken` answers "" for anything opening with a delimiter and
   * a CMap opens with `/CIDInit`, so treating "" as the end of input returned an EMPTY map for
   * every conforming CMap. Measured on a real statement: 0 entries parsed, 484 invented characters
   * on one page. */
  "cmap-stops-at-a-name": {
    needle: "    p.skipWs();\n    if (p.at >= bytes.length) break;\n    const before = p.at;\n"
      + "    const tok = p.peekToken();\n    if (tok === \"beginbfchar\") {",
    replacement: "    const before = p.at;\n    const tok = p.peekToken();\n"
      + "    if (tok === \"\") break;\n    if (tok === \"beginbfchar\") {",
    /* `a font with a map is not blind` is declared because with no map parsed the font IS blind,
     * which is this defect's whole consequence rather than a side effect of the patch. */
    /* The two Resume clauses are declared because that document's fonts are subsets WITH
     * `ToUnicode` maps, so a CMap parser that returns nothing takes its `◦`, `–` and `→`
     * with it -- a real consequence and not a side effect of the patch. **`•` SURVIVES at its
     * full 5**, which is the informative half: the two bullet levels come from different fonts,
     * and the top-level one is reached by a base encoding that needs no CMap. */
    moves: ["a subset font's codes become its own letters", "a ToUnicode CMap maps every bfchar",
      "a bfrange increments only the last unit", "a font with a map is not blind",
      "a real document's own bullets, dashes and arrows reach a reader unchanged",
      "...and the parse invents nothing on that page"],
    why: "a CMap that opens with a name parses to nothing, so a subset font reads as glyph ids",
  },
  /* The second half of the same defect: with no map, a glyph index was read as a code point, so
   * glyph 65 drew as `A` on no evidence at all. */
  "blind-font-invents-letters": {
    /* One line, and it is the pivot. The first form of this control patched `charsOf`'s blind
     * branch, which moved nothing: the decision to draw a bar is in `show`, which keys on
     * `font.blind`, so the bars were still emitted and only their text changed. A control that
     * patches a SUBSET of a derived quantity is indistinguishable from the fix (`CLAUDE.md`).
     * Clearing the flag itself restores the whole pre-fix world -- `charsOf` falls through to
     * reading a glyph index as a code point, and `show` emits a text run. */
    needle: "  font.blind = font.twoByte && !font.toUnicode;",
    replacement: "  font.blind = false;",
    /* `a font with a map is not blind` is deliberately NOT declared: it asserts `blind === false`
     * and the patch sets exactly that, so it holds in both worlds. Declaring it would make the
     * control refuse a run that behaved correctly. */
    moves: ["a font with no map draws bars and never letters",
      "a bar is as wide as the text it stands for"],
    why: "a glyph index is drawn as though it were a character",
  },
  /* The ceiling that turns "these bytes are not deflate" into a refusal instead of a 4.8 GB
   * allocation. Measured on a real encrypted file. */
  "no-inflate-ceiling": {
    needle: "    if (len + need > limit) return false;",
    /* The guard is turned into a RAISE rather than deleted, because deleting it alone is not
     * the no-ceiling world: `size = Math.min(limit, size * 2)` below would then spin forever
     * at `size === limit`, and a control that hangs reports nothing. Lifting `limit` makes
     * both the guard and the cap inoperative from one line. */
    replacement: "    if (len + need > limit) limit = Number.MAX_SAFE_INTEGER;",
    moves: ["noise is refused rather than inflated without bound"],
    why: "a stream that is not deflate decodes until the allocator fails",
  },
  /* A refusal path that left a field unset, so a correct refusal arrived at the caller as a
   * TypeError. Measured on a 360,960,207 byte file. */
  "refusal-forgets-its-fields": {
    needle: "    this.pageRefs = [];\n    this.root = null;",
    replacement: "    this.root = null;",
    moves: ["an oversized file is refused with a document a caller can still read"],
    why: "a refused parse returns an object whose pageRefs is undefined",
  },
  /* The predictor every cross-reference stream in the wild is written with. Without it the table
   * that says where every object is reads as noise, and the file falls through to the scan -- which
   * still FINDS the pages, which is exactly why this needs its own clause: the document opens, and
   * only `route` says it should not have had to. */
  "no-png-predictor": {
    /* The PNG filters alone, which is what this control is NAMED for. Short-circuiting
     * `unpredict` entirely also disabled the TIFF predictor and so moved a clause the control did
     * not declare -- the gate refused the run, correctly. Forcing every PNG filter to behave as
     * `None` is the narrower world and leaves TIFF untouched. */
    needle: "      if (type === 0) v = raw;",
    replacement: "      if (true) v = raw;",
    /* Only the table clause. The object-stream clause is deliberately NOT declared: with the
     * offsets wrong the scan recovers the objects and the page still reads, which is the recovery
     * path working rather than this control reaching further. `no-object-streams` is the control
     * that owns that clause. */
    /* The Resume's character clause is declared because that document is a 1.5 file whose own
     * cross-reference stream carries a PNG predictor: with the predictor gone its objects are not
     * found and the page yields NO text at all, every mark counting 0. Its companion clause --
     * that the parse invents nothing -- deliberately HOLDS, and the asymmetry is the reading: a
     * page with no characters substitutes none either, so "nothing was invented" is true of an
     * empty page and only the positive count can tell the two apart. */
    moves: ["a cross-reference stream is read through its table, not by scanning",
      "a real document's own bullets, dashes and arrows reach a reader unchanged"],
    why: "a predicted cross-reference stream decodes to noise",
  },
  /* The guard that refuses an encrypted document's streams before a filter sees them. */
  /* The compressed-object path itself. An object inside an object stream appears nowhere in the
   * file as `N 0 obj`, so the scan cannot recover it -- which is what makes this clause the one
   * reading that is really about object streams. */
  "no-object-streams": {
    needle: "    this.loadedStreams.add(num);",
    replacement: "    this.loadedStreams.add(num);\n    return;",
    /* Both clauses, and the coupling is the fixture's rather than an over-reach: the CATALOG is
     * itself one of the three objects the stream holds, so a stream that never unpacks leaves the
     * document with no root and sends `parseDocument` to the scan looking for one. */
    /* The Resume's character clause joins them for the same reason one level out: that document
     * keeps its own objects in object streams, so a stream that never unpacks leaves it with no
     * page 1 and every mark counting 0. It is the third control a real document in the corpus
     * reached further -- all three because the Resume is a modern 1.5 file and exercises the
     * cross-reference stream, the PNG predictor, the object streams and the subset fonts at once,
     * where `src/share/sample.pdf` is hand-built to isolate one structure per page. */
    moves: ["an object stream yields the objects it holds",
      "a cross-reference stream is read through its table, not by scanning",
      "a real document's own bullets, dashes and arrows reach a reader unchanged"],
    why: "an object stream is never unpacked, so the objects it holds are unreachable",
  },
  /* The world a critic found: 90 and 270 with each other's x component, which composes with the y
   * flip into a REFLECTION rather than a rotation. One line, and it is the whole defect. */
  "mirrored-rotation": {
    needle: "    if (fit.rotate === 90) return [sx + v, sy + u];",
    replacement: "    if (fit.rotate === 90) return [sx + (h - v), sy + u];",
    moves: ["every rotation is a rotation and not a reflection",
      "a quarter turn clockwise puts the page's top edge on the right"],
    why: "a quarter-turned page is drawn mirrored",
  },
  /* ...and the arm that read an empty `lastToken` as the end of the stream, so a junk delimiter
   * discarded everything after it on the page. */
  "stray-ends-the-page": {
    needle: "      if (p.at === before || p.at >= bytes.length) break;",
    replacement: "      if (op === \"\" || p.at >= bytes.length) break;",
    moves: ["a stray delimiter is stepped over and counted, not read as the end of the page"],
    why: "a stray delimiter is read as the end of the content stream",
  },
  /* ...and the fallback that drew a letter for a glyph name the document had said was something
   * else. */
  "guess-an-unnamed-glyph": {
    needle: "  if (font.unknownNames.has(code)) return \"\\ufffd\";",
    replacement: "  if (false) return \"\\ufffd\";",
    moves: ["a glyph name with no mapping becomes a counted mark and never a guessed letter"],
    why: "a glyph name this tree cannot resolve falls through to the base encoding",
  },
  /* The world that shipped: a TJ adjustment moved only the END position, so the glyphs after a
   * positioning jump were drawn back at the run's origin. One line. */
  "tj-offset-moves-only-the-end": {
    needle: "        if (gap >= state.size * TJ_BREAK_EM) flush();",
    replacement: "        if (false) flush();",
    moves: ["a small TJ adjustment kerns and a large one positions"],
    why: "a positioning jump inside a TJ array does not move the glyphs after it",
  },
  /* The world the reader reported: a glyph scaled by the ROUNDED `DL_TEXT` size, so the same
   * document renders differently at different window sizes. One line. */
  "scale-by-the-rounded-size": {
    needle: "      emScale: t.size * fit.scale,",
    replacement: "      emScale: Math.max(1, Math.round(t.size * fit.scale)),",
    moves: ["a page lays out identically at two window sizes"],
    why: "a glyph is scaled by the integer size the display list takes, so a resize re-lays it",
  },
  /* The world the reader reported second: the whole page bounded against the data BUDGET rather
   * than one strip against one object, so any window past a postcard drew no bitmap at all and
   * every run reverted to the shell's typeface. One line. */
  "budget-bounds-the-page": {
    /* `stripPlan` MOVED TO `src/abi.mjs` when `src/bin/img.mjs` came to need the same cut, so this
     * control patches that file now. The clause below calls `abi.stripPlan` for exactly this
     * reason: a control that patched the ABI while the clause read the PROGRAM'S copy would be a
     * control that bit nothing, and `loadSubjects` hands the patched module back under `abi`. */
    file: "src/abi.mjs",
    needle: "    fits: w > 0 && h > 0 && stripBytes <= DOBJ_MAX_BYTES,",
    replacement: "    fits: w > 0 && h > 0 && w * h * 4 <= 8388608,",
    moves: ["every window a reader can make still gets a page bitmap"],
    why: "the whole page is bounded by the data budget, so a normal window gets no bitmap",
  },
  "decrypts-anyway": {
    needle: "  if (doc && doc.encrypted) {",
    replacement: "  if (false) {",
    moves: ["an encrypted document is refused by name"],
    why: "an encrypted stream is handed to the filters as though it were data",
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
 * `file` on a control names which subject it patches, defaulting to the parse. The program is a
 * subject too because `stripPlan` is in it -- a total function over two numbers, exported for
 * exactly that reason -- and a control that could only reach the view could not reach the defect
 * that put every normal window back on the shell's typeface.
 *
 * A patched copy keeps its server-absolute imports, so the loader resolves them exactly as it does
 * for the real file. A rewritten import would be testing a rewritten copy.
 */
async function loadSubjects() {
  const real = {
    pdf: await import("/src/views/pdf.mjs"),
    pdfview: await import("/src/bin/pdfview.mjs"),
    // THE ABI IS A SUBJECT because `stripPlan` is in it: a total function over two numbers, which
    // is what lets a clause call it directly and a control patch the one line it turns on.
    abi: await import("/src/abi.mjs"),
  };
  if (!control) return real;
  const c = CONTROLS[control];
  if (!c) {
    console.error(`no such control ${control}; have ${Object.keys(CONTROLS).join(", ")}`);
    process.exit(2);
  }
  const rel = c.file || "src/views/pdf.mjs";
  const src = new URL(`../../${rel}`, import.meta.url);
  const text = readFileSync(src, "utf8");
  const hits = text.split(c.needle).length - 1;
  if (hits !== 1) {
    console.error(`STALE AS A RIG: control ${control} needs its needle exactly once in `
      + `${rel} and found ${hits}.\n  needle: ${JSON.stringify(c.needle)}`);
    process.exit(2);
  }
  const dir = mkdtempSync(join(tmpdir(), "webos-pdf-control-"));
  const out = join(dir, rel.split("/").pop());
  writeFileSync(out, text.replace(c.needle, c.replacement));
  const patched = await import(`file://${out}`);
  if (rel.endsWith("pdfview.mjs")) return { ...real, pdfview: patched };
  if (rel.endsWith("abi.mjs")) return { ...real, abi: patched };
  return { ...real, pdf: patched };
}

const subjects = await loadSubjects();
const pdf = subjects.pdf;
const pdfview = subjects.pdfview;
const abi = subjects.abi;

/* ── scoring ──────────────────────────────────────────────────────────────────────────────────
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

/* ── fixtures ─────────────────────────────────────────────────────────────────────────────────*/

const enc = (s) => Uint8Array.from(Buffer.from(s, "latin1"));
const cat = (...parts) => {
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

/** A PDF assembled from object bodies, with a classic table. `bodies` is 1-indexed by position. */
function buildClassic(bodies, trailerExtra = "") {
  let text = "%PDF-1.4\n";
  const offsets = [];
  bodies.forEach((body, i) => {
    offsets.push(text.length);
    text += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = text.length;
  text += `xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) text += `${String(off).padStart(10, "0")} 00000 n \n`;
  text += `trailer\n<< /Size ${bodies.length + 1} /Root 1 0 R${trailerExtra} >>\n`
    + `startxref\n${xrefAt}\n%%EOF\n`;
  return enc(text);
}

/** The PNG `Up` filter applied to rows of `rowLen`, which is predictor 12 -- what every real
 *  cross-reference stream is written with. The probe ENCODES here so the view has to decode. */
function pngUpEncode(rows, rowLen) {
  const out = [];
  let prior = new Uint8Array(rowLen);
  for (const row of rows) {
    out.push(2);
    for (let i = 0; i < rowLen; i += 1) out.push((row[i] - prior[i]) & 0xff);
    prior = Uint8Array.from(row);
  }
  return Uint8Array.from(out);
}

/**
 * A PDF 1.5 file: a cross-reference STREAM with predictor 12, and an OBJECT stream holding the
 * catalog, the page tree and the page.
 *
 * Written by hand here rather than by `scripts/mkpdf.py` because the content IS a byte table --
 * there is nothing a reader of the script could check by eye, which is that script's own stated
 * reason for leaving these three structures to a probe.
 */
function buildModern() {
  /* Every object but the cross-reference stream is written UNCOMPRESSED, and the xref stream is
   * written LAST. That is what makes the offsets in the table correct: a byte offset recorded
   * before a compressed payload is spliced in is an offset into a file that no longer exists, and
   * the first form of this fixture did exactly that -- every object was found by scanning and the
   * clause about the table was scored over a file whose table pointed nowhere.
   *
   * The predictor is still exercised, because the TABLE is the compressed and predicted stream and
   * the table is what the clause is about. */
  /* The three objects the stream holds, and the pair list that addresses them. The offsets are
   * DERIVED from the strings rather than typed beside them: a hand-kept offset is a second
   * definition of a position the string already fixes, and the first form of this fixture had all
   * three wrong, which the parse reported as a file with no catalog. */
  const held = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 200 100] >>",
    "<< /Type /Page /Parent 2 0 R /Contents 5 0 R /Resources << /Font << /F1 6 0 R >> >> >>",
  ];
  const objs = held.join(" ");
  let cursor = 0;
  const pairs = held.map((body, i) => {
    const at = cursor;
    cursor += body.length + 1;
    return `${i + 1} ${at}`;
  });
  const inner = pairs.join(" ");
  const first = inner.length + 1;
  const bodies = `${inner}\n${objs}`;

  const content = "BT /F1 12 Tf 1 0 0 1 20 50 Tm (Modern) Tj ET";
  let text = "%PDF-1.5\n";
  const at = {};
  const push = (num, head, body) => {
    at[num] = text.length;
    text += `${num} 0 obj\n${head}`;
    if (body !== null) text += `stream\n${body}\nendstream\n`;
    text += "endobj\n";
  };
  push(7, `<< /Type /ObjStm /N 3 /First ${first} /Length ${bodies.length} >>\n`, bodies);
  push(5, `<< /Length ${content.length} >>\n`, content);
  push(6, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\n", null);

  const xrefAt = text.length;
  at[4] = xrefAt;
  /** One row per object under `/W [1 2 1]`: type, then a two-byte field, then one byte. Type 1 is
   *  an offset, type 2 is a position inside object stream 7. */
  const row = (type, f2, f3) => Uint8Array.from([type, (f2 >> 8) & 0xff, f2 & 0xff, f3]);
  const rows = [
    row(0, 0, 255),
    row(2, 7, 0),
    row(2, 7, 1),
    row(2, 7, 2),
    row(1, at[4], 0),
    row(1, at[5], 0),
    row(1, at[6], 0),
    row(1, at[7], 0),
  ];
  const xrefPacked = new Uint8Array(deflateSync(Buffer.from(pngUpEncode(rows, 4))));
  const head = `4 0 obj\n<< /Type /XRef /Size 8 /W [1 2 1] /Root 1 0 R `
    + `/Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 4 >> `
    + `/Length ${xrefPacked.length} >>\nstream\n`;
  return cat(
    enc(text + head),
    xrefPacked,
    enc(`\nendstream\nendobj\nstartxref\n${xrefAt}\n%%EOF\n`),
  );
}

/** A subset font with a `ToUnicode` CMap: the structure that makes a modern word processor's
 *  output readable at all, and the one `cmap-stops-at-a-name` destroys. */
function buildSubset() {
  const cmap = [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CMapName /Adobe-Identity-UCS def",
    "/CMapType 2 def",
    "1 begincodespacerange",
    "<0000> <FFFF>",
    "endcodespacerange",
    "2 beginbfchar",
    "<0003> <0048>",
    "<0004> <0069>",
    "endbfchar",
    "1 beginbfrange",
    "<0010> <0012> <0041>",
    "endbfrange",
    "endcmap",
    "CMapName currentdict /CMap defineresource pop",
    "end",
    "end",
  ].join("\n");
  const content = "BT /F1 10 Tf 1 0 0 1 10 40 Tm "
    + "<0003000400100011> Tj ET";
  const bodies = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 200 100] >>",
    "<< /Type /Page /Parent 2 0 R /Contents 4 0 R "
      + "/Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type0 /BaseFont /ABCDEF+Subset /Encoding /Identity-H "
      + "/DescendantFonts [7 0 R] /ToUnicode 6 0 R >>",
    `<< /Length ${cmap.length} >>\nstream\n${cmap}\nendstream`,
    "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /ABCDEF+Subset /DW 500 "
      + "/W [3 [600 600] 16 [600 600 600]] >>",
  ];
  return buildClassic(bodies);
}

/** The same file with its `ToUnicode` removed, which is the document that names no characters. */
function buildBlind() {
  const content = "BT /F1 10 Tf 1 0 0 1 10 40 Tm <0003000400100011> Tj ET";
  const bodies = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 200 100] >>",
    "<< /Type /Page /Parent 2 0 R /Contents 4 0 R "
      + "/Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type0 /BaseFont /ABCDEF+Subset /Encoding /Identity-H "
      + "/DescendantFonts [6 0 R] >>",
    "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /ABCDEF+Subset /DW 500 "
      + "/W [3 [600 600] 16 [600 600 600]] >>",
  ];
  return buildClassic(bodies);
}

/* ── the shipped document, whose figures are `scripts/mkpdf.py`'s ─────────────────────────────*/

const SAMPLE = new Uint8Array(readFileSync(new URL("../../src/share/sample.pdf", import.meta.url)));
/** Every expectation about the shipped file, taken from `scripts/mkpdf.py` and not from a run of
 *  this parse. A figure read back out of the subject is a figure the subject cannot fail. */
const SAMPLE_FACTS = Object.freeze({
  version: "1.4",
  pages: 3,
  pageW: 612,
  pageH: 792,
  margin: 72,
  titleSize: 24,
  title: "Reading a PDF in web-os",
  rotateOnPage3: 90,
  curvesOnPage3: 1,
  formText: "inside a form XObject",
  fontsOnPage2: ["Helvetica-Bold", "Helvetica"],
  kerned: "Kerned by TJ offsets.",
});

/* ── inflate, against an independent encoder ──────────────────────────────────────────────────*/

{
  // Three shapes a deflate stream can take: incompressible (stored), highly repetitive (long
  // copies), and ordinary text (dynamic Huffman). One payload would exercise one path.
  const random = new Uint8Array(40000);
  let seed = 12345;
  for (let i = 0; i < random.length; i += 1) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    random[i] = (seed >>> 16) & 0xff;
  }
  const repeated = new Uint8Array(40000).fill(0x41);
  const prose = enc("the quick brown fox ".repeat(2000));
  const cases = [["random", random], ["repeated", repeated], ["prose", prose]];
  const mismatches = [];
  for (const [name, payload] of cases) {
    const packed = new Uint8Array(deflateSync(Buffer.from(payload)));
    const got = pdf.flateDecode(packed);
    if (!got.ok) { mismatches.push(`${name}: ${got.why}`); continue; }
    if (got.out.length !== payload.length) {
      mismatches.push(`${name}: ${got.out.length} bytes for ${payload.length}`);
      continue;
    }
    for (let i = 0; i < payload.length; i += 1) {
      if (got.out[i] !== payload[i]) { mismatches.push(`${name}: byte ${i}`); break; }
    }
  }
  is("inflate reproduces what an independent encoder compressed", mismatches, []);

  // Raw deflate with no zlib wrapper, which files in the wild carry.
  const rawPacked = new Uint8Array(deflateSync(Buffer.from(enc("raw")), { raw: true }));
  const raw = pdf.flateDecode(rawPacked);
  is("a stream with no zlib header is still inflated",
    [raw.ok, Buffer.from(raw.out).toString("latin1")], [true, "raw"]);

  /*
   * The ceiling, exercised by a stream that really does pass it.
   *
   * Random bytes do not test this, and the first form of this clause used them. Noise meets an
   * invalid Huffman code within a few hundred bits and is refused for THAT reason, so the clause
   * passed in a world with no ceiling at all -- the control `no-inflate-ceiling` is what showed it,
   * by moving nothing. What reaches the ceiling is a VALID stream whose output is larger than the
   * limit, which is what an encrypted stream's accidental run looks like from here and what a zip
   * bomb is on purpose.
   *
   * The refusal must also be a refusal and not a crash: the allocation is capped, so the bound is
   * reported through `ok` rather than thrown at a caller who cannot tell it from a parser fault.
   */
  const bomb = new Uint8Array(deflateSync(Buffer.from(new Uint8Array(1 << 20))));
  const capped = pdf.flateDecode(bomb, 1 << 16);
  clause("noise is refused rather than inflated without bound",
    capped.ok === false && capped.out.length <= (1 << 16) && capped.why.includes("ceiling"),
    `ok=${capped.ok} out=${capped.out.length} why=${capped.why}`);

  // And the same stream under a limit it fits in, so the clause above is about the CEILING and not
  // about this payload being undecodable.
  const roomy = pdf.flateDecode(bomb, 1 << 21);
  clause("and the same stream decodes whole when the ceiling allows it",
    roomy.ok === true && roomy.out.length === (1 << 20),
    `ok=${roomy.ok} out=${roomy.out.length} why=${roomy.why}`);

  // Bytes that are not deflate are refused too, by whatever guard meets them first. The clause is
  // that nothing throws: a caller must be able to tell a bad stream from a broken parser.
  const noise = new Uint8Array(4096);
  for (let i = 0; i < noise.length; i += 1) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    noise[i] = (seed >>> 16) & 0xff;
  }
  let threw = "";
  let refused = null;
  try {
    refused = pdf.inflateRaw(noise, 0, 1 << 16);
  } catch (e) {
    threw = (e && e.message) || String(e);
  }
  clause("bytes that are not deflate are refused without throwing",
    threw === "" && refused !== null && refused.ok === false,
    threw ? `it threw ${threw}` : `ok=${refused && refused.ok}`);
}

/* ── the other filters ────────────────────────────────────────────────────────────────────────*/

{
  const hex = pdf.asciiHexDecode(enc("48656C6C6F>"));
  is("ASCIIHexDecode reads a whole string",
    [hex.ok, Buffer.from(hex.out).toString("latin1")], [true, "Hello"]);
  const odd = pdf.asciiHexDecode(enc("4>"));
  is("ASCIIHexDecode pads an odd final digit with zero",
    [odd.ok, Array.from(odd.out)], [true, [0x40]]);
  const rl = pdf.runLengthDecode(Uint8Array.from([2, 0x61, 0x62, 0x63, 254, 0x7a, 128]));
  is("RunLengthDecode reads a literal run and a repeat",
    [rl.ok, Buffer.from(rl.out).toString("latin1")], [true, "abczzz"]);
  // The expected string is what an independent base-85 decoder answers for these digits, not what
  // this one does: the first form of this clause asserted a remembered string and failed over a
  // CORRECT decoder.
  const a85 = pdf.ascii85Decode(enc("87cURD]i,\"Ebo80~>"));
  is("ASCII85Decode reads a whole group",
    [a85.ok, Buffer.from(a85.out).toString("latin1")], [true, "Hello World!"]);
  const z = pdf.ascii85Decode(enc("z~>"));
  is("ASCII85Decode expands z to four zero bytes",
    [z.ok, Array.from(z.out)], [true, [0, 0, 0, 0]]);

  // The TIFF predictor, whose inverse is a running sum. Encoded here so the view decodes.
  const tiff = pdf.unpredict(Uint8Array.from([1, 1, 1, 1]), {
    predictor: 2, colors: 1, bpc: 8, columns: 4,
  });
  is("the TIFF predictor accumulates along a row",
    [tiff.ok, Array.from(tiff.out)], [true, [1, 2, 3, 4]]);
}

/* ── the shipped document ─────────────────────────────────────────────────────────────────────*/

const sample = pdf.parseDocument(SAMPLE);
is("the shipped document reports its own version and page count",
  [sample.version, sample.pageRefs.length, sample.route],
  [SAMPLE_FACTS.version, SAMPLE_FACTS.pages, "xref"]);
is("the shipped document raises no warning", sample.warnings, []);

const page1 = pdf.readPage(sample, 0);
is("page 1 is read, at the size the script wrote",
  [page1.ok, page1.box.w, page1.box.h],
  [true, SAMPLE_FACTS.pageW, SAMPLE_FACTS.pageH]);

{
  // The title: its text, its size and its position, all three against `scripts/mkpdf.py`. Its
  // presence alone would pass for a run placed anywhere at any size.
  const title = page1.model.texts.find((t) => t.text === SAMPLE_FACTS.title);
  clause("the title is drawn where the script put it, at the size it chose",
    Boolean(title)
      && Math.abs(title.size - SAMPLE_FACTS.titleSize) < 0.01
      && Math.abs(title.x - SAMPLE_FACTS.margin) < 0.01
      && Math.abs(title.y - (SAMPLE_FACTS.pageH - SAMPLE_FACTS.margin)) < 0.01,
    title ? `size ${title.size} at ${title.x},${title.y}` : "there is no such run");

  const lines = pdf.textLines(page1.model);
  clause("the first line of text is the title", lines[0] === SAMPLE_FACTS.title,
    `first line is ${JSON.stringify(lines[0])}`);
  /* The WHOLE line, and the spaces in it are the assertion.
   *
   * A clause testing only that the three words are present cannot fail for the defect it names: an
   * engine that parses the array and applies every offset as zero returns `KernedbyTJoffsets.` and
   * passes it. The gaps ARE the offsets -- `scripts/mkpdf.py` writes -400, -400 and -1200 and
   * nothing else puts a space between those words -- so the string with its spaces is what tells
   * the two worlds apart. A critic found it, and `SAMPLE_FACTS.kerned` was already the right
   * expectation sitting unread. */
  clause("a TJ array's words survive its kerning offsets",
    lines.some((l) => l.trim() === SAMPLE_FACTS.kerned),
    `no line reads ${JSON.stringify(SAMPLE_FACTS.kerned)}; lines: `
      + `${JSON.stringify(lines.slice(-3))}`);

  /* The WinAnsi high bytes. `scripts/mkpdf.py` writes 0x93, 0x94 and 0x97, which are a left
   * double quote, a right one and an em dash -- none of which Latin-1 has at those positions, so
   * the line is the gate on `charsOf`'s WinAnsi table and on nothing else.
   *
   * THESE ASSERTED `""--` UNTIL THE ASCII FOLD WAS REMOVED, and that pair of clauses is why the
   * fold survived this long: they read as a careful measurement of a correct behaviour. What they
   * actually pinned was a rule about `advanceWidth`'s range that nothing on this path consults --
   * measured on a reader's own resume at 19 nested bullets drawn as `o`. `markUnmapped` in
   * `src/views/pdf.mjs` carries the argument. */
  const high = lines.find((l) => l.includes("WinAnsi bytes follow"));
  clause("WinAnsi's high bytes reach a reader as the characters the document wrote",
    Boolean(high) && high.includes("\u201c\u201d\u2014"),
    `the line reads ${JSON.stringify(high)}`);
  clause("and nothing on this page is a character the parse invented",
    page1.model.substituted === 0,
    `substituted is ${page1.model.substituted}`);

  // The rule under the title is a thin filled rectangle, and a thin rectangle is a rule.
  clause("a rectangle thinner than the rule ceiling is drawn as a line",
    page1.model.lines.length === 1 && page1.model.rects.length === 0,
    `${page1.model.lines.length} line(s) and ${page1.model.rects.length} rect(s)`);
}

const page2 = pdf.readPage(sample, 1);
{
  is("page 2 names both of its fonts", page2.model.fonts, SAMPLE_FACTS.fontsOnPage2);
  clause("the table's header band is a rectangle and its rules are lines",
    page2.model.rects.length === 1 && page2.model.lines.length === 5,
    `${page2.model.rects.length} rect(s), ${page2.model.lines.length} line(s)`);
  const head = page2.model.texts.find((t) => t.text === "Operator");
  clause("a bold font is carried onto the run that uses it",
    Boolean(head) && head.bold === true,
    head ? `bold is ${head.bold}` : "there is no Operator run");
}

const page3 = pdf.readPage(sample, 2);
{
  is("page 3 reports its own rotation", page3.rotate, SAMPLE_FACTS.rotateOnPage3);
  is("a curve is counted and not drawn",
    [page3.model.dropped.curves, pdf.droppedTotal(page3.model)],
    [SAMPLE_FACTS.curvesOnPage3, SAMPLE_FACTS.curvesOnPage3]);
  clause("a form XObject's own text is read, under the form's matrix",
    page3.model.texts.some((t) => t.text === SAMPLE_FACTS.formText),
    `the page's runs are ${JSON.stringify(page3.model.texts.map((t) => t.text))}`);
}

is("there is no page 4", [pdf.readPage(sample, 3).ok, pdf.readPage(sample, 3).why],
  [false, "there is no page 4"]);

/* ── layout: points to surface pixels ─────────────────────────────────────────────────────────*/

{
  const view = { w: 300, h: 400 };
  const fit = pdf.fitPage(page1.box, view, { zoom: 0, rotate: 0 });
  /* A fit is the limiting axis, and WHICH axis limits is derived from the page and the box rather
   * than asserted from memory: 612x792 in 300x400 is limited by the WIDTH (0.490 against 0.505),
   * and the first form of this clause asserted the height and failed over correct arithmetic. The
   * clause is that the scale is the smaller ratio AND that the slack goes on the other axis. */
  const byW = view.w / SAMPLE_FACTS.pageW;
  const byH = view.h / SAMPLE_FACTS.pageH;
  const limitsOnWidth = byW < byH;
  clause("a fit scales by the limiting axis and centres the other",
    Math.abs(fit.scale - Math.min(byW, byH)) < 1e-9
      && (limitsOnWidth ? fit.x === 0 && fit.y > 0 : fit.y === 0 && fit.x > 0),
    `scale ${fit.scale} at ${fit.x},${fit.y}; width limits: ${limitsOnWidth}`);

  const placed = pdf.layoutPage(page1.model, page1.box, fit, { view });
  const title = placed.texts.find((t) => t.text === SAMPLE_FACTS.title);
  // The y flip, asserted against the arithmetic the flip is OF rather than against a remembered
  // pixel: a baseline at user-space y becomes a top edge at (boxTop - y) * scale, less the ascent.
  const wantTop = Math.round(
    fit.y + (page1.box.h - (SAMPLE_FACTS.pageH - SAMPLE_FACTS.margin)) * fit.scale
    - Math.round(SAMPLE_FACTS.titleSize * fit.scale) * pdf.ASCENT_RATIO,
  );
  clause("a baseline in user space becomes a top edge in surface space",
    Boolean(title) && Math.abs(title.y - wantTop) <= 1,
    title ? `top is ${title.y}, want about ${wantTop}` : "the title was not placed");

  // A rotation of 180 must move the title to the other corner. The clause is about the quadrant,
  // because a matrix that is wrong for one rotation is right for the others.
  const flipped = pdf.layoutPage(page1.model, page1.box, pdf.fitPage(page1.box, view, {
    zoom: 0, rotate: 180,
  }), { view });
  const after = flipped.texts.find((t) => t.text === SAMPLE_FACTS.title);
  clause("a 180 degree rotation puts the title in the opposite corner",
    Boolean(title) && Boolean(after) && after.x > title.x && after.y > title.y,
    after ? `${title.x},${title.y} became ${after.x},${after.y}` : "the title was not placed");

  /*
   * Every rotation is a rotation, and the test is the DETERMINANT of the placement.
   *
   * The y flip from PDF space to surface space is a reflection, so the unrotated case has
   * determinant -1 and composing a real rotation with it must leave it there. A sign of +1 is a
   * MIRRORED page -- legible enough to be missed, and wrong in the one direction a reader would not
   * think to check. Both the 90 and the 270 branch were +1: their x components were each other's.
   * The quadrant clause below is not enough on its own, which is why this one exists -- a
   * reflection can put a corner in the right quadrant.
   *
   * A critic found it. Measured, before and after, on this page.
   */
  const dets = {};
  for (const rotate of [0, 90, 180, 270]) {
    const rfit = pdf.fitPage(page1.box, view, { zoom: 1, rotate });
    const probeModel = {
      texts: [
        { x: page1.box.x, y: page1.box.y, size: 10, text: "O", rgba: 0, clip: null },
        { x: page1.box.x + 1, y: page1.box.y, size: 10, text: "X", rgba: 0, clip: null },
        { x: page1.box.x, y: page1.box.y + 1, size: 10, text: "Y", rgba: 0, clip: null },
      ],
      rects: [], lines: [], bars: [], images: [],
    };
    const pts = Object.fromEntries(
      pdf.layoutPage(probeModel, page1.box, rfit, {}).texts.map((t) => [t.text, t]),
    );
    dets[rotate] = (pts.X.x - pts.O.x) * (pts.Y.y - pts.O.y)
      - (pts.Y.x - pts.O.x) * (pts.X.y - pts.O.y);
  }
  is("every rotation is a rotation and not a reflection",
    [dets[0] < 0, dets[90] < 0, dets[180] < 0, dets[270] < 0], [true, true, true, true]);

  /* ...and which way each one turns, which a determinant cannot say. A quarter turn clockwise puts
   * the page's TOP edge on the display's RIGHT, and a counter-clockwise one puts it on the left. */
  const corner = (rotate, x, y) => {
    const rfit = pdf.fitPage(page1.box, view, { zoom: 1, rotate });
    const m = { texts: [{ x, y, size: 10, text: "C", rgba: 0, clip: null }],
      rects: [], lines: [], bars: [], images: [] };
    return pdf.layoutPage(m, page1.box, rfit, {}).texts[0];
  };
  const topY = page1.box.y + page1.box.h - 1;
  const botY = page1.box.y + 1;
  clause("a quarter turn clockwise puts the page's top edge on the right",
    corner(90, page1.box.x + 1, topY).x > corner(90, page1.box.x + 1, botY).x,
    `top at x=${corner(90, page1.box.x + 1, topY).x}, `
      + `bottom at x=${corner(90, page1.box.x + 1, botY).x}`);
  clause("and a quarter turn the other way puts it on the left",
    corner(270, page1.box.x + 1, topY).x < corner(270, page1.box.x + 1, botY).x,
    `top at x=${corner(270, page1.box.x + 1, topY).x}, `
      + `bottom at x=${corner(270, page1.box.x + 1, botY).x}`);

  /*
   * The same page lays out the same way at any window size.
   *
   * This is the reader's complaint that started it: resizing the window changed the rendering,
   * which a page must never do -- only its scale may change. The reading divides every figure by
   * the fit, which puts both layouts back into POINTS, where two renderings of one page must
   * agree exactly.
   *
   * The two fields are the two halves of a glyph's placement. `emScale` is what the outline is
   * scaled by, and it must come back to the document's own size in points; the last pen offset is
   * where the run's final glyph sits, and it must come back to the same point. Both are measured,
   * not rounded: `size` is the integer `DL_TEXT` takes and quantised a 9.96 pt run to 9.54 at one
   * window and 10.12 at another -- 0.58 pt on every run of a real page, which is what the reader
   * was seeing.
   */
  const twice = [{ w: 548, h: 664 }, { w: 1100, h: 1330 }].map((v) => {
    const f = pdf.fitPage(page1.box, v, { zoom: 0, rotate: 0 });
    return pdf.layoutPage(page1.model, page1.box, f, { view: v }).texts.map((t) => ({
      em: t.emScale / f.scale,
      pen: (t.baseX + (t.offsets[t.offsets.length - 1] || 0) * t.unitScale - f.x) / f.scale,
    }));
  });
  let worstEm = 0;
  let worstPen = 0;
  for (let i = 0; i < Math.min(twice[0].length, twice[1].length); i += 1) {
    worstEm = Math.max(worstEm, Math.abs(twice[0][i].em - twice[1][i].em));
    worstPen = Math.max(worstPen, Math.abs(twice[0][i].pen - twice[1][i].pen));
  }
  clause("a page lays out identically at two window sizes",
    twice[0].length === twice[1].length && worstEm < 1e-9 && worstPen < 1e-9,
    `${twice[0].length} and ${twice[1].length} runs, worst em ${worstEm}, worst pen ${worstPen}`);

  // Scrolling past the content culls it, which is the reading that tells a blank page from a page
  // scrolled off the end.
  const scrolled = pdf.layoutPage(page1.model, page1.box, fit, {
    view, scroll: { x: 0, y: 100000 },
  });
  clause("content scrolled out of the view is culled and counted",
    scrolled.texts.length === 0 && scrolled.culled > 0,
    `${scrolled.texts.length} run(s) placed, ${scrolled.culled} culled`);

  /*
   * What one page costs a batch, priced the way the program pays for it.
   *
   * `src/bin/pdfview.mjs` cuts its display list at `DL_MAX_OPS` because the kernel refuses an
   * oversize batch WHOLE, and a page of a real document is thousands of ops. The price is taken
   * from what `encodeTextRun` really emits for each run -- `textOpCount` over the UTF-8 length --
   * and never from a count of runs, which is the mis-pricing `CLAUDE.md` records a sibling session
   * shipping a blank window with.
   *
   * The assertion is the ARITHMETIC and not an inequality against the ceiling, for M37's reason:
   * 2,000 ops of margin cannot be crossed by any plausible edit, so `ops < DL_MAX_OPS` holds in
   * every world and verifies nothing. What is asserted is that the emitter and the price agree
   * about this page, run for run.
   */
  const chrome = 2 + placed.rects.length + placed.lines.length + placed.bars.length;
  const priced = placed.texts.reduce(
    (a, t) => a + textOpCount(ENCODER.encode(t.text).length), chrome,
  );
  const emitted = placed.texts.reduce(
    (a, t) => a + encodeTextRun(t.text, { x: 0, y: 0, size: t.size, rgba: 0 }).length, chrome,
  );
  is("a page is priced at what the display-list encoder really emits", priced, emitted);
  clause("and page 1 of the shipped document fits one batch",
    priced <= DL_MAX_OPS && priced > chrome,
    `page 1 prices at ${priced} ops of ${DL_MAX_OPS}, chrome ${chrome}`);

  /* The nearest size AND that it is a size the table actually prices. The first form compared a
   * ternary whose branches were the same string, over `pdf.TEXT_SIZES` -- which the view imports
   * from the ABI and never re-exports, so it was always `undefined` and the membership half of the
   * label was unreachable. `TEXT_SIZES` is read from the ABI here, which is where it lives. */
  is("a measurable text size is one the advance table prices",
    [pdf.nearestTextSize(11.4), TEXT_SIZES.includes(pdf.nearestTextSize(11.4)),
      TEXT_SIZES.includes(pdf.nearestTextSize(1000))],
    [11, true, true]);
}

/* ── a cross-reference stream, an object stream, and a predictor ──────────────────────────────*/

{
  const modern = pdf.parseDocument(buildModern());
  /* `scanned` is part of the reading and is the half that bites.
   *
   * `route` and the page count alone cannot see a broken table: when an offset is wrong,
   * `PdfDocument.object` falls back to the scan and finds the object anyway, so the document opens
   * and reports `route: "xref"` over a table that pointed nowhere. The control `no-png-predictor`
   * is what showed it -- the clause passed in a world where the table decoded to noise. Asserting
   * that the scan was never NEEDED is what makes this about the table. */
  clause("a cross-reference stream is read through its table, not by scanning",
    modern.route === "xref" && modern.pageRefs.length === 1 && modern.scanned !== true,
    `route=${modern.route} pages=${modern.pageRefs.length} scanned=${modern.scanned === true}`);
  const page = pdf.readPage(modern, 0);
  clause("an object stream yields the objects it holds",
    page.ok && page.box.w === 200 && page.model.texts.some((t) => t.text === "Modern"),
    `ok=${page.ok} why=${page.why} runs=`
      + `${JSON.stringify(page.model ? page.model.texts.map((t) => t.text) : null)}`);
}

/* ── a subset font, with and without its map ──────────────────────────────────────────────────*/

{
  const subset = pdf.parseDocument(buildSubset());
  const page = pdf.readPage(subset, 0);
  const text = page.ok ? page.model.texts.map((t) => t.text).join("") : "";
  // Codes 3 and 4 map to H and i by bfchar; 0x10 and 0x11 to A and B by a bfrange whose last unit
  // increments. The whole string is the assertion, so a parser that read only bfchar fails.
  is("a subset font's codes become its own letters", text, "HiAB");
  const font = pdf.readFont(subset, (() => {
    const res = pdf.pageAttr(subset, subset.pageRefs[0], "Resources");
    return subset.resolve(subset.resolve(res.get("Font")).get("F1"));
  })());
  /* `at` reads through a map that may be absent, because an absent map is exactly what a control
   * produces here and a probe that THREW on it would report a crash where a clause should have
   * failed -- the first form of this block did, and scored nothing at all in that world. */
  const at = (code) => (font.toUnicode ? font.toUnicode.get(code) : "(no map)");
  is("a ToUnicode CMap maps every bfchar", [at(3), at(4)], ["H", "i"]);
  is("a bfrange increments only the last unit",
    [at(0x10), at(0x11), at(0x12)], ["A", "B", "C"]);
  clause("a font with a map is not blind", font.blind === false, `blind is ${font.blind}`);

  const blind = pdf.parseDocument(buildBlind());
  const blindPage = pdf.readPage(blind, 0);
  clause("a font with no map draws bars and never letters",
    blindPage.ok && blindPage.model.texts.length === 0 && blindPage.model.bars.length === 1
      && blindPage.model.unmapped === 4,
    `${blindPage.model ? blindPage.model.texts.length : "?"} run(s), `
      + `${blindPage.model ? blindPage.model.bars.length : "?"} bar(s), `
      + `unmapped ${blindPage.model ? blindPage.model.unmapped : "?"}`);
  // The widths are 600/1000 at size 10, four glyphs, so the bar is 24 points wide. The figure is
  // the fixture's own /W array and not a reading.
  const bar = blindPage.model ? blindPage.model.bars[0] : null;
  clause("a bar is as wide as the text it stands for",
    Boolean(bar) && Math.abs(bar.w - 24) < 0.01,
    bar ? `the bar is ${bar.w} points wide, want 24` : "there is no bar");
}

/* ── the refusals ─────────────────────────────────────────────────────────────────────────────*/

{
  const huge = new Uint8Array(0);
  const big = { length: pdf.PDF_MAX_BYTES + 1 };
  // A real allocation of 32 MiB+1 would be wasteful, so the ceiling is tested through a view of a
  // length rather than a buffer. `parseDocument` reads `.length` before anything else.
  const refused = pdf.parseDocument(big);
  clause("an oversized file is refused with a document a caller can still read",
    Array.isArray(refused.pageRefs) && refused.pageRefs.length === 0
      && refused.warnings.length === 1 && refused.warnings[0].includes("ceiling"),
    `pageRefs=${JSON.stringify(refused.pageRefs)} warnings=${JSON.stringify(refused.warnings)}`);
  void huge;

  const empty = pdf.parseDocument(enc("not a pdf at all"));
  clause("bytes that are not a PDF produce no pages and say so",
    empty.pageRefs.length === 0 && empty.warnings.some((w) => w.includes("%PDF")),
    `warnings ${JSON.stringify(empty.warnings)}`);

  const encrypted = pdf.parseDocument(buildClassic([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 200 100] >>",
    "<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>",
    "<< /Length 5 >>\nstream\nxxxxx\nendstream",
    "<< /Filter /Standard /V 1 /R 2 /O <00> /U <00> /P -1 >>",
  ], " /Encrypt 5 0 R"));
  const encPage = pdf.readPage(encrypted, 0);
  clause("an encrypted document is refused by name",
    encrypted.encrypted === true
      && encrypted.warnings.some((w) => w.includes("encrypted"))
      && encPage.ok === false && encPage.why.includes("encrypt"),
    `encrypted=${encrypted.encrypted} page.ok=${encPage.ok} why=${encPage.why}`);
}

/* ── recovery ─────────────────────────────────────────────────────────────────────────────────*/

{
  // A file whose startxref points nowhere. The objects are all there, so the scan must find them
  // and `route` must say that is what happened -- a document that opens is not evidence that the
  // table was read.
  //
  // The declared length is the string's OWN length and not a number typed beside it: the first
  // form of this fixture declared 44 for a 42-byte stream, so the wrong-length clause below was
  // comparing one wrong length with another and the baseline it rests on was never correct.
  const SCANNED = "BT /F1 9 Tf 1 0 0 1 9 9 Tm (Scanned) Tj ET";
  const good = buildClassic([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 200 100] >>",
    "<< /Type /Page /Parent 2 0 R /Contents 4 0 R "
      + "/Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${SCANNED.length} >>\nstream\n${SCANNED}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ]);
  const text = Buffer.from(good).toString("latin1");
  const broken = enc(text.replace(/startxref\n\d+/, "startxref\n999999"));
  const doc = pdf.parseDocument(broken);
  clause("a file whose startxref is wrong is recovered by scanning, and says so",
    doc.route.includes("scan") && doc.pageRefs.length === 1,
    `route=${doc.route} pages=${doc.pageRefs.length}`);
  const page = pdf.readPage(doc, 0);
  clause("and the recovered page still reads",
    page.ok && page.model.texts.some((t) => t.text === "Scanned"),
    `ok=${page.ok} runs=`
      + `${JSON.stringify(page.model ? page.model.texts.map((t) => t.text) : null)}`);

  // A wrong /Length. `maybeStream` must find `endstream` rather than trust the number, or the
  // content is truncated mid-operator and the page draws a prefix of itself.
  const lieFrom = `/Length ${SCANNED.length}`;
  const lieText = Buffer.from(good).toString("latin1");
  if (lieText.split(lieFrom).length - 1 !== 1) {
    console.error(`STALE AS A RIG: the wrong-length fixture needs ${lieFrom} exactly once`);
    process.exit(2);
  }
  const lied = enc(lieText.replace(lieFrom, "/Length 9"));
  const lieDoc = pdf.parseDocument(lied);
  const liePage = pdf.readPage(lieDoc, 0);
  clause("a stream whose declared length is wrong is read to its endstream",
    liePage.ok && liePage.model.texts.some((t) => t.text === "Scanned"),
    `ok=${liePage.ok} why=${liePage.why} runs=`
      + `${JSON.stringify(liePage.model ? liePage.model.texts.map((t) => t.text) : null)}`);
}

/* ── an inline image does not derail the interpreter ──────────────────────────────────────────*/

{
  // `BI ... ID <arbitrary bytes> EI` is the one construct whose payload is not a PDF object. A
  // parser that reads the pixels as operators loses every operator after it, so the clause is
  // about the text AFTER the image and not about the image.
  const content = "BT /F1 9 Tf 1 0 0 1 9 80 Tm (Before) Tj ET\n"
    + "BI /W 2 /H 2 /BPC 8 /CS /G ID \u0001\u0002Tj\u0004 EI\n"
    + "BT /F1 9 Tf 1 0 0 1 9 60 Tm (After) Tj ET";
  const doc = pdf.parseDocument(buildClassic([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 200 100] >>",
    "<< /Type /Page /Parent 2 0 R /Contents 4 0 R "
      + "/Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ]));
  const page = pdf.readPage(doc, 0);
  const runs = page.ok ? page.model.texts.map((t) => t.text) : [];
  is("an inline image is skipped whole and the operators after it still run",
    [runs, page.ok ? page.model.dropped.inlineImages : -1], [["Before", "After"], 1]);
}

/* ── a large TJ adjustment positions, and a small one kerns ───────────────────────────────────*/

{
  /* How pdfTeX right-aligns: the whole gap is a LEADING adjustment inside the next `TJ`. The
   * glyphs after it must start where it puts them, and applying it only to the END position is
   * what shipped -- every right-hand column on a real resume drew hard against the left text, and
   * an inline bold word mid-sentence was overdrawn by the sentence around it.
   *
   * The fixture carries both populations in one line, which is the whole assertion: `-250` is a
   * kern and must NOT break the run, `-20000` is a position and must. Twenty ems at size 10 is
   * 200 points, so the third segment's own x is the arithmetic and not a reading.
   */
  const content = "BT /F1 10 Tf 1 0 0 1 20 50 Tm "
    + "[(Left)-250(side)-20000(Right)] TJ ET";
  const doc = pdf.parseDocument(buildClassic([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 400 100] >>",
    "<< /Type /Page /Parent 2 0 R /Contents 4 0 R "
      + "/Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /FirstChar 32 /LastChar 122 "
      + `/Widths [${new Array(91).fill(500).join(" ")}] >>`,
  ]));
  const page = pdf.readPage(doc, 0);
  const runs = page.ok ? [...page.model.texts].sort((a, b) => a.x - b.x) : [];
  /* The figures, derived from the fixture's own numbers rather than read back off the parse:
   *
   *   x        20                       the Tm
   *   "Left"   4 glyphs x 500/1000 x 10 = 20 pt      advance 20
   *   -250     0.25 em = 2.5 pt                      advance 22.5, and a SPACE in the text
   *   "side"   another 20 pt                         advance 42.5
   *   -20000   20 em = 200 pt                        advance 242.5, and a BREAK
   *   "Right"  starts at 20 + 242.5 = 262.5          drawn at 263
   *
   * The space is the 0.18 em rule and not an accident: a gap that wide is a word space, which is
   * how `-333` separates every word in a pdfTeX stream. The first form of this clause expected
   * `Leftside` at 260 -- it forgot both the space and the kern's own 2.5 pt, and failed over
   * correct arithmetic. */
  is("a small TJ adjustment kerns and a large one positions",
    runs.map((t) => [t.text, Math.round(t.x)]),
    [["Left side", 20], ["Right", 263]]);
}

/* ── every window a reader can make still gets a bitmap ───────────────────────────────────────*/

{
  /*
   * The geometries a reader actually produces, in SURFACE pixels: a CSS size times the device
   * ratio. A page that does not fit draws no bitmap at all and every run reverts to the shell's
   * substitute typeface -- the whole rasterizer off, which from the outside is the page changing
   * back to how it looked before.
   *
   * This is the reader's second report and it is here because no clause could see it: the first
   * `stripPlan` bounded the WHOLE page against the 8 MiB data budget, and at a 2x ratio a window
   * of 800 by 1000 CSS px is 12.21 MiB. Every size below passed the single-strip test and failed
   * the page test, so the rasterizer was off for every window bigger than a postcard.
   *
   * 1920 by 1080 at 2x is the largest a laptop display produces and is the point of the list: the
   * bound that matters is one STRIP against one object, and a strip is rows, so a wider page has
   * FEWER rows per strip rather than a bigger strip.
   */
  const sizes = [
    [560, 700, 1], [560, 700, 2], [800, 1000, 1], [800, 1000, 2],
    [1000, 1200, 2], [1440, 900, 2], [1600, 1000, 2], [1920, 1080, 2],
  ];
  const refused = sizes
    .map(([w, h, dpr]) => [w * dpr, h * dpr, abi.stripPlan(w * dpr, h * dpr)])
    .filter(([, , plan]) => !plan.fits)
    .map(([w, h, plan]) => `${w}x${h}: ${plan.why}`);
  is("every window a reader can make still gets a page bitmap", refused, []);

  // ...and a strip really is one object's worth, which is what the bound is ABOUT. A 2000 px wide
  // page at 131 rows is 1,048,008 bytes of a 1,048,576 byte object.
  const wide = abi.stripPlan(2000, 2400);
  clause("and a strip is sized to fill one data object and not to exceed it",
    wide.stripBytes <= DOBJ_MAX_BYTES
      && wide.stripBytes + 2000 * 4 > DOBJ_MAX_BYTES
      && wide.strips * wide.rows >= 2400,
    `rows ${wide.rows}, strip ${wide.stripBytes} of ${DOBJ_MAX_BYTES}, `
      + `${wide.strips} strips cover ${wide.strips * wide.rows} of 2400 rows`);
}

/* ── a stray delimiter does not end the page ──────────────────────────────────────────────────*/

{
  /* An unescaped `)` inside a literal string is what a careless writer emits, and it leaves a bare
   * `)` in the operator position. The clause is about the text AFTER it: `readObject` consumes
   * such a byte and leaves `lastToken` empty, and reading that as end-of-stream discarded the rest
   * of the page in silence. A critic found it. */
  const content = "BT /F1 9 Tf 1 0 0 1 9 80 Tm (Smiley :) ) Tj ET\n"
    + "BT /F1 9 Tf 1 0 0 1 9 60 Tm (After) Tj ET";
  const doc = pdf.parseDocument(buildClassic([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 200 100] >>",
    "<< /Type /Page /Parent 2 0 R /Contents 4 0 R "
      + "/Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ]));
  const page = pdf.readPage(doc, 0);
  const runs = page.ok ? page.model.texts.map((t) => t.text) : [];
  clause("a stray delimiter is stepped over and counted, not read as the end of the page",
    page.ok && runs.includes("After") && page.model.dropped.strayBytes > 0,
    `runs=${JSON.stringify(runs)} strayBytes=`
      + `${page.ok ? page.model.dropped.strayBytes : "-"}`);
}

/* ── a glyph name this tree cannot resolve is refused, not guessed ─────────────────────────────*/

{
  /* `/Differences [65 /alpha]` says, in the document's own file, that code 65 is NOT `A`. A
   * fallback to the base encoding draws `A` anyway, which is the invented letter the `blind` path
   * refuses arriving by the other door. A critic found it: the counter was written and never read.
   * The honest answer is a counted `?`. */
  const content = "BT /F1 9 Tf 1 0 0 1 9 80 Tm (A) Tj ET";
  const doc = pdf.parseDocument(buildClassic([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] /MediaBox [0 0 200 100] >>",
    "<< /Type /Page /Parent 2 0 R /Contents 4 0 R "
      + "/Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica "
      + "/Encoding << /Differences [65 /alpha] >> >>",
  ]));
  const page = pdf.readPage(doc, 0);
  const runs = page.ok ? page.model.texts.map((t) => t.text) : [];
  /* `\ufffd` AND NOT `?`, since the fold went: a `?` cannot be told apart from a question mark the
   * document actually contains, and U+FFFD is the character Unicode defines for this case. */
  clause("a glyph name with no mapping becomes a counted mark and never a guessed letter",
    page.ok && runs.join("") === "\ufffd" && page.model.substituted === 1,
    `runs=${JSON.stringify(runs)} substituted=`
      + `${page.ok ? page.model.substituted : "-"}`);
}

{
  /* THE READER'S OWN DOCUMENT, which is the corpus the fold's defect was found in and which no
   * clause here read. `src/share/sample.pdf` is a standard-14 file with no embedded program, so
   * every clause over it exercises the FALLBACK path; the Resume embeds its fonts, so its glyphs
   * are drawn from their own outlines and `text` reaches only `--text`. That is the case the fold
   * damaged invisibly -- 19 nested bullets as `o`, 5 top-level as `*`, 5 en dashes as `-` and 2
   * arrows as `->` -- and the page looked correct the whole time.
   *
   * THE MARKS ARE ASSERTED BY CODE POINT and not by a total, because a count of 31 is satisfied by
   * any 31 characters: `bench/pdf/chars.mjs` is the reading that produced this list. */
  const bytes = new Uint8Array(readFileSync(
    new URL("../../src/skel/Desktop/Resume.pdf", import.meta.url)));
  const doc = pdf.parseDocument(bytes);
  const page = pdf.readPage(doc, 0);
  const all = page.ok ? page.model.texts.map((r) => r.text).join("") : "";
  const count = (ch) => [...all].filter((c) => c === ch).length;
  const got = {
    "U+25E6": count("\u25e6"), "U+2022": count("\u2022"),
    "U+2013": count("\u2013"), "U+2192": count("\u2192"),
  };
  const want = { "U+25E6": 19, "U+2022": 5, "U+2013": 5, "U+2192": 2 };
  clause("a real document's own bullets, dashes and arrows reach a reader unchanged",
    page.ok && JSON.stringify(got) === JSON.stringify(want),
    `${JSON.stringify(got)} against ${JSON.stringify(want)}`);
  clause("...and the parse invents nothing on that page",
    page.ok && page.model.substituted === 0 && page.model.unmapped === 0,
    `substituted ${page.ok ? page.model.substituted : "-"}, `
      + `unmapped ${page.ok ? page.model.unmapped : "-"}`);
}

/* ── the report ───────────────────────────────────────────────────────────────────────────────*/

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
  console.log("ok: the shipped document, a 1.5 file, a subset font, the refusals and the "
    + "recoveries all read as `scripts/mkpdf.py` and the fixtures describe them");
}
process.exit(failed === 0 ? 0 : 1);
