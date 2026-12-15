// Can a player walk this world, and does every refusal happen for its own reason?
//
//   node bench/m37-doom/move.mjs
//   node bench/m37-doom/move.mjs --controls
//   node bench/m37-doom/move.mjs --control walk-through-walls
//
// Why this is a separate measurement from the renderer's. A collision layer fails in two opposite
// directions and both look reasonable from inside the code: too permissive and the player walks
// through walls, too strict and the player cannot leave the first room. Neither raises anything.
// Both are measured here against the MAP's own geometry rather than against the mover's arithmetic
// -- the wall-crossing clause uses a segment intersection test that shares no code with `tryMove`.
//
// A refusal is asserted BY NAME. "It did not move" passes for a mover that refuses everything, so
// a clause that only counts failures verifies nothing: the step rule must refuse a 25-unit ledge
// for its HEIGHT, with a 24-unit one climbed in the same breath.

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import {
  parseWad, readLevel, spawnPlayer, tryMove, slideMove, checkPosition, linesNear,
  boxOnLineSide, lineOpening, STEP_HEIGHT, PLAYER_RADIUS, PLAYER_HEIGHT,
} from "../../src/bin/doom.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const WAD = path.join(REPO, "src", "share", "freedoom", "freedoom1.wad");
const SRC = path.join(REPO, "src", "bin", "doom.mjs");
const MAPS = ["E1M1", "E1M2", "E1M3", "E2M1", "E3M1"];

const results = [];
const ok = (name, cond, detail) => {
  results.push({ name, ok: Boolean(cond), detail });
  console.log(`${cond ? "ok  " : "FAIL"} ${name}`);
  if (!cond) console.log(`       ${JSON.stringify(detail)}`);
  return Boolean(cond);
};

const wad = parseWad(new Uint8Array(fs.readFileSync(WAD)));

/* ---- a segment intersection that is NOT the mover's ------------------------------------------ */

const side = (ax, ay, bx, by, px, py) =>
  Math.sign((bx - ax) * (py - ay) - (by - ay) * (px - ax));
const crosses = (ax, ay, bx, by, cx, cy, dx, dy) =>
  side(ax, ay, bx, by, cx, cy) * side(ax, ay, bx, by, dx, dy) < 0
  && side(cx, cy, dx, dy, ax, ay) * side(cx, cy, dx, dy, bx, by) < 0;

/* ---- the readings ---------------------------------------------------------------------------- */

