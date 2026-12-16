// Do the monsters behave, and can a player fight back?
//
//   node bench/m37-doom/fight.mjs
//   node bench/m37-doom/fight.mjs --controls
//   node bench/m37-doom/fight.mjs --control no-sight-check
//
// Every failure in this file is a quiet one, and three of them draw a correct picture.
//
// A monster whose state machine does not run is drawn on frame `A` for ever, which is a still
// photograph of a monster and is exactly what shipped before this section existed. A monster that
// wakes through walls plays identically in an open room and is only wrong in a corridor. A shot
// that resolves the thing before the wall hits through a closed door whenever the monster is
// nearer than the door is far -- which, in the room a tester stands in, it usually is not.
//
// So the clauses here assert POSITION and HEALTH rather than that a handler ran, the sight ones
// are asked from behind as well as in front, and the wall clause puts a door between the player
// and the thing rather than measuring in the open.

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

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

const raw = new Uint8Array(fs.readFileSync(WAD));

function readingsOf(mod) {
  const wad = mod.parseWad(raw);
  const out = {};

  /* **`world.mobjs` is not a list of monsters.** It became a list of MOBJS at 415, when the
   * exploding barrel stopped being scenery and started being a shootable thing with a death chain
   * -- which is what Doom's own thinker list is. Every clause here whose subject is a monster
   * therefore asks for one: two went red at once over a correct engine, the slope sweep because a
   * 42-tall barrel is not a 56-tall imp, and the behind-the-back clause because a barrel never
   * wakes. The splash sweep deliberately does NOT filter -- a blast hits a barrel. */
  const monstersOf = (world) => world.mobjs.filter((x) => x.monster);

  const fresh = () => {
    const lvl = mod.readLevel(wad, "E1M1");
    const w = mod.makeWorld(lvl);
    const p = mod.spawnPlayer(lvl);
    w.player = p;
    return { lvl, w, p };
  };

  /* A monster the player can SEE, and the spot to stand in to see it.
   *
   * "Nearest" is not good enough and the difference is the point: a monster 1,026 units away
   * through a wall is nearest, and a clause about shooting it then measures the wall. Three
   * clauses here passed over exactly that before walls blocked anything, and went red the moment
   * they did -- which is the loose fixture being found by the strict code rather than the other
   * way round. So the spot is chosen by asking `sightBetween`, at a distance short enough that a
   * missile monster will fire rather than close. */
  const facing = (ctx, back = false) => {
    for (const mo of monstersOf(ctx.w)) {
      for (const away of [80, 120, 160, 220]) {
        const dir = back ? mo.angle + Math.PI : mo.angle;
        const x = mo.x + Math.cos(dir) * away;
        const y = mo.y + Math.sin(dir) * away;
        if (!mod.sightBetween(ctx.lvl, mo.x, mo.y, x, y)) continue;
        ctx.p.x = x;
        ctx.p.y = y;
        // `tryMove` sets `sector` on every move, so a teleporting fixture owes the same (444).
        ctx.p.sector = mod.sectorAt(ctx.lvl, x, y);
        /* ...and it sets `z`, `floorZ` and `ceilZ`, which this did not. The player therefore stood
         * at the SPAWN's floor height wherever it was put: on E1M1, z 0 inside a sector whose floor
         * is 176, with the monster's feet 192 up. Nothing could see it while a hitscan had no `z`.
         * The moment one did, the shot was 156 units below the target at 80 units' range -- a slope
         * of 1.95 against an aim window of 0.625 -- and three clauses about KILLING went red over a
         * correct engine (412). A fixture that moves a thing owes every field the mover writes. */
        const pos = mod.checkPosition(ctx.lvl, ctx.p, x, y, ctx.w);
        if (pos) { ctx.p.floorZ = pos.floorZ; ctx.p.ceilZ = pos.ceilZ; ctx.p.z = pos.floorZ; }
        ctx.p.angle = Math.atan2(mo.y - y, mo.x - x);
        return mo;
      }
    }
    return null;
  };

  /* ---- how many monsters a skill places ------------------------------------------------------
   *
   * `P_SpawnMapThing` skips a thing whose skill bit is clear and any thing that is multiplayer
   * only, and this had NEITHER filter -- so every monster the map defines spawned at once: the
   * easy set, the normal set and the hard set together, which is more than any difficulty has. A
   * reader asked whether Doom is really this hard. Measured on E1M1: 53 spawned where Hurt Me
   * Plenty places 29, and 7 of the 53 appear on no skill at all.
   *
   * The clause is a MONOTONIC ordering rather than three magic numbers, because the counts are the
   * map's and a different WAD has different ones -- what must hold is that a harder skill never
   * places fewer monsters, and that the default is neither the easiest nor the hardest.
   */
  {
    const lvl2 = mod.readLevel(wad, "E1M1");
    const perSkill = [mod.SKILL.BABY, mod.SKILL.EASY, mod.SKILL.MEDIUM, mod.SKILL.HARD,
      mod.SKILL.NIGHTMARE].map((s) => mod.spawnMobjs(lvl2, s).length);
    out.perSkill = perSkill.join(",");
    out.skillRises = perSkill.every((n, i) => i === 0 || n >= perSkill[i - 1]) ? 1 : 0;
    out.defaultIsMiddling =
      perSkill[mod.SKILL_DEFAULT] > perSkill[0] && perSkill[mod.SKILL_DEFAULT] < perSkill[4]
        ? 1 : 0;
    // ...and every spawned thing passes the filter the engine would have applied.
    const spawned = mod.spawnMobjs(lvl2, mod.SKILL_DEFAULT);
    out.allSpawnedAppear = spawned.every(
      (mo) => mod.thingAppears(lvl2.things[mo.index], mod.SKILL_DEFAULT)) ? 1 : 0;
    // A multiplayer-only thing is never placed, whatever the skill.
    const mpThings = lvl2.things.filter((th) => (th.flags & mod.MTF_MULTIPLAYER) !== 0);
    out.mpThingsInMap = mpThings.length;
    out.mpNeverAppears = mpThings.every((th) => !mod.thingAppears(th, mod.SKILL.HARD)) ? 1 : 0;
  }

  /* ---- the state machine runs ---------------------------------------------------------------- */
  {
    const { w } = fresh();
    out.mobjsSpawned = monstersOf(w).length;
    // A standing monster cycles its frames. Reading one monster would be reading one type, so the
    // count is over every monster that has more than one standing frame.
    const cycles = monstersOf(w).filter((m) => m.info.stand.length > 1);
    const before = cycles.map((m) => m.frame).join("");
    for (let i = 0; i < 12; i += 1) mod.runMobjTic(cycles[0]);
    out.standingFrameMoved = cycles.length && cycles[0].frame !== before[0] ? 1 : 0;
    out.cyclingTypes = cycles.length;
    // ...and a death run ends on its last frame and stays there, rather than looping back to
    // standing, which would make a corpse stand up.
    const m = monstersOf(w)[0];
    mod.setPhase(m, mod.MOBJ.DEATH);
    for (let i = 0; i < 400; i += 1) mod.runMobjTic(m);
    out.deadFrame = m.frame;
    out.deadLastFrame = m.info.death[m.info.death.length - 1];
    out.deadHolds = m.tics < 0 ? 1 : 0;
  }

  /* ---- waking, and not waking -- */
  {
    // Put the player right in front of a monster, facing it, with nothing between.
    const a = fresh();
    const m = facing(a);
    out.frontFixtureFound = m ? 1 : 0;
    if (m) mod.doAction(a.w, m, "look");
    out.wakesInFront = m && m.target ? 1 : 0;

    // ...and behind it, which must NOT wake it while it is unhurt. This is the clause a
    // sight-free implementation cannot pass and an open-room test never reaches.
    const b = fresh();
    const n = facing(b, true);
    out.backFixtureFound = n ? 1 : 0;
    if (n) mod.doAction(b.w, n, "look");
    out.ignoresBehind = n && !n.target ? 1 : 0;

    /* A monster shot in the back comes after whatever shot it -- and the MECHANISM is
     * `P_DamageMobj` assigning the target, not `A_Look` seeing further.
     *
     * **The earlier fixture tested an invention.** It subtracted a point of health, nulled the
     * target and ran `A_Look`, which passed only because this port gave `A_Look` all-round sight
     * whenever `mo.health === hp` was false. `A_Look` passes `allaround: false` ALWAYS
     * (`p_enemy.c:626`); the all-round look belongs to `A_Chase`, and a hurt monster's awareness
     * comes from the damage itself (441). So the clause is now two readings, and the second is
     * what makes the first mean anything: the look alone must still FAIL from behind, and the
     * damage must succeed where it failed. */
    const c = fresh();
    const k = facing(c, true);
    out.hurtFixtureFound = k ? 1 : 0;
    if (k) {
      k.target = null;
      mod.doAction(c.w, k, "look");
      out.lookAloneStillMissesTheBack = k.target ? 0 : 1;
      mod.damageMobj(c.w, k, 1, c.p);
      out.hurtSeesBehind = k.target === c.p ? 1 : 0;
    }
  }

  /* ---- chasing ------------------------------------------------------------------------------- */
  {
    const ctx = fresh();
    const { w, p } = ctx;
    const m = monstersOf(w).map((q) => ({ q, d: Math.hypot(q.x - p.x, q.y - p.y) }))
      .sort((a, b) => a.d - b.d)[0].q;
    m.target = p;
    mod.setPhase(m, mod.MOBJ.WALK);
    const d0 = Math.hypot(m.x - p.x, m.y - p.y);
    for (let i = 0; i < 120; i += 1) {
      const act = mod.runMobjTic(m);
      if (act) mod.doAction(w, m, act);
    }
    const d1 = Math.hypot(m.x - p.x, m.y - p.y);
    out.chaseClosed = d1 < d0 ? 1 : 0;
    out.chaseMoved = Math.abs(d1 - d0) > 1 ? 1 : 0;
    /* A monster MOVES in one of eight directions and TURNS on a 22.5-degree grid, which are two
     * facts and used to be read as one. `A_Chase` snaps the angle down to a multiple of 45 and
     * then steps `ANG90/2` towards the direction it wants, so a turning monster sits halfway
     * between two directions for a tic (`p_enemy.c:692-701`).
     *
     * **Asserting the 45-degree grid is what a port that SNAPS passes**, so the pair is read both
     * ways: the angle must be on the 22.5 grid, and it must not always be on the 45 one -- the
     * second clause is the one a snapping implementation fails. The direction itself is still
     * one of eight and is read separately, off `moveDir`. */
    const onGrid = (step) => {
      const r = Math.abs(((m.angle / step) % 1 + 1) % 1);
      return r < 1e-9 || Math.abs(r - 1) < 1e-9;
    };
    out.walksEightDirections = m.moveDir >= 0 && m.moveDir <= 7 ? 1 : 0;
    out.turnsOnTheHalfGrid = onGrid(Math.PI / 8) ? 1 : 0;
    out.offTheFortyFiveGrid = onGrid(Math.PI / 4) ? 0 : 1;
  }

  /* ---- being hit -------------------------------------------------------------------------- */
  {
    const { w, p } = fresh();
    p.health = 100; p.armor = 0; p.armorClass = 0;
    out.unarmoredTook = mod.damagePlayer(w, p, 30).took;
    out.unarmoredHealth = p.health;

    // Class 1 absorbs a third and class 2 a half -- the CLASS and not the quantity.
    const a = fresh();
    a.p.health = 100; a.p.armor = 100; a.p.armorClass = 1;
    const r1 = mod.damagePlayer(a.w, a.p, 30);
    out.green = `${r1.took}/${r1.saved}`;
    const b = fresh();
    b.p.health = 100; b.p.armor = 200; b.p.armorClass = 2;
    const r2 = mod.damagePlayer(b.w, b.p, 30);
    out.blue = `${r2.took}/${r2.saved}`;

    // Running out of armour mid-hit drops the class, so the NEXT hit is unabsorbed.
    const c = fresh();
    c.p.health = 100; c.p.armor = 2; c.p.armorClass = 1;
    mod.damagePlayer(c.w, c.p, 30);
    out.classAfterRunningOut = c.p.armorClass;

    const d = fresh();
    d.p.health = 10;
    out.lethalKills = mod.damagePlayer(d.w, d.p, 50).dead ? 1 : 0;
    out.healthFloor = d.p.health;
  }

  /* ---- shooting back -- */
  {
    const ctx = fresh();
    const { w, p } = ctx;
    p.health = 10000;
    const m = facing(ctx);
    out.shootFixtureFound = m ? 1 : 0;
    out.targetHp = m ? m.health : 0;
    const ammo0 = p.ammo.bull;
    /* The psprite is TICKED between shots, because the state chain is the rate (401). Calling
     * `fireWeapon` in a tight loop answers `refire` for ever once the first shot has started the
     * chain -- `player.fireTics` only drains in `runPsprite` -- so this loop spun with `pulls`
     * stuck at 1 and no bound on the clock could save it. A tic bound beside the pull bound is
     * what makes the loop terminate on a weapon that will not fire at all. */
    let pulls = 0;
    for (let t = 0; t < 2000 && m.health > 0 && pulls < 50; t += 1) {
      if (mod.fireWeapon(w, p).fired) pulls += 1;
      mod.runPsprite(w, p);
    }
    out.pullsToKill = pulls;

    /* **A corpse is walked over.** `P_KillMobj` clears `MF_SOLID` (`p_inter.c:694`), so the thing
     * that was blocking the doorway stops blocking it the moment it dies. This is asserted after a
     * REAL kill rather than by setting the flag: the fact is that DEATH clears it, and a rig that
     * writes `solid = false` itself tests `blockingThing`'s reading and not the death (408). */
    out.killedThingSolid = m.solid === true ? 1 : 0;
    /* **The probe IS the player**, with its position saved and restored. A separate probe object
     * is refused by the player standing beside the corpse -- the player is in Doom's blockmap like
     * anything else -- so the clause read 0 over a correct engine. Walking the real player is also
     * the question the clause is about: can the person who made the corpse step onto it. */
    {
      const reach = m.radius + p.radius;
      const [sx, sy, sz, sf, sc, ss] = [p.x, p.y, p.z, p.floorZ, p.ceilZ, p.sector];
      const [sfl, sdr] = [p.float, p.dropoff];
      p.x = m.x - reach - 64; p.y = m.y;
      /* The player stands on the corpse's OWN floor. Left at the spawn's floor the step rule
       * refuses the probe with `why: "step"` -- a refusal that has nothing to do with the thing
       * test, and one a clause reading only `ok` cannot tell from the refusal it is about. */
      p.float = true; p.dropoff = true; p.z = m.z; p.floorZ = m.z; p.ceilZ = 32768;
      out.corpseStopsBlocking = mod.tryMove(w.level, p, m.x - reach + 4, m.y, w).ok === true
        ? 1 : 0;
      p.x = sx; p.y = sy; p.z = sz; p.floorZ = sf; p.ceilZ = sc; p.sector = ss;
      p.float = sfl; p.dropoff = sdr;
    }
    out.ammoSpent = ammo0 - p.ammo.bull;
    out.targetDiedInDeathPhase = m.phase === mod.MOBJ.DEATH ? 1 : 0;
    out.killCounted = w.stats.killed;

    /* A single shot needs a READY weapon, so the chain the last shot started is run out first.
     * Without this the refusal under test is `refire` and not the one the clause is about -- a
     * clause asking "did it refuse" would still have passed, which is why both assert the reason
     * by name (401). */
    const untilReady = () => {
      for (let t = 0; t < 100 && p.fireTics > 0; t += 1) mod.runPsprite(w, p);
    };

    // A dry gun refuses and spends nothing.
    untilReady();
    p.ammo.bull = 0;
    const dry = mod.fireWeapon(w, p);
    out.dryRefused = dry.fired === false ? 1 : 0;
    out.dryWhy = dry.why;
    out.dryAmmo = p.ammo.bull;

    // The shotgun throws seven pellets for one shell, which is `A_FireShotgun`'s loop.
    p.weapons[3] = true; p.weapon = 3; p.ammo.shel = 4;
    untilReady();
    const sg = mod.fireWeapon(w, p);
    out.shotgunPellets = sg.pellets;
    out.shotgunShellsLeft = p.ammo.shel;
  }

  /* ---- a wall stops a bullet -- */
  {
    // Aim along a direction with a one-sided line close in front, and assert the trace is
    // shortened to it. Measured against the map rather than a fixture: the defect this is about
    // only appears when a thing is NEARER than a wall is far.
    const { w, p } = fresh();
    let shortened = 0, tried = 0;
    for (let i = 0; i < 64; i += 1) {
      const ang = (i / 64) * Math.PI * 2;
      // Slope 0 and damage 0: `P_LineAttack`'s own test trace, fired level.
      const r = mod.lineAttack(w, p, ang, mod.ATTACK_RANGE, 0, 0);
      tried += 1;
      if (r.reach !== undefined && r.reach < mod.ATTACK_RANGE) shortened += 1;
    }
    out.raysTried = tried;
    out.raysHitAWall = shortened;
    out.someRayWasShortened = shortened > 0 ? 1 : 0;

    /* And the clause the ordering is really about: a monster the player CANNOT see, aimed at
     * squarely. `raysHitAWall` does not move when the thing is resolved before the wall -- the
     * ray is still shortened, it is the acceptance test that changes -- so a control on the
     * ordering needs a reading where a thing sits beyond the shortening. Chosen by what the patch
     * changes rather than by what the clause is about. */
    const hidden = monstersOf(w).find((mo) => mo.health > 0
      && !mod.sightBetween(w.level, p.x, p.y, mo.x, mo.y));
    out.hiddenFound = hidden ? 1 : 0;
    if (hidden) {
      const hp0 = hidden.health;
      p.angle = Math.atan2(hidden.y - p.y, hidden.x - p.x);
      mod.lineAttack(w, p, p.angle, mod.ATTACK_RANGE, mod.bulletSlope(w, p).slope, 10);
      out.hiddenSurvived = hidden.health === hp0 ? 1 : 0;
    } else {
      out.hiddenSurvived = 0;
    }
  }

  /* ---- a splash -------------------------------------------------------------------------------
   *
   * `P_RadiusAttack` and `PIT_RadiusAttack` (`p_map.c:1164-1216`). `splash: 128` sat on the
   * rocket's row and nothing read it, so a rocket was a bullet that took a while to arrive: a
   * direct hit hurt and a shot into a crowd's feet did nothing (414).
   *
   * The falloff is read at five distances rather than asserted at one, because `damage - dist` with
   * the radius as the range has no constant in it anywhere -- any wrong reading of it is a
   * different straight line, and one point cannot tell two lines apart.
   *
   * The DIAGONAL is the clause that names the mechanism. Doom's distance here is Chebyshev --
   * `dist = dx>dy ? dx : dy` -- so the blast is a square. A thing 90 units out on both axes is 90
   * away by that measure and 127 by Euclid, which is 38 damage against 1.
   */
  {
    const { w } = fresh();
    const t = monstersOf(w).find((mo) => mo.health > 0);
    /* A bomb spot with the rocket's own extent, built from the missile row rather than invented.
     *
     * `z` and `sector` are ARGUMENTS and not `t`'s: `PIT_RadiusAttack` ends in `P_CheckSight`, so a
     * spot carrying the wrong height is a spot with the wrong sight line. Fixed at `t`'s they made
     * two of eight pairs on E1M1 disagree with their own sight test -- a fixture error that reads
     * exactly like a blast going round a corner. */
    const spotAt = (x, y, z = t.z, sector = t.sector) => ({ x, y, z, height: 8, radius: 11,
      sector, health: 1, phase: 0, type: -1 });
    const tookAt = (x, y) => {
      t.health = 10000;
      const before = t.health;
      mod.radiusAttack(w, spotAt(x, y), null, 128);
      return before - t.health;
    };
    // Along one axis, at the thing's own edge: the radius comes off the distance, so these are
    // measured from `t.radius` out.
    out.splashAt0 = tookAt(t.x + t.radius, t.y);
    out.splashAt32 = tookAt(t.x + 32 + t.radius, t.y);
    out.splashAt64 = tookAt(t.x + 64 + t.radius, t.y);
    out.splashAt127 = tookAt(t.x + 127 + t.radius, t.y);
    out.splashAt128 = tookAt(t.x + 128 + t.radius, t.y);
    // Chebyshev against Euclid: 90 on both axes.
    const diag = 90;
    out.splashDiagonal = tookAt(t.x + diag + t.radius, t.y + diag + t.radius);
    out.splashDiagonalEuclid = 128 - Math.round(Math.hypot(diag, diag));

    /* A blast does not go round a corner. Measured over the map rather than with a fixture: a bomb
     * is detonated beside every live monster in turn, and for each OTHER monster inside the square
     * the two facts are compared -- was it damaged, and did it have a sight line to the spot. The
     * assertion is that the two agree, which is a different claim from "something was spared": a
     * reading of only the spared count holds in an engine that damages nobody. */
    let inRange = 0, agreed = 0, sparedForNoSight = 0;
    /* Over the whole episode and not E1M1, and the reason is the clause's other half: no pair of
     * monsters on E1M1 is both inside 128 units and out of sight of each other, so
     * `sparedForNoSight` is structurally 0 there and that conjunct could never fire. A clause
     * asserting only that sight AGREES holds trivially in a map where everything has sight. */
    for (const name of ["E1M1", "E1M2", "E1M3", "E1M4", "E1M5", "E1M6", "E1M7", "E1M8", "E1M9"]) {
      const lv = mod.readLevel(wad, name);
      const w2 = mod.makeWorld(lv);
      for (const bomb of w2.mobjs) {
        if (bomb.health <= 0) continue;
        for (const mo of w2.mobjs) {
          if (mo === bomb || mo.health <= 0) continue;
          const d = Math.max(Math.abs(mo.x - bomb.x), Math.abs(mo.y - bomb.y)) - mo.radius;
          if (d >= 128) continue;
          inRange += 1;
          const seen = mod.sightBetween3D(lv, mo, bomb);
          /* **Every monster's health is restored after each detonation**, not just the subject's.
           * A blast hurts its neighbours too, so a sweep that leaves the damage in place kills
           * monsters as it measures -- and then `inRange`, which is the rig's OWN arithmetic over
           * the live set, depends on how much damage the engine did. It moved in all three
           * controls that way, including one that cannot change a count of pairs. A denominator
           * must be a function of the map and nothing else. */
          const saved = w2.mobjs.map((x) => x.health);
          mo.health = 10000;
          const before = mo.health;
          mod.radiusAttack(w2, { x: bomb.x, y: bomb.y, z: bomb.z, height: 8, radius: 11,
            sector: bomb.sector, health: 1, phase: 0, type: -1 }, null, 128);
          const took = before - mo.health;
          w2.mobjs.forEach((x, i) => { x.health = saved[i]; });
          if ((took > 0) === seen) agreed += 1;
          if (took === 0 && !seen) sparedForNoSight += 1;
        }
      }
    }
    out.splashInRange = inRange;
    out.splashSightAgrees = agreed;
    out.splashSparedForNoSight = sparedForNoSight;
  }

  /* ---- a barrel ------------------------------------------------------------------------------
   *
   * `info.c:1888-1912` and `info.c:944-948`. A barrel stood in `world.solids` -- the map's
   * immovable
   * scenery -- so it could not be shot, could not be killed, and the 96 across episode one were
   * obstacles rather than weapons (415).
   *
   * The 15-tic delay is the clause that matters. `A_Explode` is on the FOURTH frame of `S_BEXP`,
   * after 5+5+5 tics, which is what makes a row of barrels go up one after another instead of
   * together. An engine that detonates on death looks identical in a screenshot and chains in one
   * tic.
   */
  {
    const { w } = fresh();
    const bars = w.mobjs.filter((mo) => mo.type === 2035);
    out.barrelsAsMobjs = bars.length;
    out.barrelsLeftAsFurniture = w.solids.filter((s) => s.type === 2035).length;
    const b = bars[0];
    out.barrelHp = b ? b.health : -1;
    out.barrelHasAI = b && b.monster ? 1 : 0;
    out.barrelSolid = b && b.solid === true ? 1 : 0;
    if (b) {
      mod.damageMobj(w, b, 50);
      out.barrelDiesSolid = b.solid === true ? 1 : 0;
      // The tic the blast lands on, counted from the tic after death. `A_Explode` is the fourth
      // frame's action and the first three run 5 tics each.
      let boomAt = -1;
      for (let t = 0; t < 40 && boomAt < 0; t += 1) {
        const before = w.stats.barrelsExploded;
        mod.runTic(w);
        if (w.stats.barrelsExploded > before) boomAt = t;
      }
      out.barrelBoomTic = boomAt;
      out.barrelDeathSprite = b.info.deathSpr === "BEXP" ? 1 : 0;
    }
    // ...and a chain: a second barrel inside the first's square must go up too. Counted as
    // explosions from ONE shot, which is more than one only if the blast kills a neighbour.
    {
      const c = fresh();
      const cb = c.w.mobjs.filter((mo) => mo.type === 2035);
      let near = null;
      for (const a of cb) {
        for (const d of cb) {
          if (a === d) continue;
          if (Math.max(Math.abs(a.x - d.x), Math.abs(a.y - d.y)) - d.radius < 128) {
            near = a; break;
          }
        }
        if (near) break;
      }
      out.barrelHasANeighbour = near ? 1 : 0;
      if (near) {
        mod.damageMobj(c.w, near, 50);
        for (let t = 0; t < 120; t += 1) mod.runTic(c.w);
        out.barrelChainExplosions = c.w.stats.barrelsExploded;
      } else {
        out.barrelChainExplosions = 0;
      }
    }
  }

  /* ---- a bullet has a height ------------------------------------------------------------------
   *
   * `P_AimLineAttack` and `PTR_ShootTraverse` (`p_map.c:813-1086`). The port's hitscan had no `z`
   * at all: a shot was level, a thing's floor made no difference to whether it was reached, and a
   * two-sided line either blocked every shot or none. A monster on a ledge above the player was hit
   * by a shot aimed at the wall below it, and a monster in a pit shot back as though it were
   * standing beside them (412).
   *
   * The reading separates the two axes rather than counting hits. Every live monster on three maps
   * is approached from a standable spot with a clear sight line, and then shot TWICE: once level,
   * once at `P_BulletSlope`'s aim. A monster whose body spans the shooter's eye must be hit by
   * both -- the horizontal half is unchanged and a regression there would show here. A monster
   * entirely above or below that eye must be missed by the level shot, and hit by the aimed one
   * only when the aim pass actually found it, which is not all of them: Doom's aim window is
   * +/- 100/160 and its auto-aim reaches 1024 units, so a thing high above at range is correctly
   * unshootable.
   *
   * Three maps and not one, because E1M1 places only four monsters off the shooter's level.
   */
  {
    let placed = 0, atLevel = 0, offLevel = 0, aimFound = 0;
    let levelHitLevel = 0, levelHitAimed = 0, offHitLevel = 0, offHitAimed = 0;
    let eyeAbove = -1;
    for (const name of ["E1M1", "E1M3", "E1M5"]) {
      const lv = mod.readLevel(wad, name);
      const w = mod.makeWorld(lv);
      const p = mod.spawnPlayer(lv);
      w.player = p;
      if (eyeAbove < 0) eyeAbove = mod.shootZ(p) - p.z;
      for (const mo of monstersOf(w)) {
        if (mo.health <= 0) continue;
        // A spot to shoot from, found by asking rather than assumed: eight bearings at four
        // standoffs, taking the first that has a sight line and room for a player to stand.
        let spot = null;
        for (const away of [80, 120, 160, 220]) {
          for (let b = 0; b < 8 && !spot; b += 1) {
            const a = (b / 8) * Math.PI * 2;
            const x = mo.x + Math.cos(a) * away, y = mo.y + Math.sin(a) * away;
            if (!mod.sightBetween(lv, mo.x, mo.y, x, y)) continue;
            const pos = mod.checkPosition(lv, p, x, y, w);
            if (!pos || pos.blockedBy >= 0 || pos.ceilZ - pos.floorZ < p.height) continue;
            spot = { x, y, floorZ: pos.floorZ, ceilZ: pos.ceilZ, sector: pos.sector };
          }
          if (spot) break;
        }
        if (!spot) continue;
        placed += 1;
        p.x = spot.x; p.y = spot.y; p.z = spot.floorZ; p.floorZ = spot.floorZ;
        p.ceilZ = spot.ceilZ; p.sector = spot.sector;
        p.angle = Math.atan2(mo.y - p.y, mo.x - p.x);
        const sz = mod.shootZ(p);
        // "Off the shooter's level" is the thing's whole BODY clear of the eye, not its centre:
        // a 56-tall imp whose feet are 20 units down is still squarely in front of the muzzle.
        const off = mo.z > sz || mo.z + mo.height < sz;
        if (off) offLevel += 1; else atLevel += 1;
        const aim = mod.bulletSlope(w, p);
        if (aim.target === mo) aimFound += 1;
        const hp = mo.health;
        mod.lineAttack(w, p, p.angle, mod.ATTACK_RANGE, 0, 5);
        const byLevel = mo.health < hp;
        mo.health = hp;
        mod.lineAttack(w, p, p.angle, mod.ATTACK_RANGE, aim.slope, 5);
        const byAimed = mo.health < hp;
        mo.health = hp;
        if (off) {
          if (byLevel) offHitLevel += 1;
          if (byAimed) offHitAimed += 1;
        } else {
          if (byLevel) levelHitLevel += 1;
          if (byAimed) levelHitAimed += 1;
        }
      }
    }
    out.slopePlaced = placed;
    out.slopeAtLevel = atLevel;
    out.slopeOffLevel = offLevel;
    out.slopeAimFound = aimFound;
    out.slopeLevelHitLevel = levelHitLevel;
    out.slopeLevelHitAimed = levelHitAimed;
    out.slopeOffHitLevel = offHitLevel;
    out.slopeOffHitAimed = offHitAimed;
    out.shootEyeAbove = eyeAbove;
  }

  /* ---- a monster notices a player touching it -------------------------------------------------
   *
   * `P_LookForPlayers` consults the 180-degree arc only BEYOND `MELEERANGE`:
   *
   *     if (an > ANG90 && an < ANG270) {
   *         dist = P_AproxDistance (...);
   *         // if real close, react anyway
   *         if (dist > MELEERANGE)
   *             continue;        // behind back
   *     }
   *
   * Dropping the inner test leaves a monster asleep with the player standing against it, which a
   * reader meets as an enemy that stands there doing nothing however close they get (400). The
   * arc itself is right and every clause about it held, because each asks from IN FRONT or from
   * well behind -- the defect lives in the overlap of "behind" and "touching", which no fixture
   * stood in.
   */
  {
    let woke = 0, tried = 0;
    for (let k = 0; k < 40; k += 1) {
      const c = fresh();
      c.p.health = 10000;
      const mo = monstersOf(c.w)[k];
      if (!mo) continue;
      // Touching it and BEHIND it: inside `MELEERANGE`, outside the arc.
      const behind = mo.angle + Math.PI;
      let spot = null;
      for (const away of [40, 50, 60]) {
        const x = mo.x + Math.cos(behind) * away, y = mo.y + Math.sin(behind) * away;
        const pos = mod.checkPosition(c.lvl, c.p, x, y);
        if (!pos || pos.blockedBy >= 0) continue;
        spot = { x, y, sector: pos.sector, z: pos.floorZ };
        break;
      }
      if (!spot) continue;
      c.p.x = spot.x; c.p.y = spot.y; c.p.sector = spot.sector;
      c.p.z = spot.z; c.p.floorZ = spot.z;
      c.p.angle = Math.atan2(mo.y - c.p.y, mo.x - c.p.x);
      tried += 1;
      for (let i = 0; i < 120; i += 1) mod.runTic(c.w);
      if (mo.target) woke += 1;
    }
    out.touchedFromBehind = tried;
    out.wokeTouchedFromBehind = woke;
  }

  /* ---- a monster is drawn where it IS ---------------------------------------------------------
   *
   * The defect this is about shipped for the whole of M37 and none of the other clauses here saw
   * it (398). `placeThings` bins THING objects, whose `x`/`y` are the map entry's and never change,
   * and `addSprites` drew from them -- while reading the frame and the facing from the live mobj.
   * So a monster that walked was drawn ANIMATING AND TURNING at its spawn point for the rest of the
   * level, while the mobj chased and shot from wherever it had reached.
   *
   * Every symptom a reader reported is that one line: an enemy standing idle; one that cannot be
   * killed, since a shot tests the live position the sprite is not at; and being attacked by an
   * enemy nowhere on screen, since the attacker is drawn somewhere else entirely.
   *
   * **The reading is pixels and not a sprite count.** The sprite was always in the vissprite list,
   * at the wrong coordinates, so every clause counting sprites in a frame holds in both worlds.
   * What separates them is which INPUT the drawn pixels depend on, so each reading is a difference
   * between two renders of ONE viewpoint with one input withheld. A render compared against itself
   * answers 0 in every world, which is the shape of a lever that cannot move.
   */
  {
    const ctx = fresh();
    ctx.p.health = 10000;
    const rr = mod.makeRenderer(wad, ctx.lvl);

    // Wake the map, then let it walk.
    mod.noiseAlert(ctx.w, ctx.p, ctx.p);
    const placed = monstersOf(ctx.w).map((m) => ({ m, x: m.x, y: m.y }));
    for (let tic = 0; tic < 400; tic += 1) mod.runTic(ctx.w);
    const movers = placed.filter(({ m, x, y }) => Math.hypot(m.x - x, m.y - y) > 48);
    out.monstersThatWalked = movers.length;
    const pick = movers[0] || null;
    out.walkedFromSpawn = pick
      ? Math.round(Math.hypot(pick.m.x - pick.x, pick.m.y - pick.y)) : 0;

    const frameAt = (atX, atY, faceX, faceY, withMobjs) => {
      const pos = mod.checkPosition(ctx.lvl, ctx.p, atX, atY);
      if (!pos || pos.blockedBy >= 0) return null;
      mod.renderFrame(rr, {
        x: atX, y: atY, z: pos.floorZ + 41, angle: Math.atan2(faceY - atY, faceX - atX),
        sector: pos.sector, player: ctx.p, missiles: [], mobjs: withMobjs ? monstersOf(ctx.w) : [],
      });
      return Uint8Array.from(rr.frame);
    };
    const differing = (a, b) => {
      if (!a || !b) return -1;
      let n = 0;
      for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) n += 1;
      return n;
    };
    /* A spot to look at a point FROM: standable, and with a clear line to it. The sight test is
     * not decoration -- the first draft took the first standable spot and got one with a wall
     * across it, which reads as "the monster is not drawn" and is the fixture's fault. */
    const standOff = (cx, cy) => {
      for (const away of [96, 160, 220]) {
        for (let k = 0; k < 8; k += 1) {
          const dir = (k * Math.PI) / 4;
          const x = cx + Math.cos(dir) * away, y = cy + Math.sin(dir) * away;
          const pos = mod.checkPosition(ctx.lvl, ctx.p, x, y);
          if (!pos || pos.blockedBy >= 0) continue;
          if (!mod.sightBetween(ctx.lvl, x, y, cx, cy)) continue;
          return { x, y };
        }
      }
      return null;
    };

    if (pick) {
      const mo = pick.m;
      const near = standOff(mo.x, mo.y);
      out.livePixels = !near ? -1
        : differing(frameAt(near.x, near.y, mo.x, mo.y, true),
          frameAt(near.x, near.y, mo.x, mo.y, false));

      /* ...and with the live list withheld, a monster must contribute NOTHING to the frame: the
       * mobj is the only record of where a monster is, so a sprite drawn without it came from the
       * thing's own copy.
       *
       * **Withdrawing ONE thing is the wrong instrument and the reason is measured.** The picked
       * monster's bin holds three things of its type, and under the broken renderer they draw over
       * each other at the spawn: removing one moved the vissprite count 27 to 26 and changed
       * exactly 0 pixels, so a per-thing pixel reading reported a clean frame over the defect it
       * was written for. The count over ALL of them has no such hiding place. */
      const withMobj = ctx.lvl.things.filter((e) => e.mo);
      const bins = [...rr.thingsBySector.values()];
      const back = standOff(pick.x, pick.y);
      let withThings = -1, withoutThings = -1;
      if (back) {
        frameAt(back.x, back.y, pick.x, pick.y, false);
        withThings = rr.vissprites.length;
        const removed = [];
        for (const bin of bins) {
          for (let i = bin.length - 1; i >= 0; i -= 1) {
            if (!withMobj.includes(bin[i])) continue;
            removed.push({ bin, at: i, th: bin[i] });
            bin.splice(i, 1);
          }
        }
        frameAt(back.x, back.y, pick.x, pick.y, false);
        withoutThings = rr.vissprites.length;
        for (let k = removed.length - 1; k >= 0; k -= 1) {
          removed[k].bin.splice(removed[k].at, 0, removed[k].th);
        }
      }
      out.spritesFromAThingsOwnCopy = withThings < 0 ? -1 : withThings - withoutThings;
    } else {
      out.livePixels = -1;
      out.spritesFromAThingsOwnCopy = -1;
    }
  }

  /* ---- a gunshot carries ----------------------------------------------------------------------
   *
   * `P_NoiseAlert` floods sound out of the firing player's sector through every OPEN two-sided
   * line, and `A_Look` reads what its sector heard before it looks at anything. A monster in
   * earshot therefore wakes without ever having seen the player, which is why a firefight in one
   * room pulls the next room in Doom. This port had no sound at all, so a monster stood where it
   * was placed however loud the fight beside it was -- reported as enemies doing nothing.
   *
   * **The fixture is a measured spot, not the spawn.** At the spawn only three monsters are in
   * earshot and all three can already see the player, so a clause there would hold with the whole
   * mechanism deleted. A sweep of 787 standable spots found sector 19 at 1088,1624 the loudest:
   * 21 monsters hear a shot there that cannot see it. The spot is asserted to still BE that --
   * standable, and with hearers that lack sight -- so a changed map fails loudly rather than
   * quietly measuring nothing.
   */
  {
    const LOUD = { x: 1088, y: 1624 };
    const stand = (w, p) => {
      const pos = mod.checkPosition(probeCtx.lvl, p, LOUD.x, LOUD.y);
      if (!pos || pos.blockedBy >= 0) return false;
      p.x = LOUD.x; p.y = LOUD.y; p.z = pos.floorZ;
      p.floorZ = pos.floorZ; p.ceilZ = pos.ceilZ; p.sector = pos.sector;
      return true;
    };
    const armed = (p) => { p.weapon = 2; p.weapons[2] = true; p.ammo.bull = 9999; };

    // The fixture is valid only if someone can hear the spot without being able to see it.
    const probeCtx = fresh();
    out.loudSpotStandable = stand(probeCtx.w, probeCtx.p) ? 1 : 0;
    mod.noiseAlert(probeCtx.w, probeCtx.p, probeCtx.p);
    let hearNotSee = 0;
    for (const mo of monstersOf(probeCtx.w)) {
      if (mo.deaf) continue;
      if (!probeCtx.w.soundTarget[mo.sector]) continue;
      if (mod.sightBetween3D(probeCtx.lvl, mo, probeCtx.p)) continue;
      hearNotSee += 1;
    }
    out.hearWithoutSight = hearNotSee;

    // How far one shot carries, and that it is NOT the whole map.
    let reached = 0;
    for (let s = 0; s < probeCtx.lvl.sectors.length; s += 1) {
      if (probeCtx.w.soundTarget[s]) reached += 1;
    }
    out.sectorsReached = reached;
    out.sectorsTotal = probeCtx.lvl.sectors.length;

    // Sound crosses an OPENING: a sector with no headroom is never reached.
    let airless = 0;
    for (let s = 0; s < probeCtx.lvl.sectors.length; s += 1) {
      const sec = probeCtx.lvl.sectors[s];
      if (sec.ceil - sec.floor <= 0 && probeCtx.w.soundTarget[s]) airless += 1;
    }
    out.airlessReached = airless;

    // Silent against one shot, through the real `fireWeapon` path.
    const play = (shoot) => {
      const c = fresh();
      c.p.health = 10000;
      armed(c.p);
      if (!stand(c.w, c.p)) return { woke: -1, heard: -1 };
      for (let tic = 0; tic < 60; tic += 1) {
        if (shoot && tic === 0) { c.p.fireTics = 0; mod.fireWeapon(c.w, c.p); }
        mod.runTic(c.w, c.p);
      }
      return { woke: c.w.stats.woke, heard: c.w.stats.heard };
    };
    const quiet = play(false), loud = play(true);
    out.wokeWhileSilent = quiet.woke;
    out.wokeAfterAShot = loud.woke;
    out.wokeByEar = loud.heard;

    // A deaf monster -- the mapper's own MTF_AMBUSH bit -- ignores what it hears.
    out.deafMonsters = monstersOf(probeCtx.w).filter((m) => m.deaf).length;
  }

  /* ---- the map's own REJECT table -------------------------------------------------------------
   *
   * `P_CheckSight` consults REJECT before it looks at a single line, so a port that skips it runs
   * a different map. E1M1's table is 4,141 B for 182 sectors -- exactly `ceil(n*n/8)`, a complete
   * table -- and it refuses 23,490 of 33,124 ordered pairs.
   *
   * **It changed no reading on this map, and that is recorded rather than dressed up.** Measured
   * over every sector a monster stands in: there is NO pair REJECT refuses while the geometry
   * permits, so on E1M1 the table is an optimisation and not a second opinion, and the damage a
   * standing player takes at the spawn is identical with it and without it. It is here because it
   * is the map's own data and `P_CheckSight` reads it, not because it fixed a defect.
   *
   * The clause with teeth is therefore the LENGTH GUARD. A table for `n` sectors needs
   * `ceil(n*n/8)` bytes and some WADs ship an empty REJECT deliberately; indexing past the end
   * yields `undefined`, whose shift-and-mask is 0, so a short lump read without the guard is
   * honoured for its head and silently permissive for its tail -- a half-honoured table that
   * reports nothing. A truncated table is ignored whole.
   */
  {
    const ctx = fresh();
    out.rejectBytes = ctx.lvl.rejectBytes;
    out.rejectNeeds = ctx.lvl.rejectNeeds;
    out.rejectInUse = ctx.lvl.reject ? 1 : 0;
    const n = ctx.lvl.sectors.length;
    let set = 0;
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < n; j += 1) if (mod.rejectsSight(ctx.lvl, i, j)) set += 1;
    }
    out.rejectedPairs = set;

    // Does it ever contradict the geometry? One representative point per occupied sector.
    const bySec = new Map();
    for (const mo of monstersOf(ctx.w)) if (!bySec.has(mo.sector)) bySec.set(mo.sector, mo);
    const pts = [...bySec.values()];
    let contradictions = 0;
    for (const a of pts) {
      for (const c of pts) {
        if (a === c) continue;
        if (!mod.rejectsSight(ctx.lvl, a.sector, c.sector)) continue;
        if (mod.sightBetween(ctx.lvl, a.x, a.y, c.x, c.y)) contradictions += 1;
      }
    }
    out.rejectContradictions = contradictions;
    out.rejectSectorsSampled = pts.length;

    /* A TRUNCATED table, built here rather than hoped for: the shipped lump is full size, so the
     * guard's own world does not occur naturally and has to be constructed. Half the bytes, over a
     * level object that is otherwise the real one. */
    const halved = ctx.lvl.reject
      ? ctx.lvl.reject.subarray(0, ctx.lvl.rejectNeeds >> 1) : null;
    /* THE ENGINE'S OWN GUARD, called rather than re-implemented. A probe that re-applied the
     * length test here would assert against its own copy and pass over an engine whose guard had
     * been deleted -- the "attached to nothing" species in CLAUDE.md's lever list. */
    const guarded = { ...ctx.lvl, reject: mod.rejectTableFor(halved, n) };
    let shortRejects = 0;
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < n; j += 1) if (mod.rejectsSight(guarded, i, j)) shortRejects += 1;
    }
    out.shortTableRejects = shortRejects;
  }

  /* ---- how readily a monster fires, by distance ------------------------------------------------
   *
   * `P_CheckMissileRange` is the whole of it: subtract 64, subtract another 128 with no melee
   * state, clamp to 200, and refuse on `P_Random() < dist`. So the chance is `(256 - dist) / 256`
   * -- certain at point blank, about one opportunity in five at 200 units and beyond.
   *
   * The defect this is about shipped (443): `dist >>= FRACBITS` was transcribed as `>> 6`, which
   * is the fixed-point conversion written as a divide-by-64 over a port that already holds map
   * units. A monster 1,200 units away fired on 94% of its opportunities instead of 22%, and on
   * E1M1 three of them across an open courtyard took 30 of the player's health before the player
   * had moved -- read by a reader as being shot by an enemy they cannot see, because a monster at
   * 1,200 units is about six pixels tall.
   *
   * The clause is the RATIO between near and far and not either figure alone. A wrong shift keeps
   * the shape -- near is still likelier than far -- so a clause asserting only that close monsters
   * fire more would hold in both worlds.
   */
  {
    const rolls = (dist, melee) => {
      const probe = { rnd: mod.makeRandom(7) };
      const mo = { info: { melee: melee ? 3 : 0 }, type: 3004 };
      let fired = 0;
      for (let i = 0; i < 4000; i += 1) {
        if (mod.checkMissileRange(probe, mo, dist)) fired += 1;
      }
      return Math.round((100 * fired) / 4000);
    };
    out.firesPointBlank = rolls(64, false);
    out.firesAcrossARoom = rolls(300, false);
    out.firesAcrossTheLevel = rolls(1200, false);
    // Doom's own clamp: 200 units and 2,000 units are the same roll.
    out.firesAtTheClamp = rolls(2000, false);
  }

  /* A monster that can throw a projectile, and a spot to stand in that it has a clear shot to.
   *
   * One search and two readers: the dodge block drives it, and so does the height block below. The
   * search is the expensive part of either fixture and both need the SAME geometry -- a clause
   * about a missile's height asserted over a different pair would not be comparable with the
   * clause about its flight.
   */
  const missileSpot = () => {
    const ctx = fresh();
    ctx.p.health = 1000;
    let shooter = null;
    for (const mo of monstersOf(ctx.w)) {
      // It must be a monster that HAS a projectile: a demon is melee-only and the first monster
      // the list offers was one, so the fixture was testing a shooter with nothing to throw.
      if (!mod.MONSTER_MISSILE[mo.type]) continue;
      for (const away of [200, 300, 400]) {
        for (const dir of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
          const x = mo.x + Math.cos(dir) * away;
          const y = mo.y + Math.sin(dir) * away;
          if (!mod.sightBetween(ctx.lvl, mo.x, mo.y, x, y)) continue;
          /* The path must be clear of other MONSTERS as well as of walls. A fireball that hits a
           * monster standing between the shooter and the player is correct Doom behaviour -- they
           * block each other's shots -- and the first spot this search offered had exactly that,
           * so the clause was failing over a renderer doing the right thing. */
          const blocked = monstersOf(ctx.w).some((q) => {
            if (q === mo || q.health <= 0) return false;
            const t0 = ((q.x - mo.x) * (x - mo.x) + (q.y - mo.y) * (y - mo.y))
              / ((x - mo.x) ** 2 + (y - mo.y) ** 2);
            if (t0 <= 0 || t0 >= 1) return false;
            const px = mo.x + (x - mo.x) * t0, py = mo.y + (y - mo.y) * t0;
            return Math.hypot(q.x - px, q.y - py) < q.radius + 48;
          });
          if (blocked) continue;
          ctx.p.x = x; ctx.p.y = y; ctx.p.z = mo.z;
          ctx.p.sector = mod.sectorAt(ctx.lvl, x, y);
          shooter = mo;
          break;
        }
        if (shooter) break;
      }
      if (shooter) break;
    }
    return { ctx, shooter };
  };

  /* ---- a fireball travels, and can be stepped out of -----------------------------------------
   *
   * Doom's imp, cacodemon and baron throw a real mobj, and so do the rocket launcher, the plasma
   * gun and the BFG. This port traced all six as instant rays, which is the difference between a
   * fireball a player dodges and one that has already hit them -- and nothing in the picture said
   * so, because a hitscan from an imp looks like a fireball that arrived very fast.
   *
   * The clause is the DODGE and not the flight. That a missile moves is visible from its own
   * position; that stepping aside avoids it is the property a hitscan cannot have, and it is the
   * one a reader would notice missing.
   */
  {
    const { ctx, shooter } = missileSpot();
    out.missileFixtureFound = shooter ? 1 : 0;

    if (shooter) {
      /* `attackPlayer` and NOT `spawnMissile`. Calling the spawner directly asserts that this
       * file can spawn a missile, which is not the question -- the defect was a monster TRACING
       * instead of throwing, and that decision lives in `attackPlayer`. Driving it is what lets
       * `--control fireballs-are-hitscans` move anything. */
      shooter.target = ctx.p;
      const fired = mod.attackPlayer(ctx.w, shooter);
      out.attackThrewAMissile = ctx.w.missiles.length === 1 ? 1 : 0;
      out.attackSaidMissile = fired.missile ? 1 : 0;
      if (!ctx.w.missiles.length) {
        out.missileSpeed = 0; out.movedOneTic = -1; out.missileHurt = 0;
        out.missileTics = 0; out.dodgedDamage = -1;
      } else {
      const m = ctx.w.missiles[0];
      out.missileSpeed = m.info.speed;
      const x0 = m.x;
      mod.runMissiles(ctx.w);
      // One tic of travel is the speed, which is what makes it a projectile at all.
      out.movedOneTic = Math.round(Math.abs(m.x - x0));
      let tics = 1;
      while (ctx.w.missiles.length && tics < 120) { mod.runMissiles(ctx.w); tics += 1; }
      out.missileHurt = ctx.w.stats.damage > 0 ? 1 : 0;
      out.missileTics = tics > 1 ? 1 : 0;

      // ...and the same shot, stepped out of. Through `attackPlayer` again, so the control
      // reaches this reading too.
      const dodge = fresh();
      dodge.p.health = 1000;
      const other = monstersOf(dodge.w).find((q) => q.index === shooter.index);
      dodge.p.x = ctx.p.x; dodge.p.y = ctx.p.y; dodge.p.z = ctx.p.z;
      dodge.p.sector = ctx.p.sector;
      other.target = dodge.p;
      mod.attackPlayer(dodge.w, other);
      dodge.p.y += 120;
      let t2 = 0;
      while (dodge.w.missiles.length && t2 < 120) { mod.runMissiles(dodge.w); t2 += 1; }
      out.dodgedDamage = dodge.w.stats.damage;
      }
    }
  }

  /* ---- a missile has a height ----------------------------------------------------------------
   *
   * `momz` was integrated and never compared with anything, so the vertical half of a missile's
   * flight had no consequence at all: it passed through floors and ceilings, and it detonated on a
   * monster standing in a pit 200 units under the ray. Four clauses of `PIT_CheckThing` and
   * `P_ZMovement` were missing and each is measured apart, because one "it exploded" cannot say
   * which of them fired.
   *
   * The BYSTANDER is the instrument. A target's own `z` is what `P_SpawnMissile` aims at, so a
   * shot at a target in a pit is correctly a descending shot and says nothing about the over/under
   * test. A third thing beside the ray, at a height the ray does not reach, is the only way to ask.
   */
  {
    const bystander = (dz, type) => {
      const { ctx, shooter } = missileSpot();
      if (!shooter) return null;
      const mid = { x: (shooter.x + ctx.p.x) / 2, y: (shooter.y + ctx.p.y) / 2 };
      /* Built from a real `MONSTERS` row rather than invented, so its radius, height and health
       * are the game's. `z` is moved and `floorZ` with it -- a thing standing 200 below with its
       * own floor still at the shooter's height is a thing in a state no map can produce. */
      const spr = mod.THING_SPRITES[type];
      const b = {
        index: -1, type, info: mod.MONSTERS[type], monster: true,
        x: mid.x, y: mid.y, z: shooter.z + dz, floorZ: shooter.z + dz,
        ceilZ: shooter.z + dz + 200, radius: spr.r, height: spr.h, health: spr.hp,
        solid: true, phase: mod.MOBJ.STAND, step: 0, tics: 10, frame: spr.f,
        target: null, sector: mod.sectorAt(ctx.lvl, mid.x, mid.y), momx: 0, momy: 0, momz: 0,
      };
      ctx.w.mobjs.push(b);
      shooter.target = ctx.p;
      mod.attackPlayer(ctx.w, shooter);
      let t = 0;
      while (ctx.w.missiles.length && t < 200) { mod.runMissiles(ctx.w); t += 1; }
      return { s: ctx.w.stats, hp: b.health, full: spr.hp };
    };

    /* The pair, and the pair is the clause. A bystander IN THE RAY is hit; the same bystander 200
     * units below it is flown over. One of the two alone passes over an engine with no height test
     * at all, and the other over an engine that hits nothing. */
    const level = bystander(0, 3002);
    const under = bystander(-200, 3002);
    out.bystanderAtLevelHurt = level && level.hp < level.full ? 1 : 0;
    out.bystanderInPitHurt = under && under.hp < under.full ? 1 : 0;
    out.flewOverTheBystander = under ? under.s.missilesOverhead : -1;

    /* The same pair for the species clause: a shooter's own kind takes a detonation and NO damage,
     * and a different kind takes the damage. `missilesOnKin` is counted apart from `missileHits`
     * for that reason -- a harmless detonation is not a hit. */
    const kin = bystander(0, 3001);
    out.kinWasHurt = kin && kin.hp < kin.full ? 1 : 0;
    out.kinStoppedTheShot = kin ? kin.s.missilesOnKin : -1;
    out.foeWasHurt = out.bystanderAtLevelHurt;

    /* A missile given downward momentum reaches the floor and explodes THERE. Driven by setting
     * `momz` on the spawned mobj, because no monster in episode one has a target low enough to
     * produce a steep enough shot inside one room. */
    {
      const { ctx, shooter } = missileSpot();
      out.floorFixtureFound = shooter ? 1 : 0;
      if (shooter) {
        shooter.target = ctx.p;
        mod.attackPlayer(ctx.w, shooter);
        const m = ctx.w.missiles[0];
        if (m) {
          m.momz = -8;
          let t = 0;
          while (ctx.w.missiles.length && t < 200) { mod.runMissiles(ctx.w); t += 1; }
          out.missileReachedTheFloor = ctx.w.stats.missilesOnFloor;
          out.missileRestedOnTheFloor = m.z === m.floorZ ? 1 : 0;
        } else {
          out.missileReachedTheFloor = -1; out.missileRestedOnTheFloor = -1;
        }
      } else {
        out.missileReachedTheFloor = -1; out.missileRestedOnTheFloor = -1;
      }
    }

    /* Solid furniture stops a missile, which is `PIT_CheckThing`'s `return !(flags & MF_SOLID)` for
     * a thing with no `MF_SHOOTABLE`. Every column, tree and lamp in the game was transparent to a
     * rocket. The furniture is moved into the ray rather than a ray found to a column, for the
     * reason the bystander is: the geometry must be the one the other clauses used. */
    {
      const { ctx, shooter } = missileSpot();
      if (shooter && ctx.w.solids.length) {
        const f = ctx.w.solids[0];
        f.x = (shooter.x + ctx.p.x) / 2;
        f.y = (shooter.y + ctx.p.y) / 2;
        f.z = shooter.z;
        shooter.target = ctx.p;
        mod.attackPlayer(ctx.w, shooter);
        let t = 0;
        while (ctx.w.missiles.length && t < 200) { mod.runMissiles(ctx.w); t += 1; }
        out.furnitureStoppedTheShot = ctx.w.stats.missilesOnFurniture;
        out.furnitureTookNoDamage = ctx.w.stats.damage === 0 ? 1 : 0;
      } else {
        out.furnitureStoppedTheShot = -1; out.furnitureTookNoDamage = -1;
      }
    }

    /* Every solid thing's `z` is its own, and not a literal 0. The reading is the COUNT of records
     * whose `z` is the sector floor the thing stands in, over the count of records, so a tree in a
     * room at 104 is only right when the record says 104. */
    {
      const { ctx } = missileSpot();
      let agree = 0;
      for (const f of ctx.w.solids) {
        const si = mod.sectorAt(ctx.lvl, f.x, f.y);
        const sec = si >= 0 ? ctx.lvl.sectors[si] : null;
        if (sec && f.z === mod.spawnZ(sec, mod.THING_SPRITES[f.type])) agree += 1;
      }
      out.solidsPlacedAtTheirOwnZ = `${agree} of ${ctx.w.solids.length}`;
      out.solidsOffTheGround = ctx.w.solids.filter((f) => f.z !== 0).length;
    }
  }

  /**
   * What a dead monster leaves on the floor (430), from `P_KillMobj`'s drop switch
   * (`p_inter.c:736-757`) and the two `MF_DROPPED` arithmetics it feeds.
   *
   * The failure this is about is silent twice over. A port that drops nothing plays as a port
   * where every corpse is scenery, which is what shipped: a reader clears a room and the floor is
   * bare, and no figure anywhere says a clip was owed. A port that drops an ORDINARY item is
   * worse, because the floor looks right and the ammo economy is doubled -- `P_GiveAmmo` is
   * called with 0 for a dropped clip and 1 for a found one, and `num ? num * clipammo : clipammo
   * / 2` is the whole difference, 5 bullets against 10.
   *
   * So the readings are the census of WHICH monsters drop, the two halved figures beside their
   * found partners, and the drawn pixels -- a drop nobody can see is a drop nobody collects.
   */
  {
    const ctx = fresh();
    const census = {};
    const before = monstersOf(ctx.w).length;
    for (const mo of monstersOf(ctx.w)) {
      const had = ctx.w.drops.length;
      mod.damageMobj(ctx.w, mo, 1000);
      if (ctx.w.drops.length > had) census[mo.type] = (census[mo.type] || 0) + 1;
    }
    out.dropCensus = Object.keys(census).map(Number).sort((a, b) => a - b)
      .map((k) => `${k}:${census[k]}`).join(" ");
    out.dropsMade = ctx.w.drops.length;
    out.monstersKilled = before;
    out.dropsCounted = ctx.w.stats.itemsDropped;
    out.dropsMarked = ctx.w.drops.filter((d) => d.dropped === true).length;
    out.dropsOnTheirFloor =
      ctx.w.drops.filter((d) => d.z === ctx.lvl.sectors[d.sector].floor).length;
    /* The parsed level is shared between worlds and with the renderer, so a drop pushed onto
     * `level.things` would be on the floor of every later world off the same map -- and
     * `placeThings` has already binned that array, so it would be DRAWN without having been
     * dropped. Both halves are read: the array, and a second world off the same object. */
    out.dropsOnTheLevel = (ctx.lvl.things || []).filter((t) => t.dropped === true).length;
    /* The second half is NOT `makeWorld(ctx.lvl).drops.length`, which was the first reading here
     * and could not move: a new world's own drop list is empty in every world, including one
     * where fourteen clips have been pushed onto the shared map. What a later world would offer a
     * player is COLLECTABLE THINGS, so the reading is this map's pickup count against a second
     * parse of the same map -- a different fact from the `dropped` flag above, and the one the
     * clause is about. */
    const pickupsIn = (l) => (l.things || [])
      .filter((t) => (mod.THING_SPRITES[t.type] || {}).pickup).length;
    out.sharedLevelExtraPickups = pickupsIn(ctx.lvl) - pickupsIn(mod.readLevel(wad, "E1M1"));
  }

  {
    const lvl = mod.readLevel(wad, "E1M1");
    const give = (type, dropped) => {
      const p = mod.spawnPlayer(lvl);
      p.ammo.bull = 0;
      p.ammo.shel = 0;
      mod.collect(p, mod.PICKUPS[type], dropped);
      return p.ammo;
    };
    out.foundClipGives = give(2007, false).bull;
    out.droppedClipGives = give(2007, true).bull;
    // A box is five clips, so the halving must not reach it -- `P_GiveAmmo` halves only on num 0.
    out.foundBoxGives = give(2048, false).bull;
    out.droppedBoxGives = give(2048, true).bull;
    out.foundShotgunGives = give(2001, false).shel;
    out.droppedShotgunGives = give(2001, true).shel;
  }

  /* Can a reader see it, and pick it up? */
  {
    const ctx = fresh();
    const rr = mod.makeRenderer(wad, ctx.lvl);
    const mo = monstersOf(ctx.w).find((m) => mod.DROPS[m.type] !== undefined) || null;
    out.dropperFound = mo ? 1 : 0;
    /* Every reading in this block is given its absent value FIRST. A control that stops the drop
     * happening leaves `world.drops` empty, and a reading that is never assigned is a key the
     * gate reports as "also moved" rather than one a control declared -- which is the same report
     * a genuine regression would make. */
    out.dropViewpointFound = 0;
    out.dropVissprites = -1;
    out.dropPixels = -1;
    out.dropTaken = -1;
    out.dropSaidDropped = -1;
    out.dropIndexIsNegative = -1;
    out.ammoFromTheDrop = -1;
    out.dropMarkedTaken = -1;
    out.secondTouchOfTheDrop = -1;
    if (mo) mod.damageMobj(ctx.w, mo, 1000);
    const it = ctx.w.drops[0] || null;
    if (mo && it) {
      const frameAt = () => {
        const pos = mod.checkPosition(ctx.lvl, ctx.p, ctx.p.x, ctx.p.y);
        mod.renderFrame(rr, {
          x: ctx.p.x, y: ctx.p.y, z: (pos ? pos.floorZ : 0) + 41,
          angle: Math.atan2(it.y - ctx.p.y, it.x - ctx.p.x),
          sector: pos ? pos.sector : ctx.p.sector, player: ctx.p,
          missiles: [], mobjs: [], drops: ctx.w.drops,
        });
        return Uint8Array.from(rr.frame);
      };
      // Stand where the item can be seen, the way `standOff` does for a monster.
      let spot = null;
      /* 220 units and not 72: a clip sits ON the floor, so from close up it is below the view
       * and the frame is identical with it and without -- measured, 0 pixels at 72 and 96, 0 at
       * 160, 8 at 220. A fixture that cannot see its subject reports a renderer that ignores it.
       */
      for (const away of [220, 320, 420]) {
        for (let k = 0; k < 8 && !spot; k += 1) {
          const dir = (k * Math.PI) / 4;
          const x = it.x + Math.cos(dir) * away, y = it.y + Math.sin(dir) * away;
          const pos = mod.checkPosition(ctx.lvl, ctx.p, x, y);
          if (!pos || pos.blockedBy >= 0) continue;
          if (!mod.sightBetween(ctx.lvl, x, y, it.x, it.y)) continue;
          spot = { x, y, pos };
        }
        if (spot) break;
      }
      out.dropViewpointFound = spot ? 1 : 0;
      if (spot) {
        ctx.p.x = spot.x; ctx.p.y = spot.y; ctx.p.sector = spot.pos.sector;
        ctx.p.z = spot.pos.floorZ; ctx.p.floorZ = spot.pos.floorZ;
        /* The difference is taken against the SAME frame with the item collected, not against an
         * empty drop list: `taken` is read by the renderer's own bin, so a reading that withheld
         * the list would move under a control that deleted the bin AND under one that deleted
         * nothing. */
        const drawn = frameAt();
        const spritesDrawn = rr.vissprites.length;
        it.taken = true;
        const gone = frameAt();
        out.dropVissprites = spritesDrawn - rr.vissprites.length;
        it.taken = false;
        let diff = 0;
        for (let i = 0; i < drawn.length; i += 1) if (drawn[i] !== gone[i]) diff += 1;
        out.dropPixels = diff;
      }
      ctx.p.x = it.x; ctx.p.y = it.y;
      ctx.p.ammo.bull = 0;
      const got = mod.touchThings(ctx.lvl, ctx.p, ctx.w.drops);
      out.dropTaken = got.length;
      out.dropSaidDropped = got.filter((g) => g.dropped === true).length;
      out.dropIndexIsNegative = got.every((g) => g.index < 0) ? 1 : 0;
      out.ammoFromTheDrop = ctx.p.ammo.bull;
      out.dropMarkedTaken = ctx.w.drops.filter((d) => d.taken).length;
      // ...and a second touch at the same spot gives nothing, since the item is gone.
      out.secondTouchOfTheDrop = mod.touchThings(ctx.lvl, ctx.p, ctx.w.drops).length;
    }
  }

  /* ---- a corpse, and a dead player -- */
  {
    const { w, p } = fresh();
    const m = monstersOf(w)[0];
    m.solid = true;
    mod.setPhase(m, mod.MOBJ.DEATH);
    for (let i = 0; i < 40; i += 1) {
      const act = mod.runMobjTic(m);
      if (act) mod.doAction(w, m, act);
    }
    out.corpseStoppedBlocking = m.solid === false ? 1 : 0;

    p.health = 0;
    out.deadCannotFire = mod.fireWeapon(w, p).fired === false ? 1 : 0;
    const before = { x: p.x, y: p.y };
    mod.applyAction(w, p, "forward", false);
    out.deadCannotWalk = p.x === before.x && p.y === before.y ? 1 : 0;
    out.deadViewDrops = mod.DEAD_VIEW_HEIGHT < mod.VIEW_HEIGHT ? 1 : 0;
  }

  /**
   * How long a flinch lasts, per type, against `info.c`'s own pain states (418).
   *
   * Almost every monster has TWO pain states and this port had one, so every flinch was half as
   * long as Doom's -- and the imp had no `pain` field at all, so it took the builder's default and
   * showed frame G where `S_TROO_PAIN` is H. Neither is visible beside a correct engine: a monster
   * that flinches for 3 tics instead of 6 is a monster that recovers slightly faster, which reads
   * as the difficulty complaint it was reported as.
   *
   * The run is MEASURED by driving the state machine, not read off the row: `pain`/`painTics` are
   * the subject, so asserting them back would assert nothing. The reading is one string over every
   * type, so a single row going wrong moves it.
   */
  {
    const lvl = mod.readLevel(wad, "E1M1");
    const types = Object.keys(mod.MONSTERS).map(Number)
      .filter((t) => mod.MONSTERS[t].mon !== false);
    const runs = [];
    const frames = [];
    for (const t of types) {
      const info = mod.MONSTERS[t];
      const w = mod.makeWorld(lvl);
      // A mobj of this type, built the way `spawnMobjs` builds one, through the engine's own row.
      const m = {
        type: t, info, x: 0, y: 0, z: 0, floorZ: 0, ceilZ: 1000, sector: 0,
        angle: 0, radius: 20, height: 56, solid: true, health: 1000,
        phase: mod.MOBJ.STAND, step: 0, tics: info.standTics, frame: info.stand[0],
        target: null, deaf: false, reaction: info.reaction, moveDir: -1, moveCount: 0,
        monster: true, float: false, dropoff: false,
      };
      w.mobjs = [m];
      mod.setPhase(m, mod.MOBJ.PAIN);
      frames.push(m.frame);
      let tics = 0;
      for (let i = 0; i < 200 && m.phase === mod.MOBJ.PAIN; i += 1) {
        mod.runMobjTic(m);
        tics += 1;
      }
      runs.push(`${t}:${tics}`);
    }
    out.painRuns = runs.join(" ");
    out.painFirstFrames = frames.join("");
    out.painTypes = types.length;
  }

  /* ---- the mark a bullet leaves (436) --
   *
   * Before this existed a shot put nothing at all on screen: the damage landed and the impact was
   * invisible, which was a reader's own report. Every reading below is one a plausible port gets
   * wrong while still drawing something, so none of them is "a puff appeared".
   *
   * The two that matter most are the PULL-BACK and the ENTRY STATE. A puff spawned at the
   * intersection itself is half inside the wall, and a chain started at its head makes a punch
   * spark like a bullet -- both draw a sprite, so neither is visible from a screenshot.
   */
  {
    const ctx = fresh();
    const { w, p } = ctx;
    const rr = mod.makeRenderer(wad, ctx.lvl);

    // Absent values first, for `dropVissprites`' reason: an unassigned key reads as "also moved".
    out.wallPuffs = -1;
    out.wallPuffPullBack = -1;
    out.wallPuffFirstFrame = "";
    out.meleePuffFirstFrame = "";
    out.puffChainFrames = "";
    out.puffLifeTics = -1;
    out.puffRose = -1;
    out.bloodLanded = -1;
    out.bloodFell = -1;
    out.puffZSpread = -1;
    out.puffZWithinJitter = -1;
    out.splatVissprites = -1;
    out.splatPixels = -1;

    /* A ray the map itself shortens, chosen by asking rather than by picking a heading: the clause
     * is about what happens AT a wall, so a heading with no wall in range measures nothing. */
    let shot = null;
    for (let i = 0; i < 64 && !shot; i += 1) {
      const ang = (i / 64) * Math.PI * 2;
      w.splats = [];
      const r = mod.lineAttack(w, p, ang, mod.ATTACK_RANGE, 0, 0);
      if (r.wall === undefined || r.sky) continue;
      shot = { ang, r, splats: w.splats.slice() };
    }
    if (shot) {
      out.wallPuffs = shot.splats.length;
      const s = shot.splats[0];
      if (s) {
        /* The pull-back, measured against the port's OWN `reach` rather than against a remembered
         * distance: 4 units is `p_map.c:951`'s `FixedDiv(4*FRACUNIT, attackrange)`, and a reading
         * derived from the same expression the renderer uses would agree with a wrong one. */
        out.wallPuffPullBack = Math.round(shot.r.reach - Math.hypot(s.x - p.x, s.y - p.y));
        out.wallPuffFirstFrame = s.frame;
      }
    }

    /* The punch: `attackrange == MELEERANGE` enters at `S_PUFF3`, so the chain shows C and D and
     * never sparks. The range IS the test in the original -- there is no melee argument. */
    {
      const c2 = fresh();
      let first = "";
      out.meleeSpotFound = 0;
      /* A fist reaches 64 units, and there is no wall within 64 of E1M1's spawn in any direction --
       * measured, 0 of 64 headings. So the fixture WALKS to a wall first: cast the full attack
       * range, step to just inside arm's reach of what it found, and punch along the same heading.
       * Without this the reading is the empty string in both worlds and the clause verifies
       * nothing, which is what it did on its first run. */
      for (let i = 0; i < 64 && !first; i += 1) {
        const ang = (i / 64) * Math.PI * 2;
        const far = mod.lineAttack(c2.w, c2.p, ang, mod.ATTACK_RANGE, 0, 0);
        if (far.wall === undefined || far.sky) continue;
        const back = far.reach - mod.MELEE_RANGE / 2;
        if (back <= 0) continue;
        const x = c2.p.x + Math.cos(ang) * back, y = c2.p.y + Math.sin(ang) * back;
        const pos = mod.checkPosition(c2.lvl, c2.p, x, y);
        if (!pos || pos.blockedBy >= 0) continue;
        c2.p.x = x; c2.p.y = y; c2.p.sector = pos.sector;
        c2.p.z = pos.floorZ; c2.p.floorZ = pos.floorZ; c2.p.ceilZ = pos.ceilZ;
        out.meleeSpotFound = 1;
        c2.w.splats = [];
        const r = mod.lineAttack(c2.w, c2.p, ang, mod.MELEE_RANGE, 0, 0);
        if (r.wall === undefined || r.sky) continue;
        if (c2.w.splats[0]) first = c2.w.splats[0].frame;
      }
      out.meleePuffFirstFrame = first;
    }

    /* The chain, walked a tic at a time off a spawned puff. Frames in STATE order, which for blood
     * is not sprite order -- so a port that read the sprite's own letters runs it backwards. */
    {
      const c3 = fresh();
      const puff = mod.spawnSplat(c3.w, "puff", c3.p.x, c3.p.y, c3.p.z + 20, 0);
      const seen = [];
      let tics = 0;
      const z0 = puff ? puff.z : 0;
      for (let i = 0; i < 64 && c3.w.splats.length; i += 1) {
        const cur = c3.w.splats[0];
        if (!seen.length || seen[seen.length - 1] !== cur.frame) seen.push(cur.frame);
        mod.runSplats(c3.w);
        tics += 1;
      }
      out.puffChainFrames = seen.join("");
      out.puffLifeTics = tics;
      // `MF_NOGRAVITY` and `momz = FRACUNIT`: it rises and never comes down.
      out.puffRose = puff && puff.z > z0 ? 1 : 0;
    }

    /* Blood has no `MF_NOGRAVITY`, so it is thrown up at two and falls to the floor. The two halves
     * are separate readings: a drop that never rose and a drop that never landed are different
     * defects and "it moved" cannot tell them apart. */
    {
      const c4 = fresh();
      const drop = mod.spawnSplat(c4.w, "blood", c4.p.x, c4.p.y, c4.p.floorZ + 40, 0);
      let peak = drop ? drop.z : 0;
      for (let i = 0; i < 64 && c4.w.splats.length; i += 1) {
        mod.runSplats(c4.w);
        if (drop) peak = Math.max(peak, drop.z);
      }
      out.bloodFell = drop && drop.z < peak ? 1 : 0;
      out.bloodLanded = drop && Math.abs(drop.z - drop.floorZ) < 0.001 ? 1 : 0;
    }

    /* The vertical jitter: `z += ((P_Random()-P_Random())<<10)`, a sixty-fourth of a unit a count.
     * Two readings, because a port that drops the jitter and one that scales it wrongly are both
     * wrong and only one of them is flat: the SPREAD says it varies, the bound says by how much. */
    {
      const c5 = fresh();
      const zs = [];
      for (let i = 0; i < 48; i += 1) {
        const s5 = mod.spawnSplat(c5.w, "puff", c5.p.x, c5.p.y, 100, 0);
        if (s5) zs.push(s5.z);
      }
      /* The empty sample is guarded rather than left to `Math.min()`'s Infinity and `[].every()`'s
       * vacuous true: a world with no splats at all would otherwise report the bound as HELD, so a
       * control that removes every mark would be declared against a reading it did not move. */
      if (zs.length) {
        const lo = Math.min(...zs), hi = Math.max(...zs);
        out.puffZSpread = Math.round((hi - lo) * 100) / 100;
        // 255 counts at a sixty-fourth each, either way: nothing may land outside +/-3.985.
        const bound = (255 * mod.SPLAT_Z_SHIFT) / 65536;
        out.puffZWithinJitter = zs.every((z) => Math.abs(z - 100) <= bound + 1e-9) ? 1 : 0;
      }
      out.puffZSamples = zs.length;
    }

    /* And it is DRAWN. The difference is taken against the same frame with the list emptied, so a
     * renderer that ignores `view.splats` and one that has no splats to draw are one reading. */
    {
      const c6 = fresh();
      const pos = mod.checkPosition(c6.lvl, c6.p, c6.p.x, c6.p.y);
      const eye = (pos ? pos.floorZ : 0) + 41;
      const ahead = 96;
      const sx = c6.p.x + Math.cos(c6.p.angle) * ahead;
      const sy = c6.p.y + Math.sin(c6.p.angle) * ahead;
      const mark = mod.spawnSplat(c6.w, "puff", sx, sy, eye, 0);
      const frameAt = (list) => {
        mod.renderFrame(rr, {
          x: c6.p.x, y: c6.p.y, z: eye, angle: c6.p.angle,
          sector: pos ? pos.sector : c6.p.sector, player: c6.p,
          missiles: [], mobjs: [], drops: [], splats: list,
        });
        return Uint8Array.from(rr.frame);
      };
      if (mark) {
        const drawn = frameAt(c6.w.splats);
        const withIt = rr.vissprites.length;
        const gone = frameAt([]);
        out.splatVissprites = withIt - rr.vissprites.length;
        let diff = 0;
        for (let i = 0; i < drawn.length; i += 1) if (drawn[i] !== gone[i]) diff += 1;
        out.splatPixels = diff;
      }
    }

    /* Puff or blood, decided by `MF_NOBLOOD` -- which in episode one is the barrel alone. Asked by
     * shooting a real monster and a real barrel, because the flag lives on the row and a reading
     * taken off `markHit` with a hand-built thing would test the fixture. */
    {
      const c7 = fresh();
      const mon = monstersOf(c7.w).find((x) => x.monster && x.health > 0);
      const bar = c7.w.mobjs.find((x) => x.type === 2035);
      out.bloodOnAMonster = -1;
      out.puffOnABarrel = -1;
      if (mon) {
        c7.w.splats = [];
        mod.markHit(c7.w, mon, { x: mon.x, y: mon.y, z: mon.z + 20 }, 20);
        out.bloodOnAMonster = c7.w.splats.filter((s) => s.kind === "blood").length;
      }
      if (bar) {
        c7.w.splats = [];
        mod.markHit(c7.w, bar, { x: bar.x, y: bar.y, z: bar.z + 20 }, 20);
        out.puffOnABarrel = c7.w.splats.filter((s) => s.kind === "puff").length;
      }
      out.barrelFound = bar ? 1 : 0;
    }

    /* The three damage bands, as the frame each starts on. One reading and not three clauses of
     * "it is smaller", because the bands are discrete and the boundary is the thing a port gets
     * wrong: 13 is the first big one and 9 the first middling one. */
    {
      const c8 = fresh();
      const mon8 = monstersOf(c8.w).find((x) => x.monster && x.health > 0);
      /* Asked through `markHit` and not through `spawnSplat` with `bloodStepFor` applied here.
       * The first version did the latter, and the control that collapses the bands patches
       * `markHit`'s call -- so the reading shared no code with the patch and reported a collapsed
       * engine as correct. "Attached to nothing", the second species in `CLAUDE.md`'s list. */
      const at = (dmg) => {
        c8.w.splats = [];
        if (!mon8) return "?";
        mod.markHit(c8.w, mon8, { x: mon8.x, y: mon8.y, z: mon8.z + 20 }, dmg);
        const s8 = c8.w.splats[0];
        return s8 ? s8.frame : "?";
      };
      out.bloodBands = [20, 13, 12, 9, 8, 1].map((d) => `${d}:${at(d)}`).join(" ");
      out.bloodBandTargetFound = mon8 ? 1 : 0;
    }

    /* The fullbright state. `FF_FULLBRIGHT` sits on `S_PUFF1` alone, so the answer is a step and
     * not a kind: a port carrying it as a per-kind flag lights all four frames of every puff. */
    {
      const c9 = fresh();
      const s9 = mod.spawnSplat(c9.w, "puff", c9.p.x, c9.p.y, c9.p.z + 20, 0);
      const full = [];
      for (let i = 0; i < 32 && c9.w.splats.length; i += 1) {
        full.push(mod.splatIsFull(c9.w.splats[0]) ? "1" : "0");
        mod.runSplats(c9.w);
      }
      out.puffFullByTic = full.join("");
      const b9 = mod.spawnSplat(c9.w, "blood", c9.p.x, c9.p.y, c9.p.z + 20, 0);
      out.bloodIsNeverFull = b9 && !mod.splatIsFull(b9) ? 1 : 0;
      void s9;
    }
  }

  /* ---- a monster turns on whatever hurt it (437) --
   *
   * `P_DamageMobj`'s target block, which this port did not have: it took `world.player` whatever
   * had fired, so a monster caught in another's crossfire turned on the reader. Doom's most
   * recognisable emergent behaviour was simply absent, and every clause above held -- the monster
   * still woke, still chased, still shot. What separates the two worlds is WHICH thing the target
   * points at, so every reading here is an identity and not a count of activity.
   */
  {
    const ctx = fresh();
    const mons = monstersOf(ctx.w).filter((m) => m.health > 0);
    out.infightPairFound = 0;
    out.switchedToTheShooter = -1;
    out.thresholdAfterSwitch = -1;
    out.heldThroughASecondShooter = -1;
    out.switchedOnceTheThresholdRan = -1;
    out.thresholdClearedOnADeadTarget = -1;
    out.selfDamageDidNotRetarget = -1;
    out.noSourceTakesThePlayer = -1;
    out.missileSourceIsTheOwner = -1;
    out.painlessHitDoesNotFightBack = -1;
    out.vilesInEpisodeOne = -1;

    /* Three monsters of one species, placed by hand at a clear spot: the map's own crowd cannot be
     * used, because which monster is where decides who can see whom and the reading would be
     * E1M1's geometry rather than the rule. They are given the SAME type on purpose -- Doom has no
     * same-species exemption for damage, only for missile collision (`sameSpecies`), so a port
     * that confused the two would pass a mixed fixture and fail this one. */
    const a = mons[0] || null;
    if (a) {
      const place = (m, dx, dy) => {
        m.x = a.x + dx; m.y = a.y + dy;
        m.sector = mod.sectorAt(ctx.lvl, m.x, m.y);
        const sec = ctx.lvl.sectors[m.sector];
        if (sec) { m.z = sec.floor; m.floorZ = sec.floor; m.ceilZ = sec.ceil; }
        m.target = null; m.threshold = 0; m.justHit = false;
      };
      const b = mons[1] || null, c = mons[2] || null;
      if (b && c) {
        place(a, 0, 0); place(b, 96, 0); place(c, -96, 0);
        out.infightPairFound = mod.sectorAt(ctx.lvl, b.x, b.y) >= 0
          && mod.sectorAt(ctx.lvl, c.x, c.y) >= 0 ? 1 : 0;
        // Out of the line of fire, and a target for A to switch away FROM.
        ctx.p.x = a.x; ctx.p.y = a.y + 512;
        a.target = ctx.p;

        // B shoots A. A was intent on the player; it must now be intent on B.
        mod.damageMobj(ctx.w, a, 1, b);
        out.switchedToTheShooter = a.target === b ? 1 : 0;
        out.thresholdAfterSwitch = a.threshold;

        /* C shoots A while the threshold still stands. The target must NOT move: this is the gate
         * that makes the switch sticky, and without it a crowd under fire all converge at once. */
        mod.damageMobj(ctx.w, a, 1, c);
        out.heldThroughASecondShooter = a.target === b ? 1 : 0;

        /* ...and once the threshold has run down, it switches. Counted down through the real chase
         * action and not by assigning zero, so the clause rests on `A_Chase`'s own decrement. */
        for (let i = 0; i < mod.BASE_THRESHOLD + 4 && a.threshold > 0; i += 1) {
          mod.doAction(ctx.w, a, "chase");
        }
        mod.damageMobj(ctx.w, a, 1, c);
        out.switchedOnceTheThresholdRan = a.target === c ? 1 : 0;

        /* A dead target clears the threshold at once rather than counting down, so a monster whose
         * quarrel is settled is free immediately. The reading is the THRESHOLD and not the target:
         * clearing it is what the chase tic does, and the switch happens on the next hit. */
        a.target = b; a.threshold = mod.BASE_THRESHOLD;
        b.health = 0;
        mod.doAction(ctx.w, a, "chase");
        out.thresholdClearedOnADeadTarget = a.threshold === 0 ? 1 : 0;
        b.health = 1;

        // `source !== target`: a splash must not turn a monster on itself.
        a.target = ctx.p; a.threshold = 0;
        mod.damageMobj(ctx.w, a, 1, a);
        out.selfDamageDidNotRetarget = a.target === ctx.p ? 1 : 0;

        /* No source at all -- a floor crush, or a shot this port cannot yet name a firer for. The
         * player is the only other thing a monster can be intent on, and a null target sends the
         * chase straight back to STAND. */
        a.target = null; a.threshold = 0;
        mod.damageMobj(ctx.w, a, 1, null);
        out.noSourceTakesThePlayer = a.target === ctx.p ? 1 : 0;

        /* A missile names its OWNER as the source and never itself: `P_DamageMobj (thing, tmthing,
         * tmthing->target, ...)`. A port passing the missile leaves the target pointing at a
         * projectile that is about to be removed. */
        a.target = ctx.p; a.threshold = 0;
        const shot = { owner: b };
        mod.damageMobj(ctx.w, a, 1, shot.owner);
        out.missileSourceIsTheOwner = a.target === b ? 1 : 0;

        /* `MF_JUSTHIT` is set INSIDE the pain branch. Asked of a monster with painChance 0, where
         * the roll can never succeed, so the answer is about the PLACEMENT and not about a lucky
         * sequence: a barrel has painChance 0 and so does nothing else here, which is why the
         * fixture zeroes the field on a real monster rather than finding one. */
        const saved = a.info.painChance;
        const info = { ...a.info, painChance: 0 };
        a.info = Object.freeze(info);
        a.justHit = false;
        mod.damageMobj(ctx.w, a, 1, b);
        out.painlessHitDoesNotFightBack = a.justHit === false ? 1 : 0;
        a.info = Object.freeze({ ...info, painChance: saved });
      }
    }
    /* The two `MT_VILE` clauses are transcribed and unreachable here, and the census is what makes
     * the zero a reading rather than an absence of one. */
    out.vilesInEpisodeOne = mons.filter((m) => m.type === mod.VILE).length;
  }

  /* ---- an item is out of reach above and below (438) --
   *
   * `P_TouchSpecialThing`'s first test, which this port did not have: a reader standing on a ledge
   * collected what lay in the pit below. Measured over three maps BEFORE the guard was written --
   * E1M1's rocket launcher sits at z -160 where a player at the same x/y stands at -24, and the old
   * code collected it across that 136-unit gap. The reader never goes down for it.
   */
  {
    out.ledgeItemFound = 0;
    out.ledgeGap = 0;
    out.pickupAcrossALedge = -1;
    out.reachAtFullHeight = -1;
    out.reachOneAboveFullHeight = -1;
    out.reachAtTheFloorBelowLimit = -1;
    out.reachOneBelowTheLimit = -1;
    out.deadPlayerCollectsNothing = -1;
    out.livePlayerStillCollects = -1;

    const lvl = mod.readLevel(wad, "E1M1");
    /* The real case, found by asking the map rather than by building one: a collectable thing whose
     * own floor is well below the floor a player standing at its x/y would be on. There is exactly
     * one such pair on E1M1 and it is the rocket launcher. */
    let pair = null;
    for (const th of lvl.things) {
      const info = mod.THING_SPRITES[th.type];
      if (!info || !info.pickup || th.absent) continue;
      const p0 = mod.spawnPlayer(lvl);
      const pos = mod.checkPosition(lvl, p0, th.x, th.y);
      if (!pos) continue;
      const gap = mod.thingZ(lvl, th, info) - pos.floorZ;
      if (gap > -64) continue;
      if (!pair || gap < pair.gap) pair = { th, gap, floorZ: pos.floorZ, pos };
    }
    out.ledgeItemFound = pair ? 1 : 0;
    if (pair) {
      out.ledgeGap = Math.round(pair.gap);
      const fresh2 = mod.readLevel(wad, "E1M1");
      const th2 = fresh2.things[lvl.things.indexOf(pair.th)];
      const p = mod.spawnPlayer(fresh2);
      p.x = th2.x; p.y = th2.y;
      p.z = pair.floorZ; p.floorZ = pair.floorZ; p.ceilZ = pair.pos.ceilZ;
      out.pickupAcrossALedge = mod.touchThings(fresh2, p).filter((g) => !g.refused).length;
    }

    /* Both edges of both bounds, over a thing placed at a known offset. The bounds are ASYMMETRIC
     * and that is the point: the full height above and only 8 below, so `Math.abs(delta) > height`
     * accepts an item 55 units down a hole. Asked as four readings and not two, because a test
     * written with `>=` where the original has `>` is wrong only at the edge. */
    {
      const at = (dz) => {
        const l2 = mod.readLevel(wad, "E1M1");
        const p = mod.spawnPlayer(l2);
        const info = mod.THING_SPRITES[2007];
        const th = { type: 2007, x: p.x, y: p.y, angle: 0, flags: 7, taken: false, absent: false,
          z: p.z + dz };
        void info;
        l2.things.push(th);
        p.ammo.bull = 0;
        return mod.touchThings(l2, p).filter((g) => !g.refused && g.type === 2007).length;
      };
      const h = mod.PLAYER_HEIGHT;
      out.reachAtFullHeight = at(h);                       // delta == height: `>` lets it through
      out.reachOneAboveFullHeight = at(h + 1);             // delta > height: refused
      out.reachAtTheFloorBelowLimit = at(-mod.PICKUP_REACH_BELOW);   // delta == -8: `<` keeps it
      out.reachOneBelowTheLimit = at(-mod.PICKUP_REACH_BELOW - 1);   // delta < -8: refused
    }

    /* "Dead thing touching. Can happen with a sliding player corpse." Both arms, so the reading is
     * about the HEALTH and not about a fixture that collects nothing either way. */
    {
      const l3 = mod.readLevel(wad, "E1M1");
      const p = mod.spawnPlayer(l3);
      const mk = () => {
        const th = { type: 2007, x: p.x, y: p.y, angle: 0, flags: 7, taken: false, absent: false,
          z: p.z };
        l3.things.push(th);
        return th;
      };
      /* ONE thing per arm. Sharing one made the live arm find it already `taken` under
       * `--control a-corpse-collects`, so that control moved both readings and the clause could
       * not say whether the live half still worked -- a fixture coupling, caught by the run. */
      mk();
      p.health = 0;
      out.deadPlayerCollectsNothing = mod.touchThings(l3, p).length === 0 ? 1 : 0;
      mk();
      p.health = 100;
      out.livePlayerStillCollects = mod.touchThings(l3, p)
        .filter((g) => !g.refused && g.type === 2007).length;
    }
  }

  /* ---- the distance is Doom's approximation, everywhere Doom uses it (439) --
   *
   * `P_AproxDistance` is `dx + dy - min/2`, which OVERSTATES a diagonal by up to 11.80% -- exactly
   * sqrt(1.25), its analytic maximum, at dy = dx/2. Every site in `p_enemy.c` and `p_mobj.c` that
   * measures a monster's distance uses it, and this port used `Math.hypot` at four of them. The
   * consequence was measured from OUTSIDE the engine before the change: 75 of 2,380 firing
   * decisions over three maps flip, 3.2%, and 0 of 2,380 melee tests do in real play.
   *
   * **That zero is why the readings here are STRADDLE geometries and not a census.** A sample taken
   * from the maps agrees in both worlds for the melee threshold, so the clause would invert, fire,
   * and verify nothing -- the sample has to be chosen by what the change does, which is to move a
   * distance across a fixed threshold. Each one puts a thing where the two functions fall on
   * OPPOSITE sides of the threshold the site compares against.
   */
  {
    // The formula itself, at the two angles that characterise it.
    out.aproxOnAnAxis = mod.aproxDistance(100, 0);
    out.aproxAtTheWorstAngle = Math.round(1000 * mod.aproxDistance(2, 1) / Math.hypot(2, 1)) / 1000;
    let understates = 0;
    for (let dx = 0; dx <= 64; dx += 1) {
      for (let dy = 0; dy <= 64; dy += 1) {
        if (mod.aproxDistance(dx, dy) + 1e-9 < Math.hypot(dx, dy)) understates += 1;
      }
    }
    out.aproxNeverUnderstates = understates === 0 ? 1 : 0;

    /** A point whose true distance is `want` and whose approximation is 11.80% more: dy = dx/2. */
    const straddleAt = (want) => {
      const k = want / Math.sqrt(1.25);
      return { dx: k, dy: k / 2 };
    };

    out.meleeStraddleIsAStraddle = -1;
    out.meleeBitesAcrossTheStraddle = -1;
    out.lookStraddleIsAStraddle = -1;
    out.lookSpotFound = 0;
    out.lookWakesAcrossTheStraddle = -1;

    /* The melee threshold is `MELEE_RANGE - MELEE_CHECK_SLACK + target.radius`, read off the engine
     * rather than written as 60: a clause spelling the number would agree with a port that changed
     * the threshold and the distance together. */
    {
      const ctx2 = fresh();
      const mo = monstersOf(ctx2.w).find((m) => m.health > 0 && m.info.melee);
      if (mo) {
        const reach = mod.MELEE_RANGE - mod.MELEE_CHECK_SLACK + ctx2.p.radius;
        // True distance just inside the reach; approximated distance just outside it.
        const { dx, dy } = straddleAt(reach - 4);
        out.meleeStraddleIsAStraddle =
          Math.hypot(dx, dy) < reach && mod.aproxDistance(dx, dy) >= reach ? 1 : 0;
        ctx2.p.x = mo.x + dx; ctx2.p.y = mo.y + dy;
        const pos = mod.checkPosition(ctx2.lvl, ctx2.p, ctx2.p.x, ctx2.p.y);
        if (pos) { ctx2.p.z = pos.floorZ; ctx2.p.floorZ = pos.floorZ; ctx2.p.sector = pos.sector; }
        mo.target = ctx2.p;
        mo.phase = mod.MOBJ.WALK;
        mo.justAttacked = false;
        mod.doAction(ctx2.w, mo, "chase");
        // Doom declines the bite: the approximated distance is outside the reach.
        out.meleeBitesAcrossTheStraddle = mo.phase === mod.MOBJ.ATTACK ? 1 : 0;
      }
    }

    /* `P_LookForPlayers`' behind-the-back exception compares against `MELEERANGE` itself, so its
     * straddle sits at a different distance from the melee one -- which is why they are two
     * readings and not one. The player is placed BEHIND the monster, where the arc refuses and
     * only the "if real close, react anyway" clause can wake it. */
    {
      const ctx3 = fresh();
      const { dx, dy } = straddleAt(mod.MELEE_RANGE - 4);
      out.lookStraddleIsAStraddle = Math.hypot(dx, dy) < mod.MELEE_RANGE
        && mod.aproxDistance(dx, dy) > mod.MELEE_RANGE ? 1 : 0;
      /* The candidate is chosen by whether the straddle spot is STANDABLE and has a clear line, not
       * by taking the first awake monster. E1M1's first one has no sight line there, so the first
       * version of this fixture reported "did not wake" in BOTH worlds and the control moved
       * nothing: a rig that cannot see its subject measures the geometry, not the rule. */
      const mo = monstersOf(ctx3.w).find((m) => {
        if (m.health <= 0 || m.deaf) return false;
        const back = m.angle + Math.PI;
        const x = m.x + dx * (Math.cos(back) >= 0 ? 1 : -1);
        const y = m.y + dy * (Math.sin(back) >= 0 ? 1 : -1);
        const at = mod.checkPosition(ctx3.lvl, ctx3.p, x, y);
        return Boolean(at) && at.blockedBy < 0 && mod.sightBetween(ctx3.lvl, x, y, m.x, m.y);
      });
      out.lookSpotFound = mo ? 1 : 0;
      if (mo) {
        /* Behind its back, so the arc test refuses and only the "if real close, react anyway"
         * clause can wake it. The offset keeps the straddle's OWN dx:dy ratio and is only given
         * the signs that put it behind -- a straddle rotated onto an axis is not a straddle, since
         * the approximation is exact there, and that is the trap this fixture is built around. */
        const behind = mo.angle + Math.PI;
        ctx3.p.x = mo.x + dx * (Math.cos(behind) >= 0 ? 1 : -1);
        ctx3.p.y = mo.y + dy * (Math.sin(behind) >= 0 ? 1 : -1);
        const pos = mod.checkPosition(ctx3.lvl, ctx3.p, ctx3.p.x, ctx3.p.y);
        if (pos) { ctx3.p.z = pos.floorZ; ctx3.p.floorZ = pos.floorZ; ctx3.p.sector = pos.sector; }
        mo.target = null;
        mo.phase = mod.MOBJ.STAND;
        ctx3.w.soundTarget = [];
        mod.doAction(ctx3.w, mo, "look");
        out.lookWakesAcrossTheStraddle = mo.target ? 1 : 0;
      }
    }
  }

  /* ---- the chase direction is `P_NewChaseDir`, not an angle (440) ----------------------------
   *
   * `p_enemy.c:363-489`. The port picked the direction whose angle was nearest the target's and
   * then spiralled outward, which is a plausible invention and not the original. What the original
   * does instead is: one candidate per axis with a ten-unit dead zone, the DIAGONAL of the two
   * first, then the two axes in an order a roll may swap, then the direction it was already on,
   * then a sweep of all eight in a randomly chosen direction -- and at every one of those steps the
   * TURNAROUND is excluded, taken only as the last resort after everything else has failed.
   *
   * The consequence was measured from outside before the change, by walking E1M1's 29 monsters at
   * the player for 400 tics and counting direction changes that were straight reversals: **339 of
   * 530, 64.0%, against 59 of 539 after**. That is the oscillation a reader sees as a monster
   * twitching back and forth at a corner instead of coming round it.
   *
   * The fixtures are SPOTS CHOSEN BY HOW MANY DIRECTIONS STEP FROM THEM, found by stepping all
   * eight from a 32-unit lattice over the whole map: 8,009 spots are fully open, 116 have exactly
   * one free direction, 175 have two. An open spot is where a route decision is visible at all --
   * every candidate succeeds, so the OUTCOME is the choice and not the geometry. A one-way spot is
   * the only place the last resort can be reached. */
  {
    const { w, p, lvl } = fresh();
    const proto = monstersOf(w).find((x) => x.health > 0);
    /* A monster of that row standing at a chosen spot, floor and sector resolved by the engine's
     * own `checkPosition` -- a thing whose `z` is the SPAWN sector's floor steps nowhere. */
    const place = (x, y, dir) => {
      const m = { ...proto, x, y, moveDir: dir, moveCount: 0, target: null };
      const pos = mod.checkPosition(lvl, m, x, y, w);
      if (!pos) return null;
      m.z = pos.floorZ; m.floorZ = pos.floorZ; m.ceilZ = pos.ceilZ; m.sector = pos.sector;
      return m;
    };
    /* The decision, as a direction and the number of `P_Random` reads it cost. The read count is
     * what pins the ORDER of the `||` in the swap test: the original puts the roll first, so a
     * route that returns on the diagonal never reaches it and costs exactly one read. */
    const decide = (x, y, dir, dx, dy) => {
      const m = place(x, y, dir);
      if (!m) return { dir: -99, reads: -1 };
      m.target = { x: x + dx, y: y + dy, z: m.z, health: 100 };
      const before = w.rnd.index;
      mod.newChaseDir(w, m);
      return { dir: m.moveDir, reads: w.rnd.index - before };
    };

    const OPEN_X = 1248, OPEN_Y = 1208;       // one of the 8,009, in the opening courtyard
    const ONE_WAY_X = -672, ONE_WAY_Y = 376;  // only DI_NORTHEAST steps from here
    const TWO_WAY_X = -544, TWO_WAY_Y = 376;  // only DI_NORTH and DI_NORTHWEST

    out.openSpotFound = place(OPEN_X, OPEN_Y, -1) ? 1 : 0;
    out.oneWaySpotFound = place(ONE_WAY_X, ONE_WAY_Y, -1) ? 1 : 0;
    out.twoWaySpotFound = place(TWO_WAY_X, TWO_WAY_Y, -1) ? 1 : 0;

    // "try direct route": the diagonal, by `diags[]`'s own index, in all four quadrants.
    const ne = decide(OPEN_X, OPEN_Y, -1, 200, 200);
    out.routeNorthEast = ne.dir;
    out.routeNorthWest = decide(OPEN_X, OPEN_Y, -1, -200, 200).dir;
    out.routeSouthEast = decide(OPEN_X, OPEN_Y, -1, 200, -200).dir;
    out.routeSouthWest = decide(OPEN_X, OPEN_Y, -1, -200, -200).dir;
    out.routeReads = ne.reads;

    /* The ten-unit dead zone: a target within it on one axis contributes NO candidate for that
     * axis, so the monster walks the other one rather than diagonally. */
    out.deadZoneOnY = decide(OPEN_X, OPEN_Y, -1, 200, 5).dir;
    out.deadZoneOnX = decide(OPEN_X, OPEN_Y, -1, 5, 200).dir;
    out.deadZoneReads = decide(OPEN_X, OPEN_Y, -1, 200, 5).reads;
    /* The same count on a TALL approach, where `abs(deltay)>abs(deltax)` is true. Both operands
     * are live in the original's order and only the second is in the other, so this is the one
     * reading that can see which way round the `||` is written. */
    out.tallApproachReads = decide(OPEN_X, OPEN_Y, -1, 5, 200).reads;

    /* The turnaround exclusion, as ONE geometry read twice. The target is due west in both; the
     * only difference is which way the monster was already facing. Already heading east, it keeps
     * going east AWAY from the target rather than reversing; from no heading at all, it turns and
     * goes straight at it. Every candidate steps from an open spot, so nothing here is geometry. */
    out.awayFromAnOldDir = decide(OPEN_X, OPEN_Y, 0, -200, 0).dir;
    out.towardWithNoOldDir = decide(OPEN_X, OPEN_Y, -1, -200, 0).dir;

    /* And the exclusion applies to the DIAGONAL too, which is a separate test in the original and
     * so a separate reading here. The target is up-and-right, making the direct route
     * DI_NORTHEAST; the monster is already heading DI_SOUTHWEST, whose opposite that is. The
     * answer must be one of the two AXES -- which one depends on the swap roll, so the reading is
     * "not the diagonal" rather than a direction. */
    const diagExcluded = decide(OPEN_X, OPEN_Y, 5, 200, 200).dir;
    out.diagonalRefusedAsTurnaround = diagExcluded === 0 || diagExcluded === 2 ? 1 : 0;

    /* The last resort. From the one-way spot the single direction that steps IS the turnaround, so
     * the diagonal, both axes, the old direction and the whole eight-way sweep all fail first. An
     * engine that merely refuses the turnaround is stuck here and answers DI_NODIR. */
    out.turnaroundTakenLast = decide(ONE_WAY_X, ONE_WAY_Y, 5, -200, -200).dir;
    /* From the two-way spot the exclusion decides WHICH of two survivors is taken, and the pair is
     * read both ways round so neither answer can be the sweep's order by luck. */
    out.twoWayRefusingNorth = decide(TWO_WAY_X, TWO_WAY_Y, 6, -200, -200).dir;
    out.twoWayRefusingNorthWest = decide(TWO_WAY_X, TWO_WAY_Y, 7, -200, -200).dir;
  }

  /* The reversal census: the headline measurement, taken the same way in both worlds. */
  {
    const { w, p } = fresh();
    const ms = monstersOf(w).filter((x) => x.health > 0);
    for (const m of ms) { m.target = p; mod.setPhase(m, mod.MOBJ.WALK); }
    let changes = 0, reversals = 0;
    for (let i = 0; i < 400; i += 1) {
      const was = ms.map((m) => m.moveDir);
      for (const m of ms) { const a = mod.runMobjTic(m); if (a) mod.doAction(w, m, a); }
      ms.forEach((m, k) => {
        const a = was[k], b = m.moveDir;
        if (b === -1 || a === -1 || a === b) return;
        changes += 1;
        if (b === (a + 4) % 8) reversals += 1;
      });
    }
    out.packMonsters = ms.length;
    out.packChanges = changes > 0 ? 1 : 0;
    out.packReversalPercent = Math.round((100 * reversals) / Math.max(1, changes));
  }

  /* ---- `A_Chase`'s head, in the original's order (441) ---------------------------------------
   *
   * Four mechanisms this port did not have, all in `p_enemy.c:671-775`, and the first is the one a
   * reader meets: `A_Chase`'s opening test is `!target || !(target->flags&MF_SHOOTABLE)`, not
   * "is there a target". A monster that kills another holds a pointer to the corpse, and with only
   * a null test it chases that corpse for ever and never notices the player.
   */
  {
    const { w, p } = fresh();
    p.health = 100000;            // the player survives, so the only deaths are the monsters'
    const ms = monstersOf(w).filter((x) => x.health > 0);
    for (const m of ms) { m.target = p; mod.setPhase(m, mod.MOBJ.WALK); }
    /* Every even monster is pointed at its odd neighbour, then that one dies -- which is what
     * infighting leaves behind, and the state the null test cannot get out of. */
    for (let i = 0; i < ms.length - 1; i += 2) {
      ms[i].target = ms[i + 1];
      mod.damageMobj(w, ms[i + 1], 1000, ms[i]);
    }
    for (let i = 0; i < 300; i += 1) {
      for (const q of w.mobjs) { const act = mod.runMobjTic(q); if (act) mod.doAction(w, q, act); }
    }
    const alive = ms.filter((m) => m.health > 0);
    const dead = alive.filter((m) => m.target && m.target !== p && m.target.health <= 0);
    out.corpseFixtureSurvivors = alive.length > 4 ? 1 : 0;
    /* **The reading is the PHASE and not the pointer.** A monster that gives up keeps pointing at
     * what it killed -- `P_SetMobjState(actor, spawnstate)` does not clear `target` -- so a census
     * of dead pointers counts the correct behaviour too and moved by 2 where this moves by 13. */
    out.walkingAtACorpse = dead.filter((m) => m.phase !== mod.MOBJ.STAND).length;
    out.gaveUpAtACorpse = dead.filter((m) => m.phase === mod.MOBJ.STAND).length > 4 ? 1 : 0;
  }

  /* The active sound's roll. There is no sound output, and the READ is still taken: `P_Random` is
   * one table with one cursor, so a read nobody hears still advances it and dropping it moves
   * every later roll in the game. The reading is what one chase tic costs. */
  {
    const { w, p } = fresh();
    const m = monstersOf(w).find((x) => x.health > 0);
    m.target = p;
    mod.setPhase(m, mod.MOBJ.WALK);
    m.moveDir = 0; m.moveCount = 99;      // a direction and a counter, so no `P_NewChaseDir` runs
    const before = w.rnd.index;
    mod.doAction(w, m, "chase");
    out.chaseTicRolls = w.rnd.index - before;
    out.chaseGrunts = w.stats.grunted >= 0 ? 1 : 0;
  }

  return out;
}

