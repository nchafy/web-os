// Can a level be FINISHED? The exit switch, the tally, and the next map.
//
//   node --loader ./bench/m20-verbs/loader.mjs bench/m37-doom/intermission.mjs
//   node --loader ./bench/m20-verbs/loader.mjs bench/m37-doom/intermission.mjs --controls
//   node --loader ./bench/m20-verbs/loader.mjs bench/m37-doom/intermission.mjs --readings
//   node --loader ./bench/m20-verbs/loader.mjs bench/m37-doom/intermission.mjs \
//        --control flag-has-no-reader
//
// WHAT THIS FILE IS ABOUT, AND WHY IT COULD NOT HAVE EXISTED BEFORE (473).
//
// `world.exitRequested` was written by `fireLine`'s exit verb and by the finale floor, and READ BY
// NOTHING. Three mentions in the repository, every one a write. So pressing the switch at the end
// of a map set a string into a property and the level went on for ever, at every skill, on every
// map, with nothing raised anywhere -- a flag nobody reads is not an error. The whole class of
// defect is invisible to every other probe here: `specials.mjs` asserts the line FIRES, which it
// did, and the fight and movement probes never reach an exit at all.
//
// THREE SUBJECTS, each silent in its own way.
//
// THE SWITCH. `P_UseSpecialLine` case 11 is two statements and this port had one, so the exit was
// the only switch in the game that did not look pressed -- and because the row is `once`, the press
// was consumed, so a second press answers `spent` for ever. A reader gets scenery. That half is
// scored in `specials.mjs`, which owns the switch census; this file asserts the SCREEN.
//
// THE ARITHMETIC. A percentage with the wrong denominator is the most plausible wrong answer here,
// because it is a number and it is in range. `MF_COUNTITEM` is on nine rows of `PICKUPS` and
// nothing else, and a denominator that counted everything collectable reports 14% on a level a
// reader has emptied. Likewise the KILLS denominator is `world.mobjs` -- the list the skill
// actually spawned -- and not `level.things`.
//
// THE COUNTING. The figures tick up, and a port that filled them in at once shows a finished page
// the instant the level ends. `accelerate` is what a reader who does not want to watch presses, and
// A RELEASE MUST NOT BE A PRESS: without that test the release of the very key that pressed the
// exit switch arrives one frame in and skips the whole screen.
//
// AND IT IS DRIVEN END TO END. `run(env)` over a WAD fixture whose E1M1 player start is moved to
// 20 units in front of line 407, facing it, so one scripted `e` press ends the level for real --
// through the loop's own gate, its draw branch, its key routing and its advance to E1M2. Every exit
// in the episode is 653 units or more from its map's start, so a scripted WALK would be a test of
// the collision code with the intermission as a bystander. Moving the start is test DATA derived
// from the shipped WAD, not a production flag.

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import {
  WEV_KEY, WMOD_RELEASE, DOBJ_BITMAP, POLLIN, O_RDONLY, E, S_IFDIR, S_IFREG,
} from "../../src/abi.mjs";
import * as std from "../../src/libos/std.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
/** THE SHIPPED WAD AND NOT THE SOURCE IWAD. Half of what this file asserts is artwork that is only
 *  in `src/share/doom/doom1.wad` because `scripts/trimwad.mjs` was told to carry it, and a probe
 *  pointed at Freedoom's full file would pass over a trim that dropped every `WI*` lump. */
const WAD = path.join(REPO, "src", "share", "doom", "doom1.wad");
const SRC = path.join(REPO, "src", "bin", "doom.mjs");

const results = [];
const ok = (name, cond, detail) => {
  results.push({ name, ok: Boolean(cond), detail });
  console.log(`${cond ? "ok  " : "FAIL"} ${name}`);
  if (!cond) console.log(`       ${JSON.stringify(detail)}`);
  return Boolean(cond);
};

const raw = new Uint8Array(fs.readFileSync(WAD));
const HOME = "/home/reader";

/**
 * A copy of the WAD with some of one map's THINGS moved.
 *
 * The THINGS lump is the one immediately after the map marker, which is `MAP_LUMPS`' own order, and
 * a thing is ten bytes: x, y, angle, type, flags. Each edit moves the FIRST thing of its type and
 * refuses if there is none, so a fixture cannot silently be built out of a thing the map has not
 * got.
 */
function wadWithThingsAt(bytes, mapName, edits) {
  const out = new Uint8Array(bytes);
  const dv = new DataView(out.buffer);
  const n = dv.getInt32(4, true);
  const off = dv.getInt32(8, true);
  let mapAt = -1;
  for (let i = 0; i < n; i += 1) {
    let nm = "";
    for (let k = 0; k < 8; k += 1) {
      const c = out[off + i * 16 + 8 + k];
      if (c) nm += String.fromCharCode(c);
    }
    if (nm === mapName) { mapAt = i; break; }
  }
  if (mapAt < 0) throw new Error(`no ${mapName} in the WAD`);
  const tPos = dv.getInt32(off + (mapAt + 1) * 16, true);
  const tSize = dv.getInt32(off + (mapAt + 1) * 16 + 4, true);
  for (const e of edits) {
    let done = false;
    for (let t = 0; t < tSize / 10; t += 1) {
      const at = tPos + t * 10;
      if (dv.getUint16(at + 6, true) !== e.type) continue;
      dv.setInt16(at, e.x, true);
      dv.setInt16(at + 2, e.y, true);
      if (e.angle !== undefined) dv.setInt16(at + 4, e.angle, true);
      /* The FLAGS, because position alone is not enough to make a thing reachable. Every one of
       * E1M1's four shotguns carries either `MTF_NOTSINGLE` (0x10) or the easy-skill bit alone, so
       * at the default skill in single player none of them spawns -- a fixture that moved one and
       * nothing else put it where the player stands and the player still walked over nothing. */
      if (e.flags !== undefined) dv.setUint16(at + 8, e.flags, true);
      done = true;
      break;
    }
    if (!done) throw new Error(`${mapName} has no thing of type ${e.type}`);
  }
  return out;
}

/**
 * A standing spot in front of each map's own exit switch, facing it. `useLines` reaches 64.
 *
 * Measured per map through `useLines` rather than guessed: each is 20-24 units off the line's
 * midpoint on the side its front sector is, and the angle points back at the line. E1M1's is line
 * 407, E1M2's 737, E1M3's 1367.
 */
const AT_THE_EXIT = Object.freeze({ x: -380, y: 1296, angle: 180 });
const EXITS = Object.freeze({
  E1M1: Object.freeze({ x: -380, y: 1296, angle: 180 }),
  E1M2: Object.freeze({ x: 1840, y: 1224, angle: 90 }),
  E1M3: Object.freeze({ x: -2196, y: 2240, angle: 90 }),
});

/** A key event as the kernel builds one: a byte count in `a`, the byte in `b`, a keysym in `c`. */
const keyEv = (ch, mods = 0) => ({ type: WEV_KEY, a: 1, b: ch.charCodeAt(0), c: 0, mods });

