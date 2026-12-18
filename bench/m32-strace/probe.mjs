// M32's measurement, TAKEN BEFORE `src/bin/strace.mjs` WAS WRITTEN.
//
// FIVE QUESTIONS A SYSCALL TRACE VIEWER CAN GET SILENTLY WRONG, and every one of them produces a
// clean picture of a broken reading rather than an error:
//
//   1. HOW MUCH OF THE RUN DOES ONE READ SHOW?  `/dev/trace` renders the newest
//      `TRACE_RENDER_LIMIT` records and the ring holds 524,288, so the view is a WINDOW and the
//      number that bounds it is a render constant rather than the ring's size. Two records per
//      syscall, so the window in CALLS is half the limit.
//   2. IS 256 THE LARGEST WINDOW THAT FITS ONE READ?  The limit's own comment derives it from
//      `MAX_INLINE`: a reply cannot carry more. That is an upper bound on BYTES and the limit is in
//      RECORDS, so the two are related by the worst-case rendered width of one row — which nothing
//      has measured. A limit set four times below what fits is four times less trace for free.
//   3. DOES ENTER/EXIT PAIRING SURVIVE THE WRAP?  A window's oldest rows can be EXITS whose ENTERS
//      were overwritten. Paired naively those are calls with no entry argument and, worse, a
//      duration computed against whatever enter shares their `callid` after it wraps at 2^32.
//   4. CAN A GAP BETWEEN TWO READS BE SEEN?  The ring's `dropped` counts records the RING lost. A
//      reader that sampled slower than the window is wide loses records the ring never dropped, and
//      `dropped` stays 0 while the reader's own picture has a hole in it.
//   5. IS A CALL IN FLIGHT DISTINGUISHABLE FROM ONE WHOSE EXIT WAS LOST?  Both are an ENTER with no
//      EXIT. Reported as the same thing, a parked `read` and a lapped record look identical.
//
// It reads the REAL `src/kernel/trace.mjs` and the REAL `renderTrace` out of
// `src/kernel/devfs.mjs`, because the subject is the renderer's own output format: a probe with its
// own copy of the row layout would measure a format nothing serves (`docs/PRACTICES.md` P9).
//
// Run: node bench/m32-strace/probe.mjs node bench/m32-strace/probe.mjs --control   (the worlds each
// clause is about; must move its own)

import { TraceRing, TRACE_RECORD_BYTES, TR_ENTER, TR_EXIT } from "../../src/kernel/trace.mjs";
import { renderTrace, TRACE_RENDER_LIMIT, TRACE_ROW_MAX } from "../../src/kernel/devfs.mjs";
import { MAX_INLINE, SYS_NAME, DL_MAX_OPS } from "../../src/abi.mjs";

const CONTROL = process.argv.includes("--control");

const clauses = [];
const ok = (name, pass, detail) => clauses.push({ name, pass: !!pass, detail });

/* ── Q2: THE WORST-CASE ROW, MEASURED RATHER THAN ESTIMATED ──────────────────────────────────────
 *
 * `renderTrace` writes one tab-separated row per record:
 *   seq, pid, nr, SYS_NAME[nr], kind, r0, extra, t.toFixed(3)
 *
 * The worst case is every field at its widest SIMULTANEOUSLY, which no real run produces — that is
 * the point of a bound. The widths are the field types' own: `seq` and `pid` are u32, `r0` is i32
 * (so the minus sign counts), `extra` is u32, `nr` is u16 but is bounded by the table, and `t` is a
 * f64 of `performance.now()` at three decimals.
 *
 * `t` IS THE ONE FIELD WITH NO TYPE BOUND, and it is the one that decides the answer. A page open
 * for a day reaches 86,400,000 ms; `Number.MAX_SAFE_INTEGER` would be 16 digits plus the decimals.
 * The bound taken here is a MONTH of uptime, stated as such, because a bound nobody can reach is
 * not a bound — and the clause below reports the figure for both so the choice is visible. */
const WIDEST_SYS_NAME = SYS_NAME.reduce((a, n) => ((n || "?").length > a.length ? n : a), "?");
const MONTH_MS = 30 * 24 * 60 * 60 * 1000;

const worstRow = [
  4294967295,                       // seq, u32
  4294967295,                       // pid, u32
  65535,                            // nr, u16
  WIDEST_SYS_NAME,
  "enter",                          // the longer of enter/exit
  -2147483648,                      // r0, i32 at its widest including the sign
  4294967295,                       // extra, u32
  MONTH_MS.toFixed(3),
].join("\t");
/** The newline `renderTrace` joins rows with. */
const WORST_ROW_BYTES = worstRow.length + 1;

/* The header is seven `key:\tvalue` lines and is paid once. Its own worst case is every counter at
 * u32/f64 width, which is small beside the rows but is counted rather than waved at. */
const HEADER_BYTES = [
  "bytes", "capacity", "written", "dropped", "available", "undersized", "shown",
].reduce((n, k) => n + k.length + 2 + 20, 0);

const FITS = Math.floor((MAX_INLINE - HEADER_BYTES) / WORST_ROW_BYTES);

ok("the worst-case row is measured and not assumed",
  WORST_ROW_BYTES > 0 && WORST_ROW_BYTES < 200,
  `worst row ${WORST_ROW_BYTES} B (widest syscall name ${JSON.stringify(WIDEST_SYS_NAME)}, `
  + `t bounded at a month of uptime: ${MONTH_MS.toFixed(3)})`);

/* THE KERNEL'S OWN ROW BOUND MUST NOT BE OPTIMISTIC, and this clause exists because it WAS. The
 * limit is derived in `src/kernel/devfs.mjs` now rather than written as 256, and the first two
 * derivations of it under-counted the row — one by guessing eight field widths (6 B short, giving
 * a limit 7.3% past `MAX_INLINE`), one by bounding `nr` and `pid` by what this system currently
 * holds instead of by the record (2 B short). Both were caught HERE, by a construction that does
 * not share the kernel's arithmetic.
 *
 * SO THIS IS THE CLAUSE THAT KEEPS THE TWO INDEPENDENT. The probe builds its own worst row and
 * requires the kernel's figure to be at least as wide; it deliberately does NOT import it, because
 * importing the constant would make the clause below an assertion over itself. */
ok("the kernel's own row bound is not narrower than this measurement",
  TRACE_ROW_MAX >= WORST_ROW_BYTES,
  `devfs says ${TRACE_ROW_MAX} B/row, this probe measures ${WORST_ROW_BYTES} B/row`);

ok("a render at the CURRENT limit fits one inline reply",
  TRACE_RENDER_LIMIT * WORST_ROW_BYTES + HEADER_BYTES <= MAX_INLINE,
  `${TRACE_RENDER_LIMIT} rows worst-case = `
  + `${TRACE_RENDER_LIMIT * WORST_ROW_BYTES + HEADER_BYTES} B of ${MAX_INLINE} B`);

ok("the limit that fits is MEASURED, so raising it is a decision and not a guess",
  FITS > 0,
  `${FITS} worst-case rows fit MAX_INLINE; the shipped limit is ${TRACE_RENDER_LIMIT}, `
  + `which is ${(TRACE_RENDER_LIMIT / FITS * 100).toFixed(1)}% of it`);

