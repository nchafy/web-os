// Can a player use Doom's own controls, and pick anything up?
//
//   node bench/m37-doom/controls.mjs
//   node bench/m37-doom/controls.mjs --controls
//   node bench/m37-doom/controls.mjs --control always-collect
//
// Two subjects, and both fail the same quiet way.
//
// A control that is bound to nothing is indistinguishable from one that is bound and ineffective:
// `run: []` shipped in the bind table -- `KEYMAP` then, `DEFAULT_BINDS` now -- for a whole
// milestone, and the symptom was a player who thought the
// program was slow. So every clause here asserts a DISPLACEMENT or a FLAG and never that a handler
// ran, and the run and strafe clauses compare against the walking figure rather than a constant --
// Doom's ratio is the thing being checked, so a port that scaled both by the same wrong number
// would still have to pass.
//
// A pickup is worse, because the refusal is correct. Doom leaves an item a player cannot use on the
// floor: a stimpack at 100 health is NOT collected, and an engine that always collects destroys it
// and gives nothing. Both worlds show the same thing vanishing from under the player on the first
// touch, so `--control always-collect` is the one that separates them, and the clause it must move
// is the one asserting the item is still on the floor afterwards.

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import {
  WEV_KEY, WEV_POINTER, WMOD_SHIFT, WMOD_ALT, WMOD_RELEASE, WKEY_UP, WKEY_LEFT,
  WPTR_LEAVE, DL_MAX_OPS,
  textOpCount,
} from "../../src/abi.mjs";
import { STRIPS } from "../../src/bin/doom.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const WAD = path.join(REPO, "src", "share", "freedoom", "freedoom1.wad");
const SRC = path.join(REPO, "src", "bin", "doom.mjs");

/** The view's own width, which the sensitivity default is stated against. */
const W_VIEW = 320;

const results = [];
const ok = (name, cond, detail) => {
  results.push({ name, ok: Boolean(cond), detail });
  console.log(`${cond ? "ok  " : "FAIL"} ${name}`);
  if (!cond) console.log(`       ${JSON.stringify(detail)}`);
  return Boolean(cond);
};

const raw = new Uint8Array(fs.readFileSync(WAD));

/** A key event as the kernel builds one: a keysym rides `c`, a byte count `a` and the bytes `b`. */
const keyEv = (ch, mods = 0) => ({
  type: WEV_KEY, a: 1, b: ch.charCodeAt(0), c: 0, mods,
});
const symEv = (sym, mods = 0) => ({ type: WEV_KEY, a: 0, b: 0, c: sym, mods });
const ptrEv = (x, y, buttons = 0, mods = 0) => ({
  type: WEV_POINTER, a: x, b: y, c: buttons, mods,
});

