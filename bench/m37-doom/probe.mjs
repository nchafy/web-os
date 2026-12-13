// M37's measurement: can a process render a Doom map fast enough to walk around in, and is the
// picture it draws the one the geometry describes?
//
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m37-doom/probe.mjs
//   node --experimental-loader ./bench/m20-verbs/loader.mjs \
//        bench/m37-doom/probe.mjs --prove-failure
//
// The loader is `bench/m20-verbs/loader.mjs`, unchanged: `src/bin/doom.mjs` imports
// `/src/abi.mjs`, which is an absolute specifier only the kernel's module map resolves.
//
// What this measures that M33 could not. M33 priced the CHANNEL -- four payloads and one display
// list, five syscalls a frame -- and it deliberately used the cheapest per-pixel generator there
// is, so that the generator would not hide the channel. The cost of a real renderer is therefore
// exactly the half M33 left open, and it is the half that decides whether this is playable.
//
// Nothing here opens a window or makes a syscall. Every function it drives is pure over its
// arguments, which is what lets a frame be rendered and inspected pixel by pixel under plain node.
// The syscall half is M33's, already measured, and `www/m37.html` is where the two meet in a real
// browser.
//
// The pixels are asserted and not photographed. An inert renderer and a working one produce the
// same screenshot if nobody reads the buffer, so every clause below reads the bytes the program
// wrote: that the frame is covered, that a wall occupies the rows the projection puts it at, that a
// portal reveals the far sector, and that turning all the way round comes back.
//
// `--prove-failure` runs every break in `BREAKS` and `--control <tag>` runs one. Each is a patched
// copy of the real module -- one needle replaced, imported, driven -- and each declares the
// readings it must move and the readings it must not. It exits 0 when every break moved exactly its
// declared set, 4 when one did not or when a needle stopped matching. That polarity is the opposite
// of a normal run and is the point. The first version of this flag reached exactly one expression,
// `clean: INVERT ? undefined : ...`, so it inverted nothing, reported `failed: 0` and exited 0 in
// every world while being cited as this check's control address -- a failure path that has never
// fired has not been checked.

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import {
  W, H, STRIPS, parseWad, readMap, sectorAt, nearestHit, renderFrame, stepCamera,
  crossedInto, freshKeys, applyKey, shadeOf, stripsError,
} from "../../src/bin/doom.mjs";
import {
  fbShape, encodeBitmap, BITMAP_HEADER, WEV_KEY, WKEY_LEFT,
} from "../../src/abi.mjs";

const INVERT = process.argv.includes("--prove-failure");
const CONTROL = (() => {
  const i = process.argv.indexOf("--control");
  return i >= 0 ? process.argv[i + 1] || "" : "";
})();

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const WAD = path.join(REPO, "src", "share", "webos1.wad");

/* ---- the clause ledger ----------------------------------------------------------------------- */

let results = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  results.push({ name, ok, got, want });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  if (!ok) console.log(`       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`);
  return ok;
};
const checkThat = (name, cond, detail) => {
  results.push({ name, ok: Boolean(cond), detail });
  console.log(`${cond ? "ok  " : "FAIL"} ${name}`);
  if (!cond) console.log(`       ${JSON.stringify(detail)}`);
  return Boolean(cond);
};

/* ---- the frame under test -------------------------------------------------------------------- */

/** A set of zeroed strip payloads, shaped exactly as the program allocates them. */
function freshBufs(shape) {
  const zero = new Uint8Array(W * shape.rows * 4);
  const bufs = [];
  for (let s = 0; s < shape.strips; s += 1) bufs.push(encodeBitmap(W, shape.rows, zero));
  return bufs;
}

/** The pixel at `(sx, sy)` of a frame held as strips, as `[r,g,b,a]`.
 *
 *  This is the inverse of the program's own `paintSpan` addressing and it is written here rather
 *  than imported, deliberately: a reader that shared the writer's arithmetic would agree with it
 *  about a frame neither draws correctly, which is the defect the four-strip shape invites. */
