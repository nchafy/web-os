// DOES A RATE COLUMN FIT, AND DOES THE SAMPLING SAY "NOT YET MEASURED" WHEN IT IS NOT?
//
// Two questions, run under plain Node against `src/bin/taskmgr.mjs` ITSELF — not a copy of its
// arithmetic. `bench/m20-verbs/loader.mjs` is the resolve hook that makes `/src/abi.mjs` mean this
// repo's, so the module under measurement is the module that ships:
//
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m26-rates/probe.mjs
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m26-rates/probe.mjs --control
//
// QUESTION 1 — THE GRID. The four figure heads grew by up to two glyphs when they became rates
// (`CALLS` -> `CALLS/s`), and a right-anchored head grows LEFTWARD into the column before it. This
// prices every column's occupied interval from `src/kernel/advance.mjs`'s own measured table — the
// same table `/dev/advance` publishes and the same arithmetic the legend's fit is argued from — and
// reports the tightest gap in the grid. It is what refused a tenth column: a cumulative `KRNLms`
// beside `KRNL%`, which is htop's `TIME+`/`CPU%` pair, does not fit at `TABLE_W` and the figure
// below is the refusal rather than a memory of it.
//
// WHY A SUM IS THE RIGHT BOUND HERE. The renderer kerns, so a sum of advances is a STRICT UPPER
// BOUND on a proportional run's width — which is the only direction a bound is useful in: a run
// PROVEN to fit fits, and one merely not proven to might. Every figure column is `DLT_MONO`, where
// the sum is exact rather than an upper bound.
//
// QUESTION 2 — THE SAMPLING. The rate layer is reached through the program's own exported cell
// formatters and a replica of its differencing contract, driven through the six worlds a pair of
// samples can be in: no predecessor, a measured interval, a slipped interval, a zero interval, a
// counter that went backwards, and a counter that did not move at all. The sixth is the one that
// matters most and is the easiest to get wrong — a process that made no syscalls must read `0` and
// NOT the unknown mark, because they are different claims about the same process.
//
// `--control` SUBSTITUTES THE DIVISOR: every rate is divided by the NOMINAL `REFRESH_MS` instead of
// the measured interval, which is decision 2's defect. It must move the slipped-interval clause and
// NOTHING ELSE — at a nominal-length interval the two divisors agree, so a control that moved more
// than one clause would be measuring something other than the divisor.

import { TASKMGR_METRICS } from "/src/bin/taskmgr.mjs";
import { ADVANCES } from "/src/kernel/advance.mjs";
import {
  advanceWidth, DLT_MONO, DLT_BOLD, DL_MAX_OPS, textOpCount, NAME_MAX,
} from "/src/abi.mjs";

const CONTROL = process.argv.includes("--control");

let ok = 0;
let bad = 0;
const clause = (name, pass, note) => {
  if (pass) ok += 1;
  else bad += 1;
  console.log(`${pass ? "ok  " : "BAD "}${name}${note ? `  ${note}` : ""}`);
};

/* ---- question 1: the grid --------------------------------------------------------------------

   THE SIZE IS 11 AND THE UNIT IS CSS PX, which needs saying because the advance table is indexed in
   SURFACE px (constraint 302). The program draws a cell at `px(TEXT_PX - 1)` — 11 CSS px times the
   ratio — so at dpr 1 the run is 11 surface px and at dpr 2 it is 22. Advances are linear in size,
   so a width measured at 11 and READ AS CSS PX is correct at every ratio: 22 surface px over a
   ratio of 2 is the same 11 CSS px. That is what makes this grid ratio-free, and it is the reason
   M19's table is indexed the way it is. */
const SIZE = 11;
const w = (text, flags) => advanceWidth(ADVANCES, text, { size: SIZE, flags });

const { COLUMNS, colX, TABLE_W, PAD, UNKNOWN_CELL, REFRESH_MS } = TASKMGR_METRICS;

/** The widest cell each column can hold, as DATA. A rate's worst case is `perSec`'s own ceiling —
 *  three significant figures and a unit letter — and `KRNL%` is budgeted at six glyphs rather than
 *  the five `100.0` needs, because the column is deliberately NOT clamped and a fault reads
 *  `123.4`. `PROG` is absent: it is left-anchored and absorbs the slack by design. */
const WORST = {
  PID: "99999",
  STAT: "spawning",
  "CALLS/s": "1023G",
  /* FIVE GLYPHS AND NOT SIX, because `percent` bounds its own output at `>999` — the column is
     deliberately unclamped in VALUE and bounded in GLYPHS, and those are two different things. */
  "KRNL%": "999.9",
  "READ/s": "1023G",
  "WRITE/s": "1023G",
  FD: "999",
  WIN: "99",
};

