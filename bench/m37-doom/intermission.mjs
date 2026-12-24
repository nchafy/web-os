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
 * A copy of the WAD with one map's player-1 start moved.
 *
 * The THINGS lump is the one immediately after the map marker, which is `MAP_LUMPS`' own order, and
 * a thing is ten bytes: x, y, angle, type, flags. Only the first type-1 thing is touched.
 */
function wadWithStartAt(bytes, mapName, x, y, angle) {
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
  for (let t = 0; t < tSize / 10; t += 1) {
    const at = tPos + t * 10;
    if (dv.getUint16(at + 6, true) !== 1) continue;
    dv.setInt16(at, x, true);
    dv.setInt16(at + 2, y, true);
    dv.setInt16(at + 4, angle, true);
    return out;
  }
  throw new Error(`no player-1 start in ${mapName}`);
}

/** 20 units west of E1M1's exit switch, facing it. `useLines` reaches 64. */
const AT_THE_EXIT = Object.freeze({ x: -380, y: 1296, angle: 180 });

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
  out.secretRoutes = mod.PAR_TIMES
    .map((_, i) => routeOf(mod.mapNameOf(i), true))
    .join(" ");

  /* ---- the counting ---- */
  const tally = (kills, items, secrets, tics) => {
    const w = mod.makeWorld(level);
    w.player = mod.spawnPlayer(level);
    w.stats.killed = kills;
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
  const pct = (k, t) => {
    const w = tally(k, 0, 0, 0);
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
  const fixture = wadWithStartAt(raw, "E1M1", AT_THE_EXIT.x, AT_THE_EXIT.y, AT_THE_EXIT.angle);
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
ok("the world map carries a node and an animation row for every level",
  BASE.levelNodes === 9 && BASE.animRows === 10,
  { nodes: BASE.levelNodes, anims: BASE.animRows });

/* The denominators. E1M1 at the default skill spawns 51 things that count towards KILLS and
 * carries 49 count-items and 4 secret sectors. The figures are the MAP's and are asserted as such:
 * a port that counted every collectable thing as an item reports a different number here and a
 * plausible percentage on screen. */
ok("the kill and item denominators come from the spawn, not from the map file",
  BASE.totalKills === 51 && BASE.totalItems === 49 && BASE.totalSecrets === 4,
  { kills: BASE.totalKills, items: BASE.totalItems, secrets: BASE.totalSecrets });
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
  BASE.ticsToSettle > 100 && BASE.slowKills === 45 && BASE.slowItems === 22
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
  && BASE.runIntermissionFrameCount === 8 && BASE.runIntermissionKeys === 3
  && BASE.runRefusals === 0,
  { ticked: BASE.runIntermissionFrames, drew: BASE.runIntermissionPixelsPositive,
    frames: BASE.runIntermissionFrameCount, keys: BASE.runIntermissionKeys,
    refusals: BASE.runRefusals });
ok("...and the run goes on to the next map, through one P_SetupLevel",
  BASE.runMapAtEnd === "E1M2" && BASE.runRestarts === 1,
  { map: BASE.runMapAtEnd, restarts: BASE.runRestarts });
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
    mustMove: ["runLevelsFinished", "runIntermissionFrames", "runIntermissionPixelsPositive",
      "runIntermissionKeys", "runMapAtEnd", "runRestarts"],
    mustHold: ["slowKills", "slowItems", "slowTime", "ticsToSettle", "statPagePixels",
      "nextLocPixels", "totalKills", "totalItems", "countItemRows", "quietLevelsFinished"],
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
    find: "      : last === 7 ? PAR_TIMES.length\n        : last + 1;",
    with: "      : last + 1;",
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
    find: "  return { kills: world.mobjs.length, items, secrets: world.totalSecrets };",
    with: "  return { kills: level.things.length, items, secrets: world.totalSecrets };",
    mustMove: ["totalKills", "slowKills"],
    mustHold: ["totalItems", "totalSecrets", "slowItems", "slowTime", "runLevelsFinished",
      "runMapAtEnd", "countItemRows"],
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