function pixelAt(bufs, shape, sx, sy) {
  const s = Math.floor(sy / shape.rows);
  const row = sy - s * shape.rows;
  const at = BITMAP_HEADER + (row * W + sx) * 4;
  const b = bufs[s];
  return [b[at], b[at + 1], b[at + 2], b[at + 3]];
}

/** How many pixels of the frame carry a written alpha. The coverage clause's instrument. */
function covered(bufs, shape) {
  let n = 0;
  for (let sy = 0; sy < H; sy += 1) {
    for (let sx = 0; sx < W; sx += 1) if (pixelAt(bufs, shape, sx, sy)[3] === 255) n += 1;
  }
  return n;
}

/** The rows of column `sx` whose colour differs from the row above, as a list of boundaries. A
 *  column of a flat-shaded world is a few bands, and where the bands change is where the geometry
 *  says a surface does. */
function bandsIn(bufs, shape, sx) {
  const edges = [];
  let prev = pixelAt(bufs, shape, sx, 0).join(",");
  for (let sy = 1; sy < H; sy += 1) {
    const here = pixelAt(bufs, shape, sx, sy).join(",");
    if (here !== prev) edges.push(sy);
    prev = here;
  }
  return edges;
}

/* ---- §1 the WAD on disk parses, and is the map the generator declares ------------------------ */

const raw = new Uint8Array(fs.readFileSync(WAD));
const wad = parseWad(raw);
checkThat("the generated WAD parses", typeof wad === "object", wad);
if (typeof wad === "string") {
  console.log("the WAD does not parse, so nothing below can run");
  process.exit(1);
}
check("it is a PWAD with the eleven lumps the format wants",
  [wad.magic, wad.lumps.length], ["PWAD", 11]);
check("the lumps are in the format's own order",
  wad.lumps.map((l) => l.name),
  ["E1M1", "THINGS", "LINEDEFS", "SIDEDEFS", "VERTEXES", "SEGS", "SSECTORS", "NODES",
    "SECTORS", "REJECT", "BLOCKMAP"]);
// The nodes are empty on purpose and the renderer does not read them. Asserted so a later
// change which starts emitting them has to come through this clause and say why.
check("SEGS, SSECTORS, NODES and BLOCKMAP are empty, which is why vanilla would refuse this map",
  ["SEGS", "SSECTORS", "NODES", "BLOCKMAP"].map((n) => wad.lumps.find((l) => l.name === n).size),
  [0, 0, 0, 0]);

const map = readMap(raw, wad, "E1M1");
checkThat("E1M1 loads", typeof map === "object", map);
if (typeof map === "string") {
  console.log("the map does not load, so nothing below can run");
  process.exit(1);
}
check("it carries the geometry scripts/mkwad.py declares",
  [map.lines.length, map.sectors.length, map.things.length, map.sides.length],
  [14, 3, 4, 16]);
check("two of the fourteen linedefs are portals and the rest are solid",
  [map.lines.filter((l) => l.twoSided).length, map.lines.filter((l) => l.solid).length],
  [2, 12]);
// Solid and blocking are separate questions and this map answers them the same way. Asserted as a
// pair so a map that marks a portal impassable is a change to this clause and not a surprise.
check("every solid line blocks and no portal does",
  map.lines.map((l) => [l.solid, l.blocking]).filter(([s, b]) => s !== b).length, 0);
check("the player start is thing type 1, in a sector, facing east",
  [map.spawn.x, map.spawn.y, map.spawn.angle, map.spawn.type, map.startSector],
  [256, 256, 0, 1, 0]);
check("the three sectors have the floors, ceilings and lights the generator wrote",
  map.sectors.map((s) => [s.floor, s.ceil, s.light]),
  [[0, 128, 192], [0, 96, 112], [32, 160, 224]]);

/* ---- §2 the map's own geometry answers before anything is drawn ------------------------------ */

