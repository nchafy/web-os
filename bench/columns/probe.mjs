/**
 * Can a reader re-size a column without losing a figure?
 *
 *   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/columns/probe.mjs
 *   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/columns/probe.mjs --controls
 *   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/columns/probe.mjs \
 *       --control <name>
 *
 * Over the real `src/views/columns.mjs` and the real column tables of every view that has one, in
 * plain node. The subject is a grid a reader may re-divide, and the ways one draws a clean picture
 * of a broken table:
 *
 *   1. A budget derived from a second resolution of the frame. The cell is then clipped to a width
 *      nothing was drawn at, so a figure is cut where there is visibly room for it.
 *   2. An offset keyed by the column's index. `timedOnly` and `dropWhenUniform` take columns out of
 *      the table, so the boundary a reader widened becomes a different boundary the first time a
 *      call is timed -- and nothing is wrong on screen, it is just the wrong column.
 *   3. A boundary keyed off the alignment instead of the anchor. `fromRight` and `right` are
 *      independent, and two of strace's six columns declare one without the other.
 *   4. A clip bounded by `max` alone. The op budget is priced from `max`, so a cell that ignored it
 *      would cost ops the row was never priced for and a batch one op over `DL_MAX_OPS` draws
 *      nothing (constraint 293).
 *   5. Two boundaries inside one grab zone. `seamAt` answers the first row whose zone holds the
 *      point, so the later one is drawn where a reader can see it and grabbable nowhere.
 *   6. A bound that stops a drag at its undragged neighbour's resting position while the rest of
 *      the table is slack -- a wall with no visible cause.
 *   7. A division the frame carries no row for, read at rest while a neighbour cascades into it.
 *      The column at the table's right edge has no boundary of its own, so that is every table
 *      here, and the reading it produces is a column one pixel wide drawing nothing.
 *   8. A character budget that loses a glyph to the float round trip, so a column sized to hold
 *      exactly its own figure reports one less than it holds.
 *
 * ── Why the sweeps are over pairs, and through the real bounds ──────────────────────────────────
 *
 * Two measurements this probe got wrong before, both of which reported a clean number:
 *
 *   - A single-boundary sweep. Every boundary satisfies its own bound and a pair still crosses: the
 *     one-at-a-time sweep reported 0.0 px of overlap where pairs reported 331 px on syscount, 649.8
 *     on wchan and 409.4 on strace. So every drag sweep here drives two boundaries, in both orders.
 *   - Offsets handed straight to `colLayout`. That bypasses the `lo`/`hi` clamp a real drag goes
 *     through and reported 242 px of overlap in a world the interface never builds. So a position
 *     is reached by reading `seamFrameFor`'s own row and asking for its own bound, and the budget
 *     is read back through `colBudgetFor`, which resolves the frame the way the view does.
 *
 * What it does not score: whether a press lands on the line. These are the module's own arithmetic;
 * `bench/inspect/probe.py` drives a real pointer at a real header.
 */

import fs from "node:fs";

const AT = new URL("../../src/views/columns.mjs", import.meta.url);
const SRC = fs.readFileSync(AT, "utf8");

const args = process.argv.slice(2);
const wantControl = args.includes("--control") ? args[args.indexOf("--control") + 1] : null;
const listControls = args.includes("--controls");

const { CLIP_MARK, MONO_ADVANCE_PER_PX } = await import("/src/abi.mjs");
const COLS = await import("/src/views/columns.mjs");
const SEAMS = await import("/src/views/seams.mjs");

/** The views with a column table, and the metrics each publishes it on. */
const VIEWS = [
  { id: "syscount", mk: "SYSCOUNT_METRICS" },
  { id: "wchan", mk: "WCHAN_METRICS" },
  { id: "strace", mk: "STRACE_METRICS" },
];

/**
 * Every view file that imports `columns.mjs`, which is a LONGER list than `VIEWS`.
 *
 * `debugfs` carries five tables behind one metrics object and addresses them by view id, so it
 * publishes `colSeamsFor`/`colSeamFrameFor`/`colBudgetFor(viewId, ..)` where the other three
 * publish `COLUMNS`/`seamFrameFor`/`colBudgetFor(w, ..)`. The per-view loop below cannot read it,
 * and so for three milestones nothing here did -- while THREE of the five tables are where the
 * owner reported the defect this file is about. A control that rewrites only the loop's three
 * views leaves `debugfs` importing the real module and silently scores a world it did not build,
 * which is the shadowed control `CLAUDE.md` names as the fifth species.
 */
const VIEW_FILES = Object.freeze([...VIEWS.map((v) => v.id), "debugfs"]);

/**
 * The widths every table is swept at.
 *
 * A layout verified at one width is verified at one width, and a `fromRight` anchor moves with the
 * edge. 700 px is the narrowest all three views still resolve a full table at, and 1600 is where
 * the slack is largest -- which is the half the far bound is about, since a bound naming one
 * neighbour and a bound naming the tail agree exactly when the tail has nothing to give.
 */
const WIDTHS = [700, 900, 1280, 1600];
const H = 560;

/**
 * The drag magnitudes clause (a) walks, in CSS px.
 *
 * Geometric rather than uniform, and it has to reach both ends: a drag of one or two pixels is
 * inside every column's own slack and moves the pair at the line alone, and a drag past the whole
 * table's width is clamped onto the bound and cascades through the tail. A ladder that only
 * sampled the small end would never see a cascade, and one that only sampled the large end would
 * report every drag as a cascade and call the pair rule false.
 */
const LADDER = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 2000];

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
 * The patched module and a copy of every view that imports it, so a clause reading a view's own
 * `colBudgetFor` is scored over the patched arithmetic.
 *
 * Without this a control is attached to nothing, which is the species this project names: `patched`
 * writes `columns.controlN.mjs` and the real views go on importing `columns.mjs`, so a control over
 * the budget's own arithmetic moved 0 of the 3 view clauses it declared while the module-level
 * clauses moved correctly. Measured on two controls, both of which reported `held intact: 54 of 54`
 * over a world they had not built.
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
    for (const id of VIEW_FILES) {
      const from = new URL(`../../src/views/${id}.mjs`, import.meta.url);
      let src = fs.readFileSync(from, "utf8");
      const needle = '"/src/views/columns.mjs"';
      const hits = src.split(needle).length - 1;
      if (hits !== 1) {
        console.log(`FATAL: ${id}.mjs imports columns.mjs ${hits} time(s), not once.`);
        console.log("The control cannot be pointed at the module the view actually reads.");
        process.exit(4);
      }
      src = src.split(needle).join(`"/src/views/${colName}"`);
      for (const [find, repl] of viewEdits[id] || []) {
        const n = src.split(find).length - 1;
        if (n !== 1) {
          console.log(`FATAL: a control's ${id} needle matched ${n} time(s), not once: `
            + JSON.stringify(find));
          process.exit(4);
        }
        src = src.split(find).join(repl);
      }
      const to = new URL(`../../src/views/${id}.${tag}.mjs`, import.meta.url);
      fs.writeFileSync(to, src);
      written.push(to);
      mods[id] = await import(`/src/views/${id}.${tag}.mjs`);
    }
    return { mod: await import(`/src/views/${colName}`), views: mods };
  } finally {
    for (const u of written) fs.rmSync(u, { force: true });
  }
}

/** Whether the module loads with `edits` applied, and the message if it refuses. A control whose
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

/** The budget cap, as the module spells it. A control replacing it has to say the same string, and
 *  so does the clause asserting the module refuses that world -- one spelling, two readers. */
const CAP_NEEDLE = [
  "      chars: c.max === undefined ? fit : Math.min(fit, c.max),",
  "      chars: fit,",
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
 * Deliberately not a complete state: completing it means tracking three views' render contracts in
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
  strace: (M) => ({
    account: {}, cursor: 0, made: 0, maxRows: 10, px: Math.round, records: [], scroll: 0,
    seamHeld: null, seamOffset: {}, selfPid: 5, gridW: 900, viewH: M.DEFAULT_H || 560, step: 0,
    mode: "steps", learn: false, lessons: [], visible: () => [], setScroll: () => {},
    clamp: (n) => n, bandTop: () => 400,
  }),
};

/**
 * How many rows a sweep tells a view it drew. `wchan` places its band from it and refuses a
 * non-finite answer, so it is required rather than defaulted.
 */
const DROP_ROWS = 20;

/**
 * Each view that can draw a table with a column missing, and how to ask it for that table.
 *
 * The subject is a frame that genuinely lacks a row. Every division is otherwise carried -- a
 * column at the table's right edge has a boundary like any other now -- so the fallback path in
 * `colFrame` is reached only when the drawn column set is smaller than the one the seam rows were
 * built from. `syscount` drops its four `timedOnly` columns whenever no call in the table is
 * timed, which is a quiet desktop, and `wchan` withholds `ON` when no row in view names a
 * resource. `strace`'s table is fixed and it has no entry here, which is why the clause is asked
 * per view rather than once over the set.
 *
 * `syscount` is composed here out of its own published parts rather than read off one call, and
 * that is the one place this file assembles a view. Its `colBudgetFor` always budgets the full
 * `COLUMNS`, so the reduced budget is unreachable through it -- `render` is what builds the
 * reduced one, and what is written here is `render`'s own composition: `colFrame(cols, frame,
 * right, TEXT_PX - 1)` with `cols` from `columnsFor`, `frame` from `seamFrameOf(box, off, cols)`
 * and `right` the pane's left edge less the gap, which the metrics publish as `tableRightFor`.
 * Nothing is re-derived; a second expression for `right` here would be a budget fitted to a width
 * the view never drew at.
 */
const DROPPED = {
  syscount: (mod, M) => {
    const cols = mod.columnsFor([{ timed: 0 }], {});
    return {
      cols,
      frame: (w, off) => M.seamFrameFor(w, H, off, undefined, cols),
      budget: (C, w, off) => M.colBudgetFor(w, H, off, cols),
    };
  },
  wchan: (mod, M) => {
    const cols = mod.columnsFor([]);
    return {
      cols,
      frame: (w, off) => M.seamFrameFor(w, H, off, DROP_ROWS, cols),
      budget: (C, w, off) => M.colBudgetFor(w, H, off, DROP_ROWS, cols),
    };
  },
};

