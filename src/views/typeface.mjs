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
 * is honoured only as far as FLEX and HINT REPLACEMENT need, which is the only use real fonts make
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
  // CFF, TrueType and sfnt are not read yet. Saying so is what keeps a caller's fallback honest.
  font.programWhy = `${prog.kind} is not read yet`;
  return null;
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
 * The outline for one code, in FONT UNITS, or null.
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
    if (out.edges.length === 0) return null;
    return out;
  }
  return path.edges.length ? path : null;
}