function readingsOf(mod) {
  const wad = mod.parseWad(raw);
  const lvl = mod.readLevel(wad, "E1M1");
  const out = {};

  /* ---- the two modifiers, which are the whole of constraint 393 ---------------------------- */

  // A walk forward and a run forward from the same spot, compared as a RATIO against Doom's own
  // table. Asserting a distance would pass for a port that scaled both wrongly by one factor.
  {
    const w = mod.makeWorld(lvl);
    const walker = mod.spawnPlayer(lvl);
    const runner = mod.spawnPlayer(lvl);
    const want = mod.intentFor(symEv(WKEY_UP));
    const wantRun = mod.intentFor(symEv(WKEY_UP, WMOD_SHIFT));
    out.walkSaysRun = want.run ? 1 : 0;
    out.runSaysRun = wantRun.run ? 1 : 0;
    const glide = (world, who, intent) => {
      mod.applyAction(world, who, intent.action, intent.run);
      // Run the glide out, so the reading is the whole distance one press buys.
      for (let i = 0; i < 120; i += 1) mod.moveWithMomentum(world, who);
    };
    glide(w, walker, want);
    glide(mod.makeWorld(lvl), runner, wantRun);
    const far = (p) => Math.hypot(p.x - lvl.spawn.x, p.y - lvl.spawn.y);
    const walked = far(walker), ran = far(runner);
    out.runGoesFurther = ran > walked ? 1 : 0;

    /* The ratio is read off the VELOCITY and not the distance travelled.
     *
     * A glide runs through real geometry, so the walker and the runner stop at different places
     * and one of them may brush a wall: measured as 2.027 against Doom's 2, which is the map and
     * not the arithmetic. `P_Thrust`'s magnitude is what the table is about, so the clause asks
     * the velocity one press produces, before anything has moved. The distance clause above stays
     * as the one that says a press moves the player at all. */
    const vw = mod.spawnPlayer(lvl);
    const vr = mod.spawnPlayer(lvl);
    mod.applyAction(mod.makeWorld(lvl), vw, want.action, false);
    mod.applyAction(mod.makeWorld(lvl), vr, wantRun.action, true);
    const speed = (q) => Math.hypot(q.momx, q.momy);
    out.runRatio = speed(vw) > 0
      ? Math.round((speed(vr) / speed(vw)) * 1000) / 1000 : 0;
    // Doom's own ratio, read off the acceleration table rather than a scale factor.
    out.doomRunRatio = Math.round((mod.FORWARD_ACCEL[1] / mod.FORWARD_ACCEL[0]) * 1000)
      / 1000;
  }

  // Alt turns a turn key into a strafe. The angle is what separates them: a strafe does not turn,
  // so a port that applied the modifier as "also strafe" would move the player AND the view.
  {
    const w = mod.makeWorld(lvl);
    const p = mod.spawnPlayer(lvl);
    const a0 = p.angle;
    const want = mod.intentFor(symEv(WKEY_LEFT, WMOD_ALT));
    out.altAction = want.action;
    out.altSaysStrafe = want.strafe ? 1 : 0;
    mod.applyAction(w, p, want.action, want.run);
    for (let i = 0; i < 120; i += 1) mod.moveWithMomentum(w, p);
    out.altTurned = Math.abs(p.angle - a0) > 1e-9 ? 1 : 0;
    out.altMoved = Math.hypot(p.x - lvl.spawn.x, p.y - lvl.spawn.y) > 1 ? 1 : 0;
    // ...and without it the same key turns and does not move.
    const q = mod.spawnPlayer(lvl);
    const plain = mod.intentFor(symEv(WKEY_LEFT));
    out.plainAction = plain.action;
    const qw = mod.makeWorld(lvl);
    mod.applyAction(qw, q, plain.action, plain.run);
    for (let i = 0; i < 120; i += 1) mod.moveWithMomentum(qw, q);
    out.plainTurned = Math.abs(q.angle - a0) > 1e-9 ? 1 : 0;
    out.plainMoved = Math.hypot(q.x - lvl.spawn.x, q.y - lvl.spawn.y) > 1 ? 1 : 0;
  }

  /* ---- which way is left ---------------------------------------------------------------------
   *
   * A reader reported `a` and `d` swapped and no clause had caught it, because every movement
   * clause asked whether the player MOVED rather than which way. The axis alone is not enough
   * either: a sign error keeps the axis and reverses the direction, which is precisely what
   * happened. So this asserts the SIGN, from a known heading, against Doom's own frame -- facing
   * +x, left is +y.
   */
  {
    const dirs = {};
    for (const action of ["forward", "back", "strafeLeft", "strafeRight"]) {
      const w = mod.makeWorld(lvl);
      const q = mod.spawnPlayer(lvl);
      q.angle = 0;
      mod.applyAction(w, q, action, false);
      const ax = Math.abs(q.momx) > Math.abs(q.momy) ? "x" : "y";
      const sign = (ax === "x" ? q.momx : q.momy) > 0 ? "+" : "-";
      dirs[action] = `${sign}${ax}`;
    }
    out.facingEast = `${dirs.forward} ${dirs.back} ${dirs.strafeLeft} ${dirs.strafeRight}`;
  }

  /* ---- a tap is a step, and a hold is a walk ---------------------------------------------------
   *
   * The hold window has been wrong in both directions. Thrusting once per key EVENT made a held
   * key ramp over the keyboard's repeat delay; granting an unrepeated press 25 tics of hold made a
   * single tap fly across the room with no friction in evidence. Both were reported by a reader
   * and neither had a clause, so both readings are taken here: a tap's whole distance, and whether
   * a held key thrusts once per TIC rather than once per repeat.
   */
  {
    const w = mod.makeWorld(lvl);
    const q = mod.spawnPlayer(lvl);
    w.player = q;
    const holds = mod.makeHolds();
    const x0 = q.x, y0 = q.y;
    /* A real tap is a press AND a release. Pressing without releasing used to end after a timed
     * window; with `WMOD_RELEASE` the key is simply down until it comes up, so a fixture that never
     * releases is describing a key held for ever -- which is what it would mean on a real
     * keyboard. The release is the fixture's, not a workaround. */
    mod.noteHold(holds, "forward", false, 0);
    mod.thrustHeld(w, q, holds, 0);
    mod.moveWithMomentum(w, q);
    mod.releaseHold(holds, "forward");
    for (let tic = 1; tic < 120; tic += 1) {
      mod.thrustHeld(w, q, holds, tic);
      mod.moveWithMomentum(w, q);
    }
    out.tapUnits = Math.round(Math.hypot(q.x - x0, q.y - y0));

    /* Two directions at once, which is what a reader could not do and is the whole reason the ABI
     * grew a release. A platform repeats only the LAST key pressed, so with repeats as the only
     * evidence the first direction expires while the second is still held -- walking and turning
     * together was impossible by construction, not by a bug in the arithmetic. */
    const w3 = mod.makeWorld(lvl);
    const h3 = mod.spawnPlayer(lvl);
    w3.player = h3;
    const holds3 = mod.makeHolds();
    const a3 = h3.angle;
    mod.noteHold(holds3, "forward", false, 0);
    mod.noteHold(holds3, "turnLeft", false, 0);
    let both = 0;
    for (let tic = 0; tic < 20; tic += 1) {
      both += mod.thrustHeld(w3, h3, holds3, tic);
      mod.moveWithMomentum(w3, h3);
    }
    out.bothThrusts = both;
    out.bothTurned = Math.abs(h3.angle - a3) > 1e-9 ? 1 : 0;
    out.bothMoved = Math.hypot(h3.x - lvl.spawn.x, h3.y - lvl.spawn.y) > 1 ? 1 : 0;
    // ...and releasing one leaves the other held.
    mod.releaseHold(holds3, "turnLeft");
    out.afterOneRelease = mod.heldNow(holds3, 21).length;

    /* And the FALLBACK, which is the path a window without `WINF_KEY_RELEASE` takes: a press with
     * no release at all. The timed window governs only this, now that a real release ends a hold
     * outright -- so the reading that `hold-without-a-repeat` moves has to be taken here. */
    const w4 = mod.makeWorld(lvl);
    const h4 = mod.spawnPlayer(lvl);
    w4.player = h4;
    const holds4 = mod.makeHolds();
    mod.noteHold(holds4, "forward", false, 0);
    // The kernel would have dropped the release, so the program never learns the key came up.
    holds4.forward.down = false;
    let fallback = 0;
    for (let tic = 0; tic < 40; tic += 1) {
      fallback += mod.thrustHeld(w4, h4, holds4, tic);
      mod.moveWithMomentum(w4, h4);
    }
    out.fallbackThrusts = fallback;

    /* THE LOOP'S ORDER, which is what `releaseHold` passing in isolation could not catch.
     *
     * The program's event loop had the guard that drops a release ABOVE the block that reads one,
     * with a comment claiming the held directions were "above" while they were below. So every
     * release was swallowed before `releaseHold` could run: press a direction once and the player
     * walks for ever, which is exactly what a reader reported. Every unit was right and the
     * composition was wrong, and no clause here looked at the composition.
     *
     * So this drives `intentFor` -> the same branch order the loop uses, as a function, and asserts
     * a release reaches the hold. Reading the source for the order would be asserting the comment.
     */
    const w5 = mod.makeWorld(lvl);
    const h5 = mod.spawnPlayer(lvl);
    w5.player = h5;
    const holds5 = mod.makeHolds();
    const lift = mod.intentFor(symEv(WKEY_UP, WMOD_RELEASE));
    out.liftSaysRelease = lift.release ? 1 : 0;
    out.liftKeepsItsAction = lift.action === mod.intentFor(symEv(WKEY_UP)).action ? 1 : 0;

    /* `handleKey` and NOT the pieces. Calling `noteHold` and `releaseHold` directly asserts that
     * they compose the way this file calls them, which is not the question -- the defect was the
     * ORDER of the program's own branches. Driving the program's handler is what makes
     * `--control release-dropped-before-it-is-read` able to move anything. */
    const acct = {
      unknownKeys: 0, releases: 0, repeats: 0, runSteps: 0, strafeSteps: 0, thrusts: 0,
      uses: 0, usesFired: 0, crossed: 0, fires: 0, dryFires: 0, weaponSwitches: 0, tics: 0,
    };
    mod.handleKey(w5, h5, holds5, symEv(WKEY_UP), acct);
    out.heldAfterPress = mod.heldNow(holds5, 1).length;
    acct.tics = 1;
    mod.handleKey(w5, h5, holds5, symEv(WKEY_UP, WMOD_RELEASE), acct);
    out.heldAfterLift = mod.heldNow(holds5, 2).length;
    // ...and it stays gone, rather than the timed window keeping it alive.
    out.heldLongAfterLift = mod.heldNow(holds5, 60).length;
    out.releasesCounted = acct.releases;

    const w2 = mod.makeWorld(lvl);
    const h2 = mod.spawnPlayer(lvl);
    w2.player = h2;
    const holds2 = mod.makeHolds();
    let thrusts = 0;
    for (let tic = 0; tic < 35; tic += 1) {
      if (tic % 2 === 0) mod.noteHold(holds2, "forward", false, tic);
      thrusts += mod.thrustHeld(w2, h2, holds2, tic);
      mod.moveWithMomentum(w2, h2);
    }
    out.heldThrusts = thrusts;
    out.heldTics = 35;
    out.measuredInterval = holds2.interval;
  }

  /* ---- the weapon row ----------------------------------------------------------------------- */
  {
    out.slotFor3 = mod.weaponSlotFor(keyEv("3"));
    out.slotFor7 = mod.weaponSlotFor(keyEv("7"));
    // `8` is not a Doom slot in Doom 1 and must name none rather than reading as slot 8.
    out.slotFor8 = mod.weaponSlotFor(keyEv("8"));
    out.actionFor3 = mod.actionFor(keyEv("3"));
  }

  /* ---- `use` ON A NAMED KEY, so a finger can open a door ------------------------------------- */
  {
    /* The shell's on-screen control pad (`src/wm/touchpad.mjs`) is chrome for every program, so it
     * offers the four arrows and four NAMED keys and deliberately no letter. Without a named token
     * on this row `use` is the one action of the nine a reader on a phone cannot reach, and a Doom
     * that walks and shoots but opens nothing is not a Doom anyone can finish E1M1 of.
     *
     * ASKED THROUGH `actionFor` AND NOT READ OFF `DEFAULT_BINDS`. A row present in the table and
     * unreachable through the resolver is exactly constraint 393's defect — `map` carried `TAB` for
     * the whole of M37 and `applyAction` had no case for it — so what is asserted is the thing that
     * answers a KEY, and the table is where the answer comes from rather than what is checked.
     *
     * `\t` IS THE TAB CHARACTER AND NOT A KEYSYM. `KEY_TOKENS` spells `TAB` as `"\t"`, and the
     * shell's `bytesForKey` turns a `Tab` press into byte 9 — so a pad press really does arrive on
     * the `a`/`b` character path this builds, and not on the `c` keysym path the arrows take. */
    out.actionForTab = mod.actionFor(keyEv("\t"));
    out.actionForE = mod.actionFor(keyEv("e"));
    /* AND A READER WHO HAS PLAYED BEFORE GETS IT TOO, which the two readings above cannot show.
     * `writeConfig` runs on every clean exit, so an existing `~/.config/doom.cfg` names every row —
     * and `parseConfigText` replaced a row wholesale, so a stored `key_use e` pinned the row to the
     * OLD default for ever and the pad's Use key did nothing for exactly the readers most likely to
     * press it. A row still on its old default is adopted; anything a reader actually edited is not,
     * and the three negative readings are what say so. */
    out.storedOldDefault = mod.parseConfigText("key_use e\n").binds.use.join(" ");
    out.storedEdited = mod.parseConfigText("key_use q\n").binds.use.join(" ");
    out.storedBoth = mod.parseConfigText("key_use e TAB\n").binds.use.join(" ");
    out.storedSuperset = mod.parseConfigText("key_use e TAB q\n").binds.use.join(" ");
    // AND IT IS STILL `use` AND NOT SOMETHING ELSE'S ROW: nothing may have taken TAB since.
    out.tabBoundOnce = Object.entries(mod.DEFAULT_BINDS)
      .filter(([, keys]) => keys.includes("TAB")).length;
  }

  /* ---- the mouse, which needs no key release ------------------------------------------------ */
  {
    // The first sample has no previous, so it establishes a baseline and moves nothing. Without
    // this the opening pointer position reads as one enormous turn away from the origin.
    const first = mod.pointerIntent(null, ptrEv(160, 100));
    out.firstSampleTurn = first.turn;
    out.firstSampleWalk = first.walk;

    const base = { x: 160, y: 100 };
    const right = mod.pointerIntent(base, ptrEv(180, 100));
    const left = mod.pointerIntent(base, ptrEv(140, 100));
    // Moving the mouse right turns right, which is a NEGATIVE angle step in this engine's frame.
    out.mouseRightTurnsNegative = right.turn < 0 ? 1 : 0;
    out.mouseTurnIsSymmetric = Math.abs(right.turn + left.turn) < 1e-12 ? 1 : 0;
    out.mouseTurnPerPx = Math.round((Math.abs(right.turn) / 20) * 1e9) / 1e9;

    // Vertical motion walks, as vanilla did.
    const up = mod.pointerIntent(base, ptrEv(160, 80));
    out.mouseUpWalksForward = up.walk > 0 ? 1 : 0;

    // The right button is `mouseb_strafe`: it spends horizontal motion on sidestepping, and the
    // view must not turn while it is held.
    const strafed = mod.pointerIntent(base, ptrEv(180, 100, 2));
    out.strafeButtonSaysStrafe = strafed.strafe ? 1 : 0;
    out.strafeButtonTurn = strafed.turn;
    out.strafeButtonSide = strafed.side !== 0 ? 1 : 0;

    /* The turn rate, which was transcribed in the wrong unit. `G_BuildTiccmd` is right and was
     * copied right; its input is a MICKEY and a pointer event carries a CSS pixel, so the figure
     * came out at 0.044 degrees a pixel and a reader reported the mouse as barely turning. The
     * conversion is two citable numbers -- 200 mickeys an inch, 96 CSS pixels an inch -- and the
     * clause asserts the ratio between the two readings rather than either figure, since the
     * sensitivity is a flag and the default is this port's. */
    out.mickeysPerPx = Math.round(mod.MICKEYS_PER_PX * 1000) / 1000;
    out.doomSensDegPerPx = Math.round((mod.mouseTurnPerPx(5) * 180 / Math.PI) * 10000) / 10000;
    const quarter = (Math.PI / 2) / mod.MOUSE_TURN_PER_PX;
    out.pxForAQuarterTurn = Math.round(quarter);
    // A higher sensitivity turns further for the same travel, monotonically.
    out.sensRises = mod.mouseTurnPerPx(10) > mod.mouseTurnPerPx(5) ? 1 : 0;

    // The left button is `mouseb_fire`.
    out.leftButtonFires = mod.pointerIntent(base, ptrEv(160, 100, 1)).fire ? 1 : 0;
  }

  // A leave carries no position, so a program that samples it turns the view by the distance from
  // the last real point to a field that is not a coordinate at all.
  {
    const w = mod.makeWorld(lvl);
    const p = mod.spawnPlayer(lvl);
    const a0 = p.angle;
    const m = mod.pointerIntent({ x: 300, y: 100 }, ptrEv(0, 0, 0, WPTR_LEAVE));
    // The reading is what a program that IGNORED the leave bit would do with that event.
    out.leaveWouldTurn = Math.abs(m.turn) > 0.1 ? 1 : 0;
    mod.applyMotion(w, p, { turn: 0, walk: 0, side: 0 });
    out.idleMotionTurns = Math.abs(p.angle - a0) > 1e-12 ? 1 : 0;
  }

  /* ---- picking things up --------------------------------------------------------------------- */

  // Put the player on top of a real clip from the real map, rather than inventing a thing: a
  // fixture thing would prove the collector and say nothing about the table it is keyed by.
  /* Stand the player ON the thing, feet and all. `p.x = th.x; p.y = th.y` alone leaves `p.z` at
   * the SPAWN sector's floor, which is a reader hovering at whatever height the start room happens
   * to be -- and that was good enough only while `touchThings` had no vertical test. The guard
   * (438) found it at once: 5 of these clauses went red over a CORRECT engine, which is the loose
   * fixture being caught by the strict code rather than the other way round. */
  const standOn = (level, p, th) => {
    p.x = th.x; p.y = th.y;
    const pos = mod.checkPosition(level, p, th.x, th.y);
    if (pos) {
      p.z = pos.floorZ; p.floorZ = pos.floorZ;
      p.ceilZ = pos.ceilZ; p.sector = pos.sector;
    }
    return Boolean(pos);
  };
  const clipAt = lvl.things.findIndex((t) => t.type === 2007);
  const stimAt = lvl.things.findIndex((t) => t.type === 2011);
  out.mapHasAClip = clipAt >= 0 ? 1 : 0;
  out.mapHasAStimpack = stimAt >= 0 ? 1 : 0;

  if (clipAt >= 0) {
    const level = mod.readLevel(wad, "E1M1");
    const p = mod.spawnPlayer(level);
    const th = level.things[clipAt];
    out.clipStoodOn = standOn(level, p, th) ? 1 : 0;
    const before = p.ammo.bull;
    const got = mod.touchThings(level, p);
    out.clipTaken = got.filter((g) => !g.refused).length;
    out.clipGave = p.ammo.bull - before;
    out.clipSays = got.length && got[0].say ? 1 : 0;
    out.clipGoneAfter = th.taken === true ? 1 : 0;
    // Standing on it again gives nothing, because the thing is gone from the world.
    const again = mod.touchThings(level, p);
    out.clipSecondTouch = again.length;
  }

  if (stimAt >= 0) {
    const level = mod.readLevel(wad, "E1M1");
    const p = mod.spawnPlayer(level);
    const th = level.things[stimAt];
    out.stimStoodOn = standOn(level, p, th) ? 1 : 0;
    // At full health a stimpack gives nothing AND stays on the floor. The second half is the one
    // an always-collecting engine gets wrong, and it is invisible in the moment.
    p.health = 100;
    const refused = mod.touchThings(level, p);
    const mine = refused.find((g) => g.index === stimAt);
    out.stimAtFullRefused = mine && mine.refused === true ? 1 : 0;
    out.stimStillThere = th.taken === true ? 0 : 1;
    out.stimHealthAtFull = p.health;
    // Hurt, the same stimpack is taken and heals exactly 10.
    p.health = 60;
    const taken = mod.touchThings(level, p);
    out.stimWhenHurtTaken = taken.filter((g) => !g.refused && g.index === stimAt).length;
    out.stimHealedBy = p.health - 60;
    out.stimGoneAfter = th.taken === true ? 1 : 0;
  }

  /* ---- which things are in the level at all ---------------------------------------------------
   *
   * `P_SpawnMapThing` drops a deathmatch-only thing and an out-of-skill thing before it looks up a
   * type, so the filter reaches an ITEM exactly as it reaches a monster. This port ran it inside
   * the monster branch and so reached no item: E1M1's deathmatch arsenal stood in the level and
   * was collectable (407).
   *
   * The candidate is found by the WAD's own flag bit and NOT by `thingAppears`, because that
   * function is the subject here -- a reading derived from the code under test agrees with it in
   * every world.
   */
  {
    const level = mod.readLevel(wad, "E1M1");
    mod.makeWorld(level);                      // the spawn pass is where the filter is applied
    out.thingsInMap = level.things.length;
    out.thingsFiltered = level.things.filter((t) => t.absent).length;
    out.dmWeaponsInMap = level.things.filter(
      (t) => (t.flags & mod.MTF_MULTIPLAYER) !== 0
        && mod.PICKUPS[t.type] && mod.PICKUPS[t.type].give === "weapon").length;

    const dmAt = level.things.findIndex(
      (t) => (t.flags & mod.MTF_MULTIPLAYER) !== 0 && mod.PICKUPS[t.type]);
    out.dmThingFound = dmAt >= 0 ? 1 : 0;
    out.dmThingTouches = -1;
    if (dmAt >= 0) {
      const p = mod.spawnPlayer(level);
      // Through `standOn` for the clip fixture's reason (438): without it the player hovers at the
      // START room's floor and the vertical guard refuses in EVERY world -- which is why
      // `--control filter-monsters-only` moved nothing here until this was fixed.
      out.dmStoodOn = standOn(level, p, level.things[dmAt]) ? 1 : 0;
      out.dmThingTouches = mod.touchThings(level, p).filter((g) => g.index === dmAt).length;
    }
  }

  /* ---- the ceilings, which are the other half of a refusal ----------------------------------- */
  {
    const p = mod.spawnPlayer(lvl);
    out.bulletCeiling = mod.ammoCeiling(p, "bull");
    p.backpack = true;
    out.bulletCeilingWithPack = mod.ammoCeiling(p, "bull");

    const q = mod.spawnPlayer(lvl);
    q.ammo.bull = mod.MAX_AMMO.bull;
    out.fullClipRefused = mod.collect(q, mod.PICKUPS[2007]).took ? 0 : 1;

    // A weapon hands over two clips and selects itself, which is `P_GiveWeapon`'s single-player
    // branch rather than a number written here.
    const g = mod.spawnPlayer(lvl);
    const shells = g.ammo.shel;
    const r = mod.collect(g, mod.PICKUPS[2001]);
    out.shotgunTaken = r.took ? 1 : 0;
    out.shotgunGaveShells = g.ammo.shel - shells;
    out.shotgunTwoClips = g.ammo.shel - shells === mod.CLIP_AMMO.shel * 2 ? 1 : 0;
    out.shotgunSelected = g.weapon;
    // Taking it again with the ammo already full gives nothing, so the pickup stays.
    g.ammo.shel = mod.ammoCeiling(g, "shel");
    out.secondShotgunRefused = mod.collect(g, mod.PICKUPS[2001]).took ? 0 : 1;

    // Green armour refuses at 100 and the bonus does not, which is the asymmetry in the original.
    const a = mod.spawnPlayer(lvl);
    a.armor = 100;
    out.greenArmorRefusedAt100 = mod.collect(a, mod.PICKUPS[2018]).took ? 0 : 1;
    out.armorBonusTakenAt100 = mod.collect(a, mod.PICKUPS[2015]).took ? 1 : 0;
    out.armorAfterBonus = a.armor;
  }

  /* ---- the status line, which is how a player sees any of the above ------------------------- */
  {
    const p = mod.spawnPlayer(lvl);
    p.health = 73;
    p.weapons[3] = true;
    p.keys.red = true;
    const ops = mod.hudOps(p, "Picked up a clip.");
    out.hudOpCount = ops.length;
    out.armsRow = mod.armsText(p);
    out.keysRow = mod.keysText(p);
    out.statusText = mod.statusLine(p);
    /* `hudOps` now draws the MESSAGE only -- Doom's own `STBAR` is blitted into the frame by §13,
     * and drawing a text status line as well put one across the other. So the assertion about what
     * the player is told splits in two: the bar is a pixel count and the message an op
     * count. */
    out.hudHasAHeader = mod.hudOps(p, "x").length > 0 ? 1 : 0;
    out.hudEmptyWithoutAMessage = mod.hudOps(p, "").length === 0 ? 1 : 0;
    out.hudGrowsWithAMessage = mod.hudOps(p, "x").length > mod.hudOps(p, "").length ? 1 : 0;

    // The bar itself, drawn into a real renderer's frame.
    const rr = mod.makeRenderer(wad, lvl);
    out.barPixels = mod.drawStatusBar(rr, p, {});
    out.barHasArt = out.barPixels > 0 ? 1 : 0;
  }

  /* ---- the draw batch, priced rather than assumed ------------------------------------------
   *
   * A sibling session shipped a blank observability window by pricing a pane row at 2 display-list
   * ops where it emitted 4: the widest batch came to 2077 against a `DL_MAX_OPS` of 2043, and the
   * kernel refuses a batch over the limit WHOLE, so the window drew nothing at all. Doom appends
   * text runs to a four-blit prefix and that arithmetic had not been priced here either.
   *
   * The worst case is taken from the data rather than guessed: the longest message any row in
   * `PICKUPS` can print, and a status line with every weapon and every key held, which is the
   * widest that line gets. */
  {
    const p = mod.spawnPlayer(lvl);
    for (let s = 1; s <= 7; s += 1) p.weapons[s] = true;
    p.keys = { blue: true, yellow: true, red: true };
    p.health = 200; p.armor = 200; p.ammo.bull = 999;
    const longest = Object.values(mod.PICKUPS)
      .map((r) => String(r.say || "")).sort((a, b) => b.length - a.length)[0];
    out.longestMessage = longest.length;
    out.worstBatchOps = STRIPS + mod.hudOps(p, longest).length;
    out.opCeiling = DL_MAX_OPS;
    out.batchFitsTheCeiling = out.worstBatchOps < DL_MAX_OPS ? 1 : 0;

    /* The clause that can actually fail. The inequality above has 2,000 ops of margin, so no
     * plausible edit moves it and it documents a margin rather than guarding one. What the sibling
     * incident was really about is an ESTIMATE disagreeing with the EMITTER, and that is
     * falsifiable: `textOpCount` is the ABI's own `1 + ceil(len / DL_TEXT_BYTES_PER_OP)`, so the
     * cheapest text run is TWO ops and not one, which is the whole of a 2-against-4 error.
     *
     * The prediction reads `statusLine` -- the same string the frame draws -- and the UTF-8 byte
     * length, because `encodeTextRun` sizes its header from the encoded bytes and a two-byte
     * character would otherwise make the header disagree with its own continuations. */
    const enc = new TextEncoder();
    // One run now, not two: the status line is `STBAR`'s and no longer a text run.
    const predicted = textOpCount(enc.encode(longest).length);
    out.predictedTextOps = predicted;
    out.actualTextOps = mod.hudOps(p, longest).length;
    out.emitterMatchesEstimate = predicted === out.actualTextOps ? 1 : 0;
    out.cheapestRunOps = textOpCount(1);
  }

  /**
   * The powerups, which `collect` took and granted nothing for (419). Three behaviours in
   * `P_GivePower` (`p_inter.c:287-331`) and the port had one, so a reader could take the same
   * computer map twice, a berserk pack healed them not at all, and the radiation suit was collected
   * while `playerInSpecialSector` asked for a key no row ever wrote.
   *
   * Every figure below is read off the engine after a REAL collection through `touchThings`, not
   * off `POWER_TICS`: the table is the subject, so asserting it back would assert nothing.
   */
  {
    const lvl = mod.readLevel(wad, "E1M1");
    const put = (p, type) => {
      /* E1M1 carries no powerup at all, so the thing is PLANTED on the probe's own level. The
       * alternative is a map that happens to have one, which makes the clause depend on a level's
       * furniture rather than on `P_GivePower`. */
      const th = { type, x: p.x, y: p.y, angle: 0, flags: 7, taken: false, absent: false };
      lvl.things.push(th);
      return th;
    };
    // A radiation suit: taken, and the key the sector code reads is the key that is written.
    {
      const p = mod.spawnPlayer(lvl);
      const at = lvl.things.length;
      const th = put(p, 2025);
      const got = mod.touchThings(lvl, p).filter((g) => g.index === at);
      out.suitTaken = got.length && !got[0].refused ? 1 : 0;
      out.suitTics = (p.powers && p.powers.ironfeet) || 0;
      out.suitIsNotInert = got.length && got[0].inert === false ? 1 : 0;
      th.taken = true;
    }
    // A berserk pack: heals a hurt player to 100, puts the fist up, and ages rather than expires.
    {
      const p = mod.spawnPlayer(lvl);
      p.health = 40;
      p.weapon = 2;
      const at = lvl.things.length;
      const th = put(p, 2023);
      const got = mod.touchThings(lvl, p).filter((g) => g.index === at);
      out.berserkTaken = got.length && !got[0].refused ? 1 : 0;
      out.berserkHealedTo = p.health;
      out.berserkArmsTheFist = p.weapon === 1 ? 1 : 0;
      // "Strength counts up to diminish fade" -- it is an age and not a timer.
      const was = p.powers.strength;
      mod.tickPowers(p);
      out.berserkCountsUp = p.powers.strength > was ? 1 : 0;
      th.taken = true;
    }
    // A timed power is always taken, and taking it again RESETS the clock rather than refusing.
    {
      const p = mod.spawnPlayer(lvl);
      const at = lvl.things.length;
      const th = put(p, 2022);
      mod.touchThings(lvl, p);
      /* Absolute tic counts and not comparisons. `clock === first` was the first shape and it is
       * the `barrelHasAI` defect (415): with no grant at all both sides are `undefined`, so "the
       * clock was reset" and "there is no clock" read the same 1 and the control moved nothing. */
      out.timedPowerFirstTics = p.powers.invulnerability | 0;
      for (let i = 0; i < 20; i += 1) mod.tickPowers(p);
      out.timedPowerTicsAfter20 = p.powers.invulnerability | 0;
      th.taken = false;
      const again = mod.touchThings(lvl, p).filter((g) => g.index === at);
      out.timedPowerTakenAgain = again.length && !again[0].refused ? 1 : 0;
      out.timedPowerTicsAfterRetake = p.powers.invulnerability | 0;
      th.taken = true;
    }
    // ...and the computer map is the ONE power Doom refuses a second time.
    {
      const p = mod.spawnPlayer(lvl);
      const at = lvl.things.length;
      const th = put(p, 2026);
      mod.touchThings(lvl, p);
      out.mapTakenOnce = th.taken === true ? 1 : 0;
      th.taken = false;
      const again = mod.touchThings(lvl, p).filter((g) => g.index === at);
      out.mapRefusedTwice = again.length && again[0].refused === true ? 1 : 0;
      out.mapLeftOnTheFloor = th.taken === true ? 0 : 1;
    }
  }

  /* ---- the gun's sway, which is the WALK's effect on the weapon (434) ----------------------- */

  /* `A_WeaponReady` reads the same `player.bob` the eye does and steps its angle at 128 a tic
   * against the eye's 409, so the two rates are what must be measured apart. A port sharing one
   * constant draws a gun that sways with the stride and is wrong by a factor of three; the
   * horizontal period is the reading that sees it, and it is taken off the sway's own sign changes
   * rather than computed from the constant. */
  {
    const lvl = mod.readLevel(wad, "E1M1");
    const w = mod.makeWorld(lvl);
    const p = mod.spawnPlayer(lvl);
    w.player = p;
    out.swayAtRestX = p.psx;
    out.swayAtRestY = p.psy;
    // A walking speed from the port's own thrust, as `move.mjs` takes it.
    for (let t = 0; t < 20; t += 1) {
      mod.applyAction(w, p, "forward", false);
      mod.moveWithMomentum(w, p);
    }
    const held = [p.momx, p.momy];
    const xs = [], ys = [];
    for (let t = 0; t < 256; t += 1) {
      w.tics = t;
      p.momx = held[0];
      p.momy = held[1];
      mod.calcHeight(w, p, true);
      mod.weaponSway(w, p);
      xs.push(p.psx);
      ys.push(p.psy);
    }
    const r3 = (v) => Math.round(v * 1000) / 1000;
    out.swayWalkingX = r3(Math.max(...xs) - Math.min(...xs));
    out.swayWalkingY = r3(Math.max(...ys) - Math.min(...ys));
    /* The gun NEVER rises above its rest row: the vertical index is folded into the sine table's
     * first half, so the offset is sine over 0 to pi and non-negative. A port that skipped the
     * fold would swing the gun up as far as it swings down, which is a different gait and not a
     * smaller one. */
    /* The `bob` the sway is reading, published so the span clauses can be written against it
     * rather than against a literal. One figure, read off the player the sway just used. */
    out.bobAmplitudeAtTheGun = r3(p.bob);
    out.swayNeverRisesAboveRest = Math.min(...ys) >= 0 ? 1 : 0;
    out.swayLowestY = r3(Math.min(...ys));
    // The horizontal period, off the upward crossings of the rest value.
    const upsX = [];
    for (let t = 1; t < xs.length; t += 1) {
      if (xs[t - 1] <= mod.WEAPON_REST_SX && xs[t] > mod.WEAPON_REST_SX) upsX.push(t);
    }
    out.swayPeriodX = upsX.length >= 2 ? upsX[1] - upsX[0] : 0;
    /* ...and the vertical period, which must be HALF the horizontal one. That ratio is the whole
     * of the figure-eight and is the clause the fold is about: counting the dips per sweep sees a
     * missing mask where an amplitude never would. */
    let dips = 0;
    for (let t = 1; t < ys.length - 1; t += 1) {
      if (ys[t] > ys[t - 1] && ys[t] >= ys[t + 1]) dips += 1;
    }
    out.swayDipsPerSample = dips;

    /* A FIRING weapon holds its offsets, `A_WeaponReady` being the ready state's action. Measured
     * by putting the state chain into flight and stepping the sway against a changed tic: an
     * engine that swayed through a burst would move here. */
    p.momx = held[0];
    p.momy = held[1];
    w.tics = 40;
    mod.calcHeight(w, p, true);
    mod.weaponSway(w, p);
    const beforeFire = [p.psx, p.psy];
    p.fireTics = mod.fireTicsOf(p.weapon);
    w.tics = 47;
    mod.calcHeight(w, p, true);
    mod.weaponSway(w, p);
    out.swayFrozenWhileFiring = p.psx === beforeFire[0] && p.psy === beforeFire[1] ? 1 : 0;
    p.fireTics = 0;
    w.tics = 54;
    mod.calcHeight(w, p, true);
    mod.weaponSway(w, p);
    out.swayResumesAfterFiring = p.psx !== beforeFire[0] ? 1 : 0;
  }

  return out;
}