/* ── Q1: THE WINDOW, IN CALLS ────────────────────────────────────────────────────────────────────
 * Two records per syscall (`put` is called on entry and on exit), so a reader sees half as many
 * CALLS as the limit has records — and an observer's own calls are inside its own window. */
const RECORDS_PER_CALL = 2;
const CALLS_SHOWN = Math.floor(TRACE_RENDER_LIMIT / RECORDS_PER_CALL);

/** What ONE refresh of a viewer costs in syscalls, counted from the calls it cannot avoid:
 *  `open`, `read`, `close` on `/dev/trace` is three, and a `/proc` cross-check is three more per
 *  process looked at. The figure is what the design has to fit under, not a measurement of a
 *  program that does not exist yet. */
const REFRESH_CALLS_MIN = 3;

ok("the window is a WINDOW and its size in calls is derived",
  CALLS_SHOWN * RECORDS_PER_CALL <= TRACE_RENDER_LIMIT,
  `${TRACE_RENDER_LIMIT} records = ${CALLS_SHOWN} COMPLETE calls; the ring holds `
  + `${Math.floor(16 * 1024 * 1024 / TRACE_RECORD_BYTES)} records, so the view shows `
  + `${(TRACE_RENDER_LIMIT / (16 * 1024 * 1024 / TRACE_RECORD_BYTES) * 100).toFixed(3)}% of it`);

/* AND `CALLS_SHOWN` IS NOT AN UPPER BOUND ON ROWS, which is a correction this probe owes: 128 is
 * what 256 records hold when every record is half of a COMPLETE pair, and the window's EDGE splits
 * pairs. An exit whose enter was overwritten is one row from one record; so is an enter whose exit
 * has not happened yet. A window of N records therefore carries between N/2 and N rows.
 *
 * It was found by `www/m32.html`, whose clause read `windowCalls <= 128` and went RED at 130 on a
 * real desktop — 256 records, 3 enters lost, 3 in flight. The arithmetic was wrong, not the
 * program, and the bound asserted here is the one that holds. */
{
  const { ring } = fixture({ calls: 400, parkedAt: [399] });
  const { rows } = parseRendered(renderTrace(ring, { limit: TRACE_RENDER_LIMIT }));
  const split = pairCalls(rows.slice(1));
  ok("a window of N records carries between N/2 and N call rows, not exactly N/2",
    split.calls.length >= Math.floor(rows.slice(1).length / 2)
      && split.calls.length <= rows.slice(1).length,
    `${rows.slice(1).length} records -> ${split.calls.length} rows `
    + `(${split.orphanExits} enter(s) lost, ${split.calls.filter(
      (c) => c.state === "inflight").length} in flight); `
    + `${CALLS_SHOWN} is the COMPLETE-pair figure and not the row bound`);
}

ok("the observer's own refresh does not consume the window it reads",
  REFRESH_CALLS_MIN < CALLS_SHOWN / 4,
  `a ${REFRESH_CALLS_MIN}-call refresh is ${(REFRESH_CALLS_MIN / CALLS_SHOWN * 100).toFixed(1)}% `
  + `of a ${CALLS_SHOWN}-call window`);

/* ── A fixture: a ring driven the way the kernel drives it ───────────────────────────────────────
 * `fill` writes `calls` complete syscalls, and `park` writes an ENTER with no exit — the shape a
 * process blocked in `read` leaves behind. `t` is passed in, as the real dispatcher does
 * (constraint 72: this file reads no clock). */
function fixture({ calls, parkedAt = [], undersize = 0 }) {
  const ring = undersize
    ? new TraceRing(undersize, { enforce: false })
    : new TraceRing(undefined, { enforce: true });
  let t = 1000;
  let callid = 1;
  const issued = [];
  for (let i = 0; i < calls; i += 1) {
    const nr = 1 + (i % 8);
    const pid = 2 + (i % 3);
    const id = callid;
    callid += 1;
    ring.put(TR_ENTER, pid, nr, id, 7, 0, t);
    if (parkedAt.includes(i)) {
      issued.push({ callid: id, pid, nr, parked: true });
      t += 0.5;
      continue;
    }
    ring.put(TR_EXIT, pid, nr, id, 0, 11, t + 0.014);
    issued.push({ callid: id, pid, nr, parked: false });
    t += 0.5;
  }
  return { ring, issued };
}

/** `renderTrace`'s output, parsed back the way a program in the OS has to parse it: the header is
 *  `key:\tvalue` and the rows are tab-separated. THE PROBE PARSES THE SERVED TEXT and never the
 *  ring directly, because the text is what a process can actually see. */
function parseRendered(text) {
  const head = Object.create(null);
  const rows = [];
  for (const line of text.split("\n")) {
    if (!line) continue;
    const parts = line.split("\t");
    if (parts.length === 2 && parts[0].endsWith(":")) {
      head[parts[0].slice(0, -1)] = parts[1];
      continue;
    }
    if (parts.length < 8) continue;
    rows.push({
      seq: Number(parts[0]), pid: Number(parts[1]), nr: Number(parts[2]), name: parts[3],
      kind: parts[4], r0: Number(parts[5]), extra: Number(parts[6]), t: Number(parts[7]),
    });
  }
  return { head, rows };
}

/** THE WINDOW AS A WRAP LEAVES IT: advanced to the oldest EXIT, which is what makes an orphan.
 *
 *  **DERIVED AND NOT `slice(1)`.** Dropping one row unconditionally lands on an exit only while
 *  `records - limit` is even. That held at a 256-record window and stopped holding the moment the
 *  limit was derived from `MAX_INLINE`, and the orphan clauses then reported `0 orphan exit(s)` —
 *  green arithmetic over an empty subject, which is the one failure a passing probe cannot show.
 *  Every caller takes its window from here so there is one place that can go wrong. */
function atExitEdge(rows) {
  return rows[0] && rows[0].kind === "exit" ? rows : rows.slice(1);
}

/* ── Q3: PAIRING ACROSS THE WRAP ─────────────────────────────────────────────────────────────────
 * The window's oldest rows are exits whose enters are gone. The algorithm under test is the one
 * `src/bin/strace.mjs` will use, stated here FIRST because that is the order this repo measures in:
 * walk oldest-first, an ENTER opens a call, an EXIT closes the open call with its `callid`, and an
 * EXIT with no open enter is an ORPHAN — reported as such and never given a duration.
 *
 * THE CONTROL IS THE NAIVE VERSION: it pairs an exit with the nearest enter of the same pid and nr,
 * which is what a reader writes first and which manufactures a duration for every orphan. */
