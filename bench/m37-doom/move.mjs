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

  /* ---- the vertical half (431) -----------------------------------------------------------
   *
   * `P_TryMove` does not own `thing->z`, and this port's did: every step wrote the new floor
   * straight onto the thing, so nothing in the game ever fell. The symptom is not an error -- a
   * player walking off a 128-unit ledge ARRIVES at the bottom in the same tic, which reads as a
   * fast game rather than a broken one.
   *
   * The subject is the map's own ledges, swept the same way the step rule above is swept but in
   * the other direction: stand on the HIGH side and step down. `tryMove` leaves `z` where it was
   * and `floorZ` at the new floor, which is exactly the state `P_ZMovement` is written for.
   */
  const fall = {
    drops: 0, stepped: 0, high: 0, fell: 0, landed: 0, tics: 0, longest: 0,
  };
  for (const name of MAPS) {
    const lvl = mod.readLevel(wad, name);
    const w = mod.makeWorld(lvl);
    for (let li = 0; li < lvl.lines.length; li += 1) {
      const L = lvl.lines[li];
      if (L.left < 0) continue;
      const open = mod.lineOpening(lvl, L);
      if (!open || open.top - open.bottom < PLAYER_HEIGHT) continue;
      const fs2 = lvl.sectors[lvl.sides[L.right].sector];
      const bs = lvl.sectors[lvl.sides[L.left].sector];
      // The BACK side is the high one here, so crossing to the front is a drop.
      if (bs.floor - fs2.floor <= STEP_HEIGHT) continue;
      const mx = (lvl.vertX[L.v1] + lvl.vertX[L.v2]) / 2;
      const my = (lvl.vertY[L.v1] + lvl.vertY[L.v2]) / 2;
      const ex = lvl.vertX[L.v2] - lvl.vertX[L.v1], ey = lvl.vertY[L.v2] - lvl.vertY[L.v1];
      const len = Math.hypot(ex, ey) || 1;
      const nx = ey / len, ny = -ex / len;
      const from = { x: mx - nx * (PLAYER_RADIUS + 2), y: my - ny * (PLAYER_RADIUS + 2) };
      const stand = mod.checkPosition(lvl,
        { radius: PLAYER_RADIUS, height: PLAYER_HEIGHT, monster: false }, from.x, from.y);
      if (!stand || stand.blockedBy >= 0 || stand.floorZ !== bs.floor) continue;
      fall.drops += 1;
      const pl = {
        x: from.x, y: from.y, z: bs.floor, radius: PLAYER_RADIUS, height: PLAYER_HEIGHT,
        floorZ: bs.floor, ceilZ: bs.ceil, sector: stand.sector,
        monster: false, float: false, dropoff: true, momz: 0,
      };
      w.player = pl;
      if (!mod.tryMove(lvl, pl, mx + nx * (PLAYER_RADIUS + 2),
        my + ny * (PLAYER_RADIUS + 2), w).ok) continue;
      fall.stepped += 1;
      /* A player one radius past the line still STRADDLES it, so `checkPosition` answers with the
       * higher of the two floors and the player is still standing. The fall begins when the box
       * clears the edge, which is Doom's own hanging-at-the-edge behaviour and not a miss. */
      if (pl.z === pl.floorZ) fall.high += 1;
      let tics = 0;
      while ((pl.z !== pl.floorZ || pl.momz) && tics < 200) { mod.zMovement(w, pl); tics += 1; }
      if (tics > 0) fall.fell += 1;
      if (pl.z === pl.floorZ) fall.landed += 1;
      fall.tics += tics;
      if (tics > fall.longest) fall.longest = tics;
    }
  }

  /* The arithmetic itself, off a known height. `momz` is 0 on the floor and the original
   * special-cases exactly that -- the first tic of a fall is `-GRAVITY * 2`, so the velocities run
   * 2, 3, 4 and the drop is not a straight line. Read as a STRING of the heights visited, because
   * a tic count alone holds for any acceleration that covers 64 units in the same time. */
  const dropFrom = (height) => {
    const lvl = mod.readLevel(wad, "E1M1");
    const w = mod.makeWorld(lvl);
    const p = mod.spawnPlayer(lvl);
    w.player = p;
    p.z = p.floorZ + height;
    p.momz = 0;
    const path = [p.z - p.floorZ];
    let first = 0;
    for (let t = 0; t < 200 && (p.z !== p.floorZ || p.momz); t += 1) {
      mod.zMovement(w, p);
      if (t === 0) first = p.momz;
      path.push(p.z - p.floorZ);
    }
    return { tics: path.length - 1, path: path.join(","), first };
  };
  const fell64 = dropFrom(64);

  /* A thrust in the air is refused and the same thrust on the floor is not. Both halves, because
   * "it refused" passes for a mover that refuses everything. */
  let airRefused = 0, groundAccepted = 0;
  {
    const lvl = mod.readLevel(wad, "E1M1");
    const w = mod.makeWorld(lvl);
    const p = mod.spawnPlayer(lvl);
    w.player = p;
    p.z = p.floorZ + 32;
    p.momz = -2;
    airRefused = mod.applyAction(w, p, "forward", false).airborne === 1 ? 1 : 0;
    p.z = p.floorZ;
    p.momz = 0;
    groundAccepted = mod.applyAction(w, p, "forward", false).thrust === 1 ? 1 : 0;
  }

  /* The floating monster. Episode one has no Cacodemon; the Lost Soul carries the same
   * `MF_FLOAT|MF_NOGRAVITY` pair and appears on E1M6 and E1M7. It rises until the distance test
   * fails, which is `dist < delta * 3` against the target's EYE -- `target.z + height/2`. */
  const soul = {
    found: 0, from: 0, to: 0, steps: 0, eye: 0, withoutATargetMoved: 0, inTheAirFell: 0,
  };
  {
    const lvl = mod.readLevel(wad, "E1M6");
    const w = mod.makeWorld(lvl);
    const p = mod.spawnPlayer(lvl);
    w.player = p;
    const mo = w.mobjs.find((m) => m.float) || null;
    soul.found = mo ? 1 : 0;
    if (mo) {
      // A floater with no target holds its height: the branch is gated on having one.
      const was = mo.z;
      for (let t = 0; t < 40; t += 1) mod.zMovement(w, mo);
      soul.withoutATargetMoved = mo.z === was ? 0 : 1;
      mo.z = was;

      p.x = mo.x + 96;
      p.y = mo.y;
      p.z = mo.floorZ + 64;
      p.floorZ = mo.floorZ + 64;
      mo.target = p;
      soul.from = mo.z;
      soul.eye = p.z + mo.height / 2;
      for (let t = 0; t < 40; t += 1) {
        if (mod.zMovement(w, mo).floated) soul.steps += 1;
      }
      soul.to = mo.z;

      // ...and MF_NOGRAVITY: put it in the air with no target and it stays there.
      mo.target = null;
      mo.z = mo.floorZ + 48;
      mo.momz = 0;
      for (let t = 0; t < 20; t += 1) mod.zMovement(w, mo);
      soul.inTheAirFell = mo.z < mo.floorZ + 48 ? 1 : 0;
    }
  }

  /* A monster WITH gravity, over the same 48 units, which is the other half of `noGravity`: the
   * same placement must end on the floor. */
  let walkerFellTo = 0, walkerTics = 0;
  {
    const lvl = mod.readLevel(wad, "E1M1");
    const w = mod.makeWorld(lvl);
    w.player = mod.spawnPlayer(lvl);
    const mo = w.mobjs.find((m) => m.monster && !m.float) || null;
    if (mo) {
      mo.z = mo.floorZ + 48;
      mo.momz = 0;
      while ((mo.z !== mo.floorZ || mo.momz) && walkerTics < 200) {
        mod.zMovement(w, mo);
        walkerTics += 1;
      }
      walkerFellTo = mo.z - mo.floorZ;
    }
  }

  /* The ceiling clip: a thing whose head is through the ceiling is put under it, and its upward
   * velocity is spent. Driven by writing `z` rather than by a lift, since a lift is `p_plats.c`'s
   * subject and this is `P_ZMovement`'s. */
  let ceilingClipped = 0, ceilingMomz = -1;
  {
    const lvl = mod.readLevel(wad, "E1M1");
    const w = mod.makeWorld(lvl);
    const p = mod.spawnPlayer(lvl);
    w.player = p;
    p.z = p.ceilZ - p.height + 16;
    p.momz = 4;
    mod.zMovement(w, p);
    ceilingClipped = p.z === p.ceilZ - p.height ? 1 : 0;
    ceilingMomz = p.momz;
  }

  /* ---- the EYE, which is the view's half of the two events above (433) ----------------------- */

  /* The walk bob. `P_CalcHeight` computes `bob` from the squared speed and reads a fine-angle
   * table for the phase, so the two things worth measuring are the AMPLITUDE at a known speed and
   * the PERIOD -- and the period is the one a plausible port gets wrong, `FINEANGLES/20` being
   * integer division. A reading of the period alone cannot see a frozen bob, and a reading of the
   * amplitude alone cannot see a bob whose phase never advances, so both are here. */
  const bob = { peak: 0, trough: 0, flat: 0, period: 0, atRest: -1, amplitude: -1,
    speed: -1, late: -999 };
  {
    const lvl = mod.readLevel(wad, "E1M1");
    const w = mod.makeWorld(lvl);
    const p = mod.spawnPlayer(lvl);
    w.player = p;
    // At rest the eye is exactly `VIEW_HEIGHT` up: no speed, so no bob at all.
    bob.atRest = mod.calcHeight(w, p, true) - p.z;
    /* ...and then at the speed the PORT's own thrust reaches, by pressing forward rather than by
     * assigning a velocity. A rig that computed the terminal speed from `FORWARD_ACCEL` and
     * `FRICTION` would be restating the program's arithmetic, and one that picked a round number
     * would be measuring the bob of a speed no reader can walk at. Twenty tics of held forward is
     * past the knee of the acceleration curve. */
    for (let t = 0; t < 20; t += 1) {
      mod.applyAction(w, p, "forward", false);
      mod.moveWithMomentum(w, p);
    }
    /* ...and then the velocity is HELD at what that run-up reached, so the 128-tic sample is of
     * one speed. Walking on through the map instead would put the player into a wall, where a
     * blocked move zeroes the velocity on that axis -- so the amplitude would decay mid-sample and
     * the trough would be the bob of a stopped player, not a walking one. The speed is still the
     * port's own; only the collision is held off. */
    const walkX = p.momx, walkY = p.momy;
    const seen = [];
    for (let t = 0; t < 128; t += 1) {
      w.tics = t;
      p.momx = walkX;
      p.momy = walkY;
      seen.push(mod.calcHeight(w, p, true) - p.z);
    }
    bob.speed = Math.round(Math.hypot(walkX, walkY) * 1000) / 1000;
    bob.peak = Math.max(...seen);
    bob.trough = Math.min(...seen);
    bob.amplitude = Math.round((bob.peak - bob.trough) * 1000) / 1000;
    bob.flat = new Set(seen.map((v) => Math.round(v * 1000))).size === 1 ? 1 : 0;
    /* The period, read off the sign changes rather than off the constant: a rig that divided 8192
     * by `BOB_PER_TIC` would be restating the program's own arithmetic. Successive upward zero
     * crossings of the bob about its rest height. */
    const rest = mod.VIEW_HEIGHT;
    const ups = [];
    for (let t = 1; t < seen.length; t += 1) {
      if (seen[t - 1] <= rest && seen[t] > rest) ups.push(t);
    }
    bob.period = ups.length >= 2 ? ups[1] - ups[0] : 0;

    /* ...and the PHASE at a late tic, which is the reading that actually separates 409 from a
     * 20-tic period. Measured: the crossings are 20 tics apart in both worlds, because 20.03
     * rounds to 20 over one cycle -- so the period alone passes over the naive form and verifies
     * nothing about the constant. The drift only becomes visible after many cycles: at tic 1000
     * `(409*1000) & 8191` is 7592 of 8192, three quarters of the way round, where
     * `sin(2*PI*1000/20)` is at a crossing. Fifty cycles in, the two forms are on opposite parts
     * of the stride. */
    w.tics = 1000;
    p.momx = walkX;
    p.momy = walkY;
    bob.late = Math.round((mod.calcHeight(w, p, true) - p.z) * 1000) / 1000;
  }

  /* The smooth step up. A 24-unit step is the tallest Doom climbs, so it is the deepest the eye
   * ever drops in one tic -- and what is asserted is that it RETURNS, since an eye that drops and
   * stays down is the same first frame as one that eases back. */
  const step = { dropped: -1, tics: 0, returned: -1, delta: -1, monotone: 1 };
  {
    const lvl = mod.readLevel(wad, "E1M1");
    const w = mod.makeWorld(lvl);
    const p = mod.spawnPlayer(lvl);
    w.player = p;
    p.momx = 0;
    p.momy = 0;
    // The floor comes up under the player, which is what a climbed step IS to `P_ZMovement`.
    p.floorZ = p.z + mod.STEP_HEIGHT;
    /* `zMovement` APPLIES the drop and the ease, as `P_ZMovement` does. The rig did both itself at
     * first, which made it a second copy of the two lines under test -- and a control patching
     * them would have moved nothing here, the species CLAUDE.md calls "attached to nothing". */
    mod.zMovement(w, p);
    step.delta = p.deltaviewheight;
    step.dropped = mod.VIEW_HEIGHT - p.viewheight;
    let last = -1;
    while (p.viewheight < mod.VIEW_HEIGHT && step.tics < 200) {
      w.tics += 1;
      mod.calcHeight(w, p, true);
      if (p.viewheight < last) step.monotone = 0;
      last = p.viewheight;
      step.tics += 1;
    }
    step.returned = p.viewheight;
  }

  /* The squat on a hard landing, which is the same field driven the other way: `momz>>3` is
   * NEGATIVE, so the eye goes down first and then climbs. The fall is the 64-unit one above, whose
   * landing speed is already measured, so the squat's depth is derivable from it and is asserted
   * against it rather than against a constant. */
  const squat = { landingMomz: 0, delta: 0, lowest: -1, recovered: -1, tics: 0 };
  {
    const lvl = mod.readLevel(wad, "E1M1");
    const w = mod.makeWorld(lvl);
    const p = mod.spawnPlayer(lvl);
    w.player = p;
    p.z = p.floorZ + 64;
    p.momz = 0;
    let land = null;
    while ((p.z !== p.floorZ || p.momz) && squat.tics < 200) {
      squat.landingMomz = p.momz;
      land = mod.zMovement(w, p);
      squat.tics += 1;
    }
    if (land && land.hardLanding) {
      // Applied by `zMovement`, for the step's reason above.
      squat.delta = p.deltaviewheight;
      /* A FIXED number of tics and not `while (viewheight < VIEW_HEIGHT)`: the squat starts AT 41
       * and goes down from there, so a loop conditioned on being below 41 never runs and reports a
       * squat of zero over a working one. It read `lowest: 41, recovered: 41` -- a clean pair of
       * numbers describing an eye that never moved. */
      let low = mod.VIEW_HEIGHT;
      for (let t = 0; t < 60; t += 1) {
        w.tics += 1;
        mod.calcHeight(w, p, true);
        low = Math.min(low, p.viewheight);
        squat.tics = t + 1;
      }
      squat.lowest = low;
      squat.recovered = p.viewheight;
    }
  }

  /* A fall deep enough to drive the eye BELOW half height, which is the only thing that reaches
   * the low clamp's restart. The 64-unit fall above does not: `momz` of -11 gives a delta of
   * -1.375 and the series sums to about 4.5 units of drop, bottoming at 36.5 against a floor of
   * 20.5. The restart is the `deltaviewheight <= 0` branch, and its effect is a DURATION -- how
   * many tics the eye spends pinned at half height before it climbs. Without it the eye waits for
   * the quarter-unit increments to carry a large negative delta back through zero, which from a
   * deep fall is scores of tics; with it the climb starts on the tic the floor is touched. */
  const deep = { landingMomz: 0, delta: 0, lowest: -1, ticsAtHalf: -1, recovered: -1 };
  {
    const lvl = mod.readLevel(wad, "E1M1");
    const w = mod.makeWorld(lvl);
    const p = mod.spawnPlayer(lvl);
    w.player = p;
    /* The FLOOR is dropped, not the player raised: `z + 400` puts the head through the spawn
     * room's ceiling, where `zMovement`'s own clip pulls it back and spends `momz`. The first
     * attempt did that and measured a landing speed of -12 from a notional 400-unit fall, which
     * is the 64-unit fall's figure wearing a bigger number. */
    p.floorZ -= 400;
    p.momz = 0;
    let land = null;
    for (let t = 0; t < 400 && (p.z !== p.floorZ || p.momz); t += 1) {
      deep.landingMomz = p.momz;
      land = mod.zMovement(w, p);
    }
    deep.delta = p.deltaviewheight;
    let low = mod.VIEW_HEIGHT;
    let atHalf = 0;
    for (let t = 0; t < 400; t += 1) {
      w.tics += 1;
      mod.calcHeight(w, p, true);
      low = Math.min(low, p.viewheight);
      if (p.viewheight === mod.VIEW_HEIGHT / 2) atHalf += 1;
    }
    deep.lowest = low;
    deep.ticsAtHalf = atHalf;
    deep.recovered = p.viewheight;
    deep.landed = land && land.hardLanding ? 1 : 0;
  }

  /* Two refusals the eye owes, each for its own reason. In mid-air the bob is NOT applied -- the
   * original returns before it is added -- and under a ceiling the eye is held four units below,
   * which is the one clamp that bites on a body that fits. */
  const clamp = { airborneEqualsViewheight: -1, airborneBob: -1, underCeiling: -1, gap: -1 };
  {
    const lvl = mod.readLevel(wad, "E1M1");
    const w = mod.makeWorld(lvl);
    const p = mod.spawnPlayer(lvl);
    w.player = p;
    // Enough speed that a bob would be visible if one were applied, from the port's own thrust.
    for (let t = 0; t < 20; t += 1) {
      mod.applyAction(w, p, "forward", false);
      mod.moveWithMomentum(w, p);
    }
    p.z = p.floorZ + 32;
    w.tics = 5;
    const air = mod.calcHeight(w, p, false);
    clamp.airborneEqualsViewheight = air === p.z + p.viewheight ? 1 : 0;
    clamp.airborneBob = p.bob > 0 ? 1 : 0;

    /* ...and the ceiling. Driven by lowering `ceilZ` onto the eye rather than by a lift, for the
     * ceiling-clip reading's reason: a lift is `p_plats.c`'s subject. */
    p.z = p.floorZ;
    p.momx = 0;
    p.momy = 0;
    p.ceilZ = p.floorZ + 20;
    const squashed = mod.calcHeight(w, p, true);
    clamp.underCeiling = squashed === p.ceilZ - mod.VIEW_CEILING_GAP ? 1 : 0;
    clamp.gap = p.ceilZ - squashed;
  }

  return {
    ...things,
    bobAtRest: bob.atRest,
    bobWalkingSpeed: bob.speed,
    bobAmplitudeWalking: bob.amplitude,
    bobPeriodTics: bob.period,
    bobEyeAtTic1000: bob.late,
    bobIsFlat: bob.flat,
    stepEyeDropped: step.dropped,
    stepEyeDelta: step.delta,
    stepEyeReturned: step.returned,
    stepEyeTics: step.tics,
    stepEyeMonotone: step.monotone,
    squatLandingMomz: squat.landingMomz,
    squatDelta: squat.delta,
    squatLowest: squat.lowest,
    squatRecovered: squat.recovered,
    deepFallLandingMomz: deep.landingMomz,
    deepFallDelta: deep.delta,
    deepFallLowest: deep.lowest,
    deepFallTicsAtHalfHeight: deep.ticsAtHalf,
    deepFallRecovered: deep.recovered,
    airborneEyeIsViewheight: clamp.airborneEqualsViewheight,
    airborneBobStillComputed: clamp.airborneBob,
    eyeHeldUnderCeiling: clamp.underCeiling,
    eyeCeilingGap: clamp.gap,
    ledgesWithADrop: fall.drops,
    ledgesSteppedOff: fall.stepped,
    ledgesStillOnTheHighFloor: fall.high,
    ledgesThatFell: fall.fell,
    ledgesLandedOnTheirFloor: fall.landed,
    fallTicsOverEveryLedge: fall.tics,
    longestFall: fall.longest,
    fallFrom64Tics: fell64.tics,
    fallFrom64Path: fell64.path,
    firstFallVelocity: fell64.first,
    airborneThrustRefused: airRefused,
    groundedThrustAccepted: groundAccepted,
    floaterFound: soul.found,
    floaterRoseFrom: soul.from,
    floaterRoseTo: soul.to,
    floaterFloatSteps: soul.steps,
    floaterTargetEye: soul.eye,
    floaterWithoutATargetMoved: soul.withoutATargetMoved,
    floaterInTheAirFell: soul.inTheAirFell,
    walkerFellTo: walkerFellTo,
    walkerFallTics: walkerTics,
    ceilingClipped,
    ceilingMomz,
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

/* ---- the vertical half (431) ----------------------------------------------------------------- */

ok("a player who steps off a ledge falls rather than arriving",
  BASE.ledgesSteppedOff > 200 && BASE.ledgesThatFell > 100
  && BASE.ledgesLandedOnTheirFloor === BASE.ledgesSteppedOff,
  { drops: BASE.ledgesWithADrop, stepped: BASE.ledgesSteppedOff, fell: BASE.ledgesThatFell,
    landed: BASE.ledgesLandedOnTheirFloor, tics: BASE.fallTicsOverEveryLedge,
    longest: BASE.longestFall });
/* The other outcome, asserted rather than left as a remainder: a player one radius past the line
 * still straddles it, so the higher floor is still theirs and they are STANDING, not falling. Both
 * populations are non-empty, which is what separates "the fall works" from "every step falls". */
ok("...and one still hanging over the edge is standing, not falling",
  BASE.ledgesStillOnTheHighFloor > 0
  && BASE.ledgesStillOnTheHighFloor + BASE.ledgesThatFell === BASE.ledgesSteppedOff,
  { hanging: BASE.ledgesStillOnTheHighFloor, falling: BASE.ledgesThatFell,
    stepped: BASE.ledgesSteppedOff });
ok("the fall is Doom's acceleration and not a constant rate",
  BASE.fallFrom64Tics === 11 && BASE.firstFallVelocity === -2
  && BASE.fallFrom64Path === "64,64,62,59,55,50,44,37,29,20,10,0",
  { tics: BASE.fallFrom64Tics, firstVelocity: BASE.firstFallVelocity,
    path: BASE.fallFrom64Path });
ok("a thrust in the air is refused and the same thrust on the floor is not",
  BASE.airborneThrustRefused === 1 && BASE.groundedThrustAccepted === 1,
  { inTheAir: BASE.airborneThrustRefused, onTheFloor: BASE.groundedThrustAccepted });
ok("a floating monster rises to its target's eye and stops there",
  BASE.floaterFound === 1 && BASE.floaterRoseFrom === -64 && BASE.floaterRoseTo === -4
  && BASE.floaterFloatSteps === 15 && BASE.floaterTargetEye === 28,
  { from: BASE.floaterRoseFrom, to: BASE.floaterRoseTo, steps: BASE.floaterFloatSteps,
    eye: BASE.floaterTargetEye });
ok("...and with no target it holds its height, floating being a chase and not a buoyancy",
  BASE.floaterWithoutATargetMoved === 0,
  { moved: BASE.floaterWithoutATargetMoved });
ok("MF_NOGRAVITY holds a floater up where a monster with gravity falls",
  BASE.floaterInTheAirFell === 0 && BASE.walkerFellTo === 0 && BASE.walkerFallTics === 10,
  { floaterFell: BASE.floaterInTheAirFell, walkerEndedAt: BASE.walkerFellTo,
    walkerTics: BASE.walkerFallTics });
ok("a thing whose head is through the ceiling is put under it and loses its climb",
  BASE.ceilingClipped === 1 && BASE.ceilingMomz === 0,
  { clipped: BASE.ceilingClipped, momz: BASE.ceilingMomz });

/* ---- the eye, the view's half of the two events above (433) ---------------------------------- */

/* A standing player's eye is at exactly 41 and a walking one's is not. Both halves, because the
 * first alone passes for a port with no bob and the second alone for one that bobs at rest. */
ok("a standing eye is exactly 41 units up and a walking one swings about it",
  BASE.bobAtRest === 41 && BASE.bobIsFlat === 0 && BASE.bobAmplitudeWalking > 1,
  { atRest: BASE.bobAtRest, walkingSpeed: BASE.bobWalkingSpeed,
    amplitude: BASE.bobAmplitudeWalking, flat: BASE.bobIsFlat });
/* The PERIOD is about 20 tics, read off the bob's own zero crossings rather than computed from
 * `BOB_PER_TIC`, which would restate the program's arithmetic. */
ok("the walk cycle runs at about twenty tics",
  BASE.bobPeriodTics === 20,
  { period: BASE.bobPeriodTics });
/* ...and the PHASE at a late tic, which is the clause about the constant. `FINEANGLES/20` is
 * integer division: 409, not 409.6, so the cycle is 8192/409 and drifts 12/8192 of a turn every
 * twenty tics. The period CANNOT see that -- 20.03 reads as 20 over one cycle, so a port writing
 * `sin(2*PI*leveltime/20)` satisfies the clause above and this is what separates them. Fifty
 * cycles in, the real form is three quarters round its stride where the naive one is at a
 * crossing: 38.656 against 41. This clause was 21 at first, which was a guess at the period rather
 * than a measurement of it, and it was the measurement that said the period proves nothing. */
ok("...and fifty cycles in it is where Doom's own integer division puts it, not where 20 would",
  BASE.bobEyeAtTic1000 === 38.656,
  { atTic1000: BASE.bobEyeAtTic1000, rest: BASE.bobAtRest, ifPeriodWere20: 41 });
/* The step up, both ends. The drop is the step's full height -- the eye does not climb with the
 * body -- and the return is what makes it an ease rather than a cut. */
ok("a 24-unit step drops the eye by 24 and it eases back to 41",
  BASE.stepEyeDropped === 24 && BASE.stepEyeDelta === 3 && BASE.stepEyeReturned === 41
    && BASE.stepEyeTics > 1 && BASE.stepEyeMonotone === 1,
  { dropped: BASE.stepEyeDropped, delta: BASE.stepEyeDelta, returned: BASE.stepEyeReturned,
    tics: BASE.stepEyeTics, monotone: BASE.stepEyeMonotone });
/* The squat, which is the same field driven negative. Asserted against the measured landing speed
 * rather than a constant: `momz>>3` is an eighth of what the fall reached, so a port that squats by
 * a fixed amount agrees here only by accident. */
ok("a hard landing squats the eye by an eighth of the landing speed, and it recovers",
  BASE.squatDelta === BASE.squatLandingMomz / 8 && BASE.squatDelta < 0
    && BASE.squatLowest < 41 && BASE.squatRecovered === 41,
  { landingMomz: BASE.squatLandingMomz, delta: BASE.squatDelta, lowest: BASE.squatLowest,
    recovered: BASE.squatRecovered });
/* The low clamp, and the restart inside it. A fall of 400 units lands at -28 a tic, giving a delta
 * of -3.5, which drives the eye to exactly half height -- and the restart forces the delta to 1 so
 * the climb begins on the next tic instead of waiting for the quarter-unit increments to carry
 * -3.5 back towards zero, which is seven tics -- measured, not derived. The reading is the
 * DURATION at half height, because the depth is the same in both worlds and only the dwell
 * differs. */
ok("a fall deep enough to bottom the eye out holds it at half height for one tic, not fourteen",
  BASE.deepFallLandingMomz === -28 && BASE.deepFallDelta === -3.5
    && BASE.deepFallLowest === 20.5 && BASE.deepFallTicsAtHalfHeight === 1
    && BASE.deepFallRecovered === 41,
  { landingMomz: BASE.deepFallLandingMomz, delta: BASE.deepFallDelta,
    lowest: BASE.deepFallLowest, ticsAtHalf: BASE.deepFallTicsAtHalfHeight,
    recovered: BASE.deepFallRecovered, half: 20.5 });

/* Two refusals. In mid-air the bob is computed and NOT applied -- the original returns before
 * adding it, and the comment says the gun swing is why it is computed at all. */
ok("an airborne eye takes no bob, and the bob is still computed for the gun",
  BASE.airborneEyeIsViewheight === 1 && BASE.airborneBobStillComputed === 1,
  { equalsViewheight: BASE.airborneEyeIsViewheight, bobComputed: BASE.airborneBobStillComputed });
ok("an eye under a low ceiling is held four units below it",
  BASE.eyeHeldUnderCeiling === 1 && BASE.eyeCeilingGap === 4,
  { held: BASE.eyeHeldUnderCeiling, gap: BASE.eyeCeilingGap });

/* ---- the controls ---------------------------------------------------------------------------- */

const BREAKS = {
  "a-step-is-a-teleport": {
    why: "`P_TryMove` assigns the new floor straight onto the thing, which is the tree as it "
      + "shipped: nothing in the game ever fell. A player walks off a 128-unit ledge and ARRIVES "
      + "at the bottom in the same tic, a monster stepping over a pit stands in the air above it, "
      + "and no error is raised anywhere -- it reads as a fast game rather than a broken one "
      + "(`p_map.c:450-517`, 431).",
    find: "  thing.floorZ = pos.floorZ;\n  thing.ceilZ = pos.ceilZ;\n  thing.sector = pos.sector;",
    with: "  thing.z = pos.floorZ;\n  thing.floorZ = pos.floorZ;\n  thing.ceilZ = pos.ceilZ;"
      + "\n  thing.sector = pos.sector;",
    mustMove: ["ledgesStillOnTheHighFloor", "ledgesThatFell", "fallTicsOverEveryLedge",
      "longestFall", "acceptedMoves", "slides", "distanceCovered"],
    /* `ledgesLandedOnTheirFloor` HOLDS, and that is the informative half: a teleporting step ends
     * with the thing on its floor too. A clause asking only "did it end up standing" passes over
     * the world this control builds; what separates them is whether any tic was spent getting
     * there. */
    mustHold: ["ledgesLandedOnTheirFloor", "ledgesSteppedOff", "ledgesWithADrop",
      "fallFrom64Tics", "fallFrom64Path", "firstFallVelocity", "wallsPierced",
      "tallLedgesClimbed", "floaterRoseTo", "ceilingClipped"],
  },
  "gravity-has-no-first-tic": {
    why: "`momz -= GRAVITY` unconditionally, dropping the original's `momz == 0` case. A thing "
      + "that has just left the floor has no velocity, so the first tic of every fall is half as "
      + "fast as Doom's and the whole descent is one tic behind -- a difference no picture shows "
      + "and no error reports (`p_mobj.c:320-326`).",
    find: "    mo.momz = (mo.momz || 0) === 0 ? -GRAVITY * 2 : mo.momz - GRAVITY;",
    with: "    mo.momz = (mo.momz || 0) - GRAVITY;",
    mustMove: ["fallFrom64Tics", "fallFrom64Path", "firstFallVelocity",
      "fallTicsOverEveryLedge", "longestFall", "walkerFallTics"],
    mustHold: ["ledgesThatFell", "ledgesLandedOnTheirFloor", "ledgesSteppedOff",
      "floaterRoseTo", "airborneThrustRefused", "walkerFellTo"],
  },
  "nothing-floats": {
    why: "`P_ZMovement`'s `MF_FLOAT` branch removed. A Lost Soul sits on the floor of the room "
      + "instead of rising to the player's eye -- it still chases, still attacks and still dies, "
      + "so every other reading about it holds and the only symptom is a monster at the wrong "
      + "height (`p_mobj.c:263-281`).",
    find: "  if (mo.float && mo.target && !mo.inFloat) {",
    with: "  if (false) {",
    mustMove: ["floaterRoseTo", "floaterFloatSteps"],
    mustHold: ["floaterFound", "floaterRoseFrom", "floaterTargetEye",
      "floaterWithoutATargetMoved", "floaterInTheAirFell", "walkerFellTo", "ledgesThatFell"],
  },
  "a-floater-has-gravity": {
    why: "`MF_NOGRAVITY` ignored, so a Lost Soul left in the air sinks to the floor. It is the "
      + "half of a floater that the float branch cannot cover: with a target it would rise again, "
      + "so the defect is invisible for exactly as long as the monster is chasing somebody "
      + "(`p_mobj.c:320`).",
    find: "  } else if (!mo.noGravity) {",
    with: "  } else if (true) {",
    /* The rise moves too, and the mechanism is worth the two extra names: with gravity applied,
     * the floater climbs FLOATSPEED and is pulled back the same tic, so it never settles at the
     * eye -- 40 float steps against 15 and it ends on the floor it started on. A reading that
     * held here would mean the two mechanisms do not interact, and they do. */
    mustMove: ["floaterInTheAirFell", "floaterRoseTo", "floaterFloatSteps"],
    mustHold: ["walkerFellTo", "walkerFallTics", "fallFrom64Path", "ledgesThatFell",
      "floaterWithoutATargetMoved"],
  },
  "thrust-in-the-air": {
    why: "`P_MovePlayer`'s \"do not let the player control movement if not onground\" dropped. A "
      + "player steers in mid-air, which is not Doom and is invisible until something makes the "
      + "player airborne -- which, before 431, nothing did (`p_user.c:156-163`).",
    find: "  if (MOVE_VECTORS[action] && player.z > player.floorZ) {",
    with: "  if (false) {",
    mustMove: ["airborneThrustRefused"],
    mustHold: ["groundedThrustAccepted", "acceptedMoves", "ledgesThatFell", "fallFrom64Path"],
  },
  "the-eye-never-bobs": {
    why: "the walk bob dropped, which is the tree as it shipped: the eye rode at a constant 41 "
      + "units and walking had no gait at all. Nothing raises an error and every geometry clause "
      + "stays green -- a frame from a frozen eye is a correct frame of a wrong camera "
      + "(`p_user.c:109-110`, 433). It leaves `player.bob` computed, so `airborneBobStillComputed` "
      + "HOLDS: this is the half about applying it, and the gun swing reads the other.",
    find: "  player.viewz = player.z + player.viewheight + bob;",
    with: "  player.viewz = player.z + player.viewheight;",
    mustMove: ["bobAmplitudeWalking", "bobPeriodTics", "bobEyeAtTic1000", "bobIsFlat"],
    /* `bobAtRest` HOLDS and is the informative half: a standing player's eye is at 41 in BOTH
     * worlds, so a clause that only looked at a stationary camera -- which a screenshot does --
     * passes over a port with no bob. */
    mustHold: ["bobAtRest", "stepEyeDropped", "stepEyeReturned", "squatLowest",
      "airborneBobStillComputed", "eyeCeilingGap"],
  },
  "the-bob-has-a-round-period": {
    why: "the bob's phase written as `sin(2*PI*leveltime/20)` -- the plausible simplification of "
      + "`(FINEANGLES/20*leveltime)&FINEMASK`, which is INTEGER division and so steps 409 rather "
      + "than 409.6. The two agree about the amplitude and about the period to the tic, so this "
      + "control moves ONE reading and that is the point: a rig measuring the period alone scores "
      + "this world as correct (433).",
    find: "  const angle = (BOB_PER_TIC * world.tics) & (BOB_FINEANGLES - 1);\n"
      + "  const bob = (player.bob / 2) * Math.sin((2 * Math.PI * angle) / BOB_FINEANGLES);",
    with: "  const bob = (player.bob / 2) * Math.sin((2 * Math.PI * world.tics) / 20);",
    mustMove: ["bobEyeAtTic1000"],
    /* The amplitude and the period are IDENTICAL in both worlds, measured. That is what makes
     * `bobEyeAtTic1000` necessary rather than a flourish, and why the period clause carries a
     * comment saying it proves nothing on its own. */
    mustHold: ["bobAmplitudeWalking", "bobPeriodTics", "bobIsFlat", "bobAtRest",
      "stepEyeReturned", "squatLowest"],
  },
  "a-step-is-a-cut": {
    why: "the eye climbs with the body, so a step up is a jump cut. `P_ZMovement`'s smooth step "
      + "lowers `viewheight` by the step the body did not climb and sets the ease back; without it "
      + "the picture is correct in every frame and wrong between two (`p_mobj.c:251-257`, 433).",
    find: "    mo.viewheight -= out.stepUp;\n"
      + "    mo.deltaviewheight = (VIEW_HEIGHT - mo.viewheight) / VIEW_SHIFT;",
    with: "    void 0;",
    mustMove: ["stepEyeDropped", "stepEyeDelta", "stepEyeTics"],
    /* `stepEyeReturned` HOLDS at 41, which is the informative half: an eye that never dropped is
     * at 41 too, so a clause asking only where the eye ENDS passes over this world. What separates
     * them is whether it ever left. The squat's readings hold because that is the other writer. */
    mustHold: ["stepEyeReturned", "stepEyeMonotone", "squatLowest", "squatDelta",
      "bobAtRest", "bobAmplitudeWalking"],
  },
  "a-landing-has-no-squat": {
    why: "the hard-landing squat dropped. A player who falls eleven units a tic lands with no "
      + "recoil, which is the half of a fall a reader FEELS rather than sees -- and the body's own "
      + "arrival is identical in both worlds, so every `zMovement` clause stays green "
      + "(`p_mobj.c:300-307`, 433).",
    find: "        mo.deltaviewheight = mo.momz / VIEW_SHIFT;",
    with: "        void 0;",
    mustMove: ["squatDelta", "squatLowest"],
    /* `squatRecovered` and `squatLandingMomz` hold: the fall itself is untouched and the eye is at
     * 41 either way. The step's readings hold because that is the other writer, which is what makes
     * these two controls separable rather than one defect twice. */
    mustHold: ["squatRecovered", "squatLandingMomz", "stepEyeDropped", "stepEyeDelta",
      "stepEyeTics", "bobAtRest"],
  },
  "the-eye-stays-down": {
    why: "the low clamp's restart dropped: at half height a non-positive `deltaviewheight` is "
      + "forced to 1, and without it an eye driven down by a deep step or a hard landing parks "
      + "there for the rest of the level. The first frame is identical in both worlds, which is "
      + "why this is measured over the recovery and not over the drop (`p_user.c:126-130`, 433).",
    find: "      if (player.deltaviewheight <= 0) player.deltaviewheight = 1;",
    with: "      if (false) player.deltaviewheight = 1;",
    mustMove: ["deepFallTicsAtHalfHeight"],
    /* Everything else holds, and the precision is the finding. The DEPTH is the same in both
     * worlds -- the eye bottoms at exactly half height either way -- and it recovers either way
     * too, since the quarter-unit increments carry even a -3.5 delta back through zero eventually.
     * What the restart buys is six tics of dwell -- one against seven, measured -- so a rig
     * reading only `deepFallLowest` or
     * `deepFallRecovered` scores this world as correct. It was declared on those two at first and
     * the gate refused the run, which is what sent the fixture after the duration.
     *
     * The 64-unit squat holds for a different reason: -1.375 bottoms at 36.5, well above half, so
     * the clamp is never reached. Two mechanisms that look like one, separated by depth. */
    mustHold: ["deepFallLowest", "deepFallRecovered", "deepFallDelta", "deepFallLandingMomz",
      "squatLowest", "squatRecovered", "stepEyeDropped", "stepEyeReturned", "stepEyeTics",
      "bobAtRest", "bobAmplitudeWalking"],
  },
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
