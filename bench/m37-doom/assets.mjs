// Does the asset layer decode a real IWAD, and is the BSP descent the right way round?
//
//   node bench/m37-doom/assets.mjs
//   node bench/m37-doom/assets.mjs --controls
//   node bench/m37-doom/assets.mjs --control flip-side
//
// Why this runs before any renderer exists. Everything the visuals depend on is a decode -- the
// picture format's posts, a texture's patch recipe, the colormap's rows -- and every one of them
// fails silently into a plausible picture. A patch decoded without its pad byte still draws; it
// draws shifted. A BSP descent with the partition sign inverted still finds a subsector; it finds
// the wrong one and the level renders inside out. So each is asserted against something that is
// not the decoder's own arithmetic.
//
// The renderer clauses below the decode ones are the same argument one level up: a BSP walk, a
// visplane and a light table each fail into a picture rather than into an error. Every one of the
// three is a bug this file was present for, so each has a control.
//
// Each control is a patched copy of the real module, with one needle replaced, and declares the
// readings it must move and the readings it must not. An earlier `--control flip-side` inverted
// `pointOnSide` by wrapping it locally and asserting against its own copy, which would have passed
// over a module whose `pointOnSide` had been DELETED -- the "attached to nothing" species.

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import {
  parseWad, lumpByName, lumpBytes, namesBetween,
  readPlaypal, readColormap, readPatch, readPnames, readTextureDirectory, readFlat,
  readLevel, pointOnSide, subsectorAt, sectorAt, SUBSECTOR_BIT, PAL_COLORS, FLAT_SIDE,
  readSpriteDefs, THING_SPRITES, THING_MARKERS, makeRenderer, renderFrame,
  makeWorld, spawnPlayer, VIEW_H,
} from "../../src/bin/doom.mjs";
/* `src/abi.mjs` and not a restated 8 + w*h*4: `fbShape` and `BITMAP_HEADER` are the ABI's, and a
 * probe that computed a payload's layout itself would be checking its own arithmetic. */
import { fbShape, encodeBitmap, BITMAP_HEADER } from "../../src/abi.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const WAD = path.join(REPO, "src", "share", "freedoom", "freedoom1.wad");


let results = [];
const ok = (name, cond, detail) => {
  results.push({ name, ok: Boolean(cond), detail });
  console.log(`${cond ? "ok  " : "FAIL"} ${name}`);
  if (!cond) console.log(`       ${JSON.stringify(detail)}`);
  return Boolean(cond);
};

const bytes = new Uint8Array(fs.readFileSync(WAD));
const wad = parseWad(bytes);

/* ---- the directory --------------------------------------------------------------------------- */

ok("the IWAD parses and is an IWAD, not a PWAD",
  wad.magic === "IWAD" && wad.count > 3000, { magic: wad.magic, lumps: wad.count });
ok("every lump lies inside the file",
  wad.lumps.every((l) => l.pos >= 0 && l.pos + l.size <= bytes.length),
  { worst: wad.lumps.filter((l) => l.pos + l.size > bytes.length).slice(0, 3) });
// The marker runs, which are how sprites and flats are told apart from everything else. Names
// alone cannot do it: a flat and a patch may share one.
const sprites = namesBetween(wad, "S_START", "S_END");
const flats = namesBetween(wad, "F_START", "F_END");
ok("the sprite and flat marker runs are non-empty and disjoint",
  sprites.length > 500 && flats.length > 100
  && !sprites.some((s) => flats.some((f) => f.index === s.index)),
  { sprites: sprites.length, flats: flats.length });

/* ---- the palette and the light tables -------------------------------------------------------- */

const pals = readPlaypal(wad);
ok("PLAYPAL carries 14 palettes of 256 colours",
  pals.length === 14 && pals.every((p) => p.length === PAL_COLORS),
  { palettes: pals.length });
// Every entry opaque, and palette 0 not a single colour. A decode that read the stride wrong
// produces a plausible ramp, so the test is that the thing has STRUCTURE.
const distinct0 = new Set(pals[0]).size;
ok("palette 0 is fully opaque and has real variety",
  pals[0].every((c) => (c & 0xFF) === 0xFF) && distinct0 > 200,
  { distinct: distinct0, first: pals[0][0].toString(16), last: pals[0][255].toString(16) });
// The damage palettes must be REDDER than the game palette, which is what they are for. Asserted
// as a channel-sum comparison rather than per colour, since a few entries legitimately do not move.
const redness = (p) => {
  let r = 0, g = 0, b = 0;
  for (const c of p) { r += (c >>> 24) & 0xFF; g += (c >>> 16) & 0xFF; b += (c >>> 8) & 0xFF; }
  return r - (g + b) / 2;
};
ok("the damage palettes are redder than the game palette",
  redness(pals[8]) > redness(pals[0]) && redness(pals[1]) > redness(pals[0]),
  { pal0: Math.round(redness(pals[0])), pal1: Math.round(redness(pals[1])),
    pal8: Math.round(redness(pals[8])) });

const cmap = readColormap(wad);
ok("COLORMAP carries 34 rows of 256 entries",
  cmap.rows === 34 && cmap.table.length === 34 * PAL_COLORS, { rows: cmap.rows });
// Row 0 is the brightest and row 31 the darkest of the ramp, and the ramp must be MONOTONIC in
// brightness. This is the lighting; if the rows are in the wrong order the whole world is lit
// backwards and distance makes things brighter.
const brightnessOfRow = (r) => {
  let sum = 0;
  for (let i = 0; i < PAL_COLORS; i += 1) {
    const c = pals[0][cmap.table[r * PAL_COLORS + i]];
    sum += ((c >>> 24) & 0xFF) + ((c >>> 16) & 0xFF) + ((c >>> 8) & 0xFF);
  }
  return sum;
};
const ramp = [];
for (let r = 0; r < 32; r += 1) ramp.push(brightnessOfRow(r));
let monotonic = true;
for (let r = 1; r < 32; r += 1) if (ramp[r] > ramp[r - 1]) monotonic = false;
ok("the light ramp darkens monotonically from row 0 to row 31",
  monotonic && ramp[0] > ramp[31] * 2, { row0: ramp[0], row16: ramp[16], row31: ramp[31] });
ok("row 33 is the all-black row the renderer uses for full dark",
  brightnessOfRow(33) === 0, { brightness: brightnessOfRow(33) });

/* ---- the picture format ---------------------------------------------------------------------- */

const pnames = readPnames(wad);
ok("PNAMES indexes hundreds of patches", pnames.length > 100, { patches: pnames.length });

