/**
 * Can a reader re-size a column without losing a figure?
 *
 *   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/columns/probe.mjs
 *   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/columns/probe.mjs --controls
 *   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/columns/probe.mjs \
 *       --control <name>
 *
 * Over the real `src/views/columns.mjs` and the real column tables of every view that has one, in
 * plain node. The subject is a GRID a reader may re-divide, and the ways one draws a clean picture
 * of a broken table:
 *
 *   1. A budget derived from a SECOND resolution of the frame. The cell is then clipped to a width
 *      nothing was drawn at, so a figure is cut where there is visibly room for it.
 *   2. An offset keyed by the column's INDEX. `timedOnly` and `dropWhenUniform` take columns out of
 *      the table, so the boundary a reader widened becomes a different boundary the first time a
 *      call is timed -- and nothing is wrong on screen, it is just the wrong column.
 *   3. A boundary keyed off the ALIGNMENT instead of the anchor. `fromRight` and `right` are
 *      independent, and two of xray's six columns declare one without the other.
 *   4. A clip bounded by `max` alone. The op budget is priced from `max`, so a cell that ignored it
 *      would cost ops the row was never priced for and a batch one op over `DL_MAX_OPS` draws
 *      NOTHING (constraint 293).
 *   5. Two boundaries inside one grab zone. `seamAt` answers the FIRST row whose zone holds the
 *      point, so the later one is drawn where a reader can see it and grabbable nowhere.
 *
 * What it does not score: whether a press lands on the line. These are the module's own arithmetic;
 * `bench/inspect/probe.py` drives a real pointer at a real header.
 */

import fs from "node:fs";
import path from "node:path";

const AT = new URL("../../src/views/columns.mjs", import.meta.url);
const SRC = fs.readFileSync(AT, "utf8");

const args = process.argv.slice(2);
const wantControl = args.includes("--control") ? args[args.indexOf("--control") + 1] : null;
const listControls = args.includes("--controls");

const { CLIP_MARK, MONO_ADVANCE_PER_PX } = await import("/src/abi.mjs");
let COLS = await import("/src/views/columns.mjs");
const SEAMS = await import("/src/views/seams.mjs");

/** The views with a column table, and the metrics each publishes it on. */
const VIEWS = [
  { id: "syscount", mk: "SYSCOUNT_METRICS" },
  { id: "wchan", mk: "WCHAN_METRICS" },
  { id: "xray", mk: "XRAY_METRICS" },
];

/**
 * The real module with one needle replaced, imported as a copy.
 *
 * One file per patch and not one per module, for `bench/seams/probe.mjs`' measured reason: Node's
 * cache keys on the URL and nothing evicts it, so two controls sharing a filename both get the
 * first one's module and the second scores the first's world.
 */
function patchedSource(edits) {
  let src = SRC;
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
  return src;
}

async function patched(...edits) {
  patched.n = (patched.n || 0) + 1;
  const name = `columns.control${patched.n}.mjs`;
  const copy = new URL(`../../src/views/${name}`, import.meta.url);
  fs.writeFileSync(copy, patchedSource(edits));
  try {
    return await import(`/src/views/${name}`);
  } finally {
    fs.rmSync(copy);
  }
}

/**
 * The patched module AND a copy of every view that imports it, so a clause reading a view's own
 * `colBudgetFor` is scored over the patched arithmetic.
 *
 * Without this a control is attached to nothing, which is the species this project names: `patched`
 * writes `columns.controlN.mjs` and the real views go on importing `columns.mjs`, so a control over
 * the budget's own arithmetic moved 0 of the 3 view clauses it declared while the module-level
 * clauses moved correctly. Measured on `budget-from-anchors` and `boundary-at-the-table-edge`, both
 * of which reported `held intact: 54 of 54` over a world they had not built.
 *
 * It rewrites each view's import specifier rather than writing over the tracked file: nothing in
 * `src/views/` is modified, and the one-hit needle guard applies to the specifier too.
 */
async function patchedViews(colEdits, viewEdits = {}) {
  patchedViews.n = (patchedViews.n || 0) + 1;
  const tag = `ctl${patchedViews.n}`;
  const colName = `columns.${tag}.mjs`;
  const written = [new URL(`../../src/views/${colName}`, import.meta.url)];
  /* One pair or a list of pairs, because the two shapes read identically at a call site and
     getting it wrong is silent: `patchedSource` destructured the string "  return Math..." as
     `[find, repl]`, took its first character, and reported a needle matching 4350 times. */
  const pairs = typeof colEdits[0] === "string" ? [colEdits] : colEdits;
  fs.writeFileSync(written[0], patchedSource(pairs));
  const mods = {};
  try {
    for (const v of VIEWS) {
      const from = new URL(`../../src/views/${v.id}.mjs`, import.meta.url);
      let src = fs.readFileSync(from, "utf8");
      const needle = '"/src/views/columns.mjs"';
      const hits = src.split(needle).length - 1;
      if (hits !== 1) {
        console.log(`FATAL: ${v.id}.mjs imports columns.mjs ${hits} time(s), not once.`);
        console.log("The control cannot be pointed at the module the view actually reads.");
        process.exit(4);
      }
      src = src.split(needle).join(`"/src/views/${colName}"`);
      for (const [find, repl] of viewEdits[v.id] || []) {
        const n = src.split(find).length - 1;
        if (n !== 1) {
          console.log(`FATAL: a control's ${v.id} needle matched ${n} time(s), not once: `
            + JSON.stringify(find));
          process.exit(4);
        }
        src = src.split(find).join(repl);
      }
      const to = new URL(`../../src/views/${v.id}.${tag}.mjs`, import.meta.url);
      fs.writeFileSync(to, src);
      written.push(to);
      mods[v.id] = await import(`/src/views/${v.id}.${tag}.mjs`);
    }
    return { mod: await import(`/src/views/${colName}`), views: mods };
  } finally {
    for (const u of written) fs.rmSync(u, { force: true });
  }
}

