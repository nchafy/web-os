// M38's timings, measured by DRIVING THE REAL `run()`: when does a desktop fall asleep, and what
// wakes it back up?
//
// `bench/m38-screensaver/probe.mjs` scores the kernel's half — what the idle counter believes, what
// `/proc/idle` publishes, where the role puts the window — and the emitter's. Neither reaches the
// program's LOOP, which is where the two timings live: the blank timeout, and the grace during which
// a blanked screen ignores a reader. Those are the owner's two asks and they were unmeasured by
// anything until this file, because every other m38 rig stops at the program's exported functions.
//
// THE CLOCK IS INJECTED AND THAT IS WHAT MAKES THIS MEASURABLE AT ALL. The program reads
// `performance.now()`, so a real run spends twenty real seconds reaching its own default timeout and
// a real second inside its grace — which is not a test that can be run per edit, and the grace's two
// edges are the whole subject. `globalThis.performance` is replaced with a settable counter before
// the program is imported; the program is unmodified and does not know. This is the same trade
// `probe.mjs` makes one layer down, where `installWindowKernel` takes `now` as a parameter and the
// kernel is driven at microsecond cost over a ten-minute timeout.
//
// WHY A SECOND FILE RATHER THAN MORE CLAUSES IN `probe.mjs`: that probe installs a real window
// kernel and asserts against it, and this one hands the program a DOUBLE and asserts against what
// the program did with it. Merging them would make one rig that is two rigs with a flag telling its
// halves apart, and the clock override here would be installed over clauses that do not want it.
//
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m38-screensaver/timings.mjs
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m38-screensaver/timings.mjs --controls
//
// The loader is load-bearing: `src/bin/screensaver.mjs` imports `/src/abi.mjs` by a server-absolute
// path, so a plain `node` run fails to RESOLVE rather than reporting a smaller number.

import * as fs from "node:fs";
import * as os from "node:os";
import * as nodePath from "node:path";

const argv = process.argv.slice(2);

/* ---- the injected clock ------------------------------------------------------------------------
 *
 * INSTALLED BEFORE THE PROGRAM IS IMPORTED, because a module that captured `performance` at load
 * would hold the real one. `src/bin/screensaver.mjs` calls `performance.now()` per use, so the
 * override reaches it — but the ordering is not a detail to leave to chance.
 */
let clock = 0;
const realPerformance = globalThis.performance;
globalThis.performance = { now: () => clock };

const abi = await import("/src/abi.mjs");
const saver = await import("/src/bin/screensaver.mjs");
const std = await import("/src/libos/std.mjs");

const {
  POLLIN, WROLE_SCREENSAVER, WEV_CLIENT,
  SAVER_BLANK_AFTER_S, SAVER_WAKE_AFTER_S,
  formatIdleText, SAVER_LEAF,
} = abi;

/** WHERE A PROGRAM OPENS, READ OUT OF `std` RATHER THAN SPELLED. The double's `stat` must answer
 *  "directory" for exactly this path or `sessionDir` takes its read-only fallback — and a run in the
 *  fallback still blanks, still draws and reads the DEFAULT timings, which is every file-backed
 *  clause below passing over a saver that never opened a file. The first draft spelled
 *  `/Users/Default`, a path from this project's own history, and four clauses failed that way. */
const HOME = std.HOME_DIR;

/** The clock override must be SEEN to be in force, or every duration clause below is a reading of
 *  the real wall clock wearing this file's numbers. A probe that cannot show its own instrument
 *  working is `CLAUDE.md`'s "over a world the rig never built". */
{
  clock = 12345;
  if (performance.now() !== 12345) {
    console.error("gate: the injected clock is not in force, so every duration below is wall time");
    process.exit(2);
  }
  clock = 0;
}

/* ---- the controls -------------------------------------------------------------------------- */

/**
 * What each control breaks in the real source, and the clauses it declares it must move.
 *
 * The patch is to the shipped file, in a copy that is then imported, which is `probe.mjs`' rule and
 * for its reason: a control that re-implemented the broken rule locally would assert against its own
 * copy and pass over a tree in which the rule had been DELETED.
 */