// A patch decoded two ways. The decoder walks posts; the check counts how many bytes the posts
// CLAIM and compares that with how many pixels came out opaque. Those are different computations
// over the same bytes, so a dropped pad byte or an off-by-one in the post walk breaks the match.
const patchName = pnames.find((n) => wad.byName.has(n));
const patchLump = lumpByName(wad, patchName);
const patch = readPatch(patchLump);
const claimedPixels = (() => {
  const dv = new DataView(patchLump.buffer, patchLump.byteOffset, patchLump.byteLength);
  const w = dv.getInt16(0, true);
  let total = 0;
  for (let x = 0; x < w; x += 1) {
    let at = dv.getInt32(8 + x * 4, true);
    for (let g = 0; g < 4096; g += 1) {
      if (at < 0 || at >= patchLump.length) break;
      if (patchLump[at] === 0xFF) break;
      const len = patchLump[at + 1];
      total += len;
      at += len + 4;
    }
  }
  return total;
})();
let opaqueCount = 0;
for (const v of patch.opaque) if (v) opaqueCount += 1;
ok(`the patch ${patchName} decodes to as many pixels as its posts declare`,
  opaqueCount === claimedPixels && patch.w > 0 && patch.h > 0,
  { patch: patchName, w: patch.w, h: patch.h, decoded: opaqueCount, declared: claimedPixels });
ok("the patch is not entirely one palette index",
  new Set(patch.pixels.filter((_, i) => patch.opaque[i])).size > 4,
  { distinct: new Set(patch.pixels.filter((_, i) => patch.opaque[i])).size });

/* ---- composite textures ---------------------------------------------------------------------- */

const texdir = readTextureDirectory(wad);
ok("the texture directory holds hundreds of recipes, each with at least one patch",
  texdir.defs.size > 100 && [...texdir.defs.values()].every((d) => d.patches.length >= 1),
  { textures: texdir.defs.size });
// A texture is a RECIPE and not a picture, which is the fact most likely to be missed. The test:
// at least one texture in this WAD is built from more than one patch, so a renderer that treated
// a texture name as a lump name would be wrong rather than merely inefficient.
const multi = [...texdir.defs.values()].filter((d) => d.patches.length > 1);
ok("some textures are composed of several patches, so a texture is not a lump",
  multi.length > 0,
  { composed: multi.length,
    example: multi[0] && { name: multi[0].name, patches: multi[0].patches.length } });
// Every patch index a recipe names must resolve to a real lump, or that wall draws as a hole.
const unresolved = [];
for (const d of texdir.defs.values()) {
  for (const p of d.patches) {
    const nm = texdir.pnames[p.patch];
    if (nm === undefined || !wad.byName.has(nm)) {
      unresolved.push({ texture: d.name, patch: p.patch });
    }
  }
}
ok("every patch every recipe names resolves to a lump in this WAD",
  unresolved.length === 0, { unresolved: unresolved.slice(0, 5), count: unresolved.length });

/* ---- flats ----------------------------------------------------------------------------------- */

const flat = readFlat(lumpBytes(wad, flats[0].index));
ok(`the flat ${flats[0].name} is 64x64 raw palette bytes`,
  flat.length === FLAT_SIDE * FLAT_SIDE && flats[0].size === FLAT_SIDE * FLAT_SIDE,
  { name: flats[0].name, size: flats[0].size, decoded: flat.length });

/* ---- the level, and the BSP ------------------------------------------------------------------ */

const level = readLevel(wad, "E1M1");
const c = level.counts;
// Counts derived from the lump sizes, which is a different computation from the readers' own loops.
ok("E1M1's record counts match its lump sizes exactly",
  c.vertexes === 4784 / 4 && c.lines === 16450 / 14 && c.sides === 54870 / 30
  && c.segs === 24684 / 12 && c.subs === 2728 / 4 && c.nodes === 19068 / 28
  && c.sectors === 4732 / 26 && c.things === 2920 / 10, c);
ok("the BSP root is the last node, and every child index is in range",
  level.root === c.nodes - 1
  && level.nodes.every((n) => n.child.every((ch) => (ch & SUBSECTOR_BIT)
    ? (ch & ~SUBSECTOR_BIT) < c.subs : ch < c.nodes)),
  { root: level.root, nodes: c.nodes, subs: c.subs });
ok("every subsector resolves to a real sector",
  [...level.subSector].every((s) => s >= 0 && s < c.sectors),
  { unresolved: [...level.subSector].filter((s) => s < 0).length });
ok("E1M1 has exactly one player-1 start",
  level.things.filter((t) => t.type === 1).length === 1 && level.spawn !== null,
  { starts: level.things.filter((t) => t.type === 1).length, spawn: level.spawn });

// the descent, checked against something that is not itself. For each subsector, take the average
// of its segs' midpoints -- a point that lies inside a convex subsector by construction, since a
// subsector IS convex, which is the property the BSP builder guarantees -- then descend from the
// root and require arrival at that same subsector. A flipped partition sign sends almost every
// one of these somewhere else.
let hit = 0, miss = 0;
const misses = [];
for (let i = 0; i < level.subs.length; i += 1) {
  const { first, count } = level.subs[i];
  if (count < 3) continue;          // a sliver's centroid can fall on an edge; skip, do not fudge
  let sx = 0, sy = 0, n = 0;
  for (let k = 0; k < count; k += 1) {
    const s = level.segs[first + k];
    if (!s) continue;
    sx += (level.vertX[s.v1] + level.vertX[s.v2]) / 2;
    sy += (level.vertY[s.v1] + level.vertY[s.v2]) / 2;
    n += 1;
  }
  if (!n) continue;
  const got = subsectorAt(level, sx / n, sy / n);
  if (got === i) hit += 1;
  else { miss += 1; if (misses.length < 4) misses.push({ want: i, got, x: sx / n, y: sy / n }); }
}
ok("descending to a subsector's own centroid arrives back at that subsector",
  miss === 0 && hit > 200, { hit, miss, misses });

// And the spawn point lands somewhere standable.
const spawnSector = sectorAt(level, level.spawn.x, level.spawn.y);
ok("the player start is inside a sector with headroom",
  spawnSector >= 0 && level.sectors[spawnSector].ceil - level.sectors[spawnSector].floor >= 56,
  { sector: spawnSector, floor: level.sectors[spawnSector]?.floor,
    ceil: level.sectors[spawnSector]?.ceil });

// Every sector's pictures must exist, as a flat or as a texture. A missing floor flat is the
// classic "renders as a hole" defect and it is data, not code.
const missingPics = [];
const flatNames = new Set(flats.map((f) => f.name));
for (let i = 0; i < level.sectors.length; i += 1) {
  const s = level.sectors[i];
  for (const pic of [s.floorPic, s.ceilPic]) {
    if (pic === "F_SKY1" || pic === "") continue;
    if (!flatNames.has(pic)) missingPics.push({ sector: i, pic });
  }
}
ok("every floor and ceiling flat E1M1 names is present in the WAD",
  missingPics.length === 0, { missing: missingPics.slice(0, 5), count: missingPics.length });

const missingTex = [];
for (let i = 0; i < level.sides.length; i += 1) {
  for (const t of [level.sides[i].upper, level.sides[i].lower, level.sides[i].middle]) {
    if (t === "" || t === "-") continue;
    if (!texdir.defs.has(t)) missingTex.push({ side: i, tex: t });
  }
}
ok("every wall texture E1M1 names is in the texture directory",
  missingTex.length === 0, { missing: missingTex.slice(0, 5), count: missingTex.length });

