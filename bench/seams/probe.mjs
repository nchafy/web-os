// The seam's measurement: can two sections of one window be re-divided by a reader without either
// section losing the ability to be found again?
//
// Five ways a draggable divider draws a clean picture of a broken layout, and not one of them
// raises an error anywhere:
//
//   1. The dragged position is stored as an ABSOLUTE. The seam is correct until the window is
//      resized, and then every pixel of the gain goes to one section while the other stays where
//      it was -- which looks like a layout that ignores the window rather than like a stored
//      number, so the bug is looked for in the resize path.
//   2. The hit test answers the NEAREST seam. Every press in the window belongs to some divider,
//      so a press on a row selects nothing and drags the layout instead. `cellAtPoint` against
//      `itemAtPoint`, one level out (constraint 320).
//   3. A seam that divides one section is grabbable from ANOTHER. A horizontal divider inside the
//      right column spans the window's full width in the hit test, so a press in the table at the
//      same y re-divides a column the reader was not pointing at.
//   4. The grab is not STICKY. The grab zone is 8 px and a pointer sample arrives per frame, so a
//      reader dragging at any speed leaves the zone between two samples: the seam moves a few
//      pixels and stops dead, which reads as a divider with a secret limit.
//   5. The clamp INVERTS on a small window. With `hi < lo`, `Math.max(lo, Math.min(hi, want))`
//      answers `lo` for every input, so narrowing a window teleports the seam to the far side --
//      and widening it again does not bring it back, because the stored offset is now enormous.
//
// It drives the real `src/views/seams.mjs`, and each control is a patched COPY of that file with
// one needle replaced, so a control that stops matching refuses the run rather than scoring a
// tree it is no longer attached to.
//
// What this probe cannot reach, declared: the pixels. It reads the ops a seam produces and asserts
// their geometry, which is the drawing's arithmetic and not its appearance. A reader's press
// landing on the line is `bench/inspect/probe.py`'s, in a real browser.
//
// Run: node --experimental-loader ./bench/m20-verbs/loader.mjs bench/seams/probe.mjs
//      ... --control        every control's world, each asserting the subset it moves

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  DL_FILL_RECT, DL_TEXT, DLT_CENTER, DLT_RIGHT, MONO_ADVANCE_PER_PX, textOfOps,
} from "../../src/abi.mjs";

const AT = new URL("../../src/views/seams.mjs", import.meta.url);

let SEAMS = null;
try {
  SEAMS = await import("/src/views/seams.mjs");
} catch (e) {
  console.log(`FATAL: ${e.message}`);
  console.log("Run with: node --experimental-loader ./bench/m20-verbs/loader.mjs "
    + "bench/seams/probe.mjs");
  process.exit(4);
}

/**
 * A VIEW with one needle replaced, imported as a copy.
 *
 * Separate from `patchedSource` because a view imports `/src/views/seams.mjs` by its absolute
 * path, which only the loader resolves -- so the copy cannot sit in a temporary directory beside
 * nothing. It is written INTO `src/views/` under a name nothing else reads, and removed afterwards:
 * a copy left behind would be a second definition of a view that `PROGRAM_IMPORTS` does not name
 * and that no check would ever load.
 */
/* `...edits` is one `find, repl` pair or several, flat. Several, because a defect that lives in two
   expressions needs both replaced to be built at all: `wchan-float-after-the-frame` put the band's
   `Math.min` back and left the float still riding the frame, so the min compared a number with
   itself and the control moved nothing -- an inert lever reporting the same green as a passing
   check. Each needle keeps its own one-hit guard, so a pair that drifts is still named. */
async function patchedView(id, ...edits) {
  const at = new URL(`../../src/views/${id}.mjs`, import.meta.url);
  let src = fs.readFileSync(at, "utf8");
  if (edits.length === 0 || edits.length % 2 !== 0) {
    console.log(`FATAL: a control gave ${edits.length} needle argument(s) for ${id}.mjs; `
      + "they must be find/replace PAIRS.");
    process.exit(4);
  }
  /* One file per patch, and not one per view. Node's module cache keys on the URL and nothing
     evicts it, so two controls patching one view through a shared filename both get the FIRST
     one's module -- the second control scores the first control's world and reports whatever it
     broke. Measured: `transport-ignores-the-seam` moved the three TRACK clauses and not its own,
     declared 1 and moved 3, and the refusal is what surfaced it. The counter is the address. */
  patchedView.n = (patchedView.n || 0) + 1;
  const name = `${id}.control${patchedView.n}.mjs`;
  const copy = new URL(`../../src/views/${name}`, import.meta.url);
  /* Each needle is counted against the source as it stands when its turn comes, so a pair whose
     text an earlier pair already rewrote is caught rather than silently matching nothing. */
  for (let i = 0; i < edits.length; i += 2) {
    const find = edits[i];
    const hits = src.split(find).length - 1;
    if (hits !== 1) {
      console.log(`FATAL: a control's needle matched ${hits} time(s), not once in ${id}.mjs: `
        + JSON.stringify(find));
      console.log("The control is not attached to the code it names.");
      process.exit(4);
    }
    src = src.split(find).join(edits[i + 1]);
  }
  fs.writeFileSync(copy, src);
  try {
    return await import(`/src/views/${name}`);
  } finally {
    fs.rmSync(copy);
  }
}

/**
 * The real module with one needle replaced, imported as a copy.
 *
 * It REFUSES rather than patching nothing. A needle that has gone stale makes a control score the
 * unbroken tree and report PASS, which is the "attached to nothing" lever defect `CLAUDE.md`
 * names -- and the half-matched case is why the count is asserted exactly and not `>= 1`.
 */
function patchedSource(edits) {
  let src = fs.readFileSync(AT, "utf8");
  for (const [find, repl] of edits) {
    const hits = src.split(find).length - 1;
    if (hits !== 1) {
      console.log(`FATAL: a control's needle matched ${hits} time(s), not once: `
        + JSON.stringify(find));
      console.log("The control is not attached to the code it names.");
      process.exit(4);
    }
    src = src.split(find).join(repl);
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "seams-control-"));
  const copy = path.join(dir, "seams.mjs");
  fs.writeFileSync(copy, src);
  return pathToFileURL(copy).href;
}

async function patched(...edits) {
  return import(patchedSource(edits));
}

/* The module's load-time refusal, as a reading. `selfTest` throws on a seam table it cannot serve,
 * so a control that breaks the clamp cannot be IMPORTED -- which is the right answer and is also
 * why the clamp control carries a second needle disabling the throw. Without this, clause 4 would
 * be an assertion about a module that can no longer exist. */
async function loadsWith(edits) {
  try {
    await import(patchedSource(edits));
    return null;
  } catch (e) {
    return e.message;
  }
}

/* The two needles, named once: the clamp control patches both and the refusal clause patches only
 * the first, so the two readings cannot drift apart. */
const CLAMP_NEEDLE = [
  "    const hi = Math.max(lo, bound(s.hi, box, extent - SEAM_FLOOR));",
  "    const hi = bound(s.hi, box, extent - SEAM_FLOOR);",
];
const THROW_NEEDLE = [
  'if (FAILED.length) throw new Error(`src/views/seams.mjs: ${FAILED.join("; ")}`);',
  "void FAILED;",
];

/* The fixture: a window's two dividers, shaped like `src/views/syscount.mjs`' own. The second
 * declares a span, because that is the property clause 3 is about. */
const PANE_W = 300;
const STACK_H = 416;
const table = (box) => [
  { id: "pane", axis: "x", of: (b) => b.w - PANE_W },
  { id: "census", axis: "y", of: (b) => b.h - STACK_H, span: (b) => [b.w - PANE_W, b.w] },
];
const BOX = Object.freeze({ w: 900, h: 538 });