const mainMod = await import("../../src/bin/doom.mjs");
const BASE = readingsOf(mainMod);

/* ---- clauses ------------------------------------------------------------------------------- */

ok("the level's monsters become mobjs", BASE.mobjsSpawned > 0, { spawned: BASE.mobjsSpawned });
ok("a harder skill never places fewer monsters, and the default is in between",
  BASE.skillRises === 1 && BASE.defaultIsMiddling === 1,
  { perSkill: BASE.perSkill });
ok("and every monster placed is one the engine's own filter admits",
  BASE.allSpawnedAppear === 1 && BASE.mpNeverAppears === 1,
  { admitted: BASE.allSpawnedAppear, multiplayerThings: BASE.mpThingsInMap,
    mpRefused: BASE.mpNeverAppears });
ok("a standing monster cycles its frames", BASE.standingFrameMoved === 1,
  { moved: BASE.standingFrameMoved, types: BASE.cyclingTypes });
ok("and a death run ends on its last frame and stays there",
  BASE.deadFrame === BASE.deadLastFrame && BASE.deadHolds === 1,
  { frame: BASE.deadFrame, last: BASE.deadLastFrame, holds: BASE.deadHolds });
ok("the map offers a monster with a clear line to stand in front of, behind, and shoot",
  BASE.frontFixtureFound === 1 && BASE.backFixtureFound === 1 && BASE.hurtFixtureFound === 1
  && BASE.shootFixtureFound === 1,
  { front: BASE.frontFixtureFound, back: BASE.backFixtureFound, hurt: BASE.hurtFixtureFound,
    shoot: BASE.shootFixtureFound });
