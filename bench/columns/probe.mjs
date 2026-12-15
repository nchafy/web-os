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

const { CLIP_MARK } = await import("/src/abi.mjs");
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

/** Every clause, over whichever `columns.mjs` is in play. */
async function clauses(C) {
  out = [];
  const { colChars, colInk, colCell, colFrame, colSeams, COL_MIN_CHARS, COL_MIN_GAP } = C;

  /* ── The module against itself ─────────────────────────────────────────────────────────── */
  clause("the module's own selfTest is empty", C.selfTest(), []);
  /* ...and the self-check is a THROW and not a returned complaint. A module that collected its
     failures and loaded anyway would publish a table it had itself refused. */
  const refusal = await loadsWith([
    ["      chars: c.max === undefined ? fit : Math.min(fit, c.max),", "      chars: fit,"],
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
  const tight = colFrame(
    [{ head: "NAME", x: 0, right: false, max: 20 }, { head: "N", x: 40, right: true, max: 6 }],
    [{ id: "col:N", pos: 40 }], 600, 11,
  );
  clauseThat("a column squeezed below its content reports fewer characters than its max",
    tight[0].chars < 20 && tight[0].chars === colChars(40, 11),
    `${tight[0].chars} characters of a 40 px room, max 20`);
  clause("...and the cell is cut to exactly that",
    colCell("abcdefghijklmnopqrst", tight[0]).length, tight[0].chars);
  clause("...while a cell that fits is returned whole", colCell("ab", tight[0]), "ab");
  clause("an empty budget draws NOTHING rather than one glyph of a figure",
    colCell("12345", { chars: 0 }), "");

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
    const mod = await import(`/src/views/${v.id}.mjs`);
    const M = mod[v.mk];
    if (typeof M.colBudgetFor !== "function") {
      clauseThat(`${v.id} publishes a column budget`, false, "no colBudgetFor on its metrics");
      continue;
    }
    const W = 900;
    const H = 560;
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
    /* ...and every boundary is still reachable: a zone squeezed to nothing is a divider drawn where
       a reader can see it and grabbable nowhere, which is the failure the narrowing could cause. */
    clauseThat(`...and every ${v.id} boundary keeps a zone a finger or pointer can hit`,
      fr.every((r) => r.grab >= C.COL_GRAB_MIN),
      fr.map((r) => `${r.id}:${r.grab}`).join(" "));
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
      const id = fr[0].id;
      const head = id.slice(4);
      const restChars = bud.map((c) => c.chars).join(",");
      const tries = [-200, 200].map((d) => ({
        d, chars: M.colBudgetFor(W, H, { [id]: d }).map((c) => c.chars).join(","),
      }));
      const which = tries.find((t) => t.chars !== restChars);
      clauseThat(`${v.id}: dragging ${head} far enough re-cuts some cell`,
        Boolean(which),
        which ? `by ${which.d}: ${restChars} -> ${which.chars}`
          : `neither direction moved it: ${restChars}`);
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
      ["      chars: c.max === undefined ? fit : Math.min(fit, c.max),", "      chars: fit,"],
      /* A SECOND needle, because the module's own `selfTest` refuses to load in this world -- which
         is the stronger guarantee and is asserted as its own clause below. Without it the control
         cannot be imported and scores nothing. */
      THROW_NEEDLE,
    ),
    why: "a cell is clipped to the ROOM alone and never to what its column declares it needs. The "
      + "op budget is `textOpCount(c.max)` a cell, so a row can cost more ops than it was priced "
      + "for, and a batch one op past `DL_MAX_OPS` draws nothing at all (293) -- a blank window "
      + "with no error anywhere",
    /* TWO clauses, and the third is deliberately NOT declared -- the control named it and the run
       refused, which is what established the distinction. The refusal clause patches the REAL
       module through `loadsWith` rather than reading the control's, so it answers the same in every
       world by construction: it is a clause about the module's self-check, not about this needle.
       Declaring it scored a world it cannot see. */
    moves: [
      "a capped column is never given more than its max",
      "the module's own selfTest is empty",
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
    const got = await clauses(c.mod);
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
