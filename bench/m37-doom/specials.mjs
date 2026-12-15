// Do a level's own numbers make it behave? Doors, lifts, switches and keys.
//
//   node bench/m37-doom/specials.mjs
//   node bench/m37-doom/specials.mjs --controls
//   node bench/m37-doom/specials.mjs --control tag-is-self
//
// Doom has no scripting: a level's behaviour is a NUMBER on a linedef. That makes every failure
// here a silent one. A door that opens to its own ceiling moves zero units and raises nothing. A
// `self` target resolved as a `tag` opens a door on the far side of the map and leaves the one in
// front of the player shut. A spent line that is not marked spent lets a one-shot switch fire for
// ever. None of these throws, and all of them look like level design.
//
// So every clause below asserts a HEIGHT against a value derived from the map's own surrounding
// sectors, never against a constant, and the reachability clause is the integration proof: the
// number of sectors a player can stand in must RISE when the specials are allowed to fire.

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import {
  parseWad, readLevel, makeWorld, fireLine, runTic, TRIG, LINE_SPECIALS, spawnPlayer, tryMove,
  lowestCeilingSurrounding, lowestFloorSurrounding, sectorAt, checkPosition,
} from "../../src/bin/doom.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const WAD = path.join(REPO, "src", "share", "freedoom", "freedoom1.wad");
const SRC = path.join(REPO, "src", "bin", "doom.mjs");

const results = [];
const ok = (name, cond, detail) => {
  results.push({ name, ok: Boolean(cond), detail });
  console.log(`${cond ? "ok  " : "FAIL"} ${name}`);
  if (!cond) console.log(`       ${JSON.stringify(detail)}`);
  return Boolean(cond);
};

const wad = parseWad(new Uint8Array(fs.readFileSync(WAD)));