const mainMod = await import("../../src/bin/doom.mjs");
const BASE = readingsOf(mainMod);

/* ---- clauses ----------------------------------------------------------------------------- */

ok("shift on a key event reads as run", BASE.runSaysRun === 1 && BASE.walkSaysRun === 0,
  { walk: BASE.walkSaysRun, run: BASE.runSaysRun });
ok("a press produces a velocity and the player glides", BASE.runGoesFurther === 1,
  { furtherWhenRunning: BASE.runGoesFurther });
ok("and running thrusts Doom's own multiple of a walk", BASE.runRatio === BASE.doomRunRatio,
  { measured: BASE.runRatio, fromDoomsTable: BASE.doomRunRatio });
ok("alt turns a turn key into a strafe", BASE.altAction === "strafeLeft"
  && BASE.altSaysStrafe === 1, { action: BASE.altAction, strafe: BASE.altSaysStrafe });
ok("and a strafe moves without turning", BASE.altMoved === 1 && BASE.altTurned === 0,
  { moved: BASE.altMoved, turned: BASE.altTurned });
ok("while the same key alone turns without moving",
  BASE.plainAction === "turnLeft" && BASE.plainTurned === 1 && BASE.plainMoved === 0,
  { action: BASE.plainAction, turned: BASE.plainTurned, moved: BASE.plainMoved });
