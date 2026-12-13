// `doom`: walk a Doom map, drawn through the syscall channel and nothing else.
//
// Everything this program does to the system it does through a syscall: `open`, `read` and `close`
// for the WAD, `win_create` and `win_surface` for the frame, `dataobj_create` and `dataobj_set`
// for the pixels, `win_draw` for the display list, `poll` and `win_read` for the keyboard,
// `clock_nanosleep` for the pace. It holds no handle, no canvas and no capability -- the frame
// reaches the screen as four bitmap payloads and one display list, which is what M33 priced at
// five syscalls a frame. A software renderer is the case `DL_BLIT` exists for, and this is the
// first one in the tree that is not a test pattern.
//
// What this renders, and what it does not. The honest list, because the name on the tin is the
// biggest claim in this repository:
//
//   reads     a real WAD: the lump directory, THINGS, LINEDEFS, SIDEDEFS, VERTEXES, SECTORS
//   draws     walls, portals, floors and ceilings, by casting one ray per screen column
//   does not  walk a BSP, read SEGS or NODES, draw textures, draw sprites, or run a single actor
//
// So it is a Doom map renderer and a Doom player's eye, and it is not the game. There are no
// monsters, no weapons and no doors, because none of those is a question about the operating
// system and all of them are weeks of content. What was in question is whether a process holding
// only integers can run a perspective software renderer at a playable rate over the one channel it
// is allowed, and that is what this answers. Constraint 387 carries the rate.
//
// Why a ray per column rather than a BSP walk. Doom's renderer traverses a precompiled tree to get
// its segments in front-to-back order, and `scripts/mkwad.py` writes no tree -- building one is a
// real piece of work that answers no question here. Casting a ray instead gets the same ordering
// from the geometry itself, at O(columns * lines in the sector) rather than O(columns * log lines).
// The cost of that choice is a number and not a guess: `bench/m37-doom/probe.mjs` measures it per
// frame against the line count, and constraint 388 states the map size where it stops being free.
//
// The column walk is Doom's own algorithm even so. Each column carries a top and a bottom clip
// bound, portals are followed through to the first solid wall, and a sector's floor and ceiling are
// filled in the band each segment reveals. That is what a visplane is, one column wide.

import {
  DOBJ_BITMAP, DOBJ_CAP, DOBJ_MAX_BYTES, EINTR, EHOSTGONE,
  POLLIN, POLLHUP, POLLERR, POLLNVAL,
  WEV_KEY, WEV_CLOSE, WEV_RESIZE,
  WKEY_LEFT, WKEY_RIGHT, WKEY_UP, WKEY_DOWN,
  BITMAP_HEADER, encodeBitmap, encodeBlit, fbShape, keysymOf, keyBytesOf,
} from "/src/abi.mjs";

const NAME = "doom";

/** The frame, in device pixels. 320 by 200 is mode 13h, which is the resolution the question is
 *  about: it is what Doom shipped at and what M33 priced the channel at. */
export const W = 320;
export const H = 200;

/** How many bitmap payloads one frame is. Four, for `src/bin/fbtest.mjs`'s measured reason: each
 *  strip stays under `MAX_INLINE` so it is one `dataobj_set` with no append recopy, and four of
 *  them plus one `win_draw` is five syscalls. `fbShape` in `src/abi.mjs` is the arithmetic. */
export const STRIPS = 4;

/** The window, in CSS px. Larger than the surface on purpose, as `fbtest` has it: the page
 *  stretches the backing store to the frame, so a surface pixel is visibly not a device pixel and
 *  the picture reads as the era it is from. */
const WIN_W = 960;
const WIN_H = 600;

/**
 * The projection, in one place because three expressions read it.
 *
 * `PLANE` is the tangent of half the horizontal field of view, so 1 is 90 degrees -- Doom's. A
 * column's ray is `dir + plane * c` for `c` in -1..1, and because `plane` is perpendicular to a
 * unit `dir`, the intersection parameter that comes back IS the perpendicular distance. That is
 * what makes the walls flat instead of barrelled, and it is why nothing here calls `cos` per
 * column to undo a fisheye it never introduced.
 *
 * `FOCAL` is therefore `(W / 2) / PLANE` and not a second constant: a focal length that disagreed
 * with the plane width would project a different field of view than the rays sample.
 */
const PLANE = 1;
const FOCAL = (W / 2) / PLANE;

/** The eye, in map units above the floor of the sector it stands in. Doom's `VIEWHEIGHT`. */
const EYE = 41;

/** The player's half-width, for the one collision test. Doom's player radius, which is 16 and not
 *  the 32 of `MAXRADIUS` -- that is the largest of any actor, and using it here would stop a
 *  player entering a 48-unit doorway the map intends to be passable. */
const RADIUS = 16;

/** Movement, per second rather than per tic. Doom ran a fixed 35 Hz tic and scaled nothing; this
 *  loop's interval is a flag, so a speed in units per tic would make the player faster on a slower
 *  pace. The turn is radians per second. */
const MOVE_SPEED = 300;
const TURN_SPEED = 2.4;

/** Frames per second to aim for, as the interval between them. 28 ms is `fbtest`'s measured floor:
 *  the smallest whole millisecond at or above 35 fps, and `clock_nanosleep` truncates to whole
 *  milliseconds, so 29 would be 34.48 with no step in between. */
export const INTERVAL_MS_DEFAULT = 28;

/** How long the process may live. The frames are not the lifetime: this program holds its window
 *  up and keeps answering keys until the ceiling, so a ceiling is what bounds it. The default
 *  matches `fbtest`'s for the same reason -- `www/shell.mjs` stages a program with the live
 *  ceiling, and `check_landing` asserts that the ceiling reaches the argv. */
