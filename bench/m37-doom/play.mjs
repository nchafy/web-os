// Does it behave for someone PLAYING it?
//
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m37-doom/play.mjs
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m37-doom/play.mjs --controls
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m37-doom/play.mjs --control <tag>
//
// Every other rig in this directory calls an engine function and reads what it returned. That is
// how four defects a player meets in the first thirty seconds shipped with 146 clauses green: a
// monster drawn at its spawn point (398), a door that could not be opened (399), a monster that
// would not notice a player touching it (400), and a weapon that fires on a key REPEAT rather than
// on a held button (401). None of the four is reachable by calling the function that holds it,
// because each is about the ROUTE from a key to the screen and not about the arithmetic at the end
// of it.
//
// So this rig presses keys. It drives `handleKey` with the records `src/wm/winhost.mjs` would
// deliver, in the loop order `run`'s own frame loop uses, and asserts what a player would see.
//
// **The loop order is asserted against the program's own source, not copied and hoped.** A harness
// that reimplements the loop is a second definition of it, and the first thing a second definition
// does is stop matching. `loopOrderHolds` below reads `src/bin/doom.mjs` and checks that the live
// loop still calls these functions in this order; if the program is reordered, this rig fails
// rather than quietly measuring a loop nobody runs.

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import {
  WEV_KEY, WMOD_SHIFT, WMOD_ALT, WMOD_RELEASE, packKeyBytes,
} from "/src/abi.mjs";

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

/* The order `run`'s frame loop calls things in, as a list of needles in source order. Each is a
 * call site in `src/bin/doom.mjs` and not a name this file invented. */
const LOOP_CALLS = Object.freeze([
  "const live = runTic(world);",
  "runPsprite(world, player);",
  "account.thrusts += thrustHeld(world, player, holds, account.tics, binds);",
  "const shot = fireHeld(world, player, holds, account.tics);",
  "const went = moveWithMomentum(world, player);",
  "for (const got of touchThings(level, player, world.drops)) {",
]);

function loopOrderHolds(text) {
  let at = -1;
  for (const needle of LOOP_CALLS) {
    const found = text.indexOf(needle, at + 1);
    if (found < 0) return { held: false, missing: needle };
    if (found <= at) return { held: false, outOfOrder: needle };
    at = found;
  }
  return { held: true };
}

/* A key record as the window manager delivers one, built with the ABI's OWN codec. Hand-packing
 * the bytes here would be a second definition of a key event, and the first draft of this file got
 * it wrong in exactly that way -- `a` is the BYTE COUNT and `b` the packed bytes, not the other way
 * round, so every event decoded as no key at all and the rig read zero shots in every world. */
function keyEvent(ch, { release = false, run = false, strafe = false } = {}) {
  const { a, b } = packKeyBytes(
    new Uint8Array([typeof ch === "string" ? ch.charCodeAt(0) : ch]));
  let mods = 0;
  if (release) mods |= WMOD_RELEASE;
  if (run) mods |= WMOD_SHIFT;
  if (strafe) mods |= WMOD_ALT;
  return { type: WEV_KEY, a, b, mods };
}

/**
 * A keyboard, as a browser delivers one.
 *
 * `src/wm/winhost.mjs` does not read `event.repeat`, so a held key arrives as a STREAM of
 * `WEV_KEY` presses and not as one. And a keyboard auto-repeats only its NEWEST key: press W
 * while F is held and the repeats become W's. That is the whole of the reader's "the chaingun
 * stops when I move" report, and a rig that sends one press per hold cannot produce it -- the
 * shipped engine fired on the event, so what it lost was the repeat stream, not the press.
 *
 * One repeat a tic is the fastest the platform can go, which is the same upper bound the mashing
 * phases already use. The real delay and rate are the reader's own settings and are not modelled.
 */
class Keyboard {
  constructor() { this.down = []; }

  press(ch, opts) {
    if (!this.down.includes(ch)) this.down.push(ch);
    return [keyEvent(ch, opts)];
  }

  tick() {
    const ch = this.down[this.down.length - 1];
    return ch === undefined ? [] : [keyEvent(ch)];
  }
}