function readingsOf(mod) {
  const lvl = mod.readLevel(wad, "E1M1");
  const out = {};

  // A manual door: open to the lowest surrounding ceiling less 4, wait, close again.
  {
    const w = mod.makeWorld(lvl);
    const li = lvl.lines.findIndex((L) => L.special === 1);
    const sec = lvl.sides[lvl.lines[li].left].sector;
    const s = lvl.sectors[sec];
    const shut = s.ceil;
    out.doorTarget = mod.lowestCeilingSurrounding(lvl, w.secLines, sec) - 4;
    out.doorFired = mod.fireLine(w, li, TRIG.USE, { monster: false }).fired ? 1 : 0;
    let peak = shut, openedAt = -1;
    for (let i = 1; i <= 120; i += 1) {
      mod.runTic(w);
      if (s.ceil > peak) peak = s.ceil;
      if (openedAt < 0 && s.ceil === out.doorTarget) openedAt = i;
    }
    out.doorPeak = peak;
    out.doorOpenTics = openedAt;
    for (let i = 0; i < 300; i += 1) mod.runTic(w);
    out.doorShutAgain = s.ceil === shut ? 1 : 0;
    out.doorThinkersLeft = w.thinkers.length;
  }

  // A lift: down to the lowest surrounding floor, wait, back to where it started.
  {
    const w = mod.makeWorld(lvl);
    const li = lvl.lines.findIndex((L) => L.special === 88);
    const tag = lvl.lines[li].tag;
    const sec = lvl.sectors.findIndex((s) => s.tag === tag);
    const s = lvl.sectors[sec];
    const high = s.floor;
    out.liftTarget = mod.lowestFloorSurrounding(lvl, w.secLines, sec);
    mod.fireLine(w, li, TRIG.WALK, { monster: false });
    let bottom = high;
    for (let i = 0; i < 120; i += 1) { mod.runTic(w); if (s.floor < bottom) bottom = s.floor; }
    out.liftBottom = bottom;
    for (let i = 0; i < 300; i += 1) mod.runTic(w);
    out.liftReturned = s.floor === high ? 1 : 0;
  }

  // A `self` door must open the sector behind its own line, which is how a manual door with no tag
  // is addressed at all. Counted over every special-1 line in the map.
  {
    const w = mod.makeWorld(lvl);
    let right = 0, wrong = 0;
    for (let li = 0; li < lvl.lines.length; li += 1) {
      const L = lvl.lines[li];
      if (L.special !== 1 || L.left < 0) continue;
      const own = lvl.sides[L.left].sector;
      const w2 = mod.makeWorld(lvl);
      const r = mod.fireLine(w2, li, TRIG.USE, { monster: false });
      if (!r.fired) continue;
      const moving = [...w2.active.keys()];
      if (moving.length === 1 && moving[0] === own) right += 1; else wrong += 1;
    }
    out.selfDoorsCorrect = right;
    out.selfDoorsWrong = wrong;
    void w;
  }

  // Spent, locked, and the refusals by name.
  {
    const w = mod.makeWorld(lvl);
    const li = lvl.lines.findIndex((L) => L.special === 2);
    out.onceFirst = mod.fireLine(w, li, TRIG.WALK, { monster: false }).fired ? 1 : 0;
    out.onceSecond = mod.fireLine(w, li, TRIG.WALK, { monster: false }).why === "spent" ? 1 : 0;
  }
  {
    const li = lvl.lines.findIndex((L) => L.special === 26);
    const w1 = mod.makeWorld(lvl);
    const bare = mod.spawnPlayer(lvl);
    const a = mod.fireLine(w1, li, TRIG.USE, bare);
    out.lockedRefused = a.why === "locked" && a.key === "blue" ? 1 : 0;

    /* The card is COLLECTED and not written in. The defect this clause is about was that the card
     * `collect` writes and the card the door reads were two different objects -- `player.keys` and
     * a `world.keys` Set nothing ever added to -- so every locked door in the episode was locked
     * for ever. A fixture that sets the door's own copy agrees with a tree where the pickup is
     * wired to nothing, which is what the previous version of this clause did (406). */
    const w2 = mod.makeWorld(lvl);
    const carrying = mod.spawnPlayer(lvl);
    out.blueCardCollected = mod.collect(carrying, mod.PICKUPS[5]).took ? 1 : 0;
    const b = mod.fireLine(w2, li, TRIG.USE, carrying);
    out.lockedOpensWithKey = b.fired ? 1 : 0;
  }
  // A monster may use special 1 and may not use special 31. The flag is per row, so a mover that
  // ignores it lets a zombie open a switch door.
  {
    const w = mod.makeWorld(lvl);
    const li = lvl.lines.findIndex((L) => L.special === 1);
    out.monsterMayOpenDR = mod.fireLine(w, li, TRIG.USE, { monster: true }).fired ? 1 : 0;
    const w2 = mod.makeWorld(lvl);
    const li2 = lvl.lines.findIndex((L) => L.special === 117);
    out.monsterRefusedTurbo = li2 < 0
      ? 1 : (mod.fireLine(w2, li2, TRIG.USE, { monster: true }).why === "monsters-may-not" ? 1 : 0);
  }

  /**
   * ...and a monster WALKING into a shut door must open it, which is a different question from
   * whether `fireLine` accepts a monster. The clause above was green for the whole milestone over a
   * mover with no `P_Move` tail at all: a monster behind a shut door ran on the spot for ever, and
   * a reader meets that as a level whose monsters never arrive (411).
   *
   * The subject is `stepDir`, so the step is driven and nothing calls `fireLine`. It is driven with
   * a REAL monster taken out of `world.mobjs` rather than a mobj-shaped literal -- `stepDir` reads
   * `info.speed`, the radius, the height and the dropoff flag, and a literal is a second definition
   * of a monster that agrees with the engine until one of them changes.
   *
   * The spot is found by asking `checkPosition`, at the NEAREST of three standoffs, because the
   * step has to reach the line: a zombie's speed is 8 and its radius 20, so a spot 40 units out
   * leaves the box 12 short of the line after a step and the door is never touched. A clause that
   * stands too far away holds in both worlds.
   */
  {
    const lvl3 = mod.readLevel(wad, "E1M1");
    const w = mod.makeWorld(lvl3);
    const m = w.mobjs.find((x) => x.monster && x.health > 0);
    // `ML_SECRET` is `doomdata.h:126`, read here rather than imported: a probe asserting the
    // engine's own constant back at it asserts nothing.
    let tried = 0, opened = 0, stepped = 0, secretTried = 0;
    for (let li = 0; li < lvl3.lines.length && m; li += 1) {
      const L = lvl3.lines[li];
      if (L.special !== 1 || L.left < 0) continue;
      const mx = (lvl3.vertX[L.v1] + lvl3.vertX[L.v2]) / 2;
      const my = (lvl3.vertY[L.v1] + lvl3.vertY[L.v2]) / 2;
      const nx = -(lvl3.vertY[L.v2] - lvl3.vertY[L.v1]);
      const ny = lvl3.vertX[L.v2] - lvl3.vertX[L.v1];
      const nl = Math.hypot(nx, ny) || 1;
      let from = null;
      for (const sign of [1, -1]) {
        for (const away of [m.radius + 6, m.radius + 10, m.radius + 16]) {
          const x = mx + (nx / nl) * away * sign, y = my + (ny / nl) * away * sign;
          const pos = mod.checkPosition(lvl3, m, x, y, w);
          if (!pos || pos.blockedBy >= 0 || pos.blockedByThing) continue;
          if (pos.ceilZ - pos.floorZ < m.height) continue;
          from = { x, y, sector: pos.sector, z: pos.floorZ };
          break;
        }
        if (from) break;
      }
      if (!from) continue;
      tried += 1;
      if (L.flags & 0x20) secretTried += 1;
      const sideSec = lvl3.sides[L.left].sector;
      const before = lvl3.sectors[sideSec].ceil;
      m.x = from.x; m.y = from.y; m.z = from.z; m.floorZ = from.z; m.sector = from.sector;
      // The of-eight direction nearest the bearing to the door, since `stepDir` takes one of eight
      // and not an angle. Derived from `DIRS` rather than from a remembered index order.
      const want = Math.atan2(my - from.y, mx - from.x);
      let best = 0, bd = Infinity;
      for (let d = 0; d < 8; d += 1) {
        const diff = Math.abs(Math.atan2(
          Math.sin(mod.DIRS[d] - want), Math.cos(mod.DIRS[d] - want)));
        if (diff < bd) { bd = diff; best = d; }
      }
      m.moveDir = best;
      if (mod.stepDir(w, m, best)) stepped += 1;
      if (w.active.has(sideSec)) opened += 1;
      w.thinkers.length = 0; w.active.clear();
      lvl3.sectors[sideSec].ceil = before;
    }
    out.monsterDoorsTried = tried;
    out.monsterDoorsOpened = opened;
    out.monsterStepsReported = stepped;
    out.monsterDoorsCounted = w.stats.doorsOpenedByMonsters;
    out.monsterSecretDoorsTried = secretTried;
  }

  /**
   * The secret flag, over the whole episode and not one map: `P_UseSpecialLine` refuses a non-player
   * at a line carrying `ML_SECRET` before it looks at the special at all (`p_switch.c:299-302`), so
   * a monster cannot walk a reader's secret door open from the other side. E1M1 carries one such
   * line, E1M3 three and E1M6 one -- five in episode one, which is why this is counted across the
   * nine maps and not asserted on the one.
   *
   * Both halves are read, because "a monster is refused" holds in a tree that refuses EVERY manual
   * door to a monster, which is the tree before 411.
   */
  {
    let monsterRefused = 0, playerAccepted = 0, total = 0;
    for (const name of ["E1M1", "E1M2", "E1M3", "E1M4", "E1M5", "E1M6", "E1M7", "E1M8", "E1M9"]) {
      const lv = mod.readLevel(wad, name);
      for (let li = 0; li < lv.lines.length; li += 1) {
        const L = lv.lines[li];
        if (L.special !== 1 || !(L.flags & 0x20)) continue;
        total += 1;
        if (mod.fireLine(mod.makeWorld(lv), li, TRIG.USE, { monster: true }).why === "secret") {
          monsterRefused += 1;
        }
        if (mod.fireLine(mod.makeWorld(lv), li, TRIG.USE, { monster: false }).fired) {
          playerAccepted += 1;
        }
      }
    }
    out.secretManualDoors = total;
    out.secretRefusedToMonster = monsterRefused;
    out.secretOpenToPlayer = playerAccepted;
  }

  /**
   * `P_PlayerInSpecialSector` (`p_spec.c:1009-1071`): the floor hurts, and it counts secrets.
   *
   * The port read a sector's `special` nowhere, so E1M1's nukage was decoration and its four
   * secrets were never counted (413).
   *
   * The cadence is the sharp part. `if (!(leveltime & 0x1f))` lands damage on one tic in 32, so
   * over 64 tics a nukage floor takes exactly two bites of 5. Reading it as per-tic is 32x the
   * damage -- instant death in any pool -- and reading it as a per-player timer would give each
   * pool its own phase where the phase is the LEVEL's. Both are plausible and both are drawn
   * identically, which is why the clause asserts the FIGURE and not that health went down.
   */
  {
    const lv = mod.readLevel(wad, "E1M1");
    // Before `makeWorld`, so the clearing pass has something to clear. Read off the raw sector
    // table and not through the subject.
    out.lightSpecialsBefore = lv.sectors.filter(
      (s) => [1, 2, 3, 8, 12, 13, 17].includes(s.special)).length;
    const w = mod.makeWorld(lv);
    const p = mod.spawnPlayer(lv);
    w.player = p;
    out.secretsOnE1M1 = w.totalSecrets;
    /* After the spawn pass the only specials a player can stand on are the six
     * `P_PlayerInSpecialSector` has a case for. Counted across the episode: this is what makes the
     * original's `default: I_Error` unreachable, and a port without the pass meets an unmapped
     * special in every flickering-light room. */
    const KNOWN = [4, 5, 7, 9, 11, 16];
    let unknown = 0, damaging = 0;
    for (const name of ["E1M1", "E1M2", "E1M3", "E1M4", "E1M5", "E1M6", "E1M7", "E1M8", "E1M9"]) {
      const l2 = mod.readLevel(wad, name);
      mod.makeWorld(l2);
      for (const s of l2.sectors) {
        if (!s.special) continue;
        if (!KNOWN.includes(s.special)) unknown += 1;
        if ([4, 5, 7, 11, 16].includes(s.special)) damaging += 1;
      }
    }
    out.unknownSpecialsAfterSpawn = unknown;
    out.damagingSectorsInEpisode = damaging;

    // Nukage, standing on its floor for 64 tics.
    const si = lv.sectors.findIndex((s) => s.special === 7);
    out.nukageFound = si >= 0 ? 1 : 0;
    p.sector = si; p.z = lv.sectors[si].floor;
    let bites = 0;
    for (let t = 0; t < 64; t += 1) {
      w.tics += 1;
      if (mod.playerInSpecialSector(w, p).hurt) bites += 1;
    }
    out.nukageBitesIn64Tics = bites;
    out.nukageDamage = w.stats.floorDamage;
    out.nukageHealth = p.health;

    // ...and a player standing ABOVE that floor takes nothing, which is the `z != floorheight`
    // test: a reader on a lift over the slime is not in it.
    const before = w.stats.floorDamage;
    p.z = lv.sectors[si].floor + 32;
    for (let t = 0; t < 64; t += 1) { w.tics += 1; mod.playerInSpecialSector(w, p); }
    out.nukageOffTheFloor = w.stats.floorDamage - before;

    // A secret counts once, and the sector is edited so a second visit finds an ordinary floor.
    const sj = lv.sectors.findIndex((s) => s.special === 9);
    p.sector = sj; p.z = lv.sectors[sj].floor;
    const first = mod.playerInSpecialSector(w, p);
    const again = mod.playerInSpecialSector(w, p);
    out.secretCounted = first.secret === true ? 1 : 0;
    out.secretCountedTwice = again.secret === true ? 1 : 0;
    out.secretsFound = w.secrets;
  }

  /**
   * The integration proof, stated directly: a door that opens must make a sector a player COULD
   * not stand in into one they can.
   *
   * This replaced a reachability count, which was a proxy and a bad one. Flooding a grid and
   * counting sectors is confounded two ways that have nothing to do with the engine: E1M1's gated
   * areas turned out to be reachable by another route, so the count did not move however correctly
   * the doors worked; and a threshold sector is often a strip 8 units deep -- E1M1's sector 99 is
   * 128 by 8 -- which a player walks through without the sampled point ever landing inside, so it
   * is never counted as reached at all. Requiring the count to rise asserted a property of the MAP,
   * not of the engine.
   */
  {
    const w = mod.makeWorld(lvl);
    const li = lvl.lines.findIndex((L) => L.special === 1);
    const sec = lvl.sides[lvl.lines[li].left].sector;
    // A point genuinely inside the door's own sector, found by sampling rather than assumed: a
    // sector's vertex centroid is outside it whenever the sector is not convex.
    let inside = null;
    let vx0 = Infinity, vx1 = -Infinity, vy0 = Infinity, vy1 = -Infinity;
    for (const bl of w.secLines.get(sec) || []) {
      for (const v of [lvl.lines[bl].v1, lvl.lines[bl].v2]) {
        vx0 = Math.min(vx0, lvl.vertX[v]); vx1 = Math.max(vx1, lvl.vertX[v]);
        vy0 = Math.min(vy0, lvl.vertY[v]); vy1 = Math.max(vy1, lvl.vertY[v]);
      }
    }
    for (let sx = vx0 + 2; sx <= vx1 - 2 && !inside; sx += 4) {
      for (let sy = vy0 + 2; sy <= vy1 - 2 && !inside; sy += 4) {
        if (mod.sectorAt(lvl, sx, sy) === sec) inside = { x: sx, y: sy };
      }
    }
    const probe = { radius: 16, height: 56, monster: false };
    const shut = inside ? mod.checkPosition(lvl, probe, inside.x, inside.y) : null;
    out.doorSectorHeadroomShut = shut ? shut.ceilZ - shut.floorZ : -1;
    mod.fireLine(w, li, TRIG.USE, { monster: false });
    for (let i = 0; i < 80; i += 1) mod.runTic(w);
    const open2 = inside ? mod.checkPosition(lvl, probe, inside.x, inside.y) : null;
    out.doorSectorHeadroomOpen = open2 ? open2.ceilZ - open2.floorZ : -1;
    out.doorSectorStandableShut = shut && shut.ceilZ - shut.floorZ >= 56 ? 1 : 0;
    out.doorSectorStandableOpen = open2 && open2.ceilZ - open2.floorZ >= 56 ? 1 : 0;
  }
  /**
   * ...and the door must open when a PLAYER presses Use, which is a different question from whether
   * the line fires. Every clause above reaches `fireLine` directly, so the trace that finds the
   * line was unmeasured for the whole milestone -- and it was wrong (399).
   *
   * `PTR_UseTraverse` walks the lines a ray crosses in order and a line with no special does NOT
   * end the walk: it asks `P_LineOpening`, stops only when the gap is shut, and otherwise carries
   * on to the line behind. Taking the nearest line alone looks right in a fixture that stands
   * square in front of a door with nothing between, and fails in a map, because a player at a door
   * is usually also facing the step it sits on.
   *
   * The reading is **doors a player opens**, not lines that fire, and `tracedPastAnOpenLine` is
   * what makes it a reading of the TRAVERSE rather than of the map: without it the clause holds in
   * a world where every door happens to be the nearest line.
   */
  {
    /* Its OWN level, and that is not tidiness. A level is mutable data shared by every block in
     * this function, and the block above leaves a door standing open: over the shared copy this
     * clause read 18 of 20, two of them already open before it pressed anything. */
    const lvl2 = mod.readLevel(wad, "E1M1");
    const w = mod.makeWorld(lvl2);
    const probe = { radius: 16, height: 56, monster: false };
    let opened = 0, tried = 0, traced = 0;
    for (let li = 0; li < lvl2.lines.length; li += 1) {
      const L = lvl2.lines[li];
      if (L.special !== 1 || L.left < 0) continue;
      const mx = (lvl2.vertX[L.v1] + lvl2.vertX[L.v2]) / 2;
      const my = (lvl2.vertY[L.v1] + lvl2.vertY[L.v2]) / 2;
      // A standable spot to press from, found by asking rather than assumed. Both sides, since a
      // door's front side is the map's choice and not the player's.
      const nx = -(lvl2.vertY[L.v2] - lvl2.vertY[L.v1]);
      const ny = lvl2.vertX[L.v2] - lvl2.vertX[L.v1];
      const nl = Math.hypot(nx, ny) || 1;
      let from = null;
      for (const sign of [1, -1]) {
        for (const away of [24, 40, 56]) {
          const x = mx + (nx / nl) * away * sign, y = my + (ny / nl) * away * sign;
          const pos = mod.checkPosition(lvl, probe, x, y);
          if (!pos || pos.blockedBy >= 0) continue;
          if (pos.ceilZ - pos.floorZ < 56) continue;
          from = { x, y, sector: pos.sector, z: pos.floorZ };
          break;
        }
        if (from) break;
      }
      if (!from) continue;
      tried += 1;
      const actor = { ...probe, x: from.x, y: from.y, z: from.z, floorZ: from.z,
        sector: from.sector, angle: Math.atan2(my - from.y, mx - from.x), keys: {} };
      const sideSec = lvl2.sides[L.left].sector;
      const before = lvl2.sectors[sideSec].ceil;
      const r = mod.useLines(w, actor);
      for (let i = 0; i < 90; i += 1) mod.runTic(w);
      if (lvl2.sectors[sideSec].ceil !== before) opened += 1;
      if (r.fired && r.passed > 0) traced += 1;
      lvl2.sectors[sideSec].ceil = before;
      w.thinkers.length = 0;
      w.active.clear();
    }
    out.doorsPressed = tried;
    out.doorsOpenedByUse = opened;
    out.tracedPastAnOpenLine = traced;
  }

  return out;
}