export const CEILING_MS = 300000;

/** How long a key poll parks for when the renderer is idle. Only bounds how late the ceiling is
 *  noticed, since the frame pace is the nanosleep below. */
const POLL_MS = 4;

/** How many portals one column may cross before the walk gives up. A map whose two-sided lines
 *  form a cycle would otherwise spin forever on one column, and a bound is the only thing that
 *  cannot. Thirty-two is past any sightline this renderer's maps have. */
const MAX_PORTALS = 32;

/** Below this, two numbers are the same number. The intersection test divides by a cross product,
 *  and a ray exactly along a wall is the case that produces an infinity rather than a miss. */
const EPS = 1e-9;

/** How far past a portal the next segment search starts, in map units. A portal's own line is a
 *  member of both sectors' line lists, so the walk would find it again at the same distance and
 *  stand still. A thousandth of a unit is far below anything the geometry resolves. */
const STEP_OFF = 1e-3;

/** The lumps a map needs, and the width of one record in each. A map missing any of these is
 *  refused by name rather than rendered as an empty room. */
const MAP_LUMPS = Object.freeze({
  THINGS: 10,
  LINEDEFS: 14,
  SIDEDEFS: 30,
  VERTEXES: 4,
  SECTORS: 26,
});

/**
 * Every lump that belongs to a map, including the five this renderer does not read.
 *
 * The ones it ignores still have to be named here, because a map's extent in the directory is
 * found by walking forward to the next marker and a marker is a zero-length lump. `SEGS`,
 * `SSECTORS`, `NODES`, `REJECT` and `BLOCKMAP` are all legitimately empty -- `scripts/mkwad.py`
 * writes them so -- and a walk that treated the first empty lump as the next map's marker stopped
 * before `SECTORS` and reported a map with no sectors. Measured against the generated WAD, where
 * three empty lumps sit between `VERTEXES` and `SECTORS`.
 */
const MAP_MEMBER = Object.freeze(new Set([
  "THINGS", "LINEDEFS", "SIDEDEFS", "VERTEXES", "SEGS", "SSECTORS", "NODES", "SECTORS",
  "REJECT", "REJECTS", "BLOCKMAP", "BEHAVIOR", "SCRIPTS",
]));

/** The format's "no sidedef", which is what makes a linedef one-sided. Unsigned: a reader that
 *  sign-extended it would index a sidedef at 65535. */
const NO_SIDEDEF = 0xFFFF;

/** The two linedef flags this renderer reads. Solidity comes from the flag and from the absence of
 *  a back side, and the two are asked separately -- a map may mark a portal blocking, which stops a
 *  player without stopping the view. */
const ML_BLOCKING = 0x0001;
const ML_TWO_SIDED = 0x0004;

/** Thing type 1 is player one's start. A map with none is refused: picking a corner instead would
 *  put the eye inside a wall and render a screen of one colour, which reads as a broken renderer
 *  rather than as a map with no start. */
const THING_PLAYER_ONE = 1;

/* ---- the WAD, as pure functions over bytes ---------------------------------------------------
   Nothing below reads a file. The bytes arrive from `run`, so every parser here runs under node in
   `bench/m37-doom/probe.mjs` against the real file with no kernel at all. */

/** An eight-byte lump name, stopped at the field width and not at a zero. The format gives the
 *  field no terminator, so an eight-character name fills it exactly. */
function nameAt(bytes, off) {
  let end = off + 8;
  for (let i = off; i < off + 8; i += 1) {
    if (bytes[i] === 0) { end = i; break; }
  }
  let s = "";
  for (let i = off; i < end; i += 1) s += String.fromCharCode(bytes[i]);
  return s;
}

/**
 * The lump directory, or a string saying why there is none.
 *
 * A string and not a throw, because every caller here has a reader to tell and `run` prints it:
 * a WAD that is actually a PNG is a thing a person does, not a defect.
 */
export function parseWad(bytes) {
  if (!bytes || bytes.length < 12) return "shorter than a WAD header";
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = nameAt(bytes, 0).slice(0, 4);
  if (magic !== "IWAD" && magic !== "PWAD") {
    return `magic is ${JSON.stringify(magic)} and not IWAD or PWAD`;
  }
  const count = dv.getInt32(4, true);
  const at = dv.getInt32(8, true);
  if (count < 0 || at < 12) return `a directory of ${count} lumps at offset ${at}`;
  if (at + count * 16 > bytes.length) {
    return `a directory of ${count} lumps at ${at} runs past ${bytes.length} bytes`;
  }
  const lumps = [];
  for (let i = 0; i < count; i += 1) {
    const off = at + i * 16;
    const pos = dv.getInt32(off, true);
    const size = dv.getInt32(off + 4, true);
    if (size < 0 || (size > 0 && (pos < 12 || pos + size > bytes.length))) {
      return `lump ${i} runs from ${pos} for ${size} bytes, outside the file`;
    }
    lumps.push({ name: nameAt(bytes, off + 8), pos, size });
  }
  return { magic, lumps };
}

/**
 * Read one map out of a parsed WAD, or a string saying why not.
 *
 * The map's lumps are the ones that FOLLOW its marker, in the format's own order, and they are
 * taken by position rather than by searching the whole directory for the name. A WAD holding two
 * maps has two lumps called `SECTORS`, so a search by name would mix one map's sectors into
 * another's geometry and render a world that is in neither.
 */
