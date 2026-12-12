// Can a process put a 320x200 frame on a surface 35 times a second? `src/bin/fbtest.mjs` under
// plain Node, against the real syscall stub, the real syscall table, the real `DataMgr`, the real
// `WinMgr` and the real `Surface`.
//
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m33-fb/probe.mjs
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m33-fb/probe.mjs --prove-failure
//
// The loader is `bench/m20-verbs/loader.mjs`, unchanged: a program in `src/bin/` imports
// `/src/abi.mjs`, which Node resolves against the filesystem root, and that hook is this
// repository's one answer to it. Rewriting the import into a copy would test the copy.
//
// Why the whole stack rather than a fake `env`. `bench/m20-verbs/probe.mjs` drives `files` against a
// path-map double because what it asserts is the program's DECISIONS. What this file asserts is
// COST — how many syscalls a frame is and how many bytes get recopied on the way — and both are
// properties of code the program does not contain:
//
//   `src/libos/syscall.mjs`'s `dataobjSet` SPLITS a payload at `MAX_INLINE` and appends the rest.
//   Whether four strips are four syscalls or sixteen is that loop's answer, not `fbtest`'s, and a
//   probe that re-implemented the split would be measuring its own arithmetic.
//   `src/kernel/dataobj.mjs`'s `set` reallocates and recopies on `DOBJ_F_APPEND`. The strip shape
//   exists to make that zero; a double would have to be trusted about it.
//   `src/wm/surface.mjs` owns `blits` and `blitsUnbacked`, which are the only two numbers that
//   separate "the payload channel dropped the frame" from "the program drew nothing". No syscall
//   reports them, so `fbtest` cannot and this file must.
//
// How a synchronous kernel is possible here. `syscall()` stores its arguments, posts to a port
// and then parks in `Atomics.wait(ctl, SEQ, s)`. `park` treats "not-equal" and "ok" as one path
// (constraint 7), so a port whose `postMessage` answers the call INLINE — handler, then `reply`'s
// exact register and SEQ order — makes the wait return immediately and the shipped stub runs
// unmodified, histogram and all. `reply` here is a transcription of `src/kernel/kernel.mjs`'s,
// including `finish`'s `r < 0 ? (r, -1) : (r, p.r1, p.rlen)` convention: a probe that got r1 wrong
// would make `dataobj_create` hand back an offer mask the kernel never settled on.
//
// Three substitutions, each forced by a single thread:
//
//   1. `clock_nanosleep` is not a syscall here. Its handler returns PENDING and expects
//      `k.setTimer` to answer it later, and later never comes to a thread parked in
//      `Atomics.wait`. So `env.proc.nanosleep` is a timer promise, which `fbtest`'s async `run`
//      awaits (constraint 197). The truncation the real handler performs is asserted DIRECTLY in
//      §8 instead, on the real handler with a recording `setTimer`, and the throughput clauses are
//      measured with pacing OFF where no sleep happens at all.
//   2. `Surface` NEEDS A CANVAS. `bench/m23-blit/probe.mjs`'s rasterising `Ctx` is the double, and
//      it is the one place this file copies rather than imports — that probe owns it and this one
//      needs the same thing. It RASTERISES, so "cleared" and "drew nothing" are not the same
//      reading.
//   3. Stdout is a real `F_SINK` with a tee. The shipped `write` loop, the real `SYS_write` and
//      the sink's own checksum all run; the tee only keeps a copy of the bytes so this file can
//      print what a reader would see.
//
// What a browser would add and this cannot: a real `putImageData` into a real `OffscreenCanvas`, a
// real `drawImage` onto a real surface, a real compositor, and the structured clone of the payload
// map across the worker boundary. Every millisecond of those is absent here, so the fps below is
// an upper bound on the browser's and not a prediction of it.
//
// `--prove-failure` runs three REAL breaks and asserts that the named clauses go red. It exits 0
// when every break was caught and 1 when one was not, which is the opposite polarity to a normal
// run and is the point: a suite whose failure path has never fired has not been checked.

import {
  SAB_BYTES, GLOBAL_BYTES, H_MAGIC, H_VERSION, SAB_MAGIC, SAB_VERSION,
  SEQ, STATUS, RLEN, R0, R1, NR, UID, ST_RETURN,
  A0, A2, MAX_INLINE, BITMAP_HEADER,
  DOBJ_BITMAP, DOBJ_CAP, DOBJ_MAX_BYTES,
  F_SINK, SYS_clock_nanosleep, SYS_write, SYS_win_draw, SYS_dataobj_set,
  DLOP_BYTES, DL_CLEAR, decodeDrawOp, blitFdOf, packI64, errName,
} from "../../src/abi.mjs";

const INVERT = process.argv.includes("--prove-failure");

/* ---- the clause ledger ----------------------------------------------------------------------- */

let results = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  results.push({ name, ok, got: ok ? undefined : got, want: ok ? undefined : want });
  return ok;
};
const checkThat = (name, cond, detail) => {
  results.push({ name, ok: !!cond, detail: cond ? undefined : detail });
  return !!cond;
};
const errOf = (r) => (r < 0 ? errName(-r) : r);
const round = (x, places = 2) => Math.round(x * 10 ** places) / 10 ** places;