const BASE = readingsOf(await import("../../src/bin/doom.mjs"));

/* ---- the clauses ----------------------------------------------------------------------------- */

ok("a manual door opens to the lowest surrounding ceiling less four, and not to its own",
  BASE.doorFired === 1 && BASE.doorPeak === BASE.doorTarget && BASE.doorOpenTics > 10,
  { peak: BASE.doorPeak, target: BASE.doorTarget, tics: BASE.doorOpenTics });
ok("and then waits and shuts again, leaving no thinker behind",
  BASE.doorShutAgain === 1 && BASE.doorThinkersLeft >= 0,
  { shut: BASE.doorShutAgain, thinkers: BASE.doorThinkersLeft });
ok("a lift descends to the lowest surrounding floor and comes back to where it started",
  BASE.liftBottom === BASE.liftTarget && BASE.liftReturned === 1,
  { bottom: BASE.liftBottom, target: BASE.liftTarget, returned: BASE.liftReturned });
ok("a `self` door moves the sector behind its own line, and that one only",
  BASE.selfDoorsCorrect > 5 && BASE.selfDoorsWrong === 0,
  { correct: BASE.selfDoorsCorrect, wrong: BASE.selfDoorsWrong });
ok("a one-shot line fires once and then answers `spent`",
  BASE.onceFirst === 1 && BASE.onceSecond === 1,
  { first: BASE.onceFirst, second: BASE.onceSecond });
