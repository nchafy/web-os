/**
 * A PDF file, read far enough to put a page on a screen that has no glyph outlines.
 *
 * This module is pure. It performs no I/O, closes over no capability and imports `/src/abi.mjs`
 * alone, which is what lets `src/kernel/exec.mjs`'s `PROGRAM_IMPORTS` name it and what lets
 * `bench/pdf/probe.mjs` exercise every clause below under plain node with no browser and no
 * kernel. A reader is handed bytes by `src/bin/pdfview.mjs`; nothing here knows where they came
 * from.
 *
 * ── What a page becomes, and why it is not pixels ──────────────────────────────────────────────
 *
 * The display list has no path op and a process cannot rasterize a glyph: the outlines live in the
 * PDF's own embedded font programs, and turning one into pixels is a scan converter plus a
 * hinting-free Type 1/CFF/TrueType interpreter. So a page is read as a `PageModel` — positioned
 * text runs, axis-aligned filled rectangles, and straight lines — and `src/bin/pdfview.mjs` draws
 * that model with `DL_TEXT`, `DL_FILL_RECT` and `DL_LINE` in the shell's own two typefaces.
 *
 * The consequence is stated rather than hidden, and `src/doc/pdfview.txt` states it to a reader:
 * **the glyphs on screen are this system's, not the document's.** A line's position, its size and
 * its words are the document's; the letterforms are Segoe UI or the mono stack. A PDF that draws
 * with curves, shading, or an image gets those parts counted and named, never silently omitted —
 * `dropped` on a `PageModel` is that count, broken down by cause.
 *
 * This is the same shape `src/bin/imgview.mjs` chose for a PNG and `src/bin/doom.mjs` for actors:
 * a named absence beats a plausible picture. A viewer that quietly dropped a figure would leave a
 * reader believing they had read the page.
 *
 * ── Why the whole file is parsed and not streamed ──────────────────────────────────────────────
 *
 * A PDF is random-access by construction: the cross-reference table is at the END of the file and
 * every object is reached by byte offset. There is no prefix of a PDF that is a PDF. So the
 * program slurps the file and hands the bytes over whole, and `PDF_MAX_BYTES` is the ceiling that
 * makes that a bounded promise rather than an open one.
 *
 * ── The recovery path is not a fallback, it is the common case ─────────────────────────────────
 *
 * Cross-reference tables go wrong in the wild: a file edited by a tool that did not update the
 * offsets, a file concatenated from two others, a file whose `startxref` points past its own end.
 * `parseDocument` therefore reads the table when it can and SCANS for `N G obj` when it cannot,
 * and records which route it took in `doc.route`. The scan is not a worse answer — it reads the
 * objects that are actually there — it is a slower one, and it cannot see an object that only an
 * object stream holds, which is why the table is tried first.
 */

import {
  DLT_BOLD, DLT_MONO, TEXT_SIZES,
} from "/src/abi.mjs";

/**
 * The largest file this module will read, in bytes.
 *
 * Derived from what a process can hold rather than from a figure about documents: the bytes are
 * slurped into one `Uint8Array` inside a process worker, every decoded stream is another
 * allocation beside it, and a page model holds one object per drawn item. 32 MiB is four times the
 * largest file this tree already carries (`src/share/doom/doom1.wad`, 7,345,679 B) and leaves the
 * decoded copies room to exist. A larger file is refused by name and is not truncated: half a PDF
 * parses, draws a plausible first page, and is wrong about every later one.
 */
export const PDF_MAX_BYTES = 32 * 1024 * 1024;

/** The longest single content stream this module will interpret, after decoding. A content stream
 *  is text and expands: the ceiling bounds the interpreter's own work rather than the file's. */
export const CONTENT_MAX_BYTES = 8 * 1024 * 1024;

/** How deep a page tree, a form XObject or a parse may nest before it is refused as a cycle. PDF
 *  permits a reference to point anywhere, including at its own ancestor, and a depth bound is the
 *  one defence that needs no visited set at every call site. */
export const MAX_DEPTH = 32;

/* ── Bytes, and the lexical classes the format is built from ────────────────────────────────── */

/** PDF's own whitespace set, ISO 32000-1 table 1: null, tab, line feed, form feed, carriage
 *  return, space. Byte 0 is whitespace here and in no other format this tree reads. */
const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);

/** The delimiters, ISO 32000-1 table 2. A token ends at one of these without consuming it. */
const DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);

const isWs = (b) => WS.has(b);
const isDelim = (b) => DELIM.has(b);
const isRegular = (b) => b !== undefined && !isWs(b) && !isDelim(b);
const isDigit = (b) => b >= 0x30 && b <= 0x39;

/** A byte range as a latin-1 string. Used for keywords and for names, never for a text payload:
 *  `decodeText` is what turns a document's bytes into something a reader should see. */
function latin1(bytes, from, to) {
  let out = "";
  for (let i = from; i < to; i += 1) out += String.fromCharCode(bytes[i]);
  return out;
}

/* ── Inflate ────────────────────────────────────────────────────────────────────────────────────
 *
 * `FlateDecode` is the filter on nearly every stream in a modern PDF, including the cross-
 * reference stream that has to be read before anything else can be found. So the decoder cannot be
 * optional and cannot be asynchronous.
 *
 * `DecompressionStream` exists in a process realm — `src/libos/lockdown.mjs` does not strip it —
 * and is deliberately not used. It is a stream, so it settles on a macrotask, and constraint 318
 * measured what that means here: a promise does not settle in a process that is parked in a
 * syscall or spinning. A parser that awaited it would be a parser that cannot run inside the poll
 * loop that drives this program, and the filter would then have to be hoisted out of the pure
 * module into the program, where no node probe can reach it. A synchronous decoder keeps the whole
 * parse a total function over bytes.
 */

/** Lengths 257..285, and the extra bits each code carries. RFC 1951 §3.2.5. */
const LEN_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
  35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
];
const LEN_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
  3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
  257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
  7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
];
/** The order the code-length code lengths arrive in. RFC 1951 §3.2.7. */
const CLEN_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/**
 * A canonical Huffman decoder, as the two flat arrays a bit-at-a-time walk needs: `counts[len]` is
 * how many codes have that length and `symbols` is every symbol ordered by (length, symbol).
 *
 * The flat form rather than a tree because a tree of 288 nodes is 288 allocations per block, and a
 * dynamic block rebuilds both tables. The walk below is RFC 1951's own decoding procedure.
 */
function huffman(lengths) {
  const counts = new Int32Array(16);
  for (const l of lengths) if (l > 0) counts[l] += 1;
  const offsets = new Int32Array(16);
  for (let l = 1; l < 15; l += 1) offsets[l + 1] = offsets[l] + counts[l];
  const symbols = new Int32Array(lengths.length);
  for (let s = 0; s < lengths.length; s += 1) {
    if (lengths[s] > 0) {
      symbols[offsets[lengths[s]]] = s;
      offsets[lengths[s]] += 1;
    }
  }
  return { counts, symbols };
}

/** A bit reader, least-significant bit first, which is deflate's order and the opposite of the
 *  order a Huffman code is read in — `decodeSym` takes one bit at a time for that reason. */
class Bits {
  constructor(bytes, at) {
    this.bytes = bytes;
    this.at = at;
    this.bit = 0;
    this.word = 0;
  }

  /** `n` bits as an integer. Past the end reads as zero rather than throwing: a truncated stream
   *  is reported by the caller as the short output it produced, which is more useful than an
   *  exception with no partial result. */
  take(n) {
    while (this.bit < n) {
      const b = this.at < this.bytes.length ? this.bytes[this.at] : 0;
      this.at += 1;
      this.word |= b << this.bit;
      this.bit += 8;
    }
    const v = this.word & ((1 << n) - 1);
    this.word >>>= n;
    this.bit -= n;
    return v;
  }

  align() {
    this.word = 0;
    this.bit = 0;
  }

  done() {
    return this.at >= this.bytes.length && this.bit === 0;
  }
}

/** One symbol out of `table`, walking code lengths from 1 up. Returns -1 for a code no length
 *  covers, which is a corrupt stream and stops the inflate. */
function decodeSym(bits, table) {
  let code = 0;
  let first = 0;
  let index = 0;
  for (let len = 1; len <= 15; len += 1) {
    code |= bits.take(1);
    const count = table.counts[len];
    if (code - first < count) return table.symbols[index + (code - first)];
    index += count;
    first = (first + count) << 1;
    code <<= 1;
  }
  return -1;
}

let FIXED_LIT = null;
let FIXED_DIST = null;

/** The fixed tables, built once. RFC 1951 §3.2.6 gives the lengths as literals, so they are
 *  written as the spec's four ranges rather than as a 288-entry array nobody can check. */
function fixedTables() {
  if (FIXED_LIT) return;
  const lit = new Uint8Array(288);
  for (let i = 0; i < 144; i += 1) lit[i] = 8;
  for (let i = 144; i < 256; i += 1) lit[i] = 9;
  for (let i = 256; i < 280; i += 1) lit[i] = 7;
  for (let i = 280; i < 288; i += 1) lit[i] = 8;
  FIXED_LIT = huffman(lit);
  FIXED_DIST = huffman(new Uint8Array(30).fill(5));
}

/**
 * Raw DEFLATE (RFC 1951) from `bytes` at `at`, into a growing output.
 *
 * Returns `{ out, ok, why }`. `ok: false` still carries everything decoded before the fault, and
 * that is deliberate: a PDF whose last stream is truncated still has readable pages, and refusing
 * the whole document for a damaged tail is the failure mode that leaves a reader with nothing.
 */
export function inflateRaw(bytes, at = 0, limit = CONTENT_MAX_BYTES) {
  fixedTables();
  const bits = new Bits(bytes, at);
  let out = new Uint8Array(Math.min(limit, Math.max(1024, (bytes.length - at) * 4)));
  let len = 0;
  /** Returns false when the output would pass `limit`, which stops the inflate.
   *
   *  The ceiling is not a precaution and it is not about documents that are legitimately large.
   *  Bytes that are not deflate at all still decode: an ENCRYPTED stream handed to this function
   *  is high-entropy noise whose first bits happen to name a dynamic block, and the literal and
   *  copy codes that follow describe a run with no end. Measured on a real encrypted file, the
   *  doubling reached a 4,831,838,208 byte allocation and the process died with a RangeError the
   *  caller could not tell from a bug in the parser. A bound turns that into the named refusal
   *  `decodeStream` already knows how to report. */
  const grow = (need) => {
    if (len + need <= out.length) return true;
    if (len + need > limit) return false;
    let size = out.length;
    while (size < len + need) size = Math.min(limit, size * 2);
    const next = new Uint8Array(size);
    next.set(out.subarray(0, len));
    out = next;
    return true;
  };
  /** Stop, keeping everything decoded so far. One definition, because every guard below ends the
   *  same way and nine copies of `out.subarray(0, len)` is nine chances to disagree about how much
   *  of the output is real. */
  const stop = (why) => ({ out: out.subarray(0, len), ok: false, why });
  const tooBig = () => stop(
    `the output passed the ${limit} byte ceiling, so these bytes are not deflate`,
  );
  for (;;) {
    const last = bits.take(1);
    const type = bits.take(2);
    if (type === 0) {
      bits.align();
      if (bits.at + 4 > bytes.length) return stop("a stored block ran past the end");
      const n = bytes[bits.at] | (bytes[bits.at + 1] << 8);
      bits.at += 4;
      if (bits.at + n > bytes.length) {
        return stop("a stored block declares more bytes than remain");
      }
      if (!grow(n)) return tooBig();
      out.set(bytes.subarray(bits.at, bits.at + n), len);
      len += n;
      bits.at += n;
    } else if (type === 1 || type === 2) {
      let lit = FIXED_LIT;
      let dist = FIXED_DIST;
      if (type === 2) {
        const hlit = bits.take(5) + 257;
        const hdist = bits.take(5) + 1;
        const hclen = bits.take(4) + 4;
        const clens = new Uint8Array(19);
        for (let i = 0; i < hclen; i += 1) clens[CLEN_ORDER[i]] = bits.take(3);
        const ctab = huffman(clens);
        const lens = new Uint8Array(hlit + hdist);
        for (let i = 0; i < lens.length;) {
          const sym = decodeSym(bits, ctab);
          if (sym < 0) return stop("a code length is not in the table");
          if (sym < 16) {
            lens[i] = sym;
            i += 1;
          } else if (sym === 16) {
            if (i === 0) return stop("a repeat with nothing to repeat");
            const prev = lens[i - 1];
            let n = 3 + bits.take(2);
            while (n > 0 && i < lens.length) { lens[i] = prev; i += 1; n -= 1; }
          } else if (sym === 17) {
            let n = 3 + bits.take(3);
            while (n > 0 && i < lens.length) { lens[i] = 0; i += 1; n -= 1; }
          } else {
            let n = 11 + bits.take(7);
            while (n > 0 && i < lens.length) { lens[i] = 0; i += 1; n -= 1; }
          }
        }
        lit = huffman(lens.subarray(0, hlit));
        dist = huffman(lens.subarray(hlit));
      }
      for (;;) {
        const sym = decodeSym(bits, lit);
        if (sym < 0) return stop("a literal code is not in the table");
        if (sym === 256) break;
        if (sym < 256) {
          if (!grow(1)) return tooBig();
          out[len] = sym;
          len += 1;
          continue;
        }
        const li = sym - 257;
        if (li >= LEN_BASE.length) return stop(`length code ${sym} is reserved`);
        const length = LEN_BASE[li] + bits.take(LEN_EXTRA[li]);
        const dsym = decodeSym(bits, dist);
        if (dsym < 0 || dsym >= DIST_BASE.length) {
          return stop("a distance code is not in the table");
        }
        const back = DIST_BASE[dsym] + bits.take(DIST_EXTRA[dsym]);
        if (back > len) return stop("a copy reaches before the start of the output");
        if (!grow(length)) return tooBig();
        // Byte at a time, and not `copyWithin`: an overlapping copy is how deflate expresses a run,
        // so a block copy would read bytes this loop has not written yet.
        let from = len - back;
        for (let i = 0; i < length; i += 1) {
          out[len] = out[from];
          len += 1;
          from += 1;
        }
      }
    } else {
      return stop("block type 3 is reserved");
    }
    if (last) break;
    if (bits.done()) return stop("the stream ended before its last block");
  }
  return { out: out.subarray(0, len), ok: true, why: "" };
}

/**
 * `FlateDecode`: a zlib wrapper (RFC 1950) when the first two bytes are one, raw deflate when they
 * are not.
 *
 * The sniff is the spec's own: CMF low nibble 8 for deflate, and the two bytes as a big-endian
 * number divisible by 31. Files in the wild carry both forms — the spec says zlib and a writer
 * that forgot the header is common enough that pdf.js carries the same tolerance — and guessing
 * wrong produces garbage that still decodes, so the test is made rather than assumed.
 */
export function flateDecode(bytes, limit = CONTENT_MAX_BYTES) {
  if (bytes.length >= 2 && (bytes[0] & 0x0f) === 8 && ((bytes[0] << 8) | bytes[1]) % 31 === 0) {
    const fdict = (bytes[1] & 0x20) !== 0;
    return inflateRaw(bytes, 2 + (fdict ? 4 : 0), limit);
  }
  return inflateRaw(bytes, 0, limit);
}