/** Whether the module LOADS with `edits` applied, and the message if it refuses. A control whose
 *  world the module's own `selfTest` rejects cannot be imported at all, and that refusal is the
 *  stronger guarantee -- so it is asserted as its own clause rather than worked around. */
function loadsWith(edits) {
  const src = patchedSource(edits);
  const name = `columns.probe${(loadsWith.n = (loadsWith.n || 0) + 1)}.mjs`;
  const copy = new URL(`../../src/views/${name}`, import.meta.url);
  fs.writeFileSync(copy, src);
  try {
    return import(`/src/views/${name}`).then(() => null, (e) => e.message)
      .finally(() => fs.rmSync(copy));
  } catch (e) {
    fs.rmSync(copy);
    return Promise.resolve(e.message);
  }
}

/** The one line that turns the module's self-check into a complaint it does not act on. */
const THROW_NEEDLE = [
  'if (FAILED.length) throw new Error(`src/views/columns.mjs: ${FAILED.join("; ")}`);',
  "void FAILED;",
];

let out = [];
const clause = (name, got, want) => {
  out.push({ name, ok: JSON.stringify(got) === JSON.stringify(want), got, want });
};
const clauseThat = (name, cond, note) =>
  out.push({ name, ok: Boolean(cond), got: note, want: true });

/**
 * The least state each view's `render` reads before it reaches its first column geometry.
 *
 * Deliberately NOT a complete state: completing it means tracking three views' render contracts in
 * a fourth file, which is the duplication this project refuses. It only has to get past the
 * destructuring, because what is being scored is whether an identifier is reachable -- see the
 * ReferenceError clause for why that is the separable half.
 */
const M_RENDER_STATE = {
  syscount: (M) => ({
    account: {}, counter: {}, cursor: 0, excludeSelf: false, fmt: {}, gridW: 900, made: 0,
    maxRows: 10, mib: 0, noCensus: false, procRows: [], px: Math.round, scroll: 0, seamHeld: null,
    seamOffset: {}, selfPid: 5, sortAt: 0, viewH: M.DEFAULT_H || 560,
    table: [{ call: "read", calls: 4, fails: 0, timed: 2, latMs: 1.2, maxUs: 90, usPerCall: 60 }],
  }),
  wchan: (M) => ({
    account: {}, cursorPid: -1, made: 0, maxRows: 10, parkedOnly: false, px: Math.round,
    scroll: 0, seamHeld: null, seamOffset: {}, selfPid: 5, tableW: 900,
    viewH: M.DEFAULT_H || 560, assumeEnter: false, visible: () => [], setScroll: () => {},
    clamp: (n) => n, rows: [],
  }),
  xray: (M) => ({
    account: {}, cursor: 0, made: 0, maxRows: 10, px: Math.round, records: [], scroll: 0,
    seamHeld: null, seamOffset: {}, selfPid: 5, gridW: 900, viewH: M.DEFAULT_H || 560, step: 0,
    mode: "steps", learn: false, lessons: [], visible: () => [], setScroll: () => {},
    clamp: (n) => n, bandTop: () => 400,
  }),
};

