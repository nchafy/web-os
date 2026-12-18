/**
 * The document's own letterforms: embedded font programs, read into outlines.
 *
 * This module is pure. It performs no I/O, closes over no capability and imports
 * `/src/views/raster.mjs` alone, which is what lets `src/kernel/exec.mjs`'s `PROGRAM_IMPORTS` name
 * it and what lets `bench/pdf/typeface.mjs` score it under plain node.
 *
 * ── What it is for ───────────────────────────────────────────────────────────────────────────
 *
 * A PDF carries its type as a font PROGRAM: a Type 1, CFF or TrueType binary holding one outline
 * per glyph. Nothing in the display list can draw an outline, so the only route to a reader's
 * screen is for the process to fill the outline into its own pixels and blit them
 * (`src/views/raster.mjs`). This module is the half that turns a font program into a path; it
 * decides nothing about pixels.
 *
 * ── Which formats, and in what order they were built ─────────────────────────────────────────
 *
 * Measured over 50 real documents, 338 font resources on their first three pages:
 *
 *   120  /FontFile         Type 1, the format every TeX document embeds
 *   115  /FontFile2        TrueType
 *    35  /FontFile3 /Type1C   bare CFF
 *    34  no descriptor     a standard-14 face with no program at all
 *    32  none embedded     a descriptor that names no program
 *     2  /FontFile3 /OpenType an sfnt wrapper, which reduces to one of the two above
 *
 * So all three are needed and none is a rarity. A font with no embedded program has no outline
 * here and the caller falls back to drawing it with the shell's own typeface, which is what this
 * whole module exists to stop being the normal case.
 */

import { Path } from "/src/views/raster.mjs";

/** A font program's coordinates are in its own units; `upem` is how many make an em. Type 1 and
 *  CFF say 1000 by convention and TrueType says whatever its `head` table says. */
export const DEFAULT_UPEM = 1000;

/** The most glyphs this module will read out of one program. A `loca` table claiming millions of
 *  glyphs is a corrupt table, and allocating for it before reading is how a parser dies on a file
 *  rather than reporting it. */
export const MAX_GLYPHS = 65536;

/** How deep a composite glyph or a subroutine may nest. A component that names itself is legal
 *  bytes and an infinite outline. */
const MAX_DEPTH = 12;

/* ── Type 1 ──────────────────────────────────────────────────────────────────────────────────
 *
 * The format is two halves: a PostScript cleartext header carrying the built-in encoding, and an
 * `eexec`-encrypted body carrying the subroutines and one charstring per glyph. Both the body and
 * each charstring inside it are encrypted with the same cipher under different keys, which is
 * Adobe's own obfuscation and not a security measure — the keys are in the specification.
 */

/** `eexec`'s cipher. The constants are the Type 1 specification's. */
const C1 = 52845;
const C2 = 22719;

/** Decrypt `n` leading bytes away, which is what both layers do: `eexec` discards 4 and a
 *  charstring discards `lenIV`, default 4. */
function decrypt(bytes, key, discard) {
  let r = key;
  const out = new Uint8Array(Math.max(0, bytes.length - discard));
  for (let i = 0; i < bytes.length; i += 1) {
    const c = bytes[i];
    const p = c ^ (r >> 8);
    r = ((c + r) * C1 + C2) & 0xffff;
    if (i >= discard) out[i - discard] = p & 0xff;
  }
  return out;
}

const latin1 = (bytes, from, to) => {
  let s = "";
  for (let i = from; i < to; i += 1) s += String.fromCharCode(bytes[i]);
  return s;
};