export function readMap(bytes, wad, mapName) {
  const start = wad.lumps.findIndex((l) => l.name === mapName);
  if (start < 0) {
    const maps = wad.lumps.filter((l) => l.size === 0).map((l) => l.name).join(" ");
    return `no lump called ${mapName}; markers present: ${maps || "none"}`;
  }
  const want = {};
  for (let i = start + 1; i < wad.lumps.length; i += 1) {
    const l = wad.lumps[i];
    if (Object.prototype.hasOwnProperty.call(MAP_LUMPS, l.name)) {
      // The first of each after the marker, so a second map's lumps further down cannot win.
      if (want[l.name] === undefined) want[l.name] = l;
    } else if (!MAP_MEMBER.has(l.name)) {
      // A lump that is not a map member at all ends this map, whatever its size. Testing the size
      // instead stopped at `SEGS`, which is a map member and is legitimately empty.
      break;
    }
  }
  for (const [name, width] of Object.entries(MAP_LUMPS)) {
    if (!want[name]) return `${mapName} has no ${name} lump`;
    if (want[name].size % width !== 0) {
      return `${mapName}'s ${name} is ${want[name].size} bytes, not a multiple of ${width}`;
    }
  }

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const vcount = want.VERTEXES.size / MAP_LUMPS.VERTEXES;
  const vx = new Int32Array(vcount);
  const vy = new Int32Array(vcount);
  for (let i = 0; i < vcount; i += 1) {
    vx[i] = dv.getInt16(want.VERTEXES.pos + i * 4, true);
    vy[i] = dv.getInt16(want.VERTEXES.pos + i * 4 + 2, true);
  }

  const scount = want.SECTORS.size / MAP_LUMPS.SECTORS;
  const sectors = [];
  for (let i = 0; i < scount; i += 1) {
    const off = want.SECTORS.pos + i * MAP_LUMPS.SECTORS;
    sectors.push({
      floor: dv.getInt16(off, true),
      ceil: dv.getInt16(off + 2, true),
      floorTex: nameAt(bytes, off + 4),
      ceilTex: nameAt(bytes, off + 12),
      light: dv.getInt16(off + 20, true),
      lines: [],
    });
  }

  const dcount = want.SIDEDEFS.size / MAP_LUMPS.SIDEDEFS;
  const sides = [];
  for (let i = 0; i < dcount; i += 1) {
    const off = want.SIDEDEFS.pos + i * MAP_LUMPS.SIDEDEFS;
    sides.push({
      upper: nameAt(bytes, off + 4),
      lower: nameAt(bytes, off + 12),
      middle: nameAt(bytes, off + 20),
      sector: dv.getUint16(off + 28, true),
    });
  }

  const lcount = want.LINEDEFS.size / MAP_LUMPS.LINEDEFS;
  const lines = [];
  for (let i = 0; i < lcount; i += 1) {
    const off = want.LINEDEFS.pos + i * MAP_LUMPS.LINEDEFS;
    const v1 = dv.getUint16(off, true);
    const v2 = dv.getUint16(off + 2, true);
    const flags = dv.getUint16(off + 4, true);
    const front = dv.getUint16(off + 10, true);
    const back = dv.getUint16(off + 12, true);
    if (v1 >= vcount || v2 >= vcount) return `${mapName}: linedef ${i} names a missing vertex`;
    if (front >= dcount) return `${mapName}: linedef ${i} names a missing front sidedef`;
    if (back !== NO_SIDEDEF && back >= dcount) {
      return `${mapName}: linedef ${i} names a missing back sidedef`;
    }
    const fsec = sides[front].sector;
    const bsec = back === NO_SIDEDEF ? -1 : sides[back].sector;
    if (fsec >= scount || (bsec >= 0 && bsec >= scount)) {
      return `${mapName}: linedef ${i} names a missing sector`;
    }
    lines.push({
      x1: vx[v1], y1: vy[v1], x2: vx[v2], y2: vy[v2],
      flags, front, back, fsec, bsec,
      // Solid to the eye when there is nothing on the other side. Asked separately from
      // `blocking`, which is solid to the player: a map may make a portal impassable.
      solid: back === NO_SIDEDEF,
      blocking: (flags & ML_BLOCKING) !== 0 || back === NO_SIDEDEF,
      twoSided: (flags & ML_TWO_SIDED) !== 0 && back !== NO_SIDEDEF,
    });
  }

  // Which lines bound which sector. This is what the ray walk searches instead of a BSP, and it is
  // the whole reason the cost is per sector rather than per map.
  for (let i = 0; i < lines.length; i += 1) {
    sectors[lines[i].fsec].lines.push(i);
    if (lines[i].bsec >= 0) sectors[lines[i].bsec].lines.push(i);
  }

  const tcount = want.THINGS.size / MAP_LUMPS.THINGS;
  const things = [];
  for (let i = 0; i < tcount; i += 1) {
    const off = want.THINGS.pos + i * MAP_LUMPS.THINGS;
    things.push({
      x: dv.getInt16(off, true),
      y: dv.getInt16(off + 2, true),
      angle: dv.getInt16(off + 4, true),
      type: dv.getUint16(off + 6, true),
    });
  }
  const spawn = things.find((t) => t.type === THING_PLAYER_ONE);
  if (!spawn) return `${mapName} has no thing of type ${THING_PLAYER_ONE}, so it has no start`;

  const map = { name: mapName, lines, sides, sectors, things, spawn };
  const sector = sectorAt(map, spawn.x, spawn.y);
  if (sector < 0) return `${mapName}'s start at ${spawn.x},${spawn.y} is in no sector`;
  map.startSector = sector;
  return map;
}

/* ---- geometry -------------------------------------------------------------------------------- */