function readingsOf(mod, text) {
  const wad = mod.parseWad(raw);
  const lvl = mod.readLevel(wad, "E1M1");
  const out = {};

  /* The fire key is read out of the program and never spelled here. This rig had `"f"` at four
   * sites, so moving the default to SPACE turned five clauses about the state chain and about
   * walking while shooting into five clauses about a key nothing was bound to -- all five red, none
   * of them for its own reason. A rig that spells a binding is a second definition of it, and the
   * first thing a second definition does is stop matching. `KEY_TOKENS` resolves a named token to
   * the character the ABI delivers; a letter token is already that character. */
  const fireToken = mod.DEFAULT_BINDS.fire[0];
  const FIRE = Object.prototype.hasOwnProperty.call(mod.KEY_TOKENS, fireToken)
    ? mod.KEY_TOKENS[fireToken] : fireToken;
  if (!FIRE || FIRE.length !== 1) {
    throw new Error(`fire is bound to ${fireToken}, which is not one key`);
  }

  const order = loopOrderHolds(text);
  out.loopOrderHeld = order.held ? 1 : 0;
  out.loopOrderProblem = order.held ? "" : JSON.stringify(order);

  /* One frame of the program's own loop, with a queue of key records drained first. The order is
   * `run`'s and `loopOrderHeld` is what keeps it so. */
  const makeSession = () => {
    const w = mod.makeWorld(lvl);
    const p = mod.spawnPlayer(lvl);
    w.player = p;
    p.health = 1000;
    const holds = mod.makeHolds();
    const account = {
      tics: 0, keys: 0, fires: 0, dryFires: 0, unknownKeys: 0, releases: 0, repeats: 0,
      runSteps: 0, strafeSteps: 0, thrusts: 0, uses: 0, usesFired: 0, crossed: 0,
      weaponSwitches: 0, moves: 0, slides: 0, refusedMoves: 0, pickups: 0, pickupsRefused: 0,
      powerups: 0, thinkersPeak: 0,
    };
    return { w, p, holds, account, lvl };
  };

  const frame = (s, events = []) => {
    for (const ev of events) {
      s.account.keys += 1;
      mod.handleKey(s.w, s.p, s.holds, ev, s.account);
    }
    mod.runTic(s.w);
    mod.runPsprite(s.w, s.p);
    s.account.thrusts += mod.thrustHeld(s.w, s.p, s.holds, s.account.tics);
    const shot = mod.fireHeld(s.w, s.p, s.holds, s.account.tics);
    s.account.fires += shot.fired || 0;
    s.account.dryFires += shot.dry || 0;
    const went = mod.moveWithMomentum(s.w, s.p);
    s.account.moves += went.moved;
    s.account.tics += 1;
    return went;
  };

  /* ---- holding fire ---------------------------------------------------------------------------
   *
   * `P_PlayerThink` reads `cmd->buttons & BT_ATTACK` once a tic. A held button is a STATE, so
   * walking cannot interrupt it: `P_MovePlayer` and `P_MovePsprites` are separate calls on the
   * same tic.
   *
   * A port that fires on a key EVENT instead inherits the keyboard's auto-repeat, and a keyboard
   * repeats only the LAST key pressed -- so pressing a direction silently stops the chaingun. That
   * is the defect, and it cannot be seen from `fireWeapon`, which is correct in isolation.
   */
  {
    // The chaingun, held for 60 tics with nothing else pressed.
    const s = makeSession();
    s.p.weapon = 4; s.p.weapons[4] = true; s.p.ammo.bull = 9999;
    const before = s.p.ammo.bull;
    const kb = new Keyboard();
    frame(s, kb.press(FIRE));
    for (let t = 0; t < 59; t += 1) frame(s, kb.tick());
    out.chaingunHeldShots = before - s.p.ammo.bull;

    // ...and the same 60 tics with a direction pressed on tic 5 and held. From that tic the
    // keyboard repeats W and not F, which is the reader's report.
    const s2 = makeSession();
    s2.p.weapon = 4; s2.p.weapons[4] = true; s2.p.ammo.bull = 9999;
    const before2 = s2.p.ammo.bull;
    const kb2 = new Keyboard();
    frame(s2, kb2.press(FIRE));
    for (let t = 0; t < 59; t += 1) {
      frame(s2, t === 4 ? kb2.press("w") : kb2.tick());
    }
    out.chaingunHeldWhileWalkingShots = before2 - s2.p.ammo.bull;
  }

  /* ---- the refire rate ------------------------------------------------------------------------
   *
   * In the original the rate is the STATE CHAIN's: `A_WeaponReady` accepts a press only once the
   * psprite is back in `S_*_READY`, and the chain's own tic counts are the cooldown. A port that
   * fires on every press has no rate at all, so a player who mashes the key empties a clip as fast
   * as the keyboard repeats.
   *
   * The reading is SHOTS PER 60 TICS with the key pressed on every single tic, which is the fastest
   * any input can be. The original's pistol chain is 4+6+4 = 14 tics between shots, so 60 tics
   * allows 5 at the very most.
   */
  for (const [slot, ammo, name] of [[2, "bull", "pistol"], [3, "shel", "shotgun"]]) {
    const s = makeSession();
    s.p.weapon = slot; s.p.weapons[slot] = true;
    s.p.ammo[ammo] = 9999;
    const before = s.p.ammo[ammo];
    for (let t = 0; t < 60; t += 1) frame(s, [keyEvent(FIRE)]);
    out[`${name}MashedShots`] = before - s.p.ammo[ammo];
  }

  /* ---- walking and shooting at once ------------------------------------------------------------ */
  {
    const s = makeSession();
    s.p.weapon = 4; s.p.weapons[4] = true; s.p.ammo.bull = 9999;
    const x0 = s.p.x, y0 = s.p.y;
    const before = s.p.ammo.bull;
    frame(s, [keyEvent(FIRE), keyEvent("w")]);
    for (let t = 0; t < 39; t += 1) frame(s);
    out.walkedWhileFiring = Math.round(Math.hypot(s.p.x - x0, s.p.y - y0));
    out.shotsWhileWalking = before - s.p.ammo.bull;
  }

  return out;
}