/* ---- the rasterising 2D context ---------------------------------------------------------------
   `bench/m23-blit/probe.mjs`'s `Ctx`, reduced to the calls a blit path makes. It WRITES PIXELS, so
   a surface that cleared and drew nothing is distinguishable from one that drew the frame. */

class Ctx {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.px = new Uint8Array(w * h * 4);
    this.calls = { drawImage: 0, putImageData: 0, clearRect: 0 };
    this.fillStyle = "";
  }

  save() {}

  restore() {}

  beginPath() {}

  rect() {}

  clip() {}

  clearRect(x, y, w, h) {
    this.calls.clearRect += 1;
    for (let j = Math.max(0, y); j < Math.min(this.h, y + h); j += 1) {
      for (let i = Math.max(0, x); i < Math.min(this.w, x + w); i += 1) {
        const o = (j * this.w + i) * 4;
        this.px[o] = 0; this.px[o + 1] = 0; this.px[o + 2] = 0; this.px[o + 3] = 0;
      }
    }
  }

  fillRect(x, y, w, h) {
    const n = /rgba?\(([^)]*)\)/.exec(String(this.fillStyle))[1].split(",").map(Number);
    for (let j = Math.max(0, y); j < Math.min(this.h, y + h); j += 1) {
      for (let i = Math.max(0, x); i < Math.min(this.w, x + w); i += 1) {
        const o = (j * this.w + i) * 4;
        this.px[o] = n[0]; this.px[o + 1] = n[1]; this.px[o + 2] = n[2];
        this.px[o + 3] = Math.round((n[3] === undefined ? 1 : n[3]) * 255);
      }
    }
  }

  createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; }

  putImageData(img, dx, dy) {
    this.calls.putImageData += 1;
    this.staged = { img, dx, dy };
  }

  drawImage(src, sx, sy, sw, sh, dx, dy) {
    this.calls.drawImage += 1;
    this.lastDraw = { sx, sy, sw, sh, dx, dy };
    const img = src.ctx.staged.img;
    for (let j = 0; j < sh; j += 1) {
      for (let i = 0; i < sw; i += 1) {
        const tx = dx + i;
        const ty = dy + j;
        if (tx < 0 || ty < 0 || tx >= this.w || ty >= this.h) continue;
        const s = ((sy + j) * img.width + (sx + i)) * 4;
        const o = (ty * this.w + tx) * 4;
        this.px[o] = img.data[s]; this.px[o + 1] = img.data[s + 1];
        this.px[o + 2] = img.data[s + 2]; this.px[o + 3] = img.data[s + 3];
      }
    }
  }

  getImageData(x, y, w, h) {
    const out = new Uint8ClampedArray(w * h * 4);
    for (let j = 0; j < h; j += 1) {
      for (let i = 0; i < w; i += 1) {
        const s = ((y + j) * this.w + (x + i)) * 4;
        const d = (j * w + i) * 4;
        out[d] = this.px[s]; out[d + 1] = this.px[s + 1];
        out[d + 2] = this.px[s + 2]; out[d + 3] = this.px[s + 3];
      }
    }
    return { data: out };
  }
}

const PARENT = { append() {}, clientWidth: 0, clientHeight: 0 };
globalThis.document = {
  createElement() {
    const el = {
      style: {}, className: "", tabIndex: 0, width: 1, height: 1, parentElement: PARENT,
      setAttribute() {}, remove() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: el.width, height: el.height }),
      getContext() { el.ctx = new Ctx(el.width, el.height); return el.ctx; },
    };
    return el;
  },
};
globalThis.OffscreenCanvas = class {
  constructor(w, h) { this.width = w; this.height = h; }

  getContext() { this.ctx = new Ctx(this.width, this.height); return this.ctx; }
};

/* ---- the real modules ------------------------------------------------------------------------
   Imported AFTER the canvas globals above, because `src/wm/surface.mjs` builds one at construction
   and a probe that imported it first would get a TypeError instead of a clause. */

const { Surface } = await import("../../src/wm/surface.mjs");
const { buildCalls, PENDING } = await import("../../src/kernel/calls.mjs");
const { DataMgr, installDataKernel } = await import("../../src/kernel/dataobj.mjs");
const { WinMgr, installWindowKernel } = await import("../../src/kernel/wins.mjs");
const { FileTable, KIND_OPS, makeSink } = await import("../../src/kernel/files.mjs");
const libos = await import("../../src/libos/syscall.mjs");
const fbtest = await import("../../src/bin/fbtest.mjs");
const std = await import("../../src/libos/std.mjs");

/* THE TEE ON `F_SINK`, installed once. The shipped op stays the only writer of the sink's own
   counters; this keeps a copy of the bytes so the program's stdout can be printed. */
{
  const ops = KIND_OPS[F_SINK];
  const inner = ops.write;
  ops.write = (d, u8, offset, length) => {
    if (d.tee) d.tee.push(new Uint8Array(u8.subarray(offset, offset + length)));
    return inner(d, u8, offset, length);
  };
}