/**
 * Which sector a point is in, or -1.
 *
 * A crossing count against each sector's own boundary, which is correct for any closed polygon and
 * does not assume the sector is convex. Called once, for the start: the walking player's sector is
 * tracked through the portal it crosses instead, as Doom tracks it, because a crossing count per
 * frame would be the per-map cost this renderer is trying not to pay.
 */
export function sectorAt(map, x, y) {
  for (let s = 0; s < map.sectors.length; s += 1) {
    let crossings = 0;
    for (const li of map.sectors[s].lines) {
      const l = map.lines[li];
      // Only the lines that actually bound THIS sector. A portal is in both lists, and counting it
      // for the sector it merely adjoins would make the parity wrong on both sides.
      if (l.fsec !== s && l.bsec !== s) continue;
      const { y1, y2 } = l;
      if ((y1 > y) === (y2 > y)) continue;
      const t = (y - y1) / (y2 - y1);
      if (l.x1 + t * (l.x2 - l.x1) > x) crossings += 1;
    }
    if (crossings % 2 === 1) return s;
  }
  return -1;
}

/**
 * The nearest line of `sec` the ray `o + t*d` meets beyond `minT`, as `{t, line}`, or null.
 *
 * `t` is the perpendicular distance and not a length along the ray, because `d` is built as
 * `dir + plane * c` over a unit `dir` -- see `PLANE`. Returning it directly is what keeps the
 * projection flat.
 */
export function nearestHit(map, sec, ox, oy, dx, dy, minT) {
  let bestT = Infinity;
  let best = -1;
  for (const li of map.sectors[sec].lines) {
    const l = map.lines[li];
    const ex = l.x2 - l.x1;
    const ey = l.y2 - l.y1;
    const den = dx * ey - dy * ex;
    if (den > -EPS && den < EPS) continue; // the ray runs along the wall
    const ax = l.x1 - ox;
    const ay = l.y1 - oy;
    const t = (ax * ey - ay * ex) / den;
    if (t <= minT || t >= bestT) continue;
    const u = (ax * dy - ay * dx) / den;
    if (u < 0 || u > 1) continue; // past an end of the segment
    bestT = t;
    best = li;
  }
  return best < 0 ? null : { t: bestT, line: best };
}

/* ---- shading --------------------------------------------------------------------------------- */

/**
 * A colour for a surface, from its texture name, its sector's light and how far away it is.
 *
 * The name is hashed into a hue rather than looked up, because `scripts/mkwad.py` writes no texture
 * lumps and a generated WAD has no pixels to sample. This is stated wherever the renderer is
 * described: the walls are flat-shaded, the variety between them is the name, and a commercial WAD
 * would render in these same flat colours rather than in its own art. Reading the real `TEXTURE1`,
 * `PNAMES` and patch lumps is the next piece of work, and it is not done.
 *
 * The distance term is the part that is not decoration. Without it every wall of a sector is one
 * colour and the geometry reads as a flat cutout, so the falloff is what makes the picture legible
 * as depth. It is `1 / (1 + t / FALLOFF)` rather than Doom's light table, which is a 32-step ramp
 * indexed by distance and sector light together.
 */
const FALLOFF = 900;

export function shadeOf(name, light, t, tint) {
  let h = 2166136261;
  for (let i = 0; i < name.length; i += 1) {
    h ^= name.charCodeAt(i);
    h = (h * 16777619) >>> 0;
  }
  // Three bytes out of the hash, kept away from the low bits, which vary least between names that
  // share a prefix -- and every Doom texture name does.
  const r = (h >>> 8) & 0xFF;
  const g = (h >>> 16) & 0xFF;
  const b = (h >>> 24) & 0xFF;
  // Floors and ceilings are tinted away from the walls so a corner is readable where a wall and a
  // floor happen to hash close together.
  const base = 64 + (light > 0 ? Math.min(255, light) : 0) * 0.55;
  const near = 1 / (1 + Math.max(0, t) / FALLOFF);
  const k = (base * near) / 255;
  return [
    Math.min(255, Math.round(r * k * tint[0])),
    Math.min(255, Math.round(g * k * tint[1])),
    Math.min(255, Math.round(b * k * tint[2])),
  ];
}

/** The three tints, as data. A wall is itself; a ceiling is cooled and a floor warmed, which is the
 *  cheapest cue that tells a reader which way is up in a flat-shaded room. */
const TINT_WALL = Object.freeze([1, 1, 1]);
const TINT_CEIL = Object.freeze([0.72, 0.8, 1.05]);
const TINT_FLOOR = Object.freeze([1.08, 0.9, 0.7]);

/* ---- the renderer ---------------------------------------------------------------------------- */

/** Where a strip starts and ends, given the frame's shape. One expression, because the column
 *  writer and the strip allocator must agree about it. */
function stripRowsOf(shape, s) {
  return { top: s * shape.rows, bottom: s * shape.rows + shape.rows - 1 };
}

/**
 * Paint rows `y0..y1` of column `sx` in one colour, into whichever strips they fall in.
 *
 * The strips are the reason this is a function. A column crosses them, so a span is written to one
 * or more payloads at an offset that is the row's position WITHIN its strip -- a writer that
 * indexed by the frame row would write past the end of the first payload and leave three black
 * bands, which is the defect the four-strip shape makes easy to introduce.
 */