function makeEnv(mod, script, argv, wadBytes) {
  const files = new Map([[mod.WAD_PATH, wadBytes]]);
  const dirs = new Set([HOME, `${HOME}/.config`]);
  const open = [];
  const stdout = [];
  const stderr = [];

  const fsFacade = {
    open: (p, flags) => {
      if ((flags & 3) === O_RDONLY) {
        if (!files.has(p)) return -E.ENOENT;
        open.push({ path: p, at: 0 });
        return open.length + 2;
      }
      if (!dirs.has(path.posix.dirname(p))) return -E.ENOENT;
      files.set(p, new Uint8Array(0));
      open.push({ path: p, at: 0 });
      return open.length + 2;
    },
    read: (fd, buf, offs, len) => {
      const h = open[fd - 3];
      const src = files.get(h.path);
      const n = Math.min(len, src.length - h.at);
      buf.set(src.subarray(h.at, h.at + n), offs);
      h.at += n;
      return n;
    },
    write: (fd, bytes) => {
      const h = open[fd - 3];
      const was = files.get(h.path);
      const next = new Uint8Array(was.length + bytes.length);
      next.set(was, 0);
      next.set(bytes, was.length);
      files.set(h.path, next);
      return bytes.length;
    },
    close: (fd) => { open[fd - 3] = { path: "", at: 0 }; return 0; },
    fsync: () => 0,
    stat: (p) => {
      if (dirs.has(p)) return { mode: S_IFDIR | 0o755, size: 0 };
      if (files.has(p)) return { mode: S_IFREG | 0o644, size: files.get(p).length };
      return -E.ENOENT;
    },
  };

  let batch = 0;
  /* How many payloads the program handed the window per frame, which is the one reading here that
   * says the intermission was DRAWN through the real path rather than merely ticked. */
  let sets = 0;
  const env = {
    write: (fd, bytes) => {
      (fd === 2 ? stderr : stdout).push(std.text(bytes));
      return bytes.length;
    },
    fs: fsFacade,
    proc: { nanosleep: async () => 0, envGet: () => null },
    tty: { poll: (set) => ({ nready: 1, fds: [{ fd: set[0].fd, revents: POLLIN }] }) },
    win: {
      create: () => ({ fd: 100, id: 1 }),
      surface: () => 0,
      read: () => (batch < script.length ? script[batch++] : []),
      draw: () => 0,
      destroy: () => 0,
    },
    data: {
      create: () => ({ fd: 200 + sets }),
      set: (fd, kind) => { if (kind === DOBJ_BITMAP) sets += 1; return 0; },
      get: () => 0,
    },
    std,
    pid: 7,
    argv: ["doom", ...argv],
    envp: {},
  };
  return { env, files, stdout, stderr, payloads: () => sets };
}

async function driveRun(mod, script, argv, wadBytes) {
  const h = makeEnv(mod, script, argv, wadBytes);
  const account = await mod.run(h.env);
  return { account, out: h.stdout.join(""), err: h.stderr.join(""), payloads: h.payloads() };
}

/* ---- the readings ---------------------------------------------------------------------------
 *
 * Every figure below is taken over the SHIPPED WAD's real E1M1, and the driven run is over the
 * fixture. A reading is a primitive or a string, never an object: a control that compares an
 * object-valued reading differs by identity on every run and reports its subject as moved in a
 * correct tree too (`docs/PRACTICES.md`, the sixth lever species).
 */