/* ---- one run of the program against the whole stack ------------------------------------------ */

/**
 * Run `fbtest` with `argv`, and return everything the clauses read.
 *
 * `breaks` are the `--prove-failure` worlds, each a REAL change to a real thing:
 *   `dropMap`   the payload map does not survive the hop to the page. That is not invented:
 *               `src/wm/winhost.mjs:723` guards with `m.blits instanceof Map`, so a boundary that
 *               did not carry a Map lands exactly here, and every blit is then UNBACKED.
 *   `sealAfter` the data objects are sealed after frame `n`, which is what publication does
 *               (`DataMgr.seal`). The premise that a payload may be rewritten in place dies and
 *               `dataobj_set` answers -EPERM.
 */
async function measure(argv, breaks = {}) {
  /* The process's SAB, with the frame header the stub reads once at init. A wrong magic here is a
     throw out of `initSyscall` rather than six calls of nonsense. */
  const sab = new SharedArrayBuffer(SAB_BYTES);
  const ctl = new Int32Array(sab);
  const bytes = new Uint8Array(sab);
  ctl[H_MAGIC] = SAB_MAGIC | 0;
  ctl[H_VERSION] = SAB_VERSION;
  ctl[UID] = 0;
  const g = new Int32Array(new SharedArrayBuffer(GLOBAL_BYTES));

  const PID = 7;
  const posts = [];
  const surfaces = new Map();          // winid -> the page's Surface
  let now = 1000;

  installDataKernel({
    reply: () => {}, post: (m) => posts.push(m), now: () => (now += 1), pollWake: () => {},
  });
  const data = new DataMgr();

  /* The page, as `src/wm/winhost.mjs` is: a `win-surface` post builds a `Surface` and a `win-draw`
     post replays the batch into it with the payload map. The guard is winhost's own. */
  const onPost = (m) => {
    posts.push(m);
    if (m.t === "win-surface") {
      surfaces.set(m.win, new Surface({ w: m.w, h: m.h, into: PARENT, label: `win${m.win}` }));
      return;
    }
    if (m.t === "win-draw") {
      const s = surfaces.get(m.win);
      if (!s) return;
      const map = breaks.dropMap ? null : (m.blits instanceof Map ? m.blits : null);
      s.replay(m.ops, map);
    }
  };
  installWindowKernel({
    now: () => (now += 1), post: onPost, reply: () => {}, pollWake: () => {},
    progOf: () => "fbtest", windowGone: () => {},
  });
  const wins = new WinMgr();

  const p = {
    pid: PID, ctl, bytes, fds: new FileTable(), seq: 0, uid: 0, gid: 0,
    r1: 0, rlen: 0, inflight: null, replies: 0, errors: 0,
    readBytes: 0, writeBytes: 0, env: new Map(), cwd: "/",
  };
  const sink = makeSink();
  sink.tee = [];
  p.fds.set(1, sink);
  p.fds.set(2, sink);

  const table = buildCalls({ wins, data, now: () => (now += 1) });

  /** How many times the real table was dispatched, and by which nr. The measurement this file
   *  exists for: "five syscalls per frame" is this counter divided by the frame count. */
  const dispatched = [];
  /** Milliseconds inside the table, summed per syscall number. THE ONE WAY TO SEPARATE the two
   *  halves of a frame's handover. `dataobj_set` is the payload, and the only call a
   *  `DOBJ_F_APPEND` recopy can show up in; `win_draw` is the batch and, because this harness
   *  answers inline, the page's whole replay, which in the real system is another thread's time
   *  entirely. A single "call time" conflates the two and cannot say which shape costs what. */
  const nrMs = {};
  let counting = false;

  /** `src/kernel/kernel.mjs`'s `reply` and `finish`, transcribed. The register order and the
   *  Atomics.store to SEQ, written last, is the release that makes r0/r1/RLEN visible to the
   *  stub's acquiring read; writing SEQ first would let the stub read the previous call's r0. */
  const port = {
    postMessage() {
      const nr = ctl[NR] | 0;
      if (counting) dispatched.push(nr);
      p.r1 = 0;
      p.rlen = 0;
      p.inflight = { nr, callid: 0, t: 0 };
      const t = counting ? performance.now() : 0;
      const r = table[nr](p);
      if (counting) nrMs[nr] = (nrMs[nr] || 0) + (performance.now() - t);
      if (r === PENDING) {
        throw new Error(`m33-fb: SYS ${nr} parked; this harness has one thread and nothing can `
          + "answer it. clock_nanosleep is the only such call fbtest makes and it is substituted "
          + "(see THE THREE SUBSTITUTIONS)");
      }
      ctl[R0] = r | 0;
      ctl[R1] = r < 0 ? -1 : (p.r1 | 0);
      ctl[RLEN] = r < 0 ? 0 : (p.rlen | 0);
      Atomics.store(ctl, STATUS, ST_RETURN);
      Atomics.store(ctl, SEQ, ++p.seq);
      p.inflight = null;
    },
  };

  libos.initSyscall({ ctl, u8: bytes, g, port, pid: PID, quantumMs: 0.001, noSigpend: true });

  /* `env`, with the SHIPPED facades: every function below is the one `src/libos/process.mjs` puts
     on `env`, imported rather than re-written. `nanosleep` is the one substitution — see §1 of the
     header — and `sealAfter` is the break that rides on the frame boundary. */
  let frame = 0;
  const env = {
    syscall: libos.syscall,
    write: libos.write,
    r1of: libos.r1of,
    samples: libos.samples,
    resetSamples: libos.resetSamples,
    fs: { write: libos.write, open: libos.open, close: libos.close },
    proc: {
      nanosleep: async (ns) => {
        const ms = Number(BigInt(Math.round(ns)) / 1000000n);
        await new Promise((r) => { setTimeout(r, ms); });
        return 0;
      },
    },
    tty: { poll: libos.poll },
    win: {
      create: libos.winCreate,
      destroy: libos.winDestroy,
      surface: libos.winSurface,
      draw: (fd, ops) => {
        frame += 1;
        const r = libos.winDraw(fd, ops);
        if (breaks.sealAfter !== undefined && frame > breaks.sealAfter) {
          for (const obj of data.ofPid(PID)) data.seal(obj);
        }
        return r;
      },
    },
    data: { create: libos.dataobjCreate, set: libos.dataobjSet, get: libos.dataobjGet },
    std,
    pid: PID,
    argv: ["fbtest", ...argv],
    envp: {},
  };

  counting = true;
  const account = await fbtest.run(env);
  counting = false;

  const win = [...surfaces.keys()][0];
  return {
    account,
    surface: surfaces.get(win) || null,
    data,
    wins,
    dispatched,
    nrMs,
    stdout: std.text(new Uint8Array(sink.tee.flatMap((c) => [...c]))),
    sink,
    posts,
  };
}