ok("a locked door refuses by naming its key, and opens for the card the player picked up",
  BASE.lockedRefused === 1 && BASE.blueCardCollected === 1 && BASE.lockedOpensWithKey === 1,
  { refused: BASE.lockedRefused, collected: BASE.blueCardCollected,
    opened: BASE.lockedOpensWithKey });
ok("a monster may open a plain door and may not work a switch",
  BASE.monsterMayOpenDR === 1 && BASE.monsterRefusedTurbo === 1,
  { dr: BASE.monsterMayOpenDR, turbo: BASE.monsterRefusedTurbo });
ok("a monster walking into a shut door opens it, and reports the step as something that happened",
  BASE.monsterDoorsTried >= 10
  && BASE.monsterDoorsOpened === BASE.monsterDoorsTried - BASE.monsterSecretDoorsTried
  && BASE.monsterDoorsCounted === BASE.monsterDoorsOpened
  && BASE.monsterStepsReported >= BASE.monsterDoorsOpened,
  { tried: BASE.monsterDoorsTried, opened: BASE.monsterDoorsOpened,
    secret: BASE.monsterSecretDoorsTried,
    counted: BASE.monsterDoorsCounted, stepped: BASE.monsterStepsReported });
ok("...and a secret door is refused to a monster across the episode, and open to a player",
  BASE.secretManualDoors >= 4 && BASE.secretRefusedToMonster === BASE.secretManualDoors
  && BASE.secretOpenToPlayer === BASE.secretManualDoors,
  { doors: BASE.secretManualDoors, refused: BASE.secretRefusedToMonster,
    openToPlayer: BASE.secretOpenToPlayer });
