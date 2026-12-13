// `fbtest`: how fast can a process put a whole frame of its own pixels on a surface.
//
// The contract this program is written against is in src/bin/true.mjs.
//
// The question. `DL_BLIT` is the only route from a process's bytes to a surface's pixels: every
// other op draws a shape the kernel describes, so a software renderer — a game, a video decoder, a
// terminal that scrolls by memmove — can reach the screen only as a bitmap payload. Nothing has
// measured what that costs per frame, so nothing can say whether a 320x200 program at 35 fps is
// possible here or off by an order of magnitude. This program is that measurement, shaped so the
// two halves can be told apart: the time spent generating pixels, and the time spent handing them
// over. Only the second half belongs to this system. The first is whatever renderer a reader
// brings, and the generator here is deliberately cheap so it does not hide the channel behind
// itself.
//
// Four strips, and the arithmetic that chooses them. A 320x200 RGBA frame is 256,008 payload bytes:
// `encodeBitmap`'s 8-byte header and 256,000 of pixels. Three ceilings decide what one frame may
// be.
//
//   `MAX_INLINE` (65,404) is one syscall's byte region. `dataobjSet` splits a payload above it into
//   a replacing first chunk and `DOBJ_F_APPEND` chunks after (src/libos/syscall.mjs), so a
//   256,008-byte object is four syscalls however it is written — the frame does not fit in fewer.
//   An append reallocates and recopies the whole held payload each time (`DataMgr.set`,
//   src/kernel/dataobj.mjs), so one whole-frame object copies 0 + 65,404 + 130,808 + 196,212 =
//   392,424 bytes beyond the payload itself. That total is quadratic in the chunk count.
//   `DOBJ_MAX_BYTES` (1,048,576) sits far above a frame this size and does not bind.
//   `DOBJ_CAP` (32) bounds how many long-lived objects one process may hold, which puts a ceiling
//   on the strip count.
//
// Four strips of 320x50 is the shape where those stop fighting. Each strip is 64,008 bytes, under
// `MAX_INLINE`, so each is one syscall with no append and no recopy; and four of them is the
// four-syscall floor the frame's size already imposed. One `win_draw` carries all four
// `encodeBlit` ops, because a display list is one syscall per batch and not per op. Five syscalls
// per frame, and the arithmetic says no shape does better.
//
// The objects are created once and rewritten in place. `DataMgr.set` with `flags = 0` replaces a
// format's bytes, and an object is sealed only by publication — `toClipboard`, `beginDrag`, the
// drop path — which `DL_BLIT` validation never does (src/kernel/calls.mjs). So the loop below
// creates no object and closes no fd. A per-frame `dataobj_create` would be four more syscalls and
// four more allocations for nothing.
//
// There is no `DL_CLEAR`. The strips tile the surface exactly, so a clear would be an op that
// paints nothing a reader could see.
//
// Everything this program does to the system it does through a syscall: `win_create`,
// `win_surface`, `dataobj_create`, `dataobj_set`, `win_draw`, `clock_nanosleep`, `open`, `read`,
// `close`, `write`. No canvas, no `OffscreenCanvas`, no `putImageData`, no `fetch`, no DOM. The one
// host binding it touches is `performance.now()`, and the reason is stated at CLOCK below.
//
// Two numbers a process cannot have, and what it reads instead. `Surface.blits` and
// `Surface.blitsUnbacked` (src/wm/surface.mjs) separate "the payload channel dropped the frame"
// from "the program drew nothing", and they live in the page. No syscall reports them — the table
// in `src/abi.mjs` has no stats call — so this program cannot read them, and it says so on stdout
// rather than printing a zero a reader would take for a measurement.
// `bench/m33-fb/probe.mjs` drives a real `Surface` and reads them there. What this program can read
// through the channel is `/proc/<pid>/status`, where the kernel publishes its own service time and
// its own call and reply counts for this process: see `kernelOf` below.
//
// The window is left up with the last frame on it, on `paint -t`'s precedent: a proof that asserts
// on pixels needs them still to be there when it looks, and the page tears the kernel down.
//
//   fbtest             120 frames paced at 28 ms, four strips
//   fbtest -n 600      how many frames to draw
//   fbtest -f 0        pacing off, which draws flat out and is the channel's own ceiling
//   fbtest -f 28       the target frame interval in ms. 28 is the smallest whole millisecond at or
//                      above 35 fps (35.71), and `clock_nanosleep` truncates to whole milliseconds
//                      (src/kernel/calls.mjs), so 29 would be 34.48 fps with no step between them.
//   fbtest -s 1        strips. 4 is the shape argued above; 1 and 2 are the controls that pay the
//                      append recopy, and any divisor of 200 up to `DOBJ_CAP` is accepted so the
//                      curve can be measured rather than asserted.