/* ── The other filters ───────────────────────────────────────────────────────────────────────── */

/** `ASCIIHexDecode`. An odd final digit is padded with a zero, which the spec requires rather than
 *  permits, and any non-hex byte that is not whitespace ends the data. */
export function asciiHexDecode(bytes) {
  const out = [];
  const stop = (why) => ({ out: Uint8Array.from(out), ok: false, why });
  let hi = -1;
  for (const b of bytes) {
    if (b === 0x3e) break;
    if (isWs(b)) continue;
    let v = -1;
    if (b >= 0x30 && b <= 0x39) v = b - 0x30;
    else if (b >= 0x41 && b <= 0x46) v = b - 0x41 + 10;
    else if (b >= 0x61 && b <= 0x66) v = b - 0x61 + 10;
    else return stop(`byte 0x${b.toString(16)} is not a hex digit`);
    if (hi < 0) hi = v;
    else { out.push((hi << 4) | v); hi = -1; }
  }
  if (hi >= 0) out.push(hi << 4);
  return { out: Uint8Array.from(out), ok: true, why: "" };
}

/** `ASCII85Decode`. The `z` shorthand for four zero bytes is handled; a `z` inside a group is the
 *  one malformation the spec names, and it is refused rather than ignored. */
export function ascii85Decode(bytes) {
  const out = [];
  const stop = (why) => ({ out: Uint8Array.from(out), ok: false, why });
  const group = [];
  let at = 0;
  // A leading `<~` is not in the PDF profile of the filter but is written by tools that share an
  // encoder with PostScript, so it is skipped when present rather than decoded as data.
  if (bytes.length >= 2 && bytes[0] === 0x3c && bytes[1] === 0x7e) at = 2;
  const flush = (n) => {
    while (group.length < 5) group.push(84);
    let v = 0;
    for (const g of group) v = v * 85 + g;
    const four = [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
    for (let i = 0; i < n - 1; i += 1) out.push(four[i]);
    group.length = 0;
  };
  for (; at < bytes.length; at += 1) {
    const b = bytes[at];
    if (isWs(b)) continue;
    if (b === 0x7e) break;
    if (b === 0x7a) {
      if (group.length !== 0) return stop("a `z` inside a group");
      out.push(0, 0, 0, 0);
      continue;
    }
    if (b < 0x21 || b > 0x75) {
      return stop(`byte 0x${b.toString(16)} is outside the base-85 alphabet`);
    }
    group.push(b - 0x21);
    if (group.length === 5) flush(5);
  }
  if (group.length === 1) return stop("a final group of one digit");
  if (group.length > 1) flush(group.length);
  return { out: Uint8Array.from(out), ok: true, why: "" };
}

/** `RunLengthDecode`. Length 128 is the end marker; 0..127 means that many literal bytes plus one;
 *  129..255 means one byte repeated 257 minus the length times. */
export function runLengthDecode(bytes, limit = CONTENT_MAX_BYTES) {
  const out = [];
  const stop = (why) => ({ out: Uint8Array.from(out), ok: false, why });
  const over = () => stop(`the output passed the ${limit} byte ceiling`);
  for (let at = 0; at < bytes.length;) {
    const n = bytes[at];
    at += 1;
    if (n === 128) break;
    if (n < 128) {
      const take = n + 1;
      if (at + take > bytes.length) return stop("a literal run past the end");
      if (out.length + take > limit) return over();
      for (let i = 0; i < take; i += 1) out.push(bytes[at + i]);
      at += take;
    } else {
      if (at >= bytes.length) return stop("a repeat with no byte to repeat");
      const b = bytes[at];
      at += 1;
      if (out.length + (257 - n) > limit) return over();
      for (let i = 0; i < 257 - n; i += 1) out.push(b);
    }
  }
  return { out: Uint8Array.from(out), ok: true, why: "" };
}

/**
 * `LZWDecode`, the TIFF-flavoured variable-code LZW the PDF spec specifies.
 *
 * `early` is the spec's own off-by-one: with `EarlyChange` 1, which is the default, the code width
 * grows one code sooner than the table strictly needs. A decoder that ignores it desynchronises
 * after the first 511 codes and produces text that starts correct and then turns to noise, which
 * is exactly the failure that looks like a font problem rather than a filter problem.
 */
export function lzwDecode(bytes, early = 1, limit = CONTENT_MAX_BYTES) {
  const out = [];
  let table = [];
  const reset = () => {
    table = new Array(256);
    for (let i = 0; i < 256; i += 1) table[i] = [i];
    table.push(null, null);
  };
  reset();
  let width = 9;
  let prev = null;
  let acc = 0;
  let nbits = 0;
  for (let at = 0; at <= bytes.length; at += 1) {
    if (at < bytes.length) {
      acc = (acc << 8) | bytes[at];
      nbits += 8;
    } else if (nbits < width) break;
    while (nbits >= width) {
      const code = (acc >>> (nbits - width)) & ((1 << width) - 1);
      nbits -= width;
      if (code === 256) {
        reset();
        width = 9;
        prev = null;
        continue;
      }
      if (code === 257) return { out: Uint8Array.from(out), ok: true, why: "" };
      let entry;
      if (code < table.length && table[code]) entry = table[code];
      else if (prev) entry = prev.concat(prev[0]);
      else return { out: Uint8Array.from(out), ok: false, why: `code ${code} with no prior entry` };
      if (out.length + entry.length > limit) {
        return {
          out: Uint8Array.from(out), ok: false,
          why: `the output passed the ${limit} byte ceiling`,
        };
      }
      for (const b of entry) out.push(b);
      if (prev) table.push(prev.concat(entry[0]));
      prev = entry;
      if (table.length + early >= (1 << width) && width < 12) width += 1;
    }
  }
  return { out: Uint8Array.from(out), ok: true, why: "" };
}

/**
 * The PNG and TIFF predictors a `FlateDecode` or `LZWDecode` stream may be filtered through.
 *
 * Not an optional refinement: every cross-reference STREAM in the wild is written with predictor
 * 12, so a parser without this reads the table that tells it where every object is as noise, finds
 * no catalog, and falls through to the scan on a perfectly good file. The PNG filters are the
 * five in the PNG specification, https://www.w3.org/TR/png-3/#9Filter-types.
 */
export function unpredict(data, { predictor = 1, colors = 1, bpc = 8, columns = 1 } = {}) {
  if (predictor <= 1) return { out: data, ok: true, why: "" };
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowLen = Math.ceil((colors * bpc * columns) / 8);
  if (predictor === 2) {
    // TIFF horizontal differencing. Only the 8-bit case is reversible with byte arithmetic; a
    // sub-byte depth needs bit unpacking, and reporting that is better than returning the
    // undifferenced bytes as though they were right.
    if (bpc !== 8) {
      return { out: data, ok: false, why: `TIFF predictor at ${bpc} bits per component` };
    }
    const out = Uint8Array.from(data);
    for (let r = 0; r + rowLen <= out.length; r += rowLen) {
      for (let i = bpp; i < rowLen; i += 1) out[r + i] = (out[r + i] + out[r + i - bpp]) & 0xff;
    }
    return { out, ok: true, why: "" };
  }
  const rows = Math.floor(data.length / (rowLen + 1));
  const out = new Uint8Array(rows * rowLen);
  let prior = new Uint8Array(rowLen);
  for (let r = 0; r < rows; r += 1) {
    const type = data[r * (rowLen + 1)];
    const src = data.subarray(r * (rowLen + 1) + 1, (r + 1) * (rowLen + 1));
    const dst = out.subarray(r * rowLen, (r + 1) * rowLen);
    for (let i = 0; i < rowLen; i += 1) {
      const raw = src[i] || 0;
      const left = i >= bpp ? dst[i - bpp] : 0;
      const up = prior[i];
      const upLeft = i >= bpp ? prior[i - bpp] : 0;
      let v;
      if (type === 0) v = raw;
      else if (type === 1) v = raw + left;
      else if (type === 2) v = raw + up;
      else if (type === 3) v = raw + ((left + up) >> 1);
      else if (type === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        v = raw + (pa <= pb && pa <= pc ? left : (pb <= pc ? up : upLeft));
      } else return { out: out.subarray(0, r * rowLen), ok: false, why: `PNG filter type ${type}` };
      dst[i] = v & 0xff;
    }
    prior = dst;
  }
  return { out, ok: true, why: "" };
}

/* ── The object model ───────────────────────────────────────────────────────────────────────── */

/** A name, `/Thing`. A class rather than a bare string so a name and a text string cannot be
 *  compared by accident: `/Filter` and the characters `Filter` are different objects in PDF and a
 *  parser that conflates them accepts a document the spec forbids. */
export class Name {
  constructor(value) {
    this.name = value;
  }
}

/** An indirect reference, `12 0 R`. */
export class Ref {
  constructor(num, gen) {
    this.num = num;
    this.gen = gen;
  }
}

/** A stream: its dictionary, and the raw bytes between `stream` and `endstream`. Decoding is
 *  `decodeStream`, which needs the document to resolve an indirect `/Length` or `/DecodeParms`. */
export class PdfStream {
  constructor(dict, raw) {
    this.dict = dict;
    this.raw = raw;
  }
}

export const isName = (v, s) => v instanceof Name && (s === undefined || v.name === s);
export const isDict = (v) => v instanceof Map;

/**
 * The lexer and the object parser, over one byte array.
 *
 * One class rather than a function per production because every production needs the same cursor
 * and the same end test, and threading an offset through twenty returns is where an off-by-one
 * hides. `at` is public: the document parser positions it from the cross-reference table.
 */
export class Parser {
  constructor(bytes, doc = null) {
    this.bytes = bytes;
    this.at = 0;
    this.doc = doc;
  }

  skipWs() {
    const { bytes } = this;
    for (;;) {
      while (this.at < bytes.length && isWs(bytes[this.at])) this.at += 1;
      if (bytes[this.at] !== 0x25) return;
      // A comment runs to the end of the line, and both line endings occur.
      while (this.at < bytes.length
        && bytes[this.at] !== 0x0a && bytes[this.at] !== 0x0d) this.at += 1;
    }
  }

  /** The next keyword or number as text, without consuming a delimiter. "" at the end. */
  readToken() {
    this.skipWs();
    const start = this.at;
    while (isRegular(this.bytes[this.at])) this.at += 1;
    if (this.at === start) return "";
    return latin1(this.bytes, start, this.at);
  }

  /** Look at the next token without consuming it. */
  peekToken() {
    const save = this.at;
    const t = this.readToken();
    this.at = save;
    return t;
  }

  /** A `/Name`, with `#xx` hex escapes resolved. The escape is the reason a name is parsed and not
   *  sliced: `/A#20B` and `/A B` are the same name and only one of them looks like one. */
  readName() {
    this.at += 1;
    let out = "";
    while (isRegular(this.bytes[this.at])) {
      const b = this.bytes[this.at];
      if (b === 0x23 && this.at + 2 < this.bytes.length) {
        const hex = latin1(this.bytes, this.at + 1, this.at + 3);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          this.at += 3;
          continue;
        }
      }
      out += String.fromCharCode(b);
      this.at += 1;
    }
    return new Name(out);
  }

  /**
   * A literal string, `(...)`, as bytes.
   *
   * Bytes and not a JS string, because what the bytes MEAN depends on the font's encoding and is
   * decided much later, in `decodeText`. Balanced unescaped parentheses nest, which is why this
   * cannot be a scan for the next `)`.
   */
  readLiteralString() {
    const { bytes } = this;
    this.at += 1;
    const out = [];
    let depth = 1;
    while (this.at < bytes.length) {
      const b = bytes[this.at];
      this.at += 1;
      if (b === 0x5c) {
        const e = bytes[this.at];
        this.at += 1;
        if (e === 0x6e) out.push(0x0a);
        else if (e === 0x72) out.push(0x0d);
        else if (e === 0x74) out.push(0x09);
        else if (e === 0x62) out.push(0x08);
        else if (e === 0x66) out.push(0x0c);
        else if (e === 0x0a) { /* a line continuation contributes nothing */ }
        else if (e === 0x0d) { if (bytes[this.at] === 0x0a) this.at += 1; }
        else if (e >= 0x30 && e <= 0x37) {
          let v = e - 0x30;
          for (let i = 0; i < 2 && bytes[this.at] >= 0x30 && bytes[this.at] <= 0x37; i += 1) {
            v = v * 8 + (bytes[this.at] - 0x30);
            this.at += 1;
          }
          out.push(v & 0xff);
        } else out.push(e);
        continue;
      }
      if (b === 0x28) { depth += 1; out.push(b); continue; }
      if (b === 0x29) {
        depth -= 1;
        if (depth === 0) break;
        out.push(b);
        continue;
      }
      out.push(b);
    }
    return Uint8Array.from(out);
  }

  /** A hex string, `<...>`, as bytes. An odd last digit is padded with zero, per the spec. */
  readHexString() {
    const { bytes } = this;
    this.at += 1;
    const out = [];
    let hi = -1;
    while (this.at < bytes.length && bytes[this.at] !== 0x3e) {
      const b = bytes[this.at];
      this.at += 1;
      let v = -1;
      if (b >= 0x30 && b <= 0x39) v = b - 0x30;
      else if (b >= 0x41 && b <= 0x46) v = b - 0x41 + 10;
      else if (b >= 0x61 && b <= 0x66) v = b - 0x61 + 10;
      else continue;
      if (hi < 0) hi = v;
      else { out.push((hi << 4) | v); hi = -1; }
    }
    if (hi >= 0) out.push(hi << 4);
    this.at += 1;
    return Uint8Array.from(out);
  }

  /**
   * One object. Returns `undefined` at the end of the input and for a token this does not know,
   * which the callers treat as a stop rather than as a value — a content-stream operator arrives
   * here as an unknown token and `runContent` reads it from `lastToken`.
   */
  readObject(depth = 0) {
    if (depth > MAX_DEPTH) return undefined;
    this.skipWs();
    const { bytes } = this;
    if (this.at >= bytes.length) return undefined;
    const b = bytes[this.at];
    if (b === 0x2f) return this.readName();
    if (b === 0x28) return this.readLiteralString();
    if (b === 0x5b) {
      this.at += 1;
      const arr = [];
      for (;;) {
        this.skipWs();
        if (this.at >= bytes.length) break;
        if (bytes[this.at] === 0x5d) { this.at += 1; break; }
        const before = this.at;
        const v = this.readObject(depth + 1);
        if (v === undefined) {
          // An unknown token inside an array is junk a writer left behind. Stepping over it keeps
          // the rest of the array; returning would lose every element after it.
          if (this.at === before) this.at += 1;
          continue;
        }
        arr.push(v);
      }
      return arr;
    }
    if (b === 0x3c) {
      if (bytes[this.at + 1] !== 0x3c) return this.readHexString();
      this.at += 2;
      const dict = new Map();
      for (;;) {
        this.skipWs();
        if (this.at >= bytes.length) break;
        if (bytes[this.at] === 0x3e && bytes[this.at + 1] === 0x3e) { this.at += 2; break; }
        if (bytes[this.at] !== 0x2f) {
          // A key that is not a name: skip one object so a malformed dictionary cannot loop.
          const before = this.at;
          if (this.readObject(depth + 1) === undefined && this.at === before) this.at += 1;
          continue;
        }
        const key = this.readName().name;
        const value = this.readObject(depth + 1);
        if (value !== undefined) dict.set(key, value);
      }
      return this.maybeStream(dict);
    }
    if (b === 0x5d || b === 0x3e || b === 0x29 || b === 0x7b || b === 0x7d) {
      this.at += 1;
      return undefined;
    }
    const save = this.at;
    const tok = this.readToken();
    this.lastToken = tok;
    if (tok === "") return undefined;
    if (tok === "true") return true;
    if (tok === "false") return false;
    if (tok === "null") return null;
    if (/^[-+]?[0-9]*\.?[0-9]*(?:[eE][-+]?[0-9]+)?$/.test(tok) && /[0-9]/.test(tok)) {
      const num = Number(tok);
      // `12 0 R` is three tokens and only the third says what the first two were. The look-ahead
      // is bounded and restores the cursor, so a bare integer stays a bare integer.
      if (Number.isInteger(num) && num >= 0) {
        const afterNum = this.at;
        const t2 = this.readToken();
        if (/^[0-9]+$/.test(t2) && this.readToken() === "R") return new Ref(num, Number(t2));
        this.at = afterNum;
      }
      return Number.isNaN(num) ? undefined : num;
    }
    this.at = save + tok.length;
    return undefined;
  }

  /** `stream` after a dictionary, or the dictionary unchanged. The length is trusted when it
   *  points at an `endstream` and the bytes are scanned for one when it does not — a wrong
   *  `/Length` is the single most common corruption in the wild. */
  maybeStream(dict) {
    const save = this.at;
    this.skipWs();
    if (latin1(this.bytes, this.at, this.at + 6) !== "stream") {
      this.at = save;
      return dict;
    }
    this.at += 6;
    if (this.bytes[this.at] === 0x0d) this.at += 1;
    if (this.bytes[this.at] === 0x0a) this.at += 1;
    const start = this.at;
    let end = -1;
    const declared = this.doc ? this.doc.resolve(dict.get("Length")) : dict.get("Length");
    if (typeof declared === "number" && declared >= 0 && start + declared <= this.bytes.length) {
      const after = start + declared;
      let probe = after;
      while (probe < this.bytes.length && isWs(this.bytes[probe])) probe += 1;
      if (latin1(this.bytes, probe, probe + 9) === "endstream") end = after;
    }
    if (end < 0) {
      const found = indexOfBytes(this.bytes, "endstream", start);
      if (found < 0) {
        end = this.bytes.length;
      } else {
        // The EOL before `endstream` belongs to the keyword and not to the data.
        end = found;
        if (this.bytes[end - 1] === 0x0a) end -= 1;
        if (this.bytes[end - 1] === 0x0d) end -= 1;
      }
    }
    this.at = Math.min(this.bytes.length, end);
    const close = indexOfBytes(this.bytes, "endstream", this.at);
    this.at = close < 0 ? this.bytes.length : close + 9;
    return new PdfStream(dict, this.bytes.subarray(start, end));
  }
}