ok("a monster wakes to a player in front of it", BASE.wakesInFront === 1,
  { woke: BASE.wakesInFront });
ok("and ignores one behind it while unhurt", BASE.ignoresBehind === 1,
  { ignored: BASE.ignoresBehind });
ok("but comes after whatever shot it in the back, where the look alone does not",
  BASE.hurtSeesBehind === 1 && BASE.lookAloneStillMissesTheBack === 1,
  { tookTheShooter: BASE.hurtSeesBehind, lookAloneMissed: BASE.lookAloneStillMissesTheBack });
ok("a woken monster closes the distance",
  BASE.chaseClosed === 1 && BASE.chaseMoved === 1,
  { closed: BASE.chaseClosed, moved: BASE.chaseMoved });
ok("and moves in one of Doom's eight directions, turning on the 22.5-degree grid between them",
  BASE.walksEightDirections === 1 && BASE.turnsOnTheHalfGrid === 1
  && BASE.offTheFortyFiveGrid === 1,
  { dirInRange: BASE.walksEightDirections, onHalfGrid: BASE.turnsOnTheHalfGrid,
    offTheFortyFive: BASE.offTheFortyFiveGrid });
ok("damage with no armour comes off health whole",
  BASE.unarmoredTook === 30 && BASE.unarmoredHealth === 70,
  { took: BASE.unarmoredTook, health: BASE.unarmoredHealth });