function pairCalls(rows, { naive = false } = {}) {
  const open = new Map();
  const calls = [];
  let orphanExits = 0;
  for (const r of rows) {
    if (r.kind === "enter") {
      open.set(r.callid ?? r.seq, r);
      calls.push({
        callid: r.callid ?? r.seq, pid: r.pid, nr: r.nr, name: r.name, a0: r.r0,
        enterT: r.t, exitT: null, r0: null, us: null, state: "inflight",
      });
      continue;
    }
    // An EXIT. `renderTrace` does not publish `callid`, so the join is by (pid, nr) over the OPEN
    // calls — see the clause below, which is what that omission costs.
    let at = -1;
    for (let i = calls.length - 1; i >= 0; i -= 1) {
      const c = calls[i];
      if (c.state === "inflight" && c.pid === r.pid && c.nr === r.nr) { at = i; break; }
    }
    if (at < 0) {
      orphanExits += 1;
      if (naive) {
        // THE DEFECT, AS A WORLD: invent a call for the orphan and date it from the window's start.
        calls.push({
          callid: -1, pid: r.pid, nr: r.nr, name: r.name, a0: 0,
          enterT: rows.length ? rows[0].t : r.t, exitT: r.t, r0: r.r0,
          us: (r.t - (rows.length ? rows[0].t : r.t)) * 1000, state: "done",
        });
      } else {
        calls.push({
          callid: -1, pid: r.pid, nr: r.nr, name: r.name, a0: null,
          enterT: null, exitT: r.t, r0: r.r0, us: null, state: "orphan",
        });
      }
      continue;
    }
    const c = calls[at];
    c.exitT = r.t;
    c.r0 = r.r0;
    c.us = (r.t - c.enterT) * 1000;
    c.state = "done";
  }
  return { calls, orphanExits };
}

/* A ring filled past its own window, so the render's oldest rows are mid-call. To GUARANTEE an
 * orphan, the oldest record the window can reach must be an EXIT.
 *
 * **IT MUST NOT BE REACHED BY PARITY, AND THIS BLOCK DID IT BY PARITY UNTIL THE LIMIT MOVED.** It
 * dropped the first row unconditionally, which lands on an exit only while `records - limit` is
 * even: true at a 256-record window, false at the derived one, and the whole orphan family then
 * reported `0 orphan exit(s)` — three clauses measuring nothing, with the pairing code untouched
 * and correct. A fixture whose subject depends on a constant it does not own is a fixture that
 * goes quiet when the constant is tuned.
 *
 * So the window is advanced to an exit by LOOKING, and the clause below asserts it got there. */
{
  const { ring } = fixture({ calls: 400 });
  const text = renderTrace(ring, { limit: TRACE_RENDER_LIMIT });
  const { head, rows } = parseRendered(text);
  const wrapped = atExitEdge(rows);

  ok("the fixture really did put an EXIT at the window's oldest edge",
    wrapped.length > 0 && wrapped[0].kind === "exit",
    `oldest row is a ${wrapped[0] ? wrapped[0].kind : "missing"} `
    + `(limit ${TRACE_RENDER_LIMIT}, ${rows.length} rows rendered)`);
  const honest = pairCalls(wrapped);
  const naive = pairCalls(wrapped, { naive: true });

  ok("the render says how many it showed and what the ring lost",
    head.shown !== undefined && head.dropped !== undefined,
    `shown: ${head.shown}, dropped: ${head.dropped}, written: ${head.written}`);

  ok("an exit whose enter was overwritten is an ORPHAN and is given NO duration",
    honest.orphanExits > 0 && honest.calls.some((c) => c.state === "orphan")
      && honest.calls.filter((c) => c.state === "orphan").every((c) => c.us === null),
    `${honest.orphanExits} orphan exit(s), every one with us === null`);

  /* THE INVENTED FIGURE IS **ZERO**, AND THAT IS WORSE THAN A WRONG POSITIVE ONE — which this
   * clause asserted the opposite of until the probe scored it. The orphan is the oldest row the
   * wrapped window has, so `r.t - rows[0].t` is the orphan's own stamp minus itself. A `0.0 us`
   * cell reads as a call that returned instantly; a withheld one reads as a call the window cannot
   * account for. The honest reading is the only one that can say "I do not know". */
  const invented = naive.calls.filter((c) => c.callid === -1 && c.us !== null);
  ok("THE NAIVE PAIRING MANUFACTURES A DURATION FOR THE ORPHAN, and the figure it invents is 0 us",
    invented.length > 0 && invented.every((c) => c.us === 0)
      && honest.calls.filter((c) => c.state === "orphan").every((c) => c.us === null),
    `naive invented ${invented.length} duration(s) of `
    + `${invented.map((c) => c.us.toFixed(1)).join(", ")} us where the honest reading withholds `
    + `${honest.orphanExits}`);

  ok("`renderTrace` does NOT publish callid, so the join is by (pid, nr) and that is a LIMIT",
    !/^callid/m.test(text) && rows.every((r) => r.seq !== undefined),
    "the record HAS TR_CALLID; the rendered row omits it, so two concurrent calls of the same "
    + "(pid, nr) cannot be told apart by a reader of the text");
}

/* ── Q5: IN FLIGHT vs LOST EXIT ──────────────────────────────────────────────────────────────────
 * Both are an enter with no exit. The discriminator available to a process is POSITION: a call
 * still in flight is the LAST record its pid has in the window, because the kernel writes the exit
 * immediately after the handler returns and nothing else of that pid can intervene. An enter with
 * a LATER record from the same pid is a call whose exit the reader lost. */
{
  const { ring } = fixture({ calls: 40, parkedAt: [39] });
  const { rows } = parseRendered(renderTrace(ring, { limit: 1024 }));
  const { calls } = pairCalls(rows);
  const inflight = calls.filter((c) => c.state === "inflight");
  const lastSeqOfPid = new Map();
  for (const r of rows) lastSeqOfPid.set(r.pid, r.seq);
  const parked = inflight.filter((c) => {
    const row = rows.find((r) => r.kind === "enter" && r.pid === c.pid && r.nr === c.nr
      && r.t === c.enterT);
    return row && lastSeqOfPid.get(c.pid) === row.seq;
  });

  ok("a parked call is the one enter with no exit, and it is its pid's LAST record",
    inflight.length === 1 && parked.length === 1,
    `${inflight.length} enter(s) with no exit, ${parked.length} of them last for their pid`);

  ok("every other call in the window is complete and carries a measured duration",
    calls.filter((c) => c.state === "done").length === 39
      && calls.filter((c) => c.state === "done").every((c) => c.us > 0),
    `39 complete calls, durations ${
      calls.filter((c) => c.state === "done").map((c) => c.us.toFixed(1))[0]} us each`);
}