const right = TABLE_W - PAD;
/** Each column's occupied interval in CSS px, from the WIDER of its head and its worst cell — the
 *  head is bold and the cell is not, and at this size mono-bold and mono advance identically, which
 *  the clause below asserts rather than assumes. */
const spans = COLUMNS.filter((c) => c.head !== "PROG").map((c) => {
  const anchor = colX(c, right);
  const width = Math.max(w(c.head, DLT_MONO | DLT_BOLD), w(WORST[c.head], DLT_MONO));
  return c.right
    ? { head: c.head, lo: anchor - width, hi: anchor, width }
    : { head: c.head, lo: anchor, hi: anchor + width, width };
}).sort((a, b) => a.lo - b.lo);

clause("every head and worst-case cell is priced by the table",
  spans.every((s) => Number.isFinite(s.width) && s.width > 0),
  spans.map((s) => `${s.head}=${s.width.toFixed(1)}`).join(" "));

/* THE UNKNOWN MARK IS *NOT* PRICED, and this asserts the absence rather than leaving it to be
   discovered. `advanceWidth` answers `null` outside printable ASCII, so the mark's fit is argued in
   `src/bin/taskmgr.mjs` and not summed — a clause that quietly summed `null` would report a width
   of 0 for it and call the grid proven. */
clause("the unknown mark is outside the priced range, so its fit is argued and not summed",
  w(UNKNOWN_CELL, DLT_MONO) === null && w("-", DLT_MONO) !== null,
  `advanceWidth(${JSON.stringify(UNKNOWN_CELL)}) = ${w(UNKNOWN_CELL, DLT_MONO)}`);

clause("mono-bold and mono advance identically at this size, so one width serves a head and a cell",
  w("CALLS", DLT_MONO | DLT_BOLD) === w("CALLS", DLT_MONO),
  `${w("CALLS", DLT_MONO | DLT_BOLD)} vs ${w("CALLS", DLT_MONO)}`);

const gaps = spans.slice(1).map((s, i) => ({ after: spans[i].head, before: s.head,
  gap: s.lo - spans[i].hi }));
const tightest = gaps.reduce((a, b) => (b.gap < a.gap ? b : a));

clause("no two columns overlap at the design width",
  gaps.every((g) => g.gap > 0),
  gaps.map((g) => `${g.after}|${g.before}=${g.gap.toFixed(2)}`).join(" "));

/* THE FIGURE THE HEADER CITES. It is reported whether or not it passes, because the number is the
   point: the pre-rates grid had 0.02 CSS px here and `src/bin/taskmgr.mjs` claims 4.66. */
clause("the tightest gap in the grid is at least 2 CSS px",
  tightest.gap >= 2,
  `${tightest.after}|${tightest.before} = ${tightest.gap.toFixed(2)} CSS px`);

clause("every column is inside the table's own paper",
  spans.every((s) => s.lo >= 0 && s.hi <= TABLE_W),
  `[${Math.min(...spans.map((s) => s.lo)).toFixed(1)}, `
  + `${Math.max(...spans.map((s) => s.hi)).toFixed(1)}] of ${TABLE_W}`);

/* PROG'S ROOM IS UNCHANGED, which is the claim that justified moving the four rate anchors rather
   than STAT's. A head that grew would otherwise have been paid for out of the one column a long
   program name needs. */
const progRoom = spans.find((s) => s.head === "STAT").lo - 52;
clause("PROG keeps at least 180 CSS px of room",
  progRoom >= 180, `${progRoom.toFixed(1)} CSS px`);

/* ---- the tenth column, costed and refused ---------------------------------------------------- */

/* WHAT A TENTH COLUMN WOULD COST, PRICED RATHER THAN ASSERTED. A cumulative `KRNLms` beside
   `KRNL%` is htop's `TIME+`/`CPU%` pair and it is the one thing this change drops, so the refusal
   owes a number.

   IT CANNOT COME OUT OF THE RIGHT BLOCK. Every gap there is already between 4.66 and 10.26 CSS px,
   so the column has to be INSERTED, which pushes `STAT` left by its width plus a gap — and `STAT`
   is what bounds `PROG`. The figure below is therefore what the totals would have cost a program
   NAME, which is the trade actually on offer. */
const tenth = Math.max(w("KRNLms", DLT_MONO | DLT_BOLD), w("12345.6", DLT_MONO));
const GAP = tightest.gap;
const progRoomWithTenth = progRoom - (tenth + GAP);
/** A mono glyph at this size, so the loss can be stated in CHARACTERS of program name. */
const glyph = w("M", DLT_MONO);
clause("a tenth column is paid for out of PROG, which is why the totals live in /proc instead",
  progRoomWithTenth < 180,
  `KRNLms needs ${tenth.toFixed(1)} + ${GAP.toFixed(2)} CSS px, leaving PROG `
  + `${progRoomWithTenth.toFixed(1)} of ${progRoom.toFixed(1)} — `
  + `${Math.floor(progRoomWithTenth / glyph)} characters of program name instead of `
  + `${Math.floor(progRoom / glyph)}`);