const CONTROLS = {
  "wake-on-any-input": {
    why: "the saver's dismissal is keyed on `inputs` rather than `keys`, which is the tree before "
       + "the press count existed. Every reading is plausible and nothing throws — the saver still "
       + "blanks, still draws, still comes down when a key is pressed — and a mouse nudged on a "
       + "desk now takes it down too, which is the owner's stated requirement inverted",
    patch: {
      at: "src/bin/screensaver.mjs",
      find: "        } else if (idle.keys !== keysAtBlank) {\n"
          + "          unblank(\"a reader pressed something\");",
      with: "        } else if (idle.inputs !== keysAtBlank) {\n"
          + "          unblank(\"a reader pressed something\");",
    },
    moves: [
      "a mouse moved across a blanked screen does not wake it",
      "...and the saver is still up at the end of it",
    ],
  },
  "no-wake-grace": {
    why: "the grace is dropped, so the first press after blanking wakes the screen whatever the "
       + "stored `wake-after` says. This is the hazard the grace is for, arriving the way it "
       + "actually arrives: the blank is itself an event, and a reader whose hand was on the "
       + "keyboard when the screen went dark has their own trailing keystroke dismiss it",
    patch: {
      at: "src/bin/screensaver.mjs",
      find: "        const graceLeft = wakeAfter - (performance.now() - blankedAt);\n"
          + "        if (graceLeft > 0) {",
      with: "        const graceLeft = wakeAfter - (performance.now() - blankedAt);\n"
          + "        if (false) {",
    },
    moves: [
      "a press inside the grace does not wake the screen",
      "...and the grace counts the press it declined",
      "a press inside the grace is forgotten rather than queued",
      "the grace's near edge holds and its far edge wakes",
      "a stored grace is the grace the saver keeps",
    ],
  },
  "grace-queues-the-press": {
    why: "a press inside the grace is REMEMBERED instead of forgotten, so the screen comes back the "
       + "instant the grace expires rather than on the next press. The owner asked for a wake on a "
       + "press AFTER one second; this is a wake one second after a press, which is a different "
       + "feature and reads on screen as a saver that is slow rather than one that is patient. No "
       + "count moves and no error is raised — only WHICH press takes it down",
    patch: {
      at: "src/bin/screensaver.mjs",
      find: "            keysAtBlank = idle.keys;\n          }",
      with: "          }",
    },
    /* IT MOVES EVERYTHING `no-wake-grace` DOES AND THAT IS NOT A REASON TO DROP EITHER. The two
     * build different worlds — one has no grace, the other has a grace that remembers — and the
     * readings differ even where the clause names agree: under this control
     * `pressesForgiven` climbs once per grace FRAME rather than once per press, because the mark
     * stops moving with the reading. A control is justified by the world it builds, not by having a
     * disjoint clause subset. */
    moves: [
      "a press inside the grace does not wake the screen",
      "...and the grace counts the press it declined",
      "a press inside the grace is forgotten rather than queued",
      "the grace's near edge holds and its far edge wakes",
      "a stored grace is the grace the saver keeps",
    ],
  },
  "timeout-ignores-the-setting": {
    why: "the stored `blank-after` is ignored and the built-in default is always used, which is the "
       + "control panel's whole page doing nothing. The file is still written, `--timings` still "
       + "prints the reader's number, and the screen still blanks — at the wrong time, with every "
       + "reading agreeing that it should not",
    patch: {
      at: "src/bin/screensaver.mjs",
      find: "    const nextBlank = (seconds === null ? got.blankAfterS : seconds) * 1000;",
      with: "    const nextBlank = (seconds === null ? SAVER_BLANK_AFTER_S : seconds) * 1000;",
    },
    moves: [
      "a stored timeout is the timeout the saver waits",
    ],
  },
};

const control = (() => {
  const i = argv.indexOf("--control");
  return i < 0 ? "" : String(argv[i + 1] || "");
})();

