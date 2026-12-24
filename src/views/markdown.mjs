// The markdown parse and the document's layout: text in, a model out, and a placed model out of
// that. No I/O, no capability, nothing closed over — which is what lets `PROGRAM_IMPORTS` name it
// (`src/kernel/exec.mjs`) and what lets `bench/markdown/probe.mjs` run all of it under plain node
// with no kernel. `src/bin/mdview.mjs` is the window over it.
//
// WHY A view and not A part of the program. The same reason `src/views/pdf.mjs` is one: a program
// may import nothing but this list, so a parse that lives inside the program is a parse no probe
// can reach, and the edges of a parse are where the defects are. Every function here is total over
// its inputs.
//
// What is in. ATX headings, setext headings, paragraphs with hard breaks, fenced and indented code,
// bullet and ordered lists nested to any depth, task-list markers, blockquotes, thematic breaks,
// GFM pipe tables, link reference definitions with all three reference forms, GFM footnotes,
// character entities, and the inline set: code, bold, italic, strikethrough, links, autolinks,
// images and backslash escapes.
//
// Definitions are gathered in A pass of their own, and that is not an optimisation. A definition
// may sit AFTER the paragraph citing it, so a single-pass inline parse cannot resolve a reference
// it has not read; a viewer built that way resolves a link only when the writer happened to put
// their link list above the prose. The pass tracks fences, because `[ref]: url` inside a code block
// is a line a writer is showing a reader.
//
// What is out, and what A reader is told about it. An image is its alt text in brackets — there is
// no route from a path in a document to pixels in this window — and a raw HTML tag is dropped,
// keeping the words it wrapped, there being no engine here to honour it. Nothing is silently
// dropped: `parseMarkdown` counts every one and `src/bin/mdview.mjs` puts the counts on the status
// band, which is `src/bin/pdfview.mjs`'s rule — a reader must never believe they have read a
// document they have only half seen.
//
// Italic is parsed and cannot be drawn, which is the one gap worth stating twice. `DL_TEXT`'s flags
// are a family and an alignment — `DLT_BOLD`, `DLT_MONO`, `DLT_RIGHT`, `DLT_CENTER` — and there is
// no italic among them and no transform in the display list. So an italic span is drawn UPRIGHT and
// COUNTED, and the band says how many. Drawing it bold instead would be a renderer inventing a
// weight the document did not ask for, and drawing the asterisks would be a viewer that had not
// read its own input.
//
// Strikethrough is drawn, and that is not an inconsistency with the paragraph above: a line through
// a run is a rectangle at a measured width, and this file measures every run it places. An italic
// is a different set of letterforms and nothing here has those.

import {
  DLT_BOLD, DLT_MONO, TEXT_SIZES, ADV_CP_MIN, ADV_CP_MAX, advanceKey,
} from "/src/abi.mjs";

/**
 * The most bytes a document may be.
 *
 * A bound and not a budget: the parse is linear and the layout is linear in the parse, so the cost
 * of a large file is paid in one place and the reader is told the file was cut rather than shown a
 * window that never paints. One mebibyte is about 15,000 lines of prose.
 */
export const MD_MAX_BYTES = 1 << 20;

/* ---- spans -------------------------------------------------------------------------------- */

/** A span's marks, as bits, because one run of text carries several at once: `**`code`**` inside a
 *  link is bold and mono and a link, and three booleans would be three fields to forget. */
export const SP_BOLD = 1;
export const SP_ITALIC = 2;
export const SP_CODE = 4;
export const SP_LINK = 8;
export const SP_STRIKE = 16;

/** The `DL_TEXT` flags a span's marks resolve to. Italic is absent by construction and not by
 *  omission: see this file's header. `SP_STRIKE` and `SP_LINK` select no face either — both are
 *  drawn as a rule under or through the run, by the caller that knows the run's extent. */
export function textFlagsOf(marks) {
  let f = 0;
  if (marks & SP_BOLD) f |= DLT_BOLD;
  if (marks & SP_CODE) f |= DLT_MONO;
  return f;
}

/* ---- the block model ---------------------------------------------------------------------- */

/**
 * The block kinds. Strings and not integers, because nothing crosses the syscall boundary with
 * them — the model lives entirely inside one process — and a `switch` a reader can read is worth
 * more here than four bytes.
 */
export const B_HEADING = "heading";
export const B_PARA = "para";
export const B_CODE = "code";
export const B_RULE = "rule";
export const B_ITEM = "item";
export const B_TABLE = "table";

/**
 * The model is flat, and nesting is A number on each block.
 *
 * A recursive model — a blockquote holding blocks holding a list holding paragraphs — needs a
 * recursive layout, and the layout is the half with the arithmetic in it. Depth as a field makes
 * the layout one pass over one array, so the indent of a paragraph inside a quote inside a list is
 * the sum of three numbers rather than the state of three nested calls.
 *
 * `quote` is how many `>` the line carried. `depth` is how deep in a list it sits.
 */

/** The most list nesting the layout will indent for. Beyond it, deeper items share the last
 *  indent rather than marching off the right edge of a narrow window — a document that nests
 *  twenty deep is still readable, just not increasingly so. */
export const MD_MAX_DEPTH = 8;

/* ---- the inline parse ----------------------------------------------------------------------
 *
 * One left-to-right pass with a mark stack. Not a CommonMark delimiter run: the full algorithm
 * resolves ambiguous flanking by scanning the whole paragraph twice, and the cases it buys —
 * `*a**b*c*` and its relatives — do not occur in the documents this system ships or in the notes
 * a reader writes in `editor`. What it DOES buy is stated: an unmatched `*` or `_` stays the
 * character it is, so a line of prose about `a * b` is not silently turned into emphasis.
 */

/** The marks a two-character and a one-character delimiter open. */
const DELIMS = Object.freeze({
  "**": SP_BOLD, __: SP_BOLD, "~~": SP_STRIKE, "*": SP_ITALIC, _: SP_ITALIC,
});

/** The named entities a markdown source actually carries.
 *
 *  Five of them are the XML set a writer reaches for to put a literal `<`, `&` or quote in prose,
 *  and `&nbsp;` is the sixth because it is what a writer types to stop a wrap. HTML's full set is
 *  2,231 names; the rest arrive as numeric references, which `decodeEntities` handles without a
 *  table. `&nbsp;` decodes to a PLAIN space and not to U+00A0, because `advanceWidth` prices
 *  printable ASCII and a non-breaking space would be measured as a substitute -- drawn in whatever
 *  the renderer has, counted as unpriced, and indistinguishable to a reader from the space it
 *  means. */
const ENTITIES = Object.freeze({
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
});

/** `&amp;` as `&`, numeric references as their character, and anything else untouched.
 *
 *  A SOURCE THIS DOES NOT RECOGNISE MUST SURVIVE UNCHANGED. `AT&T` and `a & b` are prose a reader
 *  wrote, not a broken entity, so the pattern requires the closing semicolon and a known name or a
 *  number -- an `&` that opens nothing is the character it is. Not applied to a code span: inside
 *  backticks `&amp;` is the five characters the writer typed, which is CommonMark's rule and the
 *  reason this is called from `flush` rather than over the whole source. */
function decodeEntities(text) {
  if (text.indexOf("&") < 0) return text;
  return text.replace(/&(#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z]{2,8});/g, (whole, body) => {
    if (body[0] !== "#") {
      const hit = ENTITIES[body.toLowerCase()];
      return hit === undefined ? whole : hit;
    }
    const n = body[1] === "x" || body[1] === "X"
      ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    // A code point outside Unicode, or a NUL, is left as the source wrote it:
    // `String.fromCodePoint` throws on the first and `\u0000` is this file's own hard-break
    // mark on the second.
    if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff) return whole;
    try {
      return String.fromCodePoint(n);
    } catch {
      return whole;
    }
  });
}