/* ── Q4: THE GAP BETWEEN TWO READS, WHICH `dropped` CANNOT SEE ───────────────────────────────────
 * The ring is 16 MiB and the window is 256 records. A reader that sampled after more than 256
 * records went by has LOST records the ring still holds — so `dropped` is 0 and the reader's own
 * picture has a hole. `seq` is what closes it: it survives the wrap, so the gap is
 * `thisWindow.oldest.seq - (lastSeen.seq + 1)`. */
{
  const ring = new TraceRing(undefined, { enforce: true });
  let t = 0;
  const burst = (n) => {
    for (let i = 0; i < n; i += 1) {
      ring.put(TR_ENTER, 2, 1, i + 1, 0, 0, t);
      ring.put(TR_EXIT, 2, 1, i + 1, 0, 0, t + 0.01);
      t += 0.1;
    }
  };

  burst(10);
  const first = parseRendered(renderTrace(ring, { limit: TRACE_RENDER_LIMIT }));
  const lastSeen = first.rows[first.rows.length - 1].seq;

  // More records than the window is wide, between the two reads.
  burst(TRACE_RENDER_LIMIT);
  const second = parseRendered(renderTrace(ring, { limit: TRACE_RENDER_LIMIT }));
  const oldest = second.rows[0].seq;
  const missed = Math.max(0, oldest - (lastSeen + 1));

  ok("records lost BETWEEN two reads are visible in `seq` while `dropped` stays 0",
    missed > 0 && Number(second.head.dropped) === 0,
    `missed ${missed} record(s) between reads; the ring's own dropped counter reads `
    + `${second.head.dropped}, because the RING lost nothing`);

  ok("a contiguous window has no internal gap, so a gap can only be a reader's own",
    second.rows.every((r, i) => i === 0 || r.seq === second.rows[i - 1].seq + 1),
    `${second.rows.length} rows, every seq one more than the last`);

  /* AND THE RING'S OWN LOSS IS A SECOND, DIFFERENT NUMBER. An undersized ring laps and charges
   * `dropped`, which is D7's negative control: the counter must become non-zero AND be displayed. */
  const tiny = new TraceRing(64 * 1024, { enforce: false });
  for (let i = 0; i < 4000; i += 1) tiny.put(TR_ENTER, 2, 1, i + 1, 0, 0, i);
  const tinyHead = parseRendered(renderTrace(tiny, { limit: TRACE_RENDER_LIMIT })).head;
  ok("an undersized ring charges `dropped` and the render carries it",
    Number(tinyHead.dropped) > 0 && Number(tinyHead.undersized) === 1,
    `dropped: ${tinyHead.dropped}, undersized: ${tinyHead.undersized}`);
}

/* ── The viewer's own calls are IN the window, which is the lesson and not a defect ──────────────
 * `strace` shows itself; `htop` is in its own table (`src/bin/top.mjs` §THIS PROGRAM IS IN ITS
 * OWN TABLE). What a viewer owes a reader is the SPLIT: how much of this window is mine. */
{
  const ring = new TraceRing(undefined, { enforce: true });
  let t = 0;
  // Eight calls from two other processes, then three from the observer.
  for (let i = 0; i < 8; i += 1) {
    ring.put(TR_ENTER, 2 + (i % 2), 1 + i, i + 1, 0, 0, t);
    ring.put(TR_EXIT, 2 + (i % 2), 1 + i, i + 1, 0, 0, t + 0.01);
    t += 1;
  }
  const SELF = 9;
  for (let i = 0; i < 3; i += 1) {
    ring.put(TR_ENTER, SELF, 20 + i, 100 + i, 0, 0, t);
    ring.put(TR_EXIT, SELF, 20 + i, 100 + i, 0, 0, t + 0.01);
    t += 1;
  }
  const { rows } = parseRendered(renderTrace(ring, { limit: TRACE_RENDER_LIMIT }));
  const { calls } = pairCalls(rows);
  const mine = calls.filter((c) => c.pid === SELF).length;

  ok("the observer's share of its own window is COUNTABLE, so it can be declared",
    mine === 3 && calls.length === 11,
    `${mine} of ${calls.length} calls in the window are the observer's `
    + `(${(mine / calls.length * 100).toFixed(1)}%)`);
}

/* ── THE REAL MODULE, AND THE CORPUS IT READS ────────────────────────────────────────────────────
 *
 * Everything above measured the RING and the RENDERER, which is what the design was derived from
 * and which needed no program to exist. These clauses score `src/bin/strace.mjs` ITSELF — its own
 * `pairCalls`, not the copy in this file — and audit the lesson files on disk.
 *
 * IT IS IMPORTED THROUGH `bench/m20-verbs/loader.mjs`, which makes `/src/abi.mjs` mean this repo's,
 * so the module under test is THE PROGRAM THAT SHIPS rather than a rewritten copy. Without the
 * loader the import throws ERR_MODULE_NOT_FOUND and these clauses are skipped WITH A REASON — an
 * undeclared skip is the harness-honesty defect `CLAUDE.md` §Verification names.
 */
let STRACE = null;
/** The whole module, so a clause can call a READER and not only read a metric. */
let STRACEMOD = null;
try {
  STRACEMOD = await import("../../src/views/strace.mjs");
  ({ STRACE_METRICS: STRACE } = STRACEMOD);
} catch (error) {
  STRACE = null;
  STRACEMOD = null;
  console.log(`\nnote: src/views/strace.mjs not importable here (${error.code || error.message}).`);
  console.log("      Re-run through the loader to score the real module and the corpus:");
  console.log("      node --experimental-loader ./bench/m20-verbs/loader.mjs "
    + "bench/m32-strace/probe.mjs");
}