/* AND WHAT IT WOULD COST THE OP BUDGET, separately — the width is what refuses it, but a reader
   weighing the column needs both prices. `OPS_PER_ROW` is DERIVED from `COLUMNS.length`, so this
   recomputes the derivation rather than restating either number. */
const opsFor = (n) => (n - 1) * textOpCount(16) + textOpCount(NAME_MAX) + 2;
const capFor = (n) => Math.floor((DL_MAX_OPS - 50) / opsFor(n)) - 1;
clause("the column count is unchanged, so the row cap is unchanged",
  COLUMNS.length === 9 && capFor(9) === 65,
  `${COLUMNS.length} columns, cap ${capFor(COLUMNS.length)} rows `
  + `(a tenth would be ${capFor(10)})`);

/* ---- question 2: the sampling ----------------------------------------------------------------

   THE DIFFERENCING CONTRACT, driven directly. `makeRates` is not exported — it is a closure inside
   `run` for the reason its own header gives — so this replicates the four lines of arithmetic and
   scores the PROGRAM'S OWN formatters against the result. That split is deliberate and it is where
   the honesty of this half sits: the thing a reader sees is the CELL, and the cell is
   `src/bin/taskmgr.mjs`' `perSec`/`percent` reached through `COLUMNS[i].of`, so a formatter that
   collapsed `0` onto the unknown mark fails here even though the arithmetic above it is this
   file's. What is replicated is the subtraction; what is asserted is the program's. */
const cellOf = (head, row) => COLUMNS.find((c) => c.head === head).of(row);

/** The program's rule, as this file's copy of it, so the formatters can be driven through worlds a
 *  live kernel will not produce on demand. `dtMs <= 0` and a fallen counter are one answer. */
function ratesOf(was, now, dtMs) {
  const dt = (CONTROL ? REFRESH_MS : dtMs) / 1000;
  if (!was || dtMs <= 0) return null;
  for (const k of ["calls", "kernelMs", "readBytes", "writeBytes"]) {
    if (now[k] < was[k]) return null;
  }
  return {
    calls: (now.calls - was.calls) / dt,
    kernelPct: (now.kernelMs - was.kernelMs) / dt / 10,
    read: (now.readBytes - was.readBytes) / dt,
    write: (now.writeBytes - was.writeBytes) / dt,
  };
}

const at = (calls, kernelMs, readBytes, writeBytes) =>
  ({ calls, kernelMs, readBytes, writeBytes });
const rowWith = (was, now, dtMs) => ({ pid: 7, prog: "p", state: "running", fds: 1, wins: 1,
  ...now, rates: ratesOf(was, now, dtMs) });

const RATE_HEADS = ["CALLS/s", "KRNL%", "READ/s", "WRITE/s"];
const cellsOf = (row) => RATE_HEADS.map((h) => cellOf(h, row));

/* 1. NO PREDECESSOR. Every figure is the unknown mark, and this is the first paint of every run. */
const first = rowWith(null, at(120, 40, 4096, 0), 0);
clause("the first sample shows the unknown mark in every rate cell, and never a zero",
  cellsOf(first).every((c) => c === UNKNOWN_CELL),
  cellsOf(first).join(" "));

/* 2. A MEASURED INTERVAL. 1,000 ms, 500 calls, 50 ms of kernel service, 1 MiB read. */
const plain = rowWith(at(120, 40, 0, 0), at(620, 90, 1024 * 1024, 2048), 1000);
clause("a measured interval gives calls, a percentage and two byte rates",
  cellsOf(plain).join(" ") === "500 5.0 1.0M 2.0K",
  cellsOf(plain).join(" "));

/* AND THE PERCENTAGE IS THE ms/sec FIGURE OVER TEN, asserted as an identity rather than as a
   remembered constant: 50 ms of service in 1,000 ms of wall clock is 5%. */
clause("KRNL% is krnlms/sec over ten",
  Math.abs(plain.rates.kernelPct - (90 - 40) / (1000 / 1000) / 10) < 1e-9,
  `${plain.rates.kernelPct}%`);

/* 3. A SLIPPED INTERVAL — decision 2, and the clause `--control` must move. The SAME counter deltas
   over 4,000 ms are a quarter of the rate; dividing by the nominal 1,000 reports four times the
   truth, and reports it as a figure with no mark on it anywhere. */