/* ---- the renderer ---------------------------------------------------------------------------- */

// Readings taken from ONE module instance, keyed by the clause that consumes each, so a control's
// declared subset is written in the clauses' own words.
//
// Coverage is read off `r.coverage` and NOT off a sentinel value in the frame. Both candidates were
// tried and both lie: index 0 is a legitimate colour, so counting zeros measures darkness (14,404
// against a true 5,239), and index 255 is a legitimate colormap output, so ten correctly drawn
// plane pixels on E4M3 read back as holes. A palette-indexed frame has no spare value.

function readingsOf(mod) {
  const lvl = mod.readLevel(wad, "E1M1");
  const r = mod.makeRenderer(wad, lvl);
  const si = mod.sectorAt(lvl, lvl.spawn.x, lvl.spawn.y);
  const view = {
    x: lvl.spawn.x, y: lvl.spawn.y, z: lvl.sectors[si].floor + 41,
    angle: lvl.spawn.angle * Math.PI / 180,
  };
  const st = mod.renderFrame(r, view);
  const { W: w, H: h } = mod;

  let unwritten = 0;
  for (let i = 0; i < w * h; i += 1) if (!r.coverage[i]) unwritten += 1;

  // Two visplanes sharing a key ARE expected to hold the same column -- the split exists so the
  // second span has somewhere to live, and 411 such pairs are correct on this frame. The invariant
  // is one level in: within ONE plane, a column is written at most once.
  // Is the near part of one surface brighter than the far part? Scored as luminance through
  // PLAYPAL over the largest floor plane, so it reads the picture rather than the light table's
  // own row number. A lighting table inverted, or absent, moves this.
  const pal = r.pals[0];
  const lumOf = (ix) => {
    const c = pal[ix];
    return (((c >>> 24) & 255) + ((c >>> 16) & 255) + ((c >>> 8) & 255)) / 3;
  };
  let floorPlane = null;
  for (const pl of r.planes) {
    if (pl.height !== lvl.sectors[si].floor || pl.pic !== lvl.sectors[si].floorPic) continue;
    let n = 0;
    for (let x = 0; x < w; x += 1) if (pl.top[x] >= 0) n += 1;
    if (!floorPlane || n > floorPlane.n) floorPlane = { pl, n };
  }
  const bandMean = (y0, y1) => {
    let s = 0, n = 0;
    for (let y = y0; y <= y1; y += 1) {
      for (let x = 0; x < w; x += 1) { s += lumOf(r.frame[y * w + x]); n += 1; }
    }
    return n ? s / n : 0;
  };

  /* EPISODE ONE WITH THE LIVE MOBJS, so there is something in front of a grate: a sweep with no
   * things has `maskedEarly` structurally zero. The comment above the clauses carries why this is
   * counted by WHEN rather than read off the picture (410). */
  let maskSegs = 0, maskEarly = 0, maskLate = 0, maskPixels = 0, maskFrames = 0, maskClip = 0;
  for (let mp = 1; mp <= 9; mp += 1) {
    let l = null;
    try { l = mod.readLevel(wad, `E1M${mp}`); } catch { l = null; }
    if (!l) continue;
    const rr = mod.makeRenderer(wad, l);
    const world = mod.makeWorld(l);
    const pl = mod.spawnPlayer(l);
    world.player = pl;
    for (let k = 0; k < 8; k += 1) {
      const mst = mod.renderFrame(rr, {
        x: pl.x, y: pl.y, z: pl.z + 41, angle: k * Math.PI / 4, sector: pl.sector,
        level: l, things: l.things, mobjs: world.mobjs, missiles: world.missiles,
      });
      maskFrames += 1;
      maskSegs += mst.maskedSegs; maskEarly += mst.maskedEarly;
      maskLate += mst.maskedLate; maskPixels += mst.maskedPixels;
      maskClip += mst.maskedClipped;
    }
  }

  return {
    maskedSegs: maskSegs,
    maskedEarly: maskEarly,
    maskedLate: maskLate,
    maskedPixels: maskPixels,
    maskedFrames: maskFrames,
    maskedClipped: maskClip,
    unwrittenPixels: unwritten,
    planePixels: st.planePixels,
    wallPixels: st.wallPixels,
    distinctIndices: new Set(r.frame).size,
    planeSpanClobbers: st.planeSpanClobbers,
    planeOverwrites: st.planeOverwrites,
    upperFootRows: st.upperFootRows,
    upperFootOffBottom: st.upperFootOffBottom,
    contrastDarker: st.contrastDarker,
    contrastBrighter: st.contrastBrighter,
    wallColumns: st.columns,
    floorTopRow: st.floorTopRow,
    ceilBottomRow: st.ceilBottomRow,
    /* How many visplanes one frame needs. A cost reading, and the one that can see `markceiling`
     * and `markfloor`: a seg that marks a plane it does not reveal paints the same flat over the
     * same rows, so no pixel of the frame differs -- `checkPlane` simply splits the plane again
     * and the frame is built out of more of them. */
    planes: st.planes,
    descentHits: (() => {
      let n = 0;
      for (let i = 0; i < lvl.subs.length; i += 1) {
        const { first, count } = lvl.subs[i];
        if (count < 3) continue;
        let sx = 0, sy = 0, m = 0;
        for (let k = 0; k < count; k += 1) {
          const s = lvl.segs[first + k];
          if (!s) continue;
          sx += (lvl.vertX[s.v1] + lvl.vertX[s.v2]) / 2;
          sy += (lvl.vertY[s.v1] + lvl.vertY[s.v2]) / 2;
          m += 1;
        }
        if (m && mod.subsectorAt(lvl, sx / m, sy / m) === i) n += 1;
      }
      return n;
    })(),
    /* The four strip payloads, and whether each carries written pixels.
     *
     * The one reading in this file that exercises `frameToStrips` rather than `r.frame`. A strip is
     * a payload with its OWN origin, so a row addressed by its position in the FRAME sends every
     * write for strips 1 to 3 past the end of a 50-row buffer, where an out-of-bounds assignment is
     * silently dropped. One strip of four arrives and the frame still looks like a room.
     *
     * Read by alpha and not by colour, for the reason the coverage mask exists: `encodeBitmap`
     * zero-fills, so alpha 0 is a payload nothing was written into, while palette index 0 is a
     * legitimate Doom colour. And the read-back arithmetic below is deliberately NOT the writer's —
     * it walks each buffer counting non-zero alpha bytes without computing a row address at all,
     * so a reader sharing the writer's expression cannot agree with it about a frame neither
     * addresses correctly. */
    stripsWritten: (() => {
      const shape = fbShape(w, h, mod.STRIPS);
      const zero = new Uint8Array(w * shape.rows * 4);
      const bufs = [];
      for (let s = 0; s < mod.STRIPS; s += 1) bufs.push(encodeBitmap(w, shape.rows, zero));
      mod.frameToStrips(r, r.pals[0], bufs, shape);
      const per = bufs.map((b) => {
        let n = 0;
        for (let i = BITMAP_HEADER + 3; i < b.length; i += 4) if (b[i] !== 0) n += 1;
        return n;
      });
      /* A string and not an object, and that is not a formatting choice. The control below compares
       * readings with `!==`, so an object reading differs by IDENTITY on every run and would be
       * reported as moved in every world — the control would have passed over a correct
       * `frameToStrips`. Measured: it did, until this was a primitive. A string also prints the
       * per-strip counts on the passing path, which is what makes the control evidence to someone
       * who did not write it. */
      return `${per.join(",")} of ${w * h}`;
    })(),
    /* Do the three ranges of a column meet exactly? Taken on E2M2 and at eight headings, for
     * `skySweepHoles`' reason: E1M1's start has no zero-height region in view, and that is the one
     * configuration where the rounding of a region's two ends decides whether a row is owned by
     * the ceiling span, by the wall, by the floor span, by two of them, or by nobody. A reading
     * taken on E1M1 alone cannot move for either half, which is what made two controls here reach
     * their subject and report nothing (467).
     *
     * Two numbers and not one, because the two failures are opposite and a control that produced
     * either would satisfy a combined reading: a row owned twice is a plane over a wall, a row
     * owned by nobody is a hole. */
    tileHoles: (() => {
      const l = mod.readLevel(wad, "E2M2");
      const rr = mod.makeRenderer(wad, l);
      const sec = mod.sectorAt(l, l.spawn.x, l.spawn.y);
      let u = 0;
      for (let k = 0; k < 8; k += 1) {
        mod.renderFrame(rr, { x: l.spawn.x, y: l.spawn.y,
          z: l.sectors[sec].floor + 41, angle: k * Math.PI / 4 });
        for (let i = 0; i < 320 * 200; i += 1) if (!rr.coverage[i]) u += 1;
      }
      return u;
    })(),
    tileOverwrites: (() => {
      const l = mod.readLevel(wad, "E2M2");
      const rr = mod.makeRenderer(wad, l);
      const sec = mod.sectorAt(l, l.spawn.x, l.spawn.y);
      let n = 0;
      for (let k = 0; k < 8; k += 1) {
        n += mod.renderFrame(rr, { x: l.spawn.x, y: l.spawn.y,
          z: l.sectors[sec].floor + 41, angle: k * Math.PI / 4 }).planeOverwrites;
      }
      return n;
    })(),
    nearFloorLit: floorPlane ? Math.round(bandMean(h - 40, h - 1)) : -1,
    midBandLit: Math.round(bandMean(100, 140)),
    sprites: st.sprites,
    spritePixels: st.spritePixels,
    missingFlats: st.missingFlats,
    // E1M3 looking east is the sky hack's own subject: the start room opens onto sky through a
    // two-sided line whose back ceiling is also sky, which is the only configuration the hack is
    // about. A reading taken on E1M1 could not move, because E1M1's start sees no sky at all.
    skySweepHoles: (() => {
      const l = mod.readLevel(wad, "E1M3");
      const rr = mod.makeRenderer(wad, l);
      const sec = mod.sectorAt(l, l.spawn.x, l.spawn.y);
      let u = 0;
      for (let k = 0; k < 8; k += 1) {
        rr.renderAt = null;
        mod.renderFrame(rr, { x: l.spawn.x, y: l.spawn.y,
          z: l.sectors[sec].floor + 41, angle: k * Math.PI / 4 });
        for (let i = 0; i < 320 * 200; i += 1) if (!rr.coverage[i]) u += 1;
      }
      return u;
    })(),
  };
}