/**
 * A fixture table's seam frame, built the way a view builds one.
 *
 * A hand-written `{ id, pos }` row is a second answer to where a division rests, and under a width
 * model it is the wrong one: a frame row carries a division and the fixtures here used to carry
 * anchors, which are a different number for every right-aligned column. So the rows come from
 * `colSeams` and the positions from `seamFrame`, with the drags on the box as well as in the
 * offsets -- `box.colOff` is the only channel a boundary's bound has, and omitting it leaves every
 * bound resolved against an undragged table.
 */
const frameOf = (C, cols, w, size, off) => SEAMS.seamFrame(
  C.colSeams(cols, () => w, () => [0, 10], size),
  { w, h: 100, colOff: off || {} }, off || {},
);
const budgetOf = (C, cols, w, size, off) =>
  C.colFrame(cols, frameOf(C, cols, w, size, off), w, size);

/**
 * Every column TABLE in the interface, resolved at every width, as `{ label, bud, frame, size }`.
 *
 * `VIEWS`' three publish one table each and `debugfs` five, so this is eight rows a width and not
 * four. The two APIs are adapted here rather than in each clause: `debugfs` addresses its tables by
 * view id and withholds a prose table's budget entirely (`FACT_COLUMNS` has no heads, so there is
 * nothing for a grip to be drawn beside), and `wchan`'s fourth argument is the row count it drew.
 *
 * `views` is the control's patched set when one is running and `{}` otherwise, which is what makes
 * a clause over this reach the world the control built -- `VIEW_FILES` carries why `debugfs` has to
 * be in that set.
 */
async function tablesOf(views) {
  const rows = [];
  for (const v of VIEWS) {
    const mod = views[v.id] || await import(`/src/views/${v.id}.mjs`);
    const M = mod[v.mk];
    const size = M.TEXT_PX - 1;
    for (const w of WIDTHS) {
      const budAt = (off) => (v.id === "wchan"
        ? M.colBudgetFor(w, H, off, 4) : M.colBudgetFor(w, H, off));
      const frameAt = (off) => (v.id === "wchan"
        ? M.seamFrameFor(w, H, off, 4) : M.seamFrameFor(w, H, off));
      /* The view's own table edge, asked of the view. `wchan` floors it at its own `TABLE_W` and
         the other two subtract a pane, so there is no one expression for it here -- which is the
         same reason `colSeams` takes `rightOf` as a function. */
      const right = v.id === "wchan"
        ? Math.max(M.TABLE_W, w) - M.PAD : M.tableRightFor(w, {});
      rows.push({
        id: v.id, w, label: `${v.id}@${w}`, budAt, frameAt,
        bud: budAt({}), frame: frameAt({}), size,
        columnOfX: (xCss) => M.columnOfX(xCss, right),
      });
    }
  }
  const dmod = views.debugfs || await import("/src/views/debugfs.mjs");
  const DM = dmod.DEBUGFS_METRICS;
  for (const vid of DM.VIEW_IDS) {
    if (!DM.colSeamsFor(vid).length) continue;
    for (const w of WIDTHS) {
      const bud = DM.colBudgetFor(vid, w, H, {});
      if (!bud) continue;
      rows.push({
        id: `debugfs/${vid}`,
        w,
        label: `debugfs/${vid}@${w}`,
        budAt: (off) => DM.colBudgetFor(vid, w, H, off),
        frameAt: (off) => DM.colSeamFrameFor(vid, w, H, off),
        bud,
        frame: DM.colSeamFrameFor(vid, w, H, {}),
        size: DM.TEXT_PX - 1,
      });
    }
  }
  return rows;
}

/**
 * One boundary driven to one of its own bounds, as an offset map.
 *
 * The bound is read off the live frame and the offset is the distance from that frame's own `at`,
 * so a second drag is bounded by where the first one left the table rather than by the resting
 * one. That is what makes the pair sweep a sequence of drags and not two independent requests --
 * and the independent form is exactly what let a crossing pair ship.
 */
const driveTo = (M, w, off, id, which) => {
  const row = M.seamFrameFor(w, H, off).find((r) => r.id === id);
  if (!row) return null;
  return { ...off, [id]: (which === "lo" ? row.lo : row.hi) - row.at };
};

/** Which columns a drag changed the width of, by head. The question clause (a) asks, in the unit it
 *  asks it in: naming the columns rather than reading positions, because a position moving says
 *  nothing about which box grew. */
const widthsMoved = (rest, got) => got
  .map((c, i) => (Math.abs(c.width - rest[i].width) > 1e-9 ? c.head : null))
  .filter(Boolean);