async function readingsOf(mod) {
  const out = {};
  const wad = mod.parseWad(raw);
  const level = mod.readLevel(wad, "E1M1");

  /* ---- the map table ---- */
  out.parTimesLength = mod.PAR_TIMES.length;
  out.parE1M1 = mod.PAR_TIMES[0];
  out.parSum = mod.PAR_TIMES.reduce((a, b) => a + b, 0);
  out.levelNodes = mod.LEVEL_NODES.length;
  out.animRows = mod.WI_ANIMS.length;
  /* The round trip, as a STRING of every index: a count would be satisfied by nine names that all
   * answer the same index, which is what a plausible off-by-one `mapIndexOf` produces. */
  out.mapRoundTrip = mod.PAR_TIMES
    .map((_, i) => mod.mapIndexOf(mod.mapNameOf(i)))
    .join(",");
  out.mapIndexOfJunk = `${mod.mapIndexOf("E2M1")},${mod.mapIndexOf("MAP01")},`
    + `${mod.mapIndexOf("E1M0")}`;
  /* Past the last map there is NO next map, which is what the finale branch turns on. */
  out.nameAfterTheLast = String(mod.mapNameOf(mod.PAR_TIMES.length));

  /* ---- the denominators ---- */
  const world = mod.makeWorld(level);
  world.player = mod.spawnPlayer(level);
  const totals = mod.levelTotals(world, level);
  out.totalKills = totals.kills;
  out.totalItems = totals.items;
  out.totalSecrets = totals.secrets;
  /* The list's own length beside the countkill figure, so the gap is a reading and not a story.
   * `world.mobjs` is what a bare `.length` would have counted. */
  out.mobjsIncludingBarrels = world.mobjs.length;
  out.barrelsOnE1M1 = world.mobjs.filter((mo) => !mod.countsAsKill(mo)).length;

  /* A barrel killed: a death in `stats.killed`, not a kill in `killCount`. Driven through the real
   * `damageMobj` rather than asserted off the table, because the guard is at the kill site. */
  {
    const w = mod.makeWorld(level);
    w.player = mod.spawnPlayer(level);
    const barrel = w.mobjs.find((mo) => !mod.countsAsKill(mo));
    mod.damageMobj(w, barrel, 1000);
    out.killedAfterBarrel = w.stats.killed;
    out.killCountAfterBarrel = w.killCount;
  }

  /* `G_PlayerFinishLevel`: what survives the advance. A fresh `spawnPlayer` against one carried
   * into, as a STRING of the fields that matter -- a count would be met by any kit at all. */
  {
    const from = mod.spawnPlayer(level);
    from.health = 37;
    from.armor = 180;
    from.armorClass = 2;
    from.weapon = 3;
    from.weapons = [false, true, true, true, false, false, false, false];
    from.ammo = { bull: 12, shel: 41, rckt: 3, cell: 7 };
    from.backpack = true;
    from.keys = { blue: true, yellow: false, red: true };
    from.powers = { invulnerability: 100, ironfeet: 40 };
    const kit = (p) => `h${p.health} a${p.armor}/${p.armorClass} w${p.weapon} `
      + `[${p.weapons.map((x) => (x ? 1 : 0)).join("")}] `
      + `b${p.ammo.bull},s${p.ammo.shel},r${p.ammo.rckt},c${p.ammo.cell} `
      + `pack${p.backpack ? 1 : 0} keys${["blue", "yellow", "red"]
        .map((k) => (p.keys[k] ? 1 : 0)).join("")} powers${Object.keys(p.powers).length}`;
    out.kitFresh = kit(mod.spawnPlayer(level));
    out.kitCarried = kit(mod.carryPlayerInto(mod.spawnPlayer(level), from));
  }
  /* `MF_COUNTITEM`'s own set, as the doomednums carrying it. A COUNT would be met by any nine rows;
   * the names are what say they are the two bonuses, the soulsphere and the six powerups. */
  out.countItemRows = Object.keys(mod.PICKUPS)
    .filter((k) => mod.PICKUPS[k].countItem)
    .map(Number)
    .sort((a, b) => a - b)
    .join(",");
  /* An item is a strict SUBSET of a pickup, and the gap is the reading: a clip, a medikit, a weapon
   * and a key are all collectable and none of them counts. */
  out.pickupRows = Object.keys(mod.PICKUPS).length;

  /* ---- where each exit goes ----
   *
   * `G_DoCompleted`'s routing as a STRING of every map's destination, normal exit and secret exit
   * side by side. A string and not a count: three of the nine rows are special cases and a count
   * is satisfied by nine destinations that are all wrong in the same direction.
   */
  const routeOf = (from, secret) => {
    const w = mod.makeWorld(level);
    w.player = mod.spawnPlayer(level);
    const wi = mod.startIntermission(w, level, from, 0, secret);
    return String(mod.mapNameOf(wi.next));
  };
  out.normalRoutes = mod.PAR_TIMES
    .map((_, i) => routeOf(mod.mapNameOf(i), false))
    .join(" ");
  /* A map the table cannot place, which `-w` makes reachable: the full Freedoom IWAD in this
   * repository carries all four episodes and `mapIndexOf` matches only episode one. `last + 1` on
   * a -1 is 0, so E2M1 routed to E1M1 -- the wrong EPISODE, behind a screen that looked right. */
  out.offEpisodeRoutes = ["E2M1", "E2M8", "E3M4", "E4M1"]
    .map((m) => `${m}->${routeOf(m, false)}`)
    .join(" ");
  out.offEpisodeSecretRoute = `E2M1->${routeOf("E2M1", true)}`;
  out.secretRoutes = mod.PAR_TIMES
    .map((_, i) => routeOf(mod.mapNameOf(i), true))
    .join(" ");

  /* ---- the counting ---- */
  /* `killCount` and NOT `stats.killed`: the two are different questions and the intermission asks
   * the first. `stats.killed` is every mobj that died, barrels included; `killCount` is the
   * `MF_COUNTKILL` subset. A bench that set the wrong one reads 0% on every page. */
  const tally = (kills, items, secrets, tics) => {
    const w = mod.makeWorld(level);
    w.player = mod.spawnPlayer(level);
    w.killCount = kills;
    w.itemsTaken = items;
    w.secrets = secrets;
    w.tics = tics;
    return mod.startIntermission(w, level, "E1M1", tics, false);
  };
  const half = tally(Math.round(totals.kills / 2), 0, 0, 97 * mod.TICRATE);
  out.startCntKills = half.cntKills;
  out.startCntTime = half.cntTime;
  out.startSpState = half.spState;
  out.startTime = half.time;
  out.startPar = half.par;
  out.startNext = half.next;

  /* Counted to a standstill with no press at all. `--control counters-start-final` is the world
   * where every figure is already its end value, and `ticsToSettle` is what separates them. */
  const slow = tally(23, 11, 1, 97 * mod.TICRATE);
  let settled = -1;
  for (let t = 0; t < 2000; t += 1) {
    mod.tickIntermission(slow);
    if (slow.spState === 10 && settled < 0) { settled = t; break; }
  }
  out.ticsToSettle = settled;
  out.slowKills = slow.cntKills;
  out.slowItems = slow.cntItems;
  out.slowSecret = slow.cntSecret;
  out.slowTime = slow.cntTime;
  out.slowPar = slow.cntPar;
  /* THE PAGE WAITS. `WI_updateStats` leaves `StatCount` only on a press, so a reader who looked
   * away does not lose the figures -- a timeout here would be a screen that reports a level and
   * then throws the report away. */
  for (let t = 0; t < 600; t += 1) mod.tickIntermission(slow);
  out.doneWithoutAPress = slow.done ? 1 : 0;
  out.showNextLocWithoutAPress = slow.showNextLoc ? 1 : 0;

  /* One press finishes the count in a single tic. */
  const fast = tally(23, 11, 1, 97 * mod.TICRATE);
  mod.accelerateIntermission(fast);
  mod.tickIntermission(fast);
  out.fastKills = fast.cntKills;
  out.fastItems = fast.cntItems;
  out.fastSecret = fast.cntSecret;
  out.fastTime = fast.cntTime;
  out.fastPar = fast.cntPar;
  out.fastTics = 1;
  /* ...and the two presses after it move to the map and then end, in that order. A single press
   * doing both would skip the page that names the next level. */
  mod.accelerateIntermission(fast);
  mod.tickIntermission(fast);
  out.afterSecondPressShowsMap = fast.showNextLoc ? 1 : 0;
  out.afterSecondPressDone = fast.done ? 1 : 0;
  mod.accelerateIntermission(fast);
  mod.tickIntermission(fast);
  out.afterThirdPressDone = fast.done ? 1 : 0;

  /* ---- the percentages ---- */
  /* `tally` reads the world's `killCount` at `startIntermission` time, so the numerator has to be
   * set there and only the DENOMINATOR is overridden here. Overriding `totals` alone left `kills`
   * at whatever the world held and every percentage read 0. */
  const pct = (k, t) => {
    const w = tally(k, 0, 0, 0);
    w.kills = k;
    w.totals = { kills: t, items: 1, secrets: 1 };
    mod.accelerateIntermission(w);
    mod.tickIntermission(w);
    return w.cntKills;
  };
  out.pctHalf = pct(1, 2);
  out.pctAll = pct(2, 2);
  out.pctNone = pct(0, 2);
  out.pctFloors = pct(2, 3);
  /* A level with nothing to kill reads 100 and not a division by zero, which is `WI_drawStats`'
   * own answer and matters: E1M1 at Nightmare is not that level, but a map with no secrets is. */
  out.pctEmptyDenominator = pct(0, 0);

  /* ---- the drawing, over the shipped WAD ---- */
  const r = mod.makeRenderer(wad, level);
  const statPage = tally(23, 11, 1, 97 * mod.TICRATE);
  mod.accelerateIntermission(statPage);
  mod.tickIntermission(statPage);
  out.statPagePixels = mod.drawIntermission(r, statPage);
  mod.accelerateIntermission(statPage);
  mod.tickIntermission(statPage);
  out.nextLocPixels = mod.drawIntermission(r, statPage);
  out.nullDrawsNothing = mod.drawIntermission(r, null);
  /* THE BACKGROUND IS THE FLOOR UNDER BOTH FIGURES. `WIMAP0` is a full 320x200 patch, so a page
   * that drew nothing but the background would still report 64,000 -- which is why the clauses
   * below compare the two pages to each other and to the background, and not to a constant. */
  out.backgroundPixels = mod.blitPatch(r, mod.uiPatch(r, "WIMAP0"), 0, 0);

  /* The time field's own width, read as pixels rather than as text. 1:05 carries a colon and two
   * more digits than 0:05, so it MUST draw more; 0:05 and 0:42 carry the same digit count and the
   * same colon count, so they MUST draw within a glyph of each other. A port that dropped
   * `WI_drawNum`'s zero padding renders 1:05 as "1:5" and loses a digit. */
  const timed = (secs) => {
    const w = tally(0, 0, 0, secs * mod.TICRATE);
    w.totals = { kills: 1, items: 1, secrets: 1 };
    mod.accelerateIntermission(w);
    mod.tickIntermission(w);
    return mod.drawIntermission(r, w);
  };
  out.timePixels5 = timed(5);
  out.timePixels42 = timed(42);
  out.timePixels65 = timed(65);
  out.timePixels605 = timed(605);
  /* Over an hour is `WISUCKS` and not a number at all, which is why that lump is carried. */
  out.timePixels3599 = timed(3599);
  out.timePixels3600 = timed(3600);
  out.timePixels7000 = timed(7000);

  /* How many of the carried `WI*` lumps draw NOTHING, which for this IWAD is the splat, the two
   * pointer frames and all thirty animation frames: Freedoom's world map is one static picture.
   * Asserted so that a reader of this file is not left believing the map animates, and so that a
   * future IWAD change is visible as a moved number rather than as a silently different screen. */
  let blank = 0;
  const marks = ["WISPLAT", "WIURH0", "WIURH1"];
  for (let a = 0; a < 10; a += 1) {
    for (let f = 0; f < 3; f += 1) {
      marks.push(`WIA0${String(a).padStart(2, "0")}${String(f).padStart(2, "0")}`);
    }
  }
  for (const nm of marks) {
    const p = mod.uiPatch(r, nm);
    if (!p) continue;
    let opaque = 0;
    for (const v of p.opaque) if (v) opaque += 1;
    if (opaque === 0) blank += 1;
  }
  out.blankMarks = blank;
  out.markLumps = marks.length;

  /* ---- driven end to end ---- */
  /* The start at the exit, AND the shotgun on top of it.
   *
   * The gun is what makes the carry-over assertable through a real run: without something in hand,
   * a fresh `spawnPlayer` on the next level and a carried one are the same player, so
   * `--control the-advance-is-a-rebirth` could move nothing. `touchThings` runs every tic and
   * reaches 40 units, so it is collected on the first one -- before the exit press, which is the
   * order the clause needs. */
  const fixture = wadWithThingsAt(raw, "E1M1", [
    { type: 1, x: AT_THE_EXIT.x, y: AT_THE_EXIT.y, angle: AT_THE_EXIT.angle },
    { type: 2001, x: AT_THE_EXIT.x, y: AT_THE_EXIT.y, flags: 7 },
  ]);
  /* `e` is `use`, then its RELEASE, then three presses: one finishes the count, one moves to the
   * map, one ends it. Spread one frame apart, because `accelerate` is consumed by the tic that
   * sees it.
   *
   * THE RELEASE IS IN THE SCRIPT ON PURPOSE and the first version omitted it, which left
   * `--control a-release-accelerates` unable to move anything: a script of key DOWNS alone cannot
   * tell a port that ignores releases from one that acts on them. A real keyboard sends it, and it
   * is the release of the very key that pressed the exit switch -- the one that would otherwise
   * skip the screen it just opened. */
  const script = [
    [keyEv("e")], [keyEv("e", WMOD_RELEASE)], [], [keyEv("q")], [], [keyEv("q")], [],
    [keyEv("q")], [], [],
  ];
  const run = await driveRun(mod, script, ["-m", "E1M1", "-f", "0", "-n", "24"], fixture);
  out.runLevelsFinished = run.account.levelsFinished;
  out.runIntermissionFrames = run.account.intermissionFrames > 0 ? 1 : 0;
  /* HOW MANY FRAMES THE SCREEN WAS UP, raw and not a boolean, because it is the one reading that
   * can see a press arriving too early. `runIntermissionKeys` CANNOT: a port that accelerates on a
   * release ends the screen one press sooner, so the presses after it fall through to the game and
   * the count lands on three in both worlds -- measured, and it is why
   * `--control a-release-accelerates` moved nothing at first. */
  out.runIntermissionFrameCount = run.account.intermissionFrames;
  out.runIntermissionPixelsPositive = run.account.intermissionPixels > 0 ? 1 : 0;
  out.runIntermissionKeys = run.account.intermissionKeys;
  out.runMapAtEnd = String(run.account.map);
  out.runRestarts = run.account.restarts;
  out.runSecretExits = run.account.secretExits;
  out.runUsesFired = run.account.usesFired;
  /* The run must have gone on DRAWING through the intermission: a state that ticked and painted
   * nothing is the defect a frame count alone cannot see. */
  out.runFrames = run.account.frames;
  out.runRefusals = run.account.refusals;
  /* Frames that drew the LEVEL, which is every frame the intermission did not take. It is the
   * reading that says the pressed switch reached a frame at all: handling the exit in the same
   * iteration as the press takes one off this and adds it to the intermission's count. */
  out.runLevelFrames = run.account.frames - run.account.intermissionFrames;
  /* What the reader is HOLDING when the run ends, which is on E1M2. The shotgun was collected on
   * E1M1's first tic, so a port that reborn the player on the advance answers the pistol here. */
  out.runWeaponAtEnd = run.account.weapon;
  out.runPickups = run.account.pickups;

  /* ---- THREE LEVELS IN ONE RUN ----
   *
   * E1M1 to E1M2 to E1M3, each exit pressed for real. One hop proves the advance happens; it does
   * not prove the advance is REPEATABLE, and everything the second hop depends on is state the
   * first hop rewrote -- `mapName`, `level`, `world`, `player`, the renderer's target, and the
   * per-level tallies the intermission divides by. A port that advanced once and then read a stale
   * `mapName` would route the second exit back to E1M2 for ever, and a single-hop clause is
   * identical in that world.
   *
   * Each map's start is moved to its own exit, so the run is: press, three keys, press, three
   * keys, press. The per-level time is asserted too, because `world.tics` is the figure that says
   * each level timed ITSELF: a port carrying one clock would report the third level's time as the
   * whole run's.
   */
  {
    const three = wadWithThingsAt(
      wadWithThingsAt(
        wadWithThingsAt(raw, "E1M1", [
          { type: 1, x: EXITS.E1M1.x, y: EXITS.E1M1.y, angle: EXITS.E1M1.angle },
        ]),
        "E1M2",
        [{ type: 1, x: EXITS.E1M2.x, y: EXITS.E1M2.y, angle: EXITS.E1M2.angle }],
      ),
      "E1M3",
      [{ type: 1, x: EXITS.E1M3.x, y: EXITS.E1M3.y, angle: EXITS.E1M3.angle }],
    );
    const press = [[keyEv("e")], [keyEv("e", WMOD_RELEASE)], [],
      [keyEv("q")], [], [keyEv("q")], [], [keyEv("q")], []];
    const run3 = await driveRun(mod, [...press, ...press, ...press, [], []],
      ["-m", "E1M1", "-f", "0", "-n", "40"], three);
    out.threeMapAtEnd = String(run3.account.map);
    out.threeLevelsFinished = run3.account.levelsFinished;
    out.threeUsesFired = run3.account.usesFired;
    out.threeRestarts = run3.account.restarts;
    out.threeRefusals = run3.account.refusals;
    out.threeWhy = String(run3.account.why);
  }

  /* A run that never reaches an exit finishes no level. This is the reading that makes every
   * figure above mean something -- without it, `levelsFinished` of 1 could be a constant. */
  const quiet = await driveRun(mod, [[]], ["-m", "E1M1", "-f", "0", "-n", "6"], raw);
  out.quietLevelsFinished = quiet.account.levelsFinished;
  out.quietIntermissionFrames = quiet.account.intermissionFrames;
  out.quietIntermissionPixels = quiet.account.intermissionPixels;
  return out;
}