if (STRACE) {
  /* ── THE HEADER'S FOUR BANDS, AND THE OP BUDGET THEY SHARE ─────────────────────────────────────
   *
   * **THESE CLAUSES EXIST BECAUSE THE INSTRUMENT THAT FOUND THESE DEFECTS WAS A HUMAN WATCHING A
   * SCREEN RECORDING**, which is the most expensive one available and the only one that was
   * looking. Two were pure arithmetic and could have been caught in node from the start:
   *
   *   The title and the accounting line were drawn one pixel apart, left- and right-anchored on the
   *   same visual row, and collided whenever both were long.
   *   The column header was positioned `CENSUS_H + 2` — the top of the SECOND band — and landed
   *   across the scrub track, 32 px above its own band.
   *
   * `drive.py`'s layout pass did not catch either: it grouped runs by EXACT baseline, so a one-pixel
   * offset read as two different rows. That pass is fixed too, and these clauses are the cheap half
   * — a band arithmetic that never launches a browser.
   *
   * `DL_TEXT`'s `y` is the TOP of the run (`src/wm/surface.mjs` sets `textBaseline = "top"`), so a
   * row occupies `y .. y + size`. Reading it as a baseline is how the first repair came out 3 px
   * short. */
  const bandOf = (top, bottom) => ({ top, bottom });
  const censusBand = bandOf(0, STRACE.CENSUS_H);
  const timelineBand = bandOf(STRACE.CENSUS_H, STRACE.CENSUS_H + STRACE.TIMELINE_H);
  const colheadBand = bandOf(STRACE.CENSUS_H + STRACE.TIMELINE_H, STRACE.STEPS_TOP);
  const inside = (y, size, band) => y >= band.top && y + size <= band.bottom;
  const rowsOfCensus = [
    ["the title", STRACE.TITLE_Y, STRACE.TEXT_PX_TITLE],
    ["the accounting line", STRACE.STATS_Y, STRACE.TEXT_PX - 2],
    ["the census", STRACE.CENSUS_Y, STRACE.TEXT_PX - 2],
  ];
  const strayCensus = rowsOfCensus.filter(([, y, size]) => !inside(y, size, censusBand));
  ok("the census band holds its three rows without leaning into the timeline",
    strayCensus.length === 0,
    strayCensus.length
      ? `outside ${censusBand.top}..${censusBand.bottom}: `
        + strayCensus.map(([n, y, s]) => `${n} ${y}..${y + s}`).join(", ")
      : rowsOfCensus.map(([n, y, s]) => `${n} ${y}..${y + s}`).join(" | ")
        + ` all inside 0..${censusBand.bottom}`);

  /* NO TWO OF THE THREE MAY SHARE A ROW, which is the defect itself rather than a consequence of
   * it. A band tall enough for three rows drawn on two is still two rows drawn on top of each
   * other, so the extents are compared pairwise and not only against the band. */
  const overlapping = [];
  for (let i = 0; i < rowsOfCensus.length; i += 1) {
    for (let j = i + 1; j < rowsOfCensus.length; j += 1) {
      const [an, ay, as] = rowsOfCensus[i];
      const [bn, by, bs] = rowsOfCensus[j];
      if (ay < by + bs && by < ay + as) overlapping.push(`${an} and ${bn}`);
    }
  }
  ok("and no two of them share a row",
    overlapping.length === 0,
    overlapping.length ? `overlapping: ${overlapping.join("; ")}`
      : `${rowsOfCensus.length} rows, ${STRACE.CENSUS_LEAD ?? "derived"} apart, none overlapping`);

  ok("the column header sits in its own band and not on the scrub track",
    inside(STRACE.COLHEAD_Y, STRACE.TEXT_PX - 1, colheadBand),
    `header ${STRACE.COLHEAD_Y}..${STRACE.COLHEAD_Y + STRACE.TEXT_PX - 1}, `
      + `its band ${colheadBand.top}..${colheadBand.bottom}, `
      + `the track's band ${timelineBand.top}..${timelineBand.bottom}`);

  /* THE PAUSE BUTTON MUST NOT BE REACHABLE BY THE TITLE'S LONGEST CLIP. The title is clipped to 44
   * characters and the box is right-anchored, so the two can only be proved clear of each other by
   * pricing the clip — which is what `MONO_ADVANCE_PER_PX` is for. */
  const tbox = STRACE.transportBoxFor(STRACE.TABLE_W);
  const titleWidest = STRACE.PAD + 44 * STRACE.TEXT_PX_TITLE * STRACE.MONO_ADVANCE_PER_PX;
  ok("the pause button is clear of the title at its longest clip",
    tbox.x > titleWidest && tbox.y >= 0
      && tbox.y + tbox.h <= censusBand.bottom,
    `title reaches ${titleWidest.toFixed(0)} px, the box starts at ${tbox.x} px `
      + `(${(tbox.x - titleWidest).toFixed(0)} px clear), box rows ${tbox.y}..${tbox.y + tbox.h}`);

  /* ONE PAINT MUST FIT ONE BATCH, WHICH IS WHAT THE BLANK STEP LIST WAS. The tick layers were drawn
   * one op per RECORD, so a full history asked for about ten batches and everything pushed after
   * them was lost — `src/bin/strace.mjs:271`'s own comment predicted precisely that ("a list over
   * the limit does not scroll, it goes BLANK") while the layers sat outside the budget it
   * describes. They are inside `CHROME_OPS` now, and this is the arithmetic that says so. */
  const worstPaint = STRACE.CHROME_OPS + STRACE.ROWS_CAP * STRACE.OPS_PER_ROW;
  ok("one paint fits one batch, with the timeline's tick layers counted in",
    STRACE.CHROME_OPS >= STRACE.TICK_LAYERS * STRACE.TICK_OPS_MAX
      && worstPaint <= DL_MAX_OPS && STRACE.ROWS_CAP > STRACE.ROWS_WANTED,
    `chrome ${STRACE.CHROME_OPS} of which ${STRACE.TICK_LAYERS * STRACE.TICK_OPS_MAX} is ticks, `
      + `${STRACE.ROWS_CAP} rows at ${STRACE.OPS_PER_ROW} ops = ${worstPaint} of ${DL_MAX_OPS}`);

  /* THE SHIPPED PAIRING MUST AGREE WITH THE ONE MEASURED ABOVE. Two implementations of one rule is
   * what this clause exists to refuse: if they ever disagree, the probe's conclusions stop being
   * about the program. */
  const { ring } = fixture({ calls: 400 });
  const text = renderTrace(ring, { limit: TRACE_RENDER_LIMIT });
  const mineRows = atExitEdge(parseRendered(text).rows);
  const theirs = STRACE.pairCalls(atExitEdge(STRACE.parseTrace(text).rows));
  const ours = pairCalls(mineRows);

  ok("the SHIPPED `parseTrace` reads the served text the same way this probe does",
    STRACE.parseTrace(text).rows.length === parseRendered(text).rows.length,
    `${STRACE.parseTrace(text).rows.length} rows both ways`);

  /* THE SHIPPED PAIRING NOW ANSWERS `tookAt` — A DURATION PER RECORD, ALIGNED BY INDEX — because
   * the window's unit became a RECORD and not a call (see `src/bin/strace.mjs`' header). The RULE
   * is unchanged and is what this scores: an exit whose enter was lost gets NO figure. */
  const theirOrphans = theirs.tookAt.filter((v, i) => {
    const r = atExitEdge(STRACE.parseTrace(text).rows)[i];
    return r && r.kind === "exit" && v === null;
  }).length;
  ok("the SHIPPED pairing agrees with the measured rule on orphans",
    theirs.orphanExits === ours.orphanExits && theirOrphans === theirs.orphanExits,
    `shipped: ${theirs.orphanExits} orphan(s), ${theirOrphans} exit(s) with no figure; `
    + `probe: ${ours.orphanExits}`);

  ok("every EXIT the shipped pairing could account for carries a POSITIVE duration",
    (() => {
      const rows = atExitEdge(STRACE.parseTrace(text).rows);
      const dated = theirs.tookAt.filter((v, i) => rows[i] && rows[i].kind === "exit"
        && v !== null);
      return dated.length > 0 && dated.every((v) => v > 0);
    })(),
    "a measured duration is never 0, which is what makes the naive world's 0 legible as invented");

  ok("THE SHIPPED NAIVE WORLD INVENTS THE 0 us FIGURE, so `--naive-pairing` is that defect",
    (() => {
      const n = STRACE.pairCalls(atExitEdge(STRACE.parseTrace(text).rows), { naive: true });
      return n.orphansDated > 0
        && n.tookAt.filter((v, i) => v === 0).length === n.orphansDated;
    })(),
    "under the flag every orphan is dated and every invented figure is exactly 0");

  /* ── `stateAt`: WHAT IS RUNNING IN A PROCESS AT A GIVEN STEP ───────────────────────────────────
   * The function the owner's ask turns on, scored against a fixture whose answer is known by
   * construction: pid 2 enters, pid 3 enters, pid 2 exits. The clause asserts the OVERLAP — that
   * two processes can both be inside a call at one step — because that is the state a
   * call-per-row view cannot show and the whole reason a step is a record. */
  {
    const rows = [
      { seq: 0, pid: 2, nr: 17, name: "read", kind: "enter", r0: 7, extra: 0, t: 1.0 },
      { seq: 1, pid: 3, nr: 45, name: "poll", kind: "enter", r0: 5, extra: 0, t: 1.1 },
      { seq: 2, pid: 2, nr: 17, name: "read", kind: "exit", r0: 64, extra: 0, t: 1.2 },
    ];
    const at0 = STRACE.stateAt(rows, 0);
    const at1 = STRACE.stateAt(rows, 1);
    const at2 = STRACE.stateAt(rows, 2);
    ok("`stateAt` reports a process INSIDE the call it entered, with the step it entered at",
      at0.get(2).inside === "read" && at0.get(2).sinceStep === 0 && at0.size === 1,
      `at step 1: pid 2 inside read since step 1, and it is the only process the trace has seen`);
    ok("TWO PROCESSES CAN BE INSIDE A CALL AT ONE STEP, which is the state a pair hides",
      at1.get(2).inside === "read" && at1.get(3).inside === "poll" && at1.size === 2,
      "at step 2: pid 2 inside read, pid 3 inside poll");
    ok("an exit puts its own process back to idle and leaves the other one inside",
      at2.get(2).inside === null && at2.get(3).inside === "poll",
      "at step 3: pid 2 idle, pid 3 still inside poll since step 2");
    ok("`stateAt` counts a process's calls and refusals up to the step and no further",
      at2.get(2).calls === 1 && at2.get(2).errors === 0 && at0.get(2).records === 1,
      `pid 2 by step 3: 1 call, 0 refusals`);
  }

  /* ── `sentenceFor`: HUMAN READABLE, WHICH IS A CLAUSE AND NOT A TASTE ─────────────────────────
   * The owner's first word was "human readable", and the defect it replaced was seven numeric
   * columns. Three things make a row readable and each is asserted: an ERRNO BY NAME rather than a
   * negative integer, an ARGUMENT NAMED where its meaning is known, and NOTHING SAID where it is
   * not — `open`'s `a0` is a pointer into the shared buffer, so printing it would be a number with
   * no referent dressed as an argument.
   *
   * The form is code and not prose about code, which is the owner's second correction: `calls
   * read(fd 7)` and `read returns` became `read(fd 7)` and `return read(fd 7)`. Two things make
   * that assertable rather than a taste — the two halves of one call MUST NOT read alike, since a
   * reader steps between them one record at a time, and the exit's argument MUST come from the
   * PAIRING, an exit record carrying the return in `r0` and the first argument nowhere. */
  {
    const enterRead = { seq: 0, pid: 2, nr: 17, name: "read", kind: "enter", r0: 7, extra: 0, t: 1 };
    const enterOpen = { seq: 1, pid: 2, nr: 3, name: "open", kind: "enter", r0: 99999, extra: 0, t: 1 };
    const failOpen = { seq: 2, pid: 2, nr: 3, name: "open", kind: "exit", r0: -69, extra: 0, t: 1 };
    const okRead = { seq: 3, pid: 2, nr: 17, name: "read", kind: "exit", r0: 64, extra: 0, t: 1 };
    const a = STRACE.sentenceFor(enterRead, null);
    const b = STRACE.sentenceFor(enterOpen, null);
    const c = STRACE.sentenceFor(failOpen, 10);
    const d = STRACE.sentenceFor(okRead, 14, 7);
    /* The same exit with no pairing — an orphan, whose enter the window never saw. It must drop the
     * argument rather than reach for the exit record's own `r0`, which is the RETURN: a row reading
     * `return read(fd 64)` would name the byte count as the descriptor. */
    const dOrphan = STRACE.sentenceFor(okRead, 14);
    ok("a step NAMES its first argument where the ABI's own convention is known",
      a.what === "read(fd 7)" && STRACE.ARG0_IS.read === "fd",
      `read's enter reads: ${a.what}`);
    ok("and SAYS NOTHING about it where it is a pointer, rather than printing a number",
      b.what === "open" && STRACE.ARG0_IS.open === undefined,
      `open's enter reads ${b.what} — the 99999 is a shared-buffer offset and is withheld`);
    ok("an exit is the call with `return` in front, and the two halves do not read alike",
      d.what === "return read(fd 7)" && d.what !== a.what
        && dOrphan.what === "return read" && c.what === "return open",
      `enter ${a.what}; exit ${d.what}; the same exit unpaired ${dOrphan.what} — the 64 is the `
      + `return and is never named as the fd`);
    ok("a refusal is drawn BY NAME out of the ABI's own errno table",
      c.result === "EROFS" && c.failed === true,
      `-69 reads ${c.result}, and the numbers here are WASI preview1's and not Linux's`);
    ok("a measured duration is a figure and an unmeasured one is the unknown mark",
      d.took === "14.0" && a.took === STRACE.UNKNOWN_CELL && a.entering === true,
      `an exit reads ${d.took} us; an enter has no duration yet and reads ${a.took}`);
  }

  /* The pairing is where an exit's argument comes from, and this is the clause that says so over
   * the SHIPPED `pairCalls` rather than over a hand-built array. `arg0At` is the enter's `r0` at
   * the exit's index and `null` everywhere else, so an exit the window has no enter for is drawn
   * unnamed. */
  {
    const rows = [
      { seq: 0, pid: 2, nr: 17, name: "read", kind: "enter", r0: 7, extra: 0, t: 1.0 },
      { seq: 1, pid: 2, nr: 17, name: "read", kind: "exit", r0: 64, extra: 8, t: 1.1 },
      { seq: 2, pid: 3, nr: 17, name: "read", kind: "exit", r0: 12, extra: 8, t: 1.2 },
    ];
    const { arg0At } = STRACE.pairCalls(rows);
    const said = rows.map((r, i) => STRACE.sentenceFor(r, null, arg0At[i]).what);
    ok("the shipped pairing hands each exit the fd its own record does not carry",
      arg0At[0] === null && arg0At[1] === 7 && arg0At[2] === null
        && said[1] === "return read(fd 7)" && said[2] === "return read",
      `arg0At ${JSON.stringify(arg0At)} over ${said.join(" | ")}`);
  }

  /* ── THE CORPUS, AUDITED AGAINST THE ABI AND AGAINST THE MANIFEST ──────────────────────────── */
  const fs = await import("node:fs");
  const path = await import("node:path");
  const LESSON_DIR = "src/lessons";
  const files = fs.readdirSync(LESSON_DIR).filter((f) => f.endsWith(".txt")).sort();
  const manifest = fs.readFileSync("src/kernel/providerfs.mjs", "utf8");

  const parsedLessons = files.map((f) => ({
    f, ...STRACE.parseKeyed(fs.readFileSync(path.join(LESSON_DIR, f), "utf8")),
  }));

  ok("every lesson carries a subject, a verdict and an honesty category",
    parsedLessons.every((l) => l.head.subject && l.head.verdict && l.head.honesty),
    `${parsedLessons.length} lesson file(s), all three fields present in each`);

  ok("every verdict and honesty value is one the program accepts",
    parsedLessons.every((l) => STRACE.VERDICTS[l.head.verdict])
      && parsedLessons.every((l) => STRACE.HONESTIES.includes(l.head.honesty)),
    `verdicts used: ${[...new Set(parsedLessons.map((l) => l.head.verdict))].sort().join(",")}; `
    + `honesty: ${[...new Set(parsedLessons.map((l) => l.head.honesty))].sort().join(",")}`);

  /* THE CORPUS MUST CONTAIN AT LEAST ONE `absent` LESSON, AND THAT IS THE POINT OF THE WHOLE
   * EXERCISE. A teaching view that only documents what the system HAS is a brochure
   * (`docs/LEARNING-MODE.md` §8 spends three of its 35 pages on absences). */
  const absents = parsedLessons.filter((l) => l.head.verdict === "absent");
  ok("the corpus says what this system does NOT have",
    absents.length >= 1,
    `${absents.length} absent lesson(s): ${absents.map((l) => l.head.subject).join("; ")}`);

  /* THE PIN'S JUSTIFICATION, ASSERTED RATHER THAN ASSUMED — AND THIS CLAUSE WAS WRONG FIRST TIME.
   *
   * It read "an absent lesson claims no syscall", which the corpus falsified immediately:
   * `scheduling` is ABSENT as a mechanism and still claims `sched_yield` and `clock_nanosleep`,
   * because those calls exist. That pairing is the most valuable row in the corpus rather than an
   * inconsistency — a reader who selects a real `sched_yield` and is told the scheduler it belongs
   * to is absent has learnt something a reachable-only-by-pin page could not have told them.
   *
   * What actually justifies the pin is narrower: AT LEAST ONE lesson claims no syscall at all, so
   * no selection in the stream can ever reach it. `virtual-memory` has no call to claim and
   * `the-trace-window` is about the view itself. Without the pin those are unreachable in the
   * window and the view can only show what this system happens to have. */
  const unreachable = parsedLessons.filter((l) => !String(l.head.calls || "").trim());
  ok("at least one lesson is unreachable from the stream, which is why the pin exists",
    unreachable.length >= 1,
    `${unreachable.length} lesson(s) claim no syscall and are reachable only by stepping: `
    + `${unreachable.map((l) => l.head.subject).join("; ") || "none"}`);

  /* EVERY `calls:` NAME MUST BE A REAL SYSCALL. A stale name indexes under nothing and the lesson
   * silently stops being reachable. */
  const badCalls = [];
  for (const l of parsedLessons) {
    for (const want of String(l.head.calls || "").split(",")) {
      const callName = want.trim();
      if (!callName) continue;
      if (SYS_NAME.indexOf(callName) < 0) badCalls.push(`${l.f}:${callName}`);
    }
  }
  ok("every syscall a lesson claims exists in the ABI",
    badCalls.length === 0,
    badCalls.length ? `unknown: ${badCalls.join(", ")}` : "no unknown syscall names");

  /* NO TWO LESSONS MAY CLAIM ONE SYSCALL, because the map is last-writer-wins and the loser would
   * be silently unreachable from the stream. */
  const claimed = new Map();
  const collisions = [];
  for (const l of parsedLessons) {
    for (const want of String(l.head.calls || "").split(",")) {
      const callName = want.trim();
      if (!callName) continue;
      if (claimed.has(callName)) collisions.push(`${callName}: ${claimed.get(callName)} + ${l.f}`);
      else claimed.set(callName, l.f);
    }
  }
  ok("no syscall is claimed by two lessons",
    collisions.length === 0,
    collisions.length ? collisions.join("; ") : `${claimed.size} syscall(s) claimed, each once`);

  /* EVERY SYSCALL IN THE ABI IS CLAIMED BY SOME LESSON, so no row the stream can ever draw is
   * without one. It came out true on the first audit run rather than by design, and it is asserted
   * here precisely because that makes it fragile: the next syscall added to `src/abi.mjs` will
   * break this clause, which is the point — a new call with no lesson is a row that selects to
   * "no lesson claims this", and the clause names it before a reader finds it. */
  const named = SYS_NAME.map((n, nr) => ({ n, nr })).filter((r) => r.n);
  const unclaimed = named.filter((r) => !claimed.has(r.n));
  ok("EVERY syscall in the ABI has a lesson, so no call in the stream is unexplained",
    unclaimed.length === 0,
    unclaimed.length
      ? `${unclaimed.length} unclaimed: ${unclaimed.map((r) => `${r.nr}:${r.n}`).join(", ")}`
      : `all ${named.length} syscalls the ABI names are covered by ${parsedLessons.length} lessons`);

  /* EVERY LESSON FILE MUST BE A ROW IN THE MOUNT MANIFEST, OR IT IS NOT IN THE OS AT ALL. This is
   * the clause that would have caught a lesson written and never mounted — invisible to every
   * other check here, because this probe reads the repo and the program reads the mount. */
  const unmounted = files.filter((f) => !manifest.includes(`lessons/${f}`));
  ok("every lesson file is a row in src/kernel/providerfs.mjs, so it is IN the OS",
    unmounted.length === 0,
    unmounted.length ? `not mounted: ${unmounted.join(", ")}` : `all ${files.length} mounted`);

  /* AND THE REVERSE: a manifest row with no file refuses the WHOLE mount at boot
   * (`mountProvider` throws on one failed object), so a stale row is a desktop that does not
   * start. Cheaper to catch here. */
  const rows = [...manifest.matchAll(/name: "lessons\/([\w.-]+\.txt)"/g)].map((m) => m[1]);
  const missing = [...new Set(rows)].filter((r) => !files.includes(r));
  ok("every manifest row has a file, so the provider mount cannot be refused at boot",
    missing.length === 0,
    missing.length ? `rows with no file: ${missing.join(", ")}` : `${new Set(rows).size} row(s) ok`);

  /* THE PROSE MUST FIT THE PANE'S WRAP WITHOUT A WORD BEING BROKEN, which is a readability claim
   * the program cannot make for itself: `wrap` breaks an over-long word rather than overrunning,
   * so a 90-character unbroken token would be split mid-word with nothing refused anywhere. */
  const cols = STRACE.monoFit(STRACE.TABLE_W - STRACE.PAD * 2, STRACE.TEXT_PX - 2);
  const overlong = [];
  for (const l of parsedLessons) {
    for (const word of l.body.split(/\s+/)) {
      if (word.length > cols) overlong.push(`${l.f}: ${word.slice(0, 20)}... (${word.length})`);
    }
  }
  ok("no lesson contains a word too long for the pane's wrap",
    overlong.length === 0,
    overlong.length ? overlong.join("; ") : `wrap is ${cols} cols at the default width; longest `
      + `word ${Math.max(...parsedLessons.flatMap((l) => l.body.split(/\s+/).map((w) => w.length)))}`);

  /* EVERY LESSON'S `check:` MUST NAME SOMETHING THAT EXISTS, AND THIS CLAUSE WAS WRITTEN BECAUSE
   * ELEVEN OF THEM DID NOT.
   *
   * §7 line 6 is what the field is for — "the assertion that fails if this page stops being true"
   * — and it is the line the document says stops the whole thing rotting. A field pointing at a
   * check that does not exist is worse than an empty one: it reads as a gate to anyone auditing
   * the corpus, and `--only m31` is a `check.py` invocation that exits 2.
   *
   * THE INCIDENT: this milestone was renumbered M31 -> M32 mid-change (an unrelated
   * `bench/m31-fhs/` already owned that number), the rename script named the lesson it had edited
   * most recently and missed the other eleven, and NOTHING caught it — the corpus audit checked
   * the `calls:`, `verdict:` and `honesty:` fields and never this one. It was found by reading a
   * file. So the clause resolves the reference rather than checking the field is non-empty:
   * `--only X` must have a `name="X"` registration in the harness, and a `node`/`python3`
   * invocation must name a file that is on disk.
   *
   * THE REGISTRY IS THE SUBJECT, NOT ONE FILE. This read `scripts/check.py` alone, which was the
   * whole registry until the check bodies moved to `scripts/checks/*.py`; after the split every
   * `name="mNN"` lived in a module this never opened, so eleven lessons whose references all
   * resolve were reported as naming checks that do not exist. A harness that is not reading what
   * it was pointed at must fail rather than score a correct tree, so an empty `scripts/checks/`
   * is named here instead of arriving as one problem per lesson. */
  const checkProblems = [];
  const checkModules = fs.existsSync("scripts/checks")
    ? fs.readdirSync("scripts/checks").filter((f) => f.endsWith(".py")) : [];
  if (checkModules.length === 0) {
    checkProblems.push("scripts/checks/ holds no modules, so no registration can be found at all");
  }
  const checkSrc = ["scripts/check.py", ...checkModules.map((f) => `scripts/checks/${f}`)]
    .map((f) => fs.readFileSync(f, "utf8")).join("\n");
  for (const l of parsedLessons) {
    const want = String(l.head.check || "").trim();
    if (!want) { checkProblems.push(`${l.f}: no check: field`); continue; }
    const only = want.match(/--only\s+([\w-]+)/);
    if (only) {
      if (!checkSrc.includes(`name="${only[1]}"`)) {
        checkProblems.push(`${l.f}: --only ${only[1]} is not a registered check`);
      }
      continue;
    }
    const file = want.match(/((?:bench|scripts|src|www)\/[\w./-]+)/);
    if (!file) { checkProblems.push(`${l.f}: ${want} names neither a check nor a file`); continue; }
    if (!fs.existsSync(file[1])) checkProblems.push(`${l.f}: ${file[1]} is not on disk`);
  }
  ok("every lesson's `check:` resolves to a check or a file that exists",
    checkProblems.length === 0,
    checkProblems.length ? checkProblems.join("; ")
      : `${parsedLessons.length} lesson(s), every check: field resolved`);

  /* EVERY LESSON SHOULD CARRY AN `on real hardware:` SECTION, which is the mockup's fifth section
   * and the one that makes a lesson about operating systems rather than about this one. */
  const noHardware = parsedLessons.filter((l) => !/on real hardware:/.test(l.body));
  ok("every lesson says what real hardware does differently",
    noHardware.length === 0,
    noHardware.length ? `missing: ${noHardware.map((l) => l.f).join(", ")}`
      : `all ${parsedLessons.length} carry an 'on real hardware:' section`);
}

