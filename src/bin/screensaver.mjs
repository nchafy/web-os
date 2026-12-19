// `screensaver`: blank the screen when nobody is there, and draw Mystify on it.
//
// The contract this program is written against is in src/bin/true.mjs.
//
// IT IS A daemon and not A PICTURE, and that is the whole shape of it. xscreensaver is one
// long-running process that POLLS the server's idle counter and blanks when it crosses a timeout
// (xscreensaver(1)); X11 publishes that counter because the server is the one place every input
// event passes through, and MIT-SCREEN-SAVER's `XScreenSaverQueryInfo` is how a client reads it
// (<https://www.x.org/releases/X11R7.7/doc/scrnsaverproto/saver.html>). `WinMgr.feed` is that one
// place here, `/proc/idle` is that publication, and this is that client. So:
//
//   * the KERNEL counts idle time and knows nothing about screen savers;
//   * this program decides WHEN to blank, because a timeout is a reader's preference;
//   * while it is not blanked it holds no window at all -- it costs one small file read a second
//     and nothing else, and there is nothing on screen to get wrong.
//
//   screensaver              wait for the stored timeout, 20 s until a reader changes it
//   screensaver -t 600        ...after ten minutes instead, X11's own `xset s 600`
//   screensaver -n           blank at once, which is Windows 7's Preview button
//   screensaver -c 60000     give up after a minute, so a harness run ends
//   screensaver --timings    print the stored timings and where they live
//   screensaver --set-blank 20 --set-wake 1    write them, and tell every live saver
//
// what dismisses it is `/proc/idle` falling and not an event this window saw, and the difference
// matters: a KEY goes to the focused window, which is whatever the reader was last in, so a saver
// watching only its own queue would be dismissed by a click and never by a keystroke. The window's
// events are read all the same -- an unread queue grows `staleMs` and the shell captions the
// process Not Responding (`Window.sample`, `src/kernel/wins.mjs`) -- but the counter is the
// authority.
//
// AND IT IS THE PRESS COUNT AND NOT THE INPUT COUNT (constraint 471). `/proc/idle` publishes both:
// `inputs` is every record a reader produced and `keys` only the `EV_KEY`-class presses -- a key
// down or a mouse button down, which Linux's `input-event-codes.h` gives one event type. A saver
// dismissed by `inputs` is dismissed by a mouse nudged on a desk and by a pointer crossing the
// window the blank itself put under the cursor. The owner asked for a press, and a press is a thing
// only a hand does.
//
// IT IS ALSO A PROGRAM THAT WRITES ITS OWN SETTING, which `src/bin/color-scheme.mjs` is the pattern
// for: whoever writes the file must also signal every live process, so one writer and one
// broadcaster. `src/bin/control.mjs` therefore SPAWNS this with `--set-blank`/`--set-wake` rather
// than writing `~/.config/screensaver` itself. The daemon and the setter are one program because
// they are one subject -- X11 splits them (`xset s` against `xscreensaver`) and pays for it with a
// second place that knows the grammar.

import {
  POLLIN, EINTR, EINVAL, EHOSTGONE,
  WROLE_SCREENSAVER, WEV_CLIENT, WEV_CLOSE, WEV_DESTROYED,
  DL_CLEAR, DL_LINE,
  SIGUSR1, SIG_HANDLE,
  IDLE_PATH, parseIdleText,
  SAVER_BLANK_AFTER_S, SAVER_WAKE_AFTER_S,
  SAVER_BLANK_MIN_S, SAVER_BLANK_MAX_S, SAVER_WAKE_MIN_S, SAVER_WAKE_MAX_S,
} from "/src/abi.mjs";

const NAME = "screensaver";

/**
 * How long A desktop waits when nobody has chosen, in milliseconds. TWENTY SECONDS, by instruction,
 * and the figure lives in `src/abi.mjs` because the control panel writes the same number.
 *
 * IT IS NOT X11'S 600 AND THAT IS THE CHANGE. `xset(1)` documents `s 600` and this waited that long;
 * ten minutes is a workstation's patience, not a browser tab's, and it also made the feature
 * unreachable -- a reader had to sit still for ten minutes to see whether it worked at all.
 *
 * IT IS A DEFAULT AND NOT A CONSTANT, which is the other half. Three things can say otherwise and
 * they rank: `-t` beats the file, the file beats this. A timeout is a reader's preference
 * (`src/wm/chords.mjs`' rule), so the only thing a constant may be here is the answer for a reader
 * who has not expressed one.
 */
const BLANK_AFTER_MS = SAVER_BLANK_AFTER_S * 1000;

/**
 * How long the saver ignores a reader after it blanks, in milliseconds. ONE SECOND, by instruction.
 *
 * WHAT IT IS FOR: the blank is itself an event. A full-screen window arriving under a reader's hand
 * makes the page report things the saver did not ask for, and `#readerMoved` in
 * `src/kernel/wins.mjs` closes only the stationary-pointer half of it (constraint 457). The other
 * half is a trailing RELEASE -- the keystroke that was the reader's LAST act releases milliseconds
 * after the blank -- and `keys` not counting a release closes most of that. This closes the rest,
 * including every such hazard nobody has measured yet, at the price of one second.
 *
 * A PRESS INSIDE THE GRACE IS FORGOTTEN AND NOT QUEUED. The owner's words are that waking happens on
 * a press "after 1 second", so the mark is re-read for as long as the grace lasts and a press before
 * it is not a press the saver owes an answer to. Queuing it would make the grace a DELAY instead --
 * the saver would come down a second after a press, drawing all the while -- which is a different
 * feature and reads on screen as a saver that is slow to respond.
 */
const WAKE_AFTER_MS = SAVER_WAKE_AFTER_S * 1000;

/** How often the idle counter is read while nothing is blanked. One second, which is
 *  xscreensaver's own polling interval. The read is three syscalls over a file of about twenty
 *  bytes, so the cost of NOT being a screen saver is ~48 us a second. */