import {
  DOBJ_BITMAP, DOBJ_CAP, DOBJ_MAX_BYTES, MAX_INLINE, BITMAP_HEADER, EINTR,
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EHOSTGONE,
  encodeBitmap, encodeBlit,
} from "/src/abi.mjs";

const NAME = "fbtest";

/** The frame, in device pixels, which is the unit `win_surface` takes. 320x200 is mode 13h's
 *  resolution, and that is the resolution the question is about. */
export const W = 320;
export const H = 200;

/** The default shape, argued in the header. */
export const STRIPS_DEFAULT = 4;

/** Paced at 35.71 fps. See `-f` above for why there is no step between this and 34.48. */
export const INTERVAL_MS_DEFAULT = 28;

export const FRAMES_DEFAULT = 120;

/** The wall-clock ceiling on the whole run, frames and hold together, matching `winopen`'s `-c`
 *  and `paint`'s `CEILING_MS`. It exists because The frames are not the lifetime: this program
 *  draws a finite number of them and then holds its window up with the last one on it, and a hold
 *  with no ceiling is a process a reader cannot get rid of. `www/shell.mjs` stages this row with
 *  the live ceiling, and `check_landing`'s "every staged program is given the live ceiling" reads
 *  the argv the arrow returns — a row that converted the ceiling into a frame count satisfied the
 *  intent and not the clause, which is what made that check red. */
export const CEILING_MS = 300000;

/** How long a hold poll parks for. The hold has nothing to do between events, so this only bounds
 *  how late the ceiling can be noticed. */
const POLL_MS = 250;

/** The window, in CSS px. Larger than the surface on purpose: the page stretches the backing store
 *  to the frame, so a surface pixel is visibly not a device pixel. */
const WIN_W = 640;
const WIN_H = 480;

/** How much of `/proc/<pid>/status` is read. The file is a few hundred bytes of `key:\tvalue` and a
 *  cap keeps a process that holds only integers from slurping an unbounded synth file. */
const STATUS_MAX = 4096;

/**
 * The generator, and the one definition of what frame `n` looks like. `bench/m33-fb/probe.mjs`
 * calls this to derive the pixels it expects on the surface, so a probe and a program cannot drift
 * into agreeing about a picture neither draws.
 *
 * The pixels are written into `buf` at `BITMAP_HEADER`, so the caller's buffer stays a whole
 * bitmap payload whose header `encodeBitmap` wrote once and nothing touches again.
 *
 * Each of x, y and the frame number moves a different channel, so a transposed, mirrored, offset or
 * frozen frame cannot pass for a correct one. The arithmetic is the cheapest thing that is still
 * per-pixel, because this file measures the channel and a costlier generator would hide it.
 */
export function fillStrip(buf, y0, rows, frame) {
  const t = frame | 0;
  let o = BITMAP_HEADER;
  for (let dy = 0; dy < rows; dy += 1) {
    const y = y0 + dy;
    const g = (y * 2 - t) & 0xff;
    for (let x = 0; x < W; x += 1) {
      buf[o] = (x * 2 + t) & 0xff;
      buf[o + 1] = g;
      buf[o + 2] = ((x ^ y) + t) & 0xff;
      buf[o + 3] = 255;
      o += 4;
    }
  }
}