const BASE = await readingsOf(await import("../../src/bin/doom.mjs"));

/* ---- the clauses ----------------------------------------------------------------------------- */

ok("the episode's par times are nine designer's figures, one per map",
  BASE.parTimesLength === 9 && BASE.parE1M1 === 30 && BASE.parSum === 1095,
  { n: BASE.parTimesLength, first: BASE.parE1M1, sum: BASE.parSum });
ok("a map name and its index are declared inverses over the whole episode",
  BASE.mapRoundTrip === "0,1,2,3,4,5,6,7,8" && BASE.mapIndexOfJunk === "-1,-1,-1",
  { roundTrip: BASE.mapRoundTrip, junk: BASE.mapIndexOfJunk });
ok("...and past the last map there is no next map, which is what ends the episode",
  BASE.nameAfterTheLast === "null", { after: BASE.nameAfterTheLast });
/* THE ROUTING, and its three special cases are the clause. E1M8 ends the EPISODE -- vanilla takes
 * `case 8: gameaction = ga_victory; return;` before `wminfo.next` is assigned -- so it has no next
 * map, and E1M9 is reachable only through a secret exit. E1M9's own exit returns to E1M4. A port
 * that treated the episode as a sequence sends E1M8 to E1M9, which is plausible, wrong, and
 * reachable: E1M8 is the one map with no exit LINE, its exit being the finale floor. */