/* ── Report ──────────────────────────────────────────────────────────────────────────────────── */
/* ── THE ANATOMY READING, AS A COMPOSITION ───────────────────────────────────────────────────────
 * `readAnatomy` had no gate: this probe passed 47 of 47 with its write-back deleted. It reads a
 * path out of the LESSON's `reads:` field, so the clause supplies a lesson and asserts the path
 * was built from it -- which is also what proves no map from a syscall to a kernel structure lives
 * in the view.
 */
if (STRACEMOD) {
  const SENTINEL = Object.freeze({ sentinel: true });
  const account = {};
  const ctx = {
    env: {},
    std: {
      readFileText: (_e, path) => (path === "/proc/41/status" ? "state: running\nsyscall: 3\n" : -1),
      errnoName: (n) => `errno ${n}`,
    },
    account,
    record: { pid: 41, nr: 3 },
    lesson: { reads: "/proc/<pid>/status" },
    mode: "trace",
    intoPid: 0,
    anatomy: SENTINEL,
  };
  const got = STRACEMOD.readAnatomy(ctx);
  ok("the anatomy reading writes back rather than leaving the caller its own object",
    ctx.anatomy !== SENTINEL,
    ctx.anatomy === SENTINEL ? "still the sentinel" : "replaced");
  ok("and it substitutes the pid into the path the LESSON named",
    got && got.path === "/proc/41/status", `path ${JSON.stringify(got && got.path)}`);
  ok("and it read the structure rather than reporting it gone",
    account.anatomyOk === 1 && account.anatomyFields > 0,
    `ok ${account.anatomyOk}, fields ${account.anatomyFields}`);
}