function paintSpan(bufs, shape, sx, y0, y1, rgb) {
  if (y1 < y0) return 0;
  let drawn = 0;
  for (let s = 0; s < shape.strips; s += 1) {
    const { top, bottom } = stripRowsOf(shape, s);
    const a = y0 > top ? y0 : top;
    const b = y1 < bottom ? y1 : bottom;
    if (b < a) continue;
    const buf = bufs[s];
    for (let y = a; y <= b; y += 1) {
      /* The header is skipped once per write and not per pixel: the payload is a whole bitmap
       * whose header `encodeBitmap` wrote, and the pixel region starts after it. The row index
       * is `y - top`, which is the row's position WITHIN its strip and not in the frame —
       * indexing by the frame row leaves three quarters of the picture unwritten, and
       * `--negative frame-row-offset` is that world. */
      const at = BITMAP_HEADER + ((y - top) * W + sx) * 4;
      buf[at] = rgb[0];
      buf[at + 1] = rgb[1];
      buf[at + 2] = rgb[2];
      buf[at + 3] = 255;
      drawn += 1;
    }
  }
  return drawn;
}

/**
 * Render one frame of `map` from `cam` into `bufs`, and return what it did.
 *
 * Pure over its arguments: it reads no clock, makes no syscall and allocates nothing per column, so
 * `bench/m37-doom/probe.mjs` measures it under plain node at whatever rate the machine gives.
 *
 * The walk per column is Doom's. A top and a bottom clip bound start at the frame's edges; each
 * segment the ray meets fills the band of floor and ceiling it reveals, narrows the bounds, and
 * either ends the column with a wall or steps through a portal and carries on. Drawing the floor
 * and ceiling for the band rather than for the whole column is what a visplane is, one column wide.
 */
export function renderFrame(map, cam, bufs, shape) {
  const eye = map.sectors[cam.sector].floor + EYE;
  const dirX = Math.cos(cam.ang);
  const dirY = Math.sin(cam.ang);
  // The plane is the perpendicular, scaled by the half-field tangent. Built once per frame: it
  // does not vary by column, and `PLANE` is what the column offset multiplies.
  const planeX = -dirY * PLANE;
  const planeY = dirX * PLANE;
  const mid = H / 2;

  const stats = { columns: 0, segments: 0, portals: 0, pixels: 0, openColumns: 0 };

  for (let sx = 0; sx < W; sx += 1) {
    // -1 at the left edge to +1 at the right. `W - 1` and not `W`, so the last column is exactly
    // +1 and the field of view is the one `PLANE` declares rather than one column short of it.
    const c = (2 * sx) / (W - 1) - 1;
    const dx = dirX + planeX * c;
    const dy = dirY + planeY * c;

    let sec = cam.sector;
    let minT = 0;
    let clipTop = 0;
    let clipBot = H - 1;
    let closed = false;
    stats.columns += 1;

    for (let step = 0; step < MAX_PORTALS; step += 1) {
      const hit = nearestHit(map, sec, cam.x, cam.y, dx, dy, minT);
      if (!hit) break;
      stats.segments += 1;
      const l = map.lines[hit.line];
      const here = map.sectors[sec];

      // Where this sector's ceiling and floor project at the segment's distance. Rounded, because
      // a span is whole rows and a fractional edge would make one row flicker between two
      // surfaces as the player walks.
      const yCeil = Math.round(mid + ((eye - here.ceil) * FOCAL) / hit.t);
      const yFloor = Math.round(mid + ((eye - here.floor) * FOCAL) / hit.t);

      // The bands this segment reveals, before the bounds close in on the wall.
      const ceilTo = (yCeil - 1 < clipBot ? yCeil - 1 : clipBot);
      stats.pixels += paintSpan(bufs, shape, sx, clipTop, ceilTo,
                                shadeOf(here.ceilTex, here.light, hit.t, TINT_CEIL));
      const floorFrom = (yFloor + 1 > clipTop ? yFloor + 1 : clipTop);
      stats.pixels += paintSpan(bufs, shape, sx, floorFrom, clipBot,
                                shadeOf(here.floorTex, here.light, hit.t, TINT_FLOOR));
      if (yCeil > clipTop) clipTop = yCeil;
      if (yFloor < clipBot) clipBot = yFloor;
      if (clipBot < clipTop) { closed = true; break; }

      if (l.solid) {
        const side = map.sides[l.front];
        stats.pixels += paintSpan(bufs, shape, sx, clipTop, clipBot,
                                  shadeOf(side.middle, here.light, hit.t, TINT_WALL));
        closed = true;
        break;
      }

      // A portal. The far sector's floor and ceiling decide what is wall and what is opening, and
      // the two steps are drawn separately because either, both or neither may exist.
      const farIx = l.fsec === sec ? l.bsec : l.fsec;
      const far = map.sectors[farIx];
      const side = map.sides[l.fsec === sec ? l.front : l.back];
      if (far.ceil < here.ceil) {
        const yFar = Math.round(mid + ((eye - far.ceil) * FOCAL) / hit.t);
        const ceilBot = yFar - 1 < clipBot ? yFar - 1 : clipBot;
        stats.pixels += paintSpan(bufs, shape, sx, clipTop, ceilBot,
                                  shadeOf(side.upper, here.light, hit.t, TINT_WALL));
        if (yFar > clipTop) clipTop = yFar;
      }
      if (far.floor > here.floor) {
        const yFar = Math.round(mid + ((eye - far.floor) * FOCAL) / hit.t);
        stats.pixels += paintSpan(bufs, shape, sx, (yFar + 1 > clipTop ? yFar + 1 : clipTop),
                                  clipBot, shadeOf(side.lower, here.light, hit.t, TINT_WALL));
        if (yFar < clipBot) clipBot = yFar;
      }
      if (clipBot < clipTop) { closed = true; break; }
      sec = farIx;
      minT = hit.t + STEP_OFF;
      stats.portals += 1;
    }

    if (!closed) {
      // The ray left the map, or crossed more portals than the bound allows. What is left of the
      // column is filled with the sector it ended in rather than left black: a black column reads
      // as a renderer that crashed, and this is a sightline the geometry did not close.
      const here = map.sectors[sec];
      const half = Math.round((clipTop + clipBot) / 2);
      stats.pixels += paintSpan(bufs, shape, sx, clipTop, half,
                                shadeOf(here.ceilTex, here.light, FALLOFF, TINT_CEIL));
      stats.pixels += paintSpan(bufs, shape, sx, half + 1, clipBot,
                                shadeOf(here.floorTex, here.light, FALLOFF, TINT_FLOOR));
      stats.openColumns += 1;
    }
  }
  return stats;
}

