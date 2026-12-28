// doom -- Doom's renderer and its world, as a process.
//
// Not a Doom-like. The pieces are Doom's own, in Doom's own order: a BSP walk front to back
// (`R_RenderBSPNode`), textured wall columns clipped by a solid-range list
// (`R_ClipSolidWallSegment`),
// floors and ceilings accumulated as visplanes and filled in a second pass (`R_DrawPlanes`), a sky
// drawn by view angle rather than as a flat, billboarded sprites clipped against the drawsegs, and
// lighting that is not computed at all -- a `COLORMAP` row chosen by sector light and distance.
//
// It is one file because A program may import nothing else. `PROGRAM_IMPORTS` in
// `src/kernel/exec.mjs` is `["/src/abi.mjs"]`, so there is no engine module to split out. The
// sections below are the seams a second file would have fallen on:
//
//   §1 the WAD directory      §2 the palette and the light tables     §3 pictures, textures, flats
//   §4 the renderer           §5 sprites                              §6 moving through the world
//   §7 doors, lifts, switches §8 the program
//
// The pixels reach the screen through the syscall channel and nothing else. A frame is four
// `dataobj_set` calls and one `win_draw` -- `fbShape` in `src/abi.mjs` is the arithmetic and M33
// priced it. The process holds integers: an fd per strip, a window fd, and no canvas.
//
// The art is Freedoom's, not id's (`src/share/doom/PROVENANCE.txt`). The lump NAMES are Doom's, so
// the engine looks up `STARTAN3` and finds something; the picture is a different picture. A check
// that asserts a PIXEL is asserting Freedoom's artwork and not this renderer.

import {
  DOBJ_BITMAP, EINTR, EHOSTGONE, EPERM, ENOENT,
  O_WRONLY, O_CREAT, O_TRUNC,
  POLLIN, POLLHUP, POLLERR, POLLNVAL,
  WEV_KEY, WEV_CLOSE, WEV_RESIZE, WEV_POINTER,
  WKEY_LEFT, WKEY_RIGHT, WKEY_UP, WKEY_DOWN,
  WMOD_SHIFT, WMOD_CTRL, WMOD_ALT, WMOD_META, WMOD_RELEASE, WPTR_LEAVE, WINF_KEY_RELEASE,
  BITMAP_HEADER, encodeBitmap, encodeBlit, encodeTextRun,
  fbShape, keysymOf, keyBytesOf, pointerAt,
  IDLE_CEILING_MS,
} from "/src/abi.mjs";

const NAME = "doom";

/** How many bitmap payloads one frame is. Four, for `src/bin/fbtest.mjs`'s measured reason: each
 *  strip stays under `MAX_INLINE` so it is one `dataobj_set` with no append recopy, and four of
 *  them plus one `win_draw` is five syscalls. `fbShape` in `src/abi.mjs` is the arithmetic. */
export const STRIPS = 4;

/** The window, in CSS px. Larger than the surface on purpose, as `fbtest` has it: the page
 *  stretches the backing store to the frame, so a surface pixel is visibly not a device pixel and
 *  the picture reads as the era it is from. */
const WIN_W = 960;
const WIN_H = 600;

/** Frames per second to aim for, as the interval between them. 28 ms is `fbtest`'s measured floor:
 *  the smallest whole millisecond at or above 35 fps, and `clock_nanosleep` truncates to whole
 *  milliseconds, so 29 would be 34.48 with no step in between. It is also Doom's own tic. */
export const INTERVAL_MS_DEFAULT = 28;

/** `doomdef.h:122`: Doom's clock, 35 tics a second. Every speed and duration in this file is per
 *  tic or in tics. Declared HERE rather than beside the door speeds it was written with, because
 *  `POWER_TICS` is derived from it hundreds of lines earlier and a `const` read above its own
 *  declaration throws `Cannot access 'TICRATE' before initialization` at module load (301). */
export const TICRATE = 35;

/** How long the process may live, in ms. The frames are not the lifetime: this program holds its
 *  window up and keeps answering keys until the ceiling. */
/** The watchdog, as `src/abi.mjs` declares it for every windowed program. `-c` overrides it;
 *  see `IDLE_CEILING_MS` for why it bounds idle time and why a reader must never reach it. */
export const CEILING_MS = IDLE_CEILING_MS;

/** How long a key poll parks for. Only bounds how late the ceiling is noticed. */
const POLL_MS = 4;

/** Where the shipped IWAD is. `scripts/trimwad.mjs` derives it; episode 1 of Freedoom. */
export const WAD_PATH = "/usr/share/doom/doom1.wad";

/* ---- §1 the WAD directory -------------------------------------------------------------- */

const LUMP_ENTRY = 16;

/** Read the header and the full lump directory. Lump names repeat, so this keeps ORDER, which is
 *  what makes `S_START`/`F_START` markers and per-map lump runs addressable at all. */
export function parseWad(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== "IWAD" && magic !== "PWAD") throw new Error(`not a WAD: magic ${magic}`);
  const count = dv.getInt32(4, true);
  const dirAt = dv.getInt32(8, true);
  if (count < 0 || dirAt < 0 || dirAt + count * LUMP_ENTRY > bytes.length) {
    throw new Error(`WAD directory out of range: ${count} lumps at ${dirAt}`);
  }
  const lumps = [];
  const byName = new Map();
  for (let i = 0; i < count; i += 1) {
    const at = dirAt + i * LUMP_ENTRY;
    const pos = dv.getInt32(at, true);
    const size = dv.getInt32(at + 4, true);
    let name = "";
    for (let k = 0; k < 8; k += 1) {
      const c = bytes[at + 8 + k];
      if (c === 0) break;
      name += String.fromCharCode(c);
    }
    lumps.push({ name, pos, size, index: i });
    // FIRST occurrence wins, which is the IWAD's own rule for a name that repeats outside a
    // marker run -- a later PWAD would override, and nothing here loads one yet.
    if (!byName.has(name)) byName.set(name, i);
  }
  return { magic, count, dirAt, lumps, byName, bytes };
}

/** A lump's bytes, by index. A zero-size lump is a marker and legitimately empty. */
export function lumpBytes(wad, index) {
  const l = wad.lumps[index];
  if (!l) throw new Error(`no lump at index ${index}`);
  if (l.pos + l.size > wad.bytes.length) {
    throw new Error(`lump ${l.name} runs past the file: ${l.pos}+${l.size}`);
  }
  return wad.bytes.subarray(l.pos, l.pos + l.size);
}

export function lumpByName(wad, name) {
  const i = wad.byName.get(name);
  return i === undefined ? null : lumpBytes(wad, i);
}

/** The names between two markers, in directory order. `S_START`..`S_END` and `F_START`..`F_END`
 *  are how an IWAD says "these lumps are sprites" and "these are flats"; the names alone cannot
 *  say it, because a flat and a texture patch may share a name. */
export function namesBetween(wad, startMarker, endMarker) {
  const a = wad.byName.get(startMarker);
  const b = wad.byName.get(endMarker);
  if (a === undefined || b === undefined || b <= a) return [];
  const out = [];
  for (let i = a + 1; i < b; i += 1) {
    const l = wad.lumps[i];
    if (l.size > 0) out.push(l);
  }
  return out;
}

/* ---- PLAYPAL and COLORMAP -------------------------------------------------------------------- */

export const PAL_COLORS = 256;
export const LIGHT_LEVELS = 32;

/** The 14 palettes. 0 is the game's; 1-8 are the damage reds, 9-12 the pickup golds, 13 the
 *  radiation suit green. A frame picks ONE and every pixel is an index into it. */
export function readPlaypal(wad) {
  const b = lumpByName(wad, "PLAYPAL");
  if (!b) throw new Error("no PLAYPAL: this WAD cannot be drawn");
  const n = Math.floor(b.length / (PAL_COLORS * 3));
  const pals = [];
  for (let p = 0; p < n; p += 1) {
    // RGBA, premultiplied to opaque, so a palette entry can be written straight into a frame
    // buffer without a per-pixel branch. 0xRRGGBBAA is `src/abi.mjs`'s own order.
    const out = new Uint32Array(PAL_COLORS);
    for (let i = 0; i < PAL_COLORS; i += 1) {
      const at = p * PAL_COLORS * 3 + i * 3;
      out[i] = ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | 0xFF) >>> 0;
    }
    pals.push(out);
  }
  return pals;
}

/** The light tables. This is Doom's lighting, and there is no other: `COLORMAP` is 34 rows of 256
 *  bytes, each row a remap of every palette index to a darker one. Rows 0..31 are the light ramp,
 *  32 is the invulnerability inverse, 33 is all-black. The renderer picks a row from the sector's
 *  light level and the distance, and then every pixel is one array read. Nothing is multiplied,
 *  which is why it ran on a 486. */
export function readColormap(wad) {
  const b = lumpByName(wad, "COLORMAP");
  if (!b) throw new Error("no COLORMAP: this WAD cannot be lit");
  const rows = Math.floor(b.length / PAL_COLORS);
  // One flat array, not an array of arrays: the inner index is hot and a single buffer keeps the
  // row base as an integer add.
  return { rows, table: b.subarray(0, rows * PAL_COLORS) };
}

/* ---- the picture format ---------------------------------------------------------------------- */

/**
 * Decode a Doom `patch` into a column-major byte array plus a per-pixel opacity mask.
 *
 * The format is column-major and RUN-length encoded by design, because Doom draws walls one
 * vertical column at a time and a sprite needs transparent gaps. Each column is a list of posts:
 *   uint8 topdelta   -- the row this run starts at; 0xFF ends the column
 *   uint8 length
 *   uint8 pad        -- the byte everyone forgets; dropping it shifts every pixel by one
 *   uint8 pixels[length]
 *   uint8 pad
 *
 * Column-major is kept, not transposed, for the same reason the format chose it: the wall drawer
 * walks one column down the screen, so the source bytes it reads are contiguous.
 */
export function readPatch(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const w = dv.getInt16(0, true);
  const h = dv.getInt16(2, true);
  const leftOffset = dv.getInt16(4, true);
  const topOffset = dv.getInt16(6, true);
  if (w <= 0 || h <= 0 || w > 4096 || h > 4096) {
    throw new Error(`patch has impossible extent ${w}x${h}`);
  }
  const pixels = new Uint8Array(w * h);
  const opaque = new Uint8Array(w * h);
  for (let x = 0; x < w; x += 1) {
    let at = dv.getInt32(8 + x * 4, true);
    // A tall patch (height > 254) needs the DeePsea convention, where topdelta is RELATIVE to the
    // previous post once it would otherwise go backwards. Freedoom's sky is 200 tall so this does
    // not fire here, but a WAD that needs it renders as garbage without it rather than failing.
    let lastTop = -1;
    for (let guard = 0; guard < 4096; guard += 1) {
      if (at < 0 || at >= bytes.length) break;
      const topdelta = bytes[at];
      if (topdelta === 0xFF) break;
      const len = bytes[at + 1];
      let top = topdelta;
      if (topdelta <= lastTop) top = lastTop + topdelta;
      lastTop = top;
      const src = at + 3;
      for (let i = 0; i < len; i += 1) {
        const y = top + i;
        if (y >= 0 && y < h && src + i < bytes.length) {
          pixels[x * h + y] = bytes[src + i];
          opaque[x * h + y] = 1;
        }
      }
      at = src + len + 1;
    }
  }
  return { w, h, leftOffset, topOffset, pixels, opaque };
}

/* ---- composite wall textures ----------------------------------------------------------------- */

/** `PNAMES` is the patch name table every `TEXTURE1` entry indexes by number. */
export function readPnames(wad) {
  const b = lumpByName(wad, "PNAMES");
  if (!b) throw new Error("no PNAMES: wall textures cannot be composited");
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const n = dv.getInt32(0, true);
  const names = [];
  for (let i = 0; i < n; i += 1) {
    let s = "";
    for (let k = 0; k < 8; k += 1) {
      const c = b[4 + i * 8 + k];
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    names.push(s.toUpperCase());
  }
  return names;
}

/**
 * The texture directory from `TEXTURE1` and `TEXTURE2`.
 *
 * A wall texture is not a picture in the WAD. It is a RECIPE: a width, a height, and a list of
 * patches with offsets to paste into it. `STARTAN3` is composed, not stored. The composition is
 * deferred -- `textureOf` builds one on first use and caches it -- because an IWAD declares
 * hundreds and a map uses tens.
 */
export function readTextureDirectory(wad) {
  const pnames = readPnames(wad);
  const defs = new Map();
  for (const lumpName of ["TEXTURE1", "TEXTURE2"]) {
    const b = lumpByName(wad, lumpName);
    if (!b) continue;
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const n = dv.getInt32(0, true);
    for (let i = 0; i < n; i += 1) {
      const at = dv.getInt32(4 + i * 4, true);
      if (at < 0 || at + 22 > b.length) continue;
      let name = "";
      for (let k = 0; k < 8; k += 1) {
        const c = b[at + k];
        if (c === 0) break;
        name += String.fromCharCode(c);
      }
      name = name.toUpperCase();
      const w = dv.getInt16(at + 12, true);
      const h = dv.getInt16(at + 14, true);
      const patchCount = dv.getInt16(at + 20, true);
      const patches = [];
      for (let p = 0; p < patchCount; p += 1) {
        const pat = at + 22 + p * 10;
        if (pat + 10 > b.length) break;
        patches.push({
          originX: dv.getInt16(pat, true),
          originY: dv.getInt16(pat + 2, true),
          patch: dv.getInt16(pat + 4, true),
        });
      }
      if (!defs.has(name)) defs.set(name, { name, w, h, patches });
    }
  }
  return { defs, pnames };
}

/* ---- flats ----------------------------------------------------------------------------------- */

export const FLAT_SIDE = 64;

/** Floors and ceilings are 64x64 raw palette bytes, ROW-major -- the opposite of a patch, because
 *  the plane drawer walks horizontally along a scanline while the wall drawer walks down a column.
 *  The two formats differ because the two loops differ. */
export function readFlat(bytes) {
  const out = new Uint8Array(FLAT_SIDE * FLAT_SIDE);
  out.set(bytes.subarray(0, Math.min(bytes.length, out.length)));
  return out;
}

/* ---- the level ------------------------------------------------------------------------------- */

const MAP_LUMPS = Object.freeze(new Set([
  "THINGS", "LINEDEFS", "SIDEDEFS", "VERTEXES", "SEGS", "SSECTORS", "NODES", "SECTORS",
  "REJECT", "REJECTS", "BLOCKMAP", "BEHAVIOR", "SCRIPTS",
]));

/** The lumps belonging to one map, by the marker's own name. A map is a marker lump of size zero
 *  followed by its data lumps, so the run ends at the first lump that is not a map member --
 *  NOT at the first empty one, because `SEGS` can legitimately be empty. */
function mapLumpsOf(wad, mapName) {
  const start = wad.byName.get(mapName);
  if (start === undefined) throw new Error(`no map named ${mapName}`);
  const found = new Map();
  for (let i = start + 1; i < wad.lumps.length; i += 1) {
    const l = wad.lumps[i];
    if (!MAP_LUMPS.has(l.name)) break;
    if (!found.has(l.name)) found.set(l.name, i);
  }
  return found;
}

const rec = (bytes, width) => Math.floor(bytes.length / width);

/** How many bytes a REJECT table needs: one bit per ordered pair of sectors. */
export function rejectBytesNeeded(nSec) {
  return Math.ceil((nSec * nSec) / 8);
}

/**
 * The REJECT lump a level may use, or `null` (444).
 *
 * **The length test lives here and nowhere else.** A table for `n` sectors needs
 * `ceil(n*n/8)` bytes and some WADs ship an empty or stub REJECT deliberately. Reading a short one
 * anyway indexes past the end, where the byte is `undefined` and `undefined >> k & 1` is 0 — so the
 * table would be honoured for the pairs its bytes cover and silently permissive for every pair
 * after them. That is a half-honoured table which raises nothing, reports nothing, and makes a
 * monster's sight depend on where its sector falls in an array order no reader can see.
 * `null` permits every pair, which is the conservative direction and the one a port can explain.
 */
export function rejectTableFor(bytes, nSec) {
  if (!bytes) return null;
  return bytes.length >= rejectBytesNeeded(nSec) ? bytes : null;
}

export function readLevel(wad, mapName) {
  const lumps = mapLumpsOf(wad, mapName);
  const need = (n) => {
    const i = lumps.get(n);
    if (i === undefined) throw new Error(`${mapName} has no ${n} lump`);
    return lumpBytes(wad, i);
  };
  const viewOf = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);

  const vb = need("VERTEXES");
  const vdv = viewOf(vb);
  const nVert = rec(vb, 4);
  const vertX = new Int32Array(nVert);
  const vertY = new Int32Array(nVert);
  for (let i = 0; i < nVert; i += 1) {
    vertX[i] = vdv.getInt16(i * 4, true);
    vertY[i] = vdv.getInt16(i * 4 + 2, true);
  }

  const sb = need("SECTORS");
  const sdv = viewOf(sb);
  const nSec = rec(sb, 26);
  const sectors = [];
  for (let i = 0; i < nSec; i += 1) {
    const at = i * 26;
    const nameAt = (o) => {
      let s = "";
      for (let k = 0; k < 8; k += 1) {
        const c = sb[at + o + k];
        if (c === 0) break;
        s += String.fromCharCode(c);
      }
      return s.toUpperCase();
    };
    sectors.push({
      floor: sdv.getInt16(at, true),
      ceil: sdv.getInt16(at + 2, true),
      floorPic: nameAt(4),
      ceilPic: nameAt(12),
      light: sdv.getInt16(at + 20, true),
      special: sdv.getInt16(at + 22, true),
      tag: sdv.getInt16(at + 24, true),
    });
  }

  const sdb = need("SIDEDEFS");
  const sddv = viewOf(sdb);
  const nSide = rec(sdb, 30);
  const sides = [];
  for (let i = 0; i < nSide; i += 1) {
    const at = i * 30;
    const nameAt = (o) => {
      let s = "";
      for (let k = 0; k < 8; k += 1) {
        const c = sdb[at + o + k];
        if (c === 0) break;
        s += String.fromCharCode(c);
      }
      return s.toUpperCase();
    };
    sides.push({
      xOff: sddv.getInt16(at, true),
      yOff: sddv.getInt16(at + 2, true),
      upper: nameAt(4),
      lower: nameAt(12),
      middle: nameAt(20),
      sector: sddv.getInt16(at + 28, true),
    });
  }

  const lb = need("LINEDEFS");
  const ldv = viewOf(lb);
  const nLine = rec(lb, 14);
  const lines = [];
  for (let i = 0; i < nLine; i += 1) {
    const at = i * 14;
    const right = ldv.getInt16(at + 10, true);
    const left = ldv.getInt16(at + 12, true);
    lines.push({
      v1: ldv.getUint16(at, true),
      v2: ldv.getUint16(at + 2, true),
      flags: ldv.getUint16(at + 4, true),
      special: ldv.getInt16(at + 6, true),
      tag: ldv.getInt16(at + 8, true),
      // 0xFFFF means "no sidedef". Read as UNSIGNED then compared, because -1 as int16 and 65535
      // as uint16 are the same bytes and only one of them indexes an array correctly.
      right: right === -1 ? -1 : (right & 0xFFFF) === 0xFFFF ? -1 : right,
      left: left === -1 ? -1 : (left & 0xFFFF) === 0xFFFF ? -1 : left,
    });
  }

  const gb = need("SEGS");
  const gdv = viewOf(gb);
  const nSeg = rec(gb, 12);
  const segs = [];
  for (let i = 0; i < nSeg; i += 1) {
    const at = i * 12;
    segs.push({
      v1: gdv.getUint16(at, true),
      v2: gdv.getUint16(at + 2, true),
      // BAM: 0..65535 over a full turn. Kept as the WAD's integer; the renderer converts once.
      angle: gdv.getUint16(at + 4, true),
      line: gdv.getUint16(at + 6, true),
      // 0 = the line's right side, 1 = its left. This is what makes a seg know which sidedef and
      // therefore which sector it faces.
      side: gdv.getUint16(at + 8, true),
      offset: gdv.getInt16(at + 10, true),
    });
  }

  const ssb = need("SSECTORS");
  const ssdv = viewOf(ssb);
  const nSub = rec(ssb, 4);
  const subs = [];
  for (let i = 0; i < nSub; i += 1) {
    subs.push({ count: ssdv.getUint16(i * 4, true), first: ssdv.getUint16(i * 4 + 2, true) });
  }

  const nb = need("NODES");
  const ndv = viewOf(nb);
  const nNode = rec(nb, 28);
  const nodes = [];
  for (let i = 0; i < nNode; i += 1) {
    const at = i * 28;
    nodes.push({
      x: ndv.getInt16(at, true),
      y: ndv.getInt16(at + 2, true),
      dx: ndv.getInt16(at + 4, true),
      dy: ndv.getInt16(at + 6, true),
      // bbox order in the file is top, bottom, left, right -- NOT min/max.
      bbox: [
        { top: ndv.getInt16(at + 8, true), bottom: ndv.getInt16(at + 10, true),
          left: ndv.getInt16(at + 12, true), right: ndv.getInt16(at + 14, true) },
        { top: ndv.getInt16(at + 16, true), bottom: ndv.getInt16(at + 18, true),
          left: ndv.getInt16(at + 20, true), right: ndv.getInt16(at + 22, true) },
      ],
      child: [ndv.getUint16(at + 24, true), ndv.getUint16(at + 26, true)],
    });
  }

  const tb = need("THINGS");
  const tdv = viewOf(tb);
  const nThing = rec(tb, 10);
  const things = [];
  for (let i = 0; i < nThing; i += 1) {
    const at = i * 10;
    things.push({
      x: tdv.getInt16(at, true),
      y: tdv.getInt16(at + 2, true),
      angle: tdv.getInt16(at + 4, true),
      type: tdv.getUint16(at + 6, true),
      flags: tdv.getUint16(at + 8, true),
    });
  }

  // Which sector each subsector is in, derived once from its first seg's sidedef. The WAD does
  // not store it: a subsector knows its segs, a seg knows its line and side, a sidedef knows its
  // sector. Three hops, so it is resolved here rather than per frame.
  const subSector = new Int32Array(nSub).fill(-1);
  for (let i = 0; i < nSub; i += 1) {
    const s = segs[subs[i].first];
    if (!s) continue;
    const ln = lines[s.line];
    if (!ln) continue;
    const sd = s.side === 0 ? ln.right : ln.left;
    if (sd >= 0 && sides[sd]) subSector[i] = sides[sd].sector;
  }

  const bmb = lumps.has("BLOCKMAP") ? need("BLOCKMAP") : null;
  const blockmap = bmb && bmb.length >= 8 ? (() => {
    const bdv = viewOf(bmb);
    return {
      originX: bdv.getInt16(0, true),
      originY: bdv.getInt16(2, true),
      cols: bdv.getUint16(4, true),
      rows: bdv.getUint16(6, true),
      bytes: bmb,
    };
  })() : null;

  /* REJECT: which pairs of sectors cannot possibly see each other, as one bit per ordered pair.
   *
   * `P_CheckSight` consults it BEFORE any geometry and answers no on a set bit, so it is not only
   * an optimisation -- a map's REJECT is part of what the map means, and a builder may set a bit
   * that the geometry alone would not justify. Freedoom's E1M1 rejects 23,490 of its 33,124 pairs,
   * so an engine that skips it runs a different map (444).
   *
   * **A short lump is ignored whole rather than read partially.** A table for `n` sectors needs
   * `ceil(n*n/8)` bytes, and some WADs ship an empty REJECT deliberately; reading past the end
   * yields `undefined`, whose bitwise AND is 0, which would answer "may see" for the tail and
   * reject-as-written for the head -- a half-honoured table nothing reports. `null` means no table
   * and every pair is permitted, which is the conservative direction.
   */
  const rjb = lumps.has("REJECT") ? need("REJECT") : null;
  const rejectNeeds = rejectBytesNeeded(nSec);
  const reject = rejectTableFor(rjb, nSec);

  const spawnThing = things.find((t) => t.type === 1) || null;

  return {
    name: mapName,
    vertX, vertY, sectors, sides, lines, segs, subs, nodes, things, subSector, blockmap,
    reject,
    rejectBytes: rjb ? rjb.length : 0,
    rejectNeeds,
    // The BSP root is the LAST node, always. Doom's builder emits children before parents.
    root: nNode - 1,
    spawn: spawnThing,
    counts: {
      vertexes: nVert, sectors: nSec, sides: nSide, lines: nLine,
      segs: nSeg, subs: nSub, nodes: nNode, things: nThing,
    },
  };
}

/* ---- which side of a node's partition a point is on ------------------------------------------ */

/**
 * Doom's `R_PointOnSide`. Returns 0 for the front (right) child and 1 for the back (left).
 *
 * Transcribed from the released source rather than re-derived, because the sign convention is not
 * recoverable by reasoning -- `left = node.dy * dx`, `right = dy * node.dx`, and the FRONT side is
 * `right < left`. Writing the cross product the natural way and guessing the comparison gets it
 * backwards, which is what happened here: with the test inverted, 213 of 403 subsector descents
 * still arrived correctly, because Doom levels are mostly axis-aligned and those partitions take
 * the two branches above. Only the DIAGONAL partitions were wrong, and the failures came in
 * symmetric sibling pairs. A level rendered that way is inside out in places and fine elsewhere.
 */
export function pointOnSide(node, x, y) {
  if (node.dx === 0) return x <= node.x ? (node.dy > 0 ? 1 : 0) : (node.dy > 0 ? 0 : 1);
  if (node.dy === 0) return y <= node.y ? (node.dx < 0 ? 1 : 0) : (node.dx < 0 ? 0 : 1);
  const left = node.dy * (x - node.x);
  const right = (y - node.y) * node.dx;
  return right < left ? 0 : 1;
}

export const SUBSECTOR_BIT = 0x8000;

/** The subsector containing a point, by descending the tree. This is how Doom knows what sector
 *  the player is standing in -- no search, one descent, about 16 steps on E1M1. */
export function subsectorAt(level, x, y) {
  let n = level.root;
  if (n < 0) return -1;
  for (let guard = 0; guard < 256; guard += 1) {
    if (n & SUBSECTOR_BIT) return n & ~SUBSECTOR_BIT;
    const node = level.nodes[n];
    if (!node) return -1;
    n = node.child[pointOnSide(node, x, y)];
  }
  return -1;
}

export function sectorAt(level, x, y) {
  const ss = subsectorAt(level, x, y);
  return ss < 0 ? -1 : level.subSector[ss];
}

/* ---- §4 the renderer ------------------------------------------------------------------------- */

export const W = 320;
export const H = 200;
const HALF_W = W / 2;
const HALF_H = H / 2;
/**
 * The rows a reader can SEE, and the row the horizon sits on.
 *
 * The frame is `H` rows and the status bar is painted over the bottom `H - VIEW_H` of them rather
 * than the view being shrunk to `VIEW_H` -- a cost §13 takes deliberately and states, because
 * moving `H` would move every clause that measures the picture.
 *
 * **What that cost does NOT include is the horizon**, and leaving it at `H / 2` was a separate
 * defect wearing the decision's clothes. `R_ExecuteSetViewSize` sets `centery = viewheight / 2`,
 * which is 84 over a 168-row view; at 100 the eye line sits 16 rows below the middle of what the
 * reader is shown, so the frame is biased a sixth of its height upward -- more ceiling than floor,
 * the floor at the player's feet never drawn, and a view that reads as tilted up (466).
 *
 * `HALF_H` stays for what is about the FRAME rather than the world: §17's menu centres its text on
 * the screen, and the screen is 200 rows whatever the horizon does.
 */
export const VIEW_H = 168;
const CENTER_Y = VIEW_H / 2;
/** 90 degrees horizontal at 320 wide: Doom's own `centerx`, and it is used VERTICALLY too.
 *  `R_InitTextureMapping` derives focallength from centerxfrac, and `yslope` from centerx again,
 *  so one number serves both axes and the 4:3 stretch of a 320x200 mode supplied the rest. */
const FOCAL = HALF_W;
const EYE_HEIGHT = 41;
const NEAR = 1;

/** Line flags that matter to the renderer. */
const ML_TWOSIDED = 0x0004;
const ML_DONTPEGTOP = 0x0008;
const ML_DONTPEGBOTTOM = 0x0010;

/** A composited wall texture, built on first use. */
function makeTextureCache(wad, texdir) {
  const cache = new Map();
  const patchCache = new Map();
  const patchByName = (nm) => {
    let p = patchCache.get(nm);
    if (p === undefined) {
      const b = lumpByName(wad, nm);
      p = b ? readPatch(b) : null;
      patchCache.set(nm, p);
    }
    return p;
  };
  return (name) => {
    let t = cache.get(name);
    if (t !== undefined) return t;
    const def = texdir.defs.get(name);
    if (!def) { cache.set(name, null); return null; }
    // Column-major, like a patch, because the wall drawer walks a column. Index 0 is a legitimate
    // palette colour, so a separate mask says what was painted; an unpainted wall column shows
    // through as the sky, which is what Doom does with a missing patch.
    const px = new Uint8Array(def.w * def.h);
    const op = new Uint8Array(def.w * def.h);
    for (const p of def.patches) {
      const nm = texdir.pnames[p.patch];
      const src = nm ? patchByName(nm) : null;
      if (!src) continue;
      for (let sx = 0; sx < src.w; sx += 1) {
        const dx = p.originX + sx;
        if (dx < 0 || dx >= def.w) continue;
        for (let sy = 0; sy < src.h; sy += 1) {
          const dy = p.originY + sy;
          if (dy < 0 || dy >= def.h) continue;
          if (!src.opaque[sx * src.h + sy]) continue;
          px[dx * def.h + dy] = src.pixels[sx * src.h + sy];
          op[dx * def.h + dy] = 1;
        }
      }
    }
    t = { name, w: def.w, h: def.h, pixels: px, opaque: op };
    cache.set(name, t);
    return t;
  };
}

function makeFlatCache(wad) {
  const byName = new Map();
  for (const l of namesBetween(wad, "F_START", "F_END")) {
    if (!byName.has(l.name)) byName.set(l.name, l.index);
  }
  const cache = new Map();
  return (name) => {
    let f = cache.get(name);
    if (f !== undefined) return f;
    const i = byName.get(name);
    f = i === undefined ? null : readFlat(lumpBytes(wad, i));
    cache.set(name, f);
    return f;
  };
}

/** Everything a renderer needs that does not change per frame. Built once per level. */
export function makeRenderer(wad, level) {
  const texdir = readTextureDirectory(wad);
  return {
    wad, level, texdir,
    pals: readPlaypal(wad),
    cmap: readColormap(wad),
    textureOf: makeTextureCache(wad, texdir),
    flatOf: makeFlatCache(wad),
    // The 8-bit palette-indexed frame, exactly as Doom's. Colour conversion happens ONCE at the
    // end rather than per pixel, which is what makes a colormap lookup the whole cost of lighting.
    frame: new Uint8Array(W * H),
    // Per-column occlusion. `ceilClip[x]` is the lowest row already covered from the top,
    // `floorClip[x]` the highest covered from the bottom.
    ceilClip: new Int16Array(W),
    floorClip: new Int16Array(W),
    // The solid-wall ranges, Doom's `cliprange_t` list: x spans the view is finished with.
    solid: [],
    planes: [],
    drawsegs: [],
    vissprites: [],
    seenSector: new Set(),
    spriteDefs: readSpriteDefs(wad),
    patchOf: makePatchCache(wad),
    // The status bar looks its art up BY NAME, which no other pass does: `ST*` is neither a
    // sprite nor a texture patch, so there is no table to index it by.
    wad,
    // `P_SetThingPosition` at load: a thing belongs to the sector it stands in, so the BSP walk can
    // add a sector's things when it reaches one. Descending per thing per FRAME would be 2,920
    // descents a frame on E1M1.
    thingsBySector: placeThings(level),
    /**
     * Which pixels this frame were written, as a mask beside the frame.
     *
     * NOT a sentinel value in the frame itself, which is what this was first: palette index 0 is a
     * legitimate Doom colour, so counting zeros measures darkness (14,404 against a true 5,239),
     * and index 255 is no better because `COLORMAP` maps legitimately ONTO it -- ten pixels on E4M3
     * were correctly drawn plane, read back as holes, and sent a search through the plane code for
     * a defect that was in the reading. A palette-indexed frame has no spare value, so the only
     * honest answer is a second array.
     */
    coverage: new Uint8Array(W * H),
    stats: null,
  };
}

/** The patch behind a sprite lump, decoded once. */
function makePatchCache(wad) {
  const cache = new Map();
  return (lumpIndex) => {
    if (cache.has(lumpIndex)) return cache.get(lumpIndex);
    let p = null;
    try { p = readPatch(lumpBytes(wad, lumpIndex)); } catch { p = null; }
    cache.set(lumpIndex, p);
    return p;
  };
}

/** Things grouped by the sector they stand in, markers dropped. One BSP descent each, at load. */
function placeThings(level) {
  const by = new Map();
  for (const th of level.things) {
    if (THING_MARKERS.has(th.type)) continue;
    const s = sectorAt(level, th.x, th.y);
    if (s < 0) continue;
    let list = by.get(s);
    if (!list) { list = []; by.set(s, list); }
    list.push(th);
  }
  return by;
}

/**
 * `COLORMAP` row for a wall column. This IS Doom's lighting, transcribed from `R_InitLightTables`
 * and `R_ScaleFromGlobalAngle` rather than invented:
 *
 *   startmap = ((LIGHTLEVELS-1-i) * 2) * NUMCOLORMAPS / LIGHTLEVELS   with i = light >> 4
 *   level    = startmap - (rw_scale >> LIGHTSCALESHIFT) / DISTMAP
 *
 * `LIGHTLEVELS` 16, `NUMCOLORMAPS` 32, `DISTMAP` 2, `LIGHTSCALESHIFT` 12, and `rw_scale` is
 * `FOCAL/z` in 16.16 fixed point -- so the scale index is `(FOCAL/z)*16`, capped at
 * `MAXLIGHTSCALE-1` = 47.
 *
 * The first version of this was guessed from the shape rather than derived, and it was far too
 * dark: a light-192 wall at 160 units came out at row 12 where Doom puts it at row 4, which drew
 * the lit half of a room as a black rectangle with hard edges. It looked like a missing texture.
 *
 * `bump` is Doom's fake contrast, and it is a whole light LEVEL and not a row: `R_StoreWallRange`
 * does `lightnum--` for a seg whose two vertices share a `y` and `lightnum++` for one that shares
 * an `x`, before indexing `scalelight` (`r_segs.c:566-578`). The clamp is on the level for the same
 * reason -- a sector at light 0 cannot be darkened and one at 255 cannot be raised. Added here
 * rather than to `light` so the caller cannot pass a level this function would then re-derive.
 */
function wallLightRow(light, z, bump = 0) {
  const i = Math.max(0, Math.min(15, (light >> 4) + bump));
  const startmap = (15 - i) * 4;
  const j = Math.min(47, Math.max(0, Math.floor((FOCAL / Math.max(z, 1)) * 16)));
  let row = startmap - (j >> 1);
  if (row < 0) row = 0;
  if (row > 31) row = 31;
  return row;
}

/**
 * And the row for a FLOOR or CEILING, which Doom indexes differently -- `zlight` rather than
 * `scalelight`, by distance rather than by projection scale:
 *
 *   j     = distance >> LIGHTZSHIFT          (LIGHTZSHIFT 20, so z/16 in world units)
 *   scale = FixedDiv(centerx<<FRACBITS, (j+1)<<LIGHTZSHIFT) >> LIGHTSCALESHIFT   = FOCAL/(j+1)
 *   level = startmap - scale / DISTMAP
 *
 * Two tables and not one, because a wall's brightness follows its on-screen scale while a plane's
 * follows the distance of the scanline. Using one for both makes a floor and the wall standing on
 * it disagree about how lit they are, along the join.
 */
function planeLightRow(light, z) {
  const i = Math.max(0, Math.min(15, light >> 4));
  const startmap = (15 - i) * 4;
  const j = Math.min(127, Math.max(0, Math.floor(z / 16)));
  let row = startmap - Math.floor((FOCAL / (j + 1)) / 2);
  if (row < 0) row = 0;
  if (row > 31) row = 31;
  return row;
}

const SKY_FLAT = "F_SKY1";
/** `R_InitSkyMap`'s `skytexturemid`: the sky texture's row 100 is the row the horizon is on. */
const SKY_TEXTUREMID = 100;

/** One frame. Returns the stats the probe reads. The frame is left in `r.frame` as palette
 *  indices, already lit -- RGBA conversion is a separate pass, once. */
export function renderFrame(r, view) {
  const { level } = r;
  r.level = level;
  const sinA = Math.sin(view.angle);
  const cosA = Math.cos(view.angle);
  const stats = {
    subsectors: 0, segs: 0, columns: 0, planes: 0, planePixels: 0, wallPixels: 0,
    // A span written over a span: zero by construction, because `checkPlane` hands back a
    // plane whose columns in this range are free. Counted rather than asserted because a
    // clobber is SILENT -- the frame stays plausible and a region of it simply vanishes.
    planeSpanClobbers: 0,
    /* Plane pixels painted where something was ALREADY painted. Zero by construction, because a
     * seg hands its plane only the rows its own clip left open and then closes the clip over what
     * it drew -- so the plane pass, which runs after every wall, can only reach bare frame.
     *
     * Counted because this one is silent the way a clobber is, and WORSE: the frame stays full, so
     * `unwrittenPixels` reads 0 in both worlds. `--control stale-ceiling-clip` leaves 8,375 of
     * 46,172 plane pixels of E1M1's first frame landing on painted ones -- the farthest sector's
     * ceiling over the nearest walls -- with every existing reading in the probe green (467). */
    planeOverwrites: 0,
    /* The columns an UNPEGGED upper texture was drawn in, and how many of them anchor it at the
     * wrong end of itself. Zero by construction: the texture's bottom rests on the back ceiling,
     * so the texel at that row is the texture's height. `upperFootRows` is what stops a zero
     * meaning "no upper was drawn" (464). */
    upperFootRows: 0, upperFootOffBottom: 0,
    /* Wall columns drawn one light level down and one level up -- Doom's fake contrast, counted
     * by direction. Both arms and `columns` are three readings and not one: a frame where only one
     * arm fires is a sign test written the wrong way round, and a frame where their sum is every
     * column has lost the diagonal case (465). */
    contrastDarker: 0, contrastBrighter: 0,
    /* The eye line, read off the painted picture. A floor is below the eye and a ceiling above it,
     * so a floor plane can never paint at or above the horizon and a ceiling plane never at or
     * below it -- the row where the two meet IS `centery`, and a frame looking down a long room
     * puts a pixel of each within a row or two of it. Published so the horizon can be asserted
     * against the rows the status bar leaves visible rather than against the constant that set it
     * (466). */
    floorTopRow: H, ceilBottomRow: -1,
    sprites: 0, spritePixels: 0,
    /* The masked middle textures, counted by WHEN each was drawn: `maskedEarly` is a grate a
     * sprite in front of it rendered first, `maskedLate` is `R_DrawMasked`'s tail. Their sum is
     * `maskedSegs`, and a grate drawn during the WALL pass appears in neither -- which is how
     * constraint 410's world is told apart from this one. */
    maskedSegs: 0, maskedEarly: 0, maskedLate: 0, maskedPixels: 0,
    /* Rows a masked column declined to draw because they are past the end of its texture. In the
     * original these rows have no post; the port tiled them, which is the same count written as
     * grate. Counted rather than inferred: `maskedPixels` alone falls for a dozen reasons. */
    maskedClipped: 0,
    missingFlats: 0, missingFlatNames: [],
  };
  r.stats = stats;
  r.frame.fill(0);
  /* The frame's MISSILES, binned by sector for this frame only.
   *
   * A missile has no row in `level.things`, so `thingsBySector` cannot hold it -- it is spawned at
   * run time and gone a second later. Binning per frame rather than keeping a live map is the
   * cheaper half of that trade at these counts, and it keeps the renderer stateless about them:
   * `view.missiles` is the whole input and a frame with none costs one empty Map. */
  const flying = new Map();
  const bin = (s, rec) => {
    if (s === undefined || s < 0) return;
    let list = flying.get(s);
    if (!list) { list = []; flying.set(s, list); }
    list.push(rec);
  };
  for (const m of view.missiles || []) {
    // An explosion is its own light in Doom; a fireball in flight is not lit by the room either.
    bin(m.sector, { spr: missileSprite(m), frame: m.frame, x: m.x, y: m.y, z: m.z, full: true });
  }
  /* The puffs and blood drops, binned into the SAME map as the missiles: both are run-time mobjs
   * with one rotation, so they project, clip and light identically and a second pass here would be
   * a second set of clipping bugs. The only per-item difference is the light, which is why `full`
   * rides the record rather than being `addFlying`'s own constant. */
  for (const s of view.splats || []) {
    bin(s.sector,
      { spr: s.info.spr, frame: s.frame, x: s.x, y: s.y, z: s.z, full: splatIsFull(s) });
  }
  r.coverage.fill(0);
  r.ceilClip.fill(-1);
  r.floorClip.fill(H);
  // Doom's two sentinels, so the merge loop never needs a bounds test.
  r.solid = [{ first: -0x7FFFFFFF, last: -1 }, { first: W, last: 0x7FFFFFFF }];
  r.planes = [];
  r.drawsegs = [];
  r.vissprites = [];
  r.seenSector = new Set();

  /** `R_FindPlane`: the first visplane with this key, or a fresh one. First match and not best
   *  match, which is Doom's own behaviour -- `R_CheckPlane` is what resolves the overlap. */
  const planeFor = (height, pic, light) => {
    for (const p of r.planes) {
      if (p.height === height && p.pic === pic && p.light === light) return p;
    }
    const p = {
      height, pic, light, minX: W, maxX: -1,
      top: new Int16Array(W).fill(-1), bottom: new Int16Array(W).fill(-1),
    };
    r.planes.push(p);
    return p;
  };

  /**
   * `R_CheckPlane`: a visplane holds ONE span per column, so a second seg wanting columns this
   * plane has already recorded gets a SEPARATE visplane with the same key. Extend when the
   * intersection is untouched, split when it is not.
   *
   * Leaving this out is not a missing optimisation, it is a correctness bug, and it looks like a
   * missing texture. Without it `p.top[x] = t0` is a plain assignment and the LAST seg to reach a
   * column wins: E1M1's start room recorded its near ceiling, then a far seg sharing the key
   * overwrote the same columns with its own span, and the near ceiling vanished -- a 90x38 black
   * rectangle, 5,239 unwritten pixels, with 21 visplanes all reporting valid spans.
   *
   * `minX = W` / `maxX = -1` on a fresh plane is Doom's own sentinel pair: it makes the first
   * call take the empty-intersection branch with no special case.
   */
  const checkPlane = (p, start, stop) => {
    let intrl, intrh, unionl, unionh;
    if (start < p.minX) { intrl = p.minX; unionl = start; } else { unionl = p.minX; intrl = start; }
    if (stop > p.maxX) { intrh = p.maxX; unionh = stop; } else { unionh = p.maxX; intrh = stop; }
    let x = intrl;
    for (; x <= intrh; x += 1) if (p.top[x] !== -1) break;
    if (x > intrh) { p.minX = unionl; p.maxX = unionh; return p; }
    const q = {
      height: p.height, pic: p.pic, light: p.light, minX: start, maxX: stop,
      top: new Int16Array(W).fill(-1), bottom: new Int16Array(W).fill(-1),
    };
    r.planes.push(q);
    return q;
  };

  /** The column a masked seg did not reach. NOT 0, which is a valid texture `u`. */
  const NO_MASKED = -0x7FFFFFFF;

  // ---- a wall column, textured and lit -------------------------------------------------------
  /**
   * One column of a texture.
   *
   * `wrap` is the difference between `R_DrawColumn` and `R_DrawMaskedColumn`, and it is not a
   * convenience. A wall column repeats its texture down the whole opening; a MASKED column is a
   * run of posts drawn once from `sprtopscreen`, and a row past the end of the texture simply has
   * no post (`r_things.c:351-385`). Wrapping one tiles a grate down a tall window and shows the
   * texture where the original shows the room behind -- the half of constraint 410 that the
   * deferral did not fix, and one of the two things a reader was reporting as "see through when it
   * shouldn't be".
   */
  const drawColumn = (x, yTop, yBot, tex, texU, texVStart, texVStep, row, wrap = true) => {
    if (!tex) return;
    let y0 = Math.max(yTop, 0);
    let y1 = Math.min(yBot, H - 1);
    if (y0 > y1) return;
    const u = ((texU % tex.w) + tex.w) % tex.w;
    const colBase = u * tex.h;
    const cmBase = row * PAL_COLORS;
    let v = texVStart + (y0 - yTop) * texVStep;
    for (let y = y0; y <= y1; y += 1) {
      if (!wrap && (v < 0 || v >= tex.h)) { stats.maskedClipped += 1; v += texVStep; continue; }
      const sv = ((v | 0) % tex.h + tex.h) % tex.h;
      if (tex.opaque[colBase + sv]) {
        r.frame[y * W + x] = r.cmap.table[cmBase + tex.pixels[colBase + sv]];
        r.coverage[y * W + x] = 1;
        stats.wallPixels += 1;
      }
      v += texVStep;
    }
  };

  /**
   * `R_RenderMaskedSegRange`: a two-sided line's middle texture, drawn from what the wall pass
   * recorded rather than from the clips as they are now.
   *
   * Once per seg -- `mDone` -- because `R_DrawMasked` reaches a seg from two places: a sprite in
   * front of it renders it first, and the tail loop renders whatever is left.
   */
  const renderMasked = (ds, late) => {
    if (!ds.mTex || ds.mDone) return;
    ds.mDone = true;
    /* Counted by WHEN, because when is the whole of constraint 410 and the picture cannot be read
     * for it: a grate drawn during the wall pass and a grate drawn after the sprites differ only
     * where a sprite happens to overlap one. `maskedPixels` is the separate question of whether
     * the deferral dropped the texture altogether, which is this change's own plausible failure. */
    stats.maskedSegs += 1;
    if (late) stats.maskedLate += 1; else stats.maskedEarly += 1;
    const before = stats.wallPixels;
    for (let x = ds.x1; x <= ds.x2; x += 1) {
      const k = x - ds.x1;
      if (ds.mu[k] === NO_MASKED) continue;
      /* `sprtopscreen = centeryfrac - FixedMul(dc_texturemid, spryscale)`: the screen row the
       * texture's own row 0 lands on, from the SECTOR heights and never from the clipped opening.
       * The port passed `side.yOff` straight in as the starting `v`, which anchors row 0 at the
       * top of whatever the clip left -- so the grate slid with the window rather than hanging
       * where the line hangs it. `+ ds.mYOff` is `dc_texturemid += rowoffset`, in texels, which
       * for a Doom texture is the same unit. */
      const vStep = 1 / ds.mScale[k];
      const topScreen = CENTER_Y - ds.mMid * ds.mScale[k];
      drawColumn(x, ds.mTop[k], ds.mBot[k], ds.mTex, ds.mu[k],
        (ds.mTop[k] - topScreen) * vStep + ds.mYOff, vStep, ds.mRow[k], false);
    }
    stats.maskedPixels += stats.wallPixels - before;
  };

  // ---- one seg, projected and drawn ----------------------------------------------------------
  const addSeg = (segIndex, frontSectorIndex) => {
    const seg = level.segs[segIndex];
    if (!seg) return;
    const line = level.lines[seg.line];
    if (!line) return;
    const x1w = level.vertX[seg.v1], y1w = level.vertY[seg.v1];
    const x2w = level.vertX[seg.v2], y2w = level.vertY[seg.v2];

    // World to view space. Forward is (cos, sin); the player's right is (sin, -cos).
    let ax = (x1w - view.x) * cosA + (y1w - view.y) * sinA;
    let ay = (x1w - view.x) * sinA - (y1w - view.y) * cosA;
    let bx = (x2w - view.x) * cosA + (y2w - view.y) * sinA;
    let by = (x2w - view.x) * sinA - (y2w - view.y) * cosA;

    // A seg faces the viewer only one way round. Doom relies on the BSP for this; the cross
    // product is the direct form and costs nothing.
    if (ay * bx - ax * by >= 0) return;

    // Clip to the near plane, keeping the texture coordinate along the wall.
    let uA = 0, uB = 1;
    if (ax < NEAR && bx < NEAR) return;
    if (ax < NEAR) {
      const t = (NEAR - ax) / (bx - ax);
      ax += (bx - ax) * t; ay += (by - ay) * t; uA = t;
    }
    if (bx < NEAR) {
      const t = (NEAR - bx) / (ax - bx);
      bx += (ax - bx) * t; by += (ay - by) * t; uB = 1 - t;
    }

    let sx1 = Math.round(HALF_W + (ay / ax) * FOCAL);
    let sx2 = Math.round(HALF_W + (by / bx) * FOCAL);
    if (sx1 === sx2) return;
    if (sx1 > sx2) return;                     // back-facing after projection
    if (sx2 < 0 || sx1 > W - 1) return;

    const frontSec = level.sectors[frontSectorIndex];
    if (!frontSec) return;
    const sideIndex = seg.side === 0 ? line.right : line.left;
    const side = level.sides[sideIndex];
    if (!side) return;
    const backSideIndex = seg.side === 0 ? line.left : line.right;
    const backSide = backSideIndex >= 0 ? level.sides[backSideIndex] : null;
    const backSec = backSide ? level.sectors[backSide.sector] : null;

    const twoSided = (line.flags & ML_TWOSIDED) !== 0 && backSec;
    /**
     * `R_StoreWallRange`'s sky hack: `if both ceilings are sky, worldtop = worldhigh`. The front
     * ceiling is treated as sitting at the BACK ceiling's height, so there is no upper-texture
     * region at all and the sky plane reaches down to the opening.
     *
     * Skipping the upper because the FRONT is sky, without moving the ceiling with it, leaves that
     * region painted by nothing: 10,963 unwritten pixels on E1M3 looking east, every one of them in
     * a column a sky plane claimed. The two halves are one decision and splitting them is the bug.
     *
     * Both and not either: a sky ceiling over a solid back ceiling has real geometry between them,
     * and that upper texture is drawn.
     */
    const skyBoth = twoSided
      && frontSec.ceilPic === SKY_FLAT && backSec.ceilPic === SKY_FLAT;
    const effCeil = skyBoth ? backSec.ceil : frontSec.ceil;
    // A two-sided line whose sectors close off the view is SOLID for occlusion: a shut door
    // terminates the columns behind it. This is what `R_ClipSolidWallSegment` is told.
    const closed = twoSided
      && (backSec.ceil <= frontSec.floor || backSec.floor >= frontSec.ceil);
    const solidWall = !twoSided || closed;

    /**
     * Doom's fake contrast, per seg: a wall running east-west is drawn one light level darker and
     * one running north-south one level brighter (`r_segs.c:566-578`).
     *
     * It is not lighting and there is no light source -- it is the one cue that separates two
     * perpendicular walls of the same texture at the same sector light, which would otherwise meet
     * as one flat sheet with the corner invisible. Absent from this port for the whole milestone,
     * and a reader reported the grey concrete of E1M1's store room reading as a single surface
     * (465).
     *
     * The SEG's own vertices and not the linedef's, which is what vanilla reads, and the exact
     * comparison is the whole test: a diagonal gets neither adjustment.
     */
    const contrast = y1w === y2w ? -1 : (x1w === x2w ? 1 : 0);

    const segLen = Math.hypot(x2w - x1w, y2w - y1w);
    const wallU0 = seg.offset + side.xOff + uA * segLen;
    const wallU1 = seg.offset + side.xOff + uB * segLen;

    const midTex = r.textureOf(side.middle);
    const upTex = r.textureOf(side.upper);
    const lowTex = r.textureOf(side.lower);

    const invA = 1 / ax, invB = 1 / bx;
    const span = sx2 - sx1;

    const emit = (xa, xb) => {
      const a = Math.max(xa, 0), b = Math.min(xb, W - 1);
      if (a > b) return;
      // Once per span and never per column: `checkPlane` decides whether this seg shares the
      // visplane or splits it, and that question is about the span, not about one column.
      const ceilPlane = (frontSec.ceil > view.z || frontSec.ceilPic === SKY_FLAT)
        ? checkPlane(planeFor(frontSec.ceil, frontSec.ceilPic, frontSec.light), a, b) : null;
      const floorPlane = frontSec.floor < view.z
        ? checkPlane(planeFor(frontSec.floor, frontSec.floorPic, frontSec.light), a, b) : null;
      /**
       * `markceiling` and `markfloor` (`R_StoreWallRange`, `r_segs.c:586-609`): does this seg
       * REVEAL the plane, or merely stand in front of it?
       *
       * A two-sided line between two sectors whose floors agree in height, flat AND light reveals
       * no floor -- the same surface runs under both sides -- so vanilla marks none and leaves the
       * column open for the sector behind to mark. Having the plane is not the same question, and
       * answering only that cost 21 pixels on E2M2: the mark closes the clip over the row the
       * front floor sits on, and with nothing revealed there is no span to paint it (467).
       *
       * A one-sided line and a shut door mark both, which is what `solidWall` carries here.
       * `effCeil` and not `frontSec.ceil`, so the sky hack's moved ceiling is compared against the
       * back ceiling it was moved TO -- otherwise sky over sky reads as a revealed ceiling.
       */
      const markCeil = ceilPlane !== null && (solidWall
        || backSec.ceil !== effCeil || backSec.ceilPic !== frontSec.ceilPic
        || backSec.light !== frontSec.light);
      const markFloor = floorPlane !== null && (solidWall
        || backSec.floor !== frontSec.floor || backSec.floorPic !== frontSec.floorPic
        || backSec.light !== frontSec.light);
      // A drawseg: the columns this seg occupied, the depth at each end, and the OPENING it left.
      // Sprites are drawn after every wall, so this is the only record of what is in front of what
      // -- without it a monster behind a wall is drawn over it, which is what a renderer with no
      // z-buffer looks like when the clip list is the only occlusion.
      const ds = {
        x1: a, x2: b, invA, invB, sx1, span,
        top: new Int16Array(b - a + 1), bottom: new Int16Array(b - a + 1),
      };
      r.drawsegs.push(ds);
      /* **A MASKED MIDDLE TEXTURE IS NOT DRAWN HERE.** `R_StoreWallRange` saves
       * `maskedtexturecol` and `R_DrawMasked` (`r_things.c:891-894`) draws it interleaved with the
       * vissprites IN DEPTH ORDER. Drawn inline, during the wall pass, every sprite afterwards
       * lands on top of it -- so a monster behind a grate is drawn over the grate, which is what a
       * reader reports as "some objects are see through when it shouldn't be" (410).
       *
       * One array per column, because the texture `u`, the opening and the scale are all per
       * column and the draw happens after the clips that produced them have moved on. `NO_MASKED`
       * is the sentinel for a column the seg did not reach: 0 is a valid `u`. */
      if (midTex && !solidWall) {
        const n = b - a + 1;
        ds.mTex = midTex;
        ds.mYOff = side.yOff;
        /* `R_RenderMaskedSegRange`'s `find positioning` (`r_segs.c:243-257`), per SEG and not per
         * column. `ML_DONTPEGBOTTOM` stands the texture on the higher of the two floors; otherwise
         * it hangs from the lower of the two ceilings. The port tested neither flag here, so every
         * grate in the game was positioned by its opening. */
        ds.mMid = ((line.flags & ML_DONTPEGBOTTOM)
          ? Math.max(frontSec.floor, backSec.floor) + midTex.h
          : Math.min(frontSec.ceil, backSec.ceil)) - view.z;
        ds.mu = new Int32Array(n).fill(NO_MASKED);
        ds.mTop = new Int16Array(n);
        ds.mBot = new Int16Array(n);
        ds.mScale = new Float32Array(n);
        ds.mRow = new Uint8Array(n);
      }

      for (let x = a; x <= b; x += 1) {
        // Perspective-correct interpolation along the wall: 1/z is linear in screen x, and so is
        // u/z. Interpolating u directly is the classic wrong thing and bends every texture.
        const t = span === 0 ? 0 : (x - sx1) / span;
        const invZ = invA + (invB - invA) * t;
        const z = 1 / invZ;
        const u = ((wallU0 * invA) + ((wallU1 * invB) - (wallU0 * invA)) * t) * z;
        const scale = FOCAL / z;

        /**
         * **The top of a region ceils and its bottom floors, and that is what makes the
         * spans tile the column.**
         *
         * `R_RenderSegLoop` takes `yl = (topfrac + HEIGHTUNIT - 1) >> HEIGHTBITS` -- a ceil -- and
         * `yh = bottomfrac >> HEIGHTBITS` -- a floor (`r_segs.c:615-630`). The ceiling plane then
         * gets `[ceilingclip + 1, yl - 1]`, the wall `[yl, yh]` and the floor plane
         * `[yh + 1, floorclip - 1]`: three ranges that meet exactly, with no row owned twice and
         * none owned by nobody.
         *
         * Rounding BOTH ends leaves rows nobody owns -- measured, and only that: the spans are
         * derived from `cTop - 1` and `cBot + 1`, so no rounding can put one on top of the wall.
         * E2M2's start loses 3 pixels to it at eight headings, on a zero-height sky boundary where
         * a region's two ends round to one row, and the sliver is black because the frame is
         * cleared each time (467). `--control round-both-ends` is that world.
         */
        const cTop = Math.ceil(CENTER_Y - (effCeil - view.z) * scale);
        const cBot = Math.floor(CENTER_Y - (frontSec.floor - view.z) * scale);
        let yTop = Math.max(cTop, r.ceilClip[x] + 1);
        let yBot = Math.min(cBot, r.floorClip[x] - 1);
        const row = wallLightRow(frontSec.light, z, contrast);
        if (contrast < 0) stats.contrastDarker += 1;
        else if (contrast > 0) stats.contrastBrighter += 1;

        // Ceiling and floor spans this column reveals, handed to their planes.
        if (markCeil) {
          const t0 = r.ceilClip[x] + 1, t1 = Math.min(cTop - 1, r.floorClip[x] - 1);
          if (t1 >= t0) {
            if (ceilPlane.top[x] !== -1) stats.planeSpanClobbers += 1;
            ceilPlane.top[x] = t0; ceilPlane.bottom[x] = t1;
          }
        }
        if (markFloor) {
          /* `cBot + 1` and not `cBot`: `R_RenderSegLoop` marks the floor from `yh + 1`, and `yh`
           * is the wall's own last row. Starting at `cBot` hands the flat the row the wall drew,
           * and the plane pass runs after every wall -- a one-pixel band of floor along the foot
           * of every wall in the frame (467). */
          const b0 = Math.max(cBot + 1, r.ceilClip[x] + 1), b1 = r.floorClip[x] - 1;
          if (b1 >= b0) {
            if (floorPlane.top[x] !== -1) stats.planeSpanClobbers += 1;
            floorPlane.top[x] = b0; floorPlane.bottom[x] = b1;
          }
        }

        if (solidWall) {
          const tex = midTex || lowTex || upTex;
          const vStep = 1 / scale;
          // Unpegged lines hang from the top; pegged ones sit on the floor. Getting this wrong
          // slides every door frame vertically.
          const pegTop = (line.flags & ML_DONTPEGBOTTOM)
            ? (frontSec.floor + (tex ? tex.h : 0)) : frontSec.ceil;
          const vStart = (yTop - (CENTER_Y - (pegTop - view.z) * scale)) * vStep + side.yOff;
          drawColumn(x, yTop, yBot, tex, Math.floor(u), vStart, vStep, row);
          r.ceilClip[x] = H;
          r.floorClip[x] = -1;
          stats.columns += 1;
        } else {
          /* A window: an upper step, a lower step, and the gap left open for what is behind.
           *
           * `bTopY` is the upper's LAST row and `bBotY` the lower's FIRST, which is why one floors
           * and the other ceils -- `mid = pixhigh >> HEIGHTBITS` against
           * `mid = (pixlow + HEIGHTUNIT - 1) >> HEIGHTBITS` (`r_segs.c:648-676`). The opening
           * between them is `[bTopY + 1, bBotY - 1]`, and the two steps and that opening tile the
           * column for the same reason `cTop`/`cBot` do. */
          const bTopY = Math.floor(CENTER_Y - (backSec.ceil - view.z) * scale);
          const bBotY = Math.ceil(CENTER_Y - (backSec.floor - view.z) * scale);
          /**
           * **A seg that marked a plane closes the column down to the wall it revealed**, whether
           * or not it drew a step there.
           *
           * `R_RenderSegLoop`'s two-sided arm ends `else if (markceiling) ceilingclip[rw_x] =
           * yl - 1;` and `else if (markfloor) floorclip[rw_x] = yh + 1;` (`r_segs.c:684-712`), and
           * those two `else`s are the whole of it. `ceilPlane` and `floorPlane` ARE `markceiling`
           * and `markfloor` -- each is null exactly when the plane does not exist -- so the test
           * is their presence and never the back sector's heights.
           *
           * Advancing the clip only when the BACK ceiling or floor happened to land inside the
           * opening, which is what this did, is false in exactly the case the `else` is for. The
           * column kept a stale clip, every following seg marked a span from the same stale row,
           * and the plane pass -- which runs after every wall -- painted those spans over the
           * walls. The last plane created wins a column, so the FARTHEST sector's ceiling covered
           * the nearest walls: a water flat hanging in a doorway, and a room's whole ceiling drawn
           * over the shelves in front of it (467).
           *
           * `yTop - 1` and `yBot + 1` are vanilla's `yl - 1`/`yh + 1`: the clipped wall top and
           * bottom, so the clip lands on the row the wall itself did not take.
           */
          if (backSec.ceil < effCeil) {
            const y0 = yTop, y1 = Math.min(bTopY, yBot);
            const vStep = 1 / scale;
            /* `ML_DONTPEGTOP` hangs the texture from the FRONT ceiling. Without it the texture's
             * BOTTOM sits on the back ceiling: `vtop = backsector->ceilingheight +
             * textureheight[toptexture]; rw_toptexturemid = vtop - viewz` (`r_segs.c:598-607`),
             * whose own comment reads "bottom of texture".
             *
             * Anchoring row 0 at the back ceiling in both cases, which is what this did, draws
             * every unpegged upper from the wrong end of its own texture -- a 128-row texture in a
             * 32-row band showed its top 32 rows where vanilla shows its bottom 32, so a door's
             * lintel and a window's head were cut from the wrong part of the art (464). */
            const pegTop = (line.flags & ML_DONTPEGTOP)
              ? frontSec.ceil : backSec.ceil + (upTex ? upTex.h : 0);
            const vStart = (y0 - (CENTER_Y - (pegTop - view.z) * scale)) * vStep + side.yOff;
            drawColumn(x, y0, y1, upTex, Math.floor(u), vStart, vStep, row);
            /* Where an unpegged upper's own foot lands.
             *
             * **This is a ONE-TERM check on the anchor and not a reading of the picture**, which
             * is worth stating because the arithmetic looks like more than it is: substituting
             * `vStart` and `backRow`, every other term cancels and `vAtBack` reduces to
             * `pegTop - backSec.ceil` for any scale, any `y0`, any `view.z` and any `side.yOff`.
             * So it moves for a wrong anchor and CANNOT move for a wrong `vStep`, a wrong
             * `backRow` or a sign error on `side.yOff`. It is written through the column's own
             * terms rather than as `pegTop - backSec.ceil === upTex.h` so that a later change to
             * how the column is walked has to pass back through here -- but the only thing
             * coupling it to the drawn picture is `--control upper-anchored-at-the-back-ceiling`,
             * and a reading of the painted texel is what it is still owed.
             *
             * Counted and not asserted, for `planeSpanClobbers`' reason: a texture anchored at the
             * wrong end still draws, still fills its band, and still counts its pixels. */
            if (upTex && !(line.flags & ML_DONTPEGTOP) && y1 >= y0) {
              stats.upperFootRows += 1;
              const backRow = CENTER_Y - (backSec.ceil - view.z) * scale;
              const vAtBack = vStart + (backRow - y0) * vStep - side.yOff;
              // A sixty-fourth of a texel: the arithmetic is all doubles, so the only slack this
              // needs is float noise, and the error it is about is a whole texture height.
              if (Math.abs(vAtBack - upTex.h) > 1 / 64) stats.upperFootOffBottom += 1;
            }
            r.ceilClip[x] = Math.max(r.ceilClip[x], y1 >= y0 ? y1 : yTop - 1);
          } else if (markCeil) {
            r.ceilClip[x] = Math.max(r.ceilClip[x], yTop - 1);
          }
          if (backSec.floor > frontSec.floor) {
            const y0 = Math.max(bBotY, yTop), y1 = yBot;
            const vStep = 1 / scale;
            const pegTop = (line.flags & ML_DONTPEGBOTTOM) ? frontSec.ceil : backSec.floor;
            drawColumn(x, y0, y1, lowTex, Math.floor(u),
              (y0 - (CENTER_Y - (pegTop - view.z) * scale)) * vStep + side.yOff, vStep, row);
            r.floorClip[x] = Math.min(r.floorClip[x], y1 >= y0 ? y0 : yBot + 1);
          } else if (markFloor) {
            r.floorClip[x] = Math.min(r.floorClip[x], yBot + 1);
          }
          if (ds.mTex) {
            const k = x - a;
            ds.mu[k] = Math.floor(u);
            ds.mTop[k] = Math.max(yTop, bTopY + 1);
            ds.mBot[k] = Math.min(yBot, bBotY - 1);
            ds.mScale[k] = scale;
            ds.mRow[k] = row;
          }
          stats.columns += 1;
        }
        // After the clips, so it is the opening this seg LEAVES and not the one it found.
        ds.top[x - a] = r.ceilClip[x];
        ds.bottom[x - a] = r.floorClip[x];
      }
    };

    // ---- Doom's clip list ----------------------------------------------------------------------
    // The visible parts of [sx1, sx2] are whatever the solid ranges have not already closed.
    let start = 0;
    while (r.solid[start].last < sx1 - 1) start += 1;
    if (sx1 < r.solid[start].first) {
      if (sx2 < r.solid[start].first - 1) {
        emit(sx1, sx2);
        if (solidWall) r.solid.splice(start, 0, { first: sx1, last: sx2 });
        return;
      }
      emit(sx1, r.solid[start].first - 1);
      if (solidWall) r.solid[start].first = sx1;
    }
    if (sx2 <= r.solid[start].last) return;
    let next = start;
    while (sx2 >= r.solid[next + 1].first - 1) {
      emit(r.solid[next].last + 1, r.solid[next + 1].first - 1);
      next += 1;
      if (sx2 <= r.solid[next].last) {
        if (solidWall) {
          r.solid[start].last = r.solid[next].last;
          if (next > start) r.solid.splice(start + 1, next - start);
        }
        return;
      }
    }
    emit(r.solid[next].last + 1, sx2);
    if (solidWall) {
      r.solid[start].last = sx2;
      if (next > start) r.solid.splice(start + 1, next - start);
    }
  };

  // ---- vissprites ----------------------------------------------------------------------------
  // `R_ProjectSprite`: a thing becomes a billboard with a screen range, a depth and a chosen
  // rotation. Nothing is drawn here -- a sprite cannot be drawn until every wall is known.
  /* A missile is drawn through the SAME vissprite path as a thing: it is clipped by the same
   * drawsegs and lit by the same sector, so a fireball disappears behind a pillar exactly as a
   * monster does. A second drawing path would be a second set of clipping bugs. */
  const addFlying = (secIndex) => {
    const list = flying.get(secIndex);
    if (!list) return;
    const sec = level.sectors[secIndex];
    for (const m of list) {
      const def = r.spriteDefs.get(m.spr);
      if (!def) continue;
      const fr = def.frames[m.frame.charCodeAt(0) - 65];
      if (!fr) continue;
      const lump = fr.lump[0];
      if (lump < 0) continue;
      const patch = r.patchOf(lump);
      if (!patch) continue;
      const dx = m.x - view.x, dy = m.y - view.y;
      const tz = dx * cosA + dy * sinA;
      if (tz < 4) continue;
      const tx = dx * sinA - dy * cosA;
      if (Math.abs(tx) > 2 * tz) continue;
      const scale = FOCAL / tz;
      const cx = HALF_W + tx * scale;
      const x1 = Math.round(cx - patch.leftOffset * scale);
      const x2 = Math.round(x1 + patch.w * scale) - 1;
      if (x2 < 0 || x1 > W - 1 || x2 < x1) continue;
      const gzt = m.z + patch.topOffset;
      r.vissprites.push({
        x1, x2, z: tz, scale, patch, mirror: false,
        yTop: CENTER_Y - (gzt - view.z) * scale,
        light: sec.light,
        full: m.full,
      });
    }
  };

  /* A MOBJ is drawn where it IS, from a bin rebuilt every frame (398).
   *
   * `placeThings` bins THING objects by the sector their map entry names, and a thing's `x`/`y`
   * never change -- that is what a thing is. A monster, once it walks, is somewhere else, so
   * drawing it from its thing pinned the sprite to the spawn point for the whole level while the
   * mobj chased and shot from wherever it had got to. The frame and the facing were already read
   * from the mobj, so the picture was a monster animating and turning on the spot: an idle enemy
   * that cannot be killed, because a shot tests the live position the sprite is not at.
   *
   * Per frame rather than a live map, for `addFlying`'s reason -- one bin costs a walk of the mobj
   * list and keeps the renderer stateless about where anything is.
   */
  // The world's drops, binned by sector the way `placeThings` bins the level's things.
  const dropped = new Map();
  for (const th of view.drops || []) {
    if (th.taken) continue;
    const s = th.sector;
    if (s === undefined || s < 0) continue;
    let list = dropped.get(s);
    if (!list) { list = []; dropped.set(s, list); }
    list.push(th);
  }

  const walking = new Map();
  for (const mo of view.mobjs || []) {
    if (mo.phase === MOBJ.GONE) continue;
    const s = mo.sector;
    if (s === undefined || s < 0) continue;
    let list = walking.get(s);
    if (!list) { list = []; walking.set(s, list); }
    list.push(mo);
  }

  const addWalking = (secIndex) => {
    const list = walking.get(secIndex);
    if (!list) return;
    const sec = level.sectors[secIndex];
    for (const mo of list) {
      const info = THING_SPRITES[mo.type];
      if (!info) continue;
      const dx = mo.x - view.x, dy = mo.y - view.y;
      const tz = dx * cosA + dy * sinA;
      if (tz < 4) continue;
      const tx = dx * sinA - dy * cosA;
      if (Math.abs(tx) > 2 * tz) continue;

      /* A death run may be drawn from a DIFFERENT sprite. A barrel is `BAR1` alive and `BEXP`
       * exploding -- `info.c` changes `SPR_` mid-chain and no monster does, so `deathSpr` is null
       * on every other row and this falls back to the thing's own (415). */
      const dying = mo.phase === MOBJ.DEATH && mo.info && mo.info.deathSpr;
      const d = r.spriteDefs.get(dying ? mo.info.deathSpr : info.s);
      const letter = mo.frame || info.f;
      const fr = d && d.frames[letter.charCodeAt(0) - 65];
      if (!fr) continue;
      const rot = fr.rotated ? spriteRotation(mo.angle, Math.atan2(dy, dx)) : 0;
      const lump = fr.lump[rot];
      if (lump < 0) continue;
      const patch = r.patchOf(lump);
      if (!patch) continue;

      const scale = FOCAL / tz;
      const cx = HALF_W + tx * scale;
      const x1 = Math.round(cx - patch.leftOffset * scale);
      const x2 = Math.round(x1 + patch.w * scale) - 1;
      if (x2 < 0 || x1 > W - 1 || x2 < x1) continue;
      // Its own z, which a lift or a ledge has already moved -- never the sector's floor.
      const gzt = mo.z + patch.topOffset;
      r.vissprites.push({
        x1, x2, z: tz, scale, patch, mirror: fr.mirror[rot],
        yTop: CENTER_Y - (gzt - view.z) * scale,
        light: sec.light,
        /* `FF_FULLBRIGHT`. Every `S_BEXP*` frame is `32768|n` in `info.c:944-948`, so an explosion
         * is lit by itself and not by the room -- a barrel going up in a dark corner must light
         * the corner. `deathFull` carries it per row rather than being inferred from "has a
         * `deathSpr`", which would be two facts in one field. */
        full: Boolean(dying && mo.info.deathFull),
      });
    }
  };

  const addSprites = (secIndex) => {
    addFlying(secIndex);
    addWalking(secIndex);
    /* The level's own things and the world's drops, in one pass. A drop is a thing object with an
     * item's type, so every test below -- `taken`, `absent`, the sprite lookup -- reads it
     * correctly, and a second loop would be a second definition of how a static sprite is drawn
     * (430). */
    const list = r.thingsBySector.get(secIndex);
    const fallen = dropped.get(secIndex);
    if (!list && !fallen) return;
    const sec = level.sectors[secIndex];
    for (const th of (list && fallen ? [...list, ...fallen] : list || fallen)) {
      const info = THING_SPRITES[th.type];
      if (!info) continue;
      /* A thing that HAS a mobj is drawn by `addWalking`, from where the mobj is. Drawing it here
       * too is the ghost at the spawn point (398), and skipping it here is what retires that. */
      if (th.mo) continue;
      // A thing the skill or the deathmatch flag filtered out was never spawned, so it is not in
      // the world to be drawn (407).
      if (th.absent) continue;
      // A collected thing is gone from the world, and the thing object is where that is recorded:
      // `placeThings` binned these objects by sector at load, so marking the object is the one
      // place it can be said without a second table keyed by index.
      if (th.taken) continue;
      const dx = th.x - view.x, dy = th.y - view.y;
      const tz = dx * cosA + dy * sinA;
      if (tz < 4) continue;
      const tx = dx * sinA - dy * cosA;
      if (Math.abs(tx) > 2 * tz) continue;              // outside a 90-degree field, roughly

      const d = r.spriteDefs.get(info.s);
      /* The mobj's own frame, and the table's only as a fallback. A thing with a state machine is
       * drawn at the frame its cursor is on -- that IS the animation -- and `info.f` is the one
       * frame a thing with no machine has. Reading `info.f` unconditionally is what drew every
       * monster on frame `A` for ever, which looks exactly like a still picture of a monster. */
      const letter = (th.mo && th.mo.frame) || info.f;
      const fr = d && d.frames[letter.charCodeAt(0) - 65];
      if (!fr) continue;
      // A dead thing faces nowhere: its death frames have one rotation, so asking for an angle
      // would index a lump that is not there and drop the corpse from the frame.
      const facing = th.mo ? th.mo.angle : th.angle * Math.PI / 180;
      const rot = fr.rotated
        ? spriteRotation(facing, Math.atan2(dy, dx)) : 0;
      const lump = fr.lump[rot];
      if (lump < 0) continue;
      const patch = r.patchOf(lump);
      if (!patch) continue;

      const scale = FOCAL / tz;
      const cx = HALF_W + tx * scale;
      const x1 = Math.round(cx - patch.leftOffset * scale);
      const x2 = Math.round(x1 + patch.w * scale) - 1;
      if (x2 < 0 || x1 > W - 1 || x2 < x1) continue;
      // The patch's `topOffset` is where its own origin sits relative to the art.
      const base = spawnZ(sec, info);
      const gzt = base + patch.topOffset;
      const yTop = CENTER_Y - (gzt - view.z) * scale;
      r.vissprites.push({
        x1, x2, z: tz, scale, patch, mirror: fr.mirror[rot], yTop,
        light: info.mon || info.pickup ? sec.light : sec.light,
        // A pickup is drawn at full brightness in Doom; everything else takes its sector's light.
        full: Boolean(info.pickup),
      });
    }
  };

  // ---- the BSP walk --------------------------------------------------------------------------
  const bboxVisible = (bb) => {
    // Cheap and conservative: if the view point is inside the box it is visible; otherwise
    // project the four corners and keep it if any lands in front of the near plane.
    if (view.x >= bb.left && view.x <= bb.right && view.y >= bb.bottom && view.y <= bb.top) {
      return true;
    }
    let anyFront = false, minX = Infinity, maxX = -Infinity;
    for (const [cx, cy] of [[bb.left, bb.top], [bb.right, bb.top],
      [bb.left, bb.bottom], [bb.right, bb.bottom]]) {
      const z = (cx - view.x) * cosA + (cy - view.y) * sinA;
      const sxv = (cx - view.x) * sinA - (cy - view.y) * cosA;
      if (z >= NEAR) {
        anyFront = true;
        const px = HALF_W + (sxv / z) * FOCAL;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
      } else { minX = -1e9; maxX = 1e9; }
    }
    if (!anyFront) return false;
    if (maxX < 0 || minX > W - 1) return false;
    // And if every column it could cover is already solid, skip it.
    const a = Math.max(0, Math.floor(minX)), b = Math.min(W - 1, Math.ceil(maxX));
    for (const sr of r.solid) if (sr.first <= a && sr.last >= b) return false;
    return true;
  };

  const renderSub = (subIndex) => {
    const sub = level.subs[subIndex];
    if (!sub) return;
    stats.subsectors += 1;
    const secIndex = level.subSector[subIndex];
    // `R_AddSprites`, once per sector per frame: Doom's `validcount` guard. A sector reached
    // through several subsectors would otherwise project every thing in it several times.
    if (!r.seenSector.has(secIndex)) { r.seenSector.add(secIndex); addSprites(secIndex); }
    for (let k = 0; k < sub.count; k += 1) {
      stats.segs += 1;
      addSeg(sub.first + k, secIndex);
    }
  };

  const walk = (n, depth) => {
    if (depth > 128) return;
    if (n & SUBSECTOR_BIT) { renderSub(n & ~SUBSECTOR_BIT); return; }
    const node = level.nodes[n];
    if (!node) return;
    const side = pointOnSide(node, view.x, view.y);
    walk(node.child[side], depth + 1);                       // near side first
    if (bboxVisible(node.bbox[side ^ 1])) walk(node.child[side ^ 1], depth + 1);
  };
  walk(level.root, 0);

  // ---- the planes ----------------------------------------------------------------------------
  // Filled AFTER every wall, because a visplane's extent is only known once the walls that
  // revealed it have all been seen. This is why Doom has visplanes at all.
  const rightX = sinA, rightY = -cosA;
  for (const p of r.planes) {
    stats.planes += 1;
    const sky = p.pic === SKY_FLAT;
    const flat = sky ? null : r.flatOf(p.pic);
    if (!flat && !sky) {
      // Counted, not swallowed. A plane whose flat does not resolve leaves its whole span unpainted
      // and raises nothing, so the only symptom is a hole -- and a hole is what a reader will blame
      // on the renderer. 10 pixels on E4M3 were a `TLITE6_5` the flat cache could not find.
      stats.missingFlats += 1;
      if (stats.missingFlatNames.indexOf(p.pic) < 0) stats.missingFlatNames.push(p.pic);
      continue;
    }
    // `view.z - height`, not the other way round. A plane is in front of the eye when the sign of
    // its height difference matches the sign of `y - CENTER_Y`: a floor is below and is
    // drawn below the horizon, a ceiling above and above it. Written the natural way
    // round, z came out NEGATIVE
    // for both and every plane pixel was skipped by the `z <= 0` guard -- 21 visplanes found with
    // correct spans and nothing drawn, which looks exactly like a missing flat.
    const dh = view.z - p.height;
    const skyTex = sky ? (r.textureOf("SKY1") || r.textureOf("RSKY1")) : null;
    for (let x = Math.max(0, p.minX); x <= Math.min(W - 1, p.maxX); x += 1) {
      const y0 = p.top[x], y1 = p.bottom[x];
      if (y0 < 0 || y1 < y0) continue;
      const xoff = (x - HALF_W) / FOCAL;
      for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y += 1) {
        if (sky) {
          // The sky is not a plane. It is a wall at infinity, indexed by view angle, and it does
          // NOT get lit -- a dark sky is the tell that it was drawn as a flat.
          if (skyTex) {
            const ang = (view.angle + Math.atan2(xoff, 1)) / (Math.PI * 2);
            const u = Math.floor(ang * skyTex.w * 4) % skyTex.w;
            const uu = ((u % skyTex.w) + skyTex.w) % skyTex.w;
            /* `dc_texturemid = skytexturemid` with `frac = dc_texturemid + (y - centery) * step`
             * (`r_sky.c`, `R_DrawColumn`), so the sky's row 100 sits on the horizon and the
             * texture rides UP and DOWN with it. Written as the raw `y` it is right only while
             * `centery` is 100, which is the shape of a constant that was never derived (466). */
            const v = Math.min(skyTex.h - 1, Math.max(0, y - CENTER_Y + SKY_TEXTUREMID));
            if (r.coverage[y * W + x]) stats.planeOverwrites += 1;
            r.frame[y * W + x] = skyTex.pixels[uu * skyTex.h + v];
            r.coverage[y * W + x] = 1;
          }
          stats.planePixels += 1;
          continue;
        }
        const denom = y - CENTER_Y;
        if (denom === 0) continue;
        const z = (dh * FOCAL) / denom;
        if (z <= 0) continue;
        const wx = view.x + z * cosA + z * xoff * rightX;
        const wy = view.y + z * sinA + z * xoff * rightY;
        const fx = ((Math.floor(wx) % FLAT_SIDE) + FLAT_SIDE) % FLAT_SIDE;
        const fy = ((Math.floor(wy) % FLAT_SIDE) + FLAT_SIDE) % FLAT_SIDE;
        const row = planeLightRow(p.light, z);
        // Counted at the WRITE and never at the top of the loop: a row this pass skips -- the
        // horizon, or a plane behind the eye -- paints nothing and so overwrites nothing.
        if (r.coverage[y * W + x]) stats.planeOverwrites += 1;
        if (dh > 0) { if (y < stats.floorTopRow) stats.floorTopRow = y; }
        else if (y > stats.ceilBottomRow) stats.ceilBottomRow = y;
        r.frame[y * W + x] = r.cmap.table[row * PAL_COLORS + flat[fy * FLAT_SIDE + fx]];
        r.coverage[y * W + x] = 1;
        stats.planePixels += 1;
      }
    }
  }
  // ---- the sprites ---------------------------------------------------------------------------
  // Back to front, because a billboard has no depth of its own to test against another billboard.
  r.vissprites.sort((p, q) => q.z - p.z);
  for (const vis of r.vissprites) {
    stats.sprites += 1;
    const a = Math.max(vis.x1, 0), b = Math.min(vis.x2, W - 1);
    if (a > b) continue;
    // The opening this sprite may be drawn in, column by column: start fully open, then let every
    // drawseg NEARER than the sprite close it. A solid seg recorded top = H and bottom = -1, so it
    // closes the column completely with no separate case.
    const clipTop = new Int16Array(b - a + 1).fill(-1);
    const clipBot = new Int16Array(b - a + 1).fill(H);
    for (const ds of r.drawsegs) {
      if (ds.x1 > b || ds.x2 < a) continue;
      /* `R_DrawSprite`: a masked seg BEHIND this sprite is rendered before it and then skipped,
       * so the sprite lands on top; one in front is left for the tail loop and draws over the
       * sprite. The test is the seg's own end scales, which is Doom's `scale < spr->scale` --
       * `Math.max(invA, invB)` is the largest 1/z, so `1 / that` is the NEAREST point of the seg.
       * If even that is further than the sprite the whole seg is behind it. */
      if (ds.mTex && !ds.mDone && 1 / Math.max(ds.invA, ds.invB) >= vis.z) renderMasked(ds, false);
      const lo = Math.max(ds.x1, a), hi = Math.min(ds.x2, b);
      for (let x = lo; x <= hi; x += 1) {
        const tt = ds.span === 0 ? 0 : (x - ds.sx1) / ds.span;
        const dz = 1 / (ds.invA + (ds.invB - ds.invA) * tt);
        if (dz >= vis.z) continue;                       // the wall is further: it cannot occlude
        const k = x - a;
        if (ds.top[x - ds.x1] > clipTop[k]) clipTop[k] = ds.top[x - ds.x1];
        if (ds.bottom[x - ds.x1] < clipBot[k]) clipBot[k] = ds.bottom[x - ds.x1];
      }
    }
    const row = vis.full ? 0 : wallLightRow(vis.light, vis.z);
    const cmBase = row * PAL_COLORS;
    const vStep = 1 / vis.scale;
    const tex = vis.patch;
    for (let x = a; x <= b; x += 1) {
      const k = x - a;
      const y0 = Math.max(Math.ceil(vis.yTop), clipTop[k] + 1, 0);
      const y1 = Math.min(Math.floor(vis.yTop + tex.h * vis.scale), clipBot[k] - 1, H - 1);
      if (y0 > y1) continue;
      let u = Math.floor((x - vis.x1) * vStep);
      if (vis.mirror) u = tex.w - 1 - u;
      if (u < 0 || u >= tex.w) continue;
      const colBase = u * tex.h;
      let v = (y0 - vis.yTop) * vStep;
      for (let y = y0; y <= y1; y += 1) {
        const sv = v | 0;
        // Masked: a sprite column is mostly transparent, and `opaque` is what says which rows are
        // art. Index 0 is a real colour, so a zero test here would punch holes in every sprite.
        if (sv >= 0 && sv < tex.h && tex.opaque[colBase + sv]) {
          r.frame[y * W + x] = r.cmap.table[cmBase + tex.pixels[colBase + sv]];
          r.coverage[y * W + x] = 1;
          stats.spritePixels += 1;
        }
        v += vStep;
      }
    }
  }

  /* `R_DrawMasked`'s tail: "render any remaining masked mid textures", backwards through the
   * drawsegs as the original does. What is left here is every grate no sprite was behind, plus
   * every grate that was in FRONT of one -- which is the half that must draw over a sprite. */
  for (let i = r.drawsegs.length - 1; i >= 0; i -= 1) renderMasked(r.drawsegs[i], true);

  /* The gun, last and over everything. `view.player` is optional: the probes render a frame with
   * no player at all, and a renderer that required one could not be measured without staging a
   * whole game. */
  if (view.player) {
    drawPlayerSprite(r, view.player, stats);
    // After the gun, so the bar cuts its grip the way vanilla's does.
    drawStatusBar(r, view.player, stats);
  }

  return stats;
}

/** The 8-bit frame to RGBA, once per frame. `pal` is a `readPlaypal` entry. */
export function frameToRgba(r, pal, out) {
  const f = r.frame;
  for (let i = 0; i < W * H; i += 1) {
    const c = pal[f[i]];
    const o = i * 4;
    out[o] = (c >>> 24) & 0xFF;
    out[o + 1] = (c >>> 16) & 0xFF;
    out[o + 2] = (c >>> 8) & 0xFF;
    out[o + 3] = 0xFF;
  }
  return out;
}

/* ---- §5 sprites ------------------------------------------------------------------------------
 *
 * A sprite is a billboard, and Doom captures each actor from up to eight angles so a monster shows
 * its back when it walks away. The lump name carries the whole frame table: `TROOA1` is sprite
 * `TROO`, frame `A`, rotation 1, and `TROOA2A8` is one lump serving rotation 2 and rotation 8
 * MIRRORED -- which is why a frame table cannot be built by listing names and must be parsed.
 */

/** `R_InitSpriteDefs`: the sprite lumps between `S_START` and `S_END`, as a frame table. */
export function readSpriteDefs(wad) {
  const defs = new Map();
  for (const { name, index } of namesBetween(wad, "S_START", "S_END")) {
    if (name.length !== 6 && name.length !== 8) continue;
    const sprite = name.slice(0, 4);
    let d = defs.get(sprite);
    if (!d) { d = { frames: [] }; defs.set(sprite, d); }
    const add = (frameChar, rotChar, mirror) => {
      const f = frameChar.charCodeAt(0) - 65;
      const rot = rotChar.charCodeAt(0) - 48;
      if (f < 0 || f > 28 || rot < 0 || rot > 8) return;
      let fr = d.frames[f];
      if (!fr) {
        fr = { rotated: rot !== 0, lump: new Array(8).fill(-1),
               mirror: new Array(8).fill(false) };
        d.frames[f] = fr;
      }
      if (rot === 0) {
        fr.rotated = false;
        for (let i = 0; i < 8; i += 1) { fr.lump[i] = index; fr.mirror[i] = mirror; }
      }
      else { fr.rotated = true; fr.lump[rot - 1] = index; fr.mirror[rot - 1] = mirror; }
    };
    add(name[4], name[5], false);
    if (name.length === 8) add(name[6], name[7], true);
  }
  return defs;
}

/**
 * Which of the eight captures to draw, given where the thing is looking and where it is seen from.
 * Doom's `R_ProjectSprite`: `(viewangle - thing->angle + (ANG45/2)*9) >> 29`, which is the relative
 * angle rounded into eight 45-degree buckets with a half-bucket of bias so a bucket straddles the
 * facing direction rather than starting at it. Written here in turns rather than BAM.
 */
export function spriteRotation(thingAngleRad, viewToThingRad) {
  const rel = viewToThingRad - thingAngleRad + Math.PI / 8 + Math.PI;
  const turns = rel / (Math.PI * 2);
  return ((Math.floor(turns * 8) % 8) + 8) % 8;
}

/**
 * `mobjinfo`'s doomednum -> sprite, as data. `frame` is the spawn state's frame; `ceiling` hangs
 * the thing from its sector's ceiling instead of standing it on the floor.
 *
 * Every name here is asserted against the WAD's own sprite run by `bench/m37-doom/assets.mjs`,
 * because a misremembered four-letter name draws NOTHING and raises nothing -- the thing is simply
 * absent from the level, which looks like a level that has no monsters in it.
 */
export const THING_SPRITES = Object.freeze({
  // Monsters. `radius`/`height` are the collision box the game logic will want.
  3004: { s: "POSS", f: "A", r: 20, h: 56, hp: 20, mon: true, solid: true },
  9:    { s: "SPOS", f: "A", r: 20, h: 56, hp: 30, mon: true, solid: true },
  3001: { s: "TROO", f: "A", r: 20, h: 56, hp: 60, mon: true, solid: true },
  3002: { s: "SARG", f: "A", r: 30, h: 56, hp: 150, mon: true, solid: true },
  58:   { s: "SARG", f: "A", r: 30, h: 56, hp: 150, mon: true, shadow: true, solid: true },
  3005: { s: "HEAD", f: "A", r: 31, h: 56, hp: 400, mon: true, float: true, noGrav: true,
    solid: true },
  3003: { s: "BOSS", f: "A", r: 24, h: 64, hp: 1000, mon: true, solid: true },
  3006: { s: "SKUL", f: "A", r: 16, h: 56, hp: 100, mon: true, float: true, noGrav: true,
    solid: true },
  7:    { s: "SPID", f: "A", r: 128, h: 100, hp: 3000, mon: true, solid: true },
  16:   { s: "CYBR", f: "A", r: 40, h: 110, hp: 4000, mon: true, solid: true },
  // Keys.
  5:  { s: "BKEY", f: "A", r: 20, h: 16, pickup: true },
  6:  { s: "YKEY", f: "A", r: 20, h: 16, pickup: true },
  13: { s: "RKEY", f: "A", r: 20, h: 16, pickup: true },
  38: { s: "RSKU", f: "A", r: 20, h: 16, pickup: true },
  39: { s: "YSKU", f: "A", r: 20, h: 16, pickup: true },
  40: { s: "BSKU", f: "A", r: 20, h: 16, pickup: true },
  // Weapons and ammunition.
  2001: { s: "SHOT", f: "A", r: 20, h: 16, pickup: true },
  2002: { s: "MGUN", f: "A", r: 20, h: 16, pickup: true },
  2003: { s: "LAUN", f: "A", r: 20, h: 16, pickup: true },
  2004: { s: "PLAS", f: "A", r: 20, h: 16, pickup: true },
  2005: { s: "CSAW", f: "A", r: 20, h: 16, pickup: true },
  2006: { s: "BFUG", f: "A", r: 20, h: 16, pickup: true },
  2007: { s: "CLIP", f: "A", r: 20, h: 16, pickup: true },
  2008: { s: "SHEL", f: "A", r: 20, h: 16, pickup: true },
  2010: { s: "ROCK", f: "A", r: 20, h: 16, pickup: true },
  2046: { s: "BROK", f: "A", r: 20, h: 16, pickup: true },
  2047: { s: "CELL", f: "A", r: 20, h: 16, pickup: true },
  2048: { s: "AMMO", f: "A", r: 20, h: 16, pickup: true },
  2049: { s: "SBOX", f: "A", r: 20, h: 16, pickup: true },
  17:   { s: "CELP", f: "A", r: 20, h: 16, pickup: true },
  8:    { s: "BPAK", f: "A", r: 20, h: 16, pickup: true },
  // Health, armour and the powerups.
  2011: { s: "STIM", f: "A", r: 20, h: 16, pickup: true },
  2012: { s: "MEDI", f: "A", r: 20, h: 16, pickup: true },
  2013: { s: "SOUL", f: "A", r: 20, h: 16, pickup: true },
  2014: { s: "BON1", f: "A", r: 20, h: 16, pickup: true },
  2015: { s: "BON2", f: "A", r: 20, h: 16, pickup: true },
  2018: { s: "ARM1", f: "A", r: 20, h: 16, pickup: true },
  2019: { s: "ARM2", f: "A", r: 20, h: 16, pickup: true },
  2022: { s: "PINV", f: "A", r: 20, h: 16, pickup: true },
  2023: { s: "PSTR", f: "A", r: 20, h: 16, pickup: true },
  2024: { s: "PINS", f: "A", r: 20, h: 16, pickup: true },
  2025: { s: "SUIT", f: "A", r: 20, h: 16, pickup: true },
  2026: { s: "PMAP", f: "A", r: 20, h: 16, pickup: true },
  2045: { s: "PVIS", f: "A", r: 20, h: 16, pickup: true },
  // The barrel, which is the one decoration the game logic can destroy.
  2035: { s: "BAR1", f: "A", r: 10, h: 42, hp: 20, solid: true },
  // Lights and columns. `solid` is `MF_SOLID`: it blocks a walk.
  2028: { s: "COLU", f: "A", r: 16, h: 16, solid: true },
  30: { s: "COL1", f: "A", r: 16, h: 16, solid: true },
  31: { s: "COL2", f: "A", r: 16, h: 16, solid: true },
  32: { s: "COL3", f: "A", r: 16, h: 16, solid: true },
  33: { s: "COL4", f: "A", r: 16, h: 16, solid: true },
  36: { s: "COL5", f: "A", r: 16, h: 16, solid: true },
  37: { s: "COL6", f: "A", r: 16, h: 16, solid: true },
  34: { s: "CAND", f: "A", r: 20, h: 16 },
  35: { s: "CBRA", f: "A", r: 16, h: 16, solid: true },
  41: { s: "CEYE", f: "A", r: 16, h: 16, solid: true },
  42: { s: "FSKU", f: "A", r: 16, h: 16, solid: true },
  43: { s: "TRE1", f: "A", r: 16, h: 16, solid: true },
  44: { s: "TBLU", f: "A", r: 16, h: 16, solid: true },
  45: { s: "TGRN", f: "A", r: 16, h: 16, solid: true },
  46: { s: "TRED", f: "A", r: 16, h: 16, solid: true },
  47: { s: "SMIT", f: "A", r: 16, h: 16, solid: true },
  48: { s: "ELEC", f: "A", r: 16, h: 16, solid: true },
  54: { s: "TRE2", f: "A", r: 32, h: 16, solid: true },
  55: { s: "SMBT", f: "A", r: 16, h: 16, solid: true },
  56: { s: "SMGT", f: "A", r: 16, h: 16, solid: true },
  57: { s: "SMRT", f: "A", r: 16, h: 16, solid: true },
  // Gore hanging from a ceiling. The blocking and non-blocking copies share art.
  49: { s: "GOR1", f: "A", r: 16, h: 68, solid: true, ceiling: true },
  50: { s: "GOR2", f: "A", r: 16, h: 84, solid: true, ceiling: true },
  51: { s: "GOR3", f: "A", r: 16, h: 84, solid: true, ceiling: true },
  52: { s: "GOR4", f: "A", r: 16, h: 68, solid: true, ceiling: true },
  53: { s: "GOR5", f: "A", r: 16, h: 52, solid: true, ceiling: true },
  59: { s: "GOR2", f: "A", r: 20, h: 84, ceiling: true },
  60: { s: "GOR4", f: "A", r: 20, h: 68, ceiling: true },
  61: { s: "GOR3", f: "A", r: 20, h: 52, ceiling: true },
  62: { s: "GOR5", f: "A", r: 20, h: 52, ceiling: true },
  63: { s: "GOR1", f: "A", r: 20, h: 68, ceiling: true },
  // Corpses: the last frame of a death sequence, left on the floor.
  15: { s: "PLAY", f: "N", r: 20, h: 16 },
  18: { s: "POSS", f: "L", r: 20, h: 16 },
  19: { s: "SPOS", f: "L", r: 20, h: 16 },
  20: { s: "TROO", f: "M", r: 20, h: 16 },
  21: { s: "SARG", f: "N", r: 20, h: 16 },
  22: { s: "HEAD", f: "L", r: 20, h: 16 },
  10: { s: "PLAY", f: "W", r: 20, h: 16 },
  12: { s: "PLAY", f: "W", r: 20, h: 16 },
  // Impaled and piled remains.
  24: { s: "POL5", f: "A", r: 20, h: 16 },
  25: { s: "POL1", f: "A", r: 16, h: 16, solid: true },
  26: { s: "POL6", f: "A", r: 16, h: 16, solid: true },
  27: { s: "POL4", f: "A", r: 16, h: 16, solid: true },
  28: { s: "POL2", f: "A", r: 16, h: 16, solid: true },
  29: { s: "POL3", f: "A", r: 16, h: 16, solid: true },
});

/** The doomednums that are not things in the world: starts and teleport destinations. */
export const THING_MARKERS = Object.freeze(new Set([1, 2, 3, 4, 11, 14]));

/**
 * Where a map thing stands, as `P_SpawnMapThing` and `P_SpawnMobj` between them decide it.
 *
 * `P_SpawnMapThing` writes one of two sentinels -- `ONCEILINGZ` for an `MF_SPAWNCEILING` row and
 * `ONFLOORZ` for every other (`p_mobj.c:1056-1062`) -- and `P_SpawnMobj` resolves them against the
 * sector the thing is in, to `ceilingz - height` and `floorz` (`p_mobj.c:813-820`).
 *
 * One definition and two readers: the renderer puts a sprite's bottom here, and `makeWorld` puts
 * the solid-furniture record's `z` here. The second was a literal 0 until a missile gained a height
 * to compare it against (420).
 */
export const spawnZ = (sec, info) => (info.ceiling ? sec.ceil - info.h : sec.floor);

/**
 * What collecting a thing does, from `p_inter.c`'s `P_TouchSpecialThing`, as data.
 *
 * `THING_SPRITES` already said which things are collectable; this says what each one is FOR, which
 * is the half that was missing. A row is `{give, n, say}`: the verb, its figure, and the message
 * the real game prints, kept verbatim because it is the only feedback a player gets that a pickup
 * landed.
 *
 * `clipammo` is Doom's own `{10, 4, 20, 1}` for bullets, shells, cells and rockets, and every ammo
 * figure below is a multiple of it rather than a number typed out: a box of bullets is five clips,
 * not "50". A weapon hands over two clips in single player, which is `P_GiveWeapon`'s own
 * non-deathmatch branch.
 */
/**
 * `P_KillMobj`'s drop switch (`p_inter.c:736-757`): what a dead monster leaves on the floor.
 *
 * Four rows and no more -- every other monster drops nothing and the switch `return`s. Keyed and
 * valued by doomednum, so `PICKUPS` and `THING_SPRITES` can both read the value without a second
 * table. 3004 and 9 are in episode one; 65 and 84 are Doom II monsters and are here because the
 * table is the original's.
 */
export const DROPS = Object.freeze({
  3004: 2007,   // a zombieman leaves a clip
  9: 2001,      // a sergeant leaves his shotgun
  65: 2002,     // a chaingunner leaves his chaingun
  84: 2007,     // an SS leaves a clip
});

export const CLIP_AMMO = Object.freeze({ bull: 10, shel: 4, cell: 20, rckt: 1 });
/* `clips` is kept on the row and not only multiplied away: `MF_DROPPED` halves a ONE-clip pickup
 * and no other, so a reader of the row has to be able to tell a clip from a box of them (430). */
const ammoRow = (kind, clips, say) =>
  ({ give: "ammo", kind, clips, n: CLIP_AMMO[kind] * clips, say });
const gunRow = (slot, kind, say) => ({ give: "weapon", n: slot, kind, say });

export const PICKUPS = Object.freeze({
  // Armour. A class is not a quantity: it decides how much damage the armour absorbs.
  2018: { give: "armor", n: 100, cls: 1, say: "Picked up the armor." },
  2019: { give: "armor", n: 200, cls: 2, say: "Picked up the MegaArmor!" },
  /* The two bonuses, which are the only pickups that pass 100 without a sphere.
   *
   * `countItem` is `MF_COUNTITEM` and it is on NINE rows of this table and no others: the two
   * bonuses, the soulsphere, and the six powerups below. It is the intermission's ITEMS
   * denominator (§18) and it is nothing like "a thing a player can collect" -- ammunition, a
   * weapon, a medikit and a key are every one of them collectable and none of them counts. Taken
   * from `info.c`'s own flag words rather than inferred from what a row gives, because the set is
   * not derivable: 2013 and 2011 are both `give: "health"` and only one of them is an item. A
   * denominator guessed wider reports 14% on a level a reader has emptied. */
  2014: { give: "health", n: 1, max: 200, countItem: true, say: "Picked up a health bonus." },
  2015: { give: "armor", n: 1, max: 200, cls: 1, bonus: true, countItem: true,
          say: "Picked up an armor bonus." },
  2013: { give: "health", n: 100, max: 200, countItem: true, say: "Supercharge!" },
  2011: { give: "health", n: 10, say: "Picked up a stimpack." },
  2012: { give: "health", n: 25, say: "Picked up a medikit." },
  // Keys. Two sets of three, and a door asks for a colour rather than for which set.
  5:  { give: "key", kind: "blue", say: "Picked up a blue keycard." },
  6:  { give: "key", kind: "yellow", say: "Picked up a yellow keycard." },
  13: { give: "key", kind: "red", say: "Picked up a red keycard." },
  40: { give: "key", kind: "blue", say: "Picked up a blue skull key." },
  39: { give: "key", kind: "yellow", say: "Picked up a yellow skull key." },
  38: { give: "key", kind: "red", say: "Picked up a red skull key." },
  // Ammunition.
  2007: ammoRow("bull", 1, "Picked up a clip."),
  2048: ammoRow("bull", 5, "Picked up a box of bullets."),
  2008: ammoRow("shel", 1, "Picked up 4 shotgun shells."),
  2049: ammoRow("shel", 5, "Picked up a box of shotgun shells."),
  2010: ammoRow("rckt", 1, "Picked up a rocket."),
  2046: ammoRow("rckt", 5, "Picked up a box of rockets."),
  2047: ammoRow("cell", 1, "Picked up an energy cell."),
  17:   ammoRow("cell", 5, "Picked up an energy cell pack."),
  8:    { give: "backpack", say: "Picked up a backpack full of ammo!" },
  // Weapons, by the slot their key selects. The chainsaw shares slot 1 with the fist.
  2005: gunRow(1, null, "A chainsaw!  Find some meat!"),
  2001: gunRow(3, "shel", "You got the shotgun!"),
  2002: gunRow(4, "bull", "You got the chaingun!"),
  2003: gunRow(5, "rckt", "You got the rocket launcher!"),
  2004: gunRow(6, "cell", "You got the plasma gun!"),
  2006: gunRow(7, "cell", "You got the BFG9000!  Oh, yes."),
  // The powerups. Each is a timed effect this port does not run yet, so collecting one is
  // recorded and said, and `powerups` in the account is what says none of them does anything.
  /* `kind` is Doom's own `powertype_t` name, because `playerInSpecialSector` reads
   * `powers.ironfeet` and the row said `suit`: nothing wrote the key the sector code asks for, so
   * the radiation suit was collected, counted, and leaked on every nukage floor in the game (419).
   * One name, in one spelling, on both sides. */
  /* Every one of the six carries `MF_COUNTITEM`; see the bonuses above for why the flag is
   * transcribed per row rather than derived from `give: "power"`. */
  2022: { give: "power", kind: "invulnerability", countItem: true, say: "Invulnerability!" },
  2023: { give: "power", kind: "strength", countItem: true, say: "Berserk!" },
  2024: { give: "power", kind: "invisibility", countItem: true, say: "Partial Invisibility" },
  2025: { give: "power", kind: "ironfeet", countItem: true, say: "Radiation Shielding Suit" },
  2026: { give: "power", kind: "allmap", countItem: true, say: "Computer Area Map" },
  2045: { give: "power", kind: "infrared", countItem: true, say: "Light Amplification Visor" },
});

/** A player's ceiling for one ammo kind, which a backpack doubles. `p_inter.c`'s `maxammo`. */
export function ammoCeiling(player, kind) {
  return MAX_AMMO[kind] * (player.backpack ? 2 : 1);
}

/**
 * `doomdef.h:231-238`: how long each TIMED power lasts, in tics, at `TICRATE` 35.
 *
 * Membership is the discriminator and not a flag: `P_GivePower` answers true for anything in this
 * table however often it is taken, because it RESETS the timer. Everything not here is the
 * `if (player->powers[power]) return false; // already got it` branch, which in Doom reaches the
 * computer map alone.
 */
export const POWER_TICS = Object.freeze({
  invulnerability: 30 * TICRATE,
  invisibility: 60 * TICRATE,
  infrared: 120 * TICRATE,
  ironfeet: 60 * TICRATE,
});

/**
 * Which powers are collected and do nothing yet. Drawn and counted, so a reader is not told a lie
 * about what they picked up.
 *
 * `ironfeet` is NOT here: `playerInSpecialSector` reads it, so the radiation suit works. `strength`
 * is not here either -- it heals and arms the fist. The other four need a renderer or a map, which
 * is where they are owed.
 */
export const INERT_POWERS = Object.freeze(
  new Set(["invulnerability", "invisibility", "allmap", "infrared"]));

/**
 * `MAXHEALTH` (`p_local.h:33`).
 */
export const MAXHEALTH = 100;

/**
 * `P_GivePower` (`p_inter.c:287-331`). Returns whether the power was taken.
 *
 * Three behaviours and the port had one. A TIMED power is always taken and its clock reset; a
 * BERSERK pack is always taken and heals 100 through `P_GiveBody`; and everything else -- in Doom,
 * the computer map alone -- is REFUSED when already held, which is what leaves a second one on the
 * floor. The port granted nothing and refused nothing, so a reader could take the same sphere
 * twice and a berserk pack healed them not at all (419).
 */
function givePower(player, kind) {
  if (!player.powers) player.powers = {};
  const tics = POWER_TICS[kind];
  if (tics !== undefined) { player.powers[kind] = tics; return true; }
  if (kind === "strength") {
    // `P_GiveBody (player, 100)`, which refuses at `MAXHEALTH` and does not stop the pack working.
    if (player.health < MAXHEALTH) player.health = Math.min(MAXHEALTH, player.health + 100);
    player.powers[kind] = 1;
    return true;
  }
  if (player.powers[kind]) return false;                               // "already got it"
  player.powers[kind] = 1;
  return true;
}

/**
 * `P_PlayerThink`'s "Counters, time dependend power ups" block (`p_user.c:300-317`).
 *
 * **Strength counts UP and the other four count DOWN**, and that is not a sign error: the berserk
 * pack's number is how long ago it was taken, which the status bar uses to fade the red tint.
 * Treating it as a timer would expire a power that never expires. `allmap` has no counter at all --
 * the map stays for the level.
 */
export function tickPowers(player) {
  const pw = player.powers;
  if (!pw) return;
  if (pw.strength) pw.strength += 1;
  for (const kind of ["invulnerability", "invisibility", "infrared", "ironfeet"]) {
    if (pw[kind]) pw[kind] -= 1;
  }
}

/**
 * Collect one thing, or refuse it. Returns `{took, say}`.
 *
 * Refusal is the half that is easy to leave out and is load-bearing: Doom does NOT remove an item
 * a player cannot benefit from. A stimpack at 100 health and a clip at full ammo stay on the floor,
 * so walking over them again later works. An engine that always takes the item destroys the pickup
 * and gives nothing, which looks identical in the moment and leaves the level stripped.
 *
 * The asymmetry inside health is the original's, not a simplification. A stimpack goes through
 * `P_GiveBody`, which refuses at 100; a soulsphere and a health bonus do not, and reach 200. So
 * `max` present on a row means "this one passes 100" and its absence means "this one stops there".
 */
/**
 * `P_TouchSpecialThing` (`p_inter.c:470-700`). `dropped` is `MF_DROPPED`, which an item a monster
 * left behind carries and a mapper-placed one does not (430).
 */
export function collect(player, row, dropped = false) {
  const no = { took: false, say: "" };
  if (!row) return no;
  if (row.give === "health") {
    const cap = row.max || 100;
    if (player.health >= cap) return no;
    player.health = Math.min(cap, player.health + row.n);
    return { took: true, say: row.say };
  }
  if (row.give === "armor") {
    const cap = row.max || 200;
    if (!row.bonus && player.armor >= row.n) return no;
    if (row.bonus && player.armor >= cap) return no;
    player.armor = Math.min(cap, row.bonus ? player.armor + row.n : row.n);
    if (row.cls && (row.bonus ? player.armorClass === 0 : true)) player.armorClass = row.cls;
    return { took: true, say: row.say };
  }
  if (row.give === "ammo") {
    /* `P_GiveAmmo`'s `if (num) num *= clipammo[ammo]; else num = clipammo[ammo]/2;` -- a DROPPED
     * clip is given with `num = 0`, which means half a clip and not none (`p_inter.c:534-542`).
     * Only the clip has that branch: every other ammo pickup passes a clip count. */
    const want = dropped && row.clips === 1 ? Math.floor(CLIP_AMMO[row.kind] / 2) : row.n;
    if (player.ammo[row.kind] >= ammoCeiling(player, row.kind)) return no;
    player.ammo[row.kind] = Math.min(ammoCeiling(player, row.kind),
      player.ammo[row.kind] + want);
    return { took: true, say: row.say };
  }
  if (row.give === "weapon") {
    const had = player.weapons[row.n];
    let gave = false;
    if (row.kind) {
      // "give one clip with a dropped weapon, two clips with a found weapon" (`p_inter.c:220-226`).
      const want = CLIP_AMMO[row.kind] * (dropped ? 1 : 2);
      if (player.ammo[row.kind] < ammoCeiling(player, row.kind)) {
        player.ammo[row.kind] = Math.min(ammoCeiling(player, row.kind),
          player.ammo[row.kind] + want);
        gave = true;
      }
    }
    if (had && !gave) return no;
    player.weapons[row.n] = true;
    player.weapon = row.n;
    return { took: true, say: row.say };
  }
  if (row.give === "key") {
    if (player.keys[row.kind]) return no;
    player.keys[row.kind] = true;
    return { took: true, say: row.say };
  }
  if (row.give === "backpack") {
    if (player.backpack) return no;
    player.backpack = true;
    for (const kind of Object.keys(CLIP_AMMO)) {
      player.ammo[kind] = Math.min(ammoCeiling(player, kind),
        player.ammo[kind] + CLIP_AMMO[kind]);
    }
    return { took: true, say: row.say };
  }
  if (row.give === "power") {
    if (!givePower(player, row.kind)) return no;
    /* `if (player->readyweapon != wp_fist) player->pendingweapon = wp_fist;` -- a berserk pack puts
     * the fist in the player's hands, which is the whole point of taking one. */
    if (row.kind === "strength" && player.weapon !== 1) player.weapon = 1;
    return { took: true, say: row.say, inert: INERT_POWERS.has(row.kind) };
  }
  return no;
}

/**
 * Every collectable thing the player is standing on, collected.
 *
 * The test is Doom's own from `PIT_CheckThing`: a box of the two radii summed, not a circle, and
 * the height test uses the thing's own `h`. It runs after a move rather than inside one, because a
 * pickup is `MF_SPECIAL` and not `MF_SOLID` -- it must never refuse the step that reaches it.
 */
/** How far BELOW a toucher's feet an item may still be collected: `8*FRACUNIT` in
 *  `P_TouchSpecialThing`. It is not the mirror of the reach above, which is the toucher's whole
 *  height -- an item is collected by a body and not by a pair of feet. */
export const PICKUP_REACH_BELOW = 8;

/**
 * Where a collectable thing's feet are. A drop carries its own `z` because `dropFrom` placed it;
 * a thing from the map carries none, so it is resolved here from the sector under it.
 *
 * `spawnZ` rather than `sec.floor`, so a ceiling-hung row would answer its own height. Episode one
 * has no hanging pickup -- 0 of 34 `pickup` rows carry `ceiling` -- so that branch is unexercised
 * and said so rather than left out.
 */
export function thingZ(level, th, info) {
  if (th.z !== undefined) return th.z;
  const s = sectorAt(level, th.x, th.y);
  return s >= 0 ? spawnZ(level.sectors[s], info) : 0;
}

/**
 * `P_TouchSpecialThing`, over everything collectable the player is standing on.
 *
 * `drops` is the world's own list of items dead monsters left (430). They are NOT in
 * `level.things`: the parsed level is shared between worlds and with the renderer, so pushing one
 * there would leave a clip on the floor of every later world off the same map. A drop's `index` is
 * `-1 - k`, so a caller can tell the two origins apart without a second field.
 */
export function touchThings(level, player, drops = []) {
  const got = [];
  /* "Dead thing touching. Can happen with a sliding player corpse." -- `p_inter.c`'s own comment
   * and its own guard. A corpse keeps its momentum, so without this a dead reader's body slides
   * across the floor hoovering up everything it passes, and the pickup messages go on printing. */
  if (player.health <= 0) return got;
  for (let i = -drops.length; i < level.things.length; i += 1) {
    const th = i < 0 ? drops[-1 - i] : level.things[i];
    if (th.taken) continue;
    // A filtered thing was never spawned, so there is nothing there to pick up (407).
    if (th.absent) continue;
    const info = THING_SPRITES[th.type];
    if (!info || !info.pickup) continue;
    const reach = (info.r || 20) + player.radius;
    if (Math.abs(th.x - player.x) >= reach) continue;
    if (Math.abs(th.y - player.y) >= reach) continue;
    /* `P_TouchSpecialThing`'s FIRST test, before anything else happens:
     *
     *     delta = special->z - toucher->z;
     *     if (delta > toucher->height || delta < -8*FRACUNIT) return;   // out of reach
     *
     * This port had no vertical test at all, so a reader standing on a ledge collected what lay in
     * the pit below. Measured over three maps before this was written: E1M1's rocket launcher sits
     * at z -160 where a player at the same x/y stands at -24, and the old code collected it across
     * that 136-unit gap -- the reader never goes down for it. `bench/m37-doom/fight.mjs`'s
     * `pickupAcrossALedge` is that case.
     *
     * **The bounds are ASYMMETRIC and neither edge is the other's mirror.** Up to the toucher's
     * full height above (56 for a player) and only 8 below, because an item is collected by a body
     * and not by a pair of feet. `Math.abs(delta) > height` is the plausible wrong form and it
     * accepts an item 55 units down a hole. */
    const z = thingZ(level, th, info);
    const delta = z - player.z;
    if (delta > (player.height || PLAYER_HEIGHT) || delta < -PICKUP_REACH_BELOW) continue;
    const r = collect(player, PICKUPS[th.type], th.dropped === true);
    if (!r.took) { got.push({ index: i, type: th.type, refused: true }); continue; }
    th.taken = true;
    /* `player->itemcount++`, carried on the row the caller already has rather than left for the
     * caller to look `PICKUPS` up again -- the table is resolved two lines above and a second
     * lookup at the call site is a second place that decides what an item is (§18). */
    got.push({ index: i, type: th.type, say: r.say, inert: r.inert === true,
      countItem: PICKUPS[th.type].countItem === true,
      dropped: th.dropped === true });
  }
  return got;
}

/* ---- §6 moving through the world --------------------------------------------------------------
 *
 * `P_TryMove`. A move is not a collision test against walls: it is a test against the OPENING a
 * line leaves. Doom has no vertical geometry, so a two-sided line is passable when the gap between
 * the lower of the two ceilings and the higher of the two floors is tall enough for the thing and
 * the step up is no more than 24 -- which is the whole reason a Doom player climbs stairs without
 * a jump key and cannot climb a 25-unit ledge.
 *
 * The lines are found through the BLOCKMAP, a 128x128 grid of line lists, and not through the BSP.
 * The BSP answers "which sector is this point in"; the blockmap answers "which lines are near it".
 */

/** Doom's units. A player is 16 wide and 56 tall, and climbs 24. */
export const MAPBLOCK = 128;
export const STEP_HEIGHT = 24;
export const PLAYER_RADIUS = 16;
export const PLAYER_HEIGHT = 56;
export const VIEW_HEIGHT = 41;
/** `MAXBOB`, `0x100000` in `p_user.c:49`, which is 16 units. The CAP on the walk cycle's swing, and
 *  the reason a running player's eye does not swing twice as far as a walking one. */
export const MAXBOB = 16;

/** `FINEANGLES` and `FINEMASK`, the fine angle table's size. The bob reads it, so its size is the
 *  bob's period and not a detail. */
export const BOB_FINEANGLES = 8192;

/**
 * The bob's advance per tic: `FINEANGLES/20`, which is INTEGER division and so 409, not 409.6.
 *
 * The expression is `angle = (FINEANGLES/20*leveltime) & FINEMASK`, and writing it as a period of
 * exactly 20 tics -- `sin(2*PI*leveltime/20)` -- is the plausible simplification that is wrong.
 * 409 * 20 is 8180 and not 8192, so the cycle is 20.03 tics and the phase slips 12/8192 of a turn
 * every twenty. Over a minute of walking the two forms are a third of a cycle apart.
 */
export const BOB_PER_TIC = Math.floor(BOB_FINEANGLES / 20);

/** `4*FRACUNIT`: how far below the ceiling the eye is held. Doom clamps the eye rather than the
 *  body, so a player under a descending ceiling sees it arrive. */
export const VIEW_CEILING_GAP = 4;

/** `FRACUNIT/4`: what `deltaviewheight` gains each tic it is non-zero, which is what makes the
 *  climb back to 41 an ease rather than a ramp. */
export const DELTA_VIEW_STEP = 1 / 4;

/** `>>3` in `p_mobj.c:256` and `:306`. Both divisions are EXACT rather than truncating here:
 *  `momz` is always an integer multiple of `GRAVITY` and `VIEWHEIGHT - viewheight` is always a
 *  multiple of `DELTA_VIEW_STEP`, so the fixed-point shift loses nothing either side. Stated
 *  because a shift that truncates and a division that does not are the same line of code. */
export const VIEW_SHIFT = 8;

/**
 * The gun's sway, and it is NOT the eye's (434).
 *
 * `A_WeaponReady` (`p_pspr.c:330-333`) steps the weapon's angle by 128 a tic where `P_CalcHeight`
 * steps the eye's by `BOB_PER_TIC`'s 409. Both read the same `player->bob`, so a port sharing ONE
 * constant between them would be wrong about both: at 409 the gun would sway more than three times
 * too fast, and at 128 the stride would slow to 64 tics.
 *
 * The vertical is folded through `& (FINEANGLES/2 - 1)` before the sine is read, which is the whole
 * of the figure-eight. Two consequences, both visible: the gun dips TWICE per horizontal sweep, and
 * because the folded index only ever covers the table's first half -- sine over 0 to pi -- the
 * offset is never negative, so the gun drops from rest and never rises above it.
 */
export const WEAPON_SWAY_PER_TIC = 128;

/** `psp->sx`'s rest value is `FRACUNIT`, one unit right of centre, and not zero. */
export const WEAPON_REST_SX = 1;

/** `GRAVITY` (`p_local.h:53`), one unit of downward velocity per tic, per tic. */
export const GRAVITY = 1;
/** `FLOATSPEED` (`p_local.h:30`): what a floating monster climbs or sinks in one tic. */
export const FLOATSPEED = 4;
const ML_BLOCKING = 0x0001;
const ML_BLOCKMONSTERS = 0x0002;
/* `doomdata.h:126`. Read only by `fireLine`'s monster gate: `P_UseSpecialLine`
 * (`p_switch.c:299-302`) refuses a non-player at a line carrying it, so a monster cannot walk a
 * reader's secret door open from the other side (411). */
const ML_SECRET = 0x0020;

/** Which side of a line a point is on. Doom's `P_PointOnLineSide`, the 2D form of `pointOnSide`. */
export function pointOnLineSide(level, line, x, y) {
  const x1 = level.vertX[line.v1], y1 = level.vertY[line.v1];
  const dx = level.vertX[line.v2] - x1, dy = level.vertY[line.v2] - y1;
  if (dx === 0) return x <= x1 ? (dy > 0 ? 1 : 0) : (dy > 0 ? 0 : 1);
  if (dy === 0) return y <= y1 ? (dx < 0 ? 1 : 0) : (dx < 0 ? 0 : 1);
  return (y - y1) * dx < dy * (x - x1) ? 0 : 1;
}

/**
 * `P_BoxOnLineSide`: 0, 1, or -1 for a box the line crosses. -1 is the answer that matters -- it is
 * the only one that makes the line a candidate for a collision.
 */
export function boxOnLineSide(level, line, left, right, bottom, top) {
  const x1 = level.vertX[line.v1], y1 = level.vertY[line.v1];
  const dx = level.vertX[line.v2] - x1, dy = level.vertY[line.v2] - y1;
  let p1, p2;
  if (dy === 0) {                                  // horizontal
    p1 = top > y1 ? 1 : 0;
    p2 = bottom > y1 ? 1 : 0;
    if (dx < 0) { p1 ^= 1; p2 ^= 1; }
  } else if (dx === 0) {                           // vertical
    p1 = right < x1 ? 1 : 0;
    p2 = left < x1 ? 1 : 0;
    if (dy < 0) { p1 ^= 1; p2 ^= 1; }
  } else if ((dy / dx) > 0) {                      // the two diagonals take opposite corners
    p1 = pointOnLineSide(level, line, left, top);
    p2 = pointOnLineSide(level, line, right, bottom);
  } else {
    p1 = pointOnLineSide(level, line, right, top);
    p2 = pointOnLineSide(level, line, left, bottom);
  }
  return p1 === p2 ? p1 : -1;
}

/** Every line whose blockmap cell the box touches, each visited once. Doom's `validcount`. */
export function linesNear(level, left, right, bottom, top, seen) {
  const bm = level.blockmap;
  const out = [];
  if (!bm) return out;
  const dv = new DataView(bm.bytes.buffer, bm.bytes.byteOffset, bm.bytes.byteLength);
  const xl = Math.floor((left - bm.originX) / MAPBLOCK);
  const xh = Math.floor((right - bm.originX) / MAPBLOCK);
  const yl = Math.floor((bottom - bm.originY) / MAPBLOCK);
  const yh = Math.floor((top - bm.originY) / MAPBLOCK);
  for (let by = Math.max(0, yl); by <= Math.min(bm.rows - 1, yh); by += 1) {
    for (let bx = Math.max(0, xl); bx <= Math.min(bm.cols - 1, xh); bx += 1) {
      // The offset table is in SHORTS from the start of the lump, not in bytes.
      const off = dv.getUint16((4 + by * bm.cols + bx) * 2, true);
      let at = off * 2;
      // Each list opens with a 0 entry that is not a line, and closes with -1.
      if (at + 2 <= bm.bytes.length && dv.getInt16(at, true) === 0) at += 2;
      for (; at + 2 <= bm.bytes.length; at += 2) {
        const n = dv.getInt16(at, true);
        if (n === -1) break;
        if (n < 0 || n >= level.lines.length || seen.has(n)) continue;
        seen.add(n);
        out.push(n);
      }
    }
  }
  return out;
}

/**
 * `P_LineOpening`: the gap a two-sided line leaves, as the engine sees it. `lowFloor` is the LOWER
 * of the two floors and is what a drop-off is measured against -- a monster will not walk off a
 * ledge, and that is this field and not `bottom`.
 */
export function lineOpening(level, line) {
  const fs = level.sectors[level.sides[line.right].sector];
  const bs = line.left >= 0 ? level.sectors[level.sides[line.left].sector] : null;
  if (!bs) return null;
  return {
    top: Math.min(fs.ceil, bs.ceil),
    bottom: Math.max(fs.floor, bs.floor),
    lowFloor: Math.min(fs.floor, bs.floor),
  };
}

/**
 * `PIT_CheckThing`'s solid case: which thing, if any, stops a thing of this size standing here?
 *
 *     blockdist = thing->radius + tmthing->radius;
 *     if ( abs(thing->x - tmx) >= blockdist || abs(thing->y - tmy) >= blockdist )
 *         return true;                      // didn't hit it
 *     if (thing == tmthing) return true;    // don't clip against self
 *     ...
 *     return !(thing->flags & MF_SOLID);
 *
 * A BOX of the two radii summed and not a circle, which is Doom's own test everywhere -- the same
 * shape `touchThings` already uses for a pickup.
 *
 * **An item is not solid and must never refuse a step.** `MF_SPECIAL` without `MF_SOLID` returns
 * `!solid`, so a clip on the floor is walked over. **A corpse is not solid either**: `P_KillMobj`
 * clears `MF_SOLID` (`p_inter.c:694`), so a dead monster stops blocking the moment it dies and a
 * player can walk over the bodies.
 *
 * The three sources are the blockmap's one list split by where this port keeps them: the monsters,
 * the solid map decorations, and the player. The player is in Doom's blockmap like anything else,
 * which is why a monster cannot walk through one.
 */
export function blockingThing(world, thing, x, y) {
  const lists = [world.mobjs, world.solids];
  for (const list of lists) {
    if (!list) continue;
    for (const other of list) {
      if (other === thing || !other) continue;
      if (!other.solid) continue;
      const blockdist = other.radius + thing.radius;
      if (Math.abs(other.x - x) >= blockdist) continue;
      if (Math.abs(other.y - y) >= blockdist) continue;
      return other;
    }
  }
  const p = world.player;
  if (p && p !== thing && p.health > 0) {
    const blockdist = p.radius + thing.radius;
    if (Math.abs(p.x - x) < blockdist && Math.abs(p.y - y) < blockdist) return p;
  }
  return null;
}

/**
 * `P_CheckPosition`: may a thing of this size stand here, and what are the floor and ceiling it
 * would stand between? It answers the geometry, never the move -- `tryMove` holds the step rule.
 */
export function checkPosition(level, thing, x, y, world = null) {
  const sec = sectorAt(level, x, y);
  if (sec < 0) return null;
  const res = {
    floorZ: level.sectors[sec].floor,
    ceilZ: level.sectors[sec].ceil,
    dropoffZ: level.sectors[sec].floor,
    sector: sec,
    blockedBy: -1,
    blockedByThing: null,
  };
  /* `P_CheckPosition` walks the blockmap's THING lists before its line lists, and this port had no
   * thing pass at all: a player walked through every monster, every barrel and every column, and a
   * monster walked through another monster, so a corridor full of imps was empty floor (408).
   *
   * `world` is optional and `null` means no thing clipping, which is what a rig measuring pure
   * line geometry wants. It is a separate argument rather than read off `thing` because the
   * mover is one of the things in the list and must not clip against itself. */
  if (world) {
    const hit = blockingThing(world, thing, x, y);
    if (hit) { res.blockedByThing = hit; return res; }
  }
  const r = thing.radius;
  const seen = new Set();
  for (const li of linesNear(level, x - r, x + r, y - r, y + r, seen)) {
    const line = level.lines[li];
    /**
     * `PIT_CheckLine` rejects on the LINE'S own bounding box before it asks which side the thing's
     * box is on, and the order is not an optimisation.
     *
     * `boxOnLineSide` answers about the INFINITE line, not the segment. A wall 20 units away whose
     * extension happens to cross the player's box answers -1 and becomes a collision -- so without
     * this test a player is walled in by lines they are nowhere near. Measured on E1M1: 300
     * reachable cells over 12 of 182 sectors, bounded entirely by one-sided lines the player was
     * never touching, with the nearest line special more than 200 units outside the region. It
     * reads exactly like a map that needs a door, which is where the search went.
     */
    const lx1 = level.vertX[line.v1], ly1 = level.vertY[line.v1];
    const lx2 = level.vertX[line.v2], ly2 = level.vertY[line.v2];
    if (x + r <= Math.min(lx1, lx2) || x - r >= Math.max(lx1, lx2)
      || y + r <= Math.min(ly1, ly2) || y - r >= Math.max(ly1, ly2)) continue;
    if (boxOnLineSide(level, line, x - r, x + r, y - r, y + r) !== -1) continue;
    const open = lineOpening(level, line);
    if (!open || (line.flags & ML_BLOCKING)
      || (thing.monster && (line.flags & ML_BLOCKMONSTERS))) {
      res.blockedBy = li;
      return res;
    }
    if (open.top < res.ceilZ) res.ceilZ = open.top;
    if (open.bottom > res.floorZ) res.floorZ = open.bottom;
    if (open.lowFloor < res.dropoffZ) res.dropoffZ = open.lowFloor;
    /* `PIT_CheckLine`: "if contacted a special line, add it to the list". AFTER the blocking
     * tests, so a one-sided line and an explicitly blocking one are never on it, and BEFORE the
     * move is decided -- a shut door is a two-sided line whose opening is zero, so it goes on this
     * list and is then refused for its height. That is exactly how `P_Move` gets a door to open
     * (411). */
    if (line.special) (res.spechit || (res.spechit = [])).push(li);
  }
  return res;
}

/**
 * `P_TryMove`: the four refusals, each separate, because "it did not move" is not a diagnosis.
 * `why` names which one fired, so a probe can assert that a 25-unit ledge refuses for its HEIGHT
 * and not because a line happened to be marked impassable.
 */
export function tryMove(level, thing, x, y, world = null) {
  const pos = checkPosition(level, thing, x, y, world);
  if (!pos) return { ok: false, why: "void" };
  if (pos.blockedByThing) return { ok: false, why: "thing", thing: pos.blockedByThing };
  if (pos.blockedBy >= 0) return { ok: false, why: "line", line: pos.blockedBy };
  /* `spechit` RIDES EVERY REFUSAL, because `P_Move` reads it after `P_TryMove` returns false.
   * Dropping it on the refusing paths is the same defect as never collecting it. */
  const spechit = pos.spechit || null;
  if (pos.ceilZ - pos.floorZ < thing.height) return { ok: false, why: "too-low", pos, spechit };
  if (pos.ceilZ - thing.z < thing.height) return { ok: false, why: "headroom", pos, spechit };
  if (pos.floorZ - thing.z > STEP_HEIGHT) return { ok: false, why: "step", pos, spechit };
  if (!thing.float && !thing.dropoff && pos.floorZ - pos.dropoffZ > STEP_HEIGHT) {
    return { ok: false, why: "dropoff", pos, spechit };
  }
  thing.x = x;
  thing.y = y;
  /* **`P_TryMove` does not touch `thing->z`** (`p_map.c:450-517`): it writes the floor and the
   * ceiling it found and leaves the height to `P_ZMovement`, which runs once a tic. Assigning the
   * new floor here is what made every step a teleport -- a player walking off a ledge arrived at
   * the bottom in the same tic, a monster over a pit stood on the air above it, and nothing in the
   * game ever fell (431). */
  thing.floorZ = pos.floorZ;
  thing.ceilZ = pos.ceilZ;
  thing.sector = pos.sector;
  return { ok: true, pos };
}

/**
 * `P_SlideMove`, in the form the original uses for the player: try the whole move, then the two
 * axes separately. Doom's own slide projects the move onto the wall; trying x then y gives the same
 * felt result for an axis-aligned level and needs no intersection maths.
 *
 * Without it a wall taken at an angle stops a player dead, which is the single most noticeable
 * difference between a Doom that feels right and one that does not.
 */
export function slideMove(level, thing, dx, dy, world = null) {
  if (tryMove(level, thing, thing.x + dx, thing.y + dy, world).ok) return "full";
  if (dx !== 0 && tryMove(level, thing, thing.x + dx, thing.y, world).ok) return "x";
  if (dy !== 0 && tryMove(level, thing, thing.x, thing.y + dy, world).ok) return "y";
  return "none";
}

/** A player, placed at the map's own start. */
export function spawnPlayer(level) {
  const sec = sectorAt(level, level.spawn.x, level.spawn.y);
  return {
    x: level.spawn.x,
    y: level.spawn.y,
    z: sec >= 0 ? level.sectors[sec].floor : 0,
    angle: level.spawn.angle * Math.PI / 180,
    radius: PLAYER_RADIUS,
    height: PLAYER_HEIGHT,
    floorZ: sec >= 0 ? level.sectors[sec].floor : 0,
    ceilZ: sec >= 0 ? level.sectors[sec].ceil : 0,
    sector: sec,
    monster: false,
    float: false,
    // The vertical velocity `P_ZMovement` integrates. Zero and not absent: the thinker's gate is
    // `z !== floorZ || momz`, and `undefined` is falsy there but arithmetic on it is NaN (431).
    momz: 0,
    /**
     * `MF_DROPOFF`, which `MT_PLAYER` carries and a monster does not. The dropoff rule is what
     * stops a monster walking off a ledge; applying it to the player stops the player too, and the
     * symptom is not a refused step -- it is a sealed map. Measured on E1M1: 300 reachable cells
     * across 12 of 182 sectors with no special line at all within 200 units, so there was nothing
     * open and the door code looked like the thing that was broken.
     */
    dropoff: true,
    /* What the player carries. Doom's `P_SetupLevel` starts a player on 100 health, no armour, the
     * fist and the pistol, and 50 bullets -- `MT_PLAYER`'s own defaults, not a choice made here.
     * `weapons` is indexed by Doom's own slot numbers, so slot 0 is unused and the row a key names
     * is the row the key says. */
    health: 100,
    armor: 0,
    armorClass: 0,
    weapon: 2,
    weapons: [false, true, true, false, false, false, false, false],
    /* The gun's own little state machine, separate from the mobj one for `p_pspr.c`'s reason: a
     * weapon's frames are not a thing's frames and the flash is a different lump again. */
    gunFrame: "A",
    fireTics: 0,
    /* `player->refire`: how many shots into the current burst. `A_ReFire` increments it and
     * releasing the trigger zeroes it, and `P_GunShot` reads it as `accurate = !refire` (401). */
    refire: 0,
    flashTics: 0,
    /* The velocity `P_Thrust` adds to and `P_XYMovement` spends. Zero is standing still; it is on
     * the player rather than in the world because a monster has its own and the two never
     * interact. */
    momx: 0,
    momy: 0,
    /* `P_CalcHeight`'s three fields (`p_user.c:76-143`, 433). `viewheight` is where the eye sits
     * above `z` and is NOT a constant: a step up lowers it and it climbs back. `deltaviewheight` is
     * that climb, in units a tic, and it is the only field with a self-restarting guard. `bob` is
     * the squared speed the walk cycle's amplitude comes off, which `P_CalcHeight` computes even in
     * mid-air because the GUN swings from it. `viewz` is their sum and the renderer's one eye. */
    viewheight: VIEW_HEIGHT,
    deltaviewheight: 0,
    bob: 0,
    viewz: 0,
    /* `pspdef_t`'s `sx`/`sy` (`p_pspr.h`), which `A_WeaponReady` writes and `R_DrawPSprite` reads
     * (434). They are the WEAPON's offsets and not the eye's: the gun sways at its own rate off
     * the same `bob`. `psy` is held as a DELTA from this port's own psprite origin rather than
     * from vanilla's `WEAPONTOP`, which assumes a 168-row view. */
    psx: WEAPON_REST_SX,
    psy: 0,
    /* `player->mo->reactiontime`, which on a PLAYER means only one thing: the 18 tics after a
     * teleport during which `P_PlayerThink` skips `P_MovePlayer` entirely (`p_user.c:245-251`,
     * 416). A monster's field of the same name is its wake delay, and the two never meet. */
    reaction: 0,
    /* `player->powers[]`, keyed by `powertype_t`'s own names. Written by `givePower` and counted
     * by `tickPowers`; `playerInSpecialSector` is the one reader with an effect so far (419). */
    powers: {},
    ammo: { bull: 50, shel: 0, rckt: 0, cell: 0 },
    keys: { blue: false, yellow: false, red: false },
    backpack: false,
  };
}

/** Doom's own per-type ammo ceilings, `p_inter.c` `maxammo`, doubled by a backpack. */
export const MAX_AMMO = Object.freeze({ bull: 200, shel: 50, rckt: 50, cell: 300 });

/* ---- §7 doors, lifts and switches -------------------------------------------------------------
 *
 * Doom has no scripting. A level's behaviour is a NUMBER on a linedef, and the engine switches on
 * it. `P_CrossSpecialLine` and `P_UseSpecialLine` between them are about 140 cases, and the shape
 * repeats: each is a trigger (walk over it, use it, shoot it), a verb on a sector (raise the floor,
 * open the ceiling), a target (this line's own back sector, or every sector with this tag), and a
 * reusability (once, or every time).
 *
 * Written here as DATA and not as a switch, because the four fields are the whole of it and a table
 * makes the next special a row rather than a branch. The engine's own switch is a switch only
 * because C has no table literal worth using.
 *
 * Doom's clock is 35 tics a second, and every speed below is units per tic. The numbers are the
 * original's: a door moves 2, a lift 4, a floor 1, and a turbo door 8.
 */

const VDOORSPEED = 2;
const VDOORWAIT = 150;

/** `35*30` (`p_doors.c:144`): `close30ThenOpen` waits thirty SECONDS shut, not `VDOORWAIT`'s four.
 *  Written as the original's product rather than as 1050, because the two factors are the tic rate
 *  and the seconds and a single figure hides which of them a change was about. */
const CLOSE30_WAIT = 35 * 30;
const PLATSPEED = 4;
const PLATWAIT = 105;
const FLOORSPEED = 1;

/** The trigger that fires a special. */
export const TRIG = Object.freeze({ WALK: "walk", USE: "use", SHOOT: "shoot" });

/**
 * One row per linedef special this engine honours. `verb` names the thinker, `target` says which
 * sectors it acts on, `once` is whether the line is spent after firing.
 *
 * `self` targets the line's OWN back sector and takes no tag; `tag` targets every sector carrying
 * the line's tag. Getting that wrong is the classic "the door across the map opened instead"
 * defect, and the two are not interchangeable: a manual door has no tag at all.
 */
/* One constructor per verb, so a row states only what DIFFERS from its verb's defaults. The table
 * was 69 rows each spelling `verb`, `target`, `once` and `speed` in full, which ran past 100
 * columns and buried the thing a reader actually compares -- one special against the next.
 *
 * `speed` IS a default and not a constant: eighteen `floor` rows run at `FLOORSPEED * 4`, so they
 * pass it in the trailing object and the spread overrides. Worth stating because the value is an
 * EXPRESSION, and two attempts at this table silently truncated it to `FLOORSPEED` -- the rows then
 * differ by a factor of four in how fast a floor moves, which nothing but watching one would show.
 *
 * Each helper freezes its row, so the table is frozen all the way down. */
const door = (kind, trig, target, once, extra = {}) =>
  Object.freeze({ verb: "door", kind, trig, target, once, speed: VDOORSPEED, ...extra });
const plat = (kind, trig, target, once, extra = {}) =>
  Object.freeze({ verb: "plat", kind, trig, target, once, speed: PLATSPEED, ...extra });
const floor = (kind, trig, target, once, extra = {}) =>
  Object.freeze({ verb: "floor", kind, trig, target, once, speed: FLOORSPEED, ...extra });
/* No `kind`: there is one stair thinker and the step height is the variable, so a `kind` parameter
 * would be a slot every caller fills with the same thing.
 *
 * **`build8` and `turbo16` are a pair and the step does not imply the speed by accident**: the
 * switch in `EV_BuildStairs` (`p_floor.c:490-500`) sets `FLOORSPEED/4` with an 8-unit riser and
 * `FLOORSPEED*4` with 16, a factor of SIXTEEN between them. The default here was plain
 * `FLOORSPEED`, so E1M3's staircase rose four times too fast as well as being one step high. */
const STAIR_SPEED = Object.freeze({ 8: FLOORSPEED / 4, 16: FLOORSPEED * 4 });

/** `8*FRACUNIT`, the lip `turboLower` leaves above the highest surrounding floor
 *  (`p_floor.c:314`). Applied only when the destination differs from the sector's own floor. */
export const TURBO_LOWER_LIP = 8;
const stairs = (trig, target, once, extra = {}) =>
  Object.freeze({
    verb: "stairs", trig, target, once,
    speed: STAIR_SPEED[extra.step || 8], ...extra,
  });
/* `exitTo` and not `exit`, which is a global in some hosts and shadowing it reads as a bug. */
const exitTo = (trig, target, once, extra = {}) =>
  Object.freeze({ verb: "exit", trig, target, once, ...extra });
/* `target: "none"` because `EV_Teleport` acts on a THING and not on a sector: the tag names where
 * the destination marker stands, which is a lookup and not a thinker. A row declaring `tag` here
 * would be refused by `targetsOf` on a map whose destination sector has no other special. */
/* `EV_StopPlat`. No `target`, because it acts on the THINKERS with a tag and not on sectors -- a
 * row declaring `tag` would be refused by `targetsOf` wherever those sectors carry no other
 * special, which is most of them. */
const stop = (trig, once, extra = {}) =>
  Object.freeze({ verb: "stop", trig, target: "none", once, ...extra });

const teleport = (trig, once, extra = {}) =>
  Object.freeze({ verb: "teleport", trig, target: "none", once, ...extra });

/* `p_lights.c`'s three line functions, as rows. `bright` is `EV_LightTurnOn`'s second argument and
 * 0 is its "search for the brightest neighbour" sentinel, so it is spelled rather than omitted --
 * an absent key and a zero are the same thing to that function and must not be to a reader. */
const light = (kind, trig, once, extra = {}) =>
  Object.freeze({ verb: "light", kind, trig, target: "tag", once, ...extra });

export const LINE_SPECIALS = Object.freeze({
  1:    door("openWaitClose", TRIG.USE, "self", false, { monster: true }),
  26:   door("openWaitClose", TRIG.USE, "self", false, { key: "blue" }),
  27:   door("openWaitClose", TRIG.USE, "self", false, { key: "yellow" }),
  28:   door("openWaitClose", TRIG.USE, "self", false, { key: "red" }),
  31:   door("open", TRIG.USE, "self", true),
  32:   door("open", TRIG.USE, "self", true, { key: "blue" }),
  33:   door("open", TRIG.USE, "self", true, { key: "red" }),
  34:   door("open", TRIG.USE, "self", true, { key: "yellow" }),
  117:  door("openWaitClose", TRIG.USE, "self", false, { speed: VDOORSPEED * 4 }),
  118:  door("open", TRIG.USE, "self", true, { speed: VDOORSPEED * 4 }),
  // Tagged doors, by walking over and by using.
  2:    door("open", TRIG.WALK, "tag", true),
  3:    door("close", TRIG.WALK, "tag", true),
  4:    door("openWaitClose", TRIG.WALK, "tag", true, { monster: true }),
  16:   door("closeWaitOpen", TRIG.WALK, "tag", true),
  29:   door("openWaitClose", TRIG.USE, "tag", true),
  42:   door("close", TRIG.USE, "tag", false),
  50:   door("close", TRIG.USE, "tag", true),
  61:   door("open", TRIG.USE, "tag", false),
  63:   door("openWaitClose", TRIG.USE, "tag", false),
  75:   door("close", TRIG.WALK, "tag", false),
  76:   door("closeWaitOpen", TRIG.WALK, "tag", false),
  86:   door("open", TRIG.WALK, "tag", false),
  90:   door("openWaitClose", TRIG.WALK, "tag", false),
  103:  door("open", TRIG.USE, "tag", true),
  /* The blazing doors, four times `VDOORSPEED` (`p_doors.c:195-215`). **`blazeRaise` is
   * `openWaitClose` and `blazeOpen` is `open`**, and the two were crossed over on 113 and 114: 113
   * is `blazeClose` and was an `openWaitClose`, and 114 is `blazeRaise` and was an `open`. E1M5
   * carries a 114, so a door the episode uses waited at the top for ever. 107, 110, 115 and 116
   * were absent; 107 is used once, on E1M6. */
  105:  door("openWaitClose", TRIG.WALK, "tag", false, { speed: VDOORSPEED * 4 }),
  106:  door("open", TRIG.WALK, "tag", false, { speed: VDOORSPEED * 4 }),
  107:  door("close", TRIG.WALK, "tag", false, { speed: VDOORSPEED * 4 }),
  108:  door("openWaitClose", TRIG.WALK, "tag", true, { speed: VDOORSPEED * 4 }),
  109:  door("open", TRIG.WALK, "tag", true, { speed: VDOORSPEED * 4 }),
  110:  door("close", TRIG.WALK, "tag", true, { speed: VDOORSPEED * 4 }),
  111:  door("openWaitClose", TRIG.USE, "tag", true, { speed: VDOORSPEED * 4 }),
  112:  door("open", TRIG.USE, "tag", true, { speed: VDOORSPEED * 4 }),
  113:  door("close", TRIG.USE, "tag", true, { speed: VDOORSPEED * 4 }),
  114:  door("openWaitClose", TRIG.USE, "tag", false, { speed: VDOORSPEED * 4 }),
  115:  door("open", TRIG.USE, "tag", false, { speed: VDOORSPEED * 4 }),
  116:  door("close", TRIG.USE, "tag", false, { speed: VDOORSPEED * 4 }),

  /* The locked SWITCH doors, `EV_DoLockedDoor` (`p_doors.c:300-350`). 133/135/137 are one-shot
   * (`P_ChangeSwitchTexture(line, 0)`, `p_switch.c:497-507`) and 99/134/136 repeatable
   * (`..., 1`, `:628-636`). All six are `blazeOpen`, so they open at four times the speed and do
   * not come back. E1M6 carries a 133, which was a blue key switch that did nothing. */
  99:   door("open", TRIG.USE, "tag", false, { key: "blue", speed: VDOORSPEED * 4 }),
  133:  door("open", TRIG.USE, "tag", true,
    { key: "blue", speed: VDOORSPEED * 4 }),
  134:  door("open", TRIG.USE, "tag", false, { key: "red", speed: VDOORSPEED * 4 }),
  135:  door("open", TRIG.USE, "tag", true, { key: "red", speed: VDOORSPEED * 4 }),
  136:  door("open", TRIG.USE, "tag", false, { key: "yellow", speed: VDOORSPEED * 4 }),
  137:  door("open", TRIG.USE, "tag", true, { key: "yellow", speed: VDOORSPEED * 4 }),
  // Lifts: down to the lowest surrounding floor, wait, come back.
  10:   plat("downWaitUp", TRIG.WALK, "tag", true, { monster: true }),
  21:   plat("downWaitUp", TRIG.USE, "tag", true),
  88:   plat("downWaitUp", TRIG.WALK, "tag", false, { monster: true }),

  /* The perpetual lift and its stop (`p_spec.c:682-686`, `:709-712`, `:900-903`, `:918-921`). 53 is
   * W1 and 87 WR; 54 is W1 and 89 WR. E1M7 carries one 53 and no stop, so the stop's half of the
   * pair is exercised by planting it -- a table written from the original and not from this WAD. */
  53:   plat("perpetualRaise", TRIG.WALK, "tag", true),
  87:   plat("perpetualRaise", TRIG.WALK, "tag", false),
  54:   stop(TRIG.WALK, true),
  89:   stop(TRIG.WALK, false),
  62:   plat("downWaitUp", TRIG.USE, "tag", false),
  120:  plat("downWaitUp", TRIG.WALK, "tag", false, { speed: PLATSPEED * 2 }),
  121:  plat("downWaitUp", TRIG.WALK, "tag", true, { speed: PLATSPEED * 2 }),
  122:  plat("downWaitUp", TRIG.USE, "tag", true, { speed: PLATSPEED * 2 }),
  123:  plat("downWaitUp", TRIG.USE, "tag", false, { speed: PLATSPEED * 2 }),
  // Floors. `raiseToNextHigher` is the stair-step lift every Doom player knows as "the floor rose".
  5:    floor("raiseToLowestCeiling", TRIG.WALK, "tag", true),
  19:   floor("lowerToHighestFloor", TRIG.WALK, "tag", true),
  /* `raiseToNearestAndChange`, the four specials that use it (`p_switch.c:383-387`,
   * `p_spec.c:615-617`, `p_spec.c:892-895`, `p_spec.c:994-996`). 22 was a `floor` row here --
   * `raiseToNextHigher` at a floor's full speed, with no texture copy and no clearing of the
   * sector's special -- so a damaging floor raised by it went on damaging. It is a PLAT in the
   * original and half a lift's speed, and the verb matters beyond the number: a plat's arrival is
   * `T_PlatRaise`'s and a floor's is `T_MoveFloor`'s. */
  20:   plat("raiseToNearestAndChange", TRIG.USE, "tag", true, { speed: PLATSPEED / 2 }),
  22:   plat("raiseToNearestAndChange", TRIG.WALK, "tag", true, { speed: PLATSPEED / 2 }),
  47:   plat("raiseToNearestAndChange", TRIG.SHOOT, "tag", true, { speed: PLATSPEED / 2 }),
  95:   plat("raiseToNearestAndChange", TRIG.WALK, "tag", false, { speed: PLATSPEED / 2 }),
  23:   floor("lowerToLowestFloor", TRIG.USE, "tag", true),
  36:   floor("turboLower", TRIG.WALK, "tag", true, { speed: FLOORSPEED * 4 }),
  37:   floor("lowerToLowestFloor", TRIG.WALK, "tag", true),
  38:   floor("lowerToLowestFloor", TRIG.WALK, "tag", true),
  45:   floor("lowerToHighestFloor", TRIG.USE, "tag", false),
  58:   floor("raiseBy", TRIG.WALK, "tag", true, { by: 24 }),
  59:   floor("raiseBy", TRIG.WALK, "tag", true, { by: 24 }),
  60:   floor("lowerToLowestFloor", TRIG.USE, "tag", false),
  64:   floor("raiseToLowestCeiling", TRIG.USE, "tag", false),
  69:   floor("raiseToNextHigher", TRIG.USE, "tag", false),
  70:   floor("turboLower", TRIG.USE, "tag", false, { speed: FLOORSPEED * 4 }),
  71:   floor("turboLower", TRIG.USE, "tag", true, { speed: FLOORSPEED * 4 }),
  82:   floor("lowerToLowestFloor", TRIG.WALK, "tag", false),
  91:   floor("raiseToLowestCeiling", TRIG.WALK, "tag", false),
  92:   floor("raiseBy", TRIG.WALK, "tag", false, { by: 24 }),
  98:   floor("turboLower", TRIG.WALK, "tag", false, { speed: FLOORSPEED * 4 }),
  101:  floor("raiseToLowestCeiling", TRIG.USE, "tag", true),
  102:  floor("lowerToHighestFloor", TRIG.USE, "tag", true),
  119:  floor("raiseToNextHigher", TRIG.WALK, "tag", true),
  128:  floor("raiseToNextHigher", TRIG.WALK, "tag", false),
  // Stairs, and the level exit.
  /* `P_ShootSpecialLine` (`p_spec.c:1264-1302`): the three specials a BULLET fires. Episode one
   * uses 46 and uses it four times, all on E1M9, so for a milestone those four switches could not
   * be thrown by any means and the map could not be finished. 24 is written from the table beside
   * it; 47 is owed, because `raiseToNearestAndChange` does not exist here yet and a row pointing at
   * a verb this engine lacks would be a special that reports success and does nothing. */
  24:   floor("raiseToLowestCeiling", TRIG.SHOOT, "tag", true),
  46:   door("open", TRIG.SHOOT, "tag", false),
  8:    stairs(TRIG.WALK, "tag", true, { step: 8 }),
  7:    stairs(TRIG.USE, "tag", true, { step: 8 }),
  /* `turbo16`. Episode one uses neither, which is why they are written from `p_spec.c`'s table
   * (`p_spec.c:1124-1130`, `p_spec.c:1247-1253`) and not from a map: a row absent because this WAD
   * does not reach it is a hole the next WAD finds. */
  100:  stairs(TRIG.WALK, "tag", true, { step: 16 }),
  127:  stairs(TRIG.USE, "tag", true, { step: 16 }),
  11:   exitTo(TRIG.USE, "none", true),
  51:   exitTo(TRIG.USE, "none", true, { secret: true }),
  52:   exitTo(TRIG.WALK, "none", true),
  124:  exitTo(TRIG.WALK, "none", true, { secret: true }),
  /* Teleporters (`p_spec.c:658-662`, `:766-772`, `:904-907`, `:934-938`). Four rows and two axes:
   * once or repeatable, and whether a player may use it. `monsterOnly` is `if (!thing->player)`
   * and is NOT the inverse of `monster` -- `monster` says a monster MAY fire a line a player also
   * can, this says a player may not. Both appear on 125 and 126 for that reason. */
  39:   teleport(TRIG.WALK, true, { monster: true }),
  97:   teleport(TRIG.WALK, false, { monster: true }),
  125:  teleport(TRIG.WALK, true, { monster: true, monsterOnly: true }),
  126:  teleport(TRIG.WALK, false, { monster: true, monsterOnly: true }),

  /* The light lines (426). `p_spec.c:585-605`, `:634-636`, `:718-720`, `:817-829` and
   * `p_switch.c:638-647`. Eleven of the episode's uses are 48, which is a scroller and not a
   * light; these five are what it has: 12 once, 13 once, 104 once and 138 once, plus 17's single
   * use. `35`, `79`, `80`, `81` and `139` are unused in episode one and are here because the
   * table is the original's and not this WAD's -- an unimplemented special is silent, and silence
   * is what every clause in `bench/m37-doom/specials.mjs` exists to refuse. */
  12:   light("on", TRIG.WALK, true, { bright: 0 }),
  13:   light("on", TRIG.WALK, true, { bright: 255 }),
  17:   light("strobe", TRIG.WALK, true),
  35:   light("on", TRIG.WALK, true, { bright: 35 }),
  79:   light("on", TRIG.WALK, false, { bright: 35 }),
  80:   light("on", TRIG.WALK, false, { bright: 0 }),
  81:   light("on", TRIG.WALK, false, { bright: 255 }),
  104:  light("off", TRIG.WALK, true),
  138:  light("on", TRIG.USE, false, { bright: 255 }),
  139:  light("on", TRIG.USE, false, { bright: 35 }),
});

/** Which key a locked special wants, by its line special. Read from the same table, once. */
export function keyFor(special) {
  const row = LINE_SPECIALS[special];
  return row && row.key ? row.key : null;
}

/* ---- what the surrounding sectors say ------------------------------------------------------ */

/** The two-sided lines of a sector, as the sector's own boundary. Built once, at load. */
export function sectorLines(level) {
  const by = new Map();
  for (let i = 0; i < level.lines.length; i += 1) {
    const L = level.lines[i];
    for (const sideIndex of [L.right, L.left]) {
      if (sideIndex < 0) continue;
      const s = level.sides[sideIndex].sector;
      let list = by.get(s);
      if (!list) { list = []; by.set(s, list); }
      list.push(i);
    }
  }
  return by;
}

/** The sector on the other side of a line from this one, or -1. */
function otherSector(level, lineIndex, secIndex) {
  const L = level.lines[lineIndex];
  const a = L.right >= 0 ? level.sides[L.right].sector : -1;
  const b = L.left >= 0 ? level.sides[L.left].sector : -1;
  if (a === secIndex) return b;
  if (b === secIndex) return a;
  return -1;
}

/**
 * Doom's four surrounding-height searches. Each answers over the sectors that SHARE A LINE with
 * this one, which is not the same as the sectors that touch it geometrically -- two sectors meeting
 * at a vertex share no line and do not count.
 *
 * `lowestCeilingSurrounding` is what a door opens to, less 4, which is why a Doom door never quite
 * reaches the ceiling and leaves the lintel visible.
 *
 * **Each search is seeded differently, and the asymmetry is the original's own (435).** This port
 * seeded all three with the sector's own height and fell back to it when no neighbour was found,
 * which is a fourth behaviour belonging to none of them:
 *
 *   - `P_FindLowestFloorSurrounding` (`p_spec.c:270-289`) seeds `sec->floorheight`, so the
 *     sector's own floor is IN the comparison. A sector lower than every neighbour answers itself,
 *     where this port answered the lowest neighbour and so RAISED a floor Doom leaves alone. This
 *     is the one that needs no degenerate geometry to bite.
 *   - `P_FindHighestFloorSurrounding` (`:297-316`) seeds `-500*FRACUNIT`, so the sector's own
 *     floor is NOT in the comparison and a sector with no two-sided line answers -500.
 *   - `P_FindLowestCeilingSurrounding` (`:383-405`) seeds `MAXINT`, so the same sector answers
 *     32767.99998 units rather than its own ceiling.
 *
 * The last two differ from the old behaviour only for a sector sharing no two-sided line, which a
 * map can tag and a line special can reach. Transcribed rather than reasoned about, because
 * "surely it falls back to its own height" is exactly what was written here before.
 */

/** `MAXINT` as a `fixed_t` in map units: `0x7fffffff / FRACUNIT`. `P_FindLowestCeilingSurrounding`
 *  seeds with it, so the figure is Doom's own and not a stand-in for infinity. */
export const FIXED_MAXINT = 0x7fffffff / 65536;

/** `-500*FRACUNIT`, `P_FindHighestFloorSurrounding`'s seed. Below any floor a map carries, but a
 *  REAL height rather than a sentinel: a sector with no two-sided line is moved to it. */
export const HIGHEST_FLOOR_SEED = -500;
export function lowestCeilingSurrounding(level, secLines, secIndex) {
  let v = FIXED_MAXINT;
  for (const li of secLines.get(secIndex) || []) {
    const o = otherSector(level, li, secIndex);
    if (o >= 0 && level.sectors[o].ceil < v) v = level.sectors[o].ceil;
  }
  return v;
}

/**
 * `P_FindMinSurroundingLight` (`p_spec.c:392-414`): the darkest neighbour, floored at `max`.
 *
 * Every light thinker's dark end is this, and `max` is the sector's OWN light -- so a sector
 * surrounded by brighter rooms has no range at all and `P_SpawnStrobeFlash` is the one spawner that
 * notices, substituting 0.
 */
export function minSurroundingLight(level, secLines, secIndex, max) {
  let min = max;
  for (const li of secLines.get(secIndex) || []) {
    const o = otherSector(level, li, secIndex);
    if (o >= 0 && level.sectors[o].light < min) min = level.sectors[o].light;
  }
  return min;
}

export function highestFloorSurrounding(level, secLines, secIndex) {
  let v = HIGHEST_FLOOR_SEED;
  for (const li of secLines.get(secIndex) || []) {
    const o = otherSector(level, li, secIndex);
    if (o >= 0 && level.sectors[o].floor > v) v = level.sectors[o].floor;
  }
  return v;
}

export function lowestFloorSurrounding(level, secLines, secIndex) {
  // Seeded with the sector's OWN floor, so a sector lower than all its neighbours answers itself.
  let v = level.sectors[secIndex].floor;
  for (const li of secLines.get(secIndex) || []) {
    const o = otherSector(level, li, secIndex);
    if (o >= 0 && level.sectors[o].floor < v) v = level.sectors[o].floor;
  }
  return v;
}

/** The next floor strictly above this one among the neighbours, or this one if there is none. */
export function nextHighestFloor(level, secLines, secIndex) {
  const here = level.sectors[secIndex].floor;
  let v = Infinity;
  for (const li of secLines.get(secIndex) || []) {
    const o = otherSector(level, li, secIndex);
    if (o >= 0 && level.sectors[o].floor > here && level.sectors[o].floor < v) {
      v = level.sectors[o].floor;
    }
  }
  return v === Infinity ? here : v;
}

/* ---- the thinkers ----------------------------------------------------------------------------
 *
 * A moving sector is a thinker: a small record ticked once per tic that edits `sector.ceil` or
 * `sector.floor` and removes itself when it is done. Doom keeps one per moving sector and refuses a
 * second, which is what stops a door opened twice from moving at double speed.
 */

/**
 * `P_SpawnSpecials`' sector loop (`p_spec.c:1224-1300`), and the half of it that matters with no
 * lights built: **every light spawner clears the sector's own special.**
 *
 *     case 2: P_SpawnStrobeFlash(sector, FASTDARK, 0); break;
 *     case 4: P_SpawnStrobeFlash(sector, FASTDARK, 0); sector->special = 4; break;
 *
 * `P_SpawnLightFlash` (`p_lights.c:129`), `P_SpawnStrobeFlash` (`:203`), `P_SpawnGlowingLight`
 * (`:355`) and `P_SpawnFireFlicker` (`:74`) each end with `sector->special = 0`, with the comment
 * "nothing special about it during gameplay". Case 4 puts its own back, because a strobe-hurt floor
 * is both a light and a damage sector.
 *
 * That clearing is why `P_PlayerInSpecialSector`'s `default: I_Error` is unreachable in the
 * original: by the time a player walks anywhere, the only specials left on a sector are 4, 5, 7, 9,
 * 11 and 16. Without this pass a reader standing in E1M1's three flickering-light sectors meets an
 * unmapped special, which is a correct reading of the wrong state — the lights are not built here,
 * but the STATE the game runs in is still the state after the spawn (413).
 *
 * The light specials are listed rather than inferred from "what this port does not implement",
 * because the two are different lists and the second one grows when a light is built.
 */
export const LIGHT_SECTOR_SPECIALS = Object.freeze([1, 2, 3, 8, 12, 13, 17]);

/**
 * Special 4 is a strobe AND a damage floor, so it is the one kind that is not in the cleared list.
 * The two sets are written separately because a reader of either one asks a different question:
 * "which specials does a light spawner consume" and "which sectors get a light thinker".
 */
export const LIGHT_SPAWNING_SPECIALS = Object.freeze([...LIGHT_SECTOR_SPECIALS, 4]);

/**
 * `P_SpawnSpecials`' sector loop. Doom runs it ONCE per level load, against a `sector_t` it then
 * owns; here the parsed level is read-only data several worlds are built from, and the renderer
 * holds the same object -- so the clearing cannot be the only record that a light was spawned.
 *
 * `lightKind` and `baseLight` are that record: the special as the WAD spelled it, and the light the
 * WAD gave the sector. Written once and re-read on every later call, so a second `makeWorld` over
 * one level gets the same eighty light thinkers as the first and gets them at the same brightness.
 * Without `baseLight` a second world inherits wherever the first world's flicker stopped, which is
 * the floor-height drift this level object already has and the one place it would be measured as a
 * light level rather than as a geometry.
 */
export function spawnSectorSpecials(level) {
  let secrets = 0;
  for (const sec of level.sectors) {
    if (sec.lightKind === undefined && LIGHT_SPAWNING_SPECIALS.includes(sec.special)) {
      sec.lightKind = sec.special;
      sec.baseLight = sec.light;
    }
    if (!sec.special) continue;
    if (sec.special === 9) { secrets += 1; continue; }
    if (LIGHT_SECTOR_SPECIALS.includes(sec.special)) sec.special = 0;
  }
  return { totalSecrets: secrets };
}

/** The world's mutable half: what a level is DOING, kept beside the level and never inside it. */
export function makeWorld(level, skill = SKILL_DEFAULT) {
  const world = {
    skill,
    level,
    secLines: sectorLines(level),
    thinkers: [],
    // The animated lights, apart from the thinkers for the reason given where they are spawned.
    lights: [],
    // The scrolling walls. Neither thinkers nor triggerable -- see `scrollers` (428).
    scrollers: [],
    // What dead monsters left on the floor: the world's list and not the level's (`dropFrom`, 430).
    drops: [],
    // One active thinker per sector, by sector index, so a second trigger is refused rather than
    // stacked. Doom's `P_SectorActive`.
    active: new Map(),
    spent: new Set(),                 // once-only lines that have fired
    /* Sound, as `P_RecursiveSound` floods it (445). Three parallel arrays by sector index and a
     * counter, because the level is read-only data shared between worlds and Doom's own fields
     * (`soundtraversed`, `validcount`, `soundtarget`) live on a sector it may mutate. `validCount`
     * is the generation stamp that makes a flood forget the previous one without clearing. */
    soundTarget: new Array(level.sectors.length).fill(null),
    soundTraversed: new Int32Array(level.sectors.length),
    soundValid: new Int32Array(level.sectors.length).fill(-1),
    validCount: 0,
    tics: 0,
    /* No `keys` here. The cards live on the player, where `P_GiveCard` puts them and
     * `EV_VerticalDoor` reads them; a world-level set was a second copy and nothing wrote it
     * (406). */
    exitRequested: null,
    /* `player->secretcount`. On the world and not the player because `P_PlayerInSpecialSector`
     * clears the sector's own special, so the count and the thing counted are one level's state
     * (413). */
    secrets: 0,
    /* `player->itemcount`. Beside `secrets` and for its reason: both are one LEVEL's tally and both
     * are denominators the intermission reads (§18), so a restart must reset them together. It is
     * on the world and not in `stats` because `stats` is banked across a restart at exit and this
     * must not be -- a second level's items are not the first's. */
    itemsTaken: 0,
    /* `player->killcount`: the deaths that carry `MF_COUNTKILL`, which is the intermission's KILLS
     * numerator. Beside `itemsTaken` and for its reason -- one level's tally, reset by a new world,
     * and deliberately NOT in `stats`, which is banked across a restart. */
    killCount: 0,
    /* `totalsecret`, counted by the same pass that clears the light specials, so the denominator
     * and the thing counted come from one walk of the sector table. */
    totalSecrets: spawnSectorSpecials(level).totalSecrets,
    log: [],
    /* The level's monsters, spawned once. `spawnMobjs` hangs each mobj off its own thing, so this
     * is a walk order and not a second identity -- the renderer still reads `level.things`. */
    mobjs: spawnMobjs(level, skill),
    /* The map's own solid furniture -- barrels, columns, trees, lamps, the gore posts -- which is
     * the other half of the blockmap's thing list. These never move and are never spawned as
     * mobjs, so they are collected once and read by `blockingThing` (408).
     *
     * **After `spawnMobjs` and not before it**: the filter writes `th.absent` in that pass, and a
     * barrel that does not appear at this skill must not block. */
    solids: level.things.filter((th) => !th.absent && !th.taken
      && THING_SPRITES[th.type] && THING_SPRITES[th.type].solid === true
      /* A thing `spawnMobjs` turns into a mobj is NOT furniture, and the test is membership in
       * `MONSTERS` rather than a `mon` flag on the sprite row -- two tables saying the same thing
       * is how a barrel ends up solid twice, once as scenery and once as a mobj (415). */
      && !MONSTERS[th.type])
      /* Each carries its OWN radius and height, because `blockingThing` reads those fields and a
       * `level.things` row has neither. Without this `blockdist` is `NaN`, every `>=` against it
       * is false, and the function falls through to "blocked" for every position on the map --
       * found by asking what the probe would place the player next to, before the probe existed.
       * `thing` is the back-reference, so a barrel that is shot still has one identity. */
      /* The `z` is the thing's OWN, from `P_SpawnMapThing`'s two sentinels: `ONCEILINGZ` for an
       * `MF_SPAWNCEILING` row and `ONFLOORZ` for every other, which `P_SpawnMobj` resolves to
       * `ceilingz - height` and `floorz` (`p_mobj.c:1056-1062`, `p_mobj.c:813-820`). It was a
       * literal 0, so a hanging corpse in a room whose floor is at 104 stood 104 units below its
       * own sprite as far as any height test was concerned -- harmless while nothing tested a
       * height, and wrong the moment a missile gained one (420). */
      .map((th) => {
        const spr = THING_SPRITES[th.type];
        const si = sectorAt(level, th.x, th.y);
        const sec = si >= 0 ? level.sectors[si] : { floor: 0, ceil: 0 };
        return {
          thing: th, type: th.type, x: th.x, y: th.y, solid: true,
          radius: spr.r, height: spr.h,
          z: spawnZ(sec, spr), floorZ: sec.floor, ceilZ: sec.ceil,
        };
      }),
    /* The missiles in flight. A separate list from `mobjs` because a missile is spawned at run
     * time and has no thing in `level.things` to hang off -- the renderer is handed it per frame
     * rather than finding it in `thingsBySector`. */
    missiles: [],
    /* The puffs and blood drops a bullet leaves, for `missiles`' reason: spawned at run time with
     * no row in `level.things`. A separate list from `missiles` because a splat has
     * `MF_NOBLOCKMAP` and collides with nothing, so `runMissiles`' whole body is wrong for it. */
    splats: [],
    /* `P_Random`'s index. Per world rather than per module: `bench/m37-doom/` renders several
     * levels in one process and a shared sequence would make each depend on the last. */
    rnd: makeRandom(),
    /* What the monsters did this tic, for the account. A monster that never woke and a monster
     * that woke and could not reach anyone are two readings, and a single "it did nothing" cannot
     * tell them apart. */
    stats: {
      // `heard` is a subset of `woke`: the monsters that woke to a gunshot rather than a sighting.
      woke: 0, heard: 0, chased: 0, attacked: 0, flinched: 0, died: 0, hits: 0, damage: 0,
      shots: 0, shotHits: 0, killed: 0, missed: 0, missiles: 0, missileHits: 0,
      /* What a missile's own height did, counted apart because each is a separate clause of
       * `PIT_CheckThing` and `P_ZMovement` and a single "it exploded" cannot tell them apart (420).
       * `missilesOnKin` is a detonation that deals NO damage, so it is not a hit. */
      missilesOnFloor: 0, missilesOnCeiling: 0, missilesOverhead: 0, missilesUnderneath: 0,
      missilesOnKin: 0, missilesOnFurniture: 0,
      /* The marks a bullet left, by kind. Three readings and not one, because `PTR_ShootTraverse`
       * reaches `P_SpawnPuff` from two unrelated branches -- a wall, and a thing that does not
       * bleed -- and a port that drew blood on a barrel would be right about the count. */
      puffsOnWalls: 0, puffsOnThings: 0, bloodDrops: 0, splatsSpent: 0,
      /* Monster infighting, counted in two: `infights` is a monster that turned on another from
       * no target or from another monster, `infightsTurned` one that was intent on the PLAYER and
       * has now switched away. The second is the figure a reader feels -- it is pressure coming
       * off them -- and a single count cannot distinguish it from two monsters who never had
       * anything to do with the reader quarrelling in a far room (437). */
      infights: 0, infightsTurned: 0, grunted: 0,
      /* `P_ChangeSwitchTexture`'s two halves, counted apart: a press and the swap back a
       * repeatable switch makes `BUTTONTIME` later (423). */
      switchesFlipped: 0, switchesReset: 0,
      /* `raiseToNearestAndChange`'s two side effects, counted apart: the texture copy and the
       * sector special it clears. One of the two can be dropped without the other showing (425). */
      floorsRetextured: 0, floorsDisarmed: 0,
      /* `P_ShootSpecialLine`'s two outcomes, counted apart: a monster's bullet may fire special 46
       * and no other, and a refusal is correct rather than a miss (424). */
      shootLinesFired: 0, shootLinesRefusedToMonsters: 0,
      /* `P_Move`'s spechit loop firing: a monster that walked into a door and opened it. Counted
       * rather than inferred from the door's own thinker, because a door a PLAYER opened is the
       * same thinker and the two are not the same event (411). */
      doorsOpenedByMonsters: 0,
      floorDamage: 0,
      unknownSectorSpecials: 0,
      splashHits: 0,
      splashDamage: 0,
      barrelsExploded: 0,
      /* `EV_Teleport` succeeding, and `PIT_StompThing` damaging something. Two figures: a teleport
       * that stomped nothing and one that killed a monster standing on the pad are the same move
       * and not the same event (416). */
      teleports: 0,
      teleportStomps: 0,
      /* The two thinkers that give way to something standing in them. A door that reopened and a
       * lift that retreated are both "the plane answered crushed", and both are a reader who is
       * still alive -- counted apart because only one of them is reachable on a given map (417). */
      doorsReopened: 0,
      liftsRetreated: 0,
      /* How many times a light thinker wrote a sector's light. Counted because the picture cannot
       * be read for it: a static light and a flicker caught mid-bright are the same frame (426). */
      lightChanges: 0,
      /* How many light LINE specials fired. Apart from `lightChanges`, which a line special does
       * not touch unless it started a strobe (426). */
      lightLinesFired: 0,
      /* How many scrollers were ticked. **Not a count of units moved** -- it counts iterations, so
       * it reports the same figure over a tree whose walls do not move (428). */
      scrollSteps: 0,
      // `EV_StopPlat` and `P_ActivateInStasis`, counted apart: a stop that found nothing and a
      // restart that woke nothing are two different silences (429).
      platsStopped: 0,
      platsRestarted: 0,
      // `P_KillMobj`'s drop switch. Four monster types leave anything at all (430).
      itemsDropped: 0,
      // The vertical half: tics spent falling, and the steps a floating monster took (431).
      fallTics: 0,
      floatSteps: 0,
      playerFallTics: 0,
      playerLandings: 0,
      thrustsRefusedInTheAir: 0,
    },
  };
  /* `P_SpawnSpecials`' light half, which needs the world's own random number generator and its stat
   * block -- so it runs here and not in `spawnSectorSpecials`, which has only the level.
   *
   * **`world.lights` and not `world.thinkers`, and the split is this port's and not Doom's.**
   * Doom runs both in one thinker list and its loop returns nothing; `runTic` here returns how many
   * thinkers are left, which is the one instrument that answers "has this special finished" -- and
   * a light NEVER finishes. Eighty permanent entries in that list turn every `while (runTic(w))`
   * into a loop that runs to its own cap, which is what three clauses in
   * `bench/m37-doom/specials.mjs` measured as a door taking 3,000 tics to open. */
  world.lights = lightThinkers(world);
  world.scrollers = scrollers(world);
  return world;
}

/** Move a height towards a target at a speed, and say whether it arrived. */
function approach(from, to, speed) {
  if (from < to) return { v: Math.min(to, from + speed), done: from + speed >= to };
  if (from > to) return { v: Math.max(to, from - speed), done: from - speed <= to };
  return { v: to, done: true };
}

/** `result_e` (`p_spec.h`): what one tic of a moving plane did. */
export const PLANE = Object.freeze({ OK: 0, CRUSHED: 1, PASTDEST: 2 });

/**
 * The bounding box of a sector's own boundary lines, cached per world.
 *
 * Doom keeps `sector->blockbox`, built at load, and `P_ChangeSector` walks the blockmap cells
 * inside it. There is no blockmap of things here, so the box is the selection: a thing whose own
 * box overlaps it is re-clipped and nothing else is. The granularity differs from the original's
 * -- a blockmap cell is 128 units, so Doom over-selects and this does not -- and the answer cannot:
 * `P_ThingHeightClip` re-reads a thing's own position, so a thing the sector does not touch is
 * clipped to the same heights it already had.
 */
function sectorBox(world, secIndex) {
  if (!world.secBoxes) world.secBoxes = new Map();
  const had = world.secBoxes.get(secIndex);
  if (had) return had;
  const { level } = world;
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  /* `.get` and not `[secIndex]`: `secLines` is a Map, and bracket-indexing one answers `undefined`
   * for every key. The box was then four Infinities, which selects NOTHING -- `nofit` was false on
   * every tic, the door closed through the reader, and the mechanism reported the same green as a
   * working one. Measured before any clause was written, which is the only reason it was seen. */
  for (const li of world.secLines.get(secIndex) || []) {
    const L = level.lines[li];
    for (const v of [L.v1, L.v2]) {
      const x = level.vertX[v], y = level.vertY[v];
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < bottom) bottom = y;
      if (y > top) top = y;
    }
  }
  const box = { left, right, bottom, top };
  world.secBoxes.set(secIndex, box);
  return box;
}

/**
 * `P_ThingHeightClip` (`p_map.c:530-556`): re-read a thing's floor and ceiling after a plane moved,
 * and say whether it still fits.
 *
 * **`onfloor` is taken BEFORE the re-read**, and that is the whole function: a thing standing on
 * the floor rides it up and down, and one in the air is only pushed when the ceiling comes for it.
 * Deciding afterwards makes every thing a walker, so a floating monster is dragged to the floor by
 * any door in the room.
 */
function thingHeightClip(world, thing) {
  const onfloor = thing.z === thing.floorZ;
  const pos = checkPosition(world.level, thing, thing.x, thing.y, world);
  // Off the map there is nothing to clip against, and `P_CheckPosition` cannot fail there.
  if (!pos) return true;
  thing.floorZ = pos.floorZ;
  thing.ceilZ = pos.ceilZ;
  if (onfloor) thing.z = thing.floorZ;
  else if (thing.z + thing.height > thing.ceilZ) thing.z = thing.ceilZ - thing.height;
  return thing.ceilZ - thing.floorZ >= thing.height;
}

/**
 * `P_ChangeSector` and `PIT_ChangeSector` (`p_map.c:1255-1337`): re-clip everything the sector
 * touches, and report whether anything no longer fits.
 *
 * The return value is the one thing a plane needs: `nofit` is what `T_MovePlane` turns into
 * `crushed`, which is what makes a door reopen on the player standing under it. Without it a
 * closing door passes through a reader and seals them into the floor, and nothing is raised
 * anywhere -- the sector's heights are perfectly consistent and the player's are not.
 *
 * **A corpse is flattened rather than counted.** `PIT_ChangeSector` puts it on `S_GIBS` and clears
 * `MF_SOLID`, `height` and `radius`, so a body under a door stops being an obstruction instead of
 * holding the door open for ever. There is no gib sprite in the shipped WAD, so the three field
 * writes happen and the state does not.
 *
 * **`crushchange` is not a parameter here, and that is a measurement and not a shortcut.** The flag
 * makes `PIT_ChangeSector` damage 10 every fourth tic, and `EV_DoFloor` passes it true for exactly
 * one row -- `raiseFloorCrush` -- while the ceiling crushers that use it are `EV_DoCeiling`'s 6,
 * 25, 73 and 77. Episode one uses NONE of those: the ten line specials its nine maps use and this
 * engine lacks are 97, 48, 126, 125, 46, 20, 138, 107, 53 and 133. So a `crush` argument would be
 * a parameter every caller fills with `false`. Restoring it is part of adding a crusher, and the
 * figure to restore it with is 10 every fourth tic -- `!(leveltime&3)` -- not 10 a tic, which
 * kills a 100-health player in 40 tics instead of 160.
 */
function changeSector(world, secIndex) {
  const box = sectorBox(world, secIndex);
  let nofit = false;
  const things = world.player ? [world.player, ...world.mobjs] : world.mobjs;
  for (const th of things) {
    if (th.phase === MOBJ.GONE) continue;
    const r = th.radius || 0;
    if (th.x + r < box.left || th.x - r > box.right) continue;
    if (th.y + r < box.bottom || th.y - r > box.top) continue;
    if (thingHeightClip(world, th)) continue;
    if (th.health <= 0) {
      // "crunch bodies to giblets"
      th.solid = false;
      th.height = 0;
      th.radius = 0;
      continue;
    }
    /* `if (!(thing->flags & MF_SHOOTABLE)) return true;` -- "assume it is bloody gibs or
     * something". Everything still here has health, which is this port's spelling of shootable,
     * so the test is the branch above and not a second one. */
    nofit = true;
  }
  return nofit;
}

/**
 * `T_MovePlane` (`p_floor.c:46-199`): one tic of a floor or ceiling, with the crush test.
 *
 * The four arms are NOT the same function with a sign, which is why they are spelled out:
 *
 * - **The ceiling going up cannot be refused at all.** Its crush block is inside `#if 0`
 *   (`p_floor.c:178-186`), so a door opening never answers `crushed` however little room there is.
 * - **At the destination the plane reverts and still answers `pastdest`.** `//return crushed;` is
 *   commented out in all four arms, so a thinker that has arrived is removed even though its plane
 *   went back. This is how Doom leaves a closed door's sector at its OPEN height with no thinker on
 *   it when something was standing in the way on the last tic.
 * - **A blocked plane REVERTS and then says `crushed`.** The one arm that keeps its new height is
 *   `if (crush == true) return crushed;` on the floor rising and the ceiling falling, and `crush`
 *   is false for every thinker this table builds -- see `changeSector`, which carries the
 *   measurement. So the revert is unconditional here, and restoring that arm is part of adding a
 *   crusher.
 *
 * `dir` is derived from the heights rather than carried: the original's thinkers hold a direction
 * and pass it, and the two can only disagree at the exact destination, where `approach` has already
 * answered `done`.
 */
function movePlane(world, secIndex, speed, dest, ceiling) {
  const sec = world.level.sectors[secIndex];
  const key = ceiling ? "ceil" : "floor";
  const lastpos = sec[key];
  const dir = dest > lastpos ? 1 : -1;
  const r = approach(lastpos, dest, speed);
  sec[key] = r.v;
  if (ceiling && dir > 0 && !r.done) {
    changeSector(world, secIndex);
    return PLANE.OK;
  }
  if (!changeSector(world, secIndex)) return r.done ? PLANE.PASTDEST : PLANE.OK;
  sec[key] = lastpos;
  changeSector(world, secIndex);
  // `//return crushed;` is commented out at the destination, so an arrival reverts and still ends
  // the thinker. Only a plane still on its way answers `crushed`.
  return r.done ? PLANE.PASTDEST : PLANE.CRUSHED;
}

/**
 * A door. `state` is one of opening / waiting / closing, and `closeWaitOpen` starts on the other
 * foot. The 4-unit shortfall at the top is Doom's, not a rounding slip.
 */
function doorThinker(world, secIndex, row) {
  const { level } = world;
  const sec = level.sectors[secIndex];
  const closing = row.kind === "close" || row.kind === "closeWaitOpen";
  /* `close30ThenOpen` reopens to the sector's OWN ceiling and not to the neighbours' lowest less
   * four: `door->topheight = sec->ceilingheight` (`p_doors.c:314`), read at spawn while the door
   * is still up. Every other kind takes `P_FindLowestCeilingSurrounding(sec) - 4*FRACUNIT`. Giving
   * this one the shared figure reopened it to a different height than it closed from, which on a
   * sector whose neighbours are higher is a door that opens FURTHER than it ever was (435). */
  const top = row.kind === "closeWaitOpen"
    ? sec.ceil
    : lowestCeilingSurrounding(level, world.secLines, secIndex) - 4;
  const bottom = sec.floor;
  return {
    verb: "door", sector: secIndex, kind: row.kind, speed: row.speed,
    state: closing ? "closing" : "opening", wait: 0, top, bottom,
    tick() {
      if (this.state === "waiting") {
        this.wait -= 1;
        if (this.wait <= 0) this.state = this.kind === "closeWaitOpen" ? "opening" : "closing";
        return false;
      }
      const target = this.state === "opening" ? this.top : this.bottom;
      const res = movePlane(world, secIndex, this.speed, target, true);
      /* `T_VerticalDoor`'s `else if (res == crushed)` (`p_doors.c:151-165`): a door that came down
       * on something GOES BACK UP, and only `close` and `blazeClose` refuse to -- those are the
       * doors a map closes deliberately. `closeWaitOpen` is the original's `close30ThenOpen` and
       * takes the default branch, so it reopens.
       *
       * Without this a closing door passes straight through the reader standing under it and seals
       * them into the floor, with every height in the sector perfectly consistent and nothing
       * raised anywhere (417). */
      if (res === PLANE.CRUSHED) {
        if (this.kind !== "close") {
          this.state = "opening";
          world.stats.doorsReopened += 1;
        }
        return false;
      }
      if (res !== PLANE.PASTDEST) return false;
      if (this.kind === "openWaitClose" && this.state === "opening") {
        this.state = "waiting"; this.wait = VDOORWAIT; return false;
      }
      if (this.kind === "closeWaitOpen" && this.state === "closing") {
        // `door->topcountdown = 35*30` (`p_doors.c:144`) -- thirty SECONDS, not `VDOORWAIT`'s four.
        this.state = "waiting"; this.wait = CLOSE30_WAIT; return false;
      }
      return true;
    },
  };
}

/** A lift: down to the lowest surrounding floor, wait, back up to where it started. */
function platThinker(world, secIndex, row, lineIndex = -1) {
  const { level } = world;
  const sec = level.sectors[secIndex];
  let high = sec.floor;
  let low = Math.min(high, lowestFloorSurrounding(level, world.secLines, secIndex));
  let state = "down";
  let once = false;
  let perpetual = false;
  if (row.kind === "perpetualRaise") {
    /* `EV_DoPlat`'s `perpetualRaise` (`p_plats.c:233-249`). The only plat that is never removed:
     * it runs between the lowest and highest surrounding floors for the rest of the level.
     *
     * **Both bounds are clamped by the sector's OWN floor** -- `low` down to it and `high` up to it
     * -- so a lift that starts outside the range its neighbours describe still has a range to run
     * in, rather than one bound on the wrong side of the other.
     *
     * **It starts in a random direction**, `P_Random() & 1`, which is `up` or `down` in `plat_e`'s
     * order. A corridor of perpetual lifts started on one tic therefore does not move as one, which
     * is the opposite of special 12's in-sync strobe (426) and is the whole visible difference. */
    low = Math.min(sec.floor, lowestFloorSurrounding(level, world.secLines, secIndex));
    high = Math.max(sec.floor, highestFloorSurrounding(level, world.secLines, secIndex));
    state = (pRandom(world.rnd) & 1) ? "down" : "up";
    perpetual = true;
  }
  if (row.kind === "raiseToNearestAndChange") {
    /* `EV_DoPlat`'s `raiseToNearestAndChange` (`p_plats.c:185-195`). Four specials point at this
     * and the port had none of them: 20 (S1), 22 (W1), 47 (G1) and 95 (WR). It is NOT a lift --
     * it rises once, at half a lift's speed, and is removed.
     *
     * **The floor texture comes from the LINE's own front sector, not from the neighbour it rises
     * to.** `sides[line->sidenum[0]].sector->floorpic` is the front sector of the activating line,
     * which is how a mapper controls which texture the raised floor ends up wearing. Taking it
     * from the destination neighbour is the plausible wrong reading and it is a different
     * texture wherever the line is not drawn against the neighbour.
     *
     * **`sec->special = 0` is why this exists**: it is the one special that stops a damaging floor
     * damaging, and the comment in the original says so -- `NO MORE DAMAGE, IF APPLICABLE`. Both
     * writes happen at CREATION and not on arrival, so a plat that never finishes has still
     * changed the texture and disarmed the floor.
     *
     * `plat->low` is left UNSET by the original for this type, so a `raiseToNearestAndChange`
     * rising into a player retreats towards uninitialised memory. The sector's own starting floor
     * is used instead and the departure is recorded here rather than reproduced. */
    high = nextHighestFloor(level, world.secLines, secIndex);
    low = sec.floor;
    state = "up";
    once = true;
    if (lineIndex >= 0) {
      const L = level.lines[lineIndex];
      if (L && L.right >= 0) {
        sec.floorPic = level.sectors[level.sides[L.right].sector].floorPic;
        world.stats.floorsRetextured += 1;
      }
    }
    if (sec.special) {
      sec.special = 0;
      world.stats.floorsDisarmed += 1;
    }
  }
  return {
    verb: "plat", sector: secIndex, speed: row.speed, state, wait: 0, high, low, once, perpetual,
    // `in_stasis`, which `EV_StopPlat` sets and `P_ActivateInStasis` clears. A stopped plat keeps
    // its sector's `world.active` slot: the original leaves it on `activeplats` too, which is how
    // a later 53 on the same tag can find it and start it again.
    stasis: false, oldState: null,
    tick() {
      if (this.stasis) return false;
      if (this.state === "waiting") {
        this.wait -= 1;
        /* `if (plat->sector->floorheight == plat->low) up; else down;` (`p_plats.c:112-116`). A
         * perpetual lift turns around at BOTH ends, so the test is where it is and not which way
         * it came -- a plat that always resumed upward would ride to the top and stay. */
        if (this.wait <= 0) this.state = sec.floor === this.low ? "up" : "down";
        return false;
      }
      const up = this.state === "up";
      const res = movePlane(world, secIndex, this.speed, up ? this.high : this.low, false);
      /* `T_PlatRaise`'s `if (res == crushed && (!plat->crush))` (`p_plats.c:73-79`): a lift rising
       * into something RETREATS -- it waits and goes back down -- and only a `raiseFloorCrush` plat
       * ignores that, which `downWaitUpStay` is not. The descent passes `crush = false` and the
       * thinker tests only `pastdest`, so a lift going down is stopped by nothing: `T_MovePlane`
       * reverts it and it tries again next tic. */
      if (up && res === PLANE.CRUSHED) {
        this.wait = PLATWAIT;
        this.state = "down";
        world.stats.liftsRetreated += 1;
        return false;
      }
      if (res !== PLANE.PASTDEST) return false;
      /* `T_PlatRaise`'s arrival switch (`p_plats.c:86-101`): `downWaitUpStay` waits at the bottom
       * and comes back, and `raiseToNearestAndChange` is removed where it arrives. */
      if (this.once) return true;
      /* `T_PlatRaise`'s arrival switch names `downWaitUpStay`, `blazeDWUS`, `raiseAndChange` and
       * `raiseToNearestAndChange` and falls through for everything else -- so a `perpetualRaise`
       * reaching the TOP waits and goes back down, where a `downWaitUpStay` reaching the top is
       * removed. */
      if (this.state === "down" || this.perpetual) {
        this.state = "waiting";
        this.wait = PLATWAIT;
        return false;
      }
      return true;
    },
  };
}

/** A floor that goes somewhere once and stays. */
function floorThinker(world, secIndex, row) {
  const { level, secLines } = world;
  const sec = level.sectors[secIndex];
  let target = sec.floor;
  switch (row.kind) {
    case "raiseToLowestCeiling":
      /* `EV_DoFloor`'s `raiseFloor` (`p_floor.c:371-381`) CLAMPS to the sector's own ceiling: a
       * floor whose lowest surrounding ceiling is higher than its own stops at its own. Without the
       * clamp such a sector rises through its ceiling and the room is a solid block with the player
       * inside it -- and nothing refuses it, since `movePlane` is asked for a height and not for a
       * sanity. `raiseFloorCrush`'s extra -8 is not written: this table has no row for it. */
      target = Math.min(lowestCeilingSurrounding(level, secLines, secIndex),
        level.sectors[secIndex].ceil);
      break;
    case "lowerToHighestFloor": target = highestFloorSurrounding(level, secLines, secIndex); break;
    case "turboLower":
      /* `turboLower` (`p_floor.c:307-315`) is NOT `lowerFloor` at four times the speed, and the
       * difference is the only place in `EV_DoFloor` where a destination is adjusted after it is
       * found: `if (floordestheight != sec->floorheight) floordestheight += 8*FRACUNIT`. The floor
       * stops eight units ABOVE the highest surrounding floor, so a turbo-lowered platform leaves a
       * lip. A sector already at that height gets no lip at all -- the guard is what stops a
       * special that should do nothing from raising the floor eight units (435).
       *
       * It is its own kind and not `lowerToHighestFloor` with a speed, because the four rows that
       * carry it -- 36, 70, 71 and 98, which is exactly Doom's set -- were telling the two apart by
       * their `speed` override, and a behaviour inferred from a speed is a behaviour nothing
       * declares. */
      target = highestFloorSurrounding(level, secLines, secIndex);
      if (target !== sec.floor) target += TURBO_LOWER_LIP;
      break;
    case "lowerToLowestFloor": target = lowestFloorSurrounding(level, secLines, secIndex); break;
    case "raiseToNextHigher": target = nextHighestFloor(level, secLines, secIndex); break;
    case "raiseBy": target = sec.floor + (row.by || 24); break;
    default: target = sec.floor; break;
  }
  return {
    verb: "floor", sector: secIndex, speed: row.speed, target,
    tick() {
      /* `T_MoveFloor` reads only `pastdest` (`p_floor.c:216`), so a blocked floor is not a case:
       * `T_MovePlane` has already put it back and it tries again next tic. `floor->crush` is false
       * for every row `EV_DoFloor` builds except `raiseFloorCrush`, which this table has no row
       * for, so there is no crush argument at all -- `changeSector` carries that measurement. */
      return movePlane(world, secIndex, this.speed, this.target, false) === PLANE.PASTDEST;
    },
  };
}

/**
 * `P_ShootSpecialLine` (`p_spec.c:1264-1302`): the specials a bullet fires.
 *
 * **It is called BEFORE the two-sided and opening tests, and that placement is the mechanism.**
 * `PTR_ShootTraverse` runs `if (li->special) P_ShootSpecialLine(...)` as the first thing it does
 * with a line (`p_map.c:915-921`), so a shot that PASSES THROUGH a window still fires that window's
 * shoot special. Putting it on the stopping path instead would make a shootable switch on a
 * two-sided frame unreachable, which is most of where mappers put them.
 *
 * **Only 46 may be fired by a monster** (`p_spec.c:1271-1283`). The switch there has one case and
 * the default is a refusal, which is why this is a membership test and not a flag on the row: the
 * question "may a non-player shoot this" has one answer per special and belongs beside them.
 *
 * Episode one uses 46 and uses it four times, all on E1M9. For a milestone those four switches
 * could not be thrown by any means, so the map could not be finished.
 */
const MONSTER_SHOOTABLE = Object.freeze(new Set([46]));

export function shootSpecialLine(world, lineIndex, actor) {
  const L = world.level.lines[lineIndex];
  if (!L || !L.special) return null;
  const row = LINE_SPECIALS[L.special];
  if (!row || row.trig !== TRIG.SHOOT) return null;
  const isPlayer = actor === world.player || (actor && actor.monster === false);
  if (!isPlayer && !MONSTER_SHOOTABLE.has(L.special)) {
    world.stats.shootLinesRefusedToMonsters += 1;
    return null;
  }
  const r = fireLine(world, lineIndex, TRIG.SHOOT, actor, 0);
  if (r.fired) world.stats.shootLinesFired += 1;
  return r;
}

/* `p_spec.h:176-179`. `STROBEBRIGHT` is how long a strobe's BRIGHT half lasts, and the two dark
 * figures are the whole of the difference between a fast strobe and a slow one. */
const GLOWSPEED = 8;
const STROBEBRIGHT = 5;
const FASTDARK = 15;
const SLOWDARK = 35;

/**
 * `P_SpawnStrobeFlash(sector, fastOrSlow, inSync)` (`p_lights.c:174-206`).
 *
 * Its own function because `EV_StartLightStrobing` is the second caller: a line special starts one
 * of these on a tagged sector, and a `P_SpawnStrobeFlash` written twice is two definitions of what
 * a strobe is.
 */
function strobeThinker(world, secIndex, fast, inSync) {
  const { level, secLines } = world;
  const sec = level.sectors[secIndex];
  const maxlight = sec.light;
  let minlight = minSurroundingLight(level, secLines, secIndex, maxlight);
  // `if (flash->minlight == flash->maxlight) flash->minlight = 0;` -- a sector with no darker
  // neighbour would otherwise strobe between one value and itself, which is a static light.
  if (minlight === maxlight) minlight = 0;
  return {
    verb: "light", sector: secIndex, maxlight, minlight,
    darktime: fast ? FASTDARK : SLOWDARK, brighttime: STROBEBRIGHT,
    count: inSync ? 1 : (pRandom(world.rnd) & 7) + 1,
    tick() {
      this.count -= 1;
      if (this.count) return false;
      if (sec.light === this.minlight) {
        sec.light = this.maxlight;
        this.count = this.brighttime;
      } else {
        sec.light = this.minlight;
        this.count = this.darktime;
      }
      world.stats.lightChanges += 1;
      return false;
    },
  };
}

/**
 * `p_lights.c`: the four light thinkers, and `P_SpawnSpecials`' table of which sector gets which.
 *
 * Eighty sectors across episode one carry one of these specials -- 1 nineteen times, 2 three times,
 * 3 twice, 8 thirty-eight times, 12 ten times and 17 eight times -- and every one of them was a
 * static light for the whole milestone. Doom's rooms breathe; these made them stop.
 *
 * **`sector->special = 0` on every spawn** (`p_lights.c:74`, `:130`, `:201`, `:354`). The special
 * is consumed by the spawner, which is why a light sector is not also a sector `P_PlayerInSpecial`
 * has a case for -- and why 4, STROBE FAST + DEATH SLIME, writes its special BACK afterwards
 * (`p_spec.c:1295`). That restore is the one exception and it is transcribed as one.
 *
 * **`if (--count) return;`** is the shape of three of the four: the counter is decremented first
 * and the action runs on the tic it reaches zero. Written as a pre-decrement test rather than
 * `count <= 0`, because the two differ by a tic on the first pass.
 *
 * **A light thinker does NOT take the sector's `world.active` slot.** Doom's lights do not use
 * `specialdata`, so a door and a flicker in one sector both run -- and taking the slot would make
 * every lit sector refuse the next special a player triggers on it.
 */
function lightThinkers(world) {
  const { level, secLines } = world;
  const out = [];
  const minLight = (i, max) => minSurroundingLight(level, secLines, i, max);

  for (let i = 0; i < level.sectors.length; i += 1) {
    const sec = level.sectors[i];
    const { lightKind } = sec;
    if (lightKind === undefined) continue;
    const kind = lightKind;
    // The light the WAD gave this sector, not wherever a previous world's flicker left it.
    sec.light = sec.baseLight;
    if (kind === 1) {
      /* `P_SpawnLightFlash`: a broken light. `maxtime` 64 and `mintime` 7 are MASKS and not
       * durations -- `(P_Random() & 64) + 1` is 1 or 65 and never anything between, so the bright
       * half is a long hold or a single tic and the dark half is 1 to 8 tics. */
      const maxlight = sec.light;
      const th = {
        verb: "light", sector: i, maxlight, minlight: minLight(i, maxlight),
        maxtime: 64, mintime: 7, count: (pRandom(world.rnd) & 64) + 1,
        tick() {
          this.count -= 1;
          if (this.count) return false;
          if (level.sectors[i].light === this.maxlight) {
            level.sectors[i].light = this.minlight;
            this.count = (pRandom(world.rnd) & this.mintime) + 1;
          } else {
            level.sectors[i].light = this.maxlight;
            this.count = (pRandom(world.rnd) & this.maxtime) + 1;
          }
          world.stats.lightChanges += 1;
          return false;
        },
      };
      out.push(th);
    } else if (kind === 2 || kind === 3 || kind === 4 || kind === 12 || kind === 13) {
      /* 2 and 13 are fast, 3 and 12 slow; 12 and 13 start IN SYNC. 4 is a fast strobe that keeps
       * its special, being also death slime. */
      out.push(strobeThinker(world, i, kind === 2 || kind === 4 || kind === 13,
        kind === 12 || kind === 13));
    } else if (kind === 8) {
      /* `P_SpawnGlowingLight`: a slow ramp, `GLOWSPEED` a tic, starting DOWNWARD. The reversal
       * un-does the step that crossed the bound and then turns, so the light never actually
       * reaches `minlight` or `maxlight` unless the range is a multiple of 8. */
      const maxlight = sec.light;
      const th = {
        verb: "light", sector: i, maxlight, minlight: minLight(i, maxlight), dir: -1,
        tick() {
          const sc = level.sectors[i];
          if (this.dir === -1) {
            sc.light -= GLOWSPEED;
            if (sc.light <= this.minlight) { sc.light += GLOWSPEED; this.dir = 1; }
          } else {
            sc.light += GLOWSPEED;
            if (sc.light >= this.maxlight) { sc.light -= GLOWSPEED; this.dir = -1; }
          }
          world.stats.lightChanges += 1;
          return false;
        },
      };
      out.push(th);
    } else if (kind === 17) {
      /* `P_SpawnFireFlicker`: firelight. The dark end is the darkest neighbour PLUS 16, and the
       * test reads the CURRENT light while the assignment is off `maxlight` -- transcribed as
       * written, because a flicker that tested `maxlight` on both sides would never hit its
       * floor. */
      const maxlight = sec.light;
      const th = {
        verb: "light", sector: i, maxlight, minlight: minLight(i, maxlight) + 16, count: 4,
        tick() {
          this.count -= 1;
          if (this.count) return false;
          const sc = level.sectors[i];
          const amount = (pRandom(world.rnd) & 3) * 16;
          sc.light = sc.light - amount < this.minlight ? this.minlight : this.maxlight - amount;
          this.count = 4;
          world.stats.lightChanges += 1;
          return false;
        },
      };
      out.push(th);
    }
  }
  return out;
}

/**
 * `alphSwitchList` (`p_switch.c:49-97`): every switch texture and the one it becomes.
 *
 * All three episodes' rows are transcribed, not only the nineteen the shareware episode uses.
 * `P_InitSwitchList` filters by `gamemode` at startup, which this port has no equivalent of -- and
 * a table trimmed to the WAD in hand is a hole the next WAD finds. A name absent from the WAD is
 * simply never matched.
 *
 * Doom holds this as `switchlist[]`, a flat array of texture NUMBERS, and finds a switch's partner
 * with `switchlist[i^1]` -- which works in both directions off one table. The pair is held here as
 * a Map in each direction for the same reason: a switch that has been pressed must be able to
 * become a switch that has not.
 */
const SWITCH_PAIRS = Object.freeze([
  // Doom shareware episode 1
  ["SW1BRCOM", "SW2BRCOM"], ["SW1BRN1", "SW2BRN1"], ["SW1BRN2", "SW2BRN2"],
  ["SW1BRNGN", "SW2BRNGN"], ["SW1BROWN", "SW2BROWN"], ["SW1COMM", "SW2COMM"],
  ["SW1COMP", "SW2COMP"], ["SW1DIRT", "SW2DIRT"], ["SW1EXIT", "SW2EXIT"],
  ["SW1GRAY", "SW2GRAY"], ["SW1GRAY1", "SW2GRAY1"], ["SW1METAL", "SW2METAL"],
  ["SW1PIPE", "SW2PIPE"], ["SW1SLAD", "SW2SLAD"], ["SW1STARG", "SW2STARG"],
  ["SW1STON1", "SW2STON1"], ["SW1STON2", "SW2STON2"], ["SW1STONE", "SW2STONE"],
  ["SW1STRTN", "SW2STRTN"],
  // Doom registered episodes 2 and 3
  ["SW1BLUE", "SW2BLUE"], ["SW1CMT", "SW2CMT"], ["SW1GARG", "SW2GARG"],
  ["SW1GSTON", "SW2GSTON"], ["SW1HOT", "SW2HOT"], ["SW1LION", "SW2LION"],
  ["SW1SATYR", "SW2SATYR"], ["SW1SKIN", "SW2SKIN"], ["SW1VINE", "SW2VINE"],
  ["SW1WOOD", "SW2WOOD"],
  // Doom II
  ["SW1PANEL", "SW2PANEL"], ["SW1ROCK", "SW2ROCK"], ["SW1MET2", "SW2MET2"],
  ["SW1WDMET", "SW2WDMET"], ["SW1BRIK", "SW2BRIK"], ["SW1MOD1", "SW2MOD1"],
  ["SW1ZIM", "SW2ZIM"], ["SW1STON6", "SW2STON6"], ["SW1TEK", "SW2TEK"],
  ["SW1MARB", "SW2MARB"], ["SW1SKULL", "SW2SKULL"],
]);

/** The partner of a switch texture, in either direction, or `null`. `switchlist[i^1]`. */
export const SWITCH_OF = Object.freeze(new Map(
  SWITCH_PAIRS.flatMap(([a, b]) => [[a, b], [b, a]])));

/** `BUTTONTIME` (`p_spec.h:247`): how long a repeatable switch shows as pressed, in tics. */
export const BUTTONTIME = 35;

/** Which of a sidedef's three textures the switch was found on. `bwhere_e` (`p_spec.h:250`). */
const SWITCH_SLOTS = Object.freeze(["upper", "middle", "lower"]);

/**
 * `P_ChangeSwitchTexture` (`p_switch.c:200-263`): a pressed switch looks pressed.
 *
 * Nothing in this port changed a texture, so every switch in the game stayed in its unpressed state
 * for the whole milestone -- a player had no way to tell a switch they had thrown from one they had
 * not, which on a map with several is the difference between progress and a search.
 *
 * **The front side only, and the FIRST of the three slots that matches.** `P_ChangeSwitchTexture`
 * tests top, then middle, then bottom and returns on the first hit, so a sidedef carrying a switch
 * in two slots changes one of them. Transcribed in that order.
 *
 * **`useAgain` is the whole of the difference between S1 and SR.** A one-shot switch is left
 * pressed and its special cleared; a repeatable one is put on a button list and swaps back after
 * `BUTTONTIME`. `world.spent` is this port's `line->special = 0`, so the clearing half is already
 * done by `fireLine` and only the button is added here.
 */
export function changeSwitchTexture(world, lineIndex, useAgain) {
  const { level } = world;
  const L = level.lines[lineIndex];
  if (!L || L.right < 0) return null;
  const side = level.sides[L.right];
  for (const slot of SWITCH_SLOTS) {
    const was = side[slot];
    const now = SWITCH_OF.get(was);
    if (!now) continue;
    side[slot] = now;
    world.stats.switchesFlipped += 1;
    if (useAgain) {
      world.thinkers.push({
        verb: "button", sector: -1, line: lineIndex, slot, texture: was, timer: BUTTONTIME,
        tick() {
          this.timer -= 1;
          if (this.timer > 0) return false;
          side[slot] = this.texture;
          world.stats.switchesReset += 1;
          return true;
        },
      });
    }
    return { slot, was, now };
  }
  return null;
}

/**
 * `EV_BuildStairs` (`p_floor.c:452-554`): a staircase, and not one step.
 *
 * The port made a `stairs` row one `raiseBy` on each TAGGED sector, so the famous staircase was a
 * single 8-unit lip and E1M3's progression was unreachable. Episode one has exactly one of these --
 * special 7 on E1M3, once -- which is why nothing else in the game showed it.
 *
 * **The chain is linked by the floor TEXTURE and not by the tag.** Only the first step carries the
 * tag; each next step is found by walking the current sector's own two-sided lines for one whose
 * FRONT side is this sector, and taking the back sector if its `floorpic` matches the first step's.
 * That is the whole reason a mapper can build a staircase of arbitrary length with one tagged
 * sector, and the reason a staircase stops where the texture changes.
 *
 * **`height += stairsize` happens BEFORE the already-moving test**, so a step that is already in
 * motion consumes a height anyway and the step after it is two risers higher. Transcribed as
 * written: it is Doom's own behaviour and a mapper could have relied on it.
 *
 * `build8` is `FLOORSPEED/4` with an 8-unit riser and `turbo16` is `FLOORSPEED*4` with 16, and the
 * speed rides the row rather than the verb for the reason `floor`'s does.
 */
function buildStairs(world, lineIndex, row, secs) {
  const { level, secLines } = world;
  const made = [];
  for (const first of secs) {
    if (world.active.has(first)) continue;
    const step = row.step || 8;
    const texture = level.sectors[first].floorPic;
    let secIndex = first;
    let height = level.sectors[first].floor + step;
    made.push({ sector: secIndex, target: height });
    for (;;) {
      let next = -1;
      for (const li of secLines.get(secIndex) || []) {
        const L = level.lines[li];
        if (L.right < 0 || L.left < 0) continue;              // ML_TWOSIDED
        if (level.sides[L.right].sector !== secIndex) continue;  // front side must be this sector
        const back = level.sides[L.left].sector;
        if (level.sectors[back].floorPic !== texture) continue;
        height += step;
        if (world.active.has(back) || made.some((m) => m.sector === back)) continue;
        next = back;
        break;
      }
      if (next < 0) break;
      secIndex = next;
      made.push({ sector: secIndex, target: height });
    }
  }
  const out = [];
  for (const m of made) {
    out.push({
      verb: "floor", sector: m.sector, speed: row.speed, target: m.target,
      tick() { return movePlane(world, m.sector, this.speed, m.target, false) === PLANE.PASTDEST; },
    });
  }
  return out;
}

/**
 * A fired line shows its switch as pressed, if it is a switch at all.
 *
 * **The test is `TRIG.USE` and a target that is not `self`, and that is not a proxy.** In
 * `P_UseSpecialLine` the MANUAL doors -- 1, 26, 27, 28, 31, 32, 33, 34, 117, 118 -- are handed to
 * `EV_VerticalDoor` and never reach `P_ChangeSwitchTexture` (`p_spec.c:1012-1030`); every other USE
 * special calls it. Those manual rows are exactly this table's `target: "self"` rows, because a
 * manual door acts on the line's own back sector and a switch acts on a tag.
 *
 * **Only on success.** `P_UseSpecialLine` writes `if (EV_DoDoor(...)) P_ChangeSwitchTexture(...)`,
 * so a switch whose sectors are all already moving does not change, and this is called from the
 * `fired: true` paths only.
 *
 * `useAgain` is `!row.once`: `P_ChangeSwitchTexture(line, 0)` for an S1 and `(line, 1)` for an SR.
 */
/**
 * `EV_LightTurnOn` (`p_lights.c:41-78`): set every sector with this line's tag to `bright`.
 *
 * **`bright === 0` means "the brightest neighbour", and `bright` is declared OUTSIDE the sector
 * loop.** So the first tagged sector computes the maximum of its own neighbours and writes it, and
 * every later tagged sector is given THAT value without a search of its own -- `if (!bright)` is
 * false by then. Transcribed, not repaired: a corridor of tagged sectors lit by this line all come
 * up to one brightness in the original, and a per-sector search would light the far end of a
 * corridor differently from the near end.
 *
 * The search floor is 0 and not the sector's own light, so a sector brighter than every neighbour
 * is turned DOWN by a "light turn on".
 */
export function lightTurnOn(world, lineIndex, bright) {
  const { level, secLines } = world;
  const tag = level.lines[lineIndex].tag;
  let value = bright;
  let touched = 0;
  for (let i = 0; i < level.sectors.length; i += 1) {
    if (level.sectors[i].tag !== tag) continue;
    if (!value) {
      for (const li of secLines.get(i) || []) {
        const o = otherSector(level, li, i);
        if (o >= 0 && level.sectors[o].light > value) value = level.sectors[o].light;
      }
    }
    level.sectors[i].light = value;
    touched += 1;
  }
  return touched;
}

/**
 * `EV_TurnTagLightsOff` (`p_lights.c:85-118`): every tagged sector down to its darkest neighbour.
 *
 * Per-sector, unlike `EV_LightTurnOn` -- `min` is declared inside the loop there and `bright`
 * outside it, which is the whole asymmetry between the two and is not a reading of either name.
 * `min` starts at the sector's OWN light, so a sector darker than all its neighbours is left alone
 * rather than raised.
 */
export function turnTagLightsOff(world, lineIndex) {
  const { level, secLines } = world;
  const tag = level.lines[lineIndex].tag;
  let touched = 0;
  for (let i = 0; i < level.sectors.length; i += 1) {
    if (level.sectors[i].tag !== tag) continue;
    level.sectors[i].light = minSurroundingLight(level, secLines, i,
      level.sectors[i].light);
    touched += 1;
  }
  return touched;
}

/**
 * `EV_StartLightStrobing` (`p_lights.c:239-256`): a slow strobe on every tagged sector.
 *
 * **It skips a sector with `specialdata`** -- a sector whose floor or ceiling is already moving
 * gets no strobe, and the line still counts as fired. That is the one light function that consults
 * `world.active`, and the reason is the original's: a light thinker and a plat thinker would both
 * be hung off one `specialdata` field there.
 *
 * `SLOWDARK` and `inSync` 0, so the lamps it starts scatter.
 */
export function startLightStrobing(world, lineIndex) {
  const { level } = world;
  const tag = level.lines[lineIndex].tag;
  let started = 0;
  for (let i = 0; i < level.sectors.length; i += 1) {
    if (level.sectors[i].tag !== tag || world.active.has(i)) continue;
    const th = strobeThinker(world, i, false, false);
    world.lights.push(th);
    started += 1;
  }
  return started;
}

/**
 * The animated line specials (`p_spec.c:1113-1124`, registry at `:1335-1347`).
 *
 * One case in the original: **special 48 adds `FRACUNIT` to its FRONT side's `textureoffset`, every
 * tic, for ever.** Not a thinker and not triggered -- `P_UpdateSpecials` walks a list built once at
 * load, so a 48 cannot be fired, spent or stopped, and `LINE_SPECIALS` must not carry a row for it.
 * Eleven lines in episode one are 48 and all eleven were still.
 *
 * **`scrollBase` is the side's own `xOff` as the WAD spelled it**, for `baseLight`'s reason (426):
 * the parsed level is shared between worlds and with the renderer, so the offset has to be
 * restorable or a second world starts wherever the first one's scroll reached.
 */
export function scrollers(world) {
  const { level } = world;
  const out = [];
  for (let i = 0; i < level.lines.length; i += 1) {
    if (level.lines[i].special !== 48) continue;
    const sideIndex = level.lines[i].right;
    if (sideIndex < 0) continue;
    const side = level.sides[sideIndex];
    if (side.scrollBase === undefined) side.scrollBase = side.xOff;
    side.xOff = side.scrollBase;
    out.push({ verb: "scroll", line: i, side: sideIndex });
  }
  return out;
}

/** One tic of every scroller: `+= FRACUNIT`, which is one texture unit. */
export function runScrollers(world) {
  for (const sc of world.scrollers) {
    world.level.sides[sc.side].xOff += 1;
    world.stats.scrollSteps += 1;
  }
}

/**
 * `EV_StopPlat` (`p_plats.c:294-307`) and `P_ActivateInStasis` (`:276-289`).
 *
 * A stop puts every active plat with the line's tag into `in_stasis`, remembering which way it was
 * going; a later `perpetualRaise` on the same tag takes them out again. **A stopped plat keeps its
 * sector's `world.active` slot**, as the original keeps it on `activeplats` -- that list is what
 * `P_ActivateInStasis` searches, so a plat dropped from it could never be restarted.
 *
 * The stasis flag lives on the thinker and not in a second table, so `runTic` needs no knowledge of
 * it: a stopped plat's own `tick` returns early.
 */
export function stopPlats(world, tag) {
  let stopped = 0;
  for (const th of world.thinkers) {
    if (th.verb !== "plat" || th.stasis || world.level.sectors[th.sector].tag !== tag) continue;
    th.oldState = th.state;
    th.stasis = true;
    stopped += 1;
  }
  return stopped;
}

/** The other half: a `perpetualRaise` on a tag restarts the plats a stop left there. */
export function activateInStasis(world, tag) {
  let woken = 0;
  for (const th of world.thinkers) {
    if (th.verb !== "plat" || !th.stasis || world.level.sectors[th.sector].tag !== tag) continue;
    th.state = th.oldState;
    th.stasis = false;
    woken += 1;
  }
  return woken;
}

function pressSwitch(world, lineIndex, row) {
  /* `TRIG.SHOOT` is here too, and for the same reason: `P_ShootSpecialLine` calls
   * `P_ChangeSwitchTexture` for all three of its specials, with `useAgain` 0, 1, 0 -- which is
   * `!row.once` over 24, 46 and 47 exactly as it is over the USE rows. */
  if ((row.trig !== TRIG.USE && row.trig !== TRIG.SHOOT) || row.target === "self") return null;
  return changeSwitchTexture(world, lineIndex, !row.once);
}

/** Which sectors a special acts on. `self` is the line's own back sector and takes no tag. */
function targetsOf(world, lineIndex, row) {
  const { level } = world;
  const L = level.lines[lineIndex];
  if (row.target === "none") return [];
  if (row.target === "self") {
    return L.left >= 0 ? [level.sides[L.left].sector] : [];
  }
  if (!L.tag) return [];
  const out = [];
  for (let i = 0; i < level.sectors.length; i += 1) {
    if (level.sectors[i].tag === L.tag) out.push(i);
  }
  return out;
}

/**
 * Fire a line's special. Returns what happened, so a caller can tell a locked door from a line with
 * no special at all -- three different outcomes a player needs three different responses to.
 */
export function fireLine(world, lineIndex, trigger, actor, side = 0) {
  const L = world.level.lines[lineIndex];
  if (!L || !L.special) return { fired: false, why: "no-special" };
  const row = LINE_SPECIALS[L.special];
  if (!row) return { fired: false, why: "unimplemented", special: L.special };
  if (row.trig !== trigger) return { fired: false, why: "wrong-trigger", want: row.trig };
  if (world.spent.has(lineIndex)) return { fired: false, why: "spent" };
  /* `P_UseSpecialLine`'s own two tests on a non-player (`p_switch.c:299-316`), in its order: the
   * secret flag first, then an allowlist of four manual doors. 32/33/34 are the manual KEY doors,
   * which are in the original's allowlist and then refused by `EV_VerticalDoor`'s `if (!player)`;
   * here `row.key` refuses them below, so only row 1 carries `monster`. The outcomes agree -- the
   * door does not open either way -- and the two differ by one tic: the original's
   * `P_UseSpecialLine` answers true for a monster at a locked manual door, so `P_Move` reports a
   * successful step and `A_Chase` waits a tic before re-choosing. Not modelled, and said so here
   * rather than left to be rediscovered. */
  /* **`TRIG.SHOOT` is excluded, and not because a monster may shoot anything.**
   * `P_ShootSpecialLine` carries its OWN allowlist -- one case, special 46 -- and neither of
   * `P_UseSpecialLine`'s two tests: no `ML_SECRET` test and no consultation of the row
   * (`p_spec.c:1271-1283`). `MONSTER_SHOOTABLE` is that allowlist, applied by `shootSpecialLine`
   * before it gets here, so running this gate as well would refuse a monster's bullet at the one
   * special the original lets it fire. */
  if (actor && actor.monster && trigger !== TRIG.SHOOT) {
    if (L.flags & ML_SECRET) return { fired: false, why: "secret" };
    if (!row.monster) return { fired: false, why: "monsters-may-not" };
  }
  /* The card the player picked up IS the card the door tests. `EV_VerticalDoor`
   * (`p_doors.c:369-410`) reads `player->cards[it_bluecard]`, and `P_GiveCard` (`p_inter.c:281`)
   * writes that same array -- one fact, one place.
   *
   * This read `world.keys`, a Set nothing in the tree ever added to, while `collect` wrote
   * `player.keys`. Two copies of one fact, and the unwritten one was the one the door asked: every
   * locked door in the episode was locked for ever, including E1M1's blue door, which is not
   * optional. A second copy is how the two drift; here it was born drifted (406).
   *
   * A monster gets no key door at all, as in the original -- `EV_VerticalDoor` returns early when
   * `thing->player` is null, so `actor.keys` being undefined is the right refusal and not an
   * accident of the lookup. */
  if (row.key && !(actor && actor.keys && actor.keys[row.key])) {
    return { fired: false, why: "locked", key: row.key };
  }

  /* `P_UseSpecialLine` case 11 is TWO statements -- `P_ChangeSwitchTexture(line, 0)` and then
   * `G_ExitLevel()` -- and this branch had only the second, which is 473.
   *
   * `pressSwitch` is below every other verb's call site and this one returns before reaching any of
   * them, so the exit was the one switch in the game that did not look pressed. It is worse than a
   * missing picture because the row is `once`: the line is spent by the statement above, so the
   * press is consumed, the texture does not move, and a second press answers `spent` for ever. A
   * reader gets a wall that reads as scenery and no way to learn otherwise -- `src/doc/doom.txt`
   * calls this the live-looking control, and this is one with the lever filed off.
   *
   * It is correct for 52 and 124 too without a test here: those are `TRIG.WALK`, `pressSwitch`
   * returns null for anything that is not USE or SHOOT, and `P_CrossSpecialLine`'s own case 52
   * likewise changes no texture. */
  if (row.verb === "exit") {
    world.exitRequested = row.secret ? "secret" : "normal";
    world.spent.add(lineIndex);
    pressSwitch(world, lineIndex, row);
    return { fired: true, verb: "exit" };
  }

  if (row.verb === "teleport") {
    // `if (!thing->player)` guards 125 and 126, and `actor.monster` is this port's own spelling of
    // it -- `world.player` carries no `monster` field, so an absent flag is the player.
    if (row.monsterOnly && !(actor && actor.monster)) {
      return { fired: false, why: "monsters-only" };
    }
    const r = teleportThing(world, lineIndex, actor, side);
    /* **The line is spent whether or not the teleport happened.** `P_CrossSpecialLine` writes
     * `line->special = 0` on the statement AFTER the `EV_Teleport` call for 39 and 125, outside
     * any test of its return value (`p_spec.c:658-662`, `:766-772`). So a W1 teleporter whose
     * destination marker is missing is spent on the first crossing and dead for the rest of the
     * level. Transcribed rather than improved: a reader walking back over it gets the original's
     * silence. */
    if (row.once) world.spent.add(lineIndex);
    return r.fired
      ? { fired: true, verb: "teleport", ...r }
      : { fired: false, why: r.why, verb: "teleport" };
  }

  /* The light verbs. **Before `targetsOf`, which every other verb runs first.** A light writes a
   * sector's own `light` field and hangs no thinker, and the original's three light functions
   * compare `sector->tag == line->tag` with NO tag-0 guard (`p_lights.c:41-118`;
   * `P_FindSectorFromLineTag` has none either). So a tagless light line acts on every untagged
   * sector -- 175 of E1M1's 182 -- where `targetsOf` answers an empty list for one. */
  if (row.verb === "light") {
    let touched = 0;
    if (row.kind === "strobe") touched = startLightStrobing(world, lineIndex);
    else if (row.kind === "off") touched = turnTagLightsOff(world, lineIndex);
    else touched = lightTurnOn(world, lineIndex, row.bright);
    /* **Fired even when it touched nothing**, which is the original's answer: `EV_LightTurnOn` and
     * `EV_TurnTagLightsOff` return void, and `P_CrossSpecialLine` clears the special regardless.
     * A switch is pressed on the same terms. */
    if (row.once) world.spent.add(lineIndex);
    pressSwitch(world, lineIndex, row);
    world.stats.lightLinesFired += 1;
    return { fired: true, verb: "light", kind: row.kind || "on", sectors: touched };
  }

  /* `EV_StopPlat`. **A verb of its own, and before `targetsOf` for the light verbs' reason**: it
   * acts on the THINKERS carrying a tag, starts none, and names no target sector -- so
   * `targetsOf`, whose answer for `target: "none"` is an empty list, refuses it outright. */
  if (row.verb === "stop") {
    const stopped = stopPlats(world, L.tag);
    if (row.once) world.spent.add(lineIndex);
    pressSwitch(world, lineIndex, row);
    world.stats.platsStopped += stopped;
    return { fired: true, verb: "stop", sectors: stopped };
  }

  const secs = targetsOf(world, lineIndex, row);
  if (!secs.length) return { fired: false, why: "no-target" };

  /* `EV_BuildStairs` walks a chain of its own and so cannot share the per-tagged-sector loop below:
   * the sectors it moves are found from the first one's lines, and their targets are cumulative. */
  if (row.verb === "stairs") {
    const steps = buildStairs(world, lineIndex, row, secs);
    for (const th of steps) {
      world.active.set(th.sector, th);
      world.thinkers.push(th);
    }
    if (!steps.length) return { fired: false, why: "already-moving" };
    if (row.once) world.spent.add(lineIndex);
    pressSwitch(world, lineIndex, row);
    return { fired: true, verb: "stairs", sectors: secs.length, started: steps.length };
  }

  /* `EV_DoPlat`'s `case perpetualRaise: P_ActivateInStasis(line->tag);` (`p_plats.c:156-158`),
   * BEFORE its own sector loop. A sector holding a stopped plat is skipped by that loop -- it still
   * has `specialdata` -- so without this a stopped perpetual lift could never be restarted and the
   * only visible effect of special 53 on that tag would be nothing at all. */
  let woken = 0;
  if (row.kind === "perpetualRaise") {
    woken = activateInStasis(world, L.tag);
    world.stats.platsRestarted += woken;
  }

  let started = 0;
  for (const s of secs) {
    // A door already moving is RE-triggered rather than doubled: Doom reverses a door the player
    // uses while it is closing. One thinker per sector is the invariant that makes that
    // expressible.
    const live = world.active.get(s);
    if (live) {
      if (row.verb === "door" && live.verb === "door" && trigger === TRIG.USE) {
        live.state = live.state === "closing" ? "opening" : "closing";
        live.wait = 0;
        started += 1;
      }
      continue;
    }
    let th = null;
    if (row.verb === "door") th = doorThinker(world, s, row);
    else if (row.verb === "plat") th = platThinker(world, s, row, lineIndex);
    else if (row.verb === "floor") th = floorThinker(world, s, row);
    if (!th) continue;
    world.active.set(s, th);
    world.thinkers.push(th);
    started += 1;
  }
  if (!started) return { fired: false, why: "already-moving" };
  if (row.once) world.spent.add(lineIndex);
  pressSwitch(world, lineIndex, row);
  return { fired: true, verb: row.verb, sectors: secs.length, started };
}

/** `MT_TELEPORTMAN`'s doomednum. It is in `THING_MARKERS`, so it is never drawn and never spawned
 *  as a mobj -- a destination is a POSITION and an ANGLE, which is all `EV_Teleport` reads off it
 *  (416). */
const TELEPORTMAN = 14;

/**
 * `P_TeleportMove` (`p_map.c:112-176`): put a thing at a point, killing whatever is standing there.
 *
 * **It consults no lines at all.** The floor and ceiling come from the destination SUBSECTOR, so a
 * teleport lands a thing in a sector it could not have walked into -- which is the whole point of
 * one. Running the ordinary `checkPosition` here instead would refuse a destination inside a
 * doorway or hard against a wall, and those are exactly where mappers put them.
 *
 * `PIT_StompThing` (`p_map.c:81-107`) is the other half: a PLAYER stomps anything shootable in the
 * way for 10,000, and a MONSTER's teleport fails rather than stomping -- "monsters don't stomp
 * things except on boss level", which is map 30 and not in episode one. So a monster teleporting
 * into an occupied spot simply does not go.
 */
function teleportMove(world, thing, x, y) {
  const { level } = world;
  const blockdistOf = (other) => (other.radius || 0) + (thing.radius || 0);
  const things = world.player ? [world.player, ...world.mobjs] : world.mobjs;
  let stomped = 0;
  const victims = [];
  for (const other of things) {
    if (other === thing) continue;                                      // "don't clip against self"
    if (other.health <= 0 || other.phase === MOBJ.GONE) continue;       // !MF_SHOOTABLE
    const bd = blockdistOf(other);
    if (Math.abs(other.x - x) >= bd || Math.abs(other.y - y) >= bd) continue;
    // `!tmthing->player && gamemap != 30` -- a monster's move is refused, and nothing is hurt.
    if (thing !== world.player) return { ok: false, why: "occupied", stomped: 0 };
    victims.push(other);
  }
  for (const other of victims) {
    if (other === world.player) damagePlayer(world, other, 10000);
    // `P_DamageMobj (thing, tmthing, tmthing, 10000)`: the stomper is both inflictor and source.
    else damageMobj(world, other, 10000, thing);
    stomped += 1;
  }
  const sec = sectorAt(level, x, y);
  if (sec < 0) return { ok: false, why: "off-map", stomped };
  thing.floorZ = level.sectors[sec].floor;
  thing.ceilZ = level.sectors[sec].ceil;
  thing.x = x;
  thing.y = y;
  thing.sector = sec;
  return { ok: true, stomped };
}

/**
 * `EV_Teleport` (`p_telept.c:45-126`).
 *
 * The destination is a THING and not a sector: the line's tag names a sector, and the engine looks
 * for an `MT_TELEPORTMAN` standing in it. The scan order is the original's -- the outer loop is
 * over sectors in table order and the inner over spawn order -- so a tag matching two sectors
 * sends a thing to the lower-numbered one, which is a map's business and not this function's.
 *
 * `side === 1` is the refusal that lets a player walk back OUT of a teleporter's landing pad
 * without being sent away again. It is the reason `fireLine` has a `side` parameter at all.
 */
function teleportThing(world, lineIndex, thing, side) {
  const { level } = world;
  const L = level.lines[lineIndex];
  if (!thing) return { fired: false, why: "no-actor" };
  if (thing.missile) return { fired: false, why: "missile" };
  if (side === 1) return { fired: false, why: "back-side" };
  const tag = L.tag;
  for (let i = 0; i < level.sectors.length; i += 1) {
    if (level.sectors[i].tag !== tag) continue;
    for (const th of level.things) {
      if (th.type !== TELEPORTMAN) continue;
      if (sectorAt(level, th.x, th.y) !== i) continue;
      const moved = teleportMove(world, thing, th.x, th.y);
      if (!moved.ok) return { fired: false, why: moved.why };
      /* "thing->z = thing->floorz;" -- a thing arrives standing on the destination's floor,
       * whatever height it left from. The comment beside it in the original is "fixme: not
       * needed?"; it is needed here, since nothing else re-reads z until the next tic. */
      thing.z = thing.floorZ;
      thing.angle = (th.angle || 0) * Math.PI / 180;
      thing.momx = 0;
      thing.momy = 0;
      if (thing.momz !== undefined) thing.momz = 0;
      // `if (thing->player) thing->reactiontime = 18;` -- stillness on arrival, 18 tics of it.
      if (thing === world.player) thing.reaction = 18;
      world.stats.teleports += 1;
      world.stats.teleportStomps += moved.stomped;
      return { fired: true, to: { x: th.x, y: th.y }, sector: i, stomped: moved.stomped };
    }
  }
  return { fired: false, why: "no-destination" };
}

/**
 * `P_AproxDistance` (`p_maputl.c:48-58`): Doom's distance, which is not a hypotenuse.
 *
 * `dx + dy - (min(dx, dy) >> 1)` -- an octagonal approximation, cheaper than a square root on a
 * 386 and up to about 12% wide of the true distance. It is cited here because `P_ZMovement`'s
 * float branch compares a distance against `delta * 3` and the comparison is only Doom's if the
 * distance is.
 *
 * **Every site Doom measures with this now uses it** (439): `P_CheckMeleeRange`
 * (`p_enemy.c:183`), `P_CheckMissileRange` (`:216`), `P_LookForPlayers`' behind-the-back test
 * (`:545`) and `P_SpawnMissile`'s travel time (`p_mobj.c:917`). The measurement that was owed was
 * taken before the conversion, from outside the engine: 75 of 2,380 firing decisions over three
 * maps flip, 3.2%, and 0 of 2,380 melee-reach tests do.
 *
 * **Two sites are deliberately still `Math.hypot` and neither has a counterpart here.**
 * `sightBetween3D`'s `span` is a slope denominator, where `P_CheckSight` uses the intercept
 * FRACTION and no distance at all; and the renderer's seg length answers `R_PointToDist`, which is
 * a real distance in the original too. `P_SlideMove`'s `movelen` (`p_map.c:625`) is the one
 * genuine omission left, and `P_SlideMove` proper is owed as a whole.
 */
export function aproxDistance(dx, dy) {
  const ax = Math.abs(dx), ay = Math.abs(dy);
  return ax + ay - (Math.min(ax, ay) / 2);
}

/**
 * `P_ZMovement` (`p_mobj.c:246-349`): the whole of a thing's vertical life, once a tic.
 *
 * Before this existed, `tryMove` wrote `thing.z = pos.floorZ` and nothing fell. The symptoms were
 * three and looked unrelated: a player walked off a ledge and ARRIVED at the bottom in the same
 * tic with no fall, a monster whose step took it over a pit stood in the air over it, and the
 * Cacodemon -- whose whole behaviour is to float up to the player's eye level -- sat on the floor.
 *
 * **The floor test is `<=` and the gravity branch is its `else`**, so a thing resting on the floor
 * takes no gravity at all and `momz` stays 0. The first tic of a fall is therefore
 * `momz = -GRAVITY * 2` and not `-GRAVITY`: a thing that has just left the floor has `momz === 0`,
 * and the original special-cases exactly that.
 *
 * **Missiles are not run here.** `P_ZMovement` explodes an `MF_MISSILE` that reaches a plane, and
 * this port runs missiles in `runMissiles` with their own integration and their own
 * `P_ExplodeMissile` call. One subject, one place: a second explosion path here would be a second
 * definition of what hitting a floor means.
 *
 * The player's smooth step-up and the squat on a hard landing are the VIEW's half and are reported
 * rather than applied -- `stepUp` and `hardLanding` are what `P_CalcHeight` reads.
 */
export function zMovement(world, mo) {
  const out = { stepUp: 0, hardLanding: 0, landed: 0, fell: 0, floated: 0, hitCeiling: 0 };
  const isPlayer = mo === world.player;
  /* "check for smooth step up": the floor came up under a player who has not risen to meet it yet.
   * The eye is dropped by the step the body did not climb and given the ease back, HERE and not in
   * the caller, because that is where `p_mobj.c:251-257` writes it -- and a caller applying it
   * would be a second copy of the expression, reachable by no control that patches this one. */
  if (isPlayer && mo.z < mo.floorZ) {
    out.stepUp = mo.floorZ - mo.z;
    mo.viewheight -= out.stepUp;
    mo.deltaviewheight = (VIEW_HEIGHT - mo.viewheight) / VIEW_SHIFT;
  }

  mo.z += mo.momz || 0;

  /* "float down towards target if too close". The target's EYE is `target->z + height/2`, and the
   * `dist < delta * 3` test is why a Cacodemon rises steeply when it is near and barely at all
   * across a room. `MF_INFLOAT` is set by `A_Chase` while a monster is deliberately changing
   * height, and nothing in this port sets it, so the guard is written and its absence stated. */
  if (mo.float && mo.target && !mo.inFloat) {
    const dist = aproxDistance(mo.x - mo.target.x, mo.y - mo.target.y);
    const delta = (mo.target.z + mo.height / 2) - mo.z;
    if (delta < 0 && dist < -(delta * 3)) { mo.z -= FLOATSPEED; out.floated = -1; }
    else if (delta > 0 && dist < delta * 3) { mo.z += FLOATSPEED; out.floated = 1; }
  }

  if (mo.z <= mo.floorZ) {
    if ((mo.momz || 0) < 0) {
      // "Squat down ... after hitting the ground (hard)" -- eight tics of gravity is the threshold.
      if (isPlayer && mo.momz < -GRAVITY * 8) {
        out.hardLanding = -mo.momz;
        // `player->deltaviewheight = mo->momz>>3;` -- negative, so the eye goes down before it
        // climbs. Written here for the step-up's reason (`p_mobj.c:306`).
        mo.deltaviewheight = mo.momz / VIEW_SHIFT;
      }
      mo.momz = 0;
    }
    mo.z = mo.floorZ;
    out.landed = 1;
  } else if (!mo.noGravity) {
    mo.momz = (mo.momz || 0) === 0 ? -GRAVITY * 2 : mo.momz - GRAVITY;
    out.fell = 1;
  }

  if (mo.z + mo.height > mo.ceilZ) {
    if ((mo.momz || 0) > 0) mo.momz = 0;
    mo.z = mo.ceilZ - mo.height;
    out.hitCeiling = 1;
  }
  return out;
}

/** One tic. Thinkers that report done are removed, and their sector freed for the next trigger. */
export function runTic(world) {
  world.tics += 1;
  const keep = [];
  for (const th of world.thinkers) {
    if (th.tick()) world.active.delete(th.sector);
    else keep.push(th);
  }
  world.thinkers = keep;
  // The lights, which retire for nothing and so are never in `keep`.
  for (const li of world.lights) li.tick();
  // The scrolling walls, which are not thinkers at all.
  runScrollers(world);
  /* The monsters, after the sectors. Doom runs its mobj thinkers in the same list as its sector
   * thinkers; the order matters only where a lift carries a monster, which this port does not
   * do -- stated rather than implied, because a reader looking for it will not find it. */
  for (const mo of world.mobjs) {
    if (mo.phase === MOBJ.GONE) continue;
    /* `P_MobjThinker`'s own gate: `if (mo->z != mo->floorz || mo->momz) P_ZMovement (mobj);`
     * (`p_mobj.c:426-435`). A thing standing still on the floor is not integrated at all, which
     * is why a level of idle monsters costs nothing here. */
    if (mo.z !== mo.floorZ || mo.momz) {
      const fell = zMovement(world, mo);
      if (fell.fell) world.stats.fallTics += 1;
      if (fell.floated) world.stats.floatSteps += 1;
    }
    const act = runMobjTic(mo);
    if (act) doAction(world, mo, act);
  }
  // The missiles, after the things that fire them, so one spawned this tic moves on the next.
  runMissiles(world);
  // The splats, after the missiles for the same reason: an explosion's puff is this tic's.
  runSplats(world);
  return world.thinkers.length;
}

/**
 * `P_UseLines`: the use key. Doom casts a ray 64 units ahead and takes the FIRST line with a
 * special -- not the nearest usable one, the first one hit, because a blank wall in front of a
 * switch is supposed to stop you using the switch through it.
 */
export const USE_RANGE = 64;

export function useLines(world, actor) {
  const { level } = world;
  const x2 = actor.x + Math.cos(actor.angle) * USE_RANGE;
  const y2 = actor.y + Math.sin(actor.angle) * USE_RANGE;
  const pad = USE_RANGE;
  const seen = new Set();
  const cand = linesNear(level,
    Math.min(actor.x, x2) - pad, Math.max(actor.x, x2) + pad,
    Math.min(actor.y, y2) - pad, Math.max(actor.y, y2) + pad, seen);

  /* `P_PathTraverse` visits the lines a ray crosses IN ORDER OF DISTANCE, and `PTR_UseTraverse` is
   * run against each in turn. The order is the mechanism and not an optimisation: a line with no
   * special does NOT end the search. `PTR_UseTraverse` asks `P_LineOpening` for it, stops with
   * `sfx_noway` only when the gap is shut -- "can't use through a wall" -- and otherwise returns
   * true, which carries the trace on to the line behind it.
   *
   * **Taking the nearest line alone is what shipped, and it shut most of E1M1 off.** A player
   * standing at a door is usually also facing a non-special two-sided line a few units in front of
   * it: the step the door sits on, or the edge of its alcove. Measured by pressing Use at all 20 of
   * E1M1's manual doors (`bench/m37-doom/specials.mjs`), 15 opened and 5 answered `no-special` for
   * a line the player cannot see. A reader meets that as a map with nowhere left to go (399). */
  const hits = [];
  for (const li of cand) {
    const L = level.lines[li];
    const ax = level.vertX[L.v1], ay = level.vertY[L.v1];
    const bx = level.vertX[L.v2], by = level.vertY[L.v2];
    const rx = x2 - actor.x, ry = y2 - actor.y;
    const sx = bx - ax, sy = by - ay;
    const den = rx * sy - ry * sx;
    if (den === 0) continue;
    const t = ((ax - actor.x) * sy - (ay - actor.y) * sx) / den;
    const u = ((ax - actor.x) * ry - (ay - actor.y) * rx) / den;
    if (t < 0 || t > 1 || u < 0 || u > 1) continue;
    hits.push({ li, t });
  }
  if (!hits.length) return { fired: false, why: "nothing-in-reach" };
  hits.sort((a, b) => a.t - b.t);

  let passed = 0;
  for (const { li, t } of hits) {
    const L = level.lines[li];
    if (!L.special) {
      const open = lineOpening(level, L);
      // A one-sided line has no opening at all, which is the wall case.
      if (!open || open.top - open.bottom <= 0) {
        return { fired: false, why: "no-way", line: li, distance: t * USE_RANGE, passed };
      }
      passed += 1;
      continue;
    }
    // ...and one special per press: `PTR_UseTraverse` returns false after firing.
    /* `P_UseLines`: "side = 0; if (P_PointOnLineSide (usething->x, usething->y, in->d.line)) side =
     * 1;" -- the side the user is standing on NOW, where a crossing passes the side it came FROM
     * (`p_map.c:943-947`). The two are different questions and only one call site has a "from". */
    const side = pointOnLineSide(level, L, actor.x, actor.y);
    return {
      ...fireLine(world, li, TRIG.USE, actor, side),
      line: li, distance: t * USE_RANGE, passed,
    };
  }
  return { fired: false, why: "nothing-usable", passed };
}

/** Every line a move crossed, for the walk-over triggers. Doom's `P_CrossSpecialLine`. */
export function crossLines(world, actor, fromX, fromY, toX, toY) {
  const { level } = world;
  const pad = 32;
  const seen = new Set();
  const cand = linesNear(level, Math.min(fromX, toX) - pad, Math.max(fromX, toX) + pad,
    Math.min(fromY, toY) - pad, Math.max(fromY, toY) + pad, seen);
  const fired = [];
  for (const li of cand) {
    const L = level.lines[li];
    if (!L.special) continue;
    const ax = level.vertX[L.v1], ay = level.vertY[L.v1];
    const bx = level.vertX[L.v2], by = level.vertY[L.v2];
    const s1 = Math.sign((toX - fromX) * (ay - fromY) - (toY - fromY) * (ax - fromX));
    const s2 = Math.sign((toX - fromX) * (by - fromY) - (toY - fromY) * (bx - fromX));
    const s3 = Math.sign((bx - ax) * (fromY - ay) - (by - ay) * (fromX - ax));
    const s4 = Math.sign((bx - ax) * (toY - ay) - (by - ay) * (toX - ax));
    if (!(s1 * s2 < 0 && s3 * s4 < 0)) continue;
    /* `P_TryMove`: "oldside = P_PointOnLineSide (oldx, oldy, ld);" and the special fires with THAT
     * side (`p_map.c:505-512`). The side the thing came FROM, not the side it is on now -- a
     * teleporter's one-way refusal is read off it, so passing the arrival side would send a player
     * stepping off the destination pad straight back (416). */
    const r = fireLine(world, li, TRIG.WALK, actor, pointOnLineSide(level, L, fromX, fromY));
    if (r.fired) fired.push({ line: li, ...r });
  }
  return fired;
}



/* ---- §15 P_Random -----------------------------------------------------------------------------
 *
 * `m_random.c`. Doom has no random number generator: it has a 256-byte TABLE and an index, and
 * every chance in the game is `rndtable[++prndindex & 0xff]`. That is why a Doom demo replays
 * identically, and it is why every probability in `p_enemy.c` and `p_pspr.c` is written as a
 * comparison against a table read rather than against a float.
 *
 * Porting this is what removes the need to invent anything. Before it existed, this file carried a
 * hand-made `missileChance` curve, a hand-made `hitChance` falloff and expected-value damage in
 * place of rolls -- three approximations, each with its own bug, and each reported by a reader as
 * a defect. `P_CheckMissileRange` and `P_GunShot` are transcribable verbatim once the table is
 * here, and then there is no curve to get wrong.
 *
 * PROVENANCE, STATED: the table below is transcribed and has NOT been byte-verified against
 * `m_random.c`, because this tree has no copy of the released source to check it against. What it
 * is verified to be is 256 entries, every one a byte, which `selfTestRandom` asserts at module
 * load. A reader with the source should diff it; an error would make this port's rolls differ from
 * Doom's in detail while remaining deterministic and correctly shaped, which is a difference no
 * clause here would catch. That is the honest limit of it.
 */
const RND_TABLE = Object.freeze([
  0, 8, 109, 220, 222, 241, 149, 107, 75, 248, 254, 140, 16, 66,
  74, 21, 211, 47, 80, 242, 154, 27, 205, 128, 161, 89, 77, 36,
  95, 110, 85, 48, 212, 140, 211, 249, 22, 79, 200, 50, 28, 188,
  52, 140, 202, 120, 68, 145, 62, 70, 184, 190, 91, 197, 152, 224,
  149, 104, 25, 178, 252, 182, 202, 182, 141, 197, 4, 81, 181, 242,
  145, 42, 39, 227, 156, 198, 225, 193, 219, 93, 122, 175, 249, 0,
  175, 143, 70, 239, 46, 246, 163, 53, 163, 109, 168, 135, 2, 235,
  25, 92, 20, 145, 138, 77, 69, 166, 78, 176, 173, 212, 166, 113,
  94, 161, 41, 50, 239, 49, 111, 164, 70, 60, 2, 37, 171, 75,
  136, 156, 11, 56, 42, 146, 138, 229, 73, 146, 77, 61, 98, 196,
  135, 106, 63, 197, 195, 86, 96, 203, 113, 101, 170, 247, 181, 113,
  80, 250, 108, 7, 255, 237, 129, 226, 79, 107, 112, 166, 103, 241,
  24, 223, 239, 120, 198, 58, 60, 82, 128, 3, 184, 66, 143, 224,
  145, 224, 81, 206, 163, 45, 63, 90, 168, 114, 59, 33, 159, 95,
  28, 139, 123, 98, 125, 196, 15, 70, 194, 253, 54, 14, 109, 226,
  71, 17, 161, 93, 186, 87, 244, 138, 20, 52, 123, 251, 26, 36,
  17, 46, 52, 231, 232, 76, 31, 221, 84, 37, 216, 165, 212, 106,
  197, 242, 98, 43, 39, 175, 254, 145, 190, 84, 118, 222, 187, 136,
  120, 163, 236, 249,
]);

/** What `m_random.c` asserts about itself, checked at module load: 256 bytes, no more, no less. */
export function selfTestRandom() {
  if (RND_TABLE.length !== 256) {
    throw new Error(`P_Random's table has ${RND_TABLE.length} entries, not 256`);
  }
  for (const v of RND_TABLE) {
    if (!Number.isInteger(v) || v < 0 || v > 255) {
      throw new Error(`P_Random's table holds ${v}, which is not a byte`);
    }
  }
  return RND_TABLE.length;
}
selfTestRandom();

/** The game's own index into the table. One per world, not per module, so two worlds in one
 *  process do not share a sequence -- `bench/m37-doom/` renders several levels in one run. */
export function makeRandom(seed = 0) {
  return { index: seed & 0xff };
}

/** `P_Random`. Advances the index and returns the byte, 0 to 255. */
export function pRandom(rnd) {
  rnd.index = (rnd.index + 1) & 0xff;
  return RND_TABLE[rnd.index];
}

/** `(P_Random() - P_Random())`, which is how Doom gets a signed spread. Two reads, in that order:
 *  one read halved is a different distribution and a different sequence. */
export function pRandomSpread(rnd) {
  return pRandom(rnd) - pRandom(rnd);
}


/* ---- §10 actors ------------------------------------------------------------------------------
 *
 * `info.c`. Doom has no monster code in the sense a reader expects: it has a state table, and a
 * monster is a cursor walking it. Each state is a sprite, a frame, a duration in tics, an action
 * to
 * run on entry, and the state to go to next. `P_SetMobjState` moves the cursor and calls the
 * action; `P_MobjThinker` counts the duration down. Everything a monster does -- looking, chasing,
 * attacking, flinching, dying -- is a path through that table, which is why the engine can be so
 * small and why a monster's behaviour is DATA rather than logic.
 *
 * The real table is 967 states. This is not all of them, and the compression is stated rather than
 * hidden: the humanoid monsters all share one SHAPE -- two standing frames, four walking frames
 * doubled, a three-state attack, a two-state flinch, a death run and a gib run -- so a type is
 * written here as that shape's parameters instead of as its states. What the compression loses is
 * the states that do not fit it: the Lost Soul's charge, the Cacodemon's float, the Archvile's
 * resurrection, and every `A_` action that is not one of the seven below. Those are named in
 * `src/doc/doom.txt` as absent rather than approximated, because a monster that LOOKS right and
 * acts wrong is the failure this file's own rules are about.
 *
 * The frame letters are not decoration. They index the sprite rotations `src/bin/doom.mjs`'s
 * sprite table already decodes, so a state advancing its frame is the animation, and a monster
 * drawn forever on frame `A` -- which is what shipped before this section -- is a monster whose
 * state machine is not running.
 */

/** The actions a state may run on entry. Named here and implemented per `P_` function; a state
 *  naming an action this table does not have refuses at module load rather than silently idling. */
export const ACTIONS = Object.freeze([
  "look",     // A_Look: notice a player, and wake
  "chase",    // A_Chase: step towards the target, or attack if in reach
  "face",     // A_FaceTarget: turn to the target before swinging
  "attack",   // the type's own attack, melee or missile
  "pain",     // A_Pain: the flinch sound, which is all it is
  "scream",   // A_Scream: the death cry
  "fall",     // A_Fall: stop blocking, so a corpse can be walked over
  "explode",  // A_Explode: P_RadiusAttack at 128, which is a barrel's fourth death frame
]);

/**
 * One monster's state shape, as `info.c` writes it for the humanoids.
 *
 * `walk` is a string of frame letters, one per state, which is how Doom doubles them: a zombieman
 * walks `AABBCCDD` at 4 tics each, so each drawn frame lasts 8 tics and the cycle is 32. Writing
 * the doubling out rather than as a repeat count keeps it the same shape as the gib run, which is
 * not doubled.
 *
 * `atk` is a list of `[frame, tics, action]`, because the attack is where the types differ most:
 * a zombieman faces then fires, an imp faces then throws, a demon only bites.
 */
const monster = (spr, opts) => Object.freeze({
  spr,
  stand: opts.stand || "AB",
  standTics: opts.standTics || 10,
  walk: opts.walk || "AABBCCDD",
  walkTics: opts.walkTics || 4,
  atk: Object.freeze((opts.atk || []).map(Object.freeze)),
  /* The pain run, one letter per STATE, which is why every row spells both fields out.
   *
   * `info.c` gives almost every monster TWO pain states and this port had one, so a flinch lasted
   * half as long as Doom's everywhere -- `S_POSS_PAIN`/`S_POSS_PAIN2` are 3 tics each
   * (`info.c:323-324`), and the second is the one carrying `A_Pain`. The imp had no `pain` at all
   * and took the default `"G"`, where `S_TROO_PAIN` is frame H: the wrong FRAME as well as half the
   * length (418).
   *
   * The Cacodemon is `E(3), E(3), F(6)` (`info.c:643-645`) and is written `"EEFF"` at 3, for
   * `walk`'s own reason: two consecutive states showing one frame are indistinguishable from one
   * state of twice the length, and the alternative is a third list of `[frame, tics]` triples for
   * a single row. The Cyberdemon is the one monster with a SINGLE pain state, at 10 tics
   * (`info.c:826`). */
  pain: opts.pain || "G",
  painTics: opts.painTics || 3,
  death: opts.death || "HIJKL",
  deathTics: opts.deathTics || 5,
  /* An optional death chain written as `info.c`'s own rows -- `[letter, tics, action]`, the shape
   * `atk` already uses. A monster's death is five frames of one length with its scream and its
   * `A_Fall` at fixed steps, which `death`/`deathTics` says in two fields; a barrel's is
   * `5,5,5,10,10` with `A_Explode` on the FOURTH, and that delay is what makes a row of them
   * detonate in sequence rather than together (415). Not a new mechanism: `setPhase` and
   * `runMobjTic` already walk a triple list for `atk`. */
  deathChain: opts.deathChain ? Object.freeze(opts.deathChain.map(Object.freeze)) : null,
  /* Whether this thing has an AI at all. A barrel is `MF_SHOOTABLE` with `S_NULL` for its see,
   * pain, melee and missile states and a speed of 0, so it is a mobj that never looks, chases or
   * attacks -- and `look`/`chase` returned for one would run `P_LookForPlayers` on a barrel. */
  mon: opts.mon !== false,
  /* The sprite its DEATH run is drawn from, where that differs from its life. A barrel is BAR1
   * alive and BEXP exploding; no monster changes sprite name, so this is null for every other row
   * and the renderer falls back to `spr`. */
  deathSpr: opts.deathSpr || null,
  /** `FF_FULLBRIGHT` on the death run's frames: an explosion lights itself. */
  deathFull: opts.deathFull === true,
  xdeath: opts.xdeath || "",
  xdeathTics: opts.xdeathTics || 5,
  speed: opts.speed || 8,
  reaction: opts.reaction === undefined ? 8 : opts.reaction,
  painChance: opts.painChance || 0,
  melee: opts.melee || 0,
  missile: opts.missile || 0,
  mass: opts.mass || 100,
  /** `MF_NOBLOOD`: a bullet leaves a puff here and not blood. The barrel is the only row in
   *  episode one that carries it (`info.c:1910`), and `markHit` is the only reader. */
  noBlood: opts.noBlood === true,
});

/**
 * The Doom 1 monsters, keyed by doomednum so the row sits beside `THING_SPRITES`' own key.
 *
 * Every figure is from `info.c`'s `mobjinfo` for that type: `speed`, `reactiontime`, `painchance`
 * and `mass` are the original's, and the frame runs are its state chains. A monster's hit points
 * stay in `THING_SPRITES` where they already were, rather than being written twice.
 */
export const MONSTERS = Object.freeze({
  // Zombieman. Fires a single bullet; the shape every other humanoid is a variation on.
  3004: monster("POSS", {
    atk: [["E", 10, "face"], ["F", 8, "attack"], ["E", 8, null]],
    pain: "GG", painTics: 3,
    xdeath: "MNOPQRSTU", speed: 8, painChance: 200, missile: 1, mass: 100,
  }),
  // Shotgun guy. Same shape, a three-pellet spread, and a longer recovery.
  9: monster("SPOS", {
    atk: [["E", 10, "face"], ["F", 10, "attack"], ["E", 10, null]],
    pain: "GG", painTics: 3,
    xdeath: "MNOPQRST", speed: 8, painChance: 170, missile: 3, mass: 100,
  }),
  // Imp. Throws a fireball at range and claws up close, which is why it has both.
  3001: monster("TROO", {
    atk: [["E", 8, "face"], ["F", 8, "face"], ["G", 6, "attack"]],
    pain: "HH", painTics: 2,
    xdeath: "MNOPQRST", speed: 8, painChance: 200, melee: 3, missile: 1, mass: 100,
  }),
  // Demon. Melee only, and fast -- `speed` 10 against the humanoids' 8.
  3002: monster("SARG", {
    stand: "AB", walk: "AABBCCDD", walkTics: 2,
    atk: [["E", 8, "face"], ["F", 8, "face"], ["G", 8, "attack"]],
    pain: "HH", painTics: 2, death: "IJKLMN", xdeath: "",
    speed: 10, painChance: 180, melee: 4, mass: 400,
  }),
  // Spectre: a demon drawn with the fuzz effect. Identical numbers, which is the whole of it.
  58: monster("SARG", {
    stand: "AB", walk: "AABBCCDD", walkTics: 2,
    atk: [["E", 8, "face"], ["F", 8, "face"], ["G", 8, "attack"]],
    pain: "HH", painTics: 2, death: "IJKLMN", xdeath: "",
    speed: 10, painChance: 180, melee: 4, mass: 400,
  }),
  // Cacodemon. Floats, so its walk is a single frame held -- it has no legs to cycle.
  3005: monster("HEAD", {
    stand: "A", standTics: 10, walk: "A", walkTics: 3,
    atk: [["B", 5, "face"], ["C", 5, "face"], ["D", 5, "attack"]],
    pain: "EEFF", painTics: 3, death: "FGHIJK", xdeath: "",
    speed: 8, painChance: 128, missile: 1, mass: 400,
  }),
  // Lost Soul. Charges rather than walks, which this port does not build -- see the note above.
  3006: monster("SKUL", {
    stand: "AB", walk: "AB", walkTics: 10,
    atk: [["C", 10, "face"], ["D", 4, "attack"]],
    pain: "EE", painTics: 3, death: "FGHIJK", xdeath: "",
    speed: 8, painChance: 256, melee: 3, mass: 50,
  }),
  // Baron of Hell. The episode-one boss, and the Hell Knight's own shape in Doom 2.
  3003: monster("BOSS", {
    atk: [["E", 8, "face"], ["F", 8, "face"], ["G", 8, "attack"]],
    pain: "HH", painTics: 2, death: "IJKLMNO", xdeath: "",
    speed: 8, painChance: 50, melee: 10, missile: 1, mass: 1000,
  }),
  // Spiderdemon and Cyberdemon, present in the WAD and not in episode one's maps.
  7: monster("SPID", {
    stand: "A", walk: "ABABCCDD", walkTics: 3,
    atk: [["A", 20, "face"], ["G", 4, "attack"], ["H", 4, "attack"]],
    pain: "II", painTics: 3, death: "JKLMNOPQR", xdeath: "",
    speed: 12, painChance: 40, missile: 3, mass: 1000,
  }),
  16: monster("CYBR", {
    stand: "A", walk: "ABCD", walkTics: 3,
    atk: [["E", 6, "face"], ["F", 12, "attack"], ["E", 12, "face"]],
    pain: "G", painTics: 10, death: "HIJKLMNOP", xdeath: "",
    speed: 16, painChance: 20, missile: 1, mass: 1000,
  }),
  /**
   * The exploding barrel (`info.c:1888-1912`), which is a mobj and not furniture.
   *
   * It stood in `world.solids` -- the map's immovable scenery -- so it could not be shot, could not
   * be killed, and the 96 of them across episode one were obstacles rather than weapons. A reader
   * who shoots a barrel expects the room to go up (415).
   *
   *     2035, S_BAR1, 20 spawnhealth, S_NULL seestate, ... S_BEXP deathstate,
   *     0 speed, 10 radius, 42 height, 100 mass, 0 damage,
   *     MF_SOLID|MF_SHOOTABLE|MF_NOBLOOD
   *
   * Every `S_NULL` is why `mon: false`: no see state, no pain state, no melee, no missile, speed 0.
   * It is shootable and solid and does nothing until it dies.
   *
   * The death chain is `info.c:944-948`, verbatim, with `A_Explode` on the FOURTH frame:
   *
   *     {SPR_BEXP,32768, 5,{NULL},     S_BEXP2}
   *     {SPR_BEXP,32769, 5,{A_Scream}, S_BEXP3}
   *     {SPR_BEXP,32770, 5,{NULL},     S_BEXP4}
   *     {SPR_BEXP,32771,10,{A_Explode},S_BEXP5}
   *     {SPR_BEXP,32772,10,{NULL},     S_NULL}
   *
   * 15 tics pass between a barrel dying and its blast, which is what makes a row of them go up one
   * after another instead of all at once. `A_Fall` is absent from the chain and the barrel still
   * stops blocking, because `P_KillMobj` clears `MF_SOLID` for anything it kills (`p_inter.c:694`).
   *
   * `stand: "AB"` is `S_BAR1`/`S_BAR2`, the idle flicker, and the sprite is BAR1 while the
   * explosion is BEXP -- a death run that changes sprite name, which no monster does.
   */
  2035: monster("BAR1", {
    stand: "AB", standTics: 6, walk: "A", mon: false,
    atk: [], pain: "", painChance: 0, speed: 0, mass: 100, reaction: 0,
    deathSpr: "BEXP", deathFull: true, noBlood: true,
    deathChain: [["A", 5, null], ["B", 5, "scream"], ["C", 5, null],
      ["D", 10, "explode"], ["E", 10, null]],
    xdeath: "",
  }),
});

/** Every action a row names must be one this file implements, asserted at module load: a state
 *  naming an action that does not exist idles forever and looks like a monster that never woke. */
for (const [num, row] of Object.entries(MONSTERS)) {
  // `deathChain` beside `atk`: a death chain names actions too, and a row whose fourth frame
  // names a misspelled `A_Explode` would hold its corpse frame for ever and detonate nothing (415).
  for (const [, , act] of [...row.atk, ...(row.deathChain || [])]) {
    if (act !== null && !ACTIONS.includes(act)) {
      throw new Error(`monster ${num} names action ${JSON.stringify(act)}, `
        + "which is not in ACTIONS");
    }
  }
}

/** What a monster is doing, as the state machine's own vocabulary. */
export const MOBJ = Object.freeze({
  STAND: "stand", WALK: "walk", ATTACK: "attack", PAIN: "pain", DEATH: "death", GONE: "gone",
});

/**
 * The frame run and per-state duration for one phase of one monster.
 *
 * One function rather than a branch per phase, because every phase IS a frame run and a duration --
 * that is what makes the table a table. The gib run falls back to the ordinary death run when the
 * type has none, which is `info.c`'s own behaviour for the demon and the Cacodemon: they have no
 * `XDeathState`, so an overkill plays the normal death.
 */
export function phaseRun(info, phase) {
  if (phase === MOBJ.STAND) return { frames: info.stand, tics: info.standTics };
  if (phase === MOBJ.WALK) return { frames: info.walk, tics: info.walkTics };
  if (phase === MOBJ.PAIN) return { frames: info.pain, tics: info.painTics };
  if (phase === MOBJ.DEATH) return { frames: info.death, tics: info.deathTics };
  return { frames: "", tics: 0 };
}

/**
 * Spawn the mobjs a level's things describe.
 *
 * A monster is a thing plus a cursor; the thing keeps its place in `level.things` so the renderer
 * goes on binning it by sector, and the mobj is hung off it. That is deliberate rather than a
 * second list: `placeThings` binned those objects at load and the renderer reads `th.taken`
 * already, so giving a thing a `mo` keeps one identity for one monster instead of two that must be
 * kept in step.
 */
/**
 * `P_SpawnMapThing`'s own filters, which this had NONE of.
 *
 * A thing carries flags saying which skills it appears on and whether it is multiplayer-only, and
 * the engine skips the ones that do not apply:
 *
 *     if (!netgame && (mthing->options & 16)) return;      // MTF_MULTIPLAYER
 *     if (gameskill == sk_baby) bit = 1;
 *     else if (gameskill == sk_nightmare) bit = 4;
 *     else bit = 1 << (gameskill - 1);
 *     if (!(mthing->options & bit)) return;
 *
 * Ignoring both spawned EVERY monster the map defines at once -- the easy set, the normal set, the
 * hard set and the deathmatch-only set together, which is strictly more than any difficulty has.
 * A reader asked whether Doom is really this hard. It is not; this was.
 *
 * `sk_medium` is Hurt Me Plenty, which is the menu's default and therefore this port's.
 */
export const MTF_EASY = 1;
export const MTF_NORMAL = 2;
export const MTF_HARD = 4;
export const MTF_AMBUSH = 8;
export const MTF_MULTIPLAYER = 16;

export const SKILL = Object.freeze({
  BABY: 0, EASY: 1, MEDIUM: 2, HARD: 3, NIGHTMARE: 4,
});
export const SKILL_DEFAULT = SKILL.MEDIUM;

/** Which flag bit a skill looks for. `sk_baby` and `sk_nightmare` borrow the easy and hard sets. */
export function skillBit(skill) {
  if (skill <= SKILL.BABY) return MTF_EASY;
  if (skill >= SKILL.NIGHTMARE) return MTF_HARD;
  return 1 << (skill - 1);
}

/** Does this thing appear, at this skill, in a single-player game? */
export function thingAppears(th, skill) {
  const options = th.flags | 0;
  if (options & MTF_MULTIPLAYER) return false;
  return (options & skillBit(skill)) !== 0;
}

export function spawnMobjs(level, skill = SKILL_DEFAULT) {
  const out = [];
  for (let i = 0; i < level.things.length; i += 1) {
    const th = level.things[i];
    /* **The filter is applied to EVERY thing, before the type is looked up at all.**
     * `P_SpawnMapThing` (`p_mobj.c:1014-1053`) drops a multiplayer thing and an out-of-skill thing
     * before it reaches `mobjinfo`, so an item is filtered by exactly the same two tests a monster
     * is. This port ran the filter inside the monster branch, below the `if (!info) continue;`, so
     * it reached no item at all: all 52 of E1M1's filtered things stood in the level and all were
     * collectable, among them 2 shotguns, 2 chainguns, 2 rocket launchers and a plasma gun, and a
     * player finished the first level with the deathmatch arsenal and 200 armour (407).
     *
     * `absent` is written on the thing because that is where `taken` already lives -- a collected
     * thing is marked on the thing object, since `placeThings` bins those objects by sector and a
     * second table keyed by index would be a second identity. */
    th.absent = !thingAppears(th, skill);
    const info = MONSTERS[th.type];
    if (!info) continue;
    if (th.absent) continue;
    const sprite = THING_SPRITES[th.type];
    const sec = sectorAt(level, th.x, th.y);
    const mo = {
      index: i, type: th.type, info,
      x: th.x, y: th.y,
      angle: (th.angle || 0) * Math.PI / 180,
      radius: sprite ? sprite.r : 20,
      height: sprite ? sprite.h : 56,
      /* `MF_SOLID`, from the row `info.c` fills in. `P_KillMobj` clears it, so this is written
       * rather than derived from the type (408). */
      solid: sprite ? sprite.solid === true : true,
      health: sprite && sprite.hp ? sprite.hp : 100,
      /* The floor it stands on, read from the map rather than defaulted. Without these a
       * monster's own step test compares `undefined` and every opening looks passable, so it
       * walks through a ledge; with zeros it believes it is at sea level, which is the same defect
       * wherever the map is not. A floating monster sits at its thing's own height. */
      z: sec >= 0 ? level.sectors[sec].floor : 0,
      floorZ: sec >= 0 ? level.sectors[sec].floor : 0,
      ceilZ: sec >= 0 ? level.sectors[sec].ceil : 0,
      sector: sec,
      phase: MOBJ.STAND,
      step: 0,
      tics: info.standTics,
      frame: info.stand[0],
      target: null,
      /* `MF_AMBUSH`, set from the thing's own `MTF_AMBUSH` bit by `P_SpawnMapThing`. A deaf
       * monster ignores a gunshot it would otherwise hear and must see the player itself (445).
       * The mapper's flag, so it is read per thing and never per type. */
      deaf: (th.flags & MTF_AMBUSH) !== 0,
      reaction: info.reaction,
      moveDir: -1,
      moveCount: 0,
      /* `threshold`: tics still owed to whatever last hurt this one. Zero on spawn, which is
       * `A_Look`'s own "any shot will wake up" (`p_enemy.c:608`). */
      threshold: 0,
      justHit: false,
      justAttacked: false,
      // `mon` is the row's own: a barrel is a mobj with no AI (415).
      monster: info.mon !== false,
      float: Boolean(sprite && sprite.float),
      /* `MF_NOGRAVITY`, from `info.c`: the Cacodemon and the Lost Soul have it and nothing else in
       * episode one does. Separate from `float` because the two do separate work -- gravity is
       * what the else-branch skips, floating is what the target-seeking branch does. */
      noGravity: Boolean(sprite && sprite.noGrav),
      momz: 0,
      dropoff: false,
    };
    th.mo = mo;
    out.push(mo);
  }
  return out;
}

/**
 * `P_SetMobjState`: move the cursor to the start of a phase and show its first frame.
 *
 * Returns the action the entered state runs, for the caller to perform. The action is RETURNED
 * rather than called here because `runMobjTic` owns the world and this function owns the cursor:
 * giving the cursor the world would make every state change able to spawn, damage and move, which
 * is the shape that makes a state machine impossible to follow.
 */
export function setPhase(mo, phase) {
  const info = mo.info;
  mo.phase = phase;
  mo.step = 0;
  if (phase === MOBJ.GONE) { mo.tics = -1; return null; }
  if (phase === MOBJ.ATTACK) {
    if (!info.atk.length) { return setPhase(mo, MOBJ.WALK); }
    const [frame, tics, act] = info.atk[0];
    mo.frame = frame;
    mo.tics = tics;
    return act;
  }
  /* A death chain written as `info.c`'s own rows, where a row has one. Walked exactly like `atk`
   * (415), because a barrel's five frames carry two lengths and an action on the fourth. */
  if (phase === MOBJ.DEATH && info.deathChain) {
    const [frame, tics, act] = info.deathChain[0];
    mo.frame = frame;
    mo.tics = tics;
    return act;
  }
  const run = phaseRun(info, phase);
  if (!run.frames.length) return setPhase(mo, MOBJ.WALK);
  mo.frame = run.frames[0];
  mo.tics = run.tics;
  // A thing with no AI never looks and never chases: a barrel is `MF_SHOOTABLE` with `S_NULL` for
  // every behavioural state, so handing `P_LookForPlayers` one is asking a barrel to hunt (415).
  if (!info.mon) return null;
  return phase === MOBJ.STAND ? "look" : (phase === MOBJ.WALK ? "chase" : null);
}

/**
 * One tic of one monster. Returns the action to run, or null.
 *
 * A state with `tics` of -1 never advances, which is how Doom holds a corpse on its last frame for
 * ever. Counting down to zero and advancing is the whole thinker; everything else is the table.
 */
export function runMobjTic(mo) {
  if (mo.tics < 0) return null;
  mo.tics -= 1;
  if (mo.tics > 0) return null;
  const info = mo.info;
  mo.step += 1;

  if (mo.phase === MOBJ.ATTACK) {
    if (mo.step >= info.atk.length) return setPhase(mo, MOBJ.WALK);
    const [frame, tics, act] = info.atk[mo.step];
    mo.frame = frame;
    mo.tics = tics;
    return act;
  }

  if (mo.phase === MOBJ.DEATH && info.deathChain) {
    if (mo.step >= info.deathChain.length) { mo.tics = -1; mo.step -= 1; return null; }
    const [frame, tics, act] = info.deathChain[mo.step];
    mo.frame = frame;
    mo.tics = tics;
    return act;
  }

  const run = phaseRun(info, mo.phase);
  if (mo.step >= run.frames.length) {
    // A death run ends on its last frame and stays there; everything else loops or walks on.
    if (mo.phase === MOBJ.DEATH) { mo.tics = -1; mo.step -= 1; return null; }
    if (mo.phase === MOBJ.PAIN) return setPhase(mo, MOBJ.WALK);
    mo.step = 0;                                   // stand and walk both cycle
  }
  mo.frame = run.frames[mo.step];
  mo.tics = run.tics;
  if (!info.mon) return null;
  if (mo.phase === MOBJ.STAND) return "look";
  if (mo.phase === MOBJ.WALK) return "chase";
  // The death run's second frame screams and its third stops blocking, which is `info.c`'s
  // placement and not a choice: a corpse that never calls `A_Fall` goes on blocking the corridor.
  if (mo.phase === MOBJ.DEATH && mo.step === 1) return "scream";
  if (mo.phase === MOBJ.DEATH && mo.step === 2) return "fall";
  return null;
}



/**
 * Doom's eight directions, which are the only directions a monster can move.
 *
 * `P_Move` does not steer: a monster picks one of eight and walks it, which is why Doom's monsters
 * slide along walls at 45 degrees and why they get stuck on each other in doorways. Reproducing
 * that is reproducing the behaviour; letting them move at an arbitrary angle would make them
 * smoother than the game.
 */
export const DIRS = Object.freeze([
  0, Math.PI / 4, Math.PI / 2, 3 * Math.PI / 4,
  Math.PI, 5 * Math.PI / 4, 3 * Math.PI / 2, 7 * Math.PI / 4,
]);
const TAU = 2 * Math.PI;
/** `ANG45` and `ANG90/2`: the grid a direction sits on, and the step `A_Chase` turns by (441). */
const ANG45 = Math.PI / 4;
const ANG_TURN = Math.PI / 8;
const DI_NODIR = -1;
/* `dirtype_t`'s named members, so the transcription of `P_NewChaseDir` reads as the original does
 * and the sweep's bounds are the original's `DI_EAST` to `DI_SOUTHEAST` rather than 0 to 7. */
const DI_EAST = 0, DI_NORTH = 2, DI_WEST = 4, DI_SOUTH = 6, DI_SOUTHEAST = 7;

/** `opposite[]` (`p_enemy.c:71-75`). It is `(d + 4) % 8`, written as the table because that is
 *  what the original consults and an arithmetic form invites someone to "simplify" the NODIR row
 *  away -- `opposite[DI_NODIR]` is `DI_NODIR` and every caller relies on it. */
const OPPOSITE_DIR = Object.freeze([
  DI_WEST, 5, DI_SOUTH, 7, DI_EAST, 1, DI_NORTH, 3,
]);

/** `diags[]` (`p_enemy.c:77-80`), indexed `((deltay<0)<<1) + (deltax>0)`. */
const DIAG_DIR = Object.freeze([3, 1, 5, DI_SOUTHEAST]);

/** `10*FRACUNIT`: how far off an axis the target must be before that axis contributes a candidate
 *  direction at all. Below it the axis answers `DI_NODIR`, which is why a monster nearly lined up
 *  with its target walks straight rather than wobbling between two diagonals. */
const CHASE_DEAD_ZONE = 10;

/** `if (P_Random() > 200 ...)`: the roll that swaps which axis is tried first. 200 of 255, so the
 *  swap is taken about one time in five on the roll alone, and always when the y gap is larger. */
const CHASE_SWAP_ROLL = 200;

/**
 * The smallest angle between two headings, in radians, always in `[0, PI]`.
 *
 * One definition because the obvious inline form is WRONG and looks right. JavaScript's `%` is a
 * REMAINDER and not a modulo: it keeps the sign of its left operand, so
 * `((b - a + PI) % (2 * PI)) - PI` returns `-2 * PI` where the difference is a full turn negative,
 * and `Math.abs` then reports 6.283 for two headings that are IDENTICAL. Measured on E1M1: a demon
 * facing straight at the player computed an offset of 6.283 against a 1.571 field and ignored it,
 * so the sight test was inverted across half the angle space while passing every clause that
 * happened to use a positive difference.
 */
export function angleBetween(a, b) {
  const two = Math.PI * 2;
  let d = (b - a) % two;
  if (d < 0) d += two;
  return d > Math.PI ? two - d : d;
}

/** How far a monster can see, and the field it sees in. `P_LookForPlayers` uses a 180-degree
 *  field in front unless the monster has already been hurt, which is what lets a player sneak. */
export const SIGHT_RANGE = 2048;
export const MELEE_RANGE = 64;
/** `P_CheckMeleeRange`'s own `MELEERANGE - 20*FRACUNIT`: the check is tighter than the reach. */
export const MELEE_CHECK_SLACK = 20;
export const MISSILE_RANGE = 2048;

/**
 * `P_CheckSight` and `PTR_SightTraverse`, transcribed: sight is a slope window, not a plan.
 *
 * `sightBetween` below is the 2D half and is kept, because a one-sided line blocks regardless of
 * height. It is not the whole test and treating it as the whole test is what let a monster in a
 * lower area see and shoot a player standing above it: the two have a clear line drawn on the map
 * and no line of sight at all. A reader reported being hit, in the first room, by something they
 * could not see and guessed it was under the lift. It was.
 *
 * The real test carries two slopes from the eye -- the top and bottom of the target -- and narrows
 * them at every two-sided line crossed, by that line's own opening. When the window closes, sight
 * is gone. The eye is at three quarters of the looker's height, which is `sightzstart`.
 *
 * `docs/PRACTICES.md` P21: `P_CheckSight` was always there, and a 2D segment test was written
 * instead.
 */
export const SIGHT_EYE_FRACTION = 0.75;

/**
 * `P_CheckSight`'s own first test: the map's REJECT table (444).
 *
 * A set bit means the two sectors cannot possibly be connected, and Doom returns false without
 * looking at a single line. The index is `looker * numsectors + target`, and the order is the
 * looker's first -- the table is not required to be symmetric.
 *
 * A sector index outside the table, or no table at all, permits the pair. Refusing on an unknown
 * sector would make a thing with no sector blind rather than merely unplaced.
 */
export function rejectsSight(level, fromSector, toSector) {
  const rj = level.reject;
  if (!rj) return false;
  const n = level.sectors.length;
  if (!(fromSector >= 0 && fromSector < n && toSector >= 0 && toSector < n)) return false;
  const pnum = fromSector * n + toSector;
  return ((rj[pnum >> 3] >> (pnum & 7)) & 1) !== 0;
}

export function sightBetween3D(level, from, to) {
  // The map's own verdict comes first, as it does in `P_CheckSight`.
  if (rejectsSight(level, from.sector, to.sector)) return false;
  if (!sightBetween(level, from.x, from.y, to.x, to.y)) return false;
  const zStart = from.z + from.height * SIGHT_EYE_FRACTION;
  let topSlope = (to.z + to.height) - zStart;
  let bottomSlope = to.z - zStart;
  const dx = to.x - from.x, dy = to.y - from.y;
  const span = Math.hypot(dx, dy);
  if (span <= 0) return true;

  for (const li of linesNear(level, Math.min(from.x, to.x), Math.max(from.x, to.x),
    Math.min(from.y, to.y), Math.max(from.y, to.y), new Set())) {
    const L = level.lines[li];
    if (L.right < 0 || L.left < 0) continue;            // one-sided: `sightBetween` had it
    const x1 = level.vertX[L.v1], y1 = level.vertY[L.v1];
    const x2 = level.vertX[L.v2], y2 = level.vertY[L.v2];
    if (!segmentsCross(from.x, from.y, to.x, to.y, x1, y1, x2, y2)) continue;

    const fs = level.sectors[level.sides[L.right].sector];
    const bs = level.sectors[level.sides[L.left].sector];
    if (!fs || !bs) continue;
    const openBottom = Math.max(fs.floor, bs.floor);
    const openTop = Math.min(fs.ceil, bs.ceil);
    if (openTop <= openBottom) return false;            // shut: nothing sees through it

    /* How far along the ray the crossing is. `PTR_SightTraverse` divides by `in->frac`, so a
     * crossing close to the eye narrows the window far more than a distant one -- which is why a
     * doorway at your feet blocks a view that the same doorway across the room does not. */
    const denom = (x2 - x1) * dy - (y2 - y1) * dx;
    if (denom === 0) continue;
    const frac = ((x1 - from.x) * (y2 - y1) - (y1 - from.y) * (x2 - x1)) / denom;
    if (frac <= 0 || frac >= 1) continue;
    const at = Math.max(1e-6, frac * span);

    const low = ((openBottom - zStart) / at) * span;
    const high = ((openTop - zStart) / at) * span;
    if (low > bottomSlope) bottomSlope = low;
    if (high < topSlope) topSlope = high;
    if (topSlope <= bottomSlope) return false;
  }
  return true;
}

/** Is there an unobstructed line between two points? The 2D half of `P_CheckSight`: a one-sided
 *  line blocks whatever the heights are. `sightBetween3D` is the whole test. */
export function sightBetween(level, ax, ay, bx, by) {
  /* `linesNear` takes an x-range then a y-range -- `(left, right, bottom, top)` -- and NOT two
   * corners. Passing two corners returns the lines of a different box, so a sight test built that
   * way answers from the wrong candidates and a monster sees through walls or not at all. */
  /* `seen` is NOT optional: `linesNear` dedupes with it across blockmap cells and reads `.has` on
   * it unconditionally, so omitting it throws rather than defaulting. */
  const cand = linesNear(level, Math.min(ax, bx), Math.max(ax, bx),
    Math.min(ay, by), Math.max(ay, by), new Set());
  for (const li of cand) {
    const L = level.lines[li];
    /* A two-sided line is not a wall only while its OPENING is open.
     *
     * "Two-sided" and "see-through" are different questions, and conflating them is what let a
     * monster watch a player through a shut door -- and then shoot them, since the missile path
     * asks this same function. A player's report of it is "I cannot see any enemies and I just
     * die", because the thing killing them is in another room with the door closed.
     *
     * The opening is the gap between the higher floor and the lower ceiling of the two sectors,
     * which is the same quantity `P_LineOpening` gives the mover. A closed door is a two-sided
     * line whose opening is zero.
     *
     * The sentinel is -1 and the vertices are `v1`/`v2`, both normalised by the decoder. Written
     * as `0xffff` and `L.a`/`L.b` -- the raw WAD's spelling -- this test matched no line at all
     * AND fed `segmentsCross` two `undefined` coordinates. Two bugs in one expression, each of
     * which hid the other: the filter skipped everything, so the NaN never had to be right. */
    if (L.right >= 0 && L.left >= 0) {
      const fs = level.sectors[level.sides[L.right].sector];
      const bs = level.sectors[level.sides[L.left].sector];
      if (fs && bs && Math.min(fs.ceil, bs.ceil) - Math.max(fs.floor, bs.floor) > 0) continue;
    }
    const x1 = level.vertX[L.v1], y1 = level.vertY[L.v1];
    const x2 = level.vertX[L.v2], y2 = level.vertY[L.v2];
    if (segmentsCross(ax, ay, bx, by, x1, y1, x2, y2)) return false;
  }
  return true;
}

/** Do two segments cross? Shares no code with the mover, deliberately: a sight test written from
 *  the mover's own arithmetic would agree with it about a wall neither handles correctly. */
export function segmentsCross(ax, ay, bx, by, cx, cy, dx, dy) {
  const d1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const d2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  const d3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
  const d4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
}

/** `P_TryWalk`: try to step one of the eight directions, and say whether it worked. */
export function stepDir(world, mo, dir) {
  if (dir === DI_NODIR) return false;
  const speed = mo.info.speed;
  const dx = Math.cos(DIRS[dir]) * speed;
  const dy = Math.sin(DIRS[dir]) * speed;
  /* `P_Move` and NOT `P_SlideMove`. Sliding along a wall is the PLAYER's behaviour -- a monster
   * either completes its step or does not take it, and then `P_NewChaseDir` picks another of the
   * eight. Letting a monster slide is what makes it oscillate: a slide succeeds, so the direction
   * is accepted and kept, and the next tic slides it back along the same wall. Measured on E1M1 as
   * 26 successful steps for a net displacement of zero, which reads as a monster that is
   * animating
   * and not advancing. It is also what makes Doom's monsters stick in doorways, so removing it
   * would be smoothing the game rather than porting it. */
  const ox = mo.x, oy = mo.y;
  const went = tryMove(world.level, mo, mo.x + dx, mo.y + dy, world);
  if (went.ok) {
    /* **A monster crosses walk-over specials too**, and the allowlist is `P_CrossSpecialLine`'s
     * own: 39, 97, 125 and 126 (the teleporters), 4 (raise door), 10 and 88 (the lifts). Those are
     * exactly the seven WALK rows carrying `monster: true`, so the gate is already in the table and
     * this call needs no second test (`p_spec.c:166-208`).
     *
     * **In `stepDir` and not in `tryMove`**, where `P_TryMove` has it: the player reaches `tryMove`
     * through `slideMove`, which calls it up to three times for one move, and crossing from there
     * would fire a line once per attempt. The player's own cross is `moveWithMomentum`'s, over the
     * whole move. Two call sites because there are two movers, stated rather than left to look
     * like an omission (416). */
    crossLines(world, mo, ox, oy, mo.x, mo.y);
    return true;
  }

  /**
   * `P_Move`'s tail: **a refused step opens any special it walked into.**
   *
   *     if (!numspechit) return false;
   *     actor->movedir = DI_NODIR;
   *     good = false;
   *     while (numspechit--) {
   *         ld = spechit[numspechit];
   *         if (P_UseSpecialLine (actor, ld, 0)) good = true;
   *     }
   *     return good;
   *
   * This is the whole of how a monster gets through a door, and the port had none of it: a monster
   * behind a shut door ran on the spot for ever, which a reader meets as a level with monsters
   * that never arrive (411).
   *
   * **`moveDir` is cleared whether or not a door opened**, which is in the original and is not an
   * oversight: the step did not happen, so the direction must be re-chosen rather than retried
   * against a door that is still shut. Returning `true` here means "something happened", not "the
   * monster moved".
   *
   * **Backwards through the list**, as the `while (numspechit--)` does. The order matters where
   * two special lines are within eight units of each other, which the original's own comment in
   * `PIT_CheckLine` calls out.
   *
   * The row's `monster` flag is what refuses a switch: `fireLine` answers `monsters-may-not` for
   * every row that is not a DR door, which is `P_UseSpecialLine`'s own `thing->player` tests.
   */
  if (!went.spechit || !went.spechit.length) return false;
  mo.moveDir = DI_NODIR;
  let good = false;
  for (let i = went.spechit.length - 1; i >= 0; i -= 1) {
    // `P_UseSpecialLine (actor, ld, 0)` -- a LITERAL zero in the original, not the side it came
    // from, so a monster never gets the back-side refusal a crossing can (`p_enemy.c:321`).
    if (fireLine(world, went.spechit[i], TRIG.USE, mo, 0).fired) {
      good = true;
      world.stats.doorsOpenedByMonsters += 1;
    }
  }
  return good;
}

/**
 * `P_NewChaseDir`: pick a direction towards the target, and fall back around an obstacle.
 *
 * Doom tries the two directions that close the larger gap first, then every other direction in
 * turn, in one of two orders depending on a coin flip. The fallback is why a blocked monster
 * appears to think: it is trying each of eight in order and taking the first that moves it.
 */
export function newChaseDir(world, mo) {
  const t = mo.target;
  if (!t) { mo.moveDir = DI_NODIR; return; }
  const olddir = mo.moveDir;
  const turnaround = olddir === DI_NODIR ? DI_NODIR : OPPOSITE_DIR[olddir];
  const deltax = t.x - mo.x, deltay = t.y - mo.y;

  /** `P_TryWalk` (`p_enemy.c:350-358`): a step, and the move counter rolled ONLY on success.
   *
   *  `P_Move`'s special branch clears `movedir` and returns true -- "something happened", not "the
   *  monster moved" -- so the angle is only taken when a direction survived. */
  const tryWalk = (d) => {
    mo.moveDir = d;
    if (!stepDir(world, mo, d)) return false;
    mo.moveCount = pRandom(world.rnd) & 15;
    /* **No angle is set here, and that is the original.** `P_Move` and `P_TryWalk` touch
     * `actor->angle` nowhere; the only thing that turns a chasing monster is `A_Chase`'s own
     * "turn towards movement direction if not there yet" block, 22.5 degrees a tic. Snapping the
     * angle to the new direction here instead is what made a monster pivot instantly (441). */
    return true;
  };

  /* `d[1]` off deltax and `d[2]` off deltay, each with a ten-unit dead zone, so a monster nearly
   * aligned on an axis gets ONE candidate rather than a diagonal. */
  const d = [DI_NODIR, DI_NODIR, DI_NODIR];
  if (deltax > CHASE_DEAD_ZONE) d[1] = DI_EAST;
  else if (deltax < -CHASE_DEAD_ZONE) d[1] = DI_WEST;
  if (deltay < -CHASE_DEAD_ZONE) d[2] = DI_SOUTH;
  else if (deltay > CHASE_DEAD_ZONE) d[2] = DI_NORTH;

  // "try direct route" -- the diagonal, by the original's own LUT and index expression.
  if (d[1] !== DI_NODIR && d[2] !== DI_NODIR) {
    const diag = DIAG_DIR[((deltay < 0) ? 2 : 0) + ((deltax > 0) ? 1 : 0)];
    if (diag !== turnaround && tryWalk(diag)) return;
  }

  /* "try other directions": the two axes are swapped on a roll OR when the y gap is the larger.
   * The roll is read whatever the comparison says, because `||` short-circuits in C too and the
   * original puts `P_Random()` FIRST -- so the read happens unless... it does not. Transcribed with
   * the same operand order for that reason: moving the comparison first would skip the read on a
   * tall approach and desynchronise every later roll in the game. */
  if (pRandom(world.rnd) > CHASE_SWAP_ROLL || Math.abs(deltay) > Math.abs(deltax)) {
    const tdir = d[1]; d[1] = d[2]; d[2] = tdir;
  }
  if (d[1] === turnaround) d[1] = DI_NODIR;
  if (d[2] === turnaround) d[2] = DI_NODIR;
  if (d[1] !== DI_NODIR && tryWalk(d[1])) return;
  if (d[2] !== DI_NODIR && tryWalk(d[2])) return;

  // "there is no direct path to the player, so pick another direction." The one it was already on.
  if (olddir !== DI_NODIR && tryWalk(olddir)) return;

  // "randomly determine direction of search": the full sweep, ascending or descending on a roll.
  if (pRandom(world.rnd) & 1) {
    for (let tdir = DI_EAST; tdir <= DI_SOUTHEAST; tdir += 1) {
      if (tdir !== turnaround && tryWalk(tdir)) return;
    }
  } else {
    for (let tdir = DI_SOUTHEAST; tdir >= DI_EAST; tdir -= 1) {
      if (tdir !== turnaround && tryWalk(tdir)) return;
    }
  }

  // The turnaround, last of all and only here.
  if (turnaround !== DI_NODIR && tryWalk(turnaround)) return;
  mo.moveDir = DI_NODIR;   // "can not move"
}

/**
 * `P_LookForPlayers` (`p_enemy.c:496-560`), with the `allaround` parameter the original carries.
 *
 * **The four-slot `lastlook` rotation collapses here because there is one player.** The original
 * walks `playeringame[]` from `actor->lastlook`, giving up after two live slots or a full circle;
 * with a single player every pass checks that one player and returns, so the rotation is a
 * multiplayer concern and not a behaviour this drops.
 *
 * **`allaround` is a PARAMETER and was a proxy.** `A_Look` passes false and `A_Chase` passes true,
 * which is how a monster whose target died comes round to the player standing behind it. This port
 * had no parameter and stood in for it with `mo.health === hp` -- "not yet hurt" -- which is a
 * different question: it made a monster that had been hurt and healed blind to its own back, and a
 * monster re-looking after a kill see only the 180 degrees in front (441).
 */
export function lookForPlayers(world, mo, allaround) {
  const player = world.player;
  if (!player || player.health <= 0) return false;
  if (!sightBetween3D(world.level, mo, player)) return false;
  if (!allaround) {
    /* The arc is only consulted beyond `MELEERANGE`: "if real close, react anyway". Without the
     * inner test a player touching a monster from behind is never noticed (400). */
    const dx = player.x - mo.x, dy = player.y - mo.y;
    const dist = aproxDistance(dx, dy);   // `p_enemy.c:545`, against `MELEERANGE`
    if (dist > MELEE_RANGE && angleBetween(mo.angle, Math.atan2(dy, dx)) > Math.PI / 2) {
      return false;                       // behind back
    }
  }
  mo.target = player;
  return true;
}

/**
 * One action, performed. The state machine says WHICH and this says what it does.
 *
 * Split from `runMobjTic` because the cursor and the world are two subjects: a state change may
 * not spawn, damage or move, and giving it the world is what makes a state machine impossible to
 * follow. Everything that touches the level is here.
 */
export function doAction(world, mo, action) {
  const player = world.player;
  if (!player) return;

  if (action === "look") {
    /* `A_Look` asks what it HEARD before it looks (445).
     *
     * The order is the original's and it matters: a monster whose sector the last gunshot reached
     * takes that target without any sight test at all. A DEAF monster -- `MTF_AMBUSH`, which a
     * mapper sets per thing -- is the exception and must still see the player, and it falls
     * through to the look below when it cannot.
     *
     * `actor->target = targ` is assigned BEFORE the ambush test in the original, so a deaf monster
     * that cannot see is left holding a target it will not act on until `P_LookForPlayers` either
     * confirms it or the monster is hurt. Transcribed rather than tidied.
     */
    // `A_Look`'s first line: `actor->threshold = 0; // any shot will wake up` (`p_enemy.c:608`).
    mo.threshold = 0;
    const heard = world.soundTarget[mo.sector];
    if (heard && heard.health > 0) {
      mo.target = heard;
      if (!mo.deaf || sightBetween3D(world.level, mo, heard)) {
        world.stats.woke += 1;
        world.stats.heard += 1;
        setPhase(mo, MOBJ.WALK);
        return;
      }
    }

    /* `P_LookForPlayers`: a 180-degree field in front, and a clear line. A monster already hurt
     * sees all round, which is what stops a player shooting one in the back repeatedly.
     *
     * **The behind-back test has an exception and dropping it leaves a monster asleep with the
     * player touching it.** The original reads:
     *
     *     if (an > ANG90 && an < ANG270) {
     *         dist = P_AproxDistance (...);
     *         // if real close, react anyway
     *         if (dist > MELEERANGE)
     *             continue;        // behind back
     *     }
     *
     * so the arc is only consulted beyond `MELEERANGE`. Without the inner test a player who walks
     * up to a monster from its side or its back is standing against something that will never
     * notice them, which is what a reader reports as an enemy standing there doing nothing (400).
     */
    /* **No distance cap.** `P_CheckSight` has no range term at all and `P_LookForPlayers` uses
     * `dist` for exactly one thing -- the `MELEERANGE` exception inside the behind-the-back branch.
     * `SIGHT_RANGE` was `MISSILERANGE`, which belongs to `P_LineAttack`, and capping sight with it
     * meant a monster in plain view across any space wider than 2,048 units never woke: a player
     * could walk to an invisible ring before anything noticed them (402). */
    if (!lookForPlayers(world, mo, false)) return;   // `A_Look` passes false
    world.stats.woke += 1;
    setPhase(mo, MOBJ.WALK);
    return;
  }

  if (action === "face") {
    if (mo.target) mo.angle = Math.atan2(mo.target.y - mo.y, mo.target.x - mo.x);
    return;
  }

  if (action === "chase") {
    /* `A_Chase`'s head, in the original's own order (`p_enemy.c:671-713`): the reaction time, then
     * the threshold, then the turn, then the shootable-target test. The order is not cosmetic --
     * `mo.reaction <= 0` gates the missile test below, so decrementing it after that test instead
     * of before delays every monster's first shot by one tic, and the threshold must be counted
     * down before an early return can skip it (441). */
    if (mo.reaction > 0) mo.reaction -= 1;

    /* `A_Chase`'s FIRST test is not "is there a target" but "is there a SHOOTABLE one"
     * (`p_enemy.c:704-713`), and the difference is a monster milling round a corpse for ever.
     *
     *     if (!actor->target || !(actor->target->flags&MF_SHOOTABLE)) {
     *         if (P_LookForPlayers(actor,true)) return;   // got a new target
     *         P_SetMobjState (actor, actor->info->spawnstate);
     *         return;
     *     }
     *
     * The all-round look is what brings it back to the player, and the fall-back to the spawn
     * state is a monster giving up and standing still -- correct, and NOT what this port did: with
     * only a null test, the survivor of a quarrel went on chasing the thing it had killed and never
     * noticed the player at all. Measured over three maps with half of each level's monsters left
     * holding a dead target: 13 of 15, 45 of 47 and 48 of 49 survivors still chasing a corpse after
     * 300 tics, 1 of each on the player (441). */
    /* `A_Chase`'s "modify target threshold" (`p_enemy.c:680-690`), verbatim. The threshold is how
     * long a monster stays intent on whatever last hurt it: `P_DamageMobj` sets it to
     * `BASETHRESHOLD` and this counts it down one per chase tic. A dead target clears it at once
     * rather than counting down, so a monster whose quarrel is settled is free to switch
     * immediately. Without this the target flips on every single hit, and a crowd under fire all
     * turn on the player together -- which is the opposite of what the mechanism is for. */
    if (mo.threshold) {
      if (!mo.target || mo.target.health <= 0) mo.threshold = 0;
      else mo.threshold -= 1;
    }

    /* "turn towards movement direction if not there yet" (`p_enemy.c:692-701`):
     *
     *     if (actor->movedir < 8) {
     *         actor->angle &= (7<<29);
     *         delta = actor->angle - (actor->movedir << 29);
     *         if (delta > 0)      actor->angle -= ANG90/2;
     *         else if (delta < 0) actor->angle += ANG90/2;
     *     }
     *
     * `angle &= (7<<29)` keeps the top three bits, which SNAPS the angle down to a multiple of 45
     * degrees; the adjustment is then 22.5, so a turning monster sits on a 22.5-degree grid and
     * takes two tics to come round one step. `delta` is a signed `int` (`p_enemy.c:674`) over
     * `angle_t`'s wraparound, so the test is the shortest way round and not the numeric one.
     *
     * **`movedir < 8` is "a real direction": `DI_NODIR` IS 8 in `dirtype_t`**, where this port
     * spells it -1. */
    if (mo.moveDir !== DI_NODIR) {
      const snapped = Math.floor(((mo.angle % TAU) + TAU) % TAU / ANG45) * ANG45;
      let delta = snapped - DIRS[mo.moveDir];
      if (delta > Math.PI) delta -= TAU;
      else if (delta < -Math.PI) delta += TAU;
      mo.angle = snapped + (delta > 0 ? -ANG_TURN : delta < 0 ? ANG_TURN : 0);
    }

    if (!mo.target || mo.target.health <= 0) {
      if (lookForPlayers(world, mo, true)) { world.stats.woke += 1; return; }
      setPhase(mo, MOBJ.STAND);
      return;
    }
    const dx = mo.target.x - mo.x, dy = mo.target.y - mo.y;
    /* `P_AproxDistance` and not `Math.hypot`, because `P_CheckMeleeRange` (`p_enemy.c:183`) and
     * `P_CheckMissileRange` (`:216`) both measure with it and both compare the answer against a
     * threshold. The approximation OVERSTATES, by up to 11.80% -- exactly sqrt(1.25), its maximum,
     * at dy = dx/2 -- so a monster reads as further away than it is and fires less often (439). */
    const dist = aproxDistance(dx, dy);
    // Melee first, then missile: a monster with both prefers the claw when it can reach.
    /* `P_CheckMeleeRange`: `dist >= MELEERANGE - 20*FRACUNIT + pl->info->radius`. The TARGET's
     * radius only -- the attacker's does not appear -- so against a 16-radius player the threshold
     * is a flat 60 for every monster. Adding the attacker's made a demon bite from 90 units, half
     * a sprite-width of clear floor, and made the reach vary by species where Doom's is constant
     * (405). */
    const reach = MELEE_RANGE - MELEE_CHECK_SLACK + mo.target.radius;
    const canSee = sightBetween3D(world.level, mo, mo.target);
    if (mo.info.melee && dist < reach && canSee) {
      mo.angle = Math.atan2(dy, dx);
      world.stats.attacked += 1;
      const act = setPhase(mo, MOBJ.ATTACK);
      if (act) doAction(world, mo, act);
      return;
    }
    /* `P_CheckMissileRange`: seeing a player is not a reason to shoot one.
     *
     * Doom scales the chance down with distance and halves it again for a monster with no melee,
     * so a zombieman across a hall fires rarely and one across the level almost never. Firing on
     * sight at the full 2,048 units is why a reader reported being shot by enemies they could not
     * see: at that range the thing shooting them is a few pixels tall. */
    /* `A_Chase`'s TWO brakes on shooting, both of which were missing (404).
     *
     *     if (actor->flags & MF_JUSTATTACKED) {
     *         actor->flags &= ~MF_JUSTATTACKED;
     *         if (gameskill != sk_nightmare && !fastparm) P_NewChaseDir (actor);
     *         return;
     *     }
     *     ...
     *     if (gameskill < sk_nightmare && !fastparm && actor->movecount) goto nomissile;
     *
     * `movecount` is zero for one chase tic in roughly nine, so a monster is eligible even to ROLL
     * for a shot that rarely; and `MF_JUSTATTACKED` forces a repositioning step between any two
     * shots. Without them a zombieman at 200 units fired about every 8 tics -- four shots a second,
     * from a turret that never moved -- which is most of why a reader reported losing health to
     * things they could not see. */
    if (mo.justAttacked) {
      mo.justAttacked = false;
      newChaseDir(world, mo);
      return;
    }
    if (mo.info.missile && canSee && mo.reaction <= 0 && mo.moveCount === 0
      && checkMissileRange(world, mo, dist)) {
      mo.angle = Math.atan2(dy, dx);
      world.stats.attacked += 1;
      mo.justAttacked = true;
      const act = setPhase(mo, MOBJ.ATTACK);
      if (act) doAction(world, mo, act);
      return;
    }
    mo.moveCount -= 1;
    if (mo.moveCount < 0 || !stepDir(world, mo, mo.moveDir)) newChaseDir(world, mo);
    else world.stats.chased += 1;

    /* `A_Chase`'s last act: `if (actor->info->activesound && P_Random () < 3) S_StartSound(...)`.
     *
     * **There is no sound output here and the ROLL is still taken**, because `P_Random` is one
     * shared table with one cursor: a read nobody hears still advances it, and dropping it moves
     * every later roll in the game -- which pain chance fires, which direction a sweep searches,
     * how much a shotgun does. Every monster in `THING_SPRITES` has an `activesound` in `info.c`,
     * so the roll is unconditional here; a species without one would need the test. `grunted`
     * counts what would have been heard, so the read is visible rather than silent (441). */
    if (pRandom(world.rnd) < 3) world.stats.grunted += 1;
    return;
  }

  if (action === "attack") {
    // The shot itself is `§11 firing`'s. Until a monster can deal damage this records that the
    // attack state was REACHED, which is the reading that separates "never woke" from "woke,
    // closed, swung, and the swing does nothing".
    world.stats.attacked += 1;
    attackPlayer(world, mo);
    return;
  }

  if (action === "pain") { world.stats.flinched += 1; return; }
  if (action === "scream") { return; }
  if (action === "fall") {
    // `A_Fall` clears `MF_SOLID`: a corpse must not go on blocking the corridor it died in.
    mo.solid = false;
    world.stats.died += 1;
    return;
  }
  if (action === "explode") {
    /* `A_Explode`: `P_RadiusAttack(thingy, thingy->target, 128)` (`p_enemy.c`). A barrel reaches
     * it on the fourth frame of its death run, 15 tics after it was killed, which is what makes a
     * row of them go up one after another -- the blast kills the next barrel, whose own chain then
     * runs the same 15 tics (415). */
    radiusAttack(world, mo, mo.target || null, 128);
    world.stats.barrelsExploded += 1;
    return;
  }
}

/**
 * `P_DamageMobj`, the player's half: armour absorbs a share and the rest comes off health.
 *
 * The share is the armour's CLASS and not its quantity, which is the thing green and blue armour
 * differ by: class 1 absorbs a third and class 2 a half. Running out of armour mid-hit drops the
 * class to 0, so the next hit is unabsorbed -- and that is why a reader who has been hit hard
 * suddenly takes much more from the same monster.
 */
export function damagePlayer(world, player, damage) {
  let took = damage | 0;
  /* `P_DamageMobj`: on `sk_baby` the player takes half. One of two things that skill changes
   * besides which monsters appear -- the other is double ammo from a pickup, which
   * `P_GiveAmmo` does and `collect` does not yet. */
  if (world && world.skill === SKILL.BABY) took = Math.floor(took / 2);
  if (took <= 0) return { took: 0, saved: 0, dead: false };
  let saved = 0;
  if (player.armor > 0 && player.armorClass > 0) {
    saved = Math.floor(took / (player.armorClass === 1 ? 3 : 2));
    if (player.armor <= saved) { saved = player.armor; player.armorClass = 0; }
    player.armor -= saved;
    took -= saved;
  }
  player.health -= took;
  const dead = player.health <= 0;
  if (dead) player.health = 0;
  return { took, saved, dead };
}

/**
 * `P_PlayerInSpecialSector` (`p_spec.c:1009-1071`): the floor itself hurts, and it counts secrets.
 *
 * A sector's `special` is a property of the FLOOR a player is standing on, and this port read it
 * nowhere -- so E1M1's nukage was decoration, its secret was never counted, and E1M8's finale floor
 * could not end the level. A reader wades through green slime and takes nothing (413).
 *
 * Three details that are the mechanism:
 *
 * 1. **`if (player->mo->z != sector->floorheight) return;`** -- the test is standing ON the floor,
 *    not being over the sector. A player on a lift above the slime takes nothing.
 * 2. **`if (!(leveltime & 0x1f))`** -- damage lands on one tic in 32 and not every tic. Reading it
 *    as per-tic is 32x the damage, which is instant death in any pool; reading it as a timer the
 *    player carries would give each pool its own phase. The phase is the LEVEL's.
 * 3. **A secret clears its own special** (`sector->special = 0`), which is what stops one counting
 *    twice. The sector is edited, so a second visit finds an ordinary floor.
 *
 * The original's `default:` is `I_Error`. Here an unknown special is reported and ignored: this
 * engine reads a third party's bytes, so an unmapped sector special must not take the session down.
 *
 * `pw_ironfeet` is the radiation suit, which `collect` grants nothing for -- a powerup is collected
 * and inert (`PICKUPS`). The branch is transcribed rather than dropped so that wiring the suit up
 * is one assignment and not a rediscovery of this function.
 */
export const SECTOR_DAMAGE_MASK = 0x1f;

export function playerInSpecialSector(world, player) {
  const sec = world.level.sectors[player.sector];
  if (!sec || !sec.special) return { why: "no special" };
  if (player.z !== sec.floor) return { why: "not on the floor" };
  const suited = Boolean(player.powers && player.powers.ironfeet);
  const due = (world.tics & SECTOR_DAMAGE_MASK) === 0;
  const hurt = (amount) => {
    if (!due) return { why: "not this tic", special: sec.special };
    const r = damagePlayer(world, player, amount);
    world.stats.floorDamage += r.took;
    return { hurt: r.took, dead: r.dead, special: sec.special };
  };
  switch (sec.special) {
    case 5: return suited ? { why: "suited", special: 5 } : hurt(10);   // HELLSLIME
    case 7: return suited ? { why: "suited", special: 7 } : hurt(5);    // NUKAGE
    case 16:                                                            // SUPER HELLSLIME
    case 4:                                                             // STROBE HURT
      // `!suited || P_Random() < 5`: the suit leaks here, 5 times in 256.
      if (suited && pRandom(world.rnd) >= 5) return { why: "suited", special: sec.special };
      return hurt(20);
    case 9:
      // The special is cleared on the sector, so a secret counts once however often it is
      // re-entered.
      sec.special = 0;
      world.secrets += 1;
      return { secret: true, secrets: world.secrets };
    case 11: {
      // E1M8's finale: god mode off, 20 a tic-and-a-bit, and the level ends at 10 health or less.
      const r = hurt(20);
      if (player.health <= 10) world.exitRequested = "normal";
      return { ...r, finale: true };
    }
    default:
      world.stats.unknownSectorSpecials += 1;
      return { why: "unknown", special: sec.special };
  }
}

/* ---- §17 a gunshot carries -------------------------------------------------------------------
 *
 * `P_NoiseAlert` and `P_RecursiveSound`, from `p_enemy.c`.
 *
 * A monster does not only wake by SEEING a player: firing a weapon floods sound out of the
 * player's sector through every open two-sided line, and a monster standing in a sector the sound
 * reached wakes without ever having seen anyone. That is why a firefight in one room pulls the
 * next room in Doom, and why this port's monsters stood where they were placed however loud the
 * fight beside them was.
 *
 * Three details that are the mechanism rather than decoration:
 *
 * 1. **An opening, not a line.** Sound passes a two-sided line only while `openrange > 0`, so a
 *    shut door stops it and the same door open does not. The test is `P_LineOpening`'s, the one
 *    `sightBetween` already uses.
 * 2. **`ML_SOUNDBLOCK` costs one hop, and two stop it.** A sound-blocking line raises `soundblocks`
 *    to 1 and a second one is not traversed at all, which is how a mapper seals a vault without
 *    sealing it visually.
 * 3. **The generation stamp is what makes it terminate.** `validcount` increments per alert and a
 *    sector is re-entered only when this flood reached it by a QUIETER route
 *    (`soundtraversed <= soundblocks + 1`), so the recursion settles instead of looping between
 *    two sectors that share two lines.
 */
const ML_SOUNDBLOCK = 0x0040;

/** `P_RecursiveSound`: flood this sector, then its open neighbours. */
export function recursiveSound(world, secIndex, soundblocks) {
  const level = world.level;
  if (secIndex < 0 || secIndex >= level.sectors.length) return;
  if (world.soundValid[secIndex] === world.validCount
    && world.soundTraversed[secIndex] <= soundblocks + 1) {
    return;                                   // already flooded, by this route or a quieter one
  }
  world.soundValid[secIndex] = world.validCount;
  world.soundTraversed[secIndex] = soundblocks + 1;
  world.soundTarget[secIndex] = world.pendingSoundTarget;

  for (const li of world.secLines.get(secIndex) || []) {
    const L = level.lines[li];
    if ((L.flags & ML_TWOSIDED) === 0) continue;
    if (L.right < 0 || L.left < 0) continue;
    const front = level.sides[L.right].sector;
    const back = level.sides[L.left].sector;
    const fs = level.sectors[front];
    const bs = level.sectors[back];
    if (!fs || !bs) continue;
    // `P_LineOpening`: sound crosses an opening and not a line.
    if (Math.min(fs.ceil, bs.ceil) - Math.max(fs.floor, bs.floor) <= 0) continue;
    const other = front === secIndex ? back : front;
    if (L.flags & ML_SOUNDBLOCK) {
      if (!soundblocks) recursiveSound(world, other, 1);
    } else {
      recursiveSound(world, other, soundblocks);
    }
  }
}

/** `P_NoiseAlert`: the player fired, so everything that can hear it learns who to come for. */
export function noiseAlert(world, target, emitter) {
  if (!emitter || emitter.sector === undefined) return;
  world.pendingSoundTarget = target;
  world.validCount += 1;
  recursiveSound(world, emitter.sector, 0);
}

/**
 * `P_CheckMissileRange`, transcribed.
 *
 * Doom subtracts 64 from the distance, subtracts another 128 when the monster has NO melee state
 * (its comment: "no melee attack, so fire more"), clamps to 200 and rolls `P_Random() < dist` as
 * the REFUSAL. So the chance of firing is `(256 - dist) / 256`: point blank is certain, 200 units
 * and beyond is about one opportunity in five.
 *
 * The shift is the correction (443). `dist >>= FRACBITS` in the original converts fixed point to
 * map units, and this port already holds map units -- so transcribing the shift as `>> 6` divided
 * every distance by 64 and turned a monster 1,200 units away from a 22% chance into a 94% one.
 * Measured on E1M1: three monsters across the courtyard, with a real open sightline and no wall
 * between, took the player for 30 of their health before the player had moved. A reader reports
 * that as being shot by something they cannot see, because at 1,200 units it is a few pixels tall.
 *
 * The halving was invented too: Doom halves for the Lost Soul, the Spiderdemon and the Cyberdemon
 * by TYPE, and never for a monster that merely has a melee attack.
 */
export function checkMissileRange(world, mo, dist) {
  /* `P_CheckMissileRange`'s first clause: a monster that was just hit shoots back at once.
   *
   *     if (actor->flags & MF_JUSTHIT) { actor->flags &= ~MF_JUSTHIT; return true; }
   */
  if (mo.justHit) { mo.justHit = false; return true; }
  let d = Math.floor(dist) - 64;
  if (!mo.info.melee) d -= 128;
  // `MT_SKULL`, `MT_SPIDER` and `MT_CYBORG` fire twice as readily. The two Doom 2 rows beside
  // them -- the Arch-vile's ceiling and the Revenant's floor -- place no thing in episode one.
  if (mo.type === 3006 || mo.type === 7 || mo.type === 16) d >>= 1;
  if (mo.type === 16 && d > 160) d = 160;
  if (d > 200) d = 200;
  // A negative `d` refuses nothing, exactly as the original's signed compare does.
  return pRandom(world.rnd) >= d;
}

/**
 * `p_enemy.c`'s own attack functions, as the ROLLS they are.
 *
 * Doom never has a damage figure: it has `(P_Random() % sides + 1) * mul`, sometimes several
 * times. A row here is that expression -- `sides`, `mul`, and how many shots -- so the spread is
 * the original's and not a mean standing in for it.
 *
 * This table held expected values until `P_Random` was ported. Every row was a single number where
 * the original rolls, which is `docs/PRACTICES.md` P21's subject: a demon's bite is 4 to 40 and
 * reading it as a flat 22 removes both the scratch and the mauling.
 */
export const ATTACK_DAMAGE = Object.freeze({
  // A_PosAttack: one bullet, `((P_Random()%5)+1)*3`.
  3004: { melee: null, missile: { shots: 1, sides: 5, mul: 3 } },
  // A_SPosAttack: three of the same, which is what makes a shotgun guy hurt.
  9: { melee: null, missile: { shots: 3, sides: 5, mul: 3 } },
  // A_TroopAttack: a claw of `(P_Random()%8+1)*3`, or a fireball that does the same on impact.
  3001: { melee: { shots: 1, sides: 8, mul: 3 }, missile: { shots: 1, sides: 8, mul: 3 } },
  // A_SargAttack: `((P_Random()%10)+1)*4`.
  3002: { melee: { shots: 1, sides: 10, mul: 4 }, missile: null },
  58: { melee: { shots: 1, sides: 10, mul: 4 }, missile: null },
  // A_HeadAttack: a bite of `(P_Random()%6+1)*10`, or its fireball.
  3005: { melee: { shots: 1, sides: 6, mul: 10 }, missile: { shots: 1, sides: 6, mul: 5 } },
  // A_SkullAttack: the charge does `(P_Random()%8+1)*3`.
  3006: { melee: { shots: 1, sides: 8, mul: 3 }, missile: null },
  // A_BruisAttack: a claw of `(P_Random()%8+1)*10`, or a baron ball.
  3003: { melee: { shots: 1, sides: 8, mul: 10 }, missile: { shots: 1, sides: 8, mul: 3 } },
  7: { melee: null, missile: { shots: 3, sides: 5, mul: 3 } },
  16: { melee: null, missile: { shots: 1, sides: 8, mul: 20 } },
});

/** One of Doom's damage rolls: `(P_Random() % sides + 1) * mul`, `shots` times. */
export function rollDamage(rnd, spec) {
  if (!spec) return 0;
  let total = 0;
  for (let i = 0; i < spec.shots; i += 1) {
    total += ((pRandom(rnd) % spec.sides) + 1) * spec.mul;
  }
  return total;
}

/**
 * A monster's attack lands on the player, or misses.
 *
 * Doom rolls damage per shot from `P_Random`; the figures in `ATTACK_DAMAGE` are the EXPECTED
 * value of those rolls rather than the roll, which is stated because it is a simplification and
 * not a transcription -- a reader comparing a hit to the original's will find this one does not
 * vary. A hitscan at range still needs a clear line, which is the half that is faithful.
 */
/** Doom's `angle_t` is a 32-bit turn, so `1 << 20` of it is `2*PI * (1<<20) / 2**32` radians.
 *  Derived, not chosen: it is the shift `P_GunShot` applies to `P_Random()-P_Random()`. */
export const MONSTER_SPREAD = (2 * Math.PI * (1 << 20)) / 2 ** 32;

export function attackPlayer(world, mo) {
  const player = world.player;
  if (!player || player.health <= 0) return { hit: false, why: "no player" };
  const row = ATTACK_DAMAGE[mo.type];
  if (!row) return { hit: false, why: "no attack" };
  const dx = player.x - mo.x, dy = player.y - mo.y;
  const dist = aproxDistance(dx, dy);   // `P_CheckMeleeRange`, `p_enemy.c:183`
  /* `P_CheckMeleeRange`: `MELEERANGE - 20 + pl->info->radius`, the TARGET's radius only, so a flat
   * 60 against a 16-radius player for every monster (405). This read
   * `MELEE_RANGE + mo.radius + player.radius` and then subtracted the slack from THAT, which both
   * added the attacker's radius and applied the 20 to an already-inflated base: 90 units for a
   * demon where Doom allows 60.
   *
   * It ends with `P_CheckSight`, and this did not check it at all -- so a monster on the far side
   * of a thin wall clawed the player through it. That is the "shot through walls" a reader kept
   * reporting after the missile path was fixed: the missile path checked sight and the claw never
   * did. */
  const reach = MELEE_RANGE - MELEE_CHECK_SLACK + player.radius;
  if (row.melee && dist < reach
    && sightBetween3D(world.level, mo, player)) {
    const r = damagePlayer(world, player, rollDamage(world.rnd, row.melee));
    world.stats.hits += 1;
    world.stats.damage += r.took;
    return { hit: true, melee: true, took: r.took, dead: r.dead };
  }
  /* A monster that throws a PROJECTILE throws one, and does not trace. `A_TroopAttack`,
   * `A_HeadAttack` and `A_BruisAttack` all call `P_SpawnMissile`; tracing them made a fireball
   * undodgeable, which is the difference between Doom and a shooting gallery (443). */
  const kind = MONSTER_MISSILE[mo.type];
  if (kind) {
    if (!sightBetween3D(world.level, mo, player)) return { hit: false, why: "no line" };
    spawnMissile(world, mo, player, kind);
    return { hit: false, why: "missile away", missile: kind };
  }
  if (!row.missile) return { hit: false, why: "out of reach" };
  /**
   * `A_PosAttack` (`p_enemy.c:1084-1101`), which is `P_AimLineAttack` and then `P_LineAttack`:
   *
   *     A_FaceTarget (actor);
   *     angle = actor->angle;
   *     slope = P_AimLineAttack (actor, angle, MISSILERANGE);
   *     angle += (P_Random()-P_Random())<<20;
   *     damage = ((P_Random()%5)+1)*3;
   *     P_LineAttack (actor, angle, MISSILERANGE, slope, damage);
   *
   * The slope is taken at the UNSPREAD angle and the spread angle is then fired with it, which is
   * why a shotgun guy's three pellets all arrive at the same height.
   *
   * This stood as `sightBetween3D` plus a hand-rolled "does the ray pass within the player's
   * radius" test. The horizontal half of that was right and the vertical half did not exist, so a
   * monster on a ledge, in a pit, or behind a step shot the player as though they were level with
   * it -- and nothing in the way could stop the bullet, not even another monster (412). That is
   * the remaining half of "I am being shot by enemies I cannot see": a sight line between two eye
   * points says nothing about whether a bullet at a given slope clears the geometry between them.
   *
   * It also means a monster's bullet can now hit ANOTHER MONSTER, as the original's does. What is
   * still owed is `P_DamageMobj`'s target switching, so the one that got hit does not turn on the
   * one that shot it.
   */
  const faced = Math.atan2(dy, dx);
  const aimed = aimLineAttack(world, mo, faced, MISSILE_RANGE);
  /* `A_SPosAttack`'s loop: THREE traces, each with its own spread and its own roll, and all three
   * at the one slope. `rollDamage` sums a row's `shots` into one figure, which is right for a
   * claw and wrong for a shotgun guy -- three bullets that can hit three different things cannot
   * be one trace carrying their total. The per-trace roll is `shots: 1` of the same row. */
  const one = { shots: 1, sides: row.missile.sides, mul: row.missile.mul };
  let took = 0, landed = false, elsewhere = 0, dead = false;
  for (let i = 0; i < row.missile.shots; i += 1) {
    const err = pRandomSpread(world.rnd) * MONSTER_SPREAD;
    const shot = lineAttack(world, mo, faced + err, MISSILE_RANGE, aimed.slope,
      rollDamage(world.rnd, one));
    if (shot.hit && shot.player) {
      landed = true; took += shot.took; dead = dead || Boolean(shot.dead);
    } else if (shot.hit) elsewhere += 1;
  }
  if (!landed) {
    world.stats.missed += 1;
    return { hit: false, why: elsewhere ? "hit another thing" : "missed", elsewhere };
  }
  world.stats.hits += 1;
  world.stats.damage += took;
  return { hit: true, melee: false, took, dead, elsewhere };
}



/* ---- §11 firing ------------------------------------------------------------------------------
 *
 * `p_pspr.c` and `P_LineAttack`. Doom's guns are not projectiles: the pistol, the shotgun and the
 * chaingun all trace a line from the player's eye and damage the first thing on it, which is why
 * they hit instantly and why a shotgun is seven traces rather than a spreading cloud. Only the
 * rocket, the plasma gun and the BFG spawn something that travels, and those are NOT built here --
 * a projectile is a mobj with its own state chain and needs the collision response this port does
 * not have, so the three of them trace like the others and `src/doc/doom.txt` says so.
 *
 * What IS faithful: the per-weapon pellet count, the ammo each shot spends, the damage band, and
 * the order a trace resolves in -- the nearest thing along the line, with a wall stopping it.
 */

/**
 * The weapons, by the slot their key selects, from `weaponinfo` and the `A_Fire*` functions.
 *
 * `shots` is pellets per pull: the shotgun's 7 is `A_FireShotgun`'s loop and not a spread angle.
 * `damage` is the ROLL, not a figure: `P_GunShot` is `5*(P_Random()%3+1)` for every bullet and
 * pellet, the fist is `(P_Random()%10+1)*2`, and a rocket is `20*(P_Random()%8+1)`. Each stood
 * here as its mean until `P_Random` was ported (`docs/PRACTICES.md` P21).
 */
/** `P_GunShot`'s `(P_Random()-P_Random())<<18`, in radians. Same derivation as
 *  `MONSTER_SPREAD`, a different shift, and neither is a chosen number. */
export const GUNSHOT_SPREAD = (2 * Math.PI * (1 << 18)) / 2 ** 32;

export const WEAPONS = Object.freeze({
  1: Object.freeze({ name: "fist", ammo: null, shots: 1, spread: 0, melee: true,
    damage: { shots: 1, sides: 10, mul: 2 } }),
  2: Object.freeze({ name: "pistol", ammo: "bull", shots: 1, spread: GUNSHOT_SPREAD,
    firstShotAccurate: true, damage: { shots: 1, sides: 3, mul: 5 } }),
  /* `spread` is Doom's own `angle_t` shift in radians: `<<18` for a shotgun pellet and a chaingun
   * shot, which is `P_GunShot`'s figure for both. The pistol's first shot has none, which is why
   * its row is 0 rather than a small number. */
  3: Object.freeze({ name: "shotgun", ammo: "shel", shots: 7, spread: GUNSHOT_SPREAD,
    damage: { shots: 1, sides: 3, mul: 5 } }),
  4: Object.freeze({ name: "chaingun", ammo: "bull", shots: 1, spread: GUNSHOT_SPREAD,
    firstShotAccurate: true, damage: { shots: 1, sides: 3, mul: 5 } }),
  5: Object.freeze({ name: "rocket launcher", ammo: "rckt", shots: 1, spread: 0,
    damage: { shots: 1, sides: 8, mul: 20 } }),
  6: Object.freeze({ name: "plasma gun", ammo: "cell", shots: 1, spread: 0,
    damage: { shots: 1, sides: 3, mul: 5 } }),
  7: Object.freeze({ name: "BFG9000", ammo: "cell", shots: 40, spread: GUNSHOT_SPREAD,
    perShot: 40, damage: { shots: 1, sides: 15, mul: 7 } }),
});

/**
 * `P_CheckAmmo`'s fallback order, transcribed from `p_pspr.c` rather than ranked by preference.
 *
 * Each row is the slot and the ammunition it needs to be worth switching to. The super shotgun is
 * Doom 2's and has no slot here; the chainsaw's row needs no ammunition and is why the list cannot
 * simply end at the fist. The last row is the fist, which is always available -- the original's
 * `do { } while (pendingweapon == wp_nochange)` cannot terminate without it.
 */
export const AMMO_FALLBACK = Object.freeze([
  Object.freeze({ slot: 6, ammo: "cell", need: 1 }),
  Object.freeze({ slot: 4, ammo: "bull", need: 1 }),
  Object.freeze({ slot: 3, ammo: "shel", need: 1 }),
  Object.freeze({ slot: 2, ammo: "bull", need: 1 }),
  Object.freeze({ slot: 5, ammo: "rckt", need: 1 }),
  Object.freeze({ slot: 7, ammo: "cell", need: 41 }),
  Object.freeze({ slot: 1, ammo: null, need: 0 }),
]);

/**
 * `P_CheckAmmo`: a weapon with nothing left is PUT AWAY, and something that works comes up.
 *
 * Without it a player who empties the chaingun with a monster closing keeps holding it, every press
 * answering "out of ammo", and has to work out for themselves to press `1`. The original never
 * leaves a player holding a dead weapon.
 *
 * `>40` for the BFG is the original's own figure and not a typo for 40: `P_CheckAmmo` will not
 * switch to a BFG that cannot pay for a shot.
 */
export function checkAmmo(player) {
  const w = WEAPONS[player.weapon];
  if (!w) return 0;
  const cost = w.perShot || (w.ammo ? 1 : 0);
  if (!w.ammo || player.ammo[w.ammo] >= cost) return 0;
  for (const row of AMMO_FALLBACK) {
    if (!player.weapons[row.slot]) continue;
    if (row.ammo && player.ammo[row.ammo] < row.need) continue;
    if (row.slot === player.weapon) continue;
    player.weapon = row.slot;
    return row.slot;
  }
  return 0;
}

/** How far a trace reaches. `MISSILERANGE` is `32*64` in `p_local.h`. */
export const ATTACK_RANGE = 32 * 64;
/** The fist's reach, which is `MELEERANGE` and the same constant a monster's claw uses. */
export const FIST_RANGE = 64;

/**
 * `P_DamageMobj`, the monster's half: hurt it, and let the state machine react.
 *
 * The pain chance is a probability out of 256 and not a flag, which is why a Baron shrugs off what
 * staggers a zombieman -- 50 against 200. A monster that dies goes to its death run, which is what
 * makes the corpse: `A_Fall` fires two states in and clears the blocking, so the sequence matters
 * and cannot be shortcut to "remove the monster".
 */
/**
 * `P_KillMobj`'s drop (`p_inter.c:736-757`): the item a dead monster leaves, marked `MF_DROPPED`.
 *
 * **On the world's own list and not on `level.things`.** The parsed level is shared between worlds
 * and with the renderer (426, 428), so pushing a clip there would leave one on the floor of every
 * later world built off the same map -- and `placeThings` has already binned that array, so the
 * item would be drawn without ever having been dropped.
 *
 * `ONFLOORZ`: the item sits on the floor of the sector the corpse is in, not at the corpse's own z.
 */
export function dropFrom(world, mo) {
  const type = DROPS[mo.type];
  if (type === undefined) return null;
  const sec = mo.sector !== undefined && mo.sector >= 0
    ? mo.sector : sectorAt(world.level, mo.x, mo.y);
  if (sec < 0) return null;
  const item = {
    x: mo.x, y: mo.y, type, sector: sec, dropped: true, taken: false,
    z: world.level.sectors[sec].floor,
  };
  world.drops.push(item);
  world.stats.itemsDropped += 1;
  return item;
}

/**
 * `BASETHRESHOLD` (`p_local.h:61`): how many chase tics a monster stays intent on what last hurt
 * it. 100 tics is about three seconds at Doom's rate, which is long enough for a quarrel between
 * two monsters to run its course rather than being interrupted by the next stray bullet.
 */
export const BASE_THRESHOLD = 100;

/** `MT_VILE`'s doomednum. The Archvile is the one type that both ignores its own threshold and may
 *  never be turned on by another monster's fire (`p_inter.c:908-910`), because it resurrects the
 *  dead and a resurrected monster would otherwise make it a target. Episode one contains none --
 *  `bench/m37-doom/fight.mjs` counts the census -- so the two clauses are transcribed and their
 *  unreachability is stated rather than left as an unexplained absence. */
export const VILE = 64;

export function damageMobj(world, mo, damage, source = null) {
  if (!mo || mo.phase === MOBJ.GONE || mo.health <= 0) return { hit: false };
  mo.health -= damage | 0;
  /* `P_DamageMobj`, in order: the pain roll, then `target->reactiontime = 0; // we're awake now`,
   * then the target/threshold block, which promotes a monster still on its SPAWN state into its
   * seestate. The promotion is NOT inside the pain branch, and that is the whole of 403: a monster
   * whose pain roll failed -- 80% of the time for a baron -- was left holding a target it never
   * acted on, standing on its idle frames with its health visibly down. The sound alert masked it
   * for an ordinary monster and could not for a deaf one or one behind a shut door.
   *
   * `MF_JUSTHIT` is the other half: `P_CheckMissileRange` returns true at once for a monster that
   * was just hit, bypassing both the reaction time and the distance roll, so a monster shot from
   * across a room fires back rather than walking first. **It is set INSIDE the pain branch and not
   * beside it** (`p_inter.c:920-926`), so a monster whose pain roll failed does not get the
   * bypass -- which for a baron is four hits in five. Set unconditionally it makes every monster
   * fire back the instant it is touched, which is a different game. */
  mo.reaction = 0;
  if (mo.health <= 0) {
    world.stats.killed += 1;
    /* `player->killcount`, which is NOT `stats.killed`. `P_KillMobj` guards it with
     * `if (target->flags & MF_COUNTKILL)`, so a barrel's death is a death and not a kill -- and the
     * intermission's numerator has to agree with `levelTotals`' denominator about what it is
     * counting or the percentage is wrong at both ends. `stats.killed` stays as it is: it means
     * every mobj that died, it is banked across a restart, and other probes read it. */
    if (countsAsKill(mo)) world.killCount += 1;
    /* `P_KillMobj`: "target->flags &= ~(MF_SHOOTABLE|MF_FLOAT|MF_SKULLFLY);" and then
     * "target->flags &= ~MF_SOLID;" (`p_inter.c:686-694`). A corpse is walked over, not walked
     * into, so clearing this is what stops a dead imp holding a doorway shut (408). */
    mo.solid = false;
    mo.float = false;
    dropFrom(world, mo);
    const act = setPhase(mo, MOBJ.DEATH);
    if (act) doAction(world, mo, act);
    return { hit: true, killed: true };
  }
  // `P_DamageMobj`: `P_Random() < info->painchance`, a byte against a byte and not a float.
  if (mo.info.painChance > 0 && pRandom(world.rnd) < mo.info.painChance) {
    mo.justHit = true;              // "fight back!" -- the original's own comment
    const act = setPhase(mo, MOBJ.PAIN);
    world.stats.flinched += 1;
    if (act) doAction(world, mo, act);
  }

  /* The target block (`p_inter.c:906-915`), which is where monster INFIGHTING comes from and which
   * this port did not have: it took `world.player` as the new target whatever had fired, so a
   * monster caught in another's crossfire turned on the reader instead of on its neighbour. Doom's
   * most recognisable emergent behaviour was absent, and nothing anywhere said so -- the monster
   * still woke, still chased, still shot, so every clause about waking and attacking held.
   *
   *     if ((!target->threshold || target->type == MT_VILE)
   *          && source && source != target && source->type != MT_VILE) {
   *         target->target = source;
   *         target->threshold = BASETHRESHOLD;
   *         if (target->state == &states[target->info->spawnstate]
   *             && target->info->seestate != S_NULL)
   *             P_SetMobjState (target, target->info->seestate);
   *     }
   *
   * Four gates and each one changes the answer. `!threshold` is what makes the switch STICKY --
   * a monster already intent on something keeps it for 100 chase tics, so a crowd under fire does
   * not all converge on the reader. `source !== target` stops a splash turning a monster on
   * itself. The two `MT_VILE` clauses are transcribed and unreachable in episode one.
   *
   * The promotion out of the spawn state is NOT inside the pain branch, which is 403: a monster
   * whose pain roll failed was left holding a target it never acted on, standing on its idle
   * frames with its health visibly down. */
  const switchable = (!mo.threshold || mo.type === VILE)
    && source && source !== mo && source.type !== VILE;
  if (switchable) {
    const wasPlayer = mo.target === world.player;
    mo.target = source;
    mo.threshold = BASE_THRESHOLD;
    if (source !== world.player && !wasPlayer) world.stats.infights += 1;
    else if (source !== world.player) world.stats.infightsTurned += 1;
  } else if (!mo.target) {
    /* No source to switch to -- a floor crush, or a shot whose firer this port cannot name yet.
     * The player is the only other thing a monster can be intent on here, and leaving the target
     * null would send the chase straight back to STAND. */
    mo.target = world.player;
    world.stats.woke += 1;
  }
  if (mo.phase === MOBJ.STAND) { setPhase(mo, MOBJ.WALK); world.stats.woke += 1; }
  return { hit: true, killed: false };
}

/**
 * `shootz`: `t1->z + (t1->height>>1) + 8*FRACUNIT` (`p_map.c:1027` and `:1072`, written twice in
 * the original and once here).
 *
 * **Not `VIEW_HEIGHT`.** The eye the renderer draws from is 41 units up; the eye a bullet leaves
 * from is half the height plus 8, which is 36 for a 56-tall player. Using the view height would be
 * a plausible 5 units of error on every shot, invisible at any distance a reader fires at.
 */
export function shootZ(mo) {
  return mo.z + Math.floor((mo.height || PLAYER_HEIGHT) / 2) + 8;
}

/**
 * `topslope`/`bottomslope`'s initial values in `P_AimLineAttack`: `+/- 100*FRACUNIT/160`
 * (`p_map.c:1031-1033`). The comment beside them is "can't shoot outside view angles", and the
 * figures are the 200-unit-high view at a 320-unit width -- so this is the ORIGINAL's field of
 * aim and not a tuning constant.
 */
export const AIM_SLOPE = 100 / 160;

/** `P_LineOpening` (`p_maputl.c`): the gap a two-sided line leaves, as `[top, bottom]`. */
function openingOf(level, L) {
  if (L.left < 0 || L.right < 0) return [0, 0];
  const fs = level.sectors[level.sides[L.right].sector];
  const bs = level.sectors[level.sides[L.left].sector];
  if (!fs || !bs) return [0, 0];
  return [Math.min(fs.ceil, bs.ceil), Math.max(fs.floor, bs.floor)];
}

/**
 * `P_PathTraverse` with `PT_ADDLINES|PT_ADDTHINGS`: everything the ray crosses, **in distance
 * order**.
 *
 * The order is the whole reason this exists. A two-sided line only stops a bullet when the shot's
 * slope is outside the line's opening *at that line's distance*, so lines and things have to be
 * interleaved -- resolving every wall first and then looking for a thing cannot express "the shot
 * passed over the step and hit the imp behind it".
 *
 * `frac` is the fraction along the trace, which is what both passes divide by to get a slope.
 *
 * **The thing test is a radius about the ray and not Doom's own.** `PIT_AddThingIntercepts`
 * crosses one diagonal of the thing's bounding box, chosen by the sign of `trace.dx ^ trace.dy`,
 * which is wider than a radius on the diagonals and narrower on the axes. That is a separate
 * change with its own measurement and is recorded as owed rather than folded in here.
 */
function pathIntercepts(world, from, angle, range, shooter) {
  const level = world.level;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const ex = from.x + cos * range, ey = from.y + sin * range;
  const out = [];

  const cand = linesNear(level, Math.min(from.x, ex), Math.max(from.x, ex),
    Math.min(from.y, ey), Math.max(from.y, ey), new Set());
  for (const li of cand) {
    const L = level.lines[li];
    const x1 = level.vertX[L.v1], y1 = level.vertY[L.v1];
    const x2 = level.vertX[L.v2], y2 = level.vertY[L.v2];
    if (!segmentsCross(from.x, from.y, ex, ey, x1, y1, x2, y2)) continue;
    const d = ((x1 - from.x) * (y2 - y1) - (y1 - from.y) * (x2 - x1))
      / (cos * (y2 - y1) - sin * (x2 - x1));
    if (d > 0) out.push({ frac: d / range, line: li, thing: null });
  }

  /* The PLAYER is an intercept too, and that is not symmetry for its own sake: a monster's bullet
   * is `P_LineAttack` in the original, so the only way it reaches the player is by being the
   * nearest shootable thing on the ray. Leaving the player out of the list makes every monster's
   * bullet a miss. */
  const things = world.player ? [world.player, ...world.mobjs] : world.mobjs;
  for (const mo of things) {
    if (mo === shooter) continue;
    const rx = mo.x - from.x, ry = mo.y - from.y;
    const along = rx * cos + ry * sin;
    if (along <= 0 || along > range) continue;
    if (Math.abs(rx * sin - ry * cos) > mo.radius) continue;
    out.push({ frac: along / range, line: -1, thing: mo });
  }

  out.sort((a, b) => a.frac - b.frac);
  return out;
}

/**
 * `P_AimLineAttack`: what slope a shot down this angle should take, and whether anything is there.
 *
 * This is Doom's auto-aim, and its absence is why a hitscan in this port had no `z` at all: every
 * shot was level, every monster was at the shooter's own height, and a thing's floor made no
 * difference to whether a bullet reached it. A player firing at an imp on a ledge above them hit
 * it; so did one firing at the wall below it.
 *
 * The slope window starts at `+/- AIM_SLOPE` and each two-sided line narrows it to its own
 * opening. When the window closes the aim stops -- that is a wall, whatever its lower texture
 * looks like. A thing inside the window sets the slope to the MIDPOINT of its clipped extent, so
 * the shot is aimed at the visible part of it and not at its centre.
 *
 * Returns `{ slope, target }` where `target` is `linetarget`. A caller MUST pass the slope to
 * `lineAttack` rather than re-deriving it: the original runs the aim once and then fires each
 * pellet at a spread angle with that one slope (`A_PosAttack`, `A_FireShotgun`), so re-aiming per
 * pellet would make every pellet home.
 */
export function aimLineAttack(world, from, angle, range) {
  const level = world.level;
  const sz = shootZ(from);
  let top = AIM_SLOPE, bottom = -AIM_SLOPE;
  for (const it of pathIntercepts(world, from, angle, range, from)) {
    const dist = range * it.frac;
    if (!it.thing) {
      const L = level.lines[it.line];
      if ((L.flags & ML_TWOSIDED) === 0) return { slope: 0, target: null };
      const [openTop, openBottom] = openingOf(level, L);
      if (openBottom >= openTop) return { slope: 0, target: null };
      const fs = level.sectors[level.sides[L.right].sector];
      const bs = level.sectors[level.sides[L.left].sector];
      /* The `!=` guards are the original's (`p_map.c:838-853`) and are not an optimisation to
       * drop: a line whose two floors are level narrows nothing, so a shot across a flat room
       * crossing twenty two-sided lines keeps the full window. */
      if (fs.floor !== bs.floor) {
        const s = (openBottom - sz) / dist;
        if (s > bottom) bottom = s;
      }
      if (fs.ceil !== bs.ceil) {
        const s = (openTop - sz) / dist;
        if (s < top) top = s;
      }
      if (top <= bottom) return { slope: 0, target: null };
      continue;
    }
    const th = it.thing;
    // `!(th->flags & MF_SHOOTABLE)`: "corpse or something". It returns TRUE -- the aim carries on
    // past a corpse rather than stopping at it.
    if (th.health <= 0 || th.phase === MOBJ.GONE) continue;
    let tTop = (th.z + th.height - sz) / dist;
    if (tTop < bottom) continue;
    let tBottom = (th.z - sz) / dist;
    if (tBottom > top) continue;
    if (tTop > top) tTop = top;
    if (tBottom < bottom) tBottom = bottom;
    return { slope: (tTop + tBottom) / 2, target: th };
  }
  return { slope: 0, target: null };
}

/**
 * `P_BulletSlope` (`p_pspr.c:601-619`): the player's auto-aim, which tries the angle they are
 * facing and then two more.
 *
 * `1 << 26` of Doom's 32-bit `angle_t` is 360/64 degrees, so the sweep is the aim angle and then
 * +5.625 and -5.625. The range is `16*64` and NOT `MISSILERANGE` -- auto-aim reaches 1024 units
 * where a bullet reaches 2048, so a target further than 1024 away is shot at level.
 */
export const AUTOAIM_RANGE = 16 * 64;
/** `1 << 26` of a 32-bit turn, in radians. Derived from the shift, never written as 5.625. */
export const AUTOAIM_STEP = (2 * Math.PI * (1 << 26)) / 2 ** 32;

export function bulletSlope(world, mo) {
  let r = aimLineAttack(world, mo, mo.angle, AUTOAIM_RANGE);
  if (!r.target) r = aimLineAttack(world, mo, mo.angle + AUTOAIM_STEP, AUTOAIM_RANGE);
  if (!r.target) r = aimLineAttack(world, mo, mo.angle - AUTOAIM_STEP, AUTOAIM_RANGE);
  return r;
}

/**
 * `P_LineAttack` + `PTR_ShootTraverse`: fire down a ray at a fixed slope and hurt the first thing
 * the slope actually reaches.
 *
 * The slope is the caller's -- `P_LineAttack`'s fourth argument -- because the aim pass runs once
 * per trigger pull and the shoot pass runs once per pellet.
 *
 * A two-sided line is a wall for THIS shot when the slope misses its opening at that distance. So
 * the same line stops a shot aimed low and passes one aimed level, which is how a bullet clears a
 * step and how one fired at a reader's feet does not go through the floor. A one-sided line is
 * always a wall.
 *
 * `damage` of 0 is the original's own test trace: it traces and reports and hurts nothing.
 *
 * **The impact point is pulled back along the ray**, by 4 units at a wall and 10 at a thing
 * (`p_map.c:951`, `:997`). Doom writes it as a correction to the FRACTION -- `in->frac -
 * FixedDiv(4*FRACUNIT, attackrange)` -- so the pull-back is in map units and the same at every
 * range. Spawning the mark at `frac` itself buries it in the surface, where half the sprite's
 * columns are behind the wall.
 *
 * **Still owed on this path:** `P_ShootSpecialLine`, so a shootable switch cannot be shot; and
 * `P_DamageMobj`'s target switching, so a monster hit by another monster's bullet does not turn
 * on it.
 */
/** `PTR_ShootTraverse`'s two pull-backs, in map units (`p_map.c:951`, `:997`). */
export const PUFF_WALL_BACKOFF = 4;
export const PUFF_THING_BACKOFF = 10;

export function lineAttack(world, from, angle, range, slope, damage) {
  const level = world.level;
  const sz = shootZ(from);
  const cosT = Math.cos(angle), sinT = Math.sin(angle);
  /** Where the mark goes: the ray's own point at a fraction pulled back by `back` map units. */
  const impact = (frac, back) => {
    const f = frac - back / range;
    const along = range * f;
    return { x: from.x + cosT * along, y: from.y + sinT * along, z: sz + slope * along };
  };
  let reach = range;
  for (const it of pathIntercepts(world, from, angle, range, from)) {
    const dist = range * it.frac;
    if (!it.thing) {
      const L = level.lines[it.line];
      shootSpecialLine(world, it.line, from);
      let wall = (L.flags & ML_TWOSIDED) === 0;
      const [openTop, openBottom] = wall ? [0, 0] : openingOf(level, L);
      /* A line FLAGGED two-sided with no back side. `P_LineOpening` guards it explicitly
       * (`openrange = 0` and return) and `PTR_ShootTraverse` cannot reach it, because a
       * well-formed WAD never sets the flag without the side -- Freedoom's episode one has 0 of
       * them. It is guarded here rather than left to dereference `sides[-1]`, which is a crash and
       * not a wrong picture: the engine reads a third party's bytes, so a malformed map must be a
       * refusal and never an exception. Found by `--control every-line-passes`, which reaches it
       * by making the one-sided test answer false. */
      if (!wall && openBottom >= openTop) wall = true;
      if (!wall) {
        const fs = level.sectors[level.sides[L.right].sector];
        const bs = level.sectors[level.sides[L.left].sector];
        if (fs.floor !== bs.floor && (openBottom - sz) / dist > slope) wall = true;
        if (!wall && fs.ceil !== bs.ceil && (openTop - sz) / dist < slope) wall = true;
      }
      if (!wall) continue;
      const spot = impact(it.frac, PUFF_WALL_BACKOFF);
      /* "don't shoot the sky!" (`p_map.c:955-964`). Two separate refusals: a shot that landed ABOVE
       * a sky ceiling leaves no mark, and so does one on a line whose far side is also sky -- the
       * "sky hack wall" that fakes an outdoor horizon. Either way the shot stops, which is why this
       * sits between the wall verdict and the puff and not inside it. */
      const front = level.sectors[level.sides[L.right].sector];
      const backIdx = L.left >= 0 ? level.sides[L.left].sector : -1;
      const back = backIdx >= 0 ? level.sectors[backIdx] : null;
      const intoSky = front.ceilPic === SKY_FLAT
        && (spot.z > front.ceil || (back && back.ceilPic === SKY_FLAT));
      if (!intoSky) {
        /* The punch's own case: `if (attackrange == MELEERANGE) P_SetMobjState(th, S_PUFF3)`, so a
         * fist shows the chain's last two frames and does not spark. The range IS the test in the
         * original -- there is no melee flag on the call. */
        const at = range === MELEE_RANGE ? 2 : 0;
        if (spawnSplat(world, "puff", spot.x, spot.y, spot.z, at)) world.stats.puffsOnWalls += 1;
      }
      return { hit: false, reach: dist, wall: it.line, sky: intoSky };
    }
    const th = it.thing;
    if (th.health <= 0 || th.phase === MOBJ.GONE) continue;
    if ((th.z + th.height - sz) / dist < slope) continue;  // shot over the thing
    if ((th.z - sz) / dist > slope) continue;              // shot under the thing
    const spot = impact(it.frac, PUFF_THING_BACKOFF);
    markHit(world, th, spot, damage);
    if (th === world.player) {
      const r = damagePlayer(world, th, damage);
      return { hit: true, at: dist, target: th, player: true, took: r.took, dead: r.dead };
    }
    const r = damageMobj(world, th, damage, from);
    return { hit: true, at: dist, target: th, killed: Boolean(r.killed) };
  }
  return { hit: false, reach };
}

/**
 * `P_RadiusAttack` and `PIT_RadiusAttack` (`p_map.c:1164-1216`): a splash.
 *
 * `splash: 128` sat on the rocket's row and nothing read it, so a rocket was a bullet that took a
 * while to arrive: a direct hit hurt and a shot into a crowd's feet did nothing (414).
 *
 * Three details are the mechanism and all three change the answer:
 *
 * 1. **The distance is CHEBYSHEV and not Euclidean.** `dist = dx>dy ? dx : dy` over the absolute
 *    deltas, so the blast is a SQUARE. A thing 128 units diagonally from a rocket is 128 away by
 *    this measure and 181 by Euclid -- the difference between taking 0 and taking 53.
 * 2. **The thing's own radius comes off the distance**, so a wide thing is hit harder than a narrow
 *    one at the same centre distance.
 * 3. **The radius IS the damage.** `if (dist >= bombdamage) return true;` -- there is no separate
 *    range figure, which is why a 128-damage explosion reaches exactly 128 units and why the
 *    falloff is linear with no constant anywhere.
 *
 * The sight test is `P_CheckSight(thing, bombspot)` with the comment "must be in direct path", so a
 * blast does not go round a corner. The Cyberdemon and the Spider Mastermind take none of it.
 */
export function radiusAttack(world, spot, source, damage) {
  const out = { hit: 0, damage: 0, immune: 0, blind: 0 };
  const things = world.player ? [world.player, ...world.mobjs] : world.mobjs;
  for (const th of things) {
    if (th === spot) continue;
    if (th.health <= 0 || th.phase === MOBJ.GONE) continue;   // !MF_SHOOTABLE
    // "Boss spider and cyborg take no damage from concussion." 16 and 7 are their doomednums.
    if (th.type === 16 || th.type === 7) { out.immune += 1; continue; }
    const dx = Math.abs(th.x - spot.x), dy = Math.abs(th.y - spot.y);
    let dist = (dx > dy ? dx : dy) - th.radius;
    if (dist < 0) dist = 0;
    if (dist >= damage) continue;
    if (!sightBetween3D(world.level, th, spot)) { out.blind += 1; continue; }
    const amount = damage - dist;
    const r = th === world.player
      ? damagePlayer(world, th, amount)
      : damageMobj(world, th, amount, source);
    out.hit += 1;
    out.damage += r.took !== undefined ? r.took : amount;
  }
  world.stats.splashHits += out.hit;
  world.stats.splashDamage += out.damage;
  return out;
}

/**
 * Pull the trigger. Returns what happened, so a refusal can be told from a miss.
 *
 * Doom refuses a shot with no ammunition and does not play the animation; a gun that clicks and
 * still fires is the shape a player cannot see and a counter can. The three figures that matter
 * are counted apart: shots fired, things hit, and things killed.
 */
export function fireWeapon(world, player, inChain = false) {
  if (player.health <= 0) return { fired: false, why: "dead" };
  /* `A_WeaponReady` accepts a press only when the psprite is back in its READY state, and
   * `A_ReFire` re-enters the chain only from there, so the STATE CHAIN's own tic counts are the
   * rate of fire -- the pistol's 4+6+4 and the shotgun's 3+7+5+3+3+7+... are the cooldown.
   *
   * **This is the one gate and it is deliberately not duplicated in the loop.** A second test
   * beside the caller would make this one unreachable, and a gate nothing can reach is a gate that
   * reports the same green whether or not it works (401). */
  if (player.fireTics > 0 && !inChain) return { fired: false, why: "refire" };
  const w = WEAPONS[player.weapon];
  if (!w) return { fired: false, why: "no such weapon" };
  if (!player.weapons[player.weapon]) return { fired: false, why: "not held" };
  const cost = w.perShot || (w.ammo ? 1 : 0);
  if (w.ammo && player.ammo[w.ammo] < cost) {
    // `P_FireWeapon` calls `P_CheckAmmo` before it does anything else, so running dry PUTS THE
    // WEAPON AWAY rather than answering a message for ever.
    const to = checkAmmo(player);
    return { fired: false, why: "out of ammo", switchedTo: to };
  }
  if (w.ammo) player.ammo[w.ammo] -= cost;

  /* `P_FireWeapon` ends with `P_NoiseAlert (player->mo, player->mo)` (445), so the alert is per
   * SHOT and per weapon -- including the fist, which is in `P_FireWeapon` like everything else.
   * It is here, after the ammunition is spent and before the shot resolves, because a refused
   * shot makes no noise: a player out of ammunition does not give their position away. */
  noiseAlert(world, player, player);

  /* The player's own projectiles. `P_FireMissile`, `P_FirePlasma` and `A_FireBFG` all spawn a
   * travelling mobj; tracing them made the rocket launcher a very loud pistol. Aimed at a point
   * ahead rather than at a target, because the player has no auto-aim here. */
  const kind = WEAPON_MISSILE[player.weapon];
  if (kind) {
    const ahead = {
      x: player.x + Math.cos(player.angle) * ATTACK_RANGE,
      y: player.y + Math.sin(player.angle) * ATTACK_RANGE,
      z: player.z,
    };
    spawnMissile(world, player, ahead, kind);
    world.stats.shots += 1;
    if (!inChain) player.fireTics = fireTicsOf(player.weapon);
    player.flashTics = WEAPON_SPRITES[player.weapon]
      ? WEAPON_SPRITES[player.weapon].flashTics : 0;
    return { fired: true, weapon: w.name, pellets: 1, hits: 0, killed: 0, missile: kind };
  }

  const range = w.melee ? FIST_RANGE : ATTACK_RANGE;
  let hits = 0, killed = 0;
  const pellets = w.melee ? 1 : w.shots;
  /* `P_BulletSlope` is called ONCE per trigger pull, before the pellet loop: `A_FireShotgun` runs
   * it and then loops seven `P_GunShot`s at the one slope. Running it per pellet would re-aim each
   * one and turn a spread into seven homing bullets (412). */
  const aim = bulletSlope(world, player);
  for (let i = 0; i < pellets; i += 1) {
    // The spread is symmetric about the aim, so a single-pellet weapon with a spread still points
    // where the player is looking on average rather than consistently to one side.
    /* `P_GunShot` again, from the player's side: `(P_Random()-P_Random())<<18` for a shotgun
     * pellet and no spread at all for the first shot of an unrefired pistol. `w.spread` is the
     * shift this port keeps per weapon rather than a feel figure. */
    /* `P_GunShot`: `if (!accurate) angle += (P_Random()-P_Random())<<18;`, where `accurate` is
     * `!player->refire`. So the FIRST shot of a burst is dead-centre and the rest spray, which is
     * why a tapped chaingun is a sniper rifle and a held one is not. `A_ReFire` increments the
     * counter and releasing the trigger resets it.
     *
     * The pistol and the chaingun are the two weapons that pass `!player->refire`; the shotgun's
     * pellets spread on every shot, so its row must not be gated on the counter. */
    const accurate = w.firstShotAccurate && !player.refire;
    const off = w.spread && !accurate ? pRandomSpread(world.rnd) * w.spread : 0;
    const r = lineAttack(world, player, player.angle + off, range, aim.slope,
      rollDamage(world.rnd, w.damage));
    if (r.hit) hits += 1;
    if (r.killed) killed += 1;
  }
  world.stats.shots += 1;
  world.stats.shotHits += hits;
  // The gun's animation and its flash. Set here rather than in the key handler so that every
  // route to a shot shows one -- a shot with no flash is the "nothing happened" a player reports.
  // Re-arming on an in-chain shot would restart the cycle the shot came from, so the chaingun
  // would never leave its first state.
  if (!inChain) player.fireTics = fireTicsOf(player.weapon);
  player.flashTics = WEAPON_SPRITES[player.weapon]
    ? WEAPON_SPRITES[player.weapon].flashTics : 0;
  return { fired: true, weapon: w.name, pellets, hits, killed };
}



/* ---- §12 the gun in your hands ---------------------------------------------------------------
 *
 * `R_DrawPSprite`. A player sprite is NOT a thing in the world: it is drawn in screen space, at a
 * fixed scale, centred on the view, after everything else and clipped by nothing. That is why the
 * gun never goes behind a wall and never gets smaller -- there is no `z` for it to have.
 *
 * Doom's weapon has its own small state machine in `p_pspr.c`, separate from the mobj one: a ready
 * frame, a short firing run, and a flash sprite drawn over the top at full brightness. The flash
 * is a SEPARATE lump (`PISF`) rather than a frame of the gun, which is why it can be bright while
 * the gun beneath it is lit by the room.
 */

/**
 * Each weapon's psprite states, from `info.c`, as `[frame, tics]` pairs.
 *
 * Doom's firing animation is a chain of states with their OWN durations -- the pistol holds A for
 * 4 tics, B for 6 while it fires, C for 4 and B again for 5 -- and the flash is a second chain on
 * its own clock. This file carried `frames: "ABCDCB"` with one `FIRE_TICS` of 6 across the lot,
 * which is a sequence invented to look like the original's. `docs/PRACTICES.md` P21.
 *
 * `flashTics` is the flash chain's total, which is what makes a shotgun's flash outlast a
 * pistol's rather than every weapon flashing for the same 3 tics.
 */
export const WEAPON_SPRITES = Object.freeze({
  /* S_PUNCH1..5. The frames are `info.c`'s own column: the chain runs 1,2,3,2,1 and frame 0 is
   * `S_PUNCHUP`/`S_PUNCHDOWN`, so a leading `A` is a state the firing chain never visits. */
  1: Object.freeze({
    gun: "PUNG", flash: null, flashTics: 0,
    states: Object.freeze([["B", 4], ["C", 4, 1], ["D", 5], ["C", 4], ["B", 5]]),
  }),
  // S_PISTOL1..4, and S_PISTOLFLASH at 7 tics. `A_FirePistol` is on S_PISTOL2.
  2: Object.freeze({
    gun: "PISG", flash: "PISF", flashTics: 7,
    states: Object.freeze([["A", 4], ["B", 6, 1], ["C", 4], ["B", 5]]),
  }),
  // S_SGUN1..9: the long pump, which is why a shotgun feels slow. `A_FireShotgun` is on S_SGUN2.
  3: Object.freeze({
    gun: "SHTG", flash: "SHTF", flashTics: 7,
    states: Object.freeze([["A", 3], ["A", 7, 1], ["B", 5], ["C", 5], ["D", 4], ["C", 5],
      ["B", 5], ["A", 3], ["A", 7]]),
  }),
  /* S_CHAIN1..3. **`A_FireCGun` is on BOTH S_CHAIN1 and S_CHAIN2**, so the chaingun puts out two
   * shots per 8-tic cycle and not one. A chain that fires once per cycle is exactly half the
   * original's rate, which is the difference between the chaingun and a fast pistol (401). */
  4: Object.freeze({
    gun: "CHGG", flash: "CHGF", flashTics: 5,
    states: Object.freeze([["A", 4, 1], ["B", 4, 1]]),
  }),
  // S_MISSILE1..3: `A_FireMissile` is on S_MISSILE2, after `A_GunFlash`'s 8 tics.
  5: Object.freeze({
    gun: "MISG", flash: "MISF", flashTics: 8,
    states: Object.freeze([["B", 8], ["B", 12, 1], ["B", 0]]),
  }),
  // S_PLASMA1..2: `A_FirePlasma` is on the FIRST state, and the 20-tic second is the cooldown.
  6: Object.freeze({
    gun: "PLSG", flash: "PLSF", flashTics: 4,
    states: Object.freeze([["A", 3, 1], ["B", 20]]),
  }),
  // S_BFG1..4: `A_FireBFG` is on S_BFG3, after the sound and the flash.
  7: Object.freeze({
    gun: "BFGG", flash: "BFGF", flashTics: 11,
    states: Object.freeze([["A", 20], ["B", 10], ["B", 10, 1], ["B", 20]]),
  }),
});

/** A weapon's whole firing run, in tics: the sum of its own states and not one figure for all. */
export function fireTicsOf(slot) {
  const w = WEAPON_SPRITES[slot];
  if (!w) return 0;
  return w.states.reduce((n, [, tics]) => n + tics, 0);
}

/** Where the gun hangs. Doom's `WEAPONTOP` is 32 units and the view is 200 rows with the status
 *  bar taking the bottom 32, so the gun's foot lands on the bar. This port draws a full-height
 *  view, so the foot goes to the bottom of the frame and the offset is derived from that rather
 *  than from `WEAPONTOP`, which would float it 32 rows up with nothing underneath. */
export const PSPRITE_FOOT = 32;

/**
 * How many rows of the weapon show above the status bar.
 *
 * Vanilla's pistol occupies roughly the bottom quarter of the 168-row view and the rest of the
 * sprite runs under the bar, so this is that quarter rather than the sprite's own height. Taken as
 * a framing figure because the alternative -- reproducing `R_DrawPSprite`'s `psp->sy` against
 * `centeryfrac` -- assumes vanilla's 168-row view, and this port draws 200 with the bar painted
 * over the bottom 32.
 */
export const PSPRITE_VISIBLE = 46;

/**
 * The `sy` both psprite layers are placed from, in screen rows.
 *
 * Derived from the gun's own art rather than chosen: the ready pistol's foot should sit on the top
 * of the status bar, so the origin is the bar's top plus the gun patch's own `topOffset`. Every
 * layer then measures from the same line, which is what keeps a flash on its barrel.
 *
 * It is a function and not a constant because it reads the gun's patch, which needs the renderer --
 * and a constant computed at module load would be the vanilla figure this port cannot use.
 */
export function pspriteOrigin(r, player) {
  const w = WEAPON_SPRITES[player.weapon];
  const def = w && r.spriteDefs.get(w.gun);
  const fr = def && def.frames["A".charCodeAt(0) - 65];
  const lump = fr && fr.lump[0];
  const patch = lump !== undefined && lump >= 0 ? r.patchOf(lump) : null;
  if (!patch) return ST_Y - PSPRITE_VISIBLE;
  /* The gun is anchored by how much of it SHOWS, not by where its foot lands.
   *
   * Anchoring the foot to the bar drew all 92 rows of Freedoom's `PISGA0` above it, which is more
   * than half the view: a reader reported the hand blocking most of the screen. Vanilla does not
   * show the whole sprite either -- the psprite runs down past the status bar and the bar covers
   * the rest -- so the figure that matters is the VISIBLE height above the bar, and the remainder
   * is drawn and then hidden, which happens for free because the bar is blitted afterwards. */
  return (ST_Y - PSPRITE_VISIBLE) + patch.topOffset;
}

/**
 * The chain's FIRST firing state. `fireWeapon` resolves that one itself -- it is the shot the press
 * asked for -- so only a LATER firing state is a second shot.
 *
 * Without this the pistol fired twice per cycle: `fireWeapon` resolved the press and the chain then
 * reached `S_PISTOL2` and resolved it again, for 7 shots in 60 tics where the original allows 3.
 * The chaingun needs the opposite, its first firing state being `S_CHAIN1` at index 0, so the test
 * cannot be "index 0" either way and has to be the chain's own first.
 */
export function firstFiringState(slot) {
  const w = WEAPON_SPRITES[slot];
  if (!w) return -1;
  return w.states.findIndex(([, , fires]) => fires === 1);
}

/** Which state of its chain the gun is in, and the frame that state draws. `info.c`'s own row. */
export function gunStateAt(slot, fireTics) {
  const w = WEAPON_SPRITES[slot];
  if (!w) return { index: -1, frame: "A", fires: false };
  let left = fireTicsOf(slot) - fireTics;
  for (let i = 0; i < w.states.length; i += 1) {
    const [frame, tics, fires] = w.states[i];
    if (left < tics || tics === 0) return { index: i, frame, fires: fires === 1 };
    left -= tics;
  }
  return { index: -1, frame: "A", fires: false };
}

/**
 * Advance the gun's own state machine by one tic, and fire where the chain says it fires.
 *
 * A state's action column is the whole mechanism: `A_FireCGun` sits on both `S_CHAIN1` and
 * `S_CHAIN2`, so entering the second is a second shot. Without it a cycle produces one shot
 * however many firing states it has, and the chaingun runs at half its rate (401).
 *
 * The FIRST firing state of a cycle is `fireWeapon`'s own shot -- it is what started the chain --
 * so only a later one fires again, and it does so `inChain`, which spends ammunition and resolves
 * the shot without re-arming the cycle.
 */
export function runPsprite(world, player) {
  if (player.flashTics > 0) player.flashTics -= 1;
  if (player.fireTics <= 0) return;
  const was = gunStateAt(player.weapon, player.fireTics);
  player.fireTics -= 1;
  const w = WEAPON_SPRITES[player.weapon];
  if (!w) return;
  /* Walk the chain by its own durations rather than by a share of a fixed total: a state with 7
   * tics holds for 7, which is what makes the shotgun's pump read as a pump. */
  const now = gunStateAt(player.weapon, player.fireTics);
  player.gunFrame = now.index >= 0 ? now.frame : "A";
  if (now.fires && now.index > was.index && now.index > firstFiringState(player.weapon)
    && world) {
    fireWeapon(world, player, true);
  }
  if (player.fireTics === 0) player.gunFrame = "A";
}

/**
 * Draw the gun, and its flash, straight into the finished frame.
 *
 * Unclipped and unsorted on purpose: this runs after the vissprites, so it covers whatever is
 * behind it, which is exactly what a gun held in front of the eye does. Reusing the vissprite path
 * would mean giving it a `z` and a clip range, and then a wall could occlude the player's own
 * hands.
 */
export function drawPlayerSprite(r, player, stats) {
  const w = WEAPON_SPRITES[player.weapon];
  if (!w || !player.weapons[player.weapon]) return 0;
  // `P_DropWeapon` puts the weapon down on death and `A_Lower` ends at `S_NULL`, so a corpse holds
  // nothing. Drawing it left the gun hanging in the air while the eye sank to the floor.
  if (player.health <= 0) return 0;
  let drawn = 0;
  const PSPRITE_ORIGIN = pspriteOrigin(r, player);
  const layers = [[w.gun, player.gunFrame || "A", false]];
  if (w.flash && player.flashTics > 0) layers.push([w.flash, "A", true]);

  for (const [name, letter, bright] of layers) {
    const def = r.spriteDefs.get(name);
    if (!def) continue;
    const fr = def.frames[letter.charCodeAt(0) - 65];
    if (!fr) continue;
    const lump = fr.lump[0];
    if (lump < 0) continue;
    const patch = r.patchOf(lump);
    if (!patch) continue;

    /* A psprite's offsets are NOT a world sprite's, and using the world convention puts the gun
     * off the side of the frame.
     *
     * `R_DrawPSprite` computes `x1 = centerx + (psp->sx - 160 - leftoffset)`, and a ready weapon
     * has `sx` of 0, so with `centerx` at 160 the whole thing collapses to `-leftoffset`.
     * Freedoom's `PISGA0` carries `leftoffset = -125`, which under the world sprite's
     * `HALF_W - leftOffset` lands at column 285 on a 320-wide frame: the gun was being drawn
     * entirely off the right edge, and `gunPixels` read 0 while every lookup succeeded. The same
     * mistake on the other axis put its top at row 297.
     *
     * The vertical is derived from the FRAME and not from `WEAPONTOP`. Vanilla hangs the weapon 32
     * units down into a 168-row view so its foot lands on the status bar; this port draws a
     * full-height view with no bar under it, so the foot goes to the bottom of the frame
     * instead. */
    /* Both layers are placed from ONE origin, by their own offsets.
     *
     * Bottom-aligning each patch independently -- `H - foot - patch.h` -- puts the flash wherever
     * its own art happens to be tall, so the muzzle flash floats off the barrel: `PISFA0` and
     * `PISGA0` are different heights and the two were anchored to the same floor rather than to the
     * same gun. Doom places both from `psp->sy` less the patch's own `topOffset`, which is what
     * makes a flash drawn from a different lump land on the barrel it belongs to.
     *
     * `PSPRITE_ORIGIN` is that `sy`, derived from the frame so the gun's foot still rests on the
     * bar rather than taken from `WEAPONTOP`, which assumes vanilla's 168-row view. */
    /* `psp->sx` and `psp->sy`, written once a tic by `weaponSway` and only read here -- the
     * renderer decides nothing about the gait, as `R_DrawPSprite` decides nothing (434). */
    const x0 = Math.round(player.psx - patch.leftOffset);
    const y0 = Math.round(PSPRITE_ORIGIN + player.psy - patch.topOffset);
    // Full brightness for a flash; the room's own light for the gun, read at the player's sector.
    const sec = player.sector >= 0 ? r.level.sectors[player.sector] : null;
    const row = bright ? 0 : wallLightRow(sec ? sec.light : 255, 64);
    const cmBase = row * PAL_COLORS;

    for (let u = 0; u < patch.w; u += 1) {
      const x = x0 + u;
      if (x < 0 || x >= W) continue;
      const colBase = u * patch.h;
      for (let v = 0; v < patch.h; v += 1) {
        const y = y0 + v;
        if (y < 0 || y >= H) continue;
        if (!patch.opaque[colBase + v]) continue;
        r.frame[y * W + x] = r.cmap.table[cmBase + patch.pixels[colBase + v]];
        r.coverage[y * W + x] = 1;
        drawn += 1;
      }
    }
  }
  if (stats) stats.gunPixels = (stats.gunPixels || 0) + drawn;
  return drawn;
}



/* ---- §13 the status bar ----------------------------------------------------------------------
 *
 * `st_stuff.c`. Doom's bar is a 320x32 patch with numbers stamped on it, and every coordinate
 * below is that file's own: the big ammo count right-aligned at x=44, health at 90, armour at 221,
 * the ARMS panel at 104, the face at 143, the keys down the right at 239, and the small
 * per-ammo-type counts at 288 against their maxima at 314.
 *
 * It is drawn OVER the bottom 32 rows of a 200-row view rather than the view being shrunk to 168.
 * Vanilla shrinks it, and the difference is 32 rows of world the player does not see; shrinking
 * here would move `H` and with it every clause that measures the picture, so the cost is taken
 * deliberately and stated. The gun's foot moves up to sit on the bar, which is vanilla's own
 * placement.
 *
 * **The HORIZON was never part of that cost**, and for a milestone it was treated as though it
 * were: `centery` is `viewheight / 2` and the viewheight a reader has is `VIEW_H`, so the eye line
 * belongs on row 84 and sat on row 100 (466). The 32 rows under the bar are still drawn and still
 * covered -- which is what keeps every pixel of the frame written for a probe that renders with no
 * player -- and they are now the 32 rows BELOW the visible view rather than its bottom fifth.
 *
 * The face is Doom's one piece of pure characterisation and the one thing here that is a lookup
 * rather than a number: `STFST<pain><n>` by health band, with `STFDEAD0` at zero.
 */

/** Where the bar sits, and the row the numbers sit on. `st_stuff.c`'s `ST_Y` is 168, and that is
 *  §4's `VIEW_H` -- the rows the world is shown in -- so it is derived from it rather than written
 *  twice. The renderer's horizon is `VIEW_H / 2`, and a bar that did not start exactly where the
 *  view ends would put the eye line off the middle of what the reader sees (466). */
export const ST_Y = VIEW_H;
export const ST_HEIGHT = 32;

if (ST_Y + ST_HEIGHT !== H) {
  throw new Error(`the view is ${ST_Y} rows and the bar ${ST_HEIGHT}, which is not the `
    + `${H}-row frame`);
}

/* The weapon must not show more than the view has room for, asserted here rather than in §12 for
 * constraint 301's reason: that section is above this one, so reading `ST_Y` there would read it
 * in its temporal dead zone and throw at module load. */
if (PSPRITE_VISIBLE >= ST_Y) {
  throw new Error(`the weapon shows ${PSPRITE_VISIBLE} rows and the bar starts at ${ST_Y}, so it `
    + "would cover the whole view");
}
if (PSPRITE_FOOT !== ST_HEIGHT) {
  throw new Error(`the gun's foot is at ${PSPRITE_FOOT} and the bar is ${ST_HEIGHT} tall`);
}

/** `st_stuff.c`'s own x positions. Right-aligned figures give the x of their RIGHT edge. */
export const ST_LAYOUT = Object.freeze({
  ammoX: 44, ammoY: 171,
  healthX: 90, healthY: 171,
  armsX: 104, armsY: 168,
  faceX: 143, faceY: 168,
  armorX: 221, armorY: 171,
  keysX: 239, keyY: [171, 181, 191],
  smallX: 288, maxX: 314, smallY: [173, 179, 185, 191],
});

/** The ARMS panel's six slots, 2 to 7, in the 3x2 grid `st_stuff.c` lays out. */
export const ARMS_SLOTS = Object.freeze([
  Object.freeze([2, 111, 172]), Object.freeze([3, 123, 172]), Object.freeze([4, 135, 172]),
  Object.freeze([5, 111, 182]), Object.freeze([6, 123, 182]), Object.freeze([7, 135, 182]),
]);

/** The small counters' ammo kinds, in the bar's own top-to-bottom order. */
export const ST_AMMO_ORDER = Object.freeze(["bull", "shel", "rckt", "cell"]);

/** Blit one patch at a screen position, opaque pixels only, with no clipping but the frame. */
export function blitPatch(r, patch, x0, y0) {
  if (!patch) return 0;
  /* `V_DrawPatch` SUBTRACTS the patch's own offsets, and this ignored them.
   *
   * `STBAR` carries zero offsets so the bar landed correctly and the omission was invisible there.
   * The face does not: `STFST01` has its own `leftoffset`/`topoffset`, so drawing it at the raw
   * `ST_FACESX` put it off-centre inside the bar's recessed box -- which is what a reader saw.
   * Every digit is the same, by a smaller amount.
   *
   * `st_stuff.c` passes `ST_FACESX` to `V_DrawPatch` and `V_DrawPatch` does `x -= leftoffset`, so
   * the coordinate in the layout table is the patch's ORIGIN and not its top-left corner. */
  const x = x0 - patch.leftOffset;
  const y = y0 - patch.topOffset;
  let drawn = 0;
  for (let u = 0; u < patch.w; u += 1) {
    const px = x + u;
    if (px < 0 || px >= W) continue;
    const colBase = u * patch.h;
    for (let v = 0; v < patch.h; v += 1) {
      const py = y + v;
      if (py < 0 || py >= H) continue;
      if (!patch.opaque[colBase + v]) continue;
      // The bar is drawn at full brightness: it is not in the world and takes no sector's light.
      r.frame[py * W + px] = patch.pixels[colBase + v];
      r.coverage[py * W + px] = 1;
      drawn += 1;
    }
  }
  return drawn;
}

/** A patch by lump name, or null. Cached on the renderer: the bar asks for the same dozen every
 *  frame and `patchOf` decodes on each call. */
export function uiPatch(r, name) {
  if (!r.uiCache) r.uiCache = new Map();
  if (r.uiCache.has(name)) return r.uiCache.get(name);
  const at = r.wad.byName.get(name);
  const patch = at === undefined ? null : r.patchOf(at);
  r.uiCache.set(name, patch);
  return patch;
}

/**
 * A number, right-aligned, in one of the bar's fonts.
 *
 * Right-aligned because that is what the bar does and what makes 7 and 100 both look placed rather
 * than one of them being indented. Doom draws the digits right to left from the given x, which is
 * the only way to right-align without measuring the string first.
 */
export function drawNumber(r, value, x, y, prefix) {
  const text = String(Math.max(0, value | 0));
  let at = x;
  let drawn = 0;
  for (let i = text.length - 1; i >= 0; i -= 1) {
    const glyph = uiPatch(r, `${prefix}${text[i]}`);
    if (!glyph) break;
    at -= glyph.w;
    drawn += blitPatch(r, glyph, at, y);
  }
  return drawn;
}

/** Which face to show. `ST_updateFaceWidget` is a hundred lines of mood; this is the health band
 *  and the dead frame, which is the part a player reads. */
export function faceLump(player) {
  if (player.health <= 0) return "STFDEAD0";
  const band = Math.min(4, Math.max(0, Math.floor((100 - player.health) / 20)));
  return `STFST${band}1`;
}

/**
 * Draw the whole bar. Returns the pixels it wrote, so a clause can tell a drawn bar from a
 * missing one -- an absent `STBAR` lump draws nothing and leaves the world showing through, which
 * looks like a deliberate full-screen mode rather than a failure.
 */
export function drawStatusBar(r, player, stats) {
  const bar = uiPatch(r, "STBAR");
  if (!bar) return 0;
  let drawn = blitPatch(r, bar, 0, ST_Y);
  const L = ST_LAYOUT;

  const kind = WEAPON_AMMO[player.weapon];
  if (kind) drawn += drawNumber(r, player.ammo[kind], L.ammoX, L.ammoY, "STTNUM");

  drawn += drawNumber(r, player.health, L.healthX, L.healthY, "STTNUM");
  drawn += blitPatch(r, uiPatch(r, "STTPRCNT"), L.healthX, L.healthY);
  drawn += drawNumber(r, player.armor, L.armorX, L.armorY, "STTNUM");
  drawn += blitPatch(r, uiPatch(r, "STTPRCNT"), L.armorX, L.armorY);

  /* The ARMS panel, and the two fonts are the whole of what it says: yellow for a weapon held,
   * grey for one not. Drawing only the held ones would leave gaps that read as missing art. */
  drawn += blitPatch(r, uiPatch(r, "STARMS"), L.armsX, L.armsY);
  for (const [slot, x, y] of ARMS_SLOTS) {
    const font = player.weapons[slot] ? "STYSNUM" : "STGNUM";
    drawn += drawNumber(r, slot, x + 4, y, font);
  }

  drawn += blitPatch(r, uiPatch(r, faceLump(player)), L.faceX, L.faceY);

  const held = [player.keys.blue, player.keys.yellow, player.keys.red];
  for (let i = 0; i < 3; i += 1) {
    if (!held[i]) continue;
    drawn += blitPatch(r, uiPatch(r, `STKEYS${i}`), L.keysX, L.keyY[i]);
  }

  for (let i = 0; i < ST_AMMO_ORDER.length; i += 1) {
    const k = ST_AMMO_ORDER[i];
    drawn += drawNumber(r, player.ammo[k], L.smallX, L.smallY[i], "STYSNUM");
    drawn += drawNumber(r, ammoCeiling(player, k), L.maxX, L.smallY[i], "STYSNUM");
  }

  if (stats) stats.barPixels = (stats.barPixels || 0) + drawn;
  return drawn;
}



/* ---- §14 holding a key ------------------------------------------------------------------------
 *
 * The movement a player actually feels, and the reason the previous two attempts were both wrong.
 *
 * Doom applies `P_Thrust` on every tic a direction is held. This ABI delivers no key release
 * (constraint 389), so the first attempt applied one displacement per key event: the eye jumped 24
 * units whenever a repeat arrived and sat still between them, which a player reports as choppy.
 * The second gave the player momentum, which is Doom's own model -- and still felt wrong, because
 * the THRUST was still once per event. A reader's keyboard sends one press, waits out the
 * platform's repeat DELAY, and only then repeats; so the velocity got one small kick, decayed for
 * half a second, and then ramped. "A stochastic jump at the start and then it slowly speeds up" is
 * exactly that curve.
 *
 * So a direction is HELD, and held means thrust every tic. Constraint 389 rejected inferring a
 * release from a timeout, on the grounds that the threshold is the reader's own repeat interval and
 * no API publishes it. That objection is answered by MEASURING it rather than choosing it: the gap
 * between two repeats of the same key is observable, and after the second repeat the interval is
 * known to this program. Until then the hold runs on `HOLD_UNMEASURED_TICS`, which only has to
 * outlast one platform's repeat delay.
 *
 * What this costs, stated: a key released during the grace window keeps moving the player for up to
 * that long. It is bounded, it is the same bound Doom's own `+mlook` style ports accept, and it is
 * strictly better than the alternative a player described as broken.
 */

/**
 * How long a direction stays held before a REPEAT has been seen, in tics.
 *
 * This was 25 and that was backwards. A single press is ambiguous -- it could be a tap or the
 * first event of a hold -- and 25 tics of grace resolves the ambiguity as "held", so one tap
 * thrust 25 times and the player flew across the room with no friction in evidence. A reader
 * reported exactly that.
 *
 * A repeat is what PROVES the key is down, so the long window belongs after one and not before. An
 * unrepeated press is treated as a tap: two tics, which is enough that a press landing between two
 * frames still gets a thrust, and not enough to glide.
 */
export const HOLD_UNMEASURED_TICS = 2;

/** The multiple of a MEASURED repeat interval a hold outlasts. Two, so one dropped repeat does not
 *  stutter the walk, and no more, so a release is noticed within about two repeats. */
export const HOLD_SLACK = 2;

/**
 * Every action a key can hold.
 *
 * Turning IS one, and excluding it was invented reasoning -- the note here used to say a held turn
 * "would spin the view", which is what holding a turn key is supposed to do. Doom puts `angleturn`
 * in the ticcmd and applies it every tic the key is down, identically to `forwardmove`. Leaving it
 * out meant a turn still fired once per key EVENT, so turning alone kept the jumpiness that
 * movement had lost -- which is what a reader reported.
 */
export const HELD_ACTIONS = Object.freeze([
  "forward", "back", "strafeLeft", "strafeRight", "turnLeft", "turnRight",
]);

/**
 * The buttons, which are held the same way a direction is and do something else entirely with it.
 *
 * `BT_ATTACK` is a BIT IN `cmd->buttons`, sampled once a tic by `P_PlayerThink`. It is not an
 * event, and the difference is the whole of constraint 401: a port that fires on the key event
 * inherits the keyboard's auto-repeat, and a keyboard repeats only its NEWEST key -- so pressing a
 * direction stops the chaingun dead, which is what a reader reported. `P_MovePlayer` and
 * `P_MovePsprites` are separate calls on one tic, so in the original walking cannot interrupt
 * firing at all.
 *
 * Separate from `HELD_ACTIONS` because `thrustHeld` walks that list and hands each row to
 * `applyAction`, which would try to move the player with the fire key. One list for "is down" and
 * one for "is a direction" is the distinction; merging them needs a parameter telling the two
 * cases apart.
 */
export const BUTTON_ACTIONS = Object.freeze(["fire"]);

/** Fresh hold state. One entry per holdable action, each with when it was last seen and the
 *  interval observed between repeats. */
export function makeHolds() {
  const out = { tics: 0, interval: 0, seen: 0 };
  for (const a of [...HELD_ACTIONS, ...BUTTON_ACTIONS, ...MODIFIER_ACTIONS]) {
    out[a] = { at: -1, run: false, down: false };
  }
  return out;
}

/**
 * Record a press. Returns whether this looks like a repeat of a key already down.
 *
 * The interval is taken as the SMALLEST gap seen rather than the latest, because a dropped frame
 * lengthens a gap and a lengthened estimate makes the hold outlast a real release. The smallest gap
 * is the platform's rate; anything longer is this program's own slip.
 */
/**
 * End a hold, because the key came up.
 *
 * `WMOD_RELEASE` is constraint 389's deferral lifted, and with a real release there is nothing to
 * infer: a direction is held exactly as long as its key is down, and two can be held at once. The
 * repeat machinery is kept as the FALLBACK, because the kernel refuses releases to a window that
 * did not ask for them and a program reading this as an example must still work without them.
 */
export function releaseHold(holds, action) {
  const h = holds[action];
  if (!h) return false;
  const was = h.at >= 0;
  h.at = -1;
  h.run = false;
  h.down = false;
  return was;
}

export function noteHold(holds, action, run, tic) {
  const h = holds[action];
  if (!h) return false;
  const repeat = h.at >= 0 && tic > h.at;
  if (repeat) {
    const gap = tic - h.at;
    if (gap > 0 && (holds.interval === 0 || gap < holds.interval)) {
      holds.interval = gap;
      holds.seen += 1;
    }
  }
  h.at = tic;
  h.run = run;
  /* `down` is set by a press and cleared by a release, and while it is set the hold does not
   * expire at all. That is what makes movement smooth and lets two directions coexist; the timed
   * window below is only ever reached by a window with no releases. */
  h.down = true;
  return repeat;
}

/** How long a hold survives without a repeat, in tics: measured where it can be, and the
 *  unmeasured floor until then. */
export function holdWindow(holds) {
  return holds.interval > 0
    ? Math.max(2, holds.interval * HOLD_SLACK) : HOLD_UNMEASURED_TICS;
}

/** A hold's window also has a CEILING, so a measured interval from a pathologically slow repeat
 *  rate cannot turn a tap into a glide. Doom's own `P_PlayerThink` has no such bound because it
 *  has a real key release; this is the price of inferring one. */
export const HOLD_MAX_TICS = 8;

/** Which directions are still held at this tic, with whether each is running. */
export function heldNow(holds, tic, actions = HELD_ACTIONS) {
  const window = Math.min(HOLD_MAX_TICS, holdWindow(holds));
  const out = [];
  for (const a of actions) {
    const h = holds[a];
    /* A ROW THE CALLER DID NOT BUILD IS NOT HELD, rather than a throw. `actions` is the caller's
     * list and `holds` is the caller's object, so the two can disagree -- `modifierOn` asks about
     * `run`, which a `holds` assembled from `HELD_ACTIONS` alone has no row for. Reading `h.at` off
     * `undefined` made `thrustHeld` throw for every caller that rolled its own. */
    if (!h || h.at < 0) continue;
    /* A key known to be DOWN is held, full stop. The timed window is the fallback for a window
     * that gets no releases, and a program with them never reaches it -- which is why the jitter
     * goes away rather than being tuned away. */
    if (h.down || tic - h.at <= window) out.push([a, h.run]);
  }
  return out;
}

/**
 * Thrust for every direction still held. Once a tic, which is `P_PlayerThink`'s own placement.
 *
 * This is what makes a held key accelerate smoothly: the velocity gets a kick every tic rather than
 * every repeat, so it reaches its terminal speed in the handful of tics Doom takes rather than
 * ramping over the half-second a keyboard waits before repeating.
 */
export function thrustHeld(world, player, holds, tic, binds = DEFAULT_BINDS) {
  /* `P_PlayerThink`: "if (player->mo->reactiontime) player->mo->reactiontime--; else
   * P_MovePlayer (player);" (`p_user.c:245-251`). The gate is on `P_MovePlayer` ALONE -- use and
   * fire are sampled below it and are not refused -- so it belongs here, where this port samples
   * the directions, and nowhere else. Without it a player arrives from a teleporter already
   * walking, which is how the original's 18 tics of enforced stillness read as a choice (416). */
  if (player.reaction > 0) { player.reaction -= 1; return 0; }
  /* RUN IS SAMPLED NOW AND NOT AT THE PRESS. `G_BuildTiccmd` reads `gamekeydown[key_speed]` every
   * tic, so a reader who starts walking and THEN holds run speeds up mid-stride. `h.run` is what
   * the modifier said when the direction was pressed, which is the only reading a modifier can
   * give -- it rides somebody else's event -- so the two are ORed: the recorded flag carries a
   * modifier binding and the live one carries a key binding.
   *
   * WHAT THIS DOES NOT REACH is strafe, and the asymmetry is real: run scales a step where strafe
   * CHANGES WHICH ACTION IS HELD, and `heldNow` returns rows by name. A turn key already down when
   * strafe goes down keeps turning until it is released and pressed again. `P_MovePlayer` rebuilds
   * the whole command each tic and has no such seam; closing it here means re-labelling a live
   * hold, which is a change to the hold machinery and not to this expression. */
  const running = modifierOn(binds, "run", 0, holds, tic);
  let n = 0;
  for (const [action, run] of heldNow(holds, tic)) {
    applyAction(world, player, action, run || running);
    n += 1;
  }
  return n;
}


/**
 * Fire while the button is down, once a tic. `P_PlayerThink`'s `cmd->buttons & BT_ATTACK`.
 *
 * The rate is NOT decided here -- `fireWeapon` refuses a shot while the state chain is still
 * running, and this calls it on every tic the button is held. One gate, in one place, so a control
 * that breaks it can be seen to bite.
 *
 * A `refire` refusal is the normal case and not a dry fire: it is what the other 13 tics of a
 * pistol cycle answer. Counting it would report a player holding the trigger as having made 60
 * failed shots in a second, and saying it would put "refire" on the status line for ever.
 */
export function fireHeld(world, player, holds, tic) {
  const held = heldNow(holds, tic, BUTTON_ACTIONS);
  const down = held.some(([a]) => a === "fire") || Boolean(player.mouseFire);
  if (!down) {
    // `A_ReFire`: "player->refire = 0;" the moment the button is not held. Releasing the trigger is
    // what makes the NEXT first shot accurate again.
    player.refire = 0;
    return {};
  }
  const shot = fireWeapon(world, player);
  if (shot.fired) {
    player.refire += 1;
    return { fired: 1 };
  }
  if (shot.why === "refire") return {};
  return { dry: 1, said: shot.why };
}


/**
 * What ONE key event does, as a function both the loop and a clause can call.
 *
 * Extracted because the defect it is about was an ORDER, not a part. The guard that drops a
 * release sat above the block that reads one -- with a comment claiming the held directions were
 * "above" while they were below -- so every release was swallowed before `releaseHold` could run
 * and a key never came up. A reader reported one press walking for ever.
 *
 * Every piece was already asserted and every piece was right. `releaseHold` passed its own
 * clauses, `intentFor` flagged the release, the kernel delivered it. What nothing asserted was the
 * composition, because the composition lived inside `run()` where no clause could reach it. So it
 * lives here instead, and `--control release-dropped-before-it-is-read` is the shipped order.
 *
 * Returns what the caller must act on rather than acting on it: `quit` ends the loop and `said`
 * is the status message, both of which belong to the loop's own state.
 */
export function handleKey(world, player, holds, ev, account, binds = DEFAULT_BINDS) {
  const want = intentFor(ev, binds, holds, account.tics);
  if (!want) { account.unknownKeys += 1; return {}; }
  const action = want.action;

  /* A MODIFIER ROW BOUND TO A KEY is held and does nothing else -- `BUTTON_ACTIONS`' treatment,
   * and before the directions because it must not reach `applyAction` at all. A row still on a
   * modifier never gets here: `actionFor` skips a modifier token, there being no press to read. */
  if (MODIFIER_ACTIONS.includes(action)) {
    if (want.release) {
      if (releaseHold(holds, action)) account.releases += 1;
    } else if (noteHold(holds, action, false, account.tics)) {
      account.repeats += 1;
    }
    return {};
  }

  /* The held directions come FIRST, because they are the only thing a release means anything to,
   * and the guard that drops a release sits after them. */
  if (HELD_ACTIONS.includes(action) || BUTTON_ACTIONS.includes(action)) {
    if (want.release) {
      if (releaseHold(holds, action)) account.releases += 1;
    } else {
      if (noteHold(holds, action, want.run, account.tics)) account.repeats += 1;
      if (want.run) account.runSteps += 1;
      if (want.strafe) account.strafeSteps += 1;
    }
    return {};
  }

  /* A release is not a second press. Every verb below acts once, so acting on the key going up
   * would fire each of them twice -- quit, use, fire and a weapon switch. */
  if (want.release) return {};
  if (action === "quit") return { quit: true };
  if (WEAPON_ACTIONS.includes(action)) {
    /* `P_PlayerThink`: `if (player->weaponowned[newweapon] && newweapon != player->readyweapon)`.
     * An unowned slot sets NOTHING. Taking it anyway removed the gun from the screen entirely --
     * `drawPlayerSprite` refuses a weapon the player does not hold -- and left the status bar
     * reporting ammunition for a weapon that was never collected. A dead player cannot switch
     * either: `P_PlayerThink` returns into `P_DeathThink` before it reaches the weapon block. */
    if (player.health <= 0) return {};
    const slot = weaponSlotFor(ev, binds);
    if (slot && player.weapons[slot] && slot !== player.weapon) {
      player.weapon = slot;
      account.weaponSwitches += 1;
    }
    return {};
  }
  const did = applyAction(world, player, action, want.run);
  account.thrusts += did.thrust || 0;
  account.uses += did.used || 0;
  account.usesFired += did.fired || 0;
  account.crossed += did.crossed || 0;
  return {};
}


/* ---- §16 projectiles -------------------------------------------------------------------------
 *
 * `P_SpawnMissile`, `P_ExplodeMissile` and `PIT_CheckThing`'s missile branch.
 *
 * Doom's guns are not all hitscans and its monsters are not all snipers. The rocket launcher, the
 * plasma gun and the BFG spawn a real mobj that TRAVELS, and so do the imp, the cacodemon and the
 * baron -- which is why sidestepping a fireball is a skill the game teaches in its first level.
 *
 * This port traced all six as instant rays, which is the difference between a fireball you can
 * dodge and one that has already hit you. Nothing about the picture said so: a hitscan from an imp
 * looks like a fireball that arrived very fast.
 *
 * A missile is an ordinary mobj with `MF_MISSILE`: it has a speed, a damage multiplier, a sprite
 * chain for flight and a second for its explosion. It moves every tic, and on reaching a wall or a
 * thing it explodes rather than stopping.
 */

/**
 * `mobjinfo`'s missile rows, with `info.c`'s own figures.
 *
 * `speed` is map units per tic, `damage` the multiplier in `(P_Random()%8+1)*damage` which
 * `PIT_CheckThing` rolls on impact, and `radius`/`height` the collision box. `death` is the
 * explosion chain, which is why a fireball leaves a puff rather than vanishing.
 */
export const MISSILES = Object.freeze({
  // MT_TROOPSHOT: the imp's fireball.
  troop: Object.freeze({
    spr: "BAL1", fly: "AB", flyTics: 4, death: "CDE", deathTics: 6,
    speed: 10, damage: 3, radius: 6, height: 8,
  }),
  // MT_HEADSHOT: the cacodemon's.
  head: Object.freeze({
    spr: "BAL2", fly: "AB", flyTics: 4, death: "CDE", deathTics: 6,
    speed: 10, damage: 5, radius: 6, height: 8,
  }),
  // MT_BRUISERSHOT: the baron's, and the fastest of the three.
  bruiser: Object.freeze({
    spr: "BAL7", fly: "AB", flyTics: 4, death: "CDE", deathTics: 6,
    speed: 15, damage: 8, radius: 6, height: 8,
  }),
  // MT_ROCKET: the player's, and the only one with a splash.
  rocket: Object.freeze({
    spr: "MISL", fly: "A", flyTics: 1, death: "BCD", deathTics: 8,
    speed: 20, damage: 20, radius: 11, height: 8, splash: 128,
  }),
  // MT_PLASMA.
  plasma: Object.freeze({
    spr: "PLSS", fly: "AB", flyTics: 6, death: "ABCDE", deathSpr: "PLSE", deathTics: 4,
    speed: 25, damage: 5, radius: 13, height: 8,
  }),
  // MT_BFG.
  bfg: Object.freeze({
    spr: "BFS1", fly: "AB", flyTics: 4, death: "ABCDEF", deathSpr: "BFE1", deathTics: 8,
    speed: 25, damage: 100, radius: 13, height: 8,
  }),
});

/** Which missile each monster throws, by doomednum. A monster with no row has no missile and its
 *  `ATTACK_DAMAGE.missile` row is a hitscan, as the zombieman's is. */
export const MONSTER_MISSILE = Object.freeze({
  3001: "troop",
  3005: "head",
  3003: "bruiser",
  16: "rocket",
});

/** Which missile each weapon slot throws, or null for a hitscan. */
export const WEAPON_MISSILE = Object.freeze({
  5: "rocket", 6: "plasma", 7: "bfg",
});

/** How high a missile leaves its shooter. `P_SpawnMissile` adds 32 units to the source's z. */
export const MISSILE_Z_OFFSET = 32;

/**
 * `PIT_CheckThing`'s same-species test, verbatim as three clauses (`p_map.c:303-306`): the same
 * type, or the Hell Knight and the Baron, which are one species in both directions.
 *
 * The pair is transcribed although episode one contains no Hell Knight, because the row costs
 * nothing and leaving it out would make this a test of what this WAD happens to hold rather than
 * of what Doom does. 69 is `MT_KNIGHT`'s doomednum and 3003 `MT_BRUISER`'s.
 */
export const KNIGHT = 69;
export const BRUISER = 3003;
export function sameSpecies(a, b) {
  if (a === b) return true;
  if (a === KNIGHT && b === BRUISER) return true;
  if (a === BRUISER && b === KNIGHT) return true;
  return false;
}

/**
 * `P_SpawnMissile`: a mobj aimed from one thing at another.
 *
 * The vertical momentum is the height difference over the TRAVEL TIME rather than an angle, which
 * is `P_SpawnMissile`'s own arithmetic: `momz = (dest->z - source->z) / (dist / speed)`. Doom has
 * no vertical aim, so this is the whole of how a fireball reaches a target on a different floor.
 */
export function spawnMissile(world, source, target, kind) {
  const info = MISSILES[kind];
  if (!info) return null;
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const angle = Math.atan2(dy, dx);
  // `P_SpawnMissile`: `dist = P_AproxDistance (dest->x - source->x, ...)` (`p_mobj.c:917`).
  const dist = Math.max(1, aproxDistance(dx, dy));
  const z = source.z + MISSILE_Z_OFFSET;
  const missile = {
    kind, info, owner: source,
    x: source.x, y: source.y, z,
    angle,
    radius: info.radius,
    height: info.height,
    momx: Math.cos(angle) * info.speed,
    momy: Math.sin(angle) * info.speed,
    // Travel time in tics, which is what the height difference is spread over.
    momz: (target.z - z) / (dist / info.speed),
    frame: info.fly[0],
    step: 0,
    tics: info.flyTics,
    exploding: false,
    sector: sectorAt(world.level, source.x, source.y),
    monster: false,
    // `MF_MISSILE`. Read by `teleportThing`, whose first test is "don't teleport missiles" (416).
    missile: true,
    float: false,
    dropoff: false,
    floorZ: 0,
    ceilZ: 0,
  };
  world.missiles.push(missile);
  world.stats.missiles += 1;
  return missile;
}

/** `P_ExplodeMissile`: stop it, and start the explosion chain. */
export function explodeMissile(world, m) {
  if (m.exploding) return;
  m.exploding = true;
  m.momx = 0;
  m.momy = 0;
  m.momz = 0;
  m.step = 0;
  m.frame = m.info.death[0];
  m.tics = m.info.deathTics;
  world.stats.missileHits += 1;
  /* `A_Explode` on the first frame of the explosion chain -- `S_EXPLODE1` in `info.c:263` -- and
   * not on impact. The splash therefore lands when the explosion is DRAWN, which is the tic a
   * player sees it, and a missile whose death chain is skipped does no splash at all (414).
   *
   * `A_Explode` passes a flat 128 and never the missile's own field: `P_RadiusAttack(thingy,
   * thingy->target, 128)`. The row's `splash` is the port's record of WHICH missiles explode, so it
   * is read as a flag and the figure beside it is the original's constant. */
  if (m.info.splash) radiusAttack(world, m, m.owner || null, m.info.splash);
}

/** Which sprite a missile is drawn from this tic: the flight chain, or the explosion's own. */
export function missileSprite(m) {
  return m.exploding && m.info.deathSpr ? m.info.deathSpr : m.info.spr;
}

/**
 * One tic of every missile: move it, see what it reached, and age its sprite chain.
 *
 * `PIT_CheckThing`'s rule is that a missile never collides with the thing that fired it and never
 * with another missile, and that reaching anything else damages it and explodes. The wall test is
 * the same segment crossing the hitscan uses, so a fireball cannot pass through a shut door.
 */
export function runMissiles(world) {
  const keep = [];
  for (const m of world.missiles) {
    if (m.tics > 0) m.tics -= 1;

    if (!m.exploding) {
      const nx = m.x + m.momx;
      const ny = m.y + m.momy;
      // A wall, by the same crossing a bullet uses -- and a shut door is a wall (394).
      let hitWall = false;
      for (const li of linesNear(world.level, Math.min(m.x, nx), Math.max(m.x, nx),
        Math.min(m.y, ny), Math.max(m.y, ny), new Set())) {
        const L = world.level.lines[li];
        if (L.right >= 0 && L.left >= 0) {
          const fs = world.level.sectors[world.level.sides[L.right].sector];
          const bs = world.level.sectors[world.level.sides[L.left].sector];
          if (fs && bs && Math.min(fs.ceil, bs.ceil) - Math.max(fs.floor, bs.floor) > 0) continue;
        }
        const x1 = world.level.vertX[L.v1], y1 = world.level.vertY[L.v1];
        const x2 = world.level.vertX[L.v2], y2 = world.level.vertY[L.v2];
        if (segmentsCross(m.x, m.y, nx, ny, x1, y1, x2, y2)) { hitWall = true; break; }
      }

      if (hitWall) {
        explodeMissile(world, m);
      } else {
        m.x = nx;
        m.y = ny;
        m.z += m.momz;
        m.sector = sectorAt(world.level, m.x, m.y);

        /* `P_ZMovement`'s two missile branches (`p_mobj.c:283-290` and `p_mobj.c:330-347`): a
         * missile that reaches the floor or the ceiling explodes THERE, at the plane, and
         * `P_ZMovement` then returns without looking at anything else.
         *
         * `momz` was integrated and never read against a plane, so the whole vertical half of a
         * missile's flight had no consequence: a rocket fired down a stairwell went on through the
         * floor to the edge of the map, and the `momz` a fireball carries to reach a target on a
         * lower floor kept it descending past the target for the rest of its life. */
        if (m.sector >= 0) {
          const sec = world.level.sectors[m.sector];
          m.floorZ = sec.floor;
          m.ceilZ = sec.ceil;
          if (m.z <= m.floorZ) {
            m.z = m.floorZ;
            world.stats.missilesOnFloor += 1;
            explodeMissile(world, m);
          } else if (m.z + m.height > m.ceilZ) {
            m.z = m.ceilZ - m.height;
            world.stats.missilesOnCeiling += 1;
            explodeMissile(world, m);
          }
        }

        /* A thing. `PIT_CheckThing` refuses the owner and every other missile, which is why a
         * baron's fireball does not detonate on the baron's own face as it leaves.
         *
         * `stopped` is the outcome the port had no room for: `PIT_CheckThing` returns false for a
         * thing it does no damage to, and the caller explodes the missile on it anyway. Two of its
         * clauses end that way, and folding either into `struck` would make a harmless detonation
         * deal a rocket's damage. */
        let struck = null;
        let stopped = null;
        if (!m.exploding) {
          for (const mo of world.mobjs) {
            if (mo === m.owner || mo.health <= 0 || mo.phase === MOBJ.GONE) continue;
            const reach = mo.radius + m.radius;
            if (Math.abs(mo.x - m.x) >= reach || Math.abs(mo.y - m.y) >= reach) continue;
            /* `see if it went over / under` (`p_map.c:291-297`). This is the clause that makes a
             * missile's `z` mean anything to a thing, and without it a fireball aimed along a
             * corridor detonated on a monster standing in a pit 200 units below it. */
            if (m.z > mo.z + mo.height) { world.stats.missilesOverhead += 1; continue; }
            if (m.z + m.height < mo.z) { world.stats.missilesUnderneath += 1; continue; }
            /* The same-species clause (`p_map.c:299-315`). A monster's missile explodes on another
             * of its own kind and does NO damage, which is most of why a crowd of imps does not
             * wipe itself out in a crossfire. The shooter itself is passed through, and that half
             * is the `mo === m.owner` test above. A player is excepted by name: "Let players
             * missile other players." */
            if (m.owner && mo !== world.player && sameSpecies(m.owner.type, mo.type)) {
              stopped = mo;
              world.stats.missilesOnKin += 1;
              break;
            }
            struck = mo;
            break;
          }
        }
        const p = world.player;
        if (!struck && !stopped && !m.exploding && p && p !== m.owner && p.health > 0) {
          const reach = p.radius + m.radius;
          if (Math.abs(p.x - m.x) < reach && Math.abs(p.y - m.y) < reach
            && m.z <= p.z + p.height && m.z + m.height >= p.z) struck = p;
        }
        /* `return !(thing->flags & MF_SOLID)` for a thing that is not shootable
         * (`p_map.c:317-321`).
         * Every mobj in `world.mobjs` has a `MONSTERS` row and so is shootable; the unshootable
         * solid things are the map's own furniture, which lives in `world.solids`. A rocket passed
         * through every column, tree and lamp in the game. */
        if (!struck && !stopped && !m.exploding) {
          for (const f of world.solids) {
            const reach = f.radius + m.radius;
            if (Math.abs(f.x - m.x) >= reach || Math.abs(f.y - m.y) >= reach) continue;
            if (m.z > f.z + f.height || m.z + m.height < f.z) continue;
            stopped = f;
            world.stats.missilesOnFurniture += 1;
            break;
          }
        }
        if (stopped) explodeMissile(world, m);
        if (struck) {
          // `(P_Random()%8+1)*damage`, which is `PIT_CheckThing`'s own roll.
          const dmg = ((pRandom(world.rnd) % 8) + 1) * m.info.damage;
          if (struck === p) {
            /* Counted here as well as applied: `attackPlayer` records its own hits and a missile
             * that reached the player is the same fact by another route. Without this the account
             * shows health falling with `damage` at zero, which reads as a leak. */
            const r = damagePlayer(world, p, dmg);
            world.stats.hits += 1;
            world.stats.damage += r.took;
          } else {
            /* `P_DamageMobj (thing, tmthing, tmthing->target, ...)`: the source is the missile's
             * OWNER and not the missile, so a fireball turns its target on the monster that threw
             * it rather than on a projectile that no longer exists. */
            damageMobj(world, struck, dmg, m.owner);
          }
          explodeMissile(world, m);
        }
      }
    }

    // Age the chain. A missile is gone when its explosion runs out.
    if (m.tics <= 0) {
      const run = m.exploding ? m.info.death : m.info.fly;
      m.step += 1;
      if (m.step >= run.length) {
        if (m.exploding) continue;                 // spent: dropped from the list
        m.step = 0;                                // flight loops
      }
      m.frame = run[m.step];
      m.tics = m.exploding ? m.info.deathTics : m.info.flyTics;
    }
    keep.push(m);
  }
  world.missiles = keep;
  return world.missiles.length;
}

/**
 * `MT_PUFF` and `MT_BLOOD` (`info.c:2070-2119`), and the four states of each
 * (`info.c:226-232`): the mark a bullet leaves where it landed.
 *
 * Until this existed a shot was invisible -- the damage landed, the monster flinched, and nothing
 * at all appeared at the impact. A reader firing at a wall got no feedback whatever, which was a
 * direct report.
 *
 * `run` is the state chain's FRAME LETTERS in state order, which is not sprite order for blood:
 * `S_BLOOD1` is frame 2 and `S_BLOOD3` is frame 0, so the drop shrinks. Writing the sprite's own
 * order here would run it backwards, growing, which still draws.
 *
 * `fullAt` is the ONE state with `FF_FULLBRIGHT`: `S_PUFF1`'s frame is written `32768` in
 * `info.c`, the high bit, and no other puff or blood state has it. So a puff's first frame is its
 * own light and its other three are lit by the room -- which is why this is a step index and not a
 * per-kind flag. `-1` is "no state in this chain is fullbright".
 *
 * `gravity` is the absence of `MF_NOGRAVITY`: a puff rises forever at one unit a tic and expires in
 * the air, a blood drop is thrown up at two and falls. Both carry `MF_NOBLOCKMAP`, so neither is in
 * the blockmap and neither collides with anything -- `runSplats` has no collision pass at all.
 */
export const SPLATS = Object.freeze({
  // S_PUFF1..S_PUFF4, four tics each, momz = FRACUNIT, MF_NOBLOCKMAP|MF_NOGRAVITY.
  puff: Object.freeze({
    spr: "PUFF", run: "ABCD", tics: 4, momz: 1, gravity: false, fullAt: 0,
    radius: 20, height: 16,
  }),
  // S_BLOOD1..S_BLOOD3, eight tics each, momz = FRACUNIT*2, MF_NOBLOCKMAP (so it falls).
  blood: Object.freeze({
    spr: "BLUD", run: "CBA", tics: 8, momz: 2, gravity: true, fullAt: -1,
    radius: 20, height: 16,
  }),
});

/** The vertical jitter both spawners open with: `z += ((P_Random()-P_Random())<<10)`. A shift of
 *  ten on a fixed-point z is a sixty-fourth of a unit per count, so the spread is +/-3.98 units.
 *  Derived from the shift rather than written as 64, which is what makes it the original's. */
export const SPLAT_Z_SHIFT = 1 << 10;
export function splatJitter(rnd) {
  return (pRandomSpread(rnd) * SPLAT_Z_SHIFT) / 65536;
}

/**
 * `P_SpawnPuff` (`p_mobj.c:811-831`) and `P_SpawnBlood` (`p_mobj.c:838-858`), which are one
 * function with three differences: the kind, the upward momentum, and where in the chain it starts.
 *
 * **The start is the whole of the damage and melee behaviour.** A punch enters at `S_PUFF3`, so it
 * shows two frames and not four -- "don't make punches spark on the wall", the original's own
 * comment. Blood enters at `S_BLOOD2` for 9 to 12 damage and `S_BLOOD3` under 9, so a pellet leaves
 * a smaller mark than a rocket. Starting every one at the head is the obvious shape and it loses
 * both, with a picture that looks correct in each individual case.
 *
 * `tics -= P_Random()&3` with a floor of 1 is the spawner's third read, after the jitter's two. The
 * order matters: it is one sequence, so a port that jitters with one read desynchronises every
 * later roll in the game.
 */
export function spawnSplat(world, kind, x, y, z, step = 0) {
  const info = SPLATS[kind];
  if (!info) return null;
  const sector = sectorAt(world.level, x, y);
  if (sector < 0) return null;
  const sec = world.level.sectors[sector];
  const at = Math.max(0, Math.min(info.run.length - 1, step));
  let tics = info.tics - (pRandom(world.rnd) & 3);
  if (tics < 1) tics = 1;
  const splat = {
    kind, info, sector,
    x, y, z: z + splatJitter(world.rnd),
    radius: info.radius, height: info.height,
    momz: info.momz,
    noGravity: !info.gravity,
    float: false, target: null,
    floorZ: sec.floor, ceilZ: sec.ceil,
    step: at, frame: info.run[at], tics,
  };
  world.splats.push(splat);
  return splat;
}

/**
 * One tic of every splat: let its height run, age its chain, drop it at `S_NULL`.
 *
 * The height goes through `zMovement` and not through a local `z += momz`, because a blood drop
 * landing is `P_ZMovement`'s floor clause and a puff stopping under a low ceiling is its ceiling
 * clause -- a second integrator here would be a second copy of both, and the `--control`s that
 * patch `zMovement` would not reach it.
 *
 * `P_MobjThinker`'s own gate applies: a thing at rest on the floor with no momentum is not
 * integrated, which is what a landed blood drop is for most of its life.
 */
export function runSplats(world) {
  const keep = [];
  for (const s of world.splats) {
    if (s.z !== s.floorZ || s.momz) zMovement(world, s);
    s.tics -= 1;
    if (s.tics <= 0) {
      s.step += 1;
      if (s.step >= s.info.run.length) {   // S_NULL: `P_RemoveMobj`
        world.stats.splatsSpent += 1;
        continue;
      }
      s.frame = s.info.run[s.step];
      s.tics = s.info.tics;
    }
    keep.push(s);
  }
  world.splats = keep;
  return world.splats.length;
}

/** Whether a splat's current state is the fullbright one. A step and not a flag, because
 *  `FF_FULLBRIGHT` is set on `S_PUFF1` alone and cleared on the three states after it. */
export function splatIsFull(s) {
  return s.step === s.info.fullAt;
}

/**
 * `P_SpawnBlood`'s damage thresholds (`p_mobj.c:855-857`), as the state the chain starts at.
 *
 * Three bands and not a scale: 13 and up starts at `S_BLOOD1` and shows all three frames, 9 to 12
 * starts at `S_BLOOD2`, under 9 at `S_BLOOD3` and shows one. So a shotgun pellet leaves the
 * smallest mark in the game and a rocket's direct hit the largest, off the same three sprites.
 */
export const BLOOD_BIG_AT = 13;
export const BLOOD_MID_AT = 9;
export function bloodStepFor(damage) {
  if (damage >= BLOOD_BIG_AT) return 0;
  if (damage >= BLOOD_MID_AT) return 1;
  return 2;
}

/**
 * `PTR_ShootTraverse`'s thing branch (`p_map.c:1003-1008`): "Spawn bullet puffs or blod spots,
 * depending on target type."
 *
 * The test is `MF_NOBLOOD`, which in episode one is the exploding barrel alone. A port that drew
 * blood on everything shootable is right about every monster and wrong about the one thing a reader
 * shoots deliberately, so the two are counted apart as well as drawn apart.
 */
export function markHit(world, th, spot, damage) {
  const info = th.info || MONSTERS[th.type];
  if (info && info.noBlood) {
    if (spawnSplat(world, "puff", spot.x, spot.y, spot.z, 0)) world.stats.puffsOnThings += 1;
    return "puff";
  }
  if (spawnSplat(world, "blood", spot.x, spot.y, spot.z, bloodStepFor(damage))) {
    world.stats.bloodDrops += 1;
  }
  return "blood";
}


/* ---- §8 the program -------------------------------------------------------------------------- */

/**
 * The palette-indexed frame into the four strip payloads, which is the only route to the screen.
 *
 * `(y - top)` is the row's position WITHIN its strip and never in the frame. A strip is a payload
 * with its own origin, so indexing by the frame row drops every write for strips 1 to 3 past the
 * end of a 50-row buffer: 1 of 4 strips written, measured in both engines. `check.py`'s
 * `_m37_frame_row_offset` is that world.
 */
export function frameToStrips(r, pal, bufs, shape) {
  const f = r.frame;
  let written = 0;
  for (let s = 0; s < shape.strips; s += 1) {
    const buf = bufs[s];
    const top = s * shape.rows;
    const end = Math.min(H, top + shape.rows);
    for (let y = top; y < end; y += 1) {
      const src = y * W;
      const dst = BITMAP_HEADER + (y - top) * W * 4;
      for (let x = 0; x < W; x += 1) {
        const c = pal[f[src + x]];
        const o = dst + x * 4;
        buf[o] = (c >>> 24) & 0xFF;
        buf[o + 1] = (c >>> 16) & 0xFF;
        buf[o + 2] = (c >>> 8) & 0xFF;
        buf[o + 3] = 0xFF;
        written += 1;
      }
    }
  }
  return written;
}

/**
 * Doom's own keyboard, as data.
 *
 * `code` is deliberately not used: a keysym is a character and `src/abi.mjs`'s table is read off
 * `event.key` for that reason (constraint 313 binds a CHORD the other way round, on `code`, and the
 * two rules are opposite on purpose).
 *
 * The ABI delivers no key release (constraint 389), so a held direction cannot be read. Every entry
 * here is therefore a TAP: one press is one tic of movement or one action. The manual page says so,
 * because a player who expects to hold a key will think the program is broken rather than that the
 * event stream has no release in it.
 *
 * Doom's two modifiers are a different case and are NOT subject to that limit, which is the
 * finding behind constraint 393. `key_speed` is right Shift and `key_strafe` is right Alt, and a
 * modifier is not a key whose release has to be waited for -- it rides the `mods` word of the very
 * event it modifies. So run and strafe are readable exactly, today, with no ABI change, and
 * `run: []` being bound to nothing was the live-looking control this file's own rules forbid.
 *
 * `key_fire` is the one default that cannot be honoured. It is right Ctrl pressed ALONE, and
 * `src/abi.mjs`'s keysym table has no row for a bare modifier -- a Ctrl press on its own reaches a
 * process as nothing at all. So fire keeps a byte key as its substitute and `src/doc/doom.txt`
 * says which default it stands in for, on `src/wm/chords.mjs`'s precedent for a chord this shell
 * may not have.
 *
 * Adding that row would not recover Ctrl, and the reason is not the keysym table. `bytesForKey`
 * (`src/wm/terminal.mjs`) has already spent the Ctrl modifier: with it held, a one-character key
 * becomes a C0 control byte, which is where Ctrl-C's 0x03 comes from and what `ISIG` raises SIGINT
 * on. So a fire bound to Ctrl would turn every letter binding into a byte `tokenOf` answers `""`
 * for -- `w` arrives as 23, `a` as 1 -- and `,`, `.`, the digits and SPACE return null and are
 * dropped in the page. Moving and shooting at once would work only on the arrows, and it would
 * fail by doing nothing, which is 393's shape again. C0 also overlaps this file's own named
 * tokens: `Ctrl-I` is byte 9 and reads as TAB, `Ctrl-[` is 27 and reads as ESC.
 *
 * So fire is SPACE, use is `e`, and the turn keys are the arrows alone. Three departures from
 * `m_misc.c`, recorded here because a reader meets them here, and settled with the owner rather
 * than chosen (P23). Doom's `key_use` is SPACE and `key_fire` is right Ctrl; fire takes SPACE
 * because it is the one unspent key a press of which actually arrives, and use takes the letter
 * that every game since has used for it. The `q`/`e` turn aliases were this port's own addition
 * and are gone, which returns turning to the arrows and the mouse -- vanilla's own arrangement --
 * and frees `f`, `g`, `m` and `c` for `am_map.c`, whose own table wants all four. Nothing is left
 * bound to nothing: that is the whole of 393 and the reason `map` is absent below.
 *
 * IT IS A DEFAULT AND NOT THE TABLE. §17 lets a reader rebind these, as `SETUP.EXE` did and as
 * `M_SaveDefaults` persisted, so this is `m_misc.c`'s `defaults[]` row and the live table is a
 * copy of it. Nothing reads this at run time except `makeBinds` and the menu's own reset.
 */

/**
 * A key, as the one string both the table and the config file spell it with.
 *
 * ONE NAMESPACE, because a rebind has to write SOMETHING and the ABI delivers two disjoint kinds of
 * key: a character in `a`/`b`, or a `WKEY_*` keysym in `c`. The old table held characters and kept
 * the four arrows in a second object beside it, which meant the arrows could not be named at all --
 * so `forward` could be bound to `w` and never to Up.
 *
 * A LETTER IS LOWER-CASED, because a scancode has no case and Doom's own table is indexed by the
 * key. The previous table listed `"w"` and `"W"` as two entries of one action, which is the
 * duplicate this collapses.
 *
 * What it does NOT reach: `,` and `.` shifted are `<` and `>`, which are different CHARACTERS and
 * the same physical key. Telling them apart needs `KeyboardEvent.code`, which the window event ABI
 * does not carry and constraint 313 keeps off this path on purpose. So shift-strafe works through
 * the `mods` word and not through the character.
 */
export const KEY_TOKENS = Object.freeze({ SPACE: " ", TAB: "\t", ESC: "\u001b" });

/** The keysym tokens: the four arrows, which are Doom's own movement defaults and the only
 *  non-character keys anything here binds. The values are the ABI's, never restated. */
export const ARROW_TOKENS = Object.freeze({
  UP: WKEY_UP, DOWN: WKEY_DOWN, LEFT: WKEY_LEFT, RIGHT: WKEY_RIGHT,
});

/** The token one key event names, or "" for a key this program has no spelling for. */
export function tokenOf(ev) {
  const sym = keysymOf(ev);
  if (sym) {
    for (const [name, s] of Object.entries(ARROW_TOKENS)) if (s === sym) return name;
    return "";
  }
  const bytes = keyBytesOf(ev);
  if (!bytes || !bytes.length) return "";
  const ch = String.fromCharCode(bytes[0]);
  for (const [name, c] of Object.entries(KEY_TOKENS)) if (c === ch) return name;
  if (ch >= "A" && ch <= "Z") return ch.toLowerCase();
  if (ch < "!" || ch > "~") return "";
  return ch;
}

/** What a reader reads for a token: the named keys as they are, a character upper-cased. One
 *  function, so the menu and the manual cannot disagree about what a binding is called. */
export function keyLabel(token) {
  if (!token) return "-";
  return token.length === 1 ? token.toUpperCase() : token;
}

/**
 * The four modifier tokens, which are a SECOND kind of binding and not a key.
 *
 * `key_speed` and `key_strafe` are right Shift and right Alt in `default.cfg` and are read there as
 * `gamekeydown[key_speed]` -- ordinary keys whose down-state is tracked. This ABI cannot deliver
 * them that way: a bare modifier press reaches a process as NOTHING AT ALL, the keysym table having
 * no row for one (393). What it does carry is the `mods` word of the event the modifier modifies,
 * which is exact and needs no release.
 *
 * So a modifier binding is read off `mods` and an ordinary-key binding is tracked as held, and the
 * two are told apart by the token alone. That is also why the controls page offers them through
 * different gestures: the arrows cycle these four, because no press of one could ever be read.
 */
export const MOD_TOKENS = Object.freeze({
  SHIFT: WMOD_SHIFT, CTRL: WMOD_CTRL, ALT: WMOD_ALT, META: WMOD_META,
});

/** Whether a token names a modifier rather than a key. One test, because every place that reads a
 *  binding has to know which of the two kinds it is holding. */
export function isModToken(token) {
  return Object.prototype.hasOwnProperty.call(MOD_TOKENS, token);
}

/**
 * Every control, as data. `run` and `strafe` carry a modifier by default and a key if a reader
 * binds one; `weapon1` to `weapon7` are Doom's own `1`-`7`.
 *
 * `map` IS GONE AND WAS NEVER THERE. It carried `TAB` for the whole of M37 and no code path ever
 * answered it -- `applyAction` has no `map` case, so the press fell through every branch and was
 * swallowed, while `src/doc/doom.txt` and §17's own page both advertised an automap. That is
 * constraint 393's defect exactly, repeated by the page built to prevent it, and a reader found it
 * by asking what the row was for. **OWED: `am_map.c`** -- the level's linedefs drawn top-down,
 * seen-walls only, with the player's arrow, zoom and pan. It is on the backlog, not in this tree,
 * and the row stays out until the code is in.
 */
export const DEFAULT_BINDS = Object.freeze({
  forward: Object.freeze(["UP", "w"]),
  back: Object.freeze(["DOWN", "s"]),
  turnLeft: Object.freeze(["LEFT"]),
  turnRight: Object.freeze(["RIGHT"]),
  strafeLeft: Object.freeze([",", "a"]),
  strafeRight: Object.freeze([".", "d"]),
  /* `TAB` BESIDE `e`, SO A FINGER CAN OPEN A DOOR. The shell's on-screen control pad
   * (`src/wm/touchpad.mjs`) offers the four arrows and four NAMED keys and deliberately no letter,
   * being chrome for every program rather than for this one — so without a named token here `use`
   * is the one action of the nine a reader on a phone could not reach, and a Doom that walks and
   * shoots but opens nothing is not a Doom anyone can finish E1M1 of.
   * TAB and not another: `KEY_TOKENS` spells it, and nothing in this program binds it since the
   * `map` row was removed for being wired to nothing (§17's own note). A second token on one action
   * is the shape `forward` has carried since M37 — `["UP", "w"]` — and not a new idea. */
  use: Object.freeze(["e", "TAB"]),
  fire: Object.freeze(["SPACE"]),
  run: Object.freeze(["SHIFT"]),
  strafe: Object.freeze(["ALT"]),
  quit: Object.freeze(["x"]),
  weapon1: Object.freeze(["1"]),
  weapon2: Object.freeze(["2"]),
  weapon3: Object.freeze(["3"]),
  weapon4: Object.freeze(["4"]),
  weapon5: Object.freeze(["5"]),
  weapon6: Object.freeze(["6"]),
  weapon7: Object.freeze(["7"]),
});

/**
 * The two rows that carry a modifier by default. Their own list for `BUTTON_ACTIONS`' reason: they
 * are HELD like a button and they move nothing, so `thrustHeld` must not walk them -- it hands
 * every row it walks to `applyAction`, which would be asked to move the player with the run key.
 */
export const MODIFIER_ACTIONS = Object.freeze(["run", "strafe"]);

/** The weapon rows, in slot order, so `weaponSlotFor` and the page read one list. `WEAPON_KEYS` is
 *  gone: the digits were a SECOND table `actionFor` consulted before this one, which is why
 *  binding `1` to a direction printed on the page and went on selecting the fist. */
export const WEAPON_ACTIONS = Object.freeze(
  [1, 2, 3, 4, 5, 6, 7].map((n) => `weapon${n}`));

/**
 * Which rows a reader may rebind: ALL OF THEM.
 *
 * It was the eight `key_*` rows of `m_misc.c`'s `defaults[]` that carry a byte-nameable key, with
 * run, strafe, the weapons and quit printed as fixed. A reader asked why, and none of the three
 * reasons survived the question: run and strafe cannot be PRESSED as a bare modifier but they can
 * be cycled through the four of them and they can be bound to an ordinary key; the weapon digits
 * were only fixed because `actionFor` consulted a second table before this one; and quit was
 * hardcoded in vanilla because vanilla quit on `F10` through `M_Responder`, which is not an
 * argument about this program.
 *
 * The one row that left is `map`, and it left because it was bound to NOTHING -- see
 * `DEFAULT_BINDS`.
 */
export const BINDABLE = Object.freeze(Object.keys(DEFAULT_BINDS));

/** A writable copy of the defaults. The menu edits this; `DEFAULT_BINDS` stays what reset means. */
export function makeBinds() {
  const out = {};
  for (const [action, keys] of Object.entries(DEFAULT_BINDS)) out[action] = keys.slice();
  return out;
}

/**
 * Bind one action to one key, and take that key off every other action.
 *
 * ONE KEY, replacing the list, because that is what a rebind means and what Doom's own table holds:
 * `key_up` is one scancode. The defaults ship two per row -- Doom's arrow and the WASD a reader
 * expects -- so binding `forward` to `i` drops Up AND `w`, which is the only reading of "forward is
 * now i" that leaves the table describing the keyboard.
 *
 * The steal is not optional. Two actions sharing a key makes `actionFor` answer whichever row
 * `Object.entries` reaches first, which is a binding a reader can see in the menu and cannot use.
 */
/**
 * Why a key may not be bound, or "".
 *
 * TWO KINDS OF BINDING AND THEY DO NOT MIX. A modifier is read off the `mods` word and an ordinary
 * key is tracked as held, so a row that samples one cannot be handed the other: `run` bound to a
 * letter would have `thrustHeld` asking `mods` for a bit no letter sets, and `forward` bound to
 * SHIFT would wait for a press that cannot arrive (393).
 *
 * EVERY OTHER CLASH IS A STEAL AND NOT A REFUSAL, which is the change a reader asked for: when all
 * the rows are a reader's to edit, taking a key off whichever row held it is the outcome that
 * leaves the table describing the keyboard. What is left to refuse is only what cannot WORK.
 */
export function bindRefusal(binds, action, token) {
  const wantsMod = MODIFIER_ACTIONS.includes(action);
  if (wantsMod && !isModToken(token)) {
    return `${BIND_LABELS[action]} needs a modifier`;
  }
  if (!wantsMod && isModToken(token)) {
    return `${keyLabel(token)} is a modifier`;
  }
  return "";
}

export function bindTo(binds, action, token) {
  if (!token || !Object.prototype.hasOwnProperty.call(binds, action)) return false;
  for (const other of Object.keys(binds)) {
    if (other === action) continue;
    const at = binds[other].indexOf(token);
    if (at >= 0) binds[other].splice(at, 1);
  }
  binds[action] = [token];
  return true;
}

/**
 * A window key event to one of the bind table's actions, or null.
 *
 * ONE TABLE AND NO SPECIAL CASE. This tested a `WEAPON_KEYS` list BEFORE walking the binds, so the
 * digits answered `weapon` whatever the table said -- which is why `1` bound to `use` printed on
 * the controls page and went on selecting the fist. The digits are rows now, so there is one
 * lookup and a rebind of one reaches this.
 *
 * A MODIFIER ROW IS SKIPPED HERE, because a modifier bound to `run` is read off the `mods` word of
 * somebody else's event and never arrives as a press of its own (393). A `run` bound to a KEY is
 * not skipped: it is an ordinary row and `heldNow` tracks it.
 */
export function actionFor(ev, binds = DEFAULT_BINDS) {
  const token = tokenOf(ev);
  if (!token) return null;
  for (const [action, keys] of Object.entries(binds)) {
    if (keys.includes(token) && !isModToken(token)) return action;
  }
  return null;
}

/** Which weapon slot a key names, 1 to 7, or 0 for a key that names none. */
export function weaponSlotFor(ev, binds = DEFAULT_BINDS) {
  const token = tokenOf(ev);
  if (!token) return 0;
  // The slot IS the row's index in `WEAPON_ACTIONS`, so a rebound digit selects the slot its row
  // names rather than the character it used to be.
  for (let i = 0; i < WEAPON_ACTIONS.length; i += 1) {
    if ((binds[WEAPON_ACTIONS[i]] || []).includes(token)) return i + 1;
  }
  return 0;
}

/**
 * The mod bits a row carries, or 0 for a row bound to an ordinary key.
 *
 * A row may hold several tokens and the defaults ship two per movement row, so this ORs rather
 * than reading the first: a `run` a reader left on both SHIFT and CTRL is held by either.
 */
export function modBitsFor(binds, action) {
  let bits = 0;
  for (const token of binds[action] || []) bits |= MOD_TOKENS[token] || 0;
  return bits;
}

/**
 * Whether `run` or `strafe` is on for this event, under either spelling.
 *
 * TWO SPELLINGS, ONE ANSWER, and every caller gets it here rather than testing both: a modifier
 * rides the `mods` word of the event it modifies and is exact with no release (393), while a row a
 * reader bound to a LETTER is an ordinary key whose down-state `holds` tracks. A caller that read
 * only `mods` would make a rebound run key dead; one that read only `holds` would make the default
 * dead, because a bare modifier press never arrives.
 *
 * `holds` is optional so a clause can ask about the modifier path alone.
 */
export function modifierOn(binds, action, mods, holds = null, tic = 0) {
  if ((mods & modBitsFor(binds, action)) !== 0) return true;
  if (!holds) return false;
  return heldNow(holds, tic, [action]).length > 0;
}

/**
 * What one key event asked for: the action, and whether Doom's two modifiers were held with it.
 *
 * The Alt substitution happens HERE and not in `applyAction`, because in Doom a strafe modifier
 * does not modify a turn -- it replaces it. `key_strafe` held makes the turn keys strafe keys, so
 * `Alt+turnLeft` IS `strafeLeft` and there is no sense in which a turn also happened. Applying it
 * later would need every caller to remember the swap, which is the second definition this file's
 * own rules forbid.
 */
export function intentFor(ev, binds = DEFAULT_BINDS, holds = null, tic = 0) {
  const action = actionFor(ev, binds);
  if (!action) return null;
  const mods = ev.mods >>> 0;
  const run = modifierOn(binds, "run", mods, holds, tic);
  const strafe = modifierOn(binds, "strafe", mods, holds, tic);
  const release = (mods & WMOD_RELEASE) !== 0;
  if (strafe && action === "turnLeft") return { action: "strafeLeft", run, strafe, release };
  if (strafe && action === "turnRight") return { action: "strafeRight", run, strafe, release };
  return { action, run, strafe, release };
}

/**
 * Doom's own per-tic movement tables, from `g_game.c`: `forwardmove`, `sidemove` and `angleturn`,
 * each indexed by whether `key_speed` is held. The RATIO is what is faithful here; the absolute
 * scale is this port's, because the real engine accumulates momentum under friction through
 * `P_Thrust` and this one applies a displacement per tic.
 */
export const DOOM_FORWARD = Object.freeze([0x19, 0x32]);
export const DOOM_SIDE = Object.freeze([0x18, 0x28]);
export const DOOM_TURN = Object.freeze([640, 1280]);

/**
 * `P_Thrust` and `P_XYMovement`: the player has MOMENTUM, and that is why Doom is smooth at 35 Hz.
 *
 * A key does not move the player. It adds to a velocity, and the velocity is applied every tic and
 * then scaled by friction -- so one tap glides to a stop over about twenty tics and a held key
 * reaches a steady speed. This port applied a displacement per press instead, which moves the
 * player exactly as far in total and feels completely different: the eye jumps 24 units whenever a
 * key repeat arrives and sits still between them. At a 35 Hz frame rate and a ~30 Hz key repeat
 * the two beat against each other, so some frames move twice and some not at all -- which is the
 * "choppy, like the input is polled too rarely" a player reports, and no amount of polling fixes
 * it because the input is not what is coarse.
 *
 * `FRICTION` is Doom's own `0xE800 / 65536`, applied per tic to both axes.
 */
export const FRICTION = 0xE800 / 65536;

/** Below this, a velocity is dropped to zero. Doom's `STOPSPEED`, so a glide ends rather than
 *  asymptoting and leaving the player drifting a thousandth of a unit for ever. */
export const STOPSPEED = 0x1000 / 65536;

/**
 * `P_Thrust` and `P_MovePlayer`, derived rather than chosen.
 *
 * Doom thrusts by `cmd->forwardmove * 2048` in 16.16 fixed point, so the ACCELERATION in map units
 * per tic is `forwardmove * 2048 / 65536`. With `FRICTION` at `0xE800/65536` the terminal speed is
 * `a / (1 - f)`: 8.33 units a tic walking and 16.67 running, which at 35 tics a second is 292 and
 * 583 units a second -- Doom's own published figures, and the check that this is right.
 *
 * `MOVE_PER_PRESS`, `SIDE_PER_PRESS`, `TURN_PER_PRESS`, `RUN_SCALE` and `THRUST_SCALE` stood here
 * and were all invented. `docs/PRACTICES.md` P21 is why they are gone.
 */
export const FIXED_ONE = 65536;
export const THRUST_FIXED = 2048;

/** Acceleration in map units per tic, by speed key. */
export const FORWARD_ACCEL = Object.freeze(
  DOOM_FORWARD.map((v) => (v * THRUST_FIXED) / FIXED_ONE));
export const SIDE_ACCEL = Object.freeze(
  DOOM_SIDE.map((v) => (v * THRUST_FIXED) / FIXED_ONE));

/** Radians turned per tic, by speed key. `P_MovePlayer` applies `angle += angleturn << 16` over a
 *  32-bit `angle_t`, so one table unit is `2*PI / 65536` radians: 640 is 3.52 degrees a tic, or
 *  123 degrees a second walking and 246 running. */
export const TURN_PER_TIC = Object.freeze(
  DOOM_TURN.map((v) => (v * 2 * Math.PI) / FIXED_ONE));

/** Each movement action as `[forward, strafe]` in the player's own frame. The one place the four
 *  directions are spelled, so a sign is wrong in one place or in none. */
export const MOVE_VECTORS = Object.freeze({
  forward: [1, 0],
  back: [-1, 0],
  /* The sign of `side` is RIGHT, not left, and these two were labelled the other way round.
   *
   * `applyAction` computes `dy = sin*fwd - cos*side`, so at angle 0 -- facing +x -- a `side` of +1
   * gives `dy = -sideways`, which is -y. In Doom's frame, facing +x, left is +y and right is -y:
   * `P_Thrust(angle - ANG90, sidemove)` is a positive `sidemove` to the right. So +1 is right, and
   * `strafeLeft: [0, 1]` sent the player the wrong way. A reader reported `a` and `d` swapped.
   *
   * The two rows are written out rather than one being derived from the other, because a sign
   * error is exactly what this table exists to make visible. */
  strafeLeft: [0, -1],
  strafeRight: [0, 1],
});

/**
 * One press, applied. Returns what happened so the account can separate a refused move from a move
 * that was never asked for -- "the player did not move" is not a diagnosis.
 */
export function applyAction(world, player, action, run = false) {
  const lvl = world.level;
  /* `P_DeathThink`: a dead player keeps the view and loses everything else. Doom still lets a
   * corpse turn towards what killed it and nothing more, so refusing every verb here rather than
   * only movement is the one departure, and it is stated: without the attacker's identity there
   * is nothing to turn towards. A corpse that can still open doors is the defect this prevents. */
  if (player.health <= 0) return { refused: 1, dead: 1 };
  const turn = TURN_PER_TIC[run ? 1 : 0];
  if (action === "turnLeft") { player.angle += turn; return { turned: 1, ran: run ? 1 : 0 }; }
  if (action === "turnRight") { player.angle -= turn; return { turned: 1, ran: run ? 1 : 0 }; }
  if (action === "use") {
    const r = useLines(world, player);
    return { used: 1, fired: r.fired ? 1 : 0, why: r.why || "" };
  }
  /* `P_MovePlayer`: "Do not let the player control movement if not onground."
   *     onground = (player->mo->z <= player->mo->floorz);
   *     if (cmd->forwardmove && onground) P_Thrust (...);
   * A falling player keeps the momentum they left with and gains none, so a step off a ledge is
   * committed the moment it is taken. The turn is NOT gated -- Doom lets a player look around in
   * mid-air, and the gate is on the two thrusts only (431). */
  if (MOVE_VECTORS[action] && player.z > player.floorZ) {
    world.stats.thrustsRefusedInTheAir += 1;
    return { refused: 1, airborne: 1 };
  }
  let dx = 0, dy = 0;
  /* The four directions as DATA: `[forward, strafe]` in the player's own frame, scaled by the
   * distance that direction travels. Written as four branches it was four copies of one rotation,
   * and the sign errors a strafe invites are invisible in prose. */
  const step = MOVE_VECTORS[action];
  if (!step) return {};
  const [fwd, side] = step;
  const reach = FORWARD_ACCEL[run ? 1 : 0];
  const sideways = SIDE_ACCEL[run ? 1 : 0];
  const cos = Math.cos(player.angle), sin = Math.sin(player.angle);
  dx = cos * fwd * reach + sin * side * sideways;
  dy = sin * fwd * reach - cos * side * sideways;
  /* `P_Thrust`: the press adds to a velocity rather than moving anything, and the figure added is
   * the ACCELERATION per tic rather than a displacement scaled down to look like one. The move
   * happens once a tic in `moveWithMomentum`. */
  player.momx = (player.momx || 0) + dx;
  player.momy = (player.momy || 0) + dy;
  return { thrust: 1, ran: run ? 1 : 0 };
}

/**
 * `P_XYMovement`: apply the velocity, then rub it off. Once a tic, whatever the keys did.
 *
 * Returns what happened so the account can still separate a refused move from a still player. A
 * blocked move zeroes the velocity on that axis rather than keeping it, which is what stops a
 * player pressed into a wall from shooting off sideways the moment they turn away from it.
 */
export function moveWithMomentum(world, player) {
  const lvl = world.level;
  let mx = player.momx || 0, my = player.momy || 0;
  if (Math.abs(mx) < STOPSPEED && Math.abs(my) < STOPSPEED) {
    player.momx = 0; player.momy = 0;
    return { moved: 0, slid: 0, refused: 0, crossed: 0 };
  }
  const ox = player.x, oy = player.y;
  const how = slideMove(lvl, player, mx, my, world);
  if (how === "none") {
    player.momx = 0; player.momy = 0;
    return { moved: 0, slid: 0, refused: 1, crossed: 0 };
  }
  const fired = crossLines(world, player, ox, oy, player.x, player.y);
  player.momx = mx * FRICTION;
  player.momy = my * FRICTION;
  return { moved: 1, slid: how === "full" ? 0 : 1, refused: 0, crossed: fired.length };
}

/**
 * Doom's mouse, which is the half of the controls that the missing key release does not reach.
 *
 * A pointer event carries a POSITION, not a held state, so turning by the delta between two of
 * them needs nothing the ABI does not already send -- and that is why the mouse is the answer to a
 * player who finds the keyboard slow. Constraint 393 carries the reasoning.
 *
 * The buttons are Doom's own, from `m_misc.c`: `mouseb_fire` is 0, `mouseb_strafe` 1 and
 * `mouseb_forward` 2, which over this ABI's `buttons` word is left, right and middle. Vertical
 * motion walks, as vanilla did -- there was no `novert` until the source ports.
 *
 * What is NOT faithful, stated: the real driver read a RELATIVE motion from the mouse itself, so
 * it never ran out of desk. A pointer event here is absolute within the window, so a long turn
 * reaches the frame's edge and stops. Closing that needs a pointer lock, which is a capability no
 * syscall offers and which a process may not reach for.
 */
/**
 * `G_BuildTiccmd`'s own mouse arithmetic, replacing two figures chosen to feel right.
 *
 * Doom computes `mousex = mouse_x * (mouseSensitivity + 5) / 10` and then
 * `cmd->angleturn -= mousex * 0x8`, so one unit of mouse travel is eight `angleturn` units and an
 * `angleturn` unit is `2*PI / 65536` radians. At the default sensitivity of 5 the sensitivity term
 * is exactly 1, which is why it is written out rather than folded away.
 *
 * Vertical motion goes into `forwardmove` in the keyboard's own units, which is why mouse-forward
 * and key-forward move the player at one rate rather than at two somebody picked.
 */
/**
 * Doom's `mouse_x` is in MICKEYS and a pointer event is in CSS pixels, and transcribing the
 * formula without converting is a units error -- the one this repository already has a rule about.
 *
 * `G_BuildTiccmd` is right and was transcribed right: `cmd->angleturn -= mousex * 8` with
 * `mousex = mouse_x * (mouseSensitivity + 5) / 10`, and an `angleturn` unit is `2*PI / 65536`
 * radians. At the default sensitivity that is 0.044 degrees per input unit -- and a reader
 * reported the mouse as barely turning, because the input unit was taken to be a CSS pixel.
 *
 * It is not. A DOS mouse driver reports relative motion in mickeys, and the Microsoft standard is
 * 200 mickeys to the inch; a CSS pixel is 1/96 inch by definition. So one pixel of pointer travel
 * is `200/96` mickeys, and that factor is a derivation from two citable figures rather than a
 * feel adjustment.
 *
 * What the conversion does NOT recover is the mouse itself. A 1993 ball mouse reported a few
 * hundred counts to the inch and a modern optical one reports thousands, and no web API publishes
 * which. So the sensitivity is a FLAG, as it is in Doom, and its default here is this port's
 * rather than the original's -- chosen against a reference it can state: a 90-degree turn costs
 * about the width of the view the player is looking at.
 */
export const MICKEYS_PER_INCH = 200;
export const CSS_PX_PER_INCH = 96;
export const MICKEYS_PER_PX = MICKEYS_PER_INCH / CSS_PX_PER_INCH;
export const MOUSE_ANGLE_UNITS = 8;

/** Doom's own default is 5; this is the figure that makes a quarter turn cost `W` pixels of
 *  travel, stated as a choice. `-M` overrides it. */
export const MOUSE_SENSITIVITY_DOOM = 5;
export const MOUSE_SENSITIVITY_DEFAULT = Math.round(
  ((Math.PI / 2) / W) * FIXED_ONE / (MOUSE_ANGLE_UNITS * MICKEYS_PER_PX * 2 * Math.PI) * 10 - 5);

/** Radians per CSS pixel of pointer travel, at a given sensitivity. */
export function mouseTurnPerPx(sens = MOUSE_SENSITIVITY_DEFAULT) {
  return ((MOUSE_ANGLE_UNITS * (sens + 5)) / 10) * MICKEYS_PER_PX * (2 * Math.PI) / FIXED_ONE;
}

export let MOUSE_TURN_PER_PX = mouseTurnPerPx();

/** `-M SENS` sets it, once, at startup. A live setter rather than a constant because the figure is
 *  the reader's and not the engine's -- and `pointerIntent` must read ONE value, not a parameter
 *  every caller has to thread. */
export function setMouseSensitivity(sens) {
  MOUSE_TURN_PER_PX = mouseTurnPerPx(sens);
  return MOUSE_TURN_PER_PX;
}

export const MOUSE_MOVE_PER_PX = THRUST_FIXED / FIXED_ONE;

/** The delta between two pointer samples as a Doom intent, or null before there is a previous. */
export function pointerIntent(prev, ev) {
  const at = pointerAt(ev);
  const down = at.buttons >>> 0;
  const out = {
    fire: (down & 1) !== 0,
    strafe: (down & 2) !== 0,
    forward: (down & 4) !== 0,
    turn: 0, walk: 0, side: 0, at,
  };
  if (!prev) return out;
  const dx = at.x - prev.x, dy = at.y - prev.y;
  // Held strafe spends horizontal motion on sidestepping instead of turning, which is what
  // `mouseb_strafe` does in the real engine rather than suppressing the axis.
  out.turn = out.strafe ? 0 : -dx * MOUSE_TURN_PER_PX;
  out.side = out.strafe ? dx * MOUSE_MOVE_PER_PX : 0;
  out.walk = -dy * MOUSE_MOVE_PER_PX;
  return out;
}

/**
 * A continuous motion, applied: a turn in radians and a displacement in map units.
 *
 * Separate from `applyAction` because the two take different arguments and mean different things.
 * An action is one tic of a named direction; this is an arbitrary vector, which is what a mouse
 * produces and what a key never can. Collapsing them would need a parameter telling a caller's case
 * apart, and both would then carry the other's units.
 */
export function applyMotion(world, player, motion) {
  const lvl = world.level;
  let turned = 0, moved = 0, slid = 0, refused = 0, crossed = 0;
  if (motion.turn) { player.angle += motion.turn; turned = 1; }
  const fwd = motion.walk || 0, side = motion.side || 0;
  if (fwd || side) {
    const cos = Math.cos(player.angle), sin = Math.sin(player.angle);
    const dx = cos * fwd + sin * side;
    const dy = sin * fwd - cos * side;
    const ox = player.x, oy = player.y;
    const how = slideMove(lvl, player, dx, dy, world);
    if (how === "none") refused = 1;
    else {
      moved = 1;
      slid = how === "full" ? 0 : 1;
      crossed = crossLines(world, player, ox, oy, player.x, player.y).length;
    }
  }
  return { turned, moved, slid, refused, crossed };
}

/* ---- §9 the status bar ------------------------------------------------------------------------
 *
 * Doom's status bar is a 32-pixel strip of artwork at the bottom of a 200-pixel screen, with the
 * 3D view drawn into the 168 above it. This is NOT that: it is a text line over the bottom of a
 * full-height view, because the artwork is `STBAR` plus a digit font and shrinking the view is a
 * change to every clause that measures the picture.
 *
 * What it is for is the half "I cannot pick anything up" was really about. A collection that
 * changes only a number inside the process is indistinguishable from one that never happened, so
 * the counters go on screen and the message the real game prints goes with them.
 */

/** How long a pickup message stays up, in tics. Doom's own `HU_MSGTIMEOUT` is 4 seconds. */
export const MESSAGE_TICS = 4 * 35;

/** The status line's own colours, as `0xRRGGBBAA`. Doom's bar draws its numbers in red. */
const HUD_RED = 0xff3030ff;
const HUD_TEXT = 0xd8d8d8ff;
const HUD_SIZE = 8;

/** Which weapon slots the player owns, as Doom's `ARMS` panel writes them: 2 to 7, held or not. */
export function armsText(player) {
  const out = [];
  for (let slot = 2; slot <= 7; slot += 1) out.push(player.weapons[slot] ? String(slot) : ".");
  return out.join("");
}

/** The keys held, by initial, in Doom's own blue-yellow-red order. */
export function keysText(player) {
  const held = [
    player.keys.blue ? "B" : "", player.keys.yellow ? "Y" : "", player.keys.red ? "R" : "",
  ].join("");
  return held || "-";
}

/** Which ammo kind the current weapon spends, or null for the fist and the chainsaw. */
export const WEAPON_AMMO = Object.freeze([
  null, null, "bull", "shel", "bull", "rckt", "cell", "cell",
]);

/**
 * `P_DeathThink`: the eye SINKS, it does not drop.
 *
 * Doom lowers `viewheight` by one unit a tic until it reaches 6, so dying is a second-long fall to
 * the floor rather than a cut. This held 6 as a constant and swapped to it in one frame, which is
 * the difference between a death and a death animation -- and was labelled a simplification rather
 * than transcribed. `docs/PRACTICES.md` P21.
 */
export const DEAD_VIEW_HEIGHT = 6;
export const DEATH_SINK_PER_TIC = 1;

/**
 * `P_CalcHeight` (`p_user.c:76-143`): where the eye is this tic.
 *
 * Before this the eye rode at a constant 41 units and never moved, so a step up was a jump cut, a
 * hard landing had no squat, and walking had no bob at all -- three of the things that make Doom
 * read as Doom, absent with nothing raising an error. The renderer was handed `z + VIEW_HEIGHT`
 * and had no way to know.
 *
 * **`bob` is computed before the airborne test and not after it.** The comment in the original says
 * why: it "needs to be calculated for gun swing even if not on ground". A port that skips the whole
 * function in mid-air freezes the gun.
 *
 * **The airborne branch computes a ceiling clamp and then discards it.** `p_user.c:99-105` sets
 * `viewz` from `VIEWHEIGHT`, clamps it to `ceilingz-4`, and then OVERWRITES it with
 * `z + viewheight` without clamping again. That is the original's own behaviour, dead store and
 * all, and it is transcribed rather than tidied: tidying it would hold the eye below a ceiling in
 * mid-air where Doom does not, which is a difference a reader jumping under a low ceiling sees.
 *
 * **The low clamp restarts the climb.** At `VIEWHEIGHT/2` a non-positive `deltaviewheight` is
 * forced to 1, so an eye driven to the floor by a deep step always comes back up. Without it a
 * large enough step parks the eye at half height for the rest of the level.
 */
export function calcHeight(world, player, onground) {
  // "Regular movement bobbing", capped. The squared speed, quartered.
  player.bob = Math.min(MAXBOB, (player.momx * player.momx + player.momy * player.momy) / 4);

  if (!onground) {
    player.viewz = player.z + player.viewheight;
    return player.viewz;
  }

  const angle = (BOB_PER_TIC * world.tics) & (BOB_FINEANGLES - 1);
  const bob = (player.bob / 2) * Math.sin((2 * Math.PI * angle) / BOB_FINEANGLES);

  // `PST_LIVE`. A dead player's viewheight is driven by `deathView` instead, and not by this.
  if (player.health > 0) {
    player.viewheight += player.deltaviewheight;
    if (player.viewheight > VIEW_HEIGHT) {
      player.viewheight = VIEW_HEIGHT;
      player.deltaviewheight = 0;
    }
    if (player.viewheight < VIEW_HEIGHT / 2) {
      player.viewheight = VIEW_HEIGHT / 2;
      if (player.deltaviewheight <= 0) player.deltaviewheight = 1;
    }
    if (player.deltaviewheight) {
      player.deltaviewheight += DELTA_VIEW_STEP;
      /* `if (!player->deltaviewheight) player->deltaviewheight = 1;` -- an EXACT zero test, which
       * the step can produce from exactly -0.25. Without it a climb that lands on zero mid-flight
       * stops there, leaving the eye low with nothing to restart it. */
      if (!player.deltaviewheight) player.deltaviewheight = 1;
    }
  }

  player.viewz = player.z + player.viewheight + bob;
  const cap = player.ceilZ - VIEW_CEILING_GAP;
  if (player.viewz > cap) player.viewz = cap;
  return player.viewz;
}

/**
 * `A_WeaponReady`'s sway (`p_pspr.c:330-333`): where the gun is this tic.
 *
 * **It is the READY state's action, so a firing weapon holds its last offsets.** That is not an
 * optimisation and it is visible: a gun frozen mid-recoil does not sway, which is what makes a
 * burst look like a burst rather than a walk. The guard is `fireTics`, the port's own name for the
 * state chain still running.
 *
 * `psy` is returned as a DELTA from the psprite origin rather than as vanilla's absolute
 * `WEAPONTOP + ...`, because `pspriteOrigin` derives this port's rest row from the FRAME -- the
 * view here is 200 rows with the bar drawn over it, not vanilla's 168 with the bar below. Adding
 * `WEAPONTOP` on top of a frame-derived origin would hang the gun 32 rows lower than its own
 * anchor and is the shape of the defect that first put the hand across half the screen.
 */
export function weaponSway(world, player) {
  if (player.fireTics > 0) return { sx: player.psx, sy: player.psy };
  const angle = (WEAPON_SWAY_PER_TIC * world.tics) & (BOB_FINEANGLES - 1);
  player.psx = WEAPON_REST_SX + player.bob * Math.cos((2 * Math.PI * angle) / BOB_FINEANGLES);
  /* `angle &= FINEANGLES/2-1` BEFORE the sine, and the mask is the figure-eight. Folding the full
   * turn into the table's first half makes the dip twice as frequent as the sweep and never
   * negative, so the gun drops from rest and does not rise above it. */
  const half = angle & (BOB_FINEANGLES / 2 - 1);
  player.psy = player.bob * Math.sin((2 * Math.PI * half) / BOB_FINEANGLES);
  return { sx: player.psx, sy: player.psy };
}

/**
 * `P_DeathThink`'s view half (`p_user.c:181-190`): the eye SINKS, it does not drop.
 *
 * Doom lowers `viewheight` by one unit a tic until it reaches 6, so dying is a second-long fall to
 * the floor rather than a cut. This held 6 as a constant and swapped to it in one frame, which is
 * the difference between a death and a death animation -- and was labelled a simplification rather
 * than transcribed. `docs/PRACTICES.md` P21.
 *
 * It lowers the SAME `viewheight` the living path integrates and then calls `P_CalcHeight`, so a
 * dead player still bobs with whatever momentum is left and is still held below a ceiling. Zeroing
 * `deltaviewheight` is what stops the living climb fighting the sink.
 */
export function deathView(world, player) {
  if (player.viewheight > DEAD_VIEW_HEIGHT) player.viewheight -= DEATH_SINK_PER_TIC;
  if (player.viewheight < DEAD_VIEW_HEIGHT) player.viewheight = DEAD_VIEW_HEIGHT;
  player.deltaviewheight = 0;
  return calcHeight(world, player, player.z <= player.floorZ);
}

/** The status line's text, as one definition. A check predicting how many ops it costs must read
 *  the same string the frame draws, or it is pricing a string of its own. */
export function statusLine(player) {
  const kind = WEAPON_AMMO[player.weapon];
  const ammo = kind ? String(player.ammo[kind]) : "--";
  return `AMMO ${ammo}   HEALTH ${player.health}%   ARMS ${armsText(player)}`
    + `   ARMOR ${player.armor}%   KEYS ${keysText(player)}`;
}

/** What a dead player is told. Doom prints nothing and shows the face; a text status line has no
 *  face, so the sentence is the only thing that distinguishes death from a frozen view. */
export const DEAD_MESSAGE = "You are dead.  Press x to quit.";

/**
 * Which message is on screen this frame, or "".
 *
 * `HU_Ticker`'s `if (showMessages || message_dontfuckwithme)`, plus the timeout and the death
 * notice, as one expression a clause can drive.
 *
 * EXTRACTED FOR `handleKey`'S REASON: the defect was a COMPOSITION, not a part. `said`, `saidAt`
 * and `forced` are three fields of one fact, six call sites in `run()` wrote the first two, and the
 * flag was left wherever the last writer put it -- so `Messages OFF`, which forces its own notice,
 * made the next pickup print too and the setting went on suppressing nothing. Every piece was
 * right; the composition lived inside the loop where no clause could reach it.
 *
 * A death notice does not time out, because it is a state and not an event: a message that expired
 * would leave a dead player with a frozen view and nothing saying why. It is not forced either --
 * `showMessages` has never governed it, because it is not a message.
 */
export function messageUp(player, said, forced, tics, saidAt, messages) {
  if (player.health <= 0) return DEAD_MESSAGE;
  if (!said || tics - saidAt >= MESSAGE_TICS) return "";
  return (messages || forced) ? said : "";
}

/** The status line and the message line as display-list ops, drawn over the finished frame. */
export function hudOps(player, message) {
  /* The STATUS line is gone from here: §13 draws Doom's own `STBAR` into the frame, and leaving
   * this one in drew BOTH -- the text sitting across the bar's own numbers. Two renderers of one
   * fact, and a screenshot is what found it rather than any clause.
   *
   * The message stays, at the top, which is where `hu_stuff.c` prints it. It is text rather than
   * Doom's `STCFN` font because a pickup message is the one part of this interface a reader must
   * be able to READ; `statusLine` is kept beside it as what a headless run can assert without
   * decoding patches. */
  if (!message) return [];
  return encodeTextRun(message, {
    x: 4, y: 10, size: HUD_SIZE, rgba: HUD_TEXT,
  });
}

/* ---- §17 the menu ----------------------------------------------------------------------------
 *
 * `m_menu.c`, and the one place this program stops being an engine and becomes an interface.
 *
 * WHAT IT IS FOR. A reader cannot see a binding. Every control this program has was in its manual
 * page and nowhere a running process could show it, so "the controls are not Doom's" was a report
 * nobody could have checked from the screen (393 is that report's first half). A page that PRINTS
 * the table and lets a key be pressed into it is the half the manual cannot be.
 *
 * IT PAUSES, AND VANILLA'S DOES NOT. `M_StartControlPanel` sets `menuactive` and `G_Ticker` goes on
 * running `P_Ticker` under it -- in 1993 the monsters kept coming while the menu was up, and only
 * `key_pause` stopped them (`G_Ticker`: "if (paused) ... else P_Ticker"). That cannot stand here
 * for a measured reason and not a taste: a rebind prompt SWALLOWS THE NEXT KEY, so a reader
 * reading the controls has given up the controls, and a monster hitting them while they do it
 * leaves them dead with no key that answers. So `paused` is transcribed from `G_Ticker`, and
 * opening the menu sets it. Which is also what every later port does, Doom 95 onwards.
 *
 * AND OPENING IT MUST RELEASE EVERY HELD KEY. §14 keeps a direction held while `down` is set, and
 * `down` is only ever cleared by a release that reaches `releaseHold`. The menu swallows keys --
 * including the release of whatever was held when Escape was pressed -- so without this a player
 * who walks into the menu walks for the rest of the level. Vanilla has the same hole and does not
 * care, because `gamekeydown` is read against a real keyboard every tic; this port INFERS the hold,
 * so the inference has to be told.
 *
 * EVERY WORD IS `hu_font`. Vanilla draws one patch per item -- `M_NGAME`, `M_OPTION` -- which this
 * port cannot do for the controls page, because `SETUP.EXE` had the key bindings and shipped no
 * artwork at all for them. A page of patches beside a page of text is two interfaces in one
 * program, so all of it is `M_WriteText` over `hu_font`, which Doom already uses for its own
 * save-game strings and every `M_StartMessage` prompt. Only the four things with no text form
 * remain patches: the title, the cursor's two frames and the slider.
 */

/** `hu_stuff.c`: `hu_font` is `STCFN033` to `STCFN095`, one patch per character from `!` to `_`. */
export const HU_FONTSTART = 33;
export const HU_FONTSIZE = 63;

/** `M_WriteText`'s two advances for what it cannot draw: a character outside the font moves the pen
 *  4 pixels, and a newline drops it 12. Both are the original's own literals. */
export const HU_BLANK_ADVANCE = 4;
export const HU_LINE_ADVANCE = 12;

/** The font's own row height, read off a glyph rather than stated: `M_StringHeight` takes it from
 *  `hu_font[0]` for the same reason, and a WAD whose font is a different size still lays out. */
export function fontHeight(r) {
  const g = fontPatch(r, HU_FONTSTART);
  return g ? g.h : 0;
}

/** One glyph, by character code, or null. `uiPatch` caches, so this is a map lookup per character
 *  after the first frame. */
export function fontPatch(r, code) {
  if (code < HU_FONTSTART || code >= HU_FONTSTART + HU_FONTSIZE) return null;
  return uiPatch(r, `STCFN${String(code).padStart(3, "0")}`);
}

/**
 * `M_StringWidth`: how wide a string is in `hu_font`, counting an unknown character as 4.
 *
 * It is the measurement every centred thing on these pages is placed from, so it must agree with
 * `writeText` glyph for glyph -- a width that over-counts by one glyph puts every heading off
 * centre by half a glyph, which reads as a layout nobody chose.
 */
export function stringWidth(r, s) {
  let w = 0;
  for (const ch of String(s)) {
    const g = fontPatch(r, ch.toUpperCase().charCodeAt(0));
    w += g ? g.w : HU_BLANK_ADVANCE;
  }
  return w;
}

/** `M_StringHeight`: one row, plus one more per newline. */
export function stringHeight(r, s) {
  return fontHeight(r) * String(s).split("\n").length;
}

/**
 * `M_WriteText`: draw a string in `hu_font`, upper-cased, left to right.
 *
 * The original's three details are all here and none is cosmetic. A character the font has no
 * glyph for advances 4 and draws nothing, which is what makes a space a space -- `hu_font` starts
 * at `!`, so there IS no space glyph and a port that skipped unknown characters would run every
 * word together. A newline returns the pen and drops it 12. And the loop STOPS at the right edge
 * rather than wrapping, because `V_DrawPatchDirect` in the original would have written past the
 * row; here `blitPatch` clips, so the stop is what keeps a too-long row from reading as two.
 */
export function writeText(r, x, y, s) {
  let cx = x;
  let cy = y;
  let drawn = 0;
  for (const ch of String(s)) {
    if (ch === "\n") { cx = x; cy += HU_LINE_ADVANCE; continue; }
    const g = fontPatch(r, ch.toUpperCase().charCodeAt(0));
    if (!g) { cx += HU_BLANK_ADVANCE; continue; }
    if (cx + g.w > W) break;
    drawn += blitPatch(r, g, cx, cy);
    cx += g.w;
  }
  return drawn;
}

/** Centred on the view, which is what `M_StartMessage`'s prompt and every heading here are. */
export function writeCentred(r, y, s) {
  return writeText(r, Math.floor(HALF_W - stringWidth(r, s) / 2), y, s);
}

/**
 * How far the view behind the menu is dimmed, as a row of `COLORMAP`.
 *
 * WHY IT IS NEEDED AT ALL, AND WHY VANILLA DOES NOT NEED IT. `m_menu.c` draws its items as 15-pixel
 * patches with their own dark outlines and puts them straight over the live view, which reads
 * because the lettering is large and outlined. Every word here is 7-pixel `hu_font` instead -- see
 * this section's header for why -- and MEASURED over E1M1's opening room at full brightness, the
 * font's body sits at relative luminance 0.1835 against a 99th-percentile background of 0.1450.
 * A page that cannot be read is a page that does not answer "what are the controls".
 *
 * SEPARATION HERE IS THE PLAIN RATIO OF THOSE TWO LUMINANCES, 1.27, and the word is defined because
 * the first draft of this comment quoted 1.20 -- which is WCAG's PADDED ratio, `(hi + 0.05) /
 * (lo + 0.05)`, a different formula from the one `bench/m37-doom/menu.mjs` asserts. Two numbers for
 * one reading is how a figure stops being reproducible.
 *
 * `COLORMAP` AND NOT A FILL, because it is the only brightness vocabulary this renderer has:
 * every lit pixel in the frame already came out of a row of it, so dimming through one adds no
 * mechanism and invents no colour. It is the operation `R_DrawFuzzColumn` uses for the spectre.
 *
 * THE ROW IS DERIVED AND THE RESULT IS MEASURED, NOT ASSERTED AGAINST A BORROWED FLOOR. It is half
 * of Doom's own 32-row light ramp -- the midpoint of the only scale there is -- which puts the same
 * background at 0.0344, a separation of 5.34. A WCAG 4.5:1 floor, which `mockups/theme.html` holds
 * this system's own chrome to, is UNREACHABLE here and saying otherwise would be the dishonest
 * version: on the padded formula the ink clears 4.5 only against a background below 0.0019, and
 * even an all-but-black row 28 reads 0.0054. The font's colour is not this program's to change.
 */
export const MENU_DIM_ROW = LIGHT_LEVELS / 2;

/** Dim the view through one `COLORMAP` row. The status bar is NOT included: it is drawn after the
 *  world and before the menu, it carries its own dark artwork, and vanilla leaves it lit. */
export function dimView(r, row) {
  const base = row * PAL_COLORS;
  const cmap = r.cmap.table;
  for (let i = 0; i < W * ST_Y; i += 1) r.frame[i] = cmap[base + r.frame[i]];
  return W * ST_Y;
}

/** `m_menu.c`'s own geometry. `LINEHEIGHT` is 16 and `SKULLXOFF` is -32, both literal there. */
export const LINEHEIGHT = 16;
export const SKULLXOFF = -32;

/** The controls page's row pitch, which vanilla has no figure for because vanilla has no such page.
 *  Eight, so seventeen rows and a heading fit above `ST_Y` -- a page that scrolled would need a
 *  scroll offset in the responder, which `M_Responder` has nothing resembling. */
export const LINEHEIGHT_SMALL = 8;

/* AND THE CURSOR IS 19 PIXELS TALL OVER THAT 8, WHICH IS A COST AND IS STATED HERE. `M_SKULL1`
 * spans two and a half rows of the controls page, so it reads as a large pointer beside the row it
 * is centred on rather than as a tight marker. It is kept because the alternative is a SECOND
 * cursor on a second page, and Crispy Doom ships exactly this shape on its own key-binding page.
 * `SKULLXOFF` is what makes it survivable: the skull sits 32 pixels left of the text, in a margin
 * nothing else is drawn in, so the overlap is with empty space and never with another row. */

/** `M_Drawer`'s cursor, and `skullAnimCounter` counting down from 8 tics to flip it. */
export const SKULL_NAMES = Object.freeze(["M_SKULL1", "M_SKULL2"]);
export const SKULL_BLINK_TICS = 8;

/**
 * Where the cursor's top row goes, against the row it points at.
 *
 * DERIVED AND NOT VANILLA'S `-5`. `M_Drawer` draws the skull at `currentMenu->y - 5` because its
 * rows are 15-pixel item patches and the skull is 19; every row here is 7-pixel `hu_font` text
 * instead, so the same literal would hang the cursor a glyph-and-a-half above its own row. Centring
 * it on the text is the expression that reproduces a cursor sitting ON its row at BOTH of this
 * file's two line heights, which a constant cannot.
 */
export function skullTop(rowY, textH, skull) {
  return rowY + Math.round((textH - (skull ? skull.h : 0)) / 2);
}

/** `M_DrawThermo`'s width for the sensitivity slider: ten cells, which is vanilla's own figure
 *  there and the reason its sensitivity runs 0 to 9. */
export const THERM_WIDTH = 10;

/** `M_DrawThermo`: a left cap, `width` cells, a right cap, and the dot over the cell it names. */
export function drawThermo(r, x, y, width, dot) {
  let xx = x;
  let drawn = blitPatch(r, uiPatch(r, "M_THERML"), xx, y);
  xx += 8;
  for (let i = 0; i < width; i += 1) {
    drawn += blitPatch(r, uiPatch(r, "M_THERMM"), xx, y);
    xx += 8;
  }
  drawn += blitPatch(r, uiPatch(r, "M_THERMR"), xx, y);
  drawn += blitPatch(r, uiPatch(r, "M_THERMO"), (x + 8) + dot * 8, y);
  return drawn;
}

/**
 * The top of the sensitivity range, as the same multiple of this port's default that vanilla's 9
 * is of its 5.
 *
 * NOT A ROUND NUMBER AND NOT VANILLA'S 9. `MOUSE_SENSITIVITY_DEFAULT` is 26 here, because a pointer
 * event is in CSS pixels where `mouse_x` was in mickeys, so a range of 0..9 would put the default
 * three times off the top of its own slider. The RATIO is what is transcribable; the endpoints are
 * not.
 */
export const MOUSE_SENS_MAX = Math.round(
  (MOUSE_SENSITIVITY_DEFAULT * 9) / MOUSE_SENSITIVITY_DOOM);

/**
 * Which cell of the thermo a sensitivity lands on.
 *
 * Vanilla's thermo is one cell per value, which cannot hold 48 of them. So the dot is SCALED and
 * the number is written beside it -- the number is the readout and the thermo is the shape of it,
 * because a slider whose dot moves once in five presses is a control a reader reports as dead. One
 * press always moves the number; it moves the dot every fifth time.
 */
export function thermoDot(sens) {
  const span = MOUSE_SENS_MAX || 1;
  return Math.max(0, Math.min(THERM_WIDTH - 1,
    Math.round((sens * (THERM_WIDTH - 1)) / span)));
}

/* ---- the pages, as data ---------------------------------------------------------------------
 *
 * `menuitem_t` is `{status, name, routine, alphaKey}` and `menu_t` is `{numitems, prevMenu, items,
 * routine, x, y, lastOn}`. These rows are those, with `label` where `name` held a patch name and
 * `act` where `routine` held a function pointer.
 *
 * `status` IS VANILLA'S and carries the whole of how the cursor moves: 1 is a row Enter acts on, 2
 * is a row the left and right arrows change, and anything else is a row the cursor SKIPS. Vanilla
 * uses `-1` for its spacer rows and this uses it for the rows that only report -- which is how the
 * controls page can print `RUN  SHIFT` without offering to rebind a modifier it could never read
 * the press of.
 */
export const ITEM_SKIP = -1;
export const ITEM_ACT = 1;
export const ITEM_ARROWS = 2;

/** Doom's own skill names, in `m_menu.c`'s order, which is also `-k`'s. */
export const SKILL_NAMES = Object.freeze([
  "I'm too young to die", "Hey, not too rough", "Hurt me plenty",
  "Ultra-Violence", "Nightmare!",
]);

/** Which rows the controls page may rebind, with the words Chocolate Doom's setup calls them by --
 *  `m_misc.c` names them `key_up` and a reader does not. */
export const BIND_LABELS = Object.freeze({
  forward: "Move forward",
  back: "Move backward",
  turnLeft: "Turn left",
  turnRight: "Turn right",
  strafeLeft: "Strafe left",
  strafeRight: "Strafe right",
  use: "Use",
  fire: "Fire",
  run: "Run",
  strafe: "Strafe on",
  quit: "Quit",
  weapon1: "Fist / chainsaw",
  weapon2: "Pistol",
  weapon3: "Shotgun",
  weapon4: "Chaingun",
  weapon5: "Rocket launcher",
  weapon6: "Plasma gun",
  weapon7: "BFG 9000",
});

/** Which rows go on which page. Eighteen bindable rows do not fit above `ST_Y` at any line height
 *  this font can be read at, so the weapons are their own page -- which is where Crispy Doom puts
 *  them too, and what lets that page use `LINEHEIGHT` and an unambiguous cursor. */
export const CONTROL_PAGE_ROWS = Object.freeze([
  "forward", "back", "turnLeft", "turnRight", "strafeLeft", "strafeRight",
  "use", "fire", "run", "strafe", "quit",
]);


/** `MainDef`, minus the four rows this port has nothing behind. Load and Save need a savegame,
 *  Read This needs `HELP1`, and a row that opens nothing is the live-looking control this
 *  repository's own rules forbid. */
const MAIN_ITEMS = Object.freeze([
  Object.freeze({ status: ITEM_ACT, label: "New Game", go: "skill", alpha: "n" }),
  Object.freeze({ status: ITEM_ACT, label: "Options", go: "options", alpha: "o" }),
  Object.freeze({ status: ITEM_ACT, label: "Controls", go: "controls", alpha: "c" }),
  Object.freeze({ status: ITEM_ACT, label: "Quit Game", act: () => ({ quit: true }), alpha: "q" }),
]);

/** `NewDef`: `M_ChooseSkill`, which is `G_DeferedInitNew(skill, ...)`.
 *
 *  `M_VerifyNightmare` is NOT transcribed. It exists to warn that nightmare respawns the monsters,
 *  and this port does not respawn them (`src/doc/doom.txt` SKILL says so), so the prompt would
 *  promise a difficulty the run will not have. */
const SKILL_ITEMS = Object.freeze(SKILL_NAMES.map((name, i) => Object.freeze({
  status: ITEM_ACT, label: name, alpha: name[0].toLowerCase(),
  act: () => ({ restart: i }),
})));

/** `OptionsDef`, minus End Game (there is no title screen to end to), Graphic Detail, Screen Size
 *  and Sound Volume (none of the three is built). The empty row under the slider is vanilla's own
 *  `option_empty`, and it is there so `M_DrawOptions` has a line to put the thermo on. */
const OPTION_ITEMS = Object.freeze([
  Object.freeze({
    status: ITEM_ACT, label: "Messages", alpha: "m",
    // What the row READS, beside what it does. Vanilla has two patches, `M_MSGON` and `M_MSGOFF`,
    // and draws one or the other; here it is the one string both halves are derived from.
    toggleOf: (ctx) => (ctx.settings.messages ? "ON" : "OFF"),
    act: (ctx) => {
      ctx.settings.messages = !ctx.settings.messages;
      // `M_ChangeMessages` prints its own state, and prints it even with messages turned OFF --
      // otherwise the one message that says they are off is the one that cannot be shown.
      return { said: ctx.settings.messages ? "Messages ON" : "Messages OFF", force: true };
    },
  }),
  Object.freeze({
    status: ITEM_ARROWS, label: "Mouse Sensitivity", alpha: "m", slider: "mouseSens",
    // `M_ChangeSensitivity`: 0 is the left arrow and 1 the right, each one step, each clamped.
    act: (ctx, choice) => {
      const was = ctx.settings.mouseSens;
      const now = choice === 0 ? Math.max(0, was - 1) : Math.min(MOUSE_SENS_MAX, was + 1);
      ctx.settings.mouseSens = now;
      setMouseSensitivity(now);
      return {};
    },
  }),
  Object.freeze({ status: ITEM_SKIP, label: "" }),
]);

/** The controls page's rows: the eight bindable ones, a reset, and the fixed ones as report rows.
 *  Built from the bind tables rather than listed, so a row cannot outlive its binding. */
/** One rebindable row. `ITEM_ARROWS` on a modifier row is not decoration: the arrows CYCLE the four
 *  modifiers, because no press of a bare one could ever be read (393), and Enter still opens the
 *  prompt for a reader who wants an ordinary key there instead. */
function bindRow(action) {
  return Object.freeze({
    status: MODIFIER_ACTIONS.includes(action) ? ITEM_ARROWS : ITEM_ACT,
    label: BIND_LABELS[action],
    bind: action,
    alpha: BIND_LABELS[action][0].toLowerCase(),
    act: MODIFIER_ACTIONS.includes(action)
      ? (ctx, choice) => cycleModifier(ctx.binds, action, choice)
      : undefined,
  });
}

/**
 * `M_ChangeSensitivity`'s shape over the modifier list: left and right walk it, and it wraps.
 *
 * A row already bound to a KEY starts the walk at the first modifier rather than nowhere, so the
 * arrows are never dead -- a reader who bound run to `r` and wants SHIFT back has a way there that
 * does not go through the prompt.
 */
export function cycleModifier(binds, action, choice) {
  const names = Object.keys(MOD_TOKENS);
  const at = names.indexOf((binds[action] || [])[0]);
  const next = at < 0
    ? 0
    : (at + (choice === 0 ? -1 : 1) + names.length) % names.length;
  binds[action] = [names[next]];
  return { said: `${BIND_LABELS[action]}: ${names[next]}`, force: true, rebound: true };
}

const RESET_ROW = Object.freeze({
  status: ITEM_ACT, label: "Reset to defaults", alpha: "r",
  act: (ctx) => {
    for (const [action, keys] of Object.entries(DEFAULT_BINDS)) ctx.binds[action] = keys.slice();
    return { said: "Controls reset", force: true, rebound: true };
  },
});

/** The mouse, as `m_misc.c`'s own `use_mouse` and not as a key. Off means every pointer event is
 *  dropped before it reaches the player, which is the only reading of "disable mouse controls"
 *  that also stops the button firing. */
const MOUSE_ROW = Object.freeze({
  status: ITEM_ACT, label: "Mouse", alpha: "m",
  toggleOf: (ctx) => (ctx.settings.mouse ? "ON" : "OFF"),
  act: (ctx) => {
    ctx.settings.mouse = !ctx.settings.mouse;
    return { said: ctx.settings.mouse ? "Mouse ON" : "Mouse OFF", force: true };
  },
});

export function controlItems() {
  const rows = CONTROL_PAGE_ROWS.map(bindRow);
  rows.push(Object.freeze({ status: ITEM_SKIP, label: "" }));
  rows.push(MOUSE_ROW);
  rows.push(Object.freeze({
    status: ITEM_ACT, label: "Weapon keys", go: "weapons", alpha: "w",
  }));
  rows.push(RESET_ROW);
  return Object.freeze(rows);
}

/** The seven weapon rows, in slot order, labelled by the gun rather than the digit: a reader who
 *  has rebound slot 3 off `3` needs the row to say which weapon it is. */
export function weaponItems() {
  return Object.freeze(WEAPON_ACTIONS.map(bindRow));
}

/**
 * The menus. `prev` is `menu_t`'s `prevMenu`, which is what Backspace walks.
 *
 * `x` and `y` are vanilla's own for the three pages vanilla has; the controls page has none to
 * take, and its own are stated against what they must clear -- the heading above and `ST_Y` below.
 */
export const MENUS = Object.freeze({
  main: Object.freeze({
    prev: null, x: 97, y: 64, lineHeight: LINEHEIGHT, heading: "",
    // `M_DrawMainMenu`: `V_DrawPatchDirect(94, 2, "M_DOOM")`.
    titlePatch: "M_DOOM", titleX: 94, titleY: 2,
    items: () => MAIN_ITEMS,
  }),
  skill: Object.freeze({
    prev: "main", x: 48, y: 63, lineHeight: LINEHEIGHT, heading: "Choose Skill Level",
    headingY: 38, items: () => SKILL_ITEMS,
  }),
  options: Object.freeze({
    prev: "main", x: 60, y: 48, lineHeight: LINEHEIGHT, heading: "Options",
    headingY: 24, keyX: 216, items: () => OPTION_ITEMS,
  }),
  /* The controls page, whose geometry is its own: `x` leaves room for the cursor at `SKULLXOFF`
   * and for the longest label, `keyX` starts the second column clear of it, `y` clears the heading,
   * and the fifteen rows at `LINEHEIGHT_SMALL` end above `ST_Y`. */
  controls: Object.freeze({
    prev: "main", x: 72, y: 32, lineHeight: LINEHEIGHT_SMALL, heading: "Controls",
    headingY: 16, keyX: 200, items: controlItems,
  }),
  /* The weapons, at Doom's OWN line height: seven rows fit there, and a 19-pixel cursor over a
   * 16-pixel row points at one row rather than straddling three. The controls page cannot have
   * that and says so where `LINEHEIGHT_SMALL` is declared; this page can, so it does. */
  weapons: Object.freeze({
    prev: "controls", x: 56, y: 56, lineHeight: LINEHEIGHT, heading: "Weapon Keys",
    headingY: 32, keyX: 248, items: weaponItems,
  }),
});

/** Fresh menu state. `at` is `currentMenu`, `itemOn` per page is `menu_t`'s own `lastOn`. */
export function makeMenu() {
  const on = {};
  for (const name of Object.keys(MENUS)) on[name] = 0;
  // `NewDef.lastOn` is the skill the game is on, so Escape-Enter-Enter restarts at the same skill.
  return { active: false, at: "main", on, binding: "", skullTics: SKULL_BLINK_TICS, skull: 0 };
}

/** `M_StartControlPanel`. It does NOT reopen an open menu, which is vanilla's own first line. */
export function startControlPanel(m) {
  if (m.active) return false;
  m.active = true;
  m.at = "main";
  m.binding = "";
  return true;
}

/** `M_ClearMenus`. */
export function clearMenus(m) {
  m.active = false;
  m.binding = "";
}

/**
 * `M_Responder`'s own vocabulary: which of the keys the menu reads this event is.
 *
 * Escape, Enter and Backspace arrive as BYTES here and not as keysyms -- 27, 10 and 127 -- because
 * `src/wm/terminal.mjs`'s `bytesForKey` turns them into bytes before `keysymForKey` is consulted,
 * and `src/abi.mjs`'s keysym table has no row for any of the three. That is the opposite of the
 * arrows, which have no byte. A program reading this as an example needs both halves.
 *
 * Enter is LINE FEED (10) and Backspace is DEL (127), both of which are that function's own choice
 * and neither of which is the obvious byte: 13 and 8 never arrive.
 */
export const MENU_BYTES = Object.freeze({ 27: "escape", 10: "enter", 127: "backspace" });
export const MENU_SYMS = Object.freeze({
  [WKEY_UP]: "up", [WKEY_DOWN]: "down", [WKEY_LEFT]: "left", [WKEY_RIGHT]: "right",
});

/** `{key, ch}` for one event: the named key the menu acts on, and the character for `alphaKey`
 *  matching. Exactly one of the two is set, or neither. */
export function menuKeyOf(ev) {
  const sym = keysymOf(ev);
  if (sym) return { key: MENU_SYMS[sym] || "", ch: "" };
  const bytes = keyBytesOf(ev);
  if (!bytes || !bytes.length) return { key: "", ch: "" };
  const named = MENU_BYTES[bytes[0]];
  if (named) return { key: named, ch: "" };
  return { key: "", ch: String.fromCharCode(bytes[0]).toLowerCase() };
}

/** The next row the cursor may land on, walking `by` and wrapping, skipping every `status` the
 *  cursor does not stop at. Vanilla's own do/while in `M_Responder`'s up and down branches. */
function nextItem(items, from, by) {
  let at = from;
  for (let i = 0; i < items.length; i += 1) {
    at = (at + by + items.length) % items.length;
    if (items[at].status !== ITEM_SKIP) return at;
  }
  return from;
}

/**
 * `M_Responder`. Returns what the caller must act on, and whether the key was taken.
 *
 * `took` is vanilla's own return value and it is load-bearing: a key the menu took MUST NOT also
 * reach `handleKey`, or Escape would open the menu and `w` would both move the cursor and walk the
 * player. A key it did not take falls through to the game exactly as before, which is the only
 * reason an open menu can still be closed by the window's own close button.
 *
 * A RELEASE IS NOT A KEY HERE. The window asks for releases (389) and every one of them carries the
 * same bytes as its press, so acting on both would move the cursor two rows per press and bind a
 * key twice. It is still TAKEN while the menu is up -- swallowing it is the whole reason the holds
 * are released on open.
 */
export function menuResponder(m, ev, ctx) {
  const released = ((ev.mods >>> 0) & WMOD_RELEASE) !== 0;
  const { key, ch } = menuKeyOf(ev);

  // The rebind prompt: `M_StartMessage(..., input)`, which takes the next key and nothing else.
  if (m.active && m.binding) {
    if (released) return { took: true };
    if (key === "escape") { m.binding = ""; return { took: true, said: "" }; }
    /* EVERY ANSWER HERE IS FORCED, and it is not a nicety: a key press into this prompt changes
     * nothing a reader can see except the page's own key column and this line, so with the messages
     * turned off a refused key reported NOTHING AT ALL. `M_ChangeMessages` sets the same flag for
     * the same reason. */
    const token = tokenOf(ev);
    if (!token) {
      return { took: true, said: "That key cannot be bound", force: true };
    }
    const action = m.binding;
    m.binding = "";
    const why = bindRefusal(ctx.binds, action, token);
    if (why) return { took: true, said: why, force: true };
    if (!bindTo(ctx.binds, action, token)) return { took: true };
    return {
      took: true, rebound: true, force: true,
      said: `${BIND_LABELS[action]}: ${keyLabel(token)}`,
    };
  }

  if (!m.active) {
    /* `if (key == KEY_ESCAPE) { M_StartControlPanel(); return true; }` -- the one key a closed menu
     * answers. A release is not it: Escape would then open the menu on the way down and close it
     * again on the way up, and the menu would never be visible for more than one frame. */
    if (key === "escape" && !released) {
      startControlPanel(m);
      return { took: true, opened: true };
    }
    return { took: false };
  }
  if (released) return { took: true };
  if (!key && !ch) return { took: true };

  const menu = MENUS[m.at];
  const items = menu.items(ctx);
  if (key === "escape") { clearMenus(m); return { took: true, closed: true }; }
  if (key === "backspace") {
    /* `closed` IS REPORTED when there is no page to go back to, and leaving it out was a trap: the
     * loop clears `paused` on `closed` and on nothing else, so Escape-then-Backspace shut the menu
     * and left the world stopped for ever, with every key falling through to a game that could not
     * tic. The only ways out were the quit key and guessing Escape twice. */
    if (menu.prev) { m.at = menu.prev; return { took: true }; }
    clearMenus(m);
    return { took: true, closed: true };
  }
  if (key === "up" || key === "down") {
    m.on[m.at] = nextItem(items, m.on[m.at], key === "up" ? -1 : 1);
    return { took: true };
  }
  const item = items[m.on[m.at]] || items[0];
  if (key === "left" || key === "right") {
    // Vanilla: the arrows reach a routine ONLY on a `status == 2` row. On any other row they are
    // swallowed, which is why the left arrow does not go back a menu.
    if (item && item.status === ITEM_ARROWS && item.act) {
      return { took: true, ...item.act(ctx, key === "left" ? 0 : 1) };
    }
    return { took: true };
  }
  if (key === "enter") return { took: true, ...choose(m, item, ctx) };
  if (ch) {
    /* `alphaKey`: the first row BELOW the cursor whose initial matches, then the first above it.
     * Vanilla jumps the cursor and does not act, so a reader who types `q` on the main menu has
     * selected Quit Game and not quit. */
    for (const pass of [[m.on[m.at] + 1, items.length], [0, m.on[m.at] + 1]]) {
      for (let i = pass[0]; i < pass[1]; i += 1) {
        if (items[i].status !== ITEM_SKIP && items[i].alpha === ch) {
          m.on[m.at] = i;
          return { took: true };
        }
      }
    }
  }
  return { took: true };
}

/**
 * What Enter on a row does. `M_Responder`'s `routine(itemOn)` branch, with this port's three row
 * kinds -- a submenu, a rebind prompt, and a routine -- rather than one function pointer.
 *
 * EXPORTED SO THE SLIDER BRANCH CAN BE SEPARATED FROM A COINCIDENCE. Mouse Sensitivity is row 1 of
 * its page, and `routine(1)` is what `M_Responder` passes a slider -- so passing the item index
 * instead gives the same answer today and no clause driving the real page can tell the two apart.
 * A control over a synthetic item at row 0 can.
 */
export function choose(m, item, ctx) {
  if (!item || item.status === ITEM_SKIP) return {};
  if (item.go) { m.at = item.go; return {}; }
  /* `bind` BEFORE `act`, and the order is the whole of how a modifier row works: it carries both,
   * so Enter opens the prompt for an ordinary key and the arrows reach `act` to cycle the four
   * modifiers. Testing `act` first would make Enter cycle and leave no way to bind a key there. */
  if (item.bind) { m.binding = item.bind; return {}; }
  /* `M_Responder`: "if (currentMenu->menuitems[itemOn].status == 2) { routine(1); }" -- a LITERAL
   * 1 for a slider row, and the item index only for the rest. Passing the index to both worked
   * today by coincidence, Mouse Sensitivity being row 1 of its page, and would have silently
   * started DECREMENTING the moment a row was added above it. */
  if (item.act) {
    return item.act(ctx, item.status === ITEM_ARROWS ? 1 : m.on[m.at]);
  }
  return {};
}

/** `skullAnimCounter`: the cursor flips every 8 tics. Driven by the MENU's own tic and not the
 *  world's, because the world does not tic while the menu is up -- a cursor keyed to `leveltime`
 *  would stop blinking exactly when it is the only thing on screen that could move. */
export function tickMenu(m) {
  if (!m.active) return;
  m.skullTics -= 1;
  if (m.skullTics > 0) return;
  m.skullTics = SKULL_BLINK_TICS;
  m.skull = 1 - m.skull;
}

/**
 * `M_Drawer`. Returns the pixels it wrote, so a clause can tell a drawn menu from a missing one --
 * an absent `M_SKULL1` draws nothing and leaves a menu with no cursor, which reads as a page that
 * does not respond rather than as a missing lump.
 */
export function drawMenu(r, m, ctx) {
  if (!m.active) return 0;
  const textH = fontHeight(r);
  /* Before anything is written, and over the whole view rather than a box behind the text: a box
   * would have to be sized from the widest row of whichever page is up, and a page whose backdrop
   * is one glyph narrow has a word hanging off the end of it. */
  dimView(r, MENU_DIM_ROW);

  /* `if (messageToPrint) { ... return; }` -- a prompt REPLACES the menu rather than sitting over
   * it, which is vanilla's own early return. Here that is the rebind prompt, and the return is
   * what stops a reader pressing a key into a page they can still see the cursor on. */
  if (m.binding) {
    const msg = `Press a key for ${BIND_LABELS[m.binding]}`;
    let drawn = writeCentred(r, Math.floor(HALF_H - textH), msg);
    drawn += writeCentred(r, Math.floor(HALF_H + textH), "Escape cancels");
    return drawn;
  }

  const menu = MENUS[m.at];
  const items = menu.items(ctx);
  let drawn = 0;
  if (menu.titlePatch) {
    drawn += blitPatch(r, uiPatch(r, menu.titlePatch), menu.titleX, menu.titleY);
  }
  if (menu.heading) drawn += writeCentred(r, menu.headingY, menu.heading);

  let y = menu.y;
  for (const item of items) {
    if (item.label) drawn += writeText(r, menu.x, y, item.label);
    // The binding, in its own column, which is the half of this page the reader opened it for.
    if (item.bind) {
      drawn += writeText(r, menu.keyX, y, ctx.binds[item.bind].map(keyLabel).join("  "));
    }
    if (item.slider) {
      /* `M_DrawOptions` puts the thermo on the line BELOW its label, which is what the empty row
       * in `OPTION_ITEMS` is for. The number goes beside it because the dot is scaled; see
       * `thermoDot`. */
      const value = ctx.settings[item.slider];
      drawn += drawThermo(r, menu.x, y + menu.lineHeight, THERM_WIDTH, thermoDot(value));
      drawn += writeText(r, menu.x + (THERM_WIDTH + 2) * 8, y + menu.lineHeight, String(value));
    }
    if (item.toggleOf) drawn += writeText(r, menu.keyX, y, item.toggleOf(ctx));
    y += menu.lineHeight;
  }

  const skull = uiPatch(r, SKULL_NAMES[m.skull]);
  drawn += blitPatch(r, skull, menu.x + SKULLXOFF,
    skullTop(menu.y + m.on[m.at] * menu.lineHeight, textH, skull));
  return drawn;
}

/* ---- the config file ------------------------------------------------------------------------
 *
 * `M_SaveDefaults` and `M_LoadDefaults`, over `m_misc.c`'s `defaults[]`.
 *
 * A rebind that does not survive the process is a control that looks live: the reader presses a
 * key, sees the page change, quits, and finds the table back where it was. Doom wrote `default.cfg`
 * on the way out of `I_Quit` and read it at startup, and that is exactly what this does -- which
 * also means an End Process, like a 1993 crash, loses the change.
 *
 * The grammar is `m_misc.c`'s: one `name value` row per setting, `#` comments and blanks ignored.
 * The one departure is that a key row's value is a LIST, because an action here can carry more than
 * one key where `key_up` carries exactly one scancode -- the defaults ship Doom's arrow beside the
 * WASD a reader expects. A rebind collapses the row to one key, so a file a reader has edited
 * through the menu looks like Doom's.
 */

/** Where it lives, and what it is called. `doom.cfg` rather than `default.cfg`, because
 *  `$XDG_CONFIG_HOME` is shared and `default.cfg` names no program. */
export const CONFIG_LEAF = "doom.cfg";
export const CONFIG_MODE = 0o644;
export const CONFIG_MAX = 8 * 1024;

/** This port's action names against `m_misc.c`'s own setting names, in one table read both ways.
 *  Two tables would be the drift this file's rules forbid; the file is a wire format. */
export const CONFIG_KEY_ROWS = Object.freeze({
  key_up: "forward",
  key_down: "back",
  key_left: "turnLeft",
  key_right: "turnRight",
  key_strafeleft: "strafeLeft",
  key_straferight: "strafeRight",
  key_use: "use",
  key_fire: "fire",
  // `m_misc.c`'s own two, which carry a MODIFIER token here rather than a scancode: a bare modifier
  // cannot be pressed on this ABI (393), so the value is `SHIFT`/`CTRL`/`ALT`/`META` or a key.
  key_speed: "run",
  key_strafe: "strafe",
  /* `key_quit` and `key_weapon1`-`7` are NOT vanilla's: it hardcodes `1`-`7` in `G_Responder` and
   * quits on `F10` through `M_Responder`, so neither is in `default.cfg` at all. The names are
   * Chocolate Doom's, whose setup tool made both rebindable for the same reason a reader asked for
   * it here. */
  key_quit: "quit",
  key_weapon1: "weapon1",
  key_weapon2: "weapon2",
  key_weapon3: "weapon3",
  key_weapon4: "weapon4",
  key_weapon5: "weapon5",
  key_weapon6: "weapon6",
  key_weapon7: "weapon7",
});

/** Whether a string is a token any key could produce. A file may say anything; `tokenOf` is the
 *  only thing that produces one, so this is its declared range. */
export function validToken(token) {
  if (Object.prototype.hasOwnProperty.call(KEY_TOKENS, token)) return true;
  if (Object.prototype.hasOwnProperty.call(ARROW_TOKENS, token)) return true;
  /* THE MODIFIERS, which this did not carry and the writer did: `key_speed SHIFT` went out and came
   * back "not understood", so the format's parse was not its inverse and every run reported a
   * config it could not read. The round-trip clause is what found it -- a reading that compares
   * `formatConfigText` against `parseConfigText` rather than either against a literal. */
  if (isModToken(token)) return true;
  if (token.length !== 1) return false;
  if (token >= "A" && token <= "Z") return false;   // `tokenOf` lower-cases; this is not its output
  return token >= "!" && token <= "~";
}

/** `M_SaveDefaults`. The declared inverse of `parseConfigText`. */
export function formatConfigText(binds, settings) {
  const out = ["# doom.cfg -- written by doom on exit, as M_SaveDefaults does."];
  for (const [name, action] of Object.entries(CONFIG_KEY_ROWS)) {
    out.push(`${name} ${(binds[action] || []).join(" ")}`);
  }
  out.push(`mouse_sensitivity ${settings.mouseSens}`);
  out.push(`show_messages ${settings.messages ? 1 : 0}`);
  // `use_mouse` is `m_misc.c`'s own row and its own name.
  out.push(`use_mouse ${settings.mouse ? 1 : 0}`);
  return `${out.join("\n")}\n`;
}

/**
 * `M_LoadDefaults`: `{binds, settings, why}` from the bytes of a config file.
 *
 * A ROW THAT DOES NOT PARSE IS NAMED, NOT DROPPED. `M_LoadDefaults` silently ignores anything it
 * does not recognise, which is the behaviour that makes a hand-edited file read as a file the
 * program ignored. `why` is non-empty exactly when something in the file was not used, and the
 * caller reports it -- a setting that failed to load and a setting nobody chose look identical
 * otherwise, which is `readScheme`'s own rule.
 */
export function parseConfigText(text) {
  const binds = makeBinds();
  const settings = { mouseSens: MOUSE_SENSITIVITY_DEFAULT, messages: true, mouse: true };
  const bad = [];
  for (const raw of String(text).split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const parts = line.split(/\s+/);
    const name = parts[0];
    const values = parts.slice(1);
    if (Object.prototype.hasOwnProperty.call(CONFIG_KEY_ROWS, name)) {
      const kept = values.filter(validToken);
      if (kept.length !== values.length) { bad.push(name); continue; }
      /* A FILE MAY ASK FOR WHAT THE MENU REFUSES, so the same rule runs here. A hand-edited
       * `key_fire x` would otherwise leave `x` on fire AND on quit, and `actionFor` answers
       * whichever row `Object.entries` reaches first -- a binding the page shows and the reader
       * cannot use, which is the one thing `bindRefusal` exists to stop. The row is refused whole
       * and named; the default stands. */
      const action = CONFIG_KEY_ROWS[name];
      if (kept.some((tk) => bindRefusal(binds, action, tk))) { bad.push(name); continue; }
      /* A ROW STILL ON ITS OLD DEFAULT TAKES THE NEW ONE, and nothing else does.
       *
       * `writeConfig` runs on every clean exit, so a reader who has played once has a file naming
       * every row — which means a row whose DEFAULT later grows a token would be pinned to the old
       * list for ever. That is not hypothetical: `use` gained `TAB` beside `e` so the shell's
       * on-screen pad could open a door (482), and a reader who had quit the game once would have
       * tapped Use and had nothing happen, while the manual and the constraint both said it worked.
       *
       * THE TEST IS A STRICT SUBSET AND IT HAS TO BE. Adopting whenever the stored row differs
       * would throw away a reader's own binding; adopting only when the stored row is contained in
       * the new default means the reader never edited this row away from a default — they have a
       * subset of what the program now ships, so the addition is the program's news and not a
       * change to their choice. A row a reader really did edit is a superset, an overlap or a
       * disjoint set, and every one of those is left exactly as written.
       *
       * Deleting a token FROM a default is therefore not expressible in the file, which is the one
       * cost and is stated rather than hidden: a reader who wants `use` on `e` alone rebinds it,
       * and the menu writes the row they chose. */
      const fallback = DEFAULT_BINDS[action] || [];
      const subsetOfDefault = kept.length > 0 && kept.length < fallback.length
        && kept.every((tk) => fallback.includes(tk));
      binds[action] = subsetOfDefault ? [...fallback] : kept;
      continue;
    }
    if (name === "mouse_sensitivity") {
      const n = Number(values[0]);
      if (!Number.isInteger(n) || n < 0 || n > MOUSE_SENS_MAX) { bad.push(name); continue; }
      settings.mouseSens = n;
      continue;
    }
    if (name === "show_messages" || name === "use_mouse") {
      if (values[0] !== "0" && values[0] !== "1") { bad.push(name); continue; }
      settings[name === "use_mouse" ? "mouse" : "messages"] = values[0] === "1";
      continue;
    }
    bad.push(name);
  }
  /* A row this file wrote and a row a reader deleted are not the same thing, and neither is an
   * action left with NO key: an empty `key_fire` is a file that says fire is unbound, which is a
   * table the menu can show and the reader cannot use. It is kept as written and reported. */
  const empty = BINDABLE.filter((a) => !binds[a].length);
  const why = [
    bad.length ? `${bad.join(" ")} not understood` : "",
    empty.length ? `${empty.join(" ")} bound to nothing` : "",
  ].filter(Boolean).join("; ");
  return { binds, settings, why };
}

/**
 * The config, read. An absent file is not an error -- nobody has chosen -- and every other errno
 * IS a `why`, which is `readScheme`'s rule for the same reason.
 *
 * `unInterrupted` for `readScheme`'s reason too: a signal pending at entry answers the FIRST
 * syscall with EINTR before it has read anything (325).
 */
export function readConfig(env, path) {
  const got = env.std.unInterrupted(() => env.std.readFileText(env, path, CONFIG_MAX));
  if (typeof got === "number") {
    const fresh = parseConfigText("");
    if (got === -ENOENT) return { ...fresh, fromFile: false, why: "" };
    return { ...fresh, fromFile: false, why: `${path}: ${env.std.errnoName(got)}` };
  }
  return { ...parseConfigText(got), fromFile: true };
}

/** The config, written. Returns 0 or a negative errno. `fsync` is what makes it survive a reload
 *  (constraint 23): a write is buffered, and a binding lost on reload is the whole of what this is
 *  for. */
export function writeConfig(env, path, binds, settings) {
  const fd = env.std.unInterrupted(
    () => env.fs.open(path, O_WRONLY | O_CREAT | O_TRUNC, CONFIG_MODE));
  if (fd < 0) return fd;
  try {
    const buf = env.std.bytes(formatConfigText(binds, settings));
    const w = env.fs.write(fd, buf);
    if (w < 0) return w;
    // `env.fs.write` already consumes short counts, so a short return is a sink that stopped taking
    // bytes rather than a partial call to finish -- `writePins`' reading of that case.
    if (w !== buf.length) return -EPERM;
    const synced = env.fs.fsync(fd);
    if (synced < 0) return synced;
  } finally {
    env.fs.close(fd);
  }
  return 0;
}

/**
 * `P_SetupLevel`'s half of a restart, over a renderer `R_Init` already built.
 *
 * The split is vanilla's own and it is the reason this is not `makeRenderer` again. `R_Init` reads
 * the palette, the colormap, the texture directory and the sprite definitions ONCE per run; only
 * the level, the things placed in it and the per-frame lists belong to a map. Rebuilding the whole
 * renderer would re-decode the WAD directory on every restart and throw away every cached texture,
 * which is a quarter of a second of work to produce a renderer identical in everything but its
 * caches.
 *
 * `placeThings` is re-run because the sectors a thing stands in are the new level's.
 */
export function retargetRenderer(r, level) {
  r.level = level;
  r.thingsBySector = placeThings(level);
  r.solid.length = 0;
  r.planes.length = 0;
  r.drawsegs.length = 0;
  r.vissprites.length = 0;
  r.seenSector.clear();
  r.stats = null;
  return r;
}

const round = (x, p) => Math.round(x * 10 ** p) / 10 ** p;

/* ---- §18 the intermission ---------------------------------------------------------------------
 *
 * `wi_stuff.c`: the screen between one level and the next, and the only place this program ever
 * tells a reader they FINISHED something.
 *
 * WHY IT EXISTS AT ALL, which is 473 and is the shape worth keeping. `world.exitRequested` was
 * written by `fireLine`'s exit verb and by §13's finale floor, and READ BY NOTHING -- three
 * mentions in the whole repository, all writes. So the switch at the end of every map set a flag
 * into a field no code consulted: the level could not be completed, at any skill, on any map, and
 * the engine raised nothing because a flag nobody reads is not an error. A reader walked to E1M1's
 * exit, pressed it, and stood in front of a wall that had just consumed its own one-shot. Giving
 * the flag ONE reader is the whole of the fix; everything else here is what the reader then needs
 * to see.
 *
 * WHAT IS NOT HERE. `WI_initDeathmatchStats`, `WI_initNetgameStats` and every `WIP*`/`WIBP*`
 * player-name patch: there is one player and no net game, so `scripts/trimwad.mjs` does not carry
 * that artwork and this does not carry the code that would draw it. The three-episode `WIMAP`
 * animations likewise reduce to episode one's, that being the only episode in the file.
 *
 * THE STATE MACHINE IS VANILLA'S AND THE PAUSES ARE LOAD-BEARING. `WI_updateStats` steps through
 * `sp_state` 2, 4, 6, 8 and 10, counting one figure up per step and holding `cnt_pause` between
 * them, and a port that filled every number in at once would show a finished page the instant the
 * level ended. The counting IS the feedback, which is why `accelerateStage` exists: a reader who
 * does not want to watch it presses a key and every figure jumps to its final value, exactly as
 * `WI_Ticker`'s own `acceleratestage` does.
 */

/**
 * `G_PlayerFinishLevel`: what a player CARRIES into the next level, and what they lose.
 *
 * Vanilla clears exactly two things -- `memset(p->powers, 0, ...)` and `memset(p->cards, 0, ...)`,
 * plus the three cosmetic counters -- AND NOTHING ELSE. Health, armour, armour class, every weapon
 * owned, every round of ammunition and the backpack all persist, which is the whole shape of
 * playing an episode: the arsenal is what a reader has earned.
 *
 * WITHOUT THIS THE ADVANCE WAS A REBIRTH. `restartAt` installs `spawnPlayer(lvl)`, which is a
 * literal fresh player -- 100 health, no armour, fist and pistol, 50 bullets -- so finishing E1M1
 * holding the shotgun with 180 armour handed E1M2 a reader with the pistol and nothing else. New
 * Game is `PST_REBORN` and wants exactly that; a level advance is not, and sharing one setup path
 * is what lost the arsenal. The two callers are told apart by this function and not by a second
 * copy of `P_SetupLevel`.
 *
 * The keys go because a card is one level's lock, and the powers go because a timed effect does not
 * survive the level that granted it. Both are `memset` in the original.
 */
export function carryPlayerInto(fresh, from) {
  if (!from) return fresh;
  fresh.health = from.health;
  fresh.armor = from.armor;
  fresh.armorClass = from.armorClass;
  fresh.weapon = from.weapon;
  fresh.weapons = from.weapons.slice();
  fresh.ammo = { ...from.ammo };
  fresh.backpack = from.backpack;
  // Cleared, both of them, which is the half that IS in `G_PlayerFinishLevel`.
  fresh.powers = {};
  fresh.keys = { blue: false, yellow: false, red: false };
  return fresh;
}

/**
 * Episode one's par times in seconds, from `g_game.c`'s `pars[1][10]`.
 *
 * Transcribed, not derived: a par time is a designer's figure and there is nothing in a map to
 * compute it from. Index 0 of the original is a placeholder, because vanilla indexes by map NUMBER
 * where this indexes by map INDEX -- so E1M1's 30 is at `[0]` here and at `pars[1][1]` there.
 */
export const PAR_TIMES = Object.freeze([30, 75, 120, 90, 90, 165, 180, 180, 165]);

/** `wi_stuff.c`'s own screen geometry, every figure a literal there. */
export const SP_STATSX = 50;
export const SP_STATSY = 50;
export const SP_TIMEX = 16;
export const SP_TIMEY = H - 32;
export const WI_TITLEY = 2;

/**
 * The single-player stat rows' pitch, DERIVED from the digit font as `WI_drawStats` derives it.
 *
 * `lh = (3 * SHORT(num[0]->height)) / 2`, which on the shipped WAD's 15-pixel `WINUM0` is 22. This
 * was `WI_SPACINGY = 33` -- a real `wi_stuff.c` constant, and the wrong one: 33 is the pitch of the
 * NET-GAME stats table, which this port has no code for. The block sat 22 px lower and looser than
 * the original's, with ITEMS at 83 and SECRET at 116 where vanilla has 72 and 94.
 *
 * It takes the renderer because the figure is a property of the WAD's font and not of the port, and
 * a reader who points `-w` at an IWAD with a differently-sized digit gets that IWAD's spacing.
 */
export function statLineHeight(r) {
  const num = uiPatch(r, "WINUM0");
  return num ? Math.floor((3 * num.h) / 2) : 22;
}

/** `WI_Ticker`'s pause between one counted figure and the next, and the step each takes per tic. */
export const WI_PAUSE_TICS = TICRATE;
export const WI_COUNT_STEP = 2;
export const WI_TIME_STEP = 3;

/**
 * Where episode one's "you are here" pointer sits for each map, from `lnodes[0]`.
 *
 * These are positions on `WIMAP0` and are not recoverable from anything else -- the background is
 * a picture, so the only record of where level 3 is on it is this table.
 */
export const LEVEL_NODES = Object.freeze([
  Object.freeze({ x: 185, y: 164 }), Object.freeze({ x: 148, y: 143 }),
  Object.freeze({ x: 69, y: 122 }), Object.freeze({ x: 209, y: 102 }),
  Object.freeze({ x: 116, y: 89 }), Object.freeze({ x: 166, y: 55 }),
  Object.freeze({ x: 71, y: 56 }), Object.freeze({ x: 135, y: 29 }),
  Object.freeze({ x: 71, y: 24 }),
]);

/**
 * Episode one's ten background animations, from `epsd0animinfo`.
 *
 * Every row is `ANIM_ALWAYS` with three frames and a period of `TICRATE/3`, so the shape is a
 * rectangle and `scripts/trimwad.mjs` derives the lump names from it rather than listing them. The
 * POSITIONS are the part that cannot be derived, exactly as `LEVEL_NODES` cannot.
 */
export const WI_ANIM_PERIOD = Math.floor(TICRATE / 3);
export const WI_ANIM_FRAMES = 3;
export const WI_ANIMS = Object.freeze([
  Object.freeze({ x: 224, y: 104 }), Object.freeze({ x: 184, y: 160 }),
  Object.freeze({ x: 112, y: 136 }), Object.freeze({ x: 72, y: 112 }),
  Object.freeze({ x: 88, y: 96 }), Object.freeze({ x: 64, y: 48 }),
  Object.freeze({ x: 192, y: 40 }), Object.freeze({ x: 136, y: 16 }),
  Object.freeze({ x: 80, y: 16 }), Object.freeze({ x: 64, y: 24 }),
]);

/** Which map index a lump name is, or -1. `E1M3` is index 2; anything else has no node and no par. */
export function mapIndexOf(name) {
  const m = /^E1M([1-9])$/.exec(String(name).toUpperCase());
  return m ? Number(m[1]) - 1 : -1;
}

/** The lump name of a map index, the inverse of `mapIndexOf` over 0..8. */
export function mapNameOf(index) {
  return index >= 0 && index < PAR_TIMES.length ? `E1M${index + 1}` : null;
}

/**
 * How many of this level's things count towards KILLS and ITEMS.
 *
 * `P_SpawnMapThing` counts `MF_COUNTKILL` into `totalkills` and `MF_COUNTITEM` into `totalitems`
 * AS IT SPAWNS, so the denominators are properties of the spawn and not of the map file: a thing
 * the skill filtered out was never spawned and is not in either total. That is why the kills figure
 * is read off `world.mobjs` -- the list `spawnMobjs` actually built at this skill -- and not off
 * `level.things`, which would count the monsters an easy skill leaves out and report a level
 * emptied of every monster present as 60%.
 *
 * Items have no such list, every count-item being a `level.things` entry `touchThings` walks, so
 * the `absent` flag that filtering sets is tested here directly. The two halves read from two
 * places because the engine keeps them in two places, and a single pass over `level.things` for
 * both would get the kills wrong.
 */
export function levelTotals(world, level) {
  let items = 0;
  for (const th of level.things) {
    if (th.absent) continue;
    const row = PICKUPS[th.type];
    if (row && row.countItem) items += 1;
  }
  /* `MF_COUNTKILL` AND NOT `world.mobjs.length`, which is 473's own warning arriving on the kills
   * half of the same screen. `spawnMobjs` spawns everything with a `MONSTERS` row, and the EXPLODING
   * BARREL has one -- it stands, takes damage, and runs a death chain -- so a bare list length
   * counts barrels as monsters. Measured on the shipped WAD: E1M1 answers 51 against 29 countkill
   * monsters and 22 barrels, E1M3 110 against 97 and 13, E1M7 225 against 209 and 16. A reader who
   * killed all 29 monsters on E1M1 and left the barrels standing was told 56%.
   *
   * `mon: false` is the flag's own spelling in `MONSTERS` and is already what `spawnMobjs` reads to
   * decide what is not a monster, so this asks the existing field rather than adding a second one
   * that says the same thing. */
  let kills = 0;
  for (const mo of world.mobjs) if (countsAsKill(mo)) kills += 1;
  return { kills, items, secrets: world.totalSecrets };
}

/** `MF_COUNTKILL`: a thing whose death counts towards the level's KILLS. A barrel's does not. */
export function countsAsKill(mo) {
  const info = mo.info || MONSTERS[mo.type];
  return Boolean(info) && info.mon !== false;
}

/** A percentage, floored, with a zero denominator reading 100 as `WI_drawStats` does. */
function percent(have, total) {
  return total <= 0 ? 100 : Math.floor((have * 100) / total);
}

/**
 * `WI_Start` / `WI_initStats`: the screen's whole state, built when the level ends.
 *
 * `last` and `next` are map INDICES and `next` may be past the end of the episode -- E1M8's exit
 * has nowhere to go, and `mapNameOf` answers null there, which is what `finale` means. The counters
 * all start at -1 and not at 0, because `WI_updateStats` tests `cnt_kills < 0` to mean "this figure
 * has not begun counting" and a 0 would be indistinguishable from a level with nothing killed.
 */
export function startIntermission(world, level, mapName, levelTics, secret = false) {
  const last = mapIndexOf(mapName);
  const totals = levelTotals(world, level);
  /**
   * `G_DoCompleted`'s routing, which is THREE SPECIAL CASES and not a sequence.
   *
   *   - a secret exit goes to E1M9: `if (secretexit) wminfo.next = 8;`
   *   - E1M9's own exit returns to E1M4, which vanilla hard-codes per episode:
   *     `else if (gamemap == 9) switch (gameepisode) { case 1: wminfo.next = 3; }`
   *   - **E1M8 ENDS THE EPISODE**: `case 8: gameaction = ga_victory; return;`, taken before
   *     `wminfo.next` is ever assigned. So E1M8 has no next map, and E1M9 is reachable ONLY through
   *     E1M3's secret exit.
   *
   * The third was `last + 1` here at first, which sends E1M8's exit to E1M9 -- a plausible sequence
   * and the wrong one, and reachable: E1M8 is the one map in the episode with no exit LINE, its
   * exit being §13's finale floor, so the route would have been taken by a reader who finished the
   * episode and been handed the secret level as if it were next.
   */
  /* A MAP THIS TABLE CANNOT PLACE HAS NO NEXT MAP, and it must not fall through to `last + 1`.
   *
   * `mapIndexOf` matches `E1M1` to `E1M9` and answers -1 for everything else, so E2M1 arrived here
   * with `last` -1 and `last + 1` is 0 -- which is E1M1. Finishing episode two's first map dropped
   * the reader into episode ONE, with a correct-looking screen: par 0, no level-name patch, and the
   * wrong episode's world map behind it. Reachable, because `-w` is a documented flag and the full
   * Freedoom IWAD with all four episodes sits in this repository at `src/share/freedoom/`.
   *
   * The honest answer is that this port routes episode one and nothing else: `PAR_TIMES`,
   * `LEVEL_NODES`, `WI_ANIMS` and the `WILV0*`/`WIMAP0` lumps the trim carries are all episode
   * one's. So an unplaceable map ends the run and says so, rather than being routed into a
   * different episode. */
  const next = last < 0 ? PAR_TIMES.length
    : secret ? 8
      : last === 8 ? 3
        : last === 7 ? PAR_TIMES.length
          : last + 1;
  return {
    last,
    next,
    secret,
    kills: world.killCount || 0,
    items: world.itemsTaken || 0,
    secrets: world.secrets || 0,
    totals,
    time: Math.floor(levelTics / TICRATE),
    par: last >= 0 ? PAR_TIMES[last] : 0,
    // `cnt_*`, every one of them below zero until its own step begins.
    cntKills: -1, cntItems: -1, cntSecret: -1, cntTime: -1, cntPar: -1,
    spState: 1,
    pause: WI_PAUSE_TICS,
    accelerate: false,
    tics: 0,
    bcnt: 0,
    // `ShowNextLoc`, which is the second page: the map with the pointer on the next level.
    showNextLoc: false,
    done: false,
  };
}

/** `WI_Ticker`'s accelerate: the reader pressed something, so every figure jumps to its end. */
export function accelerateIntermission(wi) {
  if (!wi || wi.done) return false;
  wi.accelerate = true;
  return true;
}

/**
 * `WI_updateStats`, one tic.
 *
 * The five figures count up in order with a pause between each, and `accelerate` short-circuits the
 * lot. `spState` is vanilla's odd/even ladder: an odd state is a pause and the even one above it is
 * the figure counting, which is why the increments are by two.
 */
export function tickIntermission(wi) {
  if (!wi || wi.done) return wi;
  wi.tics += 1;
  wi.bcnt += 1;

  if (wi.showNextLoc) {
    /* `WI_updateShowNextLoc`: hold the map up for a while, then end. A press ends it early, which
     * is the same `accelerate` the counting page uses. */
    if (wi.accelerate || wi.tics > WI_PAUSE_TICS * 2) wi.done = true;
    return wi;
  }

  const target = {
    kills: percent(wi.kills, wi.totals.kills),
    items: percent(wi.items, wi.totals.items),
    secret: percent(wi.secrets, wi.totals.secrets),
  };

  if (wi.accelerate && wi.spState !== 10) {
    // Every figure to its final value at once, and straight to the last pause.
    wi.cntKills = target.kills;
    wi.cntItems = target.items;
    wi.cntSecret = target.secret;
    wi.cntTime = wi.time;
    wi.cntPar = wi.par;
    wi.spState = 10;
    wi.accelerate = false;
    return wi;
  }

  if (wi.spState === 2) {
    if (wi.cntKills < 0) wi.cntKills = 0;
    wi.cntKills += WI_COUNT_STEP;
    if (wi.cntKills >= target.kills) { wi.cntKills = target.kills; wi.spState += 1; }
  } else if (wi.spState === 4) {
    if (wi.cntItems < 0) wi.cntItems = 0;
    wi.cntItems += WI_COUNT_STEP;
    if (wi.cntItems >= target.items) { wi.cntItems = target.items; wi.spState += 1; }
  } else if (wi.spState === 6) {
    if (wi.cntSecret < 0) wi.cntSecret = 0;
    wi.cntSecret += WI_COUNT_STEP;
    if (wi.cntSecret >= target.secret) { wi.cntSecret = target.secret; wi.spState += 1; }
  } else if (wi.spState === 8) {
    if (wi.cntTime < 0) { wi.cntTime = 0; wi.cntPar = 0; }
    wi.cntTime += WI_TIME_STEP;
    wi.cntPar += WI_TIME_STEP;
    if (wi.cntTime >= wi.time) wi.cntTime = wi.time;
    if (wi.cntPar >= wi.par) wi.cntPar = wi.par;
    if (wi.cntTime >= wi.time && wi.cntPar >= wi.par) wi.spState += 1;
  } else if (wi.spState === 10) {
    /* The last pause. Vanilla leaves `StatCount` only on a press, so the finished page waits
     * indefinitely: a reader who looked away does not lose the figures. */
    if (wi.accelerate) {
      wi.accelerate = false;
      if (mapNameOf(wi.next) === null) wi.done = true;
      else { wi.showNextLoc = true; wi.tics = 0; }
    }
  } else {
    // An odd state is a pause; when it runs out the figure above it starts counting.
    wi.pause -= 1;
    if (wi.pause <= 0) { wi.spState += 1; wi.pause = WI_PAUSE_TICS; }
  }
  return wi;
}

/** `WI_drawPercent`: the number right-aligned to end at `x`, then the percent sign at `x`. */
function drawPercent(r, x, y, value) {
  if (value < 0) return 0;
  let drawn = blitPatch(r, uiPatch(r, "WIPCNT"), x, y);
  drawn += drawNumber(r, value, x, y, "WINUM");
  return drawn;
}

/**
 * `WI_drawTime`: hours, minutes and seconds, right-aligned to end at `x`.
 *
 * Vanilla's own shape, including the three details a rewrite loses.
 *
 * A time over an hour is not drawn as a number at all -- it draws `WISUCKS`, which is the joke and
 * is also why that lump is carried. It is placed at `x - sucks->width` and the width is READ, not
 * spelled: the patch is 56 wide on the shipped WAD and a literal 48 puts it 8 px right of where the
 * original has it, which on the TIME field runs it past the centre line.
 *
 * `WI_drawNum(x, y, n, 2)` is TWO DIGITS, zero-padded, which is not `drawNumber`'s behaviour and is
 * the whole reason this does not call it. A minutes field drawn unpadded renders 1:05 as "1:5", and
 * the advance arithmetic depends on the width being fixed: the next field starts two digits left of
 * this one whatever this one's value is.
 *
 * AND THE FIRST COLON IS UNCONDITIONAL. The test is `if (div==60 || t/div)`, and `div` is 60 on the
 * first pass through, so vanilla always draws at least one -- a 30-second par renders ":30" and not
 * "30". Testing only `t/div` drops it, which is what this did first, and the comment then claimed
 * the opposite of the source it cites. The `x` step happens before the test either way, so the
 * number's own position does not depend on it.
 */
function drawTime(r, x, y, t) {
  if (t < 0) return 0;
  if (t > 61 * 59) {
    const sucks = uiPatch(r, "WISUCKS");
    return sucks ? blitPatch(r, sucks, x - sucks.w, y) : 0;
  }
  let drawn = 0;
  let at = x;
  let div = 1;
  do {
    const n = Math.floor(t / div) % 60;
    drawn += drawPaddedNumber(r, n, at, y, 2);
    const num = uiPatch(r, "WINUM0");
    at -= num ? num.w * 2 : 0;
    div *= 60;
    if (div === 60 || Math.floor(t / div) > 0) {
      const colon = uiPatch(r, "WICOLON");
      if (colon) { at -= colon.w; drawn += blitPatch(r, colon, at, y); }
    }
  } while (Math.floor(t / div) > 0);
  return drawn;
}

/** `WI_drawNum` with a digit count: right-aligned to end at `x`, zero-padded to `digits`. */
function drawPaddedNumber(r, value, x, y, digits) {
  const text = String(Math.max(0, value | 0)).padStart(digits, "0");
  let at = x;
  let drawn = 0;
  for (let i = text.length - 1; i >= 0; i -= 1) {
    const glyph = uiPatch(r, `WINUM${text[i]}`);
    if (!glyph) break;
    at -= glyph.w;
    drawn += blitPatch(r, glyph, at, y);
  }
  return drawn;
}

/** `WI_drawLF`: the finished level's name, and "finished" under it. */
function drawLevelFinished(r, wi) {
  let drawn = 0;
  let y = WI_TITLEY;
  const name = wi.last >= 0 ? uiPatch(r, `WILV0${wi.last}`) : null;
  if (name) {
    drawn += blitPatch(r, name, Math.floor((W - name.w) / 2), y);
    y += Math.floor((5 * name.h) / 4);
  }
  const fin = uiPatch(r, "WIF");
  if (fin) drawn += blitPatch(r, fin, Math.floor((W - fin.w) / 2), y);
  return drawn;
}

/** `WI_drawEL`: "entering", and the next level's name under it. */
function drawEnteringLevel(r, wi) {
  let drawn = 0;
  let y = WI_TITLEY;
  const ent = uiPatch(r, "WIENTER");
  if (ent) {
    drawn += blitPatch(r, ent, Math.floor((W - ent.w) / 2), y);
    y += Math.floor((5 * ent.h) / 4);
  }
  const name = uiPatch(r, `WILV0${wi.next}`);
  if (name) drawn += blitPatch(r, name, Math.floor((W - name.w) / 2), y);
  return drawn;
}

/** `WI_drawOnLnode`: a patch centred on a level's node, used for the splat and the pointer. */
function drawOnLevelNode(r, index, patch) {
  if (!patch || index < 0 || index >= LEVEL_NODES.length) return 0;
  const n = LEVEL_NODES[index];
  return blitPatch(r, patch, n.x, n.y);
}

/**
 * `WI_drawAnimatedBack` plus `WI_drawShowNextLoc`'s splats and pointer.
 *
 * The pointer BLINKS, and the blink is not decoration: it is the one thing separating the level a
 * reader has just left from the one they are going to, both of which carry a mark on the same map.
 *
 * NONE OF IT DRAWS ON THE SHIPPED WAD, and that is the data and not this function. Freedoom's
 * `WISPLAT`, `WIURH0`, `WIURH1` and all thirty `WIA0*` frames are 1x1 patches with zero opaque
 * pixels -- its world map is one static picture -- so every `blitPatch` here writes nothing and
 * `drawIntermission`'s pixel count is `WIMAP0`'s alone. `scripts/trimwad.mjs` counts them and says
 * so on every run, and `src/share/doom/PROVENANCE.txt` carries the figure.
 *
 * It is written out in full rather than stubbed for two reasons. A reader who points `-w` at id's
 * own IWAD gets the marks and the animation with no code change; and a clause asserting "the next
 * level is pointed at" over this WAD would be asserting zero and would pass over a function that
 * had been deleted. What the second page actually tells a reader on this data is the `WIENTER`
 * heading and the level name under it, which is `drawEnteringLevel` and is not empty.
 */
function drawWorldMap(r, wi) {
  let drawn = 0;
  const frame = Math.floor(wi.bcnt / WI_ANIM_PERIOD) % WI_ANIM_FRAMES;
  for (let a = 0; a < WI_ANIMS.length; a += 1) {
    const nm = `WIA0${String(a).padStart(2, "0")}${String(frame).padStart(2, "0")}`;
    const p = uiPatch(r, nm);
    if (p) drawn += blitPatch(r, p, WI_ANIMS[a].x, WI_ANIMS[a].y);
  }
  if (!wi.showNextLoc) return drawn;
  // Every level up to and including the one just finished wears a splat.
  const splat = uiPatch(r, "WISPLAT");
  for (let i = 0; i <= wi.last; i += 1) drawn += drawOnLevelNode(r, i, splat);
  /* `WI_drawShowNextLoc`'s own blink: the pointer is up for half of each `TICRATE`-long cycle. A
   * steady pointer is the defect this hides -- two marked levels and nothing saying which is next. */
  if ((wi.bcnt % TICRATE) < Math.floor(TICRATE / 2)) {
    drawn += drawOnLevelNode(r, wi.next, uiPatch(r, "WIURH0"));
  }
  return drawn;
}

/**
 * `WI_Drawer`: the whole screen, over `WIMAP0` and never over the view.
 *
 * `D_Display` draws `WI_Drawer()` INSTEAD of `R_RenderPlayerView` -- the intermission is a
 * gamestate and not an overlay -- so this fills the frame itself. The background is blitted rather
 * than the frame being cleared, `WIMAP0` being a full 320x200 patch; a port that cleared first and
 * blitted second would pay for every pixel twice.
 */
export function drawIntermission(r, wi) {
  if (!wi) return 0;
  let drawn = 0;
  const back = uiPatch(r, "WIMAP0");
  if (back) drawn += blitPatch(r, back, 0, 0);
  drawn += drawWorldMap(r, wi);

  if (wi.showNextLoc) {
    drawn += drawEnteringLevel(r, wi);
    return drawn;
  }

  drawn += drawLevelFinished(r, wi);

  const lh = statLineHeight(r);
  const kills = uiPatch(r, "WIOSTK");
  const items = uiPatch(r, "WIOSTI");
  const scrt = uiPatch(r, "WISCRT2");
  if (kills) drawn += blitPatch(r, kills, SP_STATSX, SP_STATSY);
  drawn += drawPercent(r, W - SP_STATSX, SP_STATSY, wi.cntKills);
  if (items) drawn += blitPatch(r, items, SP_STATSX, SP_STATSY + lh);
  drawn += drawPercent(r, W - SP_STATSX, SP_STATSY + lh, wi.cntItems);
  if (scrt) drawn += blitPatch(r, scrt, SP_STATSX, SP_STATSY + 2 * lh);
  drawn += drawPercent(r, W - SP_STATSX, SP_STATSY + 2 * lh, wi.cntSecret);

  const time = uiPatch(r, "WITIME");
  const par = uiPatch(r, "WIPAR");
  if (time) drawn += blitPatch(r, time, SP_TIMEX, SP_TIMEY);
  drawn += drawTime(r, HALF_W - SP_TIMEX, SP_TIMEY, wi.cntTime);
  if (par) drawn += blitPatch(r, par, HALF_W + SP_TIMEX, SP_TIMEY);
  drawn += drawTime(r, W - SP_TIMEX, SP_TIMEY, wi.cntPar);
  return drawn;
}

export async function run(env) {
  const std = env.std;
  const got = std.getopt((env.argv || []).slice(1), "w:m:f:s:c:n:k:M:");
  if (got.bad) return { exit: std.complain(env, NAME, got.bad, got.why, std.EXIT_USAGE) };
  if (got.operands.length) {
    return {
      exit: std.complain(env, NAME, got.operands[0], "doom takes no operands", std.EXIT_USAGE),
    };
  }

  const wadPath = got.flags.w === undefined ? WAD_PATH : got.flags.w;
  /* `let`, because §18's intermission advances to the next map: finishing E1M1 makes E1M2 the map
   * this run is on, so the name is state and not an argument once the exit has been pressed. The
   * one `-m` the reader gave is where the run STARTS. */
  let mapName = got.flags.m === undefined ? "E1M1" : String(got.flags.m).toUpperCase();
  const interval = got.flags.f === undefined
    ? INTERVAL_MS_DEFAULT : std.wholeNumber(got.flags.f);
  if (interval === null || interval < 0) {
    return { exit: std.complain(env, NAME, got.flags.f, "not a frame interval in ms",
                                std.EXIT_USAGE) };
  }
  const strips = got.flags.s === undefined ? STRIPS : std.wholeNumber(got.flags.s);
  if (strips === null || strips < 1 || H % strips !== 0) {
    return { exit: std.complain(env, NAME, got.flags.s,
                                `wants a positive divisor of ${H}`, std.EXIT_USAGE) };
  }
  const ceiling = got.flags.c === undefined ? CEILING_MS : std.wholeNumber(got.flags.c);
  /* `-k` is the skill, 0 to 4, defaulting to Hurt Me Plenty as the menu does. It decides which
   * monsters the map places at all (`P_SpawnMapThing`), which is why E1M1 goes from 29 things at
   * the default to 46 at Ultra-Violence. */
  /* `let`, because §17's New Game chooses one: `M_ChooseSkill` is `G_DeferedInitNew(skill, ...)`
   * and the skill decides what the map SPAWNS, so it is an input to the restart and not a
   * constant of the run. */
  let skill = got.flags.k === undefined
    ? SKILL_DEFAULT
    : Math.max(0, Math.min(SKILL.NIGHTMARE, std.wholeNumber(got.flags.k)));
  /* `-M` is the mouse sensitivity, as Doom's own config has. The default is this port's and not
   * the original's: a pointer event is in CSS pixels where `mouse_x` was in mickeys, and the
   * remaining gap is the mouse's own counts per inch, which no API publishes. */
  const mouseSens = got.flags.M === undefined
    ? MOUSE_SENSITIVITY_DEFAULT : std.wholeNumber(got.flags.M);
  /* The range is checked because §17's slider has one. Without this `-M abc` is `null`, which
   * `mouseTurnPerPx` adds 5 to and turns into a silent sensitivity of zero -- a mouse that reaches
   * the program and does not move the player, which is exactly the failure 393 was about. */
  if (mouseSens === null || mouseSens < 0 || mouseSens > MOUSE_SENS_MAX) {
    return { exit: std.complain(env, NAME, got.flags.M,
                                `wants 0 to ${MOUSE_SENS_MAX}`, std.EXIT_USAGE) };
  }
  if (ceiling === null || ceiling <= 0) {
    return { exit: std.complain(env, NAME, `-c ${got.flags.c}`, "wants a positive number of ms",
                                std.EXIT_USAGE) };
  }
  const maxFrames = got.flags.n === undefined ? 0 : std.wholeNumber(got.flags.n);
  if (maxFrames === null || maxFrames < 0) {
    return { exit: std.complain(env, NAME, got.flags.n, "not a frame count", std.EXIT_USAGE) };
  }

  /* `M_LoadDefaults` runs before `M_CheckParm`, so a file beats the built-in default and a command
   * line beats the file. `sessionDir` resolves where: on a volume with no session tree that is the
   * read-only base, and the write at exit is refused EROFS there rather than landing somewhere
   * else -- which is `configPathFor`'s own rule and why the directory is not spelled here. */
  const cfgPath = std.configPathFor(std.sessionDir(env).dir, CONFIG_LEAF);
  const cfg = readConfig(env, cfgPath);
  const binds = cfg.binds;
  const settings = cfg.settings;
  if (got.flags.M !== undefined) settings.mouseSens = mouseSens;
  setMouseSensitivity(settings.mouseSens);

  const account = {
    program: NAME, wad: wadPath, map: mapName, strips, interval, ceilingMs: ceiling,
    skill, mouseSens: settings.mouseSens,
    /* §17's own counters. `menuKeys` against `keys` is what says the menu SWALLOWED what it took --
     * before `took` was honoured, Escape opened the menu and `w` both moved the cursor and walked
     * the player, and `keys` alone is identical in both worlds. `pausedTics` is the figure that
     * separates a paused game from a stopped one: a paused frame is still drawn, so `frames` goes
     * on rising and `tics` does not. */
    menuOpens: 0, menuKeys: 0, menuPixels: 0, pausedFrames: 0, rebinds: 0, restarts: 0,
    /* §18's own counters (473). `levelsFinished` is the figure that separates a level COMPLETED
     * from a level merely played, and before the intermission existed it could only ever have been
     * zero -- the exit switch set a flag nothing read. `intermissionFrames` against
     * `intermissionPixels` is the pair that tells a drawn screen from a state nobody drew: a
     * missing `WIMAP0` leaves the frame showing the last view with the counters over it, which
     * reads as a deliberate overlay rather than as absent artwork. `intermissionKeys` is what says
     * the accelerate is reachable at all. */
    levelsFinished: 0, secretExits: 0,
    intermissionFrames: 0, intermissionPixels: 0, intermissionKeys: 0,
    configRead: cfg.fromFile ? 1 : 0, configWrote: 0, configWhy: cfg.why,
    bytes: 0, lumps: 0, lines: 0, sectors: 0, things: 0, subsectors: 0, nodes: 0,
    frames: 0, ms: 0, fps: 0, meanMs: 0, p95Ms: 0, maxMs: 0,
    renderMs: 0, callMs: 0, sleepMs: 0, lateFrames: 0,
    segs: 0, planes: 0, wallPixels: 0, planePixels: 0, spritePixels: 0, sprites: 0,
    missingFlats: 0, planeSpanClobbers: 0,
    /* How many subsectors the descent drew, summed over every frame — NOT `subsectors`, which is
     * how many the map HAS. The two differ by a factor of the frame count and a reader comparing
     * them would be comparing a total to a size. It is the one figure that says the BSP walk
     * happened at all: a renderer that drew the player's own subsector and stopped produces a
     * plausible picture of one room, and every other count here survives that. */
    subsDrawn: 0,
    startX: 0, startY: 0, startAng: 0, camX: 0, camY: 0, camAng: 0,
    keys: 0, unknownKeys: 0, moves: 0, slides: 0, refusedMoves: 0, uses: 0, usesFired: 0,
    crossed: 0, tics: 0, thinkersPeak: 0, resizes: 0, refusals: 0,
    /* The vertical half (431). `playerFallTics` is the one figure that separates a player who
     * FELL off a ledge from one who was put at the bottom of it: before `P_ZMovement` existed both
     * read the same on every other count, the arrival being instantaneous. */
    playerFallTics: 0, playerLandings: 0, thrustsRefusedInTheAir: 0,
    /* The eye's half (433), counted apart from the body's. `viewStepUps` and `viewSquats` are the
     * two events `zMovement` reports and `calcHeight` eases, and `viewBobPeak` is the walk cycle's
     * own amplitude -- which is zero for a player who never moved and for a port with no bob at
     * all, so it is the one reading that separates those two. */
    viewStepUps: 0, viewSquats: 0, viewBobPeak: 0,
    gunSwayPeak: 0,
    /* The controls, counted apart from each other so a dead one is visible as a zero. `runSteps`
     * and `strafeSteps` are the two modifiers constraint 393 is about, and `pointers` against
     * `mouseTurns` separates "the mouse reaches this program" from "the mouse moves the player":
     * before 393 the first was already true and the second never was. */
    pointers: 0, mouseTurns: 0, runSteps: 0, strafeSteps: 0, fires: 0, weaponSwitches: 0,
    /* `pickupsRefused` is not a failure count. Doom leaves an item a player cannot use on the
     * floor, so a stimpack at full health is a refusal that is CORRECT, and the two are counted
     * apart because an engine that always collects looks identical on `pickups` alone. */
    pickups: 0, pickupsRefused: 0, powerups: 0,
    // Damage the FLOOR did, counted apart from a monster's: a reader losing health in an empty
    // room needs the two to be separable (413).
    floorDamage: 0,
    health: 0, armor: 0, weapon: 0, bullets: 0, keysHeld: 0,
    /* The fight. `dryFires` is a pull with no ammunition, counted apart from `fires` because a gun
     * that clicks and a gun that shoots are the same gesture and only the counter tells them
     * apart. `monstersWoke` against `monstersKilled` is the pair that says whether the level
     * fought back or merely stood there. */
    /* `repeats` against `thrusts` is what says the hold is working: a repeat is a key event the
     * platform sent, a thrust is a tic the player accelerated for, and before §14 the two were
     * equal because a press moved the player exactly once. */
    thrusts: 0, repeats: 0, releases: 0, holdTics: 0, gunPixels: 0, barPixels: 0,
    dryFires: 0, shots: 0, shotHits: 0, monstersWoke: 0, monstersKilled: 0, monsterHits: 0,
    damageTaken: 0, died: 0,
    why: "", holdWhy: "",
  };

  const raw = std.readFileBytes(env, wadPath);
  if (typeof raw === "number") {
    account.why = `${wadPath}: ${std.errnoName(raw)}`;
    return { exit: std.complain(env, NAME, wadPath, std.errnoName(raw), 1), ...account };
  }
  account.bytes = raw.length;

  let wad = null, level = null, r = null, world = null, player = null;
  try {
    wad = parseWad(raw);
    account.lumps = wad.count;
    level = readLevel(wad, mapName);
    r = makeRenderer(wad, level);
    world = makeWorld(level, skill);
    player = spawnPlayer(level);
    /* The monsters read the player through the world. Attached rather than an argument to
     * `makeWorld`, because the world is built before the player is spawned and a world with a
     * half-built player in it is the shape that invites reading a field before it exists. */
    world.player = player;
  } catch (e) {
    account.why = String(e && e.message ? e.message : e);
    return { exit: std.complain(env, NAME, wadPath, account.why, 1), ...account };
  }
  if (player.sector < 0) {
    account.why = `${mapName}: the player start is outside every sector`;
    return { exit: std.complain(env, NAME, mapName, account.why, 1), ...account };
  }
  account.lines = level.lines.length;
  account.sectors = level.sectors.length;
  account.things = level.things.length;
  account.subsectors = level.subs.length;
  account.nodes = level.nodes.length;

  const shape = fbShape(W, H, strips);
  std.say(env, `${NAME}: ${wadPath} ${account.bytes} B, ${account.lumps} lumps; ${mapName}: `
    + `${account.lines} linedefs, ${account.sectors} sectors, ${account.things} things, `
    + `${account.nodes}-node BSP\n`);
  std.say(env, `${NAME}: ${W}x${H} in ${strips} strips of ${W}x${shape.rows}, ${shape.bytes} B `
    + `each, ${shape.syscallsPerFrame} syscalls/frame derived\n`);
  /* The keys are READ OFF THE LIVE TABLE and not spelled, because a reader may have rebound them:
   * a startup line naming `w` for a session where forward is on `i` is the live-looking control
   * this file's own rules forbid. Escape is named because it is the one key that reaches the page
   * carrying all the others. */
  /* THE MOVEMENT AND THE TWO VERBS, and not every row: `BINDABLE` is eighteen rows now and naming
   * them all made a 262-character line nobody reads. What a reader needs before they open the page
   * is how to walk and what Escape does; the modifiers, the weapons and the rest are ON the page,
   * which is the whole reason it exists. */
  std.say(env, `${NAME}: `
    + `${[...HELD_ACTIONS, "use", "fire"].map((a) => `${BIND_LABELS[a].toLowerCase()} `
      + `${binds[a].map(keyLabel).join("/")}`).join(", ")}; `
    + `escape for the menu, ${binds.quit.map(keyLabel).join("/")} quits\n`);
  if (cfg.why) std.warn(env, `${NAME}: ${cfgPath}: ${cfg.why}\n`);

  /* `WINF_KEY_RELEASE`: this program is the reason constraint 389's deferral was lifted, so it is
   * the one window that asks. Everything else goes on seeing presses only. */
  const made = env.win.create({
    title: `${NAME} — ${mapName}`, w: WIN_W, h: WIN_H, flags: WINF_KEY_RELEASE,
  });
  if (typeof made === "number") {
    account.why = `win_create: ${std.errnoName(made)}`;
    return { exit: 3, ...account, errno: -made };
  }
  const surf = env.win.surface(made.fd, W, H);
  if (surf < 0) {
    account.why = `win_surface: ${std.errnoName(surf)}`;
    return { exit: 4, ...account, errno: -surf };
  }

  // The payloads and the display list, both built once: a fresh `encodeBitmap` per strip per frame
  // would be a quarter of a megabyte of garbage a frame.
  const bufs = [];
  const fds = [];
  const zero = new Uint8Array(W * shape.rows * 4);
  for (let s = 0; s < strips; s += 1) {
    const obj = env.data.create([DOBJ_BITMAP]);
    if (typeof obj === "number") {
      account.why = `dataobj_create: ${std.errnoName(obj)}`;
      return { exit: 5, ...account, errno: -obj };
    }
    fds.push(obj.fd);
    bufs.push(encodeBitmap(W, shape.rows, zero));
  }
  const ops = [];
  for (let s = 0; s < strips; s += 1) ops.push(encodeBlit(fds[s], 0, s * shape.rows));

  const pal = r.pals[0];
  account.startX = player.x;
  account.startY = player.y;
  account.startAng = round(player.angle, 6);
  account.camX = player.x;
  account.camY = player.y;
  account.camAng = account.startAng;

  const frameMs = [];
  const t0 = performance.now();
  let deadline = t0;
  let quit = false;
  /** What ended the run, for the account: the quit key, or the menu row that does the same
   *  thing. One variable, set where the decision is taken. */
  let quitWhy = "";
  /* The previous pointer sample, which is what makes a turn a DELTA. Null means there is no
   * previous one -- at startup, and after a leave -- and the next sample only establishes a
   * baseline rather than moving the player. */
  let lastPointer = null;
  /* The last pickup message and the tic it landed on, so the status line can hold it for a moment
   * the way the real game's does rather than for one frame nobody can read. */
  let said = "";
  let saidAt = 0;
  /* `message_dontfuckwithme`: the one message that is shown with messages turned OFF, because the
   * notice saying they are off would otherwise be the notice that cannot be shown. */
  let saidForced = false;
  /**
   * The ONE place a message is set, and the reason it is one place.
   *
   * `said`, `saidAt` and `saidForced` are three fields of one fact, and six call sites wrote the
   * first two. Every one of them left `saidForced` where the last writer put it, so turning the
   * messages off — which forces its own notice — made the NEXT pickup message print as well, and
   * went on suppressing nothing until something cleared the flag. Three fields assigned together or
   * the flag outlives its message.
   */
  const tell = (text, forced = false) => {
    said = text;
    saidAt = account.tics;
    saidForced = forced;
  };
  /* Which directions are held, and the repeat interval measured from the reader's own keyboard.
   * §14 carries why a hold is inferred at all. */
  const holds = makeHolds();
  /* §17. `menuCtx` is what `m_menu.c`'s routines read as file-scope globals: a module that may hold
   * no run state has to be handed them, and one object means the responder and the drawer cannot
   * be looking at two different tables. */
  const menu = makeMenu();
  const menuCtx = { binds, settings };
  let paused = false;

  /* `gamestate`, as the two states this program has: null is `GS_LEVEL` and an object is
   * `GS_INTERMISSION`. A state and not a flag beside `paused`, because the intermission draws
   * INSTEAD of the view rather than over it -- `D_Display` branches on `gamestate` and calls either
   * `R_RenderPlayerView` or `WI_Drawer`, never both (§18). */
  let wi = null;

  /** Every hold dropped, which `M_StartControlPanel` must do here and does not in vanilla. §17
   *  carries why: the menu swallows the RELEASE of whatever was held when Escape arrived, and
   *  `down` is cleared by nothing else, so the direction would stay held for the rest of the
   *  level. `player.mouseFire` is the same state one input over. */
  const dropHolds = () => {
    for (const a of [...HELD_ACTIONS, ...BUTTON_ACTIONS, ...MODIFIER_ACTIONS]) {
      releaseHold(holds, a);
    }
    player.mouseFire = 0;
    lastPointer = null;
  };

  /**
   * `G_DoNewGame`: `P_SetupLevel` at `want`, over the renderer `R_Init` already built.
   *
   * This is the whole of "restart without exiting": the window, its surface, the four data objects
   * and the display list are untouched, because none of them is a property of the level. What is
   * rebuilt is exactly what `P_SetupLevel` rebuilds -- the level, the thinkers, the things and the
   * player -- and `retargetRenderer` points the renderer at it.
   *
   * A level that will not load does NOT tear the running one down. `readLevel` throws on a map the
   * WAD has not got, and assigning `level` before that throw would leave a renderer addressing a
   * half-built world with no way back; so the new one is built whole, and only then swapped in.
   */
  /* The fight's counters are read off `world.stats` AT EXIT and not summed per tic, so a restart
   * that installs a fresh world silently discards every shot fired before it -- a run that killed
   * nine monsters and then restarted would report zero. The outgoing world's tally is banked here
   * and the exit adds the live one to it. */
  const banked = {
    shots: 0, shotHits: 0, woke: 0, killed: 0, hits: 0, damage: 0,
    // `thrustsRefusedInTheAir` banks with them and was missed on the first pass: it is the one
    // other figure read straight off `world.stats`, and a plain assignment at exit reports only
    // the world the run ended in.
    thrustsRefusedInTheAir: 0,
  };
  const bank = () => {
    for (const k of Object.keys(banked)) banked[k] += world.stats[k] || 0;
  };

  /* `want` is the skill and `toMap` the map, defaulting to the one being played -- which is what
   * makes this ONE setup path for both callers. §17's New Game restarts the current map at a chosen
   * skill; §18's intermission starts the next map at the current one. `P_SetupLevel` is the same
   * call in vanilla for both, and writing the second as its own copy would be two places that know
   * how to install a level, differing only in which two lines they forgot. */
  /* `carry` is what separates the two callers, and it is the ONE difference between them.
   *
   * `PST_REBORN` against a level advance: New Game wants a fresh player and the advance wants
   * `G_PlayerFinishLevel`'s, which keeps the arsenal and clears the powers and the cards. Passed as
   * a flag rather than written as a second setup path, because everything else -- reading the level,
   * building the world, retargeting the renderer, dropping the holds -- is identical and a copy
   * would be two places that know how to install a level.
   */
  const restartAt = (want, toMap = mapName, carry = null) => {
    let built = null;
    try {
      const lvl = readLevel(wad, toMap);
      const wrld = makeWorld(lvl, want);
      const who = carryPlayerInto(spawnPlayer(lvl), carry);
      wrld.player = who;
      if (who.sector < 0) return `${toMap}: the player start is outside every sector`;
      built = { lvl, wrld, who };
    } catch (e) {
      return String(e && e.message ? e.message : e);
    }
    bank();
    skill = want;
    account.skill = want;
    mapName = toMap;
    account.map = toMap;
    level = built.lvl;
    world = built.wrld;
    player = built.who;
    retargetRenderer(r, level);
    dropHolds();
    /* A RESTART AND A LEVEL ADVANCE ARE NOT THE SAME EVENT and the summary prints this one by name.
     * Counting the advance here told a reader who finished E1M1 and played on that they had
     * performed "1 restart(s)", which is a thing they did not do. `levelsFinished` is the advance's
     * own figure. */
    if (carry === null) account.restarts += 1;
    /* The message window travels with the level otherwise: `said`/`saidAt` are not cleared
     * anywhere, and `account.tics` does not advance while the intermission is up, so a pickup from
     * four seconds of game time ago is still inside `MESSAGE_TICS` when the next level's first
     * frame draws -- "Picked up the armor." about a level the reader has left. The suppression
     * during the intermission is the other half of this and was not enough on its own. */
    said = "";
    saidForced = false;
    saidAt = 0;
    return "";
  };

  /* THE CLOCK THE WATCHDOG IS MEASURED AGAINST, set AFTER `P_SetupLevel` and `R_Init` and not at
   * `t0`: loading an IWAD, building the BSP tables and composing the textures is this program
   * STARTING, it takes longer than a short `-c`, and it produces no wake (constraints 239, 471). */
  let lastWake = performance.now();

  for (;;) {
    const now = performance.now();
    // SINCE THE LAST WAKE, not since the start: see `lastWake` above.
    if (now - lastWake > ceiling) {
      account.why = `idle for ${ceiling} ms with the game still up`;
      break;
    }
    if (maxFrames > 0 && account.frames >= maxFrames) {
      account.why = `${account.frames} frames drawn`;
      break;
    }
    /* `quitWhy` and not a literal `x`: Quit Game ends the run too, and reporting the key a reader
     * never pressed is an account that names the wrong cause. */
    if (quit) { account.why = quitWhy; break; }

    /**
     * `G_Ticker`'s `gameaction` pass, and THE ONE READER OF `world.exitRequested` (473).
     *
     * Before this existed the field was written by `fireLine`'s exit verb and by §13's finale floor
     * and consulted nowhere, so pressing the exit switch set a string into a property and the level
     * went on for ever. `G_ExitLevel` sets `gameaction = ga_completed` and `G_DoCompleted` calls
     * `WI_Start`; this is that pair, with the flag standing in for the action.
     *
     * AT THE TOP OF THE LOOP, WHICH IS WHAT LETS THE PRESSED SWITCH BE SEEN. `D_DoomLoop` runs
     * `TryRunTics()` -- where `P_Ticker` presses the switch and sets `gameaction` -- and then
     * `D_Display`, and only handles the action at the top of the NEXT iteration. So vanilla draws
     * one frame of the level with the switch already flipped. Placed after the event poll instead,
     * the press and the state change land in one iteration and `const st = wi ? null : ...` skips
     * the view, so the texture change this change exists to make visible is drawn ZERO times and
     * the fix is real only one layer below the reader.
     *
     * The holds are dropped for §17's reason one state over -- the key that was held when the level
     * ended gets no release while the intermission owns the keyboard, and `down` is cleared by
     * nothing else, so without this a reader arrives in the next level already walking.
     */
    if (wi === null && world.exitRequested) {
      wi = startIntermission(world, level, mapName, world.tics,
                             world.exitRequested === "secret");
      account.levelsFinished += 1;
      account.secretExits += wi.secret ? 1 : 0;
      dropHolds();
      paused = false;
    }

    const pr = std.unInterrupted(() => env.tty.poll([{ fd: made.fd, events: POLLIN }], POLL_MS));
    if (typeof pr === "number") {
      if (pr !== -EINTR) { account.why = `poll: ${std.errnoName(pr)}`; break; }
    } else {
      /* THE WAKE. `nready` is the kernel's own count and not a second reading of `revents` below.
       * A tic that ran with nothing ready is NOT a wake: Doom advances its own state every
       * iteration, so counting that would make the deadline unreachable and the watchdog a comment.
       * What resets it is a reader, which is the whole distinction (constraint 471). */
      if (pr.nready > 0) lastWake = performance.now();
      const rev = pr.fds[0].revents;
      if (rev & (POLLHUP | POLLERR | POLLNVAL)) { account.why = "the window hung up"; break; }
      if (rev & POLLIN) {
        const evs = env.win.read(made.fd, 64);
        if (typeof evs === "number") {
          if (evs === -EHOSTGONE) { account.why = "the window was destroyed"; break; }
          if (evs < 0 && evs !== -EINTR) { account.why = `read: ${std.errnoName(evs)}`; break; }
        } else {
          let closing = false;
          for (const ev of evs) {
            if (ev.type === WEV_CLOSE) { closing = true; break; }
            if (ev.type === WEV_RESIZE) { account.resizes += 1; continue; }
            if (ev.type === WEV_POINTER) {
              account.pointers += 1;
              /* A leave carries no position (constraint 304), so it ends the gesture rather than
               * being sampled: taking `a`/`b` from it would turn a pointer going out of the frame
               * into one enormous turn. */
              if ((ev.mods >>> 0) & WPTR_LEAVE) { lastPointer = null; continue; }
              /* AND THE MENU ENDS THE GESTURE THE SAME WAY, which the key path's `took` does not
               * cover: `applyMotion` writes `player.angle` DIRECTLY, outside the tic gate, so a
               * mouse moved over a paused game turns a view the world has stopped under -- and a
               * mouse button still set `mouseFire`, so closing the page fired the shot. It is
               * `WPTR_LEAVE`'s treatment and for its reason: the next sample after the page closes
               * must establish a baseline rather than deliver the whole travel as one turn. */
              /* `use_mouse` OFF drops every sample, which is what "disable mouse controls"
               * means: a gate that only skipped the TURN would leave the button firing, and a
               * reader who turned the mouse off because it fired by accident would see it go on
               * firing. Counted first, so `pointers` still says the events arrived. */
              /* `wi` is here for `menu.active`'s reason exactly: 454 found that a mouse moved over
               * a paused game turns a view the world has stopped under, and a mouse moved over the
               * intermission would turn a view that is not being drawn at all -- then deliver the
               * whole accumulated travel as one turn on the next level's first frame. */
              if (wi || menu.active || !settings.mouse) {
                lastPointer = null;
                player.mouseFire = 0;
                continue;
              }
              const m = pointerIntent(lastPointer, ev);
              lastPointer = m.at;
              /* `G_BuildTiccmd`: `if (gamekeydown[key_fire] || mousebuttons[mousebfire]) cmd->
               * buttons |= BT_ATTACK;` -- one bit, two inputs. Counting the click and firing
               * nothing made a documented binding that does visibly nothing, which this repo
               * names as the defect rather than a gap. */
              player.mouseFire = m.fire ? 1 : 0;
              if (m.turn || m.walk || m.side) {
                const did = applyMotion(world, player, m);
                account.mouseTurns += did.turned;
                account.moves += did.moved;
                account.slides += did.slid;
                account.refusedMoves += did.refused;
                account.crossed += did.crossed;
              }
              continue;
            }
            if (ev.type !== WEV_KEY) continue;
            account.keys += 1;
            /**
             * `WI_checkForAccelerate`, and it is asked BEFORE the menu for `M_Responder`'s own
             * reason one state over.
             *
             * Vanilla's `WI_Responder` is a `return false` stub: the accelerate is not an event at
             * all, it is `players[i].cmd.buttons & (BT_ATTACK|BT_USE)` polled once a tic. This
             * program has no ticcmd, so the press IS the signal -- but it must be TAKEN, exactly as
             * a key the menu took is taken, or Escape would open the pause menu over the
             * intermission and `w` would walk a player who is not in a level.
             *
             * A RELEASE IS NOT A PRESS. Without that test the release of the very key that pressed
             * the exit switch arrives one frame into the intermission and skips the counting the
             * screen exists to show -- the reader presses `e` at the switch and the figures are
             * already final before the first frame is seen.
             */
            if (wi) {
              if ((ev.mods >>> 0 & WMOD_RELEASE) === 0) {
                accelerateIntermission(wi);
                account.intermissionKeys += 1;
              }
              continue;
            }
            /* `D_ProcessEvents`: `if (M_Responder(ev)) continue;` -- the menu is asked FIRST and a
             * key it took never reaches the game. Without the `continue` Escape opens the menu and
             * every letter both moves the cursor and does whatever it is bound to. */
            const seen = menuResponder(menu, ev, menuCtx);
            if (seen.took) {
              account.menuKeys += 1;
              if (seen.opened) {
                account.menuOpens += 1;
                // The pause, and vanilla does NOT do this; §17 carries the measured reason.
                paused = true;
                dropHolds();
              }
              if (seen.closed) paused = false;
              if (seen.rebound) account.rebinds += 1;
              if (seen.said !== undefined) tell(seen.said, Boolean(seen.force));
              if (seen.quit) { quit = true; quitWhy = "Quit Game"; break; }
              if (seen.restart !== undefined) {
                const why = restartAt(seen.restart);
                if (why) tell(why, true); else {
                  clearMenus(menu);
                  paused = false;
                  tell("");
                }
              }
              continue;
            }
            const outcome = handleKey(world, player, holds, ev, account, binds);
            if (outcome.said) tell(outcome.said);
            if (outcome.quit) {
              quit = true;
              quitWhy = binds.quit.map(keyLabel).join("/");
              break;
            }
          }
          if (closing) { account.why = "the window was closed"; break; }
        }
      }
    }

    /* `G_Ticker`: "if (paused) ... else P_Ticker()" and `P_Ticker`'s own first line, "if (paused)
     * return;". EVERYTHING below this gate is `P_Ticker` and `P_PlayerThink` -- the thinkers, the
     * held directions, the trigger, the move, the pickups, the fall, the special sector, the eye
     * and the gun. None of it runs while the menu is up, and the frame below it still DRAWS: that
     * is the difference between a paused game and a stopped program, and `pausedFrames` against
     * `tics` is where a reader sees it.
     *
     * `account.tics` therefore does not advance either, which is `leveltime` not advancing. It is
     * load-bearing twice over: the hold window is measured in tics, so a paused frame must not age
     * a hold, and a pickup message must not expire while the reader is in the menu. */
    /* Where the eye is, which is the one thing the gate's two sides must BOTH leave set: a paused
     * frame is still rendered, from the `viewz` the last live tic computed. */
    let eye = player.viewz;
    if (wi) {
      tickIntermission(wi);
      account.intermissionFrames += 1;
      if (wi.done) {
        /* `WI_End` then `G_WorldDone`. A next map that is not in the WAD ends the run rather than
         * tearing the level down for one that will not load -- `restartAt` builds whole and swaps
         * in, so its refusal is reported and the finished level stays up. */
        const to = mapNameOf(wi.next);
        if (to === null) {
          /* Two different ends, and they are not the same news. E1M8 finishes the episode; a map
           * this port cannot place finishes the RUN, and saying "the last map of the episode" about
           * E2M1 would be a report that is wrong in the one place a reader looks to find out what
           * happened. */
          account.why = wi.last < 0
            ? `finished ${mapName}, which is not a map of episode one -- this port routes `
              + "E1M1 to E1M9 and has no table for any other episode"
            : `finished ${mapName}, which is the last map of the episode`;
          wi = null;
          break;
        }
        /* `player` is handed in, which makes this `G_PlayerFinishLevel` and not `PST_REBORN`: the
         * arsenal, the armour and the health carry, the powers and the cards do not. */
        const why = restartAt(skill, to, player);
        if (why) { account.why = why; wi = null; break; }
        wi = null;
        /* THE EYE MUST BE RE-READ FROM THE NEW PLAYER. `eye` was taken off the OUTGOING player at
         * the top of this iteration and is only recomputed inside the live-tic branch, which this
         * frame does not enter -- so the next level's first frame was rendered from the previous
         * level's view height. E1M1's exit room and E1M2's start are at different floors, so the
         * frame lands inside a floor or a ceiling for exactly one frame. */
        eye = player.viewz;
      }
    } else if (paused) {
      account.pausedFrames += 1;
      tickMenu(menu);
    } else {
    // One tic of the world per frame: the pace IS Doom's tic, which is what `INTERVAL_MS_DEFAULT`
    // being 28 ms means. A door that took 62 tics to open takes 62 frames.
    const live = runTic(world);
    runPsprite(world, player);
    // `P_PlayerThink`'s counters, once a tic like the psprite and for the same reason.
    tickPowers(player);
    account.thrusts += thrustHeld(world, player, holds, account.tics, binds);
    /* The trigger, sampled once a tic like the directions and for the same reason (401). Beside
     * the thrust and not inside it: `P_MovePlayer` and `P_MovePsprites` are two calls. */
    {
      const shot = fireHeld(world, player, holds, account.tics);
      account.fires += shot.fired || 0;
      account.dryFires += shot.dry || 0;
      if (shot.said) tell(shot.said);
    }
    /* The player's own move, once a tic and not once a key. Every press this frame has already
     * added to the velocity, so two keys add up where before the second overwrote nothing and the
     * frame moved twice as far in one jump. */
    const went = moveWithMomentum(world, player);
    account.moves += went.moved;
    account.slides += went.slid;
    account.refusedMoves += went.refused;
    account.crossed += went.crossed;
    account.tics += 1;
    /* Collected once a tic and not once a move, because a lift can carry an item to the player and
     * because a mouse and a key both move them: a pickup hung off either input would be two call
     * sites deciding the same thing. */
    for (const got of touchThings(level, player, world.drops)) {
      if (got.refused) { account.pickupsRefused += 1; continue; }
      account.pickups += 1;
      if (got.inert) account.powerups += 1;
      // `player->itemcount++`, which is the intermission's ITEMS numerator and is a strict subset
      // of `pickups` -- a clip is a pickup and is not an item (§18).
      if (got.countItem) world.itemsTaken += 1;
      tell(got.say);
    }
    if (live > account.thinkersPeak) account.thinkersPeak = live;
    // A sector that moved under the player's feet changes the floor they stand on, and nothing
    // else re-reads it: `tryMove` only runs when a key arrives.
    const stand = checkPosition(level, player, player.x, player.y);
    if (stand && stand.blockedBy < 0) {
      player.floorZ = stand.floorZ;
      player.ceilZ = stand.ceilZ;
      player.sector = stand.sector;
    }
    /* ...and then the player FALLS the rest of the way, rather than being put on the floor. This
     * assignment was `player.z = stand.floorZ` and was the player's half of the teleporting step
     * (431). `P_PlayerThink` runs `P_MobjThinker` on the player's own mobj, so the gate is the
     * same one the monsters get. */
    if (player.z !== player.floorZ || player.momz) {
      const fell = zMovement(world, player);
      if (fell.fell) account.playerFallTics += 1;
      if (fell.landed && fell.hardLanding) account.playerLandings += 1;
      /* The VIEW's half of the same two events is applied by `zMovement` itself, where
       * `p_mobj.c:251-257` and `:306` write it. Only the counting is here: applying it in this
       * loop would be a second copy of the expression, and one no control that patches
       * `zMovement` could reach (433). */
      if (fell.stepUp) account.viewStepUps += 1;
      if (fell.hardLanding) account.viewSquats += 1;
    }
    // `applyAction` is the one place a thrust is refused, so the count is read off the world's
    // own tally rather than summed from every call site.
    account.thrustsRefusedInTheAir = banked.thrustsRefusedInTheAir
      + world.stats.thrustsRefusedInTheAir;
    /* `P_PlayerThink`'s own order: the move, then `P_CalcHeight`, then the special sector
     * (`p_user.c:272-275`). AFTER the re-read above and not before it, because the function's first
     * test is `player->mo->z != sector->floorheight` -- asking it against last tic's floor answers
     * about the sector the player has left (413). */
    if (player.health > 0) {
      const slime = playerInSpecialSector(world, player);
      if (slime.hurt) account.floorDamage += slime.hurt;
      if (slime.secret) tell("A secret is revealed!");
    }

    /* `P_PlayerThink` branches here: a living player gets `P_MovePlayer` then `P_CalcHeight`, a
     * dead one gets `P_DeathThink`, which sinks the eye and then calls `P_CalcHeight` itself. Both
     * leave the answer on `player.viewz`, so the renderer reads one field (433). */
    eye = player.health > 0
      ? calcHeight(world, player, player.z <= player.floorZ)
      : deathView(world, player);
    account.viewBobPeak = Math.max(account.viewBobPeak, player.bob);
    /* `P_MovePsprites`, which `P_PlayerThink` runs AFTER `P_CalcHeight` -- the sway reads the
     * `bob` that call just computed, so the order is load-bearing and not alphabetical (434). */
    weaponSway(world, player);
    account.gunSwayPeak = Math.max(account.gunSwayPeak, Math.abs(player.psx - WEAPON_REST_SX));
    }

    const a = performance.now();
    /* `D_Display`'s branch: `GS_INTERMISSION` draws `WI_Drawer()` and no view, no status bar and
     * no gun. The bar is inside `renderFrame`, so skipping the view skips it, which is what vanilla
     * does -- the intermission is a full-screen picture and a bar across its foot would be the
     * player's health reported about a level they have left. */
    if (wi) account.intermissionPixels += drawIntermission(r, wi);
    const st = wi ? null : renderFrame(r, {
      x: player.x, y: player.y, angle: player.angle,
      z: eye,
      // The gun is drawn from the player, so the view carries it rather than the renderer
      // holding a reference: a renderer that kept one could draw a stale weapon. The missiles
      // ride the same way, for the same reason.
      player,
      missiles: world.missiles,
      // The marks a bullet left, which is the only thing a shot at a wall puts on screen (436).
      splats: world.splats,
      // The live monsters, so each is drawn where it is rather than where it was placed (398).
      mobjs: world.mobjs,
      // What dead monsters left on the floor, drawn beside the level's own things (430).
      drops: world.drops,
    });
    if (st) {
      account.segs += st.segs;
      account.subsDrawn += st.subsectors;
      account.planes += st.planes;
      account.wallPixels += st.wallPixels;
      account.planePixels += st.planePixels;
      account.spritePixels += st.spritePixels;
      account.sprites += st.sprites;
      account.missingFlats += st.missingFlats;
      account.planeSpanClobbers += st.planeSpanClobbers;
      /* `D_Display`'s own order: the view, then the status bar, then `M_Drawer`. It goes into the
       * palette-indexed frame and not into the display list beside `hudOps`, because the menu IS
       * Doom's own artwork and its own font -- drawing it with the shell's text ops would be a
       * second renderer for the one interface `blitPatch` already draws.
       *
       * Inside the `st` branch because the menu cannot be open during the intermission: `wi` clears
       * `paused` when it starts, and the responder below sends every key to `accelerateIntermission`
       * instead. A `drawMenu` out here would be drawing a page nothing can have opened. */
      account.menuPixels += drawMenu(r, menu, menuCtx);
    }
    frameToStrips(r, pal, bufs, shape);
    const b = performance.now();

    let refused = false;
    for (let s = 0; s < strips; s += 1) {
      const res = env.data.set(fds[s], DOBJ_BITMAP, bufs[s]);
      if (res < 0) {
        account.refusals += 1;
        account.why = `dataobj_set: ${std.errnoName(res)}`;
        refused = true;
        break;
      }
    }
    if (refused) break;
    /* The four blits never change -- the data-object fds are stable -- so `ops` is a
     * constant prefix and only the status line is rebuilt. A message older than
     * `MESSAGE_TICS` is dropped here rather than cleared at its own tic, so there is one
     * expression deciding whether it is still up. */
    /* A death notice does not time out, because it is a state and not an event: a message that
     * expired would leave a dead player with a frozen view and nothing saying why. */
    const fresh = messageUp(player, said, saidForced, account.tics, saidAt, settings.messages);
    /* The status LINE goes with the status BAR: during the intermission there is no player state on
     * screen, so the display list is the four blits and nothing else. A pickup message left up here
     * would be about a level the reader has finished. */
    const dr = env.win.draw(made.fd, wi ? ops : ops.concat(hudOps(player, fresh)));
    if (dr < 0) {
      account.refusals += 1;
      account.why = `win_draw: ${std.errnoName(dr)}`;
      break;
    }
    const c = performance.now();

    account.renderMs += b - a;
    account.callMs += c - b;
    frameMs.push(c - a);
    account.frames += 1;

    if (interval <= 0) continue;
    // A deadline and not a delta: sleeping `interval - elapsed` lets every millisecond the sleep
    // overshot accumulate, and the run then reports a rate below the one it was asked for.
    deadline += interval;
    const remain = deadline - performance.now();
    if (remain < 1) { account.lateFrames += 1; continue; }
    const slept = performance.now();
    const sr = await env.proc.nanosleep(Math.floor(remain) * 1000000);
    account.sleepMs += performance.now() - slept;
    if (typeof sr === "number" && sr < 0 && sr !== -EINTR) {
      account.why = `clock_nanosleep: ${std.errnoName(sr)}`;
      break;
    }
  }

  account.camX = round(player.x, 4);
  account.camY = round(player.y, 4);
  account.camAng = round(player.angle, 6);
  account.health = player.health;
  account.armor = player.armor;
  account.weapon = player.weapon;
  account.bullets = player.ammo.bull;
  account.keysHeld = Object.values(player.keys).filter(Boolean).length;
  account.shots = banked.shots + world.stats.shots;
  account.shotHits = banked.shotHits + world.stats.shotHits;
  account.monstersWoke = banked.woke + world.stats.woke;
  account.monstersKilled = banked.killed + world.stats.killed;
  account.monsterHits = banked.hits + world.stats.hits;
  account.damageTaken = banked.damage + world.stats.damage;
  account.died = player.health <= 0 ? 1 : 0;
  account.mouseSens = settings.mouseSens;
  account.messages = settings.messages ? 1 : 0;
  account.mouse = settings.mouse ? 1 : 0;
  /* `I_Quit` calls `M_SaveDefaults`, so this is where the bindings become durable -- and the
   * consequence is vanilla's too: a process that is ENDED rather than quit loses the change, the
   * same way a 1993 crash did. Written unconditionally, as `M_SaveDefaults` is, and not only when
   * something changed: a file a reader deleted comes back, which is what makes the default
   * sensitivity readable from disk rather than only from the manual. */
  {
    const wrote = writeConfig(env, cfgPath, binds, settings);
    account.configWrote = wrote === 0 ? 1 : 0;
    if (wrote < 0) {
      /* NAMED AND NOT SWALLOWED. A config that failed to write and a config that was never
       * changed are indistinguishable on the next run, and an EROFS here is the ordinary case on a
       * volume with no session tree -- so it is reported and the exit stays 0, because the run
       * itself succeeded. */
      account.configWhy = `${cfgPath}: ${std.errnoName(wrote)}`;
      std.warn(env, `${NAME}: ${account.configWhy}\n`);
    }
  }
  account.ms = round(performance.now() - t0, 3);
  const sorted = frameMs.slice().sort((p, q) => p - q);
  account.fps = account.ms > 0 ? round((account.frames * 1000) / account.ms, 2) : 0;
  account.meanMs = round(frameMs.reduce((p, q) => p + q, 0) / (frameMs.length || 1), 3);
  account.p95Ms = round(sorted[Math.min(sorted.length - 1,
                                        Math.floor(sorted.length * 0.95))] || 0, 3);
  account.maxMs = round(sorted[sorted.length - 1] || 0, 3);
  account.renderMs = round(account.renderMs, 3);
  account.callMs = round(account.callMs, 3);
  account.sleepMs = round(account.sleepMs, 3);

  std.say(env, `${NAME}: ${account.frames} frames in ${account.ms} ms -> ${account.fps} fps`
    + `${interval > 0 ? ` (paced at ${interval} ms, ${account.lateFrames} late)` : " (pacing off)"}`
    + `, then ${account.why}\n`);
  std.say(env, `${NAME}: frame mean ${account.meanMs} ms, p95 ${account.p95Ms} ms, `
    + `max ${account.maxMs} ms; render ${account.renderMs} ms, calls ${account.callMs} ms\n`);
  std.say(env, `${NAME}: ${account.segs} segs and ${account.planes} visplanes for `
    + `${account.wallPixels} wall, ${account.planePixels} plane and ${account.spritePixels} `
    + `sprite pixels over ${account.sprites} sprites\n`);
  std.say(env, `${NAME}: ${account.keys} keys, ${account.unknownKeys} not understood; `
    + `${account.moves} moves (${account.slides} slid, ${account.refusedMoves} refused), `
    + `${account.uses} uses (${account.usesFired} fired), ${account.crossed} triggers crossed\n`);
  std.say(env, `${NAME}: the menu opened ${account.menuOpens} time(s) and took `
    + `${account.menuKeys} of those keys; ${account.pausedFrames} frames drawn paused, `
    + `${account.restarts} restart(s), ${account.rebinds} rebind(s)\n`);
  if (account.missingFlats || account.planeSpanClobbers) {
    std.say(env, `${NAME}: ${account.missingFlats} planes named a flat this WAD does not carry, `
      + `${account.planeSpanClobbers} visplane spans were written over\n`);
  }

  return { exit: 0, ...account };
}