ok("each direction goes the way Doom's frame says, sign and all",
  BASE.facingEast === "+x -x +y -y", { facingEast: BASE.facingEast });
ok("one tap is a step and not a flight", BASE.tapUnits > 1 && BASE.tapUnits < 200,
  { units: BASE.tapUnits });
ok("two directions are held at once, and both act every tic",
  BASE.bothThrusts === 40 && BASE.bothTurned === 1 && BASE.bothMoved === 1,
  { thrusts: BASE.bothThrusts, turned: BASE.bothTurned, moved: BASE.bothMoved });
ok("and releasing one leaves the other held", BASE.afterOneRelease === 1,
  { stillHeld: BASE.afterOneRelease });
ok("a release carries the same action as its press, flagged",
  BASE.liftSaysRelease === 1 && BASE.liftKeepsItsAction === 1,
  { release: BASE.liftSaysRelease, sameAction: BASE.liftKeepsItsAction });
ok("and the program's own handler ends the hold its press began",
  BASE.heldAfterPress === 1 && BASE.heldAfterLift === 0 && BASE.heldLongAfterLift === 0
  && BASE.releasesCounted === 1,
  { afterPress: BASE.heldAfterPress, afterLift: BASE.heldAfterLift,
    later: BASE.heldLongAfterLift, counted: BASE.releasesCounted });