// Point location, at a place in each sector and at one outside the map. The outside case is the
// clause that matters: a crossing count that mis-parities returns a sector for a point in the void,
// and the renderer would then start its walk inside a wall.
check("a point in each room finds its sector, and a point outside finds none",
  [sectorAt(map, 256, 256), sectorAt(map, 640, 256), sectorAt(map, 1000, 256),
    sectorAt(map, -100, 256), sectorAt(map, 256, 700)],
  [0, 1, 2, -1, -1]);

// The ray east from the start crosses the corridor portal before it reaches anything solid, and
// the distance is the room's width. Asserted as a number because the projection divides by it.
{
  const hit = nearestHit(map, 0, 256, 256, 1, 0, 0);
  check("a ray east from the start meets the portal at the room's edge",
    [hit === null, hit && Math.round(hit.t), hit && map.lines[hit.line].twoSided],
    [false, 256, true]);
}
// And a ray west meets the solid west wall at the same distance, which is the control for the one
// above: both are 256 away, and only one of them is a portal.
{
  const hit = nearestHit(map, 0, 256, 256, -1, 0, 0);
  check("a ray west meets a solid wall at the same distance",
    [hit && Math.round(hit.t), hit && map.lines[hit.line].solid], [256, true]);
}

/* ---- §3 the frame is covered, which is what the strip arithmetic is for ---------------------- */

const shape = fbShape(W, H, STRIPS);
check("the frame's shape is four strips of 320x50, each one syscall",
  [shape.strips, shape.rows, shape.chunks, shape.syscallsPerFrame, shape.appendCopy],
  [4, 50, 1, 5, 0]);
check("doom accepts the strip counts fbtest accepts and refuses the rest",
  [stripsError(4), stripsError(1), stripsError(3), stripsError(0)],
  [null, null, "does not divide 200 rows", "not a positive whole number of strips"]);

const cam0 = { x: map.spawn.x, y: map.spawn.y, ang: 0, sector: map.startSector };
const bufs = freshBufs(shape);
const stats = renderFrame(map, cam0, bufs, shape);

// EVERY pixel, not most. A renderer that indexed strips by the frame row rather than by the row
// within the strip leaves three of the four bands black, and the picture still looks plausible in
// a screenshot of the top quarter.
check("every pixel of the frame is written", covered(bufs, shape), W * H);
// No column leaked out of the map. This world is closed, so a column that ran out of segments is a
// walk that lost its sector -- the symptom of an off-by-one in the portal step.
check("no column left the closed map", [stats.columns, stats.openColumns], [W, 0]);
checkThat("the walk crossed the portal it was aimed at",
  stats.portals > 0 && stats.segments > stats.columns,
  { portals: stats.portals, segments: stats.segments, columns: stats.columns });
// Overdraw is a measurement rather than a limit: the bands a near segment draws are painted over
// by the ones behind it only where the clip bounds had not closed, so a ratio near 1 is the
// visplane logic working and a large one would mean it is not.
checkThat("overdraw is under two times the frame",
  stats.pixels >= W * H && stats.pixels < 2 * W * H,
  { pixels: stats.pixels, frame: W * H, ratio: Number((stats.pixels / (W * H)).toFixed(3)) });

/* ---- §4 the picture is the one the geometry describes ---------------------------------------- */