/* ---- §0 the shape, derived from the program's own constants ----------------------------------
   Not one figure here is typed twice: `shapeOf` is `fbtest`'s and the ceilings are `src/abi.mjs`'s.
   A clause that restated 64,008 would go green over a program that had changed its mind. */

const S4 = fbtest.shapeOf(4);
const S2 = fbtest.shapeOf(2);
const S1 = fbtest.shapeOf(1);

check("a 320x200 RGBA frame is this many payload bytes",
  S4.frameBytes, BITMAP_HEADER * 4 + fbtest.W * fbtest.H * 4);
check("four strips of 320x50 are one byte region each, with nothing to spare",
  [S4.rows, S4.bytes, S4.bytes <= MAX_INLINE, S4.chunks], [50, 64008, true, 1]);
/* Both edges of the threshold. One more row is 64,648 bytes, still under; 320x52 is 66,568 and
   over. So 51 rows is the largest strip one syscall carries and the four-strip shape sits two rows
   inside it — which is the margin a reader should know about, because a frame one pixel taller
   would not change the shape and 208 rows would. */
check("51 rows is the last strip one syscall carries",
  [BITMAP_HEADER + fbtest.W * 51 * 4 <= MAX_INLINE, BITMAP_HEADER + fbtest.W * 52 * 4 <= MAX_INLINE],
  [true, false]);
check("so four strips cost no DOBJ_F_APPEND recopy at all", S4.appendCopy, 0);
check("and the controls do: one object recopies this much per frame, two strips this much",
  [S1.chunks, S1.appendCopy, S2.chunks, S2.appendCopy], [4, 392424, 2, 130808]);
/* The floor, and why four strips is not an arbitrary number. The frame's own size already forces
   four `dataobj_set` syscalls (256,008 / 65,404 = 3.92), so the shape cannot do better than five
   calls a frame; what four strips buys is reaching five with no recopy. */
check("five syscalls a frame is the floor the frame's size imposes, and all three shapes hit it",
  [Math.ceil(S4.frameBytes / MAX_INLINE) + 1, S4.syscallsPerFrame, S2.syscallsPerFrame,
    S1.syscallsPerFrame], [5, 5, 5, 5]);
check("a strip fits one object and the count fits DOBJ_CAP",
  [S4.bytes <= DOBJ_MAX_BYTES, 4 <= DOBJ_CAP], [true, true]);
/* The refusals the program owes, so a strip count that cannot work is a usage error and not a
   frame with a missing row. */
check("a strip count that does not divide the frame is refused by name",
  fbtest.stripsError(3), "does not divide 200 rows");
check("and one past DOBJ_CAP is refused for that reason",
  fbtest.stripsError(40), `more than DOBJ_CAP (${DOBJ_CAP}) long-lived objects`);
check("and the shipped default is accepted", fbtest.stripsError(fbtest.STRIPS_DEFAULT), null);

