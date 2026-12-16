/**
 * The two answers to item 3, as arithmetic. `bench/columns/options.html` draws what this computes,
 * and under node this file prints the same comparison as text.
 *
 * Two readers and one definition, which is why the geometry is not inline in the page: a browser is
 * the only place the strips can be dragged, and it is the one place these numbers cannot be
 * exercised without driving it. Run it here first.
 *
 *     node --experimental-loader ./bench/m20-verbs/loader.mjs bench/columns/options.mjs
 *
 * What is the module's and what is this file's, because the two are not the same evidence:
 *
 * - `today` and `a` are BOTH resolved by the shipped `src/views/columns.mjs`. A drag is a
 *   per-division displacement -- `colLayout`'s `want(i)` is `div[i]` plus that division's own
 *   offset -- so composing one displacement onto every division from the dragged one rightward IS
 *   Option A's geometry, computed by the module. Nothing here re-implements it. What is NOT shown
 *   is the gesture wiring: in the real change one drag would compose that internally.
 * - `optionB` is this file's own, and is labelled a preview wherever it is drawn. It cannot be
 *   composed
 *   from offsets: a right-flush column's ink is anchored at `right - col.fromRight`, the
 *   table's own
 *   edge, and no displacement moves that. Making it move is a change to `anchorOf` and to the
 *   resting divisions, which is most of implementing the option.
 *
 * This is a decision aid and NOT a check. It asserts nothing and has no negative control. The
 * checks for this code are `bench/columns/probe.mjs` and `bench/seams/probe.mjs`.
 */
import { colInk } from "/src/views/columns.mjs";
import { DEBUGFS_METRICS } from "/src/views/debugfs.mjs";
import { WCHAN_METRICS } from "/src/views/wchan.mjs";

/** The size the views draw a cell at -- `TEXT_PX - 1` in each -- which every ink figure here is
 *  priced in. Spelled once because nothing in this file draws a cell of its own. */
export const SIZE = 11;
/** A height, only because the metrics take a box. No figure below depends on it: the column
 *  geometry is a function of the width and the offsets. */
export const H = 560;

/* The two tables the report names, adapted to one shape so a strip is computed once. `debugfs`
   addresses its five tables by view id where the other three views publish one each, which is the
   same split `bench/columns/probe.mjs` adapts at its own boundary. */
/* The two tables the report names. `left`/`right` are the TABLE's own edges and not the window's,
   read off each view rather than assumed: both floor the width at their own `TABLE_W` and inset by
   `PAD`, so on a window narrower than the floor the table is WIDER than the window and overflows it
   by design. Assuming the window's edges here drew four boxes with ink past the table's right edge
   at 700 and 760 px, one of them of negative width -- this rig's defect and not the views'.
   There is no `left`, and that is the second half of the same lesson: the table's LEFT edge is not
   the pad either. `restDivisions` sets `div[0]` to the first column's own ink edge, which in the
   mount table is 3.5 against a pad of 8, so a strip drawn from `PAD` reported `DEV`'s ink as
   starting outside its own box at every width. `edgesOf` derives it instead. */
export const TABLES = Object.freeze([
  Object.freeze({
    id: "debugfs:mounts",
    label: "debugfs — mount table",
    note: "the owner's own example: TARGET is left-flush, BLOCKS right-flush",
    bud: (w, off) => DEBUGFS_METRICS.colBudgetFor("mounts", w, H, off),
    frame: (w, off) => DEBUGFS_METRICS.colSeamFrameFor("mounts", w, H, off),
    right: (w) => Math.max(DEBUGFS_METRICS.TABLE_W, w) - DEBUGFS_METRICS.PAD,
    floor: () => DEBUGFS_METRICS.TABLE_W,
  }),
  Object.freeze({
    id: "wchan",
    label: "wchan — wait channels",
    note: "the same shape one view over: ON is left-flush, WAITED/ms right-flush",
    bud: (w, off) => WCHAN_METRICS.colBudgetFor(w, H, off),
    frame: (w, off) => WCHAN_METRICS.seamFrameFor(w, H, off, 10),
    right: (w) => Math.max(WCHAN_METRICS.TABLE_W, w) - WCHAN_METRICS.PAD,
    floor: () => WCHAN_METRICS.TABLE_W,
  }),
]);