/**
 * Deterministic: the walk is seeded, so a control's numbers are comparable with the clean run's.
 * A random walk would make every reading differ and every control pass.
 */
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function readingsOf(mod) {
  let accepted = 0, slid = 0, blocked = 0, pierced = 0, reached = 0;
  const why = {};
  for (const name of MAPS) {
    const lvl = mod.readLevel(wad, name);
    const pl = mod.spawnPlayer(lvl);
    if (pl.sector < 0) continue;
    const rnd = seeded(0x5EED + name.charCodeAt(3));
    let a = pl.angle, far = 0;
    for (let i = 0; i < 1200; i += 1) {
      if (i % 30 === 0) a += (rnd() - 0.5) * 2.4;
      const dx = Math.cos(a) * 12, dy = Math.sin(a) * 12;
      const ox = pl.x, oy = pl.y;
      const res = mod.slideMove(lvl, pl, dx, dy);
      if (res === "none") {
        blocked += 1;
        const w = mod.tryMove(lvl, { ...pl }, pl.x + dx, pl.y + dy);
        why[w.why] = (why[w.why] || 0) + 1;
        a += Math.PI / 2 + rnd();
        continue;
      }
      accepted += 1;
      if (res !== "full") slid += 1;
      // Did the accepted step pass through a wall the map says is solid?
      const pad = 48;
      const seen = new Set();
      const cand = mod.linesNear(lvl, Math.min(ox, pl.x) - pad, Math.max(ox, pl.x) + pad,
        Math.min(oy, pl.y) - pad, Math.max(oy, pl.y) + pad, seen);
      for (const li of cand) {
        const L = lvl.lines[li];
        if (L.left >= 0) continue;                 // two-sided: passable by design
        if (crosses(ox, oy, pl.x, pl.y, lvl.vertX[L.v1], lvl.vertY[L.v1],
          lvl.vertX[L.v2], lvl.vertY[L.v2])) pierced += 1;
      }
      far = Math.max(far, Math.hypot(pl.x - lvl.spawn.x, pl.y - lvl.spawn.y));
    }
    reached += Math.round(far);
  }

  // The step rule, over the map's own ledges. A two-sided line with a floor difference either side
  // of 24 is the subject; the player is placed against it and asked to cross.
  const ledges = {
    tall: 0, low: 0, tallClimbed: 0, lowClimbed: 0, refusedForStep: 0, refusedForOther: 0,
  };
  for (const name of MAPS) {
    const lvl = mod.readLevel(wad, name);
    for (let li = 0; li < lvl.lines.length; li += 1) {
      const L = lvl.lines[li];
      if (L.left < 0) continue;
      const open = mod.lineOpening(lvl, L);
      if (!open) continue;
      const fs2 = lvl.sectors[lvl.sides[L.right].sector];
      const bs = lvl.sectors[lvl.sides[L.left].sector];
      const rise = bs.floor - fs2.floor;
      if (rise <= 0) continue;
      if (open.top - open.bottom < PLAYER_HEIGHT) continue;   // not a step, a shut gap
      // Stand on the low side, a radius back from the midpoint, and step across.
      const mx = (lvl.vertX[L.v1] + lvl.vertX[L.v2]) / 2;
      const my = (lvl.vertY[L.v1] + lvl.vertY[L.v2]) / 2;
      const ex = lvl.vertX[L.v2] - lvl.vertX[L.v1], ey = lvl.vertY[L.v2] - lvl.vertY[L.v1];
      const len = Math.hypot(ex, ey) || 1;
      const nx = ey / len, ny = -ex / len;          // the right-hand normal: the front side
      const from = { x: mx + nx * (PLAYER_RADIUS + 2), y: my + ny * (PLAYER_RADIUS + 2) };
      const stand = mod.checkPosition(lvl,
        { radius: PLAYER_RADIUS, height: PLAYER_HEIGHT, monster: false }, from.x, from.y);
      if (!stand || stand.blockedBy >= 0 || stand.floorZ !== fs2.floor) continue;
      const pl = {
        x: from.x, y: from.y, z: fs2.floor, radius: PLAYER_RADIUS, height: PLAYER_HEIGHT,
        floorZ: fs2.floor, ceilZ: fs2.ceil, sector: stand.sector,
        monster: false, float: false, dropoff: false,
      };
      const to = { x: mx - nx * (PLAYER_RADIUS + 2), y: my - ny * (PLAYER_RADIUS + 2) };
      const r = mod.tryMove(lvl, pl, to.x, to.y);
      // Three disjoint outcomes for a tall ledge, and the distinction matters: a ledge can be
      // both over 24 units AND have an opening under 56, so `too-low` is a CORRECT refusal there.
      // Requiring every tall ledge to say "step" scored 122 of 168 and called 46 right answers
      // wrong. What the step rule owes is that none is climbed, and that it is the operative
      // refusal for the ledges whose only problem is their height.
      if (rise > STEP_HEIGHT) {
        ledges.tall += 1;
        if (r.ok) ledges.tallClimbed += 1;
        else if (r.why === "step") ledges.refusedForStep += 1;
        else ledges.refusedForOther += 1;
      } else {
        ledges.low += 1;
        if (r.ok) ledges.lowClimbed += 1;
      }
    }
  }

  /* ---- a thing is solid -----------------------------------------------------------------------
   *
   * `PIT_CheckThing`'s box of the two radii summed. Four separate questions, because "it refused"
   * passes for an engine that refuses everywhere: the two SIDES of the threshold, a monster, and
   * the two things that must NOT block -- an item on the floor and a corpse.
   *
   * The radius-is-`NaN` defect this found is invisible to a "does it block" clause: with
   * `blockdist` undefined every comparison is false and the function falls through to "blocked",
   * so a tree that refuses every position on the map answers the same as a correct one. It is
   * `thingStepBesideOk` that separates them.
   */
  const things = {};
  {
    const lvl = mod.readLevel(wad, "E1M1");
    const w = mod.makeWorld(lvl);
    const p = mod.spawnPlayer(lvl);
    w.player = p;
    things.solidFurniture = w.solids.length;
    /* MONSTERS and not mobjs. `world.mobjs` stopped being a list of monsters at 415, when the
     * exploding barrel became a shootable thing with a death chain -- the 22 barrels on E1M1 moved
     * from `solids` to `mobjs`, so both of these readings changed meaning without either clause
     * going red. */
    things.liveMonsters = w.mobjs.filter((x) => x.monster).length;

    const probeAt = (ox, oy, tx, ty, extra = {}) => mod.tryMove(lvl,
      { x: ox, y: oy, z: 0, radius: PLAYER_RADIUS, height: PLAYER_HEIGHT,
        floorZ: -32768, ceilZ: 32768, sector: 0, monster: false, float: true, dropoff: true,
        ...extra },
      tx, ty, w);

    /* `float` and `dropoff` are set and the floor is opened right out, so the ONLY refusal this
     * probe can collect is the thing test. A probe that could also be refused for its step would
     * score a tree with no thing pass at all as correct. */
    /* The subject must stand in CLEAR SPACE, or the clause reads its neighbour. E1M1's first
     * column is in a row of them and its first monster is in a squad, so both "beside" probes were
     * refused by the thing next door -- the clause went red over a correct engine, twice.
     *
     * So a candidate is accepted only when the beside point is clear WITH THE SUBJECT WITHDRAWN.
     * That uses the engine's own test for fixture selection, which is sound here: in a tree with no
     * thing pass nothing is ever withdrawn, every candidate is accepted at once, and the `into`
     * half of the clause then fails. The selection cannot manufacture a pass. */
    const clearCandidate = (list) => {
      for (const t of list) {
        if (!t.solid) continue;
        const reach = t.radius + PLAYER_RADIUS;
        const was = t.solid;
        t.solid = false;
        const clear = probeAt(t.x - reach - 64, t.y, t.x - reach - 4, t.y).ok === true
          && probeAt(t.x - reach - 64, t.y, t.x - reach + 4, t.y).ok === true;
        t.solid = was;
        if (clear) return t;
      }
      return null;
    };

    const furn = clearCandidate(w.solids);
    things.furnitureFound = furn ? 1 : 0;
    if (furn) {
      const reach = furn.radius + PLAYER_RADIUS;
      const start = furn.x - reach - 64;
      const into = probeAt(start, furn.y, furn.x - reach + 4, furn.y);
      things.furnitureBlocks = into.ok === false ? 1 : 0;
      things.furnitureWhy = into.why || "none";
      const beside = probeAt(start, furn.y, furn.x - reach - 4, furn.y);
      things.stepBesideFurnitureOk = beside.ok === true ? 1 : 0;
    }

    const mo = clearCandidate(w.mobjs.filter((x) => x.monster));
    things.monsterFound = mo ? 1 : 0;
    if (mo) {
      const reach = mo.radius + PLAYER_RADIUS;
      const start = mo.x - reach - 64;
      things.monsterBlocks = probeAt(start, mo.y, mo.x - reach + 4, mo.y).ok === false ? 1 : 0;
      // ...and a corpse does not. `P_KillMobj` clears `MF_SOLID`.
      mo.solid = false;
      things.corpseBlocks = probeAt(start, mo.y, mo.x - reach + 4, mo.y).ok === false ? 1 : 0;
      mo.solid = true;
    }

    // An item is `MF_SPECIAL` without `MF_SOLID` and must never refuse the step that reaches it.
    const clipAt = lvl.things.find((t) => t.type === 2007 && !t.absent);
    things.clipFound = clipAt ? 1 : 0;
    if (clipAt) {
      things.clipBlocks = probeAt(clipAt.x - 80, clipAt.y, clipAt.x, clipAt.y).ok === false
        ? 1 : 0;
    }
  }

  return {
    ...things,
    acceptedMoves: accepted,
    slides: slid,
    blockedMoves: blocked,
    wallsPierced: pierced,
    distanceCovered: reached,
    refusedByLine: why.line || 0,
    tallLedges: ledges.tall,
    tallLedgesRefusedForStep: ledges.refusedForStep,
    tallLedgesRefusedForOther: ledges.refusedForOther,
    tallLedgesClimbed: ledges.tallClimbed,
    lowLedges: ledges.low,
    lowLedgesClimbed: ledges.lowClimbed,
  };
}