function runClauses(S, clampRefusal) {
  const out = [];
  const clause = (name, pass, detail) => out.push({ name, pass: Boolean(pass), detail });
  const frameAt = (box, off) => S.seamFrame(table(box), box, off);

  /* 1. At rest. The view's own derivation, unchanged -- the seam machinery must not move a layout
   *    nobody has touched, or every window opens somewhere the view did not choose. */
  {
    const f = frameAt(BOX, {});
    clause("an undragged seam rests exactly where its view derives it",
      f[0].pos === BOX.w - PANE_W && f[1].pos === BOX.h - STACK_H,
      `pane ${f[0].pos} (want ${BOX.w - PANE_W}), census ${f[1].pos} (want ${BOX.h - STACK_H})`);
    clause("...and an empty offset table is the same reading as no table at all",
      S.seamFrame(table(BOX), BOX, undefined)[0].pos === f[0].pos,
      "a view that has never been dragged may hold no offsets yet");
  }

  /* 2. The displacement survives a resize. THE clause the whole offset design exists for. */
  {
    const narrow = frameAt(BOX, { pane: -150 });
    const wide = frameAt({ w: BOX.w + 400, h: BOX.h }, { pane: -150 });
    clause("a dragged seam keeps its DISPLACEMENT when the window is resized",
      wide.find((s) => s.id === "pane").pos - narrow.find((s) => s.id === "pane").pos === 400,
      `${narrow[0].pos} at ${BOX.w} wide, ${wide[0].pos} at ${BOX.w + 400} -- the gain must reach `
      + "both sections, so the seam moves by the whole of it");
    clause("...and the pane it was dragged to keep is still the width it was dragged to",
      (BOX.w - narrow[0].pos) === (BOX.w + 400 - wide[0].pos),
      `${BOX.w - narrow[0].pos} px then ${BOX.w + 400 - wide[0].pos} px`);
  }

  /* 3. The floors, both ends. A section squeezed to nothing cannot be recovered: the seam that
   *    would restore it is under the window's own edge. */
  {
    const far = frameAt(BOX, { pane: -100000 });
    const near = frameAt(BOX, { pane: 100000 });
    clause("a seam dragged past its floor stops at the floor and not at the edge",
      far[0].pos === far[0].lo && far[0].lo >= S.SEAM_FLOOR,
      `pos ${far[0].pos}, lo ${far[0].lo}, floor ${S.SEAM_FLOOR}`);
    clause("...and the far end is bounded by the same arithmetic",
      near[0].pos === near[0].hi && near[0].hi <= BOX.w,
      `pos ${near[0].pos}, hi ${near[0].hi}`);
    clause("the floor is wider than the grab zone, so a seam at it is still grabbable",
      S.SEAM_FLOOR > S.SEAM_GRAB,
      `floor ${S.SEAM_FLOOR}, grab ${S.SEAM_GRAB} -- a seam at a floor inside the zone overlaps `
      + "the window's own edge, where the browser owns the pointer");
  }

  /* 4. A window too small for two sections and a divider. The clamp MUST NOT invert. */
  {
    const tiny = { w: 2 * S.SEAM_FLOOR - 20, h: BOX.h };
    const f = frameAt(tiny, { pane: 0 });
    const dragged = frameAt(tiny, { pane: -4000 });
    clause("a window too small for two floors does not invert the clamp",
      f[0].hi >= f[0].lo,
      `lo ${f[0].lo}, hi ${f[0].hi} at ${tiny.w} px -- with hi below lo every input clamps to lo, `
      + "so narrowing a window teleports the seam to the far side");
    clause("...and the seam there sits at its floor whatever it is dragged to",
      dragged[0].pos === S.SEAM_FLOOR && f[0].pos === S.SEAM_FLOOR,
      `undragged ${f[0].pos}, dragged ${dragged[0].pos}, floor ${S.SEAM_FLOOR}`);
  }

  /* 5. The hit test REFUSES. A quantizer here hands every press in the window to a divider. */
  {
    const f = frameAt(BOX, {});
    const on = f[0].pos;
    clause("a press on a seam grabs it",
      S.seamAt(f, on, 200) === "pane" && S.seamAt(f, on + S.SEAM_GRAB, 200) === "pane",
      `at ${on} and at the edge of the zone, ${on + S.SEAM_GRAB}`);
    clause("a press one pixel outside the zone grabs NOTHING, and not the nearest seam",
      S.seamAt(f, on - S.SEAM_GRAB - 1, 200) === null
      && S.seamAt(f, Math.round(on / 2), 200) === null,
      `${on - S.SEAM_GRAB - 1} and ${Math.round(on / 2)} must both refuse: a press that lands in `
      + "a section is that section's press");
  }

  /* 6. The span. A divider inside one section is not reachable from another. */
  {
    const f = frameAt(BOX, {});
    const y = f[1].pos;
    clause("a seam that divides one section is not grabbable from another",
      S.seamAt(f, 10, y) === null,
      `a press at x = 10 on the census seam's own y (${y}) is the TABLE's press; the census `
      + `divider reaches from ${f[1].from} to ${f[1].to}`);
    /* Sampled clear of the OTHER seam's zone, not at the span's own edge. The two dividers meet
     * at a corner -- the pane seam runs the full height and the census seam starts at its x -- so
     * the span's first pixel is inside both zones, and a clause there scores the corner rule
     * rather than the span. Measured: `from + 1` answered `pane`. */
    const clear = f[1].from + S.SEAM_GRAB + 1;
    clause("...and it is grabbable everywhere inside the section it does divide",
      S.seamAt(f, clear, y) === "census" && S.seamAt(f, f[1].to - 1, y) === "census",
      `${clear} and ${f[1].to - 1}, both clear of the pane seam's own ${S.SEAM_GRAB} px zone`);
    clause("where two seams meet at a corner the press goes to the one declared first",
      S.seamAt(f, f[1].from, y) === "pane",
      `at (${f[1].from}, ${y}) both zones contain the point; one of them must win, and a view `
      + "orders its table. Collapsing the two would make the corner dead instead");
    clause("a seam with no declared span reaches the whole box",
      S.seamFrame([{ id: "x", axis: "x", of: () => 400 }], BOX, {})[0].to === BOX.h,
      "the default is the box, so a view states a span only where a section is divided");
  }

  /* 7. The grab is sticky, and 8. only a release ends it. */
  {
    const f = frameAt(BOX, {});
    const st = { seamOffset: {}, seamHeld: null, account: {} };
    const grab = S.seamPressVerb(st, f, f[0].pos, 200, true);
    clause("a press on a seam asks to grab it", /^seamGrab:pane:-?\d+$/.test(grab), grab);
    S.applySeamVerb(st, grab);
    const away = S.seamPressVerb(st, f, 120, 200, false);
    clause("a held seam follows a sample well outside the grab zone",
      /^seamTo:pane:-?\d+$/.test(away),
      `${away || '""'} -- a drag leaves an ${S.SEAM_GRAB} px zone between two samples, so a seam `
      + "that only moved while the pointer was over it stops dead under a normal drag");
    S.applySeamVerb(st, away);
    clause("...and the drag reaches the far side of the window",
      st.seamOffset.pane === 120 - f[0].at,
      `offset ${st.seamOffset.pane} for a pointer at 120 against a default of ${f[0].at}`);
    clause("only a release ends the hold",
      st.seamHeld === "pane"
      && S.applySeamVerb(st, "seamDrop").changed && st.seamHeld === null,
      "a buttonless record is the only thing that clears it");
    clause("...and a release with nothing held costs no repaint",
      S.applySeamVerb(st, "seamDrop").changed === false,
      "every buttonless move takes this branch, so an idle pointer must not redraw the window");
  }

  /* 9. A move that changes nothing reports nothing, and 10. a foreign verb is passed back. */
  {
    const f = frameAt(BOX, {});
    const st = { seamOffset: { pane: -40 }, seamHeld: "pane", account: {} };
    clause("a sample that does not move the seam reports no change",
      S.applySeamVerb(st, "seamTo:pane:-40").changed === false,
      "a pointer held still delivers a sample per frame; each one would otherwise repaint");
    clause("a verb that is not a seam's comes back unanswered",
      S.applySeamVerb(st, "cursorTo:4") === null && S.applySeamVerb(st, "sortBy:2") === null,
      "the view's own reducer must still see every verb this one does not own");
    clause("a malformed seam verb is not answered either",
      S.applySeamVerb(st, "seamTo:pane") === null
      && S.applySeamVerb(st, "seamTo:pane:x") === null,
      "a partial match would set an offset of NaN, which clamps to NaN and hit-tests nothing");
  }

  /* 11. What is drawn is what is grabbable, and 12. what it costs. */
  {
    const f = frameAt(BOX, {});
    const ops = S.seamOps(f, BOX, (n) => Math.round(n * 2), null);
    const lines = ops.filter((o) => o.op === DL_FILL_RECT);
    const census = f[1];
    const line = lines.find((o) => o.a1 === Math.round(census.pos * 2) && o.a2 > 100);
    clause("the line a reader sees spans exactly the zone it can be grabbed in",
      Boolean(line) && line.a0 === Math.round(census.from * 2)
      && line.a2 === Math.round((census.to - census.from) * 2),
      line
        ? `drawn ${line.a0}..${line.a0 + line.a2}, grabbable `
          + `${Math.round(census.from * 2)}..${Math.round(census.to * 2)} (device px)`
        : "no line was drawn at the census seam's own y",
      );
    clause("every seam costs the batch what the module says it does",
      ops.length === f.length * S.SEAM_OPS_EACH,
      `${ops.length} ops for ${f.length} seams at ${S.SEAM_OPS_EACH} each -- a batch one op over `
      + "DL_MAX_OPS draws nothing at all (constraint 293), so an uncounted hairline blanks the "
      + "window at the widest row count");
    clause("a held seam is drawn in a different colour from one at rest",
      S.seamOps(f, BOX, (n) => n, "pane")[0].a4 !== lines[0].a4,
      "a drag that looks identical to a redraw is a drag a reader cannot tell is happening");
  }

  /* 13. A bound that is not a number falls back rather than clamping to NaN. */
  {
    const bad = S.seamFrame(
      [{ id: "b", axis: "x", of: () => 400, lo: () => undefined, hi: NaN }], BOX, {},
    );
    clause("a bound that is not a number falls back to the default floor",
      Number.isFinite(bad[0].lo) && Number.isFinite(bad[0].hi) && Number.isFinite(bad[0].pos),
      `lo ${bad[0].lo}, hi ${bad[0].hi}, pos ${bad[0].pos} -- NaN clamps to NaN, and a seam at `
      + "NaN draws off the window and hit-tests nothing, with no error anywhere");
  }

  /* The module's own load-time assertion, run here too so a reader of this probe sees it. */
  clause("the module refuses to load on a self-inconsistent seam table",
    S.selfTest().length === 0, JSON.stringify(S.selfTest()));
  /* ...and that it REALLY refuses, measured by importing a copy with the clamp broken. A
   * `selfTest` that returns a complaint nobody throws on is a lint, not a gate -- and the base
   * reading above cannot tell the two apart, because a correct module returns an empty list
   * either way. Skipped under a control, where the subject is a patched copy. */
  if (clampRefusal !== undefined) {
    clause("...and the refusal is a THROW and not a returned complaint",
      typeof clampRefusal === "string" && clampRefusal.includes("inverts the clamp"),
      clampRefusal === null
        ? "a copy with the clamp broken imported cleanly, so selfTest is a lint and not a gate"
        : String(clampRefusal));
  }

  return out;
}