const IDLE_POLL_MS = 1000;

/**
 * The frame interval while blanked, in milliseconds. 20 fps.
 *
 * A screen saver is the one program that MUST NOT be smooth. Nobody is watching it -- that is its
 * entry condition -- and every frame is a `win_draw` of ~97 ops plus an idle read. 20 fps is enough
 * for a line to read as moving rather than jumping, and `src/bin/doom.mjs` spends 2.37 ms rendering
 * a frame against a 28 ms budget, so this is deliberately slacker than the one program here that
 * had a reason to be tight.
 */
const FRAME_MS = 50;

/** Mystify's own figures. TWO polygons of FOUR vertices with a TRAIL of past positions behind each
 *  -- the shape of Windows' own Mystify, and of the "Mystify Your Mind" it descends from. The
 *  numbers are the original's and not a measurement; the one thing derived rather than chosen is
 *  the op count, `OPS_PER_FRAME` below. */
const SHAPES = 2;
const VERTICES = 4;
const TRAIL = 12;

/** CSS pixels per frame per axis. Chosen so a vertex crosses a 1280 px desktop in about 25 s at
 *  `FRAME_MS`, which is slow enough to read as drifting. */
const SPEED_CSS = 2.6;

/**
 * ONE `DL_CLEAR` plus one `DL_LINE` per edge of every trailed polygon, derived here and asserted
 * against the emitter by `bench/m38-screensaver/probe.mjs`.
 *
 * Derived and not estimated, because an estimate that disagrees with the emitter by one row is how a
 * sibling session shipped a blank window: the kernel refuses an oversize batch WHOLE, so a batch one
 * op over `DL_MAX_OPS` draws nothing at all rather than drawing most of itself. The inequality is
 * not the gate -- 2,043 ops of ceiling cannot be crossed by any plausible edit to this file -- so
 * what the probe asserts is that this number and `paintOps()`'s own length AGREE.
 */
export const OPS_PER_FRAME = 1 + SHAPES * TRAIL * VERTICES;

/**
 * The ink, and it is NOT `PALETTE`'s.
 *
 * `src/bin/doom.mjs` is outside the scheme because its picture is the IWAD's; this is outside it for
 * `DESKTOP_INK`'s reason instead (constraint 448): a role's floor is against what it is drawn on,
 * and what this is drawn on is black in both schemes -- the saver's own `DL_CLEAR` and the
 * `.is-screensaver` backstop under it, neither of which a scheme moves. A role whose backdrop no
 * scheme changes has the same ink in both, and a near-black Mystify on a black screen is the defect
 * that rule was written about, arriving from the other direction.
 */
const SHAPE_INK = Object.freeze([0x7ad4ffff, 0xc8a0ffff]);

/** A trail entry's alpha, oldest to newest. The head is opaque and the tail is a sixth of that, so
 *  the fade reads as motion rather than as twelve separate polygons. */
function trailAlpha(age) {
  const t = (TRAIL - age) / TRAIL;
  return Math.max(24, Math.round(255 * t * t));
}

/** `0xRRGGBBAA` with its alpha replaced. The colour constants above carry their own alpha so they
 *  read as complete colours; this is the one place it is overridden. */
function withAlpha(rgba, alpha) {
  return (((rgba >>> 8) << 8) >>> 0) + (alpha & 0xff);
}

/**
 * The polygons, as state. `vertices` is the live position of each corner and `trail` the last
 * `TRAIL` snapshots of it, oldest first.
 *
 * A snapshot is A copy and not A REFERENCE, which is the one thing a trail gets wrong: pushing the
 * live array gives `TRAIL` aliases of one polygon, every entry identical, and the picture is a
 * single bright quadrilateral with no trail at all. It still draws, and it draws plausibly.
 */
function makeShapes(wCss, hCss, rnd) {
  const out = [];
  for (let s = 0; s < SHAPES; s += 1) {
    const vertices = [];
    for (let v = 0; v < VERTICES; v += 1) {
      vertices.push({
        x: rnd() * wCss,
        y: rnd() * hCss,
        /* never zero on either axis. A vertex with `dx === 0` slides up and down one column for the
         * whole session, which is not what Mystify looks like, and `Math.sign(0)` is 0 -- so the
         * sign is drawn from the random number rather than from a subtraction. */
        dx: (rnd() < 0.5 ? -1 : 1) * SPEED_CSS * (0.6 + rnd() * 0.8),
        dy: (rnd() < 0.5 ? -1 : 1) * SPEED_CSS * (0.6 + rnd() * 0.8),
      });
    }
    out.push({ vertices, trail: [] });
  }
  return out;
}

/**
 * Advance every vertex one frame and push a snapshot onto each trail.
 *
 * The reflection clamps as well as flipping the sign. Flipping alone leaves a vertex that overshot a
 * long way outside the box, and it then takes as many frames to come back as it took to get out --
 * during which the polygon is partly off screen. A resize is how that happens: the box shrinks under
 * a vertex that was legally inside the old one.
 */
export function step(shapes, wCss, hCss) {
  for (const shape of shapes) {
    for (const v of shape.vertices) {
      v.x += v.dx;
      v.y += v.dy;
      if (v.x < 0) { v.x = 0; v.dx = Math.abs(v.dx); }
      if (v.x > wCss) { v.x = wCss; v.dx = -Math.abs(v.dx); }
      if (v.y < 0) { v.y = 0; v.dy = Math.abs(v.dy); }
      if (v.y > hCss) { v.y = hCss; v.dy = -Math.abs(v.dy); }
    }
    shape.trail.push(shape.vertices.map((v) => ({ x: v.x, y: v.y })));
    if (shape.trail.length > TRAIL) shape.trail.shift();
  }
  return shapes;
}