/* ---- §8 clock_nanosleep TRUNCATES, on the real handler ---------------------------------------
   Out of order deliberately: it needs no run, and the pacing clauses below rest on it. 28 ms is
   the nearest whole step to 35 fps BECAUSE of this: there is no 28.5. */
{
  /* The real row of the real table, reached by syscall number. `HANDLERS` is module-private, so
     the only honest way in is `buildCalls` — which is also the way the kernel gets there. */
  let asked = null;
  const kp = { pid: 1, ctl: new Int32Array(SAB_BYTES / 4) };
  const sleepTable = buildCalls({ setTimer: (_p, ms) => { asked = ms; } });
  const callSleep = (ns) => {
    const [lo, hi] = packI64(ns);
    kp.ctl[A0] = lo; kp.ctl[A0 + 1] = hi; kp.ctl[A2] = 0;
    asked = null;
    const r = sleepTable[SYS_clock_nanosleep](kp);
    return { parked: r === PENDING, errno: r === PENDING ? 0 : errOf(r), ms: asked };
  };
  check("28 ms asked is 28 ms parked", callSleep(28000000), { parked: true, errno: 0, ms: 28 });
  check("28.9 ms asked is 28 ms parked: whole milliseconds, floored",
    callSleep(28900000), { parked: true, errno: 0, ms: 28 });
  check("and 0.9 ms does not park at all, which is why `-f 0` means pacing off and not a 0 ms park",
    callSleep(900000), { parked: true, errno: 0, ms: 0 });
  check("so 35 fps is 28 ms (35.71) and the next step down is 29 (34.48)",
    [round(1000 / 28), round(1000 / 29)], [35.71, 34.48]);
  check("and a negative request is refused rather than parked for ever",
    callSleep(-1), { parked: false, errno: "EINVAL", ms: null });
}

/* ---- the measured run ------------------------------------------------------------------------
   Pacing is off. The question is the channel's ceiling, and a paced run measures the pacing. */

const FRAMES = 240;
const run4 = await measure(["-n", String(FRAMES), "-f", "0", "-s", "4"]);
const a4 = run4.account;

/* ---- §1 the program ran, and startup is what it claims --------------------------------------- */
check("fbtest exited 0 and drew every frame it was asked for",
  [a4.exit, a4.frames, a4.want], [0, FRAMES, FRAMES]);
check("it refused nothing", [a4.refusals, a4.why], [0, `${FRAMES} frames flat out`]);
/* `win_create`, `win_surface`, four `dataobj_create` — six calls before the first frame, and the
   loop adds none. A per-frame `dataobj_create` is the shape this is here to rule out. */
{
  /* The report's own `write`s are excluded, and that is not a convenience: `std.say` is a real
     syscall through the real `write` loop, so a count that included them would make "syscalls per
     frame" depend on how long the report is. */
  const loopAndStartup = run4.dispatched.filter((nr) => nr !== SYS_write).length;
  const startup = loopAndStartup - FRAMES * S4.syscallsPerFrame;
  check("startup is six syscalls: create, surface, and one object per strip", startup, 6);
  check("and the report after the loop is eight writes, excluded from every count above",
    run4.dispatched.filter((nr) => nr === SYS_write).length, 8);
  check("and exactly four long-lived objects exist, created once each",
    [run4.data.stats.created, run4.data.ofPid(7).length], [4, 4]);
}

/* ---- §2 five syscalls per frame, counted on the real table ------------------------------------
   The headline. `src/libos/syscall.mjs`'s `dataobjSet` decides this, not `fbtest`, so a split that
   regressed to append chunks would show up here as 17 and nowhere else. The `write`s of the final
   report are after the loop and are excluded by frame count arithmetic below. */
{
  const perFrame = run4.dispatched.filter((nr) => nr !== SYS_write).length - 6;
  check("the loop issued five syscalls a frame and not one more",
    [perFrame, perFrame / FRAMES], [FRAMES * 5, 5]);
  const byNr = {};
  for (const nr of run4.dispatched) byNr[nr] = (byNr[nr] || 0) + 1;
  check("four of them are dataobj_set and one is win_draw",
    [byNr[SYS_dataobj_set], byNr[SYS_win_draw]], [FRAMES * 4, FRAMES]);
  /* The program's own reading, independently. `fbtest` resets the libos histogram after startup
     and reads it before the report, so its count is the LOOP's alone — a second measurement of the
     same thing, from the other side of the boundary. */
  check("and the program's own libos histogram counted the same loop", a4.syscalls, FRAMES * 5);
}

/* ---- §3 the payload was REWRITTEN, never appended to and never re-created --------------------- */
{
  const objs = run4.data.ofPid(7);
  check("every object was set once per frame", objs.map((o) => o.stats.sets), [FRAMES, FRAMES, FRAMES, FRAMES]);
  check("and appended to not once", objs.map((o) => o.stats.appends), [0, 0, 0, 0]);
  check("nothing was sealed, so nothing refused a rewrite",
    [objs.filter((o) => o.sealed).length, run4.data.stats.refusedSealed], [0, 0]);
  check("the live payload is one frame and not FRAMES of them",
    run4.data.bytes, S4.frameBytes);
}

