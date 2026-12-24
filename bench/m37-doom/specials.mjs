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
   * The secret flag, over the whole episode and not one map: `P_UseSpecialLine` refuses a
   * non-player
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

  /**
   * The teleporters, over the whole episode (416). `EV_Teleport` is the one special that moves a
   * THING rather than a sector, so nothing above this reaches it and every clause in this file held
   * over a tree that had none: special 97 was the most-used line in episode one that `fireLine`
   * answered `unimplemented` for -- 23 of them -- and a reader met that as a pad they stood on and
   * nothing happened.
   *
   * Four rows and two axes, so the sweep reads each line through its OWN row rather than by number:
   * 39 and 125 are once, 97 and 126 repeatable, and 125/126 refuse a player.
   */
  const EPISODE = ["E1M1", "E1M2", "E1M3", "E1M4", "E1M5", "E1M6", "E1M7", "E1M8", "E1M9"];
  const TELEPORTERS = [39, 97, 125, 126];
  /* The destination marker, found the way `EV_Teleport` finds it: the lowest-numbered sector
   * carrying the tag, then the first `MT_TELEPORTMAN` standing in it. 14 is `doomednum`, written
   * here rather than imported -- a probe asserting the engine's own constant back at it asserts
   * nothing. */
  const markerFor = (lv, L) => {
    for (let s = 0; s < lv.sectors.length; s += 1) {
      if (lv.sectors[s].tag !== L.tag) continue;
      for (const th of lv.things) {
        if (th.type !== 14) continue;
        if (mod.sectorAt(lv, th.x, th.y) !== s) continue;
        return { x: th.x, y: th.y, angle: th.angle || 0, sector: s };
      }
    }
    return null;
  };
  {
    let lines = 0, dests = 0, playerWent = 0, monsterWent = 0, refusedToPlayer = 0, backWent = 0;
    let monsterBlocked = 0, playerWentMonsterOnly = 0;
    for (const name of EPISODE) {
      const lv = mod.readLevel(wad, name);
      for (let li = 0; li < lv.lines.length; li += 1) {
        const L = lv.lines[li];
        if (!TELEPORTERS.includes(L.special)) continue;
        const row = LINE_SPECIALS[L.special];
        lines += 1;
        if (markerFor(lv, L)) dests += 1;
        // A player, from the front.
        {
          const w = mod.makeWorld(lv);
          const p = mod.spawnPlayer(lv);
          w.player = p;
          const r = mod.fireLine(w, li, TRIG.WALK, p, 0);
          /* Three outcomes and not two. A monster-only row that FIRED for a player is the
           * interesting one, and counting it is what makes `monster-only-takes-a-player` bite:
           * keyed on the row, a refusal count alone goes 8 to 0 and the number of ordinary
           * teleports never budges, so the control's declaration was about a reading it could not
           * reach. */
          if (row.monsterOnly) {
            if (r.why === "monsters-only") refusedToPlayer += 1;
            else if (r.fired) playerWentMonsterOnly += 1;
          } else if (r.fired) playerWent += 1;
        }
        // A monster, from the front. Every one of the four rows takes a monster.
        {
          const w = mod.makeWorld(lv);
          w.player = mod.spawnPlayer(lv);
          const mo = w.mobjs.find((x) => x.monster && x.health > 0);
          const r = mo ? mod.fireLine(w, li, TRIG.WALK, mo, 0) : { why: "no-monster" };
          if (r.fired) monsterWent += 1;
          /* One of the 31 answers `occupied`, and it is CORRECT: E1M7 line 94's destination pad
           * already has a monster standing on it, and a monster does not stomp. Counted rather
           * than tolerated -- "30 of 31 went" with no reason attached would hide a refusal for any
           * other cause. */
          else if (r.why === "occupied") monsterBlocked += 1;
        }
        /* ...and from the BACK, with the actor the row accepts, so a refusal here is the side's and
         * not the gate's. This is the clause the one-way behaviour rests on: without it a player
         * stepping off the destination pad is sent straight back and the pad is a trap. */
        {
          const w = mod.makeWorld(lv);
          const p = mod.spawnPlayer(lv);
          w.player = p;
          const actor = row.monsterOnly ? w.mobjs.find((x) => x.monster && x.health > 0) : p;
          if (actor && mod.fireLine(w, li, TRIG.WALK, actor, 1).fired) backWent += 1;
        }
      }
    }
    out.teleportLines = lines;
    out.teleportDestinationsFound = dests;
    out.teleportsFired = playerWent;
    out.teleportsTookAMonster = monsterWent;
    out.teleportMonsterFoundThePadOccupied = monsterBlocked;
    out.teleportRefusedToPlayer = refusedToPlayer;
    out.teleportTookAPlayerThroughAMonsterLine = playerWentMonsterOnly;
    out.teleportBackSideFired = backWent;
  }

  /* One teleport, read field by field: a thing arrives ON the marker, facing the marker's own
   * angle, standing on the destination's floor, with its velocity gone and 18 tics of enforced
   * stillness. Each is a separate assignment in `EV_Teleport` and each fails silently on its own --
   * an arrival at the right place facing the wrong way is a reader spun round, and one that keeps
   * its momentum walks off the pad. */
  {
    const lv = mod.readLevel(wad, "E1M4");
    const li = lv.lines.findIndex((L) => L.special === 97);
    const L = lv.lines[li];
    const mark = markerFor(lv, L);
    const w = mod.makeWorld(lv);
    const p = mod.spawnPlayer(lv);
    w.player = p;
    p.momx = 7; p.momy = -3;
    const r = mod.fireLine(w, li, TRIG.WALK, p, 0);
    out.teleportOneFired = r.fired ? 1 : 0;
    out.teleportOnTheMarker = mark && p.x === mark.x && p.y === mark.y ? 1 : 0;
    out.teleportFacesTheMarker = mark
      && Math.abs(p.angle - (mark.angle * Math.PI / 180)) < 1e-9 ? 1 : 0;
    out.teleportStandsOnTheFloor = p.z === lv.sectors[p.sector].floor
      && p.sector === mark.sector ? 1 : 0;
    out.teleportMomentumGone = p.momx === 0 && p.momy === 0 ? 1 : 0;
    out.teleportReaction = p.reaction;
    out.teleportCounted = w.stats.teleports;
    /* The 18 tics, read through `thrustHeld` and not off the field: the number is only worth
     * anything if something refuses movement while it is non-zero, and the gate is in the one
     * function this port samples the directions in. A held `forward` is handed to it 25 times. */
    const holds = {};
    for (const a of ["forward", "back", "strafeLeft", "strafeRight", "turnLeft", "turnRight"]) {
      holds[a] = { at: -1, down: false, run: false };
    }
    holds.forward = { at: 0, down: true, run: false };
    let still = 0;
    for (let t = 0; t < 25; t += 1) if (mod.thrustHeld(w, p, holds, t) === 0) still += 1;
    out.teleportStillTics = still;
    out.teleportThrustAfterwards = p.momx !== 0 || p.momy !== 0 ? 1 : 0;
    // 97 is retriggerable, so the same line fires again.
    out.teleportRepeats = mod.fireLine(w, li, TRIG.WALK, p, 0).fired ? 1 : 0;
  }

  /**
   * `PIT_StompThing`'s asymmetry, which is two behaviours and not one: a PLAYER kills whatever is
   * standing on the pad for 10,000, and a MONSTER's teleport is REFUSED rather than stomping --
   * "monsters don't stomp things except on boss level", and map 30 is not in this episode.
   *
   * Read by putting a monster exactly on the marker, which is a thing a map never does and a
   * wandering monster does constantly.
   */
  {
    const lv = mod.readLevel(wad, "E1M4");
    const li = lv.lines.findIndex((L) => L.special === 97);
    const mark = markerFor(lv, lv.lines[li]);
    {
      const w = mod.makeWorld(lv);
      const p = mod.spawnPlayer(lv);
      w.player = p;
      const victim = w.mobjs.find((x) => x.monster && x.health > 0);
      victim.x = mark.x; victim.y = mark.y;
      victim.sector = mark.sector; victim.z = lv.sectors[mark.sector].floor;
      const r = mod.fireLine(w, li, TRIG.WALK, p, 0);
      out.playerStompedThrough = r.fired ? 1 : 0;
      out.playerStomped = r.stomped || 0;
      out.stompKilled = victim.health <= 0 ? 1 : 0;
      out.stompCounted = w.stats.teleportStomps;
    }
    {
      const w = mod.makeWorld(lv);
      w.player = mod.spawnPlayer(lv);
      const live = w.mobjs.filter((x) => x.monster && x.health > 0);
      const victim = live[0], mover = live[1];
      victim.x = mark.x; victim.y = mark.y;
      victim.sector = mark.sector; victim.z = lv.sectors[mark.sector].floor;
      const was = { x: mover.x, y: mover.y };
      const r = mod.fireLine(w, li, TRIG.WALK, mover, 0);
      out.monsterRefusedTheOccupiedPad = r.why === "occupied" ? 1 : 0;
      out.monsterStayedPut = mover.x === was.x && mover.y === was.y ? 1 : 0;
      out.occupantSurvivedAMonster = victim.health > 0 ? 1 : 0;
    }
  }

  /* "don't teleport missiles", the first line of `EV_Teleport`. A rocket crossing a teleporter is
   * the shape `P_CrossSpecialLine` also refuses by type, so this is belt and braces in the
   * original too -- and it is cheap to read, where a rocket arriving somewhere else is not. */
  {
    const lv = mod.readLevel(wad, "E1M4");
    const li = lv.lines.findIndex((L) => L.special === 97);
    const w = mod.makeWorld(lv);
    const p = mod.spawnPlayer(lv);
    w.player = p;
    const mo = w.mobjs.find((x) => x.monster && x.health > 0);
    const m = mod.spawnMissile(w, p, mo, "rocket");
    const was = m ? { x: m.x, y: m.y } : null;
    const r = m ? mod.fireLine(w, li, TRIG.WALK, m, 0) : { why: "no-missile" };
    out.missileRefusedATeleport = r.why === "missile" ? 1 : 0;
    out.missileStayedPut = m && m.x === was.x && m.y === was.y ? 1 : 0;
  }

  /**
   * A W1 teleporter is spent on the crossing WHETHER OR NOT it teleported. `P_CrossSpecialLine`
   * writes `line->special = 0` on the statement after the `EV_Teleport` call, outside any test of
   * its return value. So a 125 whose destination marker is missing is dead for the rest of the
   * level, and the reader gets the original's silence.
   *
   * The failure is made by re-tagging the line in the probe's OWN level, which is the only way to
   * reach it: all 31 teleporters in the episode have a destination, which is itself a reading
   * above.
   */
  {
    const lv = mod.readLevel(wad, "E1M7");
    const li = lv.lines.findIndex((L) => L.special === 125);
    const w = mod.makeWorld(lv);
    w.player = mod.spawnPlayer(lv);
    const mo = w.mobjs.find((x) => x.monster && x.health > 0);
    lv.lines[li].tag = 30000;                       // no sector carries it
    const first = mo ? mod.fireLine(w, li, TRIG.WALK, mo, 0) : { why: "no-monster" };
    const second = mo ? mod.fireLine(w, li, TRIG.WALK, mo, 0) : { why: "no-monster" };
    out.w1TeleportFailedWithNoDestination = first.why === "no-destination" ? 1 : 0;
    out.w1TeleportSpentOnFailure = second.why === "spent" ? 1 : 0;
  }

  /**
   * ...and the route a monster actually takes, which is `P_TryMove`'s crossing and not a direct
   * call. Every reading above reaches `fireLine`, so all of them hold in a tree where nothing
   * crosses a line on a monster's behalf -- which is the tree before 416, and in it the four 125s
   * and four 126s of this episode are rows no code path can reach.
   *
   * The standoff must be SHORTER than the monster's step, because a crossing is tested on the
   * CENTRE's path: a zombie moves 8 units a tic, so a spot 22 units out leaves the centre 14 short
   * of the line and the clause holds in both worlds.
   */
  {
    let tried = 0, crossed = 0, refusedTheStep = 0;
    for (const name of EPISODE) {
      const lv = mod.readLevel(wad, name);
      const w = mod.makeWorld(lv);
      w.player = mod.spawnPlayer(lv);
      const m = w.mobjs.find((x) => x.monster && x.health > 0);
      if (!m) continue;
      for (let li = 0; li < lv.lines.length; li += 1) {
        const L = lv.lines[li];
        if (!TELEPORTERS.includes(L.special)) continue;
        const mark = markerFor(lv, L);
        if (!mark) continue;
        const mx = (lv.vertX[L.v1] + lv.vertX[L.v2]) / 2;
        const my = (lv.vertY[L.v1] + lv.vertY[L.v2]) / 2;
        const nx = -(lv.vertY[L.v2] - lv.vertY[L.v1]);
        const ny = lv.vertX[L.v2] - lv.vertX[L.v1];
        const nl = Math.hypot(nx, ny) || 1;
        /* The standoff must be on the FRONT side, since a crossing carries the side it came from
         * and the back side is refused. Both signs are tried and the one `pointOnLineSide` calls
         * zero is taken -- a geometric normal does not know which side a mapper called front, and
         * taking the first standable spot put 16 of 16 monsters behind the line. They stepped, they
         * crossed, and every one was refused `back-side`: a clause reading only "did it teleport"
         * then holds in a tree where no monster crosses anything. */
        let from = null;
        for (const sign of [1, -1]) {
          for (const away of [2, 4, 6]) {
            const x = mx + (nx / nl) * away * sign, y = my + (ny / nl) * away * sign;
            if (mod.pointOnLineSide(lv, L, x, y) !== 0) continue;
            const pos = mod.checkPosition(lv, m, x, y, w);
            if (!pos || pos.blockedBy >= 0 || pos.blockedByThing) continue;
            if (pos.ceilZ - pos.floorZ < m.height) continue;
            from = { x, y, sector: pos.sector, z: pos.floorZ,
              toward: Math.atan2(my - y, mx - x) };
            break;
          }
          if (from) break;
        }
        if (!from) continue;
        m.x = from.x; m.y = from.y; m.z = from.z; m.floorZ = from.z; m.sector = from.sector;
        m.health = m.info.hp || 100;
        let best = 0, bd = Infinity;
        for (let d = 0; d < 8; d += 1) {
          const diff = Math.abs(Math.atan2(
            Math.sin(mod.DIRS[d] - from.toward), Math.cos(mod.DIRS[d] - from.toward)));
          if (diff < bd) { bd = diff; best = d; }
        }
        tried += 1;
        const before = w.stats.teleports;
        m.moveDir = best;
        const went = mod.stepDir(w, m, best);
        if (w.stats.teleports > before && m.sector === mark.sector) crossed += 1;
        // A step the mover refused never reached a line, so it is not evidence either way.
        else if (!went) refusedTheStep += 1;
        w.thinkers.length = 0; w.active.clear(); w.spent.clear();
      }
    }
    out.monsterStepsOntoATeleporter = tried;
    out.monsterSteppedThrough = crossed;
    out.monsterStepRefused = refusedTheStep;
  }

  /**
   * `T_MovePlane`'s `crushed` result, which this engine did not have (417). A closing door passed
   * straight through the reader standing under it and sealed them into the floor, with every height
   * in the sector perfectly consistent and nothing raised anywhere -- the shape no screenshot and
   * no sector reading can tell from a correct one.
   *
   * The subject is a REAL door on a REAL map with the player in the doorway, and the monsters are
   * taken out of the world first: 400 tics of E1M1 kills a stationary player, and a dead one is
   * flattened by `PIT_ChangeSector` rather than counted, so the clause would read 0 reopens over a
   * correct engine.
   */
  const doorwayOf = (lv, w, p, L) => {
    const mx = (lv.vertX[L.v1] + lv.vertX[L.v2]) / 2;
    const my = (lv.vertY[L.v1] + lv.vertY[L.v2]) / 2;
    const pos = mod.checkPosition(lv, p, mx, my, w);
    if (!pos) return null;
    p.x = mx; p.y = my; p.sector = pos.sector;
    p.floorZ = pos.floorZ; p.ceilZ = pos.ceilZ; p.z = pos.floorZ;
    return pos;
  };
  {
    const lv = mod.readLevel(wad, "E1M1");
    const li = lv.lines.findIndex((L) => L.special === 1);
    const L = lv.lines[li];
    const sec = lv.sides[L.left].sector;
    const w = mod.makeWorld(lv);
    const p = mod.spawnPlayer(lv);
    w.player = p;
    w.mobjs.length = 0;
    mod.fireLine(w, li, TRIG.USE, p, 0);
    for (let i = 0; i < 70; i += 1) mod.runTic(w);
    out.doorOpenBeforeTheBlock = lv.sectors[sec].ceil;
    doorwayOf(lv, w, p, L);
    let lowest = Infinity;
    for (let i = 0; i < 400 && w.stats.doorsReopened < 2; i += 1) {
      mod.runTic(w);
      if (lv.sectors[sec].ceil < lowest) lowest = lv.sectors[sec].ceil;
    }
    /* The door comes down to exactly the player's own height above the floor and then gives way,
     * because `P_ThingHeightClip` refuses the tic that would leave less. A number and not a
     * boolean: "it reopened" holds for a door that reopened 4 units down. */
    out.doorLowestGapOverAPlayer = lowest - lv.sectors[sec].floor;
    out.doorsReopenedOverAPlayer = w.stats.doorsReopened;
    out.playerSurvivedTheDoor = p.health === 100 ? 1 : 0;
  }

  /* ...and a `close` door does NOT give way. `T_VerticalDoor`'s crushed arm has `close` and
   * `blazeClose` fall through with the comment "DO NOT GO BACK UP!" (`p_doors.c:153-156`), so the
   * door stops on the reader and keeps trying for ever. Episode one has exactly one such line --
   * special 75 on E1M7 -- in a sector with no standable spot, so the row is exercised here by
   * retagging E1M1's manual door in the probe's own level, which is the only way to reach it. */
  {
    const lv = mod.readLevel(wad, "E1M1");
    const li = lv.lines.findIndex((L) => L.special === 1);
    const L = lv.lines[li];
    const sec = lv.sides[L.left].sector;
    const w = mod.makeWorld(lv);
    const p = mod.spawnPlayer(lv);
    w.player = p;
    w.mobjs.length = 0;
    mod.fireLine(w, li, TRIG.USE, p, 0);
    for (let i = 0; i < 70; i += 1) mod.runTic(w);
    w.thinkers.length = 0;
    w.active.clear();
    doorwayOf(lv, w, p, L);
    lv.sectors[sec].tag = 30001;
    L.tag = 30001;
    L.special = 75;
    out.closeDoorFired = mod.fireLine(w, li, TRIG.WALK, p, 0).fired ? 1 : 0;
    for (let i = 0; i < 300; i += 1) mod.runTic(w);
    out.closeDoorGapOverAPlayer = lv.sectors[sec].ceil - lv.sectors[sec].floor;
    out.closeDoorReopened = w.stats.doorsReopened;
    out.closeDoorStillTrying = w.thinkers.length;
    out.playerSurvivedTheCloseDoor = p.health === 100 ? 1 : 0;
  }

  /**
   * `T_PlatRaise`'s own half: a lift rising into something RETREATS -- it waits and goes back down
   * (`p_plats.c:73-79`). Two thinkers, two behaviours, and a door's reopen holds over a lift that
   * does not.
   *
   * A `downWaitUpStay` lift returns to its OWN floor, so a reader riding it up always fits and the
   * retreat is unreachable on an unmodified map. The probe lowers the shaft's ceiling to 32 above
   * the raised floor, which leaves the player fitting at the bottom and not at the top -- the
   * geometry Doom's crushing lifts have, made out of a real E1M1 lift rather than invented.
   */
  {
    const lv = mod.readLevel(wad, "E1M1");
    const li = lv.lines.findIndex((L) => L.special === 88);
    const L = lv.lines[li];
    let s0 = -1;
    for (let s = 0; s < lv.sectors.length && s0 < 0; s += 1) {
      if (lv.sectors[s].tag === L.tag) s0 = s;
    }
    const sec = lv.sectors[s0];
    const high = sec.floor;
    sec.ceil = high + 32;
    const w = mod.makeWorld(lv);
    const p = mod.spawnPlayer(lv);
    w.player = p;
    w.mobjs.length = 0;
    mod.fireLine(w, li, TRIG.WALK, p, 0);
    for (let i = 0; i < 80; i += 1) mod.runTic(w);
    out.liftWaitingAtTheBottom = w.thinkers[0] && w.thinkers[0].state === "waiting" ? 1 : 0;
    let placed = null;
    for (const l2 of w.secLines.get(s0) || []) {
      const L2 = lv.lines[l2];
      const mx = (lv.vertX[L2.v1] + lv.vertX[L2.v2]) / 2;
      const my = (lv.vertY[L2.v1] + lv.vertY[L2.v2]) / 2;
      const nx = -(lv.vertY[L2.v2] - lv.vertY[L2.v1]);
      const ny = lv.vertX[L2.v2] - lv.vertX[L2.v1];
      const nl = Math.hypot(nx, ny) || 1;
      for (const d of [20, 28, 40, 56]) {
        for (const sg of [1, -1]) {
          const x = mx + (nx / nl) * d * sg, y = my + (ny / nl) * d * sg;
          const pos = mod.checkPosition(lv, p, x, y, w);
          if (!pos || pos.blockedBy >= 0 || pos.sector !== s0) continue;
          if (pos.ceilZ - pos.floorZ < p.height) continue;
          placed = { x, y, pos };
          break;
        }
        if (placed) break;
      }
      if (placed) break;
    }
    if (placed) {
      p.x = placed.x; p.y = placed.y; p.sector = s0;
      p.floorZ = placed.pos.floorZ; p.ceilZ = placed.pos.ceilZ; p.z = placed.pos.floorZ;
      let peak = sec.floor;
      for (let i = 0; i < 400 && w.stats.liftsRetreated < 2; i += 1) {
        mod.runTic(w);
        if (sec.floor > peak) peak = sec.floor;
      }
      out.liftPeakGapUnderTheCeiling = sec.ceil - peak;
      out.liftsRetreated = w.stats.liftsRetreated;
      out.playerSurvivedTheLift = p.health === 100 ? 1 : 0;
    } else {
      out.liftPeakGapUnderTheCeiling = -1;
      out.liftsRetreated = -1;
      out.playerSurvivedTheLift = -1;
    }
  }

  /* "crunch bodies to giblets": a corpse under a door is FLATTENED and stops being an obstruction
   * (`p_map.c:1268-1277`). Without it a dead monster in a doorway holds the door open for ever,
   * which is a level that cannot be closed behind the reader -- and it is the same `nofit` that
   * saves a live one, so the two cannot be checked by one clause. */
  {
    const lv = mod.readLevel(wad, "E1M1");
    const li = lv.lines.findIndex((L) => L.special === 1);
    const L = lv.lines[li];
    const sec = lv.sides[L.left].sector;
    const w = mod.makeWorld(lv);
    const p = mod.spawnPlayer(lv);
    w.player = p;
    const victim = w.mobjs.find((x) => x.monster && x.health > 0);
    mod.fireLine(w, li, TRIG.USE, p, 0);
    for (let i = 0; i < 70; i += 1) mod.runTic(w);
    const mx = (lv.vertX[L.v1] + lv.vertX[L.v2]) / 2;
    const my = (lv.vertY[L.v1] + lv.vertY[L.v2]) / 2;
    const pos = mod.checkPosition(lv, victim, mx, my, w);
    victim.x = mx; victim.y = my; victim.sector = pos.sector;
    victim.floorZ = pos.floorZ; victim.ceilZ = pos.ceilZ; victim.z = pos.floorZ;
    // The player stands clear, so the only thing in the doorway is the body.
    mod.damageMobj(w, victim, 10000);
    out.corpseInTheDoorway = victim.health <= 0 ? 1 : 0;
    for (let i = 0; i < 400; i += 1) mod.runTic(w);
    out.corpseFlattened = victim.height === 0 && victim.radius === 0 ? 1 : 0;
    out.doorShutOverACorpse = lv.sectors[sec].ceil === lv.sectors[sec].floor ? 1 : 0;
    out.doorsReopenedOverACorpse = w.stats.doorsReopened;
  }

  /* The staircase, on the one map in episode one that has one: E1M3, special 7, once.
   *
   * The readings are the TARGETS as a string and the risers as a string, not a count: a count of
   * steps is satisfied by five sectors all rising to the same height, which is one of the four
   * worlds below. */
  {
    const lv = mod.readLevel(wad, "E1M3");
    const w = mod.makeWorld(lv);
    w.player = mod.spawnPlayer(lv);
    const li = lv.lines.findIndex((L) => L.special === 7);
    out.stairLineFound = li >= 0 ? 1 : 0;
    if (li >= 0) {
      const before = lv.sectors.map((x) => x.floor);
      const r = mod.fireLine(w, li, TRIG.USE, w.player, 0);
      out.stairFired = r.fired ? 1 : 0;
      const steps = w.thinkers.filter((t) => t.verb === "floor");
      out.stairStepsBuilt = steps.length;
      out.stairTargets = steps.map((t) => t.target).join(",");
      out.stairRisers = steps.map((t) => t.target - before[t.sector]).join(",");
      /* Every step shares the FIRST step's floor texture, which is what the chain is linked by.
       * Read as a distinct-count so a chain that wandered onto a second texture says so. */
      out.stairFloorPics = [...new Set(steps.map((t) => lv.sectors[t.sector].floorPic))].length;
      let t = 0;
      while (w.thinkers.length && t < 3000) { mod.runTic(w); t += 1; }
      out.stairTics = t;
      out.stairFinalFloors = steps
        .map((x) => lv.sectors[x.sector].floor).sort((p1, p2) => p1 - p2).join(",");
    } else {
      out.stairFired = -1; out.stairStepsBuilt = -1; out.stairTargets = "none";
      out.stairRisers = "none"; out.stairFloorPics = -1; out.stairTics = -1;
      out.stairFinalFloors = "none";
    }
  }

  /* Every switch in episode one, pressed, and what its own front side then shows.
   *
   * The split matters: 100 of the 149 USE specials in the episode sit on a wall with no switch art
   * at all -- a door face carrying an SR Open Door, say -- and `P_ChangeSwitchTexture` correctly
   * matches nothing there and returns. So "changed" cannot be scored against "pressed", and the
   * reading that means anything is changed against the ones that CARRY a switch texture. */
  {
    let carrying = 0, changed = 0, pairedBack = 0, repeatCarrying = 0, resetAfterTime = 0;
    let earlyReset = 0;
    let exitArt = 0, exitChanged = 0;
    for (let m = 1; m <= 9; m += 1) {
      const lv = mod.readLevel(wad, `E1M${m}`);
      for (let li = 0; li < lv.lines.length; li += 1) {
        const L = lv.lines[li];
        const row = mod.LINE_SPECIALS[L.special];
        if (!row || row.trig !== TRIG.USE || row.target === "self" || L.right < 0) continue;
        const side = lv.sides[L.right];
        const slots = [side.upper, side.middle, side.lower];
        if (!slots.some((t) => mod.SWITCH_OF.has(t))) continue;
        carrying += 1;
        // The exit's own subset, counted apart so the census cannot pass on other switches (473).
        const isExit = row.verb === "exit";
        if (isExit) exitArt += 1;
        const w = mod.makeWorld(lv);
        w.player = mod.spawnPlayer(lv);
        const was = slots.join("|");
        if (!mod.fireLine(w, li, TRIG.USE, w.player, 0).fired) continue;
        const now = [side.upper, side.middle, side.lower].join("|");
        if (now === was) continue;
        changed += 1;
        if (isExit) exitChanged += 1;
        /* The new texture must be the PARTNER and not merely different: a swap that wrote any
         * other name would still move a "changed" count. */
        const i = slots.findIndex((t) => mod.SWITCH_OF.has(t));
        if ([side.upper, side.middle, side.lower][i] === mod.SWITCH_OF.get(slots[i])) {
          pairedBack += 1;
        }
        if (row.once) continue;
        repeatCarrying += 1;
        // One tic short of BUTTONTIME it is still pressed; one tic past it, it is not.
        for (let t = 0; t < mod.BUTTONTIME - 1; t += 1) mod.runTic(w);
        if ([side.upper, side.middle, side.lower].join("|") === was) earlyReset += 1;
        mod.runTic(w);
        if ([side.upper, side.middle, side.lower].join("|") === was) resetAfterTime += 1;
      }
    }
    out.switchesCarryingArt = carrying;
    out.switchesChanged = changed;
    out.switchesChangedToTheirPartner = pairedBack;
    out.exitSwitchesArt = exitArt;
    out.exitSwitchesChanged = exitChanged;
    out.repeatableSwitchesCarryingArt = repeatCarrying;
    out.repeatableSwitchesReset = resetAfterTime;
    out.repeatableSwitchesResetEarly = earlyReset;
  }

  /* A ONE-SHOT switch stays pressed: `P_ChangeSwitchTexture(line, 0)` adds no button. */
  {
    const lv = mod.readLevel(wad, "E1M3");
    const w = mod.makeWorld(lv);
    w.player = mod.spawnPlayer(lv);
    const li = lv.lines.findIndex((L) => {
      const row = mod.LINE_SPECIALS[L.special];
      return row && row.trig === TRIG.USE && row.once && row.target !== "self" && L.right >= 0
        && [lv.sides[L.right].upper, lv.sides[L.right].middle, lv.sides[L.right].lower]
          .some((t) => mod.SWITCH_OF.has(t));
    });
    out.oneShotSwitchFound = li >= 0 ? 1 : 0;
    if (li >= 0) {
      const side = lv.sides[lv.lines[li].right];
      const was = [side.upper, side.middle, side.lower].join("|");
      mod.fireLine(w, li, TRIG.USE, w.player, 0);
      const pressed = [side.upper, side.middle, side.lower].join("|");
      for (let t = 0; t < mod.BUTTONTIME * 4; t += 1) mod.runTic(w);
      out.oneShotSwitchPressed = pressed === was ? 0 : 1;
      out.oneShotSwitchStayedPressed
        = [side.upper, side.middle, side.lower].join("|") === pressed ? 1 : 0;
    } else {
      out.oneShotSwitchPressed = -1; out.oneShotSwitchStayedPressed = -1;
    }
  }

  /* The shootable switches, on the one map in episode one that has any: E1M9, special 46, four
   * times. For a milestone none of the four could be thrown by any means and the map could not be
   * finished.
   *
   * The standoff is SEARCHED and the search's success is a reading of its own: a guessed 48 units
   * put the player behind a wall for three of the four, which reads as a dead engine. A spot is
   * accepted when the trace demonstrably reaches the line -- `wall === li` -- or the special fired,
   * never because the arithmetic says the player ought to be able to see it. */
  {
    const lv = mod.readLevel(wad, "E1M9");
    const lines = [];
    for (let i = 0; i < lv.lines.length; i += 1) if (lv.lines[i].special === 46) lines.push(i);
    let reached = 0, fired = 0, frontChanged = 0, passedThrough = 0, carryingArt = 0;
    for (const li of lines) {
      const L = lv.lines[li];
      const mx = (lv.vertX[L.v1] + lv.vertX[L.v2]) / 2;
      const my = (lv.vertY[L.v1] + lv.vertY[L.v2]) / 2;
      const dx = lv.vertX[L.v2] - lv.vertX[L.v1], dy = lv.vertY[L.v2] - lv.vertY[L.v1];
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len, ny = dx / len;
      if (L.right >= 0) {
        const f = lv.sides[L.right];
        if ([f.upper, f.middle, f.lower].some((t) => mod.SWITCH_OF.has(t))) carryingArt += 1;
      }
      let done = false;
      for (const sgn of [1, -1]) {
        for (const away of [16, 24, 32, 48, 64, 96]) {
          if (done) break;
          const w = mod.makeWorld(lv);
          w.player = mod.spawnPlayer(lv);
          const p = w.player;
          p.x = mx + nx * sgn * away; p.y = my + ny * sgn * away;
          p.sector = mod.sectorAt(lv, p.x, p.y);
          if (p.sector < 0) continue;
          p.z = lv.sectors[p.sector].floor; p.floorZ = p.z;
          p.angle = Math.atan2(my - p.y, mx - p.x);
          const side = L.right >= 0 ? lv.sides[L.right] : null;
          const was = side ? [side.upper, side.middle, side.lower].join("|") : "";
          const r = mod.lineAttack(w, p, p.angle, 2048, 0, 10);
          if (r.wall !== li && w.stats.shootLinesFired === 0) continue;
          done = true;
          reached += 1;
          if (w.stats.shootLinesFired > 0) fired += 1;
          /* The shot CONTINUING past a line it fired is `P_ShootSpecialLine`'s placement: it runs
           * before the two-sided and opening tests, so a switch on a window frame works. */
          if (w.stats.shootLinesFired > 0 && r.wall !== li) passedThrough += 1;
          if (side && [side.upper, side.middle, side.lower].join("|") !== was) frontChanged += 1;
        }
      }
    }
    out.shootLinesInTheEpisode = lines.length;
    out.shootLinesReached = reached;
    out.shootLinesFired = fired;
    out.shootLinesCarryingArt = carryingArt;
    out.shootLinesFrontTexChanged = frontChanged;
    out.shootLinesFiredPassingThrough = passedThrough;

    /* A monster's bullet may fire 46 and no other shoot special. 24 does not occur in episode one,
     * so it is PLANTED on a copy of a line: the question is about the allowlist and not about this
     * WAD, and leaving it unasked would make `MONSTER_SHOOTABLE` an assertion over a constant. */
    {
      /* A FRESH world per shot. The first version reused one, so the monster's shot on line 167
       * opened tag 19 and the player's shot at the planted 24 -- also tag 19 -- was then refused
       * `already-moving`, which read as the player being unable to fire a shoot special at all. */
      const monsterOn = (li) => {
        const w = mod.makeWorld(lv);
        w.player = mod.spawnPlayer(lv);
        const r = mod.shootSpecialLine(w, li, w.mobjs.find((x) => x.monster));
        return { fired: r && r.fired ? 1 : 0, refused: w.stats.shootLinesRefusedToMonsters };
      };
      out.monsterFired46 = monsterOn(lines[0]).fired;
      const planted = lv.lines.findIndex((L) => L.special === 0 && L.right >= 0);
      if (planted >= 0) {
        const keptTag = lv.lines[planted].tag;
        lv.lines[planted].special = 24;
        lv.lines[planted].tag = 19;
        const m24 = monsterOn(planted);
        out.monsterFired24 = m24.fired;
        out.monsterRefusedAtTheAllowlist = m24.refused;
        const w2 = mod.makeWorld(lv);
        w2.player = mod.spawnPlayer(lv);
        const rp = mod.shootSpecialLine(w2, planted, w2.player);
        out.playerFired24 = rp && rp.fired ? 1 : 0;
        lv.lines[planted].special = 0;
        lv.lines[planted].tag = keptTag;
      } else {
        out.monsterFired24 = -1; out.monsterRefusedAtTheAllowlist = -1; out.playerFired24 = -1;
      }
    }
  }

  /* `raiseFloor`'s clamp to the sector's own ceiling, over the whole episode.
   *
   * The reading is the TARGET a floor thinker computes and not whether a special fired: an
   * unclamped raiseFloor fires perfectly well and then raises the floor through the ceiling, so
   * every "it worked" reading is green in both worlds. 592 of the episode's 2,868 sectors have a
   * lowest surrounding ceiling above their own -- by up to 1,176 units -- so the clamp is not a
   * theoretical guard. */
  {
    let candidates = 0, overshooting = 0;
    for (let m = 1; m <= 9; m += 1) {
      const lv = mod.readLevel(wad, `E1M${m}`);
      const w = mod.makeWorld(lv);
      for (let i = 0; i < lv.sectors.length; i += 1) {
        const lc = mod.lowestCeilingSurrounding(lv, w.secLines, i);
        if (!Number.isFinite(lc) || lc <= lv.sectors[i].ceil) continue;
        candidates += 1;
        /* Driven through `fireLine` on a PLANTED special rather than by calling the thinker
         * builder, which is not exported -- the target is read off the thinker the engine made. */
        const li = lv.lines.findIndex((L) => L.special === 0 && L.right >= 0);
        if (li < 0) continue;
        const keptTag = lv.lines[li].tag;
        const keptSecTag = lv.sectors[i].tag;
        lv.lines[li].special = 24;
        lv.lines[li].tag = 31337;
        lv.sectors[i].tag = 31337;
        const w2 = mod.makeWorld(lv);
        w2.player = mod.spawnPlayer(lv);
        mod.fireLine(w2, li, TRIG.SHOOT, w2.player, 0);
        const th = w2.thinkers.find((t) => t.verb === "floor" && t.sector === i);
        if (th && th.target > lv.sectors[i].ceil) overshooting += 1;
        lv.lines[li].special = 0;
        lv.lines[li].tag = keptTag;
        lv.sectors[i].tag = keptSecTag;
      }
    }
    out.raiseFloorCandidates = candidates;
    out.raiseFloorTargetsOverTheirCeiling = overshooting;
  }

  /* `raiseToNearestAndChange`, over every use in the episode: 20 on E1M3, 20 and 22 on E1M6.
   *
   * Two of the three turn a DAMAGING nukage pit into a safe floor -- that is what
   * `NO MORE DAMAGE, IF APPLICABLE` means and it is the reason the special exists. The port had 22
   * as a plain floor raise, so a player raised the pit and went on being damaged standing on it.
   *
   * The readings are strings of the outcome per line, in map order, because the three differ: one
   * of them is already at its destination with the right texture and does nothing but fire. */
  {
    const fired = [], pics = [], specials = [], tics = [], raised = [];
    let retex = 0, disarm = 0, count = 0;
    for (let m = 1; m <= 9; m += 1) {
      const lv = mod.readLevel(wad, `E1M${m}`);
      for (let li = 0; li < lv.lines.length; li += 1) {
        const L = lv.lines[li];
        const row = mod.LINE_SPECIALS[L.special];
        if (!row || row.kind !== "raiseToNearestAndChange") continue;
        count += 1;
        const w = mod.makeWorld(lv);
        w.player = mod.spawnPlayer(lv);
        const secs = [];
        for (let i = 0; i < lv.sectors.length; i += 1) {
          if (lv.sectors[i].tag === L.tag) secs.push(i);
        }
        const was = secs.map((i) => lv.sectors[i].floor);
        const r = mod.fireLine(w, li, row.trig, w.player, 0);
        fired.push(r.fired ? 1 : 0);
        let t = 0;
        while (w.thinkers.length && t < 3000) { mod.runTic(w); t += 1; }
        tics.push(t);
        raised.push(secs.filter((i, k) => lv.sectors[i].floor !== was[k]).length);
        pics.push(secs.map((i) => lv.sectors[i].floorPic).join("+"));
        specials.push(secs.map((i) => lv.sectors[i].special).join("+"));
        retex += w.stats.floorsRetextured;
        disarm += w.stats.floorsDisarmed;
      }
    }
    out.rtncLines = count;
    out.rtncFired = fired.join(",");
    out.rtncSectorsRaised = raised.join(",");
    out.rtncFinalPics = pics.join(",");
    out.rtncFinalSpecials = specials.join(",");
    out.rtncTics = tics.join(",");
    out.rtncRetextured = retex;
    out.rtncDisarmed = disarm;
  }

  /* The animated lights, over the whole episode (426).
   *
   * A light is the one thing in this file with no height to assert, so every reading here is a
   * PERIOD or a CENSUS: how many tics a strobe holds each half, how many sectors got a thinker,
   * and what the light values visited were. A picture cannot settle any of it -- a static sector
   * and a flicker sampled on a bright tic are the same frame. */
  {
    const kinds = new Map();
    let thinkers = 0;
    for (const name of EPISODE) {
      const lv = mod.readLevel(wad, name);
      const w = mod.makeWorld(lv);
      thinkers += w.lights.length;
      for (const sec of lv.sectors) {
        if (sec.lightKind === undefined) continue;
        kinds.set(sec.lightKind, (kinds.get(sec.lightKind) || 0) + 1);
      }
    }
    out.lightThinkers = thinkers;
    out.lightKindCensus = [...kinds.keys()].sort((x, y) => x - y)
      .map((k) => `${k}x${kinds.get(k)}`).join(" ");

    /* Which specials are still on a sector once the spawn has run. The light kinds MUST all be
     * gone: `P_PlayerInSpecialSector`'s `default: I_Error` is unreachable in the original only
     * because the light spawners consumed them (413). */
    const left = new Map();
    for (const name of EPISODE) {
      const lv = mod.readLevel(wad, name);
      mod.makeWorld(lv);
      for (const sec of lv.sectors) {
        if (sec.special) left.set(sec.special, (left.get(sec.special) || 0) + 1);
      }
    }
    out.specialsLeftAfterSpawn = [...left.keys()].sort((x, y) => x - y).join("+");

    /* One sector of each kind, run long enough to see its whole period. `runsOf` collapses a
     * series into [value, length] pairs, which is what makes a strobe's two halves readable as
     * two numbers instead of a string of 120 lights. */
    const runsOf = (series) => {
      const runs = [];
      let cur = series[0];
      let n = 0;
      for (const v of series) {
        if (v === cur) { n += 1; } else { runs.push([cur, n]); cur = v; n = 1; }
      }
      runs.push([cur, n]);
      return runs;
    };
    const seriesFor = (name, kind, tics, pick = () => true) => {
      const lv = mod.readLevel(wad, name);
      const w = mod.makeWorld(lv);
      const th = w.lights.find((t) => lv.sectors[t.sector].lightKind === kind && pick(t));
      if (!th) return null;
      const series = [];
      for (let t = 0; t < tics; t += 1) { mod.runTic(w); series.push(lv.sectors[th.sector].light); }
      return { th, series, lv, w };
    };

    // A slow strobe (special 12) and a fast one (2). The two differ ONLY in the dark half.
    const slow = seriesFor("E1M1", 12, 120);
    const fast = seriesFor("E1M2", 2, 120);
    // The first run is the one the random start count truncates, so the period is read off the
    // SECOND and third -- a clause on `runs[0]` would be asserting `P_Random`.
    const period = (r) => (r ? runsOf(r.series).slice(1, 3).map(([, n]) => n).join("/") : "none");
    out.slowStrobePeriod = period(slow);
    out.fastStrobePeriod = period(fast);
    out.slowStrobeSwing = slow ? `${slow.th.minlight}..${slow.th.maxlight}` : "none";

    /* Do the in-sync strobes change together? Specials 12 and 13 start with `count = 1` and every
     * other light starts on a random count, so this is the one reading that would move if the
     * `inSync` argument were dropped -- and it is the whole visible difference between a corridor
     * of lamps pulsing as one and the same corridor scattering. */
    {
      const lv = mod.readLevel(wad, "E1M1");
      const w = mod.makeWorld(lv);
      const idx = w.lights.filter((t) => lv.sectors[t.sector].lightKind === 12)
        .map((t) => t.sector);
      const per = idx.map(() => []);
      for (let t = 0; t < 120; t += 1) {
        mod.runTic(w);
        idx.forEach((sec, j) => per[j].push(lv.sectors[sec].light));
      }
      const edges = per.map((ss) => {
        const o = [];
        for (let i = 1; i < ss.length; i += 1) if (ss[i] !== ss[i - 1]) o.push(i);
        return o.slice(0, 3).join(",");
      });
      out.inSyncStrobes = idx.length;
      out.inSyncEdgeSets = new Set(edges).size;
    }

    // A broken light (special 1). `maxtime` 64 and `mintime` 7 are MASKS, so the bright half is
    // 1 or 65 tics and never anything between, and the dark half is 1 to 8.
    {
      const flash = seriesFor("E1M1", 1, 400);
      const runs = flash ? runsOf(flash.series).slice(1, -1) : [];
      const lens = [...new Set(runs.map(([, n]) => n))].sort((x, y) => x - y);
      out.flashRunLengths = lens.join(",");
      out.flashLongestRun = lens.length ? lens[lens.length - 1] : 0;
      out.flashValues = flash ? new Set(flash.series).size : 0;
    }

    /* A glow (special 8). `T_Glow` REVERTS the step that crossed a bound before it turns, so the
     * sector never holds `minlight` or `maxlight` -- the visited range is inset by `GLOWSPEED` at
     * both ends, and a port that turned without reverting would hold them. */
    {
      const glow = seriesFor("E1M2", 8, 200, (t) => t.maxlight - t.minlight >= 48);
      out.glowSteps = glow
        ? [...new Set(glow.series.map((v, i) => (i ? v - glow.series[i - 1] : 0)))]
          .sort((x, y) => x - y).join(",") : "none";
      out.glowBounds = glow ? `${glow.th.minlight}..${glow.th.maxlight}` : "none";
      out.glowVisited = glow
        ? `${Math.min(...glow.series)}..${Math.max(...glow.series)}` : "none";
      /* A glow whose range is 16 or less is STATIC, in the original too: the step down crosses
       * the floor, is reverted, and the step up crosses the ceiling and is reverted. 18 of the
       * episode's 38 glows have no range at all and a 19th has exactly 16. */
      let flat = 0;
      let ranged = 0;
      for (const name of EPISODE) {
        const lv = mod.readLevel(wad, name);
        const w = mod.makeWorld(lv);
        for (const t of w.lights) {
          if (lv.sectors[t.sector].lightKind !== 8) continue;
          if (t.maxlight - t.minlight > 16) ranged += 1; else flat += 1;
        }
      }
      out.glowsWithARange = ranged;
      out.glowsThatCannotMove = flat;
    }

    /* Firelight (special 17). Its floor is the darkest neighbour PLUS 16, which for a sector that
     * is already the darkest is ABOVE its own light -- so the flicker brightens it rather than
     * dimming it. Transcribed rather than clamped, because `T_FireFlicker` tests the CURRENT
     * light against that floor and assigns off `maxlight`, and those are two different numbers. */
    {
      const fl = seriesFor("E1M2", 17, 200);
      out.flickerFloor = fl ? fl.th.minlight : -1;
      out.flickerCeiling = fl ? fl.th.maxlight : -1;
      out.flickerBelowItsFloor = fl ? fl.series.filter((v) => v < fl.th.minlight).length : -1;
      let inverted = 0;
      for (const name of EPISODE) {
        const lv = mod.readLevel(wad, name);
        const w = mod.makeWorld(lv);
        for (const t of w.lights) {
          if (lv.sectors[t.sector].lightKind !== 17) continue;
          if (t.minlight > t.maxlight) inverted += 1;
        }
      }
      out.flickersBrighterThanTheirRoom = inverted;
    }

    /* A second world off ONE level. The parsed level is shared with the renderer and mutated in
     * place, so the spawn cannot be recorded by clearing the special alone -- `lightKind` and
     * `baseLight` are what make a second world get the same lights at the same brightness. */
    {
      const lv = mod.readLevel(wad, "E1M1");
      const w1 = mod.makeWorld(lv);
      const watched = w1.lights.map((t) => t.sector);
      const base = watched.map((sec) => lv.sectors[sec].baseLight).join("+");
      /* ANY tic that differed, and not the state at tic 40: the lights happen to be back at base
       * on that tic, so a single late sample reports a world where nothing ever moved. */
      let differed = 0;
      let away = false;
      for (let t = 0; t < 120; t += 1) {
        mod.runTic(w1);
        away = watched.map((sec) => lv.sectors[sec].light).join("+") !== base;
        if (away) differed += 1;
      }
      /* The second world must be built from a state that is NOT already the base, or the restore
       * is unobservable -- 11 of the first 120 tics have every watched sector back at its own base
       * light, and tic 120 is one of them. */
      /* Bounded, and -1 where the bound is reached. A world whose lights never move has no
       * away-from-base tic at all, so an unbounded search there hangs the rig -- which is a worse
       * failure than any reading, because a hung control reports nothing in either world. */
      for (let t = 0; t < 400 && !away; t += 1) {
        mod.runTic(w1);
        away = watched.map((sec) => lv.sectors[sec].light).join("+") !== base;
        differed += away ? 1 : 0;
      }
      if (!away) differed = -1;
      const w2 = mod.makeWorld(lv);
      out.firstWorldLights = w1.lights.length;
      out.secondWorldLights = w2.lights.length;
      out.secondWorldStartedFromBase = watched
        .every((sec) => lv.sectors[sec].light === lv.sectors[sec].baseLight) ? 1 : 0;
      out.ticsAwayFromBase = differed;
    }

    // How much work the lights are, episode-wide: one figure a reader can price the tic loop by.
    {
      let changes = 0;
      for (const name of EPISODE) {
        const lv = mod.readLevel(wad, name);
        const w = mod.makeWorld(lv);
        for (let t = 0; t < 200; t += 1) mod.runTic(w);
        changes += w.stats.lightChanges;
      }
      out.lightChangesIn200Tics = changes;
    }
  }

  /* The light LINE specials (426). `p_lights.c` has three functions and the table has ten rows for
   * them; this WAD uses ONE of the ten, so nine are exercised by planting the special on a line
   * whose tag already names three sectors. Planting rather than skipping, because an unimplemented
   * special is silent and silence is what every clause in this file exists to refuse. */
  {
    const LIGHT_LINES = [12, 13, 17, 35, 79, 80, 81, 104, 138, 139];
    const used = [];
    for (const name of EPISODE) {
      const lv = mod.readLevel(wad, name);
      for (let i = 0; i < lv.lines.length; i += 1) {
        if (LIGHT_LINES.includes(lv.lines[i].special)) used.push(`${name}:${lv.lines[i].special}`);
      }
    }
    out.lightLinesInEpisode = used.join(",");

    // The one real use: E1M3's switch 138, which lights its tagged sector to full.
    {
      const lv = mod.readLevel(wad, "E1M3");
      const w = mod.makeWorld(lv);
      const at = lv.lines.findIndex((L) => L.special === 138);
      const tagged = lv.sectors.map((sec, k) => [k, sec])
        .filter(([, sec]) => sec.tag === lv.lines[at].tag).map(([k]) => k);
      const was = tagged.map((k) => lv.sectors[k].light).join("+");
      const r = mod.fireLine(w, at, mod.TRIG.USE, null);
      out.realLightLineFired = r.fired ? 1 : 0;
      out.realLightLineChange = `${was}->${tagged.map((k) => lv.sectors[k].light).join("+")}`;
      out.realLightLinesCounted = w.stats.lightLinesFired;
    }

    /* Every row, planted on E1M1's line 753 -- tag 3, which names sectors 76, 126 and 129 at
     * 192, 160 and 145 with brightest neighbours of 192, 160 and 160. That third sector is what
     * makes the tag worth planting on: `EV_LightTurnOn`'s `bright` is declared OUTSIDE its sector
     * loop, so all three come up to 192 and not to 192/160/160. */
    const plant = (special) => {
      const lv = mod.readLevel(wad, "E1M1");
      const w = mod.makeWorld(lv);
      lv.lines[753] = { ...lv.lines[753], special };
      const secs = [76, 126, 129];
      const r = mod.fireLine(w, 753, mod.LINE_SPECIALS[special].trig, null);
      return {
        fired: r.fired ? 1 : 0,
        after: secs.map((k) => lv.sectors[k].light).join("+"),
        strobes: w.lights.filter((t) => secs.includes(t.sector)).length,
      };
    };
    out.plantedLightBefore = "192+160+145";
    const planted = Object.fromEntries(LIGHT_LINES.map((sp) => [sp, plant(sp)]));
    out.plantedLightFired = LIGHT_LINES.map((sp) => planted[sp].fired).join("");
    out.plantedLightAfter = LIGHT_LINES.map((sp) => `${sp}:${planted[sp].after}`).join(" ");
    out.brightestNearShared = planted[12].after;
    out.strobeLineStarted = planted[17].strobes;

    /* `EV_TurnTagLightsOff` starts its search at the SECTOR'S OWN light, so a sector every
     * neighbour is brighter than is left alone. E1M3 tag 20 is that case: sectors 160 and 163 sit
     * at 112 with no darker neighbour between them. A search from 255 raises both, which is the
     * asymmetry with `EV_LightTurnOn` read backwards. */
    {
      const lv = mod.readLevel(wad, "E1M3");
      const w = mod.makeWorld(lv);
      lv.lines[1352] = { ...lv.lines[1352], special: 104 };
      mod.fireLine(w, 1352, mod.TRIG.WALK, null);
      out.darkestSectorsLeftAlone = [160, 163].map((k) => lv.sectors[k].light).join("+");
    }

    /* A tag of 0. The original's three light functions compare `sector->tag == line->tag` with no
     * guard, and `P_FindSectorFromLineTag` has none either -- so a light line with no tag acts on
     * every UNTAGGED sector, which is most of the map. That is why the light branch runs before
     * `targetsOf`: `targetsOf` answers an empty list for a tagless line, which is right for a
     * thinker and wrong for a light. */
    {
      const lv = mod.readLevel(wad, "E1M1");
      const w = mod.makeWorld(lv);
      const at = lv.lines.findIndex((L) => !L.tag && !L.special);
      lv.lines[at] = { ...lv.lines[at], special: 13 };
      const r = mod.fireLine(w, at, mod.TRIG.WALK, null);
      out.taglessLightFired = r.fired ? 1 : 0;
      out.taglessLightSectors = r.sectors;
      out.untaggedSectorsOnE1M1 = lv.sectors.filter((sec) => !sec.tag).length;
    }

    /* `EV_StartLightStrobing` skips a sector with `specialdata`, which is `world.active` here. The
     * line still fires and the other two sectors still get their strobe. */
    {
      const lv = mod.readLevel(wad, "E1M1");
      const w = mod.makeWorld(lv);
      lv.lines[753] = { ...lv.lines[753], special: 17 };
      w.active.set(76, { verb: "door", sector: 76 });
      const r = mod.fireLine(w, 753, mod.TRIG.WALK, null);
      out.strobeLineSkippedAnActiveSector = r.fired && r.sectors === 2 ? 1 : 0;
    }
  }

  /* The scrolling walls (428). Special 48 is not a thinker and not triggerable: `P_UpdateSpecials`
   * walks a list built once at load and adds `FRACUNIT` to the FRONT side's `textureoffset` every
   * tic. Eleven lines in episode one, all `COMPBLUE` and all one-sided. */
  {
    let total = 0;
    const maps = [];
    for (const name of EPISODE) {
      const lv = mod.readLevel(wad, name);
      const w = mod.makeWorld(lv);
      if (!w.scrollers.length) continue;
      total += w.scrollers.length;
      maps.push(`${name}x${w.scrollers.length}`);
    }
    out.scrollersInEpisode = total;
    out.scrollerMaps = maps.join(" ");

    // One unit a tic, and a second world off the same level back at the WAD's own offset.
    {
      const lv = mod.readLevel(wad, "E1M2");
      const w = mod.makeWorld(lv);
      // -1 where there is no scroller at all, which a control can produce: reading `[0].side` off
      // an empty list throws, and a control that throws prints neither PASS nor FAIL.
      const sc = w.scrollers[0] || null;
      const base = sc ? lv.sides[sc.side].xOff : -1;
      for (let t = 0; t < 35; t += 1) mod.runTic(w);
      out.scrollAfter35Tics = sc ? lv.sides[sc.side].xOff - base : -1;
      out.scrollStepsCounted = w.stats.scrollSteps;
      out.scrollIsNotATrigger = mod.LINE_SPECIALS[48] === undefined ? 1 : 0;
      mod.makeWorld(lv);
      out.secondWorldScrollReset = sc && lv.sides[sc.side].xOff === base ? 1 : 0;
    }

    /* **Does the offset reach the picture?** Every other reading here is arithmetic on a field, and
     * a field the renderer ignores would satisfy all of them. So each scroller is looked at from
     * six viewpoints -- three distances either side of its own midpoint, aimed at it -- and the
     * frame is hashed with the side at its base offset and again 64 units along. The lights are
     * emptied first, because a flicker moves the frame too. 5 of 66 viewpoints see a difference;
     * the rest are inside a wall, facing away, or too far for a 64-unit shift to land on a
     * different texel. */
    {
      const hashOf = (f) => {
        let h = 0;
        for (const b2 of f) h = ((h * 31) + b2) >>> 0;
        return h;
      };
      let tried = 0;
      let moved = 0;
      for (const name of ["E1M2", "E1M6"]) {
        const lv = mod.readLevel(wad, name);
        const w = mod.makeWorld(lv);
        w.lights.length = 0;
        const rr = mod.makeRenderer(wad, lv);
        for (const sc of w.scrollers) {
          const L = lv.lines[sc.line];
          const ax = lv.vertX[L.v1];
          const ay = lv.vertY[L.v1];
          const bx = lv.vertX[L.v2];
          const by = lv.vertY[L.v2];
          const mx = (ax + bx) / 2;
          const my = (ay + by) / 2;
          const dx = bx - ax;
          const dy = by - ay;
          const len = Math.hypot(dx, dy) || 1;
          for (const sgn of [1, -1]) {
            for (const back of [64, 128, 256]) {
              const vx = mx + (sgn * (dy / len) * back);
              const vy = my - (sgn * (dx / len) * back);
              const sec = mod.sectorAt(lv, vx, vy);
              if (sec < 0) continue;
              const view = { x: vx, y: vy, z: lv.sectors[sec].floor + 41,
                angle: Math.atan2(my - vy, mx - vx) };
              tried += 1;
              mod.renderFrame(rr, view);
              const h0 = hashOf(rr.frame);
              lv.sides[sc.side].xOff += 64;
              mod.renderFrame(rr, view);
              const h1 = hashOf(rr.frame);
              lv.sides[sc.side].xOff -= 64;
              if (h0 !== h1) moved += 1;
            }
          }
        }
      }
      out.scrollViewpoints = tried;
      out.scrollViewpointsThatMoved = moved;
    }
  }

  /* The perpetual lift, its stop, and the blazing doors (429). */
  {
    // E1M7 line 1225, tag 42: the episode's one special 53.
    const lv = mod.readLevel(wad, "E1M7");
    const at = lv.lines.findIndex((L) => L.special === 53);
    const tag = lv.lines[at].tag;
    out.perpetualLines = lv.lines.filter((L) => L.special === 53).length;
    {
      const w = mod.makeWorld(lv);
      const r = mod.fireLine(w, at, mod.TRIG.WALK, null);
      const th = w.thinkers.find((t) => t.verb === "plat");
      out.perpetualFired = r.fired ? 1 : 0;
      out.perpetualRange = `${th.low}..${th.high}`;
      out.perpetualStartFloor = lv.sectors[th.sector].floor;
      const seen = new Set();
      let tops = 0;
      let bottoms = 0;
      for (let t = 0; t < 900; t += 1) {
        mod.runTic(w);
        const f = lv.sectors[th.sector].floor;
        seen.add(f);
        if (f === th.high) tops += 1;
        if (f === th.low) bottoms += 1;
      }
      /* **Both ends visited, in 900 tics.** A lift that was removed at the top would report tics at
       * the top and none at the bottom after its first descent, and a lift that always resumed
       * upward would report the same -- so the pair is the clause and neither half is. */
      out.perpetualFloorsVisited = seen.size;
      out.perpetualTicsAtTop = tops;
      out.perpetualTicsAtBottom = bottoms;
      out.perpetualStillRunning = w.thinkers.length;
    }

    /* Which way each lift starts. E1M7's own 53 happens to start upward, so a port that dropped
     * `P_Random() & 1` is invisible from it -- the direction is read instead off a 53 planted on
     * one tagged line of every map that has a clean one, which is three of the nine. A dash is a
     * map with no line to plant on. */
    {
      const starts = [];
      for (const name of EPISODE) {
        const lvp = mod.readLevel(wad, name);
        const w = mod.makeWorld(lvp);
        const plantAt = lvp.lines.findIndex((L) => !L.special && L.tag);
        if (plantAt < 0) { starts.push("-"); continue; }
        lvp.lines[plantAt] = { ...lvp.lines[plantAt], special: 53 };
        mod.fireLine(w, plantAt, mod.TRIG.WALK, null);
        const th = w.thinkers.find((t) => t.verb === "plat");
        starts.push(th ? th.state[0] : "x");
      }
      out.perpetualStartStates = starts.join("");
    }

    /* `EV_StopPlat` and `P_ActivateInStasis`, both planted: E1M7 has the 53 and no stop, so the
     * other half of the pair has no line in the episode at all. */
    {
      const lv2 = mod.readLevel(wad, "E1M7");
      const w = mod.makeWorld(lv2);
      mod.fireLine(w, at, mod.TRIG.WALK, null);
      for (let t = 0; t < 40; t += 1) mod.runTic(w);
      const stopAt = lv2.lines.findIndex((L, i) => i !== at && !L.special);
      lv2.lines[stopAt] = { ...lv2.lines[stopAt], special: 54, tag };
      const rs = mod.fireLine(w, stopAt, mod.TRIG.WALK, null);
      /* -1 everywhere there is no plat left to stop, which a control can produce: a perpetual lift
       * removed at the top is gone by tic 40, and reading `.sector` off `undefined` throws. A
       * control that throws prints neither PASS nor FAIL. */
      const th = w.thinkers.find((t) => t.verb === "plat") || null;
      const frozenAt = th ? lv2.sectors[th.sector].floor : -1;
      let movedWhileStopped = th ? 0 : -1;
      for (let t = 0; t < 200; t += 1) {
        mod.runTic(w);
        if (th && lv2.sectors[th.sector].floor !== frozenAt) movedWhileStopped += 1;
      }
      out.stopFired = rs.fired ? 1 : 0;
      out.platsStopped = w.stats.platsStopped;
      out.ticsMovedWhileStopped = movedWhileStopped;
      out.stoppedKeepsItsSlot = th && w.active.has(th.sector) ? 1 : 0;

      // ...and a later `perpetualRaise` on the tag takes it out of stasis.
      const wakeAt = lv2.lines.findIndex((L, i) => i !== at && i !== stopAt && !L.special);
      lv2.lines[wakeAt] = { ...lv2.lines[wakeAt], special: 87, tag };
      const rw = mod.fireLine(w, wakeAt, mod.TRIG.WALK, null);
      const after = new Set();
      for (let t = 0; t < 300; t += 1) {
        mod.runTic(w);
        if (th) after.add(lv2.sectors[th.sector].floor);
      }
      out.platsRestarted = w.stats.platsRestarted;
      out.floorsVisitedAfterRestart = after.size;
      /* **The restart reports `fired: false`, and that is the original's answer.** `EV_DoPlat`'s
       * sector loop skips a sector with `specialdata` -- which a stopped plat still has -- so it
       * returns 0 having restarted the plat in the statement before the loop. A clause reading
       * `fired` here would be reading the wrong field. */
      out.restartReportedFired = rw.fired ? 1 : 0;
      out.restartWhy = rw.why || "";
    }

    /* 107, blazing close, on E1M6 line 2780. Its door is SHUT where the level starts, so it is
     * opened first by a planted 109 -- a close over a closed door moves nothing and would score a
     * removed implementation as correct. */
    {
      const lv3 = mod.readLevel(wad, "E1M6");
      const w = mod.makeWorld(lv3);
      const closeAt = lv3.lines.findIndex((L) => L.special === 107);
      const sec = lv3.sectors.findIndex((x) => x.tag === lv3.lines[closeAt].tag);
      const shut = lv3.sectors[sec].ceil;
      const openAt = lv3.lines.findIndex((L, i) => i !== closeAt && !L.special);
      lv3.lines[openAt] = { ...lv3.lines[openAt], special: 109, tag: lv3.lines[closeAt].tag };
      mod.fireLine(w, openAt, mod.TRIG.WALK, null);
      let t1 = 0;
      while (w.thinkers.length && t1 < 600) { mod.runTic(w); t1 += 1; }
      const open = lv3.sectors[sec].ceil;
      const r = mod.fireLine(w, closeAt, mod.TRIG.WALK, null);
      let t2 = 0;
      while (w.thinkers.length && t2 < 600) { mod.runTic(w); t2 += 1; }
      out.blazeCloseFired = r.fired ? 1 : 0;
      out.blazeCloseCycle = `${shut}->${open}->${lv3.sectors[sec].ceil}`;
      out.blazeOpenTics = t1;
      out.blazeCloseTics = t2;
    }

    // 114, blazing RAISE, on E1M6 line 2551: it opens and comes BACK. It was an `open`.
    {
      const lv4 = mod.readLevel(wad, "E1M6");
      const w = mod.makeWorld(lv4);
      const raiseAt = lv4.lines.findIndex((L) => L.special === 114);
      const sec = lv4.sectors.findIndex((x) => x.tag === lv4.lines[raiseAt].tag);
      const shut = lv4.sectors[sec].ceil;
      mod.fireLine(w, raiseAt, mod.TRIG.USE, null);
      let peak = shut;
      let tics = 0;
      while (w.thinkers.length && tics < 3000) {
        mod.runTic(w);
        tics += 1;
        if (lv4.sectors[sec].ceil > peak) peak = lv4.sectors[sec].ceil;
      }
      out.blazeRaiseTics = tics;
      out.blazeRaiseReturned = lv4.sectors[sec].ceil === shut ? 1 : 0;
      out.blazeRaisePeakedAbove = peak > shut ? 1 : 0;
    }

    // 133, the blue blazing switch door, on E1M7 line 3150. Refused without the card.
    {
      const lv5 = mod.readLevel(wad, "E1M7");
      const lockAt = lv5.lines.findIndex((L) => L.special === 133);
      const sec = lv5.sectors.findIndex((x) => x.tag === lv5.lines[lockAt].tag);
      const shut = lv5.sectors[sec].ceil;
      const w = mod.makeWorld(lv5);
      const r = mod.fireLine(w, lockAt, mod.TRIG.USE, { keys: { blue: true } });
      let tics = 0;
      while (w.thinkers.length && tics < 3000) { mod.runTic(w); tics += 1; }
      out.lockedBlazeOpened = `${shut}->${lv5.sectors[sec].ceil}`;
      out.lockedBlazeTics = tics;
      out.lockedBlazeFired = r.fired ? 1 : 0;
      const w2 = mod.makeWorld(lv5);
      const r2 = mod.fireLine(w2, lockAt, mod.TRIG.USE, null);
      out.lockedBlazeWithoutTheKey = r2.why || "";
    }
  }

  /* ---- the four surrounding-height seeds, which are four different values (435) ------------- */

  /* The neighbour across a line, computed from the SIDEDEFS rather than through the program's own
   * `otherSector` -- which is not exported, and sharing it would make the census agree with the
   * search it is measuring. `right`/`left` are the two sidedefs and each names a sector. */
  const neighbourOf = (lvl, lineIndex, secIndex) => {
    const L = lvl.lines[lineIndex];
    const a = L.right >= 0 ? lvl.sides[L.right].sector : -1;
    const b = L.left >= 0 ? lvl.sides[L.left].sector : -1;
    if (a === secIndex) return b;
    if (b === secIndex) return a;
    return -1;
  };

  /* The population first, over every sector of five maps: how many are lower than every neighbour
   * they share a line with. Those are the sectors where `P_FindLowestFloorSurrounding`'s own-floor
   * seed is the answer and a lowest-NEIGHBOUR search is not, so the census is what says this is a
   * real map's shape and not a constructed one. */
  {
    const maps = ["E1M1", "E1M2", "E1M3", "E1M4", "E1M5"];
    let basins = 0, sectors = 0, isolated = 0, disagreed = 0;
    let sample = "";
    for (const name of maps) {
      const lvl = mod.readLevel(wad, name);
      const w = mod.makeWorld(lvl);
      for (let s = 0; s < lvl.sectors.length; s += 1) {
        sectors += 1;
        const lines = w.secLines.get(s) || [];
        const others = [];
        for (const li of lines) {
          const o = neighbourOf(lvl, li, s);
          if (o >= 0) others.push(lvl.sectors[o].floor);
        }
        if (!others.length) { isolated += 1; continue; }
        const mine = lvl.sectors[s].floor;
        const lowestNeighbour = Math.min(...others);
        const got = mod.lowestFloorSurrounding(lvl, w.secLines, s);
        if (mine < lowestNeighbour) {
          basins += 1;
          if (got !== lowestNeighbour) disagreed += 1;
          if (!sample) sample = `${name}:${s} own ${mine} vs neighbours ${lowestNeighbour}`;
        }
      }
    }
    out.sectorsSurveyed = sectors;
    out.sectorsLowerThanEveryNeighbour = basins;
    out.lowestAnswersItsOwnFloorThere = disagreed;
    out.lowestBasinSample = sample;
    out.sectorsWithNoTwoSidedLine = isolated;
  }

  /* ...and what a `lowerToLowestFloor` does to such a sector. Doom leaves it alone, because its own
   * floor IS the lowest; a lowest-neighbour search raises it, which is a floor moving UP under a
   * line whose whole name is "lower". The reading is the height after the thinker retires. */
  {
    const lvl = mod.readLevel(wad, "E1M1");
    const w = mod.makeWorld(lvl);
    let found = -1;
    for (let s = 0; s < lvl.sectors.length && found < 0; s += 1) {
      const others = [];
      for (const li of w.secLines.get(s) || []) {
        const o = neighbourOf(lvl, li, s);
        if (o >= 0) others.push(lvl.sectors[o].floor);
      }
      if (others.length && lvl.sectors[s].floor < Math.min(...others)) found = s;
    }
    out.basinFound = found >= 0 ? 1 : 0;
    if (found >= 0) {
      const was = lvl.sectors[found].floor;
      out.basinTargetIsItsOwnFloor =
        mod.lowestFloorSurrounding(lvl, w.secLines, found) === was ? 1 : 0;
      out.basinFloorWas = was;
    }
  }

  /* The two degenerate seeds, which differ from an own-height fallback only for a sector sharing no
   * two-sided line -- a shape a map can tag and a line special can reach. `-500` and `MAXINT` are
   * REAL heights in Doom and not sentinels, so they are asserted as the figures they are. */
  {
    const lvl = mod.readLevel(wad, "E1M1");
    const w = mod.makeWorld(lvl);
    let lone = -1;
    for (let s = 0; s < lvl.sectors.length && lone < 0; s += 1) {
      let any = false;
      for (const li of w.secLines.get(s) || []) {
        if (neighbourOf(lvl, li, s) >= 0) { any = true; break; }
      }
      if (!any) lone = s;
    }
    out.loneSectorFound = lone >= 0 ? 1 : 0;
    if (lone >= 0) {
      out.loneHighestFloor = mod.highestFloorSurrounding(lvl, w.secLines, lone);
      out.loneLowestCeiling = mod.lowestCeilingSurrounding(lvl, w.secLines, lone);
      out.loneOwnFloor = lvl.sectors[lone].floor;
      out.loneOwnCeil = lvl.sectors[lone].ceil;
    }
    out.seedHighestFloor = mod.HIGHEST_FLOOR_SEED;
    out.seedLowestCeiling = Math.round(mod.FIXED_MAXINT * 100000) / 100000;
  }

  /* ---- `turboLower`'s eight-unit lip (435) -------------------------------------------------- */

  /* `turboLower` stops EIGHT units above the highest surrounding floor, which is the only place in
   * `EV_DoFloor` where a destination is adjusted after it is found. The census first, because the
   * four specials that carry it are not all in episode one and a clause should say which it drove:
   * 36 and 98 walk, 70 and 71 use. */
  {
    const maps = ["E1M1", "E1M2", "E1M3", "E1M4", "E1M5", "E1M6", "E1M7", "E1M8", "E1M9"];
    const TRIGS = { 36: "WALK", 98: "WALK", 70: "USE", 71: "USE", 16: "WALK", 76: "WALK" };
    const seen = {};
    for (const name of maps) {
      const lvl = mod.readLevel(wad, name);
      for (const L of lvl.lines) if (TRIGS[L.special]) seen[L.special] = (seen[L.special] || 0) + 1;
    }
    out.turboLowerLinesInEpisodeOne = `36:${seen[36] || 0} 70:${seen[70] || 0} `
      + `71:${seen[71] || 0} 98:${seen[98] || 0}`;
    /* ...and `close30ThenOpen`'s two specials, counted in the SAME sweep so the zero is a reading
     * and not an absence of one. Episode one has neither, so its thirty-second wait and its
     * own-ceiling top are transcribed and not measured here. */
    out.closeWaitOpenLinesInEpisodeOne = `16:${seen[16] || 0} 76:${seen[76] || 0}`;

    const ran = [];
    for (const sp of [36, 71]) {
      for (const name of maps) {
        const lvl = mod.readLevel(wad, name);
        const at = lvl.lines.findIndex((L) => L.special === sp);
        if (at < 0) continue;
        const sec = lvl.sectors.findIndex((x) => x.tag === lvl.lines[at].tag);
        if (sec < 0) break;
        const w = mod.makeWorld(lvl);
        const was = lvl.sectors[sec].floor;
        const hi = mod.highestFloorSurrounding(lvl, w.secLines, sec);
        mod.fireLine(w, at, mod.TRIG[TRIGS[sp]], { keys: {} });
        let tics = 0;
        while (w.thinkers.length && tics < 4000) { mod.runTic(w); tics += 1; }
        /* The reading is the gap between where it stopped and the highest surrounding floor, not
         * the height: a height agrees with a constant and the GAP is what the `+8` is. */
        ran.push(`${sp}@${name}:${was}->${lvl.sectors[sec].floor} over ${hi}`
          + ` gap ${lvl.sectors[sec].floor - hi} in ${tics}`);
        break;
      }
    }
    out.turboLowerRuns = ran.join(" | ");

    /* The GUARD, which is the half a lip-always port gets wrong in the opposite direction: a sector
     * already at the highest surrounding floor is left alone, because `+= 8` would RAISE a floor
     * under a special whose whole name is "lower". Constructed, since no episode-one map has a
     * tagged sector already at that height. */
    {
      const lvl = mod.readLevel(wad, "E1M4");
      const at = lvl.lines.findIndex((L) => L.special === 36);
      const sec = lvl.sectors.findIndex((x) => x.tag === lvl.lines[at].tag);
      const w = mod.makeWorld(lvl);
      const hi = mod.highestFloorSurrounding(lvl, w.secLines, sec);
      lvl.sectors[sec].floor = hi;
      mod.fireLine(w, at, mod.TRIG.WALK, { keys: {} });
      let tics = 0;
      while (w.thinkers.length && tics < 4000) { mod.runTic(w); tics += 1; }
      out.turboLowerAtRestMoved = lvl.sectors[sec].floor - hi;
      out.turboLowerAtRestTics = tics;
    }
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
ok("every teleporter in the episode has a destination, and takes the actor its row admits",
  BASE.teleportLines === 31 && BASE.teleportDestinationsFound === BASE.teleportLines
  && BASE.teleportsFired === 23 && BASE.teleportRefusedToPlayer === 8
  && BASE.teleportsFired + BASE.teleportRefusedToPlayer === BASE.teleportLines
  && BASE.teleportTookAPlayerThroughAMonsterLine === 0
  && BASE.teleportsTookAMonster + BASE.teleportMonsterFoundThePadOccupied === BASE.teleportLines,
  { lines: BASE.teleportLines, destinations: BASE.teleportDestinationsFound,
    player: BASE.teleportsFired, refusedToPlayer: BASE.teleportRefusedToPlayer,
    playerThroughAMonsterLine: BASE.teleportTookAPlayerThroughAMonsterLine,
    monster: BASE.teleportsTookAMonster, padOccupied: BASE.teleportMonsterFoundThePadOccupied });
ok("...and not one of the 31 fires for a thing that crossed it from the back",
  BASE.teleportBackSideFired === 0, { fired: BASE.teleportBackSideFired });
ok("a teleported thing arrives on the marker, facing its angle, standing still on its floor",
  BASE.teleportOneFired === 1 && BASE.teleportOnTheMarker === 1
  && BASE.teleportFacesTheMarker === 1 && BASE.teleportStandsOnTheFloor === 1
  && BASE.teleportMomentumGone === 1 && BASE.teleportCounted === 1 && BASE.teleportRepeats === 1,
  { fired: BASE.teleportOneFired, onMarker: BASE.teleportOnTheMarker,
    facing: BASE.teleportFacesTheMarker, onFloor: BASE.teleportStandsOnTheFloor,
    still: BASE.teleportMomentumGone, repeats: BASE.teleportRepeats });
ok("...and cannot move for 18 tics, read through the function that samples the directions",
  BASE.teleportReaction === 18 && BASE.teleportStillTics === 18
  && BASE.teleportThrustAfterwards === 1,
  { reaction: BASE.teleportReaction, still: BASE.teleportStillTics,
    thrustAfter: BASE.teleportThrustAfterwards });
ok("a player stomps whatever is on the pad, and a monster's teleport is refused instead",
  BASE.playerStompedThrough === 1 && BASE.playerStomped === 1 && BASE.stompKilled === 1
  && BASE.stompCounted === 1 && BASE.monsterRefusedTheOccupiedPad === 1
  && BASE.monsterStayedPut === 1 && BASE.occupantSurvivedAMonster === 1,
  { stomped: BASE.playerStomped, killed: BASE.stompKilled,
    monsterRefused: BASE.monsterRefusedTheOccupiedPad, stayed: BASE.monsterStayedPut,
    occupantLived: BASE.occupantSurvivedAMonster });
ok("a missile is not teleported, and a W1 teleporter is spent even when it moved nothing",
  BASE.missileRefusedATeleport === 1 && BASE.missileStayedPut === 1
  && BASE.w1TeleportFailedWithNoDestination === 1 && BASE.w1TeleportSpentOnFailure === 1,
  { missile: BASE.missileRefusedATeleport, stayed: BASE.missileStayedPut,
    failed: BASE.w1TeleportFailedWithNoDestination,
    spent: BASE.w1TeleportSpentOnFailure });
ok("a monster that walks onto a teleporter goes through it, every time its step lands",
  BASE.monsterStepsOntoATeleporter >= 12 && BASE.monsterSteppedThrough >= 10
  && BASE.monsterSteppedThrough + BASE.monsterStepRefused === BASE.monsterStepsOntoATeleporter,
  { tried: BASE.monsterStepsOntoATeleporter, through: BASE.monsterSteppedThrough,
    stepRefused: BASE.monsterStepRefused });
ok("a door closing on a player stops at the player's own height and goes back up",
  BASE.doorOpenBeforeTheBlock === -4 && BASE.doorLowestGapOverAPlayer === 56
  && BASE.doorsReopenedOverAPlayer === 2 && BASE.playerSurvivedTheDoor === 1,
  { openWas: BASE.doorOpenBeforeTheBlock, lowestGap: BASE.doorLowestGapOverAPlayer,
    reopened: BASE.doorsReopenedOverAPlayer, survived: BASE.playerSurvivedTheDoor });
ok("...and a `close` door stops on them and keeps trying, because it may not go back up",
  BASE.closeDoorFired === 1 && BASE.closeDoorGapOverAPlayer === 56
  && BASE.closeDoorReopened === 0 && BASE.closeDoorStillTrying === 1
  && BASE.playerSurvivedTheCloseDoor === 1,
  { fired: BASE.closeDoorFired, gap: BASE.closeDoorGapOverAPlayer,
    reopened: BASE.closeDoorReopened, thinkers: BASE.closeDoorStillTrying });
ok("a lift rising into a player retreats instead, and the lift is the other thinker",
  BASE.liftWaitingAtTheBottom === 1 && BASE.liftPeakGapUnderTheCeiling === 56
  && BASE.liftsRetreated === 2 && BASE.playerSurvivedTheLift === 1,
  { waited: BASE.liftWaitingAtTheBottom, peakGap: BASE.liftPeakGapUnderTheCeiling,
    retreated: BASE.liftsRetreated, survived: BASE.playerSurvivedTheLift });
ok("a corpse in a doorway is flattened, so the door shuts over it rather than on it for ever",
  BASE.corpseInTheDoorway === 1 && BASE.corpseFlattened === 1
  && BASE.doorShutOverACorpse === 1 && BASE.doorsReopenedOverACorpse === 0,
  { dead: BASE.corpseInTheDoorway, flattened: BASE.corpseFlattened,
    shut: BASE.doorShutOverACorpse, reopened: BASE.doorsReopenedOverACorpse });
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

/* The staircase. Five steps on E1M3, 8 units apart, all on one floor texture.
 *
 * `stairTargets` is a STRING of the heights and `stairRisers` a string of the rises, because a
 * COUNT of steps is satisfied by five sectors all rising to the same height -- which is exactly
 * `--control stairs-share-one-height`. The risers are 8,16,24,32,40 and not 8,8,8,8,8: each is the
 * rise of that step above its OWN original floor, and all five sectors started at 96. */
ok("a staircase is a chain of steps, each 8 above the last, on one floor texture",
  BASE.stairLineFound === 1 && BASE.stairFired === 1 && BASE.stairStepsBuilt === 5
  && BASE.stairTargets === "104,112,120,128,136" && BASE.stairRisers === "8,16,24,32,40"
  && BASE.stairFloorPics === 1,
  { steps: BASE.stairStepsBuilt, targets: BASE.stairTargets, risers: BASE.stairRisers,
    pics: BASE.stairFloorPics });
ok("...and every step arrives, at build8's quarter speed and not at a floor's",
  BASE.stairFinalFloors === BASE.stairTargets && BASE.stairTics === 160,
  { arrivedAt: BASE.stairFinalFloors, tics: BASE.stairTics });

/* A pressed switch looks pressed.
 *
 * `switchesCarryingArt` is 61 and `switchesChanged` 51: ten of the lines carrying switch art do not
 * FIRE at all, their sectors being already at their destination or already moving, and
 * `P_UseSpecialLine` only changes a texture on success. So the two are deliberately not equal and a
 * clause asserting they are would be asserting the port into a bug. The figures went 59 and 49
 * when special 20 was added (425): a USE special with a tag is a switch, so adding one adds two
 * lines to this census -- which is the census being coupled to the table rather than a constant.
 *
 * `switchesChangedToTheirPartner` is the reading that means anything: writing any other name moves
 * a "changed" count just as well. */
/* The figure went 52 to 62 when the EXIT switch started looking pressed (473).
 *
 * `P_UseSpecialLine` case 11 is `P_ChangeSwitchTexture(line, 0)` and then `G_ExitLevel()`, and this
 * port had only the second -- the exit branch returns before every `pressSwitch` call site, so the
 * one switch at the end of every map was the one switch in the game that did not move. Ten lines,
 * measured and not nine: nine carry `SW1*` art, and E1M7's line 1436 is an exit the mapper placed
 * already showing `SW2PIPE`. `SWITCH_OF` is built from `SWITCH_PAIRS` BOTH ways, so that one
 * changes to `SW1PIPE` -- it un-presses, which is vanilla's behaviour over a mapper's own choice
 * and not a defect. E1M8 contributes nothing: its exit is §13's finale floor and carries no line.
 *
 * `switchesChangedToTheirPartner` is the reading that means anything: writing any other name moves
 * a "changed" count just as well. */
ok("a pressed switch shows its partner texture, on its own front side",
  BASE.switchesCarryingArt === 63 && BASE.switchesChanged === 62
  && BASE.switchesChangedToTheirPartner === BASE.switchesChanged,
  { carryingArt: BASE.switchesCarryingArt, changed: BASE.switchesChanged,
    toTheirPartner: BASE.switchesChangedToTheirPartner });
/* THE EXIT SPECIFICALLY, because the census above is satisfied by 62 of 63 lines whatever they are.
 * Every exit line in the episode that carries switch art must change, and `exitSwitchesArt` being
 * equal to `exitSwitchesChanged` is what separates "the fix landed" from "ten other switches did". */
ok("...and the exit switch is one of them, on every exit in the episode that carries art",
  BASE.exitSwitchesArt === 10 && BASE.exitSwitchesChanged === BASE.exitSwitchesArt,
  { carryingArt: BASE.exitSwitchesArt, changed: BASE.exitSwitchesChanged });
/* BOTH EDGES, as a threshold on a continuous input gets: one tic short of `BUTTONTIME` all 15 are
 * still pressed, and one tic past it all 15 have sprung back. A clause on the late edge alone
 * passes over a button that expires immediately. */
ok("...and a repeatable one springs back at BUTTONTIME, not a tic before it",
  BASE.repeatableSwitchesCarryingArt === 16 && BASE.repeatableSwitchesReset === 16
  && BASE.repeatableSwitchesResetEarly === 0,
  { repeatable: BASE.repeatableSwitchesCarryingArt, reset: BASE.repeatableSwitchesReset,
    resetEarly: BASE.repeatableSwitchesResetEarly });
ok("...while a one-shot switch is left pressed for good",
  BASE.oneShotSwitchFound === 1 && BASE.oneShotSwitchPressed === 1
  && BASE.oneShotSwitchStayedPressed === 1,
  { found: BASE.oneShotSwitchFound, pressed: BASE.oneShotSwitchPressed,
    stayed: BASE.oneShotSwitchStayedPressed });

/* The shootable switches. Four on E1M9, special 46, and before this none could be thrown.
 *
 * `shootLinesFrontTexChanged` is 1 and not 4, and that is correct: only one of the four carries
 * switch art (`SW1STON2`); the other three are plain wall -- SPACEW3 twice and SKSPINE2 -- so
 * `P_ChangeSwitchTexture` matches nothing on them and returns, as it does for 100 of the episode's
 * USE specials. A clause asserting 4 would assert the port into a bug. */
ok("a bullet fires a shoot special, on every one in the episode",
  BASE.shootLinesInTheEpisode === 4 && BASE.shootLinesReached === 4
  && BASE.shootLinesFired === 4 && BASE.shootLinesCarryingArt === 1
  && BASE.shootLinesFrontTexChanged === BASE.shootLinesCarryingArt,
  { lines: BASE.shootLinesInTheEpisode, reached: BASE.shootLinesReached,
    fired: BASE.shootLinesFired, carryingArt: BASE.shootLinesCarryingArt,
    changed: BASE.shootLinesFrontTexChanged });
/* The allowlist, asked in all three directions. A monster may fire 46; a monster may NOT fire 24,
 * and is refused at the allowlist rather than somewhere incidental; a player may fire 24. Without
 * the third, "monsters cannot fire 24" is satisfied by nothing being able to. */
ok("...and a monster's bullet fires 46 and no other, while a player's fires both",
  BASE.monsterFired46 === 1 && BASE.monsterFired24 === 0
  && BASE.monsterRefusedAtTheAllowlist === 1 && BASE.playerFired24 === 1,
  { monster46: BASE.monsterFired46, monster24: BASE.monsterFired24,
    refusedAtAllowlist: BASE.monsterRefusedAtTheAllowlist, player24: BASE.playerFired24 });

/* The clamp, read as the TARGET and not as "it fired". An unclamped raiseFloor fires perfectly
 * well and then raises the floor through its own ceiling, leaving every success reading green. */
ok("a raiseFloor stops at its own ceiling, on all 592 sectors that would overshoot",
  BASE.raiseFloorCandidates === 592 && BASE.raiseFloorTargetsOverTheirCeiling === 0,
  { candidates: BASE.raiseFloorCandidates, overshooting: BASE.raiseFloorTargetsOverTheirCeiling });

/* `raiseToNearestAndChange`, over every use in the episode.
 *
 * `rtncSectorsRaised` is `1,1,0` and the zero is correct: E1M6's line 1530 points at a sector
 * already at its destination wearing the right texture, so it fires, retextures to the same name
 * and finishes in one tic. `rtncDisarmed` is 2 and not 3 for the same reason -- that sector's
 * special was already 0. A clause asserting three of everything would assert the port into a bug.
 *
 * The two that DO move are nukage pits with sector specials 5 and 7, raised to 0 and disarmed,
 * which is what `NO MORE DAMAGE, IF APPLICABLE` is for. The port had 22 as a plain floor raise, so
 * a player raised the pit and went on taking damage standing on it. */
ok("a raise-to-nearest-and-change retextures its floor and stops it damaging",
  BASE.rtncLines === 3 && BASE.rtncFired === "1,1,1" && BASE.rtncSectorsRaised === "1,1,0"
  && BASE.rtncFinalPics === "FLOOR5_2,FLAT5_4,FLAT5_4" && BASE.rtncFinalSpecials === "0,0,0"
  && BASE.rtncRetextured === 3 && BASE.rtncDisarmed === 2,
  { lines: BASE.rtncLines, fired: BASE.rtncFired, raised: BASE.rtncSectorsRaised,
    pics: BASE.rtncFinalPics, specials: BASE.rtncFinalSpecials,
    retextured: BASE.rtncRetextured, disarmed: BASE.rtncDisarmed });
ok("...at half a lift's speed, and it is removed where it arrives rather than coming back",
  BASE.rtncTics === "52,64,1",
  { tics: BASE.rtncTics });

/* The animated lights (426).
 *
 * Eighty sectors across episode one carry one, and until this they were eighty static rooms. The
 * census is asserted against the table rather than against 80, so adding a kind moves the figure
 * and fails this clause on purpose -- the number is a reading of `LIGHT_SPAWNING_SPECIALS` and not
 * a constant about the WAD. */
ok("every sector the WAD gave an animated light has a thinker",
  BASE.lightThinkers === 80 && BASE.lightKindCensus === "1x19 2x3 3x2 8x38 12x10 17x8",
  { thinkers: BASE.lightThinkers, census: BASE.lightKindCensus });

/* `specialsLeftAfterSpawn` is the integration half of constraint 413: once the lights are spawned,
 * the only specials left on any sector in the episode are the four a player can stand on. A light
 * kind surviving the spawn is a sector `P_PlayerInSpecialSector` has no case for. */
ok("...and no light special survives its own spawner",
  BASE.specialsLeftAfterSpawn === "5+7+9+16" && BASE.unknownSpecialsAfterSpawn === 0,
  { left: BASE.specialsLeftAfterSpawn, unknown: BASE.unknownSpecialsAfterSpawn });

/* A strobe's two halves, read off the second and third runs so the random start count is not in
 * the figure. The bright half is `STROBEBRIGHT` for both; the dark half is the whole difference
 * between special 2 and special 12, which is why the two periods are asserted TOGETHER -- a port
 * passing one constant to both spawners gives two correct-looking strobes with one period. */
ok("a slow strobe holds 35 dark tics and a fast one 15, both bright for 5",
  BASE.slowStrobePeriod === "5/35" && BASE.fastStrobePeriod === "15/5"
  && BASE.slowStrobeSwing === "160..192",
  { slow: BASE.slowStrobePeriod, fast: BASE.fastStrobePeriod, swing: BASE.slowStrobeSwing });

/* `inSyncEdgeSets` is the number of DISTINCT change-tic sequences among the six sectors, so 1
 * means all six turned on the same tics. Asserted as a set size and not as a shared string,
 * because six sectors that all changed on no tic at all would also share a string. */
ok("...and the in-sync strobes all change on the same tic",
  BASE.inSyncStrobes === 6 && BASE.inSyncEdgeSets === 1,
  { sectors: BASE.inSyncStrobes, distinctEdgeSets: BASE.inSyncEdgeSets });

/* A broken light. `(P_Random() & 64) + 1` is 1 or 65 and nothing between, so a 65-tic run is the
 * signature of the MASK and not of a duration: a port writing `P_Random() % 64` would produce runs
 * of every length up to 64 and never one of 65. The dark half is `& 7`, so 1 to 8. */
ok("a broken light holds its bright half for 65 tics or for one, never between",
  BASE.flashLongestRun === 65 && BASE.flashValues === 2
  && BASE.flashRunLengths.split(",").filter((n) => Number(n) > 8 && Number(n) < 65).length === 0,
  { lengths: BASE.flashRunLengths, longest: BASE.flashLongestRun, values: BASE.flashValues });

/* A glow steps by `GLOWSPEED` and REVERTS the step that crossed a bound before turning, so the
 * visited range is inset by 8 at both ends. `glowVisited` strictly inside `glowBounds` is the
 * assertion; a port that turned without reverting would visit the bounds themselves. */
ok("a glow ramps by 8 and never holds either end of its range",
  BASE.glowSteps === "-8,0,8" && BASE.glowBounds === "176..224"
  && BASE.glowVisited === "184..216",
  { steps: BASE.glowSteps, bounds: BASE.glowBounds, visited: BASE.glowVisited });

/* 19 of the episode's 38 glows cannot move, because their range is 16 or less and both steps are
 * reverted. That is the original's behaviour and not a defect, and it is asserted so that a
 * future reader meeting a static glow has a figure rather than a suspicion. */
ok("...and half the episode's glows have no room to move, as in the original",
  BASE.glowsWithARange === 19 && BASE.glowsThatCannotMove === 19,
  { ranged: BASE.glowsWithARange, flat: BASE.glowsThatCannotMove });

/* Firelight's floor is the darkest neighbour plus 16. For 3 of the episode's 8 the sector IS the
 * darkest, so the floor lands above the ceiling and the flicker BRIGHTENS the room. `T_FireFlicker`
 * tests the current light and assigns off `maxlight`, which are different numbers, so the sector
 * alternates between the two rather than sticking -- `flickerBelowItsFloor` is that alternation
 * counted, and a port that clamped the floor to `maxlight` would report 0. */
ok("firelight's floor is the darkest neighbour plus 16, above its own light where it is darkest",
  BASE.flickerFloor === 112 && BASE.flickerCeiling === 96
  && BASE.flickerBelowItsFloor === 51 && BASE.flickersBrighterThanTheirRoom === 3,
  { floor: BASE.flickerFloor, ceiling: BASE.flickerCeiling,
    belowFloor: BASE.flickerBelowItsFloor, inverted: BASE.flickersBrighterThanTheirRoom });

/* A second world off one level. The parsed level is shared with the renderer and mutated in place,
 * so clearing the special would have been the only record of the spawn and a second world would
 * get no lights at all. `ticsAwayFromBase` is what stops this clause passing over a port
 * where the lights never moved: if nothing changed, the restore is unobservable. */
ok("a second world off one level gets the same lights, at the light the WAD gave them",
  BASE.firstWorldLights === 9 && BASE.secondWorldLights === 9
  && BASE.secondWorldStartedFromBase === 1 && BASE.ticsAwayFromBase === 110,
  { first: BASE.firstWorldLights, second: BASE.secondWorldLights,
    fromBase: BASE.secondWorldStartedFromBase, ticsAwayFromBase: BASE.ticsAwayFromBase });

/* The light LINE specials (426).
 *
 * `lightLinesInEpisode` is one entry, which is the reason nine of the ten rows are planted: a table
 * written from the original rather than from this WAD is the point, and a clause over only what the
 * WAD uses would leave nine rows asserted by nothing. */
ok("the episode's one light line fires and lights its sector to full",
  BASE.lightLinesInEpisode === "E1M3:138" && BASE.realLightLineFired === 1
  && BASE.realLightLineChange === "112->255" && BASE.realLightLinesCounted === 1,
  { used: BASE.lightLinesInEpisode, fired: BASE.realLightLineFired,
    change: BASE.realLightLineChange, counted: BASE.realLightLinesCounted });

/* All ten rows, planted. 13/81/138 go to 255, 35/79/139 to 35, 12/80 search, 104 goes down to each
 * sector's own darkest neighbour and 17 changes no light at all -- it starts thinkers. Asserted as
 * one string so a row that stopped firing cannot hide behind nine that still do. */
ok("...and every light line in the table does what its own case does",
  BASE.plantedLightFired === "1111111111"
  && BASE.plantedLightAfter === "12:192+192+192 13:255+255+255 17:192+160+145 35:35+35+35 "
    + "79:35+35+35 80:192+192+192 81:255+255+255 104:192+160+130 138:255+255+255 139:35+35+35",
  { fired: BASE.plantedLightFired, after: BASE.plantedLightAfter });

/* `EV_LightTurnOn`'s `bright` is declared outside its sector loop, so the first tagged sector's
 * search result is given to every later one. Sector 129's brightest neighbour is 160 and it comes
 * up to 192 -- the value sector 76 found. A per-sector search is the obvious repair and changes
 * what the corridor looks like. */
ok("a brightest-near search runs once and every tagged sector gets that one answer",
  BASE.brightestNearShared === "192+192+192" && BASE.plantedLightBefore === "192+160+145",
  { before: BASE.plantedLightBefore, after: BASE.brightestNearShared });

/* A strobe line starts thinkers rather than writing a light, and skips a sector whose floor is
 * already moving. Both halves in one clause, because a port that started none would satisfy the
 * skip test by accident. */
/* `EV_TurnTagLightsOff` leaves a sector every neighbour is brighter than exactly where it was,
 * because `min` starts at the sector's own light. E1M3 tag 20 is that case. */
ok("...and a lights-off leaves a sector no neighbour is darker than alone",
  BASE.darkestSectorsLeftAlone === "112+112",
  { after: BASE.darkestSectorsLeftAlone });

/* A light line with no tag acts on every UNTAGGED sector, there being no tag-0 guard anywhere in
 * the original's light path. 175 of E1M1's 182 sectors, measured. This is the clause the light
 * branch's placement before `targetsOf` exists for, and the only one that can tell the two
 * placements apart -- the episode's own light line carries a tag. */
ok("a light line with no tag lights every untagged sector, as the original does",
  BASE.taglessLightFired === 1 && BASE.taglessLightSectors === 175
  && BASE.untaggedSectorsOnE1M1 === 175,
  { fired: BASE.taglessLightFired, touched: BASE.taglessLightSectors,
    untagged: BASE.untaggedSectorsOnE1M1 });

ok("a strobe line starts one strobe per tagged sector, and none on a sector already moving",
  BASE.strobeLineStarted === 3 && BASE.strobeLineSkippedAnActiveSector === 1,
  { started: BASE.strobeLineStarted, skippedActive: BASE.strobeLineSkippedAnActiveSector });

/* The scrolling walls (428).
 *
 * `scrollIsNotATrigger` asserts `LINE_SPECIALS` carries NO row for 48, which is the structural
 * half: the original's scroller is a list built at load, so a 48 cannot be fired, spent or
 * stopped, and a row for it would make it all three. */
ok("every special-48 line scrolls, one unit a tic, and is not a trigger",
  BASE.scrollersInEpisode === 11 && BASE.scrollerMaps === "E1M2x2 E1M6x9"
  && BASE.scrollAfter35Tics === 35 && BASE.scrollStepsCounted === 70
  && BASE.scrollIsNotATrigger === 1 && BASE.secondWorldScrollReset === 1,
  { scrollers: BASE.scrollersInEpisode, maps: BASE.scrollerMaps,
    after35: BASE.scrollAfter35Tics, steps: BASE.scrollStepsCounted,
    notATrigger: BASE.scrollIsNotATrigger, reset: BASE.secondWorldScrollReset });

/* ...and the offset reaches the PICTURE. Without this clause every other scroll reading is
 * arithmetic on a field, and a field the renderer ignores satisfies all of them. */
ok("...and the offset moves what is drawn, from a viewpoint that can see it",
  BASE.scrollViewpoints === 66 && BASE.scrollViewpointsThatMoved === 5,
  { viewpoints: BASE.scrollViewpoints, moved: BASE.scrollViewpointsThatMoved });

/* The perpetual lift, its stop, and the blazing doors (429).
 *
 * `perpetualTicsAtTop` and `perpetualTicsAtBottom` are asserted TOGETHER and neither alone is the
 * clause: a lift removed at the top and a lift that always resumes upward both report time at the
 * top and none at the bottom after one descent. */
ok("...and each one picks its own starting direction",
  BASE.perpetualStartStates === "-du---u--",
  { starts: BASE.perpetualStartStates });

ok("the perpetual lift runs between both surrounding floors and is never removed",
  BASE.perpetualLines === 1 && BASE.perpetualFired === 1 && BASE.perpetualRange === "136..216"
  && BASE.perpetualStartFloor === 216 && BASE.perpetualFloorsVisited === 21
  && BASE.perpetualTicsAtTop === 424 && BASE.perpetualTicsAtBottom === 343
  && BASE.perpetualStillRunning === 1,
  { lines: BASE.perpetualLines, range: BASE.perpetualRange, visited: BASE.perpetualFloorsVisited,
    atTop: BASE.perpetualTicsAtTop, atBottom: BASE.perpetualTicsAtBottom,
    running: BASE.perpetualStillRunning });

/* A stop freezes it and KEEPS its sector's slot, which is what lets a later 53 find it. The restart
 * reports `fired: false` because `EV_DoPlat`'s sector loop skips a sector with `specialdata` and
 * returns 0 having already restarted the plat -- so the clause reads `platsRestarted`, and
 * `restartWhy` is asserted so the refusal is the expected one and not a different silence. */
ok("...and a platform stop freezes it until another 53 on the tag starts it again",
  BASE.stopFired === 1 && BASE.platsStopped === 1 && BASE.ticsMovedWhileStopped === 0
  && BASE.stoppedKeepsItsSlot === 1 && BASE.platsRestarted === 1
  && BASE.floorsVisitedAfterRestart === 21 && BASE.restartReportedFired === 0
  && BASE.restartWhy === "already-moving",
  { stopped: BASE.platsStopped, movedWhileStopped: BASE.ticsMovedWhileStopped,
    keptItsSlot: BASE.stoppedKeepsItsSlot, restarted: BASE.platsRestarted,
    visitedAfter: BASE.floorsVisitedAfterRestart, reportedFired: BASE.restartReportedFired,
    why: BASE.restartWhy });

/* 107 was absent and its door starts SHUT, so it is opened by a planted 109 first -- a close over a
 * closed door moves nothing and would score a removed implementation as correct. Nine tics each
 * way, which is `VDOORSPEED * 4` over 68 units. */
ok("a blazing close shuts a door that a blazing open just opened, in nine tics each way",
  BASE.blazeCloseFired === 1 && BASE.blazeCloseCycle === "-24->44->-24"
  && BASE.blazeOpenTics === 9 && BASE.blazeCloseTics === 9,
  { cycle: BASE.blazeCloseCycle, openTics: BASE.blazeOpenTics, closeTics: BASE.blazeCloseTics });

/* 114 is `blazeRaise`, which opens and COMES BACK, and the port had it as a plain `open`. E1M6
 * carries one, so this was a live defect on a real line: a door that stayed open for ever. */
ok("...and a blazing raise comes back down, which the port had as an open",
  BASE.blazeRaiseTics === 182 && BASE.blazeRaiseReturned === 1
  && BASE.blazeRaisePeakedAbove === 1,
  { tics: BASE.blazeRaiseTics, returned: BASE.blazeRaiseReturned,
    peaked: BASE.blazeRaisePeakedAbove });

/* 133, the blue blazing switch door on E1M7 -- a key switch that did nothing. The refusal is
 * asserted beside the opening: a row with no `key` opens for everyone and looks identical here. */
ok("a locked blazing switch opens for the card and refuses without it",
  BASE.lockedBlazeFired === 1 && BASE.lockedBlazeOpened === "120->244"
  && BASE.lockedBlazeTics === 16 && BASE.lockedBlazeWithoutTheKey === "locked",
  { opened: BASE.lockedBlazeOpened, tics: BASE.lockedBlazeTics,
    withoutTheKey: BASE.lockedBlazeWithoutTheKey });

/* ---- the four surrounding-height seeds (435) ------------------------------------------------- */

/* The population and the answer together. 35 of 1380 sectors across five maps are lower than every
 * neighbour they share a line with, and `P_FindLowestFloorSurrounding` seeds with the sector's OWN
 * floor, so all 35 answer themselves. This port seeded with infinity and fell back to the own floor
 * only when no neighbour existed, so all 35 answered the lowest NEIGHBOUR -- higher -- and a line
 * whose whole name is "lower to lowest floor" raised them. */
ok("every sector lower than all its neighbours answers its own floor, and 35 of 1380 are",
  BASE.sectorsSurveyed === 1380 && BASE.sectorsLowerThanEveryNeighbour === 35
    && BASE.lowestAnswersItsOwnFloorThere === 35,
  { surveyed: BASE.sectorsSurveyed, basins: BASE.sectorsLowerThanEveryNeighbour,
    answeredThemselves: BASE.lowestAnswersItsOwnFloorThere, sample: BASE.lowestBasinSample });
/* One of them named, so the magnitude is on the record rather than only the count: E1M1's sector 6
 * sits at 176 with its lowest neighbour at 192, so the old search moved it UP by 16. */
ok("...and a named one is 16 units below its lowest neighbour, so the error had a direction",
  BASE.basinFound === 1 && BASE.basinFloorWas === 176
    && BASE.basinTargetIsItsOwnFloor === 1
    && BASE.lowestBasinSample === "E1M1:6 own 176 vs neighbours 192",
  { sample: BASE.lowestBasinSample, was: BASE.basinFloorWas,
    targetIsItsOwn: BASE.basinTargetIsItsOwnFloor });
/* The other two seeds are TRANSCRIBED AND NOT MEASURED, and the clause says so rather than
 * implying coverage it does not have: `-500*FRACUNIT` and `MAXINT` differ from an own-height
 * fallback only for a sector sharing no two-sided line, and five maps contain none. So this is an
 * assertion over two constants -- it inverts and fires and proves only that the figures are the
 * figures. The reachable half is the two clauses above. */
ok("the highest-floor and lowest-ceiling seeds are Doom's own, over a shape no episode-one map has",
  BASE.seedHighestFloor === -500 && BASE.seedLowestCeiling === 32767.99998
    && BASE.sectorsWithNoTwoSidedLine === 0 && BASE.loneSectorFound === 0,
  { highestFloorSeed: BASE.seedHighestFloor, lowestCeilingSeed: BASE.seedLowestCeiling,
    sectorsThatWouldReachThem: BASE.sectorsWithNoTwoSidedLine });

/* `turboLower` stops EIGHT units above the highest surrounding floor. The reading is the GAP and
 * not the height, because a height agrees with a constant while the gap is what the `+8` is: both
 * of episode one's reachable specials put a real sector at 8 over a surrounding -48. */
ok("a turbo lower stops eight units above the highest surrounding floor, on two real lines",
  BASE.turboLowerRuns === "36@E1M4:80->-40 over -48 gap 8 in 30 | "
    + "71@E1M2:80->-40 over -48 gap 8 in 30"
    && BASE.turboLowerLinesInEpisodeOne === "36:7 70:0 71:9 98:0",
  { runs: BASE.turboLowerRuns, lines: BASE.turboLowerLinesInEpisodeOne });
/* ...and the guard, which is the opposite error: `if (floordestheight != sec->floorheight)`, so a
 * sector already at that height is LEFT alone. Without it a "lower" special raises the floor eight
 * units, and the clause above holds through that because its sector is not at rest. */
ok("...and one already at that height is left alone, so the lip never raises a floor",
  BASE.turboLowerAtRestMoved === 0,
  { moved: BASE.turboLowerAtRestMoved, tics: BASE.turboLowerAtRestTics });
/* `close30ThenOpen`'s thirty-second wait and its own-ceiling top are TRANSCRIBED and not measured,
 * and the census says so with a number: episode one carries no special 16 and no 76. Counted in the
 * same sweep as the turbo lines so the zero is a reading rather than an absence of one. */
ok("episode one has no close-then-open door, so its two figures are transcribed and unexercised",
  BASE.closeWaitOpenLinesInEpisodeOne === "16:0 76:0",
  { lines: BASE.closeWaitOpenLinesInEpisodeOne });

const BREAKS = {
  "turbo-lower-has-no-lip": {
    why: "`turboLower` treated as `lowerFloor` at four times the speed -- the tree as it shipped, "
      + "where the four rows carrying it were told apart from a plain lower by their `speed` "
      + "override and nothing declared the behaviour. Doom adjusts the destination after finding "
      + "it: `if (floordestheight != sec->floorheight) floordestheight += 8*FRACUNIT`, so the "
      + "floor leaves a lip. Without it a turbo-lowered platform sits flush with its surroundings "
      + "and the picture is a platform that lowered (`p_floor.c:307-315`, 435).",
    find: "      if (target !== sec.floor) target += TURBO_LOWER_LIP;",
    with: "      void 0;",
    mustMove: ["turboLowerRuns"],
    /* The at-rest guard holds, because with no lip at all a sector already at that height still
     * does not move -- the two halves fail in opposite directions and only one control can move
     * each. The census is a property of the maps. */
    mustHold: ["turboLowerAtRestMoved", "turboLowerLinesInEpisodeOne",
      "closeWaitOpenLinesInEpisodeOne"],
  },
  "turbo-lower-always-lips": {
    why: "the lip applied unconditionally, dropping `if (floordestheight != sec->floorheight)`. "
      + "The opposite error to `turbo-lower-has-no-lip` and the reason the guard is a clause of "
      + "its own: a sector already at the highest surrounding floor is RAISED eight units by a "
      + "special whose whole name is lower, and every sector that was going to move still moves "
      + "correctly (435).",
    find: "      if (target !== sec.floor) target += TURBO_LOWER_LIP;",
    with: "      target += TURBO_LOWER_LIP;",
    mustMove: ["turboLowerAtRestMoved"],
    /* `turboLowerRuns` HOLDS, which is the finding: the two real lines both act on a sector that
     * is NOT at rest, so the headline clause passes over this world entirely.
     *
     * `turboLowerAtRestTics` holds too, and it was declared as moving until the gate refused the
     * run. An 8-unit rise at `FLOORSPEED * 4` takes two tics and so does the no-op -- the thinker
     * runs once, finds itself past its destination and retires -- so the durations coincide. A
     * clause timing this would see nothing; the DISTANCE is the reading. */
    mustHold: ["turboLowerRuns", "turboLowerLinesInEpisodeOne", "turboLowerAtRestTics"],
  },
  "lowest-takes-the-neighbour": {
    why: "`P_FindLowestFloorSurrounding` seeded with infinity and falling back to the sector's own "
      + "floor only when no neighbour exists -- the tree as it shipped. Doom seeds with the own "
      + "floor, so a sector lower than all its neighbours answers ITSELF; this answers the lowest "
      + "neighbour, which is higher, and a `lowerToLowestFloor` RAISES the sector. 35 of 1380 "
      + "sectors across five maps are that shape, one of them 16 units out (`p_spec.c:270-289`, "
      + "435).",
    find: "  // Seeded with the sector's OWN floor, so a sector lower than all its neighbours "
      + "answers itself.\n  let v = level.sectors[secIndex].floor;",
    with: "  let v = Infinity;",
    mustMove: ["lowestAnswersItsOwnFloorThere", "basinTargetIsItsOwnFloor"],
    /* The census itself holds -- which sectors ARE basins is a property of the map and not of the
     * search, so a rig that only counted them would score this world as correct. */
    mustHold: ["sectorsSurveyed", "sectorsLowerThanEveryNeighbour", "lowestBasinSample",
      "basinFound", "basinFloorWas", "sectorsWithNoTwoSidedLine", "seedHighestFloor",
      "seedLowestCeiling"],
  },
  "perpetual-stops-at-the-top": {
    why: "the arrival switch without its perpetual case, so a 53 is removed at the top like a "
      + "`downWaitUpStay`. It rides up once and stays there, which looks like a lift that worked.",
    find: "      if (this.state === \"down\" || this.perpetual) {",
    with: "      if (this.state === \"down\") {",
    mustMove: ["perpetualFloorsVisited", "perpetualTicsAtTop", "perpetualTicsAtBottom",
      "perpetualStillRunning", "floorsVisitedAfterRestart"],
    mustHold: ["perpetualRange", "perpetualStartFloor", "perpetualLines"],
  },
  "perpetual-resumes-upward": {
    why: "`T_PlatRaise`'s wait resuming upward unconditionally rather than testing where the floor "
      + "IS. A lift at the top then tries to go further up, arrives at once, waits, tries again -- "
      + "a lift stuck at the ceiling with a thinker that never stops.",
    find: "if (this.wait <= 0) this.state = sec.floor === this.low ? \"up\" : \"down\";",
    with: "if (this.wait <= 0) this.state = \"up\";",
    mustMove: ["perpetualTicsAtTop", "perpetualTicsAtBottom", "perpetualFloorsVisited",
      "floorsVisitedAfterRestart"],
    mustHold: ["perpetualRange", "perpetualStillRunning", "perpetualLines"],
  },
  "perpetual-starts-upward": {
    why: "`plat->status = P_Random() & 1` replaced by a constant. Every perpetual lift on a map "
      + "then starts on the same tic in the same direction, which is the in-sync strobe's look "
      + "(426) applied to the one thinker the original deliberately scatters.",
    find: "    state = (pRandom(world.rnd) & 1) ? \"down\" : \"up\";",
    with: "    state = \"up\";",
    mustMove: ["perpetualStartStates"],
    /* E1M7's own 53 starts upward anyway, so every reading taken from it HOLDS -- which is why the
     * direction is read off three planted lifts instead. A control's sample must be chosen by what
     * the patch changes. */
    mustHold: ["perpetualRange", "perpetualStillRunning", "perpetualFloorsVisited",
      "perpetualTicsAtTop", "perpetualTicsAtBottom"],
  },
  "a-stop-is-forever": {
    why: "`P_ActivateInStasis` never called, so a stopped lift can never be started again. "
      + "`EV_DoPlat` calls it BEFORE its own sector loop, and that loop skips a sector holding a "
      + "stopped plat -- so without it a 53 on the tag does nothing at all and reports nothing.",
    find: "    woken = activateInStasis(world, L.tag);",
    with: "",
    mustMove: ["platsRestarted", "floorsVisitedAfterRestart"],
    mustHold: ["platsStopped", "ticsMovedWhileStopped", "stoppedKeepsItsSlot",
      "restartReportedFired", "perpetualTicsAtTop"],
  },
  "a-stopped-plat-loses-its-slot": {
    why: "a stop that drops the sector from `world.active`, as a plat that finished does. The "
      + "original leaves it on `activeplats`, and that list is what `P_ActivateInStasis` searches "
      + "-- but here the visible effect is the opposite one: the sector is free, so the next "
      + "trigger builds a SECOND thinker over the frozen one.",
    find: "    th.stasis = true;\n    stopped += 1;",
    with: "    th.stasis = true;\n    world.active.delete(th.sector);\n    stopped += 1;",
    mustMove: ["stoppedKeepsItsSlot", "restartReportedFired", "restartWhy"],
    /* `floorsVisitedAfterRestart` HOLDS: `activateInStasis` searches the THINKERS and not
     * `world.active`, so the restart still finds the frozen plat. What the free slot buys is a
     * SECOND thinker on the next trigger, which is what `restartWhy` moving off `already-moving`
     * is a reading of. */
    mustHold: ["platsStopped", "ticsMovedWhileStopped", "perpetualTicsAtTop",
      "floorsVisitedAfterRestart"],
  },
  "blaze-raise-is-an-open": {
    why: "114 back to `open`, as the port shipped it. E1M6's door opens at four times the speed "
      + "and never comes back -- which is a door that worked, from in front of it.",
    find: "  114:  door(\"openWaitClose\", TRIG.USE, \"tag\", false, { speed: VDOORSPEED * 4 }),",
    with: "  114:  door(\"open\", TRIG.USE, \"tag\", false, { speed: VDOORSPEED * 4 }),",
    mustMove: ["blazeRaiseTics", "blazeRaiseReturned"],
    mustHold: ["blazeRaisePeakedAbove", "blazeCloseCycle", "lockedBlazeOpened"],
  },
  "a-locked-blazing-switch-needs-no-key": {
    why: "133 without its `key`. The door opens for a player who has no blue card, and every "
      + "clause about the door itself still passes -- the refusal is the only reading that moves.",
    find: "  133:  door(\"open\", TRIG.USE, \"tag\", true,\n"
      + "    { key: \"blue\", speed: VDOORSPEED * 4 }),",
    with: "  133:  door(\"open\", TRIG.USE, \"tag\", true, { speed: VDOORSPEED * 4 }),",
    mustMove: ["lockedBlazeWithoutTheKey"],
    mustHold: ["lockedBlazeOpened", "lockedBlazeTics", "lockedBlazeFired"],
  },
  "walls-do-not-scroll": {
    why: "`P_UpdateSpecials`' one animating case removed, which is the tree as it shipped: eleven "
      + "`COMPBLUE` walls in the episode stand still. Nothing throws, and a reader who has not "
      + "played the original cannot tell.",
    find: "    world.level.sides[sc.side].xOff += 1;",
    with: "",
    mustMove: ["scrollAfter35Tics"],
    /* `scrollViewpointsThatMoved` HOLDS, and that is deliberate: that reading shifts the offset by
     * hand to ask whether the RENDERER reads it, so it is about the renderer and not about the
     * tic. `walls-scroll-the-back-side` is what moves it. */
    /* `scrollStepsCounted` HOLDS at 70, and that is worth stating: the counter counts scrollers
     * TICKED and not units moved, so it reports 70 scrolls over a tree where no wall moved. A
     * reading of work done is not a reading of work having an effect. */
    mustHold: ["scrollersInEpisode", "scrollerMaps", "secondWorldScrollReset", "scrollStepsCounted",
      "scrollViewpoints", "scrollViewpointsThatMoved"],
  },
  "walls-scroll-the-back-side": {
    why: "`sidenum[1]` where the original writes `sidenum[0]`. Every special-48 line in the "
      + "episode is ONE-SIDED, so the back side does not exist and the registry drops all 11. "
      + "The picture is identical to a tree with no scroller at all.",
    find: "    const sideIndex = level.lines[i].right;",
    with: "    const sideIndex = level.lines[i].left;",
    mustMove: ["scrollersInEpisode", "scrollerMaps", "scrollAfter35Tics", "scrollStepsCounted",
      "scrollViewpoints", "scrollViewpointsThatMoved", "secondWorldScrollReset"],
    /* `secondWorldScrollReset` moves to 0 because there is no scroller to reset -- the reading is
     * `sc && ...` and `sc` is null. It is declared here rather than left out, since a 0 that means
     * "nothing to measure" and a 0 that means "the reset failed" are the same number. */
    mustHold: ["scrollIsNotATrigger", "lightThinkers"],
  },
  "brightest-near-is-per-sector": {
    why: "`bright` moved inside `EV_LightTurnOn`'s sector loop, so each tagged sector searches its "
      + "own neighbours. It is the obvious repair for a variable that looks like it was meant to "
      + "be local, and it lights the far end of a corridor differently from the near end.",
    /* The needle spans the declaration AND the loop head, because the patch has to MOVE the
     * declaration rather than delete it. A control that leaves `value` undeclared throws instead
     * of measuring, and a throwing control prints neither PASS nor FAIL. */
    find: "  let value = bright;\n"
      + "  let touched = 0;\n"
      + "  for (let i = 0; i < level.sectors.length; i += 1) {\n"
      + "    if (level.sectors[i].tag !== tag) continue;",
    with: "  let touched = 0;\n"
      + "  for (let i = 0; i < level.sectors.length; i += 1) {\n"
      + "    if (level.sectors[i].tag !== tag) continue;\n"
      + "    let value = bright;",
    mustMove: ["brightestNearShared", "plantedLightAfter"],
    mustHold: ["realLightLineChange", "strobeLineStarted", "lightThinkers"],
  },
  "turn-off-searches-from-the-top": {
    why: "`EV_TurnTagLightsOff` starting its search at 255 rather than at the sector's own light. "
      + "A sector darker than every neighbour is then RAISED by a lights-off, which is the "
      + "asymmetry between this function and `EV_LightTurnOn` read backwards.",
    find: "    level.sectors[i].light = minSurroundingLight(level, secLines, i,\n"
      + "      level.sectors[i].light);",
    with: "    level.sectors[i].light = minSurroundingLight(level, secLines, i, 255);",
    mustMove: ["darkestSectorsLeftAlone"],
    /* `plantedLightAfter` HOLDS, and that is the finding: E1M1 tag 3's three sectors each have a
     * neighbour at or below their own light, so an own-start and a 255-start agree about all
     * three. A control's sample must be chosen by what the patch changes. */
    mustHold: ["plantedLightAfter", "brightestNearShared", "realLightLineChange",
      "strobeLineStarted"],
  },
  "strobe-line-ignores-a-moving-sector": {
    why: "`EV_StartLightStrobing` without its `specialdata` test, so a sector whose floor is "
      + "already moving gets a strobe too. Nothing throws; the sector just has two thinkers where "
      + "the original allows one.",
    find: "if (level.sectors[i].tag !== tag || world.active.has(i)) continue;",
    with: "if (level.sectors[i].tag !== tag) continue;",
    mustMove: ["strobeLineSkippedAnActiveSector"],
    mustHold: ["strobeLineStarted", "plantedLightAfter", "brightestNearShared"],
  },
  "light-lines-need-a-thinker-target": {
    why: "the light branch placed after `targetsOf`, as every other verb is. A light acts on a "
      + "sector's `light` field and hangs no thinker. `targetsOf` answers an empty list for a "
      + "TAGLESS line, which is right for a thinker and wrong for a light: the original's three "
      + "light functions have no tag-0 guard, so a tagless light line acts on every untagged "
      + "sector.",
    find: "    let touched = 0;\n    if (row.kind === \"strobe\")",
    with: "    let touched = 0;\n"
      + "    if (!targetsOf(world, lineIndex, row).length) {\n"
      + "      return { fired: false, why: \"no-target\" };\n"
      + "    }\n"
      + "    if (row.kind === \"strobe\")",
    mustMove: ["taglessLightFired", "taglessLightSectors"],
    /* The episode's own light line carries a tag, so it fires either way -- `realLightLineChange`
     * HOLDS. Only a tagless line can tell the two placements apart, which is why one is planted. */
    mustHold: ["realLightLineChange", "realLightLineFired", "lightLinesInEpisode",
      "lightThinkers", "untaggedSectorsOnE1M1"],
  },
  "strobe-shares-one-dark-time": {
    why: "one dark time passed to both strobe spawners. A fast strobe and a slow one are the same "
      + "code with `FASTDARK` against `SLOWDARK`, so a port that reaches for one constant gets two "
      + "strobes that both look right and pulse at one speed.",
    find: "darktime: fast ? FASTDARK : SLOWDARK,",
    with: "darktime: FASTDARK,",
    mustMove: ["slowStrobePeriod"],
    mustHold: ["fastStrobePeriod", "slowStrobeSwing", "inSyncEdgeSets", "lightThinkers"],
  },
  "strobes-start-scattered": {
    why: "the `inSync` argument dropped, so specials 12 and 13 start on a random count like every "
      + "other light. A corridor of lamps meant to pulse as one scatters, and nothing throws -- "
      + "each lamp is individually correct.",
    find: "count: inSync ? 1 : (pRandom(world.rnd) & 7) + 1,",
    with: "count: (pRandom(world.rnd) & 7) + 1,",
    mustMove: ["inSyncEdgeSets"],
    mustHold: ["inSyncStrobes", "fastStrobePeriod", "lightThinkers"],
  },
  "flash-uses-a-modulus": {
    why: "`P_Random() % maxtime` where the original masks. A modulus produces every length up to "
      + "64 and never one of 65, which is a broken light that flickers steadily instead of holding "
      + "for two seconds and then stuttering.",
    find: "this.count = (pRandom(world.rnd) & this.maxtime) + 1;",
    with: "this.count = (pRandom(world.rnd) % this.maxtime) + 1;",
    mustMove: ["flashRunLengths", "flashLongestRun", "lightChangesIn200Tics"],
    mustHold: ["flashValues", "lightThinkers", "glowVisited"],
  },
  "glow-turns-without-reverting": {
    why: "`T_Glow` turning at its floor without putting back the step that crossed it. The glow "
      + "then HOLDS `minlight`, which is one light level of difference and the reason 19 of the "
      + "episode's 38 glows are static in the original.",
    find: "if (sc.light <= this.minlight) { sc.light += GLOWSPEED; this.dir = 1; }",
    with: "if (sc.light <= this.minlight) { this.dir = 1; }",
    mustMove: ["glowVisited"],
    /* `glowsWithARange` and `glowsThatCannotMove` HOLD, measured, and the reason is worth keeping:
     * both are a census of the SPAWNER's min and max, which the revert does not touch. The clause
     * they carry is guarded by `glow-floors-at-zero` instead. */
    mustHold: ["glowBounds", "glowSteps", "lightThinkers", "glowsWithARange",
      "glowsThatCannotMove"],
  },
  "glow-floors-at-zero": {
    why: "a glow's dark end taken as 0 rather than from the darkest neighbour. Every glow then has "
      + "a range and every one of them sweeps the whole way to black, which looks like a working "
      + "glow in a room that should barely breathe -- and the 19 the original leaves static start "
      + "moving.",
    find: "verb: \"light\", sector: i, maxlight, minlight: minLight(i, maxlight), dir: -1,",
    with: "verb: \"light\", sector: i, maxlight, minlight: 0, dir: -1,",
    mustMove: ["glowBounds", "glowVisited", "glowsWithARange", "glowsThatCannotMove"],
    mustHold: ["glowSteps", "lightThinkers", "flickerFloor", "slowStrobePeriod"],
  },
  "firelight-floors-at-the-room": {
    why: "firelight's floor clamped to the sector's own light, which is the obvious repair for a "
      + "floor that lands above its ceiling. It is wrong: `P_SpawnFireFlicker` adds 16 to the "
      + "darkest neighbour unconditionally, and three of the episode's eight sectors are the "
      + "darkest thing next to themselves.",
    find: "minlight: minLight(i, maxlight) + 16, count: 4,",
    with: "minlight: Math.min(maxlight, minLight(i, maxlight) + 16), count: 4,",
    mustMove: ["flickerFloor", "flickerBelowItsFloor", "flickersBrighterThanTheirRoom"],
    mustHold: ["flickerCeiling", "lightThinkers", "glowVisited"],
  },
  "lights-recorded-by-clearing-alone": {
    why: "the spawn recorded by clearing the sector's special and nothing else, which is what the "
      + "original does and what this port cannot do -- the parsed level is shared between worlds "
      + "and with the renderer, and `spawnSectorSpecials` has already cleared every light special "
      + "by the time the spawner runs. Not one light in any world, and nothing raised.",
    find: "    const { lightKind } = sec;",
    with: "    const lightKind = LIGHT_SPAWNING_SPECIALS.includes(sec.special)\n"
      + "      ? sec.special : undefined;",
    mustMove: ["firstWorldLights", "secondWorldLights", "lightThinkers", "slowStrobePeriod",
      "fastStrobePeriod", "slowStrobeSwing", "inSyncStrobes", "inSyncEdgeSets", "flashRunLengths",
      "flashLongestRun", "flashValues", "glowSteps", "glowBounds", "glowVisited",
      "glowsWithARange", "glowsThatCannotMove", "flickerFloor", "flickerCeiling",
      "flickerBelowItsFloor", "flickersBrighterThanTheirRoom", "lightChangesIn200Tics",
      "ticsAwayFromBase"],
    /* `lightKindCensus` HOLDS, and that is the informative half: the census reads `lightKind` off
     * the sector, which `spawnSectorSpecials` still records. So the WAD's eighty light sectors are
     * all still identified and not one of them gets a thinker -- which is what makes this the
     * quietest of the nine. `secondWorldStartedFromBase` holds for the same reason inverted: with
     * no lights at all nothing ever moves a sector off its base, so the restore is unobservable
     * and the reading is 1 in both worlds. */
    mustHold: ["lightKindCensus", "specialsLeftAfterSpawn", "unknownSpecialsAfterSpawn",
      "secondWorldStartedFromBase"],
  },
  "lights-start-where-the-last-world-left-them": {
    why: "the base light not restored at spawn, so a second world off one level inherits wherever "
      + "the first world's flicker stopped. Every room is individually plausible and no two runs "
      + "of the same map agree.",
    find: "    sec.light = sec.baseLight;",
    with: "",
    mustMove: ["secondWorldStartedFromBase"],
    mustHold: ["lightThinkers", "firstWorldLights", "secondWorldLights", "ticsAwayFromBase"],
  },
  "lights-in-the-thinker-list": {
    why: "the lights counted in `runTic`'s return, as they would be if they sat in Doom's one "
      + "thinker list. That return is the only instrument that answers \"has this special "
      + "finished\", and a light never finishes -- so every loop asking it runs to its own cap "
      + "and a stair reports 3,000 tics to build rather than 160. Nothing throws and every light "
      + "is still correct.",
    find: "  world.lights = lightThinkers(world);",
    with: "  world.thinkers.push(...lightThinkers(world));",
    /* The first four are the defect; the twenty-one after them are the patch's side effect, since
     * every light reading is taken off `world.lights` and this leaves it empty. Declared anyway,
     * because a control that moves a reading it did not name is a control nobody can price. */
    mustMove: ["doorThinkersLeft", "liftWaitingAtTheBottom", "stairTics", "rtncTics",
      "lightThinkers", "slowStrobePeriod", "fastStrobePeriod", "slowStrobeSwing",
      "inSyncStrobes", "inSyncEdgeSets", "flashRunLengths", "flashLongestRun", "flashValues",
      "glowSteps", "glowBounds", "glowVisited", "glowsWithARange", "glowsThatCannotMove",
      "flickerFloor", "flickerCeiling", "flickerBelowItsFloor", "flickersBrighterThanTheirRoom",
      "firstWorldLights", "secondWorldLights", "ticsAwayFromBase"],
    /* `doorOpenTics` HOLDS and `lightChangesIn200Tics` holds at 8,404 -- the door clause reads a
     * HEIGHT and the lights still tick, in the thinkers loop. So the damage is confined to the
     * clauses that ask whether a special has finished, which is the informative half. */
    mustHold: ["doorOpenTics", "lightChangesIn200Tics", "specialsLeftAfterSpawn",
      "lightKindCensus"],
  },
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
    /* Repointed: 435 split this expression in two so a `closeWaitOpen` door reopens to the ceiling
     * it closed from, and the old one-line needle matched nothing. The rig REFUSED the run rather
     * than patching nothing (exit 4), so no reading was taken over an unpatched tree -- which is
     * what a needle-count gate is for. */
    find: "    : lowestCeilingSurrounding(level, world.secLines, secIndex) - 4;",
    with: "    : sec.ceil;",
    mustMove: ["doorPeak", "doorOpenTics", "doorSectorHeadroomOpen"],
    mustHold: ["liftBottom", "lockedRefused", "onceSecond"],
  },
  "never-spent": {
    why: "a one-shot line is never marked spent, so a switch fires for ever",
    /* The leading newline is load-bearing: the teleport branch carries the same statement one
     * indent deeper (416), and the needle without it is a substring of BOTH lines, which the gate
     * above refuses as two matches. */
    find: "\n  if (row.once) world.spent.add(lineIndex);",
    with: "\n  if (false) world.spent.add(lineIndex);",
    mustMove: ["onceSecond"],
    mustHold: ["doorPeak", "liftBottom", "lockedRefused", "selfDoorsCorrect",
      "teleportsFired", "w1TeleportSpentOnFailure"],
  },
  /* The exit switch as it shipped: it fires, it spends itself, and it does not move (473).
   *
   * A SEPARATE control from `never-spent`, and the pair is the point: that one makes a one-shot
   * fire for ever, this one makes the one-shot consume itself with no mark on the wall. Both leave
   * a reader pressing a wall that does nothing, and only `exitSwitchesChanged` tells them apart.
   *
   * `exitSwitchesArt` MUST HOLD at 10, which is the clause this control exists to make honest: the
   * census counts lines that CARRY switch art, and removing the texture change cannot remove the
   * art. A control that moved both numbers would be consistent with the function having been
   * deleted. */
  "exit-switch-never-presses": {
    why: "the exit's `P_ChangeSwitchTexture` removed, which is the world that shipped: the switch "
      + "at the end of every map fires, marks itself spent, and never shows a pressed texture, so "
      + "a reader presses it once, sees nothing, and can never press it again (473)",
    find: "    pressSwitch(world, lineIndex, row);\n    return { fired: true, verb: \"exit\" };",
    with: "    return { fired: true, verb: \"exit\" };",
    mustMove: ["switchesChanged", "switchesChangedToTheirPartner", "exitSwitchesChanged"],
    mustHold: ["switchesCarryingArt", "exitSwitchesArt", "onceSecond", "doorPeak", "liftBottom",
      "lockedRefused"],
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
    /* The needle must span the line AFTER it: `sec.special = 0;` alone matches twice since 425,
     * the floor-change special clearing its own sector with the same statement at the same
     * indent. Two matches refuses the run, which is the right failure (430). */
    find: "      sec.special = 0;\n      world.secrets += 1;",
    with: "      void sec;\n      world.secrets += 1;",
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
  /* ---- the teleporters (416) ---- */
  "teleport-ignores-the-side": {
    why: "`EV_Teleport`'s \"Don't teleport if hit back of line, so you can get out of teleporter\" "
      + "dropped (`p_telept.c:68-70`). Every pad becomes a trap: a reader arrives, steps off, and "
      + "is sent straight back, for ever. All 31 of the episode's teleporters fire from either "
      + "side, and nothing is raised anywhere",
    find: "  if (side === 1) return { fired: false, why: \"back-side\" };",
    with: "  void side;",
    mustMove: ["teleportBackSideFired"],
    mustHold: ["teleportsFired", "teleportRefusedToPlayer", "teleportOnTheMarker",
      "teleportReaction", "monsterSteppedThrough", "doorPeak"],
  },
  "teleport-keeps-the-momentum": {
    why: "`thing->momx = thing->momy = thing->momz = 0;` dropped, so a thing arrives still "
      + "travelling at the speed it left. A player who teleported mid-stride walks off the pad on "
      + "the tic they land, which over a pad in a corner is a wall and over one on a ledge is a "
      + "fall -- and the 18 tics of enforced stillness make it look deliberate",
    find: "      thing.momx = 0;\n      thing.momy = 0;",
    with: "      void thing;",
    mustMove: ["teleportMomentumGone"],
    mustHold: ["teleportOnTheMarker", "teleportReaction", "teleportStillTics",
      "teleportsFired", "playerStomped"],
  },
  "teleport-no-stillness": {
    why: "`if (thing->player) thing->reactiontime = 18;` dropped (`p_telept.c:118-119`). The "
      + "arrival is the same picture either way -- the difference is 18 tics of a held key the "
      + "original refuses, which is half a second of walking a reader did not ask for and cannot "
      + "see the cause of",
    find: "      if (thing === world.player) thing.reaction = 18;",
    with: "      void world;",
    mustMove: ["teleportReaction", "teleportStillTics"],
    mustHold: ["teleportOnTheMarker", "teleportMomentumGone", "teleportThrustAfterwards",
      "teleportsFired", "teleportBackSideFired"],
  },
  "monsters-stomp-too": {
    why: "`PIT_StompThing`'s \"monsters don't stomp things except on boss level\" applied to every "
      + "actor (`p_map.c:100-102`), so a monster teleporting onto an occupied pad kills whatever "
      + "is standing there. Episode one is maps 1-9 and the exemption is map 30's alone, so this "
      + "is a monster killing a monster for 10,000 in a world where that cannot happen",
    find: "    if (thing !== world.player) return { ok: false, why: \"occupied\", stomped: 0 };",
    with: "    void world;",
    mustMove: ["teleportsTookAMonster", "teleportMonsterFoundThePadOccupied",
      "monsterRefusedTheOccupiedPad", "monsterStayedPut", "occupantSurvivedAMonster"],
    mustHold: ["playerStomped", "stompKilled", "teleportsFired", "teleportOnTheMarker"],
  },
  "monster-only-takes-a-player": {
    why: "the `if (!thing->player)` guard on 125 and 126 dropped (`p_spec.c:766-772`, `:934-938`), "
      + "so a reader standing on a monster teleporter is sent through it. Eight such lines in the "
      + "episode, and the destination is wherever the level wanted its monsters -- which on E1M7 "
      + "is behind the bars",
    find: "    if (row.monsterOnly && !(actor && actor.monster)) {",
    with: "    if (false) {",
    mustMove: ["teleportRefusedToPlayer", "teleportTookAPlayerThroughAMonsterLine"],
    mustHold: ["teleportsFired", "teleportsTookAMonster", "teleportBackSideFired",
      "teleportOnTheMarker", "monsterSteppedThrough", "teleportReaction"],
  },
  "monsters-never-cross": {
    why: "the tree before 416: `P_TryMove`'s crossing is the player's only, so nothing fires a "
      + "walk-over special on a monster's behalf. The four 125s and four 126s of this episode are "
      + "then rows no code path can reach, and every OTHER clause here holds -- they all call "
      + "`fireLine` directly, which is exactly the shape a reader cannot see",
    find: "    crossLines(world, mo, ox, oy, mo.x, mo.y);",
    with: "    void ox;",
    /* `monsterStepRefused` is deliberately NOT here: it counts steps the MOVER refused, which is
     * a reading about `tryMove` and not about the crossing, so it holds at 3 in both worlds. It
     * was declared as moving at first, and the gate refused the run -- which is the gate doing its
     * job on a declaration drawn from the clause rather than from the measurement. */
    mustMove: ["monsterSteppedThrough"],
    mustHold: ["monsterStepRefused", "teleportsTookAMonster", "teleportsFired",
      "monsterStepsOntoATeleporter", "monsterDoorsOpened", "teleportOnTheMarker"],
  },
  "teleport-ignores-the-tag": {
    why: "the destination marker found anywhere on the map rather than in the sector the line's "
      + "tag names (`p_telept.c:88-92`), so every teleporter on a map sends a thing to the same "
      + "pad. E1M4 has 15 of them. The teleport still fires, the reader still moves, and the "
      + "arrival is a place the level meant for a different line -- which is the shape neither a "
      + "screenshot nor a count of teleports can tell from a correct one",
    find: "      if (sectorAt(level, th.x, th.y) !== i) continue;",
    with: "      void i;",
    mustMove: ["teleportOnTheMarker", "teleportFacesTheMarker", "teleportStandsOnTheFloor",
      "monsterSteppedThrough", "teleportsTookAMonster", "teleportMonsterFoundThePadOccupied",
      "playerStomped", "stompKilled", "stompCounted", "monsterRefusedTheOccupiedPad",
      "monsterStayedPut"],
    /* `w1TeleportFailedWithNoDestination` holds, and the reason is the mechanism: the OUTER loop
     * over sectors carrying the tag is untouched, so a tag no sector carries still finds nothing.
     * Declaring it as moving was reading the control off its own prose. */
    mustHold: ["w1TeleportFailedWithNoDestination", "w1TeleportSpentOnFailure", "teleportLines",
      "teleportDestinationsFound", "teleportBackSideFired", "teleportReaction", "teleportsFired",
      "doorPeak"],
  },
  /* ---- the crush result (417) ---- */
  "no-crush-test": {
    why: "the tree before 417: `T_MovePlane` has no `crushed` result, so a plane never asks "
      + "whether "
      + "anything is standing in it. A closing door passes through the reader and seals them into "
      + "the floor at full health, with every height in the sector consistent and nothing raised "
      + "anywhere -- which is why no clause in this file caught it for the whole milestone",
    find: "  if (!changeSector(world, secIndex)) return r.done ? PLANE.PASTDEST : PLANE.OK;",
    with: "  if (true) return r.done ? PLANE.PASTDEST : PLANE.OK;",
    mustMove: ["doorLowestGapOverAPlayer", "doorsReopenedOverAPlayer", "closeDoorGapOverAPlayer",
      "liftPeakGapUnderTheCeiling", "liftsRetreated", "corpseFlattened"],
    /* `playerSurvivedTheDoor` HOLDS, and that is the finding rather than an omission: without a
     * crusher there is no crush damage anywhere in this engine, so the reader is not hurt -- they
     * are sealed. A clause reading health alone would be green in both worlds. */
    mustHold: ["playerSurvivedTheDoor", "playerSurvivedTheCloseDoor", "playerSurvivedTheLift",
      "doorOpenBeforeTheBlock", "closeDoorFired", "doorPeak", "liftBottom", "teleportsFired"],
  },
  "box-selects-nothing": {
    why: "the defect this shipped with for one measurement: `secLines` is a Map and the sector box "
      + "read it with brackets, so every bound was Infinity and the selection was EMPTY. `nofit` "
      + "was false on every tic and the whole mechanism reported the same green as a working one. "
      + "Caught by measuring the door before a clause existed, and by nothing else",
    /* The needle carries the line after it, because `floodSound` has the identical loop header
     * (`src/bin/doom.mjs:4207`) and the gate refuses a needle that matches twice. */
    find: "  for (const li of world.secLines.get(secIndex) || []) {\n"
      + "    const L = level.lines[li];\n    for (const v of [L.v1, L.v2]) {",
    with: "  for (const li of world.secLines[secIndex] || []) {\n"
      + "    const L = level.lines[li];\n    for (const v of [L.v1, L.v2]) {",
    mustMove: ["doorLowestGapOverAPlayer", "doorsReopenedOverAPlayer", "closeDoorGapOverAPlayer",
      "liftPeakGapUnderTheCeiling", "liftsRetreated", "corpseFlattened"],
    mustHold: ["playerSurvivedTheDoor", "doorOpenBeforeTheBlock", "closeDoorFired", "doorPeak",
      "liftBottom", "teleportsFired"],
  },
  "close-doors-reopen-too": {
    why: "`T_VerticalDoor`'s \"DO NOT GO BACK UP!\" dropped (`p_doors.c:153-156`), so a door a map "
      + "closes deliberately bounces off the reader instead. The two kinds are one line apart and "
      + "the behaviour is opposite, which is why the reopen is asserted on one and refused on the "
      + "other rather than once",
    find: "        if (this.kind !== \"close\") {",
    with: "        if (true) {",
    mustMove: ["closeDoorReopened", "closeDoorStillTrying"],
    mustHold: ["doorsReopenedOverAPlayer", "doorLowestGapOverAPlayer",
      "liftsRetreated", "corpseFlattened", "doorPeak"],
  },
  "corpse-holds-the-door": {
    why: "\"crunch bodies to giblets\" dropped (`p_map.c:1268-1277`), so a dead monster in a "
      + "doorway is counted as an obstruction and holds the door open for ever. The same `nofit` "
      + "saves a live reader, so one clause cannot check both: a tree that flattens nothing is "
      + "indistinguishable from a correct one wherever nothing has died",
    /* The needle is the WHOLE branch and not the three field writes inside it: leaving the
     * `continue` in place skips the corpse anyway, so `nofit` stays false, the door still shuts,
     * and the control moved one reading over a world it had not built. */
    find: "    if (th.health <= 0) {",
    with: "    if (false) {",
    mustMove: ["corpseFlattened", "doorShutOverACorpse", "doorsReopenedOverACorpse"],
    mustHold: ["doorsReopenedOverAPlayer", "doorLowestGapOverAPlayer", "closeDoorReopened",
      "liftsRetreated", "corpseInTheDoorway", "doorPeak"],
  },
  /* THE TREE AS IT SHIPPED: a `stairs` row was one `raiseBy` on each tagged sector, so E1M3's
   * staircase was a single 8-unit lip and the rest of the map was unreachable. Only the FIRST
   * sector carries the tag, which is why "one step" and "one tagged sector" look the same. */
  "stairs-are-one-step": {
    why: "the stair chain stops after the first step, as it did before `EV_BuildStairs` was "
      + "transcribed: E1M3's staircase is one 8-unit lip and nothing beyond it can be reached",
    find: "      if (next < 0) break;",
    with: "      if (true) break;",
    mustMove: ["stairStepsBuilt", "stairTargets", "stairRisers", "stairFinalFloors", "stairTics"],
    mustHold: ["stairLineFound", "stairFired", "stairFloorPics", "doorTarget", "liftReturned"],
  },
  /* The cumulative height dropped: five real steps, all rising to the same place. A clause
   * counting steps passes over this, which is why the targets are a string. */
  "stairs-share-one-height": {
    why: "every step of the staircase rises to the FIRST step's height, so five sectors come up "
      + "level with each other and the staircase is a platform (`p_floor.c:524` drops `height`)",
    find: "        height += step;",
    with: "        void step;",
    mustMove: ["stairTargets", "stairRisers", "stairFinalFloors", "stairTics"],
    mustHold: ["stairStepsBuilt", "stairLineFound", "stairFired", "stairFloorPics"],
  },
  /* The chain linked by geometry alone. `EV_BuildStairs` requires the next sector's `floorpic` to
   * match the first step's, and that is what makes a staircase stop where the mapper
   * meant it to. */
  "stairs-ignore-the-texture": {
    why: "the stair chain accepts the next sector whatever its floor texture, where "
      + "`EV_BuildStairs` requires it to match the first step's (`p_floor.c:521`), so a staircase "
      + "runs on into whatever room shares a two-sided line with its top step",
    find: "        if (level.sectors[back].floorPic !== texture) continue;",
    with: "        if (false) continue;",
    /* `stairTics` HOLDS, measured, and the reason is worth keeping: the two extra steps this world
     * builds rise 8 and 0 above their own floors, so the longest travel on the staircase is still
     * the fifth step's 40 units and the whole thing still settles in 160 tics. A clause timing a
     * staircase cannot see a staircase that is two steps too long. */
    mustMove: ["stairFloorPics", "stairStepsBuilt", "stairTargets", "stairRisers",
      "stairFinalFloors"],
    mustHold: ["stairLineFound", "stairFired", "stairTics"],
  },
  /* The speed the port defaulted to. `build8` is `FLOORSPEED/4`, so this is four times too fast and
   * nothing about the finished geometry says so -- only the tic count does. */
  "stairs-at-floor-speed": {
    why: "a build8 staircase rises at `FLOORSPEED` instead of `FLOORSPEED/4` (`p_floor.c:492`), "
      + "which is four times too fast and leaves every arrival height correct",
    find: "const STAIR_SPEED = Object.freeze({ 8: FLOORSPEED / 4, 16: FLOORSPEED * 4 });",
    with: "const STAIR_SPEED = Object.freeze({ 8: FLOORSPEED, 16: FLOORSPEED * 4 });",
    mustMove: ["stairTics"],
    mustHold: ["stairStepsBuilt", "stairTargets", "stairRisers", "stairFinalFloors",
      "stairFloorPics", "stairLineFound", "stairFired"],
  },
  /* THE TREE AS IT SHIPPED: no texture in this port ever changed, so a player had no way to tell a
   * switch they had thrown from one they had not. */
  "switches-never-change": {
    why: "a pressed switch keeps its unpressed texture, as every switch in the game did before "
      + "`P_ChangeSwitchTexture` was transcribed (`p_switch.c:200-263`)",
    /* The needle moved at 424, when `TRIG.SHOOT` joined the guard -- `P_ShootSpecialLine` calls
     * `P_ChangeSwitchTexture` for all three of its specials (430). */
    find: "  if ((row.trig !== TRIG.USE && row.trig !== TRIG.SHOOT) || row.target === \"self\")",
    with: "  if (true)",
    mustMove: ["switchesChanged", "switchesChangedToTheirPartner",
      "repeatableSwitchesCarryingArt", "repeatableSwitchesReset", "oneShotSwitchPressed"],
    mustHold: ["switchesCarryingArt", "repeatableSwitchesResetEarly", "oneShotSwitchFound",
      "oneShotSwitchStayedPressed", "stairStepsBuilt", "doorTarget"],
  },
  /* `switchlist[i^1]` works in both directions off one table, and episode one needs it to: several
   * lines carry an SW2 name as their UNPRESSED art. */
  "switch-pairs-are-one-way": {
    why: "the switch table maps SW1 to SW2 and not back, so a line whose unpressed art is already "
      + "an SW2 name matches nothing and stays as it is -- `switchlist[i^1]` reads both ways",
    find: "  SWITCH_PAIRS.flatMap(([a, b]) => [[a, b], [b, a]])));",
    with: "  SWITCH_PAIRS.flatMap(([a, b]) => [[a, b]])));",
    mustMove: ["switchesCarryingArt", "switchesChanged", "switchesChangedToTheirPartner"],
    mustHold: ["oneShotSwitchFound", "stairStepsBuilt"],
  },
  "button-never-expires": {
    why: "a repeatable switch's button never runs out, so an SR switch stays pressed like an S1 "
      + "and a player cannot see that it may be used again (`p_spec.h:247`)",
    find: "          if (this.timer > 0) return false;",
    with: "          if (true) return false;",
    mustMove: ["repeatableSwitchesReset"],
    mustHold: ["switchesCarryingArt", "switchesChanged", "switchesChangedToTheirPartner",
      "repeatableSwitchesCarryingArt", "repeatableSwitchesResetEarly", "oneShotSwitchPressed",
      "oneShotSwitchStayedPressed"],
  },
  "button-resets-at-once": {
    why: "a repeatable switch's button expires on the next tic instead of after BUTTONTIME, so the "
      + "switch flashes rather than showing as pressed -- the early edge of the threshold",
    find: "        verb: \"button\", sector: -1, line: lineIndex, slot, texture: was, "
      + "timer: BUTTONTIME,",
    with: "        verb: \"button\", sector: -1, line: lineIndex, slot, texture: was, timer: 1,",
    mustMove: ["repeatableSwitchesResetEarly"],
    mustHold: ["switchesCarryingArt", "switchesChanged", "switchesChangedToTheirPartner",
      "repeatableSwitchesCarryingArt", "repeatableSwitchesReset", "oneShotSwitchPressed"],
  },
  /* THE TREE AS IT SHIPPED: no line special was reachable by a bullet, so E1M9's four switches
   * could not be thrown by any means and the map could not be finished. */
  "shoot-lines-are-dead": {
    why: "a bullet reaching a line fires nothing, as it did before `P_ShootSpecialLine` was "
      + "transcribed (`p_spec.c:1264-1302`): E1M9's four switches cannot be thrown at all",
    find: "      shootSpecialLine(world, it.line, from);",
    with: "      void it;",
    mustMove: ["shootLinesFired", "shootLinesFrontTexChanged"],
    mustHold: ["shootLinesInTheEpisode", "shootLinesReached", "shootLinesCarryingArt",
      "monsterFired46", "monsterFired24", "playerFired24", "switchesChanged"],
  },
  /* The allowlist emptied. `P_ShootSpecialLine`'s non-player switch has ONE case, and a monster
   * that can fire nothing is as wrong as one that can fire everything. */
  "monsters-shoot-nothing": {
    why: "`P_ShootSpecialLine`'s non-player allowlist is empty, so a monster's bullet fires no "
      + "line special at all where the original lets it fire 46 (`p_spec.c:1271-1283`)",
    find: "const MONSTER_SHOOTABLE = Object.freeze(new Set([46]));",
    with: "const MONSTER_SHOOTABLE = Object.freeze(new Set([]));",
    mustMove: ["monsterFired46"],
    mustHold: ["monsterFired24", "playerFired24", "shootLinesFired", "shootLinesReached",
      "shootLinesFrontTexChanged"],
  },
  /* The allowlist widened to every shoot special. A monster opening a raise-floor switch by
   * accident is the defect in the other direction. */
  "monsters-shoot-anything": {
    why: "the non-player allowlist is not consulted, so a monster's bullet fires 24 as well as 46 "
      + "-- `P_ShootSpecialLine`'s default for a non-player is a refusal",
    find: "  if (!isPlayer && !MONSTER_SHOOTABLE.has(L.special)) {",
    with: "  if (false) {",
    mustMove: ["monsterFired24", "monsterRefusedAtTheAllowlist"],
    mustHold: ["monsterFired46", "playerFired24", "shootLinesFired", "shootLinesReached"],
  },
  /* `raiseFloor`'s clamp to the sector's own ceiling (`p_floor.c:377-379`). Without it a floor
   * whose lowest surrounding ceiling is higher than its own rises THROUGH its ceiling, and nothing
   * refuses it: `movePlane` is asked for a height, not for a sanity. */
  "raise-floor-past-its-ceiling": {
    why: "a raiseFloor target is the lowest surrounding ceiling with no clamp to the sector's own, "
      + "so such a floor rises through its ceiling and the room becomes a solid block",
    find: "      target = Math.min(lowestCeilingSurrounding(level, secLines, secIndex),\n"
      + "        level.sectors[secIndex].ceil);",
    with: "      target = lowestCeilingSurrounding(level, secLines, secIndex);",
    mustMove: ["raiseFloorTargetsOverTheirCeiling"],
    mustHold: ["raiseFloorCandidates", "playerFired24", "monsterFired46", "monsterFired24",
      "shootLinesFired", "shootLinesReached"],
  },
  /* THE TREE AS IT SHIPPED for special 22: a plain floor raise at a floor's full speed, with no
   * texture copy and no clearing of the sector special -- so a player raised the nukage pit and
   * went on taking damage standing on it. */
  "rtnc-is-a-floor-raise": {
    why: "special 22 is a `raiseToNextHigher` FLOOR again instead of a "
      + "`raiseToNearestAndChange` PLAT, so E1M6's nukage pit comes up still wearing NUKAGE1 and "
      + "still carrying sector special 7",
    find: "  22:   plat(\"raiseToNearestAndChange\", TRIG.WALK, \"tag\", true, "
      + "{ speed: PLATSPEED / 2 }),",
    with: "  22:   floor(\"raiseToNextHigher\", TRIG.WALK, \"tag\", true),",
    /* `rtncDisarmed` HOLDS at 2, measured, and the reason is a compensation worth keeping. Each
     * line is fired in its OWN fresh world, and E1M6's line 1530 (special 20) shares tag 1 with
     * the demoted 22. So in 1530's world the nukage pit is still at -128 with special 7, and 1530
     * raises and disarms it -- the disarm that 22 was doing moves to another line rather than
     * disappearing. A clause counting disarms cannot see this world. */
    mustMove: ["rtncLines", "rtncFired", "rtncSectorsRaised", "rtncFinalPics",
      "rtncFinalSpecials", "rtncTics", "rtncRetextured"],
    mustHold: ["rtncDisarmed", "shootLinesFired", "stairStepsBuilt", "switchesChanged"],
  },
  /* The damage left on. `sec->special = 0` is the one line that makes this special worth having. */
  "rtnc-keeps-the-damage": {
    why: "a raised floor keeps its sector special, so a nukage pit raised to a walkway goes on "
      + "damaging the player standing on it -- `p_plats.c:192` drops "
      + "`NO MORE DAMAGE, IF APPLICABLE`",
    find: "    if (sec.special) {\n      sec.special = 0;\n      "
      + "world.stats.floorsDisarmed += 1;\n    }",
    with: "    if (false) { sec.special = 0; }",
    mustMove: ["rtncFinalSpecials", "rtncDisarmed"],
    mustHold: ["rtncLines", "rtncFired", "rtncSectorsRaised", "rtncFinalPics", "rtncTics",
      "rtncRetextured"],
  },
  /* The texture taken from the wrong sector. `sides[line->sidenum[0]].sector` is the ACTIVATING
   * LINE's front sector, which is how a mapper chooses the texture; the destination neighbour is
   * the plausible wrong reading. */
  "rtnc-takes-the-back-texture": {
    why: "the raised floor's new texture is copied from the line's BACK sector instead of its "
      + "front (`p_plats.c:187`), so the floor comes up wearing whatever is on the other side",
    find: "        sec.floorPic = level.sectors[level.sides[L.right].sector].floorPic;",
    with: "        sec.floorPic = level.sectors[level.sides[L.left >= 0 ? L.left : L.right]"
      + ".sector].floorPic;",
    mustMove: ["rtncFinalPics"],
    mustHold: ["rtncLines", "rtncFired", "rtncSectorsRaised", "rtncFinalSpecials", "rtncTics",
      "rtncRetextured", "rtncDisarmed"],
  },
  "rtnc-at-full-plat-speed": {
    why: "the floor rises at a lift's full speed instead of `PLATSPEED/2` (`p_plats.c:186`), which "
      + "is twice too fast and leaves every arrival height and texture correct",
    find: "  20:   plat(\"raiseToNearestAndChange\", TRIG.USE, \"tag\", true, "
      + "{ speed: PLATSPEED / 2 }),",
    with: "  20:   plat(\"raiseToNearestAndChange\", TRIG.USE, \"tag\", true, "
      + "{ speed: PLATSPEED }),",
    mustMove: ["rtncTics"],
    mustHold: ["rtncLines", "rtncFired", "rtncSectorsRaised", "rtncFinalPics",
      "rtncFinalSpecials", "rtncRetextured", "rtncDisarmed"],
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