if (argv.includes("--controls")) {
  for (const [name, spec] of Object.entries(CONTROLS)) {
    console.log(`--control ${name}`);
    console.log(`    ${spec.why}`);
    console.log(`    patches ${spec.patch.at}`);
    for (const m of spec.moves) console.log(`    moves: ${m}`);
  }
  process.exit(0);
}

/**
 * Build the broken world by patching a COPY of the shipped file and importing that.
 *
 * THE NEEDLE MUST APPEAR EXACTLY ONCE OR THE RUN EXITS 2. A half-matched needle scores a half-broken
 * tree as the broken one, which is the species that is invisible from the clause count — `CLAUDE.md`
 * names it and `probe.mjs` carries the same guard.
 */
let program = saver;
let patchedDir = "";
if (control) {
  const spec = CONTROLS[control];
  if (!spec) {
    console.error(`gate: no control named ${JSON.stringify(control)}`);
    process.exit(2);
  }
  const at = nodePath.join(process.cwd(), spec.patch.at);
  const src = fs.readFileSync(at, "utf8");
  const hits = src.split(spec.patch.find).length - 1;
  if (hits !== 1) {
    console.error(`gate: --control ${control}'s needle appears ${hits} times in ${spec.patch.at}, `
      + "not once, so it would patch a tree it was not written against");
    process.exit(2);
  }
  patchedDir = fs.mkdtempSync(nodePath.join(os.tmpdir(), "m38-timings-"));
  const out = nodePath.join(patchedDir, "screensaver.mjs");
  fs.writeFileSync(out, src.split(spec.patch.find).join(spec.patch.with));
  program = await import(out);
}

/* ---- the clauses ----------------------------------------------------------------------------- */

let failed = 0;
let total = 0;
const moved = new Set();

function clause(name, ok, detail = "") {
  total += 1;
  if (ok) {
    if (!control) console.log(`  [ ok ] ${name}`);
    return;
  }
  moved.add(name);
  failed += 1;
  console.log(`  [FAIL] ${name}${detail ? `  -- ${detail}` : ""}`);
}

const is = (name, got, want) =>
  clause(name, JSON.stringify(got) === JSON.stringify(want),
    `${JSON.stringify(got)} != ${JSON.stringify(want)}`);

/* ---- the double -------------------------------------------------------------------------------
 *
 * A FILESYSTEM OF TWO FILES AND NOTHING ELSE: `/proc/idle`, whose bytes are whatever the script says
 * at the moment of the read, and the settings file, which the program may read and write. Both go
 * through the REAL `src/libos/std.mjs` — `readSaver`, `writeSaver` and `readFileText` are the code
 * under test as much as the loop is, and a double that answered them itself would be testing the
 * double.
 */