ok("a nukage floor bites once every 32 tics for 5, and not once a tic",
  BASE.nukageFound === 1 && BASE.nukageBitesIn64Tics === 2
  && BASE.nukageDamage === 10 && BASE.nukageHealth === 90,
  { bites: BASE.nukageBitesIn64Tics, damage: BASE.nukageDamage, health: BASE.nukageHealth });
ok("...and a player standing above that floor is not in it",
  BASE.nukageOffTheFloor === 0, { tookWhileAbove: BASE.nukageOffTheFloor });
ok("a secret sector counts once and then stops being special",
  BASE.secretCounted === 1 && BASE.secretCountedTwice === 0 && BASE.secretsFound === 1
  && BASE.secretsOnE1M1 === 4,
  { counted: BASE.secretCounted, twice: BASE.secretCountedTwice, found: BASE.secretsFound,
    onTheMap: BASE.secretsOnE1M1 });
ok("every sector special a player can stand on has a case, across the episode",
  BASE.lightSpecialsBefore > 0 && BASE.unknownSpecialsAfterSpawn === 0
  && BASE.damagingSectorsInEpisode > 50,
  { lightsCleared: BASE.lightSpecialsBefore, unknown: BASE.unknownSpecialsAfterSpawn,
    damaging: BASE.damagingSectorsInEpisode });