ok("a window with no releases falls back to a bounded window",
  BASE.fallbackThrusts > 0 && BASE.fallbackThrusts <= 8,
  { thrusts: BASE.fallbackThrusts });
ok("and a held key thrusts once a tic, not once a repeat",
  BASE.heldThrusts === BASE.heldTics && BASE.measuredInterval === 2,
  { thrusts: BASE.heldThrusts, tics: BASE.heldTics, interval: BASE.measuredInterval });
ok("the weapon row names its own slots", BASE.slotFor3 === 3 && BASE.slotFor7 === 7,
  { three: BASE.slotFor3, seven: BASE.slotFor7 });
ok("and a key past the row names none", BASE.slotFor8 === 0, { eight: BASE.slotFor8 });
/* `use` ON A NAMED KEY. The shell's on-screen pad offers no letter, so without this a reader on a
 * phone can walk and shoot and open nothing. Both tokens are asserted: the letter is what a
 * keyboard has always sent and losing it would be a regression dressed as a fix. */
ok("TAB opens a door, so a finger can reach `use`", BASE.actionForTab === "use",
  { tab: BASE.actionForTab });
ok("...and `e` still does", BASE.actionForE === "use", { e: BASE.actionForE });
ok("and TAB names exactly one row", BASE.tabBoundOnce === 1, { rows: BASE.tabBoundOnce });
/* The migration, and the three worlds it must NOT touch. A reader's own binding is theirs: only a
 * row that is still a strict subset of the default is adopted, which is the shape of a row nobody
 * edited. */
ok("a stored row still on its old default takes the new one",
  BASE.storedOldDefault === "e TAB", { stored: BASE.storedOldDefault });
ok("...and a row a reader edited is left alone",
  BASE.storedEdited === "q", { stored: BASE.storedEdited });
ok("...and a row already carrying both is unchanged",
  BASE.storedBoth === "e TAB", { stored: BASE.storedBoth });
ok("...and a row with a token the default lacks is left alone",
  BASE.storedSuperset === "e TAB q", { stored: BASE.storedSuperset });
ok("a first pointer sample is a baseline and not a turn",
  BASE.firstSampleTurn === 0 && BASE.firstSampleWalk === 0,
  { turn: BASE.firstSampleTurn, walk: BASE.firstSampleWalk });
ok("the mouse turns by the delta, and symmetrically",
  BASE.mouseRightTurnsNegative === 1 && BASE.mouseTurnIsSymmetric === 1,
  { right: BASE.mouseRightTurnsNegative, symmetric: BASE.mouseTurnIsSymmetric });