/* ── Each view's own wiring ───────────────────────────────────────────────────────────────────
 * The clauses above are about the module. These are about the three views that USE it, and they
 * are a different fact: a view can import the module, declare a correct seam table, draw a correct
 * hairline, and still answer its own row test for every press that lands on the line -- which is a
 * divider that is drawn, is grabbable in theory, and does nothing.
 *
 * `bench/inspect/probe.py` drives a real pointer at ONE of them, in a real browser. This is the
 * other two, and the cost of reaching them there is a tab switch and a second drag per view.
 *
 * Asked through each view's own `pressVerb` at its own published seam position, so neither the
 * position nor the answer is this file's arithmetic.
 */
/** A table per view that keeps every column, so the frame and the press agree about which
 *  boundaries exist.
 *
 *  An empty table is not a neutral fixture: `syscount`'s `columnsFor` withholds the four
 *  `timedOnly` columns when no call carries a duration and `wchan`'s withholds `ON` when no row
 *  names a resource, and since those boundaries are no longer in the frame for such a state, the
 *  press correctly answered nothing for five of them. The fixture, not the view, was wrong -- and
 *  a fixture that draws every column is also the one that exercises every boundary's wiring. */
const FIXTURE_TABLE = {
  syscount: [{ call: "read", calls: 4, fails: 0, timed: 2, lat: 120, max: 90 }],
  /* `resourceKey` is what keeps `ON`: `onCellOf` reads it first, and a row with only an `object`
     of `means: "pipe"` falls through to the dash. */
  wchan: [{
    pid: 7, prog: "sh", pgid: 7, sid: 7, state: "running", waited: 12,
    resourceKey: "pipe:4",
    acct: { call: "read", kind: "parked", object: { means: "pipe", a0: 3 } },
  }],
};

/**
 * The least state each view's `render` reads to reach its own drawing, at dpr 1.
 *
 * `px` is `Math.round` and the ratio is one, so every op below is in CSS px and the rectangles
 * read against the geometry a view declares. A second fixture to `FIXTURE_TABLE` because the two
 * answer different questions -- that one feeds `pressVerb`, this one feeds `render` -- and
 * `bench/columns/probe.mjs` carries a third of its own for the same reason: completing a view's
 * render contract in another file is the duplication this project refuses, so each probe carries
 * only what its own clauses reach.
 */
const RENDER_STATE = {
  syscount: () => ({
    account: { lastSampleMs: 1000, spanMs: 10 }, cursor: 0, excludeSelf: false,
    counter: { openCalls: () => [], census: () => ({ newestT: 0, dropped: 0, records: 0 }) },
    fmt: { count: String, us: String, pct: String }, gridW: 900, made: 0, maxRows: 10,
    mib: () => 0, noCensus: false, procRows: [], px: Math.round, scroll: 0, seamHeld: null,
    seamOffset: {}, selfPid: 5, sortAt: 0, viewH: 560,
    table: [{ call: "read", calls: 4, fails: 0, timed: 2, latMs: 1.2, maxUs: 90, usPerCall: 60 }],
  }),
  wchan: () => ({
    account: { parked: 1, procs: 3, edges: 1, joined: 1, samples: 2, intervalMs: 500, minePct: 1 },
    assumeEnter: false, cursorPid: -1, cursorRow: () => null, edges: [], made: 0, maxRows: 10,
    noPeers: false, parkedOnly: false, paused: false, px: Math.round, rows: [], scroll: 0,
    seamHeld: null, seamOffset: {}, selfPid: 5, std: { errnoName: String, docPathFor: () => "/x" },
    tableW: 900, viewH: 560,
    visible: () => [{
      pid: 7, prog: "sh", pgid: 7, sid: 7, state: "running", waited: 12, resourceKey: "pipe:4",
      acct: { call: "read", kind: "parked", waited: 12, object: { means: "pipe", a0: 3 } },
    }],
  }),
  strace: () => ({
    account: { spanMs: 10 }, anatomy: { path: "", lines: [], errno: 0 }, bandH: 48,
    bandTop: () => 400, filterPid: -1, intoPid: -1, learn: false, lessonAt: () => null,
    lessonScroll: 0, lessons: [], made: 0, maxRows: 10, mode: "steps", noCensus: false,
    paneCursor: 0, paused: false, pinnedSubject: null, procList: () => [], procs: [],
    progOf: () => "sh", px: Math.round, records: [], scroll: 0, seamHeld: null, seamOffset: {},
    selfPid: 5, std: { errnoName: String, docPathFor: () => "/x" }, step: 0, tableW: 900,
    tookAt: [], arg0At: [], viewH: 560, visible: () => [],
  }),
};

/**
 * A text run's own rectangle, in CSS px.
 *
 * Width from `MONO_ADVANCE_PER_PX` and the alignment, which is `bench/columns/probe.mjs`' `inkOf`
 * one axis further on and is deliberately NOT the writer's expression. Height from the size,
 * because `Surface.replay` sets `textBaseline = "top"`, so a run occupies its own size downward
 * from `a1`. A proportional run is priced at the same advance, which over-states its width and
 * under-states nothing -- for a collision reading, an upper bound is the honest direction.
 */