/**
 * One plausible cell per column, so a strip reads as a table rather than as a bar chart.
 *
 * This file's own fixture and not the program's, which is why it is here and labelled: the real
 * cells
 * come from `/proc/mounts` and the live process table, and neither is reachable from a page. What
 * matters for the decision is the WIDTH a cell takes, so each of these is written at or near its
 * column's declared `max` -- a short sample would make every box look roomy and would be arguing
 * for the layout by understating the content.
 *
 * A column with no sample draws the clip mark run instead, so a missing row is visible as a missing
 * row rather than as an empty column.
 */
export const SAMPLES = Object.freeze({
  "debugfs:mounts": Object.freeze({
    DEV: "3",
    TYPE: "ext2",
    TARGET: "/usr/share/doom/doom1.wad",
    MODE: "rw",
    JOURNAL: "clean",
    BSIZE: "4096",
    NAMEMAX: "255",
    BLOCKS: "131072",
    FILES: "4096",
  }),
  wchan: Object.freeze({
    PID: "7",
    PROCESS: "sh",
    PGID: "7",
    SID: "7",
    WCHAN: "read",
    ON: "pipe:4 write end, pid 9",
    "WAITED/ms": "12.4",
  }),
});

/** The sample cell a column draws in a strip, cut to the characters its box affords -- which is the
 *  module's own `chars`, so the cut a reader sees is the cut the view would make. */
export const cellFor = (tableId, b) => {
  const row = SAMPLES[tableId] || {};
  const text = row[b.head] === undefined ? "·".repeat(b.head.length) : row[b.head];
  return text.length > b.chars ? `${text.slice(0, Math.max(0, b.chars - 1))}…` : text;
};

/** What a column declares it needs as ink. This is `columns.mjs`' own `needOf` asked of the budget
 *  row rather than of the column: the row publishes `max`, and a column without one is priced at
 *  its head exactly as that module prices it. */
export const needOf = (b) => colInk(b.max === undefined ? b.head.length : b.max, SIZE);

/** A column's ink span. `at` is the anchor the module published, so the only thing added here is
 *  which way the characters run from it. */
export const inkOf = (b) => (b.right
  ? [b.at - needOf(b), b.at] : [b.at, b.at + needOf(b)]);

/**
 * The table's own edges with every boundary between them, which is what a box is measured against.
 *
 * The left edge is the FIRST column's ink edge and not a pad: `restDivisions` sets `div[0]` to
 * exactly that, so any other value disagrees with the module about where the table starts. The
 * right edge is the view's, floored at its own `TABLE_W` -- see `TABLES`.
 */
export const edgesOf = (table, w, bud, divs) =>
  [inkOf(bud[0])[0], ...divs.map((d) => d.pos), table.right(w)];

/** Every column boundary in the frame, in resolution order. The section seams the three views also
 *  publish are not column boundaries and are not this page's subject. */
export const divsOf = (table, w, off) =>
  table.frame(w, off).filter((r) => r.id.startsWith("col:"));

/**
 * The offsets a drag means under each model.
 *
 * `today` carries the displacement on the dragged division alone, which is what ships. `a` carries
 * it on that division and every one to its right; the table's right edge is not a seam, so it stays
 * pinned and the slack lands in the last column.
 */
export function offsetsFor(model, ids, held) {
  if (!held || !held.id || !held.d) return {};
  if (model === "today") return { [held.id]: held.d };
  const k = ids.indexOf(held.id);
  if (k < 0) return {};
  const out = Object.create(null);
  for (let i = k; i < ids.length; i += 1) out[ids[i]] = held.d;
  return out;
}

/**
 * Option B's resting layout, computed HERE.
 *
 * The pack is at the WIDEST gutter and not at the first change of justification, which was the
 * first attempt and was wrong about half the subject. A table may change justification more than
 * once -- `wchan` goes PID right, PROCESS left, PGID right, and only its LAST change carries the
 * slack -- so keying on the first one packed `wchan` by 2 px and left the 359 px gutter the report
 * is about exactly where it was. The widest gutter is where a window's spare width actually lands,
 * measured rather than predicted from the alignment pattern.
 *
 * The shift is that gutter less a normal one, and "normal" is the MEDIAN of the table's other
 * gutters rather than a constant: the tables do not agree on their pad, and a figure chosen here
 * would be this file's opinion about their spacing.
 *
 * A table with one column has no gutter, and then there is nothing to pack. Returned as a zero
 * shift rather than as a special case, so a caller draws the resting layout without a branch.
 *
 * The EDGES are returned beside the anchors, and they are recomputed rather than shifted. Shifting
 * the divisions from `t` onward was the first attempt and it drew a broken picture: the division at
 * the transition is the right edge of the column BEFORE it, so moving that division left while its
 * own left edge stayed collapsed that column to a negative width -- `JOURNAL` came out as
 * `[355, 280]` with its ink outside it, and `ON` as `[431, 460]` holding ink to 608. The dead
 * gutter
 * is SPLIT between the two boxes by the resting midpoint rule, so packing has to take width out of
 * both: the transition division becomes the new midpoint just past the left column's ink, and only
 * the divisions after it travel by `shift`.
 *
 * `tableRight` is where the table now ENDS, which under this option is no longer the window's edge.
 * That is the option's whole cost and the caller draws the remainder as margin rather than as the
 * last column's box -- a box holding the leftover looks exactly like the dead gutter this option
 * exists to remove.
 */