const slipped = rowWith(at(120, 40, 0, 0), at(620, 90, 0, 0), 4000);
clause("a slipped refresh is divided by the interval that elapsed, not by REFRESH_MS",
  cellOf("CALLS/s", slipped) === "125" && cellOf("KRNL%", slipped) === "1.3",
  `${cellOf("CALLS/s", slipped)} calls/s at ${cellOf("KRNL%", slipped)}% over 4.0s`);

/* 4. A ZERO INTERVAL. Two reads inside one clock tick: `Infinity` is the defect — a figure that
   reads like a measurement — and the mark is the answer. */
const instant = rowWith(at(120, 40, 0, 0), at(620, 90, 0, 0), 0);
clause("a zero interval is unknown and never Infinity",
  cellsOf(instant).every((c) => c === UNKNOWN_CELL),
  cellsOf(instant).join(" "));

/* 5. A COUNTER THAT WENT BACKWARDS — decision 4. Unknown for this interval, and no cell carries a
   minus sign, which is the whole of what the guard buys. */
const fell = rowWith(at(5000, 40, 0, 0), at(620, 90, 0, 0), 1000);
clause("a counter that went backwards is unknown, and no cell is negative",
  cellsOf(fell).every((c) => c === UNKNOWN_CELL && !c.includes("-")),
  cellsOf(fell).join(" "));

/* AND ONE FALLEN COUNTER TAKES THE WHOLE ROW, not three good cells and one bad one. A row half of
   whose figures are from a comparable pair and half from an incomparable one is a row a reader
   cannot read at all. */
const oneFell = rowWith(at(120, 40, 9999, 0), at(620, 90, 0, 0), 1000);
clause("one fallen counter marks the whole row unknown",
  cellsOf(oneFell).every((c) => c === UNKNOWN_CELL),
  cellsOf(oneFell).join(" "));

/* 6. A PROCESS THAT DID NOTHING. `0` and NOT the unknown mark: the pair IS comparable and the
   answer IS zero, and collapsing the two is decision 3's defect arriving from the other side. A
   table that marked an idle process unknown would have no way left to say "idle". */
const idle = rowWith(at(120, 40, 0, 0), at(120, 40, 0, 0), 1000);
clause("a measured zero prints 0 and is not the unknown mark",
  cellsOf(idle).join(" ") === "0 0.0 0 0",
  cellsOf(idle).join(" "));

/* AND THE TWO ARE DISTINGUISHABLE BY A READER, which is the clause that says the mark was worth
   having at all. */
clause("an idle row and an unmeasured row draw differently",
  cellOf("CALLS/s", idle) !== cellOf("CALLS/s", first),
  `idle ${cellOf("CALLS/s", idle)} vs unmeasured ${cellOf("CALLS/s", first)}`);

/* THE GLYPH BOUND ON `KRNL%`, AND THAT IT IS NOT A CLAMP. A clamp would answer `100.0` and assert
   saturation; this answers `>999` and asserts the figure left the scale. Both halves are asserted,
   because the clause is about telling them apart: a figure inside the scale must still be exact. */
const wild = rowWith(at(0, 0, 0, 0), at(0, 1e7, 0, 0), 1000);
const high = rowWith(at(0, 0, 0, 0), at(0, 900, 0, 0), 1000);
clause("an off-scale KRNL% says so and is not silently clamped to 100",
  cellOf("KRNL%", wild) === ">999" && cellOf("KRNL%", high) === "90.0",
  `${cellOf("KRNL%", wild)} off scale, ${cellOf("KRNL%", high)} inside it`);

/* THE CELL WIDTH CEILING, asserted against the figures question 1 priced. A formatter that grew a
   glyph would move every anchor to its right, so this is the coupling between the two halves. */
const widest = [
  rowWith(at(0, 0, 0, 0), at(1e9, 1e7, 2 ** 40, 2 ** 40), 1000),
  plain, idle, slipped,
].flatMap(cellsOf);
clause("no rate cell exceeds the six glyphs the grid was priced for",
  widest.every((c) => c.length <= 6),
  `widest = ${JSON.stringify(widest.reduce((a, b) => (b.length > a.length ? b : a)))}`);

console.log(`\n${ok} of ${ok + bad} ok${CONTROL ? "   (--control: nominal divisor)" : ""}`);
if (CONTROL) {
  /* THE CONTROL MUST MOVE EXACTLY ONE CLAUSE. Declared here and scored by the run, which is P3:
     when the run disagrees with the declaration, the declaration changes and the reason is recorded
     beside it — it is never widened to "whatever failed". */
  const want = 1;
  console.log(bad === want
    ? `ok  the control moved exactly ${want} clause, as declared`
    : `BAD the control moved ${bad} clauses and ${want} was declared`);
  process.exit(bad === want ? 0 : 4);
}
process.exit(bad ? 1 : 0);