/** The first `needle` at or after `from`, as a byte search. The needle is latin-1 text — every one
 *  in this module is a PDF keyword — and the comparison is over bytes so no decoding happens on
 *  the way. */
export function indexOfBytes(bytes, needle, from = 0) {
  const n = needle.length;
  const first = needle.charCodeAt(0);
  for (let i = Math.max(0, from); i + n <= bytes.length; i += 1) {
    if (bytes[i] !== first) continue;
    let k = 1;
    while (k < n && bytes[i + k] === needle.charCodeAt(k)) k += 1;
    if (k === n) return i;
  }
  return -1;
}

/** The last `needle` at or before `from`. */
function lastIndexOfBytes(bytes, needle, from = bytes.length) {
  const n = needle.length;
  for (let i = Math.min(from, bytes.length - n); i >= 0; i -= 1) {
    let k = 0;
    while (k < n && bytes[i + k] === needle.charCodeAt(k)) k += 1;
    if (k === n) return i;
  }
  return -1;
}

/* ── The document ───────────────────────────────────────────────────────────────────────────── */

/**
 * A parsed file: the object store, the trailer, and how the objects were found.
 *
 * `resolve` is the one place a `Ref` becomes a value, and it is where the cycle bound lives. Every
 * reader below calls it rather than touching `objects`, because an object may be reached through
 * any number of references and only one of those paths is the one a cycle arrives on.
 */
export class PdfDocument {
  constructor(bytes) {
    this.bytes = bytes;
    /** num -> parsed object. Generation is deliberately not part of the key: a generation other
     *  than the newest is unreachable from a conforming file, and keying on the pair turns a
     *  file whose table disagrees with its objects into a file with no objects at all. */
    this.objects = new Map();
    /** num -> byte offset, for an object the table names and nothing has parsed yet. */
    this.offsets = new Map();
    /** num -> { stm, index }, for an object inside an object stream. */
    this.inStream = new Map();
    this.trailer = new Map();
    this.version = "";
    this.route = "";
    this.warnings = [];
    this.encrypted = false;
    /* Set in the constructor and not only on the path that fills them, which is the defect this
     * line closes: `parseDocument` returns early for a file past `PDF_MAX_BYTES`, and a caller
     * reading `doc.pageRefs.length` on that return met a TypeError where a correct refusal had
     * been made. Measured on a 360,960,207 byte file. A field a caller must guess the existence
     * of is a field the refusal path forgets. */
    this.pageRefs = [];
    this.root = null;
  }

  warn(why) {
    if (this.warnings.length < 64 && !this.warnings.includes(why)) this.warnings.push(why);
  }

  /** The value behind `v`, following references. A missing object is `null` and not a throw: a
   *  dangling reference is legal enough in the wild that a page tree with one still has pages. */
  resolve(v, depth = 0) {
    if (!(v instanceof Ref) || depth > MAX_DEPTH) return v instanceof Ref ? null : v;
    const got = this.object(v.num);
    return got instanceof Ref ? this.resolve(got, depth + 1) : got;
  }

  /** Object `num`, parsing it on first use. Lazy because a 500-page file holds tens of thousands
   *  of objects and a reader opens one page. */
  object(num) {
    if (this.objects.has(num)) return this.objects.get(num);
    if (this.offsets.has(num)) {
      const value = this.parseAt(this.offsets.get(num), num);
      this.objects.set(num, value);
      return value;
    }
    if (this.inStream.has(num)) {
      this.loadObjectStream(this.inStream.get(num).stm);
      if (this.objects.has(num)) return this.objects.get(num);
    }
    /* The scan is the LAST place looked and it is looked in, which is what makes `route: "scan"` a
     * working route rather than a label.
     *
     * The table's offsets win when there are any, because they are the newest revision's. Without
     * this clause the scan populated `scanOffsets` and nothing read it: a file whose `startxref`
     * pointed past its own end had its catalog FOUND by the search in `parseDocument` -- which
     * calls `resolve` -- and then every object behind it answered null, so the document reported
     * `route: "scan"` and zero pages. Measured on a fixture whose five objects were all intact. */
    const found = this.findObject(num);
    if (found >= 0) {
      const value = this.parseAt(found, num);
      this.objects.set(num, value);
      return value;
    }
    this.objects.set(num, null);
    return null;
  }

  /** `N G obj ... endobj` at `offset`, verified to be the object the table claimed. A table whose
   *  offsets are all shifted by a byte-order-mark is common, so a mismatch is reported and the
   *  object is searched for rather than silently returning the wrong one. */
  parseAt(offset, num) {
    const p = new Parser(this.bytes, this);
    p.at = offset;
    const n = p.readToken();
    const g = p.readToken();
    const kw = p.readToken();
    if (kw !== "obj" || Number(n) !== num) {
      const found = this.findObject(num);
      if (found < 0) {
        this.warn(`object ${num} is not at the offset the table gives`);
        return null;
      }
      p.at = found;
      p.readToken();
      p.readToken();
      p.readToken();
    }
    void g;
    const v = p.readObject();
    return v === undefined ? null : v;
  }

  /** Where `num` really is, by scanning for its header. Built once, because a file whose table is
   *  wrong for one object is usually wrong for all of them. */
  findObject(num) {
    if (!this.scanned) this.scan();
    return this.scanOffsets.has(num) ? this.scanOffsets.get(num) : -1;
  }

  /**
   * Every `N G obj` in the file, by reading the bytes.
   *
   * The last definition of a number wins, which is what an incrementally updated file means: an
   * appended revision rewrites an object by writing a second copy later in the file. Taking the
   * first would show a reader the document before its last edit, with nothing anywhere saying so.
   */
  scan() {
    this.scanned = true;
    this.scanOffsets = new Map();
    const { bytes } = this;
    for (let i = 0; i + 3 < bytes.length; i += 1) {
      if (bytes[i] !== 0x6f || bytes[i + 1] !== 0x62 || bytes[i + 2] !== 0x6a) continue;
      if (isRegular(bytes[i + 3])) continue;
      // Walk back over `G` and `N`, which are the two integers before the keyword.
      let k = i - 1;
      while (k >= 0 && isWs(bytes[k])) k -= 1;
      const genEnd = k + 1;
      while (k >= 0 && isDigit(bytes[k])) k -= 1;
      const genStart = k + 1;
      if (genStart === genEnd) continue;
      while (k >= 0 && isWs(bytes[k])) k -= 1;
      const numEnd = k + 1;
      while (k >= 0 && isDigit(bytes[k])) k -= 1;
      const numStart = k + 1;
      if (numStart === numEnd) continue;
      if (numStart > 0 && isRegular(bytes[numStart - 1])) continue;
      this.scanOffsets.set(Number(latin1(bytes, numStart, numEnd)), numStart);
    }
  }

  /** Pull every object out of object stream `num` at once. One decode serves every object it
   *  holds, so the cost is paid per stream rather than per object. */
  loadObjectStream(num) {
    if (!this.loadedStreams) this.loadedStreams = new Set();
    if (this.loadedStreams.has(num)) return;
    this.loadedStreams.add(num);
    const stm = this.resolve(new Ref(num, 0));
    if (!(stm instanceof PdfStream)) {
      this.warn(`object stream ${num} is not a stream`);
      return;
    }
    const data = decodeStream(this, stm);
    if (!data.ok) this.warn(`object stream ${num}: ${data.why}`);
    const count = this.resolve(stm.dict.get("N"));
    const first = this.resolve(stm.dict.get("First"));
    if (typeof count !== "number" || typeof first !== "number") {
      this.warn(`object stream ${num} has no N/First`);
      return;
    }
    const head = new Parser(data.out, this);
    const pairs = [];
    for (let i = 0; i < count; i += 1) {
      const a = Number(head.readToken());
      const b = Number(head.readToken());
      if (!Number.isFinite(a) || !Number.isFinite(b)) break;
      pairs.push([a, b]);
    }
    for (const [objNum, rel] of pairs) {
      // An object already parsed from a later revision is not replaced: `offsets` was built from
      // the newest table and wins over whatever an older stream holds.
      if (this.objects.has(objNum)) continue;
      const p = new Parser(data.out, this);
      p.at = first + rel;
      const v = p.readObject();
      this.objects.set(objNum, v === undefined ? null : v);
    }
  }
}

/**
 * The filters on a stream, applied in order, with the predictor each one's `DecodeParms` names.
 *
 * Returns `{ out, ok, why, filters }`. An image filter is not an error and not data: `DCTDecode`
 * and friends are left encoded with `ok: false` and a named reason, because the caller's right
 * answer is to report an image it cannot draw rather than to draw its compressed bytes.
 */
export function decodeStream(doc, stm) {
  /* An encrypted document's streams are refused before a filter sees them, and the refusal is
   * here rather than at each caller because every caller would otherwise need the same test.
   *
   * It is not only a courtesy to the reader. Encrypted bytes are high-entropy noise that a
   * deflate decoder ACCEPTS: the first bits name a block type and the codes that follow describe
   * a run with no end, so the stream "decodes" into gigabytes of nothing. `inflateRaw`'s ceiling
   * stops that from being an allocation failure; this stops it from being attempted at all, and
   * is what makes the reason a reader is given the true one -- "encrypted", not "the output
   * passed a ceiling". Both guards are kept: one is about this format, the other about any bytes
   * that are not deflate, and neither implies the other. */
  if (doc && doc.encrypted) {
    return {
      out: stm.raw, ok: false,
      why: "the document is encrypted and this program decrypts nothing",
      filters: [],
    };
  }
  const read = (v) => (doc ? doc.resolve(v) : v);
  let filters = read(stm.dict.get("Filter")) ?? read(stm.dict.get("F"));
  if (filters instanceof Name) filters = [filters];
  if (!Array.isArray(filters)) filters = filters ? [filters] : [];
  let parms = read(stm.dict.get("DecodeParms")) ?? read(stm.dict.get("DP"));
  if (!Array.isArray(parms)) parms = [parms];
  let data = stm.raw;
  const names = [];
  for (let i = 0; i < filters.length; i += 1) {
    const f = read(filters[i]);
    if (!(f instanceof Name)) continue;
    names.push(f.name);
    const parm = read(parms[i]) instanceof Map ? read(parms[i]) : new Map();
    let step;
    if (f.name === "FlateDecode" || f.name === "Fl") step = flateDecode(data);
    else if (f.name === "LZWDecode" || f.name === "LZW") {
      step = lzwDecode(data, read(parm.get("EarlyChange")) === 0 ? 0 : 1);
    } else if (f.name === "ASCIIHexDecode" || f.name === "AHx") step = asciiHexDecode(data);
    else if (f.name === "ASCII85Decode" || f.name === "A85") step = ascii85Decode(data);
    else if (f.name === "RunLengthDecode" || f.name === "RL") step = runLengthDecode(data);
    else if (f.name === "Crypt") continue;
    else {
      return {
        out: data, ok: false, filters: names,
        why: `${f.name} is an image codec this program has none of`,
      };
    }
    data = step.out;
    if (!step.ok) return { out: data, ok: false, why: step.why, filters: names };
    const predictor = read(parm.get("Predictor"));
    if (typeof predictor === "number" && predictor > 1) {
      const un = unpredict(data, {
        predictor,
        colors: read(parm.get("Colors")) ?? 1,
        bpc: read(parm.get("BitsPerComponent")) ?? 8,
        columns: read(parm.get("Columns")) ?? 1,
      });
      data = un.out;
      if (!un.ok) return { out: data, ok: false, why: un.why, filters: names };
    }
  }
  return { out: data, ok: true, why: "", filters: names };
}

/** The cross-reference table at `at`, classic form: `xref`, then subsections of `start count`,
 *  then 20-byte entries. Returns the trailer dictionary, or null. */
function readXrefTable(doc, at) {
  const p = new Parser(doc.bytes, doc);
  p.at = at;
  if (p.readToken() !== "xref") return null;
  for (;;) {
    const t = p.peekToken();
    if (t === "trailer") { p.readToken(); break; }
    if (!/^[0-9]+$/.test(t)) break;
    const start = Number(p.readToken());
    const count = Number(p.readToken());
    if (!Number.isFinite(start) || !Number.isFinite(count) || count < 0) break;
    for (let i = 0; i < count; i += 1) {
      const off = p.readToken();
      const gen = p.readToken();
      const kind = p.readToken();
      if (kind !== "n" && kind !== "f") return null;
      const num = start + i;
      void gen;
      if (kind === "n" && !doc.offsets.has(num) && !doc.objects.has(num)) {
        doc.offsets.set(num, Number(off));
      }
    }
  }
  const trailer = p.readObject();
  return trailer instanceof Map ? trailer : null;
}

