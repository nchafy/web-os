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
//   screensaver              wait for X11's own 600 s (xset(1)) and then blank
//   screensaver -t 20        ...after twenty seconds instead
//   screensaver -n           blank at once, which is Windows 7's Preview button
//   screensaver -c 60000     give up after a minute, so a harness run ends
//
// what dismisses it is `/proc/idle` falling and not an event this window saw, and the difference
// matters: a KEY goes to the focused window, which is whatever the reader was last in, so a saver
// watching only its own queue would be dismissed by a click and never by a keystroke. The window's
// events are read all the same -- an unread queue grows `staleMs` and the shell captions the
// process Not Responding (`Window.sample`, `src/kernel/wins.mjs`) -- but the counter is the
// authority.

import {
  POLLIN, EINTR, EHOSTGONE,
  WROLE_SCREENSAVER, WEV_CLIENT, WEV_CLOSE, WEV_DESTROYED,
  DL_CLEAR, DL_LINE,
  IDLE_PATH, parseIdleText,
} from "/src/abi.mjs";

const NAME = "screensaver";

/**
 * How long A desktop waits, in milliseconds. X11's own default, which `xset(1)` documents as
 * `s 600` -- ten minutes. Cited and not measured, which is `src/wm/touch.mjs`' rule for the same
 * class of number: a figure measured on this machine would be this machine's patience and not a
 * reader's. `-t` is the override and `src/doc/screensaver.txt` leads with it, because ten minutes is
 * a long time to sit still to see whether a feature works.
 */
const BLANK_AFTER_MS = 600000;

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
 * Read `/proc/idle`. `{idleMs, inputs, why}`, with `why` non-empty for anything that went wrong.
 *
 * A refusal is never turned into an idle reading. Every failure path here keeps `idleMs: 0`, which
 * means this program does nothing -- a saver that blanked because it could not read the counter
 * would blank a desktop somebody is using. `parseIdleText` holds the same polarity for the same
 * reason (`src/abi.mjs`), so the two halves agree about which direction is safe.
 */
function readIdle(env) {
  const text = env.std.unInterrupted(() => env.std.readFileText(env, IDLE_PATH));
  if (typeof text === "number") {
    return { idleMs: 0, inputs: 0, why: `${IDLE_PATH}: ${env.std.errnoName(text)}` };
  }
  return parseIdleText(text);
}

export function run(env) {
  const std = env.std;
  const argv = (env.argv || []).map(String);
  const { flags, bad, why: badWhy } = std.getopt(argv.slice(1), "t:c:s:n");
  if (bad) return std.complain(env, NAME, bad, badWhy, std.EXIT_USAGE);

  const seconds = flags.t === undefined ? null : std.wholeNumber(flags.t);
  if (flags.t !== undefined && (seconds === null || seconds < 1)) {
    return std.complain(env, NAME, `-t ${flags.t}`, "wants a whole number of seconds, 1 or more",
      std.EXIT_USAGE);
  }
  const blankAfter = seconds === null ? BLANK_AFTER_MS : seconds * 1000;
  const ceiling = flags.c === undefined ? 0 : std.wholeNumber(flags.c);
  if (flags.c !== undefined && (ceiling === null || ceiling <= 0)) {
    return std.complain(env, NAME, `-c ${flags.c}`, "wants a positive number of ms",
      std.EXIT_USAGE);
  }
  const seed = flags.s === undefined ? null : std.wholeNumber(flags.s);
  if (flags.s !== undefined && seed === null) {
    return std.complain(env, NAME, `-s ${flags.s}`, "wants a whole number", std.EXIT_USAGE);
  }
  /** `-n`: blank at once rather than waiting, which is Windows 7's Preview. The idle counter still
   *  dismisses it, so this changes when it STARTS and nothing about how it ends. */
  const atOnce = flags.n === true;

  const t0 = performance.now();
  const account = {
    program: NAME, doc: std.docPathFor(NAME),
    blankAfterMs: blankAfter, frameMs: FRAME_MS, opsPerFrame: OPS_PER_FRAME,
    blanks: 0, wakes: 0, frames: 0, idleReads: 0, idleRefusals: 0,
    draws: 0, drawRefused: 0, events: 0, clients: 0, surfaces: 0,
    /* the last reading of each field, declared here rather than assigned into the object later, so
     * `--only m38`'s labels read the same shape over a run that never blanked as over one that did.
     * An absent key and a zero are different claims (constraints 353, 354) and a harness comparing
     * `account.idleMs` to a bound cannot tell `undefined` from "nobody has touched it". */
    idleMs: 0, lastInputs: 0, surfaceRefusals: 0, holds: 0, heldFrames: 0,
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

  /** `inputs` as it read at the moment of blanking. The dismissal test is against THIS and not
   *  against the timeout: `idlems` is a clock and `inputs` is a count, and a count that has moved is
   *  a reader who did something, with no threshold to be near the edge of. */
  let inputsAtBlank = 0;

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
     * `src/bin/imgview.mjs` both make for the ratio. */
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
    /* The mark is re-read here and never carried in from the reading that decided to blank, and the
     * gap between those two is a real dismissal. `-n` is the measured case: a reader types
     * `screensaver -n`, the program reads `/proc/idle` once at startup and blanks at once — and the
     * Enter key release of that very command lands at the kernel some tens of milliseconds later,
     * after the startup read and before the loop's first. Carried in, `inputsAtBlank` is then one
     * behind, the first loop iteration sees the count move and unblanks with "a reader came back",
     * and nothing blanks again for the full timeout. Neither harness could see it: `www/m38.html`
     * spawns programmatically and `bench/m38-screensaver/firefox-saver.py` presses through
     * `input.performActions`, whose down and up land inside a millisecond of each other — a human's
     * release is the slow one. */
    const mark = readIdle(env);
    account.idleReads += 1;
    if (mark.why) {
      account.idleRefusals += 1;
      inputsAtBlank = account.lastInputs | 0;
    } else {
      inputsAtBlank = mark.inputs;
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

  account.lastInputs = first.inputs;
  if (atOnce && !blank()) return { exit: 4, ...account };

  for (;;) {
    if (ceiling > 0 && performance.now() - t0 > ceiling) {
      account.why = `ceiling ${ceiling} ms reached`;
      break;
    }

    const idle = readIdle(env);
    account.idleReads += 1;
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
      account.idleMs = idle.idleMs;
      if (live) {
        /* the count and not the clock. `inputs` moving means a reader did something SINCE this
         * blanked, which is exact; `idleMs < blankAfter` is the same claim through a threshold the
         * reading sits near by construction -- the saver came up the moment it was crossed. The
         * clock is still read, because `inputs` alone cannot say how long. */
        if (idle.inputs !== inputsAtBlank) unblank("a reader came back");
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
       * 46), so a blanked desktop is not a spinning one. */
      const r = std.unInterrupted(
        () => env.tty.poll([{ fd: live.fd, events: POLLIN }], FRAME_MS));
      if (typeof r === "number") {
        if (r === -EINTR) { account.why = "interrupted"; break; }
        account.why = `poll: ${std.errnoName(r)}`;
        break;
      }
      if (r.nready > 0 && !drain()) continue;
    } else {
      /* `clock_nanosleep` AND NOT A `poll` with no fds, because there is no fd to poll: an unblanked
       * saver holds nothing. It parks in `Atomics.wait` with a finite re-arm, so this process stays
       * killable and costs no CPU between reads (`src/bin/sleep.mjs`, constraint 46). */
      const sr = env.proc.nanosleep(IDLE_POLL_MS * 1000000);
      if (sr < 0 && sr !== -EINTR) {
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