// A column down the middle of the view is looking east through the corridor portal, so it has more
// bands than a column at the far left, which is looking at a flat solid wall. This is the clause
// that fails if the portal is drawn as a wall.
{
  const mid = bandsIn(bufs, shape, Math.floor(W / 2));
  const edge = bandsIn(bufs, shape, 0);
  checkThat("the column through the portal has more bands than one facing a solid wall",
    mid.length > edge.length, { middle: mid, edge: edge });
}
// The horizon. The eye is 41 above a floor at 0 with a ceiling at 128, so the wall straight ahead
// spans rows either side of the middle and the ceiling band is the shorter of the two.
{
  const col = Math.floor(W / 2);
  const rows = [];
  for (let sy = 0; sy < H; sy += 1) rows.push(pixelAt(bufs, shape, col, sy));
  const top = rows[0];
  const bottom = rows[H - 1];
  checkThat("the top of the frame is not the same colour as the bottom",
    top.join() !== bottom.join(), { top, bottom });
}
// Walking toward a wall makes it taller, which is the projection's whole claim.
//
// Measured by scanning UP from the horizon rather than by taking the first band edge. The eye is
// always between its sector's floor and ceiling, so the middle row of a column aimed at a wall is
// always on that wall, and the first row above it that differs is the wall's top. Taking the first
// edge from the top instead reported nothing at all for the near case -- a wall 64 units away fills
// the column completely, so it has no edges, and a clause that needed one called the strongest
// evidence of a working projection a failure.
function wallTopIn(bufs, shape, sx) {
  const mid = Math.floor(H / 2);
  const want = pixelAt(bufs, shape, sx, mid).join(",");
  for (let sy = mid; sy >= 0; sy -= 1) {
    if (pixelAt(bufs, shape, sx, sy).join(",") !== want) return sy + 1;
  }
  return 0;
}
{
  // Facing west down room A, where the centre column meets the west wall head on at a known
  // distance: 256 units from the start and 64 from close up.
  const far = { x: 256, y: 256, ang: Math.PI, sector: 0 };
  const near = { x: 64, y: 256, ang: Math.PI, sector: 0 };
  const bf = freshBufs(shape);
  const bn = freshBufs(shape);
  renderFrame(map, far, bf, shape);
  renderFrame(map, near, bn, shape);
  const col = Math.floor(W / 2);
  const topFar = wallTopIn(bf, shape, col);
  const topNear = wallTopIn(bn, shape, col);
  // The projection puts the ceiling edge at `H/2 + (eye - ceil) * FOCAL / t`, which is row 46 at
  // 256 units and off the top of the frame at 64. So the near wall reaches row 0 and the far one
  // does not, and the arithmetic is checked rather than the direction alone.
  checkThat("a wall seen from nearer is taller, and at 64 units it fills the column",
    topNear < topFar && topNear === 0 && topFar > 40 && topFar < 52,
    { topNear, topFar, predictedFar: Math.round(H / 2 + (41 - 128) * ((W / 2) / 1) / 256) });
}
// The far room's floor is 32 above the corridor's, so looking east through both portals shows a
// step up. The clause reads the program's own portal counter rather than a pixel, because which
// row the step lands on is the projection's business and whether the step is drawn at all is the
// renderer's.
{
  const inCorridor = { x: 640, y: 256, ang: 0, sector: 1 };
  const b = freshBufs(shape);
  const s = renderFrame(map, inCorridor, b, shape);
  check("standing in the corridor, the frame is covered and every column closes",
    [covered(b, shape), s.openColumns], [W * H, 0]);
  checkThat("looking east from the corridor crosses into the far room",
    s.portals > 0, { portals: s.portals });
}

// Shading is monotonic in distance, which is the only thing that makes a flat-shaded world legible
// as depth. Asserted on the function rather than on pixels so the claim is about the rule.
{
  const a = shadeOf("STARTAN3", 192, 64, [1, 1, 1]);
  const b = shadeOf("STARTAN3", 192, 1024, [1, 1, 1]);
  // Luminance falls, and no channel rises. Asserted as the sum plus a per-channel bound rather
  // than as three strict inequalities: a channel whose hash byte is small rounds to the same
  // value at both distances -- `STARTAN3`'s red is 1 near and 1 far -- so demanding that every
  // channel strictly fall failed over a correct falloff.
  const sum = (c) => c[0] + c[1] + c[2];
  checkThat("the same texture is dimmer further away, and no channel is brighter",
    sum(a) > sum(b) && a.every((v, i) => v >= b[i]),
    { near: a, far: b, nearSum: sum(a), farSum: sum(b) });
}
// And two different names are two different colours, which is what stands in for textures. A hash
// that collided on this map's three wall names would render it as one surface.
{
  const names = ["STARTAN3", "BROWN96", "COMPTALL", "FLOOR4_8", "CEIL3_5", "FLOOR7_1"];
  const seen = new Set(names.map((n) => shadeOf(n, 192, 256, [1, 1, 1]).join(",")));
  check("the six surface names in this map shade to six distinct colours", seen.size, names.length);
}