/** A cross-reference STREAM at `at`: the same table as a binary stream, which is what a PDF 1.5
 *  file writes instead. Returns its dictionary, which is also the trailer. */
function readXrefStream(doc, at) {
  const p = new Parser(doc.bytes, doc);
  p.at = at;
  p.readToken();
  p.readToken();
  if (p.readToken() !== "obj") return null;
  const stm = p.readObject();
  if (!(stm instanceof PdfStream)) return null;
  const data = decodeStream(doc, stm);
  if (!data.ok) {
    doc.warn(`the cross-reference stream did not decode: ${data.why}`);
    return null;
  }
  const w = doc.resolve(stm.dict.get("W"));
  if (!Array.isArray(w) || w.length < 3) return null;
  const widths = w.map((x) => Number(doc.resolve(x)) || 0);
  const size = Number(doc.resolve(stm.dict.get("Size"))) || 0;
  let index = doc.resolve(stm.dict.get("Index"));
  if (!Array.isArray(index)) index = [0, size];
  const rowLen = widths.reduce((a, b) => a + b, 0);
  let row = 0;
  for (let s = 0; s + 1 < index.length; s += 2) {
    const start = Number(doc.resolve(index[s])) || 0;
    const count = Number(doc.resolve(index[s + 1])) || 0;
    for (let i = 0; i < count; i += 1, row += 1) {
      const base = row * rowLen;
      if (base + rowLen > data.out.length) break;
      const fields = [];
      let k = base;
      for (const width of widths) {
        let v = 0;
        for (let b = 0; b < width; b += 1) { v = v * 256 + data.out[k]; k += 1; }
        fields.push(width === 0 ? null : v);
      }
      // A zero-width first field means type 1, which is the spec's own default.
      const type = fields[0] === null ? 1 : fields[0];
      const num = start + i;
      if (doc.offsets.has(num) || doc.inStream.has(num) || doc.objects.has(num)) continue;
      if (type === 1) doc.offsets.set(num, fields[1]);
      else if (type === 2) doc.inStream.set(num, { stm: fields[1], index: fields[2] });
    }
  }
  return stm.dict;
}

/**
 * Parse `bytes` into a `PdfDocument`.
 *
 * The order is: the header for a version, `startxref` for the table, the table and every `/Prev`
 * behind it for the object map, and a scan when any of that fails to produce a catalog. `route`
 * records which of the two found the pages, so a probe can assert that a well-formed file did NOT
 * need the recovery — a parser whose table reader is broken still works through the scan, and
 * would otherwise look correct.
 */
export function parseDocument(bytes) {
  const doc = new PdfDocument(bytes);
  if (bytes.length > PDF_MAX_BYTES) {
    doc.warn(`${bytes.length} bytes is past the ${PDF_MAX_BYTES} byte ceiling`);
    return doc;
  }
  const head = latin1(bytes, 0, Math.min(16, bytes.length));
  const m = /%PDF-(\d+\.\d+)/.exec(head);
  if (m) doc.version = m[1];
  else {
    // A file whose header is not at byte 0 is accepted when the marker is inside the first kilo-
    // byte, which is what a PDF served with a stray preamble looks like. Without the marker
    // anywhere, the parse still proceeds: the scan can only confirm or refute it.
    const near = indexOfBytes(bytes, "%PDF-", 0);
    if (near >= 0 && near < 1024) {
      const m2 = /%PDF-(\d+\.\d+)/.exec(latin1(bytes, near, near + 16));
      if (m2) doc.version = m2[1];
      doc.warn(`the %PDF header is ${near} bytes in, not at the start`);
    } else doc.warn("there is no %PDF header");
  }

  const tailAt = lastIndexOfBytes(bytes, "startxref");
  const seen = new Set();
  let trailer = null;
  if (tailAt >= 0) {
    const p = new Parser(bytes, doc);
    p.at = tailAt + 9;
    let next = Number(p.readToken());
    while (Number.isFinite(next) && next > 0 && next < bytes.length && !seen.has(next)) {
      seen.add(next);
      const probe = new Parser(bytes, doc);
      probe.at = next;
      const kind = probe.peekToken();
      const t = kind === "xref" ? readXrefTable(doc, next) : readXrefStream(doc, next);
      if (!t) {
        doc.warn(`the cross-reference section at ${next} did not parse`);
        break;
      }
      if (!trailer) trailer = t;
      else for (const [k, v] of t) if (!trailer.has(k)) trailer.set(k, v);
      // A hybrid file carries both: `XRefStm` names the stream beside the table, and the stream is
      // where the compressed objects are. Following only `/Prev` loses them.
      const hybrid = doc.resolve(t.get("XRefStm"));
      if (typeof hybrid === "number" && !seen.has(hybrid)) {
        seen.add(hybrid);
        readXrefStream(doc, hybrid);
      }
      const prev = doc.resolve(t.get("Prev"));
      next = typeof prev === "number" ? prev : NaN;
    }
  }
  if (trailer) doc.trailer = trailer;
  if (doc.resolve(doc.trailer.get("Encrypt"))) {
    doc.encrypted = true;
    doc.warn("the document is encrypted, and this program decrypts nothing");
  }

  doc.route = trailer && doc.offsets.size + doc.inStream.size > 0 ? "xref" : "scan";
  if (doc.route === "scan") doc.scan();

  // The catalog, by the trailer when it has one and by search when it does not. The search is what
  // makes a file with no usable trailer readable at all.
  let root = doc.resolve(doc.trailer.get("Root"));
  if (!(root instanceof Map) || !root.has("Pages")) {
    doc.scan();
    for (const [num] of doc.scanOffsets) {
      const o = doc.resolve(new Ref(num, 0));
      if (o instanceof Map && isName(doc.resolve(o.get("Type")), "Catalog")) { root = o; break; }
    }
    if (root instanceof Map) {
      doc.route = doc.route === "xref" ? "xref+scan" : "scan";
      doc.warn("the catalog was found by scanning, not through the trailer");
    }
  }
  doc.root = root instanceof Map ? root : null;
  doc.pageRefs = doc.root ? collectPages(doc) : [];
  if (doc.pageRefs.length === 0) {
    // A page tree that yields nothing, over a file whose objects are there, is the case the scan
    // exists for: every `/Type /Page` in the file, in object order.
    doc.scan();
    const found = [];
    for (const [num] of doc.scanOffsets) {
      const o = doc.resolve(new Ref(num, 0));
      if (o instanceof Map && isName(doc.resolve(o.get("Type")), "Page")) found.push(o);
    }
    if (found.length) {
      doc.pageRefs = found;
      doc.route = "scan";
      doc.warn(`the page tree yielded nothing; ${found.length} page object(s) `
        + "were found by scanning");
    }
  }
  return doc;
}

/** Every page of the tree, depth first, left to right. `/Kids` order is the reading order and is
 *  the only thing that defines a page NUMBER — there is no page index in a PDF. */
function collectPages(doc) {
  const out = [];
  const seen = new Set();
  const walk = (node, depth) => {
    if (!(node instanceof Map) || depth > MAX_DEPTH || out.length > 8192) return;
    const type = doc.resolve(node.get("Type"));
    const kids = doc.resolve(node.get("Kids"));
    if (Array.isArray(kids) && !isName(type, "Page")) {
      for (const kid of kids) {
        const key = kid instanceof Ref ? kid.num : null;
        if (key !== null) {
          if (seen.has(key)) continue;
          seen.add(key);
        }
        walk(doc.resolve(kid), depth + 1);
      }
      return;
    }
    if (node.has("Contents") || isName(type, "Page")) out.push(node);
  };
  walk(doc.resolve(doc.root.get("Pages")), 0);
  return out;
}

/** An attribute of a page, looked up through `/Parent` as the spec's inheritable attributes
 *  require. `/Resources`, `/MediaBox`, `/CropBox` and `/Rotate` are the four, and a page that
 *  declares none of them is normal rather than broken. */
export function pageAttr(doc, page, key, depth = 0) {
  if (!(page instanceof Map) || depth > MAX_DEPTH) return undefined;
  if (page.has(key)) return doc.resolve(page.get(key));
  return pageAttr(doc, doc.resolve(page.get("Parent")), key, depth + 1);
}

/** The Letter page size, in points, which is what a page with no `MediaBox` anywhere is taken to
 *  be. The spec gives no default; Acrobat's is Letter and this tree's reader is more likely to
 *  meet one than an A4 one. */
export const DEFAULT_MEDIA_BOX = Object.freeze([0, 0, 612, 792]);

/** A page's box as `{x, y, w, h}` in points, normalised so width and height are positive — the
 *  spec permits the corners in either order and a negative extent silently inverts every later
 *  coordinate. */
export function mediaBoxOf(doc, page) {
  let box = pageAttr(doc, page, "MediaBox");
  if (!Array.isArray(box) || box.length < 4) box = DEFAULT_MEDIA_BOX;
  const n = box.map((v) => Number(doc.resolve(v)) || 0);
  const x0 = Math.min(n[0], n[2]);
  const y0 = Math.min(n[1], n[3]);
  const w = Math.abs(n[2] - n[0]) || DEFAULT_MEDIA_BOX[2];
  const h = Math.abs(n[3] - n[1]) || DEFAULT_MEDIA_BOX[3];
  return { x: x0, y: y0, w, h };
}

/** A page's rotation, normalised to 0, 90, 180 or 270. A `/Rotate` that is not a multiple of 90 is
 *  the spec's own error case and is read as none. */
export function rotationOf(doc, page) {
  const r = Number(pageAttr(doc, page, "Rotate")) || 0;
  const norm = ((r % 360) + 360) % 360;
  return norm % 90 === 0 ? norm : 0;
}

/** Every content stream of a page, decoded and joined with a newline. An array of streams is one
 *  stream split at an arbitrary byte — the spec says so — so the join must happen before the
 *  interpreter runs, or an operator cut across the boundary is lost. */
export function contentOf(doc, page) {
  let contents = doc.resolve(page.get("Contents"));
  if (contents instanceof PdfStream) contents = [contents];
  if (!Array.isArray(contents)) {
    return { bytes: new Uint8Array(0), ok: false, why: "the page has no content stream" };
  }
  const parts = [];
  let total = 0;
  let ok = true;
  let why = "";
  for (const c of contents) {
    const stm = doc.resolve(c);
    if (!(stm instanceof PdfStream)) continue;
    const got = decodeStream(doc, stm);
    if (!got.ok) { ok = false; why = got.why; continue; }
    parts.push(got.out);
    total += got.out.length + 1;
    if (total > CONTENT_MAX_BYTES) {
      ok = false;
      why = `the content is past the ${CONTENT_MAX_BYTES} byte ceiling`;
      break;
    }
  }
  const joined = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
    joined[at] = 0x0a;
    at += 1;
  }
  return { bytes: joined.subarray(0, at), ok, why };
}

/* ── Text: from a string of codes to characters a reader can see ────────────────────────────── */

/**
 * The characters `WinAnsiEncoding` puts at 128..159, where Latin-1 has control codes.
 *
 * The range is the whole reason an encoding table is needed at all: a quotation mark in a PDF is
 * usually byte 0x93 and reading it as Latin-1 gives a control character, which arrives on screen
 * as nothing or as a box. Values are Unicode code points, from ISO 32000-1 annex D.
 */
const WINANSI_HIGH = Object.freeze({
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020,
  0x87: 0x2021, 0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160, 0x8b: 0x2039, 0x8c: 0x0152,
  0x8e: 0x017d, 0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022,
  0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02dc, 0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a,
  0x9c: 0x0153, 0x9e: 0x017e, 0x9f: 0x0178,
});

/** The same positions under `MacRomanEncoding`, which older files and anything produced on a Mac
 *  before 2000 still use. Only the printable range is given; the rest agrees with Latin-1. */
const MACROMAN_HIGH = Object.freeze({
  0x80: 0x00c4, 0x81: 0x00c5, 0x82: 0x00c7, 0x83: 0x00c9, 0x84: 0x00d1, 0x85: 0x00d6,
  0x86: 0x00dc, 0x87: 0x00e1, 0x88: 0x00e0, 0x89: 0x00e2, 0x8a: 0x00e4, 0x8b: 0x00e3,
  0x8c: 0x00e5, 0x8d: 0x00e7, 0x8e: 0x00e9, 0x8f: 0x00e8, 0x90: 0x00ea, 0x91: 0x00eb,
  0x92: 0x00ed, 0x93: 0x00ec, 0x94: 0x00ee, 0x95: 0x00ef, 0x96: 0x00f1, 0x97: 0x00f3,
  0x98: 0x00f2, 0x99: 0x00f4, 0x9a: 0x00f6, 0x9b: 0x00f5, 0x9c: 0x00fa, 0x9d: 0x00f9,
  0x9e: 0x00fb, 0x9f: 0x00fc, 0xa5: 0x2022, 0xd0: 0x2013, 0xd1: 0x2014, 0xd2: 0x201c,
  0xd3: 0x201d, 0xd4: 0x2018, 0xd5: 0x2019, 0xe1: 0x00b7,
});

/**
 * Glyph names a `/Differences` array may use, to code points.
 *
 * Only the names a subset font actually emits are here, which is the ASCII repertoire plus the
 * punctuation a text document is built from. A name outside the table yields no character and is
 * counted, because a silent substitution is how a page comes to read almost right.
 *
 * `uniXXXX` and `uXXXX[XX]` are handled by shape rather than by table, as the Adobe glyph list
 * specifies, which covers every subset font that names its glyphs numerically.
 */
const GLYPH_NAMES = Object.freeze({
  space: 32, exclam: 33, quotedbl: 34, numbersign: 35, dollar: 36, percent: 37, ampersand: 38,
  quotesingle: 39, parenleft: 40, parenright: 41, asterisk: 42, plus: 43, comma: 44, hyphen: 45,
  period: 46, slash: 47, zero: 48, one: 49, two: 50, three: 51, four: 52, five: 53, six: 54,
  seven: 55, eight: 56, nine: 57, colon: 58, semicolon: 59, less: 60, equal: 61, greater: 62,
  question: 63, at: 64, bracketleft: 91, backslash: 92, bracketright: 93, asciicircum: 94,
  underscore: 95, grave: 96, braceleft: 123, bar: 124, braceright: 125, asciitilde: 126,
  quoteleft: 0x2018, quoteright: 0x2019, quotedblleft: 0x201c, quotedblright: 0x201d,
  endash: 0x2013, emdash: 0x2014, bullet: 0x2022, ellipsis: 0x2026, fi: 0xfb01, fl: 0xfb02,
  dagger: 0x2020, daggerdbl: 0x2021, quotesinglbase: 0x201a, quotedblbase: 0x201e,
  guilsinglleft: 0x2039, guilsinglright: 0x203a, perthousand: 0x2030, trademark: 0x2122,
  fraction: 0x2044, florin: 0x0192, currency: 0x00a4, section: 0x00a7, paragraph: 0x00b6,
  degree: 0x00b0, plusminus: 0x00b1, multiply: 0x00d7, divide: 0x00f7, minus: 0x2212,
  nbspace: 32, uni00A0: 32,
});