function textRect(ops, i) {
  const head = ops[i];
  const got = textOfOps(ops, i);
  if (!got) return null;
  const w = got.text.length * head.a2 * MONO_ADVANCE_PER_PX;
  const x = head.flags & DLT_RIGHT ? head.a0 - w
    : head.flags & DLT_CENTER ? head.a0 - w / 2 : head.a0;
  return { text: got.text, records: got.records, x, y: head.a1, w, h: head.a2 };
}

/** The overlap of two rectangles, or null. Touching edges are not an overlap: a run that begins
 *  where another ends shares a boundary and no pixel. */
function overlapOf(a, b) {
  const x = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const y = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return x > 0 && y > 0 ? { x, y } : null;
}

/** Every seam rectangle a view's own `render` emitted, told apart from the rest of the drawing by
 *  its INK -- the one field only `seamOps` writes. */
const SEAM_INKS = new Set(Object.values(SEAMS.SEAM_INK));

function collisionsIn(ops) {
  const marks = [];
  const texts = [];
  for (let i = 0; i < ops.length; i += 1) {
    const o = ops[i];
    if (o.op === DL_FILL_RECT && SEAM_INKS.has(o.a4 >>> 0)) {
      marks.push({ x: o.a0, y: o.a1, w: o.a2, h: o.a3 });
    } else if (o.op === DL_TEXT) {
      const r = textRect(ops, i);
      if (r) {
        texts.push(r);
        i += r.records - 1;
      }
    }
  }
  const bad = [];
  for (const m of marks) {
    for (const t of texts) {
      const hit = overlapOf(m, t);
      if (hit) {
        bad.push(`[${m.x},${m.y} ${m.w}x${m.h}] over ${JSON.stringify(t.text.slice(0, 12))} `
          + `by ${hit.x.toFixed(1)}x${hit.y.toFixed(1)}`);
      }
    }
  }
  return { marks: marks.length, texts: texts.length, bad };
}

/* `S` is the seams module the clauses read, and it is a parameter for the same reason
   `runClauses` takes one: a control that patches `src/views/seams.mjs` patches the thing these
   clauses measure too, and a wiring clause resolved against the unpatched global would be reading
   a module the control did not break -- attached to nothing, in `CLAUDE.md` §Verification's
   species. A control over a VIEW passes `swap` and leaves `S` alone. */