const passed = clauses.filter((c) => c.pass).length;
for (const c of clauses) {
  console.log(`${c.pass ? "ok  " : "FAIL"}  ${c.name}\n        ${c.detail}`);
}
/* THE VERDICT LINE CARRIES THE SKIP, BECAUSE THE VERDICT IS THE LINE A READER STOPS AT. The skip
 * is declared where it happens, about 300 lines above here, with the exact re-run command — and
 * that was not enough: a reader who read the tail of this output and inferred the head reported it
 * as a harness-honesty violation, having seen `18 of 18 clauses` and exit 0 over a run that scored
 * 18 of 42. The declaration was right and the LAST LINE was the one doing the lying. A footnote a
 * reader has to scroll back for is not a disclosure. */
console.log(`\n${passed} of ${clauses.length} clauses`
  + (STRACE ? "" : " — src/bin/strace.mjs and the lesson corpus NOT SCORED, no loader"));

if (CONTROL) {
  /* THE CONTROL IS AIMED AT THE ONE CLAUSE THAT IS ABOUT AN ALGORITHM rather than about a format:
   * the naive pairing. It is already scored above as its own clause, so this prints the two
   * readings side by side and REFUSES if they agree — a world where honest and naive pairing give
   * the same answer is a fixture with no wrap in it, which proves nothing. */
  const { ring } = fixture({ calls: 400 });
  const { rows } = parseRendered(renderTrace(ring, { limit: TRACE_RENDER_LIMIT }));
  const wrapped = atExitEdge(rows);
  const h = pairCalls(wrapped);
  const n = pairCalls(wrapped, { naive: true });
  const hDur = h.calls.filter((c) => c.us !== null).length;
  const nDur = n.calls.filter((c) => c.us !== null).length;
  console.log(`\ncontrol: honest gives ${hDur} durations, naive gives ${nDur}`);
  if (hDur === nDur) {
    console.log("control REFUSES: the two pairings agree, so the fixture has no orphan in it");
    process.exit(4);
  }
  console.log(`control ok: naive invents ${nDur - hDur} duration(s) the honest reading withholds`);
}


process.exit(passed === clauses.length ? 0 : 1);