ok("green armour absorbs a third and blue a half",
  BASE.green === "20/10" && BASE.blue === "15/15", { green: BASE.green, blue: BASE.blue });
ok("and running out of armour drops its class", BASE.classAfterRunningOut === 0,
  { cls: BASE.classAfterRunningOut });
ok("a lethal hit kills and health floors at zero",
  BASE.lethalKills === 1 && BASE.healthFloor === 0,
  { dead: BASE.lethalKills, health: BASE.healthFloor });
/* `P_GunShot` rolls `5*(P_Random()%3+1)`, so a bullet does 5, 10 or 15 and the pull count is a
 * RANGE rather than a quotient. Asserting `ceil(hp/10)` was asserting the mean, which is what the
 * table held before `P_Random` was ported -- the clause and the code shared one invention, so it
 * passed. The bounds are the roll's own extremes. */
ok("the pistol kills within the range its roll allows",
  BASE.pullsToKill >= Math.ceil(BASE.targetHp / 15)
  && BASE.pullsToKill <= Math.ceil(BASE.targetHp / 5)
  && BASE.killCounted === 1,
  { hp: BASE.targetHp, pulls: BASE.pullsToKill, killed: BASE.killCounted,
    bounds: [Math.ceil(BASE.targetHp / 15), Math.ceil(BASE.targetHp / 5)] });