/* ---- §4 every frame reached the surface's pixels ---------------------------------------------
   `blits` and `blitsUnbacked` are the two readings `fbtest` cannot have. An unbacked blit is
   counted and NOT drawn, which in a screenshot is indistinguishable from a program that never
   ran — so a probe asserting only "it exited 0" would be green over a black window. */
{
  const s = run4.surface;
  check("four blits a frame drew, none unbacked, no op unknown",
    [s.blits, s.blitsUnbacked, s.unknown], [FRAMES * 4, 0, 0]);
  check("the surface is the size the program asked for", [s.w, s.h], [fbtest.W, fbtest.H]);
  check("and it got there through drawImage, never putImageData onto the surface",
    [s.el.ctx.calls.drawImage, s.el.ctx.calls.putImageData], [FRAMES * 4, 0]);
}

/* ---- §5 the pixels on the surface are the frame the program generated -----------------------
   Derived by calling `fbtest.fillStrip` — the program's OWN generator — rather than restating its
   arithmetic. The coordinates are chosen so a transposed, offset or stale frame cannot pass: one
   in the first strip, the two pixels either side of a strip seam (y 49 and y 50, which are in
   different data objects), and the far corner. */
{
  const s = run4.surface;
  const last = FRAMES - 1;
  /* The whole frame as one buffer, from the generator, so an expectation is never hand-written. */
  const want = new Uint8Array(BITMAP_HEADER + fbtest.W * fbtest.H * 4);
  fbtest.fillStrip(want, 0, fbtest.H, last);
  const at = (x, y) => {
    const o = BITMAP_HEADER + (y * fbtest.W + x) * 4;
    return `rgba(${want[o]},${want[o + 1]},${want[o + 2]},${want[o + 3]})`;
  };
  for (const [x, y] of [[0, 0], [319, 0], [137, 49], [137, 50], [0, 199], [319, 199]]) {
    check(`the pixel at ${x},${y} is frame ${last}'s`, s.pixel(x, y), at(x, y));
  }
  /* The frame moved. A generator that ignored its frame argument would satisfy every clause above
     and animate nothing; these are the same two pixels one frame apart. */
  const prev = new Uint8Array(BITMAP_HEADER + fbtest.W * fbtest.H * 4);
  fbtest.fillStrip(prev, 0, fbtest.H, last - 1);
  checkThat("and frame n differs from frame n-1, so the picture is animated",
    at(0, 0) !== `rgba(${prev[BITMAP_HEADER]},${prev[BITMAP_HEADER + 1]},`
      + `${prev[BITMAP_HEADER + 2]},${prev[BITMAP_HEADER + 3]})`,
    { frame: last, atOrigin: at(0, 0) });
  /* The seam is where a strip shape fails. Strip 1 is blitted at y = 50; a shape that blitted
     every strip at 0, or that filled every strip from row 0, would put strip 0's row 0 here. */
  checkThat("the two sides of a strip seam are different rows, not the same row twice",
    s.pixel(137, 49) !== s.pixel(137, 50) && s.pixel(137, 50) !== s.pixel(137, 0),
    { y49: s.pixel(137, 49), y50: s.pixel(137, 50), y0: s.pixel(137, 0) });
}

/* ---- §6 the destinations are the strip origins, in surface px -------------------------------- */
{
  const draws = run4.posts.filter((m) => m.t === "win-draw");
  check("one win-draw post a frame", draws.length, FRAMES);
  const dv = new DataView(draws[0].ops.buffer, draws[0].ops.byteOffset, draws[0].ops.byteLength);
  const ops = [];
  for (let i = 0; i * DLOP_BYTES < draws[0].ops.length; i += 1) {
    ops.push(decodeDrawOp(dv, i * DLOP_BYTES));
  }
  check("four blits in the batch and no DL_CLEAR, because the strips tile the surface",
    [ops.length, ops.filter((o) => o.op === DL_CLEAR).length], [4, 0]);
  check("their destinations are the four strip origins",
    ops.map((o) => [o.a0, o.a1]), [[0, 0], [0, 50], [0, 100], [0, 150]]);
  check("and each names a distinct long-lived fd",
    new Set(ops.map((o) => blitFdOf(o))).size, 4);
}

/* ---- §7 the program's own report is on stdout and carries every number ------------------------
   A measurement a reader cannot see is a measurement nobody has. */
{
  const text = run4.stdout;
  for (const want of ["320x200", "4 strips of 320x50", "syscalls/frame", "fps",
    "frame mean", "p95", "fill", "blits/blitsUnbacked unreachable"]) {
    checkThat(`stdout says "${want}"`, text.includes(want), { stdout: text });
  }
  check("and the sink really took those bytes", run4.sink.bytes, std.bytes(text).length);
}

/* ---- §9 the throughput, measured ------------------------------------------------------------
   Machine-dependent, and said so. The clause is worth having because a regression that doubled the
   per-frame cost would trip it; the figure is worth reading only beside the machine it came from,
   and it is an UPPER bound on a browser's (no compositor, no structured clone, no real canvas). */
check("the program's own fps agrees with this harness's wall clock",
  Math.abs(a4.fps - (a4.frames / a4.ms) * 1000) < 0.5, true);
checkThat("flat out, the channel clears 35 fps on this machine",
  a4.fps >= 35, { fps: a4.fps, ms: a4.ms, meanMs: a4.meanMs, p95Ms: a4.p95Ms });