/** The first `needle` at or after `from`, over bytes. */
function find(bytes, needle, from = 0) {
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

/**
 * Is the `eexec` body hexadecimal rather than binary?
 *
 * The specification allows either, and the test is the specification's own: if the first four
 * bytes are all hex digits and at least one is not whitespace, it is hex. A binary body whose
 * first four bytes happen to be hex digits is possible and is why the real test is on all four
 * rather than on one.
 */
function looksHex(bytes, at) {
  let seen = 0;
  for (let i = at; i < bytes.length && seen < 4; i += 1) {
    const b = bytes[i];
    if (b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09) continue;
    const hex = (b >= 0x30 && b <= 0x39) || (b >= 0x41 && b <= 0x46) || (b >= 0x61 && b <= 0x66);
    if (!hex) return false;
    seen += 1;
  }
  return seen === 4;
}

function hexToBytes(bytes, at) {
  const out = [];
  let hi = -1;
  for (let i = at; i < bytes.length; i += 1) {
    const b = bytes[i];
    let v = -1;
    if (b >= 0x30 && b <= 0x39) v = b - 0x30;
    else if (b >= 0x41 && b <= 0x46) v = b - 0x41 + 10;
    else if (b >= 0x61 && b <= 0x66) v = b - 0x61 + 10;
    else continue;
    if (hi < 0) hi = v;
    else { out.push((hi << 4) | v); hi = -1; }
  }
  return Uint8Array.from(out);
}

/**
 * Parse a Type 1 program into `{ charstrings, subrs, encoding, upem, matrix }`.
 *
 * `charstrings` is a glyph NAME to its decrypted charstring, because a Type 1 font is addressed by
 * name and the PDF's encoding is what turns a code into one. `encoding` is the program's own
 * built-in encoding, which is authoritative whenever the PDF dictionary supplies none — every
 * pdfTeX font carries one and relies on it.
 */
export function readType1(bytes) {
  const font = {
    kind: "type1",
    charstrings: new Map(),
    subrs: [],
    encoding: new Map(),
    upem: DEFAULT_UPEM,
    matrix: null,
    why: "",
  };
  let data = bytes;
  // A PFB wrapper is six-byte segment headers around the same two halves. Real PDFs carry the raw
  // form, but a file assembled by hand from a `.pfb` carries this and is otherwise identical.
  if (data.length > 6 && data[0] === 0x80) {
    const parts = [];
    let at = 0;
    while (at + 6 <= data.length && data[at] === 0x80 && data[at + 1] !== 3) {
      const len = data[at + 2] | (data[at + 3] << 8) | (data[at + 4] << 16) | (data[at + 5] << 24);
      parts.push(data.subarray(at + 6, at + 6 + len));
      at += 6 + len;
    }
    const total = parts.reduce((a, p) => a + p.length, 0);
    const joined = new Uint8Array(total);
    let o = 0;
    for (const p of parts) { joined.set(p, o); o += p.length; }
    data = joined;
  }

  /* `/FontMatrix` scales a font whose em is not 1000 units, which `cm-super` and several
   * synthetic faces are. It is read from the cleartext half because that is where it lives, and
   * `upem` is derived from it rather than assumed: a matrix of 1/2048 is a 2048-unit em. */
  const headEnd = Math.min(data.length, 4096);
  const head = latin1(data, 0, headEnd);
  const fm = /\/FontMatrix\s*\[\s*([-\d.eE]+)/.exec(head);
  if (fm) {
    const a = Number(fm[1]);
    if (Number.isFinite(a) && a > 0) {
      font.upem = Math.round(1 / a);
      font.matrix = a;
    }
  }

  /* The built-in encoding: `dup <code> /<name> put`, in the cleartext half.
   *
   * The window is 64 KiB rather than the 4 KiB `head` uses, because a 256-entry encoding vector is
   * several kilobytes on its own and sits after the `/FontInfo` block that `head` is sized for. */
  const encText = latin1(data, 0, Math.min(data.length, 65536));
  const encRe = /dup\s+(\d+)\s*\/([^\s/]+)\s+put/g;
  let m;
  while ((m = encRe.exec(encText)) !== null) {
    const code = Number(m[1]);
    if (code >= 0 && code < 256) font.encoding.set(code, m[2]);
  }
  if (/\/Encoding\s+StandardEncoding\s+def/.test(encText)) font.standard = true;

  const ee = find(data, "eexec");
  if (ee < 0) {
    font.why = "there is no eexec section";
    return font;
  }
  let at = ee + 5;
  while (at < data.length && (data[at] === 0x0d || data[at] === 0x0a
    || data[at] === 0x20 || data[at] === 0x09)) at += 1;
  const body = looksHex(data, at) ? hexToBytes(data, at) : data.subarray(at);
  const clear = decrypt(body, 55665, 4);

  let lenIV = 4;
  const lv = /\/lenIV\s+(\d+)/.exec(latin1(clear, 0, Math.min(clear.length, 4096)));
  if (lv) lenIV = Number(lv[1]);

  /* `RD` is the operator that introduces binary, and its name is per-font: the specification lets
   * a program call it anything, and `-|` is as common as `RD`. So both scans below match "a
   * length, any token, one space" rather than a literal operator name, and the binary begins at
   * the character after that single space. */
  const text = latin1(clear, 0, clear.length);

  // Subrs: `dup <index> <length> RD <bytes> NP`
  const subrsAt = text.indexOf("/Subrs");
  if (subrsAt >= 0) {
    const re = /dup\s+(\d+)\s+(\d+)\s+([^\s]+)[ ]/g;
    re.lastIndex = subrsAt;
    let s;
    let guard = 0;
    while ((s = re.exec(text)) !== null && guard < 65536) {
      guard += 1;
      const index = Number(s[1]);
      const len = Number(s[2]);
      const start = s.index + s[0].length;
      if (!Number.isFinite(len) || len < 0 || start + len > clear.length) break;
      if (index >= 0 && index < 65536) {
        font.subrs[index] = decrypt(clear.subarray(start, start + len), 4330, lenIV);
      }
      re.lastIndex = start + len;
      // The CharStrings dictionary follows the subroutines; a `dup` past it is not a subroutine.
      const csAhead = text.indexOf("/CharStrings");
      if (csAhead >= 0 && re.lastIndex > csAhead) break;
    }
  }

  // CharStrings: `/<name> <length> RD <bytes> ND`
  const csAt = text.indexOf("/CharStrings");
  if (csAt < 0) {
    font.why = "there is no CharStrings dictionary";
    return font;
  }
  const re = /\/([^\s/{}[\]()<>]+)\s+(\d+)\s+([^\s]+)[ ]/g;
  re.lastIndex = csAt + 12;
  let c;
  let guard = 0;
  while ((c = re.exec(text)) !== null && guard < MAX_GLYPHS) {
    guard += 1;
    const name = c[1];
    const len = Number(c[2]);
    const start = c.index + c[0].length;
    if (!Number.isFinite(len) || len < 0 || start + len > clear.length) break;
    font.charstrings.set(name, decrypt(clear.subarray(start, start + len), 4330, lenIV));
    re.lastIndex = start + len;
  }
  if (font.charstrings.size === 0) font.why = "the CharStrings dictionary yielded no glyph";
  return font;
}

/**
 * Run a Type 1 charstring into `path`, in font units.
 *
 * The operator set is the Type 1 specification's. `seac` — an accented character built from two
 * others — is honoured because every accented letter in a TeX document is one, and `callothersubr`
 * is honoured only as far as flex and hint replacement need, which is the only use real fonts make
 * of it: a flex is drawn as the two curves its reference points describe, and a hint replacement
 * is a subroutine call whose outline contribution is nothing.
 */
export function runType1(font, cs, path, state) {
  const st = state || {
    x: 0, y: 0, stack: [], ps: [], sbx: 0, sby: 0, width: 0, depth: 0,
    flex: null, seac: null,
  };
  if (!cs || st.depth > MAX_DEPTH) return st;
  const s = st.stack;
  for (let i = 0; i < cs.length;) {
    const v = cs[i];
    if (v >= 32) {
      if (v <= 246) { s.push(v - 139); i += 1; }
      else if (v <= 250) { s.push((v - 247) * 256 + cs[i + 1] + 108); i += 2; }
      else if (v <= 254) { s.push(-((v - 251) * 256) - cs[i + 1] - 108); i += 2; }
      else {
        s.push((cs[i + 1] << 24) | (cs[i + 2] << 16) | (cs[i + 3] << 8) | cs[i + 4]);
        i += 5;
      }
      continue;
    }
    i += 1;
    switch (v) {
      case 13: // hsbw: the left side bearing and the advance
        st.sbx = s[0] || 0;
        st.width = s[1] || 0;
        st.x = st.sbx;
        st.y = 0;
        s.length = 0;
        break;
      case 9: // closepath
        path.close();
        s.length = 0;
        break;
      case 1: case 3: // hstem, vstem: hints, which carry no outline
        s.length = 0;
        break;
      case 21: // rmoveto
        st.x += s[s.length - 2] || 0;
        st.y += s[s.length - 1] || 0;
        if (st.flex) st.flex.push(st.x, st.y);
        else path.moveTo(st.x, st.y);
        s.length = 0;
        break;
      case 22: // hmoveto
        st.x += s[s.length - 1] || 0;
        if (st.flex) st.flex.push(st.x, st.y);
        else path.moveTo(st.x, st.y);
        s.length = 0;
        break;
      case 4: // vmoveto
        st.y += s[s.length - 1] || 0;
        if (st.flex) st.flex.push(st.x, st.y);
        else path.moveTo(st.x, st.y);
        s.length = 0;
        break;
      case 5: // rlineto
        st.x += s[0] || 0;
        st.y += s[1] || 0;
        path.lineTo(st.x, st.y);
        s.length = 0;
        break;
      case 6: // hlineto
        st.x += s[0] || 0;
        path.lineTo(st.x, st.y);
        s.length = 0;
        break;
      case 7: // vlineto
        st.y += s[0] || 0;
        path.lineTo(st.x, st.y);
        s.length = 0;
        break;
      case 8: { // rrcurveto
        const x1 = st.x + (s[0] || 0);
        const y1 = st.y + (s[1] || 0);
        const x2 = x1 + (s[2] || 0);
        const y2 = y1 + (s[3] || 0);
        st.x = x2 + (s[4] || 0);
        st.y = y2 + (s[5] || 0);
        path.curveTo(x1, y1, x2, y2, st.x, st.y);
        s.length = 0;
        break;
      }
      case 30: { // vhcurveto
        const x1 = st.x;
        const y1 = st.y + (s[0] || 0);
        const x2 = x1 + (s[1] || 0);
        const y2 = y1 + (s[2] || 0);
        st.x = x2 + (s[3] || 0);
        st.y = y2;
        path.curveTo(x1, y1, x2, y2, st.x, st.y);
        s.length = 0;
        break;
      }
      case 31: { // hvcurveto
        const x1 = st.x + (s[0] || 0);
        const y1 = st.y;
        const x2 = x1 + (s[1] || 0);
        const y2 = y1 + (s[2] || 0);
        st.x = x2;
        st.y = y2 + (s[3] || 0);
        path.curveTo(x1, y1, x2, y2, st.x, st.y);
        s.length = 0;
        break;
      }
      case 10: { // callsubr
        const n = s.pop();
        /* Flex and hint replacement are expressed as subroutine calls, and subroutines 0 to 3 are
         * reserved for them by convention in every Type 1 font ever shipped. They are left to run:
         * their bodies are `callothersubr` sequences this interpreter already handles, and
         * refusing them would drop the curve a flex describes. */
        st.depth += 1;
        runType1(font, font.subrs[n], path, st);
        st.depth -= 1;
        break;
      }
      case 11: // return
        return st;
      case 14: // endchar
        path.close();
        return st;
      case 12: {
        const op = cs[i];
        i += 1;
        if (op === 12) { // div
          const b = s.pop();
          const a = s.pop();
          s.push(b === 0 ? 0 : a / b);
          break;
        }
        if (op === 16) { // callothersubr
          const which = s.pop();
          const count = s.pop();
          const args = [];
          for (let k = 0; k < count; k += 1) args.unshift(s.pop());
          if (which === 1) {
            // Flex begins: the next seven rmovetos are reference points, not a contour.
            st.flex = [];
          } else if (which === 0) {
            /* Flex ends. The seven points collected are a reference point followed by the six
             * control points of two curves; the reference point is discarded, which is what every
             * interpreter does with it. */
            const f = st.flex || [];
            st.flex = null;
            if (f.length >= 14) {
              path.curveTo(f[2], f[3], f[4], f[5], f[6], f[7]);
              path.curveTo(f[8], f[9], f[10], f[11], f[12], f[13]);
              st.x = f[12];
              st.y = f[13];
            }
            // `pop pop setcurrentpoint` follows and reads the end point back off the PostScript
            // stack, so that is what is left there.
            st.ps = [st.y, st.x];
          } else if (which === 3) {
            // Hint replacement: the caller pops the subroutine number back and calls it.
            st.ps = [3];
          } else {
            // Any other othersubr is a hint operation with no outline. Its arguments go back so a
            // following `pop` reads something rather than undefined.
            st.ps = args.slice().reverse();
          }
          break;
        }
        if (op === 17) { // pop
          s.push(st.ps.length ? st.ps.pop() : 0);
          break;
        }
        if (op === 6) { // seac: an accented character out of two standard-encoded glyphs
          const achar = s[4];
          const bchar = s[3];
          const ady = s[2];
          const adx = s[1];
          st.seac = { bchar, achar, adx, ady, asb: s[0] };
          s.length = 0;
          return st;
        }
        if (op === 7) { // sbw
          st.sbx = s[0] || 0;
          st.sby = s[1] || 0;
          st.width = s[2] || 0;
          st.x = st.sbx;
          st.y = st.sby;
          s.length = 0;
          break;
        }
        if (op === 33) { // setcurrentpoint
          st.x = s[0] || st.x;
          st.y = s[1] || st.y;
          s.length = 0;
          break;
        }
        // dotsection, vstem3, hstem3: hints.
        s.length = 0;
        break;
      }
      default:
        s.length = 0;
        break;
    }
  }
  return st;
}

/* ── TrueType ────────────────────────────────────────────────────────────────────────────────
 *
 * An sfnt: a table directory, then tables. Four are needed — `head` for the em size and the index
 * format, `maxp` for the glyph count, `loca` for where each glyph's outline is and `glyf` for the
 * outline itself — and `cmap` for the one case a PDF cannot answer on its own.
 *
 * The outlines are QUADRATIC and their on-curve points may be IMPLIED: two consecutive off-curve
 * points have an on-curve point at their midpoint, which the format leaves out. A reader that
 * treats every point as on-curve draws a polygon through the control points, which is legible and
 * wrong — the letterforms come out visibly angular rather than absent, so it is the kind of defect
 * that ships.
 */

function u16(b, at) { return (b[at] << 8) | b[at + 1]; }
function i16(b, at) { const v = u16(b, at); return v & 0x8000 ? v - 0x10000 : v; }
function u32(b, at) {
  return ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
}

/**
 * Parse an sfnt into `{ tables, upem, loca, glyf, numGlyphs, cmap }`.
 *
 * A `ttcf` collection and an `OTTO` (CFF-flavoured) sfnt both land here: the first is refused
 * because a PDF embeds a single face, and the second has no `glyf` at all and is handed to the
 * CFF reader by its caller.
 */
export function readTrueType(bytes) {
  const font = {
    kind: "truetype", upem: 1000, numGlyphs: 0, loca: null, glyf: null,
    cmap: new Map(), tables: new Map(), why: "",
  };
  if (bytes.length < 12) {
    font.why = "too short to be an sfnt";
    return font;
  }
  const tag = latin1(bytes, 0, 4);
  if (tag === "ttcf") {
    font.why = "a font collection, where a PDF embeds one face";
    return font;
  }
  const numTables = u16(bytes, 4);
  if (numTables === 0 || numTables > 512) {
    font.why = `a table directory claiming ${numTables} tables`;
    return font;
  }
  for (let i = 0; i < numTables; i += 1) {
    const at = 12 + i * 16;
    if (at + 16 > bytes.length) break;
    const name = latin1(bytes, at, at + 4);
    const off = u32(bytes, at + 8);
    const len = u32(bytes, at + 12);
    if (off < bytes.length) {
      font.tables.set(name, bytes.subarray(off, Math.min(bytes.length, off + len)));
    }
  }
  // `OTTO` carries its outlines as CFF; the sfnt is only a wrapper and the caller unwraps it.
  const cff = font.tables.get("CFF ");
  if (cff) {
    font.cffBytes = cff;
    font.kind = "sfnt-cff";
  }
  const head = font.tables.get("head");
  if (head && head.length >= 54) {
    const upem = u16(head, 18);
    if (upem >= 16 && upem <= 16384) font.upem = upem;
    font.indexToLoc = i16(head, 50);
  }
  const maxp = font.tables.get("maxp");
  if (maxp && maxp.length >= 6) font.numGlyphs = Math.min(MAX_GLYPHS, u16(maxp, 4));
  font.loca = font.tables.get("loca") || null;
  font.glyf = font.tables.get("glyf") || null;
  if (font.kind === "truetype" && (!font.loca || !font.glyf)) {
    font.why = "there is no glyf or loca table";
  }
  const cmap = font.tables.get("cmap");
  if (cmap) readCmap(font, cmap);
  return font;
}

/**
 * The `cmap` subtables a PDF actually needs, into `font.cmap` and `font.macCmap`.
 *
 * Two are read and they answer different questions. `(3, 1)` is Windows Unicode and is what a
 * NON-symbolic font is looked up through, by the character its encoding names. `(3, 0)` is Windows
 * Symbol and is looked up by the raw code with `0xF0` in the high byte, which is the convention
 * every symbolic TrueType font in a PDF relies on; `(1, 0)` is Mac Roman and is the fallback for
 * an old font with neither.
 */
function readCmap(font, cmap) {
  if (cmap.length < 4) return;
  const n = u16(cmap, 2);
  for (let i = 0; i < n; i += 1) {
    const at = 4 + i * 8;
    if (at + 8 > cmap.length) break;
    const platform = u16(cmap, at);
    const encoding = u16(cmap, at + 2);
    const off = u32(cmap, at + 4);
    if (off >= cmap.length) continue;
    const table = cmap.subarray(off);
    const into = new Map();
    readCmapSubtable(table, into);
    if (into.size === 0) continue;
    if (platform === 3 && (encoding === 1 || encoding === 10)) font.cmap = into;
    else if (platform === 3 && encoding === 0) font.symbolCmap = into;
    else if (platform === 1 && encoding === 0) font.macCmap = into;
    else if (platform === 0) font.cmap = font.cmap.size ? font.cmap : into;
  }
}

/** Formats 0, 4, 6 and 12, which is every format a PDF-embedded face uses. */
function readCmapSubtable(t, into) {
  if (t.length < 4) return;
  const format = u16(t, 0);
  if (format === 0) {
    for (let c = 0; c < 256 && 6 + c < t.length; c += 1) into.set(c, t[6 + c]);
    return;
  }
  if (format === 4) {
    const segX2 = u16(t, 6);
    const segs = segX2 >> 1;
    const endAt = 14;
    const startAt = endAt + segX2 + 2;
    const deltaAt = startAt + segX2;
    const rangeAt = deltaAt + segX2;
    for (let s = 0; s < segs; s += 1) {
      const end = u16(t, endAt + s * 2);
      const start = u16(t, startAt + s * 2);
      const delta = u16(t, deltaAt + s * 2);
      const rangeOff = u16(t, rangeAt + s * 2);
      if (start > end) continue;
      for (let c = start; c <= end && c !== 0x10000; c += 1) {
        let g;
        if (rangeOff === 0) g = (c + delta) & 0xffff;
        else {
          const gi = rangeAt + s * 2 + rangeOff + (c - start) * 2;
          if (gi + 1 >= t.length) continue;
          g = u16(t, gi);
          if (g !== 0) g = (g + delta) & 0xffff;
        }
        if (g) into.set(c, g);
      }
    }
    return;
  }
  if (format === 6) {
    const first = u16(t, 6);
    const count = u16(t, 8);
    for (let i = 0; i < count && 10 + i * 2 + 1 < t.length; i += 1) {
      into.set(first + i, u16(t, 10 + i * 2));
    }
    return;
  }
  if (format === 12) {
    const groups = u32(t, 12);
    for (let g = 0; g < groups && g < 200000; g += 1) {
      const at = 16 + g * 12;
      if (at + 12 > t.length) break;
      const start = u32(t, at);
      const end = u32(t, at + 4);
      const gid = u32(t, at + 8);
      if (end - start > 65536) continue;
      for (let c = start; c <= end; c += 1) into.set(c, gid + (c - start));
    }
  }
}

/**
 * Where glyph `gid`'s outline is, as `[from, to)` into `glyf`.
 *
 * `null` means there is no such glyph. `EMPTY` means the glyph exists and has no outline, which is
 * what a SPACE is — and the two must not be one answer: a page's spaces would otherwise be counted
 * as glyphs this program failed to draw, which on a letter-sized page of prose is a sixth of the
 * characters on it reported as missing. Measured at 185 of 1,220 on one real page.
 */
const EMPTY = Object.freeze([0, 0]);

function locaRange(font, gid) {
  if (!font.loca || gid < 0 || gid >= font.numGlyphs) return null;
  let from;
  let to;
  if (font.indexToLoc === 1) {
    if ((gid + 2) * 4 > font.loca.length) return null;
    from = u32(font.loca, gid * 4);
    to = u32(font.loca, gid * 4 + 4);
  } else {
    if ((gid + 2) * 2 > font.loca.length) return null;
    from = u16(font.loca, gid * 2) * 2;
    to = u16(font.loca, gid * 2 + 2) * 2;
  }
  if (to <= from) return EMPTY;
  return [from, Math.min(to, font.glyf.length)];
}

/**
 * The outline for glyph `gid`, in font units, or null.
 *
 * A composite glyph is assembled from components, which is how every accented letter in a TrueType
 * font is built; only the offset form of the component transform is honoured, since a scaled or
 * rotated component is rare outside display faces and honouring it wrongly is worse than drawing
 * the base letter correctly.
 */
export function trueTypeOutline(font, gid, depth = 0) {
  const range = locaRange(font, gid);
  if (!range || depth > MAX_DEPTH) return null;
  // A glyph that exists and is blank answers an EMPTY path, which a caller draws as nothing and
  // does not count as a miss.
  if (range === EMPTY) return new Path();
  const g = font.glyf.subarray(range[0], range[1]);
  if (g.length < 10) return new Path();
  const contours = i16(g, 0);
  const path = new Path();
  if (contours < 0) {
    // Composite: a chain of components, each a glyph index and an offset.
    let at = 10;
    for (let guard = 0; guard < 16; guard += 1) {
      if (at + 4 > g.length) break;
      const flags = u16(g, at);
      const index = u16(g, at + 2);
      at += 4;
      let dx = 0;
      let dy = 0;
      if (flags & 1) { // ARG_1_AND_2_ARE_WORDS
        dx = i16(g, at);
        dy = i16(g, at + 2);
        at += 4;
      } else {
        dx = (g[at] << 24) >> 24;
        dy = (g[at + 1] << 24) >> 24;
        at += 2;
      }
      // The transform is skipped over rather than applied; see this function's docstring.
      if (flags & 8) at += 2;
      else if (flags & 0x40) at += 4;
      else if (flags & 0x80) at += 8;
      if (!(flags & 2)) { dx = 0; dy = 0; } // ARGS_ARE_XY_VALUES is clear: they are point indices
      const sub = trueTypeOutline(font, index, depth + 1);
      if (sub) {
        for (let i = 0; i < sub.edges.length; i += 4) {
          path.edges.push(sub.edges[i] + dx, sub.edges[i + 1] + dy,
            sub.edges[i + 2] + dx, sub.edges[i + 3] + dy);
          path.minX = Math.min(path.minX, sub.edges[i] + dx, sub.edges[i + 2] + dx);
          path.maxX = Math.max(path.maxX, sub.edges[i] + dx, sub.edges[i + 2] + dx);
          path.minY = Math.min(path.minY, sub.edges[i + 1] + dy, sub.edges[i + 3] + dy);
          path.maxY = Math.max(path.maxY, sub.edges[i + 1] + dy, sub.edges[i + 3] + dy);
        }
      }
      if (!(flags & 0x20)) break; // MORE_COMPONENTS
    }
    return path;
  }

  if (contours === 0) return new Path();
  let at = 10;
  const ends = [];
  for (let i = 0; i < contours; i += 1) {
    if (at + 2 > g.length) return null;
    ends.push(u16(g, at));
    at += 2;
  }
  const points = ends[ends.length - 1] + 1;
  if (points <= 0 || points > 10000) return null;
  const insLen = u16(g, at);
  at += 2 + insLen;
  // Flags, run-length encoded by the REPEAT bit.
  const flags = new Uint8Array(points);
  for (let i = 0; i < points && at < g.length;) {
    const f = g[at];
    at += 1;
    flags[i] = f;
    i += 1;
    if (f & 8) {
      let rep = g[at];
      at += 1;
      while (rep > 0 && i < points) { flags[i] = f; i += 1; rep -= 1; }
    }
  }
  const xs = new Int32Array(points);
  let v = 0;
  for (let i = 0; i < points; i += 1) {
    const f = flags[i];
    if (f & 2) {
      const d = g[at];
      at += 1;
      v += (f & 16) ? d : -d;
    } else if (!(f & 16)) {
      v += i16(g, at);
      at += 2;
    }
    xs[i] = v;
  }
  const ys = new Int32Array(points);
  v = 0;
  for (let i = 0; i < points; i += 1) {
    const f = flags[i];
    if (f & 4) {
      const d = g[at];
      at += 1;
      v += (f & 32) ? d : -d;
    } else if (!(f & 32)) {
      v += i16(g, at);
      at += 2;
    }
    ys[i] = v;
  }

  let from = 0;
  for (const end of ends) {
    if (end < from) { from = end + 1; continue; }
    emitContour(path, xs, ys, flags, from, end);
    from = end + 1;
  }
  return path;
}

/**
 * One TrueType contour, with the implied on-curve points filled in.
 *
 * The rule is the format's: a point is on-curve if bit 0 of its flag is set, and between two
 * consecutive off-curve points there is an implied on-curve point at their midpoint. A contour
 * that STARTS off-curve begins at that implied midpoint, which is why the start is searched for
 * rather than assumed to be point zero.
 */
function emitContour(path, xs, ys, flags, from, end) {
  const n = end - from + 1;
  if (n < 2) return;
  const on = (i) => (flags[from + ((i % n) + n) % n] & 1) !== 0;
  const px = (i) => xs[from + ((i % n) + n) % n];
  const py = (i) => ys[from + ((i % n) + n) % n];

  let start = -1;
  for (let i = 0; i < n; i += 1) if (on(i)) { start = i; break; }
  let sx;
  let sy;
  if (start < 0) {
    // Every point is off-curve, which real fonts do for a perfect ellipse: the contour starts at
    // the midpoint of the last and first control points.
    start = 0;
    sx = (px(-1) + px(0)) / 2;
    sy = (py(-1) + py(0)) / 2;
  } else {
    sx = px(start);
    sy = py(start);
  }
  path.moveTo(sx, sy);
  let i = start;
  let steps = 0;
  while (steps < n) {
    i += 1;
    steps += 1;
    if (on(i)) {
      path.lineTo(px(i), py(i));
      continue;
    }
    // An off-curve point is a control point; its end point is the next on-curve point, or the
    // midpoint to the following off-curve one.
    const cx = px(i);
    const cy = py(i);
    let ex;
    let ey;
    if (on(i + 1)) {
      ex = px(i + 1);
      ey = py(i + 1);
      i += 1;
      steps += 1;
    } else {
      ex = (cx + px(i + 1)) / 2;
      ey = (cy + py(i + 1)) / 2;
    }
    path.quadTo(cx, cy, ex, ey);
  }
  path.close();
}

/* ── CFF ─────────────────────────────────────────────────────────────────────────────────────
 *
 * Compact Font Format: a header, then four INDEX structures — names, top dictionaries, strings and
 * global subroutines — with everything else reached by an offset out of the top dictionary. The
 * outlines are TYPE 2 charstrings, which share Type 1's model and almost none of its encoding: the
 * operators overlap by number but not by meaning, the operands can be fixed-point, the width is an
 * optional ODD leading argument rather than `hsbw`, and subroutine numbers are BIASED.
 *
 * It is the same format as a bare `/FontFile3 /Type1C` and as the `CFF ` table of an OpenType
 * face, so one reader serves both.
 */

/** An INDEX: a count, an offset size, count+1 offsets, then the data. Returns the slices. */
function readIndex(bytes, at) {
  if (at + 2 > bytes.length) return { items: [], end: at + 2 };
  const count = u16(bytes, at);
  if (count === 0) return { items: [], end: at + 2 };
  const offSize = bytes[at + 2];
  if (offSize < 1 || offSize > 4) return { items: [], end: at + 3 };
  const offAt = at + 3;
  const readOff = (i) => {
    let v = 0;
    for (let k = 0; k < offSize; k += 1) v = (v << 8) | bytes[offAt + i * offSize + k];
    return v >>> 0;
  };
  const dataAt = offAt + (count + 1) * offSize - 1;
  const items = [];
  for (let i = 0; i < count; i += 1) {
    const from = dataAt + readOff(i);
    const to = dataAt + readOff(i + 1);
    items.push(bytes.subarray(Math.min(from, bytes.length), Math.min(to, bytes.length)));
  }
  return { items, end: dataAt + readOff(count) };
}

/**
 * A CFF dictionary: operator to its operand list.
 *
 * Two-byte operators are keyed as `1200 + op2`, which is this module's own spelling of the
 * format's `12 x` escape and is why `1207` below is the FontMatrix.
 */
function readDict(bytes) {
  const dict = new Map();
  let operands = [];
  for (let i = 0; i < bytes.length;) {
    const b = bytes[i];
    if (b <= 21) {
      let op = b;
      i += 1;
      if (b === 12) { op = 1200 + bytes[i]; i += 1; }
      dict.set(op, operands);
      operands = [];
    } else if (b === 28) {
      operands.push(i16(bytes, i + 1));
      i += 3;
    } else if (b === 29) {
      operands.push((bytes[i + 1] << 24) | (bytes[i + 2] << 16)
        | (bytes[i + 3] << 8) | bytes[i + 4]);
      i += 5;
    } else if (b === 30) {
      // A real number, as packed nibbles. The terminator is nibble 0xf.
      let str = "";
      i += 1;
      let done = false;
      while (i < bytes.length && !done) {
        const byte = bytes[i];
        i += 1;
        for (const nib of [byte >> 4, byte & 15]) {
          if (nib <= 9) str += String(nib);
          else if (nib === 10) str += ".";
          else if (nib === 11) str += "E";
          else if (nib === 12) str += "E-";
          else if (nib === 14) str += "-";
          else if (nib === 15) { done = true; break; }
        }
      }
      operands.push(Number(str) || 0);
    } else if (b >= 32 && b <= 246) {
      operands.push(b - 139);
      i += 1;
    } else if (b >= 247 && b <= 250) {
      operands.push((b - 247) * 256 + bytes[i + 1] + 108);
      i += 2;
    } else if (b >= 251 && b <= 254) {
      operands.push(-((b - 251) * 256) - bytes[i + 1] - 108);
      i += 2;
    } else i += 1;
  }
  return dict;
}

/** The subroutine bias, which is the format's own table and not a choice. */
function bias(n) {
  if (n < 1240) return 107;
  if (n < 33900) return 1131;
  return 32768;
}

/**
 * Parse a CFF program into `{ charstrings, gsubrs, subrs, charsetNames, upem, cid }`.
 *
 * `charsetNames` maps a glyph NAME to its index, which is how a simple CFF font is addressed; a
 * CID-keyed one is addressed by CID through the same table, the charset holding CIDs rather than
 * name ids.
 */
export function readCff(bytes) {
  const font = {
    kind: "cff", charstrings: [], gsubrs: [], subrs: [], charsetNames: new Map(),
    cidToGid: null, upem: DEFAULT_UPEM, cid: false, fdSelect: null, fdSubrs: [], why: "",
  };
  if (bytes.length < 4) {
    font.why = "too short to be CFF";
    return font;
  }
  const hdrSize = bytes[2];
  const names = readIndex(bytes, hdrSize);
  const tops = readIndex(bytes, names.end);
  const strings = readIndex(bytes, tops.end);
  const gsubrs = readIndex(bytes, strings.end);
  font.gsubrs = gsubrs.items;
  if (tops.items.length === 0) {
    font.why = "no top dictionary";
    return font;
  }
  const top = readDict(tops.items[0]);

  const fm = top.get(1207);
  if (fm && fm.length >= 4 && fm[0] > 0) font.upem = Math.round(1 / fm[0]);
  font.cid = top.has(1230);

  const csAt = (top.get(17) || [])[0];
  if (!csAt || csAt >= bytes.length) {
    font.why = "no CharStrings offset";
    return font;
  }
  const cs = readIndex(bytes, csAt);
  font.charstrings = cs.items;
  if (font.charstrings.length === 0) {
    font.why = "the CharStrings INDEX is empty";
    return font;
  }

  // The private dictionary, whose Subrs offset is relative to the private dict itself.
  const priv = top.get(18);
  if (priv && priv.length >= 2) {
    const [size, off] = [priv[0], priv[1]];
    if (off > 0 && off + size <= bytes.length) {
      const pd = readDict(bytes.subarray(off, off + size));
      const sub = (pd.get(19) || [])[0];
      if (sub) font.subrs = readIndex(bytes, off + sub).items;
    }
  }

  /* The charset: glyph index to name id, or to CID for a CID-keyed font. Format 0 is a flat list
   * and formats 1 and 2 are ranges; glyph 0 is always `.notdef` and is not in the table. */
  const charsetAt = (top.get(15) || [])[0];
  if (charsetAt > 2 && charsetAt < bytes.length) {
    const sids = [0];
    const fmt = bytes[charsetAt];
    let at = charsetAt + 1;
    if (fmt === 0) {
      while (sids.length < font.charstrings.length && at + 1 < bytes.length) {
        sids.push(u16(bytes, at));
        at += 2;
      }
    } else if (fmt === 1 || fmt === 2) {
      while (sids.length < font.charstrings.length && at + 2 < bytes.length) {
        const first = u16(bytes, at);
        const left = fmt === 1 ? bytes[at + 2] : u16(bytes, at + 2);
        at += fmt === 1 ? 3 : 4;
        for (let k = 0; k <= left && sids.length < font.charstrings.length; k += 1) {
          sids.push(first + k);
        }
      }
    }
    if (font.cid) {
      font.cidToGid = new Map();
      for (let g = 0; g < sids.length; g += 1) font.cidToGid.set(sids[g], g);
    } else {
      for (let g = 0; g < sids.length; g += 1) {
        font.charsetNames.set(sidName(sids[g], strings.items), g);
      }
    }
  } else if (!font.cid) {
    /* No charset means ISOAdobe order, which is StandardEncoding's glyph order. A font relying on
     * it is addressed by the standard strings, so the names are the standard ones in sequence. */
    for (let g = 0; g < font.charstrings.length; g += 1) {
      font.charsetNames.set(sidName(g, strings.items), g);
    }
  }

  /* A CID-keyed font keeps its subroutines per font dictionary, selected per glyph, because it is
   * several fonts in one file. Without this the wrong Subrs are used and the outlines come out as
   * noise rather than as the wrong letters. */
  if (font.cid) {
    const fdaAt = (top.get(1236) || [])[0];
    if (fdaAt && fdaAt < bytes.length) {
      for (const fd of readIndex(bytes, fdaAt).items) {
        const d = readDict(fd);
        const p = d.get(18);
        let subrs = [];
        if (p && p.length >= 2 && p[1] > 0 && p[1] + p[0] <= bytes.length) {
          const pd = readDict(bytes.subarray(p[1], p[1] + p[0]));
          const sub = (pd.get(19) || [])[0];
          if (sub) subrs = readIndex(bytes, p[1] + sub).items;
        }
        font.fdSubrs.push(subrs);
      }
    }
    const fdsAt = (top.get(1237) || [])[0];
    if (fdsAt && fdsAt < bytes.length) {
      font.fdSelect = readFdSelect(bytes, fdsAt, font.charstrings.length);
    }
  }
  return font;
}

/** `FDSelect`, as glyph index to font-dict index. Formats 0 and 3 are the only two. */
function readFdSelect(bytes, at, numGlyphs) {
  const out = new Uint8Array(numGlyphs);
  const fmt = bytes[at];
  if (fmt === 0) {
    for (let g = 0; g < numGlyphs && at + 1 + g < bytes.length; g += 1) out[g] = bytes[at + 1 + g];
    return out;
  }
  if (fmt === 3) {
    const ranges = u16(bytes, at + 1);
    let p = at + 3;
    for (let i = 0; i < ranges; i += 1) {
      const first = u16(bytes, p);
      const fd = bytes[p + 2];
      const next = u16(bytes, p + 3);
      for (let g = first; g < next && g < numGlyphs; g += 1) out[g] = fd;
      p += 3;
    }
    return out;
  }
  return out;
}

/**
 * The 391 standard strings, by their id, for the ones a text font reaches.
 *
 * Only the ASCII repertoire is listed, which is the range `.notdef` through `z` in the
 * specification's own order: a CFF font that relies on the standard strings is relying on exactly
 * that order, so the table is the order and not a lookup anyone chose. Beyond it a name comes from
 * the file's own string INDEX, which `sidName` reads.
 */
const CFF_STANDARD = [
  ".notdef", "space", "exclam", "quotedbl", "numbersign", "dollar", "percent", "ampersand",
  "quoteright", "parenleft", "parenright", "asterisk", "plus", "comma", "hyphen", "period",
  "slash", "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
  "colon", "semicolon", "less", "equal", "greater", "question", "at", "A", "B", "C", "D", "E",
  "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X",
  "Y", "Z", "bracketleft", "backslash", "bracketright", "asciicircum", "underscore",
  "quoteleft", "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o", "p",
  "q", "r", "s", "t", "u", "v", "w", "x", "y", "z", "braceleft", "bar", "braceright",
  "asciitilde", "exclamdown", "cent", "sterling", "fraction", "yen", "florin", "section",
  "currency", "quotesingle", "quotedblleft", "guillemotleft", "guilsinglleft", "guilsinglright",
  "fi", "fl", "endash", "dagger", "daggerdbl", "periodcentered", "paragraph", "bullet",
  "quotesinglbase", "quotedblbase", "quotedblright", "guillemotright", "ellipsis",
  "perthousand", "questiondown", "grave", "acute", "circumflex", "tilde", "macron", "breve",
  "dotaccent", "dieresis", "ring", "cedilla", "hungarumlaut", "ogonek", "caron", "emdash",
];

/** The name a string id means: a standard string, or one out of the file's own INDEX. */
function sidName(sid, strings) {
  if (sid < CFF_STANDARD.length) return CFF_STANDARD[sid];
  const i = sid - 391;
  if (i >= 0 && i < strings.length) return latin1(strings[i], 0, strings[i].length);
  return `sid${sid}`;
}

/**
 * Run a Type 2 charstring into `path`, in font units.
 *
 * The differences from Type 1 that actually bite, each of which draws a plausible wrong shape
 * rather than nothing when it is got wrong:
 *
 *   - the WIDTH is an optional extra leading operand on the first stack-clearing operator, so an
 *     odd count there means the first operand is a width and not a coordinate
 *   - `hintmask` and `cntrmask` carry inline bytes after the operator, one bit per stem, and a
 *     reader that does not skip them interprets a bitmask as operators
 *   - subroutine numbers are biased by the subroutine count
 *   - `hlineto` and `vlineto` ALTERNATE axis for every operand, rather than taking one pair
 */
export function runType2(font, cs, path, st) {
  if (!cs || st.depth > MAX_DEPTH) return;
  const s = st.stack;
  for (let i = 0; i < cs.length;) {
    const v = cs[i];
    if (v >= 32 || v === 28) {
      if (v === 28) { s.push(i16(cs, i + 1)); i += 3; }
      else if (v <= 246) { s.push(v - 139); i += 1; }
      else if (v <= 250) { s.push((v - 247) * 256 + cs[i + 1] + 108); i += 2; }
      else if (v <= 254) { s.push(-((v - 251) * 256) - cs[i + 1] - 108); i += 2; }
      else {
        // 16.16 fixed point, which is the only place a Type 2 operand is fractional.
        const n = (cs[i + 1] << 24) | (cs[i + 2] << 16) | (cs[i + 3] << 8) | cs[i + 4];
        s.push(n / 65536);
        i += 5;
      }
      continue;
    }
    i += 1;
    switch (v) {
      case 1: case 3: case 18: case 23: // hstem, vstem, hstemhm, vstemhm
        if (!st.widthDone && s.length % 2 === 1) st.widthDone = true;
        st.stems += s.length >> 1;
        s.length = 0;
        st.widthDone = true;
        break;
      case 19: case 20: { // hintmask, cntrmask
        if (!st.widthDone && s.length % 2 === 1) st.widthDone = true;
        st.stems += s.length >> 1;
        s.length = 0;
        st.widthDone = true;
        // The mask itself: one bit per stem, rounded up to whole bytes.
        i += (st.stems + 7) >> 3;
        break;
      }
      case 21: // rmoveto
        if (!st.widthDone && s.length > 2) s.shift();
        st.widthDone = true;
        st.x += s[0] || 0;
        st.y += s[1] || 0;
        path.moveTo(st.x, st.y);
        s.length = 0;
        break;
      case 22: // hmoveto
        if (!st.widthDone && s.length > 1) s.shift();
        st.widthDone = true;
        st.x += s[0] || 0;
        path.moveTo(st.x, st.y);
        s.length = 0;
        break;
      case 4: // vmoveto
        if (!st.widthDone && s.length > 1) s.shift();
        st.widthDone = true;
        st.y += s[0] || 0;
        path.moveTo(st.x, st.y);
        s.length = 0;
        break;
      case 5: // rlineto
        for (let k = 0; k + 1 < s.length; k += 2) {
          st.x += s[k];
          st.y += s[k + 1];
          path.lineTo(st.x, st.y);
        }
        s.length = 0;
        break;
      case 6: case 7: { // hlineto, vlineto: the axis ALTERNATES per operand
        let horiz = v === 6;
        for (let k = 0; k < s.length; k += 1) {
          if (horiz) st.x += s[k];
          else st.y += s[k];
          path.lineTo(st.x, st.y);
          horiz = !horiz;
        }
        s.length = 0;
        break;
      }
      case 8: // rrcurveto
        for (let k = 0; k + 5 < s.length; k += 6) curve(path, st, s, k);
        s.length = 0;
        break;
      case 24: { // rcurveline: curves then one line
        let k = 0;
        for (; k + 5 < s.length - 2; k += 6) curve(path, st, s, k);
        st.x += s[k] || 0;
        st.y += s[k + 1] || 0;
        path.lineTo(st.x, st.y);
        s.length = 0;
        break;
      }
      case 25: { // rlinecurve: lines then one curve
        let k = 0;
        for (; k + 1 < s.length - 6; k += 2) {
          st.x += s[k];
          st.y += s[k + 1];
          path.lineTo(st.x, st.y);
        }
        curve(path, st, s, k);
        s.length = 0;
        break;
      }
      case 26: case 27: { // vvcurveto, hhcurveto
        let k = 0;
        let d = 0;
        if (s.length % 4 === 1) { d = s[0]; k = 1; }
        for (; k + 3 < s.length; k += 4) {
          let x1;
          let y1;
          if (v === 26) { x1 = st.x + d; y1 = st.y + s[k]; }
          else { x1 = st.x + s[k]; y1 = st.y + d; }
          const x2 = x1 + s[k + 1];
          const y2 = y1 + s[k + 2];
          if (v === 26) { st.x = x2; st.y = y2 + s[k + 3]; }
          else { st.x = x2 + s[k + 3]; st.y = y2; }
          path.curveTo(x1, y1, x2, y2, st.x, st.y);
          d = 0;
        }
        s.length = 0;
        break;
      }
      case 30: case 31: { // vhcurveto, hvcurveto: alternating, with an optional final operand
        let horiz = v === 31;
        let k = 0;
        while (k + 3 < s.length) {
          const last = k + 8 > s.length;
          let x1;
          let y1;
          if (horiz) { x1 = st.x + s[k]; y1 = st.y; } else { x1 = st.x; y1 = st.y + s[k]; }
          const x2 = x1 + s[k + 1];
          const y2 = y1 + s[k + 2];
          if (horiz) {
            st.y = y2 + s[k + 3];
            st.x = x2 + (last && k + 4 < s.length ? s[k + 4] : 0);
          } else {
            st.x = x2 + s[k + 3];
            st.y = y2 + (last && k + 4 < s.length ? s[k + 4] : 0);
          }
          path.curveTo(x1, y1, x2, y2, st.x, st.y);
          k += 4;
          horiz = !horiz;
        }
        s.length = 0;
        break;
      }
      case 10: { // callsubr
        const n = s.pop() + bias(st.subrs.length);
        st.depth += 1;
        runType2(font, st.subrs[n], path, st);
        st.depth -= 1;
        if (st.ended) return;
        break;
      }
      case 29: { // callgsubr
        const n = s.pop() + bias(font.gsubrs.length);
        st.depth += 1;
        runType2(font, font.gsubrs[n], path, st);
        st.depth -= 1;
        if (st.ended) return;
        break;
      }
      case 11: // return
        return;
      case 14: // endchar
        path.close();
        st.ended = true;
        return;
      case 12: {
        const op = cs[i];
        i += 1;
        if (op === 35) { // flex
          curve(path, st, s, 0);
          curve(path, st, s, 6);
        } else if (op === 34) { // hflex
          const y0 = st.y;
          const x1 = st.x + s[0];
          const y1 = st.y;
          const x2 = x1 + s[1];
          const y2 = y1 + s[2];
          const x3 = x2 + s[3];
          const y3 = y2;
          path.curveTo(x1, y1, x2, y2, x3, y3);
          const x4 = x3 + s[4];
          const y4 = y2;
          const x5 = x4 + s[5];
          const y5 = y0;
          st.x = x5 + s[6];
          st.y = y0;
          path.curveTo(x4, y4, x5, y5, st.x, st.y);
        } else if (op === 36) { // hflex1
          const y0 = st.y;
          const x1 = st.x + s[0];
          const y1 = st.y + s[1];
          const x2 = x1 + s[2];
          const y2 = y1 + s[3];
          const x3 = x2 + s[4];
          const y3 = y2;
          path.curveTo(x1, y1, x2, y2, x3, y3);
          const x4 = x3 + s[5];
          const y4 = y2;
          const x5 = x4 + s[6];
          const y5 = y4 + s[7];
          st.x = x5 + s[8];
          st.y = y0;
          path.curveTo(x4, y4, x5, y5, st.x, st.y);
        } else if (op === 37) { // flex1
          const sx = st.x;
          const sy = st.y;
          let dx = 0;
          let dy = 0;
          for (let k = 0; k < 10; k += 2) { dx += s[k]; dy += s[k + 1]; }
          const x1 = st.x + s[0];
          const y1 = st.y + s[1];
          const x2 = x1 + s[2];
          const y2 = y1 + s[3];
          const x3 = x2 + s[4];
          const y3 = y2 + s[5];
          path.curveTo(x1, y1, x2, y2, x3, y3);
          const x4 = x3 + s[6];
          const y4 = y3 + s[7];
          const x5 = x4 + s[8];
          const y5 = y4 + s[9];
          /* `flex1`'s last point returns to the axis that moved LESS, which is the whole point of
           * the operator: a flex is a curve that is almost a straight line, and the operand it
           * omits is the one the start and end share. Reading it the other way puts the second
           * curve's end a few units off and shows up as a kink in a stem. */
          if (Math.abs(dx) > Math.abs(dy)) {
            st.x = x5 + s[10];
            st.y = sy;
          } else {
            st.x = sx;
            st.y = y5 + s[10];
          }
          path.curveTo(x4, y4, x5, y5, st.x, st.y);
        }
        s.length = 0;
        break;
      }
      default:
        s.length = 0;
        break;
    }
  }
}

/** One `rrcurveto`-shaped curve out of six operands starting at `k`. */
function curve(path, st, s, k) {
  const x1 = st.x + (s[k] || 0);
  const y1 = st.y + (s[k + 1] || 0);
  const x2 = x1 + (s[k + 2] || 0);
  const y2 = y1 + (s[k + 3] || 0);
  st.x = x2 + (s[k + 4] || 0);
  st.y = y2 + (s[k + 5] || 0);
  path.curveTo(x1, y1, x2, y2, st.x, st.y);
}

/** The outline for CFF glyph index `gid`, in font units. Empty when the glyph is blank. */
export function cffOutline(font, gid) {
  const cs = font.charstrings[gid];
  if (!cs) return null;
  const path = new Path();
  // A CID-keyed font selects its subroutines per glyph; a simple one has the single Private set.
  const fd = font.fdSelect ? font.fdSelect[gid] : -1;
  const subrs = fd >= 0 && font.fdSubrs[fd] ? font.fdSubrs[fd] : font.subrs;
  runType2(font, cs, path, {
    x: 0, y: 0, stack: [], stems: 0, depth: 0, widthDone: false, ended: false, subrs,
  });
  path.close();
  return path;
}

/**
 * Parse a PDF font's embedded program, once, caching the result on the font object.
 *
 * Returns the parsed program, or null when the font embeds none or the program will not read.
 * `why` on the font says which, because "this document ships no outline for this face" and "its
 * outline did not parse" are two different things to tell a reader.
 *
 * Caching on the font object rather than in a table here is deliberate: this module holds no state
 * at all, so two pages of one document share a program only if the caller shares the font object,
 * which `runContent`'s `fontsById` already does.
 */
export function openProgram(font) {
  if (!font) return null;
  if (font.parsed !== undefined) return font.parsed;
  font.parsed = null;
  const prog = font.program;
  if (!prog || !prog.bytes || prog.bytes.length === 0) return null;
  if (prog.kind === "type1") {
    const t1 = readType1(prog.bytes);
    font.parsed = t1.charstrings.size > 0 ? t1 : null;
    if (!font.parsed) font.programWhy = t1.why || "no charstrings";
    return font.parsed;
  }
  if (prog.kind === "truetype" || prog.kind === "sfnt") {
    const tt = readTrueType(prog.bytes);
    /* An `OTTO` sfnt carries CFF outlines and no `glyf`, so it is not a TrueType face at all: the
     * wrapper is unwrapped and the CFF reader takes it from here. The `cmap` is kept, because an
     * OpenType face's code-to-glyph mapping is in the sfnt and not in the CFF. */
    if (tt.kind === "sfnt-cff" && tt.cffBytes) {
      const inner = readCff(tt.cffBytes);
      if (inner.charstrings.length) {
        inner.cmap = tt.cmap;
        inner.symbolCmap = tt.symbolCmap;
        inner.macCmap = tt.macCmap;
        inner.numGlyphs = inner.charstrings.length;
        font.parsed = inner;
        return inner;
      }
      font.programWhy = inner.why || "an OpenType wrapper whose CFF is empty";
      return null;
    }
    font.parsed = tt.glyf && tt.loca && tt.numGlyphs > 0 ? tt : null;
    if (!font.parsed) font.programWhy = tt.why || "no outlines";
    return font.parsed;
  }
  if (prog.kind === "cff") {
    const cff = readCff(prog.bytes);
    font.parsed = cff.charstrings.length ? cff : null;
    if (font.parsed) cff.numGlyphs = cff.charstrings.length;
    else font.programWhy = cff.why || "no charstrings";
    return font.parsed;
  }
  font.programWhy = `${prog.kind} is not a font program this module reads`;
  return null;
}

/**
 * The glyph index a code means in a TrueType face.
 *
 * Three routes, and which one applies is a property of the FONT and not of the code:
 *
 *   - a composite font's code is a CID, and `CIDToGIDMap` turns it into an index. This is first
 *     because a CID is not a character and must never reach a `cmap`.
 *   - a symbolic font's codes index its own `(3, 0)` subtable, which is conventionally keyed at
 *     `0xF000 + code`; the bare code is tried too, because writers disagree about the high byte.
 *   - a non-symbolic font's code names a CHARACTER, through `/Differences` or its base encoding,
 *     and `(3, 1)` maps that character to an index.
 *
 * The last resort is the code as an index, which is what a subset font with no usable `cmap`
 * leaves: wrong for some faces, and the alternative is drawing nothing at all.
 */
export function gidFor(font, program, code, unicode) {
  if (font && font.composite) {
    if (font.cidToGid && code * 2 + 1 < font.cidToGid.length) {
      return (font.cidToGid[code * 2] << 8) | font.cidToGid[code * 2 + 1];
    }
    return code;
  }
  if (font && font.symbolic) {
    const sym = program.symbolCmap;
    if (sym) {
      const hit = sym.get(0xf000 + code) ?? sym.get(code);
      if (hit) return hit;
    }
    if (program.macCmap) {
      const hit = program.macCmap.get(code);
      if (hit) return hit;
    }
  }
  if (unicode && program.cmap && program.cmap.size) {
    const hit = program.cmap.get(unicode);
    if (hit) return hit;
  }
  if (program.cmap && program.cmap.size) {
    const hit = program.cmap.get(0xf000 + code) ?? program.cmap.get(code);
    if (hit) return hit;
  }
  if (program.symbolCmap) {
    const hit = program.symbolCmap.get(0xf000 + code) ?? program.symbolCmap.get(code);
    if (hit) return hit;
  }
  if (program.macCmap) {
    const hit = program.macCmap.get(code);
    if (hit) return hit;
  }
  return code;
}

/** The character a code stands for, as a code point, read off the font's own tables. Used only to
 *  index a `cmap`; what a reader SEES is `charsOf`'s answer in `src/views/pdf.mjs`. */
function unicodeOf(font, code) {
  if (!font) return 0;
  if (font.toUnicode && font.toUnicode.has(code)) {
    const s = font.toUnicode.get(code);
    if (s && s.length) return s.codePointAt(0);
  }
  if (font.differences && font.differences.has(code)) {
    const s = font.differences.get(code);
    if (s && s.length) return s.codePointAt(0);
  }
  return code;
}

/**
 * The glyph NAME a code means, for a program addressed by name.
 *
 * The order is the specification's and each step is a different authority: the PDF's own
 * `/Differences` overrides everything because the document said so explicitly; then the program's
 * built-in encoding, which is what a subset font relies on and what every pdfTeX font carries;
 * then StandardEncoding as the last resort.
 */
export function glyphNameFor(font, program, code) {
  if (font && font.glyphNames && font.glyphNames.has(code)) return font.glyphNames.get(code);
  if (program && program.encoding && program.encoding.has(code)) return program.encoding.get(code);
  return STANDARD_ENCODING[code] || "";
}

/**
 * The outline for one code, in font units, or null.
 *
 * Font units and not pixels: the caller scales, because the same outline is wanted at several
 * sizes and scaling a flattened path is not the same as flattening a scaled one — the second is
 * what gives a curve the right number of segments for the size it is drawn at.
 */
export function outlineFor(font, program, code) {
  if (!program) return null;
  if (program.kind === "type1") {
    const name = glyphNameFor(font, program, code);
    if (!name) return null;
    return type1Outline(program, name);
  }
  if (program.kind === "truetype") {
    return trueTypeOutline(program, gidFor(font, program, code, unicodeOf(font, code)));
  }
  if (program.kind === "cff") {
    /* Three ways into a CFF, in the order the font's own structure decides.
     *
     * A CID-keyed font's charset maps CID to glyph index. A simple one is addressed BY NAME, like
     * Type 1 — which is why `glyphNameFor` is shared. An OpenType-wrapped CFF has a `cmap` from
     * the sfnt and is addressed through that, since its charset is usually `.notdef` plus
     * nothing useful. */
    if (program.cid) {
      const viaCid = program.cidToGid ? program.cidToGid.get(code) : code;
      return cffOutline(program, viaCid === undefined ? code : viaCid);
    }
    const name = glyphNameFor(font, program, code);
    if (name && program.charsetNames.has(name)) {
      return cffOutline(program, program.charsetNames.get(name));
    }
    if (program.cmap && program.cmap.size) {
      return cffOutline(program, gidFor(font, program, code, unicodeOf(font, code)));
    }
    // A simple CFF whose charset does not name the glyph: the code as an index is what is left.
    return cffOutline(program, code);
  }
  return null;
}

/**
 * Adobe's StandardEncoding, as the codes a Type 1 font falls back to.
 *
 * Only the positions a document actually reaches are listed: printable ASCII, whose names are the
 * ones `seac` indexes by, plus the accents an accented glyph is built from. A font that declares
 * its own encoding supplies every code it uses, so this is the fallback and not the common path.
 */
export const STANDARD_ENCODING = Object.freeze({
  32: "space", 33: "exclam", 34: "quotedbl", 35: "numbersign", 36: "dollar", 37: "percent",
  38: "ampersand", 39: "quoteright", 40: "parenleft", 41: "parenright", 42: "asterisk",
  43: "plus", 44: "comma", 45: "hyphen", 46: "period", 47: "slash", 48: "zero", 49: "one",
  50: "two", 51: "three", 52: "four", 53: "five", 54: "six", 55: "seven", 56: "eight",
  57: "nine", 58: "colon", 59: "semicolon", 60: "less", 61: "equal", 62: "greater",
  63: "question", 64: "at", 65: "A", 66: "B", 67: "C", 68: "D", 69: "E", 70: "F", 71: "G",
  72: "H", 73: "I", 74: "J", 75: "K", 76: "L", 77: "M", 78: "N", 79: "O", 80: "P", 81: "Q",
  82: "R", 83: "S", 84: "T", 85: "U", 86: "V", 87: "W", 88: "X", 89: "Y", 90: "Z",
  91: "bracketleft", 92: "backslash", 93: "bracketright", 94: "asciicircum", 95: "underscore",
  96: "quoteleft", 97: "a", 98: "b", 99: "c", 100: "d", 101: "e", 102: "f", 103: "g", 104: "h",
  105: "i", 106: "j", 107: "k", 108: "l", 109: "m", 110: "n", 111: "o", 112: "p", 113: "q",
  114: "r", 115: "s", 116: "t", 117: "u", 118: "v", 119: "w", 120: "x", 121: "y", 122: "z",
  123: "braceleft", 124: "bar", 125: "braceright", 126: "asciitilde",
  161: "exclamdown", 162: "cent", 163: "sterling", 164: "fraction", 165: "yen",
  166: "florin", 167: "section", 168: "currency", 169: "quotesingle", 170: "quotedblleft",
  171: "guillemotleft", 172: "guilsinglleft", 173: "guilsinglright", 174: "fi", 175: "fl",
  177: "endash", 178: "dagger", 179: "daggerdbl", 180: "periodcentered", 182: "paragraph",
  183: "bullet", 184: "quotesinglbase", 185: "quotedblbase", 186: "quotedblright",
  187: "guillemotright", 188: "ellipsis", 189: "perthousand", 191: "questiondown",
  193: "grave", 194: "acute", 195: "circumflex", 196: "tilde", 197: "macron", 198: "breve",
  199: "dotaccent", 200: "dieresis", 202: "ring", 203: "cedilla", 205: "hungarumlaut",
  206: "ogonek", 207: "caron", 208: "emdash", 225: "AE", 227: "ordfeminine", 232: "Lslash",
  233: "Oslash", 234: "OE", 235: "ordmasculine", 241: "ae", 245: "dotlessi", 248: "lslash",
  249: "oslash", 250: "oe", 251: "germandbls",
});

/**
 * The outline for one glyph of a Type 1 program, in font units, or null.
 *
 * `seac` is resolved here rather than inside the interpreter because it needs the font's other
 * charstrings and the standard encoding, which are this layer's to know.
 */
export function type1Outline(font, name, depth = 0) {
  const cs = font.charstrings.get(name);
  if (!cs || depth > 4) return null;
  const path = new Path();
  const st = runType1(font, cs, path, null);
  if (st.seac) {
    const base = STANDARD_ENCODING[st.seac.bchar];
    const accent = STANDARD_ENCODING[st.seac.achar];
    const out = new Path();
    const b = base ? type1Outline(font, base, depth + 1) : null;
    if (b) for (const e of b.edges) out.edges.push(e);
    const a = accent ? type1Outline(font, accent, depth + 1) : null;
    if (a) {
      /* The accent is placed by `adx` less the difference between the two side bearings, which is
       * the specification's own formula and is why `asb` is carried out of the interpreter. */
      const dx = st.sbx - st.seac.asb + st.seac.adx;
      const dy = st.seac.ady;
      for (let i = 0; i < a.edges.length; i += 4) {
        out.edges.push(a.edges[i] + dx, a.edges[i + 1] + dy,
          a.edges[i + 2] + dx, a.edges[i + 3] + dy);
      }
    }
    if (out.edges.length === 0) return new Path();
    return out;
  }
  /* The PATH and not `null`, even when it is empty: a Type 1 `space` is a real charstring whose
   * body is `hsbw endchar`, so an empty outline here means "this glyph is blank" and a `null`
   * would mean "this font has no such glyph". Returning null for both counted every space on the
   * page as a glyph that failed to draw. */
  return path;
}