const BASE = readingsOf(await import("../../src/bin/doom.mjs"));

ok("every pixel of the frame is written -- read off the coverage mask, not off a pixel value",
  BASE.unwrittenPixels === 0, { unwritten: BASE.unwrittenPixels });
/* The strip addressing, under node. `www/m37.html`'s pixel clauses cannot gate this on their own:
 * the page and the program share one `frameToStrips`, so a page comparing its own render to the
 * canvas agrees in both worlds. The browser catches it only through the per-strip ALPHA clause, and
 * that is one reading in one engine. This is the same break measured where it is cheap. */
ok("all four strip payloads carry written pixels, and together they are the whole frame",
  BASE.stripsWritten === `${[0, 1, 2, 3].map(() => (320 * 200) / 4).join(",")} of ${320 * 200}`,
  { got: BASE.stripsWritten });
ok("walls and planes both contribute, and together they cover the frame",
  BASE.wallPixels > 10000 && BASE.planePixels > 10000
  && BASE.wallPixels + BASE.planePixels >= 320 * 200,
  { wall: BASE.wallPixels, plane: BASE.planePixels });
ok("no visplane span was written over another -- R_CheckPlane split where it had to",
  BASE.planeSpanClobbers === 0, { clobbers: BASE.planeSpanClobbers });
/* A visplane may not paint a pixel something else already painted, and this is the reading
 * `unwrittenPixels` cannot be. The plane pass runs after every wall, so a seg that marks a span
 * it does not then clip away has the farthest sector's ceiling drawn over the nearest walls --
 * and the frame stays FULL, so the holes clause above is 0 in that world too. 8,375 of 46,172
 * plane pixels of this frame, with every other clause in this file green (467).
 * `--control stale-ceiling-clip` is that world and prints both numbers. */
ok("no visplane painted over a pixel a wall had already drawn",
  BASE.planeOverwrites === 0, { overwrites: BASE.planeOverwrites, of: BASE.planePixels });
/* An unpegged upper texture hangs by its FOOT. `R_StoreWallRange` puts `rw_toptexturemid` at
 * `backsector->ceilingheight + textureheight[toptexture]` when `ML_DONTPEGTOP` is absent, so the
 * texture's bottom edge rests on the back ceiling and a band shorter than the texture shows its
 * LAST rows. Anchored at row 0 instead, a door's lintel is cut from the top of its own art -- the
 * band is full, the pixel counts are identical, and the picture is of the wrong part of the
 * texture. `--control upper-anchored-at-the-back-ceiling` is that world.
 *
 * The floor is a tenth of the frame's columns and not a round number: a zero here would otherwise
 * read as "no unpegged upper was drawn", which is the shape of a clause that cannot fail. E1M1's
 * first frame draws 96 of 320. */
/* Doom's fake contrast. `R_StoreWallRange` darkens a seg whose vertices share a `y` by one light
 * level and brightens one whose vertices share an `x` by one, which is the only cue separating two
 * perpendicular walls of one texture at one sector light -- without it a corner is invisible and
 * the two faces read as a single sheet.
 *
 * Three readings because one would not say it was transcribed: BOTH arms must fire, or the sign
 * test is written the wrong way round and half the walls are adjusted backwards, and their sum
 * must be less than the frame's wall columns, or the diagonal case has been lost. The amount is
 * `wallLightRow`'s to carry and is a LEVEL rather than a colormap row -- a sector at light 0
 * cannot be darkened further, which is why the clamp is on the level. */