/* ---- §5 turning and walking ------------------------------------------------------------------ */

// A full turn comes back to the same picture. This is the clause that catches an angle that drifts
// -- a renderer accumulating error per frame looks fine for a second and wrong after a minute.
{
  const b1 = freshBufs(shape);
  const b2 = freshBufs(shape);
  renderFrame(map, { ...cam0, ang: 0 }, b1, shape);
  renderFrame(map, { ...cam0, ang: Math.PI * 2 }, b2, shape);
  let same = true;
  for (let s = 0; s < shape.strips && same; s += 1) {
    for (let i = 0; i < b1[s].length; i += 1) {
      if (b1[s][i] !== b2[s][i]) { same = false; break; }
    }
  }
  checkThat("a full turn renders the same frame", same, { ang: Math.PI * 2 });
}

// Walking into the west wall does not pass through it. The wall is at x=0 and the radius is 16, so
// no number of steps west may put the eye past 16.
{
  let cam = { x: 256, y: 256, ang: Math.PI, sector: 0 };
  const keys = freshKeys();
  keys.forward = true;
  for (let i = 0; i < 200; i += 1) cam = stepCamera(map, cam, keys, 1 / 35);
  checkThat("two hundred steps west stop at the wall", cam.x >= 16 && cam.x < 40, { x: cam.x });
}
// And walking east from the start reaches the corridor, which is the portal-crossing half of the
// same loop: the sector must change without a search.
{
  let cam = { x: 256, y: 256, ang: 0, sector: 0 };
  const keys = freshKeys();
  keys.forward = true;
  const seen = new Set([cam.sector]);
  for (let i = 0; i < 200; i += 1) {
    cam = stepCamera(map, cam, keys, 1 / 35);
    seen.add(cam.sector);
  }
  check("walking east crosses both portals and ends in the far room",
    [[...seen].sort(), cam.sector], [[0, 1, 2], 2]);
}
// The crossing test itself, at a step that does not cross anything. A function that answered a
// sector for every step would move the player through walls on a straight corridor.
check("a step inside one sector crosses nothing", crossedInto(map, 0, 100, 100, 120, 120), -1);

// The keyboard's two halves. Arrows arrive as keysyms and letters as bytes, and a reader of only
// one answers half a keyboard.
{
  const keys = freshKeys();
  // The keysym rides `c` and the byte count rides `a`, per `keysymOf` and `keyBytesOf` in
  // `src/abi.mjs`. Built from the imported names rather than from literals, because a fixture that
  // put the keysym in `b` was read as "no key" and scored the renderer for the probe's mistake.
  const arrow = { type: WEV_KEY, mods: 0, a: 0, b: 0, c: WKEY_LEFT };
  const letter = { type: WEV_KEY, mods: 0, a: 1, b: 0x77, c: 0 };
  const took = [applyKey(keys, arrow, true), keys.left, applyKey(keys, letter, true), keys.forward];
  const junk = applyKey(keys, { type: WEV_KEY, mods: 0, a: 1, b: 0x5A, c: 0 }, true);
  check("an arrow keysym and a letter byte both reach the camera, and an unbound key is refused",
    [...took, junk], [true, true, true, true, false]);
}

/* ---- §6 the rate, which is the question M33 left open ---------------------------------------- */

/** Render `n` frames from a walking camera and report the per-frame cost.
 *
 *  A walking camera and not a fixed one: a fixed view renders one set of segments every time and
 *  the branch predictor learns it, so the figure would be the best case rather than the typical. */