/* ---- movement -------------------------------------------------------------------------------- */

/** How close to a blocking line the player may come, squared, for the one collision test. */
function blockedAt(map, x, y) {
  for (let i = 0; i < map.lines.length; i += 1) {
    const l = map.lines[i];
    if (!l.blocking) continue;
    const ex = l.x2 - l.x1;
    const ey = l.y2 - l.y1;
    const len2 = ex * ex + ey * ey;
    if (len2 < EPS) continue;
    // The nearest point on the segment, clamped to its ends, which is what makes a corner solid.
    let u = ((x - l.x1) * ex + (y - l.y1) * ey) / len2;
    u = u < 0 ? 0 : (u > 1 ? 1 : u);
    const px = l.x1 + u * ex;
    const py = l.y1 + u * ey;
    const ddx = x - px;
    const ddy = y - py;
    if (ddx * ddx + ddy * ddy < RADIUS * RADIUS) return true;
  }
  return false;
}

/**
 * Advance the camera by `dt` seconds under `keys`, and return it.
 *
 * The two axes are tried separately when the pair is refused, which is what makes a wall slide
 * rather than stop. Doom does the same thing for the same reason: a player who stops dead on every
 * oblique contact cannot walk down a corridor.
 *
 * The sector is carried rather than searched. After a successful move the walk tests which portal,
 * if any, the step crossed -- a crossing-count per frame over every sector is the per-map cost this
 * renderer exists to avoid, and the answer is the same.
 */
export function stepCamera(map, cam, keys, dt) {
  let ang = cam.ang;
  if (keys.left) ang -= TURN_SPEED * dt;
  if (keys.right) ang += TURN_SPEED * dt;

  let fwd = 0;
  let side = 0;
  if (keys.forward) fwd += 1;
  if (keys.back) fwd -= 1;
  if (keys.strafeLeft) side -= 1;
  if (keys.strafeRight) side += 1;

  const step = MOVE_SPEED * dt;
  const dx = (Math.cos(ang) * fwd - Math.sin(ang) * side) * step;
  const dy = (Math.sin(ang) * fwd + Math.cos(ang) * side) * step;

  let x = cam.x;
  let y = cam.y;
  if (dx !== 0 || dy !== 0) {
    if (!blockedAt(map, x + dx, y + dy)) {
      x += dx;
      y += dy;
    } else {
      if (dx !== 0 && !blockedAt(map, x + dx, y)) x += dx;
      if (dy !== 0 && !blockedAt(map, x, y + dy)) y += dy;
    }
  }

  let sector = cam.sector;
  if (x !== cam.x || y !== cam.y) {
    const moved = crossedInto(map, sector, cam.x, cam.y, x, y);
    if (moved >= 0) sector = moved;
  }
  return { x, y, ang, sector };
}

/** Which sector a step from `(x0,y0)` to `(x1,y1)` ended in, or -1 if it stayed. Only the current
 *  sector's own two-sided lines are tested, so this is O(lines in the sector). */
export function crossedInto(map, sec, x0, y0, x1, y1) {
  const mx = x1 - x0;
  const my = y1 - y0;
  for (const li of map.sectors[sec].lines) {
    const l = map.lines[li];
    if (!l.twoSided) continue;
    const ex = l.x2 - l.x1;
    const ey = l.y2 - l.y1;
    const den = mx * ey - my * ex;
    if (den > -EPS && den < EPS) continue;
    const ax = l.x1 - x0;
    const ay = l.y1 - y0;
    const t = (ax * ey - ay * ex) / den;
    const u = (ax * my - ay * mx) / den;
    if (t < 0 || t > 1 || u < 0 || u > 1) continue;
    return l.fsec === sec ? l.bsec : l.fsec;
  }
  return -1;
}

/* ---- the keyboard ---------------------------------------------------------------------------- */

/**
 * Fold one window event into `keys`, and say whether it was understood.
 *
 * Arrows arrive as keysyms and letters as bytes, which is the ABI's split and not a choice here:
 * `WEV_KEY` carries a byte length of 0 and a keysym for a key that is not a character. A reader
 * that looked only at one of the two would answer half a keyboard.
 */
export function applyKey(keys, ev, down) {
  const sym = keysymOf(ev);
  if (sym === WKEY_LEFT) { keys.left = down; return true; }
  if (sym === WKEY_RIGHT) { keys.right = down; return true; }
  if (sym === WKEY_UP) { keys.forward = down; return true; }
  if (sym === WKEY_DOWN) { keys.back = down; return true; }
  const bytes = keyBytesOf(ev);
  if (bytes.length !== 1) return false;
  switch (String.fromCharCode(bytes[0]).toLowerCase()) {
    case "w": keys.forward = down; return true;
    case "s": keys.back = down; return true;
    case "a": keys.strafeLeft = down; return true;
    case "d": keys.strafeRight = down; return true;
    case ",": keys.left = down; return true;
    case ".": keys.right = down; return true;
    case "q": keys.quit = keys.quit || down; return true;
    default: return false;
  }
}