/**
 * The shape `n` strips implies, derived so no figure in this file is written twice. `chunks` is how
 * many syscalls one `dataobjSet` of a strip costs, since `src/libos/syscall.mjs` splits at
 * `MAX_INLINE`; `appendCopy` is the bytes `DataMgr.set` recopies getting there, which is the cost
 * the four-strip shape exists to make zero.
 */
export function shapeOf(strips) {
  const rows = H / strips;
  const bytes = BITMAP_HEADER + W * rows * 4;
  const chunks = Math.ceil(bytes / MAX_INLINE);
  let appendCopy = 0;
  for (let i = 1; i < chunks; i += 1) appendCopy += i * MAX_INLINE;
  return {
    strips,
    rows,
    bytes,
    chunks,
    appendCopy: appendCopy * strips,
    frameBytes: bytes * strips,
    // The floor this program claims: one set per strip, each possibly chunked, and one draw.
    syscallsPerFrame: chunks * strips + 1,
  };
}

/** A strip count this program will accept, or the reason it will not. It must divide the frame,
 *  since a remainder row is a row nothing blits; fit `DOBJ_CAP`, since the objects are long-lived;
 *  and leave a payload one object can hold. */
export function stripsError(strips) {
  if (strips === null || strips < 1) return "not a positive whole number of strips";
  if (H % strips !== 0) return `does not divide ${H} rows`;
  if (strips > DOBJ_CAP) return `more than DOBJ_CAP (${DOBJ_CAP}) long-lived objects`;
  if (shapeOf(strips).bytes > DOBJ_MAX_BYTES) {
    return `a strip past DOBJ_MAX_BYTES (${DOBJ_MAX_BYTES})`;
  }
  return null;
}

/**
 * The kernel's own account of this process, through the syscall channel and nothing else:
 * `open`, `read`, `close` on `/proc/<pid>/status`.
 *
 * `kernelms` is the time the kernel spent on this process's calls (`Slot.serviceMs`,
 * src/kernel/procfs.mjs), and `calls` and `replies` are its count of them. Two of the three numbers
 * this program would otherwise take from a host clock are therefore available through the ABI, and
 * the difference between `calls` and the libos histogram's count is a disagreement worth seeing
 * rather than a figure to pick between.
 *
 * Returns the parsed fields, or a negative errno, which is what a boot with no `/proc` gives. A
 * caller reports the errno by name instead of printing a zero.
 */
export function kernelOf(env, pid) {
  const text = env.std.readFileText(env, `/proc/${pid}/status`, STATUS_MAX);
  if (typeof text === "number") return text;
  const out = {};
  for (const line of text.split("\n")) {
    const tab = line.indexOf("\t");
    if (tab < 0) continue;
    out[line.slice(0, tab).replace(/:$/, "")] = line.slice(tab + 1);
  }
  return {
    kernelMs: Number(out.kernelms),
    calls: Number(out.calls),
    replies: Number(out.replies),
    errors: Number(out.errors),
    writeBytes: Number(out.writebytes),
  };
}

/** The p-th percentile of `sorted`, by nearest rank. A p95 over 20 samples is the 19th; over 2 it
 *  is the 2nd, which is the maximum, and that is the honest answer for a sample that small. */
function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[i];
}

const round = (x, places = 2) => {
  const f = 10 ** places;
  return Math.round(x * f) / f;
};