ok("and vertical motion walks, as vanilla did", BASE.mouseUpWalksForward === 1,
  { walk: BASE.mouseUpWalksForward });
ok("the right button strafes instead of turning",
  BASE.strafeButtonSaysStrafe === 1 && BASE.strafeButtonTurn === 0
  && BASE.strafeButtonSide === 1,
  { strafe: BASE.strafeButtonSaysStrafe, turn: BASE.strafeButtonTurn,
    side: BASE.strafeButtonSide });
ok("and the left button fires", BASE.leftButtonFires === 1, { fire: BASE.leftButtonFires });
ok("a pixel of travel is converted to mickeys before Doom's formula sees it",
  BASE.mickeysPerPx === 2.083, { mickeysPerPx: BASE.mickeysPerPx });
ok("and a quarter turn costs about the width of the view it turns",
  BASE.pxForAQuarterTurn > W_VIEW * 0.75 && BASE.pxForAQuarterTurn < W_VIEW * 1.25,
  { px: BASE.pxForAQuarterTurn, view: W_VIEW, atDoomsOwnSensitivity: BASE.doomSensDegPerPx });
ok("and a higher sensitivity turns further", BASE.sensRises === 1, { rises: BASE.sensRises });
ok("a leave is an event a sampler must not read as a position", BASE.leaveWouldTurn === 1,
  { wouldTurn: BASE.leaveWouldTurn });
ok("a motion of nothing turns nothing", BASE.idleMotionTurns === 0,
  { turned: BASE.idleMotionTurns });

ok("the map carries the items these clauses are about",
  BASE.mapHasAClip === 1 && BASE.mapHasAStimpack === 1,
  { clip: BASE.mapHasAClip, stimpack: BASE.mapHasAStimpack });
/* `clipStoodOn` is the fixture's own reading and not decoration: it says the player reached the
 * floor under the clip. Without it a world where `checkPosition` refuses that spot reports "the
 * clip was not collected", which is the engine's answer for a rig that never stood anywhere. */
ok("standing on a clip collects it",
  BASE.clipStoodOn === 1 && BASE.clipTaken === 1 && BASE.clipGoneAfter === 1,
  { stood: BASE.clipStoodOn, taken: BASE.clipTaken, gone: BASE.clipGoneAfter });
ok("and it gives Doom's own clip of ten", BASE.clipGave === 10, { gave: BASE.clipGave });
ok("and it says so", BASE.clipSays === 1, { said: BASE.clipSays });
ok("and standing there again collects nothing", BASE.clipSecondTouch === 0,
  { second: BASE.clipSecondTouch });
ok("a stimpack at full health is refused",
  BASE.stimStoodOn === 1 && BASE.stimAtFullRefused === 1,
  { refused: BASE.stimAtFullRefused });
/* `P_GivePower`'s three behaviours, each read after a real collection. The suit's key is asserted
 * by its TIC COUNT and not by its presence, because `playerInSpecialSector` reads `powers.ironfeet`
 * and the row said `suit`: a key nothing writes is indistinguishable from a power nothing grants. */
ok("a radiation suit is taken and writes the key the sector code reads",
  BASE.suitTaken === 1 && BASE.suitTics === 60 * 35 && BASE.suitIsNotInert === 1,
  { taken: BASE.suitTaken, tics: BASE.suitTics, notInert: BASE.suitIsNotInert });
ok("a berserk pack heals to 100, puts the fist up, and counts up rather than down",
  BASE.berserkTaken === 1 && BASE.berserkHealedTo === 100 && BASE.berserkArmsTheFist === 1
  && BASE.berserkCountsUp === 1,
  { taken: BASE.berserkTaken, health: BASE.berserkHealedTo, fist: BASE.berserkArmsTheFist,
    countsUp: BASE.berserkCountsUp });
ok("a timed power is always taken again and its clock reset, never refused",
  BASE.timedPowerFirstTics === 30 * 35
  && BASE.timedPowerTicsAfter20 === 30 * 35 - 20
  && BASE.timedPowerTakenAgain === 1
  && BASE.timedPowerTicsAfterRetake === 30 * 35,
  { first: BASE.timedPowerFirstTics, after20: BASE.timedPowerTicsAfter20,
    takenAgain: BASE.timedPowerTakenAgain, afterRetake: BASE.timedPowerTicsAfterRetake });
ok("...and the computer map is the one power a second of which is left on the floor",
  BASE.mapTakenOnce === 1 && BASE.mapRefusedTwice === 1 && BASE.mapLeftOnTheFloor === 1,
  { once: BASE.mapTakenOnce, refused: BASE.mapRefusedTwice, left: BASE.mapLeftOnTheFloor });
ok("and is still on the floor afterwards", BASE.stimStillThere === 1,
  { stillThere: BASE.stimStillThere });
ok("and the same one heals exactly ten when hurt",
  BASE.stimWhenHurtTaken === 1 && BASE.stimHealedBy === 10,
  { taken: BASE.stimWhenHurtTaken, healed: BASE.stimHealedBy });
/* `dmStoodOn` is load-bearing, not decoration: the player must actually be ON the item for a
 * refusal to mean the FILTER. Without it the vertical guard (438) refuses in every world and
 * `--control filter-monsters-only` moves nothing -- measured, and the gate caught it. */
ok("the deathmatch and skill filter reaches an item and not only a monster",
  BASE.dmThingFound === 1 && BASE.dmStoodOn === 1 && BASE.thingsFiltered > 0
    && BASE.dmWeaponsInMap > 0 && BASE.dmThingTouches === 0,
  { filtered: BASE.thingsFiltered, ofThings: BASE.thingsInMap, stood: BASE.dmStoodOn,
    deathmatchWeapons: BASE.dmWeaponsInMap, touches: BASE.dmThingTouches });
ok("a backpack doubles the ammo ceiling",
  BASE.bulletCeiling === 200 && BASE.bulletCeilingWithPack === 400,
  { plain: BASE.bulletCeiling, withPack: BASE.bulletCeilingWithPack });
ok("a clip at the ceiling is refused", BASE.fullClipRefused === 1,
  { refused: BASE.fullClipRefused });
ok("a weapon hands over two clips and selects itself",
  BASE.shotgunTaken === 1 && BASE.shotgunTwoClips === 1 && BASE.shotgunSelected === 3,
  { taken: BASE.shotgunTaken, shells: BASE.shotgunGaveShells, slot: BASE.shotgunSelected });
ok("and a second one with full ammo is refused", BASE.secondShotgunRefused === 1,
  { refused: BASE.secondShotgunRefused });
ok("green armour refuses at 100 where the bonus does not",
  BASE.greenArmorRefusedAt100 === 1 && BASE.armorBonusTakenAt100 === 1
  && BASE.armorAfterBonus === 101,
  { green: BASE.greenArmorRefusedAt100, bonus: BASE.armorBonusTakenAt100,
    armor: BASE.armorAfterBonus });
ok("Doom's own status bar is drawn from the WAD's art",
  BASE.barHasArt === 1,
  { pixels: BASE.barPixels });
ok("and the readable status says what is held",
  BASE.armsRow === "23...." && BASE.keysRow === "R" && BASE.statusText.includes("HEALTH 73%"),
  { arms: BASE.armsRow, keys: BASE.keysRow, text: BASE.statusText });
ok("the message line is drawn only when there is a message",
  BASE.hudHasAHeader === 1 && BASE.hudEmptyWithoutAMessage === 1,
  { withMessage: BASE.hudHasAHeader, without: BASE.hudEmptyWithoutAMessage });
ok("and a message adds to it rather than replacing it", BASE.hudGrowsWithAMessage === 1,
  { grew: BASE.hudGrowsWithAMessage });
ok("the widest frame a pickup can draw still fits one batch", BASE.batchFitsTheCeiling === 1,
  { ops: BASE.worstBatchOps, ceiling: BASE.opCeiling, longestMessage: BASE.longestMessage });
ok("and the ops it emits are the ops the ABI's own estimate predicts",
  BASE.emitterMatchesEstimate === 1,
  { predicted: BASE.predictedTextOps, actual: BASE.actualTextOps });
ok("and the cheapest text run is two ops, never one", BASE.cheapestRunOps === 2,
  { cheapest: BASE.cheapestRunOps });

/* ---- the gun's sway (434) -------------------------------------------------------------------- */

/* A standing gun sits at `FRACUNIT` right of centre and at its rest row exactly. The x rest is 1
 * and not 0 -- `psp->sx = FRACUNIT + ...` -- which is a unit a port writing 0 silently loses. */
ok("a standing gun is one unit right of centre and on its rest row",
  BASE.swayAtRestX === 1 && BASE.swayAtRestY === 0,
  { sx: BASE.swayAtRestX, sy: BASE.swayAtRestY });