/* The eye line, read off the painted picture and asserted against the rows a reader is SHOWN.
 *
 * `centery` is `viewheight / 2` (`R_ExecuteSetViewSize`), and the viewheight a reader has here is
 * `VIEW_H` -- the status bar covers the rest. A floor plane cannot paint at or above the horizon
 * and a ceiling plane cannot paint at or below it, so the two readings straddle it; what pins the
 * row is how CLOSE the floor gets, since a floor running away from the camera approaches the eye
 * line and stops one or two rows short of it. At `H / 2` the nearest floor row is 102 against a
 * visible middle of 84, which is the view biased a sixth of its height upward (466).
 *
 * The ceiling side carries no tightness bound: the nearest ceiling in this frame is a room away
 * and stops eight rows short, which is the geometry and not the projection. */
ok("the eye line sits at the middle of the rows the status bar leaves visible",
  BASE.ceilBottomRow < VIEW_H / 2 && BASE.floorTopRow >= VIEW_H / 2
    && BASE.floorTopRow - VIEW_H / 2 <= 2,
  { eyeLine: VIEW_H / 2, nearestFloorRow: BASE.floorTopRow,
    lowestCeilingRow: BASE.ceilBottomRow });
ok("a wall running east-west is drawn darker and one running north-south brighter",
  BASE.contrastDarker > 0 && BASE.contrastBrighter > 0
    && BASE.contrastDarker + BASE.contrastBrighter < BASE.wallColumns,
  { darker: BASE.contrastDarker, brighter: BASE.contrastBrighter, of: BASE.wallColumns });
ok("an unpegged upper texture rests its own bottom on the back ceiling",
  BASE.upperFootRows * 10 > 320 && BASE.upperFootOffBottom === 0,
  { columns: BASE.upperFootRows, wrong: BASE.upperFootOffBottom });
ok("the frame uses a wide spread of the palette, not one shade",
  BASE.distinctIndices >= 60, { distinct: BASE.distinctIndices });
ok("no plane named a flat the WAD could not supply -- counted, not swallowed",
  BASE.missingFlats === 0, { missing: BASE.missingFlats });
ok("the things in view are projected and drawn, not merely counted",
  BASE.sprites > 10 && BASE.spritePixels > 200,
  { sprites: BASE.sprites, pixels: BASE.spritePixels });

// Every sprite name in `mobjinfo`'s table must resolve, with all eight captures. A misremembered
// four-letter name draws NOTHING and raises nothing: the thing is simply absent, which reads as a
// level with no monsters in it rather than as an error.
const sprDefs = readSpriteDefs(wad);
const badSprites = [];
for (const [ty, info] of Object.entries(THING_SPRITES)) {
  const d = sprDefs.get(info.s);
  if (!d) { badSprites.push(`${ty}: no sprite ${info.s}`); continue; }
  const fr = d.frames[info.f.charCodeAt(0) - 65];
  if (!fr) { badSprites.push(`${ty}: ${info.s} has no frame ${info.f}`); continue; }
  const holes = fr.lump.filter((l) => l < 0).length;
  if (holes) badSprites.push(`${ty}: ${info.s}${info.f} missing ${holes}/8 rotations`);
}
ok("every sprite THING_SPRITES names resolves, with all eight captures",
  badSprites.length === 0, { bad: badSprites.slice(0, 5), count: badSprites.length });

// And every doomednum the shipped maps place must be in the table, or the level loses things with
// no error. Scored over all 36 maps, not over the one the frame clauses use.
const usedTypes = new Set();
for (let ep = 1; ep <= 4; ep += 1) {
  for (let mp = 1; mp <= 9; mp += 1) {
    let l = null;
    try { l = readLevel(wad, `E${ep}M${mp}`); } catch { l = null; }
    if (l) for (const th of l.things) usedTypes.add(th.type);
  }
}
const unmapped = [...usedTypes]
  .filter((ty) => !THING_SPRITES[ty] && !THING_MARKERS.has(ty)).sort((x, y) => x - y);
ok("every thing type the 36 shipped maps place is either a marker or has a sprite",
  unmapped.length === 0, { types: usedTypes.size, unmapped });

// The whole product, not one view: every map from its own start, at eight headings. A hole is a
// region painted by nothing, and no camera position should produce one.
let sweepHoles = 0, sweepFrames = 0, sweepSky = 0, sweepOver = 0;
const holeAt = [];
const overAt = [];
for (let ep = 1; ep <= 4; ep += 1) {
  for (let mp = 1; mp <= 9; mp += 1) {
    let l = null;
    try { l = readLevel(wad, `E${ep}M${mp}`); } catch { l = null; }
    if (!l) continue;
    const rr = makeRenderer(wad, l);
    const sec = sectorAt(l, l.spawn.x, l.spawn.y);
    if (sec < 0) { holeAt.push(`E${ep}M${mp}: start outside every sector`); continue; }
    for (let k = 0; k < 8; k += 1) {
      const sst = renderFrame(rr, { x: l.spawn.x, y: l.spawn.y,
        z: l.sectors[sec].floor + 41, angle: k * Math.PI / 4 });
      sweepFrames += 1;
      if (rr.planes.some((pl) => pl.pic === "F_SKY1")) sweepSky += 1;
      if (sst.planeOverwrites) {
        sweepOver += sst.planeOverwrites;
        if (overAt.length < 6) overAt.push(`E${ep}M${mp}@${k * 45}: ${sst.planeOverwrites}`);
      }
      let u = 0;
      for (let i = 0; i < 320 * 200; i += 1) if (!rr.coverage[i]) u += 1;
      if (u) {
        sweepHoles += u;
        if (holeAt.length < 6) holeAt.push(`E${ep}M${mp}@${k * 45}: ${u}`);
      }
    }
  }
}
ok("every shipped map paints every pixel, from its own start, at eight headings",
  sweepHoles === 0 && sweepFrames >= 280,
  { frames: sweepFrames, holes: sweepHoles, where: holeAt });
ok("and the sky is actually reached by that sweep, so the sky path is not untested",
  sweepSky > 50, { framesWithSky: sweepSky, of: sweepFrames });
// The same sweep asked the other way round. A hole is a region painted by nothing; this is a
// region painted TWICE, by a plane over a wall, which no camera position should produce either.
ok("and no frame of that sweep has a visplane painted over a wall",
  sweepOver === 0 && sweepFrames >= 280,
  { frames: sweepFrames, overwrites: sweepOver, where: overAt });

/* A GRATE IS DRAWN IN DEPTH ORDER WITH THE SPRITES. `R_DrawMasked` (`r_things.c:891-894`) renders
 * a two-sided line's middle texture interleaved with the vissprites: one BEHIND a sprite is
 * rendered first by `R_DrawSprite` and the sprite lands on top, one in FRONT is left for the tail
 * loop and draws over the sprite. Drawn inline during the wall pass -- which is what this port did
 * -- every sprite afterwards covers it, so a monster behind a grate is drawn over the grate (410).
 *
 * THE PICTURE CANNOT BE READ FOR THIS. The two orders differ only where a sprite overlaps a grate
 * and every other pixel of both frames is identical, which is why the reading is WHEN each seg was
 * drawn. `maskedPixels` is the separate question of whether deferring the draw dropped the texture
 * altogether -- this change's own plausible failure. */