/** A glyph name as a code point, or 0. */
function codeForGlyphName(name) {
  if (Object.prototype.hasOwnProperty.call(GLYPH_NAMES, name)) return GLYPH_NAMES[name];
  let m = /^uni([0-9A-Fa-f]{4})$/.exec(name);
  if (m) return parseInt(m[1], 16);
  m = /^u([0-9A-Fa-f]{4,6})$/.exec(name);
  if (m) return parseInt(m[1], 16);
  // `g12`, `cid5` and `index7` name a glyph by its position in a font program this module cannot
  // read, so there is no character behind them at all.
  if (/^(?:g|cid|glyph|index)\d+$/i.test(name)) return 0;
  if (name.length === 1) return name.charCodeAt(0);
  return 0;
}

/**
 * What this system can draw, from what the document says.
 *
 * `advanceWidth` in `src/abi.mjs` prices `ADV_CP_MIN..ADV_CP_MAX` — printable ASCII — and answers
 * null outside it, and the renderer's own fonts are the shell's. So every code point is folded to
 * printable ASCII here, once, with the typographic characters mapped to the ASCII a terminal would
 * use and everything else counted as lost.
 *
 * The fold is visible and not silent: `src/bin/imgview.mjs` states the same rule for its own
 * strings, and a run that loses characters raises `substituted` on the model so a reader is told
 * how much of the page is an approximation rather than a reading.
 */
const ASCII_FOLD = Object.freeze({
  0x2018: "'", 0x2019: "'", 0x201a: ",", 0x201c: '"', 0x201d: '"', 0x201e: '"',
  0x2013: "-", 0x2014: "--", 0x2015: "--", 0x2212: "-", 0x00ad: "-",
  0x2022: "*", 0x00b7: "*", 0x2026: "...", 0x2039: "<", 0x203a: ">",
  /* The bullets a list is actually made of, and the second level is the one that was missing.
   * A nested list sets its outer mark in `•` and its inner one in `◦`, and without this row every
   * inner bullet on the page drew as `?` -- measured on a real document, 31 of them. `o` is the
   * conventional ASCII sub-bullet and keeps the two levels distinguishable, which is the whole
   * reason the document used two marks. */
  0x25e6: "o", 0x25cb: "o", 0x2218: "o", 0x25cf: "*", 0x25aa: "*", 0x25ab: "-", 0x2219: "*",
  0x2043: "-", 0x2023: ">", 0x25b8: ">", 0x25a0: "*", 0x25a1: "-",
  /* Characters that occupy no width. Folding these to `?` put a mark on the page where the
   * document had deliberately put nothing. */
  0x200c: "", 0x200d: "", 0xfeff: "", 0x2060: "",
  /* The rest of what a technical document reaches for. Each one drew as `?` before. */
  0x2010: "-", 0x2011: "-", 0x2012: "-",
  0x2020: "+", 0x2021: "++", 0x2030: "o/oo", 0x2248: "~", 0x2261: "==", 0x221e: "inf",
  0x21d2: "=>", 0x21d4: "<=>", 0x2194: "<->", 0x2191: "^", 0x2193: "v",
  0x00bd: "1/2", 0x00bc: "1/4", 0x00be: "3/4", 0x00b2: "2", 0x00b3: "3", 0x00b9: "1",
  0x00a7: "S", 0x00b6: "P", 0x2217: "*", 0x22c5: ".", 0x00b5: "u",
  0x00ab: "<<", 0x00bb: ">>", 0x00a0: " ", 0x2007: " ", 0x2009: " ", 0x200a: " ",
  0x2002: " ", 0x2003: " ", 0x202f: " ", 0x200b: "",
  0xfb01: "fi", 0xfb02: "fl", 0xfb00: "ff", 0xfb03: "ffi", 0xfb04: "ffl",
  0x2044: "/", 0x00d7: "x", 0x00f7: "/", 0x2032: "'", 0x2033: '"',
  0x00a9: "(c)", 0x00ae: "(R)", 0x2122: "(TM)", 0x00b0: "deg", 0x00b1: "+/-",
  0x0152: "OE", 0x0153: "oe", 0x00c6: "AE", 0x00e6: "ae", 0x00df: "ss",
  0x2190: "<-", 0x2192: "->", 0x2264: "<=", 0x2265: ">=", 0x2260: "!=",
});

/** The accented Latin letters, folded to their base letter. A table of 60 rows would be a second
 *  copy of Unicode's own decomposition, so the arithmetic is used instead: NFD then a strip of the
 *  combining range, which `String.prototype.normalize` performs without any table here. */
function foldLatin(ch) {
  const nfd = ch.normalize("NFD");
  let out = "";
  for (const c of nfd) {
    const cp = c.codePointAt(0);
    if (cp >= 0x0300 && cp <= 0x036f) continue;
    if (cp < 0x80) out += c;
  }
  return out;
}

/**
 * A string of code points as the printable ASCII the renderer can draw, with a count of what was
 * replaced.
 *
 * A character with no ASCII at all becomes `?`, which is the one substitution a reader can see for
 * what it is. Dropping it would close up the line and make a gap look like a word boundary.
 */
export function foldToAscii(text) {
  let out = "";
  let substituted = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp >= 0x20 && cp <= 0x7e) { out += ch; continue; }
    if (cp === 0x09) { out += " "; continue; }
    if (cp === 0x0a || cp === 0x0d) { out += " "; continue; }
    if (Object.prototype.hasOwnProperty.call(ASCII_FOLD, cp)) {
      const to = ASCII_FOLD[cp];
      if (to !== ch) substituted += 1;
      out += to;
      continue;
    }
    const latin = foldLatin(ch);
    if (latin) { out += latin; substituted += 1; continue; }
    out += "?";
    substituted += 1;
  }
  return { text: out, substituted };
}

/**
 * A `ToUnicode` CMap, as a code -> string map.
 *
 * This is what makes a subset font readable. A document that embeds a subset names its glyphs
 * `g3`, `g7`, `g12` and shows them with those codes; the only thing in the file that says `g3` is
 * the letter T is the `ToUnicode` CMap. A parser without one reads a modern LaTeX or Word document
 * as a string of unprintable codes, which looks like a font bug and is a missing table.
 *
 * `bfchar` and `bfrange` are the two forms. A `bfrange` whose destination is an ARRAY is handled
 * too: it is how a range with non-contiguous targets is written and it is common.
 */
export function parseToUnicode(bytes) {
  const map = new Map();
  const p = new Parser(bytes, null);
  const codeOf = (b) => {
    let v = 0;
    for (const x of b) v = v * 256 + x;
    return v;
  };
  const strOf = (b) => {
    // UTF-16BE, which is what a `bfchar` destination is. An odd length is a malformation and its
    // last byte is read as a single code unit rather than dropped.
    let s = "";
    for (let i = 0; i + 1 < b.length; i += 2) {
      const unit = (b[i] << 8) | b[i + 1];
      if (unit >= 0xd800 && unit <= 0xdbff && i + 3 < b.length) {
        const lo = (b[i + 2] << 8) | b[i + 3];
        s += String.fromCharCode(unit, lo);
        i += 2;
      } else s += String.fromCharCode(unit);
    }
    // An ODD length, at any length and not only at one: the comment above claimed the trailing
    // byte was read rather than dropped, and the guard it was written beside was `length === 1`,
    // so a 3, 5 or 7 byte destination lost its last byte exactly as the comment said it did not.
    if (b.length % 2 === 1) s += String.fromCharCode(b[b.length - 1]);
    return s;
  };
  /* The walk steps over whatever is not one of the two keywords by reading an object, and never by
   * reading a token.
   *
   * `peekToken` answers "" for anything beginning with a delimiter, and a CMap opens with
   * `/CIDInit /ProcSet findresource begin` -- a NAME. An earlier form of this loop treated "" as
   * the end of the input and so returned an EMPTY map for every conforming CMap ever written,
   * which made each of those fonts look like a font with no `ToUnicode` at all. Measured on a real
   * 5-page statement whose three fonts each carry a good 838-byte CMap: 0 entries parsed, 81 of
   * one page's characters drawn as `?`, and the cause invisible because an empty map and an absent
   * map behave identically everywhere downstream. */
  for (;;) {
    p.skipWs();
    if (p.at >= bytes.length) break;
    const before = p.at;
    const tok = p.peekToken();
    if (tok === "beginbfchar") {
      p.readToken();
      for (;;) {
        p.skipWs();
        if (p.peekToken() === "endbfchar") { p.readToken(); break; }
        const src = p.readObject();
        if (!(src instanceof Uint8Array)) break;
        const dst = p.readObject();
        if (dst instanceof Uint8Array) map.set(codeOf(src), strOf(dst));
        else if (dst instanceof Name) {
          const cp = codeForGlyphName(dst.name);
          if (cp) map.set(codeOf(src), String.fromCodePoint(cp));
        } else break;
      }
      continue;
    }
    if (tok === "beginbfrange") {
      p.readToken();
      for (;;) {
        p.skipWs();
        if (p.peekToken() === "endbfrange") { p.readToken(); break; }
        const lo = p.readObject();
        if (!(lo instanceof Uint8Array)) break;
        const hi = p.readObject();
        const dst = p.readObject();
        if (!(hi instanceof Uint8Array)) break;
        const a = codeOf(lo);
        const b = codeOf(hi);
        if (b - a > 65535) break;
        if (Array.isArray(dst)) {
          for (let i = 0; i <= b - a && i < dst.length; i += 1) {
            if (dst[i] instanceof Uint8Array) map.set(a + i, strOf(dst[i]));
          }
        } else if (dst instanceof Uint8Array) {
          const base = strOf(dst);
          for (let i = 0; i <= b - a; i += 1) {
            if (base.length === 0) break;
            // Only the LAST code unit increments, which is the spec's rule and the reason a range
            // can cross a plane without the parser doing arithmetic on a surrogate pair.
            const units = Array.from(base, (c) => c.charCodeAt(0));
            units[units.length - 1] += i;
            map.set(a + i, String.fromCharCode(...units));
          }
        } else break;
      }
      continue;
    }
    const stepped = p.readObject();
    if (stepped === undefined && p.at === before) p.at += 1;
  }
  return map;
}

/**
 * A font, reduced to what drawing it here needs: how to turn its codes into characters, how wide
 * each code is, and which of the shell's two typefaces stands in for it.
 *
 * The typeface choice is `DLT_MONO` or the UI stack plus `DLT_BOLD`, because those are the only
 * faces the renderer has (`UI_FAMILY`/`MONO_FAMILY` in `src/abi.mjs`). Italic has no face and is
 * recorded on the run without changing how it draws, so a model carries the document's own claim
 * even where the renderer cannot honour it.
 */
