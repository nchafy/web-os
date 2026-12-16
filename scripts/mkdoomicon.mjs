// Derive the Doom launcher's icon from Freedoom's own title logo.
//
//   node --experimental-loader ./bench/m20-verbs/loader.mjs scripts/mkdoomicon.mjs
//                                       write src/icons/doom.png
//   ... scripts/mkdoomicon.mjs --check   re-derive and compare bytes; the drift gate
//
// `M_DOOM` is the wordmark Freedoom draws on its own title screen, and it is GPL. id Software's
// Doom logo is NOT, which is the same reason this port ships Freedoom's data rather than Doom's --
// an icon is as much a redistribution as a sprite is.
//
// Why this is not in `scripts/mkicons.py`. That script owns every other icon, owns the PNG encoder
// and owns the `--check` gate, so a row here looks like it belongs there. It does not: `mkicons.py`
// is stdlib-only Python and this needs a WAD directory, a patch's column-major posts and a
// 256-entry palette. Decoding those in Python would be a second definition of decoders that already
// exist in `src/bin/doom.mjs`, and `scripts/trimwad.mjs`'s own header records why that is refused
// -- a decoder copy fails silently into a plausible picture (386). So this reuses the engine's
// `readPatch` and `readPlaypal` and carries its own encoder, which is the smaller duplication of
// the two: an encoder has no second copy to disagree with.
//
// `M_DOOM` is 159x37, so it does not fill a 48x48 field and is letterboxed rather than stretched.
// Stretching a wordmark to square is the one thing that would make it unrecognisable.

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import zlib from "node:zlib";

import { parseWad, lumpByName, readPatch, readPlaypal } from "../src/bin/doom.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const SOURCE = path.join(REPO, "src", "share", "freedoom", "freedoom1.wad");
const DEST = path.join(REPO, "src", "icons", "doom.png");

/** The icon's field, which is every other icon's: `scripts/mkicons.py` draws on a 48-unit grid. */
const SIDE = 48;

/** The lump, and the palette row it is drawn through. Row 0 is the unlit one. */
const LUMP = "M_DOOM";
const PAL_ROW = 0;

/**
 * Box-filter a decoded patch down to fit the field, keeping its aspect.
 *
 * A box filter and not a nearest sample: at a 3.3x reduction nearest drops two of every three
 * columns, and a wordmark's strokes are one to three pixels wide -- so letters lose their stems and
 * the result is legible as a smear rather than as a word. Averaging the source pixels each output
 * pixel covers is what keeps them.
 *
 * Transparent source pixels are averaged as transparent rather than as black, so the logo's
 * surround stays empty instead of gaining a halo.
 */
function boxFit(patch, pal, side) {
  const scale = Math.min(side / patch.w, side / patch.h);
  const outW = Math.max(1, Math.round(patch.w * scale));
  const outH = Math.max(1, Math.round(patch.h * scale));
  const offX = Math.floor((side - outW) / 2);
  const offY = Math.floor((side - outH) / 2);
  const rgba = new Uint8Array(side * side * 4);

  for (let oy = 0; oy < outH; oy += 1) {
    const sy0 = Math.floor((oy * patch.h) / outH);
    const sy1 = Math.max(sy0 + 1, Math.floor(((oy + 1) * patch.h) / outH));
    for (let ox = 0; ox < outW; ox += 1) {
      const sx0 = Math.floor((ox * patch.w) / outW);
      const sx1 = Math.max(sx0 + 1, Math.floor(((ox + 1) * patch.w) / outW));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let sy = sy0; sy < sy1; sy += 1) {
        for (let sx = sx0; sx < sx1; sx += 1) {
          n += 1;
          // `opaque` is column-major, as the patch's own posts are.
          if (!patch.opaque[sx * patch.h + sy]) continue;
          const c = pal[patch.pixels[sx * patch.h + sy]];
          r += (c >>> 24) & 0xFF;
          g += (c >>> 16) & 0xFF;
          b += (c >>> 8) & 0xFF;
          a += 255;
        }
      }
      if (!n) continue;
      const at = ((offY + oy) * side + (offX + ox)) * 4;
      // Divide the colour by the OPAQUE count and the alpha by the whole box: a half-covered edge
      // pixel keeps the logo's colour at half strength rather than fading towards black.
      const cover = a / 255;
      if (cover > 0) {
        rgba[at] = Math.round(r / cover);
        rgba[at + 1] = Math.round(g / cover);
        rgba[at + 2] = Math.round(b / cover);
      }
      rgba[at + 3] = Math.round(a / n);
    }
  }
  return { rgba, outW, outH, offX, offY };
}

/**
 * 8-bit RGBA, one IDAT, filter 0 on every scanline.
 *
 * Filter 0 and `deflateSync` at a fixed level, for `mkicons.py`'s own reason: a filter heuristic
 * would buy a few hundred bytes and make the output depend on the heuristic, which `--check` then
 * has to reproduce exactly. Deterministic beats small.
 */
function pngBytes(rgba, side) {
  const raw = Buffer.alloc(side * (side * 4 + 1));
  for (let y = 0; y < side; y += 1) {
    raw[y * (side * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * side * 4, side * 4)
      .copy(raw, y * (side * 4 + 1) + 1);
  }
  const chunk = (type, data) => {
    const out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "ascii");
    data.copy(out, 8);
    out.writeUInt32BE(zlib.crc32
      ? zlib.crc32(Buffer.concat([Buffer.from(type, "ascii"), data]))
      : crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), data.length + 8);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(side, 0);
  ihdr.writeUInt32BE(side, 4);
  ihdr[8] = 8;        // bit depth
  ihdr[9] = 6;        // colour type: RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** CRC-32, for a node without `zlib.crc32`. The table is built rather than written out. */
let CRC_TABLE = null;
function crc32(buf) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Int32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c;
    }
  }
  let c = 0xFFFFFFFF;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/* ---- derive ---------------------------------------------------------------------------- */

const wad = parseWad(new Uint8Array(fs.readFileSync(SOURCE)));
const bytes = lumpByName(wad, LUMP);
if (!bytes) {
  console.error(`REFUSED: ${SOURCE} carries no ${LUMP}, so there is no logo to derive from`);
  process.exit(3);
}
const patch = readPatch(bytes);
const pal = readPlaypal(wad)[PAL_ROW];
const fit = boxFit(patch, pal, SIDE);
const png = pngBytes(fit.rgba, SIDE);

const check = process.argv.includes("--check");
if (check) {
  if (!fs.existsSync(DEST)) {
    console.error(`REFUSED: ${path.relative(REPO, DEST)} does not exist; run without --check`);
    process.exit(3);
  }
  const have = fs.readFileSync(DEST);
  if (!have.equals(png)) {
    console.error(`DRIFT: ${path.relative(REPO, DEST)} is ${have.length} B and the derived icon `
      + `is ${png.length} B; they are not the same bytes`);
    process.exit(1);
  }
  console.log(`ok    ${path.relative(REPO, DEST)} is byte-identical to the derived icon`);
  process.exit(0);
}

fs.mkdirSync(path.dirname(DEST), { recursive: true });
fs.writeFileSync(DEST, png);
console.log(`source  ${path.relative(REPO, SOURCE)}  ${LUMP} ${patch.w}x${patch.h}`);
console.log(`derived ${fit.outW}x${fit.outH} on a ${SIDE}x${SIDE} field, inset `
  + `${fit.offX},${fit.offY}`);
console.log(`wrote   ${path.relative(REPO, DEST)}  ${png.length} B`);