/** Every clause, over whichever `columns.mjs` is in play. */
async function clauses(C, views = {}) {
  out = [];
  const { colChars, colInk, colCell, colFrame, colSeams, COL_MIN_CHARS, COL_MIN_GAP } = C;

  /* ── The module against itself ─────────────────────────────────────────────────────────── */
  clause("the module's own selfTest is empty", C.selfTest(), []);
  /* ...and the self-check is a THROW and not a returned complaint. A module that collected its
     failures and loaded anyway would publish a table it had itself refused. */
  const refusal = await loadsWith([
    ["      chars: charsOf(c, room, Boolean(c.right) && facingAt(i)),",
      "      chars: colChars(Math.max(0, room), size),"],
  ]);
  clauseThat("the module refuses to load when a cell may outgrow its column's max",
    typeof refusal === "string" && refusal.includes("src/views/columns.mjs"),
    JSON.stringify(refusal));
  clauseThat("the boundary gap clears two grab zones, so no boundary hides inside another's",
    COL_MIN_GAP > 2 * SEAMS.SEAM_GRAB,
    `COL_MIN_GAP ${COL_MIN_GAP} against ${2 * SEAMS.SEAM_GRAB}`);
  clauseThat("...and it clears the character floor at the largest size a view draws",
    COL_MIN_GAP >= colInk(COL_MIN_CHARS, C.COL_SIZE_MAX),
    `${COL_MIN_GAP} against ${colInk(COL_MIN_CHARS, C.COL_SIZE_MAX).toFixed(1)} px`);
  /* The ceiling is checked against the views' REAL cell sizes and not against the list in the
     module's own selfTest, which is the half an assertion over a derivation cannot carry. */
  for (const v of VIEWS) {
    const mod = await import(`/src/views/${v.id}.mjs`);
    const size = mod[v.mk].TEXT_PX - 1;
    clauseThat(`${v.id} draws its cells at or below the declared ceiling`,
      size <= C.COL_SIZE_MAX, `${v.id} draws at ${size}, ceiling ${C.COL_SIZE_MAX}`);
  }

  /* ── The budget is the room, capped by what the column declares it needs ─────────────────── */
  const cols = [
    { head: "NAME", x: 0, right: false, max: 20 },
    { head: "N", x: 200, right: true, max: 6 },
    { head: "FREE", x: 260, right: false },
  ];
  const frame = [{ id: "col:N", pos: 200 }, { id: "col:FREE", pos: 260 }];
  const b = colFrame(cols, frame, 600, 11);
  clause("a capped column is never given more than its max", b[0].chars, 20);
  clause("...and an uncapped one takes the whole room", b[2].chars, colChars(600 - 260, 11));
  clauseThat("a right-aligned column's room runs BACK to the boundary before it",
    b[1].room === 200 - 0, `room ${b[1].room}`);
  clauseThat("...and a left-aligned column's runs FORWARD to the one after",
    b[2].room === 600 - 260, `room ${b[2].room}`);

  /* ── Narrowing clips, and clipping is what makes a drag mean anything ────────────────────── */
  /* `N`'s anchor is 80 and not 40, which the two-pass budget made load-bearing: `N` is
     right-aligned and draws leftward into the same gap, so at 40 it takes all six of its declared
     characters and leaves `NAME` 0.2 px. That is the arithmetic working -- the fixture was
     over-subscribed, exactly as `xray`'s real table was -- and a clause about a column being
     SQUEEZED needs one that is squeezed rather than erased. */
  const tight = colFrame(
    [{ head: "NAME", x: 0, right: false, max: 20 }, { head: "N", x: 80, right: true, max: 6 }],
    [{ id: "col:N", pos: 80 }], 600, 11,
  );
  clauseThat("a column squeezed below its content reports fewer characters than its max",
    tight[0].chars < 20 && tight[0].chars > 0
    && tight[0].chars === colChars(80 - colInk(6, 11), 11),
    `${tight[0].chars} characters of a ${tight[0].room.toFixed(1)} px room, max 20`);
  clause("...and the cell is cut to exactly that",
    colCell("abcdefghijklmnopqrst", tight[0]).length, tight[0].chars);
  clause("...while a cell that fits is returned whole", colCell("ab", tight[0]), "ab");
  clause("an empty budget draws NOTHING rather than one glyph of a figure",
    colCell("12345", { chars: 0 }), "");

  /* Two columns facing in one gap, at the narrowest a bound will admit for such a pair: each keeps
     the floor, and the RIGHT-aligned one is what gives. `colGapFloor(2)` holds two floors and
     neither column's max, so a first pass that took its max there left the other 3 characters where
     the floor is 4 -- measured as `xray`'s `RESULT` and `syscount`'s `CALL`, at the exact positions
     their own bounds admit.
     A fixture and not a view, deliberately: this is the clause that tells the SPLIT apart from the
     bound, and the two are separate repairs. `greedy-first-pass` moves it; `anchor-gap-only`, which
     breaks the bound instead, leaves it intact. */
  const pairGap = C.colGapFloor(2);
  const split = colFrame(
    [{ head: "NAME", x: 0, right: false, max: 20 },
      { head: "N", fromRight: 0, right: true, max: 8 }],
    [{ id: "col:N", pos: pairGap }], pairGap, 11,
  );
  clauseThat("two columns facing in one gap each keep the floor, and the right-aligned one gives",
    split.every((c) => c.chars >= COL_MIN_CHARS) && split[1].chars < 8,
    `${split.map((c) => `${c.head}:${c.chars}`).join(" ")} in ${pairGap} px`);

  /* A clipped cell must SAY it was clipped, which is the one reading this feature could otherwise
     invent. `clock_nanosleep` cut to `clock_nano` is a syscall name a reader can believe, and
     `1234567` cut to `1234` is a figure they can act on. Three clauses, because the mark is only
     worth anything if an unclipped cell carries none and the marked text still fits. */
  clause("a clipped cell carries the clip mark",
    colCell("clock_nanosleep", { chars: 7 }), `cloc${CLIP_MARK}`);
  clause("...and a cell that fits carries none", colCell("read", { chars: 7 }), "read");
  clause("...and the floor is one character of content plus the mark",
    COL_MIN_CHARS, CLIP_MARK.length + 1);
  clauseThat("...and the marked text is never longer than the budget",
    colCell("1234567", { chars: 4 }).length === 4,
    JSON.stringify(colCell("1234567", { chars: 4 })));

  /* ── The boundary is the ANCHOR, never the alignment ──────────────────────────────────────
   * `src/views/xray.mjs`' `RESULT` is `fromRight: 86, right: false`: anchored to the right edge and
   * drawn leftward from it. A boundary keyed off `right` puts it on the wrong side of its own text.
   */
  const mixed = { head: "R", fromRight: 86, right: false };
  clause("a fromRight column anchors from the right edge however it is aligned",
    C.anchorOf(mixed, 600), 514);
  clause("...and an x column from the left", C.anchorOf({ head: "L", x: 52 }, 600), 52);

  /* ── Keyed by head, because the column set is not fixed ──────────────────────────────────── */
  const full = [
    { head: "A", x: 0, right: false, max: 8 },
    { head: "B", x: 100, right: false, max: 8 },
    { head: "C", x: 200, right: false, max: 8 },
  ];
  const dropped = [full[0], full[2]];
  const off = { "col:C": -40 };
  const rowsFull = colSeams(full, () => 600, () => [0, 10]);
  const rowsDropped = colSeams(dropped, () => 600, () => [0, 10]);
  const fFull = SEAMS.seamFrame(rowsFull, { w: 600, h: 100 }, off);
  const fDropped = SEAMS.seamFrame(rowsDropped, { w: 600, h: 100 }, off);
  clauseThat("the offset follows its column when another column leaves the table",
    fFull.find((r) => r.id === "col:C").pos === fDropped.find((r) => r.id === "col:C").pos,
    `${fFull.find((r) => r.id === "col:C").pos} against `
    + `${fDropped.find((r) => r.id === "col:C").pos}`);
  clauseThat("...and B's own boundary is simply absent rather than reassigned",
    fDropped.length === 1 && fDropped[0].id === "col:C",
    fDropped.map((r) => r.id).join(","));

  /* ── The first column has no boundary ────────────────────────────────────────────────────── */
  clauseThat("the first column declares no boundary, because its edge is the table's",
    rowsFull.length === full.length - 1
    && !rowsFull.some((r) => r.id === "col:A"),
    rowsFull.map((r) => r.id).join(","));

  /* ── Every real view's boundaries, resolved ──────────────────────────────────────────────── */
  for (const v of VIEWS) {
    const mod = views[v.id] || await import(`/src/views/${v.id}.mjs`);
    const M = mod[v.mk];
    if (typeof M.colBudgetFor !== "function") {
      clauseThat(`${v.id} publishes a column budget`, false, "no colBudgetFor on its metrics");
      continue;
    }
    const W = 900;
    const H = 560;
    /* The narrow extreme, for the clauses that are about the table rather than about the module. A
       layout verified at one width is verified at one width, and a `fromRight` anchor moves with
       the edge: 700 px is the narrowest all three views still resolve a full table at. */
    const NARROW_W = 700;
    const bud = M.colBudgetFor(W, H, {});
    clauseThat(`${v.id} publishes a budget for every column it draws`,
      bud.length === M.COLUMNS.length && bud.every((c) => Number.isFinite(c.chars)),
      `${bud.length} of ${M.COLUMNS.length}`);
    clauseThat(`...and no ${v.id} column is below the floor at rest`,
      bud.every((c) => c.chars >= COL_MIN_CHARS),
      bud.map((c) => `${c.head}:${c.chars}`).join(" "));
    /* No two boundaries share a grab zone, over the view's own table. This is the clause the gap
       bound exists for, and it is asked of the real anchors rather than of a fixture: the anchors
       are hand-set constants and nothing else checks their spacing. */
    const fr = M.seamFrameFor(W, H, {}).filter((r) => r.id.startsWith("col:"));
    const tooClose = [];
    for (let i = 1; i < fr.length; i += 1) {
      /* The zones MEET and never overlap: the gap between two boundaries must be at least the sum
         of the two halves facing each other. Asked of each row's OWN zone and not of a constant,
         because a boundary near a neighbour narrows its own -- a test against `SEAM_GRAB` here
         would report wchan and xray as broken over a table that is reachable everywhere. */
      const need = fr[i - 1].grab + fr[i].grab;
      if (fr[i].pos - fr[i - 1].pos < need) {
        tooClose.push(`${fr[i - 1].id}@${fr[i - 1].pos}(+-${fr[i - 1].grab}) `
          + `${fr[i].id}@${fr[i].pos}(+-${fr[i].grab})`);
      }
    }
    clauseThat(`...and no two ${v.id} boundaries sit inside one grab zone`,
      tooClose.length === 0,
      tooClose.join("; ")
      || `${fr.length} boundaries, zones ${fr.map((r) => r.grab).join(",")}`);
    /* ...and no SECTION seam swallows one, which the clause above cannot see because it filters
       the frame to `col:` rows. Section seams are declared first, so `seamAt` answers one of them
       for every press in its zone: a boundary inside a section seam's reach is drawn and grabbable
       nowhere. Measured before `colSeams` dropped the right-edge boundary -- `syscount`'s
       `col:TIMED` rested 5 px from its `pane` seam, and `xray`'s `col:us` likewise. */
    const sections = M.seamFrameFor(W, H, {}).filter((r) => !r.id.startsWith("col:"));
    const swallowed = fr.filter((c) => sections.some((s) => s.axis === c.axis
      && Math.abs(s.pos - c.pos) <= (Number.isFinite(s.grab) ? s.grab : SEAMS.SEAM_GRAB)));
    clauseThat(`...and no ${v.id} section seam swallows a column boundary`,
      swallowed.length === 0,
      swallowed.map((c) => `${c.id}@${c.pos}`).join("; ")
      || `${sections.length} section seam(s) clear of ${fr.length} boundaries`);
    /* ...and no two columns' INK overlaps, which is the invariant the whole feature rests on and
       the one the module wrongly claimed was unreachable. Asked at rest AND after a drag on every
       boundary in turn: budgeting from the anchors alone passed at rest and overlapped by 5.9 px
       after a 30 px drag, so a clause that only asked the resting table verified nothing about the
       thing a reader does. The ink extent is computed HERE from `MONO_ADVANCE_PER_PX` and the
       alignment, and never from `colFrame`'s own `room`: a reader sharing the writer's arithmetic
       would agree about a layout neither lays out correctly. */
    const inkOf = (c, size) => (c.right
      ? [c.at - c.chars * size * MONO_ADVANCE_PER_PX, c.at]
      : [c.at, c.at + c.chars * size * MONO_ADVANCE_PER_PX]);
    const overlapsIn = (b2) => {
      const bad = [];
      for (let i = 1; i < b2.length; i += 1) {
        const [, pHi] = inkOf(b2[i - 1], M.TEXT_PX - 1);
        const [qLo] = inkOf(b2[i], M.TEXT_PX - 1);
        if (qLo < pHi - 0.001) {
          bad.push(`${b2[i - 1].head}->${b2[i].head} ${(pHi - qLo).toFixed(1)}`);
        }
      }
      return bad;
    };
    const atRest = overlapsIn(bud);
    clauseThat(`...and no two ${v.id} columns overlap at rest`,
      atRest.length === 0, atRest.join(", ") || `${bud.length} columns clean`);
    const dragBad = [];
    for (const row of fr) {
      for (const d of [-30, -60, 30, 60]) {
        const got = overlapsIn(M.colBudgetFor(W, H, { [row.id]: d }));
        if (got.length) dragBad.push(`${row.id}${d}: ${got.join(",")}`);
      }
    }
    clauseThat(`...and no ${v.id} drag creates one`,
      dragBad.length === 0,
      dragBad.slice(0, 3).join(" | ") || `${fr.length} boundaries x 4 drags clean`);
    /* ...and a boundary dragged to its OWN declared bound leaves every column its floor. The
       extremes and not a distance the view chose, which is the whole finding: every clause above
       scores a 30 or 60 px drag, and a bound that admits a position 8 px inside itself where a
       column gets ZERO characters satisfies all of them.
       Measured through the real `src/views/syscount.mjs` at its real 674 px window: `col:CALLS`
       declared `lo: 40`, and at 48 `CALL` drew NOTHING -- no head, no cells, 26 rows of table
       gone -- because a right-aligned column's ink falls to the LEFT of its boundary and the near
       bound was a floor on the distance between two ANCHORS. `bench/inspect/probe.py` found it in
       a browser over a tree where all 60 of these clauses were green. `reserved` in
       `src/views/columns.mjs` is the repair.
       Asked at 2000 px PAST each bound as well, because what is being checked is the clamp: an
       offset deeper than the bound must land ON it. */
    const pastBound = [];
    for (const row of fr) {
      for (const d of [row.lo - row.pos, row.hi - row.pos,
        row.lo - row.pos - 2000, row.hi - row.pos + 2000]) {
        const got = M.colBudgetFor(W, H, { [row.id]: d })
          .filter((c) => c.chars < COL_MIN_CHARS);
        if (got.length) {
          pastBound.push(`${row.id}@${Math.round(row.pos + d)}: `
            + got.map((c) => `${c.head}:${c.chars}`).join(","));
        }
      }
    }
    clauseThat(`...and every ${v.id} boundary dragged to its own bound keeps every column`,
      pastBound.length === 0,
      pastBound.slice(0, 3).join(" | ")
      || `${fr.length} boundaries x both bounds x past both, every column >= ${COL_MIN_CHARS}`);
    /* ...and no drag on a SECTION seam starves a column, which no column boundary's own bound can
       prevent: the pane divider moves the table's right edge and carries every `fromRight` anchor
       with it. Asked at the seam's own `lo` and past it, since the clamp is what is being checked
       -- an offset deeper than `lo` must land ON `lo` and not somewhere worse. */
    const vertical = sections.filter((s) => s.axis === "x");
    const starved = [];
    for (const s of vertical) {
      for (const d of [-50, -200, -2000]) {
        const got = M.colBudgetFor(W, H, { [s.id]: d })
          .filter((c) => c.chars < COL_MIN_CHARS);
        if (got.length) {
          starved.push(`${s.id}${d}: ${got.map((c) => `${c.head}:${c.chars}`).join(",")}`);
        }
      }
    }
    /* ...and the view's `render` reaches its drawing without a ReferenceError, which is the one
       class a module import cannot see.
       Measured, and it cost a browser run: moving `columnsFor` above the seam frame left the
       reference ABOVE its own `const`, so every `render` threw `Cannot access 'cols' before
       initialization` -- the window never opened, 13 of 16 browser clauses went red, and the whole
       node suite stayed green because no probe here calls `render`. `node --check` parses and does
       not execute, and importing a module runs its top level and not its functions.
       A ReferenceError and NOT "render succeeds": the state these views want is large and a
       fixture short of a field throws a TypeError, which says nothing about the code. Every
       temporal dead zone and every undeclared identifier is a ReferenceError and no missing field
       is one, so the two are cleanly separable -- and `bench/inspect/probe.py` is what proves a
       render actually draws. */
    let renderErr = null;
    try {
      M_RENDER_STATE[v.id] && mod.render(M_RENDER_STATE[v.id](M));
    } catch (e) {
      if (e instanceof ReferenceError) renderErr = e.message;
    }
    clauseThat(`...and ${v.id}'s render reaches its drawing without a ReferenceError`,
      renderErr === null,
      renderErr || "no ReferenceError from render; a missing fixture field is a TypeError and "
      + "is deliberately not scored here");
    clauseThat(`...and no drag on a ${v.id} section seam starves a column`,
      starved.length === 0,
      starved.slice(0, 3).join(" | ")
      || `${vertical.length} vertical section seam(s) x 3 drags, every column >= ${COL_MIN_CHARS}`);
    /* ...and every boundary is still reachable: a zone squeezed to nothing is a divider drawn where
       a reader can see it and grabbable nowhere, which is the failure the narrowing could cause. */
    clauseThat(`...and every ${v.id} boundary keeps a zone a finger or pointer can hit`,
      fr.every((r) => r.grab >= C.COL_GRAB_MIN),
      fr.map((r) => `${r.id}:${r.grab}`).join(" "));
    /* ...and every boundary it DRAWS can be moved. A hairline drawn in the header, sitting in a
       grab zone, whose two bounds have collapsed onto its own resting anchor is the live-looking
       control that silently does nothing -- and `colSeams` already omits the column anchored at the
       table's right edge for exactly that reason, so a boundary with nowhere to go belongs with it.
       Asked in the reader's own unit and never in pixels: the test is whether dragging to either
       bound re-cuts some cell, because a boundary with four pixels of travel moves one column's ink
       by less than a glyph and changes no figure anywhere.
       At BOTH widths, because the narrow one is a different table: a `fromRight` column's left gap
       shrinks with the window, so `syscount`'s `col:CALLS` was immovable at 700 px and movable at
       900 -- 8 of the 15 against 7, two readings of one tree. `shipped-reserve` is that world. */
    const immovable = [];
    for (const w of [W, NARROW_W]) {
      const rest = M.colBudgetFor(w, H, {}).map((c) => c.chars).join(",");
      for (const r of M.seamFrameFor(w, H, {}).filter((s) => s.id.startsWith("col:"))) {
        const moves = [r.lo - r.pos, r.hi - r.pos].some((d) => M.colBudgetFor(w, H, { [r.id]: d })
          .map((c) => c.chars).join(",") !== rest);
        if (!moves) immovable.push(`${r.id}@${w} room ${(r.hi - r.lo).toFixed(1)}`);
      }
    }
    clauseThat(`...and every ${v.id} boundary it draws can be moved`,
      immovable.length === 0,
      immovable.slice(0, 4).join("; ")
      || `${fr.length} boundaries at ${W} and at ${NARROW_W}, room at ${W} `
      + fr.map((r) => Math.round(r.hi - r.lo)).join(","));
    /* A drag moves the picture. The boundary is dragged hard enough to pass the neighbour's own
       content, so the budget has to move -- a small drag is absorbed by the slack between a
       column's max and its room, which is the sample that agrees in both worlds. */
    /* Every boundary rests where the view designed it. The bound exists to stop a DRAG going
       somewhere useless, so a bound that does not contain the default relocates a column nobody
       touched -- measured on wchan, where a flat gap between anchors moved four of six columns at
       rest because adjacent columns are aligned in opposite directions. */
    const moved = fr.filter((r) => r.pos !== r.at);
    clauseThat(`...and every ${v.id} boundary rests where the view designed it`,
      moved.length === 0,
      moved.map((r) => `${r.id} ${r.at} -> ${r.pos}`).join("; ")
        || `${fr.length} at their default`);
    /* A drag moves the picture. Dragged hard enough to pass the neighbour's own content, because a
       small drag is absorbed by the slack between a column's max and its room -- the sample that
       agrees in both worlds. BOTH directions are tried and one is required to move: a boundary
       whose anchor already sits at one bound can only travel the other way, which is a true
       statement about that table and not a defect. */
    if (fr.length) {
      /* The boundary with the most ROOM between its own bounds, and not the first one.
         A boundary whose bounds collapse onto its resting anchor cannot be dragged at all, which is
         a true statement about a table whose anchors are tighter than the floors -- `xray`'s
         `col:SEQ` is exactly that: `STEP` is right-aligned 56 px to its left and `SEQ` declares 10
         characters, which is 78 px of ink, so its own declared width does not fit the gap it was
         given. (A pre-existing defect `CLAUDE.md` already records as `SEQ` drawing 8 of 10 at every
         width, and reported rather than absorbed here.) Scoring the first boundary therefore read
         `neither direction moved it` over a working mechanism.
         A table where NO boundary has room still fails, which is the clause this keeps: `widest` is
         chosen by room and the room of every boundary is printed beside it. */
      const widest = fr.reduce((a2, b2) => ((b2.hi - b2.lo) > (a2.hi - a2.lo) ? b2 : a2));
      const id = widest.id;
      const head = id.slice(4);
      const rooms = fr.map((r) => `${r.id.slice(4)}:${Math.round(r.hi - r.lo)}`).join(" ");
      const restChars = bud.map((c) => c.chars).join(",");
      const tries = [-200, 200].map((d) => ({
        d, chars: M.colBudgetFor(W, H, { [id]: d }).map((c) => c.chars).join(","),
      }));
      const which = tries.find((t) => t.chars !== restChars);
      clauseThat(`${v.id}: dragging ${head} far enough re-cuts some cell`,
        Boolean(which),
        which ? `by ${which.d}: ${restChars} -> ${which.chars}`
          : `neither direction moved it: ${restChars}; room per boundary ${rooms}`);
      const dragged = M.colBudgetFor(W, H, { [id]: (which || tries[0]).d });
      clauseThat(`...and every ${v.id} budget stays at or below its column's max`,
        dragged.every((c, i) => M.COLUMNS[i].max === undefined || c.chars <= M.COLUMNS[i].max),
        dragged.map((c, i) => `${c.head}:${c.chars}/${M.COLUMNS[i].max}`).join(" "));
    }
  }
  return out;
}