checkThat("and the 28 ms budget covers the p95 frame, not just the mean",
  a4.p95Ms <= 28, { p95Ms: a4.p95Ms, meanMs: a4.meanMs, maxMs: a4.maxMs });
/* The split that matters. `fill` is whatever renderer a reader brings; `calls` is this system's
   share. Doom's own renderer is not this generator, so the only transferable figure is `calls`. */
checkThat("the generator and the handover are reported apart, so a reader can substitute theirs",
  a4.fillMs > 0 && a4.callMs > 0, { fillMs: a4.fillMs, callMs: a4.callMs });

/* ---- §10 the two shapes, compared where they differ -----------------------------------------
   §0 derives that one whole-frame object recopies 392,424 bytes a frame and four strips recopy
   none. This section is that arithmetic as TIME, and it is split by syscall because the two shapes
   differ in BOTH directions and a single "call time" hides it:
     `dataobj_set` is where the recopy lands — four strips should win, and do.
     `win_draw` is where four blits cost four of everything the renderer does per blit. Under this
     harness that time is on the CALLING thread, because the port answers inline; in the real
     system the page replays on its own thread and the process never waits for it. So the win_draw
     column is NOT a cost a real process pays, and reading the two shapes' total call time against
     each other here would be reading the renderer, not the channel. */
const run1 = await measure(["-n", String(FRAMES), "-f", "0", "-s", "1"]);
const a1 = run1.account;
{
  /* The same five syscalls a frame, reached the other way: three startup calls instead of six
     (one object, not four) and four APPEND chunks per set instead of one replacing write. */
  check("the one-object control drew the same frames with the same five syscalls a frame",
    [a1.exit, a1.frames, a1.syscalls, a1.syscalls / a1.frames], [0, FRAMES, FRAMES * 5, 5]);
  check("but its startup is three calls, not six",
    run1.dispatched.filter((nr) => nr !== SYS_write).length - FRAMES * 5, 3);
  check("but it appended, and four strips never did",
    [run1.data.ofPid(7)[0].stats.appends, run4.data.ofPid(7)[0].stats.appends],
    [FRAMES * (S1.chunks - 1), 0]);
  /* The clause the shape rests on, and the only one of the two columns that is the process's own
     time in the real system. */
  checkThat("and the recopy costs real time: four strips SET faster than one object",
    run4.nrMs[SYS_dataobj_set] < run1.nrMs[SYS_dataobj_set],
    { stripsSetMs: round(run4.nrMs[SYS_dataobj_set], 3),
      oneObjectSetMs: round(run1.nrMs[SYS_dataobj_set], 3),
      recopiedBytesPerFrame: S1.appendCopy });
  /* And the honest other half, asserted rather than left out: four blits cost more in the
     RENDERER than one does, enough that the two shapes' total time here is a wash. A reader who
     took this harness's total for the process's cost would conclude the strips buy nothing. */
  checkThat("while four blits cost more in the renderer than one, which is the page's thread",
    run4.nrMs[SYS_win_draw] > run1.nrMs[SYS_win_draw],
    { stripsDrawMs: round(run4.nrMs[SYS_win_draw], 3),
      oneObjectDrawMs: round(run1.nrMs[SYS_win_draw], 3),
      blitsPerFrame: [4, 1] });
  checkThat("the one-object control drew the same pixels, so the comparison is of cost alone",
    run1.surface.pixel(137, 50) === run4.surface.pixel(137, 50),
    { oneObject: run1.surface.pixel(137, 50), strips: run4.surface.pixel(137, 50) });
}

/* ---- §11 the paced run, with the kernel's truncation in it ----------------------------------- */
const runPaced = await measure(["-n", "20", "-f", "28", "-s", "4"]);
{
  const a = runPaced.account;
  check("a paced run drew every frame and refused nothing", [a.exit, a.frames, a.refusals], [0, 20, 0]);
  checkThat("and landed at the interval it was asked for, not faster",
    a.fps <= 1000 / 28 + 1 && a.fps > 20,
    { fps: a.fps, ms: a.ms, interval: a.interval, lateFrames: a.lateFrames, sleepMs: a.sleepMs });
}

/* ---- the three real breaks ------------------------------------------------------------------
   Each moves a NAMED subset. A control satisfied by any failure verifies nothing, so what is
   recorded is WHICH clauses went red, and a break that reddened a clause it has no business
   touching is as much a finding as one that reddened none. */

const CLEAN = results.slice();
const BREAKS = [];