ok("and spends one bullet a pull", BASE.ammoSpent === BASE.pullsToKill,
  { spent: BASE.ammoSpent, pulls: BASE.pullsToKill });
ok("and what it kills enters its death run", BASE.targetDiedInDeathPhase === 1,
  { phase: BASE.targetDiedInDeathPhase });
ok("and its corpse can be walked over", BASE.killedThingSolid === 0
  && BASE.corpseStopsBlocking === 1,
  { stillSolid: BASE.killedThingSolid, walkable: BASE.corpseStopsBlocking });
ok("an empty gun refuses and spends nothing",
  BASE.dryRefused === 1 && BASE.dryWhy === "out of ammo" && BASE.dryAmmo === 0,
  { refused: BASE.dryRefused, why: BASE.dryWhy });
ok("the shotgun throws seven pellets for one shell",
  BASE.shotgunPellets === 7 && BASE.shotgunShellsLeft === 3,
  { pellets: BASE.shotgunPellets, shells: BASE.shotgunShellsLeft });
ok("a wall shortens a shot", BASE.someRayWasShortened === 1,
  { of: BASE.raysTried, hitAWall: BASE.raysHitAWall });
ok("and a monster behind one is not hit through it",
  BASE.hiddenFound === 1 && BASE.hiddenSurvived === 1,
  { found: BASE.hiddenFound, survived: BASE.hiddenSurvived });
ok("a barrel is a shootable mobj and not scenery, and it is not a monster",
  BASE.barrelsAsMobjs === 22 && BASE.barrelsLeftAsFurniture === 0 && BASE.barrelHp === 20
  && BASE.barrelHasAI === 0 && BASE.barrelSolid === 1,
  { asMobjs: BASE.barrelsAsMobjs, stillFurniture: BASE.barrelsLeftAsFurniture,
    hp: BASE.barrelHp, hasAI: BASE.barrelHasAI, solid: BASE.barrelSolid });
ok("...and it explodes 15 tics after it dies, from its own sprite, having stopped blocking",
  BASE.barrelBoomTic === 14 && BASE.barrelDiesSolid === 0 && BASE.barrelDeathSprite === 1,
  { boomAtTic: BASE.barrelBoomTic, stillSolid: BASE.barrelDiesSolid,
    ownSprite: BASE.barrelDeathSprite });
ok("...so one shot into a row of them sets off more than one",
  BASE.barrelHasANeighbour === 1 && BASE.barrelChainExplosions > 1,
  { neighbourFound: BASE.barrelHasANeighbour, explosions: BASE.barrelChainExplosions });
ok("a splash falls off linearly and its radius is its damage",
  BASE.splashAt0 === 128 && BASE.splashAt32 === 96 && BASE.splashAt64 === 64
  && BASE.splashAt127 === 1 && BASE.splashAt128 === 0,
  { at0: BASE.splashAt0, at32: BASE.splashAt32, at64: BASE.splashAt64,
    at127: BASE.splashAt127, at128: BASE.splashAt128 });
ok("...and its distance is Chebyshev, so the blast is a square and not a circle",
  BASE.splashDiagonal === 38 && BASE.splashDiagonal !== BASE.splashDiagonalEuclid,
  { tookDiagonally: BASE.splashDiagonal, wouldBeByEuclid: BASE.splashDiagonalEuclid });
ok("...and it does not go round a corner, over every pair in range on the map",
  BASE.splashInRange > 10 && BASE.splashSightAgrees === BASE.splashInRange
  && BASE.splashSparedForNoSight > 0,
  { inRange: BASE.splashInRange, sightAgrees: BASE.splashSightAgrees,
    sparedForNoSight: BASE.splashSparedForNoSight });
ok("a bullet leaves the eye `shootz` names, which is not the one the renderer draws from",
  BASE.shootEyeAbove === 36 && BASE.shootEyeAbove !== 41,
  { above: BASE.shootEyeAbove, viewHeight: 41 });
ok("a level shot hits a monster level with the shooter, over three maps",
  BASE.slopePlaced > 200 && BASE.slopeAtLevel > 200
  && BASE.slopeLevelHitLevel / BASE.slopeAtLevel > 0.9
  && BASE.slopeLevelHitAimed === BASE.slopeLevelHitLevel,
  { placed: BASE.slopePlaced, atLevel: BASE.slopeAtLevel,
    hitLevel: BASE.slopeLevelHitLevel, hitAimed: BASE.slopeLevelHitAimed });
ok("...and misses every monster whose body is clear of that eye",
  BASE.slopeOffLevel >= 20 && BASE.slopeOffHitLevel === 0,
  { offLevel: BASE.slopeOffLevel, hitByALevelShot: BASE.slopeOffHitLevel });
ok("...which the aim pass then finds, for the ones inside Doom's own aim window",
  BASE.slopeOffHitAimed > 0 && BASE.slopeOffHitAimed < BASE.slopeOffLevel
  && BASE.slopeAimFound > BASE.slopeAtLevel * 0.8,
  { hitWhenAimed: BASE.slopeOffHitAimed, of: BASE.slopeOffLevel,
    aimFoundATarget: BASE.slopeAimFound });
/* The fixture's own validity, and the figure is SKILL-dependent: the sweep that chose this spot
 * ran at skill 3 and counted 21 hearers without sight, while this rig builds its world at
 * `SKILL_DEFAULT` and counts 6. Both are correct readings of different monster sets -- a harder
 * skill places more monsters -- so the clause is written against the one this rig produces. The
 * threshold is a margin under that, not a tolerance band around it. */
ok("a monster notices a player standing against its back",
  BASE.touchedFromBehind >= 20
  && BASE.wokeTouchedFromBehind >= BASE.touchedFromBehind - 3,
  { touched: BASE.touchedFromBehind, woke: BASE.wokeTouchedFromBehind });
ok("the fixture has a monster that actually walked away from its spawn",
  BASE.monstersThatWalked >= 1 && BASE.walkedFromSpawn > 48,
  { walked: BASE.monstersThatWalked, unitsFromSpawn: BASE.walkedFromSpawn });
ok("a monster that walked is drawn where it is", BASE.livePixels > 0,
  { pixelsDependingOnTheLiveMobj: BASE.livePixels });
ok("and a monster draws nothing at all without its live mobj",
  BASE.spritesFromAThingsOwnCopy === 0,
  { spritesDrawnFromTheThingsOwnCopy: BASE.spritesFromAThingsOwnCopy });
ok("the loud spot is still standable and still has hearers who cannot see it",
  BASE.loudSpotStandable === 1 && BASE.hearWithoutSight >= 5,
  { standable: BASE.loudSpotStandable, hearWithoutSight: BASE.hearWithoutSight,
    atSkill3: 21 });
ok("nothing wakes while the player keeps quiet", BASE.wokeWhileSilent === 0,
  { woke: BASE.wokeWhileSilent });
ok("but one gunshot wakes monsters that cannot see the player",
  BASE.wokeAfterAShot > 0 && BASE.wokeByEar === BASE.wokeAfterAShot,
  { woke: BASE.wokeAfterAShot, byEar: BASE.wokeByEar, whileSilent: BASE.wokeWhileSilent });
ok("a shot is heard in part of the map and not all of it",
  BASE.sectorsReached > 0 && BASE.sectorsReached < BASE.sectorsTotal,
  { reached: BASE.sectorsReached, ofSectors: BASE.sectorsTotal });
ok("and never in a sector with no headroom, since sound crosses an opening",
  BASE.airlessReached === 0, { airlessReached: BASE.airlessReached });
ok("the map marks some monsters deaf, so the ambush bit is exercised",
  BASE.deafMonsters > 0, { deaf: BASE.deafMonsters });
ok("the map's REJECT table is read at its full size", BASE.rejectInUse === 1
  && BASE.rejectBytes === BASE.rejectNeeds,
  { bytes: BASE.rejectBytes, needs: BASE.rejectNeeds, inUse: BASE.rejectInUse });
ok("and it refuses most of the map's sector pairs", BASE.rejectedPairs === 23490,
  { rejected: BASE.rejectedPairs, ofPairs: 182 * 182 });
ok("...contradicting the geometry nowhere, so on this map it is an optimisation",
  BASE.rejectContradictions === 0,
  { contradictions: BASE.rejectContradictions, sectorsSampled: BASE.rejectSectorsSampled });
ok("a truncated REJECT is ignored whole rather than honoured for its head",
  BASE.shortTableRejects === 0, { rejectsUnderAShortTable: BASE.shortTableRejects });
ok("a monster at point blank fires on every opportunity", BASE.firesPointBlank === 100,
  { percent: BASE.firesPointBlank });
ok("and one across the level fires on about a fifth of them",
  BASE.firesAcrossTheLevel >= 18 && BASE.firesAcrossTheLevel <= 25,
  { percent: BASE.firesAcrossTheLevel, doomsFigure: 22 });
ok("...which is Doom's clamp, so 200 units and 2,000 are the same roll",
  Math.abs(BASE.firesAtTheClamp - BASE.firesAcrossTheLevel) <= 2,
  { atClamp: BASE.firesAtTheClamp, acrossTheLevel: BASE.firesAcrossTheLevel });
ok("and the near-to-far ratio is the distance arithmetic and not merely its shape",
  BASE.firesPointBlank >= 4 * BASE.firesAcrossTheLevel,
  { pointBlank: BASE.firesPointBlank, acrossTheLevel: BASE.firesAcrossTheLevel,
    acrossARoom: BASE.firesAcrossARoom });
ok("the map offers a shooter with a clear line", BASE.missileFixtureFound === 1,
  { found: BASE.missileFixtureFound });
ok("a monster's attack throws a projectile rather than tracing",
  BASE.attackThrewAMissile === 1 && BASE.attackSaidMissile === 1,
  { threw: BASE.attackThrewAMissile, said: BASE.attackSaidMissile });
ok("a fireball travels at its own speed rather than arriving",
  BASE.movedOneTic === BASE.missileSpeed && BASE.missileTics === 1,
  { perTic: BASE.movedOneTic, speed: BASE.missileSpeed, tookTics: BASE.missileTics });
ok("and it hurts the player it reaches", BASE.missileHurt === 1, { hurt: BASE.missileHurt });
ok("but stepping out of its way avoids it entirely", BASE.dodgedDamage === 0,
  { damageWhenDodged: BASE.dodgedDamage });
ok("a bystander in the ray is hit, and the same bystander in a pit is flown over",
  BASE.bystanderAtLevelHurt === 1 && BASE.bystanderInPitHurt === 0
  && BASE.flewOverTheBystander > 0,
  { atLevel: BASE.bystanderAtLevelHurt, inPit: BASE.bystanderInPitHurt,
    overhead: BASE.flewOverTheBystander });
ok("a monster's missile detonates on its own kind and does it no damage at all",
  BASE.kinWasHurt === 0 && BASE.kinStoppedTheShot === 1 && BASE.foeWasHurt === 1,
  { kinHurt: BASE.kinWasHurt, stopped: BASE.kinStoppedTheShot, foeHurt: BASE.foeWasHurt });
ok("a missile carrying downward momentum explodes at the floor and rests on it",
  BASE.missileReachedTheFloor === 1 && BASE.missileRestedOnTheFloor === 1,
  { reached: BASE.missileReachedTheFloor, rested: BASE.missileRestedOnTheFloor });
ok("solid furniture stops a missile, and takes no damage doing it",
  BASE.furnitureStoppedTheShot === 1 && BASE.furnitureTookNoDamage === 1,
  { stopped: BASE.furnitureStoppedTheShot, unharmed: BASE.furnitureTookNoDamage });
ok("and every solid thing stands at its own z, most of them off the ground",
  BASE.solidsPlacedAtTheirOwnZ === "57 of 57" && BASE.solidsOffTheGround > 0,
  { placed: BASE.solidsPlacedAtTheirOwnZ, offTheGround: BASE.solidsOffTheGround });
ok("a corpse stops blocking the corridor", BASE.corpseStoppedBlocking === 1,
  { cleared: BASE.corpseStoppedBlocking });
ok("a dead player cannot shoot or walk, and the view drops",
  BASE.deadCannotFire === 1 && BASE.deadCannotWalk === 1 && BASE.deadViewDrops === 1,
  { fire: BASE.deadCannotFire, walk: BASE.deadCannotWalk, view: BASE.deadViewDrops });
/* Every figure here is `info.c`'s, transcribed per type and asserted as one string: the Cyberdemon
 * is the one monster with a single pain state and the Cacodemon the one with three. The frames are
 * asserted beside the lengths because the imp had the right length for the wrong frame once its
 * `pain` field was added, and a length alone would have passed. */
ok("a flinch lasts exactly as long as info.c's pain states, per type, on the right frame",
  BASE.painTypes === 10
  && BASE.painRuns === "7:6 9:6 16:10 58:4 3001:4 3002:4 3003:4 3004:6 3005:12 3006:6"
  && BASE.painFirstFrames === "IGGHHHHGEE",
  { types: BASE.painTypes, runs: BASE.painRuns, frames: BASE.painFirstFrames });

ok("a dead monster leaves the weapon it was carrying, and the rest leave nothing",
  BASE.dropCensus === "9:10 3004:4" && BASE.dropsMade === 14 && BASE.dropsCounted === 14,
  { census: BASE.dropCensus, drops: BASE.dropsMade, counted: BASE.dropsCounted,
    killed: BASE.monstersKilled });
ok("...on the world's own list and never on the shared map, each resting on its floor",
  BASE.dropsOnTheLevel === 0 && BASE.sharedLevelExtraPickups === 0
  && BASE.dropsMarked === 14
  && BASE.dropsOnTheirFloor === 14,
  { onTheLevel: BASE.dropsOnTheLevel, extraPickupsInALaterWorld:
      BASE.sharedLevelExtraPickups,
    marked: BASE.dropsMarked, onTheirFloor: BASE.dropsOnTheirFloor });
ok("a dropped clip gives half of what a found one gives",
  BASE.foundClipGives === 10 && BASE.droppedClipGives === 5,
  { found: BASE.foundClipGives, dropped: BASE.droppedClipGives });
ok("...and the halving reaches no item a monster cannot drop",
  BASE.foundBoxGives === 50 && BASE.droppedBoxGives === 50,
  { found: BASE.foundBoxGives, dropped: BASE.droppedBoxGives });
ok("a dropped shotgun carries one clip of shells where a found one carries two",
  BASE.foundShotgunGives === 8 && BASE.droppedShotgunGives === 4,
  { found: BASE.foundShotgunGives, dropped: BASE.droppedShotgunGives });
ok("the drop is drawn where it fell", BASE.dropperFound === 1 && BASE.dropViewpointFound === 1
  && BASE.dropVissprites === 1 && BASE.dropPixels > 0,
  { dropper: BASE.dropperFound, viewpoint: BASE.dropViewpointFound,
    sprites: BASE.dropVissprites, pixels: BASE.dropPixels });
ok("and a reader can pick it up off the floor, once",
  BASE.dropTaken === 1 && BASE.dropSaidDropped === 1 && BASE.dropIndexIsNegative === 1
  && BASE.ammoFromTheDrop === 5 && BASE.dropMarkedTaken === 1
  && BASE.secondTouchOfTheDrop === 0,
  { took: BASE.dropTaken, said: BASE.dropSaidDropped, index: BASE.dropIndexIsNegative,
    ammo: BASE.ammoFromTheDrop, marked: BASE.dropMarkedTaken,
    secondTouch: BASE.secondTouchOfTheDrop });

/* The mark a bullet leaves (436). `A` and `C` are state letters, not guesses: `S_PUFF1` is frame 0
 * and `S_PUFF3` is frame 2, and the second is where "don't make punches spark on the wall" sends a
 * fist. Four units is `p_map.c:951`'s pull-back, measured against the port's own `reach`. */
ok("a shot at a wall leaves a puff, four units short of the surface it hit",
  BASE.wallPuffs === 1 && BASE.wallPuffPullBack === 4 && BASE.wallPuffFirstFrame === "A",
  { puffs: BASE.wallPuffs, pullBack: BASE.wallPuffPullBack,
    frame: BASE.wallPuffFirstFrame });
ok("...and a punch enters the chain two states in, so a fist does not spark",
  BASE.meleeSpotFound === 1 && BASE.meleePuffFirstFrame === "C",
  { spot: BASE.meleeSpotFound, frame: BASE.meleePuffFirstFrame });
/* 14 and not 16: `tics -= P_Random()&3` with a floor of 1 takes up to three tics off the FIRST
 * state, so four states of four run 13 to 16. The figure is this RNG sequence's, which is
 * deterministic per world -- `makeRandom()` starts at a fixed index. */
ok("a puff walks its four states and is gone",
  BASE.puffChainFrames === "ABCD" && BASE.puffLifeTics === 14 && BASE.puffRose === 1,
  { frames: BASE.puffChainFrames, tics: BASE.puffLifeTics, rose: BASE.puffRose });