function rate(n) {
  const b = freshBufs(shape);
  let cam = { x: 256, y: 256, ang: 0, sector: 0 };
  const keys = freshKeys();
  keys.forward = true;
  const each = [];
  let segments = 0;
  const t0 = performance.now();
  for (let i = 0; i < n; i += 1) {
    cam = stepCamera(map, cam, keys, 1 / 35);
    if (cam.x > 1200) { cam = { x: 256, y: 256, ang: 0, sector: 0 }; }
    const a = performance.now();
    segments += renderFrame(map, cam, b, shape).segments;
    each.push(performance.now() - a);
  }
  const ms = performance.now() - t0;
  const sorted = each.slice().sort((p, q) => p - q);
  return {
    frames: n,
    ms: Number(ms.toFixed(2)),
    fps: Number(((n * 1000) / ms).toFixed(2)),
    meanMs: Number((each.reduce((p, q) => p + q, 0) / n).toFixed(4)),
    p95Ms: Number((sorted[Math.floor(n * 0.95)] || 0).toFixed(4)),
    maxMs: Number((sorted[n - 1] || 0).toFixed(4)),
    segmentsPerFrame: Number((segments / n).toFixed(1)),
  };
}

const measured = rate(300);

// The budget. M33 measured the channel at 28 ms a frame for 35 fps, so what a renderer may spend
// is that interval minus the channel's own share. The clause is deliberately generous -- a tenth of
// the interval -- because this is a node figure on one machine and the browser is where it counts;
// what it rules out is a renderer that is the wrong order of magnitude.
const BUDGET_MS = 2.8;
checkThat("a frame renders inside a tenth of the 28 ms pace",
  measured.p95Ms < BUDGET_MS, { p95Ms: measured.p95Ms, budgetMs: BUDGET_MS, measured });

// The cost is per segment and not per frame, which is the stated consequence of casting rays
// instead of walking a BSP. Measured here so the limitation is a number: the segment count per
// frame is what a bigger map multiplies.
checkThat("the frame's cost is accounted in segments, and this map's count is small",
  measured.segmentsPerFrame >= W && measured.segmentsPerFrame < 4 * W,
  { segmentsPerFrame: measured.segmentsPerFrame, columns: W });

/* ---- §7 what a bigger map would cost, as arithmetic rather than a guess ---------------------- */

// The renderer searches the lines of the sector it is in, so cost scales with lines per sector
// and not with the map's total. A synthetic sector with many lines is the honest way to price that,
// and it is what constraint 388 rests on.
{
  const fat = JSON.parse(JSON.stringify({
    name: map.name, lines: map.lines, sides: map.sides,
    sectors: map.sectors.map((s) => ({ ...s })), things: map.things, spawn: map.spawn,
    startSector: map.startSector,
  }));
  // Twenty copies of every line index into sector 0's list. The geometry is unchanged, so the
  // picture is identical and only the search is longer -- which isolates the search.
  const base = map.sectors[0].lines.slice();
  fat.sectors[0].lines = [];
  for (let k = 0; k < 20; k += 1) fat.sectors[0].lines.push(...base);
  const b = freshBufs(shape);
  const t0 = performance.now();
  for (let i = 0; i < 30; i += 1) renderFrame(fat, cam0, b, shape);
  const fatMs = (performance.now() - t0) / 30;
  const thin = freshBufs(shape);
  const t1 = performance.now();
  for (let i = 0; i < 30; i += 1) renderFrame(map, cam0, thin, shape);
  const thinMs = (performance.now() - t1) / 30;
  measured.linesPerSectorScaling = {
    thinMs: Number(thinMs.toFixed(4)),
    fatMs: Number(fatMs.toFixed(4)),
    linesMultiplied: 20,
    costMultiplied: Number((fatMs / thinMs).toFixed(2)),
  };
  // Twenty times the lines costs well under twenty times the frame, because a column stops at its
  // first solid wall and most of the added lines are behind it. The clause asserts the shape of the
  // curve, not a constant: what would falsify it is linear scaling, which would mean the early-out
  // is not working.
  checkThat("twenty times the lines in a sector costs less than twenty times the frame",
    fatMs / thinMs > 1.5 && fatMs / thinMs < 20,
    measured.linesPerSectorScaling);
}