const BASE = readingsOf(await import("../../src/bin/doom.mjs"));

/* ---- the clauses ----------------------------------------------------------------------------- */

// The blockmap must find lines, and must NOT find all of them -- a lookup returning every line in
// the map is a lookup that is not reading the grid, and it would still block correctly.
{
  const lvl = readLevel(wad, "E1M1");
  const seen = new Set();
  const near = linesNear(lvl, lvl.spawn.x - 64, lvl.spawn.x + 64,
    lvl.spawn.y - 64, lvl.spawn.y + 64, seen);
  ok("the blockmap returns the lines near a point, and not every line in the map",
    near.length > 0 && near.length < lvl.lines.length / 8,
    { near: near.length, total: lvl.lines.length });
}

// A box the line misses on both corners is not a candidate, and one it straddles is. Asserted over
// a line whose orientation is known, because the two diagonals take opposite corner pairs and a
// single test passes for one of them by luck.
{
  const lvl = readLevel(wad, "E1M1");
  let diag = -1;
  for (let i = 0; i < lvl.lines.length; i += 1) {
    const L = lvl.lines[i];
    const dx = lvl.vertX[L.v2] - lvl.vertX[L.v1], dy = lvl.vertY[L.v2] - lvl.vertY[L.v1];
    if (dx !== 0 && dy !== 0) { diag = i; break; }
  }
  const L = lvl.lines[diag];
  const mx = (lvl.vertX[L.v1] + lvl.vertX[L.v2]) / 2;
  const my = (lvl.vertY[L.v1] + lvl.vertY[L.v2]) / 2;
  const on = boxOnLineSide(lvl, L, mx - 24, mx + 24, my - 24, my + 24);
  const off = boxOnLineSide(lvl, L, mx + 4000, mx + 4064, my + 4000, my + 4064);
  ok("a box straddling a diagonal line is a collision candidate and a distant one is not",
    diag >= 0 && on === -1 && off !== -1, { line: diag, straddling: on, distant: off });
}