async function wiringClauses(swap, S = SEAMS) {
  const out = [];
  const clause = (name, pass, detail) => out.push({ name, pass: Boolean(pass), detail });
  const put = swap || {};
  const views = [];
  for (const [id, metrics] of [["syscount", "SYSCOUNT_METRICS"], ["wchan", "WCHAN_METRICS"],
    ["strace", "STRACE_METRICS"]]) {
    views.push({ id, metrics, mod: put[id] || await import(`/src/views/${id}.mjs`) });
  }
  const W = 900;
  const H = 540;
  for (const v of views) {
    const M = v.mod[v.metrics];
    /* `wchan`'s frame is a function of the rows drawn too, so the count rides the call. The other
     * two take three arguments and ignore a fourth, which is what makes one loop possible.
     *
     * The count is the FIXTURE's own row count and no longer a flat 10, because wchan's band seam
     * floats up to meet a short list and its `pressVerb` resolves that float from the state it is
     * handed -- one row here, not ten. A frame built at ten and a press resolved at one are two
     * readings of two different windows, and the press clause below then aims 144 px from the line
     * and reports the view answered nothing. The two agreed while the float was applied AFTER the
     * frame, because the seam's own `pos` ignored the list entirely then -- which is exactly the
     * defect that changed: the hairline a reader could grab was not where the band was drawn. So
     * this is the fixture catching up with a repair, and `Math.min` against `maxRows` is spelled
     * the way the view spells it rather than assumed. */
    const fixtureRows = Math.min((FIXTURE_TABLE[v.id] || []).length, 10);
    const frame = M.seamFrameFor(W, H, {}, v.id === "wchan" ? fixtureRows : 10);
    clause(`${v.id} publishes a seam frame`,
      Array.isArray(frame) && frame.length >= 1 && frame.every((r) => Number.isFinite(r.pos)),
      JSON.stringify((frame || []).map((r) => [r.id, r.pos])));

    /* ...and a column boundary is marked by its hairline ALONE. A section divider's grip is three
     * 10 px ticks reaching across the line, which is right in a 40 px floor and wrong in a header
     * gutter: the gutter is two characters of the table's own text, so a tick spans most of it and
     * reads as an underscore between two column names. Asserted on the ops the view would DRAW and
     * not on the flag, because the flag is a declaration and the rectangles are what a reader sees;
     * `grip-on-a-column-boundary` is the world where the declaration is reversed.
     *
     * The section seams keep theirs, which is the half that makes this a shape and not a removal:
     * the two kinds of divider are told apart by what they divide and not by the view they are in,
     * so each frame is partitioned here rather than filtered. */
    const cols = (frame || []).filter((r) => String(r.id).startsWith("col:"));
    const sections = (frame || []).filter((r) => !String(r.id).startsWith("col:"));
    const marksFor = (rows) => S.seamOps(rows, { w: W, h: H }, (n) => Math.round(n), null).length;
    clause(`${v.id} marks a column boundary with its hairline and nothing else`,
      cols.length >= 1 && marksFor(cols) === cols.length,
      `${marksFor(cols)} rectangle(s) for ${cols.length} column boundar(ies); a grip here is `
      + `${S.GRIP_MARKS} ticks of ${S.GRIP_LEN} px in a gutter two characters wide`);
    clause(`...and ${v.id} keeps the grip on the dividers that have room for one`,
      sections.length >= 1 && marksFor(sections) === sections.length * S.SEAM_OPS_EACH,
      `${marksFor(sections)} rectangle(s) for ${sections.length} section divider(s), wanted `
      + `${sections.length * S.SEAM_OPS_EACH}; a divider over a ${S.SEAM_FLOOR} px floor has room`);
    /* ...and the mark a reader is shown does not sit on the words it divides. The owner's report:
     * *"the icon signifying this is draggable is interfering with the column names"*. A column
     * boundary divides a band that is full of text, so a mark centred in that band crosses every
     * head -- measured through these three views' own `render` at dpr 1 before the gutter existed:
     * 18 rectangles over six syscount heads, 18 over five wchan heads and 15 over four strace
     * heads, the grip reaching 5 px into the words either side and the hairline landing on a
     * left-aligned head's first glyph, the two sharing an x by construction.
     *
     * Asked of the whole display list and not of the head row, because a cell is a text run too
     * and a band that reached one row down would collide with the figures rather than the names.
     * The rectangles are the view's OWN ops; what this file supplies is the intersection. */
    let drew = null;
    try {
      drew = collisionsIn(v.mod.render(RENDER_STATE[v.id]()));
    } catch (e) {
      drew = { marks: 0, texts: 0, bad: [`render threw ${e.constructor.name}: ${e.message}`] };
    }
    clause(`${v.id}'s seam marks are clear of every word it draws`,
      drew.bad.length === 0,
      drew.bad.slice(0, 3).join(" | ")
      || `${drew.marks} seam rectangle(s) against ${drew.texts} text run(s), none intersecting`);
    if (!Array.isArray(frame) || !frame.length) continue;
    for (const seam of frame) {
      /* A state object carrying the fields each view's OWN press path reads, plus the two the seam
       * needs. Everything else defaults, which is what a view does when the host forgets
       * a field. */
      const st = {
        seamOffset: {}, seamHeld: null, account: {}, maxRows: 10, scroll: 0, viewH: H,
        tableW: W, table: FIXTURE_TABLE[v.id] || [], records: [],
        rows: FIXTURE_TABLE[v.id] || [], parkedOnly: false, cursorPid: -1,
        mode: "steps", step: 0, bandH: v.mod.PLAIN_BAND_H, bandTop: frame[0].pos,
      };
      const mid = seam.from + (seam.to - seam.from) / 2;
      const x = seam.axis === "x" ? seam.pos : mid;
      const y = seam.axis === "x" ? mid : seam.pos;
      const got = v.mod.pressVerb(st, x, y, true);
      /* Every seam in the frame now owns its own pixels, so the press must answer the seam it
         landed on and nothing else. This used to accept a SECTION seam instead where the two
         shared a line: a column anchored at `fromRight: 0` sits on the table's right edge, which
         in syscount and strace IS the pane divider, and those presses went to the pane. That is no
         longer a world `colSeams` can build -- it declares no boundary for a column anchored at
         the edge, because the edge is the section's line -- and `bench/columns/probe.mjs` asserts
         per view that no section seam is within a boundary's grab zone. So the acceptance is
         removed rather than kept as a tolerance: if a collision ever returns, this goes red where
         it used to pass. */
      const wantId = seam.id;
      clause(`${v.id}'s press on its ${seam.id} seam asks to grab it, not to move a row`,
        typeof got === "string" && got.startsWith(`seamGrab:${wantId}:`),
        `answered ${JSON.stringify(got)} at (${x}, ${y}); a row or pane verb here is a divider `
        + "that is drawn and does nothing, because its test runs after theirs");
      /* The reducer is asked with a verb this file SPELLS, and not with the one the press
       * returned. Press routing and reducer routing are two facts about a view: a press tested
       * after the row list never reaches the reducer, and a reducer that passes a seam verb
       * through never answers one -- and gating these on the press above would make the second
       * fact disappear whenever the first broke, which is a clause the harness cannot account
       * for rather than a clause that failed. Measured: `wchan-seam-after-rows` reported three
       * clauses as "names no such clause" before this split. */
      const done = v.mod.applyVerb(st, `seamGrab:${seam.id}:0`);
      clause(`...and ${v.id}'s reducer answers ${seam.id} rather than passing it through`,
        done && done.changed === true && st.seamHeld === seam.id,
        `changed ${done && done.changed}, held ${JSON.stringify(st.seamHeld)}`);
      const away = st.seamHeld ? v.mod.pressVerb(st, x - 200, y - 200, false) : "";
      clause(`...and ${v.id} keeps the ${seam.id} grab when the pointer leaves the zone`,
        typeof away === "string" && away.startsWith(`seamTo:${seam.id}:`),
        `answered ${JSON.stringify(away)} 200 px away with the button held`);
      clause(`...and ${v.id} ends the ${seam.id} grab on a release and only then`,
        v.mod.releaseVerb(st) === "seamDrop"
        && v.mod.applyVerb(st, "seamDrop").changed === true && st.seamHeld === null,
        `releaseVerb answered ${JSON.stringify(v.mod.releaseVerb({ seamHeld: seam.id }))}`);
    }
  }
  /* And the view with NO seam says so, rather than declaring an empty table nobody reads. A grip
   * on a one-section window is a control that does nothing; the honest shape is no seam at all. */
  const dbg = await import("/src/views/debugfs.mjs");
  clause("the one-section view declares no seam and no frame",
    typeof dbg.DEBUGFS_METRICS.seamFrameFor !== "function",
    "debugfs is one table; a divider there would divide nothing");

  /* ── What the pane seam carries with it, and which band is hit-tested ────────────────────
   * The trace view has FIVE geometries derived from its right-hand edge -- the timeline track, the
   * tick columns, the thumb, the scrub's inverse and the transport button -- and each was a second
   * expression spelling `PANE_W`, so dragging the pane moved the table and left all five behind.
   * The reader's words: *"live button is static, same with the timeline"*. A clause per geometry
   * rather than one over the shared helper, because the defect was that they did NOT share it.
   */
  const xr = put.strace || await import("/src/views/strace.mjs");
  const XM = xr.STRACE_METRICS;
  const DX = -150;
  /* A WIDER box than the rest of this file's, and the reason is the content-sized table: the trace
   * table's columns are sized from their own widest cells, so `SEAM_PANE.lo` is the content's own
   * width and at 900 px the table is already resting on it. The pane seam cannot move left at all
   * there, so `rest` and `drag` are the same five numbers and all four clauses pass over a lever
   * that moved nothing -- the inert species of `CLAUDE.md` §Verification. The guard clause below is
   * what refuses that world rather than reading it as agreement. */
  const WX = 1280;
  const at = (off) => ({
    right: XM.tableRightFor(WX, off),
    track: XM.trackWidthFor(WX, off),
    transport: XM.transportBoxFor(WX, off).x,
    thumb: XM.xOfStep(99, 100, WX, off),
    pane: XM.paneLeftFor(WX, off),
  });
  const rest = at({});
  const drag = at({ pane: DX });
  clause("the trace view's pane seam really moves at the width these clauses are asked at",
    drag.pane - rest.pane === DX,
    `pane ${rest.pane} -> ${drag.pane} (moved ${drag.pane - rest.pane}, wanted ${DX}); a clamped `
    + "drag makes every clause below agree in both worlds");
  for (const k of ["right", "track", "transport", "thumb"]) {
    /* The thumb at the LAST step is the one that lands on the track's right edge, so it moves by
     * the whole displacement; a thumb mid-track would move by a fraction and agree with a geometry
     * derived from half the width, which is a sample chosen where the patch leaves it correct. */
    clause(`the trace view's ${k} moves with the pane seam, by the same distance`,
      drag[k] - rest[k] === DX,
      `${k} ${rest[k]} -> ${drag[k]} (moved ${drag[k] - rest[k]}, wanted ${DX})`);
  }
  clause("...and the track still stops short of the pane it was narrowed by",
    drag.track + S.SEAM_W <= drag.pane && rest.track + S.SEAM_W <= rest.pane,
    `track ${drag.track} against pane at ${drag.pane}; a track running under the pane is the `
    + "timeline drawn through the process list");
  /* The band a press is tested against must be the band that is DRAWN. A view handed no `bandH`
   * falls back to the LEARN band, so the trace tab -- which draws the plain one -- had its divider
   * hit-tested 148 px up in the step rows. The reader's words: *"the bottom bit does not drag even
   * though it looks like it should"*. Both heights are asked, because agreeing on one is what the
   * fallback already did. */
  for (const bandH of [xr.PLAIN_BAND_H, xr.LEARN_BAND_H]) {
    const drawn = XM.bottomTopFor(H, bandH, {});
    const hit = XM.seamFrameFor(W, H, {}, bandH)[0].pos;
    clause(`the band seam is hit-tested where a ${bandH} px band is drawn`,
      drawn === hit,
      `drawn at ${drawn}, grabbable at ${hit}; a gap here is a hairline whose zone is `
      + "somewhere else on the screen");
  }

  /* ── wchan's band is drawn where its seam IS, at every list length ────────────────────────
   * The same defect as the two clauses above, one view over, and reached by a different route: not
   * a fallback height but a FLOAT. wchan's band lifts to meet a short list, and that lift used to
   * be a `Math.min` applied to the frame's answer rather than a displacement fed through it -- so
   * the band moved and its hairline did not. The owner: *"the bottom tab view teleports the tab on
   * first move"*.
   *
   * Asked at several list lengths, because the two agree exactly when the list is long enough to
   * push the band to its bottom-anchored default -- which is the state a 20-row fixture is in, and
   * a clause asked only there would have passed over the whole defect.
   *
   * The press is asked separately from the position. They are two facts: a band drawn away from
   * its line is a line in the wrong place, and a band whose own top edge refuses a press is a
   * control a reader cannot take hold of. Measured before the repair, on a two-row list: drawn at
   * 126, grabbable at 302, `seamAt` answering `null` on the band's own edge, and a press on the
   * line a reader could find moving the band 177 px on the first sample.
   */
  const wc = views.find((v) => v.id === "wchan");
  if (wc) {
    const WM = wc.mod[wc.metrics];
    const teleported = [];
    const refused = [];
    for (const rows of [0, 1, 2, 4, 8, 20]) {
      const drawn = WM.bandTopHeld(W, H, {}, rows);
      const frame = WM.seamFrameFor(W, H, {}, rows);
      const hit = frame.find((s) => s.id === "band");
      if (!hit || drawn !== hit.pos) {
        teleported.push(`${rows} rows: drawn ${drawn}, grabbable ${hit && hit.pos}`);
      }
      if (S.seamAt(frame, W / 2, drawn) !== "band") {
        refused.push(`${rows} rows: a press at the band's own top (${drawn}) answered `
          + `${JSON.stringify(S.seamAt(frame, W / 2, drawn))}`);
      }
    }
    clause("wchan's band is drawn exactly where its seam is, at every list length",
      teleported.length === 0, teleported.join("; ")
        || "6 list lengths from 0 to 20 rows, the band's top and its hairline one number");
    clause("...and a press on the band's own top edge grabs it",
      refused.length === 0, refused.join("; ")
        || "6 list lengths, every one grabbable at the edge a reader can see");
    /* ...and the float still STOPS once a reader has stated the band's size, which is the decision
       `SEAM_BAND` records and the half a repair here could quietly drop: a dragged seam that went
       on floating would move under a reader every time a process parked. */
    const held = [0, 1, 2, 4, 8, 20].map((r) => WM.bandTopHeld(W, H, { band: -60 }, r));
    clause("...and a dragged band stops floating with the list",
      new Set(held).size === 1,
      `held tops ${held.join(",")}; a dragged divider that still floats moves whenever a process `
      + "parks");
  }

  /* ── syscount's census: every meter keeps a graph, and the seam that sizes them can move ──────
   *
   * The owner: *"on reload of kernel syscall view the graphic disappears for more metrics. the
   * graphic should stay, and it should be resizable as well"*. Two separable facts, one clause
   * each, because the shipped world broke them for two different reasons and a single clause would
   * have been satisfied by half a repair.
   *
   * The reading went away AFTER a reader had already seen it, which is what makes it read as a
   * reload. `src/bin/syscount.mjs` paints its first frame at `DEFAULT_H` -- the design height, and
   * the height its surface is sized at -- and the first `WEV_CLIENT` then hands `relayout` the real
   * client box, which the work area can clamp shorter. Measured on this tree before the repair,
   * through the view's OWN `censusPanelsFor`: four panels at 520 px and above, THREE from 440 to
   * 500, two at 400 and below. So a window a little short drew four graphs once and three ever
   * after, with nothing thrown and the `+1 more` run as the only mark.
   *
   * The floor is DERIVED from the view's own published figures and is not a height chosen here: the
   * footer, the half-gap, the heads, the pane's resting rows and four panels at the graph's floor.
   * It computes 386 against a design height of 526, and both its edges are asserted -- 385 draws
   * three and says so, 386 draws four -- because a floor stated only from above is a floor nothing
   * holds it to. Every integer height from it to 1400 is asked, rather than a handful: the panel
   * count is a `Math.floor` of a ratio and a sampled sweep steps over exactly the heights where
   * such a thing goes wrong.
   */
  const sc = views.find((v) => v.id === "syscount");
  if (sc) {
    const SM = sc.mod[sc.metrics];
    const meters = SM.METERS.length;
    const floorH = SM.FOOT_H + SM.PANE_GAP / 2 + SM.HEAD_H + SM.PANE_REST_H
      + meters * (SM.CEN_CHROME_H + SM.CEN_GRAPH_FLOOR);
    const short = [];
    const stuck = [];
    for (let h = floorH; h <= 1400; h += 1) {
      const panels = SM.censusPanelsFor(h, {});
      if (panels !== meters) short.push(`h=${h} drew ${panels} of ${meters}`);
      const cen = SM.seamFrameFor(W, h, {}).find((r) => r.id === "census");
      /* Travel in BOTH directions, and `>` rather than `>=` on each: a seam resting exactly on a
         bound is a divider a reader can press, watch turn its held colour, and not move -- which is
         the live-looking control one step removed, and is what the shipped resting stack produced
         at every height under 520. */
      if (!cen || !(cen.pos > cen.lo && cen.hi > cen.pos)) {
        stuck.push(`h=${h} lo=${cen && cen.lo} pos=${cen && cen.pos} hi=${cen && cen.hi}`);
      }
    }
    clause("syscount draws a graph for every meter at every height its own floor fits",
      short.length === 0,
      short.slice(0, 3).join("; ")
      || `${1400 - floorH + 1} integer heights from ${floorH} to 1400, every one drawing all `
      + `${meters} meters' graphs`);
    clause("...and the seam that sizes those graphs can be dragged at every one of them",
      stuck.length === 0,
      stuck.slice(0, 3).join("; ")
      || `${1400 - floorH + 1} heights, every one with the census seam clear of both its bounds`);
    /* ...and the window too short for them is still honest about it. The `+N more` run is D7's own
       refusal on this band -- a reading that is simply absent is a clean picture of an incomplete
       one -- so a repair that kept four panels by drawing one off the bottom edge, or by dropping
       the run, would be the worse answer. Asked through `render` and not through the panel count,
       because the count going down is not the same fact as the names being drawn. */
    const low = floorH - 1;
    const drewLow = sc.mod.render({ ...RENDER_STATE.syscount(), viewH: low });
    const named = [];
    for (let i = 0; i < drewLow.length; i += 1) {
      if (drewLow[i].op !== DL_TEXT) continue;
      const got = textOfOps(drewLow, i);
      if (got && got.text.startsWith("+") && got.text.includes("more")) named.push(got.text);
    }
    clause("...and the window one pixel too short draws fewer and names the ones it dropped",
      SM.censusPanelsFor(low, {}) < meters && named.length === 1,
      `at ${low} px it drew ${SM.censusPanelsFor(low, {})} of ${meters} and said `
      + `${JSON.stringify(named.join(" | "))}; at ${floorH} px it draws all ${meters}`);
  }
  return out;
}

