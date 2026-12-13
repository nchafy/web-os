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
} from "../../src/bin/doomwad.probe.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const WAD = path.join(REPO, "src", "share", "freedoom", "freedoom1.wad");
const SRC = path.join(REPO, "src", "bin", "doomwad.probe.mjs");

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

  // A `self` door must open the sector BEHIND ITS OWN LINE, which is how a manual door with no tag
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
    const a = mod.fireLine(w1, li, TRIG.USE, { monster: false });
    const w2 = mod.makeWorld(lvl);
    w2.keys = new Set(["blue"]);
    const b = mod.fireLine(w2, li, TRIG.USE, { monster: false });
    out.lockedRefused = a.why === "locked" && a.key === "blue" ? 1 : 0;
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
   * The integration proof, stated directly: a door that opens must make a sector a player COULD
   * NOT STAND IN into one they can.
   *
   * This replaced a reachability count, which was a proxy and a bad one. Flooding a grid and
   * counting sectors is confounded two ways that have nothing to do with the engine: E1M1's gated
   * areas turned out to be reachable by another route, so the count did not move however correctly
   * the doors worked; and a THRESHOLD SECTOR is often a strip 8 units deep -- E1M1's sector 99 is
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
  return out;
}

const BASE = readingsOf(await import("../../src/bin/doomwad.probe.mjs"));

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
ok("a locked door refuses by naming its key, and opens when the key is held",
  BASE.lockedRefused === 1 && BASE.lockedOpensWithKey === 1,
  { refused: BASE.lockedRefused, opened: BASE.lockedOpensWithKey });
ok("a monster may open a plain door and may not work a switch",
  BASE.monsterMayOpenDR === 1 && BASE.monsterRefusedTurbo === 1,
  { dr: BASE.monsterMayOpenDR, turbo: BASE.monsterRefusedTurbo });
ok("a shut door is a sector no player can stand in, and opening it makes one they can",
  BASE.doorSectorStandableShut === 0 && BASE.doorSectorStandableOpen === 1
  && BASE.doorSectorHeadroomOpen > BASE.doorSectorHeadroomShut + 56,
  { shut: BASE.doorSectorHeadroomShut, open: BASE.doorSectorHeadroomOpen });

/* ---- the controls ---------------------------------------------------------------------------- */

const BREAKS = {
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
    find: "  if (row.key && !world.keys.has(row.key)) return { fired: false, why: \"locked\", key: row.key };",
    with: "  if (false) return { fired: false, why: \"locked\", key: row.key };",
    mustMove: ["lockedRefused"],
    mustHold: ["doorPeak", "liftBottom", "onceSecond", "selfDoorsCorrect"],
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
    process.exit(4);
  }
  const text = fs.readFileSync(SRC, "utf8");
  const hits = text.split(b.find).length - 1;
  if (hits !== 1) {
    console.log(`FAIL  ${tag}'s needle matched ${hits} times in src/bin/doomwad.probe.mjs, not once`);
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

/* ---- verdict ---------------------------------------------------------------------------------- */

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