const SRC_TEXT = fs.readFileSync(SRC, "utf8");
const BASE = readingsOf(await import("../../src/bin/doom.mjs"), SRC_TEXT);

/* ---- the clauses ----------------------------------------------------------------------------- */

ok("the rig is driving the loop the program actually runs", BASE.loopOrderHeld === 1,
  { problem: BASE.loopOrderProblem });

ok("holding fire with the chaingun keeps firing", BASE.chaingunHeldShots >= 10,
  { shotsIn60Tics: BASE.chaingunHeldShots });
ok("...and pressing a direction does not stop it",
  BASE.chaingunHeldWhileWalkingShots >= BASE.chaingunHeldShots - 2,
  { held: BASE.chaingunHeldShots, whileWalking: BASE.chaingunHeldWhileWalkingShots });
ok("a player can walk and shoot on the same tic",
  BASE.walkedWhileFiring > 100 && BASE.shotsWhileWalking >= 5,
  { unitsWalked: BASE.walkedWhileFiring, shots: BASE.shotsWhileWalking });

ok("the pistol cannot be fired faster than its state chain allows",
  BASE.pistolMashedShots > 0 && BASE.pistolMashedShots <= 6,
  { shotsIn60TicsOfMashing: BASE.pistolMashedShots, originalAllows: 5 });
ok("nor can the shotgun",
  BASE.shotgunMashedShots > 0 && BASE.shotgunMashedShots <= 3,
  { shotsIn60TicsOfMashing: BASE.shotgunMashedShots, originalAllows: 2 });

/* ---- the controls ------------------------------------------------------------------------------ */