function makeEnv({ idle, argv: args, files = new Map() }) {
  const stdout = [];
  const stderr = [];
  const open = [];
  const draws = [];
  const windows = { created: 0, destroyed: 0, roles: [], surfaces: [] };
  /** Whether a client box is waiting to be delivered. One per window, set at create. */
  let pendingClient = false;
  /** How many times the program read the idle file, which is what the script is indexed by. */
  let reads = 0;

  const bytesOf = (s) => new TextEncoder().encode(s);

  const fsFacade = {
    open: (p, flags) => {
      const write = (flags & 3) !== 0;
      if (p === abi.IDLE_PATH) {
        if (write) return -abi.EACCES;
        reads += 1;
        open.push({ path: p, at: 0, data: bytesOf(formatIdleText(idle(reads))) });
        return open.length + 2;
      }
      if (!write) {
        if (!files.has(p)) return -abi.ENOENT;
        open.push({ path: p, at: 0, data: files.get(p) });
        return open.length + 2;
      }
      files.set(p, new Uint8Array(0));
      open.push({ path: p, at: 0, data: null, write: true });
      return open.length + 2;
    },
    read: (fd, buf, off, len) => {
      const h = open[fd - 3];
      if (!h || !h.data) return 0;
      const n = Math.min(len, h.data.length - h.at);
      buf.set(h.data.subarray(h.at, h.at + n), off);
      h.at += n;
      return n;
    },
    write: (fd, b) => {
      const h = open[fd - 3];
      if (!h || !h.write) return -abi.EINVAL;
      const was = files.get(h.path) || new Uint8Array(0);
      const next = new Uint8Array(was.length + b.length);
      next.set(was, 0);
      next.set(b, was.length);
      files.set(h.path, next);
      return b.length;
    },
    close: (fd) => { open[fd - 3] = null; return 0; },
    fsync: () => 0,
    stat: (p) => {
      if (p === HOME || p === abi.IDLE_PATH) {
        return { mode: (p === abi.IDLE_PATH ? 0o100000 : 0o040000) | 0o644, size: 0 };
      }
      if (files.has(p)) return { mode: 0o100000 | 0o644, size: files.get(p).length };
      return -abi.ENOENT;
    },
  };

  const env = {
    write: (fd, b) => {
      (fd === 2 ? stderr : stdout).push(new TextDecoder().decode(b));
      return b.length;
    },
    fs: fsFacade,
    proc: {
      /* THE PARK IS WHAT ADVANCES THE CLOCK, which is how a twenty-second timeout is reached in
       * microseconds. The program asks to sleep `IDLE_POLL_MS` and the double grants exactly that
       * much simulated time — the honest translation of a sleep, and the one that makes the loop's
       * own pacing the thing being measured rather than the harness's. */
      nanosleep: (ns) => { clock += ns / 1e6; return 0; },
      sigaction: () => 0,
      kill: () => 0,
      envGet: () => null,
    },
    tty: {
      /* A POLL THAT REPORTS THE CLIENT BOX ONCE AND TIMES OUT FOR EVER AFTER.
       *
       * THE ONE EVENT IS NOT OPTIONAL AND THE FIRST DRAFT OMITTED IT. A saver draws nothing until
       * its first `WEV_CLIENT` has arrived — `frame()` returns early while `live.shapes` is null,
       * which is the honest thing to do with no surface — so a double whose `read` always answered
       * `[]` produced a saver that blanked, held a window, and painted ZERO frames. Every clause
       * about blanking and waking still passed, and the one clause that read the frame count failed
       * and said so. A double that cannot deliver a surface is gentler than the kernel it stands
       * for, which is constraint 98's rule.
       *
       * AFTER THAT IT TIMES OUT, because the subject is the idle counter and never the window's own
       * queue: the saver is dismissed by `/proc/idle` and not by an event it saw. The timeout
       * advances the clock by the frame interval, as the real park would. */
      poll: (set, ms) => {
        if (pendingClient) {
          return { nready: 1, fds: set.map((p) => ({ fd: p.fd, revents: POLLIN })) };
        }
        clock += ms;
        return { nready: 0, fds: set.map((p) => ({ fd: p.fd, revents: 0 })) };
      },
    },
    win: {
      create: () => { windows.created += 1; pendingClient = true; return { fd: 100, win: 1 }; },
      setRole: (fd, role) => { windows.roles.push(role); return 0; },
      surface: (fd, w, h) => { windows.surfaces.push([w, h]); return 0; },
      read: () => {
        if (!pendingClient) return [];
        pendingClient = false;
        /* THE REAL RECORD, built through the ABI's own `dprFixed` rather than by hand. `resurface`
         * reads `a`/`b` as DEVICE px and `c` as a 16.16 ratio, so a hand-written `c` of 1 is a dpr
         * of 1/65536 and the surface comes back as a sliver nothing refuses. */
        return [{ type: WEV_CLIENT, mods: 0, a: 1280, b: 800, c: abi.dprFixed(1) }];
      },
      draw: (fd, ops) => { draws.push(ops.length); return 0; },
      destroy: () => { windows.destroyed += 1; pendingClient = false; return 0; },
    },
    std,
    pid: 11,
    argv: ["screensaver", ...args],
    envp: {},
  };
  return { env, stdout, stderr, draws, windows, files, readCount: () => reads };
}