ok("every exit goes where G_DoCompleted sends it, the three special cases included",
  BASE.normalRoutes === "E1M2 E1M3 E1M4 E1M5 E1M6 E1M7 E1M8 null E1M4"
  && BASE.secretRoutes === "E1M9 E1M9 E1M9 E1M9 E1M9 E1M9 E1M9 E1M9 E1M9",
  { normal: BASE.normalRoutes, secret: BASE.secretRoutes });
/* A MAP OFF EPISODE ONE HAS NO NEXT MAP, and `null` here is the whole clause. `mapIndexOf` answers
 * -1 for E2M1 and `last + 1` is 0, so the fall-through routed episode two's first map into episode
 * ONE's first map -- a different episode, reached through a screen that looked correct. It is
 * reachable: `-w` is documented and `src/share/freedoom/freedoom1.wad` carries all four episodes.
 * The secret exit is asserted too, because `secret ? 8` sits before the normal routing and would
 * send E2M1 to E1M9 on its own. */
ok("a map this port cannot place routes nowhere, rather than into episode one",
  BASE.offEpisodeRoutes === "E2M1->null E2M8->null E3M4->null E4M1->null"
  && BASE.offEpisodeSecretRoute === "E2M1->null",
  { normal: BASE.offEpisodeRoutes, secret: BASE.offEpisodeSecretRoute });
ok("the world map carries a node and an animation row for every level",
  BASE.levelNodes === 9 && BASE.animRows === 10,
  { nodes: BASE.levelNodes, anims: BASE.animRows });

/* The denominators. E1M1 at the default skill spawns 29 things carrying `MF_COUNTKILL` and carries
 * 49 count-items and 4 secret sectors.
 *
 * 29 AND NOT 51, which is what `world.mobjs.length` answers: `spawnMobjs` spawns everything with a
 * `MONSTERS` row and the exploding barrel has one, so E1M1's list is 29 monsters and 22 barrels.
 * A reader who killed all 29 and left the barrels standing was told 56%. It is the same defect the
 * `countItem` rows exist to prevent, on the kills half, and `--control barrels-count-as-kills` is
 * the world that shipped for an hour. */
ok("the kill and item denominators count what carries the flag, not what the list holds",
  BASE.totalKills === 29 && BASE.totalItems === 49 && BASE.totalSecrets === 4
  && BASE.mobjsIncludingBarrels === 51 && BASE.barrelsOnE1M1 === 22,
  { kills: BASE.totalKills, items: BASE.totalItems, secrets: BASE.totalSecrets,
    mobjs: BASE.mobjsIncludingBarrels, barrels: BASE.barrelsOnE1M1 });
/* A BARREL'S DEATH IS NOT A KILL, which is the numerator's half of the same question: `P_KillMobj`
 * guards `killcount` with `MF_COUNTKILL` and `stats.killed` counts every mobj that dies. Both ends
 * have to agree about what they are counting or the percentage is wrong twice. */
ok("...and a barrel's death counts as a death and not as a kill",
  BASE.killedAfterBarrel === 1 && BASE.killCountAfterBarrel === 0,
  { statsKilled: BASE.killedAfterBarrel, killCount: BASE.killCountAfterBarrel });
ok("...and MF_COUNTITEM is on nine rows of PICKUPS and no others, by name",
  BASE.countItemRows === "2013,2014,2015,2022,2023,2024,2025,2026,2045"
  && BASE.pickupRows > BASE.countItemRows.split(",").length,
  { rows: BASE.countItemRows, ofPickups: BASE.pickupRows });

/* The counting. `startCnt*` below zero is `WI_updateStats`' own "has not begun" and is why a level
 * with nothing killed is distinguishable from one that has not started counting. */
ok("every figure starts below zero, which is not the same as starting at nought",
  BASE.startCntKills === -1 && BASE.startCntTime === -1 && BASE.startSpState === 1,
  { kills: BASE.startCntKills, time: BASE.startCntTime, state: BASE.startSpState });
ok("the figures tick up over time and arrive at the level's own tally",
  BASE.ticsToSettle > 100 && BASE.slowKills === 79 && BASE.slowItems === 22
  && BASE.slowSecret === 25 && BASE.slowTime === 97 && BASE.slowPar === 30,
  { tics: BASE.ticsToSettle, kills: BASE.slowKills, items: BASE.slowItems,
    secret: BASE.slowSecret, time: BASE.slowTime, par: BASE.slowPar });
ok("...and the finished page waits for a reader rather than timing out",
  BASE.doneWithoutAPress === 0 && BASE.showNextLocWithoutAPress === 0,
  { done: BASE.doneWithoutAPress, map: BASE.showNextLocWithoutAPress });
ok("one press fills every figure in a single tic, to the same values counting reaches",
  BASE.fastKills === BASE.slowKills && BASE.fastItems === BASE.slowItems
  && BASE.fastSecret === BASE.slowSecret && BASE.fastTime === BASE.slowTime
  && BASE.fastPar === BASE.slowPar,
  { kills: BASE.fastKills, items: BASE.fastItems, secret: BASE.fastSecret,
    time: BASE.fastTime, par: BASE.fastPar });
/* THREE PRESSES AND NOT ONE, and the order is the clause: a press that both finished the count and
 * ended the screen would skip the page that names the next level entirely. */
ok("...the press after it shows the map, and only the third ends the screen",
  BASE.afterSecondPressShowsMap === 1 && BASE.afterSecondPressDone === 0
  && BASE.afterThirdPressDone === 1,
  { showsMap: BASE.afterSecondPressShowsMap, doneAt2: BASE.afterSecondPressDone,
    doneAt3: BASE.afterThirdPressDone });

/* The percentages, including both ends and the floor. A denominator of zero answers 100, which is
 * `WI_drawStats`' own answer for a level with nothing of that kind in it. */
ok("a percentage is floored, and both ends of the range are their own answers",
  BASE.pctNone === 0 && BASE.pctHalf === 50 && BASE.pctAll === 100 && BASE.pctFloors === 66,
  { none: BASE.pctNone, half: BASE.pctHalf, all: BASE.pctAll, floored: BASE.pctFloors });
ok("...and a level with none of a thing reads 100 rather than dividing by zero",
  BASE.pctEmptyDenominator === 100, { pct: BASE.pctEmptyDenominator });

/* The drawing. Both pages must draw MORE than the background alone, which is the reading that
 * separates a drawn screen from a blitted picture with nothing on it -- `WIMAP0` is a full-frame
 * patch, so 64,000 pixels is the floor and not the achievement. */