ok("the player moves, and a wall taken at an angle slides instead of stopping it dead",
  BASE.acceptedMoves > 3000 && BASE.slides > 300,
  { accepted: BASE.acceptedMoves, slides: BASE.slides });
ok("no accepted move ever passed through a one-sided line",
  BASE.wallsPierced === 0, { pierced: BASE.wallsPierced, of: BASE.acceptedMoves });
ok("the walk covers ground rather than standing on the spot",
  BASE.distanceCovered > 500, { units: BASE.distanceCovered, maps: MAPS.length });
ok("no ledge over 24 units is climbed, over every such ledge in five maps",
  BASE.tallLedges > 100 && BASE.tallLedgesClimbed === 0,
  { tall: BASE.tallLedges, climbed: BASE.tallLedgesClimbed,
    forStep: BASE.tallLedgesRefusedForStep, forOther: BASE.tallLedgesRefusedForOther });
ok("and the step rule is the operative refusal, not a side effect of something else refusing",
  BASE.tallLedgesRefusedForStep > BASE.tallLedgesRefusedForOther,
  { forStep: BASE.tallLedgesRefusedForStep, forOther: BASE.tallLedgesRefusedForOther });
ok("a solid thing blocks a step into it, and does not block the step beside it",
  BASE.furnitureFound === 1 && BASE.furnitureBlocks === 1 && BASE.furnitureWhy === "thing"
    && BASE.stepBesideFurnitureOk === 1,
  { found: BASE.furnitureFound, blocks: BASE.furnitureBlocks, why: BASE.furnitureWhy,
    besideOk: BASE.stepBesideFurnitureOk, furniture: BASE.solidFurniture });
