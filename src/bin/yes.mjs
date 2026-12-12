// `yes`: write its argument, or `y`, until something stops it; program contract in
// src/bin/true.mjs.
//
// IT WRITES A BLOCK AND NOT A LINE, which is what GNU `yes` does and which is a CORRECTNESS
// requirement here rather than a speed one (constraint 349). Every successful write to a pty calls
// the kernel's `#wakeMasters` (`writeOutput` in src/kernel/pty.mjs), which wakes `term`'s relay,
// and `term` turns ONE `read(master)` into ONE display list posted to the main thread however
// few bytes it read (src/bin/term.mjs). So a two-byte write costs one wake and up to one render,
// and a line-at-a-time `yes` at a bare prompt asked for one per write — a million of them, since
// the cap was a write count. MEASURED, Chrome headless,
// 2026-12-11 (bench/m31-bin/probe.py): no prompt ever came back and the page took 29.05 s to
// answer an 8 s poll loop, which is the whole desktop unresponsive — reported as "the yes command
// crashes web-os". With the cap lowered to 10 writes the same prompt came back in 0.21 s, so the
// loop was the cause and nothing downstream was.
//
// THE BLOCK IS `MAX_INLINE` AND THE REDUCTION IS `PTY_OUTPUT_BYTES`, which are two different
// numbers and only the second one bounds the renders. `libos.write` is a short-count loop
// (src/libos/syscall.mjs) and the pty's output ring is 16,384 bytes, so one 65,404-byte block is
// four syscalls and four master wakes rather than one. That is still 8,192 lines per render where
// a line-at-a-time writer bought one, and the ring is what sets the figure: a bigger block cannot
// improve on it and a smaller one would.
//
// IGNORING THE WRITE'S RETURN IS STILL THE POINT, and it is a separate fact from the block size: a
// writer that stops on -EPIPE exits quietly and leaves the SIGPIPE disposition unobservable, and
// this is the naive program that keeps writing and dies of the signal (M4's `yes | head -1` proof,
// bench/m4-fs/program.mjs, and www/m5.html PROOF 9 through a real shell). A pipeline's reader
// closes the read end during the FIRST block, so the signal still arrives on write 1 or 2 and the
// block size cannot reach that path.
//
// THE READER'S OWN STOP IS Ctrl-C, and it is why responsiveness is this program's business. SIGINT
// is fatal by default, so the kernel applies the disposition itself and the bit never reaches
// SIGPEND (src/libos/syscall.mjs `drainSignals`) — but the byte has to travel the main thread to
// get there. A `yes` that starves the main thread has taken away the only thing that stops it.

import { MAX_INLINE } from "/src/abi.mjs";

const NAME = "yes";

/** A bound on "forever". Not a correctness bound — a pipeline's SIGPIPE kills a working `yes` in
 *  two writes and a reader's Ctrl-C kills it at a terminal — so a broken dead-peer path reports
 *  instead of running with no end and no information.
 *
 *  IN LINES AND NOT IN BYTES, AND THE SPREAD IS THE EVIDENCE RATHER THAN ANY ONE FIGURE. A
 *  2,000,000-BYTE cap was the first form of this. For `y` the two are THE SAME CAP — 2,000,000
 *  bytes IS 1,000,000 two-byte lines — so a reader checking the default argument sees no
 *  difference at all and must not be shown one. What a line cap buys is every OTHER argument:
 *  measured over `y` / `ab` / `hello`, a byte cap ranges 337,900 to 1,013,762 lines (3x) and a
 *  line cap 1,000,000 exactly (0%), because the last block is CLAMPED below.
 *
 *  OFFERED AND NOT WRITTEN, WHICH IS THE ONLY COUNT THAT CAN BOUND THIS LOOP. Advancing by the
 *  write's RETURN would never advance at all against a sink that refuses every write — a
 *  readerless pipe answers -EPIPE — and a bound that a failing sink turns into an infinite loop is
 *  worse than the one it replaced. */
const LINE_CAP = 1000000;

/** One write's worth of `line`, repeated. WHOLE LINES ONLY: a block cut mid-line would hand the
 *  next reader a short last line, so `head -1` and `wc -l` would disagree about the same stream. */
export function blockOf(bytes) {
  const per = Math.max(1, Math.floor(MAX_INLINE / bytes.length));
  const block = new Uint8Array(per * bytes.length);
  for (let i = 0; i < per; i += 1) block.set(bytes, i * bytes.length);
  return block;
}

export function run(env) {
  const args = (env.argv || []).slice(1);
  const line = `${args.length ? args.join(" ") : "y"}\n`;
  // Named rather than inlined into `blockOf`, so `bench/m31-bin/probe.py`'s control has one line
  // of this program to patch to get a line-at-a-time writer back.
  const lineBytes = env.std.bytes(line);
  const block = blockOf(lineBytes);
  const perBlock = block.length / lineBytes.length;
  let writes = 0;
  let errors = 0;
  let offered = 0;
  let wrote = 0;
  let last = 0;
  // NO YIELD BETWEEN BLOCKS, because the block size is the whole fix and a second mechanism with
  // no measured need is one more thing to keep true. `run` MAY be async and the libos awaits it,
  // so a yield is available if a measurement ever asks for one; this one did not — see the header.
  while (offered < LINE_CAP) {
    /* THE LAST BLOCK IS CLAMPED, so the cap is the figure it says it is. Unclamped, `offered` could
     * only land on a multiple of `perBlock` and overshot by up to `perBlock - 1` — measured
     * 1,013,762 for `y` (+1.38%) and 1,002,800 for `yes hello` (+0.28%). A sub-multiple of
     * `lineBytes.length` is still WHOLE LINES, which is the one property `blockOf` owes. */
    const want = Math.min(perBlock, LINE_CAP - offered);
    const out = want === perBlock ? block : block.subarray(0, want * lineBytes.length);
    last = env.write(1, out);
    writes += 1;
    offered += want;
    if (last < 0) { errors += 1; continue; }
    wrote += last;
    /* A SHORT WRITE LEFT A PARTIAL LINE IN THE STREAM, so the REMAINDER goes next and not a fresh
     * block. `libos.write` is a short-count loop that returns the partial offset when a sink makes
     * no progress (src/libos/syscall.mjs), so a count below the write's length is in its contract
     * — and starting the next write at line boundary zero would splice a half line into the middle
     * of the stream, which is exactly what `blockOf`'s WHOLE LINES note says must not happen.
     * UNREACHABLE THROUGH TODAY'S TWO SINKS, which both answer `n > 0` or park (pipe.mjs,
     * pty.mjs), so this is the invariant kept HERE rather than borrowed from their internals.
     * BOUNDED BY `out` AND NOT BY `block`: on the clamped last block those differ, and finishing
     * the full block would write past the cap this loop exists to hold. */
    for (let at = last; at > 0 && at < out.length; ) {
      const r = env.write(1, out.subarray(at));
      writes += 1;
      if (r <= 0) { if (r < 0) errors += 1; break; }
      wrote += r;
      at += r;
    }
  }
  // Reached only if nothing ever stopped it, which is the failure the cap exists to report. The
  // two counts are reported separately because a sink that refused every write was offered the
  // same lines as one that took them, and "it was never stopped" is a different claim from "it
  // got through".
  env.std.warn(env, `${NAME}: offered ${offered} lines in ${writes} writes and was never stopped`);
  return {
    exit: 1,
    writes,
    offered,
    wrote,
    errors,
    lastErrno: last < 0 ? -last : 0,
    hitCap: true,
  };
}