ok("both pages draw their own content over the background, not merely the background",
  BASE.backgroundPixels === 64000 && BASE.statPagePixels > BASE.backgroundPixels
  && BASE.nextLocPixels > BASE.backgroundPixels
  && BASE.statPagePixels !== BASE.nextLocPixels,
  { background: BASE.backgroundPixels, stats: BASE.statPagePixels, map: BASE.nextLocPixels });
ok("...and no intermission draws nothing at all",
  BASE.nullDrawsNothing === 0, { drew: BASE.nullDrawsNothing });
/* A minutes field costs a colon and two digits over a seconds-only one, and two times with the same
 * digit count cost the same.
 *
 * `timePixels605` IS EQUAL TO `timePixels65` AND THAT IS THE PADDING WORKING, not a defect to fix:
 * 1:05 is drawn "01:05" and 10:05 is drawn "10:05", which are the same five glyphs in the same
 * widths -- the same digit multiset, so the same ink. An UNPADDED port draws "1:5" and "10:5",
 * which differ. A clause asserting `605 > 65` is therefore asserting the bug, and it was written
 * that way first. What proves the padding is `--control time-not-padded`, because the difference
 * is a glyph COUNT and no arrangement of correct times reveals it. */
ok("a minutes field costs a colon and two digits, and equal digit counts cost the same",
  BASE.timePixels65 > BASE.timePixels5
  && Math.abs(BASE.timePixels42 - BASE.timePixels5) < 40
  && BASE.timePixels605 === BASE.timePixels65,
  { s5: BASE.timePixels5, s42: BASE.timePixels42, s65: BASE.timePixels65,
    s605: BASE.timePixels605 });
ok("...and a time over an hour is WISUCKS and not a number",
  BASE.timePixels3600 === BASE.timePixels7000 && BASE.timePixels3599 !== BASE.timePixels3600,
  { at3599: BASE.timePixels3599, at3600: BASE.timePixels3600, at7000: BASE.timePixels7000 });
/* STATED, NOT HIDDEN: 33 of the carried lumps draw nothing on this IWAD. A clause asserting the
 * pointer marks the next level would be asserting zero and would pass over a deleted function. */
ok("the splat, the pointer and every animation frame are blank in this IWAD, all 33 of them",
  BASE.markLumps === 33 && BASE.blankMarks === 33,
  { lumps: BASE.markLumps, blank: BASE.blankMarks });

/* ---- driven end to end ----------------------------------------------------------------------- */

ok("pressing the exit switch in a real run finishes the level",
  BASE.runLevelsFinished === 1 && BASE.runUsesFired >= 1 && BASE.runSecretExits === 0,
  { finished: BASE.runLevelsFinished, usesFired: BASE.runUsesFired,
    secret: BASE.runSecretExits });
/* The release of the key that pressed the exit switch is in this script, and the screen survives
 * it: eight frames up, not six. `runIntermissionKeys` is three -- the three `q` presses -- and the
 * release is NOT among them. */
ok("...and the intermission is ticked, drawn, and reachable by a key but not by a release",
  BASE.runIntermissionFrames === 1 && BASE.runIntermissionPixelsPositive === 1
  && BASE.runIntermissionFrameCount === 7 && BASE.runIntermissionKeys === 3
  && BASE.runRefusals === 0,
  { ticked: BASE.runIntermissionFrames, drew: BASE.runIntermissionPixelsPositive,
    frames: BASE.runIntermissionFrameCount, keys: BASE.runIntermissionKeys,
    refusals: BASE.runRefusals });
/* A LEVEL ADVANCE IS NOT A RESTART, and `restarts` is printed to the reader by name: counting the
 * advance there told someone who finished E1M1 and played on that they had performed one. */
ok("...and the run goes on to the next map, which is not reported as a restart",
  BASE.runMapAtEnd === "E1M2" && BASE.runRestarts === 0,
  { map: BASE.runMapAtEnd, restarts: BASE.runRestarts });
/* THE PRESSED SWITCH IS DRAWN, which is the half the texture census cannot see.
 * `specials.mjs` asserts the sidedef's field changed; this asserts a FRAME carried it. The exit
 * press lands on batch 0 and `G_Ticker` handles `gameaction` at the top of the NEXT iteration, so
 * the level gets one more frame with the switch already flipped. Handle it in the same iteration
 * and `const st = wi ? null : renderFrame(...)` skips the view -- the flip is drawn zero times and
 * the reader still meets a wall that did nothing. 17 level frames of 24, not 16. */
ok("...and the level is drawn once more after the exit fires, so the flip is seen",
  BASE.runLevelFrames === 17 && BASE.runFrames === 24,
  { levelFrames: BASE.runLevelFrames, total: BASE.runFrames,
    intermission: BASE.runIntermissionFrameCount });
/* `G_PlayerFinishLevel`: the arsenal carries and the cards and powers do not. Without it the
 * advance installed a literal `spawnPlayer` and a reader who finished E1M1 holding the shotgun with
 * 180 armour started E1M2 with the pistol, 50 bullets and nothing else. */
ok("a level advance keeps the arsenal and clears the keys and the powers",
  BASE.kitFresh === "h100 a0/0 w2 [01100000] b50,s0,r0,c0 pack0 keys000 powers0"
  && BASE.kitCarried === "h37 a180/2 w3 [01110000] b12,s41,r3,c7 pack1 keys000 powers0",
  { fresh: BASE.kitFresh, carried: BASE.kitCarried });
/* ...and it is WIRED, which the reading above cannot say: it scores `carryPlayerInto` directly and
 * would hold over a `restartAt` that never called it. The shotgun is collected on E1M1's first tic
 * and the run ends on E1M2 still holding it. */
ok("...and the gun picked up on one level is still in hand on the next",
  BASE.runPickups === 1 && BASE.runWeaponAtEnd === 3,
  { pickups: BASE.runPickups, weapon: BASE.runWeaponAtEnd });
/* THE ADVANCE IS REPEATABLE, which one hop cannot say. Everything the second exit depends on is
 * state the first advance rewrote -- `mapName`, `level`, `world`, `player`, the renderer's target --
 * so a port that advanced once and then read a stale `mapName` would route every later exit back to
 * E1M2, and every single-hop clause above holds in that world. Three presses, three levels
 * finished, E1M1 to E1M2 to E1M3 to E1M4, and none of them a restart. */
ok("pressing the exit on each of three levels in one run advances through all of them",
  BASE.threeLevelsFinished === 3 && BASE.threeUsesFired === 3
  && BASE.threeMapAtEnd === "E1M4" && BASE.threeRestarts === 0
  && BASE.threeRefusals === 0,
  { finished: BASE.threeLevelsFinished, uses: BASE.threeUsesFired, map: BASE.threeMapAtEnd,
    restarts: BASE.threeRestarts, refusals: BASE.threeRefusals, why: BASE.threeWhy });

/* The control arm of the driven run, and the clause that makes the three above mean anything: a run
 * that never touches an exit must finish no level and draw no intermission pixel. */
ok("a run that never reaches an exit finishes nothing and draws no intermission",
  BASE.quietLevelsFinished === 0 && BASE.quietIntermissionFrames === 0
  && BASE.quietIntermissionPixels === 0,
  { finished: BASE.quietLevelsFinished, frames: BASE.quietIntermissionFrames,
    pixels: BASE.quietIntermissionPixels });

