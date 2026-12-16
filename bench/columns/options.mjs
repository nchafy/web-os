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
export const TABLES = Object.freeze([
  Object.freeze({
    id: "debugfs:mounts",
    label: "debugfs — mount table",
    note: "the owner's own example: TARGET is left-flush, BLOCKS right-flush",
    bud: (w, off) => DEBUGFS_METRICS.colBudgetFor("mounts", w, H, off),
    frame: (w, off) => DEBUGFS_METRICS.colSeamFrameFor("mounts", w, H, off),
  }),
  Object.freeze({
    id: "wchan",
    label: "wchan — wait channels",
    note: "the same shape one view over: ON is left-flush, WAITED/ms right-flush",
    bud: (w, off) => WCHAN_METRICS.colBudgetFor(w, H, off),
    frame: (w, off) => WCHAN_METRICS.seamFrameFor(w, H, off, 10),
  }),
]);

/** What a column declares it needs as ink. This is `columns.mjs`' own `needOf` asked of the budget
 *  row rather than of the column: the row publishes `max`, and a column without one is priced at
 *  its head exactly as that module prices it. */
export const needOf = (b) => colInk(b.max === undefined ? b.head.length : b.max, SIZE);

/** A column's ink span. `at` is the anchor the module published, so the only thing added here is
 *  which way the characters run from it. */
export const inkOf = (b) => (b.right
  ? [b.at - needOf(b), b.at] : [b.at, b.at + needOf(b)]);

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
 */
export function optionB(bud) {
  const ink = bud.map(inkOf);
  if (bud.length < 2) return { shift: 0, t: -1, at: bud.map((b) => b.at), gap: 0, normal: 0 };
  const gaps = [];
  for (let i = 1; i < bud.length; i += 1) gaps.push(ink[i][0] - ink[i - 1][1]);
  let t = 1;
  for (let i = 1; i < gaps.length; i += 1) if (gaps[i] > gaps[t - 1]) t = i + 1;
  const others = gaps.filter((_, i) => i !== t - 1).sort((p, q) => p - q);
  const normal = others.length ? others[Math.floor(others.length / 2)] : 0;
  const shift = Math.max(0, gaps[t - 1] - normal);
  return {
    shift, t, gap: gaps[t - 1], normal,
    at: bud.map((b, i) => (i >= t ? b.at - shift : b.at)),
  };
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
      const ids = divsOf(table, w, {}).map((r) => r.id);
      const worst = deadestOf(bud);
      const b = optionB(bud);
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
  console.log(report());
}