/* ── Controls ─────────────────────────────────────────────────────────────────────────────────
 * Each is the real module with ONE needle replaced, and each declares the clauses it must move and
 * nothing else. A control that moves more has broken something adjacent; one that moves less is
 * attached to nothing.
 */
const CONTROLS = [
  {
    name: "absolute-position",
    mod: await patched([
      "    const want = at + (Number.isFinite(off[s.id]) ? off[s.id] : 0);",
      "    const want = Number.isFinite(off[s.id]) ? off[s.id] + 0 * at : at;",
    ]),
    why: "the dragged seam is stored as a position rather than as a displacement -- which is what "
      + "a reader writes first, because the pointer gives you a position. The layout is correct "
      + "until the window is resized, and then the whole of the gain goes to one section.",
    moves: [
      "a dragged seam keeps its DISPLACEMENT when the window is resized",
      "...and the pane it was dragged to keep is still the width it was dragged to",
    ],
  },
  {
    name: "nearest-seam",
    mod: await patched([
      "    if (Math.abs(v - s.pos) <= grab && w >= s.from && w <= s.to) return s.id;\n"
      + "  }\n  return null;",
      "    if (w >= s.from && w <= s.to) return s.id;\n  }\n  return null;",
    ]),
    why: "the hit test answers whichever seam's span the point is in, with no distance test -- the "
      + "quantizer shape `cellAtPoint` has and `itemAtPoint` must not (constraint 320). Every "
      + "press in the window then belongs to a divider, so no row can be selected at all.",
    /* THREE clauses, declared rather than narrowed. Without the zone, the first seam's span covers
       the whole height, so it swallows the census's own y too -- the span clauses move for the
       same single cause, and a control patched to move only one would have to keep a distance test
       it is the absence of. */
    moves: [
      "a press one pixel outside the zone grabs NOTHING, and not the nearest seam",
      "a seam that divides one section is not grabbable from another",
      "...and it is grabbable everywhere inside the section it does divide",
    ],
  },
  {
    name: "track-ignores-the-seam",
    /* The trace view as it SHIPPED, kept verbatim: the track's width spelled from the constant
       `PANE_W` instead of the resolved pane. A view's wiring again, so it carries its own
       `swap`. */
    swap: {
      strace: await patchedView(
        "strace",
        "  trackWidthFor: (wCss, off) => Math.max(1, STRACE_METRICS.tableRightFor(wCss, off) - PAD),",
        "  trackWidthFor: (wCss, off) => Math.max(1, 0 * (off ? 1 : 1)\n"
        + "    + Math.max(TABLE_W, wCss) - PAD - PANE_W - PANE_GAP - PAD),",
      ),
    },
    why: "the timeline's width comes from the pane's DESIGN width rather than the one a reader "
      + "dragged it to, so the track, its ticks and its thumb all stay where the undragged pane "
      + "left them. The table's right edge moves and the timeline under it does not, so the track "
      + "runs on through the process list -- which is the defect as it was reported: "
      + "\"syscall trace doesn't work well with the resizing ... same with the timeline\".",
    /* THREE clauses, and WHICH three is the finding: the thumb moves because it is derived from
       the track, which is the sharing this needle removes everywhere EXCEPT the transport button.
       That button reads `tableRightFor` directly, so it is still right in this world -- one of
       five geometries surviving a break in the other four is exactly why each gets its own
       clause rather than one over the helper they were supposed to share. */
    moves: [
      "the trace view's track moves with the pane seam, by the same distance",
      "the trace view's thumb moves with the pane seam, by the same distance",
      "...and the track still stops short of the pane it was narrowed by",
    ],
  },
  {
    name: "transport-ignores-the-seam",
    swap: {
      strace: await patchedView(
        "strace",
        "    const right = STRACE_METRICS.tableRightFor(wCss, off);",
        "    const right = STRACE_METRICS.tableRightFor(wCss) + 0 * (off ? 1 : 1);",
      ),
    },
    why: "the pause/play box is positioned from the undragged pane, so the drawn button and the "
      + "box `inTransport` tests are the same expression and BOTH wrong -- they agree with each "
      + "other and disagree with the window. The reader's words: \"live button is static\". It is "
      + "the companion half of `track-ignores-the-seam` and moves a disjoint clause, which is what "
      + "stops the two proving one fact twice.",
    moves: ["the trace view's transport moves with the pane seam, by the same distance"],
  },
  {
    name: "no-span",
    mod: await patched([
      "    if (Math.abs(v - s.pos) <= grab && w >= s.from && w <= s.to) return s.id;",
      "    if (Math.abs(v - s.pos) <= grab) return s.id;",
    ]),
    why: "the cross axis is not tested, so a divider inside the right column is grabbable across "
      + "the whole window. This is the world the module shipped in for one commit: a press at "
      + "x = 10 on the census seam's y re-divided a column the reader was not pointing at.",
    moves: ["a seam that divides one section is not grabbable from another"],
  },
  {
    name: "not-sticky",
    mod: await patched([
      "  if (st.seamHeld) {\n    const off = seamOffsetFor(frame, st.seamHeld, xCss, yCss);\n"
      + "    return off === null ? \"\" : `seamTo:${st.seamHeld}:${off}`;\n  }\n",
      "",
    ]),
    why: "the held seam is not consulted, so a sample only moves a seam while the pointer is still "
      + "inside the 8 px grab zone. A drag at any speed leaves it between two frames, so the seam "
      + "moves a few pixels and stops -- which reads as a divider with a secret limit and sends a "
      + "reader looking for a clamp that is correct.",
    /* TWO clauses and not three. `only a release ends the hold` holds here, and the precision is
       the finding: the release lives in `applySeamVerb` and this needle is in `seamPressVerb`, so
       the hold is still set and still cleared -- it just never moves anything. A control that
       moved both would not tell the sticky READ from the sticky WRITE. */
    moves: [
      "a held seam follows a sample well outside the grab zone",
      "...and the drag reaches the far side of the window",
    ],
  },
  {
    name: "wchan-seam-after-rows",
    /* A VIEW's wiring and not the module's, which is why it carries its own `swap`: every other
       control here patches `src/views/seams.mjs`, and a view importing the real module is correct
       in all of those worlds. The seam can be perfect and still be unreachable. */
    swap: {
      wchan: await patchedView(
        "wchan",
        "  if (seam) return seam;\n  /* `down` guards the TOGGLE",
        "  if (false && seam) return seam;\n  /* `down` guards the TOGGLE",
      ),
    },
    why: "the row list's hit test answers a press that landed on the divider, because the seam is "
      + "tested after it rather than before. The divider is drawn, the module is correct, and the "
      + "press selects the row underneath -- so the window looks like it has a resizable seam and "
      + "has a row that jumps when you try to drag it.",
    /* PRESS routing only -- the grab and the sticky follow both go through `pressVerb`, while the
       reducer and the release are a different wiring this needle does not touch. Declaring all four
       scored a world where two of them were not evaluated at all.
       The list is two per seam and wchan has six: the band plus five column boundaries, which all
       route through the one `pressVerb` this needle disables. The breadth is the finding -- a
       single branch carries every divider in the window -- and it is enumerated rather than
       summarised, because a control satisfied by "a lot of things broke" verifies nothing.
       SIX and not five. The note here said `WAITED (ms)` is anchored at `fromRight: 0` so its
       boundary IS the table's right edge and `colSeams` declares none for it; that is wrong about
       this module and has been since the width model landed. `colSeams` excludes only the FIRST
       column, because under a box model a column at the right edge is divided by its own LEFT
       division, which is nowhere near the edge -- `src/views/columns.mjs` carries that reversal as
       a standing note and the exclusion it replaced. The boundary was in the frame and drawn the
       whole time; what kept the clause out of this list is that the probe used to aim its press
       with a row count the view did not share, so `WAITED (ms)` answered "" in both worlds and read
       as held intact. */
    moves: [
      "wchan's press on its band seam asks to grab it, not to move a row",
      "...and wchan keeps the band grab when the pointer leaves the zone",
      ...["col:COMMAND", "col:PGID", "col:SID", "col:WCHAN", "col:ON", "col:WAITED (ms)"].flatMap(
        (id) => [
          `wchan's press on its ${id} seam asks to grab it, not to move a row`,
          `...and wchan keeps the ${id} grab when the pointer leaves the zone`,
        ],
      ),
    ],
  },
  {
    name: "wchan-float-after-the-frame",
    /* A VIEW's wiring, like `wchan-seam-after-rows`: `src/views/seams.mjs` is correct in this
       world and cannot be otherwise -- it is never told the band floats. The defect is that the
       view asked it for a position and then drew somewhere else. */
    swap: {
      /* TWO needles, and the second one is why: the first alone is a NO-OP. Putting the `Math.min`
         back while the float is still fed through `seamFrame` leaves `frame[0].pos` already AT the
         float, so the min compares a number with itself and the control reports moving nothing over
         a world it did not build -- which is exactly the inert lever `CLAUDE.md` warns about, met
         here on the first attempt. The offset injection has to go back to a plain `off` for the
         frame to be the undragged default again. */
      wchan: await patchedView(
        "wchan",
        "    held || !floatOff ? off : { ...off, [SEAM_BAND.id]: floatOff },",
        "    off,",
        "  return { frame, top: frame[0].pos };",
        "  return {\n    frame,\n    top: held\n      ? frame[0].pos\n"
        + "      : Math.min(frame[0].pos, ROWS_TOP + rowsShown * ROW_H + BAND_GAP),\n  };",
      ),
    },
    why: "the band's float applied AFTER the frame instead of through it, which is how this "
      + "shipped. The band lifts to meet a short list and the hairline, the grab zone and every "
      + "bound stay at the bottom-anchored default, so the line a reader can grab is nowhere near "
      + "the band they can see: measured on a two-row list at the default height, the band drawn "
      + "at "
      + "126 and its hairline at 302, `seamAt` refusing a press on the band's own top edge, and a "
      + "press on the line a reader can find moving the band 177 px on the first sample. The "
      + "owner: *\"the bottom tab view teleports the tab on first move\"*",
    /* The float is also unclamped in this world -- it is a `Math.min` against the seam's `of` and
       never against its `lo` -- so a zero-row list draws the band at 78 where the floor is 94,
       over the column heads. That is the second clause, and it is the one a repair that merely
       moved the `Math.min` into the right place would still fail.
       The three press-routing clauses hold here: `pressVerb` resolves the same frame the drawing
       does, so the press is consistently aimed at the WRONG place rather than at two places. A
       control is not required to break everything about its subject, and saying which half it
       leaves correct is what distinguishes this from `wchan-seam-after-rows`. */
    moves: [
      "wchan's band is drawn exactly where its seam is, at every list length",
      "...and a press on the band's own top edge grabs it",
    ],
  },
  /* The census as it SHIPPED, in two halves and not one world, because the two clauses above have
     two causes and a single control would have reported one fact twice. Each restores one
     expression in `src/views/syscount.mjs` and each moves exactly one clause -- which is the
     measurement: the graph's floor decides how many panels fit, and the stack's resting floor
     decides whether the seam has anywhere to go, and neither implies the other. Running both is the
     tree the report was written against. */
  {
    name: "graph-floor-at-the-resting-height",
    swap: {
      syscount: await patchedView(
        "syscount",
        "const cenGraphHFor = (room) => Math.max(CEN_GRAPH_FLOOR, Math.min(CEN_GRAPH_MAX,",
        "const cenGraphHFor = (room) => Math.max(CEN_GRAPH_MIN, Math.min(CEN_GRAPH_MAX,",
      ),
    },
    why: "the graph's RESTING height is used as its floor, so a panel cannot degrade and the stack "
      + "gives up a whole meter instead. 44 px is the right resting figure -- it is what the "
      + "design "
      + "height is derived from -- and as a hard floor it is what made the fourth reading "
      + "disappear: measured through the view's own `censusPanelsFor`, four panels at a 520 px "
      + "client box and above, three from 440 to 500, two at 400 and below.",
    /* ONE clause. The seam still has travel in this world -- the resting stack is unchanged, so the
       divider moves and the graphs it sizes simply stop short of a fourth panel. A reader can drag
       it and watch three panels grow, which is the version of this that looks like it works. */
    moves: [
      "syscount draws a graph for every meter at every height its own floor fits",
    ],
  },
  {
    name: "stack-floor-at-four-panels",
    swap: {
      syscount: await patchedView(
        "syscount",
        "    Math.max(cenRestStackFor(box.h), Math.round(box.h * CEN_COLUMN_SHARE)),",
        "    Math.max(CEN_STACK_H, Math.round(box.h * CEN_COLUMN_SHARE)),",
      ),
    },
    why: "the stack rests at four PREFERRED panels whatever the column can hold, which on a short "
      + "window is a floor the column cannot reach: `seamFrame` clamps the seam to `lo`, the "
      + "census "
      + "takes the whole column, the parked pane is left its one-row minimum, and the divider has "
      + "no upward travel at all. Measured at a 440 px client box, where the resting position and "
      + "the floor were both 57 -- so a reading lost to a short window could not be dragged back, "
      + "which is the second half of the report: *\"it should be resizable as well\"*.",
    /* TWO clauses, and which two is the finding. The panel COUNT holds: with the graph free to
       degrade, a seam pinned at `lo` hands the stack the whole column -- more room than it rests
       with -- so all four panels fit and the only thing missing is the gesture. What moves beside
       the travel is the floor's own lower edge, because the floor is DERIVED from the resting
       stack: with the pane's resting rows given back to the census, four panels fit at 385 too, so
       the clause asserting that 385 draws three and names the one it dropped is asserting something
       this world does not do. Both are consequences of one expression, which is why they are
       declared rather than narrowed. */
    moves: [
      "...and the seam that sizes those graphs can be dragged at every one of them",
      "...and the window one pixel too short draws fewer and names the ones it dropped",
    ],
  },
  {
    name: "grip-on-a-column-boundary",
    /* The grip put back on a column boundary, which is how the three views shipped. A module patch
       and not a view's, because `grip: false` is a property of a column BOUNDARY and is declared
       once, in `src/views/columns.mjs`; the views declare only where their band is. */
    mod: await patched([
      "    if (s.grip === false) continue;",
      "    void s.grip;",
    ]),
    why: "a column boundary carrying a grip. The marks reach ACROSS the seam -- `GRIP_LEN` wide "
      + "and centred on the line -- so each is a 10 px horizontal tick in a header gutter a few "
      + "pixels deep, which is an underscore between two column names. The owner reported it "
      + "twice: first as \"the icon signifying this is draggable is interfering with the column "
      + "names\", "
      + "then, after the band gained its gutter, as marks that \"read as typos\". Nothing raises, "
      + "every geometry is correct, and the boundary is grabbable exactly where it is now.",
    /* Three clauses, one per view, and the SECTION half of each pair holding is the finding: the
       patch puts a grip on every boundary, so a divider that should carry one still does and only
       the column boundaries change. The wiring clauses hold too, and must -- `from` and `to` are
       untouched, so nothing a press, a drag or a release can see has moved. The collision clauses
       hold as well, measured: the half-gutter either side of a boundary is 6.6 px and a tick
       reaches 5, so a restored grip no longer lands ON a word. That is why the mark is asserted by
       its op count rather than by an intersection -- the intersection was the 2026-12 defect and
       the gutter closed it, leaving the ticks legible-looking and still wrong. */
    moves: [
      "syscount marks a column boundary with its hairline and nothing else",
      "wchan marks a column boundary with its hairline and nothing else",
      "strace marks a column boundary with its hairline and nothing else",
    ],
  },
  {
    name: "inverted-clamp",
    /* TWO needles. The first is the defect; the second disables the module's own load-time
       refusal, without which this world cannot be imported at all -- which is the stronger
       guarantee and is asserted separately, below. */
    mod: await patched(CLAMP_NEEDLE, THROW_NEEDLE),
    why: "the far bound is not floored at the near one, so a window narrower than two sections "
      + "PUBLISHES `hi < lo`. Measured here and worth stating exactly, because the obvious claim "
      + "is wrong: the POSITION does not move, since `Math.max(lo, Math.min(hi, want))` answers "
      + "`lo` either way. What breaks is the bound a caller reads -- `seamFrame`'s `hi` is what a "
      + "view sizes a section against and what a driver aims at, and an upper bound below the "
      + "lower one describes a seam with no legal position as though it had a range.",
    /* The second clause this control once declared -- that the seam sits at its floor -- does NOT
       move, and that is the measurement: the outer `Math.max` makes the inversion invisible to
       every position. Leaving it declared would have scored a world it cannot see. */
    moves: [
      "a window too small for two floors does not invert the clamp",
      "the module refuses to load on a self-inconsistent seam table",
    ],
  },
];

