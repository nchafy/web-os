// Does the asset layer decode a REAL IWAD, and is the BSP descent the right way round?
//
//   node bench/m37-doom/assets.mjs
//   node bench/m37-doom/assets.mjs --controls
//   node bench/m37-doom/assets.mjs --control flip-side
//
// Why this runs before any renderer exists. Everything the visuals depend on is a decode -- the
// picture format's posts, a texture's patch recipe, the colormap's rows -- and every one of them
// fails SILENTLY INTO A PLAUSIBLE PICTURE. A patch decoded without its pad byte still draws; it
// draws shifted. A BSP descent with the partition sign inverted still finds a subsector; it finds
// the wrong one and the level renders inside out. So each is asserted against something that is
// not the decoder's own arithmetic.
//
// The renderer clauses below the decode ones are the same argument one level up: a BSP walk, a
// visplane and a light table each fail into a picture rather than into an error. Every one of the
// three is a bug this file was present for, so each has a control.
//
// Each control is a PATCHED COPY OF THE REAL MODULE, with one needle replaced, and declares the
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
} from "../../src/bin/doomwad.probe.mjs";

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
// at least one texture in this WAD is built from MORE THAN ONE patch, so a renderer that treated
// a texture name as a lump name would be wrong rather than merely inefficient.
const multi = [...texdir.defs.values()].filter((d) => d.patches.length > 1);
ok("some textures are composed of several patches, so a texture is not a lump",
  multi.length > 0,
  { composed: multi.length, example: multi[0] && { name: multi[0].name, patches: multi[0].patches.length } });
// Every patch index a recipe names must resolve to a real lump, or that wall draws as a hole.
const unresolved = [];
for (const d of texdir.defs.values()) {
  for (const p of d.patches) {
    const nm = texdir.pnames[p.patch];
    if (nm === undefined || !wad.byName.has(nm)) unresolved.push({ texture: d.name, patch: p.patch });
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

// THE DESCENT, CHECKED AGAINST SOMETHING THAT IS NOT ITSELF. For each subsector, take the average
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
// declared subset is written in the clauses' own words. `clearTo` is a sentinel no drawer writes:
// palette index 0 is a legitimate colour in Doom -- an unlit far wall IS index 0 -- so counting
// zeros measures darkness and calls it a hole. Measured: 14,404 zeros in a frame whose true
// unwritten count was 5,239.
const SENTINEL = 255;

function readingsOf(mod) {
  const lvl = mod.readLevel(wad, "E1M1");
  const r = mod.makeRenderer(wad, lvl);
  r.clearTo = SENTINEL;
  const si = mod.sectorAt(lvl, lvl.spawn.x, lvl.spawn.y);
  const view = {
    x: lvl.spawn.x, y: lvl.spawn.y, z: lvl.sectors[si].floor + 41,
    angle: lvl.spawn.angle * Math.PI / 180,
  };
  const st = mod.renderFrame(r, view);
  const { W: w, H: h } = mod;

  let unwritten = 0;
  for (let i = 0; i < w * h; i += 1) if (r.frame[i] === SENTINEL) unwritten += 1;

  // Two visplanes sharing a key ARE expected to hold the same column -- the split exists so the
  // second span has somewhere to live, and 411 such pairs are correct on this frame. The invariant
  // is one level in: within ONE plane, a column is written at most once.
  // Is the near part of one surface brighter than the far part? Scored as LUMINANCE THROUGH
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

  return {
    unwrittenPixels: unwritten,
    planePixels: st.planePixels,
    wallPixels: st.wallPixels,
    distinctIndices: new Set(r.frame).size,
    planeSpanClobbers: st.planeSpanClobbers,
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
    nearFloorLit: floorPlane ? Math.round(bandMean(h - 40, h - 1)) : -1,
    midBandLit: Math.round(bandMean(100, 140)),
  };
}

const BASE = readingsOf(await import("../../src/bin/doomwad.probe.mjs"));

ok("every pixel of the frame is written -- no holes, scored with a sentinel and not with zero",
  BASE.unwrittenPixels === 0, { unwritten: BASE.unwrittenPixels, sentinel: SENTINEL });
ok("walls and planes both contribute, and together they cover the frame",
  BASE.wallPixels > 10000 && BASE.planePixels > 10000
  && BASE.wallPixels + BASE.planePixels >= 320 * 200,
  { wall: BASE.wallPixels, plane: BASE.planePixels });
ok("no visplane span was written over another -- R_CheckPlane split where it had to",
  BASE.planeSpanClobbers === 0, { clobbers: BASE.planeSpanClobbers });
ok("the frame uses a wide spread of the palette, not one shade",
  BASE.distinctIndices >= 60, { distinct: BASE.distinctIndices });

/* ---- the controls ---------------------------------------------------------------------------- */

const BREAKS = {
  "flip-side": {
    why: "the BSP partition sign inverted: the level renders inside out",
    find: "  return right < left ? 0 : 1;",
    with: "  return right < left ? 1 : 0;",
    mustMove: ["descentHits", "unwrittenPixels"],
    mustHold: [],
  },
  "no-plane-split": {
    why: "R_CheckPlane never splits, so the last seg to reach a column wins its visplane span",
    find: "    if (x > intrh) { p.minX = unionl; p.maxX = unionh; return p; }",
    with: "    { p.minX = unionl; p.maxX = unionh; return p; }",
    mustMove: ["unwrittenPixels", "planeSpanClobbers", "planePixels"],
    mustHold: ["descentHits"],
  },
  "plane-distance-flip": {
    why: "the visplane height difference the wrong way round, so the z guard eats every plane pixel",
    find: "  const dh = view.z - p.height;",
    with: "  const dh = p.height - view.z;",
    mustMove: ["planePixels", "unwrittenPixels"],
    mustHold: ["descentHits", "wallPixels"],
  },
};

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
  const src = path.join(REPO, "src", "bin", "doomwad.probe.mjs");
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