export function optionB(bud, divs, left, right) {
  const ink = bud.map(inkOf);
  const rest = divs.map((d) => d.pos);
  if (bud.length < 2) {
    return {
      shift: 0, t: -1, gap: 0, normal: 0,
      at: bud.map((b) => b.at), edges: [left, ...rest, right], tableRight: right,
    };
  }
  const gaps = [];
  for (let i = 1; i < bud.length; i += 1) gaps.push(ink[i][0] - ink[i - 1][1]);
  let t = 1;
  for (let i = 1; i < gaps.length; i += 1) if (gaps[i] > gaps[t - 1]) t = i + 1;
  const others = gaps.filter((_, i) => i !== t - 1).sort((p, q) => p - q);
  const normal = others.length ? others[Math.floor(others.length / 2)] : 0;
  const shift = Math.max(0, gaps[t - 1] - normal);
  const at = bud.map((b, i) => (i >= t ? b.at - shift : b.at));
  const packed = at.map((v, i) => (bud[i].right
    ? [v - needOf(bud[i]), v] : [v, v + needOf(bud[i])]));
  /* `edges[i]` is column `i`'s left edge, so `edges[t]` is the transition division. Everything
     before it rests where it did, it becomes the midpoint of the gutter it now has, everything
     after it travels, and the last edge is the end of the content. */
  const edges = [left, ...rest, right];
  edges[t] = packed[t - 1][1] + normal / 2;
  for (let i = t + 1; i < bud.length; i += 1) edges[i] = rest[i - 1] - shift;
  edges[bud.length] = packed[bud.length - 1][1] + normal / 2;
  return { shift, t, gap: gaps[t - 1], normal, at, edges, tableRight: edges[bud.length] };
}

/** The widest part of any box no character can reach, which is the dead gutter the report is
 *  about. Read off the module's own `room` and the column's own declaration. */
export function deadestOf(bud) {
  let worst = { head: "—", dead: 0 };
  for (const b of bud) {
    const dead = b.room - needOf(b);
    if (dead > worst.dead) worst = { head: b.head, dead };
  }
  return worst;
}

/** What a drag moved, as the reader would see it: the ink that is somewhere else, and the budget
 *  that cut a different number of characters. Both read off the module. */
export function movedBy(table, w, model, ids, held) {
  const base = table.bud(w, {});
  const now = table.bud(w, offsetsFor(model, ids, held));
  const ink = [];
  const chars = [];
  for (let i = 0; i < base.length; i += 1) {
    if (Math.abs(base[i].at - now[i].at) > 0.01) ink.push(base[i].head);
    if (base[i].chars !== now[i].chars) chars.push(base[i].head);
  }
  return { ink, chars, moved: ink.length + chars.length > 0 };
}

/**
 * Every box this rig would draw, against the ink that would be drawn in it.
 *
 * It exists because the rig drew a broken picture three separate ways and the owner saw it before
 * any of this did: Option B shifted the transition division without shrinking the box to its left,
 * so `JOURNAL` came out `[355, 280]` -- negative -- with its ink outside it; the strips were drawn
 * in the WINDOW's coordinate space when both views floor the table at their own `TABLE_W` and inset
 * it, so four boxes ran past the table's right edge at 700 and 760 px; and the left edge was taken
 * for the pad when `restDivisions` sets `div[0]` to the first column's own ink edge, which put
 * `DEV`'s ink outside its box at every width.
 *
 * It measures what is DRAWN -- `chars` characters -- and not what the column declared it wanted.
 * Measuring against `max` was the first criterion and it reported every legitimate clip as an
 * overflow: a squeezed column cuts its cell, which is the whole of what a drag does here.
 *
 * Asked at rest AND under a drag of every boundary both ways, because the resting layout is not the
 * state a reader is looking at while they decide.
 */