/**
 * One frame, as a display list. EXPORTED so `bench/m38-screensaver/probe.mjs` prices the batch
 * against `OPS_PER_FRAME` without a kernel, a window or a browser.
 *
 * Every polygon is closed, so the last edge runs from the final vertex back to the first. A loop
 * over `i` to `i + 1` that stops at `VERTICES - 1` draws three sides of a quadrilateral, which looks
 * like a deliberate open figure and not like a bug.
 *
 * `px` AND NOT CSS. `DL_LINE`'s `a0..a3` are surface pixels, like every other op's coordinates, so
 * the whole layout is kept in CSS px and converted once here -- `src/bin/control.mjs`' arrangement.
 */
export function paintOps(shapes, scale) {
  const px = (v) => Math.round(v * scale);
  const width = Math.max(1, Math.round(scale));
  const ops = [{ op: DL_CLEAR, a0: 0x000000ff }];
  shapes.forEach((shape, s) => {
    const ink = SHAPE_INK[s % SHAPE_INK.length];
    shape.trail.forEach((poly, age) => {
      const rgba = withAlpha(ink, trailAlpha(shape.trail.length - 1 - age));
      for (let i = 0; i < poly.length; i += 1) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        ops.push({
          op: DL_LINE, a0: px(a.x), a1: px(a.y), a2: px(b.x), a3: px(b.y), a4: rgba, a5: width,
        });
      }
    });
  });
  return ops;
}

/** A seeded generator, so a probe's run is comparable with its control's. `Math.random` is available
 *  in a process realm and is what an unseeded run uses; a harness passes `--seed`. */