/** Drive one run and hand back everything a clause might read. */
function drive(spec) {
  clock = 0;
  const made = makeEnv(spec);
  const account = program.run(made.env);
  return { ...made, account, out: made.stdout.join(""), err: made.stderr.join("") };
}

/**
 * A `/proc/idle` script as a function of the simulated clock, which is what the program actually
 * samples — a script indexed by READ COUNT would be a different experiment, since the loop's read
 * cadence is one of the things under test and a clause keyed to it could not see it change.
 *
 * `keys` and `inputs` are given SEPARATELY on purpose. A script that moved them together could not
 * express the gesture the owner excluded — a mouse moving across a blanked screen — which is exactly
 * `inputs` climbing while `keys` stands still.
 */
function script({ presses = [], moves = [] } = {}) {
  return () => {
    const pressesSoFar = presses.filter((t) => t <= clock).length;
    const movesSoFar = moves.filter((t) => t <= clock).length;
    const lastAct = Math.max(0, ...presses.filter((t) => t <= clock),
      ...moves.filter((t) => t <= clock));
    return {
      idleMs: clock - lastAct,
      inputs: pressesSoFar + movesSoFar,
      keys: pressesSoFar,
    };
  };
}

// ---- when does it fall asleep ------------------------------------------------------------------

{
  // Nobody ever touches anything. The saver must blank once the stored timeout has passed and not
  // before it, and the ceiling ends the run a few seconds later.
  const r = drive({
    idle: script(),
    argv: ["-c", String((SAVER_BLANK_AFTER_S + 5) * 1000)],
  });
  is("with nothing stored, a desktop falls asleep after the default",
    [r.account.blanks, r.account.blankAfterMs], [1, SAVER_BLANK_AFTER_S * 1000]);
  is("...and that default is the twenty seconds the owner asked for",
    SAVER_BLANK_AFTER_S, 20);
  clause("...and the window it took was a screen saver and not an ordinary frame",
    r.windows.roles.length === 1 && r.windows.roles[0] === WROLE_SCREENSAVER,
    JSON.stringify(r.windows.roles));
  /* THE BLANK IS LATE AND NEVER EARLY, which is the assertion a tolerance would throw away. The
   * loop reads once per `IDLE_POLL_MS`, so the crossing is noticed within one poll of the timeout
   * and never before it — a saver that blanked at 19.8 s would be a saver whose comparison is on
   * the wrong side of the threshold, and "about twenty seconds" cannot tell the two apart. */
  clause("...and it blanked at or after the timeout, never before it",
    r.account.idleMs >= SAVER_BLANK_AFTER_S * 1000,
    `idle at the blank: ${r.account.idleMs} ms`);
}

{
  // A reader's own number, through the real file and the real codec.
  const home = HOME;
  const path = std.saverPathFor(home);
  const files = new Map([[path, new TextEncoder().encode(
    abi.formatSaverText({ blankAfterS: 5, wakeAfterS: 1 }))]]);
  const r = drive({ idle: script(), argv: ["-c", "12000"], files });
  is("a stored timeout is the timeout the saver waits",
    [r.account.blanks, r.account.blankAfterMs, r.account.timingsFromFile], [1, 5000, true]);
  clause("...and the file it read is the one the control panel writes",
    path.endsWith(`/${SAVER_LEAF}`), path);
}

{
  // `-t` beats the file, and the file still moves the field the flag did not name. Both halves in
  // one run, because the claim is about PRECEDENCE and a run per half cannot see an interaction.
  const files = new Map([[std.saverPathFor(HOME), new TextEncoder().encode(
    abi.formatSaverText({ blankAfterS: 5, wakeAfterS: 7 }))]]);
  const r = drive({ idle: script(), argv: ["-t", "9", "-c", "14000"], files });
  is("a -t flag overrides the stored timeout",
    [r.account.blankAfterMs, r.account.wakeAfterMs], [9000, 7000]);
}

// ---- what wakes it back up -----------------------------------------------------------------