/* Two halves of one mobj flag, asserted apart: `MF_NOGRAVITY` is absent from `MT_BLOOD`, so the
 * drop is thrown up at two and falls. A port that gave it `MF_NOGRAVITY` leaves it hanging, and a
 * port that dropped its `momz` never lifts it -- "it moved" cannot tell those apart. */
ok("blood is thrown up and falls to the floor, where a puff rises and never lands",
  BASE.bloodFell === 1 && BASE.bloodLanded === 1,
  { fell: BASE.bloodFell, landed: BASE.bloodLanded });
/* The spread is `(P_Random()-P_Random())<<10` read as fixed point: a sixty-fourth of a unit per
 * count, so +/-3.98 at the extremes. Asserted as a RANGE and a BOUND, because a flat zero and a
 * jitter scaled by 65536 are both wrong and only one of them looks flat. */
ok("the impact height is jittered the way both spawners jitter it",
  BASE.puffZSamples === 48 && BASE.puffZSpread > 1 && BASE.puffZSpread < 8
  && BASE.puffZWithinJitter === 1,
  { samples: BASE.puffZSamples, spread: BASE.puffZSpread,
    withinBound: BASE.puffZWithinJitter });
ok("and the mark is drawn, through the vissprite path a missile uses",
  BASE.splatVissprites === 1 && BASE.splatPixels > 0,
  { sprites: BASE.splatVissprites, pixels: BASE.splatPixels });
/* `MF_NOBLOOD`, which in episode one is the barrel alone. Both halves, because a port that drew
 * blood on everything is right about all 29 monsters and wrong about the 22 barrels. */
ok("a monster bleeds and a barrel does not",
  BASE.barrelFound === 1 && BASE.bloodOnAMonster === 1 && BASE.puffOnABarrel === 1,
  { barrel: BASE.barrelFound, blood: BASE.bloodOnAMonster, puff: BASE.puffOnABarrel });
/* `p_mobj.c:855-857`'s two thresholds, asserted at both edges of each: 13 and 12 straddle the first
 * and 9 and 8 the second. A clause sampling one damage per band would pass over a port whose
 * boundary is off by one, which is the defect available here. */
ok("blood starts further down its chain the less the shot did, at Doom's own two thresholds",
  BASE.bloodBands === "20:C 13:C 12:B 9:B 8:A 1:A", { bands: BASE.bloodBands });
/* `FF_FULLBRIGHT` is on `S_PUFF1` and on no other puff or blood state, so the run of 1s must be at
 * the HEAD and must end. A per-kind flag lights all four frames, which is a string of 1s. */
ok("only a puff's first state is its own light",
  /^1+0+$/.test(BASE.puffFullByTic) && BASE.bloodIsNeverFull === 1,
  { byTic: BASE.puffFullByTic, bloodFull: BASE.bloodIsNeverFull });

/* A monster turns on whatever hurt it (437). Every clause here is an IDENTITY -- which thing the
 * target points at -- because the world without this is one where the monster still wakes, still
 * chases and still shoots, and every count of that activity is unchanged. */
ok("a monster shot by another turns on it and not on the reader",
  BASE.infightPairFound === 1 && BASE.switchedToTheShooter === 1
  && BASE.thresholdAfterSwitch === 100,
  { pair: BASE.infightPairFound, switched: BASE.switchedToTheShooter,
    threshold: BASE.thresholdAfterSwitch });
/* The sticky half, both ways. Asserted through `A_Chase`'s own decrement and not by assigning
 * zero, so a port whose threshold never counts down fails the second half while passing the
 * first -- which is the defect available once the field exists. */
ok("...and holds that target for a hundred chase tics, then switches again",
  BASE.heldThroughASecondShooter === 1 && BASE.switchedOnceTheThresholdRan === 1
  && BASE.thresholdClearedOnADeadTarget === 1,
  { held: BASE.heldThroughASecondShooter, switchedLater: BASE.switchedOnceTheThresholdRan,
    clearedOnDead: BASE.thresholdClearedOnADeadTarget });
/* The three gates that decide WHAT may be a source. A missile naming itself and a splash naming
 * its victim are both a monster intent on the wrong thing, and neither throws. */
ok("a splash does not turn a monster on itself, and a missile names its owner",
  BASE.selfDamageDidNotRetarget === 1 && BASE.missileSourceIsTheOwner === 1
  && BASE.noSourceTakesThePlayer === 1,
  { self: BASE.selfDamageDidNotRetarget, owner: BASE.missileSourceIsTheOwner,
    noSource: BASE.noSourceTakesThePlayer });
/* `MF_JUSTHIT` sits inside the pain branch (`p_inter.c:920-926`), so a monster whose roll failed
 * gets no bypass of `P_CheckMissileRange`. Set beside it, every monster fires back the instant it
 * is touched -- for a baron, four hits in five that should not. The census is what makes the
 * Archvile zero a reading. */
ok("a hit that drew no flinch does not make a monster fight back at once",
  BASE.painlessHitDoesNotFightBack === 1 && BASE.vilesInEpisodeOne === 0,
  { fightBack: BASE.painlessHitDoesNotFightBack, viles: BASE.vilesInEpisodeOne });

/* An item is out of reach above and below (438). `ledgeItemFound` and `ledgeGap` are the fixture's
 * own readings: without them a world where E1M1 has no such pair reports "nothing was collected",
 * which is the engine's answer for a rig that found no subject. */
ok("an item in the pit is not collected from the ledge above it",
  BASE.ledgeItemFound === 1 && BASE.ledgeGap === -136 && BASE.pickupAcrossALedge === 0,
  { found: BASE.ledgeItemFound, gap: BASE.ledgeGap, collected: BASE.pickupAcrossALedge });
/* Both edges of both bounds. The bounds are ASYMMETRIC -- the toucher's whole height above and
 * only eight below -- so `Math.abs(delta) > height` accepts an item 55 units down a hole, and a
 * test written `>=` where the original has `>` is wrong only at the edge. */
ok("...and the reach is the toucher's full height above but only eight below, at both edges",
  BASE.reachAtFullHeight === 1 && BASE.reachOneAboveFullHeight === 0
  && BASE.reachAtTheFloorBelowLimit === 1 && BASE.reachOneBelowTheLimit === 0,
  { atHeight: BASE.reachAtFullHeight, aboveHeight: BASE.reachOneAboveFullHeight,
    atTheLimit: BASE.reachAtTheFloorBelowLimit, belowTheLimit: BASE.reachOneBelowTheLimit });
/* Both arms, so the reading is about the HEALTH and not about a fixture that collects nothing
 * either way. "Dead thing touching. Can happen with a sliding player corpse." */
/* TWO and not one, and the figure is the sharper reading: the corpse left its clip on the floor,
 * so the live player standing in the same place collects both. A count of one would be satisfied
 * by a dead player who collected the first and a live one who got only the second. */
ok("a dead reader's sliding corpse collects nothing, and a live one gets both",
  BASE.deadPlayerCollectsNothing === 1 && BASE.livePlayerStillCollects === 2,
  { dead: BASE.deadPlayerCollectsNothing, live: BASE.livePlayerStillCollects });

/* The distance is Doom's approximation (439). `1.118` is sqrt(1.25) to three places -- the
 * formula's analytic maximum, at dy = dx/2 -- and the measurement landing on the closed form is
 * what says the transcription is right rather than merely plausible. Exact on an axis, and it
 * never UNDERSTATES, swept over a 65x65 lattice. */
ok("the distance function is P_AproxDistance, exact on an axis and 11.8% over at its worst",
  BASE.aproxOnAnAxis === 100 && BASE.aproxAtTheWorstAngle === 1.118
  && BASE.aproxNeverUnderstates === 1,
  { onAnAxis: BASE.aproxOnAnAxis, worstRatio: BASE.aproxAtTheWorstAngle,
    neverUnder: BASE.aproxNeverUnderstates });
/* STRADDLE geometries and not a census, because 0 of 2,380 melee tests flip in real play: a sample
 * drawn from the maps agrees in both worlds, so the clause would invert, fire, and verify nothing.
 * Each fixture asserts it IS a straddle first -- `...IsAStraddle` -- so a change to the threshold
 * or to the formula cannot leave the clause testing a point both functions agree about. */
ok("a monster declines a bite the true distance would have allowed",
  BASE.meleeStraddleIsAStraddle === 1 && BASE.meleeBitesAcrossTheStraddle === 0,
  { isAStraddle: BASE.meleeStraddleIsAStraddle, bit: BASE.meleeBitesAcrossTheStraddle });
/* `P_LookForPlayers`' behind-the-back exception compares against `MELEERANGE` itself, a different
 * threshold from the melee reach, so its straddle is at a different distance and it is a second
 * reading rather than the same one twice. */
ok("...and stays asleep to a player behind it that the true distance would have woken it to",
  BASE.lookStraddleIsAStraddle === 1 && BASE.lookSpotFound === 1
  && BASE.lookWakesAcrossTheStraddle === 0,
  { isAStraddle: BASE.lookStraddleIsAStraddle, spot: BASE.lookSpotFound,
    woke: BASE.lookWakesAcrossTheStraddle });

/* The chase direction is `P_NewChaseDir`'s and not an angle's (440). The spots are chosen by how
 * many of the eight directions step from them, so a route decision is visible as the OUTCOME. */
ok("the map offers a fully open spot, a one-way spot and a two-way spot to decide a route in",
  BASE.openSpotFound === 1 && BASE.oneWaySpotFound === 1 && BASE.twoWaySpotFound === 1,
  { open: BASE.openSpotFound, oneWay: BASE.oneWaySpotFound, twoWay: BASE.twoWaySpotFound });
ok("a monster's direct route is the diagonal of its two axes, in all four quadrants",
  BASE.routeNorthEast === 1 && BASE.routeNorthWest === 3
  && BASE.routeSouthEast === 7 && BASE.routeSouthWest === 5,
  { ne: BASE.routeNorthEast, nw: BASE.routeNorthWest,
    se: BASE.routeSouthEast, sw: BASE.routeSouthWest });
ok("and taking it costs exactly one roll, so the swap test below it is never reached",
  BASE.routeReads === 1 && BASE.deadZoneReads === 2 && BASE.tallApproachReads === 2,
  { onTheRoute: BASE.routeReads, whenItIsRefused: BASE.deadZoneReads,
    onATallApproach: BASE.tallApproachReads });
ok("a target within ten units of an axis gets one candidate and not a diagonal",
  BASE.deadZoneOnY === 0 && BASE.deadZoneOnX === 2,
  { nearlyEast: BASE.deadZoneOnY, nearlyNorth: BASE.deadZoneOnX });
ok("a monster will walk away from its target rather than turn round, and turns round from a stop",
  BASE.awayFromAnOldDir === 0 && BASE.towardWithNoOldDir === 4,
  { headingEast: BASE.awayFromAnOldDir, headingNowhere: BASE.towardWithNoOldDir });
ok("and the refusal reaches the diagonal too", BASE.diagonalRefusedAsTurnaround === 1,
  { refused: BASE.diagonalRefusedAsTurnaround });
ok("but the turnaround is taken when nothing else steps at all", BASE.turnaroundTakenLast === 1,
  { took: BASE.turnaroundTakenLast });
ok("and between two survivors the refusal decides which, read both ways round",
  BASE.twoWayRefusingNorth === 3 && BASE.twoWayRefusingNorthWest === 2,
  { refusingNorth: BASE.twoWayRefusingNorth, refusingNorthWest: BASE.twoWayRefusingNorthWest });
ok("so a pack walking at the player rarely reverses: under a sixth of its direction changes",
  BASE.packChanges === 1 && BASE.packReversalPercent < 17,
  { monsters: BASE.packMonsters, reversalPercent: BASE.packReversalPercent });

/* `A_Chase`'s head, in the original's order (441). */
ok("the fixture leaves survivors standing over things they killed",
  BASE.corpseFixtureSurvivors === 1 && BASE.gaveUpAtACorpse === 1,
  { survivors: BASE.corpseFixtureSurvivors, gaveUp: BASE.gaveUpAtACorpse });
ok("and not one of them goes on chasing a corpse", BASE.walkingAtACorpse === 0,
  { stillChasing: BASE.walkingAtACorpse });
ok("one chase tic costs exactly the active sound's roll", BASE.chaseTicRolls === 1,
  { rolls: BASE.chaseTicRolls });

/* ---- the breaks ----------------------------------------------------------------------------- */