export function audit(widths = [700, 760, 900, 1000, 1200, 1400], d = 60) {
  const bad = [];
  let checked = 0;
  const check = (tag, bud, edges, at, right) => {
    for (let i = 0; i < bud.length; i += 1) {
      const c = bud[i];
      const x0 = edges[i];
      const x1 = edges[i + 1];
      const drawn = colInk(c.chars, SIZE);
      const lo = c.right ? at[i] - drawn : at[i];
      const hi = c.right ? at[i] : at[i] + drawn;
      checked += 1;
      const why = [];
      if (x1 < x0) why.push("negative box");
      if (lo < x0 - 0.5) why.push("ink left of box");
      if (hi > x1 + 0.5) why.push("ink right of box");
      if (hi > right + 0.5) why.push("ink past the table edge");
      if (i && x0 < edges[i - 1] - 0.5) why.push("edges out of order");
      if (why.length) {
        bad.push(`${tag} ${c.head}: box [${x0.toFixed(0)},${x1.toFixed(0)}] `
          + `ink [${lo.toFixed(0)},${hi.toFixed(0)}] -- ${why.join(", ")}`);
      }
    }
  };
  for (const w of widths) {
    for (const table of TABLES) {
      const restBud = table.bud(w, {});
      const restDivs = divsOf(table, w, {});
      const right = table.right(w);
      const b = optionB(restBud, restDivs, edgesOf(table, w, restBud, restDivs)[0], right);
      check(`${table.id}@${w} optionB`, restBud, b.edges, b.at, b.tableRight);
      const ids = restDivs.map((r) => r.id);
      const drags = [null, ...ids.flatMap((id) => [{ id, d }, { id, d: -d }])];
      for (const model of ["today", "a"]) {
        for (const held of drags) {
          const off = offsetsFor(model, ids, held);
          const bud = table.bud(w, off);
          const divs = divsOf(table, w, off);
          const what = held ? ` ${held.id}${held.d > 0 ? "+" : ""}${held.d}` : "";
          check(`${table.id}@${w} ${model}${what}`,
            bud, edgesOf(table, w, bud, divs), bud.map((x) => x.at), right);
        }
      }
    }
  }
  return { checked, bad };
}

/**
 * The comparison as text, for a reader who has not got a browser open.
 *
 * It drags EVERY boundary of every table by one distance under both live models and reports which
 * ones answer, because that is the reading the decision turns on: today, one boundary per table
 * answers nothing at a distance a hand would call a drag.
 */
export function report(widths = [700, 900, 1000, 1200, 1400], d = 24) {
  const lines = [];
  for (const table of TABLES) {
    lines.push(`== ${table.label}`);
    lines.push(`   ${table.note}`);
    for (const w of widths) {
      const bud = table.bud(w, {});
      const divs = divsOf(table, w, {});
      const ids = divs.map((r) => r.id);
      const worst = deadestOf(bud);
      const b = optionB(bud, divs, inkOf(bud[0])[0], table.right(w));
      const silent = { today: [], a: [] };
      for (const id of ids) {
        for (const model of ["today", "a"]) {
          for (const sign of [1, -1]) {
            if (!movedBy(table, w, model, ids, { id, d: d * sign }).moved) {
              silent[model].push(`${id}${sign > 0 ? "+" : "-"}`);
            }
          }
        }
      }
      lines.push(`   @${w}: dead gutter ${worst.dead.toFixed(0)} px in ${worst.head}`
        + `; option B packs the right group ${b.shift.toFixed(0)} px left`
        + ` (gutter ${b.gap.toFixed(0)} -> normal ${b.normal.toFixed(0)})`);
      lines.push(`        a ${d} px drag answers nothing at:`
        + ` today [${silent.today.join(" ") || "—"}]`
        + ` optionA [${silent.a.join(" ") || "—"}]`);
    }
  }
  return lines.join("\n");
}

/* Printed only when this file is the program, so the page may import it without producing output.
   `process` is undefined in a browser, which is the test. */
if (typeof process !== "undefined" && process.argv
  && process.argv[1] && process.argv[1].endsWith("options.mjs")) {
  const a = audit();
  console.log(report());
  console.log(`\n${a.checked} column boxes checked at rest and under every drag, `
    + `${a.bad.length} broken`);
  for (const row of a.bad.slice(0, 12)) console.log(`  ${row}`);
  /* A rig that draws a picture nobody can read is worse than no rig, so this exits non-zero rather
     than printing a complaint under a drawing the reader is being asked to judge. */
  if (a.bad.length) process.exitCode = 4;
}