/* ---- the controls ------------------------------------------------------------------------------
 *
 * Each declares what it must move AND what it must not. A control satisfied by any failure
 * verifies nothing, and one that moves a reading it did not name is a control nobody can price.
 */
const BREAKS = {
  /* THE WORLD THAT SHIPPED. The flag is written and nothing reads it, which is 473 itself.
   *
   * It must move the DRIVEN readings and leave every unit reading alone: `startIntermission` and
   * the counting still work perfectly in that world, which is exactly why the defect survived --
   * every piece was correct and nothing called them. A control that also moved `slowKills` would be
   * breaking the arithmetic instead of the wiring. */
  "flag-has-no-reader": {
    why: "the loop's gate on `world.exitRequested` removed, which is the world that shipped: the "
      + "exit switch sets a string into a field no code consults, so the level never ends, at any "
      + "skill, on any map, with nothing raised anywhere (473)",
    find: "    if (wi === null && world.exitRequested) {",
    with: "    if (false) {",
    /* `runRestarts` HOLDS at zero, and declaring it as moving was this control's first error -- it
     * was written when the advance still incremented `restarts`, which was itself the defect the
     * critic named. A reading that stops moving because a DIFFERENT fix landed is the kind a
     * control has to be re-run to notice. */
    mustMove: ["runLevelsFinished", "runIntermissionFrames", "runIntermissionFrameCount",
      "runIntermissionPixelsPositive", "runIntermissionKeys", "runMapAtEnd", "runLevelFrames",
      /* The three-level run is the strongest arm: with no reader the run stays on E1M1 for all
       * forty frames and `threeUsesFired` falls to 1, the one-shot line having been spent by the
       * first press and every later press answering `spent`. */
      "threeMapAtEnd", "threeLevelsFinished", "threeUsesFired"],
    mustHold: ["runRestarts", "slowKills", "slowItems", "slowTime", "ticsToSettle",
      "statPagePixels", "nextLocPixels", "totalKills", "totalItems", "countItemRows",
      "quietLevelsFinished", "kitCarried"],
  },

  /* The counters already final at their start. The page still works, still accelerates and still
   * advances -- it just never counts, which is the one thing it exists to do. `ticsToSettle` is the
   * reading that can see it and the only one; every final value is identical in both worlds. */
  "counters-start-final": {
    why: "every figure starts at its end value instead of below zero, so the tally is filled in "
      + "before the first frame and the counting the screen exists to show never happens",
    find: "    cntKills: -1, cntItems: -1, cntSecret: -1, cntTime: -1, cntPar: -1,",
    with: "    cntKills: 100, cntItems: 100, cntSecret: 100, cntTime: 0, cntPar: 0,",
    mustMove: ["startCntKills", "startCntTime", "ticsToSettle"],
    mustHold: ["slowKills", "slowItems", "slowSecret", "slowPar", "fastKills", "fastTime",
      "runLevelsFinished", "runMapAtEnd", "totalItems"],
  },

  /* The item denominator counting everything collectable. This is the most plausible wrong answer
   * in the file, because it is a number and it is in range: a reader sees 14% on a level they have
   * emptied and has no way to know the figure is about ammunition. */
  "every-pickup-is-an-item": {
    why: "`levelTotals` counting every collectable thing as an item instead of the nine rows "
      + "carrying MF_COUNTITEM, so a map's ITEMS denominator includes every clip, shell, medikit, "
      + "weapon and key and the percentage is plausible and wrong",
    find: "    if (row && row.countItem) items += 1;",
    with: "    if (row) items += 1;",
    mustMove: ["totalItems", "slowItems", "statPagePixels"],
    mustHold: ["totalKills", "totalSecrets", "slowKills", "slowTime", "countItemRows",
      "runLevelsFinished", "runMapAtEnd", "nextLocPixels"],
  },

  /* A release taken as a press. The release of the very key that pressed the exit switch arrives
   * one frame into the intermission, so the screen is skipped before a reader sees a frame of it.
   * It moves the KEY count and the frame count and nothing about the arithmetic. */
  "a-release-accelerates": {
    why: "the release test removed, so the release of the key that pressed the exit switch "
      + "accelerates the screen it just opened and the reader never sees the figures count",
    find: "              if ((ev.mods >>> 0 & WMOD_RELEASE) === 0) {",
    with: "              if (true) {",
    /* `runIntermissionKeys` HOLDS at three in both worlds and declaring it was the first version's
     * error: accepting the release ends the screen one press sooner, so the presses after it fall
     * through to the game and the two effects cancel in that count exactly. The frame COUNT is what
     * separates them -- the screen is up for fewer frames when a release ends it. */
    mustMove: ["runIntermissionFrameCount"],
    mustHold: ["runIntermissionKeys", "runLevelsFinished", "runMapAtEnd", "slowKills",
      "statPagePixels", "ticsToSettle", "totalItems"],
  },

  /* Barrels counted as monsters, which is the world that shipped for an hour. A critic found it.
   *
   * `world.mobjs.length` is the plausible denominator and it is wrong by 22 on E1M1: `spawnMobjs`
   * spawns everything with a `MONSTERS` row and a barrel has one. The percentage stays in range and
   * stays plausible, which is why it needs a control rather than a reader's eye. */
  "barrels-count-as-kills": {
    why: "the KILLS denominator taken as `world.mobjs.length`, so E1M1's 22 exploding barrels count "
      + "as monsters: a reader who kills all 29 monsters and leaves the barrels standing is told "
      + "56% and has no way to learn the figure is about scenery",
    find: "  for (const mo of world.mobjs) if (countsAsKill(mo)) kills += 1;",
    with: "  kills = world.mobjs.length;",
    /* `slowKills` MOVES, 79 to 45, and declaring it as holding was this control's first error: the
     * percentage is the numerator over this denominator, so breaking the denominator breaks the
     * percentage by construction. `mobjsIncludingBarrels` is the one that must hold -- it reads
     * the list's length directly and the patch is what makes the denominator equal to it. */
    mustMove: ["totalKills", "slowKills"],
    mustHold: ["totalItems", "totalSecrets", "mobjsIncludingBarrels", "barrelsOnE1M1",
      "killedAfterBarrel", "killCountAfterBarrel", "runLevelsFinished",
      "runMapAtEnd", "kitCarried", "runWeaponAtEnd"],
  },

  /* A barrel's death counted as a kill, the numerator's half of the same question. Separate from the
   * control above because the two are wrong in opposite directions and `totalKills` cannot see
   * this one at all. */
  "a-barrel-death-is-a-kill": {
    why: "`killcount` incremented for every mobj death instead of the MF_COUNTKILL ones, so blowing "
      + "up E1M1's 22 barrels and killing nothing reports 75% of the level cleared",
    find: "    if (countsAsKill(mo)) world.killCount += 1;",
    with: "    world.killCount += 1;",
    mustMove: ["killCountAfterBarrel"],
    mustHold: ["killedAfterBarrel", "totalKills", "totalItems", "slowKills", "runMapAtEnd",
      "kitCarried"],
  },

  /* `PST_REBORN` on a level advance, which is what sharing one setup path did. */
  "the-advance-is-a-rebirth": {
    why: "the next level installing a fresh `spawnPlayer`, which is `G_PlayerFinishLevel` not run: "
      + "a reader who finishes E1M1 holding the shotgun with 180 armour starts E1M2 with the "
      + "pistol, 50 bullets, 100 health and no armour",
    find: "      const who = carryPlayerInto(spawnPlayer(lvl), carry);",
    with: "      const who = spawnPlayer(lvl);",
    /* `runWeaponAtEnd` and NOT `kitCarried`, which was this control's first error: `kitCarried`
     * scores `carryPlayerInto` directly and this patch removes the CALL, so the function goes on
     * answering correctly and the reading never moves. Only the driven run can see a call site, and
     * only because the fixture puts a shotgun where the player spawns -- with nothing in hand, a
     * reborn player and a carried one are the same player. */
    mustMove: ["runWeaponAtEnd"],
    mustHold: ["kitFresh", "kitCarried", "totalKills", "runLevelsFinished", "runMapAtEnd",
      "slowKills", "runPickups"],
  },

  /* The exit handled in the same iteration as the press, which is where this was written first. */
  "exit-handled-before-the-draw": {
    why: "the gameaction pass moved back below the event poll, so the press and the state change "
      + "land in one iteration and the frame showing the flipped switch is never drawn -- the "
      + "texture fix is then real only one layer below the reader",
    find: "    if (wi === null && world.exitRequested) {\n      wi = startIntermission(",
    with: "    if (false) {\n      wi = startIntermission(",
    mustMove: ["runLevelFrames", "runIntermissionFrameCount", "runLevelsFinished",
      "runIntermissionFrames", "runIntermissionPixelsPositive", "runIntermissionKeys",
      "runMapAtEnd"],
    mustHold: ["slowKills", "totalKills", "kitCarried", "statPagePixels"],
  },

  /* An unplaceable map falling through to `last + 1`, which is the world that shipped in the commit
   * before this one: `mapIndexOf` answers -1, so E2M1 routed to index 0 and the reader finished
   * episode two's first map into episode ONE's. It must leave episode one's own routing alone --
   * a control that moved `normalRoutes` too would be consistent with the whole table being gone. */
  "off-episode-falls-through": {
    why: "a map outside episode one routed as `last + 1` on an index of -1, so finishing E2M1 with "
      + "`-w` pointed at the full Freedoom IWAD drops the reader into E1M1 -- the wrong episode, "
      + "behind an intermission that looks correct",
    find: "  const next = last < 0 ? PAR_TIMES.length\n    : secret ? 8",
    with: "  const next = secret ? 8",
    mustMove: ["offEpisodeRoutes", "offEpisodeSecretRoute"],
    mustHold: ["normalRoutes", "secretRoutes", "nameAfterTheLast", "runLevelsFinished",
      "runMapAtEnd", "totalKills", "kitCarried"],
  },

  /* The episode treated as a plain sequence, which is what this was written as first.
   *
   * E1M8 then goes to E1M9 -- plausible, wrong, and REACHABLE, E1M8 being the one map whose exit is
   * the finale floor rather than a line. It must leave the secret routing and E1M9's return alone:
   * a control that flattened all three cases would be consistent with the whole table having been
   * deleted, where this one changes exactly the case a sequence gets wrong. */
  "episode-is-a-sequence": {
    why: "the next map taken as `last + 1` for every exit, so finishing E1M8 hands the reader the "
      + "secret level as if it were next instead of ending the episode -- `G_DoCompleted` takes "
      + "`case 8: gameaction = ga_victory; return;` before `wminfo.next` is ever assigned",
    find: "        : last === 7 ? PAR_TIMES.length\n          : last + 1;",
    with: "        : last + 1;",
    mustMove: ["normalRoutes"],
    mustHold: ["secretRoutes", "nameAfterTheLast", "mapRoundTrip", "runLevelsFinished",
      "runMapAtEnd", "slowKills", "totalItems"],
  },

  /* `WI_drawNum`'s zero padding dropped, which renders 1:05 as "1:5".
   *
   * THE ONLY INSTRUMENT FOR IT. Every correct time draws the same glyph count as every other
   * correct time of the same magnitude, so no comparison between two correct times can see the
   * padding -- which is why the clause above compares 605 to 65 for EQUALITY and this control
   * carries the proof. It must leave the seconds-only times alone: 5 is "05" padded and "5"
   * unpadded, so `timePixels5` moves too... which is declared, because a control that claimed
   * otherwise would be wrong about its own patch. */
  "time-not-padded": {
    why: "the time field's zero padding dropped, so 1:05 draws as \"1:5\" and 0:05 as \"5\" -- a "
      + "digit short, which no comparison between two correct times can detect",
    find: "  const text = String(Math.max(0, value | 0)).padStart(digits, \"0\");",
    with: "  const text = String(Math.max(0, value | 0));",
    /* `timePixels42` HOLDS and the first draft of this declaration had it moving, which the rig
     * refused. 42 is two digits already, so padding it to two changes nothing -- only a field whose
     * value is under ten can move, which is 0:05 and the 05 of 1:05 and 10:05. Declaring it as
     * moving was reading the control off its own prose rather than off its patch. */
    mustMove: ["timePixels5", "timePixels65", "timePixels605"],
    mustHold: ["timePixels42", "slowKills", "slowItems", "slowTime", "ticsToSettle", "totalItems",
      "runLevelsFinished", "runMapAtEnd", "nextLocPixels", "timePixels3600"],
  },

  /* The kills denominator off the map file rather than the spawn. At the default skill the two
   * differ, and a port reading `level.things` reports a level emptied of every monster present as
   * less than 100%. */
  "kills-from-the-map-file": {
    why: "the KILLS denominator counted off `level.things` instead of the monsters the skill "
      + "actually spawned, so a reader who killed everything present is told they did not",
    find: "  return { kills, items, secrets: world.totalSecrets };",
    with: "  return { kills: level.things.length, items, secrets: world.totalSecrets };",
    mustMove: ["totalKills", "slowKills"],
    mustHold: ["totalItems", "totalSecrets", "slowItems", "slowTime", "runLevelsFinished",
      "runMapAtEnd", "countItemRows", "mobjsIncludingBarrels", "runWeaponAtEnd"],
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
  /* The needle must appear EXACTLY once, or the control patched something other than its subject
   * and the reading it took is about a tree nobody described. The rig refuses rather than
   * reporting: a half-matched needle scores a half-fixed tree as the broken one. */
  const hits = text.split(b.find).length - 1;
  if (hits !== 1) {
    console.log(`FAIL  ${tag}'s needle matched ${hits} times in src/bin/doom.mjs, not once`);
    console.log(`       ${JSON.stringify(b.find)}`);
    process.exit(4);
  }
  const at = path.join(path.dirname(new URL(import.meta.url).pathname), `patched-wi-${tag}.mjs`);
  fs.writeFileSync(at, text.replace(b.find, b.with));
  let got;
  try { got = await readingsOf(await import(`${at}?${Date.now()}`)); } finally { fs.unlinkSync(at); }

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
  : `PASS  ${results.length} clauses: E1M1's ${BASE.totalKills} kills, ${BASE.totalItems} items `
    + `and ${BASE.totalSecrets} secrets count up over ${BASE.ticsToSettle} tics to `
    + `${BASE.slowKills}%/${BASE.slowItems}%/${BASE.slowSecret}% against a par of ${BASE.slowPar}, `
    + `and a real run that presses the exit switch finishes the level and arrives at `
    + `${BASE.runMapAtEnd}`);
process.exit(failed.length ? 1 : 0);