{
  /* A MOUSE MOVED ACROSS A BLANKED SCREEN, which is the gesture the owner excluded. Moves every
   * 200 ms for ten seconds after the blank, and not one press. The saver must still be up. */
  const blankAt = SAVER_BLANK_AFTER_S * 1000;
  const moves = [];
  for (let t = blankAt + 1500; t < blankAt + 11500; t += 200) moves.push(t);
  const r = drive({ idle: script({ moves }), argv: ["-c", String(blankAt + 13000)] });
  is("a mouse moved across a blanked screen does not wake it",
    [r.account.blanks, r.account.wakes], [1, 0]);
  /* THE SECOND HALF IS NOT THE FIRST RESTATED, AND THE WITNESS IS THE FRAME COUNT. `wakes: 0` is
   * also true of a saver that never blanked; `destroyed === 1` is true whether the window went at a
   * dismissal or at the epilogue, which is what the first draft of this clause read — it HELD under
   * `--control wake-on-any-input`, over a saver that had been dismissed by the second move, and the
   * gate refused the run. What separates the two worlds is how long the saver went on PAINTING: a
   * saver up for the whole eleven seconds draws a frame every `FRAME_MS`, and one dismissed at the
   * first move stops. The floor is half the frames that fit, so the clause is about a saver that
   * kept drawing and not about an exact pacing. */
  const framesFitting = 11500 / r.account.frameMs;
  clause("...and the saver is still up at the end of it",
    r.draws.length > framesFitting / 2 && r.account.why.startsWith("ceiling"),
    `${r.draws.length} frame(s) drawn of ~${Math.round(framesFitting)} that fit, `
      + `why ${r.account.why}`);
  clause("...and the moves really did reach it, so the clause is not over an empty stream",
    r.account.lastInputs >= moves.length && r.account.lastKeys === 0,
    `inputs ${r.account.lastInputs} over ${moves.length} moves, keys ${r.account.lastKeys}`);
}

{
  // A press, well after the grace. The one gesture that must work.
  const blankAt = SAVER_BLANK_AFTER_S * 1000;
  const r = drive({
    idle: script({ presses: [blankAt + 5000] }),
    argv: ["-c", String(blankAt + 9000)],
  });
  is("a press after the grace wakes the screen", [r.account.blanks, r.account.wakes], [1, 1]);
  /* THE WINDOW IS THE WITNESS AND NOT `account.why`. A woken saver goes on running — it re-arms and
   * waits for the next timeout — so `why` is whatever ended the RUN, which is the ceiling. The first
   * draft asserted `why === "a reader pressed something"` and failed over correct code: the string
   * was set and then correctly overwritten some seconds later. What a dismissal leaves behind is a
   * destroyed window, which no later event undoes. */
  clause("...and the window it was holding is gone",
    r.windows.created === 1 && r.windows.destroyed === 1,
    `created ${r.windows.created}, destroyed ${r.windows.destroyed}`);
}

{
  /* A PRESS INSIDE THE GRACE. The owner's "after 1 second": a press at 300 ms must not wake it,
   * and the screen must still be dark when the grace ends. */
  const blankAt = SAVER_BLANK_AFTER_S * 1000;
  const r = drive({
    idle: script({ presses: [blankAt + 300] }),
    argv: ["-c", String(blankAt + 6000)],
  });
  is("a press inside the grace does not wake the screen",
    [r.account.blanks, r.account.wakes], [1, 0]);
  clause("...and the grace counts the press it declined",
    (r.account.pressesForgiven | 0) === 1 && (r.account.graceFrames | 0) > 0,
    `forgave ${r.account.pressesForgiven} over ${r.account.graceFrames} frame(s)`);
  /* THE GRACE IS SEEN TO END, or this clause and the one above would both hold over a saver whose
   * grace never expires — which is a screen nothing can dismiss, the worst of the reachable
   * failures here. The run is six seconds past the blank against a one-second grace. */
  clause("...and the grace did end rather than running for the whole session",
    (r.account.graceFrames | 0) * 50 < 2000,
    `${r.account.graceFrames} frame(s) of grace at ${r.account.wakeAfterMs} ms`);
}