const BREAKS = {
  "the-dead-drop-nothing": {
    why: "`P_KillMobj`'s drop switch is not run, which is the tree as it shipped: a reader clears "
      + "a room and the floor is bare. Nothing throws, no figure anywhere says a clip was owed, "
      + "and the only reading that can see it is a census of what the dead left -- 14 items on "
      + "E1M1 against 0.",
    find: "    dropFrom(world, mo);",
    with: "    void dropFrom;",
    mustMove: ["dropCensus", "dropsMade", "dropsCounted", "dropsMarked", "dropsOnTheirFloor",
      "dropViewpointFound", "dropVissprites", "dropPixels", "dropTaken", "dropSaidDropped",
      "dropIndexIsNegative", "ammoFromTheDrop", "dropMarkedTaken", "secondTouchOfTheDrop"],
    /* `dropperFound` HOLDS and that is the informative half: the map still places a monster of a
     * dropping type, so a clause looking only for one would pass over a world where none of them
     * drops anything. */
    mustHold: ["dropperFound", "dropsOnTheLevel", "sharedLevelExtraPickups",
      "foundClipGives",
      "droppedClipGives", "foundShotgunGives", "droppedShotgunGives", "corpseStoppedBlocking",
      "green"],
  },
  "a-drop-joins-the-maps-own-things": {
    why: "the item is pushed onto `level.things` rather than the world's list. The parsed level "
      + "is shared between worlds and with the renderer, so every later world off the same map "
      + "starts with a clip on the floor where a monster died in a PREVIOUS one -- and "
      + "`placeThings` has already binned that array, so it is drawn without having been dropped.",
    find: "  world.drops.push(item);",
    with: "  world.level.things.push(item);",
    mustMove: ["dropsOnTheLevel", "sharedLevelExtraPickups", "dropsMade", "dropsMarked",
      "dropsOnTheirFloor", "dropViewpointFound", "dropVissprites", "dropPixels", "dropTaken",
      "dropSaidDropped", "dropIndexIsNegative", "ammoFromTheDrop", "dropMarkedTaken",
      "secondTouchOfTheDrop"],
    /* `dropsCounted` holds: the stat counts the call, not the list it landed on. A clause reading
     * only the counter would report a correct engine over a world where the items are on the
     * wrong object entirely. */
    mustHold: ["dropsCounted", "dropperFound", "green"],
  },
  "a-dropped-clip-is-a-full-clip": {
    why: "`P_GiveAmmo` called with 1 for a dropped clip instead of 0, so the `clipammo/2` branch "
      + "is unreachable. Every clip in the game gives 10 bullets and the floor looks identical: "
      + "a room of dead shotgun guys funds twice the ammunition Doom funds.",
    find: "    const want = dropped && row.clips === 1 ? Math.floor(CLIP_AMMO[row.kind] / 2)",
    with: "    const want = false ? Math.floor(CLIP_AMMO[row.kind] / 2)",
    mustMove: ["droppedClipGives", "ammoFromTheDrop"],
    /* The weapon's two clips are a SEPARATE arithmetic in `P_GiveWeapon`, so a dropped shotgun
     * must be untouched here -- which is what makes these two controls two and not one. */
    mustHold: ["foundClipGives", "foundBoxGives", "droppedBoxGives", "foundShotgunGives",
      "droppedShotgunGives", "dropTaken", "green"],
  },
  "a-dropped-weapon-is-a-found-weapon": {
    why: "`P_GiveWeapon`'s \"one clip with a dropped weapon, two clips with a found weapon\" "
      + "collapsed to two. A shotgun picked off a corpse arrives with 8 shells instead of 4, "
      + "which is the same picture and twice the supply.",
    find: "      const want = CLIP_AMMO[row.kind] * (dropped ? 1 : 2);",
    with: "      const want = CLIP_AMMO[row.kind] * 2;",
    mustMove: ["droppedShotgunGives"],
    mustHold: ["foundShotgunGives", "foundClipGives", "droppedClipGives", "ammoFromTheDrop",
      "green"],
  },
  "drops-are-not-drawn": {
    why: "the renderer's drop bin is never consulted, so an item a monster left is collectable "
      + "and invisible. A reader walks over ammunition they cannot see -- and every count in this "
      + "file about dropping, collecting and halving holds, because none of them renders.",
    find: "    const fallen = dropped.get(secIndex);",
    with: "    const fallen = undefined;",
    mustMove: ["dropVissprites", "dropPixels"],
    mustHold: ["dropsMade", "dropTaken", "ammoFromTheDrop", "dropMarkedTaken",
      "dropViewpointFound", "livePixels", "green"],
  },
  "spawn-every-thing": {
    why: "the skill and multiplayer filters are dropped, which is the tree as it shipped: every "
      + "monster the map defines spawns at once. A reader asked whether Doom is really this hard "
      + "-- 53 on E1M1 against the 29 Hurt Me Plenty places. Nothing throws and the level looks "
      + "populated, which is why only a count against the engine's own filter can see it.",
    /* The needle went stale at 407, when `spawnMobjs` stopped skipping a filtered thing and
     * started MARKING it -- the renderer and `touchThings` both needed to know about a thing that
     * is not there. A `continue` that no longer exists matches 0 times and the gate refuses the
     * run, which is the right failure; it was found by sweeping every control after an unrelated
     * change to the same file rather than only the ones that change was about. */
    find: "    th.absent = !thingAppears(th, skill);",
    with: "    th.absent = false;",
    /* `skillRises` HOLDS, and that is the informative half: with the filter gone every skill
     * places 53, and all-equal is still non-decreasing. A monotonic ordering cannot see a world
     * where the ordering is flat -- `defaultIsMiddling` is the clause that can, because a default
     * strictly between the extremes is exactly what a flat table does not have. */
    mustMove: ["perSkill", "defaultIsMiddling", "allSpawnedAppear", "mobjsSpawned",
      "cyclingTypes"],
    mustHold: ["skillRises", "mpThingsInMap", "mpNeverAppears", "green",
      "corpseStoppedBlocking"],
  },
  "arc-with-no-melee-exception": {
    why: "`P_LookForPlayers`' behind-back test without its inner `dist > MELEERANGE`, which is "
      + "how this port shipped. A monster the player is touching from the side or the back never "
      + "notices them, so a reader walks up to an enemy and it stands there for ever. Measured on "
      + "E1M1: 25 of 28 monsters notice a player against their back, and 1 of 28 without the "
      + "exception. Every arc clause in this file held over it, each asking from in front or from "
      + "well behind -- the defect is in the overlap of behind AND touching.",
    /* Repointed when `A_Look`'s sight half became `lookForPlayers` and the `mo.health === hp`
     * proxy was replaced by the `allaround` parameter the original carries (441). The needle's old
     * form named the proxy, so it matched 0 times and the rig REFUSED the run rather than scoring
     * an unpatched tree -- which is the behaviour that made this repoint a repoint and not a
     * silent pass. The mechanism is unchanged: the inner `dist > MELEERANGE` exception. */
    find: "    if (dist > MELEE_RANGE && angleBetween(mo.angle, Math.atan2(dy, dx)) > Math.PI / 2) {",
    with: "    if (angleBetween(mo.angle, Math.atan2(dy, dx)) > Math.PI / 2) {",
    mustMove: ["wokeTouchedFromBehind"],
    mustHold: ["touchedFromBehind", "wakesInFront", "ignoresBehind", "hurtSeesBehind",
      "wokeWhileSilent", "pullsToKill"],
  },
  "sprite-at-spawn": {
    why: "the renderer as it shipped for the whole of M37 (398): a thing that HAS a mobj is drawn "
      + "from the thing as well, whose `x`/`y` are the map entry's and never move. The sprite "
      + "animates and turns at the spawn point for the rest of the level while the mobj chases and "
      + "shoots from elsewhere -- an enemy standing idle, one that cannot be killed, and an "
      + "attacker nowhere on screen, from one line. A frame drawn with the live list PRESENT is "
      + "the same sprite count in both worlds, which is why every other clause here held over it; "
      + "what separates them is a frame drawn with the live list withheld, where a monster must "
      + "contribute nothing.",
    find: "      if (th.mo) continue;",
    with: "      if (th.mo && false) continue;",
    mustMove: ["spritesFromAThingsOwnCopy"],
    mustHold: ["monstersThatWalked", "walkedFromSpawn", "livePixels", "wokeWhileSilent",
      "rejectedPairs", "firesPointBlank"],
  },
  "sound-ignores-doors": {
    why: "the opening test dropped from `P_RecursiveSound`, so sound floods through a shut door "
      + "and a sector with no headroom at all. The flood stops being bounded by the map and "
      + "becomes bounded only by `ML_SOUNDBLOCK`, so one shot alerts rooms a player has not "
      + "opened yet. It is the difference between a gunshot and a global alarm.",
    find: "    if (Math.min(fs.ceil, bs.ceil) - Math.max(fs.floor, bs.floor) <= 0) continue;",
    with: "    if (false) continue;",
    /* It moves the WAKING readings too, and that is the mechanism rather than leakage: a flood
     * that reaches every sector is heard by every monster in one, so who wakes cannot hold while
     * how far it carried moves. Declaring only the two reach readings under-reached, and the gate
     * refused the run until this said so. */
    mustMove: ["sectorsReached", "airlessReached", "hearWithoutSight", "wokeAfterAShot",
      "wokeByEar"],
    mustHold: ["loudSpotStandable", "wokeWhileSilent", "deafMonsters", "rejectedPairs",
      "firesPointBlank"],
  },
  "deaf-monsters-hear": {
    why: "`MTF_AMBUSH` ignored, so a monster the mapper marked deaf wakes to a gunshot like any "
      + "other. The bit is per THING and is the mapper's way of placing an ambush that springs on "
      + "sight rather than on noise; 24 of E1M1's 46 monsters carry it, so ignoring it changes "
      + "half the map's behaviour while leaving every sighting-based clause green.",
    find: "      if (!mo.deaf || sightBetween3D(world.level, mo, heard)) {",
    with: "      if (true) {",
    mustMove: ["wokeAfterAShot", "wokeByEar"],
    mustHold: ["wokeWhileSilent", "sectorsReached", "airlessReached", "deafMonsters",
      "hearWithoutSight"],
  },
  "reject-read-short": {
    why: "the length guard removed, so a REJECT shorter than `ceil(n*n/8)` is read anyway. "
      + "Indexing past the end yields `undefined` and `undefined >> k & 1` is 0, so the table is "
      + "honoured for the pairs its bytes cover and silently permissive for every pair after "
      + "them -- a half-honoured table that raises nothing and reports nothing. The shipped lump "
      + "is full size, so this world does not occur naturally and the probe builds it by halving "
      + "a real table.",
    find: "  return bytes.length >= rejectBytesNeeded(nSec) ? bytes : null;",
    with: "  return bytes;",
    mustMove: ["shortTableRejects"],
    mustHold: ["rejectBytes", "rejectNeeds", "rejectInUse", "rejectedPairs",
      "rejectContradictions", "firesPointBlank", "firesAcrossTheLevel"],
  },
  "missile-range-shifted": {
    why: "the shift that shipped (443): `dist >>= FRACBITS` transcribed as `>> 6` over a port "
      + "that already holds map units, so every distance is divided by 64. This isolates the "
      + "shift rather than restoring the whole shipped expression, so it composes with the "
      + "corrected subtraction and lands past the end of the roll: 1,200 units becomes 18, minus "
      + "128 for having no melee state is negative, and a negative distance refuses nothing. The "
      + "reading is 100% at every range, against the 93% the shipped expression gave on its own "
      + "and the 22% Doom gives. Both worlds shoot the player from a range at which the shooter "
      + "is six pixels tall, which is the defect; the control is deliberately the louder of the "
      + "two, since a control is not required to be the historical tree. The SHAPE survives in "
      + "neither -- which is the point of the ratio clause, because a shift that merely scaled "
      + "the curve would keep it.",
    find: "  let d = Math.floor(dist) - 64;",
    with: "  let d = Math.floor(dist) >> 6;",
    mustMove: ["firesAcrossTheLevel", "firesAtTheClamp", "firesAcrossARoom"],
    mustHold: ["firesPointBlank", "mobjsSpawned", "perSkill", "corpseStoppedBlocking"],
  },
  "fireballs-are-hitscans": {
    why: "a monster with a projectile traces instead of throwing one, which is the tree as it "
      + "shipped. The player is hit the instant the monster fires, from any range, and no "
      + "sidestep helps. A hitscan from an imp looks exactly like a fireball that arrived very "
      + "fast, which is why only the DODGE can tell them apart.",
    find: "  const kind = MONSTER_MISSILE[mo.type];",
    with: "  const kind = null;",
    mustMove: ["dodgedDamage", "attackThrewAMissile", "attackSaidMissile", "missileSpeed",
      "movedOneTic", "missileTics", "missileHurt"],
    mustHold: ["missileFixtureFound", "green", "corpseStoppedBlocking", "perSkill"],
  },
  "no-sight-check": {
    why: "a monster's 180-degree field is dropped, so it wakes to a player standing behind it. In "
      + "an open room this plays identically -- the player is usually in front -- and it is only "
      + "wrong in the corridor where a reader expected to sneak.",
    /* Repointed with its neighbour above, for the same reason and in the same change (441). */
    find: "  if (!allaround) {",
    with: "  if (false) {",
    mustMove: ["ignoresBehind", "lookAloneStillMissesTheBack", "lookWakesAcrossTheStraddle"],
    mustHold: ["wakesInFront", "hurtSeesBehind", "pullsToKill", "green", "corpseStoppedBlocking"],
  },
  "wall-after-thing": {
    why: "the trace finds the nearest thing before shortening itself at the wall, so a monster "
      + "behind a closed door is hit whenever it is nearer than the door is far. Every shot in an "
      + "open room is unaffected, which is where this would be tried.",
    /* Retargeted when the trace gained a `z` axis (412): the ordering stopped being "shorten,
     * then search" and became `pathIntercepts`' distance sort, so the needle it broke no longer
     * exists. The break is the same world reached the same way -- every thing resolved before
     * every line -- and it moves the same reading. */
    find: "  out.sort((a, b) => a.frac - b.frac);",
    with: "  out.sort((a, b) => (a.thing ? 0 : 1) - (b.thing ? 0 : 1));",
    /* Declared twice wrongly before the run settled it, and both errors are worth keeping.
     *
     * First `pullsToKill`, on the reasoning that shooting through a wall changes a kill. It does
     * not: that clause now stands the player where the line IS clear, so the patch leaves it
     * alone -- a sample confined to the region a patch leaves correct.
     *
     * Then `hiddenSurvived`, aiming squarely at a monster with no line to it. That holds too, and
     * for a reason that has nothing to do with the patch: a NEARER monster on the same ray is
     * accepted first, so the hidden one survives in both worlds. A reading that can hold for an
     * unrelated reason is not a control's subject.
     *
     * It moved `raysHitAWall` 64 to 55 while the trace resolved walls first and then searched. It
     * no longer does, and that is the third wrong declaration on one control: with the intercepts
     * sorted by distance (412), no ray of the 64-ray sweep carries a thing at slope 0, so
     * reordering the list cannot change what that sweep reports. `every-line-passes` is the
     * clause's break now.
     *
     * What this moves is the slope sweep, and in the direction that reads backwards until the
     * mechanism is named: hits go DOWN, 209 of 220 to 172. A thing beyond the wall being accepted
     * means a FARTHER monster absorbs the bullet, so the monster under test is not the one that
     * was hurt. "Hit something" and "hit the thing aimed at" are two readings and only the second
     * sees this. */
    mustMove: ["slopeAimFound", "slopeLevelHitLevel", "slopeLevelHitAimed"],
    /* `walkedFromSpawn` and `livePixels` were declared here and have been withdrawn, which is the
     * FOURTH wrong declaration on this one control and the only one caused by a later change
     * rather than by a misreading. A hitscan now spawns a puff or a blood drop (436), and each
     * spawner reads `P_Random` three times -- so reordering which intercept a shot resolves
     * changes how many marks the woken map makes over 400 tics, and every later roll lands on a
     * different byte. The monsters still walk and are still drawn where they are; they take a
     * different path. That coupling is `PTR_ShootTraverse`'s own and is not withdrawable, so the
     * declaration is what moves. Neither reading is this control's subject and neither is left
     * unasserted: `sprite-at-spawn` is the control they belong to. */
    mustHold: ["someRayWasShortened", "raysHitAWall", "ignoresBehind", "green", "pullsToKill",
      "hiddenSurvived", "shootEyeAbove", "slopeOffHitLevel"],
  },
  /* The tree as it shipped: a hitscan with no `z`. The thing tests in `PTR_ShootTraverse` are what
   * make a bullet have a height at all, and without them the shot is level and the aim pass is
   * decoration -- `offHitLevel` and `offHitAimed` both go to every monster on the ray. */
  "no-thing-slope": {
    why: "`PTR_ShootTraverse`'s two slope tests on a thing removed (`p_map.c:984-990`), which is "
      + "the tree as it shipped: a bullet is level, so a monster on a ledge above the player is "
      + "hit by a shot aimed at the wall beneath it and one in a pit is hit through the floor "
      + "(412)",
    find: "    if ((th.z + th.height - sz) / dist < slope) continue;  // shot over the thing",
    with: "    if (false) continue;",
    mustMove: ["slopeOffHitLevel", "slopeOffHitAimed"],
    mustHold: ["slopeAtLevel", "slopeOffLevel", "slopePlaced", "shootEyeAbove",
      "slopeLevelHitLevel", "pullsToKill", "someRayWasShortened"],
  },

  /* The aim pass reaching no thing, which is the other half. The shot still has a height -- a
   * level bullet still clears a step -- so this is NOT `no-thing-slope` written twice: a player
   * aiming at a monster above them gets slope 0 and misses, where the control above gets a hit
   * from any slope at all. */
  "aim-finds-no-thing": {
    why: "`P_AimLineAttack` never sets `linetarget`, so there is no auto-aim: every shot goes out "
      + "level and a monster above or below the shooter cannot be shot at all",
    find: "    return { slope: (tTop + tBottom) / 2, target: th };",
    with: "    continue;",
    mustMove: ["slopeAimFound", "slopeOffHitAimed"],
    mustHold: ["slopeOffHitLevel", "slopeLevelHitLevel", "slopeLevelHitAimed",
      "slopeAtLevel", "slopeOffLevel", "shootEyeAbove"],
  },

  /* The eye at the renderer's height. Declared as moving `shootEyeAbove` ALONE on the reasoning
   * that 5 units of muzzle height cannot change which monsters are hit, and the gate refused it:
   * three of 243 monsters cross between the two partitions, since the test is whether the eye is
   * inside the body and a body's top edge is exactly where 5 units matters. The measurement is
   * better than the reasoning was -- the figure is what makes the control precise, and the three
   * reclassified monsters are what makes it reach. */
  "eye-at-the-view-height": {
    why: "`shootz` taken as `VIEW_HEIGHT` rather than `(height>>1) + 8`, which is the plausible "
      + "wrong reading: the renderer's eye is 41 units up and the muzzle is 36. Over three maps it "
      + "moves 3 of 243 monsters across the level/off-level line, which is why a clause reading "
      + "only hit counts could not see it",
    find: "  return mo.z + Math.floor((mo.height || PLAYER_HEIGHT) / 2) + 8;",
    with: "  return mo.z + VIEW_HEIGHT;",
    mustMove: ["shootEyeAbove", "slopeAtLevel", "slopeOffLevel", "slopeLevelHitLevel",
      "slopeLevelHitAimed", "slopeOffHitAimed"],
    mustHold: ["slopeOffHitLevel", "slopePlaced", "slopeAimFound", "pullsToKill",
      "someRayWasShortened"],
  },

  /* The clause about a wall SHORTENING a shot needs its own break, and `wall-after-thing` turned
   * out not to be it: with the trace sorted by distance, no ray of the 64-ray sweep has a thing
   * on it at slope 0, so reordering moves nothing there. This removes the one-sided-line test
   * instead, which is what makes a wall a wall. */
  "every-line-passes": {
    why: "`PTR_ShootTraverse`'s `!(li->flags & ML_TWOSIDED)` test removed, so no line is ever a "
      + "wall: a bullet crosses the map and hits whatever is on the ray, through every door and "
      + "every outside face",
    /* Aimed at the DECISION and not at the one-sided test, and the first attempt is the lesson:
     * breaking `(L.flags & ML_TWOSIDED) === 0` alone was shadowed by the malformed-line guard
     * that same run added -- `openingOf` answers a zero range for a line with no back side, so
     * every one-sided line was still a wall and the control reached nothing while reporting
     * green. That is `CLAUDE.md`'s fifth species: an earlier gate refusing the input before the
     * gate under test can run. */
    find: "      if (!wall) continue;",
    with: "      continue;",
    /* `hiddenSurvived` was declared here and holds, for the reason `wall-after-thing` already
     * records: a NEARER monster on the same ray absorbs the shot, so the hidden one survives in
     * both worlds. A reading that holds for an unrelated reason is not a control's subject. */
    mustMove: ["someRayWasShortened", "raysHitAWall"],
    mustHold: ["shootEyeAbove", "slopeOffHitLevel", "slopeAtLevel", "slopeOffLevel",
      "hiddenFound", "hiddenSurvived", "pullsToKill"],
  },

  /* The distance read as Euclidean. This is the plausible wrong reading -- a blast "should" be a
   * circle -- and it is drawn identically, because nothing on screen shows the shape of a blast. */
  "splash-by-euclid": {
    why: "`PIT_RadiusAttack`'s `dist = dx>dy ? dx : dy` read as `hypot(dx, dy)`, so the blast is a "
      + "circle where Doom's is a square: a thing 90 units out on both axes takes 1 instead of 38 "
      + "(414)",
    find: "    let dist = (dx > dy ? dx : dy) - th.radius;",
    with: "    let dist = Math.hypot(dx, dy) - th.radius;",
    /* `splashSightAgrees` moves too and was declared as holding. A circle and a square cover
     * different pairs, so the agreement between "took damage" and "had a sight line" breaks on the
     * pairs the two shapes disagree about -- the sight test is unchanged and what it is compared
     * against is not. */
    mustMove: ["splashDiagonal", "splashSightAgrees"],
    mustHold: ["splashAt0", "splashAt32", "splashAt64", "splashAt127", "splashAt128",
      "splashInRange", "splashSparedForNoSight", "pullsToKill"],
  },

  /* The thing's own radius not taken off. It shifts the whole falloff by the radius, so every
   * reading along the axis moves and the shape does not -- which is why the axis readings and the
   * diagonal are separate and both are asserted. */
  "splash-ignores-the-radius": {
    why: "`dist = (dist - thing->radius)` dropped, so a wide thing takes the same as a narrow one "
      + "at the same centre distance and every figure along the falloff is short by the radius",
    find: "    let dist = (dx > dy ? dx : dy) - th.radius;",
    with: "    let dist = dx > dy ? dx : dy;",
    mustMove: ["splashAt0", "splashAt32", "splashAt64", "splashAt127", "splashDiagonal",
      "splashSightAgrees"],
    mustHold: ["splashAt128", "splashInRange", "pullsToKill", "shootEyeAbove"],
  },

  /* The sight test dropped: a blast goes round a corner and through a shut door. `splashAt*` all
   * hold, because the axis probe has a sight line in both worlds -- the readings that move are the
   * pairs that do not, which is what makes this a separate control and not a second shape bug. */
  "splash-through-walls": {
    why: "`P_CheckSight (thing, bombspot)` dropped -- the original's own comment is \"must be in "
      + "direct path\" -- so a rocket in one room hurts a monster in the next",
    find: "    if (!sightBetween3D(world.level, th, spot)) { out.blind += 1; continue; }",
    with: "    if (false) { out.blind += 1; continue; }",
    mustMove: ["splashSightAgrees", "splashSparedForNoSight"],
    mustHold: ["splashAt0", "splashAt32", "splashAt64", "splashAt127", "splashAt128",
      "splashDiagonal", "splashInRange", "pullsToKill"],
  },

  /* The barrel back as scenery, which is the tree as it shipped. It is solid and in the way and
   * cannot be shot at all, so a reader meets 96 obstacles across the episode where Doom gives them
   * 96 weapons. */
  "barrels-are-scenery": {
    why: "the barrel left in `world.solids` instead of becoming a mobj, which is how it shipped: "
      + "solid, unshootable, and 22 of them standing in E1M1 doing nothing (415)",
    /* TWO edits, because one is not the shipped world: left in `solids` AND kept out of `mobjs`.
     * Breaking only the `solids` filter leaves the barrel solid in both lists, which moves
     * `barrelsLeftAsFurniture` and nothing else -- a control that reaches its subject and reports
     * a world that never existed. */
    find: ["      && !MONSTERS[th.type])",
      "    const info = MONSTERS[th.type];\n    if (!info) continue;"],
    with: ["      && !THING_SPRITES[th.type].mon)",
      "    const info = MONSTERS[th.type];\n    if (!info || info.mon === false) continue;"],
    /* `barrelHasAI` is 0 in BOTH worlds and was declared as moving: with no barrel there is no
     * `b` to read it off, so the reading is 0 for "no AI" and 0 for "no barrel". A reading whose
     * absent case and whose negative case are the same value cannot be a control's subject --
     * `barrelsAsMobjs` is what separates them, and `barrelHasAI` only means anything beside it. */
    mustMove: ["barrelsAsMobjs", "barrelsLeftAsFurniture", "barrelHp", "barrelSolid",
      "barrelBoomTic", "barrelChainExplosions", "barrelHasANeighbour", "barrelDiesSolid",
      "barrelDeathSprite"],
    mustHold: ["mobjsSpawned", "barrelHasAI", "splashAt0", "shootEyeAbove"],
  },

  /* `A_Explode` moved onto the FIRST frame of the death chain, so a barrel detonates the tic it
   * dies. Nothing on screen separates the two, and the chain then runs in one tic instead of
   * stepping through the row. */
  "barrel-blows-on-death": {
    why: "`A_Explode` placed on the first death frame rather than the fourth (`info.c:947`), so a "
      + "barrel detonates the moment it dies and a row of them goes up together instead of one "
      + "after another",
    find: "    deathChain: [[\"A\", 5, null], [\"B\", 5, \"scream\"], [\"C\", 5, null],\n"
      + "      [\"D\", 10, \"explode\"], [\"E\", 10, null]],",
    with: "    deathChain: [[\"A\", 5, \"explode\"], [\"B\", 5, \"scream\"], [\"C\", 5, null],\n"
      + "      [\"D\", 10, null], [\"E\", 10, null]],",
    mustMove: ["barrelBoomTic"],
    mustHold: ["barrelsAsMobjs", "barrelHp", "barrelChainExplosions", "barrelDeathSprite",
      "splashAt0", "pullsToKill"],
  },

  "corpse-stays-solid": {
    why: "`A_Fall` never clears the blocking, so every corpse goes on blocking the corridor it "
      + "died in. The picture is correct -- the death animation plays -- and the level slowly "
      + "fills with invisible walls.",
    /* The needle carries its own comment line, and that is not decoration: `P_KillMobj` clears the
     * same flag on an identical line (408), so a bare `mo.solid = false;` matches twice and the
     * gate refuses the run. It had been refusing since that line was added -- this control was not
     * re-run then, which is the argument for running every control after any change to the
     * subject file and not only the ones the change is about. */
    find: "    // `A_Fall` clears `MF_SOLID`: a corpse must not go on blocking the corridor it"
      + " died in.\n    mo.solid = false;",
    with: "    // `A_Fall` clears `MF_SOLID`: a corpse must not go on blocking the corridor it"
      + " died in.\n    mo.solid = true;",
    mustMove: ["corpseStoppedBlocking"],
    mustHold: ["deadFrame", "pullsToKill", "ignoresBehind", "green"],
  },
  "dead-men-shoot": {
    why: "the health guard on firing is dropped, so a corpse goes on emptying its pistol. Nothing "
      + "in the picture says otherwise: the view has already dropped to the floor.",
    find: '  if (player.health <= 0) return { fired: false, why: "dead" };',
    with: '  if (false) return { fired: false, why: "dead" };',
    mustMove: ["deadCannotFire"],
    mustHold: ["deadCannotWalk", "deadViewDrops", "dryRefused", "pullsToKill"],
  },
  "armor-by-quantity": {
    why: "armour absorbs by how much of it there is rather than by its class, which is the "
      + "plausible reading of two numbers whose names do not say which is which. Green and blue "
      + "then absorb the same share and the MegaArmor is merely bigger.",
    find: "    saved = Math.floor(took / (player.armorClass === 1 ? 3 : 2));",
    with: "    saved = Math.floor(took / 3);",
    mustMove: ["blue"],
    mustHold: ["green", "unarmoredTook", "classAfterRunningOut", "pullsToKill"],
  },

  /* The death site, which is the one place `MF_SOLID` is cleared. This control lives here and not
   * in `bench/m37-doom/move.mjs`, because that rig sets the flag by hand and a patch here would
   * reach nothing it reads -- a control that moves no reading while reporting PASS. */
  "a-corpse-stays-solid": {
    why: "`P_KillMobj` never clears `MF_SOLID`, so a dead monster goes on holding the doorway it "
      + "died in and a player is walled in by the bodies they made (408)",
    find: "    mo.solid = false;\n    mo.float = false;",
    with: "    mo.float = false;",
    mustMove: ["killedThingSolid", "corpseStopsBlocking"],
    mustHold: ["pullsToKill", "targetDiedInDeathPhase", "killCounted", "deadFrame"],
  },

  "pain-is-one-state": {
    why: "the tree before 418: one pain state where `info.c` gives almost every monster two, so "
      + "every flinch was half as long as Doom's -- 3 tics instead of 6 for a zombieman, 2 instead "
      + "of 4 for an imp, 6 instead of 12 for a Cacodemon. The monster recovers sooner and fires "
      + "sooner, which is the difficulty complaint it was reported as, and no frame is wrong",
    find: "  pain: opts.pain || \"G\",",
    with: "  pain: (opts.pain || \"G\").slice(0, 1),",
    /* `walkedFromSpawn` and `livePixels` were declared here and no longer move, which is a
     * measurement about the ENGINE and not a loosened declaration: 412 removed target switching,
     * so monsters no longer hurt each other, and the walk block's 400 tics now record 0 flinches
     * (`w.stats.flinched`, measured on E1M1 with the player at 10,000 health). Pain length cannot
     * reach a walk nothing flinches during. They are held rather than dropped, so the day
     * infighting returns the gate says so. */
    mustMove: ["painRuns"],
    mustHold: ["walkedFromSpawn", "livePixels", "painFirstFrames", "painTypes", "deadFrame",
      "mobjsSpawned"],
  },
  "pain-takes-the-default-frame": {
    why: "the imp's own defect, generalised: a row with no `pain` field took the builder's default "
      + "`\"G\"` where `S_TROO_PAIN` is frame H (`info.c:591`). The run is the right LENGTH and "
      + "the "
      + "sprite is another monster's, so a clause on the length alone is green over it",
    find: "  pain: opts.pain || \"G\",",
    with: "  pain: \"G\".repeat((opts.pain || \"G\").length),",
    mustMove: ["painFirstFrames"],
    mustHold: ["painRuns", "painTypes", "deadFrame", "mobjsSpawned", "walkedFromSpawn"],
  },
  /* The tree before a missile had a height: `momz` integrated and compared with nothing. */
  "no-missile-height": {
    why: "`PIT_CheckThing`'s over/under tests removed (`p_map.c:291-297`), so a fireball "
      + "detonates on a monster standing in a pit 200 units below the ray it is travelling along",
    find: [
      "            if (m.z > mo.z + mo.height) { world.stats.missilesOverhead += 1; continue; }",
      "            if (m.z + m.height < mo.z) { world.stats.missilesUnderneath += 1; continue; }",
    ],
    with: ["            if (false) continue;", "            if (false) continue;"],
    mustMove: ["bystanderInPitHurt", "flewOverTheBystander"],
    mustHold: ["bystanderAtLevelHurt", "kinWasHurt", "kinStoppedTheShot", "foeWasHurt",
      "missileReachedTheFloor", "furnitureStoppedTheShot", "solidsPlacedAtTheirOwnZ"],
  },
  "missiles-ignore-the-floor": {
    why: "`P_ZMovement`'s floor branch removed (`p_mobj.c:283-290`), so a missile with downward "
      + "momentum goes on through the floor to the edge of the map",
    find: "          if (m.z <= m.floorZ) {",
    with: "          if (false) {",
    mustMove: ["missileReachedTheFloor", "missileRestedOnTheFloor"],
    mustHold: ["bystanderAtLevelHurt", "bystanderInPitHurt", "kinStoppedTheShot",
      "solidsPlacedAtTheirOwnZ"],
  },
  "kin-takes-the-damage": {
    why: "`PIT_CheckThing`'s same-species clause removed (`p_map.c:299-315`), so a monster's "
      + "missile damages another of its own kind and a crowd wipes itself out in a crossfire",
    find: "            if (m.owner && mo !== world.player && sameSpecies(m.owner.type, mo.type)) {",
    with: "            if (false) {",
    mustMove: ["kinWasHurt", "kinStoppedTheShot"],
    mustHold: ["bystanderAtLevelHurt", "bystanderInPitHurt", "foeWasHurt",
      "missileReachedTheFloor", "solidsPlacedAtTheirOwnZ"],
  },
  "furniture-is-transparent": {
    why: "`PIT_CheckThing`'s `return !(flags & MF_SOLID)` for an unshootable thing removed "
      + "(`p_map.c:317-321`), so a rocket passes through every column, tree and lamp in the game",
    find: "            if (m.z > f.z + f.height || m.z + m.height < f.z) continue;",
    with: "            if (true) continue;",
    /* `furnitureTookNoDamage` moves too, and only measurement says so: a missile that passes
     * through the column goes on to reach the PLAYER, so the shot that did no damage starts doing
     * some. Declared on the strength of the run and not of the sentence above it. */
    mustMove: ["furnitureStoppedTheShot", "furnitureTookNoDamage"],
    mustHold: ["bystanderAtLevelHurt", "bystanderInPitHurt", "kinStoppedTheShot",
      "missileReachedTheFloor", "solidsPlacedAtTheirOwnZ"],
  },
  /* The literal this port carried: a solid thing's record said its z was 0 whatever floor it
   * stood on. The furniture clause's own fixture overwrites that field, so this control does NOT
   * move it -- which is the honest reading and the reason the placement has a clause of its own. */
  "solids-at-zero": {
    why: "every solid thing's record says `z: 0` again, as it did before a missile had a height "
      + "to compare it against, so a hanging corpse in a room whose floor is at 104 is recorded "
      + "104 units below its own sprite",
    find: "          z: spawnZ(sec, spr), floorZ: sec.floor, ceilZ: sec.ceil,",
    with: "          z: 0, floorZ: sec.floor, ceilZ: sec.ceil,",
    mustMove: ["solidsPlacedAtTheirOwnZ", "solidsOffTheGround"],
    mustHold: ["bystanderAtLevelHurt", "bystanderInPitHurt", "kinStoppedTheShot",
      "missileReachedTheFloor", "furnitureStoppedTheShot"],
  },
  /* The tree as it shipped for the whole of M37: a shot landed, the monster flinched, and the
   * impact itself was invisible. A reader firing at a wall got nothing whatever, which is the one
   * defect in this file that was reported from the product rather than found by a rig. */
  "no-mark-at-all": {
    why: "neither spawner makes anything, so a shot puts nothing at the impact: 1 puff at a wall "
      + "against 0, and 55 changed pixels against none. Every figure about damage is unmoved, "
      + "which is why no clause about hitting or killing can see this",
    find: "  const info = SPLATS[kind];",
    with: "  const info = null; void SPLATS; void kind;",
    mustMove: ["wallPuffs", "wallPuffPullBack", "wallPuffFirstFrame", "meleePuffFirstFrame",
      "puffChainFrames", "puffLifeTics", "puffRose", "bloodFell", "bloodLanded", "puffZSpread",
      "puffZSamples", "splatVissprites", "splatPixels", "bloodOnAMonster", "puffOnABarrel",
      "bloodBands", "puffFullByTic", "bloodIsNeverFull",
      /* And three readings with nothing to do with a puff, which is a measured finding and not a
       * leak: both spawners read `P_Random` THREE times -- twice for the height jitter and once
       * for the state's length -- so a tree that makes no marks does not consume those reads and
       * every later roll in the game lands on a different byte. The original is coupled the same
       * way: it is one sequence and `P_SpawnPuff` is in it. The kill clause asserts a RANGE off
       * the target's hit points for exactly this reason, so 12 pulls against 13 is inside it. */
      "pullsToKill", "ammoSpent", "livePixels"],
    /* `meleeSpotFound` and `barrelFound` HOLD, and that is the informative half: both fixtures
     * still reach their subject, so a clause that only checked the rig was pointed at a wall and
     * at a barrel would pass over a world where nothing is ever drawn. */
    mustHold: ["meleeSpotFound", "barrelFound", "bloodBandTargetFound", "raysHitAWall",
      "shotgunPellets"],
  },
  /* The pull-back dropped: the mark goes at the intersection itself. It still draws, and from most
   * angles it still looks like a puff -- half its columns are simply behind the wall. */
  "a-mark-in-the-wall": {
    why: "the impact point is the ray's own intersection with no pull-back, so a puff is buried in "
      + "the surface it marks: 4 units short against 0. `p_map.c:951` and `:997` pull it back by 4 "
      + "at a wall and 10 at a thing, in MAP units, so the correction is the same at every range",
    find: "    const f = frac - back / range;",
    with: "    const f = frac; void back;",
    mustMove: ["wallPuffPullBack"],
    /* Everything else holds, including the drawing: the sprite is still projected and still lit,
     * just four units deeper. A clause counting puffs or pixels cannot see this at all, which is
     * why the pull-back has a reading of its own. */
    mustHold: ["wallPuffs", "wallPuffFirstFrame", "meleePuffFirstFrame", "puffChainFrames",
      "splatVissprites", "bloodOnAMonster", "puffOnABarrel", "bloodBands", "puffFullByTic"],
  },
  /* "don't make punches spark on the wall" -- the original's own comment, as a control. */
  "a-punch-sparks": {
    why: "a fist enters the chain at its head like a bullet, so a punch sparks against the wall: "
      + "frame C against frame A. Four frames instead of two, with no error anywhere and a picture "
      + "that looks like a gunshot because it IS one",
    find: "        const at = range === MELEE_RANGE ? 2 : 0;",
    with: "        const at = 0; void MELEE_RANGE;",
    mustMove: ["meleePuffFirstFrame"],
    mustHold: ["meleeSpotFound", "wallPuffs", "wallPuffPullBack", "wallPuffFirstFrame",
      "puffChainFrames", "puffLifeTics", "bloodBands", "splatPixels"],
  },
  /* The three damage bands collapsed to one. Every mark still appears and every one is the big
   * one, so a shotgun pellet leaves what a rocket leaves. */
  "blood-by-no-band": {
    why: "every blood drop starts at `S_BLOOD1` whatever the damage, so a 1-damage graze leaves "
      + "the same mark as a 20-damage slug: `20:C 13:C 12:B 9:B 8:A 1:A` against all six on C. "
      + "`p_mobj.c:855-857` has two thresholds and this has none",
    find: "  if (spawnSplat(world, \"blood\", spot.x, spot.y, spot.z, bloodStepFor(damage))) {",
    with: "  if (spawnSplat(world, \"blood\", spot.x, spot.y, spot.z, 0)) { void bloodStepFor;",
    mustMove: ["bloodBands"],
    /* `bloodOnAMonster` holds: a drop is still made and still counted. The band is a STATE INDEX,
     * so only a reading of the frame can see it -- which is what makes this control worth having
     * beside `no-mark-at-all`. */
    mustHold: ["bloodOnAMonster", "puffOnABarrel", "bloodFell", "bloodLanded",
      "wallPuffs", "puffChainFrames", "splatPixels"],
  },
  /* `MF_NOGRAVITY` given to blood as well as to the puff. The drop hangs in the air where it was
   * made, which reads as a smaller, stiller version of the right picture. */
  "blood-does-not-fall": {
    why: "blood carries `MF_NOGRAVITY` like a puff, so a drop hangs at the height it was made "
      + "instead of falling to the floor: landed 1 against 0. `MT_BLOOD`'s flags are "
      + "`MF_NOBLOCKMAP` alone (`info.c:2117`) and the absence of the gravity flag is the whole "
      + "of why it falls",
    find: "    noGravity: !info.gravity,",
    with: "    noGravity: true,",
    mustMove: ["bloodLanded", "bloodFell"],
    /* Both halves move here, measured, and the first declaration said `bloodFell` would hold on
     * the reasoning that `momz` still decays. It does not: `MF_NOGRAVITY` is what decays it, so
     * with the flag on the drop rises at +2 for ever and never turns round. The two readings are
     * still separable and a different world shows it -- a port that spawns blood with `momz: 0`
     * lands it at once, moving `bloodFell` while `bloodLanded` holds at 1. */
    mustHold: ["puffRose", "puffChainFrames", "puffLifeTics", "wallPuffs",
      "bloodBands", "bloodOnAMonster", "splatPixels"],
  },
  /* The tree as it shipped for the whole of M37: whatever fired, the monster turned on the reader.
   * Doom's most recognisable emergent behaviour was absent and every clause about waking, chasing
   * and shooting held, because all of that still happened -- at the wrong thing. */
  "everything-blames-the-player": {
    why: "a hurt monster takes the player as its target whatever hurt it, so two monsters in one "
      + "crossfire both converge on the reader instead of on each other. No count moves: the "
      + "monster still wakes, still chases and still fires, and only the IDENTITY of its target "
      + "says which world this is",
    find: "  const switchable = (!mo.threshold || mo.type === VILE)\n"
      + "    && source && source !== mo && source.type !== VILE;",
    with: "  const switchable = false; void VILE; void source;",
    mustMove: ["switchedToTheShooter", "thresholdAfterSwitch", "switchedOnceTheThresholdRan",
      "missileSourceIsTheOwner", "heldThroughASecondShooter"],
    /* `heldThroughASecondShooter` was declared as holding, on the reasoning that a target which
     * never moves is trivially held. That is wrong about THIS reading: it asks whether the target
     * is `b`, and in this world it is the player throughout, so it moves. The run said so.
     *
     * What does hold is informative: `selfDamageDidNotRetarget` and `noSourceTakesThePlayer`,
     * because the player is what this world picks anyway, and `painlessHitDoesNotFightBack`,
     * because `MF_JUSTHIT` is a separate mechanism with its own control. */
    mustHold: ["infightPairFound", "selfDamageDidNotRetarget",
      "noSourceTakesThePlayer", "painlessHitDoesNotFightBack", "vilesInEpisodeOne",
      "pullsToKill", "wokeAfterAShot"],
  },
  /* The field exists and never counts down, which is the half a port adds first and the half a
   * clause about switching cannot see. */
  "a-threshold-that-never-runs": {
    why: "`A_Chase`'s threshold decrement is dropped, so a monster stays intent on the first thing "
      + "that hurt it for the rest of the level: it never switches again and a dead target never "
      + "frees it. The first switch still happens, so a clause asserting only that one passes",
    find: "    if (mo.threshold) {\n"
      + "      if (!mo.target || mo.target.health <= 0) mo.threshold = 0;\n"
      + "      else mo.threshold -= 1;\n    }",
    with: "    void mo.threshold;",
    mustMove: ["switchedOnceTheThresholdRan", "thresholdClearedOnADeadTarget"],
    mustHold: ["switchedToTheShooter", "thresholdAfterSwitch", "heldThroughASecondShooter",
      "infightPairFound", "selfDamageDidNotRetarget", "missileSourceIsTheOwner"],
  },
  /* The opposite error: no stickiness at all, so the newest bullet always wins. */
  "the-newest-bullet-wins": {
    why: "the threshold is not taken on a switch, so a monster re-targets on every hit and a crowd "
      + "under fire converges on whoever shot last. The first switch is identical, which is why "
      + "the sticky half needs a reading of its own",
    find: "    mo.target = source;\n    mo.threshold = BASE_THRESHOLD;",
    with: "    mo.target = source;\n    mo.threshold = 0; void BASE_THRESHOLD;",
    mustMove: ["thresholdAfterSwitch", "heldThroughASecondShooter"],
    /* Two readings HOLD and both were declared as moving. `switchedOnceTheThresholdRan`: with no
     * threshold to run down the loop exits at once and the hit after it switches anyway, so that
     * clause passes in a world with no stickiness whatever. `thresholdClearedOnADeadTarget`: its
     * fixture ASSIGNS the threshold before the chase tic, and the dead-target branch clears it
     * whatever this patch does -- it is `a-threshold-that-never-runs`' reading, not this one's.
     * It is the SECOND shooter's clause that sees this world. */
    mustHold: ["switchedToTheShooter", "switchedOnceTheThresholdRan",
      "thresholdClearedOnADeadTarget", "infightPairFound",
      "selfDamageDidNotRetarget", "noSourceTakesThePlayer", "missileSourceIsTheOwner"],
  },
  /* `MF_JUSTHIT` lifted out of the pain branch, which is where this port had it. */
  "every-hit-fights-back": {
    why: "`MF_JUSTHIT` is set beside the pain roll instead of inside it, so a monster whose roll "
      + "failed still bypasses `P_CheckMissileRange` and fires back the instant it is touched -- "
      + "for a baron, four hits in five that should have been a walk",
    /* TWO needles, because MOVING a statement is not a substitution. Deleting it alone leaves
     * `justHit` never set, which is a third world and one the reading cannot tell from this one:
     * `painlessHitDoesNotFightBack` holds there, so a one-needle control would be inert. */
    find: [
      "    mo.justHit = true;              // \"fight back!\" -- the original's own comment\n",
      "  // `P_DamageMobj`: `P_Random() < info->painchance`, a byte against a byte and not a"
        + " float.",
    ],
    with: [
      "",
      "  mo.justHit = true;\n"
        + "  // `P_DamageMobj`: `P_Random() < info->painchance`, a byte against a byte and not a"
        + " float.",
    ],
    mustMove: ["painlessHitDoesNotFightBack"],
    mustHold: ["switchedToTheShooter", "heldThroughASecondShooter", "infightPairFound",
      "painRuns", "pullsToKill"],
  },
/* The tree as it shipped: no vertical test at all, so a reader on a ledge empties the pit. */
  "no-vertical-reach": {
    why: "`P_TouchSpecialThing`'s reach test is dropped, so an item 136 units below the floor the "
      + "reader is standing on is collected through it -- E1M1's rocket launcher, measured. "
      + "Nothing throws and the pickup message prints normally",
    find: "    if (delta > (player.height || PLAYER_HEIGHT)"
      + " || delta < -PICKUP_REACH_BELOW) continue;",
    with: "    void delta; void PICKUP_REACH_BELOW;",
    mustMove: ["pickupAcrossALedge", "reachOneAboveFullHeight", "reachOneBelowTheLimit"],
    /* The two EDGE readings that are supposed to be collected hold, which is the informative half:
     * a control that removed the guard and also stopped the collector would move all four, and the
     * clause could not tell a missing guard from a broken pickup. */
    mustHold: ["ledgeItemFound", "ledgeGap", "reachAtFullHeight", "reachAtTheFloorBelowLimit",
      "deadPlayerCollectsNothing", "livePlayerStillCollects"],
  },
  /* The plausible wrong form, which is why both edges are read separately. */
  "reach-by-symmetric-bounds": {
    why: "the reach is `Math.abs(delta) > height` instead of the original's asymmetric pair, so an "
      + "item 55 units DOWN a hole is still collected while everything above behaves. The ledge "
      + "case is unaffected at 136 units, so only the lower edge sees it",
    find: "    if (delta > (player.height || PLAYER_HEIGHT)"
      + " || delta < -PICKUP_REACH_BELOW) continue;",
    with: "    if (Math.abs(delta) > (player.height || PLAYER_HEIGHT)) continue;"
      + " void PICKUP_REACH_BELOW;",
    mustMove: ["reachOneBelowTheLimit"],
    /* `pickupAcrossALedge` HOLDS at 0, and that is the finding: the one real pair on E1M1 is 136
     * units down, past even the symmetric bound, so the map cannot reach this defect. A clause
     * resting on the map alone would pass over it -- which is why the edge fixture exists. */
    mustHold: ["pickupAcrossALedge", "ledgeGap", "reachAtFullHeight", "reachOneAboveFullHeight",
      "reachAtTheFloorBelowLimit", "deadPlayerCollectsNothing", "livePlayerStillCollects"],
  },
  "a-corpse-collects": {
    why: "the dead-toucher guard is dropped, so a killed reader's sliding body goes on collecting "
      + "whatever it passes and the pickup messages go on printing",
    find: "  if (player.health <= 0) return got;",
    with: "  void got;",
    /* `livePlayerStillCollects` moves too, 2 to 1, and it is a SECOND reading of the same defect
     * rather than noise: the corpse took the first clip, so there is one left for the live player
     * instead of two. It was declared as holding while the two arms shared one thing, where it
     * went to 0 for the opposite reason -- the live arm found it already taken -- and that
     * coupling is what the per-arm fixture removed. */
    mustMove: ["deadPlayerCollectsNothing", "livePlayerStillCollects"],
    mustHold: ["pickupAcrossALedge", "reachAtFullHeight",
      "reachOneAboveFullHeight", "reachAtTheFloorBelowLimit", "reachOneBelowTheLimit"],
  },
/* The tree as it shipped at these four sites: a real Euclidean distance where Doom approximates.
   * Measured before the conversion, from outside the engine: 3.2% of firing decisions differ. */
  "the-angle-picks-the-direction": {
    why: "the whole of `P_NewChaseDir` replaced by the invention that shipped -- the direction "
      + "whose angle is nearest the target's, then a spiral outward. It walks, it closes, and it "
      + "reverses on 339 of 530 direction changes against 59 of 539, so a monster twitches at a "
      + "corner instead of coming round it. Every clause about WALKING holds in this world",
    find: `  const olddir = mo.moveDir;
  const turnaround = olddir === DI_NODIR ? DI_NODIR : OPPOSITE_DIR[olddir];
  const deltax = t.x - mo.x, deltay = t.y - mo.y;`,
    with: `  const dx = t.x - mo.x, dy = t.y - mo.y;
  const first = ((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8;
  for (const dd of [first, (first + 1) % 8, (first + 7) % 8, (first + 2) % 8, (first + 6) % 8,
    (first + 3) % 8, (first + 5) % 8, (first + 4) % 8]) {
    if (stepDir(world, mo, dd)) {
      mo.moveDir = dd; mo.moveCount = pRandom(world.rnd) & 15; mo.angle = DIRS[dd]; return;
    }
  }
  mo.moveDir = DI_NODIR;
  return;
  /* eslint-disable no-unreachable */
  const olddir = mo.moveDir;
  const turnaround = olddir === DI_NODIR ? DI_NODIR : OPPOSITE_DIR[olddir];
  const deltax = t.x - mo.x, deltay = t.y - mo.y;`,
    mustMove: ["deadZoneReads", "tallApproachReads", "awayFromAnOldDir",
      "diagonalRefusedAsTurnaround", "twoWayRefusingNorthWest", "packReversalPercent"],
    /* `routeReads` and `twoWayRefusingNorth` HOLD here, and neither does so by design: the
     * invention also rolls its move counter once on success, and its angle-nearest order happens to
     * reach DI_NORTHWEST first from the two-way spot. Declared as holding so the coincidence is on
     * the record -- a reading that agrees in both worlds is not evidence about either. */
    mustHold: ["openSpotFound", "oneWaySpotFound", "twoWaySpotFound", "packChanges",
      "routeReads", "twoWayRefusingNorth",
      "chaseClosed", "chaseMoved", "walksEightDirections"],
  },
  "no-turnaround-refusal": {
    why: "the two axis candidates are no longer tested against the turnaround, so a monster "
      + "walking east with its target due west reverses on the spot. The direct route and the "
      + "last resort are untouched, which is what makes this separable from the other two",
    find: `  if (d[1] === turnaround) d[1] = DI_NODIR;
  if (d[2] === turnaround) d[2] = DI_NODIR;`,
    with: "",
    mustMove: ["awayFromAnOldDir", "packReversalPercent"],
    mustHold: ["routeNorthEast", "routeNorthWest", "routeSouthEast", "routeSouthWest",
      "routeReads", "deadZoneOnY", "deadZoneOnX", "towardWithNoOldDir", "turnaroundTakenLast"],
  },
  "no-diagonal-refusal": {
    why: "the direct route is taken even when it is the turnaround, which is a THIRD of the "
      + "refusal and is tested separately in `p_enemy.c` for that reason. A monster heading "
      + "south-west with its target up and to the right snaps straight back the way it came",
    find: "    if (diag !== turnaround && tryWalk(diag)) return;",
    with: "    if (tryWalk(diag)) return;",
    mustMove: ["diagonalRefusedAsTurnaround"],
    mustHold: ["routeNorthEast", "routeNorthWest", "routeSouthEast", "routeSouthWest",
      "routeReads", "deadZoneOnY", "deadZoneOnX", "awayFromAnOldDir", "towardWithNoOldDir",
      "turnaroundTakenLast"],
  },
  "no-last-resort": {
    why: "the turnaround is refused everywhere and never taken, so a monster in a one-way "
      + "alcove whose only exit is behind it answers DI_NODIR and stands there for ever. The "
      + "refusal reads as correct from every open spot, which is why the fixture is a one-way one",
    find: "  if (turnaround !== DI_NODIR && tryWalk(turnaround)) return;",
    with: "",
    mustMove: ["turnaroundTakenLast"],
    mustHold: ["routeNorthEast", "routeSouthWest", "routeReads", "deadZoneOnY",
      "awayFromAnOldDir", "towardWithNoOldDir", "diagonalRefusedAsTurnaround"],
  },
  "no-dead-zone": {
    why: "`10*FRACUNIT` becomes zero, so a target one unit off an axis still contributes a "
      + "candidate for that axis and the monster takes a diagonal where Doom walks straight. It "
      + "closes on the target either way, so no count of distance or kills can see it",
    find: "const CHASE_DEAD_ZONE = 10;",
    with: "const CHASE_DEAD_ZONE = 0;",
    mustMove: ["deadZoneOnY", "deadZoneOnX"],
    mustHold: ["routeNorthEast", "routeNorthWest", "routeSouthEast", "routeSouthWest",
      "routeReads", "awayFromAnOldDir", "towardWithNoOldDir", "turnaroundTakenLast"],
  },
  "the-swap-test-reordered": {
    why: "the magnitude comparison is put before the roll, which reads identically and is not: "
      + "`||` short-circuits, so a target further away in y than in x no longer consumes the roll "
      + "and every later `P_Random` in the game comes from a different place in the table. The "
      + "swap itself is taken in exactly the same cases, so no direction anywhere changes",
    find: "  if (pRandom(world.rnd) > CHASE_SWAP_ROLL || Math.abs(deltay) > Math.abs(deltax)) {",
    with: "  if (Math.abs(deltay) > Math.abs(deltax) || pRandom(world.rnd) > CHASE_SWAP_ROLL) {",
    /* Only the TALL fixture can see it. `deadZoneReads` is taken on a WIDE approach, where the
     * comparison is false and both orders read the roll -- declared on that one, the control moved
     * nothing and the clause proved nothing. */
    mustMove: ["tallApproachReads"],
    mustHold: ["routeNorthEast", "routeNorthWest", "routeSouthEast", "routeSouthWest",
      "routeReads", "deadZoneReads", "deadZoneOnY", "deadZoneOnX", "awayFromAnOldDir",
      "towardWithNoOldDir", "turnaroundTakenLast", "diagonalRefusedAsTurnaround"],
  },
  "chase-a-corpse-for-ever": {
    why: "`A_Chase`'s opening test asks only whether a target EXISTS, which is the tree as it "
      + "shipped. A monster that kills another holds the corpse and chases it for ever -- 13 of 15 "
      + "survivors on E1M1 after 300 tics, 0 of them on the player -- and a reader meets that as "
      + "enemies milling about ignoring them. Nothing throws and no count of kills can see it",
    find: "    if (!mo.target || mo.target.health <= 0) {\n"
      + "      if (lookForPlayers(world, mo, true))",
    with: "    if (!mo.target) {\n      if (false && lookForPlayers(world, mo, true))",
    mustMove: ["walkingAtACorpse", "gaveUpAtACorpse"],
    mustHold: ["corpseFixtureSurvivors", "chaseTicRolls", "chaseClosed", "chaseMoved",
      "walksEightDirections", "turnsOnTheHalfGrid"],
  },
  "no-active-sound-roll": {
    why: "`A_Chase`'s closing `P_Random () < 3` is dropped because nothing here plays a sound. "
      + "The roll is not the sound: `P_Random` is one table with one cursor, so every later "
      + "roll in "
      + "the game comes from a different place -- which pain chance fires, which way a direction "
      + "sweep searches, what a shotgun does. Every monster still chases, fires and dies",
    find: "    if (pRandom(world.rnd) < 3) world.stats.grunted += 1;",
    with: "",
    /* `offTheFortyFiveGrid` moves as well, and the reason IS the finding: one dropped read shifts
     * the whole table, so the sampled monster is a different number of tics into its turn and its
     * angle lands back on a direction. A reading that moves because an unrelated roll moved is what
     * this control exists to make visible. */
    mustMove: ["chaseTicRolls", "packReversalPercent", "offTheFortyFiveGrid"],
    mustHold: ["walkingAtACorpse", "corpseFixtureSurvivors", "chaseClosed", "chaseMoved"],
  },
  "snap-to-the-direction": {
    why: "the angle is set the moment a direction is taken, as this port did, instead of being "
      + "turned 22.5 degrees a tic by `A_Chase`. A monster pivots instantly where Doom's takes two "
      + "tics to come round one step -- it still walks the same eight directions and closes the "
      + "same distance, so only the angle grid can see it",
    find: "    if (mo.moveDir !== DI_NODIR) {\n      const snapped",
    with: "    if (false && mo.moveDir !== DI_NODIR) {\n      const snapped",
    /* **`turnsOnTheHalfGrid` HOLDS, and that is the clause comment's own point made twice.** A
     * multiple of 45 is also a multiple of 22.5, so the grid test cannot tell a snapping port from
     * a turning one -- only `offTheFortyFiveGrid`, which asks whether the angle is EVER between two
     * directions, can. Declared as holding so the weaker half is on the record. */
    mustMove: ["offTheFortyFiveGrid"],
    mustHold: ["turnsOnTheHalfGrid", "walksEightDirections", "chaseClosed", "chaseMoved",
      "walkingAtACorpse", "chaseTicRolls"],
  },
  "a-look-that-sees-all-round": {
    why: "`A_Look` passes `allaround: true`, so a monster notices a player standing silently "
      + "behind it. That is `A_Chase`'s argument and not `A_Look`'s (`p_enemy.c:626`), and with it "
      + "here a player can never approach anything unseen -- the half of the sight model "
      + "that makes "
      + "a room enterable at all",
    find: "    if (!lookForPlayers(world, mo, false)) return;   // `A_Look` passes false",
    with: "    if (!lookForPlayers(world, mo, true)) return;",
    /* `lookWakesAcrossTheStraddle` moves too, and it is the same mechanism read from 439's
     * fixture: that clause puts a monster just outside `MELEERANGE` behind the player's back, which
     * is precisely the arc this control deletes. */
    mustMove: ["ignoresBehind", "lookAloneStillMissesTheBack", "lookWakesAcrossTheStraddle"],
    mustHold: ["wakesInFront", "hurtSeesBehind", "backFixtureFound", "hurtFixtureFound"],
  },
  "distance-by-hypot": {
    why: "the four sites `p_enemy.c` and `p_mobj.c` measure with `P_AproxDistance` use "
      + "`Math.hypot` instead, so every monster reads as up to 11.8% NEARER than Doom thinks it is "
      + "on a diagonal -- it bites and fires from further out. 75 of 2,380 firing decisions over "
      + "three maps differ, and no count of shots or kills can see which world it is",
    find: [
      "    const dist = aproxDistance(dx, dy);\n    // Melee first",
      "    const dist = aproxDistance(dx, dy);   // `p_enemy.c:545`, against `MELEERANGE`",
      "  const dist = aproxDistance(dx, dy);   // `P_CheckMeleeRange`, `p_enemy.c:183`",
      "  const dist = Math.max(1, aproxDistance(dx, dy));",
    ],
    with: [
      "    const dist = Math.hypot(dx, dy);\n    // Melee first",
      "    const dist = Math.hypot(dx, dy);",
      "  const dist = Math.hypot(dx, dy);",
      "  const dist = Math.max(1, Math.hypot(dx, dy));",
    ],
    mustMove: ["meleeBitesAcrossTheStraddle", "lookWakesAcrossTheStraddle"],
    /* The three formula readings HOLD, and that is the informative half: `aproxDistance` is still
     * there and still correct, so a clause about the FUNCTION cannot see a world where no site
     * calls it. The straddle assertions hold too -- they are arithmetic over both functions and
     * say nothing about which one the engine uses. */
    mustHold: ["aproxOnAnAxis", "aproxAtTheWorstAngle", "aproxNeverUnderstates",
      "meleeStraddleIsAStraddle", "lookStraddleIsAStraddle", "lookSpotFound"],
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
    process.exit(2);
  }
  /* `find`/`with` may be ARRAYS, for a world that is not one edit. A barrel back as scenery takes
   * two -- it must be left in `world.solids` AND kept out of `spawnMobjs` -- and doing only the
   * first leaves it solid in both lists, which moves one reading and is not the shipped tree
   * (415). Each needle is still required to match EXACTLY once, so a drifted one refuses the run
   * rather than patching nothing. */
  const finds = Array.isArray(b.find) ? b.find : [b.find];
  const withs = Array.isArray(b.with) ? b.with : [b.with];
  if (finds.length !== withs.length) {
    console.log(`FAIL  ${tag} has ${finds.length} needles and ${withs.length} replacements`);
    process.exit(4);
  }
  let text = fs.readFileSync(SRC, "utf8");
  for (let i = 0; i < finds.length; i += 1) {
    const hits = text.split(finds[i]).length - 1;
    if (hits !== 1) {
      console.log(`FAIL  ${tag}'s needle matched ${hits} times in src/bin/doom.mjs, not once`);
      console.log(`       ${JSON.stringify(finds[i])}`);
      process.exit(4);
    }
    text = text.replace(finds[i], withs[i]);
  }
  const at = path.join(path.dirname(new URL(import.meta.url).pathname), `patched-ft-${tag}.mjs`);
  fs.writeFileSync(at, text);
  let got;
  try { got = readingsOf(await import(`${at}?${Date.now()}`)); } finally { fs.unlinkSync(at); }

  const moved = Object.keys(BASE).filter((k) => BASE[k] !== got[k]);
  const held = Object.keys(BASE).filter((k) => !moved.includes(k));
  console.log(`\n--control ${tag}: ${b.why}`);
  for (const k of moved) console.log(`     moved  ${k}: ${BASE[k]} -> ${got[k]}`);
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

/* ---- verdict -------------------------------------------------------------------------------- */

const failed = results.filter((r) => !r.ok);
console.log("");
console.log(failed.length
  ? `FAIL  ${failed.length}/${results.length}: ${failed.map((r) => r.name).join("; ")}`
  : `PASS  ${results.length} clauses: ${BASE.mobjsSpawned} monsters spawn and animate, one wakes `
    + `to a player in front and ignores one behind until it is hurt, closes the distance on eight `
    + `directions, and a ${BASE.targetHp} hp monster takes ${BASE.pullsToKill} pistol pulls and `
    + `dies into its death run`);
process.exit(failed.length ? 1 : 0);