/* The spans, asserted AGAINST `bob` rather than against constants: `FixedMul(bob, cos)` spans twice
 * the bob horizontally and `FixedMul(bob, sin[folded])` spans one bob down. A port whose amplitude
 * came from anywhere but `bob` agrees with a constant and not with this. */
ok("the sway spans twice the bob across and one bob down, off the walk's own figure",
  BASE.swayWalkingX === BASE.bobAmplitudeAtTheGun * 2
    && BASE.swayWalkingY === BASE.bobAmplitudeAtTheGun,
  { across: BASE.swayWalkingX, down: BASE.swayWalkingY, bob: BASE.bobAmplitudeAtTheGun });
/* The RATE, which is the clause this is all for. `A_WeaponReady` steps 128 a tic and `P_CalcHeight`
 * steps 409, so the gun sweeps once per 64 tics where the stride runs once per 20. A port sharing
 * one constant between them is wrong by more than a factor of three and the picture still looks
 * like a gun swaying -- which is why the period is measured and not the presence of movement. */
ok("the gun sweeps once per 64 tics where the stride runs once per 20",
  BASE.swayPeriodX === 64,
  { gunPeriod: BASE.swayPeriodX, eyePeriod: 20, gunStep: 128, eyeStep: 409 });
/* The fold: `angle &= FINEANGLES/2-1` before the sine makes the vertical twice as frequent as the
 * horizontal, never negative, and HALF the travel -- sine over its first half spans 0 to 1 where
 * over a full turn it spans -1 to +1. The span clause above therefore already sees a missing fold,
 * and the dip count is here because it names the gait rather than catching it by distance. */
ok("...and dips twice per sweep, never rising above its rest row",
  BASE.swayDipsPerSample === 8 && BASE.swayNeverRisesAboveRest === 1 && BASE.swayLowestY === 0,
  { dips: BASE.swayDipsPerSample, perSweep: 256 / BASE.swayPeriodX,
    lowest: BASE.swayLowestY, neverRises: BASE.swayNeverRisesAboveRest });
/* And a firing weapon holds its offsets, `A_WeaponReady` being the READY state's action. Both
 * halves: frozen during the chain and moving again after it, since "it never moves" satisfies the
 * first alone. */
ok("a firing gun holds its offsets and sways again once the chain is done",
  BASE.swayFrozenWhileFiring === 1 && BASE.swayResumesAfterFiring === 1,
  { frozen: BASE.swayFrozenWhileFiring, resumed: BASE.swayResumesAfterFiring });

/* ---- the breaks ---------------------------------------------------------------------------- */