ok("a masked middle texture is drawn after the walls, never during them",
  BASE.maskedSegs > 0 && BASE.maskedSegs === BASE.maskedEarly + BASE.maskedLate
    && BASE.maskedPixels > 1000,
  { segs: BASE.maskedSegs, early: BASE.maskedEarly, late: BASE.maskedLate,
    pixels: BASE.maskedPixels, frames: BASE.maskedFrames });
/* The grate is clipped to its own height and hangs from the sector heights.
 *
 * The floor is ARITHMETIC and not a round number: the refused rows must be at least a twentieth of
 * the rows the masked pass considered, so an implementation that refuses one row in a thousand
 * fails where `> 0` would pass it. Measured at 2,624 refused of 38,700 considered, 6.8%. */
ok("a masked middle texture is clipped to its own height, never tiled down its opening",
  BASE.maskedClipped > 0 && BASE.maskedClipped * 20 > BASE.maskedClipped + BASE.maskedPixels,
  { refusedRows: BASE.maskedClipped, drawnRows: BASE.maskedPixels });
ok("and BOTH orders happen, so neither arm is untested",
  BASE.maskedEarly > 0 && BASE.maskedLate > 0,
  { behindASprite: BASE.maskedEarly, inFrontOfOne: BASE.maskedLate });


/* ---- the controls ---------------------------------------------------------------------------- */