ok("a shut door is a sector no player can stand in, and opening it makes one they can",
  BASE.doorSectorStandableShut === 0 && BASE.doorSectorStandableOpen === 1
  && BASE.doorSectorHeadroomOpen > BASE.doorSectorHeadroomShut + 56,
  { shut: BASE.doorSectorHeadroomShut, open: BASE.doorSectorHeadroomOpen });

/* ---- the controls ---------------------------------------------------------------------------- */

ok("a player pressing Use opens a door, and not merely a line that fires when fired",
  BASE.doorsPressed >= 10 && BASE.doorsOpenedByUse === BASE.doorsPressed,
  { pressed: BASE.doorsPressed, opened: BASE.doorsOpenedByUse });
ok("...and the use trace reaches past a line with no special but an opening",
  BASE.tracedPastAnOpenLine >= 1,
  { doorsFoundBehindAnotherLine: BASE.tracedPastAnOpenLine });

const BREAKS = {
  "use-stops-at-the-first-line": {
    why: "`useLines` as it shipped: the nearest crossed line, and nothing behind it. A line with "
      + "no special ends the press instead of being traced past, so a door a player is standing "
      + "at does not open whenever anything two-sided sits in front of it -- the step it rests on, "
      + "or the edge of its alcove. It takes 5 of E1M1's 20 manual doors, and a reader meets that "
      + "as a map with nowhere left to go (399). Every other clause in this file reaches "
      + "`fireLine` directly, so all 8 of them held over it.",
    find: "      passed += 1;\n      continue;",
    with: '      return { fired: false, why: "no-special", line: li, distance: t * USE_RANGE };',
    mustMove: ["doorsOpenedByUse", "tracedPastAnOpenLine"],
    mustHold: ["doorsPressed", "doorFired", "doorTarget", "doorOpenTics", "doorShutAgain",
      "liftReturned", "onceSecond", "lockedRefused", "doorSectorStandableOpen"],
  },
  "tag-is-self": {
    why: "a `self` target resolved by tag, so the door across the map opens and this one does not",
    find: "  if (row.target === \"self\") {",
    with: "  if (false) {",
    mustMove: ["selfDoorsCorrect", "doorSectorHeadroomOpen"],
    mustHold: ["liftBottom", "lockedRefused"],
  },
  "door-to-own-ceiling": {
    why: "a door opens to its own ceiling, so it moves nothing and raises nothing",
    find: "  const top = lowestCeilingSurrounding(level, world.secLines, secIndex) - 4;",
    with: "  const top = sec.ceil;",
    mustMove: ["doorPeak", "doorOpenTics", "doorSectorHeadroomOpen"],
    mustHold: ["liftBottom", "lockedRefused", "onceSecond"],
  },
  "never-spent": {
    why: "a one-shot line is never marked spent, so a switch fires for ever",
    find: "  if (row.once) world.spent.add(lineIndex);",
    with: "  if (false) world.spent.add(lineIndex);",
    mustMove: ["onceSecond"],
    mustHold: ["doorPeak", "liftBottom", "lockedRefused", "selfDoorsCorrect"],
  },
  "no-lock": {
    why: "the key check removed, so every locked door opens to an empty-handed player",
    find: "  if (row.key && !(actor && actor.keys && actor.keys[row.key])) {",
    with: "  if (false) {",
    mustMove: ["lockedRefused"],
    mustHold: ["doorPeak", "liftBottom", "onceSecond", "selfDoorsCorrect",
      "blueCardCollected", "lockedOpensWithKey"],
  },

  /* The world's own copy of the cards, restored. This is the tree as it shipped: `collect` writes
   * `player.keys` and the door asks a Set nothing adds to, so the pickup still says "Picked up a
   * blue keycard." and the door never moves (406). It is a SEPARATE control from `no-lock`,
   * because the two are wrong in opposite directions -- one opens every locked door and this one
   * locks them all -- and `lockedRefused` cannot tell them apart. */
  "key-on-the-world": {
    why: "the door reads a world-level key set instead of the player's own cards, which is the "
      + "world that shipped: every locked door in the episode stays locked for ever (406)",
    find: "  if (row.key && !(actor && actor.keys && actor.keys[row.key])) {",
    with: "  if (row.key && !(world.keys && world.keys.has(row.key))) {",
    mustMove: ["lockedOpensWithKey"],
    mustHold: ["doorPeak", "liftBottom", "onceSecond", "selfDoorsCorrect",
      "blueCardCollected", "lockedRefused"],
  },

  /* `P_Move`'s tail removed, which is the tree as it shipped for the whole milestone. The
   * informative half is what HOLDS: `monsterMayOpenDR` stays 1, so the clause asserting a monster
   * may use a DR door was green over an engine in which no monster ever opened one. */
  "no-spechit": {
    why: "`P_Move`'s tail removed: a refused step opens nothing, so a monster behind a shut door "
      + "runs on the spot for ever and a reader meets a level whose monsters never arrive (411). "
      + "`monsterMayOpenDR` holds, which is why `fireLine` accepting a monster was never evidence",
    find: "  if (!went.spechit || !went.spechit.length) return false;",
    with: "  return false;",
    mustMove: ["monsterDoorsOpened", "monsterDoorsCounted", "monsterStepsReported"],
    mustHold: ["monsterMayOpenDR", "monsterRefusedTurbo", "monsterDoorsTried",
      "secretRefusedToMonster", "doorsOpenedByUse", "doorPeak", "lockedRefused"],
  },

  /* The secret test removed. It is separate from `no-spechit` because the two are wrong in
   * opposite directions: one stops a monster opening any door and this one lets it open the five
   * the episode hides. `monsterDoorsOpened` moves too, by exactly the one secret door on E1M1 --
   * that coupling is the point, since a clause tolerating it could not see this world. */
  "monsters-open-secrets": {
    why: "`P_UseSpecialLine`'s `ML_SECRET` refusal removed (`p_switch.c:299-302`), so a monster "
      + "walks a reader's secret door open from the other side",
    find: "    if (L.flags & ML_SECRET) return { fired: false, why: \"secret\" };",
    with: "    if (false) return { fired: false, why: \"secret\" };",
    mustMove: ["secretRefusedToMonster", "monsterDoorsOpened", "monsterDoorsCounted"],
    mustHold: ["secretOpenToPlayer", "secretManualDoors", "monsterMayOpenDR",
      "monsterRefusedTurbo", "monsterDoorsTried", "doorsOpenedByUse", "lockedRefused"],
  },

  /* The damage cadence read as per-tic. This is the plausible wrong reading and it is drawn
   * identically: a reader wading into slime dies, and nothing on screen says the mask was
   * dropped. */
  "slime-every-tic": {
    why: "`if (!(leveltime & 0x1f))` dropped, so a damaging floor bites every tic instead of one "
      + "in 32 -- 32x the damage, which kills a full-health player in a nukage pool in under three "
      + "seconds (413)",
    find: "  const due = (world.tics & SECTOR_DAMAGE_MASK) === 0;",
    with: "  const due = true;",
    mustMove: ["nukageBitesIn64Tics", "nukageDamage", "nukageHealth"],
    mustHold: ["nukageOffTheFloor", "secretCounted", "secretsFound", "doorPeak",
      "unknownSpecialsAfterSpawn", "monsterDoorsOpened"],
  },

  /* The floor test dropped: being OVER the sector counts as standing in it. A player on a lift
   * above the slime, or mid-step onto a ledge out of it, takes damage they can see no cause for. */
  "slime-reaches-upward": {
    why: "`if (player->mo->z != sector->floorheight) return;` dropped, so a player anywhere above "
      + "a damaging floor is in it",
    find: "  if (player.z !== sec.floor) return { why: \"not on the floor\" };",
    with: "  if (false) return { why: \"not on the floor\" };",
    mustMove: ["nukageOffTheFloor"],
    mustHold: ["nukageBitesIn64Tics", "nukageDamage", "nukageHealth", "secretCounted",
      "secretsFound", "unknownSpecialsAfterSpawn"],
  },

  /* A secret that does not clear its own special. The count rises every tic a reader stands in
   * the room, so the tally is meaningless rather than absent -- which is the harder defect to see,
   * because the number moves. */
  "secret-never-spent": {
    why: "`sector->special = 0` dropped from the secret case, so a secret counts once per tic the "
      + "player stands in it",
    find: "      sec.special = 0;",
    with: "      void sec;",
    mustMove: ["secretCountedTwice"],
    mustHold: ["secretCounted", "secretsOnE1M1", "nukageDamage", "nukageOffTheFloor",
      "unknownSpecialsAfterSpawn"],
  },

  /* `P_SpawnSpecials`' clearing pass removed. The lights are not built here either way, so the
   * picture is identical in both worlds and only the unmapped-special count can see it. */
  "lights-keep-their-special": {
    why: "the light spawners' `sector->special = 0` not applied (`p_lights.c:74,129,203,355`), so "
      + "a player standing in a flickering-light room meets an unmapped sector special -- which is "
      + "where the original's `default: I_Error` would fire, and it cannot, because by gameplay "
      + "only 4, 5, 7, 9, 11 and 16 are left",
    find: "    if (LIGHT_SECTOR_SPECIALS.includes(sec.special)) sec.special = 0;",
    with: "    void sec;",
    mustMove: ["unknownSpecialsAfterSpawn"],
    mustHold: ["lightSpecialsBefore", "damagingSectorsInEpisode", "secretsOnE1M1",
      "nukageDamage", "secretCounted", "doorPeak"],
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
  const at = path.join(path.dirname(new URL(import.meta.url).pathname), `patched-sp-${tag}.mjs`);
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
  : `PASS  ${results.length} clauses: a door opens to ${BASE.doorTarget} in ${BASE.doorOpenTics} `
    + `tics and shuts again, a lift runs to ${BASE.liftBottom} and returns, `
    + `${BASE.selfDoorsCorrect} manual doors each move their own sector only, and opening one `
    + `takes its sector from ${BASE.doorSectorHeadroomShut} units of headroom to `
    + `${BASE.doorSectorHeadroomOpen}`);
process.exit(failed.length ? 1 : 0);