{
  /* FORGOTTEN AND NOT QUEUED, which is the clause that separates a grace from a delay. One press
   * inside the grace and NONE after it: a saver that queued it comes down the moment the grace
   * expires, and one that forgot it is still up when the ceiling arrives. */
  const blankAt = SAVER_BLANK_AFTER_S * 1000;
  const r = drive({
    idle: script({ presses: [blankAt + 300] }),
    argv: ["-c", String(blankAt + 6000)],
  });
  is("a press inside the grace is forgotten rather than queued",
    [r.account.wakes, r.account.why], [0, `ceiling ${blankAt + 6000} ms reached`]);
}

{
  /* BOTH EDGES OF THE GRACE IN ONE RUN, which is the hysteresis rule applied to a threshold on a
   * continuous input: a press inside, then a press outside, and only the second may take it down.
   * Measured together because a grace with the comparison inverted passes each single-edge clause
   * in isolation — one of them inverted is the other one correct. */
  const blankAt = SAVER_BLANK_AFTER_S * 1000;
  const r = drive({
    idle: script({ presses: [blankAt + 200, blankAt + 3000] }),
    argv: ["-c", String(blankAt + 8000)],
  });
  is("the grace's near edge holds and its far edge wakes",
    [r.account.wakes, r.account.pressesForgiven | 0], [1, 1]);
}

{
  // A grace of zero, which is the off switch a knob owes. The press at 50 ms must wake it.
  const blankAt = SAVER_BLANK_AFTER_S * 1000;
  const r = drive({
    idle: script({ presses: [blankAt + 50] }),
    argv: ["-w", "0", "-c", String(blankAt + 4000)],
  });
  is("a grace of zero is no grace, and the first press wakes the screen",
    [r.account.wakes, r.account.wakeAfterMs, r.account.pressesForgiven | 0], [1, 0, 0]);
}

{
  /* AND THE STORED GRACE IS THE ONE IT WAITS, with the TIMEOUT pinned by a flag rather than taken
   * from the same file. This clause is about one field and the first draft let it depend on both:
   * under `--control timeout-ignores-the-setting` the saver then never blanked inside the ceiling
   * and the clause moved, which made a control named for the timeout read as reaching the grace. A
   * clause's subject has to be isolated from the other setting or every control over either one
   * moves it. */
  const files = new Map([[std.saverPathFor(HOME), new TextEncoder().encode(
    abi.formatSaverText({ blankAfterS: 90, wakeAfterS: 4 }))]]);
  const blankAt = 3000;
  const r = drive({
    idle: script({ presses: [blankAt + 2000] }),
    argv: ["-t", "3", "-c", String(blankAt + 9000)], files,
  });
  is("a stored grace is the grace the saver keeps",
    [r.account.wakeAfterMs, r.account.wakes, r.account.pressesForgiven | 0], [4000, 0, 1]);
  is("...and the owner's own default is one second", SAVER_WAKE_AFTER_S, 1);
}

// ---- the setter, which is what the control panel spawns ---------------------------------------

/* `--no-signal` ON THE WRITE CLAUSES, AND THE BROADCAST IS A CLAUSE OF ITS OWN BELOW. The double
 * has no listable `/proc` — `std.listDir` wants real dirents — so a signalling run here would exit
 * non-zero for the harness's reason rather than the program's, and a clause reading `exit` would be
 * reading the double. The split is the program's own: `color-scheme` separates writing from
 * broadcasting because the two fail independently, and so does this. */
{
  const files = new Map();
  const r = drive({ idle: script(), argv: ["--set-blank", "45", "--no-signal", "--quiet"], files });
  const path = std.saverPathFor(HOME);
  const back = abi.parseSaverText(new TextDecoder().decode(files.get(path) || new Uint8Array(0)));
  is("--set-blank writes the timeout a reader chose",
    [r.account.exit, back.blankAfterS, back.why], [0, 45, ""]);
  /* THE FIELD NOBODY NAMED KEEPS ITS VALUE, which is the defect a setter writing both fields from
   * one argument would have: a control panel row for the grace would silently reset the timeout. */
  is("...and leaves the grace it was not asked about alone", back.wakeAfterS, SAVER_WAKE_AFTER_S);
  clause("...and it never opened a window, being a setter and not a daemon",
    r.windows.created === 0, `created ${r.windows.created}`);
}