/* ── Report ─────────────────────────────────────────────────────────────────────────────────── */
const CONTROL = process.argv.includes("--control") || process.argv.includes("--prove-failure");
const base = runClauses(SEAMS, await loadsWith([CLAMP_NEEDLE])).concat(await wiringClauses());
for (const c of base) console.log(`${c.pass ? "ok  " : "FAIL"}  ${c.name}\n        ${c.detail}`);
const passed = base.filter((c) => c.pass).length;
console.log(`\n${passed} of ${base.length} clauses`);
console.log("NOT scored here: whether a reader's press lands on the line. These are the ops' own "
  + "arithmetic; `bench/inspect/probe.py` drives a real pointer at a real window.");

let problem = false;
if (CONTROL) {
  const wasRed = base.filter((c) => !c.pass).map((c) => c.name);
  for (const control of CONTROLS) {
    /* The wiring clauses run in every control's world too, with that control's own view swap. A
       control over the module must leave every view's wiring intact, and the one control over a
       view must leave the module's clauses intact -- neither direction is asserted if the two
       halves are scored separately. */
    const got = runClauses(control.mod || SEAMS, undefined)
      .concat(await wiringClauses(control.swap, control.mod || SEAMS));
    const byName = new Map(got.map((c) => [c.name, c]));
    const red = got.filter((c) => !c.pass).map((c) => c.name);
    const unexpected = red.filter((n) => !control.moves.includes(n) && !wasRed.includes(n));
    const unmoved = control.moves.filter((n) => byName.get(n) && byName.get(n).pass);
    const unknown = control.moves.filter((n) => !byName.has(n));
    const ok = !unexpected.length && !unmoved.length && !unknown.length;
    if (!ok) problem = true;
    console.log(`\ncontrol ${control.name}: ${ok ? "ok" : "REFUSES"}`);
    console.log(`  ${control.why}`);
    console.log(`  declared to move ${control.moves.length}, moved ${red.length}: `
      + `${red.join(" | ") || "nothing"}`);
    console.log(`  held intact: ${got.length - red.length} of ${got.length}`);
    if (unknown.length) console.log(`  names no such clause: ${unknown.join(" | ")}`);
    if (unmoved.length) console.log(`  declared and did NOT move: ${unmoved.join(" | ")}`);
    if (unexpected.length) console.log(`  moved and was NOT declared: ${unexpected.join(" | ")}`);
  }
}

process.exit(passed === base.length && !problem ? 0 : 1);