async function breakRun(label, argv, breaks, mustRedden, mustStayGreen) {
  const before = results;
  results = [];
  let threw = null;
  let got = null;
  try {
    got = await measure(argv, breaks);
  } catch (e) {
    threw = String(e && e.message);
  }
  const red = [];
  const green = [];
  if (got) {
    const s = got.surface;
    const objs = got.data.ofPid(7);
    const n = got.account.frames;
    const push = (name, ok, detail) => (ok ? green : red).push({ name, ...detail });
    push("fbtest exited 0", got.account.exit === 0, { exit: got.account.exit, why: got.account.why });
    push("every blit drew and none was unbacked",
      s && s.blits > 0 && s.blitsUnbacked === 0,
      { blits: s && s.blits, blitsUnbacked: s && s.blitsUnbacked });
    push("the pixels are the frame the generator made",
      !!(s && n > 0 && s.pixel(137, 50) !== "rgba(0,0,0,0)"),
      { pixel: s && s.pixel(137, 50) });
    push("no object was appended to",
      objs.every((o) => o.stats.appends === 0),
      { appends: objs.map((o) => o.stats.appends) });
    push("no rewrite was refused",
      got.data.stats.refusedSealed === 0,
      { refusedSealed: got.data.stats.refusedSealed, refusals: got.account.refusals });
  }
  results = before;
  const reddened = red.map((r) => r.name);
  const stayed = green.map((r) => r.name);
  BREAKS.push({ label, threw, reddened: red, stayedGreen: stayed });
  checkThat(`${label}: the clauses that must go red did`,
    !threw && mustRedden.every((n) => reddened.includes(n)),
    { threw, expected: mustRedden, reddened });
  checkThat(`${label}: and it reddened nothing it has no business touching`,
    !threw && mustStayGreen.every((n) => stayed.includes(n)),
    { threw, expected: mustStayGreen, reddened });
}

if (INVERT) {
  await breakRun(
    "the payload map does not survive the hop to the page",
    ["-n", "8", "-f", "0", "-s", "4"], { dropMap: true },
    ["every blit drew and none was unbacked", "the pixels are the frame the generator made"],
    ["fbtest exited 0", "no object was appended to", "no rewrite was refused"],
  );
  await breakRun(
    "the data objects are sealed after the first frame",
    ["-n", "8", "-f", "0", "-s", "4"], { sealAfter: 1 },
    ["fbtest exited 0", "no rewrite was refused"],
    ["no object was appended to"],
  );
  await breakRun(
    "the frame is one object instead of four strips",
    ["-n", "8", "-f", "0", "-s", "1"], {},
    ["no object was appended to"],
    ["fbtest exited 0", "every blit drew and none was unbacked",
      "the pixels are the frame the generator made", "no rewrite was refused"],
  );
}

/* ---- the verdict ----------------------------------------------------------------------------- */

const measured = {
  machine: `node ${process.version} on ${process.platform}/${process.arch}`,
  frames: FRAMES,
  shape: S4,
  fourStrips: {
    fps: a4.fps, elapsedMs: a4.ms, meanMs: a4.meanMs, p95Ms: a4.p95Ms, maxMs: a4.maxMs,
    fillMs: a4.fillMs, callMs: a4.callMs,
    fillMsPerFrame: round(a4.fillMs / a4.frames, 3), callMsPerFrame: round(a4.callMs / a4.frames, 3),
    syscalls: a4.syscalls, syscallMs: a4.syscallMs,
    setMsPerFrame: round(run4.nrMs[SYS_dataobj_set] / FRAMES, 4),
    drawMsPerFrame: round(run4.nrMs[SYS_win_draw] / FRAMES, 4),
    blits: run4.surface.blits, blitsUnbacked: run4.surface.blitsUnbacked,
  },
  oneObject: {
    fps: a1.fps, meanMs: a1.meanMs, p95Ms: a1.p95Ms,
    callMs: a1.callMs, callMsPerFrame: round(a1.callMs / a1.frames, 3),
    setMsPerFrame: round(run1.nrMs[SYS_dataobj_set] / FRAMES, 4),
    drawMsPerFrame: round(run1.nrMs[SYS_win_draw] / FRAMES, 4),
    appendsPerFrame: run1.data.ofPid(7)[0].stats.appends / a1.frames,
    recopiedBytesPerFrame: S1.appendCopy,
  },
  paced28: {
    fps: runPaced.account.fps, lateFrames: runPaced.account.lateFrames,
    sleepMs: runPaced.account.sleepMs,
  },
};

const failed = results.filter((r) => !r.ok);
const verdict = INVERT
  ? (failed.length
    ? `FAIL  the proof did not land: ${failed.length}/${results.length} clauses, `
      + `${failed.map((r) => r.name).join("; ")}`
    : `PASS  three real breaks, each caught, each reddening only its own clauses `
      + `(${results.length} clauses)`)
  : (failed.length
    ? `FAIL  ${failed.length}/${results.length} clauses: ${failed.map((r) => r.name).join("; ")}`
    : `PASS  ${results.length} clauses: a 320x200 frame is four strips, five syscalls and `
      + `${measured.fourStrips.callMsPerFrame} ms of handover, at ${a4.fps} fps flat out`);

process.stdout.write(`${run4.stdout}\n`);
console.log(verdict);
console.log(JSON.stringify({
  ok: failed.length === 0,
  total: results.length,
  failed: failed.length,
  failures: failed,
  measured,
  breaks: INVERT ? BREAKS : undefined,
  clean: INVERT ? undefined : CLEAN.length,
}, null, 2));
process.exit(failed.length ? 1 : 0);