/* ---- the breaks -------------------------------------------------------------------------------
   Each break is a patched copy of the real module, one needle replaced, imported and driven. It is
   not a local re-implementation of the defect, and the difference is load-bearing: a probe that
   writes the broken arithmetic itself asserts its own arithmetic and would go on passing over a
   renderer that had been deleted. The needles here are the ones `scripts/check.py`'s
   `_m37_frame_row_offset` patches in the SERVED file, so the node lever and the browser lever are
   the same edit to the same line.

   Each break declares the readings it MUST move and the readings it MUST NOT, by the name of the
   clause that consumes each. A break satisfied by any difference verifies nothing. */

const CLEAN = results.slice();

/** The real module with one needle replaced, written beside this file and imported.
 *
 *  `import()` caches by specifier, so each patch gets its own filename. The copy sits next to the
 *  original rather than in a temp directory because `src/bin/doom.mjs` imports `/src/abi.mjs` by
 *  root-absolute specifier and only `bench/m20-verbs/loader.mjs` resolves it — a copy outside the
 *  tree resolves nothing. */
async function loadPatched(tag, find, replace) {
  const src = path.join(REPO, "src", "bin", "doom.mjs");
  const text = fs.readFileSync(src, "utf8");
  const n = text.split(find).length - 1;
  if (n !== 1) {
    // Loud, and naming the file: a needle that stopped matching makes every break below vacuous,
    // and a vacuous break reports PASS. That is the harness dishonesty CLAUDE.md names as the worst
    // outcome available.
    console.log(`FAIL  the needle for ${tag} matched ${n} times in src/bin/doom.mjs, not once`);
    console.log(`       needle ${JSON.stringify(find)}`);
    process.exit(4);
  }
  const at = path.join(path.dirname(new URL(import.meta.url).pathname), `patched-${tag}.mjs`);
  fs.writeFileSync(at, text.replace(find, replace));
  try {
    return await import(`${at}?${Date.now()}`);
  } finally {
    fs.unlinkSync(at);
  }
}

/** Every reading a break is scored on, taken from one module instance. Keyed by the name of the
 *  clause that consumes it, so a declared subset is written in the clauses' own words. */
function readingsOf(mod) {
  const b = freshBufs(shape);
  mod.renderFrame(map, { ...cam0 }, b, shape);
  const rows = shape.rows;
  const perStrip = [];
  for (let s = 0; s < shape.strips; s += 1) {
    let n = 0;
    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < W; x += 1) if (b[s][BITMAP_HEADER + (y * W + x) * 4 + 3] === 255) n += 1;
    }
    perStrip.push(n);
  }
  const near = mod.shadeOf("STARTAN3", 192, 64, [1, 1, 1]);
  const far = mod.shadeOf("STARTAN3", 192, 1024, [1, 1, 1]);
  const sum = (c) => c[0] + c[1] + c[2];
  const names = ["STARTAN3", "BROWN96", "COMPTALL", "FLOOR4_8", "CEIL3_5", "FLOOR7_1"];
  return {
    "every pixel of the frame is written": covered(b, shape),
    "every strip carries the pixels it was given": perStrip.join(","),
    "the same texture is dimmer further away, and no channel is brighter":
      sum(near) > sum(far) && near.every((v, i) => v >= far[i]),
    "the six surface names in this map shade to six distinct colours":
      new Set(names.map((nm) => mod.shadeOf(nm, 192, 256, [1, 1, 1]).join(","))).size,
  };
}

const BASE = readingsOf(await import("../../src/bin/doom.mjs"));