const BREAKS = {
  /* TWO controls, because the shipped defect had two halves and one patch cannot be both. The
   * rate is `fireWeapon`'s gate and the button is `fireHeld`'s existence, and each is wrong on
   * its own: a gate with no held button still stops firing when a direction is pressed, and a
   * held button with no gate fires 60 times a second. */
  "no-refire-gate": {
    why: "the one gate that makes a weapon's rate its state chain's, removed. This is NOT the "
      + "world that shipped -- it is the half of it that is about the RATE. With the button still "
      + "held, every weapon fires on every one of the 60 tics (401).",
    find: ["  if (player.fireTics > 0 && !inChain) return { fired: false, why: \"refire\" };"],
    with: ["  if (false) return { fired: false, why: \"refire\" };"],
    /* Every rate in the game, because this is the only thing limiting any of them.
     * `walkedWhileFiring` holds, which is the informative half -- walking is unaffected either
     * way, so the two really are separate calls on one tic the way `P_MovePlayer` and
     * `P_MovePsprites` are. */
    mustMove: ["chaingunHeldShots", "chaingunHeldWhileWalkingShots", "pistolMashedShots",
      "shotgunMashedShots", "shotsWhileWalking"],
    mustHold: ["loopOrderHeld", "walkedWhileFiring"],
  },

  "fire-on-the-key-event": {
    why: "THE WORLD THAT SHIPPED: `fireHeld` never fires and `handleKey` fires on each press "
      + "instead, so the rate is the keyboard's repeat rate and a press of a direction takes the "
      + "repeat stream away from the fire key. The chaingun then stops dead mid-burst, which is "
      + "what a reader reported, and `fireWeapon` is correct throughout (401).",
    /* THREE edits, which is what HEAD actually looked like: `git show HEAD:src/bin/doom.mjs` sets
     * `player.fireTics` and never reads it to refuse a shot, so the gate is part of this world's
     * absence and not a thing it kept. */
    find: [
      "  if (player.fireTics > 0 && !inChain) return { fired: false, why: \"refire\" };",
      "  const down = held.some(([a]) => a === \"fire\") || Boolean(player.mouseFire);",
      "      if (noteHold(holds, action, want.run, account.tics)) account.repeats += 1;",
    ],
    with: [
      "  if (false) return { fired: false, why: \"refire\" };",
      "  const down = false; void held;",
      "      if (noteHold(holds, action, want.run, account.tics)) account.repeats += 1;\n"
        + "      if (action === \"fire\") fireWeapon(world, player);",
    ],
    /* The walking reading is the one that names the reader's report: 15 shots while walking
     * becomes 5, the five tics before the direction was pressed. The held figure moves the other
     * way -- an uncapped repeat fires on every tic -- so a control that moved only the rates
     * would be indistinguishable from `no-refire-gate`, and this one is told apart by the RATIO
     * between its two chaingun readings and not by either alone. */
    mustMove: ["chaingunHeldShots", "chaingunHeldWhileWalkingShots", "pistolMashedShots",
      "shotgunMashedShots", "shotsWhileWalking"],
    mustHold: ["loopOrderHeld", "walkedWhileFiring"],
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
    console.log(`FAIL  unknown control ${JSON.stringify(tag)}; have ${Object.keys(BREAKS).join(", ")}`);
    process.exit(2);
  }
  /* Each needle must appear EXACTLY once, checked before anything is patched: a drifted needle
   * matches nothing and the run would score an unbroken tree as the broken one. */
  let patched = SRC_TEXT;
  for (let i = 0; i < b.find.length; i += 1) {
    const hits = patched.split(b.find[i]).length - 1;
    if (hits !== 1) {
      console.log(`FAIL  ${tag}'s needle ${i} matched ${hits} times in src/bin/doom.mjs, not once`);
      console.log(`       ${JSON.stringify(b.find[i])}`);
      process.exit(4);
    }
    patched = patched.replace(b.find[i], b.with[i]);
  }
  const at = path.join(path.dirname(new URL(import.meta.url).pathname), `patched-pl-${tag}.mjs`);
  fs.writeFileSync(at, patched);
  let got;
  try { got = readingsOf(await import(`${at}?${Date.now()}`), patched); } finally { fs.unlinkSync(at); }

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

const failed = results.filter((r) => !r.ok);
console.log("");
console.log(failed.length
  ? `FAIL  ${failed.length}/${results.length}: ${failed.map((r) => r.name).join("; ")}`
  : `PASS  ${results.length} clauses at the keyboard: the chaingun holds for `
    + `${BASE.chaingunHeldShots} shots and ${BASE.chaingunHeldWhileWalkingShots} while walking, `
    + `and mashing the pistol gets ${BASE.pistolMashedShots} shots in 60 tics`);
process.exit(failed.length ? 1 : 0);