/** Whether `ch` can sit beside a `_` delimiter without cancelling it.
 *
 *  `_` INSIDE A word is not emphasis, which is GFM's own rule and the reason it exists: an
 *  identifier like `read_file_text` would otherwise become `readfiletext` with one italic word in
 *  the middle of it, and this tree's prose is full of them. An asterisk has no such rule, because
 *  no identifier contains one. */
const wordish = (ch) => ch !== undefined && /[A-Za-z0-9]/.test(ch);

/**
 * `text` as spans, with `counts` incremented for what the parse could not honour.
 *
 * Returns `[{text, marks, href}]`, merged so two adjacent pieces with the same marks are one span:
 * a run is a display-list op plus a record per 24 bytes, so splitting `**bold**` into six spans is
 * six headers for one phrase.
 */
export function parseInline(text, counts, refs) {
  const src = String(text);
  const links = refs && refs.links ? refs.links : null;
  const notes = refs && refs.notes ? refs.notes : null;
  const out = [];
  /** The open delimiters, innermost last. Each is `{d, marks, at}` — `at` being the index in `out`
   *  the run started at, so an unclosed delimiter can be un-done as literal text. */
  const open = [];
  let marks = 0;
  let href = "";
  let buf = "";

  const flush = () => {
    if (buf === "") return;
    // ENTITIES ARE DECODED HERE AND NOWHERE ELSE, which is what keeps a code span literal: a code
    // span is pushed straight onto `out` and never passes through this buffer.
    const piece = decodeEntities(buf);
    const last = out[out.length - 1];
    if (last && last.marks === marks && last.href === href) last.text += piece;
    else out.push({ text: piece, marks, href });
    buf = "";
  };

  const remark = () => {
    marks = open.reduce((m, o) => m | o.marks, 0);
  };

  let i = 0;
  while (i < src.length) {
    const ch = src[i];

    // A backslash escapes the next punctuation and nothing else. `\n` in a markdown source is a
    // backslash and an `n`, not a line break; escaping a letter would silently eat it.
    if (ch === "\\" && i + 1 < src.length && /[\\`*_{}[\]()#+\-.!|~<>]/.test(src[i + 1])) {
      buf += src[i + 1];
      i += 2;
      continue;
    }

    // CODE FIRST, because nothing inside it is a delimiter. A backtick run opens a code span that
    // closes on a run of the SAME length, which is what makes ``a ` b`` expressible.
    if (ch === "`") {
      let n = 0;
      while (src[i + n] === "`") n += 1;
      const fence = "`".repeat(n);
      const close = src.indexOf(fence, i + n);
      if (close < 0) {
        // An unclosed run is literal backticks. Not an error and not a swallowed span: the reader
        // typed them and they are what is on the line.
        buf += fence;
        i += n;
        continue;
      }
      flush();
      /* One space is stripped from each end, which is CommonMark's rule and exists so `` ` ``
       * can hold a backtick. More than one is content. */
      let inner = src.slice(i + n, close);
      if (inner.length > 2 && inner.startsWith(" ") && inner.endsWith(" ")) {
        inner = inner.slice(1, -1);
      }
      out.push({ text: inner, marks: marks | SP_CODE, href });
      i = close + n;
      continue;
    }

    // An image is A link with A BANG, and it is neither decoded nor guessed at. There is no
    // `DOBJ_*` route from a path in a document to pixels in this window — `src/bin/img.mjs` is the
    // program that decodes a PNG and it opens its own window — so the alt text is drawn as the
    // reader's own words, marked as a link so its destination is visible, and counted.
    if (ch === "!" && src[i + 1] === "[") {
      const link = readLink(src, i + 1);
      if (link) {
        flush();
        if (counts) counts.images += 1;
        const label = link.label || link.href;
        out.push({ text: `[image: ${label}]`, marks: marks | SP_LINK, href: link.href });
        i = link.end;
        continue;
      }
    }

    if (ch === "[") {
      /* A footnote reference is drawn as its own label in brackets, and only when a definition
       * carries it. There is no superscript in the display list -- `DL_TEXT`'s flags are a family
       * and an alignment -- so `[^1]` becomes `[1]`, marked as a link so a reader can see it is a
       * reference to something. An UNDEFINED one stays the characters the writer typed, which is
       * GFM's own rule: `[^todo]` in a note with no definition is prose. */
      if (src[i + 1] === "^") {
        const br = readBracket(src, i);
        const key = br ? br.inner.slice(1).trim().toLowerCase() : "";
        if (br && key !== "" && notes && notes.has(key)) {
          flush();
          const note = notes.get(key);
          out.push({ text: `[${note.mark}]`, marks: marks | SP_LINK, href: `#fn-${note.mark}` });
          note.cited += 1;
          i = br.end;
          continue;
        }
      }

      const link = readLink(src, i);
      if (link) {
        flush();
        const inner = parseInline(link.label, counts, refs);
        for (const s of inner) {
          out.push({ text: s.text, marks: s.marks | marks | SP_LINK, href: s.href || link.href });
        }
        i = link.end;
        continue;
      }

      /* The three reference forms, resolved against the definitions the block pass collected.
       * `[text][label]` names its definition, `[text][]` and a bare `[label]` use the text as the
       * label -- CommonMark's collapsed and shortcut forms. Resolution is why `refs` is threaded
       * through this function at all: a definition can sit anywhere in the document, including
       * AFTER the paragraph citing it, so no single-pass inline parse can see one. */
      const br = readBracket(src, i);
      if (br) {
        const second = src[br.end] === "[" ? readBracket(src, br.end) : null;
        /* The label is the second bracket's, or the first's when the second is empty or absent --
         * the full, collapsed and shortcut forms in one expression. */
        const key = (second && second.inner.trim() !== "" ? second.inner : br.inner)
          .trim().toLowerCase();
        const end = second ? second.end : br.end;
        if (key !== "" && links && links.has(key)) {
          flush();
          const dest = links.get(key);
          for (const s of parseInline(br.inner, counts, refs)) {
            out.push({ text: s.text, marks: s.marks | marks | SP_LINK, href: s.href || dest.href });
          }
          dest.cited += 1;
          i = end;
          continue;
        }
        /* A reference with no definition is counted and left as written. The band says how many,
         * because a document whose definitions this parse failed to find is one it is reading
         * badly, and silently drawing the source as prose would hide that.
         *
         * Counted outside the `links` TEST, and that placement is the whole point: with the count
         * inside it, a caller who passed no `refs` -- which every direct caller of this function
         * does -- got zero references reported over a document full of them, and the band said the
         * parse had honoured everything. The resolution needs the map; noticing the form does not.
         * A second bracket is the whole test, because a bare `[word]` is prose far more often than
         * it is a shortcut reference, and counting those would make the band cry wolf on any
         * document that mentions `[sic]`. */
        if (counts && second) counts.references += 1;
      }
    }

    // An autolink is A bracketed absolute URL and not any `<...>`. `<b>` is not a link and must not
    // become one; a scheme is what tells them apart.
    if (ch === "<") {
      const close = src.indexOf(">", i + 1);
      const inner = close > 0 ? src.slice(i + 1, close) : "";
      if (close > 0 && /^[a-zA-Z][a-zA-Z0-9+.-]*:[^\s<>]+$/.test(inner)) {
        flush();
        out.push({ text: inner, marks: marks | SP_LINK, href: inner });
        i = close + 1;
        continue;
      }
      if (close > 0 && /^\/?[a-zA-Z][a-zA-Z0-9-]*(\s[^<>]*)?\/?$/.test(inner)) {
        /* raw inline HTML: The tag is dropped and what it wraps is kept. `Inline <b>HTML</b> too`
         * is prose with a tag around one word, and drawing the angle brackets puts markup on the
         * page where the writer meant emphasis. There is no engine here to honour the tag, so the
         * honest reading is the TEXT it contains -- and the count is what says a tag was dropped,
         * which the status band prints. `<br>` is the one tag whose whole meaning is its own
         * presence, so it becomes the break it asks for. */
        if (counts) counts.html += 1;
        flush();
        if (/^br\s*\/?$/i.test(inner)) out.push({ text: "\u0000", marks, href });
        i = close + 1;
        continue;
      }
    }

    if (ch === "*" || ch === "_" || ch === "~") {
      const two = src.slice(i, i + 2);
      const d = DELIMS[two] !== undefined && two[0] === two[1] ? two : (DELIMS[ch] ? ch : "");
      if (d) {
        const top = open[open.length - 1];
        if (top && top.d === d) {
          // CLOSE. The run between is marked and the delimiter is consumed.
          flush();
          open.pop();
          remark();
          i += d.length;
          continue;
        }
        const before = src[i - 1];
        const after = src[i + d.length];
        const opens = after !== undefined && after !== " " && after !== "\t"
          && !(d === "_" && wordish(before));
        if (opens) {
          flush();
          open.push({ d, marks: DELIMS[d], at: out.length });
          marks |= DELIMS[d];
          i += d.length;
          continue;
        }
      }
    }

    buf += ch;
    i += 1;
  }

  /* An unclosed delimiter is literal text, and putting it back is the whole reason `at` is on the
   * stack. Without this, `a * b` would mark everything after the asterisk italic to the end of the
   * paragraph — the defect that makes a viewer look broken on prose it should not have touched. */
  flush();
  while (open.length > 0) {
    const o = open.pop();
    remark();
    const tail = out.splice(o.at);
    const lit = { text: o.d, marks, href };
    const last = out[out.length - 1];
    if (last && last.marks === marks && last.href === href) last.text += o.d;
    else out.push(lit);
    for (const s of tail) {
      // The run inside an unclosed delimiter keeps every OTHER mark it had and loses this one.
      const kept = s.marks & ~o.marks;
      const prev = out[out.length - 1];
      if (prev && prev.marks === kept && prev.href === s.href) prev.text += s.text;
      else out.push({ text: s.text, marks: kept, href: s.href });
    }
  }
  if (counts) {
    for (const s of out) if (s.marks & SP_ITALIC) { counts.italics += 1; break; }
  }
  return out.filter((s) => s.text !== "");
}

/**
 * `[label](href)` starting at `at`, or null.
 *
 * The label's brackets nest — `[a [b] c](u)` is one link — because a label holding a bracketed
 * aside is common and taking the FIRST `]` would cut the link in half. The destination does not
 * nest and may be parenthesised once, which is as far as this goes.
 */
/** The balanced `[...]` starting at `at`, as `{inner, end}` with `end` one past the `]`, or null.
 *
 *  One definition of bracket matching, because an inline link, a reference link, a collapsed
 *  reference and a footnote all begin with the same scan and a second copy is how two of them come
 *  to disagree about `[a [b] c]`. */
function readBracket(src, at) {
  if (src[at] !== "[") return null;
  let depth = 0;
  let i = at;
  for (; i < src.length; i += 1) {
    if (src[i] === "\\") { i += 1; continue; }
    if (src[i] === "[") depth += 1;
    else if (src[i] === "]") {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  if (depth !== 0) return null;
  return { inner: src.slice(at + 1, i), end: i + 1 };
}

function readLink(src, at) {
  const br = readBracket(src, at);
  if (!br || src[br.end] !== "(") return null;
  const i = br.end - 1;
  const label = br.inner;
  let j = i + 2;
  let paren = 1;
  for (; j < src.length; j += 1) {
    if (src[j] === "\\") { j += 1; continue; }
    if (src[j] === "(") paren += 1;
    else if (src[j] === ")") {
      paren -= 1;
      if (paren === 0) break;
    }
  }
  if (paren !== 0) return null;
  let href = src.slice(i + 2, j).trim();
  /* A title is dropped and the destination is kept: `(url "title")` is a destination with a tooltip
   * this system has nowhere to show. Dropping it silently is right — it is presentation, not
   * content — where dropping the URL would not be. */
  const title = href.match(/^(\S+)\s+["'(].*$/);
  if (title) href = title[1];
  return { label, href, end: j + 1 };
}

/* ---- the block parse ------------------------------------------------------------------------ */

const RE_ATX = /^ {0,3}(#{1,6})(?:\s+(.*?))?\s*$/;
const RE_RULE = /^ {0,3}([-*_])[ \t]*(?:\1[ \t]*){2,}$/;
const RE_FENCE = /^(\s*)(`{3,}|~{3,})\s*(\S*)/;
const RE_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])([ \t]+)(.*)$/;
const RE_SETEXT = /^ {0,3}(=+|-+)\s*$/;
const RE_QUOTE = /^ {0,3}>[ ]?/;
/** A table's delimiter row: the line of dashes that makes the line above it a header. A table with
 *  no such row is a paragraph with pipes in it, which is what a reader typing about `a | b`
 *  wrote. */
const RE_TDELIM = /^\s*\|?(\s*:?-+:?\s*\|)+(\s*:?-+:?\s*)\|?\s*$/;
/** A task-list marker, which GFM puts at the head of an item's content. */
const RE_TASK = /^\[([ xX])\]\s+/;

/** A pipe table's row, split on unescaped pipes with the optional leading and trailing one
 *  dropped. */
function tableCells(line) {
  const cells = [];
  let cur = "";
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === "\\" && line[i + 1] === "|") { cur += "|"; i += 1; continue; }
    if (line[i] === "|") { cells.push(cur); cur = ""; continue; }
    cur += line[i];
  }
  cells.push(cur);
  if (cells.length > 1 && cells[0].trim() === "") cells.shift();
  if (cells.length > 1 && cells[cells.length - 1].trim() === "") cells.pop();
  return cells.map((c) => c.trim());
}

/** The alignments a delimiter row declares, one per column: -1 left, 0 centre, 1 right. */
function tableAlign(line) {
  return tableCells(line).map((c) => {
    const l = c.startsWith(":");
    const r = c.endsWith(":");
    if (l && r) return 0;
    if (r) return 1;
    return -1;
  });
}

/** A link reference definition, or null: `[label]: destination "title"` at indent 0 to 3. */
const RE_LINKDEF = /^ {0,3}\[([^\]^][^\]]*|)\]:\s*(\S+)\s*(?:["'(].*)?$/;

/** A footnote definition, or null: `[^label]: body`, GFM's own spelling. */
const RE_NOTEDEF = /^ {0,3}\[\^([^\]]+)\]:\s*(.*)$/;

/**
 * The link and footnote definitions a document carries, and which of its lines they occupied.
 *
 * Returns `{links, notes, taken}`: two maps keyed by the label LOWER-CASED, since a reference
 * matches its definition case-insensitively, and a `Set` of the line indices the block pass must
 * skip -- a definition is not content and drawing it puts `[ref]: https://...` on the page, which
 * is what this tree shipped before the pass existed.
 *
 * A separate pass and not A branch in the block loop, because a definition may sit after the
 * paragraph that cites it. A single pass can skip the line, but it cannot resolve a reference it
 * has not read yet, and a viewer that resolves only backwards is one whose output depends on where
 * a writer put their link list.
 *
 * It tracks fences, and that is not a detail: `[ref]: url` inside a fenced code block is a line of
 * code a writer is showing a reader, so collecting it would both delete that line from the listing
 * and create a definition the document never declared.
 */
function collectRefs(lines) {
  const links = new Map();
  const notes = new Map();
  const taken = new Set();
  let fence = "";
  let blank = true;
  for (let n = 0; n < lines.length; n += 1) {
    const line = lines[n];
    const open = RE_FENCE.exec(line);
    if (fence !== "") {
      if (open && open[2].startsWith(fence)) fence = "";
      blank = false;
      continue;
    }
    if (open && open[2].length >= 3) {
      fence = open[2][0].repeat(3);
      blank = false;
      continue;
    }
    /* only where A block starts. A line of prose can read `[see also]: the appendix`, and inside a
     * paragraph that is a sentence rather than a definition -- CommonMark says a definition cannot
     * interrupt a paragraph, and honouring that is what stops this pass deleting a reader's
     * text. */
    const here = blank;
    blank = line.trim() === "";
    if (!here) continue;
    const note = RE_NOTEDEF.exec(line);
    if (note) {
      const key = note[1].trim().toLowerCase();
      if (key !== "" && !notes.has(key)) {
        notes.set(key, { mark: notes.size + 1, body: note[2].trim(), cited: 0 });
        taken.add(n);
        // A definition leaves the next line at A block start, because a run of them is one list
        // and the second is as much a definition as the first. Measured: clearing this read
        // `[collapsed]: url` under `[ref]: url` as prose and drew it on the page.
        blank = true;
      }
      continue;
    }
    const def = RE_LINKDEF.exec(line);
    if (def) {
      const key = def[1].trim().toLowerCase();
      // A definition with an empty label defines nothing and is left as the text it is.
      if (key !== "" && !links.has(key)) {
        links.set(key, { href: def[2], cited: 0 });
        taken.add(n);
        blank = true;
      }
    }
  }
  return { links, notes, taken };
}

/**
 * A document, as blocks.
 *
 * `counts` is the honesty ledger: every construct the parse met and did not honour, by name. It is
 * returned rather than logged because `src/bin/mdview.mjs` draws it, and a count that is not drawn
 * is the same as no count at all (`src/bin/pdfview.mjs`'s own rule, applied here).
 */
export function parseMarkdown(text) {
  const counts = { italics: 0, images: 0, html: 0, references: 0, truncated: 0 };
  const blocks = [];
  const src = String(text).replace(/\r\n?/g, "\n");
  const lines = src.split("\n");
  /* A DOCUMENT'S final newline is A terminator and not an empty last line. `split` yields a
   * trailing "" for it, and a block that collects raw lines to its end -- an unclosed fence --
   * would take that "" as a line of its own content. Measured: "```\nnever closed\n" parsed to
   * two code lines, the second blank. A paragraph never saw it, because a blank line ends one. */
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();

  const refs = collectRefs(lines);

  /** The open list's indents, outermost first, so a marker at column 4 under one at column 0 is
   *  depth 1 whether the document indents by two spaces or by four. A stack and not
   *  `indent / 2`, because both conventions are in use and the arithmetic picks one of them. */
  const stack = [];
  /** The next number each ordered depth will print. Markdown renumbers from the list's own start
   *  and ignores what the source wrote after it, which is the behaviour that makes a list whose
   *  source is all `1.` come out numbered. */
  const counters = [];
  let para = null;
  let i = 0;
  /** Whether the line just read was blank.
   *
   *  It gates the lazy continuation below, and it exists because of a measured defect: a blockquote
   *  two lines under a list item was absorbed INTO that item, so `> a quote` came out as the
   *  tail of `[x] done`. A list survives a blank line — a loose list is still one list — so the
   *  indent stack could not carry this, and the rule markdown actually has is about adjacency: a
   *  line continues an item only when it is the NEXT line. */
  let sawBlank = true;

  /** End the open paragraph, if any. Every block start calls it; the alternative is a flush at
   *  eleven call sites and one of them forgotten. */
  const endPara = () => {
    if (!para) return;
    blocks.push(para);
    para = null;
  };

  const depthFor = (indent) => {
    while (stack.length > 0 && indent < stack[stack.length - 1]) stack.pop();
    if (stack.length === 0 || indent > stack[stack.length - 1]) stack.push(indent);
    return Math.min(MD_MAX_DEPTH, stack.length - 1);
  };

  while (i < lines.length) {
    /* A definition line is not content. `collectRefs` has already read it, and it ends whatever
     * paragraph preceded it for the same reason a blank line does -- a link list under a paragraph
     * is a new block, not a continuation of that sentence. */
    if (refs.taken.has(i)) {
      endPara();
      sawBlank = true;
      i += 1;
      continue;
    }

    let line = lines[i];
    let quote = 0;
    while (RE_QUOTE.test(line)) {
      quote += 1;
      line = line.replace(RE_QUOTE, "");
    }

    if (line.trim() === "") {
      endPara();
      /* A blank line ends the list's lazy continuation but not the list. A loose list — items
       * separated by blanks — is still one list, so the indent stack survives; what ends a list is
       * a block at or left of its outermost marker, which `depthFor` handles. */
      sawBlank = true;
      i += 1;
      continue;
    }

    /* The PREVIOUS line's blankness, taken before this line clears it, because the lazy
     * continuation below is the one branch that asks about adjacency. */
    const wasBlank = sawBlank;
    sawBlank = false;

    const fence = RE_FENCE.exec(line);
    if (fence) {
      endPara();
      const mark = fence[2][0];
      const want = fence[2].length;
      const body = [];
      i += 1;
      let closed = false;
      for (; i < lines.length; i += 1) {
        const raw = lines[i].replace(RE_QUOTE, "");
        const end = new RegExp(`^\\s*${mark === "`" ? "`" : "~"}{${want},}\\s*$`).exec(raw);
        if (end) { closed = true; i += 1; break; }
        body.push(raw);
      }
      if (!closed) counts.truncated += 1;
      blocks.push({
        kind: B_CODE, lines: body, lang: fence[3] || "", quote,
        depth: stack.length > 0 ? Math.min(MD_MAX_DEPTH, stack.length - 1) : 0,
        fenced: true, closed,
      });
      continue;
    }

    /* A setext heading is an underline beneath A PARAGRAPH, and it MUST be tested BEFORE
     * `RE_RULE` because `---` matches both. Which one it is depends on what is above it: under
     * text it underlines that text, and under a blank line it is a thematic break. An earlier
     * draft of this file put the test after `RE_RULE` and claimed the order was safe because this
     * branch needs an open paragraph -- but `RE_RULE` does not ask about one, so it matched first
     * and every `Sub\n---` in the tree came out as a paragraph followed by a rule.
     * `bench/markdown/probe.mjs` found it; the comment was the defect as much as the order was. */
    if (para && RE_SETEXT.test(line) && para.lines.length > 0) {
      const level = line.trim().startsWith("=") ? 1 : 2;
      const body = para.lines.join(" ");
      para = null;
      blocks.push({
        kind: B_HEADING, level, spans: parseInline(body, counts, refs), quote, depth: 0,
      });
      i += 1;
      continue;
    }

    if (RE_RULE.test(line)) {
      endPara();
      stack.length = 0;
      counters.length = 0;
      blocks.push({ kind: B_RULE, quote, depth: 0 });
      i += 1;
      continue;
    }

    const atx = RE_ATX.exec(line);
    if (atx) {
      endPara();
      /* A heading ends every open list. It is a document-level break, and carrying a list's indent
       * across one puts a top-level section inside the bullet above it. */
      stack.length = 0;
      counters.length = 0;
      const body = (atx[2] || "").replace(/\s+#+\s*$/, "");
      blocks.push({
        kind: B_HEADING, level: atx[1].length, spans: parseInline(body, counts, refs), quote,
        depth: 0,
      });
      i += 1;
      continue;
    }

    const item = RE_ITEM.exec(line);
    if (item) {
      endPara();
      const indent = item[1].replace(/\t/g, "    ").length;
      const depth = depthFor(indent);
      const ordered = /\d/.test(item[2]);
      if (!ordered) counters[depth] = null;
      else if (typeof counters[depth] !== "number") counters[depth] = parseInt(item[2], 10);
      else counters[depth] += 1;
      for (let d = depth + 1; d < counters.length; d += 1) counters[d] = undefined;
      let content = item[4];
      const task = RE_TASK.exec(content);
      if (task) content = content.slice(task[0].length);
      blocks.push({
        kind: B_ITEM, depth, ordered, quote,
        number: ordered ? counters[depth] : 0,
        task: task ? (task[1] === " " ? "todo" : "done") : "",
        spans: parseInline(content, counts, refs),
      });
      i += 1;
      continue;
    }

    /* A table is A row plus A delimiter row, tested together: the header is the line in hand and
     * the delimiter is the next one, so a paragraph that happens to contain a pipe stays a
     * paragraph. */
    if (line.includes("|") && i + 1 < lines.length
        && RE_TDELIM.test(lines[i + 1].replace(RE_QUOTE, ""))) {
      endPara();
      const align = tableAlign(lines[i + 1].replace(RE_QUOTE, ""));
      const head = tableCells(line).map((c) => parseInline(c, counts, refs));
      const rows = [];
      i += 2;
      for (; i < lines.length; i += 1) {
        const raw = lines[i].replace(RE_QUOTE, "");
        if (raw.trim() === "" || !raw.includes("|")) break;
        rows.push(tableCells(raw).map((c) => parseInline(c, counts, refs)));
      }
      blocks.push({ kind: B_TABLE, head, rows, align, quote, depth: 0 });
      continue;
    }

    /* An indented code block, and only outside A LIST. Four spaces inside a list is the
     * continuation of an item, which is why this test comes after `RE_ITEM` and asks the stack. */
    if (stack.length === 0 && !para && /^(?: {4}|\t)/.test(line)) {
      const body = [];
      for (; i < lines.length; i += 1) {
        const raw = lines[i].replace(RE_QUOTE, "");
        if (raw.trim() !== "" && !/^(?: {4}|\t)/.test(raw)) break;
        body.push(raw.replace(/^(?: {4}|\t)/, ""));
      }
      while (body.length > 0 && body[body.length - 1].trim() === "") body.pop();
      blocks.push({ kind: B_CODE, lines: body, lang: "", quote, depth: 0, fenced: false,
        closed: true });
      continue;
    }

    /* A PARAGRAPH, and the lazy continuation of an item. A non-blank line under an item and to the
     * right of nothing in particular continues that item, which is what makes a wrapped bullet one
     * bullet. The item's own spans are extended rather than a paragraph opened, because a
     * paragraph at item depth would be drawn under the marker rather than beside it. */
    const prev = blocks[blocks.length - 1];
    if (!para && !wasBlank && stack.length > 0 && prev && prev.kind === B_ITEM
        && prev.quote === quote) {
      const more = parseInline(` ${line.trim()}`, counts, refs);
      for (const s of more) {
        const last = prev.spans[prev.spans.length - 1];
        if (last && last.marks === s.marks && last.href === s.href) last.text += s.text;
        else prev.spans.push(s);
      }
      i += 1;
      continue;
    }

    /* A paragraph at the left margin after A blank line ends the list. Without it the indent stack
     * outlives the list it described, and the next indented block is read as an item's continuation
     * rather than as the code block it is. */
    if (!para && wasBlank && !/^\s/.test(line)) {
      stack.length = 0;
      counters.length = 0;
    }
    if (!para) para = { kind: B_PARA, lines: [], spans: [], quote, depth: 0 };
    /* Two trailing spaces are A hard break. Recorded per line rather than resolved here, because
     * the paragraph's spans are parsed once at the end — a break is a line boundary and the
     * inline parse does not see lines. */
    para.lines.push(line.replace(/\s+$/, line.match(/ {2,}$/) ? "\u0000" : ""));
    i += 1;
  }
  endPara();

  /* The footnotes, as the last blocks, under a rule. GFM puts them at the foot of the document
   * whatever order the definitions were written in, and that is the one place they can go here:
   * the block model is flat, so a note cannot be drawn beside the line citing it, and there is no
   * superscript to mark it with in any case.
   *
   * Every defined note is drawn, cited or not. A definition is something the writer wrote, and a
   * viewer that hid the uncited ones would be deleting text to make its own output tidier. They
   * are appended as `lines`, not as spans, so the deferred inline pass below parses them exactly
   * as it parses every other paragraph -- a second call here would be a second definition of what
   * a paragraph's inline parse is. */
  if (refs.notes.size > 0) {
    blocks.push({ kind: B_RULE, depth: 0, quote: 0 });
    for (const note of refs.notes.values()) {
      blocks.push({
        kind: B_PARA, depth: 0, quote: 0, lines: [`[${note.mark}] ${note.body}`],
      });
    }
  }

  /* The paragraphs' inline parse, deferred to here for one reason: a setext underline turns the
   * paragraph above it into a heading, and a paragraph already parsed into spans would have to be
   * un-parsed. The hard-break mark is a NUL, which cannot occur in the source: the file is decoded
   * UTF-8 and a NUL byte would have made it unreadable long before this. */
  for (const b of blocks) {
    if (b.kind !== B_PARA) continue;
    b.spans = parseInline(b.lines.join(" "), counts, refs);
    delete b.lines;
  }

  return { blocks, counts };
}

/* ---- the ruler ------------------------------------------------------------------------------
 *
 * A program cannot measure A STRING: the renderer has the font. `/dev/advance` is the system's one
 * answer (constraints 302, 303) and `src/bin/editor.mjs` carries the argument. This is the same
 * arithmetic for a PROPORTIONAL face, which is harder in exactly two ways and no others.
 */

/** The character an unpriced code point is measured AS. The table prices printable ASCII
 *  (`ADV_CP_MIN`..`ADV_CP_MAX`) and nothing else, so an em dash, an accent or a CJK glyph has no
 *  width here. `n` is the conventional stand-in for an average advance and is what an em dash is
 *  nearly exactly as wide as; the substitution is COUNTED, so a document of accented prose says so
 *  on its band rather than wrapping slightly wrong in silence. */
const SUBSTITUTE = "n";

/**
 * WHAT A derived row is multiplied by so it is an upper bound and never A DEFICIT.
 *
 * `src/bin/editor.mjs` derives an unpriced size by scaling the nearest priced row, and argues the
 * factor is exact to one part in 100,000. **That argument is about the mono rows and does not
 * carry here.** Measured by `bench/markdown/probe.mjs` over `src/kernel/advance.mjs`'s own table:
 * `advance / size` is constant to 0.001% across `TEXT_SIZES` for `mono` and `mono-bold`, and varies
 * by up to 28.98% for `ui` — worst at the comma, a narrow glyph the renderer rounds. A heading
 * sized off a scaled UI row is therefore NOT a measurement, and a comment saying it was would be
 * the laundered claim `docs/STYLE.md` S5 is about.
 *
 * So the error was measured on whole words, which is what a wrap actually prices. Over the 28,714
 * distinct printable-ASCII words of this repository's own prose, predicting each priced size from
 * the nearest other one UNDER-estimates a word by at most 2.912% (`ui` and `ui-bold` alike), and
 * predicting a doubled size — the heading case at dpr 2, where 24 CSS px is 48 surface px and the
 * table stops at 26 — under-estimates by at most 2.79%. The over-estimates run to 28% and cost
 * nothing: a word priced too wide wraps one word early.
 *
 * 1.04 AND NOT 1.030, FOR `MONO_ADVANCE_PER_PX`'S REASON. A caller uses this to decide what FITS,
 * so slack leaves a line short of the column and a deficit lets the renderer draw past it. 1.03
 * clears the measured 2.912% by one part in 100,000, which is no margin at all for a word this
 * corpus does not contain.
 */
export const MD_DERIVED_SLACK = 1.04;

/**
 * A measuring function over the decoded `/dev/advance` table, plus the ledger of what it had to
 * approximate.
 *
 * `width(text, size, flags)` answers SURFACE px. Two approximations, each counted separately
 * because they are different claims:
 *
 * - **A size outside `TEXT_SIZES` has no row**, so the nearest priced row is scaled and then
 *   inflated by `MD_DERIVED_SLACK`, which makes it an upper bound over the measured corpus.
 * - **A code point outside printable ASCII has no advance**, so it is priced as `SUBSTITUTE`.
 *
 * `null` IS NOT A RETURN. A caller laying out a document cannot act on "unknown width" — there is
 * no honest place to put the next word — so this answers a number and says, on the ledger, what
 * kind of number it is. That is the opposite of `advanceWidth`'s own contract, deliberately: that
 * function serves a caret, where a wrong number is a visible lie, and this one serves a wrap, where
 * a missing number is a blank window.
 */
export function makeRuler(advances) {
  const ledger = { substituted: 0, derivedSizes: [], priced: 0 };
  const rows = (advances && advances.adv) || {};
  /** Every advance row memoised per (family, size) — including the derived ones, so the nearest-row
   *  scan runs once per size and not once per word. */
  const cache = new Map();

  const rowFor = (key, size) => {
    const ck = `${key}:${size}`;
    const had = cache.get(ck);
    if (had !== undefined) return had;
    const fam = rows[key];
    let made = null;
    if (fam && fam[size]) {
      made = fam[size];
      ledger.priced += 1;
    } else if (fam) {
      const near = TEXT_SIZES.reduce(
        (best, s) => (fam[s] && Math.abs(s - size) < Math.abs(best - size) ? s : best),
        TEXT_SIZES[0],
      );
      if (fam[near]) {
        const k = (size / near) * MD_DERIVED_SLACK;
        made = fam[near].map((v) => v * k);
        if (!ledger.derivedSizes.includes(size)) ledger.derivedSizes.push(size);
      }
    }
    cache.set(ck, made);
    return made;
  };

  const width = (text, size, flags = 0) => {
    const px = Math.max(1, Math.round(size));
    const row = rowFor(advanceKey(flags), px);
    if (!row) return 0;
    let w = 0;
    const sub = row[SUBSTITUTE.codePointAt(0) - ADV_CP_MIN];
    for (const ch of String(text)) {
      const cp = ch.codePointAt(0);
      if (cp >= ADV_CP_MIN && cp <= ADV_CP_MAX) w += row[cp - ADV_CP_MIN];
      else { w += sub; ledger.substituted += 1; }
    }
    return w;
  };

  /** Whether the table priced anything at all. A ruler over a table that did not decode measures
   *  every run at zero, and a document laid out at zero width is a window of overlapping text with
   *  nothing saying why — so the caller MUST test this and refuse. */
  const usable = () => rowFor(advanceKey(0), TEXT_SIZES[0]) !== null;

  return { width, ledger, usable };
}

/* ---- the layout ------------------------------------------------------------------------------
 *
 * Blocks plus a width plus a ruler gives placed runs, in SURFACE px, in DOCUMENT space — y grows
 * downwards from 0 and the caller subtracts its scroll. Document space and not view space is what
 * lets the caller cull: a run whose y is off screen is skipped without the layout knowing where
 * the window is.
 *
 * A role and not an RGBA. The model names `ink`, `head`, `link`, `code`; the caller maps those to
 * `paletteFor`'s values. A document declares no colours — unlike a PDF, which is why
 * `src/views/pdf.mjs` carries rgba and this does not — so the colours are the shell's, and binding
 * them here would mean re-laying out a document to answer a `SIGUSR1`.
 */

/** The type sizes and spacings, in CSS px. The caller scales them; see `scaleMetrics`. */
export const MD_METRICS = Object.freeze({
  /** Body text, and the leading as a MULTIPLE of it rather than a second length: prose set at 13
   *  with 19 of leading and prose set at 15 with 19 are two different textures, and a ratio keeps
   *  one. 1.45 is the ratio measured off this tree's own prose files at 90 columns. */
  bodyPx: 13,
  lead: 1.45,
  /** The heading sizes, biggest first, indexed by level - 1. They come out of `TEXT_SIZES` and not
   *  from a ratio, because a size off that list has no priced advance row at dpr 1 — so a ladder
   *  this file invented would be derived at every size on the commonest display. */
  headPx: Object.freeze([24, 20, 17, 15, 13, 13]),
  /** The space above a heading, as a multiple of the body size. Above and not below, so the first
   *  block in a document needs no special case — the caller starts at `padPx`. */
  headAbove: 1.1,
  headBelow: 0.45,
  /** The space between blocks of the same kind, as a multiple of the body size. */
  gap: 0.75,
  /** A list's indent per depth, and the gutter its marker is drawn in. */
  indentPx: 22,
  markerPx: 16,
  /** A blockquote's indent per level, and the width of the bar drawn in it. */
  quotePx: 14,
  quoteBarPx: 3,
  /** A code block's padding inside its plate, and its type size. Mono is set a point smaller than
   *  the body because at one size a monospace face reads larger than a proportional one. */
  codePx: 12,
  codePadPx: 8,
  /** A table cell's padding and the rule between rows. */
  cellPadPx: 6,
  /** The document's own margin inside the window. */
  padPx: 16,
  /** The widest a line of prose is set, in CSS px, however wide the window is.
   *
   *  A measure and not A FILL. A line of 120 characters is measurably harder to read than one of
   *  70 — the reason every document system since the first has had a margin — and a maximised
   *  window on a 27-inch display is 1500 px of it. The column is CENTRED in the window, so widening
   *  the window still does something: it stops the column being narrower than this. */
  measurePx: 760,
  /** How far a thematic break's rule is inset from the column. */
  rulePx: 1,
});

/** `MD_METRICS` in surface px. Every length is multiplied and every ratio is not, which is the
 *  whole of the conversion: a ratio is dimensionless and scaling it would square the leading. */
export function scaleMetrics(m, scale) {
  const px = (v) => Math.max(1, Math.round(v * scale));
  return Object.freeze({
    bodyPx: px(m.bodyPx),
    lead: m.lead,
    headPx: Object.freeze(m.headPx.map(px)),
    headAbove: m.headAbove,
    headBelow: m.headBelow,
    gap: m.gap,
    indentPx: px(m.indentPx),
    markerPx: px(m.markerPx),
    quotePx: px(m.quotePx),
    quoteBarPx: px(m.quoteBarPx),
    codePx: px(m.codePx),
    codePadPx: px(m.codePadPx),
    cellPadPx: px(m.cellPadPx),
    padPx: px(m.padPx),
    measurePx: px(m.measurePx),
    rulePx: Math.max(1, Math.round(m.rulePx * scale)),
  });
}

/** A span split into the pieces a line may break between: words and the spaces around them. A code
 *  span breaks at its spaces too — an unbreakable one overruns the column, and a reader cannot
 *  scroll a line they cannot see the end of. */
function tokensOf(spans) {
  const out = [];
  for (const s of spans) {
    for (const part of s.text.split(/(\s+|\u0000)/)) {
      if (part === "") continue;
      if (part === "\u0000") {
        out.push({ text: "", marks: s.marks, href: s.href, brk: true });
        continue;
      }
      out.push({ text: part, marks: s.marks, href: s.href, space: /^\s+$/.test(part) });
    }
  }
  return out;
}

/**
 * Wrap `spans` into lines of placed runs inside `width`, at `size`.
 *
 * Returns `[{runs:[{text, marks, href, x, w}], w}]` with `x` relative to the line's left edge. The
 * runs are MERGED by marks, for the reason `parseInline` merges spans: one display-list header per
 * phrase and not one per word.
 */
export function wrapSpans(spans, { width, size, ruler, bold = false }) {
  const toks = tokensOf(spans);
  const lines = [];
  let cur = [];
  let x = 0;

  const emit = () => {
    /* A trailing space is dropped from A wrapped line, and the drop is what keeps a centred or
     * right-aligned cell honest: the space is why the line broke and is not part of it. */
    while (cur.length > 0 && cur[cur.length - 1].space) {
      x -= cur[cur.length - 1].w;
      cur.pop();
    }
    const runs = [];
    for (const t of cur) {
      const last = runs[runs.length - 1];
      if (last && last.marks === t.marks && last.href === t.href) {
        last.text += t.text;
        last.w += t.w;
      } else runs.push({ text: t.text, marks: t.marks, href: t.href, x: t.x, w: t.w });
    }
    lines.push({ runs, w: x });
    cur = [];
    x = 0;
  };

  for (const t of toks) {
    if (t.brk) { emit(); continue; }
    const marks = bold ? t.marks | SP_BOLD : t.marks;
    const w = ruler.width(t.text, size, textFlagsOf(marks));
    /* A leading space on A wrapped line is dropped, never drawn: it is the join between the word
     * that fitted and the one that did not. */
    if (t.space && cur.length === 0) continue;
    if (x + w > width && cur.length > 0 && !t.space) emit();
    cur.push({ text: t.text, marks, href: t.href, space: t.space, x, w });
    x += w;
  }
  if (cur.length > 0) emit();
  if (lines.length === 0) lines.push({ runs: [], w: 0 });
  return lines;
}

/** A bullet's mark by depth. Three and then it repeats, which is what every list in every document
 *  system does; a fourth shape at depth 3 is a shape nobody recognises. The mark is printable
 *  ASCII because `advanceWidth` prices nothing else — a real bullet would be measured as a
 *  substitute and drawn in whatever the renderer has. */
const BULLETS = Object.freeze(["*", "-", "+"]);

/** A task box, as text, for the same reason `BULLETS` are ASCII. */
const TASK_MARK = Object.freeze({ todo: "[ ]", done: "[x]" });

/**
 * The document, placed.
 *
 * Returns `{height, runs, rects, rules, width, left}`:
 *
 * - `runs` are `{text, x, y, size, flags, role, href, w}` — `w` is the measured extent, which the
 *   caller needs for a link's underline and a strike's line and would otherwise re-measure.
 * - `rects` are `{x, y, w, h, role}`: a code block's plate, a table's header band, a quote's bar.
 * - `rules` are `{x, y, w, role}`: a thematic break, a table's rules, a heading's underline.
 *
 * `left` is where the column starts, so the caller can place a right-hand gutter against it.
 */
export function layoutDoc(blocks, { width, metrics, ruler }) {
  const m = metrics;
  const colW = Math.min(width - 2 * m.padPx, m.measurePx);
  const left = Math.max(m.padPx, Math.round((width - colW) / 2));
  const runs = [];
  const rects = [];
  const rules = [];
  let y = m.padPx;
  let prevKind = "";

  const lineH = (size) => Math.round(size * m.lead);

  /** The indent a block carries: its list depth, plus its quote level. One sum in one place, so a
   *  paragraph inside a quote inside a list cannot be indented by two of the three. */
  const indentOf = (b) => (b.depth || 0) * m.indentPx + (b.quote || 0) * m.quotePx;

  /** A quote's bars, drawn down the height a block occupied. Drawn per block rather than per quote
   *  because the model is flat: the bar's extent is known only once the block it belongs to has
   *  been placed. */
  const quoteBars = (b, top, bottom) => {
    for (let q = 0; q < (b.quote || 0); q += 1) {
      rects.push({
        x: left + (b.depth || 0) * m.indentPx + q * m.quotePx,
        y: top, w: m.quoteBarPx, h: Math.max(1, bottom - top), role: "quote",
      });
    }
  };

  /** Place one wrapped line's runs at `y`, in `role`, and return the next y. */
  const placeLines = (lines, { x0, size, role, w, align = -1 }) => {
    const h = lineH(size);
    for (const ln of lines) {
      let shift = 0;
      if (align === 0) shift = Math.round((w - ln.w) / 2);
      else if (align === 1) shift = w - ln.w;
      for (const r of ln.runs) {
        if (r.text.trim() === "") continue;
        runs.push({
          text: r.text, x: x0 + shift + r.x, y, w: r.w, size,
          flags: textFlagsOf(r.marks), marks: r.marks, href: r.href,
          role: (r.marks & SP_LINK) ? "link" : ((r.marks & SP_CODE) ? "code" : role),
        });
      }
      y += h;
    }
    return y;
  };

  for (const b of blocks) {
    const ind = indentOf(b);
    const x0 = left + ind;
    const w = Math.max(m.bodyPx * 4, colW - ind);
    const top = y;

    if (b.kind === B_HEADING) {
      const size = m.headPx[Math.min(m.headPx.length - 1, b.level - 1)];
      if (prevKind !== "") y += Math.round(m.bodyPx * m.headAbove);
      const at = y;
      placeLines(wrapSpans(b.spans, { width: w, size, ruler, bold: true }),
        { x0, size, role: "head", w });
      /* A rule under the top two levels, which is what every markdown renderer does and what the
       * document's own `===` and `---` underlines are asking for. Not under level 3 and below: a
       * rule every two paragraphs is a page of rules. */
      if (b.level <= 2) {
        y += Math.round(m.bodyPx * 0.2);
        rules.push({ x: x0, y, w, role: "rule" });
        y += m.rulePx;
      }
      y += Math.round(m.bodyPx * m.headBelow);
      quoteBars(b, at, y);
    } else if (b.kind === B_PARA) {
      if (prevKind !== "") y += Math.round(m.bodyPx * m.gap);
      const at = y;
      placeLines(wrapSpans(b.spans, { width: w, size: m.bodyPx, ruler }),
        { x0, size: m.bodyPx, role: "ink", w });
      quoteBars(b, at, y);
    } else if (b.kind === B_ITEM) {
      if (prevKind !== B_ITEM) y += Math.round(m.bodyPx * m.gap);
      const at = y;
      const mark = b.task
        ? TASK_MARK[b.task]
        : (b.ordered ? `${b.number}.` : BULLETS[b.depth % BULLETS.length]);
      const markW = ruler.width(mark, m.bodyPx, 0);
      /* The marker is right-aligned in its gutter, so `9.` and `10.` put their content at the same
       * x. A left-aligned number makes a ten-item list step sideways at the tenth. */
      runs.push({
        text: mark, x: x0 + Math.max(0, m.markerPx - markW), y, w: markW, size: m.bodyPx,
        flags: 0, marks: 0, href: "", role: b.task === "done" ? "dim" : "ink",
      });
      placeLines(wrapSpans(b.spans, { width: Math.max(m.bodyPx * 4, w - m.markerPx - m.cellPadPx),
        size: m.bodyPx, ruler }),
      { x0: x0 + m.markerPx + m.cellPadPx, size: m.bodyPx, role: "ink", w });
      quoteBars(b, at, y);
    } else if (b.kind === B_CODE) {
      if (prevKind !== "") y += Math.round(m.bodyPx * m.gap);
      const at = y;
      const h = b.lines.length * lineH(m.codePx) + 2 * m.codePadPx;
      rects.push({ x: x0, y, w, h, role: "plate" });
      let ty = y + m.codePadPx;
      for (const ln of b.lines) {
        /* A code line is not wrapped, and that is the decision. Wrapping code changes what it says:
         * a continuation line in a shell command reads as a second command. It is CLIPPED to the
         * plate by the caller's own clip, and the status band counts the lines that did not fit,
         * so a reader is told rather than shown a line that stops mid-word. */
        const tw = ruler.width(ln, m.codePx, DLT_MONO);
        runs.push({
          text: ln, x: x0 + m.codePadPx, y: ty, w: tw, size: m.codePx,
          flags: DLT_MONO, marks: SP_CODE, href: "", role: "code",
          over: Math.max(0, Math.round(tw - (w - 2 * m.codePadPx))),
        });
        ty += lineH(m.codePx);
      }
      y += h;
      quoteBars(b, at, y);
    } else if (b.kind === B_RULE) {
      y += Math.round(m.bodyPx * m.gap);
      rules.push({ x: x0, y, w, role: "rule" });
      y += m.rulePx + Math.round(m.bodyPx * m.gap);
    } else if (b.kind === B_TABLE) {
      if (prevKind !== "") y += Math.round(m.bodyPx * m.gap);
      const at = y;
      const cols = Math.max(1, b.head.length,
        ...b.rows.map((r) => r.length));
      /* Every column the same width. A measured column — the widest cell in it — needs two passes
       * over the table and a policy for the case where the sum exceeds the column, and a table
       * wider than the measure has nowhere to go. Equal columns are what a reader can predict. */
      const cw = Math.floor((w - (cols - 1) * m.rulePx) / cols);
      const headLines = [];
      for (let c = 0; c < cols; c += 1) {
        headLines.push(wrapSpans(b.head[c] || [], {
          width: cw - 2 * m.cellPadPx, size: m.bodyPx, ruler, bold: true,
        }));
      }
      const headRows = headLines.reduce((n, l) => Math.max(n, l.length), 1);
      const headH = headRows * lineH(m.bodyPx) + 2 * m.cellPadPx;
      rects.push({ x: x0, y, w, h: headH, role: "plate" });
      for (let c = 0; c < cols; c += 1) {
        const save = y;
        y += m.cellPadPx;
        placeLines(headLines[c], {
          x0: x0 + c * (cw + m.rulePx) + m.cellPadPx, size: m.bodyPx, role: "head",
          w: cw - 2 * m.cellPadPx, align: b.align[c] ?? -1,
        });
        y = save;
      }
      y += headH;
      for (const row of b.rows) {
        rules.push({ x: x0, y, w, role: "rule" });
        y += m.rulePx;
        const cellLines = [];
        for (let c = 0; c < cols; c += 1) {
          cellLines.push(wrapSpans(row[c] || [], {
            width: cw - 2 * m.cellPadPx, size: m.bodyPx, ruler,
          }));
        }
        const rowH = cellLines.reduce((n, l) => Math.max(n, l.length), 1) * lineH(m.bodyPx)
          + 2 * m.cellPadPx;
        for (let c = 0; c < cols; c += 1) {
          const save = y;
          y += m.cellPadPx;
          placeLines(cellLines[c], {
            x0: x0 + c * (cw + m.rulePx) + m.cellPadPx, size: m.bodyPx, role: "ink",
            w: cw - 2 * m.cellPadPx, align: b.align[c] ?? -1,
          });
          y = save;
        }
        y += rowH;
      }
      quoteBars(b, at, y);
    }
    prevKind = b.kind;
    if (y < top) y = top;
  }

  return { height: y + m.padPx, runs, rects, rules, width, left, colW };
}

/**
 * The document as plain text, one line per block — the `--text` route.
 *
 * It is what makes the parse checkable at a prompt rather than by photograph, which is
 * `src/bin/pdfview.mjs`'s argument for the same flag, and it is what `bench/markdown/probe.mjs`
 * scores. A viewer whose only output is pixels can only be checked by looking at it.
 */
export function docText(blocks) {
  const out = [];
  /* The hard-break mark becomes A line break here, which is what it means. `wrapSpans` reads the
   * NUL as a forced line start; a text route that printed it would emit a control character into a
   * pipe, and one that replaced it with a space would lose the break a reader asked for. */
  const flat = (spans) => spans.map((s) => s.text).join("");
  for (const b of blocks) {
    const pad = "  ".repeat(b.depth || 0) + "> ".repeat(b.quote || 0);
    if (b.kind === B_HEADING) out.push(`${pad}${"#".repeat(b.level)} ${flat(b.spans)}`);
    else if (b.kind === B_PARA) {
      for (const part of flat(b.spans).split("\u0000")) out.push(`${pad}${part.trim()}`);
    }
    else if (b.kind === B_RULE) out.push(`${pad}----`);
    else if (b.kind === B_CODE) for (const ln of b.lines) out.push(`${pad}    ${ln}`);
    else if (b.kind === B_ITEM) {
      const mark = b.task ? TASK_MARK[b.task] : (b.ordered ? `${b.number}.` : "*");
      out.push(`${pad}${mark} ${flat(b.spans)}`);
    } else if (b.kind === B_TABLE) {
      out.push(`${pad}${b.head.map(flat).join(" | ")}`);
      for (const r of b.rows) out.push(`${pad}${r.map(flat).join(" | ")}`);
    }
  }
  return out;
}

/** The document's headings, as `{level, text}`, for a reader who asks what is in a file before
 *  reading it. Derived from the blocks and not a second parse. */
export function outlineOf(blocks) {
  return blocks
    .filter((b) => b.kind === B_HEADING)
    .map((b) => ({ level: b.level, text: b.spans.map((s) => s.text).join("") }));
}

/** Every link the document carries, in order, deduplicated by destination. A viewer cannot follow
 *  one — there is no network in this system and `lockdown.mjs` has removed `fetch` — so the honest
 *  thing a reader is owed is the list of where the document points. */
export function linksOf(blocks) {
  const seen = new Set();
  const out = [];
  const walk = (spans) => {
    for (const s of spans || []) {
      if (!(s.marks & SP_LINK) || !s.href || seen.has(s.href)) continue;
      seen.add(s.href);
      out.push({ href: s.href, text: s.text });
    }
  };
  for (const b of blocks) {
    walk(b.spans);
    for (const c of b.head || []) walk(c);
    for (const r of b.rows || []) for (const c of r) walk(c);
  }
  return out;
}