ok("a monster blocks and its corpse does not",
  BASE.monsterFound === 1 && BASE.monsterBlocks === 1 && BASE.corpseBlocks === 0,
  { blocks: BASE.monsterBlocks, corpse: BASE.corpseBlocks, monsters: BASE.liveMonsters });
ok("an item on the floor is walked over and never refuses the step",
  BASE.clipFound === 1 && BASE.clipBlocks === 0,
  { found: BASE.clipFound, blocks: BASE.clipBlocks });
ok("a ledge of 24 or under is climbed, so the rule is a threshold and not a wall",
  BASE.lowLedges > 50 && BASE.lowLedgesClimbed > BASE.lowLedges / 2,
  { low: BASE.lowLedges, climbed: BASE.lowLedgesClimbed });

/* ---- the controls ---------------------------------------------------------------------------- */

const BREAKS = {
  "walk-through-walls": {
    why: "the box/line test never reports a crossing, so no wall is ever a candidate",
    find: "  return p1 === p2 ? p1 : -1;",
    with: "  return p1 === p2 ? p1 : 0;",
    mustMove: ["wallsPierced", "acceptedMoves"],
    mustHold: [],
  },
  "no-opening": {
    why: "every two-sided line treated as solid, so a door frame is a wall and nothing is a step",
    find: "    if (!open || (line.flags & ML_BLOCKING)",
    with: "    if (true || !open || (line.flags & ML_BLOCKING)",
    mustMove: ["tallLedgesRefusedForStep", "lowLedges", "distanceCovered"],
    mustHold: ["wallsPierced"],
  },
  "no-step-limit": {
    why: "the 24-unit step rule removed, so a player climbs a ledge of any height",
    /* The needle gained `, spechit` at 411, when a refused move started carrying the special
     * lines it crossed. A needle matching 0 times refuses the run, which is the right failure. */
    find: "  if (pos.floorZ - thing.z > STEP_HEIGHT)"
      + " return { ok: false, why: \"step\", pos, spechit };",
    with: "  if (false) return { ok: false, why: \"step\", pos, spechit };",
    mustMove: ["tallLedgesRefusedForStep", "tallLedgesClimbed"],
    mustHold: ["wallsPierced"],
  },

  /* THREE controls on the thing pass, because it is wrong in three separable ways and one reading
   * cannot see them apart. `no-thing-clip` is the tree as it shipped. */
  "no-thing-clip": {
    why: "no thing-vs-thing collision at all, which is how this port shipped: a player walks "
      + "through every monster, every barrel and every column, and so does a monster (408)",
    find: "    const hit = blockingThing(world, thing, x, y);",
    with: "    const hit = null; void blockingThing;",
    mustMove: ["furnitureBlocks", "furnitureWhy", "monsterBlocks"],
    /* The two that must NOT move are the informative half: an item and a corpse are already
     * walked over in the broken tree, so a clause about either passes over it. */
    mustHold: ["clipBlocks", "corpseBlocks", "wallsPierced", "acceptedMoves",
      "stepBesideFurnitureOk", "tallLedgesClimbed"],
  },
  /* There is deliberately no control here for "death clears `MF_SOLID`". This rig sets the flag
   * by hand, so a patch at the death site reaches nothing it reads and the control would have
   * moved zero readings while reporting PASS -- the inert-lever class. The clause that owns the
   * death is `bench/m37-doom/fight.mjs`' `corpseStopsBlocking`, which kills a monster for real,
   * and `--control a-corpse-stays-solid` lives there with it. */
  "furniture-without-a-radius": {
    why: "the solid furniture list carries the raw `level.things` row, which has no `radius`, so "
      + "`blockdist` is NaN, every comparison against it is false and the function falls through "
      + "to \"blocked\" for every position on the map (408)",
    /* The needle moved at 415, when furniture gained a `z` and the mapping was rewritten around
     * a `spr` local. A needle that matches 0 times refuses the run, which is the right failure;
     * it was found by sweeping every control after an unrelated change to the same file (430). */
    find: "          thing: th, type: th.type, x: th.x, y: th.y, solid: true,"
      + "\n          radius: spr.r, height: spr.h,",
    with: "          thing: th, type: th.type, x: th.x, y: th.y, solid: true,"
      + "\n          height: spr.h,",
    /* EVERY thing reading moves, including the item's, and that reach is the finding rather than
     * a sloppy declaration: a `NaN` blockdist refuses every position on the map, so no candidate
     * stands in clear space, no subject is found, and a clip on the floor becomes a wall. The
     * first declaration here named only the furniture's four readings and the gate refused the
     * run, which is the control-on-the-control working. */
    mustMove: ["furnitureFound", "furnitureBlocks", "furnitureWhy", "stepBesideFurnitureOk",
      "monsterFound", "monsterBlocks", "corpseBlocks", "clipBlocks"],
    mustHold: ["wallsPierced", "acceptedMoves", "tallLedgesClimbed", "clipFound",
      "solidFurniture", "liveMonsters"],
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
  const text = fs.readFileSync(SRC, "utf8");
  const hits = text.split(b.find).length - 1;
  if (hits !== 1) {
    console.log(`FAIL  ${tag}'s needle matched ${hits} times in src/bin/doom.mjs, not once`);
    console.log(`       ${JSON.stringify(b.find)}`);
    process.exit(4);
  }
  const at = path.join(path.dirname(new URL(import.meta.url).pathname), `patched-move-${tag}.mjs`);
  fs.writeFileSync(at, text.replace(b.find, b.with));
  let got;
  try { got = readingsOf(await import(`${at}?${Date.now()}`)); } finally { fs.unlinkSync(at); }

  const moved = Object.keys(BASE).filter((k) => BASE[k] !== got[k]);
  const held = Object.keys(BASE).filter((k) => !moved.includes(k));
  console.log(`\n--control ${tag}: ${b.why}`);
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

/* ---- verdict ------------------------------------------------------------------------------ */

const failed = results.filter((r) => !r.ok);
console.log("");
console.log(failed.length
  ? `FAIL  ${failed.length}/${results.length}: ${failed.map((r) => r.name).join("; ")}`
  : `PASS  ${results.length} clauses over ${MAPS.length} maps: `
    + `${BASE.acceptedMoves} accepted moves, `
    + `${BASE.slides} of them slides, ${BASE.blockedMoves} refused, ${BASE.wallsPierced} walls `
    + `pierced; none of ${BASE.tallLedges} ledges over ${STEP_HEIGHT} units climbed `
    + `(${BASE.tallLedgesRefusedForStep} refused for their height, `
    + `${BASE.tallLedgesRefusedForOther} for a lower opening) and `
    + `${BASE.lowLedgesClimbed} of ${BASE.lowLedges} under it climbed`);
process.exit(failed.length ? 1 : 0);