const BREAKS = {
  "flip-side": {
    why: "the BSP partition sign inverted: the level renders inside out",
    find: "  return right < left ? 0 : 1;",
    with: "  return right < left ? 1 : 0;",
    mustMove: ["descentHits", "unwrittenPixels"],
    /* `stripsWritten` holds in every renderer break and moves only in `strip-row-offset`, which
     * is what separates a wrong PICTURE from a wrong PAYLOAD. `frameToStrips` writes alpha 255
     * for every pixel unconditionally, so the reading is about addressing and nothing else. */
    mustHold: ["stripsWritten"],
  },
  "no-plane-split": {
    why: "R_CheckPlane never splits, so the last seg to reach a column wins its visplane span",
    find: "    if (x > intrh) { p.minX = unionl; p.maxX = unionh; return p; }",
    with: "    { p.minX = unionl; p.maxX = unionh; return p; }",
    mustMove: ["unwrittenPixels", "planeSpanClobbers", "planePixels"],
    mustHold: ["descentHits", "stripsWritten"],
  },
  "sky-as-front-ceiling": {
    why: "the sky hack half-applied: the upper is skipped but the ceiling does not move with it",
    find: "          if (backSec.ceil < effCeil) {",
    with: "          if (backSec.ceil < effCeil && frontSec.ceilPic !== SKY_FLAT) {",
    mustMove: ["skySweepHoles"],
    mustHold: ["descentHits", "planeSpanClobbers", "stripsWritten"],
  },
  "strip-row-offset": {
    why: "a strip payload addressed by the FRAME row instead of the row within it: strips 1 to 3 "
      + "are written past the end of a 50-row buffer and dropped",
    find: "      const dst = BITMAP_HEADER + (y - top) * W * 4;",
    with: "      const dst = BITMAP_HEADER + y * W * 4;",
    /* ONLY the strip reading, and that precision is the point: the FRAME is drawn correctly in
     * this world. Every other reading here is taken off `r.frame` or `r.coverage`, which this
     * break does not touch, so a control that moved them too would mean a needle hitting the
     * renderer rather than the payload conversion. */
    mustMove: ["stripsWritten"],
    mustHold: ["descentHits", "unwrittenPixels", "wallPixels", "planePixels",
      "planeSpanClobbers"],
  },
  "plane-distance-flip": {
    why: "the visplane height difference the wrong way round, so the z guard eats every "
      + "plane pixel",
    find: "  const dh = view.z - p.height;",
    with: "  const dh = p.height - view.z;",
    mustMove: ["planePixels", "unwrittenPixels"],
    mustHold: ["descentHits", "wallPixels", "stripsWritten"],
  },

  /* THE WORLD THAT SHIPPED: the masked middle texture drawn inline, during the wall pass. Every
   * sprite afterwards lands on top of it, so a monster behind a grate is drawn over the grate --
   * a reader's "some objects are see through when it shouldn't be" (410).
   *
   * `maskedPixels` HOLDS, and that is the informative half: the same pixels are written in both
   * worlds and the frames differ only where a sprite overlaps one. A clause reading the picture,
   * or counting grate pixels, passes over this. */
  "grate-drawn-with-the-walls": {
    why: "a two-sided line's middle texture drawn during the wall pass instead of being saved for "
      + "`R_DrawMasked`, so it is painted before every sprite and anything behind it draws over "
      + "it (410)",
    /* ONE edit that is really the shipped world: the column is drawn inline AND left unrecorded,
     * so the deferred pass finds nothing to draw. Adding the inline draw alone would paint the
     * grate TWICE and move `wallPixels` while `maskedPixels` held -- a control that reaches its
     * subject and still reports the wrong thing.
     *
     * The opening starts at `bTopY + 1` and this read `bTopY` until 467 made `bTopY` the upper's
     * LAST row rather than the opening's first. The control still passed, because its declared
     * holds survived a row -- so a control and its subject had drifted by one row with nothing
     * reporting it. */
    find: "            ds.mu[k] = Math.floor(u);",
    with: "            drawColumn(x, Math.max(yTop, bTopY + 1), Math.min(yBot, bBotY - 1), ds.mTex,"
      + "\n              Math.floor(u), side.yOff, 1 / scale, row);"
      + "\n            ds.mu[k] = NO_MASKED;",
    /* `maskedSegs`, `maskedEarly` and `maskedLate` all HOLD, which is the informative half: the
     * seg is still visited in depth order and still counted, and the only difference is WHERE its
     * pixels were written.
     *
     * `wallPixels` HOLDS and `distinctIndices` MOVES, which looks contradictory and is the
     * measurement: those two are E1M1's FIRST frame, where the inline draw writes the same count
     * of pixels and then the gun paints over some of them. The count is the same picture; the
     * palette entries present are not. A declaration naming `wallPixels` was refused by the gate
     * for exactly that reason. */
    /* `midBandLit` was here and no longer moves. It is a luminance average over rows 100-140, and
     * once the clips tile the column (467) that band is painted by surfaces this break does not
     * touch -- the two worlds now agree to the rounded unit. `planeOverwrites` replaces it and is
     * the better reading anyway: an inline draw puts wall pixels in the OPENING, which belongs to
     * the sectors behind, and the plane pass then paints over them. */
    mustMove: ["maskedPixels", "distinctIndices", "planeOverwrites", "tileOverwrites"],
    mustHold: ["maskedSegs", "maskedEarly", "maskedLate", "maskedFrames", "descentHits",
      "unwrittenPixels", "tileHoles", "planePixels", "wallPixels"],
  },
  /* The world that shipped, and the one a reader reported: a seg that marked a plane and drew no
   * step left its column's clip where it found it, so every seg behind it marked a span from the
   * same stale row and the plane pass painted those spans over the walls.
   *
   * `unwrittenPixels` HOLDS, and that is the whole reason `planeOverwrites` had to exist: the
   * frame is FULL in this world, just full of the wrong surface. */
  "stale-ceiling-clip": {
    why: "a seg that marked a ceiling and drew no upper step leaves the clip alone, so the "
      + "farthest sector's ceiling is painted over the nearest walls (467)",
    /* The shipped test, verbatim: the BACK ceiling's own row, which in the no-upper case sits at
     * or above the front ceiling's -- so the clip is left short of the span the seg just marked
     * rather than past it. Writing it the other way round, `r.ceilClip[x] = bTopY`, OVER-closes
     * the column and makes holes instead, which is a third world and not the one that shipped. */
    find: "          } else if (markCeil) {"
      + "\n            r.ceilClip[x] = Math.max(r.ceilClip[x], yTop - 1);",
    with: "          } else if (bTopY - 1 >= yTop) {"
      + "\n            r.ceilClip[x] = Math.max(r.ceilClip[x], bTopY - 1);",
    /* `tileOverwrites` HOLDS at 0, and that is worth declaring rather than omitting: E2M2's own
     * start stacks no ceilings and so cannot see this defect at all. A reading on one map is not
     * a reading about the product, which is what the whole-sweep clause above is for. */
    mustMove: ["planeOverwrites"],
    mustHold: ["unwrittenPixels", "tileHoles", "tileOverwrites", "descentHits", "stripsWritten"],
  },
  /* The horizon left at the middle of the FRAME instead of the middle of the view. The bar still
   * covers the bottom 32 rows, so the eye line sits 16 rows below the middle of what a reader is
   * shown: more ceiling than floor, and the floor at the player's feet drawn into rows the bar is
   * about to cover. Every pixel is still written and nothing is painted twice, which is why this
   * needed a reading of its own. */
  "horizon-at-the-middle-of-the-frame": {
    why: "`centery` left at `H / 2` where `R_ExecuteSetViewSize` has it at `viewheight / 2`, so "
      + "the eye line is 16 rows below the middle of the rows the status bar leaves visible (466)",
    find: "const CENTER_Y = VIEW_H / 2;",
    with: "const CENTER_Y = H / 2;",
    mustMove: ["floorTopRow", "ceilBottomRow", "planePixels", "wallPixels"],
    mustHold: ["unwrittenPixels", "tileHoles", "planeOverwrites", "tileOverwrites",
      "planeSpanClobbers", "descentHits", "stripsWritten", "upperFootOffBottom"],
  },
  /* Doom without its fake contrast: every wall at its sector's own light, so two perpendicular
   * faces of one texture meet with nothing between them. The counters go to zero and the picture
   * moves with them, which is what says the adjustment reached pixels and not just a counter.
   *
   * `midBandLit` reads 32 against 33, and it did NOT move at all while the horizon was at the
   * middle of the frame (466): rows 100-140 then straddled the eye line and the two arms cancelled
   * in the mean. A luminance average is a poor instrument for a change that is symmetric by
   * construction, and that it moves here is an accident of which surfaces that band now shows --
   * which is why `distinctIndices` is the reading declared beside the counters. */
  "no-fake-contrast": {
    why: "every wall drawn at its sector's own light level, with no adjustment for the direction "
      + "it runs, so a corner between two faces of one texture is invisible (465)",
    find: "    const contrast = y1w === y2w ? -1 : (x1w === x2w ? 1 : 0);",
    with: "    const contrast = 0;",
    mustMove: ["contrastDarker", "contrastBrighter", "distinctIndices"],
    mustHold: ["wallColumns", "wallPixels", "planePixels", "unwrittenPixels", "tileHoles",
      "planeOverwrites", "descentHits", "stripsWritten"],
  },
  /* The anchor this port shipped: an unpegged upper texture hung by its TOP, where vanilla hangs
   * it by its bottom. Every pixel count holds -- the band is drawn, filled and counted either way
   * -- so the readings that move are the anchor's own and `distinctIndices`, the palette entries
   * the wrong rows of the texture happen to carry. */
  "upper-anchored-at-the-back-ceiling": {
    why: "an unpegged upper texture anchored with row 0 at the back ceiling instead of its "
      + "bottom edge, so a 128-row texture in a 32-row band shows its top rows where vanilla "
      + "shows its bottom ones (464)",
    find: "              ? frontSec.ceil : backSec.ceil + (upTex ? upTex.h : 0);",
    with: "              ? frontSec.ceil : backSec.ceil;",
    mustMove: ["upperFootOffBottom"],
    mustHold: ["upperFootRows", "unwrittenPixels", "tileHoles", "planeOverwrites",
      "planePixels", "wallPixels", "descentHits", "stripsWritten"],
  },
  /* Having the plane mistaken for revealing it. No pixel of the frame differs in this world, and
   * that is why the reading is the visplane COUNT: the seg marks a plane whose height, flat and
   * light are the back sector's own, so the span it hands over paints the identical rows in the
   * identical colour, and the only trace is `checkPlane` splitting the plane to hold it.
   *
   * It is a cost and not a defect once the ranges tile, which is the honest statement of what the
   * test buys. Before the rounding was fixed it WAS a defect: the clip closed a row the span did
   * not cover and E2M2's start lost 21 pixels to it. */
  "mark-without-revealing": {
    why: "`markceiling` answered by whether the plane EXISTS rather than by whether this seg "
      + "reveals it, so a line between two sectors with the same ceiling marks one anyway and the "
      + "frame is built out of more visplanes than it needs (467)",
    find: "      const markCeil = ceilPlane !== null && (solidWall",
    with: "      const markCeil = ceilPlane !== null && (true || solidWall",
    mustMove: ["planes"],
    mustHold: ["unwrittenPixels", "tileHoles", "planeOverwrites", "tileOverwrites",
      "descentHits", "stripsWritten", "planePixels", "wallPixels"],
  },
  /* The rounding, as one edit, and the direction it breaks in is measured rather than assumed: it
   * leaves rows nobody owns and never a row owned twice. The spans are derived from `cTop - 1` and
   * `cBot + 1`, so no rounding of `cTop`/`cBot` can put one on top of the wall -- the overlap has
   * its own control below, and the two errors are separable for that reason. */
  "round-both-ends": {
    why: "the top and the bottom of a region both rounded, where `R_RenderSegLoop` ceils the top "
      + "and floors the bottom, so a region whose two ends round together leaves a row the "
      + "ceiling span, the wall and the floor span all exclude (467)",
    find: "        const cTop = Math.ceil(CENTER_Y - (effCeil - view.z) * scale);"
      + "\n        const cBot = Math.floor(CENTER_Y - (frontSec.floor - view.z) * scale);",
    with: "        const cTop = Math.round(CENTER_Y - (effCeil - view.z) * scale);"
      + "\n        const cBot = Math.round(CENTER_Y - (frontSec.floor - view.z) * scale);",
    mustMove: ["tileHoles"],
    mustHold: ["planeOverwrites", "tileOverwrites", "descentHits", "stripsWritten"],
  },
  /* The off-by-one on its own, with the clip rule intact. It moves `planeOverwrites` by a band one
   * row deep along the foot of every wall and nothing else, which is what separates a flat eating
   * one row from a ceiling eating a wall. */
  "floor-span-on-the-wall-row": {
    why: "the floor plane marked from the wall's own last row instead of the row below it, so a "
      + "one-pixel band of flat is painted along the foot of every wall",
    find: "          const b0 = Math.max(cBot + 1, r.ceilClip[x] + 1), b1 = r.floorClip[x] - 1;",
    with: "          const b0 = Math.max(cBot, r.ceilClip[x] + 1), b1 = r.floorClip[x] - 1;",
    mustMove: ["planeOverwrites", "tileOverwrites"],
    mustHold: ["unwrittenPixels", "tileHoles", "descentHits", "stripsWritten",
      "planeSpanClobbers"],
  },
  /* The wrap a wall column needs and a masked column must not have. `R_DrawMaskedColumn` walks
   * POSTS and stops; a row past the end of the texture has no post and shows what is behind the
   * line (`r_things.c:351-385`). Wrapping tiles a grate down a tall window. */
  "grate-tiles-vertically": {
    why: "a masked middle texture repeats down its whole opening, as a wall texture does, so a "
      + "grate in a tall window is drawn as a stack of grates and the room behind it is never seen",
    find: "      if (!wrap && (v < 0 || v >= tex.h)) "
      + "{ stats.maskedClipped += 1; v += texVStep; continue; }",
    with: "      if (false) { v += texVStep; continue; }",
    mustMove: ["maskedClipped", "maskedPixels"],
    mustHold: ["maskedSegs", "maskedEarly", "maskedLate", "maskedFrames", "unwrittenPixels"],
  },
  /* The positioning this port shipped: the texture's row 0 put at the top of whatever the clip
   * left, rather than at the height `R_RenderMaskedSegRange` hangs it from. */
  "grate-anchored-to-the-opening": {
    why: "the masked middle texture's row 0 is anchored at the top of the clipped opening instead "
      + "of at the sector heights `ML_DONTPEGBOTTOM` chooses between (`r_segs.c:243-257`), so "
      + "every grate slides with its window rather than hanging where the line hangs it",
    find: "        (ds.mTop[k] - topScreen) * vStep + ds.mYOff, vStep, ds.mRow[k], false);",
    with: "        ds.mYOff, vStep, ds.mRow[k], false);",
    mustMove: ["maskedPixels", "maskedClipped"],
    mustHold: ["maskedSegs", "maskedEarly", "maskedLate", "maskedFrames", "unwrittenPixels"],
  },
};