export function readFont(doc, dict) {
  const font = {
    subtype: "", base: "", bold: false, italic: false, mono: false, serif: false,
    twoByte: false, widths: new Map(), defaultWidth: 0.5, toUnicode: null,
    differences: new Map(), baseEncoding: "Standard", missingGlyphNames: 0, blind: false,
    unknownNames: new Set(),
    /* The embedded program, when there is one: `{kind, subtype, bytes}`. Null means this font has
     * no outlines here and a caller must fall back to the shell's own typeface. */
    program: null,
    symbolic: false,
    composite: false,
    /** A composite font's CID-to-GID table as bytes, or null for the identity mapping. */
    cidToGid: null,
    /* Code to glyph name, which is a different question from code to character. A Type 1 program
     * is addressed BY NAME, so `/Differences [65 /alpha]` has to reach the font as `alpha` and not
     * as the character an alpha is. `differences` answers the second question and this the first;
     * merging them would make a glyph a font cannot name indistinguishable from one it can. */
    glyphNames: new Map(),
  };
  if (!(dict instanceof Map)) return font;
  const sub = doc.resolve(dict.get("Subtype"));
  font.subtype = sub instanceof Name ? sub.name : "";
  const base = doc.resolve(dict.get("BaseFont"));
  font.base = base instanceof Name ? base.name : "";
  // A subset prefix is six capitals and a plus, `ABCDEF+Times-Roman`, and the name after it is the
  // one that says what the face is.
  const plain = font.base.replace(/^[A-Z]{6}\+/, "");
  const lower = plain.toLowerCase();
  font.bold = /bold|black|heavy|semibold|demi|[-_](?:bd|md|medi|semib)\b/.test(lower);
  font.italic = /italic|oblique|[-_](?:it|obl)\b/.test(lower);
  font.mono = /mono|courier|consol/.test(lower);
  font.serif = /times|serif|roman|georgia|book|garamond|minion/.test(lower) && !font.mono;

  /*
   * Computer Modern and its siblings, whose weight and slope live in a two-letter code rather than
   * in a word. Every TeX document in the world is set in these, and the generic test above reads
   * `CMBX10` as neither bold nor anything else -- measured on a real resume where every heading
   * came out regular: the file's eight fonts are CMR10, CMBX10, CMBX12, CMTI10, CMCSC10, CMSY10
   * and two SFRM faces, and not one of them carries the word "bold" or "italic".
   *
   * The codes are Knuth's: `R` roman, `BX` bold extended, `B` bold, `TI` text italic, `SL`
   * slanted, `TT` typewriter, `SS` sans serif, `CSC` caps and small caps, `SY` symbols, `MI` math
   * italic. `SFRM` is the Computer Modern clone shipped as a Type 1 by the `cm-super` package and
   * is the same naming. Small caps are not a weight and are deliberately not mapped to one: this
   * tree has no small-caps face, so a `CSC` run is drawn in the body face and the capitals the
   * document itself encoded are what a reader sees.
   */
  const tex = /^(?:cm|sf)([a-z]+)\d/.exec(lower);
  if (tex) {
    const code = tex[1];
    if (/^(?:bx|b)/.test(code)) font.bold = true;
    if (/^(?:ti|mi)/.test(code) || /^sl/.test(code)) font.italic = true;
    if (/^tt/.test(code)) font.mono = true;
    // Computer Modern is a serif face unless its code says sans.
    font.serif = !/^ss/.test(code) && !/^tt/.test(code);
  }

  let descendant = null;
  if (font.subtype === "Type0") {
    font.twoByte = true;
    const kids = doc.resolve(dict.get("DescendantFonts"));
    descendant = Array.isArray(kids) ? doc.resolve(kids[0]) : null;
    // A one-byte CMap on a composite font exists and is rare. The encoding's name is the only
    // thing in the file that says which, and `Identity-H` is what nearly every writer emits.
    const enc = doc.resolve(dict.get("Encoding"));
    if (enc instanceof Name && /^(?:WinAnsi|MacRoman|Standard|PDFDoc)/.test(enc.name)) {
      font.twoByte = false;
    }
  }
  const metrics = descendant instanceof Map ? descendant : dict;

  /* Courier's own advance, for a font that declares no `/Widths`.
   *
   * A standard-14 font may omit its widths entirely -- a conforming reader is expected to know
   * them -- and 13 of the 14 would need a 224-entry table each, which is a second copy of Adobe's
   * metrics and is not carried here. The monospaced one needs no table: every glyph of Courier,
   * Courier-Bold, Courier-Oblique and Courier-BoldOblique is 600/1000 em, so this row is exact
   * rather than an estimate. The proportional faces keep `defaultWidth`'s 0.5, which is an
   * approximation and is named as one in `src/doc/pdfview.txt`. */
  if (font.mono) font.defaultWidth = 0.6;

  const descriptor = doc.resolve(metrics.get("FontDescriptor"));
  if (descriptor instanceof Map) {
    const flags = Number(doc.resolve(descriptor.get("Flags"))) || 0;
    // Bit 1 is FixedPitch, bit 2 Serif, bit 7 Italic, bit 19 ForceBold. The descriptor is the
    // document's own claim and outranks a guess from the name.
    if (flags & 0x1) font.mono = true;
    if (flags & 0x2) font.serif = true;
    /* Bit 3 is Symbolic, and it decides which `cmap` subtable a TrueType face is looked up
     * through: a symbolic font's codes index its own `(3, 0)` table directly, where a
     * non-symbolic font's codes name characters that `(3, 1)` maps. Reading the wrong one gives
     * a page of the wrong letters rather than no letters, so it is not a defect that announces
     * itself. */
    font.symbolic = (flags & 0x4) !== 0;
    if (flags & 0x40) font.italic = true;
    if (flags & 0x40000) font.bold = true;
    const weight = Number(doc.resolve(descriptor.get("FontWeight"))) || 0;
    if (weight >= 600) font.bold = true;
    const missing = Number(doc.resolve(descriptor.get("MissingWidth")));
    if (Number.isFinite(missing) && missing > 0) font.defaultWidth = missing / 1000;
  }

  // Widths. A simple font gives `/FirstChar` and an array; a composite font gives `/W`, which is
  // a list of either `c [w w w]` or `c1 c2 w`.
  const widths = doc.resolve(metrics.get("Widths"));
  const first = Number(doc.resolve(metrics.get("FirstChar")));
  if (Array.isArray(widths) && Number.isFinite(first)) {
    for (let i = 0; i < widths.length; i += 1) {
      const w = Number(doc.resolve(widths[i]));
      if (Number.isFinite(w)) font.widths.set(first + i, w / 1000);
    }
  }
  const w = doc.resolve(metrics.get("W"));
  if (Array.isArray(w)) {
    for (let i = 0; i < w.length;) {
      const c = Number(doc.resolve(w[i]));
      const next = doc.resolve(w[i + 1]);
      if (Array.isArray(next)) {
        for (let k = 0; k < next.length; k += 1) {
          const wk = Number(doc.resolve(next[k]));
          if (Number.isFinite(wk)) font.widths.set(c + k, wk / 1000);
        }
        i += 2;
      } else {
        const c2 = Number(next);
        const wv = Number(doc.resolve(w[i + 2]));
        if (Number.isFinite(c2) && Number.isFinite(wv) && c2 - c <= 65535) {
          for (let k = c; k <= c2; k += 1) font.widths.set(k, wv / 1000);
        }
        i += 3;
      }
    }
  }
  const dw = Number(doc.resolve(metrics.get("DW")));
  if (Number.isFinite(dw) && dw > 0) font.defaultWidth = dw / 1000;

  // The encoding: a base name, a `/Differences` array, or both.
  const enc = doc.resolve(dict.get("Encoding"));
  const applyEncoding = (e) => {
    if (e instanceof Name) {
      if (/^WinAnsi/.test(e.name)) font.baseEncoding = "WinAnsi";
      else if (/^MacRoman/.test(e.name)) font.baseEncoding = "MacRoman";
      return;
    }
    if (!(e instanceof Map)) return;
    const baseName = doc.resolve(e.get("BaseEncoding"));
    if (baseName instanceof Name) applyEncoding(baseName);
    const diffs = doc.resolve(e.get("Differences"));
    if (!Array.isArray(diffs)) return;
    let code = 0;
    for (const item of diffs) {
      const v = doc.resolve(item);
      if (typeof v === "number") { code = v; continue; }
      if (v instanceof Name) {
        const cp = codeForGlyphName(v.name);
        // The NAME is recorded whether or not this tree can say which character it is: the font
        // program may well have an outline for a glyph nothing here can name.
        font.glyphNames.set(code, v.name);
        if (cp) font.differences.set(code, String.fromCodePoint(cp));
        else {
          /* A code the document NAMED and this table cannot resolve, recorded so `charsOf` can
           * refuse it rather than fall through.
           *
           * The fall-through was an invented letter reaching the reader by the door the `blind`
           * path was built to shut: `/Differences [65 /alpha]` with `(A) Tj` means a Greek alpha,
           * and without this set `charsOf` read code 65 through the base encoding and drew `A`.
           * The document has said, in its own file, that 65 is NOT `A` here. A refusal that
           * becomes a counted `?` is the honest answer; `missingGlyphNames` is the count and this
           * set is what makes it reach a reader rather than sit unread. */
          font.unknownNames.add(code);
          font.missingGlyphNames += 1;
        }
        code += 1;
      }
    }
  };
  applyEncoding(enc);
  // A symbolic font with no encoding draws from its own built-in one, which lives in the font
  // program. Latin-1 is the only reading available here and is wrong for a dingbat face, which is
  // what `missingGlyphNames` and the substitution count are for.

  /*
   * The embedded font PROGRAM, as bytes and a kind, so the letterforms a reader sees can be the
   * document's own. `src/views/typeface.mjs` is what turns these bytes into outlines; this layer
   * only finds and decodes them, because finding them is a question about the PDF and reading them
   * is a question about the font format.
   *
   * The three keys are the three formats, and which key a program sits under IS its format --
   * there is no sniffing to do. `/FontFile3` carries its own `/Subtype` because that key holds
   * both bare CFF (`/Type1C`, `/CIDFontType0C`) and a whole sfnt (`/OpenType`).
   *
   * It is read off the DESCENDANT font's descriptor for a composite font, which is where a Type 0
   * font keeps it, and `metrics` already resolved that.
   */
  if (descriptor instanceof Map) {
    for (const [key, kind] of [["FontFile", "type1"], ["FontFile2", "truetype"],
      ["FontFile3", "cff"]]) {
      const ff = doc.resolve(descriptor.get(key));
      if (!(ff instanceof PdfStream)) continue;
      const got = decodeStream(doc, ff);
      if (!got.ok) {
        doc.warn(`the embedded ${kind} program did not decode: ${got.why}`);
        break;
      }
      const st = doc.resolve(ff.dict.get("Subtype"));
      const sub = st instanceof Name ? st.name : "";
      font.program = {
        // An `/OpenType` program is an sfnt wrapper and reduces to one of the other two; which
        // one is a question for the sfnt's own table directory, not for this layer.
        kind: key === "FontFile3" && sub !== "OpenType"
          ? "cff"
          : (sub === "OpenType" ? "sfnt" : kind),
        subtype: sub,
        bytes: got.out,
      };
      break;
    }
  }

  const tu = doc.resolve(dict.get("ToUnicode"));
  if (tu instanceof PdfStream) {
    const got = decodeStream(doc, tu);
    if (got.ok) {
      const map = parseToUnicode(got.out);
      // An EMPTY map is no map, and the two must not be distinguishable downstream: a CMap that
      // parsed to nothing maps nothing, so a font holding one is as blind as a font with none.
      font.toUnicode = map.size > 0 ? map : null;
      if (map.size === 0) doc.warn(`a ToUnicode CMap of ${got.out.length} bytes mapped nothing`);
    } else doc.warn(`a ToUnicode CMap did not decode: ${got.why}`);
  }

  /*
   * A composite font with an identity CMap and no `ToUnicode` carries no text this program can
   * read, and saying so is the whole of what `blind` is for.
   *
   * Under `Identity-H` a code IS a glyph index into the embedded font program -- a position in a
   * table of outlines, with no relation to any character. The only thing in the file that says
   * which letter a glyph is, is the `ToUnicode` CMap, and a writer that omits it has produced a
   * document whose text is readable only by rasterizing it.
   *
   * This was measured, and the first implementation got it wrong in the way that matters.
   * `charsOf` read the code as a Unicode code point, so glyph 65 drew as `A` with nothing behind
   * the claim: on a real 5-page bank statement that put 484 invented characters on page 1 of 828,
   * each one plausible, with 89% of the page "legible" by any count of printable output. A viewer
   * that invents letters is worse than one that refuses: a reader cannot tell which is which.
   *
   * So the metrics are kept and the characters are not. `widths` resolved for these fonts, so the
   * run's extent is known exactly; `runContent` emits a `bars` entry at that extent instead of a
   * text run, and `src/bin/pdfview.mjs` draws it as a bar no reader can mistake for words. The
   * position, the size and the width are the document's; the characters are declared missing.
   */
  font.blind = font.twoByte && !font.toUnicode;

  /* A composite font's CID to its glyph index. `Identity` means the two are the same number, which
   * is what nearly every writer emits; a stream is a flat table of 2-byte indices. Without it a
   * CID-keyed TrueType face draws whatever glyph happens to sit at the CID's position. */
  if (font.subtype === "Type0") {
    font.composite = true;
    const kids2 = doc.resolve(dict.get("DescendantFonts"));
    const kid = Array.isArray(kids2) ? doc.resolve(kids2[0]) : null;
    const c2g = kid instanceof Map ? doc.resolve(kid.get("CIDToGIDMap")) : null;
    if (c2g instanceof PdfStream) {
      const got = decodeStream(doc, c2g);
      if (got.ok) font.cidToGid = got.out;
      else doc.warn(`a CIDToGIDMap did not decode: ${got.why}`);
    }
  }
  return font;
}

/** The codes a string of bytes carries under `font`: one per byte, or one per two bytes for a
 *  composite font with an identity CMap. */
export function codesOf(font, bytes) {
  const out = [];
  if (font.twoByte) {
    for (let i = 0; i + 1 < bytes.length; i += 2) out.push((bytes[i] << 8) | bytes[i + 1]);
    if (bytes.length % 2) out.push(bytes[bytes.length - 1]);
    return out;
  }
  for (const b of bytes) out.push(b);
  return out;
}

/** What one code says, as a string of code points — before the ASCII fold. The order is the only
 *  one that is right: `ToUnicode` first because it is the document's own statement about its own
 *  glyph codes, then `/Differences`, then the base encoding, then Latin-1. */
export function charsOf(font, code) {
  if (font.toUnicode && font.toUnicode.has(code)) return font.toUnicode.get(code);
  if (font.differences.has(code)) return font.differences.get(code);
  // A code the document's own `/Differences` named and this table could not resolve. The document
  // has said what it is NOT, so the base encoding is not a fallback here -- see `readFont`.
  if (font.unknownNames.has(code)) return "\ufffd";
  // A blind font's code is a glyph index and names no character. See `readFont`'s `blind`.
  if (font.blind) return "";
  if (font.twoByte) return code >= 0x20 && code < 0xd800 ? String.fromCharCode(code) : "";
  if (font.baseEncoding === "WinAnsi" && Object.prototype.hasOwnProperty.call(WINANSI_HIGH, code)) {
    return String.fromCodePoint(WINANSI_HIGH[code]);
  }
  const mac = font.baseEncoding === "MacRoman";
  if (mac && Object.prototype.hasOwnProperty.call(MACROMAN_HIGH, code)) {
    return String.fromCodePoint(MACROMAN_HIGH[code]);
  }
  if (code === 0) return "";
  return String.fromCharCode(code);
}

/** The width of one code, in text-space units where 1 is the font size. */
export function widthOf(font, code) {
  const w = font.widths.get(code);
  return typeof w === "number" ? w : font.defaultWidth;
}

/* ── The content stream ─────────────────────────────────────────────────────────────────────── */

/** Matrix multiply, PDF's own `[a b c d e f]` row form: `m` applied first, then `n`. */
function mul(m, n) {
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}

/** A point through a matrix. */
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** The vertical scale a matrix carries, which is what a font size is multiplied by. The column
 *  norm and not `d` alone: a rotated or skewed matrix has its size spread across `b` and `d`, and
 *  reading `d` makes rotated text draw at the wrong size or at zero. */
const vScale = (m) => Math.hypot(m[2], m[3]) || Math.hypot(m[0], m[1]) || 1;

/** 0xRRGGBBAA from three components in 0..1. */
function rgbaOf(r, g, b, a = 1) {
  const q = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
  return ((q(r) << 24) | (q(g) << 16) | (q(b) << 8) | q(a)) >>> 0;
}

/** A device CMYK triple as RGB, the naive conversion every viewer uses in the absence of a
 *  profile. Named rather than inlined because it is an approximation and a reader of the code
 *  should see that it is one. */
function cmyk(c, m, y, k) {
  return rgbaOf((1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k));
}

/** A thin rectangle is a rule, and this is where "thin" is decided, in points. Below it a filled
 *  rectangle is emitted as a line so a table border survives a scale that would round its height
 *  to zero pixels. */
const RULE_MAX_PT = 2.5;

/**
 * The gap, in ems, at which a `TJ` adjustment stops being a kern and becomes a position.
 *
 * Below it the adjustment is micro-kerning or a word space and the glyphs either side belong to one
 * run; at or above it the writer is placing text somewhere else on the line and the glyphs after it
 * are their own run, at their own origin.
 *
 * Measured rather than chosen, on a pdfTeX document whose right-hand column is positioned this way:
 * its kerns are 31, 333 and 375 thousandths of an em and its positioning jumps are 21,312 to 30,734
 * -- two populations two orders of magnitude apart with nothing between them. 1.5 sits in that gap
 * with room on both sides, so no plausible kern reaches it and no plausible column misses it.
 */
const TJ_BREAK_EM = 1.5;

/**
 * Interpret one content stream into a `PageModel`.
 *
 * The model's coordinates are PDF user space: y increases upward from the media box's origin,
 * units are points. `layoutPage` is what turns that into surface pixels, and keeping the two apart
 * is what lets a probe assert the interpreter's arithmetic without a window existing.
 *
 * What is read, and what is counted instead of drawn:
 *
 *   - text showing (`Tj`, `TJ`, `'`, `"`) with the full text state, under `BT`/`ET`
 *   - a filled axis-aligned rectangle (`re` then `f`, `F`, `f*`, `B`, `b`)
 *   - a stroked horizontal or vertical segment (`m`, `l`, then `S` or `s`)
 *   - a form XObject, by recursion under its own `/Matrix`
 *   - everything else: curves, diagonals, shadings, images and clipping paths, each counted under
 *     its own key in `dropped`
 *
 * The clip is tracked as a rectangle only. A non-rectangular clip is counted and ignored, which
 * over-draws rather than under-draws: a reader seeing something that should have been masked can
 * tell, where a reader shown a blank region cannot.
 */