function rngFrom(seed) {
  if (seed === null) return () => Math.random();
  let s = (seed >>> 0) || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

/**
 * Read `/proc/idle`. `{idleMs, inputs, keys, interrupted, why}`, with `why` non-empty for anything
 * that went wrong.
 *
 * A refusal is never turned into an idle reading. Every failure path here keeps `idleMs: 0`, which
 * means this program does nothing -- a saver that blanked because it could not read the counter
 * would blank a desktop somebody is using. `parseIdleText` holds the same polarity for the same
 * reason (`src/abi.mjs`), so the two halves agree about which direction is safe.
 *
 * `interrupted` IS REPORTED AND NOT SWALLOWED, AND THE RETRY IS WHY IT HAS TO BE. The retry itself
 * is right -- a first-syscall -EINTR read as "the counter stopped answering" would take a blank
 * down over a signal (449's shape) -- but `syscall`'s entry check CLEARS the pending bits before it
 * returns -EINTR (`src/libos/syscall.mjs`), so the retry succeeds and the signal is gone. The loop's
 * `poll` and `clock_nanosleep` are the two sites that reload the timings on -EINTR, and a signal
 * raised while this process is COMPUTING rather than parked never reaches either: the retime was
 * dropped permanently, with the panel reporting a pid, the file holding the new figure, and the
 * running saver keeping the old one with nothing anywhere saying so. Found by a critic.
 */
function readIdle(env) {
  const first = env.std.readFileText(env, IDLE_PATH);
  const interrupted = first === -EINTR;
  const text = interrupted ? env.std.readFileText(env, IDLE_PATH) : first;
  if (typeof text === "number") {
    return {
      idleMs: 0, inputs: 0, keys: 0, interrupted,
      why: `${IDLE_PATH}: ${env.std.errnoName(text)}`,
    };
  }
  return { ...parseIdleText(text), interrupted };
}

/**
 * Every live pid, out of `/proc`, so `--set-*` can tell a running saver its timings changed.
 *
 * A COPY OF `src/bin/color-scheme.mjs`' `livePids` AND KNOWINGLY SO. `PROGRAM_IMPORTS` is
 * `/src/abi.mjs` and the view modules (constraint 446), so a program may not import another
 * program's function however published, and the walk cannot go in `src/libos/std.mjs` either without
 * that being the evasion the allowlist exists to prevent. `CLAUDE.md`'s known-second-copies section
 * carries the address. The shape it is a copy of is the one that matters: `deliverSignal` reads a
 * target of 0 as the caller's process group and a negative one as a named pgid, so POSIX's
 * `kill(-1, sig)` means pgid 1 here and walking `/proc` is the only route to every process.
 */
function livePids(env) {
  const names = env.std.listDir(env, "/proc");
  if (typeof names === "number") return names;
  return names
    .filter((e) => /^\d+$/.test(e.name))
    .map((e) => Number(e.name))
    .sort((a, b) => a - b);
}

/**
 * Write the timings and tell every live process. Returns `{exit, ...}` — this is a whole run of the
 * program and not a step inside one, which is why it returns rather than setting state.
 *
 * THE WRITE IS REPORTED BEFORE THE SIGNAL, `color-scheme`'s own order: a reader whose `/proc` could
 * not be listed still has the timings they asked for, and what they have lost is only their arriving
 * at a saver that is already running.
 */
function setTimings(env, { blankAfterS, wakeAfterS, signal, quiet }) {
  const std = env.std;
  const session = std.sessionDir(env);
  const path = std.saverPathFor(session.dir);
  /* THE UNSET FIELD KEEPS WHAT THE FILE SAYS, and is not defaulted. `--set-wake 2` alone must not
   * silently reset a reader's blanking timeout to 20 — a setter that wrote both fields from one
   * argument would be a control panel row that moves a row nobody touched. */
  const now = std.readSaver(env, path);
  const rec = {
    blankAfterS: blankAfterS === null ? now.blankAfterS : blankAfterS,
    wakeAfterS: wakeAfterS === null ? now.wakeAfterS : wakeAfterS,
  };
  const wrote = std.writeSaver(env, path, rec);
  if (wrote < 0) {
    // THE FALLBACK'S OWN REASON IS CARRIED, `color-scheme`'s branch: the likely refusal is EROFS on
    // the read-only base and the useful sentence names WHICH directory was written to.
    const extra = session.home ? "" : `\n${NAME}: ${session.why}`;
    std.warn(env, `${NAME}: ${path}: ${std.errnoName(wrote)}${extra}\n`);
    return { exit: 1, program: NAME, set: rec, path, errno: -wrote, told: 0 };
  }
  if (!signal) {
    if (!quiet) {
      std.say(env, `blank-after ${rec.blankAfterS}s, wake-after ${rec.wakeAfterS}s\n`
        + `  written to ${path}\n  signalled nobody\n`);
    }
    return { exit: 0, program: NAME, set: rec, path, told: 0, signalled: false };
  }
  const pids = livePids(env);
  if (typeof pids === "number") {
    std.warn(env, `${NAME}: /proc: ${std.errnoName(pids)}, so nothing was signalled`
      + " — the timings are written and take effect when a saver next starts\n");
    return { exit: 1, program: NAME, set: rec, path, errno: -pids, told: 0 };
  }
  let told = 0;
  let gone = 0;
  const refused = [];
  for (const pid of pids) {
    if (pid === env.pid) continue;
    const r = env.proc.kill(pid, SIGUSR1);
    if (r === 0) { told += 1; continue; }
    // -ESRCH IS THE RACE AND NOT A REFUSAL: the pid exited between the listing and this call.
    if (r === -EINVAL) { refused.push(`${pid}: ${std.errnoName(r)}`); continue; }
    gone += 1;
  }
  if (!quiet) {
    const note = [`blank-after ${rec.blankAfterS}s, wake-after ${rec.wakeAfterS}s`,
      `  written to ${path}`,
      `  told ${told} process(es)${gone ? `, ${gone} had already exited` : ""}`];
    if (refused.length) note.push(`  refused: ${refused.join(", ")}`);
    std.say(env, `${note.join("\n")}\n`);
  }
  return { exit: 0, program: NAME, set: rec, path, told, signalled: true };
}

/** A `--set-*`/`-t`/`-w` argument, as whole seconds inside its bounds, or `null` with a complaint
 *  already written. ONE validator for four flags, because `-t 0` and `--set-blank 0` are the same
 *  refusal and a second copy of the bounds is the drift that stores what no reader can read back. */
function secondsArg(env, label, raw, min, max) {
  const v = env.std.wholeNumber(raw);
  if (v === null || v < min || v > max) {
    env.std.complain(env, NAME, `${label} ${raw}`,
      `wants a whole number of seconds, ${min} to ${max}`, env.std.EXIT_USAGE);
    return null;
  }
  return v;
}

const USAGE = [
  `usage: ${NAME} [-t SECONDS] [-w SECONDS] [-n] [-c MS] [-s SEED]`,
  `       ${NAME} --timings | --set-blank SECONDS | --set-wake SECONDS`,
  "",
  "  Blank the screen when nobody is there, and draw Mystify on it.",
  "",
  `  -t SECONDS    blank after this long. Overrides the stored timing`,
  `  -w SECONDS    ignore a reader for this long after blanking. Overrides the stored timing`,
  "  -n            blank at once, which is Windows 7's Preview button",
  "  -c MS         give up after MS, so a harness run ends",
  "  -s SEED       seed the figures, so a probe's run matches its control's",
  "",
  "  --timings           print the stored timings and where they live",
  "  --set-blank SECONDS write how long a desktop waits, and signal every live saver",
  "  --set-wake SECONDS  write how long a blanked screen ignores a reader",
  "  --no-signal         write the timings and signal nobody. The control: a reader sees",
  "                      nothing change until a saver next starts",
  "  --quiet             write the timings and print nothing on success",
].join("\n");

export function run(env) {
  const std = env.std;
  const argv = (env.argv || []).map(String);

  /* THE LONG OPTIONS ARE TAKEN FIRST AND THE REST GOES TO `getopt`, which is
   * `src/bin/control.mjs`' arrangement: `std.getopt` speaks single letters, and a long flag left in
   * the list reads as a cluster of them. */
  const rest = [];
  let setBlank = null;
  let setWake = null;
  let setting = false;
  let showTimings = false;
  let signal = true;
  let quiet = false;
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") { std.say(env, `${USAGE}\n`); return { exit: 0 }; }
    if (arg === "--timings") { showTimings = true; continue; }
    if (arg === "--no-signal") { signal = false; continue; }
    if (arg === "--quiet" || arg === "-q") { quiet = true; continue; }
    if (arg === "--set-blank" || arg === "--set-wake") {
      const raw = argv[i + 1];
      if (raw === undefined) {
        return { exit: std.complain(env, NAME, arg, "wants a number of seconds after it",
          std.EXIT_USAGE) };
      }
      i += 1;
      const v = arg === "--set-blank"
        ? secondsArg(env, arg, raw, SAVER_BLANK_MIN_S, SAVER_BLANK_MAX_S)
        : secondsArg(env, arg, raw, SAVER_WAKE_MIN_S, SAVER_WAKE_MAX_S);
      if (v === null) return { exit: std.EXIT_USAGE };
      if (arg === "--set-blank") setBlank = v; else setWake = v;
      setting = true;
      continue;
    }
    rest.push(arg);
  }
  const { flags, bad, why: badWhy } = std.getopt(rest, "t:w:c:s:n");
  if (bad) return { exit: std.complain(env, NAME, bad, badWhy, std.EXIT_USAGE) };

  const session = std.sessionDir(env);
  const saverPath = std.saverPathFor(session.dir);

  /* ---- THE TWO RUNS THAT ARE NOT THE DAEMON, and both return before a window exists ---------- */

  /* `--set-*` WITH `--timings` PRINTS THE RESULT RATHER THAN DROPPING ONE OF THE TWO FLAGS. The form
   * before this returned here unconditionally, so `screensaver --set-blank 60 --timings` wrote the
   * file, said so, and gave the reader no reading and no complaint about the flag it ignored — a
   * live-looking flag that silently does nothing, which is the defect `CLAUDE.md` names. A failed
   * write still returns here: there is nothing to report a reading of. Found by a critic. */
  if (setting) {
    const wrote = setTimings(env, { blankAfterS: setBlank, wakeAfterS: setWake, signal, quiet });
    if (!showTimings || wrote.exit !== 0) return wrote;
  }
  if (showTimings) {
    const got = std.readSaver(env, saverPath);
    const lines = [
      `blank-after ${got.blankAfterS}s, wake-after ${got.wakeAfterS}s`,
      `  stored in ${saverPath}${got.fromFile ? "" : " (not set; these are the defaults)"}`,
    ];
    // THE `why` IS PRINTED AND THE TIMINGS ARE STILL PRINTED, `color-scheme`'s rule: both are true,
    // and a reader with a typo in the file needs to know which value they have AND why.
    if (got.why) lines.push(`  ${got.why}`);
    if (!session.home) lines.push(`  ${session.why}`);
    std.say(env, `${lines.join("\n")}\n`);
    return { exit: 0, program: NAME, ...got, path: saverPath };
  }

  /* ---- THE DAEMON ---------------------------------------------------------------------------- */

  const seconds = flags.t === undefined
    ? null : secondsArg(env, "-t", flags.t, SAVER_BLANK_MIN_S, SAVER_BLANK_MAX_S);
  if (flags.t !== undefined && seconds === null) return { exit: std.EXIT_USAGE };
  const waitSeconds = flags.w === undefined
    ? null : secondsArg(env, "-w", flags.w, SAVER_WAKE_MIN_S, SAVER_WAKE_MAX_S);
  if (flags.w !== undefined && waitSeconds === null) return { exit: std.EXIT_USAGE };

  /**
   * The stored timings, re-read on every `SIGUSR1` and never cached past one.
   *
   * A FLAG WINS PERMANENTLY AND NOT JUST AT STARTUP, which is why the two overrides are captured
   * above and applied here on every re-read. A reader who ran `screensaver -t 600` asked for ten
   * minutes from THIS saver; a control panel press that signalled it must not silently take the flag
   * away. The file still moves the field the flag did not name — `-t 600 -w` unset follows the
   * stored grace, which is what makes a flag an override of one timing and not of the setting.
   */
  let blankAfter = BLANK_AFTER_MS;
  let wakeAfter = WAKE_AFTER_MS;
  const applyTimings = () => {
    const got = std.readSaver(env, saverPath);
    const nextBlank = (seconds === null ? got.blankAfterS : seconds) * 1000;
    const nextWake = (waitSeconds === null ? got.wakeAfterS : waitSeconds) * 1000;
    const moved = nextBlank !== blankAfter || nextWake !== wakeAfter;
    blankAfter = nextBlank;
    wakeAfter = nextWake;
    return { moved, why: got.why, fromFile: got.fromFile };
  };

  const ceiling = flags.c === undefined ? 0 : std.wholeNumber(flags.c);
  if (flags.c !== undefined && (ceiling === null || ceiling <= 0)) {
    return { exit: std.complain(env, NAME, `-c ${flags.c}`, "wants a positive number of ms",
      std.EXIT_USAGE) };
  }
  const seed = flags.s === undefined ? null : std.wholeNumber(flags.s);
  if (flags.s !== undefined && seed === null) {
    return { exit: std.complain(env, NAME, `-s ${flags.s}`, "wants a whole number",
      std.EXIT_USAGE) };
  }
  /** `-n`: blank at once rather than waiting, which is Windows 7's Preview. The idle counter still
   *  dismisses it, so this changes when it STARTS and nothing about how it ends. */
  const atOnce = flags.n === true;

  /* ARMED BEFORE THE FIRST READ, `src/bin/control.mjs`' reason: `SIGUSR1` is absent from
   * `FATAL_DEFAULT`, so a process still on `SIG_DFL` DISCARDS it at the next syscall entry — and a
   * saver that discarded it would go on blanking at the old timeout with the file on disk saying
   * otherwise, which is the quietest way a control panel can look broken. */
  env.proc.sigaction(SIGUSR1, SIG_HANDLE);
  const firstTimings = applyTimings();

  const t0 = performance.now();
  const account = {
    program: NAME, doc: std.docPathFor(NAME),
    blankAfterMs: blankAfter, wakeAfterMs: wakeAfter,
    frameMs: FRAME_MS, opsPerFrame: OPS_PER_FRAME,
    /** Where the timings came from, so a check can tell a run that read a file from one that fell
     *  back — the two draw the same picture and differ only in when. */
    timingsPath: saverPath, timingsFromFile: firstTimings.fromFile,
    timingsWhy: firstTimings.why, timingReloads: 0,
    blanks: 0, wakes: 0, frames: 0, idleReads: 0, idleRefusals: 0,
    draws: 0, drawRefused: 0, drawInterrupted: 0, events: 0, clients: 0, surfaces: 0,
    /* the last reading of each field, declared here rather than assigned into the object later, so
     * `--only m38`'s labels read the same shape over a run that never blanked as over one that did.
     * An absent key and a zero are different claims (constraints 353, 354) and a harness comparing
     * `account.idleMs` to a bound cannot tell `undefined` from "nobody has touched it". */
    idleMs: 0, lastInputs: 0, lastKeys: 0, surfaceRefusals: 0, holds: 0, heldFrames: 0,
    /** Frames spent inside the wake grace, and presses the grace declined to act on. The second is
     *  the only evidence the grace did anything: a saver nobody touched holds for a second and
     *  reports `graceFrames` with `pressesForgiven: 0`, which is a different world from a reader who
     *  hit a key and was ignored. */
    graceFrames: 0, pressesForgiven: 0,
    win: 0, fd: -1, why: "",
  };

  /* The first read is A refusal test and not A MEASUREMENT. A kernel with no `/proc/idle` at all --
   * an older build, a `/proc` that failed to mount -- must make this program EXIT saying so rather
   * than loop for ever reading nothing. The counter is also the only thing it can be dismissed by,
   * so a saver that blanked without it would be one nothing could take down. */
  const first = readIdle(env);
  account.idleReads += 1;
  if (first.why) {
    account.idleRefusals += 1;
    std.warn(env, `${NAME}: ${first.why}\n`);
    return { exit: 3, ...account, why: first.why };
  }

  /** The live window, or null. `null` is the whole of "not blanked": there is no hidden frame, no
   *  retained surface and no state to get out of step, so the unblanked case cannot be wrong on
   *  screen. It is also what makes a saver that has never fired cost one file read a second. */
  let live = null;

  /** `keys` as it read at the moment of blanking, and re-read for as long as the grace lasts. The
   *  dismissal test is against THIS and not against the timeout: `idlems` is a clock and `keys` is a
   *  count, and a count that has moved is a reader who PRESSED something, with no threshold to be
   *  near the edge of. */
  let keysAtBlank = 0;

  /** When the live blank went up, by `performance.now()`. The grace is measured from here and not
   *  from a frame count, because `FRAME_MS` is a nominal interval the loop refreshes at or later —
   *  `makeRates`' rule in `src/bin/top.mjs`, where the nominal figure over-reports by exactly the
   *  slip. A grace counted in frames would be a different second on a loaded machine. */
  let blankedAt = 0;

  /**
   * The input count at which blanking is held off, or -1 for no hold.
   *
   * It exists because coming down does not reset the idle clock. The clock is the KERNEL's and only
   * a reader moves it, so a saver that took itself down while the desktop was still idle meets the
   * same `idleMs >= blankAfter` on the very next iteration and blanks again — a `win_create`,
   * `win_set`, `win_surface` and `win_destroy` every frame interval, for ever, with one line of
   * stderr behind it. The reachable cause is a refused surface: `win_surface` answers -ENOMEM
   * against the budget or -EINVAL for a box no window may have, and both are permanent for that box
   * rather than for the session — a window closing elsewhere frees the budget.
   *
   * So the hold is keyed on the count and not on A TIMER. "Wait until a reader does something" is
   * exactly the condition under which the desktop may have changed shape, and it is the same
   * monotonic reading the dismissal test uses rather than a second mechanism. A timer would be a
   * number to justify; this one needs none.
   */
  let holdUntilInputs = -1;

  /** The exit code a failure settles on. 0 for a session that ran and ended, non-zero for one
   *  that could not do the one thing it exists for. Declared here so every `break` in the loop
   *  below settles ONE code rather than each path inventing its own — which is how the `-n`
   *  failure exited 4 and the identical in-loop failure exited 0. */
  let failed = 0;

  const unblank = (why, { hold = false } = {}) => {
    if (!live) return;
    env.win.destroy(live.fd);
    live = null;
    account.wakes += 1;
    account.why = why;
    if (hold) {
      holdUntilInputs = account.lastInputs | 0;
      account.holds = (account.holds | 0) + 1;
    }
  };

  const blank = () => {
    /* A FULL-screen box is asked for and the role is what grants it. The geometry here is a request
     * the page overrides: `Win.boxForState` answers the whole surface for `WROLE_SCREENSAVER`
     * whatever was asked, so these numbers only have to be large enough not to be refused, and the
     * REAL box arrives as the first `WEV_CLIENT`. A program cannot ask how big the screen is --
     * there is no such call, by design -- so this is the two-phase start `src/bin/control.mjs` and
     * `src/bin/img.mjs` both make for the ratio. */
    const made = env.win.create({ title: NAME, w: 640, h: 480, x: 0, y: 0 });
    if (typeof made === "number") {
      account.why = `win_create: ${std.errnoName(made)}`;
      return false;
    }
    const role = env.win.setRole(made.fd, WROLE_SCREENSAVER);
    if (role < 0) {
      /* the window goes with the refusal. Without the role this is an ordinary 640x480 frame with a
       * caption and a close box, sitting in the middle of the desktop drawing coloured lines -- and
       * -EBUSY is the reachable case: a second `screensaver` was already running. A frame left
       * behind there is worse than no saver, because it looks like one that half worked. */
      env.win.destroy(made.fd);
      account.why = `win_set ROLE: ${std.errnoName(role)}`;
      return false;
    }
    live = { fd: made.fd, win: made.win, shapes: null, scale: 1, wCss: 0, hCss: 0 };
    account.win = made.win;
    account.fd = made.fd;
    account.blanks += 1;
    blankedAt = performance.now();
    /* The mark is re-read here and never carried in from the reading that decided to blank, and the
     * gap between those two is a real dismissal. `-n` is the measured case: a reader types
     * `screensaver -n`, the program reads `/proc/idle` once at startup and blanks at once — and the
     * Enter key release of that very command lands at the kernel some tens of milliseconds later,
     * after the startup read and before the loop's first. Carried in, the mark is then one behind,
     * the first loop iteration sees the count move and unblanks with "a reader came back", and
     * nothing blanks again for the full timeout. Neither harness could see it: `www/m38.html`
     * spawns programmatically and `bench/m38-screensaver/firefox-saver.py` presses through
     * `input.performActions`, whose down and up land inside a millisecond of each other — a human's
     * release is the slow one.
     *
     * THAT DEFECT IS NOW GUARDED TWICE AND BOTH GUARDS ARE KEPT. `keys` does not count a release at
     * all, so the measured case above cannot recur through a release; the grace covers the ones
     * nobody has measured. Neither implies the other — a release is one event a blank provokes, and
     * the grace is about all of them — so removing either on the strength of the other is removing a
     * guard on the evidence of a different guard. */
    const mark = readIdle(env);
    account.idleReads += 1;
    if (mark.why) {
      account.idleRefusals += 1;
      keysAtBlank = account.lastKeys | 0;
    } else {
      keysAtBlank = mark.keys;
      account.lastKeys = mark.keys;
      account.lastInputs = mark.inputs;
    }
    return true;
  };

  /** Draw one frame, if the client box has arrived. Before it has there is nothing honest to draw:
   *  the surface is the one the first `WEV_CLIENT` sized, and the `.is-screensaver` body is black
   *  underneath, so the window is a black rectangle for those few milliseconds rather than a white
   *  flash. */
  const frame = () => {
    if (!live || !live.shapes) return;
    step(live.shapes, live.wCss, live.hCss);
    const rc = env.win.draw(live.fd, paintOps(live.shapes, live.scale));
    account.frames += 1;
    /* -EINTR IS A SIGNAL AND NOT A REFUSAL, and arming SIGUSR1 is what put it on this path -- on
     * SIG_DFL the signal was discarded and `win_draw` never saw one. `syscall`'s entry check returns
     * -EINTR without issuing the call, so the batch was never sent: one frame of a 20 fps saver,
     * which nobody sees. Counted as a signal, reloaded, and NOT warned about -- the form before this
     * printed `screensaver: win_draw: EINTR` to stderr and counted a `drawRefused` every time a
     * reader changed the colour scheme, on a saver that was working. Found by a critic. */
    if (rc === -EINTR) {
      account.drawInterrupted = (account.drawInterrupted | 0) + 1;
      reloadTimings();
      return;
    }
    if (rc < 0) {
      account.drawRefused += 1;
      /* Reported once and the loop goes on. A refused batch is one frame nobody saw, and a saver
       * that exited on it would leave a black full-screen window with no process behind it -- the
       * frame outlives the draw, not the other way round. */
      if (account.drawRefused === 1) {
        std.warn(env, `${NAME}: win_draw: ${std.errnoName(rc)}\n`);
      }
      return;
    }
    account.draws += 1;
  };

  /** Drain the window's queue. Returns false if the window is gone. The events are not the
   *  DISMISSAL -- see the header -- but they must be read, or `staleMs` grows and the shell
   *  captions this process Not Responding over a window it is repainting twenty times a second. */
  const drain = () => {
    if (!live) return true;
    const evs = env.win.read(live.fd);
    if (typeof evs === "number") {
      if (evs === -EHOSTGONE) {
        env.fs.close(live.fd);
        live = null;
        account.wakes += 1;
        account.why = "the window went";
        return false;
      }
      return true;
    }
    for (const ev of evs) {
      account.events += 1;
      if (ev.type === WEV_CLIENT) {
        account.clients += 1;
        const got = std.resurface(env, live.fd, ev);
        if (!got.ok) {
          /* A refused surface is the end of this blank and not of this program. -ENOMEM is the
           * surface budget and -EINVAL a box no window may have; both are permanent for this box,
           * so retrying every frame would spend a syscall a frame to be refused again.
           *
           * And the blank is held off until A reader moves, which is the half the first version of
           * this branch got wrong. It said "the next timeout tries afresh" — but coming down does
           * not reset the idle clock, so there IS no next timeout: the very next iteration meets
           * the same `idleMs >= blankAfter` and blanks again, forever, at one create/destroy pair
           * and one line of stderr per frame interval. `holdUntilInputs` carries the reason it is
           * keyed on the count. The warning is said ONCE for the same reason. */
          if ((account.surfaceRefusals | 0) === 0) {
            std.warn(env, `${NAME}: win_surface ${got.w}x${got.h}: `
              + `${std.errnoName(got.errno)}\n`);
          }
          account.surfaceRefusals = (account.surfaceRefusals | 0) + 1;
          unblank(`win_surface: ${std.errnoName(got.errno)}`, { hold: true });
          return false;
        }
        account.surfaces += 1;
        const isFirstBox = live.shapes === null;
        live.scale = got.dpr;
        live.wCss = got.wCss;
        live.hCss = got.hCss;
        /* The figures survive A RESIZE and are not rebuilt from it. `makeShapes` runs once, on the
         * first box; a later `WEV_CLIENT` only moves the walls, and `step` clamps whatever is now
         * outside them. Rebuilding would restart the picture every time the browser window changed
         * by a pixel. */
        if (isFirstBox) live.shapes = makeShapes(got.wCss, got.hCss, rngFrom(seed));
        continue;
      }
      /* A close request is honoured, even though no frame of this window draws an X: `win_close` has
       * other routes -- End Process on the frame, a jump list, a shell that is taking the desktop
       * down -- and a saver that ignored one would be a full-screen window refusing to go away. */
      if (ev.type === WEV_CLOSE) {
        unblank("the window was asked to close");
        return false;
      }
      if (ev.type === WEV_DESTROYED) {
        env.fs.close(live.fd);
        live = null;
        account.wakes += 1;
        account.why = "the window was destroyed";
        return false;
      }
    }
    return true;
  };

  /**
   * Re-read the timings because a signal said to, and report whether anything moved.
   *
   * THE LIVE BLANK IS LEFT ALONE. A shortened timeout cannot retroactively blank a screen that is
   * already blank, and a changed grace must not re-arm one the reader has already waited out — so
   * `blankedAt` is never touched here. What a signal changes is the NEXT blank, which is the only
   * thing a stored preference can honestly mean.
   */
  const reloadTimings = () => {
    const got = applyTimings();
    account.blankAfterMs = blankAfter;
    account.wakeAfterMs = wakeAfter;
    account.timingsWhy = got.why;
    account.timingsFromFile = got.fromFile;
    if (got.moved) account.timingReloads = (account.timingReloads | 0) + 1;
    return got.moved;
  };

  account.lastInputs = first.inputs;
  account.lastKeys = first.keys;
  if (atOnce && !blank()) return { exit: 4, ...account };

  for (;;) {
    if (ceiling > 0 && performance.now() - t0 > ceiling) {
      account.why = `ceiling ${ceiling} ms reached`;
      break;
    }

    const idle = readIdle(env);
    account.idleReads += 1;
    /* THE THIRD RELOAD SITE, and the one that is not a park. `readIdle` retries its own -EINTR and
     * the entry check has already cleared the bit, so a signal raised while this process was
     * computing is consumed there and reaches neither of the two parks below. Without this a retime
     * raised in that window is dropped for ever. `readIdle`'s docstring carries the mechanism. */
    if (idle.interrupted) reloadTimings();
    if (idle.why) {
      /* A counter that stopped answering takes the saver down. It is the only thing that can
       * dismiss one, so a blank held over an unreadable counter is a blank nothing can end. Counted
       * and said once, then the loop keeps trying: `/proc` is regenerated per read, so a transient
       * refusal is a thing that can pass. */
      account.idleRefusals += 1;
      if (account.idleRefusals === 1) std.warn(env, `${NAME}: ${idle.why}\n`);
      unblank(idle.why);
    } else {
      account.lastInputs = idle.inputs;
      account.lastKeys = idle.keys;
      account.idleMs = idle.idleMs;
      if (live) {
        /* THE PRESS COUNT, AND NOT THE CLOCK, AND NOT THE INPUT COUNT.
         *
         * Not the clock: `keys` moving means a reader pressed something SINCE this blanked, which is
         * exact, where `idleMs < blankAfter` is the same claim through a threshold the reading sits
         * near by construction -- the saver came up the moment it was crossed. The clock is still
         * read, because a count alone cannot say how long.
         *
         * Not `inputs`: that counts a buttonless MOVE, so a mouse nudged on a desk takes the saver
         * down, as does a pointer crossing the window the blank itself put under the cursor. The
         * owner asked for a key press or a mouse button press and `keys` is exactly that set
         * (constraint 471). `inputs` is still read, for the surface-refusal hold below, which asks a
         * different question -- "has anything changed that might make a refused box legal" -- and
         * for which a move IS evidence. */
        const graceLeft = wakeAfter - (performance.now() - blankedAt);
        if (graceLeft > 0) {
          /* INSIDE THE GRACE THE MARK MOVES WITH THE READING, so a press here is forgotten rather
           * than queued -- `WAKE_AFTER_MS` carries why. Counted both ways: `graceFrames` is how long
           * the grace lasted and `pressesForgiven` how many presses it actually declined, because a
           * grace nobody tested is indistinguishable from a grace of zero in every other reading. */
          account.graceFrames = (account.graceFrames | 0) + 1;
          if (idle.keys !== keysAtBlank) {
            account.pressesForgiven = (account.pressesForgiven | 0) + (idle.keys - keysAtBlank);
            keysAtBlank = idle.keys;
          }
        } else if (idle.keys !== keysAtBlank) {
          unblank("a reader pressed something");
        }
      } else if (holdUntilInputs >= 0 && idle.inputs === holdUntilInputs) {
        /* held off until A reader moves. See `holdUntilInputs`: a blank that ended for a reason
         * other than a reader leaves the idle clock where it was, so without this the next
         * iteration blanks again on the same reading. */
        account.heldFrames = (account.heldFrames | 0) + 1;
      } else if (idle.idleMs >= blankAfter) {
        holdUntilInputs = -1;
        if (!blank()) {
          /* A failed blank is fatal and not A RETRY. Both reachable refusals are permanent --
           * -EMFILE on the window table, -EBUSY for a second saver -- so a loop would ask once a
           * second for ever and nothing would ever appear.
           *
           * And it exits non-ZERO, by the same `exit` the `-n` path uses. The first version broke
           * into the normal epilogue and returned `{exit: 0, why: "could not blank"}`, so a caller
           * reading `$?` after a saver that never appeared — -EMFILE on the window table, -EBUSY
           * for a second one — was told it had succeeded. */
          account.why = account.why || "could not blank";
          failed = 4;
          break;
        }
      }
    }

    if (live) {
      frame();
      /* One primitive for the frame delay and the wake. `poll` returns early when the window has
       * something to say and after `FRAME_MS` when it does not, so a pointer on the saver is read
       * within a frame without a second timer -- and a parked `poll` is an idle park (constraint
       * 46), so a blanked desktop is not a spinning one.
       *
       * NOT WRAPPED IN `unInterrupted`, AND THAT IS THE WHOLE MECHANISM BY WHICH A TIMING CHANGE
       * ARRIVES -- `src/bin/control.mjs` and `src/bin/editor.mjs` carry the full argument. A pending
       * signal answers -EINTR WITHOUT ISSUING THE CALL and clears the bit, so a retry makes the
       * second poll succeed and this loop never learns a signal arrived. It was wrapped, and the
       * -EINTR broke the loop with "interrupted": a control panel press would have taken the running
       * saver DOWN rather than retiming it. */
      const r = env.tty.poll([{ fd: live.fd, events: POLLIN }], FRAME_MS);
      if (typeof r === "number") {
        if (r === -EINTR) { reloadTimings(); continue; }
        account.why = `poll: ${std.errnoName(r)}`;
        break;
      }
      if (r.nready > 0 && !drain()) continue;
    } else {
      /* `clock_nanosleep` AND NOT A `poll` with no fds, because there is no fd to poll: an unblanked
       * saver holds nothing. It parks in `Atomics.wait` with a finite re-arm, so this process stays
       * killable and costs no CPU between reads (`src/bin/sleep.mjs`, constraint 46). */
      const sr = env.proc.nanosleep(IDLE_POLL_MS * 1000000);
      if (sr === -EINTR) { reloadTimings(); continue; }
      if (sr < 0) {
        account.why = `clock_nanosleep: ${std.errnoName(sr)}`;
        break;
      }
    }
  }

  if (live) env.win.destroy(live.fd);
  account.ms = Math.round(performance.now() - t0);
  std.say(env, `${NAME}: ${account.why || "done"}. ${account.blanks} blank(s), `
    + `${account.frames} frame(s), ${account.wakes} wake(s)\n`);
  return { exit: failed, ...account };
}