/** A fresh key state. One place, so the loop and the probe start from the same thing. */
export function freshKeys() {
  return {
    left: false, right: false, forward: false, back: false,
    strafeLeft: false, strafeRight: false, quit: false,
  };
}

/* ---- the process ----------------------------------------------------------------------------- */

/** The strip count this program will accept, or why not. `fbtest`'s test, for its reasons: the
 *  strips must divide the frame, fit `DOBJ_CAP` as long-lived objects, and leave a payload one
 *  object can hold. */
export function stripsError(strips) {
  if (strips === null || strips < 1) return "not a positive whole number of strips";
  if (H % strips !== 0) return `does not divide ${H} rows`;
  if (strips > DOBJ_CAP) return `more than DOBJ_CAP (${DOBJ_CAP}) long-lived objects`;
  if (fbShape(W, H, strips).bytes > DOBJ_MAX_BYTES) {
    return `a strip past DOBJ_MAX_BYTES (${DOBJ_MAX_BYTES})`;
  }
  return null;
}

const round = (x, p) => Math.round(x * 10 ** p) / 10 ** p;

export async function run(env) {
  const std = env.std;
  const got = std.getopt((env.argv || []).slice(1), "w:m:f:s:c:n:");
  if (got.bad) return { exit: std.complain(env, NAME, got.bad, got.why, std.EXIT_USAGE) };
  if (got.operands.length) {
    return {
      exit: std.complain(env, NAME, got.operands[0], "doom takes no operands", std.EXIT_USAGE),
    };
  }

  const wadPath = got.flags.w === undefined ? "/usr/share/webos1.wad" : got.flags.w;
  const mapName = got.flags.m === undefined ? "E1M1" : String(got.flags.m).toUpperCase();
  const interval = got.flags.f === undefined
    ? INTERVAL_MS_DEFAULT
    : std.wholeNumber(got.flags.f);
  if (interval === null || interval < 0) {
    return { exit: std.complain(env, NAME, got.flags.f, "not a frame interval in ms",
                                std.EXIT_USAGE) };
  }
  const strips = got.flags.s === undefined ? STRIPS : std.wholeNumber(got.flags.s);
  const badStrips = stripsError(strips);
  if (badStrips) return { exit: std.complain(env, NAME, got.flags.s, badStrips, std.EXIT_USAGE) };
  const ceiling = got.flags.c === undefined ? CEILING_MS : std.wholeNumber(got.flags.c);
  if (ceiling === null || ceiling <= 0) {
    return { exit: std.complain(env, NAME, `-c ${got.flags.c}`, "wants a positive number of ms",
                                std.EXIT_USAGE) };
  }
  // A frame budget, for a run that must end on its own. Absent means "until the ceiling", which is
  // what a person playing wants and what a harness measuring a fixed number of frames does not.
  const maxFrames = got.flags.n === undefined ? 0 : std.wholeNumber(got.flags.n);
  if (maxFrames === null || maxFrames < 0) {
    return { exit: std.complain(env, NAME, got.flags.n, "not a frame count", std.EXIT_USAGE) };
  }

  const account = {
    program: NAME, wad: wadPath, map: mapName, strips, interval, ceilingMs: ceiling,
    bytes: 0, lumps: 0, lines: 0, sectors: 0, things: 0,
    frames: 0, ms: 0, fps: 0, meanMs: 0, p95Ms: 0, maxMs: 0,
    renderMs: 0, callMs: 0, sleepMs: 0, lateFrames: 0,
    segments: 0, portals: 0, pixels: 0, openColumns: 0,
    startX: 0, startY: 0, startAng: 0, camX: 0, camY: 0, camAng: 0,
    keys: 0, unknownKeys: 0, resizes: 0, refusals: 0,
    why: "", holdWhy: "",
  };

  const raw = std.readFileBytes(env, wadPath);
  if (typeof raw === "number") {
    account.why = `${wadPath}: ${std.errnoName(raw)}`;
    return { exit: std.complain(env, NAME, wadPath, std.errnoName(raw), 1), ...account };
  }
  account.bytes = raw.length;

  const wad = parseWad(raw);
  if (typeof wad === "string") {
    account.why = wad;
    return { exit: std.complain(env, NAME, wadPath, wad, 1), ...account };
  }
  account.lumps = wad.lumps.length;

  const map = readMap(raw, wad, mapName);
  if (typeof map === "string") {
    account.why = map;
    return { exit: std.complain(env, NAME, wadPath, map, 1), ...account };
  }
  account.lines = map.lines.length;
  account.sectors = map.sectors.length;
  account.things = map.things.length;

  const shape = fbShape(W, H, strips);
  std.say(env, `${NAME}: ${wadPath} ${account.bytes} B, ${account.lumps} lumps; ${mapName}: `
    + `${account.lines} linedefs, ${account.sectors} sectors, ${account.things} things\n`);
  std.say(env, `${NAME}: ${W}x${H} in ${strips} strips of ${W}x${shape.rows}, ${shape.bytes} B `
    + `each, ${shape.syscallsPerFrame} syscalls/frame derived\n`);
  std.say(env, `${NAME}: arrows or WASD to move, comma and period to turn, q to quit\n`);

  const made = env.win.create({ title: `${NAME} — ${mapName}`, w: WIN_W, h: WIN_H });
  if (typeof made === "number") {
    account.why = `win_create: ${std.errnoName(made)}`;
    return { exit: 3, ...account, errno: -made };
  }
  const surf = env.win.surface(made.fd, W, H);
  if (surf < 0) {
    account.why = `win_surface: ${std.errnoName(surf)}`;
    return { exit: 4, ...account, errno: -surf };
  }

  // The payloads and the display list, both built once. A fresh `encodeBitmap` per strip per frame
  // would be a quarter of a megabyte of garbage a frame, and the collector's pauses would land
  // inside the frame times this program reports.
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

  let cam = {
    x: map.spawn.x,
    y: map.spawn.y,
    // The format's angle is degrees counter-clockwise from east, and the renderer works in radians.
    ang: (map.spawn.angle * Math.PI) / 180,
    sector: map.startSector,
  };
  /* The eye as it started and as it ended, both in the account. A reader of one run cares about
   * neither; a check that fed keys in cares about the difference, and the difference is the only
   * way to assert that a turn did not also translate. The start is the map's and so is derivable
   * from the same WAD a page fetched for itself; the end is this run's and is not. */
  account.startX = cam.x;
  account.startY = cam.y;
  account.startAng = round(cam.ang, 6);
  account.camX = cam.x;
  account.camY = cam.y;
  account.camAng = account.startAng;

  const keys = freshKeys();
  const frameMs = [];
  const t0 = performance.now();
  let deadline = t0;
  let last = t0;

  for (;;) {
    const now = performance.now();
    if (now - t0 > ceiling) { account.why = `ceiling ${ceiling} ms reached`; break; }
    if (maxFrames > 0 && account.frames >= maxFrames) {
      account.why = `${account.frames} frames drawn`;
      break;
    }
    if (keys.quit) { account.why = "q"; break; }

    // The keyboard first, so a key pressed during the last frame's sleep is acted on by this one.
    // A poll of 0 would be a syscall per frame that never has anything to say; `POLL_MS` is short
    // enough to be inside the pace and long enough that the call is not pure overhead.
    const pr = std.unInterrupted(() => env.tty.poll([{ fd: made.fd, events: POLLIN }], POLL_MS));
    if (typeof pr === "number") {
      if (pr !== -EINTR) { account.why = `poll: ${std.errnoName(pr)}`; break; }
    } else {
      const rev = pr.fds[0].revents;
      if (rev & (POLLHUP | POLLERR | POLLNVAL)) { account.why = "the window hung up"; break; }
      if (rev & POLLIN) {
        const evs = env.win.read(made.fd, 64);
        if (typeof evs === "number") {
          if (evs === -EHOSTGONE) { account.why = "the window was destroyed"; break; }
          if (evs < 0 && evs !== -EINTR) {
            account.why = `read: ${std.errnoName(evs)}`;
            break;
          }
        } else {
          let closing = false;
          for (const ev of evs) {
            if (ev.type === WEV_CLOSE) { closing = true; break; }
            if (ev.type === WEV_RESIZE) { account.resizes += 1; continue; }
            if (ev.type !== WEV_KEY) continue;
            account.keys += 1;
            // Every key is a press: this ABI delivers no release, so a held direction cannot be
            // read off the event stream. Constraint 389 carries it and the consequence is in the
            // manual page -- movement is a tap and not a hold.
            if (!applyKey(keys, ev, true)) account.unknownKeys += 1;
          }
          if (closing) { account.why = "the window was closed"; break; }
        }
      }
    }

    const a = performance.now();
    const dt = Math.min(0.25, (a - last) / 1000);
    last = a;
    cam = stepCamera(map, cam, keys, dt);
    // Released on the frame that acted on them, because there is no release event to do it. This
    // is the whole of the tap-not-hold behaviour, in one place.
    keys.left = false;
    keys.right = false;
    keys.forward = false;
    keys.back = false;
    keys.strafeLeft = false;
    keys.strafeRight = false;

    const stats = renderFrame(map, cam, bufs, shape);
    account.segments += stats.segments;
    account.portals += stats.portals;
    account.pixels += stats.pixels;
    account.openColumns += stats.openColumns;
    const b = performance.now();

    let refused = false;
    for (let s = 0; s < strips; s += 1) {
      const r = env.data.set(fds[s], DOBJ_BITMAP, bufs[s]);
      if (r < 0) {
        account.refusals += 1;
        account.why = `dataobj_set: ${std.errnoName(r)}`;
        refused = true;
        break;
      }
    }
    if (refused) break;
    const dr = env.win.draw(made.fd, ops);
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
    // The pace is a deadline and not a delta, `fbtest`'s reason: sleeping `interval - elapsed` lets
    // every millisecond the sleep overshot accumulate, and the run then reports a rate below the
    // one it was asked for with the shortfall belonging to the clock rather than the channel.
    deadline += interval;
    const remain = deadline - performance.now();
    if (remain < 1) {
      account.lateFrames += 1;
      continue;
    }
    const slept = performance.now();
    const sr = await env.proc.nanosleep(Math.floor(remain) * 1000000);
    account.sleepMs += performance.now() - slept;
    if (typeof sr === "number" && sr < 0 && sr !== -EINTR) {
      account.why = `clock_nanosleep: ${std.errnoName(sr)}`;
      break;
    }
  }

  account.camX = round(cam.x, 4);
  account.camY = round(cam.y, 4);
  account.camAng = round(cam.ang, 6);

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
    + `max ${account.maxMs} ms\n`);
  std.say(env, `${NAME}: of that, render ${account.renderMs} ms and calls ${account.callMs} ms, `
    + `over ${account.frames} frames\n`);
  std.say(env, `${NAME}: ${account.segments} segments and ${account.portals} portal crossings for `
    + `${account.pixels} pixels; ${account.openColumns} columns left the map\n`);
  std.say(env, `${NAME}: ${account.keys} keys, ${account.unknownKeys} not understood, `
    + `${account.refusals} refusals\n`);

  return { exit: 0, ...account };
}