/* ── Controls ──────────────────────────────────────────────────────────────────────────────── */
const CONTROLS = [
  {
    name: "budget-ignores-max",
    mod: await patched(
      ["      chars: charsOf(c, room, Boolean(c.right) && facingAt(i)),",
        "      chars: colChars(Math.max(0, room), size),"],
      /* A SECOND needle, because the module's own `selfTest` refuses to load in this world -- which
         is the stronger guarantee and is asserted as its own clause below. Without it the control
         cannot be imported and scores nothing. */
      THROW_NEEDLE,
    ),
    why: "a cell is clipped to the ROOM alone and never to what its column declares it needs. The "
      + "op budget is `textOpCount(c.max)` a cell, so a row can cost more ops than it was priced "
      + "for, and a batch one op past `DL_MAX_OPS` draws nothing at all (293) -- a blank window "
      + "with no error anywhere",
    /* The refusal clause is deliberately NOT declared -- the control named it and the run refused,
       which is what established the distinction. That clause patches the REAL module through
       `loadsWith` rather than reading the control's, so it answers the same in every world by
       construction: it is a clause about the module's self-check, not about this needle. Declaring
       it scored a world it cannot see.
       The facing split IS declared, and it is a real consequence rather than slack: a right-aligned
       column with no cap takes every character the gap holds, so the column facing it keeps no
       floor
       either. Two symptoms of one missing cap. */
    moves: [
      "a capped column is never given more than its max",
      "the module's own selfTest is empty",
      "two columns facing in one gap each keep the floor, and the right-aligned one gives",
    ],
  },
  {
    name: "boundary-by-alignment",
    mod: await patched([
      "export const anchorOf = (col, right) => (col.fromRight === undefined\n"
      + "  ? col.x : right - col.fromRight);",
      "export const anchorOf = (col, right) => (col.right ? right - (col.fromRight || 0) : col.x);",
    ]),
    why: "the anchor is resolved from whether the text is RIGHT-ALIGNED instead of from which "
      + "anchor the column declares. `fromRight` and `right` are independent -- xray's `RESULT` is "
      + "`fromRight: 86, right: false` -- so a left-aligned column anchored to the right edge is "
      + "placed at its `x`, which it does not have",
    moves: ["a fromRight column anchors from the right edge however it is aligned"],
  },
  {
    name: "one-glyph-of-a-figure",
    mod: await patched([
      "  return clipTo(text === undefined || text === null ? \"\" : text,\n"
      + "    Math.max(0, col.chars | 0));",
      "  const n = Math.max(0, col.chars | 0);\n"
      + "  return n < 1 ? String(text).slice(0, 1)\n"
      + "    : clipTo(text === undefined || text === null ? \"\" : text, n);",
    ]),
    why: "a column squeezed to nothing still draws its first glyph. `4` where the figure is 4,096 "
      + "is not a truncation a reader can see -- it reads as a value, which is the one failure "
      + "worse than drawing nothing. It keeps the mark everywhere else, so it moves the empty "
      + "budget alone and not the clipping clauses",
    moves: ["an empty budget draws NOTHING rather than one glyph of a figure"],
  },
  {
    name: "budget-from-anchors",
    ...await patchedViews([
      "    const next = i + 1 < anchors.length && inkLeft[i + 1] !== null "
      + "? inkLeft[i + 1] : nextAnchor;",
      "    const next = nextAnchor;",
    ]),
    why: "the single-pass budget, which hands the span between two anchors to BOTH the left-"
      + "aligned column before it and the right-aligned one after it. Their ink then sums to twice "
      + "the gap and they overlap -- 5.9 px after a 30 px drag on `syscount`'s `col:CALLS`, 35.9 "
      + "after 60 -- while the resting table stays clean, which is why the drag half of the clause "
      + "is the half that matters",
    /* Plus the fixture clause, because its expected figure IS the two-pass answer: `N` draws
       leftward into the same gap, so the single pass gives `NAME` the whole 80 px and the
       two-pass gives it 80 less `N`'s ink. Declaring it is the point -- a control that quietly
       moved a clause it had not named would be the over-reach this probe refuses. */
    moves: [
      ...VIEWS.map((v) => `...and no ${v.id} drag creates one`),
      "a column squeezed below its content reports fewer characters than its max",
    ],
  },
  {
    name: "columns-after-the-frame",
    /* No column edit at all: the defect this control builds is in a VIEW, and `columns.mjs` is
       correct in that world. `patchedViews` is still the mechanism, because the view copy has to
       import SOMETHING and the real module is what it should import. */
    ...await patchedViews([], {
        syscount: [[
          "  const cols = columnsFor(table, fmt);\n  const frame = seamFrameOf(box, seamOffset, "
          + "cols);",
          "  const frame = seamFrameOf(box, seamOffset, cols);\n  const cols = columnsFor(table, "
          + "fmt);",
        ]],
    }),
    why: "the drawn column set declared BELOW the seam frame that reads it, which is how this "
      + "shipped for one browser run: `render` throws `Cannot access 'cols' before initialization` "
      + "on every call, the window never opens, and the entire node suite stays green because no "
      + "probe here calls `render`",
    moves: ["...and syscount's render reaches its drawing without a ReferenceError"],
  },
  {
    name: "anchor-gap-only",
    ...await patchedViews([
      "dir * colGapFloor(floorsIn(before, after));",
      "dir * colGapFloor(0 * floorsIn(before, after));",
    ]),
    why: "a bound floors the distance between two ANCHORS -- at the grab zones alone -- and "
      + "not the room a column gets, which is the tree a reader met: a right-aligned column's "
      + "ink falls to the LEFT of its own boundary, so dragging `col:CALLS` to a position its "
      + "own `lo` admits left `CALL` with 0 characters and it drew nothing at all. It leaves the "
      + "facing split intact, which is what tells it apart from `greedy-first-pass`",
    moves: [
      "...and every syscount boundary dragged to its own bound keeps every column",
      "...and every wchan boundary dragged to its own bound keeps every column",
      "...and every xray boundary dragged to its own bound keeps every column",
    ],
  },
  {
    name: "greedy-first-pass",
    ...await patchedViews([
      ["  const facingAt = (i) => i > 0 && !ordered[i - 1].right;",
        "  const facingAt = (i) => i > 0 && !ordered[i - 1].right && false;"],
      /* A SECOND needle, for `budget-ignores-max`' reason: the module's own `selfTest` refuses to
         load in this world, which is the stronger guarantee and is declared below as its own
         moved clause. Without it the control cannot be imported and scores nothing. */
      THROW_NEEDLE,
    ]),
    why: "the first pass takes what its column DECLARES, so a right-aligned column keeps its max "
      + "in a gap that holds two floors and the left-aligned one facing it takes the remainder. "
      + "The bound is correct in this world and the split is not: every gap is wide enough, and "
      + "at its own bound `syscount`'s `CALL` draws 3 characters where the floor is 4, `xray`'s "
      + "`RESULT` 1 and `wchan`'s `PROCESS` 3 -- a marked clip where the table had room for the "
      + "figure",
    /* The fixture clause is what separates this from `anchor-gap-only`: that control widens the
       bound and leaves the split alone, this one leaves every bound correct and mis-splits. Both
       move the three view clauses, because both end with a column under the floor at an admitted
       position -- so without a clause over the split alone the two breaks would prove one fact
       twice. */
    moves: [
      "the module's own selfTest is empty",
      "two columns facing in one gap each keep the floor, and the right-aligned one gives",
      ...VIEWS.map((v) => `...and every ${v.id} boundary dragged to its own bound keeps every `
        + "column"),
    ],
  },
  {
    name: "shipped-reserve",
    ...await patchedViews([
      "  const want = anchorOf(neighbour, right) + dir * colGapFloor(floorsIn(before, after));",
      "  const want = anchorOf(neighbour, right) + dir * (COL_MIN_GAP\n"
      + "    + (after && after.right\n"
      + "      ? colInk(after.max === undefined ? after.head.length : after.max, COL_SIZE_MAX)\n"
      + "      : 0));",
    ]),
    why: "the arithmetic as it shipped: one column's floor PLUS the gap's other column at its "
      + "declared max, summed. It asks 79 px of the 50 px between `CALLS` and `FAIL`, so both of "
      + "that boundary's bounds collapse onto its resting anchor -- 7 of the 15 boundaries the "
      + "three tables draw become a hairline that is drawn, zoned, and unable to move. Nothing "
      + "throws, no column is starved and no figure is wrong; a reader grabs the line and the "
      + "picture does not change, which is the one defect a correct-looking table can hide",
    /* Only the three, and the narrowness is the point: every other clause here is about what a drag
       PRODUCES, and this world produces nothing at all. An over-reservation is safe in every
       direction a floor is asserted in, so the 63 clauses that preceded this one were all green
       over it. */
    moves: VIEWS.map((v) => `...and every ${v.id} boundary it draws can be moved`),
  },
  {
    name: "section-floor-only",
    ...await patchedViews(
      ["  MIN_WIDTH_CACHE.set(key, lo);\n  return lo;", "  return 0;"],
    ),
    why: "the table's own minimum width taken away, leaving each section seam guarded only by "
      + "`SEAM_FLOOR` -- which is about the SECTION and says nothing about what is in it. A pane "
      + "divider dragged left then carries every `fromRight` anchor past the first column's, and "
      + "`syscount` drew `CALL:0 CALLS:0`: the syscall name and its count gone while every later "
      + "column kept its figure, which is a table with its subject missing and its figures intact",
    moves: ["syscount", "xray"]
      .map((id) => `...and no drag on a ${id} section seam starves a column`),
  },
  {
    name: "boundary-at-the-table-edge",
    ...await patchedViews([
      "  return Object.freeze(ordered.slice(1).map((c, i) => (atRightEdge(c) ? null "
      + ": Object.freeze({",
      "  return Object.freeze(ordered.slice(1).map((c, i) => (false ? null : Object.freeze({",
    ]),
    why: "a boundary on the column anchored at `fromRight: 0`, whose anchor IS the table's right "
      + "edge and so the SECTION seam's own line. `syscount`'s came out 5 px from its `pane` seam "
      + "and `xray`'s likewise; section seams are declared first, so `seamAt` answers `pane` for "
      + "every press in that zone and the hairline is drawn and grabbable nowhere",
    /* TWO views and not three, and the absent one is the informative part: `wchan`'s only
       section seam is HORIZONTAL, so a vertical column boundary cannot share its line whatever
       the table does. The collision needs a section seam on the same axis, which is why the
       clause is asked per view rather than once over the set. */
    moves: ["syscount", "xray"]
      .map((id) => `...and no ${id} section seam swallows a column boundary`),
  },
  {
    name: "clip-without-a-mark",
    mod: await patched([
      "  return clipTo(text === undefined || text === null ? \"\" : text,\n"
      + "    Math.max(0, col.chars | 0));",
      "  return String(text).slice(0, Math.max(0, col.chars | 0));",
    ]),
    why: "the silent truncation: every cell is cut to its budget and nothing says so, which is "
      + "what this file looked like before the mark existed. A narrowed column then publishes "
      + "`clock_nano` as a syscall name and `1234` as a figure -- a wrong reading, not a partial "
      + "one, and the clean picture of it is the whole hazard a resizable grid adds",
    /* ONE clause, and the narrowness is the finding: a silent cut is the same LENGTH as a marked
       one, so the budget clause and the cut-to-exactly clause both hold in this world. Only a
       clause reading the cell's own text can tell the two apart, which is why the mark needed a
       clause of its own rather than a tolerance on an existing one. */
    moves: ["a clipped cell carries the clip mark"],
  },
];