{
  // The other field, over a file the first run already wrote, so the "leaves the other alone"
  // claim is measured against a NON-default value — against the default it is a tautology.
  const path = std.saverPathFor(HOME);
  const files = new Map([[path, new TextEncoder().encode(
    abi.formatSaverText({ blankAfterS: 45, wakeAfterS: 1 }))]]);
  const r = drive({ idle: script(), argv: ["--set-wake", "3", "--no-signal", "--quiet"], files });
  const back = abi.parseSaverText(new TextDecoder().decode(files.get(path)));
  is("--set-wake writes the grace and keeps the stored timeout beside it",
    [r.account.exit, back.blankAfterS, back.wakeAfterS], [0, 45, 3]);
}

{
  /* A BROADCAST THAT COULD NOT BE MADE MUST NOT LOSE THE WRITE, which is the one half of the signal
   * path this double can measure — and it is the half worth measuring, `color-scheme`'s own rule
   * being that the setting is reported first because a reader whose `/proc` could not be listed
   * still has the timings they asked for. The double has no listable `/proc`, so this world arrives
   * for free rather than being built. */
  const files = new Map();
  const r = drive({ idle: script(), argv: ["--set-blank", "45"], files });
  const back = abi.parseSaverText(
    new TextDecoder().decode(files.get(std.saverPathFor(HOME)) || new Uint8Array(0)));
  clause("a broadcast that could not be made still leaves the timings written, and says so",
    back.blankAfterS === 45 && r.account.exit !== 0 && r.err.includes("/proc")
      && r.err.includes("take effect"),
    `stored ${back.blankAfterS}, exit ${r.account.exit}, stderr ${JSON.stringify(r.err)}`);
}

{
  // A number no parser would read back is refused at the argument, not stored and discovered later.
  const files = new Map();
  const r = drive({ idle: script(), argv: ["--set-blank", "0"], files });
  clause("a timeout of zero is refused rather than stored",
    r.account.exit !== 0 && files.size === 0,
    `exit ${r.account.exit}, ${files.size} file(s) written, stderr ${JSON.stringify(r.err)}`);
}

{
  const r = drive({ idle: script(), argv: ["--timings"] });
  clause("--timings prints the stored timings and where they live",
    r.out.includes(`blank-after ${SAVER_BLANK_AFTER_S}s`)
      && r.out.includes(`wake-after ${SAVER_WAKE_AFTER_S}s`)
      && r.out.includes(SAVER_LEAF),
    JSON.stringify(r.out));
}

/* ---- the verdict ---------------------------------------------------------------------------- */

if (patchedDir) fs.rmSync(patchedDir, { recursive: true, force: true });
globalThis.performance = realPerformance;

if (control) {
  const spec = CONTROLS[control];
  const declared = new Set(spec.moves);
  const held = spec.moves.filter((m) => !moved.has(m));
  const strays = [...moved].filter((m) => !declared.has(m));
  console.log(`\n--control ${control}`);
  console.log(`  ${spec.why}`);
  for (const m of spec.moves) console.log(`  ${moved.has(m) ? "moved" : "DID NOT MOVE"}: ${m}`);
  let bad = 0;
  if (held.length) {
    console.log(`\ngate: ${held.length} declared clause(s) HELD under this control, so whatever it `
      + "breaks is not what it is named for:");
    for (const m of held) console.log(`  ${m}`);
    bad = 1;
  }
  if (strays.length) {
    console.log(`\ngate: ${strays.length} clause(s) moved that this control does not declare, so `
      + "its reach is wider than its name:");
    for (const m of strays) console.log(`  ${m}`);
    bad = 1;
  }
  console.log(bad ? "FAILED" : "ok");
  process.exit(bad);
}

console.log(`${total - failed} of ${total} clause(s) as wanted`);
console.log(failed ? "FAILED" : "ok");
process.exit(failed ? 1 : 0);