if (process.argv.includes("--readings")) {
  for (const [k, v] of Object.entries(BASE)) console.log(`  ${k} = ${v}`);
  process.exit(0);
}

if (process.argv.includes("--controls")) {
  for (const [tag, b] of Object.entries(BREAKS)) {
    console.log(`\n--control ${tag}\n  ${b.why}`);
    console.log(`  must move: ${b.mustMove.join(", ")}`);
    console.log(`  must hold: ${b.mustHold.join(", ") || "(nothing declared)"}`);
  }
  process.exit(0);
}

const tagAt = process.argv.indexOf("--control");
if (tagAt >= 0) {
  const tag = process.argv[tagAt + 1];
  const b = BREAKS[tag];
  if (!b) {
    console.log(`FAIL  unknown control ${JSON.stringify(tag)}; `
      + `have ${Object.keys(BREAKS).join(", ")}`);
    process.exit(4);
  }
  const src = path.join(REPO, "src", "bin", "doom.mjs");
  const text = fs.readFileSync(src, "utf8");
  const hits = text.split(b.find).length - 1;
  if (hits !== 1) {
    // Loud, and naming the file. A needle that stopped matching makes the break vacuous, and a
    // vacuous break reports PASS -- the worst outcome a harness has available.
    console.log(`FAIL  ${tag}'s needle matched ${hits} times, not once`);
    console.log(`       ${JSON.stringify(b.find)}`);
    process.exit(4);
  }
  const at = path.join(path.dirname(new URL(import.meta.url).pathname), `patched-${tag}.mjs`);
  fs.writeFileSync(at, text.replace(b.find, b.with));
  let got;
  try { got = readingsOf(await import(`${at}?${Date.now()}`)); } finally { fs.unlinkSync(at); }

  const moved = Object.keys(BASE).filter((k) => BASE[k] !== got[k]);
  const held = Object.keys(BASE).filter((k) => !moved.includes(k));
  console.log(`\n--control ${tag}: ${b.why}`);
  // Printed on the passing path too: a control that says PASS without saying what it measured is
  // not evidence to anyone who did not write it.
  for (const k of moved) console.log(`     moved  ${k}: ${BASE[k]} -> ${got[k]}`);
  for (const k of held) console.log(`     held   ${k}: ${BASE[k]}`);
  const missed = b.mustMove.filter((k) => !moved.includes(k));
  const strayed = b.mustHold.filter((k) => !held.includes(k));
  console.log("");
  if (missed.length) {
    console.log(`FAIL  ${tag} did not move ${missed.join(", ")}, so those clauses prove nothing`);
  }
  if (strayed.length) {
    console.log(`FAIL  ${tag} also moved ${strayed.join(", ")}, which it declared it would not`);
  }
  if (!missed.length && !strayed.length) {
    console.log(`PASS  ${tag} moved exactly what it declared: ${b.mustMove.join(", ")}`);
  }
  process.exit(missed.length || strayed.length ? 4 : 0);
}

/* ---- verdict --------------------------------------------------------------------------------- */

const failed = results.filter((r) => !r.ok);
console.log("");
console.log(failed.length
  ? `FAIL  ${failed.length}/${results.length}: ${failed.map((r) => r.name).join("; ")}`
  : `PASS  ${results.length} clauses: freedoom1.wad decodes -- ${wad.count} lumps, `
    + `${pals.length} palettes, ${cmap.rows} colormaps, ${texdir.defs.size} textures, `
    + `${flats.length} flats, ${sprites.length} sprite lumps; E1M1's `
    + `${c.nodes}-node BSP descends correctly for ${hit} subsectors; and its first frame is `
    + `${BASE.wallPixels} wall + ${BASE.planePixels} plane pixels over `
    + `${BASE.distinctIndices} palette entries with ${BASE.unwrittenPixels} holes`);
process.exit(failed.length ? 1 : 0);