/** Run one break and score it against its own declaration. */
async function breakRun(tag, find, replace, mustMove, mustHold) {
  const got = readingsOf(await loadPatched(tag, find, replace));
  const moved = Object.keys(BASE).filter((k) => JSON.stringify(BASE[k]) !== JSON.stringify(got[k]));
  const held = Object.keys(BASE).filter((k) => !moved.includes(k));
  console.log("");
  // Printed on the passing path and not only on the failing one: a control that says PASS without
  // saying what it measured cannot be read as evidence by anyone who did not write it.
  for (const k of moved) console.log(`     moved  ${k}: ${JSON.stringify(BASE[k])} -> `
    + `${JSON.stringify(got[k])}`);
  checkThat(`${tag}: it moved every reading it declared`,
    mustMove.every((k) => moved.includes(k)),
    { declared: mustMove, moved, base: BASE, got });
  checkThat(`${tag}: and it moved nothing it declared it would not`,
    mustHold.every((k) => held.includes(k)),
    { declared: mustHold, held, moved, base: BASE, got });
}

const BREAKS = Object.freeze({
  /* The strip addressed by the FRAME row instead of the row within it. The coverage readings are
     the ones that must move; `shadeOf` is pure over its arguments and the writer cannot reach it,
     so both shading readings must hold. */
  "strip-row-offset": Object.freeze({
    find: "const at = BITMAP_HEADER + ((y - top) * W + sx) * 4;",
    replace: "const at = BITMAP_HEADER + (y * W + sx) * 4;",
    mustMove: ["every pixel of the frame is written",
      "every strip carries the pixels it was given"],
    mustHold: ["the same texture is dimmer further away, and no channel is brighter",
      "the six surface names in this map shade to six distinct colours"],
  }),
  /* Distance stops dimming anything. The mirror of the first: the frame is written correctly and
     only the falloff reading moves, which is what keeps the two breaks from proving one fact
     twice. The distinct-colours reading must hold, because the hash is what separates the names
     and the falloff only scales it. */
  "no-falloff": Object.freeze({
    find: "const FALLOFF = 900;",
    replace: "const FALLOFF = Infinity;",
    mustMove: ["the same texture is dimmer further away, and no channel is brighter"],
    mustHold: ["every pixel of the frame is written",
      "every strip carries the pixels it was given",
      "the six surface names in this map shade to six distinct colours"],
  }),
});

if (CONTROL || INVERT) {
  const tags = INVERT ? Object.keys(BREAKS) : [CONTROL];
  for (const tag of tags) {
    const b = BREAKS[tag];
    if (!b) {
      console.log(`FAIL  no break named ${tag}; have ${Object.keys(BREAKS).join(", ")}`);
      process.exit(4);
    }
    results = [];
    // eslint-disable-next-line no-await-in-loop
    await breakRun(tag, b.find, b.replace, b.mustMove, b.mustHold);
    const red = results.filter((r) => !r.ok);
    if (red.length) {
      console.log(`\nFAIL  ${tag} did not move its declared set: `
        + `${red.map((r) => r.name).join("; ")}`);
      process.exit(4);
    }
    console.log(`PASS  ${tag} moved exactly its declared set`);
  }
  console.log(`\nPASS  ${tags.length} real break(s), each caught, each moving only what it `
    + `declared, over ${Object.keys(BASE).length} readings of the real module`);
  process.exit(0);
}

/* ---- the verdict ----------------------------------------------------------------------------- */

const failed = results.filter((r) => !r.ok);
console.log("");
console.log(failed.length
  ? `FAIL  ${failed.length}/${results.length} clauses: ${failed.map((r) => r.name).join("; ")}`
  : `PASS  ${results.length} clauses: E1M1 renders at ${measured.fps} fps under node, frame mean `
    + `${measured.meanMs} ms and p95 ${measured.p95Ms} ms over ${measured.segmentsPerFrame} `
    + "segments a frame");
console.log(JSON.stringify({
  ok: failed.length === 0,
  total: results.length,
  failed: failed.length,
  failures: failed,
  measured,
  stats,
  clean: INVERT ? undefined : CLEAN.length,
  note: "node has none of the browser's four real costs; www/m37.html is where the frame is timed "
    + "against a real Atomics.wait park, a real putImageData and a real compositor",
}, null, 2));
process.exit(failed.length ? 1 : 0);
