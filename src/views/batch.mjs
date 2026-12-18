// A display list, cut into batches the kernel will accept.
//
// IT WAS `src/bin/pdfview.mjs`'S and is now shared, which is the rule and not a tidy-up: the second
// caller justifies an abstraction (`~/.claude/rules/code-design.md`), and `src/bin/mdview.mjs` is
// it. A copy in each would be two definitions of one op budget, and the op budget is the number
// that, got wrong by one, draws NOTHING.
//
// It is a view by `PROGRAM_IMPORTS`'s own test (`src/kernel/exec.mjs`): it imports `/src/abi.mjs`
// alone, performs no I/O, and closes over nothing. The `draw` it batches into is a function the
// CALLER hands it — the capability stays with the program, and this module never acquires one.

import { DL_MAX_OPS } from "/src/abi.mjs";

/**
 * `win_draw` refuses an oversize batch WHOLE (`DL_MAX_OPS`, and the measured case is in
 * `CLAUDE.md`: a sibling session shipped a blank window by pricing a row at 2 ops where it emitted
 * 4), and a page of a real document is thousands of ops. So the ops are counted as they are built
 * and flushed at the ceiling.
 *
 * The clip is re-emitted at the top of every batch, which is not an optimisation to skip:
 * `Surface.replay` resets the clip at the start of each batch (`src/wm/surface.mjs`, and
 * `bench/m17-wheel/probe.mjs` proves the reset exists), so a clip set in batch 1 does not hold for
 * batch 2 and the page would draw over its own status band.
 *
 * `DL_CLEAR` may only be in the FIRST batch. A clear in a later one erases everything already
 * drawn, which is a page that renders its last two thousand ops and nothing before them.
 */
export class Batcher {
  constructor(draw, headOps) {
    this.draw = draw;
    /** Ops re-emitted at the top of every batch — the clip, and nothing else. */
    this.headOps = headOps;
    this.ops = [];
    this.count = 0;
    this.batches = 0;
    this.refused = 0;
    this.lastErrno = 0;
  }

  /**
   * Add `ops`, flushing first if they would not fit.
   *
   * The cost is `ops.length` and there is no second figure, which is the whole of how this avoids
   * the mis-pricing `CLAUDE.md` records: a sibling session shipped a blank window by estimating a
   * row at 2 ops where it emitted 4, and the kernel refuses an oversize batch WHOLE. A text run
   * is a header plus one record per 24 bytes, so its cost is not 1 -- every caller here therefore
   * calls `encodeTextRun` first and hands the array over, and the array's own length is the price.
   * An `n` parameter computed from the string would be a second definition of a number the
   * emitter has already produced, and two definitions of one number are what come apart.
   */
  push(ops) {
    const n = ops.length;
    if (this.count + n > DL_MAX_OPS - this.headOps.length) this.flush();
    for (const op of ops) this.ops.push(op);
    this.count += n;
  }

  flush() {
    if (this.ops.length === 0) return;
    const batch = this.batches === 0 ? this.ops : [...this.headOps, ...this.ops];
    const r = this.draw(batch);
    this.batches += 1;
    this.ops = [];
    this.count = 0;
    if (r < 0) {
      this.refused += 1;
      this.lastErrno = r;
    }
    return r;
  }
}