/* CLOCK. `performance.now()` below is the one binding this program uses that is not a syscall,
 * and it is used because this ABI has no clock call: `src/abi.mjs`'s table has `clock_nanosleep`
 * and nothing that reports a time.
 *
 * It survives the realm strip, measured rather than assumed: `TARGETS` in src/libos/lockdown.mjs
 * is eleven rows and none of them is `performance`, and `lockdown()` removes nothing that is not a
 * row. So the binding a process realm is left with is this one. `src/libos/syscall.mjs:41` reads
 * the same global for its own histogram and `src/bin/paint.mjs:159` for its ceiling, which makes
 * it the established in-realm clock rather than a reach around the channel.
 *
 * Only differences are read, never an instant. `src/abi.mjs:239` records that `timeOrigin` differs
 * per agent, so a `performance.now()` value means nothing outside the agent that took it; every
 * figure below is one subtraction inside this process.
 *
 * What depends on it is named: the wall-clock elapsed time, the frame percentiles, and the split
 * between fill and call time. The syscall count and the kernel's own service time come from
 * `env.samples()` and `/proc/<pid>/status` instead. A `clock_gettime` row would make the whole
 * measurement internal to the ABI; adding one is a decision this program does not make. */

export async function run(env) {
  const std = env.std;
  const got = std.getopt((env.argv || []).slice(1), "n:f:s:c:");
  if (got.bad) {
    return { exit: std.complain(env, NAME, got.bad, got.why, std.EXIT_USAGE) };
  }
  if (got.operands.length) {
    return {
      exit: std.complain(env, NAME, got.operands[0], "fbtest takes no operands", std.EXIT_USAGE),
    };
  }

  const frames = got.flags.n === undefined ? FRAMES_DEFAULT : std.wholeNumber(got.flags.n);
  if (frames === null || frames < 1) {
    return { exit: std.complain(env, NAME, got.flags.n, "not a frame count", std.EXIT_USAGE) };
  }
  /* Zero turns pacing off rather than asking for a zero-millisecond sleep: `clock_nanosleep` with
   * 0 ns is answered on the next macrotask, so a loop that asked for it would pay a round trip per
   * frame to park for no time at all. */
  const interval = got.flags.f === undefined
    ? INTERVAL_MS_DEFAULT
    : std.wholeNumber(got.flags.f);
  if (interval === null) {
    return {
      exit: std.complain(env, NAME, got.flags.f, "not a frame interval in ms", std.EXIT_USAGE),
    };
  }
  const strips = got.flags.s === undefined ? STRIPS_DEFAULT : std.wholeNumber(got.flags.s);
  const badStrips = stripsError(strips);
  if (badStrips) {
    return { exit: std.complain(env, NAME, got.flags.s, badStrips, std.EXIT_USAGE) };
  }
  const ceiling = got.flags.c === undefined ? CEILING_MS : std.wholeNumber(got.flags.c);
  if (ceiling === null || ceiling <= 0) {
    return {
      exit: std.complain(env, NAME, `-c ${got.flags.c}`, "wants a positive number of ms",
                         std.EXIT_USAGE),
    };
  }

  const shape = shapeOf(strips);
  const account = {
    w: W, h: H, ...shape, frames: 0, want: frames, interval,
    ms: 0, fps: 0, meanMs: 0, p95Ms: 0, maxMs: 0, fillMs: 0, callMs: 0, sleepMs: 0,
    /* The ceiling's three fields are separate from the frame figures on purpose. `heldMs` is time
     * this program spent drawing nothing, so folding it into `ms` would divide the frame count by
     * a window that includes the hold and report an fps no frame ran at. */
    /* `holdWhy` IS NOT `why`. `why` is the frame run's own summary and a clause reads it by value
     * (`bench/m33-fb/probe.mjs` §4 expects "240 frames flat out"), so a hold that reported into it
     * would rewrite a figure the report already printed. */
    ceilingMs: ceiling, ceilingHit: false, heldMs: 0, holdPolls: 0, holdWhy: "",
    lateFrames: 0, refusals: 0, syscalls: null, syscallMs: null,
    kernelMs: null, kernelCalls: null, kernelWhy: "",
    blits: null, blitsUnbacked: null,
    why: "", win: 0, fd: 0, objs: [],
  };

  const made = env.win.create({
    title: `${NAME} ${W}x${H}`, w: WIN_W, h: WIN_H,
    // Clear of the desktop's icon column: see `WIN_ORIGIN_X` in src/libos/std.mjs.
    x: std.WIN_ORIGIN_X, y: std.WIN_ORIGIN_Y,
  });
  if (typeof made === "number") {
    return { exit: 3, ...account, why: `win_create: ${std.errnoName(made)}`, errno: -made };
  }
  account.win = made.win;
  account.fd = made.fd;

  /* The surface is pinned rather than following the frame. The question is what 320x200 costs; a
   * surface that resized with the window would change the payload size mid-measurement, and the
   * number would then be about nothing. */
  const surf = env.win.surface(made.fd, W, H);
  if (surf < 0) {
    return { exit: 4, ...account, why: `win_surface: ${std.errnoName(surf)}`, errno: -surf };
  }

  /* The long-lived objects and their buffers, allocated once. `encodeBitmap` writes each header and
   * the pixel region is overwritten in place every frame, so the loop allocates nothing: a fresh
   * `encodeBitmap` per strip per frame would be 256 KB of garbage per frame, and the collector's
   * pauses would land inside the measurement. */
  const bufs = [];
  const fds = [];
  const zero = new Uint8Array(W * shape.rows * 4);
  for (let s = 0; s < strips; s += 1) {
    const obj = env.data.create([DOBJ_BITMAP]);
    if (typeof obj === "number") {
      return { exit: 5, ...account, why: `dataobj_create: ${std.errnoName(obj)}`, errno: -obj };
    }
    fds.push(obj.fd);
    bufs.push(encodeBitmap(W, shape.rows, zero));
  }
  account.objs = fds.slice();

  /* The display list is built once. Neither the fds nor the destinations change between frames, so
   * rebuilding it per frame would be the only allocation in the loop. */
  const ops = [];
  for (let s = 0; s < strips; s += 1) ops.push(encodeBlit(fds[s], 0, s * shape.rows));

  const frameMs = [];
  /* The kernel's own account, read before and after so the report is a delta rather than a total
   * that includes startup. A negative errno is carried through to the report by name.
   *
   * Read before the histogram is reset, not after. `kernelOf` is itself `open`, `read`, `close` on
   * a synth file, and a reset placed above it would put those calls inside the window the report
   * calls the loop's — which is the one figure in this file a reader is meant to divide by the
   * frame count. `bench/m33-fb/probe.mjs` §2 asserts the window is exactly `frames * 5`. */
  const kernelBefore = kernelOf(env, env.pid);
  /* The libos's own syscall histogram, if this process has one. It reaches a program on `env`
   * (src/libos/syscall.mjs); a harness that supplies its own `env` has none, and a zero printed in
   * that case would read as "no syscalls". */
  const hasSamples = typeof env.resetSamples === "function" && typeof env.samples === "function";
  if (hasSamples) env.resetSamples();

  const t0 = performance.now();
  let deadline = t0;
  for (let n = 0; n < frames; n += 1) {
    /* The ceiling binds the frame loop too, not just the hold. `-n` is a frame budget and a frame
     * has no fixed cost — `-s 1` recopies 392,424 bytes of it — so a frame count cannot bound a
     * lifetime, and a large `-n` on a slow machine would outlive the ceiling it was staged with.
     * The partial run is reported rather than discarded: `frames` against `want` says it
     * was cut. */
    if (performance.now() - t0 > ceiling) {
      account.ceilingHit = true;
      break;
    }
    const a = performance.now();
    for (let s = 0; s < strips; s += 1) fillStrip(bufs[s], s * shape.rows, shape.rows, n);
    const b = performance.now();
    for (let s = 0; s < strips; s += 1) {
      const r = env.data.set(fds[s], DOBJ_BITMAP, bufs[s]);
      if (r < 0) {
        account.refusals += 1;
        account.ms = performance.now() - t0;
        return { exit: 6, ...account, why: `dataobj_set: ${std.errnoName(r)}`, errno: -r };
      }
    }
    const r = env.win.draw(made.fd, ops);
    if (r < 0) {
      account.refusals += 1;
      account.ms = performance.now() - t0;
      return { exit: 7, ...account, why: `win_draw: ${std.errnoName(r)}`, errno: -r };
    }
    const c = performance.now();
    account.fillMs += b - a;
    account.callMs += c - b;
    frameMs.push(c - a);
    account.frames += 1;

    if (interval <= 0) continue;
    /* The pace is a deadline and not a delta. Sleeping `interval - elapsed` lets every millisecond
     * the sleep overshot accumulate, so a run reports a frame rate below the one it was asked for
     * and the shortfall is the clock's rather than the channel's. The deadline advances by exactly
     * `interval`, so a frame that ran long is absorbed by the next park instead of pushing it.
     *
     * The floor is deliberate. `clock_nanosleep` truncates to whole milliseconds, so asking for
     * 27.6 ms parks for 27 and the frame lands early; flooring here makes that this program's
     * rounding rather than a surprise from the kernel. A frame already past its deadline is counted
     * rather than slept away. */
    deadline += interval;
    const remain = deadline - performance.now();
    if (remain < 1) {
      account.lateFrames += 1;
      continue;
    }
    const sleepMs = Math.floor(remain);
    const slept = performance.now();
    const sr = await env.proc.nanosleep(sleepMs * 1000000);
    account.sleepMs += performance.now() - slept;
    /* -EINTR is a signal cutting the park short, which is a normal return and not a failure
     * (src/libos/std.mjs `unInterrupted`). The frame loop simply goes round again. */
    if (typeof sr === "number" && sr < 0 && sr !== -EINTR) {
      account.ms = performance.now() - t0;
      return { exit: 8, ...account, why: `clock_nanosleep: ${std.errnoName(sr)}`, errno: -sr };
    }
  }
  account.ms = performance.now() - t0;

  if (hasSamples) {
    const s = env.samples();
    account.syscalls = s.count;
    account.syscallMs = round(s.sum, 3);
  }
  const kernelAfter = kernelOf(env, env.pid);
  if (typeof kernelBefore === "number" || typeof kernelAfter === "number") {
    const bad = typeof kernelAfter === "number" ? kernelAfter : kernelBefore;
    account.kernelWhy = `/proc/${env.pid}/status: ${std.errnoName(bad)}`;
  } else {
    account.kernelMs = round(kernelAfter.kernelMs - kernelBefore.kernelMs, 3);
    account.kernelCalls = kernelAfter.calls - kernelBefore.calls;
  }

  account.fps = account.ms > 0 ? round((account.frames / account.ms) * 1000) : 0;
  const sorted = frameMs.slice().sort((x, y) => x - y);
  account.meanMs = round(frameMs.reduce((a, b) => a + b, 0) / (frameMs.length || 1), 3);
  account.p95Ms = round(percentile(sorted, 0.95), 3);
  account.maxMs = round(sorted[sorted.length - 1] || 0, 3);
  account.fillMs = round(account.fillMs, 3);
  account.callMs = round(account.callMs, 3);
  account.sleepMs = round(account.sleepMs, 3);
  account.ms = round(account.ms, 3);
  account.why = interval > 0
    ? `${frames} frames paced at ${interval} ms`
    : `${frames} frames flat out`;

  std.say(env, `${NAME}: ${W}x${H}, ${strips} strip${strips === 1 ? "" : "s"} of ${W}x${shape.rows}`
    + `, ${shape.bytes} B each, ${shape.frameBytes} B/frame\n`);
  std.say(env, `${NAME}: ${shape.syscallsPerFrame} syscalls/frame derived `
    + `(${shape.chunks} per set x ${strips} sets + 1 draw)`
    + `${shape.appendCopy
      ? `, ${shape.appendCopy} B/frame recopied by DOBJ_F_APPEND`
      : ", no append recopy"}\n`);
  std.say(env, `${NAME}: ${account.frames} frames in ${account.ms} ms -> ${account.fps} fps`
    + `${interval > 0
      ? ` (paced at ${interval} ms, ${account.lateFrames} late)`
      : " (pacing off)"}\n`);
  std.say(env, `${NAME}: frame mean ${account.meanMs} ms, p95 ${account.p95Ms} ms, `
    + `max ${account.maxMs} ms\n`);
  std.say(env, `${NAME}: of that, fill ${account.fillMs} ms and calls ${account.callMs} ms, `
    + `over ${account.frames} frames\n`);
  std.say(env, `${NAME}: ${account.syscalls === null
    ? "syscall histogram unavailable: this env has no samples()"
    : `${account.syscalls} syscalls, ${account.syscallMs} ms in the libos histogram`
      + `${interval > 0 ? " (the pacing sleeps are in it)" : ""}`}\n`);
  /* The kernel's own figures, through the channel. Reported by errno name when `/proc` is not
   * there, because a line that vanished would read as a clean run. */
  std.say(env, `${NAME}: ${account.kernelMs === null
    ? `kernel service time unavailable: ${account.kernelWhy}`
    : `${account.kernelCalls} calls and ${account.kernelMs} ms of kernel service time, `
      + `per /proc/${env.pid}/status`}\n`);
  /* Said rather than omitted: a missing line reads as a clean run, and this is the number a reader
   * would most want and the one a process cannot have. */
  std.say(env, `${NAME}: blits/blitsUnbacked unreachable from a process — Surface's counters are `
    + "page-side (src/wm/surface.mjs) and no syscall reports them; bench/m33-fb/probe.mjs reads "
    + "them off a real Surface\n");
  std.say(env, `${NAME}: ${account.refusals} refusals; the window is left up with frame `
    + `${account.frames - 1} on it\n`);

  /* The hold is what makes the line above true. Returning here exits the process, and a process's
   * exit is what `reapPid` acts on: it closes the window fd and releases the surface, so the frame
   * this program just said is left up would be gone before a reader looked at it, with no error
   * anywhere. `paint -t`'s precedent is the same hold for the same reason.
   *
   * It polls rather than sleeping because a held window must stay answerable: `WinMgr`'s
   * not-responding detector watches whether a window's events are being taken, so a process
   * parked on a timer owns a window that a reader cannot close and that the shell draws as hung.
   * One poll covers the ceiling and the close together. */
  const hold0 = performance.now();
  for (;;) {
    const left = ceiling - (performance.now() - t0);
    if (left <= 0) {
      account.holdWhy = `ceiling ${ceiling} ms reached`;
      break;
    }
    account.holdPolls += 1;
    const r = std.unInterrupted(() => env.tty.poll([{ fd: made.fd, events: POLLIN }],
                                                   Math.min(POLL_MS, left)));
    if (typeof r === "number") {
      if (r === -EINTR) continue;
      account.holdWhy = `poll: ${std.errnoName(r)}`;
      break;
    }
    const rev = r.fds[0].revents;
    if (rev & (POLLHUP | POLLERR | POLLNVAL)) {
      account.holdWhy = "the window hung up";
      break;
    }
    if (!(rev & POLLIN)) continue;
    /* Events are drained and not acted on. This program answers no keys, and draining is what
     * keeps the ring from filling: a window whose events nobody takes is what `WinMgr`'s
     * not-responding detector is looking for. The count is the queue's own cap, as `paint` reads
     * it. A destroyed window is the reader closing it, which ends the hold normally. */
    const evs = env.win.read(made.fd, 64);
    if (typeof evs === "number" && evs < 0) {
      if (evs === -EHOSTGONE) { account.holdWhy = "the window was destroyed"; break; }
      if (evs !== -EINTR) { account.holdWhy = `read: ${std.errnoName(evs)}`; break; }
    }
  }
  account.heldMs = round(performance.now() - hold0, 3);
  std.say(env, `${NAME}: held the window ${account.heldMs} ms over ${account.holdPolls} polls, `
    + `then ${account.holdWhy}\n`);

  return { exit: 0, ...account };
}