/** Every clause, over whichever `columns.mjs` is in play. */
async function clauses(C, views = {}) {
  out = [];
  const { colChars, colInk, colCell, colSeams, COL_MIN_CHARS, COL_MIN_GAP } = C;

  /* ── The module against itself ─────────────────────────────────────────────────────────── */
  clause("the module's own selfTest is empty", C.selfTest(), []);
  /* ...and the self-check is a throw and not a returned complaint. A module that collected its
     failures and loaded anyway would publish a table it had itself refused. */
  const refusal = await loadsWith([CAP_NEEDLE]);
  clauseThat("the module refuses to load when a cell may outgrow its column's max",
    typeof refusal === "string" && refusal.includes("src/views/columns.mjs"),
    JSON.stringify(refusal));
  clauseThat("the boundary gap clears two grab zones, so no boundary hides inside another's",
    COL_MIN_GAP > 2 * SEAMS.SEAM_GRAB,
    `COL_MIN_GAP ${COL_MIN_GAP} against ${2 * SEAMS.SEAM_GRAB}`);
  clauseThat("...and it clears the character floor at the largest size a view draws",
    COL_MIN_GAP >= colInk(COL_MIN_CHARS, C.COL_SIZE_MAX),
    `${COL_MIN_GAP} against ${colInk(COL_MIN_CHARS, C.COL_SIZE_MAX).toFixed(1)} px`);
  /* The ceiling is checked against the views' real cell sizes and not against the list in the
     module's own selfTest, which is the half an assertion over a derivation cannot carry. */
  for (const v of VIEWS) {
    const mod = views[v.id] || await import(`/src/views/${v.id}.mjs`);
    const size = mod[v.mk].TEXT_PX - 1;
    clauseThat(`${v.id} draws its cells at or below the declared ceiling`,
      size <= C.COL_SIZE_MAX, `${v.id} draws at ${size}, ceiling ${C.COL_SIZE_MAX}`);
  }

  /* ── The character round trip, which is the budget's own inverse ───────────────────────────
   * `needOf` sizes a column at exactly `colInk(max, size)` and `colChars` divides by the same
   * product, so the round trip is a multiplication undone by a division and binary floating point
   * does not close it. A column sized to hold exactly eight characters that reports seven is a
   * figure silently short a digit -- there is no error, no clip mark and nothing out of place.
   */
  const lost = [];
  for (const size of [10, 11, 12, 13]) {
    for (let n = 1; n <= 48; n += 1) {
      const got = colChars(colInk(n, size), size);
      if (got !== n) lost.push(`${n}@${size}->${got}`);
    }
  }
  clauseThat("a column sized for N characters reports N", lost.length === 0,
    lost.slice(0, 4).join(" ") || "48 counts x 4 sizes, every round trip closed");

  /* ── The budget is the room, capped by what the column declares it needs ─────────────────── */
  const cols = [
    { head: "NAME", max: 20 },
    { head: "N", max: 6 },
    { head: "FREE" },
  ];
  const b = budgetOf(C, cols, 600, 11, {});
  const gut = C.colGutter(11);
  clause("a capped column is never given more than its max", b[0].chars, 20);
  clause("...and an uncapped one takes the whole room",
    b[2].chars, colChars(600 - b[2].at, 11));
  /* Each box is its own content and the boxes are the prefix sum, so a column's ink begins a half
     gutter into a box that started where the one before it ended. Asserted in that form -- the
     arithmetic a reader can do from the table alone -- and not by re-deriving the module's rule. */
  clauseThat("a column's ink begins a half gutter into its own box",
    Math.abs(b[0].at - gut / 2) < 1e-9, `at ${b[0].at}, half a gutter is ${gut / 2}`);
  clauseThat("...and the next column's box begins where the one before it ends",
    Math.abs(b[1].at - (b[0].at + colInk(20, 11) + gut)) < 1e-9,
    `${b[0].at} + ${colInk(20, 11)} + ${gut} against ${b[1].at}`);
  /* The boxes partition the table, which is what makes an overlap inexpressible rather than
     clamped: widths are non-negative and their sum is the table, so the divisions are monotonic
     for any sequence of drags. */
  const total = b.reduce((n, c) => n + c.width, 0);
  clauseThat("the boxes partition the table, so no width is negative and their sum is the whole",
    b.every((c) => c.width >= 0) && Math.abs(total - 600) < 1e-9,
    `${b.map((c) => c.width.toFixed(1)).join(" + ")} = ${total.toFixed(1)} of 600`);

  /* ── Narrowing clips, and clipping is what makes a drag mean anything ────────────────────── */
  const squeezed = budgetOf(C, cols, 600, 11, { "col:N": -100 });
  clauseThat("a column squeezed below its content reports fewer characters than its max",
    squeezed[0].chars < 20 && squeezed[0].chars > 0
    && squeezed[0].chars === colChars(squeezed[0].room, 11),
    `${squeezed[0].chars} characters of a ${squeezed[0].room.toFixed(1)} px room, max 20`);
  clause("...and the cell is cut to exactly that",
    colCell("abcdefghijklmnopqrst", squeezed[0]).length, squeezed[0].chars);
  clause("...while a cell that fits is returned whole", colCell("ab", squeezed[0]), "ab");
  clause("an empty budget draws NOTHING rather than one glyph of a figure",
    colCell("12345", { chars: 0 }), "");

  /* The narrowest width the table admits, asked of the module's own answer and then one pixel
     under it. A reserve that is too small lets a section seam squeeze the table until a column
     draws nothing; one that is too large makes the pane divider refuse a position it could serve.
     Both directions, because an over-reservation is safe in every direction a floor is asserted
     in and so passes every other clause here. */
  const minW = C.colMinWidth(cols, 11);
  const atMin = budgetOf(C, cols, minW, 11, {});
  const underMin = budgetOf(C, cols, minW - 1, 11, {});
  clauseThat("at the narrowest width the table admits, every column is still legible",
    atMin.every((c) => c.chars >= COL_MIN_CHARS),
    `${minW} px: ${atMin.map((c) => `${c.head}:${c.chars}`).join(" ")}`);
  clauseThat("...and one pixel narrower it is not, so the reserve is the table's own",
    underMin.some((c) => c.chars < COL_MIN_CHARS),
    `${minW - 1} px: ${underMin.map((c) => `${c.head}:${c.chars}`).join(" ")}`);

  /* A clipped cell must say it was clipped, which is the one reading this feature could otherwise
     invent. `clock_nanosleep` cut to `clock_nano` is a syscall name a reader can believe, and
     `1234567` cut to `1234` is a figure they can act on. Four clauses, because the mark is only
     worth anything if an unclipped cell carries none and the marked text still fits. */
  clause("a clipped cell carries the clip mark",
    colCell("clock_nanosleep", { chars: 7 }), `cloc${CLIP_MARK}`);
  clause("...and a cell that fits carries none", colCell("read", { chars: 7 }), "read");
  clause("...and the floor is one character of content plus the mark",
    COL_MIN_CHARS, CLIP_MARK.length + 1);
  clauseThat("...and the marked text is never longer than the budget",
    colCell("1234567", { chars: 4 }).length === 4,
    JSON.stringify(colCell("1234567", { chars: 4 })));

  /* ── The gutter answers to two requirements, and is the larger ─────────────────────────────
   * Two characters of the text the table is set in, and the mark's own reach either side. Asserted
   * at both sizes where the two terms swap over, because a `max` written as a sum or as one term
   * would be right at one size and wrong at the other with nothing saying so.
   */
  clauseThat("the gutter is two characters of the table's own text",
    Math.abs(C.colGutter(11) - colInk(2, 11)) < 1e-9,
    `${C.colGutter(11)} against ${colInk(2, 11)}`);
  clauseThat("...and never narrower than the mark and its reach either side",
    C.colGutter(1) >= 2 * C.COL_GRAB_MIN + SEAMS.SEAM_W,
    `${C.colGutter(1)} at size 1 against ${2 * C.COL_GRAB_MIN + SEAMS.SEAM_W}`);

  /* ── Keyed by head, because the column set is not fixed ──────────────────────────────────── */
  const full = [
    { head: "A", max: 8 },
    { head: "B", max: 8 },
    { head: "C", max: 8 },
  ];
  const dropped = [full[0], full[2]];
  const off = { "col:C": -20 };
  const rowsFull = colSeams(full, () => 600, () => [0, 10], 11);
  const fFull = frameOf(C, full, 600, 11, off);
  const fDropped = frameOf(C, dropped, 600, 11, off);
  /* The DISPLACEMENT and not the absolute position, which is the subject this section names: a
     reader who widened `SYSCALL` must not find `FAIL%` widened instead the first time a call is
     timed. What the offset is keyed by decides that, and nothing else here does.
     The two worlds' `pos` are NOT the same pixel and asserting that they are would be a clause
     about a layout rather than about the keying: a content-sized table closes up over a withheld
     column, so dropping B moves C's own box one box to the left -- by design, and the same way
     `colBudgetFor` is handed the drawn column set everywhere else in this interface. Measured:
     C rests at 132.7 with B and at 66.3 without it, carrying the same -20.
     The displacement is -20 and not a figure large enough to be clamped. A clamped drag carries
     the same shift in both worlds whatever it is keyed by, since both tables clamp against A's own
     floor -- so the clause would hold over an index key and verify nothing.
     An offset keyed by INDEX is what this has to refuse, and under it C's own displacement lands on
     the boundary that was B's -- which `--control offset-by-index` is. */
  const restFull = frameOf(C, full, 600, 11, {});
  const restDropped = frameOf(C, dropped, 600, 11, {});
  const shift = (f, rest, id) => f.find((r) => r.id === id).pos
    - rest.find((r) => r.id === id).pos;
  clauseThat("the offset follows its column when another column leaves the table",
    Math.abs(shift(fFull, restFull, "col:C") - -20) < 1e-9
    && Math.abs(shift(fDropped, restDropped, "col:C") - -20) < 1e-9,
    `${shift(fFull, restFull, "col:C")} against ${shift(fDropped, restDropped, "col:C")}`);
  /* ...and it reaches NO other boundary, which is the half an index key breaks. Without this the
     clause above holds over a world that applied C's drag to C and to B's boundary both. */
  clauseThat("...and no other boundary is displaced by it",
    fFull.filter((r) => Math.abs(shift(fFull, restFull, r.id)) > 1e-9)
      .map((r) => r.id).join(",") === "col:C",
    fFull.map((r) => `${r.id}:${shift(fFull, restFull, r.id).toFixed(1)}`).join(" "));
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
    const size = M.TEXT_PX - 1;
    const W = 900;
    const bud = M.colBudgetFor(W, H, {});
    clauseThat(`${v.id} publishes a budget for every column it draws`,
      bud.length === M.COLUMNS.length && bud.every((c) => Number.isFinite(c.chars)),
      `${bud.length} of ${M.COLUMNS.length}`);
    /* At rest, and at or under the mark rather than at zero. A cell at exactly `CLIP_MARK.length`
       is cut unmarked -- `clipTo` has no room to say it cut anything -- and an unmarked cut is the
       same length as a marked one, so only a clause reading the cell's own text can see it. */
    clauseThat(`...and no ${v.id} column is below the floor at rest`,
      bud.every((c) => c.chars >= COL_MIN_CHARS),
      bud.map((c) => `${c.head}:${c.chars}`).join(" "));
    /* ...and a column whose box holds its declared `max` reports `max`, at every width. This is the
       round-trip clause at the table's own numbers rather than at a fixture's: the resting box of a
       figure column is derived from `colInk(max, size)` exactly, so it lands on the one input the
       inverse cannot close by itself. Measured: strace's `us` reported 7 of its 8 digits at 900 and
       1280 px and wchan's `WAITED (ms)` 9 of 10 at 1280 and 1600, with nothing saying so. */
    const shortOfMax = [];
    for (const w of WIDTHS) {
      for (const c of M.colBudgetFor(w, H, {})) {
        const col = M.COLUMNS.find((x) => x.head === c.head);
        if (!col || col.max === undefined) continue;
        if (c.room + 1e-9 >= colInk(col.max, size) && c.chars !== col.max) {
          shortOfMax.push(`${w} ${c.head}:${c.chars}/${col.max} in ${c.room.toFixed(3)} px`);
        }
      }
    }
    clauseThat(`...and every ${v.id} column whose box holds its declared max reports max`,
      shortOfMax.length === 0,
      shortOfMax.slice(0, 3).join(" | ")
      || `${WIDTHS.length} widths, every box that holds a max reports it`);
    /* No two boundaries share a grab zone, over the view's own table. This is the clause the gap
       bound exists for, and it is asked of the real anchors rather than of a fixture: the anchors
       are hand-set constants and nothing else checks their spacing. */
    const fr = M.seamFrameFor(W, H, {}).filter((r) => r.id.startsWith("col:"));
    const tooClose = [];
    for (let i = 1; i < fr.length; i += 1) {
      /* The zones meet and never overlap: the gap between two boundaries must be at least the sum
         of the two halves facing each other. Asked of each row's own zone and not of a constant,
         because a boundary near a neighbour narrows its own -- a test against `SEAM_GRAB` here
         would report wchan and strace as broken over a table that is reachable everywhere. */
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
    /* ...and no section seam swallows one, which the clause above cannot see because it filters
       the frame to `col:` rows. Section seams are declared first, so `seamAt` answers one of them
       for every press in its zone: a boundary inside a section seam's reach is drawn and grabbable
       nowhere. Measured before `colSeams` dropped the right-edge boundary -- `syscount`'s
       then-rightmost `col:TIMED` rested 5 px from its `pane` seam, and `strace`'s `col:us`
       likewise. Both of those columns' tables have since changed shape; at 900x560 the nearest
       span-sharing section seam is now 307.0 px away in `syscount` and 46.8 px in `strace`, so the
       clause passes with room rather than narrowly. */
    const sections = M.seamFrameFor(W, H, {}).filter((r) => !r.id.startsWith("col:"));
    const swallowed = fr.filter((c) => sections.some((s) => s.axis === c.axis
      && Math.abs(s.pos - c.pos) <= (Number.isFinite(s.grab) ? s.grab : SEAMS.SEAM_GRAB)));
    clauseThat(`...and no ${v.id} section seam swallows a column boundary`,
      swallowed.length === 0,
      swallowed.map((c) => `${c.id}@${c.pos}`).join("; ")
      || `${sections.length} section seam(s) clear of ${fr.length} boundaries`);
    /* The ink extent is computed here from `MONO_ADVANCE_PER_PX` and the alignment, and never from
       `colFrame`'s own `room`: a reader sharing the writer's arithmetic would agree about a layout
       neither lays out correctly. */
    const inkOf = (c) => [c.at, c.at + c.chars * size * MONO_ADVANCE_PER_PX];
    const overlapsIn = (rows) => {
      const bad = [];
      for (let i = 1; i < rows.length; i += 1) {
        const [, pHi] = inkOf(rows[i - 1]);
        const [qLo] = inkOf(rows[i]);
        if (qLo < pHi - 0.001) bad.push(`${rows[i - 1].head}->${rows[i].head} ${(pHi - qLo)
          .toFixed(1)}`);
      }
      return bad;
    };
    const atRest = overlapsIn(bud);
    clauseThat(`...and no two ${v.id} columns overlap at rest`,
      atRest.length === 0, atRest.join(", ") || `${bud.length} columns clean`);

    /* ── (a) Which column a drag moves ──────────────────────────────────────────────────────
     * One justification at every boundary in every view: the column left of the line grows and the
     * one right of it shrinks, and no third column's width changes. Asserted by naming the columns
     * whose width changed, because a position that moved says nothing about which box grew.
     *
     * Past the point where the giving column reaches its floor the drag cascades, and that is the
     * model and not an exception -- so what is asserted over the whole ladder is the shape of the
     * cascade: the changed set is a contiguous run that always contains the pair at the line, so a
     * drag reaches a distant column only by having reached everything in between. A set that
     * skipped a column would be a boundary moving a column it does not touch, which is reading 2
     * the module's header refuses. And each direction must have at least one drag that moves the
     * pair alone, or the claim is only about cascades.
     */
    const wrongSet = [];
    let pairAlone = 0;
    let cascaded = 0;
    for (const w of WIDTHS) {
      const rows = M.seamFrameFor(w, H, {}).filter((r) => r.id.startsWith("col:"));
      const rest = M.colBudgetFor(w, H, {});
      const heads = rest.map((c) => c.head);
      for (const row of rows) {
        const k = heads.indexOf(row.id.slice(4));
        const pair = [heads[k - 1], heads[k]];
        const alone = { 1: false, "-1": false };
        for (const sign of [1, -1]) {
          for (const mag of LADDER) {
            const moved = widthsMoved(rest, M.colBudgetFor(w, H, { [row.id]: sign * mag }));
            if (!moved.length) continue;
            const idx = moved.map((hd) => heads.indexOf(hd));
            const run = idx[idx.length - 1] - idx[0] === idx.length - 1;
            if (!run || !moved.includes(pair[0]) || !moved.includes(pair[1])) {
              wrongSet.push(`${w} ${row.id}${sign * mag} -> [${moved.join(",")}] `
                + `want a run holding ${pair.join(",")}`);
            }
            if (moved.length === 2) {
              alone[sign] = true;
              pairAlone += 1;
            } else {
              cascaded += 1;
            }
          }
        }
        for (const sign of [1, -1]) {
          if (!alone[sign]) {
            wrongSet.push(`${w} ${row.id}: no drag of sign ${sign} moves ${pair.join(",")} alone`);
          }
        }
      }
    }
    clauseThat(`...and a drag on any ${v.id} boundary moves the two columns at the line`,
      wrongSet.length === 0,
      wrongSet.slice(0, 3).join(" | ")
      || `${pairAlone} drags moved the pair alone, ${cascaded} cascaded outward from it`);

    /* ── (b) No overlap, swept over pairs ───────────────────────────────────────────────────
     * Every pair of boundaries driven to every combination of their own `lo` and `hi`, in both
     * orders, at every width. A single-boundary sweep is what let a crossing pair ship: each
     * boundary satisfied its own bound and the pair still crossed, 331 px on syscount, 649.8 on
     * wchan and 409.4 on strace, with the one-at-a-time sweep reporting 0.0 px.
     *
     * A crossing is a negative width, which is a box whose ink is drawn outside it. The ink test
     * is asked beside it, because two boxes can be ordered and the text inside them still meet.
     */
    const crossed = [];
    let pairStates = 0;
    for (const w of WIDTHS) {
      const ids = M.seamFrameFor(w, H, {}).filter((r) => r.id.startsWith("col:")).map((r) => r.id);
      for (const first of ids) {
        for (const second of ids) {
          if (first === second) continue;
          for (const a of ["lo", "hi"]) {
            for (const z of ["lo", "hi"]) {
              const off2 = driveTo(M, w, driveTo(M, w, {}, first, a), second, z);
              const rows = M.colBudgetFor(w, H, off2);
              pairStates += 1;
              const neg = rows.filter((c) => c.width < -1e-9);
              const ink = overlapsIn(rows);
              if (neg.length || ink.length) {
                crossed.push(`${w} ${first}:${a} ${second}:${z} -> `
                  + (neg.map((c) => `${c.head} ${c.width.toFixed(1)} px`).join(",")
                    || ink.join(",")));
              }
            }
          }
        }
      }
    }
    clauseThat(`...and no pair of ${v.id} boundaries at their own bounds inverts a division`,
      crossed.length === 0,
      crossed.slice(0, 3).join(" | ") || `${pairStates} pair states clean`);

    /* ── (c) Floors, at every position a drag can reach ─────────────────────────────────────
     * The pair states above, plus each boundary at each of its own bounds and 2000 px past them --
     * what is being checked past the bound is the clamp, since an offset deeper than the bound must
     * land on it.
     *
     * The test is `COL_MIN_CHARS` and not zero. A cell at exactly `CLIP_MARK.length` is cut
     * unmarked, the same length as a marked cut, so a column squeezed to three characters publishes
     * `1234` as a figure a reader can act on with nothing saying it is partial.
     */
    const starvedByCol = [];
    let dragStates = 0;
    for (const w of WIDTHS) {
      const ids = M.seamFrameFor(w, H, {}).filter((r) => r.id.startsWith("col:")).map((r) => r.id);
      const reach = [];
      for (const first of ids) {
        for (const a of ["lo", "hi"]) {
          reach.push(driveTo(M, w, {}, first, a));
          const row = M.seamFrameFor(w, H, {}).find((r) => r.id === first);
          const d = (a === "lo" ? row.lo - row.at - 2000 : row.hi - row.at + 2000);
          reach.push({ [first]: d });
          for (const second of ids) {
            if (first === second) continue;
            for (const z of ["lo", "hi"]) {
              reach.push(driveTo(M, w, driveTo(M, w, {}, first, a), second, z));
            }
          }
        }
      }
      for (const off2 of reach) {
        dragStates += 1;
        const thin = M.colBudgetFor(w, H, off2).filter((c) => c.chars < COL_MIN_CHARS);
        if (thin.length) {
          starvedByCol.push(`${w} ${JSON.stringify(off2)} -> `
            + thin.map((c) => `${c.head}:${c.chars}`).join(","));
        }
      }
    }
    clauseThat(`...and no reachable ${v.id} drag leaves a column at or under the clip mark`,
      starvedByCol.length === 0,
      starvedByCol.slice(0, 2).join(" | ")
      || `${dragStates} reachable states, every column above ${CLIP_MARK.length} characters`);

    /* ...and the same sweep over a table with a column DROPPED, which is where the frame genuinely
       lacks a row.
       Every division is otherwise carried, so the fallback-to-resting path in `colFrame` is
       unreachable from the full table: a column at the table's right edge has a boundary like any
       other. A dropped column is the route that is left. The seam rows are built from the view's
       whole `COLUMNS` at module scope and the budget is given the reduced list, so a row the
       reduced table has no column for is filtered out and the remaining rows still resolve their
       own positions and bounds against the full table -- which is the shipping arrangement and not
       a fixture. Measured on syscount's quiet-desktop table, four of its eight columns dropped: 84
       reachable states leave `FAIL%` with zero characters when the frame's divisions are only put
       back in order, and none when the floors are re-applied to them.
       The clause fails if the view stops dropping anything, because a sweep over a full table here
       would be the full sweep above under a second name -- a rig that cannot host its subject must
       refuse it rather than report a clean number. */
    const drop = DROPPED[v.id] ? DROPPED[v.id](mod, M) : null;
    if (drop) {
      const starvedDropped = [];
      let dropStates = 0;
      for (const w of WIDTHS) {
        const ids = drop.frame(w, {}).filter((r) => r.id.startsWith("col:")).map((r) => r.id);
        const to = (off2, id, which) => {
          const row = drop.frame(w, off2).find((r) => r.id === id);
          return row ? { ...off2, [id]: (which === "lo" ? row.lo : row.hi) - row.at } : off2;
        };
        for (const first of ids) {
          for (const a of ["lo", "hi"]) {
            const reach = [to({}, first, a)];
            for (const second of ids) {
              if (second === first) continue;
              for (const z of ["lo", "hi"]) reach.push(to(to({}, first, a), second, z));
            }
            for (const off2 of reach) {
              dropStates += 1;
              const thin = drop.budget(C, w, off2).filter((c) => c.chars < COL_MIN_CHARS);
              if (thin.length) {
                starvedDropped.push(`${w} ${JSON.stringify(off2)} -> `
                  + thin.map((c) => `${c.head}:${c.chars}`).join(","));
              }
            }
          }
        }
      }
      clauseThat(`...and no reachable ${v.id} drag starves a column when one is dropped`,
        drop.cols.length < M.COLUMNS.length && starvedDropped.length === 0,
        starvedDropped.slice(0, 2).join(" | ")
        || `${drop.cols.length} of ${M.COLUMNS.length} columns drawn, ${dropStates} reachable `
        + "states, every column above the mark");

      /* ...and the hairline still lands on the box edge of the column it names.
         The seam ROWS are built once from the whole table and a dropped column is filtered out of
         the frame, so the frame has to be told which columns the view drew -- `box.colHeads`, which
         `src/views/columns.mjs`' `colSeams` reads. The frame and the budget may not disagree about
         where a GRIP is: a hairline drawn off its own box edge is a reader aiming at a boundary
         that is somewhere else, which is `bench/seams/probe.mjs`' subject arriving through a
         column set. */
      const offEdge = [];
      let edges = 0;
      for (const w of WIDTHS) {
        const rows = drop.frame(w, {}).filter((r) => r.id.startsWith("col:"));
        for (const c of drop.budget(C, w, {})) {
          const row = rows.find((r) => r.id === `col:${c.head}`);
          if (!row) continue;
          edges += 1;
          /* The box's left edge, rebuilt from the published row rather than re-resolved: `at` is
             the ink's flush edge and `pad` the distance to the box on that side. */
          const x0 = c.at - c.pad;
          if (Math.abs(row.pos - x0) > 0.5) {
            offEdge.push(`${w} ${row.id} line@${row.pos.toFixed(1)} box@${x0.toFixed(1)}`);
          }
        }
      }
      clauseThat(`...and every ${v.id} hairline is on its own box edge with a column dropped`,
        offEdge.length === 0 && edges > 0,
        offEdge.slice(0, 3).join(" | ")
        || `${edges} boundaries over ${WIDTHS.length} widths, each on the edge of the column it `
        + "names");

      /* ...and the table CLOSES UP over the drop rather than leaving a hole where the column was.
         The clause above cannot see one: `colFrame` takes the frame's own `pos` as the box edge, so
         the two agree about a boundary wherever the frame happens to have put it. What says the
         boundary is in the right PLACE is the prefix sum over the columns actually drawn -- a box
         is its own content and every gutter is the same, so each surviving boundary is a sum of
         quantities a reader can see.
         `--control seam-over-the-declared-table` is the world without it: on `names`, where
         `NAMEMAX` is withheld on every mount this tree has, the three columns after it are
         published 176 px right of where their cells are drawn. */
      const prefix = [];
      let summed = 0;
      for (const w of WIDTHS) {
        const bud = drop.budget(C, w, {});
        for (let i = 1; i < bud.length; i += 1) {
          summed += 1;
          const prev = bud[i - 1];
          const need = prev.max === undefined
            ? colInk(prev.head.length, size) : colInk(prev.max, size);
          const want = prev.at + need + C.colGutter(size);
          if (Math.abs(bud[i].at - want) > 0.5) {
            prefix.push(`${w} ${bud[i].head}@${bud[i].at.toFixed(1)} against ${want.toFixed(1)}`);
          }
        }
      }
      clauseThat(`...and the ${v.id} table closes up over the column it dropped`,
        prefix.length === 0 && summed > 0,
        prefix.slice(0, 3).join(" | ")
        || `${summed} surviving boundaries over ${WIDTHS.length} widths, each at the prefix sum of `
        + "the columns drawn");

      /* ...and a surviving column is budgeted exactly as it was before the drop.
         Scored on `chars` and deliberately not on `width`: the LAST column's box is the table's own
         remainder, so dropping a column widens it by the whole box without changing one character
         a reader can read. The starvation clause above does not cover this either -- a column
         holding 4 of its declared 10 characters is above `COL_MIN_CHARS`. */
      const moved = [];
      let kept = 0;
      for (const w of WIDTHS) {
        const full = new Map((v.id === "wchan" ? M.colBudgetFor(w, H, {}, DROP_ROWS)
          : M.colBudgetFor(w, H, {})).map((b) => [b.head, b]));
        for (const c of drop.budget(C, w, {})) {
          const was = full.get(c.head);
          if (!was) continue;
          kept += 1;
          if (c.chars !== was.chars) {
            moved.push(`${w} ${c.head}: ${was.chars} characters -> ${c.chars}`);
          }
        }
      }
      clauseThat(`...and a surviving ${v.id} column is budgeted as it was before the drop`,
        moved.length === 0 && kept > 0,
        moved.slice(0, 4).join(" | ")
        || `${kept} surviving column budgets over ${WIDTHS.length} widths, each unchanged`);
    }

    /* ...and no drag on a section seam starves a column, which no column boundary's own bound can
       prevent: the pane divider moves the table's right edge and carries every `fromRight` anchor
       with it. Asked at the seam's own `lo` and past it, since the clamp is what is being checked
       -- an offset deeper than `lo` must land on `lo` and not somewhere worse. */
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
    clauseThat(`...and no drag on a ${v.id} section seam starves a column`,
      starved.length === 0,
      starved.slice(0, 3).join(" | ")
      || `${vertical.length} vertical section seam(s) x 3 drags, every column >= ${COL_MIN_CHARS}`);

    /* ...and the view's `render` reaches its drawing without a ReferenceError, which is the one
       class a module import cannot see.
       Measured, and it cost a browser run: moving `columnsFor` above the seam frame left the
       reference above its own `const`, so every `render` threw `Cannot access 'cols' before
       initialization` -- the window never opened, 13 of 16 browser clauses went red, and the whole
       node suite stayed green because no probe here calls `render`. `node --check` parses and does
       not execute, and importing a module runs its top level and not its functions.
       A ReferenceError and not "render succeeds": the state these views want is large and a
       fixture short of a field throws a TypeError, which says nothing about the code. Every
       temporal dead zone and every undeclared identifier is a ReferenceError and no missing field
       is one, so the two are cleanly separable -- and `bench/inspect/probe.py` is what proves a
       render actually draws. */
    let renderErr = null;
    try {
      if (M_RENDER_STATE[v.id]) mod.render(M_RENDER_STATE[v.id](M));
    } catch (e) {
      if (e instanceof ReferenceError) renderErr = e.message;
    }
    clauseThat(`...and ${v.id}'s render reaches its drawing without a ReferenceError`,
      renderErr === null,
      renderErr || "no ReferenceError from render; a missing fixture field is a TypeError and "
      + "is deliberately not scored here");
    /* ...and every boundary is still reachable: a zone squeezed to nothing is a divider drawn where
       a reader can see it and grabbable nowhere, which is the failure the narrowing could cause. */
    clauseThat(`...and every ${v.id} boundary keeps a zone a finger or pointer can hit`,
      fr.every((r) => r.grab >= C.COL_GRAB_MIN),
      fr.map((r) => `${r.id}:${r.grab}`).join(" "));
    /* ...and every boundary it draws can be moved. A hairline drawn in the header, sitting in a
       grab zone, whose two bounds have collapsed onto its own resting anchor is the live-looking
       control that silently does nothing -- and `colSeams` already omits the column anchored at the
       table's right edge for exactly that reason, so a boundary with nowhere to go belongs with it.
       Asked in the reader's own unit and never in pixels: the test is whether dragging to either
       bound re-cuts some cell, because a boundary with four pixels of travel moves one column's ink
       by less than a glyph and changes no figure anywhere.
       At every width, because a narrow table is a different table: a `fromRight` column's left gap
       shrinks with the window, so one of syscount's boundaries was immovable at 700 px and movable
       at 900 -- two readings of one tree. */
    const immovable = [];
    for (const w of WIDTHS) {
      const rest = M.colBudgetFor(w, H, {}).map((c) => c.chars).join(",");
      for (const r of M.seamFrameFor(w, H, {}).filter((s) => s.id.startsWith("col:"))) {
        const moves = [r.lo - r.at, r.hi - r.at].some((d) => M.colBudgetFor(w, H, { [r.id]: d })
          .map((c) => c.chars).join(",") !== rest);
        if (!moves) immovable.push(`${r.id}@${w} room ${(r.hi - r.lo).toFixed(1)}`);
      }
    }
    clauseThat(`...and every ${v.id} boundary it draws can be moved`,
      immovable.length === 0,
      immovable.slice(0, 4).join("; ")
      || `${fr.length} boundaries at ${WIDTHS.join(", ")}, room at ${W} `
      + fr.map((r) => Math.round(r.hi - r.lo)).join(","));
    /* ...and a boundary at its far bound has spent the whole tail.
       The far bound used to name one column -- the next boundary's own request less one floor -- on
       the reasoning that a stop naming a single neighbour is the explicable one. It is the
       opposite: it stops a drag at an undragged neighbour's resting position however slack the rest
       of the table is, which is a wall with no visible cause.
       Asserted as a property of the frame and not as a travel in pixels, because a shortened travel
       is a number a reader has nothing to compare against: at the tail bound every boundary to the
       right of the dragged one is pushed onto its own far bound, so the drag has taken everything
       the tail had to give and the reader can see why it stopped. At the one-neighbour bound only
       the immediate neighbour moves and every later boundary is still at rest.
       A column already at its floor at rest gives nothing and its width does not change, which is
       why this reads the boundaries rather than the widths -- at 700 px strace's `us` is at its
       floor before any drag, and a clause naming the moved columns calls that a short tail. */
    const shortTail = [];
    for (const w of WIDTHS) {
      const ids = M.seamFrameFor(w, H, {}).filter((s) => s.id.startsWith("col:")).map((s) => s.id);
      for (let k = 0; k < ids.length; k += 1) {
        const after = M.seamFrameFor(w, H, driveTo(M, w, {}, ids[k], "hi"))
          .filter((s) => s.id.startsWith("col:"));
        const slack = after.slice(k).filter((s) => Math.abs(s.pos - s.hi) > 1e-9);
        if (slack.length) {
          shortTail.push(`${w} ${ids[k]}@hi left `
            + slack.map((s) => `${s.id}@${s.pos.toFixed(1)} of ${s.hi.toFixed(1)}`).join(","));
        }
      }
    }
    clauseThat(`...and a ${v.id} boundary at its far bound has spent the whole tail`,
      shortTail.length === 0,
      shortTail.slice(0, 3).join(" | ")
      || `${fr.length} boundaries x ${WIDTHS.length} widths, each pushing every later boundary `
      + "onto its own far bound");
    /* A drag moves the picture. Dragged hard enough to pass the neighbour's own content, because a
       small drag is absorbed by the slack between a column's max and its room -- the sample that
       agrees in both worlds. Both directions are tried and one is required to move: a boundary
       whose anchor already sits at one bound can only travel the other way, which is a true
       statement about that table and not a defect. */
    if (fr.length) {
      /* The boundary with the most room between its own bounds, and not the first one.
         A boundary whose bounds collapse onto its resting anchor cannot be dragged at all, which is
         a true statement about a table whose anchors are tighter than the floors. `strace`'s
         `col:RECORD` was exactly that while `STEP` sat 56 px to its left; with `STEP` gone `RECORD`
         is the first column and carries no boundary, and all four of strace's remaining boundaries
         measure 483.8 px of room at 900x560. So no table ships a collapsed boundary today --
         `colFrame`'s clamp can still produce one, which is why the clause scores the boundary with
         the MOST room: scoring the first one read `neither direction moved it` over a working
         mechanism.
         A table where no boundary has room still fails, which is the clause this keeps: `widest` is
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
    /* Every boundary rests where the view designed it. The bound exists to stop a drag going
       somewhere useless, so a bound that does not contain the default relocates a column nobody
       touched -- measured on wchan, where a flat floor between anchors moved four of its six
       columns at rest because adjacent columns are aligned in opposite directions. */
    const moved = [];
    for (const w of WIDTHS) {
      for (const r of M.seamFrameFor(w, H, {}).filter((s) => s.id.startsWith("col:"))) {
        if (r.pos !== r.at) moved.push(`${r.id}@${w} ${r.at} -> ${r.pos}`);
      }
    }
    clauseThat(`...and every ${v.id} boundary rests where the view designed it`,
      moved.length === 0,
      moved.slice(0, 4).join("; ")
        || `${fr.length} boundaries at ${WIDTHS.length} widths, each at its default`);
  }

  /* ── A boundary rests in the GUTTER, and never on a head ──────────────────────────────────
   * The owner's report, as a clause: *"INO and T are together"*, and the same of `SIZE`/`NAMES`,
   * `DEVICE`/`FSTYPE`, `GEN`/`BLOB`, `PID`/`COMMAND`, `SID`/`WCHAN` and `RECORD`/`COMMAND` --
   * eight pairs in four views reading as one column with a grip stuck to it. Every one was a
   * boundary resting at exactly a head's own first glyph, where `GRIP_LEN`'s ticks reach 5 px
   * into the word either side. `seamFrame` already confines the mark to the head band's gutter
   * ACROSS the seam; this is the same question ALONG it, and nothing asked it.
   *
   * Scored on the HEADS and not on the cells, because the head band is where the grip is drawn and
   * the head is what a reader is comparing it to. A pair whose heads leave no gutter is exempt and
   * counted apart: a pair declaring more characters than its table has room for leaves no position
   * a line could take that is clear of both -- and an exemption that swallowed the whole table
   * would be a clause about nothing, which is why the count is printed and the table total beside
   * it. **No pair is exempt today**, 0 of 120 at 900x560, and 0 of 144 before this round's columns
   * were removed, so the exemption is a guard against the next tight pair and not a description of
   * a current one.
   *
   * It runs over `debugfs` too, which the loop above cannot reach.
   */
  /* Each boundary, with the two heads it divides and the two declared cell runs that bound it. The
     exemption keys on the cells and not on the heads, and that distinction is the measurement: a
     division may not cross a flush edge, so a pair whose declared cells OVERLAP has no position
     clear of both and the derivation pins it to whichever edge it must. Exempting on the head
     gutter instead would call such a pair a defect and demand a line drawn through a figure.
     Measured 2026-12-18 at 900x560, strace no longer has such a pair: `OPERATION`'s forty-four
     declared characters reach 505.5 where `RETURN` begins at 518.7. Before this round's column
     removals they overlapped -- 527.9 against 468 -- which is the reading this comment was written
     from, and `STEP`/`RECORD` was the second such pair before `STEP` was removed. */
  const pairs = [];
  const rows = await tablesOf(views);
  for (const t of rows) {
    for (const s of t.frame) {
      if (!s.id.startsWith("col:")) continue;
      const i = t.bud.findIndex((b) => b.head === s.id.slice(4));
      if (i <= 0) continue;
      const L = t.bud[i - 1];
      const R = t.bud[i];
      /* A run's ink, from the flush edge its column declares -- `render` draws both the head and
         the cells at `budgetOf(head).at`, so that is the one number they share. The head run is
         what a reader compares the line to; the cell run is what the line may not cross. */
      const lHead = [L.at, L.at + colInk(L.head.length, t.size)];
      const rHead = [R.at, R.at + colInk(R.head.length, t.size)];
      /* The DECLARED cell runs, off each column's own `max` -- never off `chars`. `chars` is the
         budget after it was fitted into the box, so by construction no two columns' achieved cells
         ever overlap and an exemption keyed on them finds nothing to exempt. `max` is what
         `restDivisions` holds the boundary off, so it is what decides whether a clear position
         existed at all. */
      const lNeed = L.max === undefined ? L.head.length : L.max;
      const rNeed = R.max === undefined ? R.head.length : R.max;
      const lCellEnd = L.at + colInk(lNeed, t.size);
      const rCellStart = R.at;
      pairs.push({
        t, s, L, R, lHead, rHead, abuts: rCellStart <= lCellEnd + 1e-9,
        lHeadEnd: lHead[1], rHeadStart: rHead[0],
      });
    }
  }
  const touching = [];
  let gutters = 0;
  let abutting = 0;
  for (const p of pairs) {
    if (p.abuts) { abutting += 1; continue; }
    gutters += 1;
    const clear = Math.min(p.s.pos - p.lHeadEnd, p.rHeadStart - p.s.pos);
    if (!(clear > 0)) {
      touching.push(`${p.t.label} ${p.L.head}|${p.R.head} line@${p.s.pos.toFixed(1)} against heads `
        + `${p.lHeadEnd.toFixed(1)}..${p.rHeadStart.toFixed(1)}`);
    }
  }
  clauseThat("a boundary whose columns leave a gutter rests clear of both heads",
    touching.length === 0 && gutters > 0 && abutting < pairs.length,
    touching.slice(0, 6).join("; ")
      || `${gutters} boundaries clear of both heads, ${abutting} of ${pairs.length} exempt for `
        + "columns whose declared cells abut");
  /* ...and no line is drawn THROUGH a word, which is the half the exemption above cannot cover: a
     pinned boundary still has to land at the edge of a head's ink rather than inside it, and the
     exempt pairs are exactly the ones nothing else here scores. Over every pair, exempt included,
     so the exemption can hide no case. */
  const throughAWord = [];
  for (const p of pairs) {
    for (const [name, run] of [[p.L.head, p.lHead], [p.R.head, p.rHead]]) {
      if (p.s.pos > run[0] + 1e-9 && p.s.pos < run[1] - 1e-9) {
        throughAWord.push(`${p.t.label} ${p.s.id} line@${p.s.pos.toFixed(1)} inside ${name} `
          + `${run[0].toFixed(1)}..${run[1].toFixed(1)}`);
      }
    }
  }
  clauseThat("...and no boundary is drawn inside a head's own ink",
    throughAWord.length === 0 && pairs.length > 0,
    throughAWord.slice(0, 6).join("; ")
      || `${pairs.length} boundaries over ${WIDTHS.length} widths, none inside a head`);

  /* ── The owner's item 3: where a window's spare width lands ────────────────────────────────
   * The reading is a column whose box is wider than any cell it can draw: room no character
   * reaches, which a drag spends itself inside. Before the boxes were sized from their content a
   * view anchored a prefix of its columns from the table's left edge and a suffix from its right
   * one, so exactly one gutter had a column of each kind beside it and absorbed every pixel the
   * window gained -- `debugfs`' mount table went from 50 px of it at a 700 px window to 440 at
   * 1600, `wchan` 39 to 459, `syscount` 14 to 369 and `strace` 6 to 320.
   *
   * Scored as room and not as a gutter, because the room is what makes a boundary inert: a gutter
   * is split between the two boxes beside it and either half alone is enough to swallow a drag.
   *
   * The LAST column is excluded, and the exclusion is the design rather than a tolerance. `div[n]`
   * is the table's own edge, which is the bound every rightward drag runs into -- a table ending at
   * its content has no rightward travel at all, which `--control table-ends-at-its-content` is. So
   * the last box is the remainder by construction and its paper grows with the window. It is not
   * the defect this clause is about: one justification puts that paper PAST the last figure rather
   * than between two of them, and the drag clause below scores the last column like any other.
   */
  const tables = new Map();
  for (const t of rows) {
    if (!tables.has(t.id)) tables.set(t.id, []);
    tables.get(t.id).push(t);
  }
  const declaredInk = (c, size) =>
    colInk(c.max === undefined ? c.head.length : c.max, size);
  const deadestOf = (t) => t.bud.slice(0, -1).reduce((worst, c) => {
    const dead = c.room - declaredInk(c, t.size);
    return dead > worst.dead ? { head: c.head, dead } : worst;
  }, { head: "—", dead: 0 });
  const grew = [];
  const held = [];
  for (const [id, ts] of tables) {
    const seen = ts.map(deadestOf);
    const lo = Math.min(...seen.map((s) => s.dead));
    const hi = Math.max(...seen.map((s) => s.dead));
    if (hi - lo > 1) {
      grew.push(`${id} ${lo.toFixed(0)}..${hi.toFixed(0)} px in ${seen[seen.length - 1].head}`
        + ` over ${ts[0].w}..${ts[ts.length - 1].w} px`);
    } else held.push(`${id} ${hi.toFixed(0)}`);
  }
  clauseThat("no column's unreachable room grows with the window",
    grew.length === 0 && tables.size > 1,
    grew.slice(0, 6).join("; ")
      || `${tables.size} tables, widest unreachable room per table: ${held.join(", ")}`);

  /* ...and no boundary is held still BY that room, which is the half the figure above cannot
     carry: a table could hold the same dead room at every width and still have a grip nothing
     answers. So every boundary is dragged both ways and a silent one must be silent because the
     column that has to give is already down to its own declared ink -- a floor, which is a true
     statement about that column -- and never because a gutter absorbed the whole drag.
     `debugfs`' mount table is the measured case: at 1000 px a 24 px drag on `col:BLOCKSIZE`
     answered nothing in either direction with 140 px of room spare on each side of the line, and
     `wchan`'s `col:WAITED (ms)` and `syscount`'s `col:COUNT` the same. The owner reported it as
     *"BSIZE column cant be moved"*. */
  const DRAG_PX = 3 * SEAMS.SEAM_GRAB;
  const absorbed = [];
  let pinned = 0;
  let answered = 0;
  for (const [, ts] of tables) {
    for (const t of ts) {
      const heads = t.bud.map((c) => c.head);
      for (const row of t.frame.filter((r) => r.id.startsWith("col:"))) {
        const k = heads.indexOf(row.id.slice(4));
        if (k < 1) continue;
        for (const sign of [1, -1]) {
          const got = t.budAt({ [row.id]: sign * DRAG_PX });
          if (got.some((c, i) => c.chars !== t.bud[i].chars
            || Math.abs(c.at - t.bud[i].at) > 0.01)) { answered += 1; continue; }
          /* A rightward drag shrinks the column the line names and a leftward one the column
             before it. The one that has to give is the one whose room is scored. */
          const give = t.bud[sign > 0 ? k : k - 1];
          const dead = give.room - declaredInk(give, t.size);
          if (dead >= DRAG_PX) {
            absorbed.push(`${t.label} ${row.id}${sign > 0 ? "+" : "-"}: ${give.head} has `
              + `${dead.toFixed(0)} px no character reaches`);
          } else pinned += 1;
        }
      }
    }
  }
  clauseThat(`...and no boundary is held still by room no character can reach (${DRAG_PX} px)`,
    absorbed.length === 0 && answered > 0,
    absorbed.slice(0, 6).join("; ")
      || `${answered} drags answered, ${pinned} refused by a column already at its own ink`);

  /* ...and the published inverse finds the column a run was drawn at.
     `colOfX` is the lookup a driver outside a process uses to read a drawn table back into columns,
     and no caller in this tree reads it -- `www/m16.html` asks `top`'s own, which declares its own
     geometry -- so a clause here is the only thing between it and silent rot. It rotted exactly
     once: the three views each matched `colX`, which `colPack` stopped being an address for, and
     every right-anchored column answered `null` while the docstring went on calling it an inverse.
     Asked at each column's OWN `at`, read off the budget, because an inverse is a claim about where
     the run actually is and not about where an anchor was declared. */
  const unfound = [];
  let found = 0;
  for (const t of rows) {
    if (!t.columnOfX) continue;
    for (const c of t.bud) {
      const got = t.columnOfX(c.at);
      found += 1;
      if (!got || got.head !== c.head) {
        unfound.push(`${t.label} ${c.head}@${c.at.toFixed(1)} -> ${got ? got.head : "null"}`);
      }
    }
  }
  clauseThat("the published inverse finds the column a run was drawn at",
    unfound.length === 0 && found > 0,
    unfound.slice(0, 6).join("; ")
      || `${found} drawn runs over ${WIDTHS.length} widths, each resolved to its own column`);
  return out;
}

/* ── Controls ──────────────────────────────────────────────────────────────────────────────── */
const CONTROLS = [
  {
    name: "far-bound-one-neighbour",
    ...await patchedViews([
      "      return r.div[r.div.length - 1] - r.tailFloor[j < 0 ? i + 1 : j];",
      "      return r.want((j < 0 ? i + 1 : j) + 1) - r.floor[j < 0 ? i + 1 : j];",
    ]),
    why: "the far bound naming one column -- the next boundary's own request less a single floor. "
      + "It stops a drag at its undragged neighbour's resting position however slack the rest of "
      + "the table is, which is a wall a reader cannot see the cause of. Measured at 900 px: the "
      + "travel between a boundary's own bounds falls from 358 px to 130 on syscount's `col:COUNT` "
      + "and from 436 to 48 on strace's `col:RECORD`, and at the far bound every later boundary "
      + "is left short of its own bound with the tail still slack",
    /* The travel clauses, and two of the three `which column moved` clauses with them. The second
       set is the informative half and was not predicted: the bound reads `want(i + 2)`, which is a
       raw request, not a resolved division, so at 700 px a 16 px drag on strace's `col:OPERATION`
       changes PROCESS and RESULT and leaves OPERATION -- the column the line touches -- alone. A
       drag that moves a column it does not touch and skips one it does is the defect the module's
       own header calls reading 2, arriving from a bound rather than from a budget.
       The movability clause is satisfied by 130 px as readily as by 358 and every floor still
       holds, so a control that only shortened the travel would have passed most of this file. */
    /* The two `which columns moved` clauses were declared here and no longer move, and the reason
       is the gutter model rather than a weaker control. `want(i + 2) - floor[i + 1]` is a bound
       measured against a RAW request, and under the anchor rule a right-aligned column's floor was
       its bare ink -- so the bound landed inside the next column but one and a drag reached past
       its own pair. Under the gutter rule each column's floor carries its own pad, the bound is
       pulled back inside the pair, and the drag stays local even with the bad far bound. The
       defect the control is about is untouched: the three travel clauses still move, which is
       what names a wall the reader cannot see. Narrowed rather than re-aimed, because a control
       declaring a clause it cannot move is the over-reach this gate refuses.
       Neither view's `which columns moved` clause moves any longer, and the second reason is
       `colBudgetFor`'s width floor: those clauses sweep `WIDTHS`, whose narrowest entry is BELOW
       both views' own floors, and the budget was being resolved there against an unfloored width
       while the frame was floored. The cascade they were reading was partly that disagreement.
       With the floor in place the bad bound no longer reaches past its own pair in either view. */
    moves: [
      ...VIEWS.map((v) => `...and a ${v.id} boundary at its far bound has spent the whole tail`),
      /* And ten more, declared from a run: a bound measured against a RAW request rather than a
         resolved division reaches past its own pair, so a drag moves a column the line does not
         touch and a pair of boundaries at their own bounds can invert. The travel clauses are the
         subject -- a wall a reader cannot see the cause of -- and these are what that wall is made
         of. `strace` keeps its `moves the two columns at the line` clause because its own far bound
         is reached at a width where the tail is already at its floors. */
      ...["syscount", "wchan"].map((id) =>
        `...and a drag on any ${id} boundary moves the two columns at the line`),
      ...["syscount", "wchan", "strace"].flatMap((id) => [
        `...and no pair of ${id} boundaries at their own bounds inverts a division`,
        `...and no reachable ${id} drag leaves a column at or under the clip mark`,
      ]),
      ...["syscount", "wchan"].map((id) =>
        `...and no reachable ${id} drag starves a column when one is dropped`),
    ],
  },
  {
    name: "no-char-epsilon",
    ...await patchedViews([
      "  Math.floor(w / (size * MONO_ADVANCE_PER_PX) + CHAR_EPSILON));",
      "  Math.floor(w / (size * MONO_ADVANCE_PER_PX)));",
    ]),
    why: "the character budget without its round-trip tolerance. `needOf` sizes a column at "
      + "exactly `colInk(max, size)` and `colChars` divides by the same product, which binary "
      + "floating point does not close: `colInk(8, 10)` is 48.239999999999995 and floors to 7. A "
      + "figure column then reports one digit fewer than its own box holds -- strace's `us` 7 of 8 "
      + "at 900 and 1280 px, wchan's `WAITED (ms)` 9 of 10 at 1280 and 1600 -- with no error, no "
      + "clip mark and nothing out of place",
    /* ONE clause now, and the two view clauses it lost are a measurement rather than a shortfall.
       The epsilon is still correct and still load-bearing -- the fixture clause moves -- but no
       REAL table is on its failing side any more. Measured over the gutter model at every integer
       width from 700 to 1700: 2,750 (view, width, column) states still rest at exactly
       `colInk(max, size)`, and in ZERO of them does dropping the epsilon change the count. Under
       the anchor rule a right-aligned column's room WAS `colInk(max, size)` reproduced by a
       different route -- `a(i) - needOf(i)` subtracted the same product the inverse then divided
       by -- which is the pairing binary floating point does not close. A gutter division carries
       half the slack into the pad, so the room arrives by addition instead and the quotient lands
       clear of the boundary.
       So the two clauses are left in the file and taken off this declaration: they assert a real
       invariant and can still fail, they simply are not this needle's subject. The earlier note
       here said syscount was the informative absence; that reading is superseded and all three
       views are now in the same position. */
    moves: [
      "a column sized for N characters reports N",
    ],
  },
  {
    name: "budget-ignores-max",
    mod: await patched(
      CAP_NEEDLE,
      /* A second needle, because the module's own `selfTest` refuses to load in this world -- which
         is the stronger guarantee and is asserted as its own clause. Without it the control
         cannot be imported and scores nothing. */
      THROW_NEEDLE,
    ),
    why: "a cell is clipped to the room alone and never to what its column declares it needs. The "
      + "op budget is `textOpCount(c.max)` a cell, so a row can cost more ops than it was priced "
      + "for, and a batch one op past `DL_MAX_OPS` draws nothing at all (293) -- a blank window "
      + "with no error anywhere",
    /* The refusal clause is deliberately not declared -- the control named it and the run refused,
       which is what established the distinction. That clause patches the real module through
       `loadsWith` rather than reading the control's, so it answers the same in every world by
       construction: it is a clause about the module's self-check, not about this needle.
       Two and not three: the reduced table's clause was declared while a box beside a hole
       inherited the dropped column's room, which a content-sized table does not leave -- the
       columns after a drop close up, so no cell has room to grow into whether or not it is
       capped. */
    moves: [
      "a capped column is never given more than its max",
      "the module's own selfTest is empty",
    ],
  },
  {
    name: "gutter-on-one-side",
    ...await patchedViews([
      "const padsOf = (columns, size) => columns.map(() => colGutter(size) / 2);",
      "const padsOf = (columns, size) => { void size; return columns.map(() => 0); };",
    ]),
    why: "the whole gutter spent on one side of the boundary, which is how the content-sized model "
      + "reads before the pad splits it. The box is `needOf + colGutter`, so a pad of zero puts "
      + "every division exactly on the next column's first glyph and the hairline is drawn through "
      + "it -- the owner's *\"INO and T are together\"*, and the same of `SIZE`/`NAMES`, "
      + "`DEVICE`/`FSTYPE`, `GEN`/`BLOB`, `PID`/`COMMAND`, `SID`/`WCHAN` and `RECORD`/`COMMAND`, "
      + "reproduced by the model that replaced the anchors they were reported against. Measured: "
      + "the clearance either side of a boundary goes from 6.6 px and 6.6 px to 13.3 px and 0",
    /* Two clauses, and every other one in this file holds with the pad at zero -- which is the
       measurement that made the split safe to make. A pad is not a box: the boxes still partition
       the table, no cell overlaps, every budget clears its floor and every drag moves its own pair.
       What moves is where the LINE sits inside a correct box, which is the one reading the owner
       reported and the one thing a box-shaped clause cannot see.
       The half-gutter clause moves with it and was not declared at first. It is the arithmetic the
       gutter clause rests on -- half at each end of the box -- so a world that spends the gutter on
       one side fails both, and declaring only the consequence would have left the premise
       unguarded. */
    moves: [
      "a column's ink begins a half gutter into its own box",
      "a boundary whose columns leave a gutter rests clear of both heads",
    ],
  },
  {
    name: "box-wider-than-its-content",
    ...await patchedViews([
      "  colInk(col.max === undefined ? col.head.length : col.max, size);",
      "  colInk((col.max === undefined ? col.head.length : col.max) + 4, size);",
    ]),
    why: "every box four characters wider than the column it holds, which is the hand-tuned anchors "
      + "in one line: they were set against a narrower table than any that ships, so every box was "
      + "wider than its content and the paper piled up between the clumps. The owner reported it as "
      + "*\"some columns move the cells on the right, where some move the columns on the left\"* -- "
      + "`mounts` drew four columns crammed into its left half, 100 px of paper, `BLOCKSIZE` "
      + "alone, another 100 px, then `BLOCKS` and `FILES` against the right edge. Every box still "
      + "partitions the table and every cell still clears its floor, which is why nothing but the "
      + "prefix-sum clause can see it: a box too wide for its content is a correct box of the wrong "
      + "size",
    /* The prefix-sum clause is the subject and the three `wchan` clauses are the consequence, both
       declared from a run. `wchan` is the one table whose declared content already fills its own
       design width, so four characters a column over-subscribes it: the boundaries come to rest
       against the monotonic floor, where a drag no longer moves its own pair and a column can sit
       at the clip mark. The other three views have the room to absorb it, which is why the set
       names one view and not all four -- an over-subscribed table is a different reading from a
       box of the wrong size, and only the first clause is about the second. */
    moves: [
      "...and the next column's box begins where the one before it ends",
      "...and the syscount table closes up over the column it dropped",
      "...and the wchan table closes up over the column it dropped",
      "...and a drag on any wchan boundary moves the two columns at the line",
      "...and no reachable wchan drag leaves a column at or under the clip mark",
      "...and a surviving wchan column is budgeted as it was before the drop",
    ],
  },
  {
    name: "table-ends-at-its-content",
    ...await patchedViews([
      [
        "  div[n] = right;",
        "  void right;\n  div[n] = n > 0 ? div[n - 1] + needOf(columns[n - 1], size) + gutter : 0;",
      ],
      /* The module refuses this world: its own `selfTest` asserts an uncapped column takes the
         room, and in this world there is no room to take. The needle lifts the refusal so the
         control can be imported at all, and the clause reading `selfTest` says it was real. */
      THROW_NEEDLE,
    ]),
    why: "the table ending where its content ends rather than at the view's own edge, which is the "
      + "design a content-sized layout invites and which costs the reader every rightward drag. "
      + "`div[n]` is the bound a drag runs into: with it at the content's end every boundary's far "
      + "bound is already at its resting position, so the whole table may be squeezed left and "
      + "nothing may be widened. The last column's box reaching the table edge is what buys the "
      + "other direction, and its trailing paper is the price -- a left-justified cell is drawn at "
      + "the box's near edge, so the paper is past the last figure and not between two of them",
    /* Declared from a run, and the set is what makes the design's cost legible. The module refuses
       the world outright, because an uncapped column has no room to take -- `NAMES`, `ON` and
       `OPERATION` are the real columns that shape, and in this world each gets a gutter. The
       partition clause goes with it: `div[n]` is no longer `right`, so the boxes no longer sum to
       the table and the sum IS the reading that says so. The reserve clause moves because
       `colMinWidth` searches through `colFrame` itself, so a table that cannot grow answers a
       different narrowest width.
       The travel clauses do NOT move, and that is the informative half: a boundary still has its
       whole leftward range, so `every boundary it draws can be moved` is satisfied by a table in
       which nothing can be widened. Only a clause that compares a box with the table's own edge can
       see this world, which is why the first three are the gate and the drag clauses are not. */
    moves: [
      "the module's own selfTest is empty",
      "...and an uncapped one takes the whole room",
      "the boxes partition the table, so no width is negative and their sum is the whole",
      "...and one pixel narrower it is not, so the reserve is the table's own",
    ],
  },
  {
    name: "seam-over-the-declared-table",
    ...await patchedViews([
      "    const heads = box.colHeads ? new Set(box.colHeads) : null;",
      "    void box.colHeads;\n    const heads = null;",
    ]),
    why: "a boundary's own division resolved over the view's DECLARED table where the budget "
      + "resolves over the subset it DREW. A content-sized table closes up over a withheld column, "
      + "so the two disagree by that column's whole box: measured on `names`, where `NAMEMAX` is "
      + "withheld on every mount this tree has, the three columns after it are published 176 px "
      + "right of where their cells are drawn -- a hairline over `NAMES`' own text, and 176 px of "
      + "empty paper where `NAMEMAX` is not. `syscount` withholds four columns and `wchan` one, so "
      + "the world is reachable in three of the four views",
    /* ONE clause, over the one view this world is reachable in with a clause to see it. The
       prefix-sum clause is asked of each view's DROPPED table, and `wchan`'s drop is the one that
       takes a column out of the middle -- `syscount` withholds the last four, so its surviving
       boundaries are a prefix the hole is past. `debugfs` withholds `NAMEMAX` from the middle of
       `mounts` and is the view this was measured on, but its tables are not in `DROPPED`: the
       interface addresses them by view id and a drop is what `columnsFor` answers, not a parameter.
       The hairline clause does not move and cannot: `colFrame` takes the frame's own `pos` as the
       box edge, so the two agree wherever the frame put the boundary. That is what makes the
       prefix sum the only reading here that reaches this world. */
    moves: ["...and the wchan table closes up over the column it dropped"],
  },
  {
    name: "inverse-reads-the-box-edge",
    ...await patchedViews([
      "  const i = colFrame(columns, [], right, size, left)\n"
      + "    .findIndex((b) => Math.abs(b.at - xCss) < 0.5);",
      "  const i = colFrame(columns, [], right, size, left)\n"
      + "    .findIndex((b) => Math.abs(b.at - b.pad - xCss) < 0.5);",
    ]),
    why: "the published inverse matching a column's BOX edge instead of the ink's. They are half a "
      + "gutter apart -- 6.6 px at the size every view draws at -- which is over the 0.5 px the "
      + "match allows, so every column answers `null`. A driver reading a drawn table back into "
      + "columns then loses the whole table, which reads as a view that drew nothing rather than "
      + "as a broken lookup",
    /* One clause, and it is the only one: no other reading in this file goes through the inverse,
       which is the whole reason the clause was added -- nothing in the tree calls it either, so
       without a clause this world and the repaired one are the same green. */
    moves: ["the published inverse finds the column a run was drawn at"],
  },
  {
    name: "offset-off-by-one",
    mod: await patched(
      [
        "    const d = off[`col:${columns[i].head}`];",
        "    const d = off[`col:${(columns[i + 1] || columns[i]).head}`];",
      ],
      /* `selfTest` refuses this world -- a drag on `col:D` lands on C's boundary, so its
         `only C and D moved` assertion fires at module load. Lifted for the same reason
         `budget-ignores-max` lifts it: a control that cannot be imported scores nothing. */
      THROW_NEEDLE,
    ),
    why: "a boundary reading the displacement stored for the column one to its right -- the "
      + "off-by-one the module's own header names, arriving as a lookup rather than as a label. "
      + "The owner's case is a reader who widens one column and finds a second widen with it: the "
      + "key is what attaches a drag to a column, and nothing else in this file does. It is the "
      + "shape an INDEX key degrades into the moment `timedOnly` or `dropWhenUniform` takes a "
      + "column out of the table, which is why the keying is asserted at all",
    /* One clause, and that precision is the point: the drag still reaches `col:C` with the right
       displacement, so the clause that only reads C holds in both worlds and would have passed
       over this. What separates them is whether a SECOND boundary moved, which is the reading the
       owner would see. The absolute-position form this replaced could not express it either --
       both boundaries move, so both worlds' `pos` differ from rest and the old equality said
       nothing about which column the offset belonged to. */
    moves: [
      "...and no other boundary is displaced by it",
      /* The squeeze clause drags one boundary and reads the column beside it, so a displacement
         that lands one boundary over leaves that column at its max -- the reading is "nothing was
         squeezed", over a drag that happened. Not predicted, and it is the informative half: it
         says the mis-key is visible in a BUDGET and not only in a position. */
      "a column squeezed below its content reports fewer characters than its max",
      /* `THROW_NEEDLE`'s own consequence, declared for `budget-ignores-max`'s reason: the module
         refuses this world, the needle lifts the refusal to let the control be imported at all,
         and the clause that reads `selfTest` is what says the refusal was real. */
      "the module's own selfTest is empty",
    ],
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
    name: "columns-after-the-frame",
    /* No column edit at all: the defect this control builds is in a view, and `columns.mjs` is
       correct in that world. `patchedViews` is still the mechanism, because the view copy has to
       import something and the real module is what it should import. */
    ...await patchedViews([], {
      syscount: [[
        "  const cols = columnsFor(table, fmt);\n  const frame = seamFrameOf(box, seamOffset, "
        + "cols);",
        "  const frame = seamFrameOf(box, seamOffset, cols);\n  const cols = columnsFor(table, "
        + "fmt);",
      ]],
    }),
    why: "the drawn column set declared below the seam frame that reads it, which is how this "
      + "shipped for one browser run: `render` throws `Cannot access 'cols' before initialization` "
      + "on every call, the window never opens, and the entire node suite stays green because no "
      + "probe here calls `render`",
    moves: ["...and syscount's render reaches its drawing without a ReferenceError"],
  },
  {
    name: "section-floor-only",
    ...await patchedViews(
      ["  MIN_WIDTH_CACHE.set(key, lo);\n  return lo;", "  return 0;"],
    ),
    why: "the table's own minimum width taken away, leaving each section seam guarded only by "
      + "`SEAM_FLOOR` -- which is about the section and says nothing about what is in it. A pane "
      + "divider dragged left then squeezes the table past its own content, and `syscount` drew "
      + "`CALL:0 CALLS:0`: the syscall name and its count gone while every later column kept its "
      + "figure, which is a table with its subject missing and its figures intact",
    /* Six clauses, declared from a run. Two views and not three for the section-seam pair, and the
       absent one is the informative part: `wchan` has no vertical section seam, so its table's
       right edge is the window's and no pane can carry it anywhere.
       The three `strace` clauses are the same missing reserve seen from inside the table rather
       than second findings. `colMinWidth` answering 0 lets the pane be dragged until the table is
       narrower than its own content, and `strace`'s content is the widest here -- 101 characters
       against `wchan`'s 95 and `syscount`'s 73 -- so it is the table the squeeze reaches first.
       Its boundaries then rest on the monotonic floor, where a drag no longer moves its own pair
       and a column can sit at the clip mark.
       The legibility clause is the reserve read directly: `colMinWidth` is what the narrowest
       table is, and with it at 0 the narrowest table is 0 px. */
    moves: [
      ...["syscount", "strace"]
        .map((id) => `...and no drag on a ${id} section seam starves a column`),
      "at the narrowest width the table admits, every column is still legible",
      "...and no strace column is below the floor at rest",
      "...and a drag on any strace boundary moves the two columns at the line",
      "...and no reachable strace drag leaves a column at or under the clip mark",
    ],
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
    /* One clause, and the narrowness is the finding: a silent cut is the same length as a marked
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