const BREAKS = {
  "the-gun-shares-the-eyes-rate": {
    why: "the weapon stepped at `BOB_PER_TIC` instead of its own 128, which is the plausible "
      + "defect: both read the same `player->bob`, so one constant looks like the economical "
      + "choice. The gun then sweeps once per 20 tics against Doom's 64 -- more than three times "
      + "too fast -- and the picture is still a gun swaying with the walk, which is why the PERIOD "
      + "is the reading and not the presence of movement (`p_pspr.c:330`, 434).",
    find: "  const angle = (WEAPON_SWAY_PER_TIC * world.tics) & (BOB_FINEANGLES - 1);",
    with: "  const angle = (BOB_PER_TIC * world.tics) & (BOB_FINEANGLES - 1);",
    mustMove: ["swayPeriodX", "swayDipsPerSample", "swayWalkingX"],
    /* `swayWalkingX` moves by 0.001 and the reason is worth keeping, because it was declared as
     * holding and the gate refused the run. 128 divides 8192 evenly, so the sweep lands exactly on
     * the table's extremes -- tic 0 at angle 0 and tic 32 at 4096 -- and 409 never does. The span
     * is therefore 21.109 rather than 21.110: not noise, and not an amplitude change either, but
     * the sampled extreme of a cycle that is never sampled at its peak.
     *
     * The VERTICAL span and the fold hold, because the rate is independent of both: a clause on
     * `swayWalkingY` or on "it never rises" scores this world as correct. */
    mustHold: ["swayWalkingY", "swayNeverRisesAboveRest", "swayLowestY",
      "swayAtRestX", "swayAtRestY", "bobAmplitudeAtTheGun"],
  },
  "the-gun-has-no-fold": {
    why: "`angle &= FINEANGLES/2-1` dropped, so the vertical reads the sine over a full turn "
      + "instead of its first half. The gun then rises as far above its rest row as it drops below "
      + "and dips once per sweep rather than twice (`p_pspr.c:332`, 434).",
    find: "  const half = angle & (BOB_FINEANGLES / 2 - 1);",
    with: "  const half = angle;",
    mustMove: ["swayDipsPerSample", "swayNeverRisesAboveRest", "swayLowestY", "swayWalkingY"],
    /* `swayWalkingY` was declared as HOLDING on the reasoning that a fold changes the direction and
     * not the distance. The measurement says the opposite and the gate refused the run: sine over a
     * full turn spans -1 to +1 where its first half spans 0 to 1, so the vertical travel DOUBLES,
     * 10.555 to 21.11. The fold is what halves it, and the comment claiming otherwise was an
     * analysis written without running anything. */
    mustHold: ["swayWalkingX", "swayPeriodX", "swayAtRestX", "swayAtRestY"],
  },
  "the-gun-sways-while-firing": {
    why: "the ready-state guard dropped, so the weapon keeps swaying through a burst. "
      + "`A_WeaponReady` is the READY state's action and a firing weapon holds its last offsets; "
      + "without that a gun frozen mid-recoil walks, and a burst reads as a stroll (434).",
    find: "  if (player.fireTics > 0) return { sx: player.psx, sy: player.psy };",
    with: "  if (false) return { sx: player.psx, sy: player.psy };",
    mustMove: ["swayFrozenWhileFiring"],
    /* `swayResumesAfterFiring` holds: a gun that never stopped is also a gun that moves after the
     * chain, so the resumption clause alone passes over this world. Both halves exist for that. */
    mustHold: ["swayResumesAfterFiring", "swayPeriodX", "swayWalkingX", "swayWalkingY",
      "swayDipsPerSample"],
  },
  "no-run": {
    why: "the run modifier is read but never applied, which is the tree as it shipped: `run: []` "
      + "was in the bind table and nothing scaled a step by it. A player's only symptom is that "
      + "the game "
      + "feels slow.",
    find: "  const reach = FORWARD_ACCEL[run ? 1 : 0];",
    with: "  const reach = FORWARD_ACCEL[0];",
    mustMove: ["runRatio", "runGoesFurther"],
    mustHold: ["runSaysRun", "altAction", "clipGave", "stimStillThere", "armsRow"],
  },
  "strafe-sign-flipped": {
    why: "the two strafe rows are labelled the other way round, which is the tree as a reader "
      + "found it: `a` sent the player right and `d` left. The axis is unchanged and the player "
      + "still moves, so every clause asking whether movement happened passes -- only a clause "
      + "asserting the SIGN from a known heading can see it.",
    find: "  strafeLeft: [0, -1],\n  strafeRight: [0, 1],",
    with: "  strafeLeft: [0, 1],\n  strafeRight: [0, -1],",
    mustMove: ["facingEast"],
    mustHold: ["tapUnits", "heldThrusts", "clipGave", "runRatio", "barPixels"],
  },
  "release-dropped-before-it-is-read": {
    why: "the guard that drops a release sits ABOVE the block that reads one, which is the order "
      + "the program shipped with. Every release is swallowed before `releaseHold` runs, so a key "
      + "never comes up and one press walks for ever. `releaseHold` itself is untouched and passes "
      + "its own clauses -- the defect is the composition, which is why only a clause driving the "
      + "loop's own branch order can see it.",
    /* The needle gained `|| BUTTON_ACTIONS.includes(action)` at 401, when the trigger became a
     * sampled button like the directions. */
    find: "  if (HELD_ACTIONS.includes(action) || BUTTON_ACTIONS.includes(action)) {",
    with: "  if (want.release) return {};\n"
      + "  if (HELD_ACTIONS.includes(action) || BUTTON_ACTIONS.includes(action)) {",
    mustMove: ["heldAfterLift", "heldLongAfterLift", "releasesCounted"],
    mustHold: ["liftSaysRelease", "liftKeepsItsAction", "heldAfterPress", "tapUnits",
      "facingEast", "barPixels"],
  },
  "hold-without-a-repeat": {
    why: "an unrepeated press is granted the full hold window, so a single tap thrusts for as many "
      + "tics as a held key would. A reader described it as the player flying with no friction. "
      + "The glide is still a glide and the friction is still applied, which is why this looks "
      + "like a physics bug and is an input one.",
    find: "export const HOLD_UNMEASURED_TICS = 2;",
    with: "export const HOLD_UNMEASURED_TICS = 25;",
    /* `tapUnits` was declared here and no longer moves: with `WMOD_RELEASE` a tap ENDS, so the
     * timed window is not on its path at all. The reading it still governs is the fallback -- a
     * window the kernel refuses releases to -- which is what this now names. The control is not
     * obsolete; its subject moved to the path it was always really about. */
    mustMove: ["fallbackThrusts"],
    mustHold: ["tapUnits", "facingEast", "heldThrusts", "measuredInterval", "clipGave",
      "barPixels", "bothThrusts"],
  },
  "no-strafe-swap": {
    why: "Alt is reported but does not replace the turn, so the strafe modifier reads as held and "
      + "the player turns instead of sidestepping -- a control that looks bound and is not.",
    find: '  if (strafe && action === "turnLeft") '
      + 'return { action: "strafeLeft", run, strafe, release };',
    with: '  if (false) return { action: "strafeLeft", run, strafe, release };',
    mustMove: ["altAction", "altTurned", "altMoved"],
    mustHold: ["altSaysStrafe", "plainAction", "runRatio", "clipGave", "stimStillThere"],
  },
  "mouse-absolute": {
    why: "the turn is taken from the pointer's absolute x rather than the delta between two "
      + "samples. The view still moves when the mouse moves, which is why this is not visible by "
      + "playing: it jumps to an angle set by where in the window the pointer happens to be.",
    find: "  out.turn = out.strafe ? 0 : -dx * MOUSE_TURN_PER_PX;",
    with: "  out.turn = out.strafe ? 0 : -at.x * MOUSE_TURN_PER_PX;",
    mustMove: ["mouseTurnIsSymmetric", "mouseTurnPerPx"],
    mustHold: ["mouseRightTurnsNegative", "firstSampleTurn", "strafeButtonTurn", "clipGave"],
  },
  "always-collect": {
    why: "every touched item is collected, whether or not it gives anything. The first touch looks "
      + "identical -- the item vanishes either way -- and what is destroyed is a stimpack the "
      + "player will need later, with no error anywhere.",
    find: "  const no = { took: false, say: \"\" };",
    with: "  const no = { took: true, say: \"\" };",
    mustMove: ["stimAtFullRefused", "stimStillThere", "fullClipRefused", "secondShotgunRefused",
      "greenArmorRefusedAt100"],
    /* `clipSecondTouch` was declared here first and the gate refused the run. It holds: this
     * control changes WHETHER an item gives anything, not whether a taken one is removed, so the
     * clip is still marked taken on the first touch and a second one still finds nothing. The two
     * halves of a pickup are separable and `collect-keeps-the-thing` is the other one. */
    mustHold: ["clipGave", "runRatio", "altAction", "armsRow", "clipSecondTouch"],
  },
  "hud-op-miscount": {
    why: "the message run is emitted without its header, so the batch carries one op fewer than "
      + "the ABI's own `textOpCount` predicts. This is the sibling incident's shape -- an emitter "
      + "and an estimate disagreeing about one row -- and it draws a plausible frame, the status "
      + "line untouched and the message's continuation records still there, which is why only an "
      + "arithmetic clause catches it.",
    find: "  return encodeTextRun(message, {",
    with: "  return encodeTextRun(message, {}).slice(1) || encodeTextRun(message, {",
    mustMove: ["emitterMatchesEstimate", "actualTextOps", "worstBatchOps", "hudOpCount"],
    mustHold: ["batchFitsTheCeiling", "cheapestRunOps", "clipGave", "runRatio", "armsRow",
      "barPixels"],
  },
  "collect-keeps-the-thing": {
    why: "a collected item gives its effect and is left in the world, so walking over a clip "
      + "refills the player's ammo once a tic for as long as they stand there.",
    find: "    th.taken = true;",
    with: "    th.taken = false;",
    mustMove: ["clipGoneAfter", "clipSecondTouch", "stimGoneAfter"],
    mustHold: ["clipGave", "stimStillThere", "runRatio", "armsRow"],
  },

  /* The tree as it shipped: the filter still runs, and still reaches only monsters. The clip and
   * stimpack readings HOLD, which is the informative half -- those fixtures use things that
   * appear at every skill, so a clause about collecting was green over a level handing out the
   * deathmatch arsenal (407). */
  "filter-monsters-only": {
    why: "the deathmatch and skill filter applied to monsters alone, which is how this port "
      + "shipped: all 52 of E1M1's filtered things stand in the level and all are collectable, "
      + "among them two shotguns, two chainguns and a plasma gun (407)",
    find: "    th.absent = !thingAppears(th, skill);",
    with: "    th.absent = false;",
    mustMove: ["thingsFiltered", "dmThingTouches"],
    mustHold: ["dmThingFound", "dmWeaponsInMap", "thingsInMap", "clipGave", "clipGoneAfter",
      "stimStillThere", "runRatio", "armsRow"],
  },
  /* ---- the powerups (419) ---- */
  "powers-grant-nothing": {
    why: "the tree before 419: `collect`'s power branch took the item and granted nothing. A "
      + "berserk pack healed nothing, a radiation suit wrote no key so every nukage floor leaked "
      + "through it, and a second computer map was destroyed for no effect. Every pickup still "
      + "reported `took`, so the count of powerups collected was right in both worlds",
    find: "    if (!givePower(player, row.kind)) return no;",
    with: "    if (false) return no;",
    mustMove: ["suitTics", "berserkHealedTo", "berserkCountsUp", "timedPowerFirstTics",
      "timedPowerTicsAfter20", "timedPowerTicsAfterRetake", "mapRefusedTwice",
      "mapLeftOnTheFloor"],
    /* `timedPowerTakenAgain` HOLDS: granting nothing does not stop the item being taken, which is
     * the whole shape of this defect -- the pickup reports success and nothing happens. */
    mustHold: ["suitTaken", "berserkTaken", "berserkArmsTheFist", "timedPowerTakenAgain",
      "mapTakenOnce", "stimAtFullRefused", "clipGave"],
  },
  "every-power-is-refusable": {
    why: "`P_GivePower`'s timed branch dropped, so every power falls through to \"already got "
      + "it\" and a second invulnerability sphere is refused where Doom resets the clock. The "
      + "FIRST of each is identical in both worlds, which is why the clause takes two",
    find: "  const tics = POWER_TICS[kind];",
    with: "  const tics = undefined; void POWER_TICS;",
    /* `timedPowerTakenAgain` holds, and the reason is worth keeping: falling through to the
     * refusable branch sets the clock to 1, which 20 tics later is 0 and therefore falsy, so the
     * second sphere IS accepted. The defect shows in the tic counts and not in the acceptance. */
    mustMove: ["suitTics", "timedPowerFirstTics", "timedPowerTicsAfter20",
      "timedPowerTicsAfterRetake"],
    mustHold: ["timedPowerTakenAgain", "suitTaken", "berserkHealedTo", "berserkArmsTheFist",
      "mapRefusedTwice", "mapTakenOnce"],
  },
  "berserk-is-a-timer": {
    why: "`pw_strength` counted DOWN with the timed powers, where `P_PlayerThink` counts it UP -- "
      + "\"Strength counts up to diminish fade\" (`p_user.c:302-304`). The pack's number is how "
      + "long ago it was taken, so a timer expires a power that never expires",
    find: "  if (pw.strength) pw.strength += 1;",
    with: "  if (pw.strength) pw.strength -= 1;",
    mustMove: ["berserkCountsUp"],
    mustHold: ["berserkHealedTo", "berserkTaken", "berserkArmsTheFist", "suitTics",
      "timedPowerTicsAfter20"],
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
    process.exit(2);
  }
  const text = fs.readFileSync(SRC, "utf8");
  const hits = text.split(b.find).length - 1;
  if (hits !== 1) {
    console.log(`FAIL  ${tag}'s needle matched ${hits} times in src/bin/doom.mjs, not once`);
    console.log(`       ${JSON.stringify(b.find)}`);
    process.exit(4);
  }
  const at = path.join(path.dirname(new URL(import.meta.url).pathname), `patched-ct-${tag}.mjs`);
  fs.writeFileSync(at, text.replace(b.find, b.with));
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

/* ---- verdict ------------------------------------------------------------------------------ */

const failed = results.filter((r) => !r.ok);
console.log("");
console.log(failed.length
  ? `FAIL  ${failed.length}/${results.length}: ${failed.map((r) => r.name).join("; ")}`
  : `PASS  ${results.length} clauses: run covers ${BASE.runRatio}x a walk from Doom's own table, `
    + `alt makes a turn key strafe without turning, the mouse turns by its delta and strafes on `
    + `the right button, a clip gives ${BASE.clipGave} bullets and is gone, and a stimpack at `
    + `full health is refused and left on the floor`);
process.exit(failed.length ? 1 : 0);