export function runContent(doc, bytes, resources, { depth = 0, model = null, ctm = null } = {}) {
  const out = model || {
    texts: [], rects: [], lines: [], bars: [], images: [],
    dropped: {
      curves: 0, diagonals: 0, images: 0, shadings: 0, clips: 0, inlineImages: 0, type3: 0,
      unknownOps: 0, strayBytes: 0,
    },
    substituted: 0, unmapped: 0, invisible: 0, chars: 0, ops: 0, fonts: new Set(), warnings: [],
    /* Every font this page used, by id, and each text run names one.
     *
     * The run carries an ID and not the font OBJECT because a model is read by a layout pass and
     * a program that both need the font, and a page has tens of runs per font: a shared table is
     * one parse of each program instead of one per run. It is a Map and not an array because the
     * ids are allocated by a resource-name cache whose order is the content stream's. */
    fontsById: new Map(),
  };
  if (depth > MAX_DEPTH) return out;
  const warn = (w) => {
    if (out.warnings.length < 32 && !out.warnings.includes(w)) out.warnings.push(w);
  };

  const fontCache = new Map();
  const fontFor = (name) => {
    if (fontCache.has(name)) return fontCache.get(name);
    const fonts = doc.resolve(resources instanceof Map ? resources.get("Font") : null);
    const dict = fonts instanceof Map ? doc.resolve(fonts.get(name)) : null;
    if (!dict) warn(`the page shows text in /${name}, which its resources do not define`);
    const font = readFont(doc, dict);
    font.id = out.fontsById.size + 1;
    out.fontsById.set(font.id, font);
    fontCache.set(name, font);
    out.fonts.add(font.base || `/${name}`);
    return font;
  };

  const state = {
    ctm: ctm || [1, 0, 0, 1, 0, 0],
    fill: rgbaOf(0, 0, 0),
    stroke: rgbaOf(0, 0, 0),
    lineWidth: 1,
    font: null,
    fontName: "",
    size: 0,
    charSpace: 0,
    wordSpace: 0,
    hScale: 1,
    leading: 0,
    rise: 0,
    render: 0,
    clip: null,
  };
  const stack = [];
  let tm = null;
  let tlm = null;
  let path = [];
  let current = null;
  let pendingClip = false;

  const p = new Parser(bytes, doc);
  const operands = [];

  const num = (i) => {
    const v = operands[operands.length + i];
    return typeof v === "number" ? v : 0;
  };

  /** A path as a rectangle in user space, or null. Four corners that pair off on both axes is the
   *  test, so a rectangle drawn as `m l l l h` is recognised as readily as one drawn with `re`. */
  const rectOf = (pts) => {
    if (pts.length < 4 || pts.length > 5) return null;
    const uniq = pts.slice(0, 4);
    const xs = uniq.map((q) => q[0]);
    const ys = uniq.map((q) => q[1]);
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);
    const y0 = Math.min(...ys);
    const y1 = Math.max(...ys);
    for (const [x, y] of uniq) {
      const onX = Math.abs(x - x0) < 0.01 || Math.abs(x - x1) < 0.01;
      const onY = Math.abs(y - y0) < 0.01 || Math.abs(y - y1) < 0.01;
      if (!onX || !onY) return null;
    }
    if (x1 - x0 < 0.01 && y1 - y0 < 0.01) return null;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };

  const endPath = (fill, stroke) => {
    if (pendingClip) {
      const whole = path.length === 1 ? rectOf(path[0].pts) : null;
      if (whole) {
        state.clip = state.clip ? intersect(state.clip, whole) : whole;
      } else {
        out.dropped.clips += 1;
      }
      pendingClip = false;
    }
    if (fill || stroke) {
      for (const sub of path) {
        if (sub.curved) { out.dropped.curves += 1; continue; }
        const r = rectOf(sub.pts);
        if (r && fill) {
          if (Math.min(r.w, r.h) <= RULE_MAX_PT) {
            out.lines.push({
              x0: r.x, y0: r.y + r.h / 2, x1: r.x + r.w, y1: r.y + r.h / 2,
              w: Math.max(Math.min(r.w, r.h), 0.1), rgba: state.fill, clip: state.clip,
            });
            if (r.w < r.h) {
              out.lines[out.lines.length - 1] = {
                x0: r.x + r.w / 2, y0: r.y, x1: r.x + r.w / 2, y1: r.y + r.h,
                w: Math.max(r.w, 0.1), rgba: state.fill, clip: state.clip,
              };
            }
          } else out.rects.push({ ...r, rgba: state.fill, clip: state.clip });
          continue;
        }
        if (sub.pts.length === 2 && stroke) {
          const [[ax, ay], [bx, by]] = sub.pts;
          if (Math.abs(ax - bx) < 0.3 || Math.abs(ay - by) < 0.3) {
            out.lines.push({
              x0: ax, y0: ay, x1: bx, y1: by,
              w: Math.max(state.lineWidth * vScale(state.ctm), 0.1),
              rgba: state.stroke, clip: state.clip,
            });
          } else out.dropped.diagonals += 1;
          continue;
        }
        if (r && stroke) {
          const w = Math.max(state.lineWidth * vScale(state.ctm), 0.1);
          // A stroked rectangle is its four edges, since there is no stroke op for a box in a
          // display list and a fill would cover what the rectangle is drawn around.
          const edge = (x0, y0, x1, y1) => out.lines.push({
            x0, y0, x1, y1, w, rgba: state.stroke, clip: state.clip,
          });
          edge(r.x, r.y, r.x + r.w, r.y);
          edge(r.x, r.y + r.h, r.x + r.w, r.y + r.h);
          edge(r.x, r.y, r.x, r.y + r.h);
          edge(r.x + r.w, r.y, r.x + r.w, r.y + r.h);
          continue;
        }
        if (sub.pts.length > 2) out.dropped.diagonals += 1;
      }
    }
    path = [];
    current = null;
  };

  /** Show one string: one text run per show operator, positioned where the text matrix says, with
   *  the matrix advanced by the string's own widths so a following operator lands correctly. */
  const show = (bytesOrArray) => {
    if (!tm) tm = [1, 0, 0, 1, 0, 0];
    const font = state.font || fontFor(state.fontName || "F0");
    const items = Array.isArray(bytesOrArray) ? bytesOrArray : [bytesOrArray];
    const visible = !(state.render === 3 || state.render === 7);
    /** Where the glyphs of the current segment began, in text-space units from the run's origin. */
    let segmentAt = 0;
    let text = "";
    let glyphs = 0;
    let advance = 0;
    /** The codes of the current segment, and the advance each one starts at, both in the order
     *  they were shown. A glyph renderer needs the code to find an outline and the offset to place
     *  it, and neither survives the fold to ASCII. */
    let codes = [];
    let offsets = [];

    /** A point `d` text-space units along from the run's origin, in user space. */
    const pointAt = (d) => {
      const m = mul([1, 0, 0, 1, d, state.rise], mul(tm, state.ctm));
      return { x: m[4], y: m[5], scale: vScale(m) };
    };

    /** Emit what has accumulated as one run, at its OWN offset, and start a new segment. */
    const flush = () => {
      const had = glyphs;
      const from = segmentAt;
      const to = advance;
      const body = text;
      const hadCodes = codes;
      const hadOffsets = offsets;
      text = "";
      glyphs = 0;
      codes = [];
      offsets = [];
      segmentAt = advance;
      if (had === 0 || !visible) {
        if (had > 0 && !visible) out.invisible += 1;
        return;
      }
      const at = pointAt(from);
      const size = state.size * at.scale;
      if (!(size > 0.01) || !Number.isFinite(at.x) || !Number.isFinite(at.y)) return;
      if (font.blind) {
        // The extent is known and the characters are not. The bar spans the segment's own advance,
        // so the page keeps its shape and no reader is shown a letter the file does not name.
        const end = pointAt(to);
        out.unmapped += had;
        out.bars.push({
          x: at.x, y: at.y, w: Math.abs(end.x - at.x) || size * 0.5 * had, h: size,
          rgba: state.fill, font: font.base, clip: state.clip,
        });
        return;
      }
      const trimmed = body.replace(/\s+$/, "");
      if (trimmed === "") return;
      out.texts.push({
        x: at.x, y: at.y, size, text: trimmed,
        rgba: state.render === 1 || state.render === 5 ? state.stroke : state.fill,
        bold: font.bold, italic: font.italic, mono: font.mono, serif: font.serif,
        font: font.base, clip: state.clip,
        // What the document actually asked for, as against what the fold could say.
        fontId: font.id, codes: hadCodes,
        // Each code's own offset from the run's origin, in text-space units before the matrix.
        offsets: hadOffsets,
        // The scale a font unit becomes at this run: the size times the matrix's own scale.
        unitScale: at.scale,
      });
    };

    for (const item of items) {
      const v = doc.resolve(item);
      if (typeof v === "number") {
        /* A TJ adjustment is thousandths of text space, SUBTRACTED, and it is the one mechanism a
         * writer has for BOTH kerning and positioning. Which it is, is a question of size.
         *
         * Applying it only to the end position is what shipped, and it is wrong for the large case:
         * the glyphs AFTER the adjustment must start where it puts them. pdfTeX right-aligns by
         * emitting the whole gap as a leading adjustment -- measured on a real resume,
         * `[(Nic)31(holas)-375(Chafy)]TJ /F41 10.9 Tf [-27135(Email:)...]TJ`, where -27135 is 296
         * points -- so every right-hand column on that page was drawn hard against the left text
         * instead of at the margin, and an inline bold word mid-sentence was overdrawn by the
         * sentence it sat in.
         *
         * `TJ_BREAK_EM` is the line between the two readings and it is measured, not chosen: on
         * that page the kerns are 31, 333 and 375 thousandths and the positioning jumps are 21,312
         * to 30,734 -- two populations two orders of magnitude apart, with nothing between them. */
        advance -= (v / 1000) * state.size * state.hScale;
        const gap = (-v / 1000) * state.size;
        if (gap >= state.size * TJ_BREAK_EM) flush();
        else if (gap > state.size * 0.18 && text && !text.endsWith(" ")) text += " ";
        continue;
      }
      if (!(v instanceof Uint8Array)) continue;
      for (const code of codesOf(font, v)) {
        const chars = charsOf(font, code);
        const folded = foldToAscii(chars);
        text += folded.text;
        out.substituted += folded.substituted;
        codes.push(code);
        /* RELATIVE to the segment's own start, which is what the run's origin already is.
         *
         * Pushing the absolute advance double-counted every segment after the first: the origin is
         * `pointAt(segmentAt)` and the offset was measured from the run's start, so a right-aligned
         * segment 403 text units along was drawn 403 units past an origin already 403 units along
         * and landed off the page. Measured: every right-hand column of a real resume was missing
         * from the render while its run was present in the model with a correct x. */
        offsets.push(advance - segmentAt);
        glyphs += 1;
        out.chars += 1;
        let w = widthOf(font, code) * state.size + state.charSpace;
        if (!font.twoByte && code === 32) w += state.wordSpace;
        advance += w * state.hScale;
      }
    }
    flush();
    tm = mul([1, 0, 0, 1, advance, 0], tm);
  };

  for (;;) {
    p.lastToken = "";
    const before = p.at;
    const v = p.readObject();
    if (v === undefined) {
      const op = p.lastToken;
      /* An empty `lastToken` is not the end of the stream, and reading it as one dropped the
       * rest of the page.
       *
       * `readObject` answers `undefined` for a stray `)`, `]`, `>`, `{` or `}` by consuming the
       * byte and leaving `lastToken` empty, so this arm met a junk delimiter and stopped --
       * everything after it on the page discarded, with nothing in `warnings` or `dropped` saying
       * so. A writer that emits an unescaped `)` inside a literal string produces exactly that: the
       * string ends early and a bare `)` is left behind. What ends a stream is the CURSOR not
       * moving, which is the test here now; a delimiter that was stepped over is counted and the
       * walk goes on. */
      if (p.at === before || p.at >= bytes.length) break;
      if (op === "") { out.dropped.strayBytes += 1; operands.length = 0; continue; }
      out.ops += 1;
      switch (op) {
        case "q": stack.push({ ...state }); break;
        case "Q": {
          const prev = stack.pop();
          if (prev) Object.assign(state, prev);
          break;
        }
        case "cm":
          state.ctm = mul([num(-6), num(-5), num(-4), num(-3), num(-2), num(-1)], state.ctm);
          break;
        case "gs": break;
        case "w": state.lineWidth = num(-1); break;
        case "m":
          current = { pts: [apply(state.ctm, num(-2), num(-1))], curved: false };
          path.push(current);
          break;
        case "l":
          if (!current) { current = { pts: [], curved: false }; path.push(current); }
          current.pts.push(apply(state.ctm, num(-2), num(-1)));
          break;
        case "c": case "v": case "y":
          if (current) current.curved = true;
          else { current = { pts: [], curved: true }; path.push(current); }
          current.pts.push(apply(state.ctm, num(-2), num(-1)));
          break;
        case "h":
          if (current && current.pts.length) current.pts.push(current.pts[0]);
          break;
        case "re": {
          const [x, y, w, h] = [num(-4), num(-3), num(-2), num(-1)];
          current = {
            pts: [
              apply(state.ctm, x, y), apply(state.ctm, x + w, y),
              apply(state.ctm, x + w, y + h), apply(state.ctm, x, y + h),
            ],
            curved: false,
          };
          path.push(current);
          break;
        }
        case "f": case "F": case "f*": endPath(true, false); break;
        case "S": case "s": endPath(false, true); break;
        case "B": case "B*": case "b": case "b*": endPath(true, true); break;
        case "n": endPath(false, false); break;
        case "W": case "W*": pendingClip = true; break;
        case "g": state.fill = rgbaOf(num(-1), num(-1), num(-1)); break;
        case "G": state.stroke = rgbaOf(num(-1), num(-1), num(-1)); break;
        case "rg": state.fill = rgbaOf(num(-3), num(-2), num(-1)); break;
        case "RG": state.stroke = rgbaOf(num(-3), num(-2), num(-1)); break;
        case "k": state.fill = cmyk(num(-4), num(-3), num(-2), num(-1)); break;
        case "K": state.stroke = cmyk(num(-4), num(-3), num(-2), num(-1)); break;
        case "sc": case "scn": case "SC": case "SCN": {
          // The component count says which space it is, which is the only reading available
          // without resolving the colour space object. A pattern (`scn` with a name operand) has
          // no single colour and keeps the one already set.
          const nums = operands.filter((o) => typeof o === "number");
          let colour = null;
          if (nums.length === 1) colour = rgbaOf(nums[0], nums[0], nums[0]);
          else if (nums.length === 3) colour = rgbaOf(nums[0], nums[1], nums[2]);
          else if (nums.length === 4) colour = cmyk(nums[0], nums[1], nums[2], nums[3]);
          if (colour !== null) {
            if (op === "sc" || op === "scn") state.fill = colour;
            else state.stroke = colour;
          }
          break;
        }
        case "cs": case "CS": break;
        case "BT": tm = [1, 0, 0, 1, 0, 0]; tlm = tm; break;
        case "ET": tm = null; tlm = null; break;
        case "Tf": {
          const name = operands[operands.length - 2];
          state.size = num(-1);
          if (name instanceof Name) {
            state.fontName = name.name;
            state.font = fontFor(name.name);
          }
          break;
        }
        case "Td":
          tlm = mul([1, 0, 0, 1, num(-2), num(-1)], tlm || [1, 0, 0, 1, 0, 0]);
          tm = tlm.slice();
          break;
        case "TD":
          state.leading = -num(-1);
          tlm = mul([1, 0, 0, 1, num(-2), num(-1)], tlm || [1, 0, 0, 1, 0, 0]);
          tm = tlm.slice();
          break;
        case "Tm":
          tlm = [num(-6), num(-5), num(-4), num(-3), num(-2), num(-1)];
          tm = tlm.slice();
          break;
        case "T*":
          tlm = mul([1, 0, 0, 1, 0, -state.leading], tlm || [1, 0, 0, 1, 0, 0]);
          tm = tlm.slice();
          break;
        case "TL": state.leading = num(-1); break;
        case "Tc": state.charSpace = num(-1); break;
        case "Tw": state.wordSpace = num(-1); break;
        case "Tz": state.hScale = num(-1) / 100; break;
        case "Ts": state.rise = num(-1); break;
        case "Tr": state.render = num(-1); break;
        case "Tj": show(operands[operands.length - 1]); break;
        case "TJ": {
          const arr = operands[operands.length - 1];
          if (Array.isArray(arr)) show(arr);
          break;
        }
        case "'":
          tlm = mul([1, 0, 0, 1, 0, -state.leading], tlm || [1, 0, 0, 1, 0, 0]);
          tm = tlm.slice();
          show(operands[operands.length - 1]);
          break;
        case '"':
          state.wordSpace = num(-3);
          state.charSpace = num(-2);
          tlm = mul([1, 0, 0, 1, 0, -state.leading], tlm || [1, 0, 0, 1, 0, 0]);
          tm = tlm.slice();
          show(operands[operands.length - 1]);
          break;
        case "Do": {
          const name = operands[operands.length - 1];
          const xobjects = doc.resolve(resources instanceof Map ? resources.get("XObject") : null);
          const obj = name instanceof Name && xobjects instanceof Map
            ? doc.resolve(xobjects.get(name.name)) : null;
          if (!(obj instanceof PdfStream)) break;
          const sub = doc.resolve(obj.dict.get("Subtype"));
          if (isName(sub, "Image")) {
            const [x, y] = apply(state.ctm, 0, 0);
            const [x1, y1] = apply(state.ctm, 1, 1);
            out.dropped.images += 1;
            out.images.push({
              x: Math.min(x, x1), y: Math.min(y, y1),
              w: Math.abs(x1 - x), h: Math.abs(y1 - y),
              px: Number(doc.resolve(obj.dict.get("Width"))) || 0,
              py: Number(doc.resolve(obj.dict.get("Height"))) || 0,
            });
            break;
          }
          if (isName(sub, "Form")) {
            const got = decodeStream(doc, obj);
            if (!got.ok) { warn(`a form XObject did not decode: ${got.why}`); break; }
            const matrix = doc.resolve(obj.dict.get("Matrix"));
            const own = Array.isArray(matrix) && matrix.length === 6
              ? matrix.map((q) => Number(doc.resolve(q)) || 0) : [1, 0, 0, 1, 0, 0];
            const res = doc.resolve(obj.dict.get("Resources")) || resources;
            runContent(doc, got.out, res, {
              depth: depth + 1, model: out, ctm: mul(own, state.ctm),
            });
          }
          break;
        }
        case "BI": {
          // An inline image's data is NOT a PDF object and contains arbitrary bytes, so the parser
          // has to be told where it ends or it reads the pixels as operators and derails for the
          // rest of the page. `EI` preceded by whitespace is the spec's delimiter.
          out.dropped.inlineImages += 1;
          let at = p.at;
          for (;;) {
            at = indexOfBytes(bytes, "EI", at);
            if (at < 0) { p.at = bytes.length; break; }
            const okBefore = at === 0 || isWs(bytes[at - 1]);
            const okAfter = at + 2 >= bytes.length || !isRegular(bytes[at + 2]);
            if (okBefore && okAfter) { p.at = at + 2; break; }
            at += 2;
          }
          break;
        }
        case "sh": out.dropped.shadings += 1; break;
        case "d0": case "d1": out.dropped.type3 += 1; break;
        case "BMC": case "BDC": case "EMC": case "MP": case "DP": break;
        case "BX": case "EX": case "d": case "i": case "j": case "J": case "M": case "ri": break;
        default: out.dropped.unknownOps += 1; break;
      }
      operands.length = 0;
      continue;
    }
    operands.push(v);
    // An operand stack this long is a malformed stream rather than a drawing: nothing in the
    // format takes more than six, bar `TJ`'s single array and `d`'s dash array.
    if (operands.length > 64) operands.splice(0, operands.length - 16);
  }
  void tlm;
  return out;
}