if (listControls) {
  console.log("controls:\n");
  for (const c of CONTROLS) {
    console.log(`  ${c.name}\n    ${c.why}\n    moves: ${[...new Set(c.moves)].join(" | ")}\n`);
  }
  process.exit(0);
}

const base = await clauses(COLS);
const failed = base.filter((c) => !c.ok);
for (const c of base) {
  console.log(`${c.ok ? "ok  " : "FAIL"}  ${c.name}`);
  if (!c.ok) console.log(`        got ${JSON.stringify(c.got)} want ${JSON.stringify(c.want)}`);
  else if (typeof c.got === "string") console.log(`        ${c.got}`);
}
console.log(`\n${base.length - failed.length} of ${base.length} clauses`);

let bad = failed.length ? 1 : 0;
if (wantControl || args.includes("--prove-failure")) {
  const run = CONTROLS.filter((c) => !wantControl || c.name === wantControl);
  if (wantControl && !run.length) {
    console.log(`\nno control named "${wantControl}". Have: `
      + CONTROLS.map((c) => c.name).join(", "));
    process.exit(4);
  }
  for (const c of run) {
    const got = await clauses(c.mod, c.views || {});
    const moved = got.filter((x) => !x.ok).map((x) => x.name);
    const want = [...new Set(c.moves)];
    const over = moved.filter((n) => !want.includes(n));
    const under = want.filter((n) => !moved.includes(n));
    const okControl = !over.length && !under.length;
    console.log(`\ncontrol ${c.name}: ${okControl ? "ok" : "REFUSES"}`);
    console.log(`  ${c.why}`);
    console.log(`  declared to move ${want.length}, moved ${moved.length}: ${moved.join(" | ")}`);
    if (over.length) console.log(`  OVER-REACHED: ${over.join(" | ")}`);
    if (under.length) console.log(`  did not move: ${under.join(" | ")}`);
    console.log(`  held intact: ${got.length - moved.length} of ${got.length}`);
    if (!okControl) bad = 4;
  }
}
console.log(bad ? "\nproblem(s)" : "\nok");
process.exit(bad);