/** Two rectangles' overlap, or a zero-area rectangle when they do not meet. */
function intersect(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w);
  const y1 = Math.min(a.y + a.h, b.y + b.h);
  return { x, y, w: Math.max(0, x1 - x), h: Math.max(0, y1 - y) };
}

/**
 * Read page `index` into a model, or a reason it could not be.
 *
 * `index` is zero-based and is the position in the page tree, which is the only page number a PDF
 * has. A reader is shown `index + 1`, once, in `src/bin/pdfview.mjs`.
 */
export function readPage(doc, index) {
  const page = doc.pageRefs[index];
  if (!page) return { ok: false, why: `there is no page ${index + 1}`, model: null };
  const box = mediaBoxOf(doc, page);
  const content = contentOf(doc, page);
  if (content.bytes.length === 0) {
    return {
      ok: false, why: content.why || "the page draws nothing", model: null, box,
      rotate: rotationOf(doc, page),
    };
  }
  const resources = pageAttr(doc, page, "Resources");
  const model = runContent(doc, content.bytes, resources instanceof Map ? resources : new Map());
  // `fonts` is flattened for a reader; `fontsById` is NOT, because a renderer indexes it.
  model.fonts = Array.from(model.fonts);
  if (!content.ok && content.why) model.warnings.push(content.why);
  return { ok: true, why: "", model, box, rotate: rotationOf(doc, page) };
}

/* ── Layout: from points to the surface ─────────────────────────────────────────────────────── */

/** The nearest size the advance table prices, for a run whose width has to be known. A size
 *  outside `TEXT_SIZES` has no row and `advanceWidth` answers null, so a caller that needs a width
 *  asks for the measurable size rather than the exact one (constraints 302, 303). */
export function nearestTextSize(size) {
  let best = TEXT_SIZES[0];
  for (const s of TEXT_SIZES) if (Math.abs(s - size) < Math.abs(best - size)) best = s;
  return best;
}

/**
 * How a page of `box` points fits `view` surface pixels at `zoom`.
 *
 * `zoom` 0 means fit: the largest scale at which the whole page is inside the view. Any other
 * value is surface pixels per point and the page may be larger than the view, which is what makes
 * scrolling meaningful. The page is centred on an axis it does not fill.
 */
export function fitPage(box, view, { zoom = 0, rotate = 0 } = {}) {
  const swap = rotate === 90 || rotate === 270;
  const pw = swap ? box.h : box.w;
  const ph = swap ? box.w : box.h;
  const scale = zoom > 0 ? zoom : Math.min(view.w / pw, view.h / ph);
  const w = pw * scale;
  const h = ph * scale;
  return {
    scale, rotate, w, h,
    x: Math.max(0, Math.floor((view.w - w) / 2)),
    y: Math.max(0, Math.floor((view.h - h) / 2)),
    pageW: pw,
    pageH: ph,
  };
}

/**
 * A model's items in surface pixels, in draw order, scrolled by `scroll` and clipped to `view`.
 *
 * Returns `{ rects, lines, texts, images, culled }`. `culled` counts what fell outside the view,
 * which is how a program can tell "the page is blank" from "the page is scrolled past its content"
 * — two states that look identical on screen and have opposite remedies.
 *
 * The y flip happens exactly here. PDF's origin is the media box's bottom-left with y upward; a
 * surface's is its top-left with y downward, and `DL_TEXT`'s y is the run's TOP edge rather than
 * its baseline (`src/wm/surface.mjs` sets `textBaseline = "top"`). So a baseline at user-space y
 * becomes a top edge at `(boxTop - y) * scale` minus the ascent, and the ascent is taken as 0.8 of
 * the size — the one place in this module a typographic constant is assumed rather than read,
 * because the font programs that carry the real figure are the thing this module cannot open.
 */
export const ASCENT_RATIO = 0.8;

export function layoutPage(model, box, fit, { scroll = { x: 0, y: 0 }, view } = {}) {
  const out = { rects: [], lines: [], texts: [], bars: [], images: [], culled: 0 };
  const sx = fit.x - scroll.x;
  const sy = fit.y - scroll.y;
  /** The flip and the rotation as one function. Written out per case rather than as a matrix so
   *  each case is readable beside the page it describes; a 2x3 matrix here was wrong for 180 and
   *  nothing on screen said which quadrant it had gone to. */
  const at = (x, y) => {
    const u = (x - box.x) * fit.scale;
    const v = (y - box.y) * fit.scale;
    const w = box.w * fit.scale;
    const h = box.h * fit.scale;
    /* Each case composes the y flip with the rotation, and the test that it IS a rotation is the
     * DETERMINANT: the flip alone is a reflection, so every case must stay at -1. The first form
     * of this function had 90 and 270 at +1 -- their x components were each other's -- which draws
     * a MIRRORED page, legible enough to be missed and wrong in the one direction a reader would
     * not think to check. Measured on a 400x800 page: the page's top-left landed on the display's
     * left at `rotate: 90`, where a clockwise quarter turn puts the top edge on the right.
     *
     * `u` runs along the page's x and `v` along its y, both already scaled; `w` and `h` are the
     * page's scaled extent. Written out per case rather than as a matrix so each is readable
     * beside the quadrant it describes -- a 2x3 matrix here was wrong for 180 and nothing on
     * screen said which quadrant it had gone to. */
    if (fit.rotate === 90) return [sx + v, sy + u];
    if (fit.rotate === 180) return [sx + (w - u), sy + v];
    if (fit.rotate === 270) return [sx + (h - v), sy + (w - u)];
    return [sx + u, sy + (h - v)];
  };
  const inView = (x, y, w, h) => !view
    || (x + w > 0 && y + h > 0 && x < view.w && y < view.h);
  const clipBox = (clip) => {
    if (!clip) return null;
    const [ax, ay] = at(clip.x, clip.y + clip.h);
    const [bx, by] = at(clip.x + clip.w, clip.y);
    return {
      x: Math.min(ax, bx), y: Math.min(ay, by),
      w: Math.abs(bx - ax), h: Math.abs(by - ay),
    };
  };

  for (const r of model.rects) {
    const [ax, ay] = at(r.x, r.y + r.h);
    const [bx, by] = at(r.x + r.w, r.y);
    const x = Math.round(Math.min(ax, bx));
    const y = Math.round(Math.min(ay, by));
    const w = Math.max(1, Math.round(Math.abs(bx - ax)));
    const h = Math.max(1, Math.round(Math.abs(by - ay)));
    if (!inView(x, y, w, h)) { out.culled += 1; continue; }
    out.rects.push({ x, y, w, h, rgba: r.rgba, clip: clipBox(r.clip) });
  }
  for (const l of model.lines) {
    const [ax, ay] = at(l.x0, l.y0);
    const [bx, by] = at(l.x1, l.y1);
    const w = Math.max(1, Math.round(l.w * fit.scale));
    if (!inView(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax) + w, Math.abs(by - ay) + w)) {
      out.culled += 1;
      continue;
    }
    out.lines.push({
      x0: Math.round(ax), y0: Math.round(ay), x1: Math.round(bx), y1: Math.round(by),
      w, rgba: l.rgba, clip: clipBox(l.clip),
    });
  }
  for (const t of model.texts) {
    const size = Math.max(1, Math.round(t.size * fit.scale));
    const [ax, ay] = at(t.x, t.y);
    const top = Math.round(ay - size * ASCENT_RATIO);
    // A run's width is not known here — the advance table is a file a process reads and this
    // module takes no I/O — so the cull is on the start point plus a generous box. A run starting
    // far to the left of the view can still reach into it, and `view.w` is that allowance.
    if (!inView(ax - (view ? view.w : 0), top, (view ? view.w * 2 : 0) + size, size * 1.4)) {
      out.culled += 1;
      continue;
    }
    out.texts.push({
      x: Math.round(ax), y: top, size, text: t.text, rgba: t.rgba,
      flags: (t.bold ? DLT_BOLD : 0) | (t.mono ? DLT_MONO : 0),
      clip: clipBox(t.clip),
      /* The run's BASELINE and its unrounded origin, which a glyph renderer needs and a
       * `DL_TEXT` caller does not: `y` above is a top edge, derived from the baseline by an
       * assumed ascent, and a glyph's own outline already knows where its baseline is. Rounding
       * is left to the renderer for the same reason -- a glyph placed on a whole pixel at every
       * size is a glyph whose spacing quantises. */
      baseX: ax,
      baseY: ay,
      fontId: t.fontId,
      codes: t.codes,
      offsets: t.offsets,
      /* Two scales, because they answer two questions and conflating them is wrong by the font
       * size.
       *
       * `unitScale` turns a TEXT-SPACE unit into a device pixel, which is what an entry in
       * `offsets` is measured in: a glyph half an em wide at size 10 advances 5 text units, and
       * the text matrix maps those to user space.
       *
       * `emScale` turns ONE EM into device pixels, which is what a font's units are measured
       * against: an outline 1000 units wide is one em wide. It is the size in points times the
       * fit, UNROUNDED -- `size` above is rounded for `DL_TEXT`, whose field is an integer, and a
       * glyph scaled by a rounded size is a glyph whose spacing quantises with the window. */
      unitScale: (t.unitScale || 1) * fit.scale,
      emScale: t.size * fit.scale,
      sizePt: t.size,
    });
  }
  for (const b of model.bars || []) {
    const size = Math.max(1, Math.round(b.h * fit.scale));
    const [ax, ay] = at(b.x, b.y);
    const w = Math.max(1, Math.round(b.w * fit.scale));
    const top = Math.round(ay - size * ASCENT_RATIO);
    if (!inView(ax, top, w, size)) { out.culled += 1; continue; }
    out.bars.push({
      x: Math.round(ax), y: top, w, h: size, rgba: b.rgba, clip: clipBox(b.clip),
    });
  }
  for (const im of model.images || []) {
    const [ax, ay] = at(im.x, im.y + im.h);
    const [bx, by] = at(im.x + im.w, im.y);
    out.images.push({
      x: Math.round(Math.min(ax, bx)), y: Math.round(Math.min(ay, by)),
      w: Math.max(1, Math.round(Math.abs(bx - ax))), h: Math.max(1, Math.round(Math.abs(by - ay))),
      px: im.px, py: im.py,
    });
  }
  return out;
}

/** Every count of something the page holds and this program did not draw, as one total. A reader
 *  is told the figure rather than left to infer it from a picture with holes in it. */
export function droppedTotal(model) {
  if (!model || !model.dropped) return 0;
  return Object.values(model.dropped).reduce((a, b) => a + b, 0);
}

/** The page's text as lines, in the order the content stream drew them, grouped by baseline. What
 *  `pdfview --text` writes to stdout, and what makes the parse checkable at a prompt rather than
 *  only on a surface. */
export function textLines(model, { tolerance = 2 } = {}) {
  const rows = [];
  for (const t of model.texts) {
    const row = rows.find((r) => Math.abs(r.y - t.y) <= tolerance);
    if (row) row.runs.push(t);
    else rows.push({ y: t.y, runs: [t] });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map((r) => {
    r.runs.sort((a, b) => a.x - b.x);
    let line = "";
    let endX = null;
    for (const run of r.runs) {
      // A gap of more than a quarter of the size is a space the document expressed as position.
      if (endX !== null && run.x - endX > run.size * 0.25 && !line.endsWith(" ")) line += " ";
      line += run.text;
      endX = run.x + run.text.length * run.size * 0.5;
    }
    return line;
  });
}
