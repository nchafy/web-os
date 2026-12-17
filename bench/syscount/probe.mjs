// `syscount`'s measurement: Can a program count what the kernel is doing without lying about the
// part it did not see?
//
// Seven ways A cumulative syscall counter draws A clean picture of A wrong reading, and not one of
// them raises an error anywhere:
//
//   1. A call is counted at its enter. An enter has no result, so the call lands in `FAIL%`'s
//      denominator before anyone knows whether it failed — and a parked `read` reads as a
//      successful one.
//   2. An orphan EXIT is given A duration. `/dev/trace` serves a window, so the oldest rows of a
//      lapped reading are exits whose enters are gone. Dated from the window's start they come out
//      near `0.0 us`, which reads as an instantaneous call (constraints 353, 354).
//   3. A call with nothing timed shows `0.0`. "Not measured" and "instantaneous" become one claim,
//      and the column a reader ranks by is the one that lies.
//   4. A call that straddles two readings is never timed. Its enter is in one window and its exit
//      in the next, so a counter that pairs within a reading withholds every long call's duration
//      and reports the withholding as a lost enter — the slowest calls in the system, invisible.
//   5. A lost EXIT is invisible. An `(pid, nr)`-keyed open map stores a second enter beside the
//      first and says nothing; only a PID-keyed one can see that a record went missing.
//   6. A gap between two readings is invisible. The ring's `dropped` counts what the ring lost; a
//      reader slower than the window is wide loses records the ring never dropped, with `dropped`
//      at 0 the whole time (constraint 353).
//   7. The man page invites A reader to something that is NOT there. A key nobody bound, a key
//      nobody documented, a path with no mount row (constraint 380).
//
// It reads the real `src/kernel/trace.mjs` and the real `renderTrace` out of
// `src/kernel/devfs.mjs`, and drives the real accumulator out of `src/bin/syscount.mjs` — so the
// subject is the code that ships and not a transcription of it (`docs/PRACTICES.md` P9).
//
// What this probe cannot reach, declared rather than left for a reader to notice: The draw path.
// `paint` is inside `run`, which needs a window, a surface and an event queue, so the clauses below
// are about the arithmetic and the strings and never about the pixels. `syscount --no-census` is
// therefore the one of the program's four controls that is NOT scored here — it omits a figure from
// A band — and it is owed a browser run. The op budget is the one draw-path fact that is reachable,
// and it is asserted against this probe's own construction rather than against the program's.
//
// Run: Node --experimental-loader ./bench/m20-verbs/loader.mjs bench/syscount/probe.mjs
//      ... --control        every control's world, each asserting the subset it moves

import { TraceRing, TR_ENTER, TR_EXIT } from "../../src/kernel/trace.mjs";
import { renderTrace, TRACE_RENDER_LIMIT } from "../../src/kernel/devfs.mjs";
import { SYS_NAME, DL_MAX_OPS, MONO_ADVANCE_PER_PX, textOpCount } from "../../src/abi.mjs";
import fs from "node:fs";

/* The program, imported as it ships. The `/src/` spelling is what the kernel loads and what
 * `bench/m20-verbs/loader.mjs` resolves, so a run without the loader fails to resolve rather than
 * finding a rewritten copy — which is the stale-copy dishonesty `CLAUDE.md` names. */
let SC = null;
try {
  SC = await import("/src/bin/syscount.mjs");
} catch (e) {
  console.log(`FATAL: src/bin/syscount.mjs did not import: ${e.message}`);
  console.log("Run with: node --experimental-loader ./bench/m20-verbs/loader.mjs "
    + "bench/syscount/probe.mjs");
  process.exit(4);
}
const M = SC.SYSCOUNT_METRICS;
const UNKNOWN = M.UNKNOWN_CELL;

const CONTROL = process.argv.includes("--control");

/* ── the fixtures ──────────────────────────────────────────────────────────────────────────────
 * A real `TraceRing` written by hand, because the subject is what a reader of `/dev/trace` can
 * reconstruct and the only honest input is the renderer's own bytes.
 *
 * `nrOf` keeps every fixture record inside the ABI'S own table. `renderTrace` writes `?` for a
 * number the table does not name, so a fixture using arbitrary numbers would be a fixture about a
 * syscall that does not exist — and the accumulator keys by NAME, so every one of them would merge
 * into a single `?` row and several clauses would pass over one bucket. */
const NAMED_NRS = SYS_NAME.map((n, nr) => (n ? nr : -1)).filter((nr) => nr >= 0);
const nrOf = (i) => NAMED_NRS[i % NAMED_NRS.length];

/** One complete call: The two records the kernel writes per syscall. `us` is the wall time between
 *  Them, in microseconds, and is the figure a clause below asserts the counter recovered. */
function call(ring, { pid, nr, t, us = 14, r0 = 0 }) {
  ring.put(TR_ENTER, pid, nr, 0, 7, 0, t);
  ring.put(TR_EXIT, pid, nr, 0, r0, 11, t + us / 1000);
}

/** What a reader actually gets: The renderer's text, parsed by the program's own parser. */
const readWindow = (ring) => M.parseTrace(renderTrace(ring));

/**
 * A ring whose render window begins with an EXIT, which is what makes an orphan — and the parity is
 * derived, never a `slice(1)`.
 *
 * The window is the newest `TRACE_RENDER_LIMIT` records, so it starts at index `written -
 * TRACE_RENDER_LIMIT`. With complete calls only, enters sit at even indices — so the edge lands on
 * an exit exactly when that difference is odd. `TRACE_RENDER_LIMIT` is derived from `MAX_INLINE`
 * (`src/kernel/devfs.mjs`) and so may change parity, which is why this adds one leading enter when
 * it must rather than assuming today's figure: `bench/m32-strace/probe.mjs`'s own fixture had
 * exactly that bug and reported `0 orphan exit(s)` over a correct subject.
 *
 * The extra record goes at the front, where it scrolls out of the window entirely. At the back it
 * would be an in-flight call inside the window, which is a different fact and would move the
 * in-flight clauses instead.
 */
function lappedFixture(calls) {
  const ring = new TraceRing();
  let t = 1000;
  if ((2 * calls - TRACE_RENDER_LIMIT) % 2 === 0) {
    ring.put(TR_ENTER, 99, nrOf(0), 0, 0, 0, t);
    t += 0.5;
  }
  for (let i = 0; i < calls; i += 1) {
    call(ring, { pid: 2 + (i % 3), nr: nrOf(i), t, us: 14 });
    t += 0.5;
  }
  return ring;
}

/* ── the clauses, as A function of the world ───────────────────────────────────────────────────
 * Every control re-runs all of them, so each control's report is the exact set that moved and the
 * exact set that held. A control satisfied by "something went red" verifies nothing (claude.md
 * §Verification), and a control that only re-ran its own clause could not show that it left the
 * rest alone. */
function runClauses({ naiveLatency = false, zeroUntimed = false, pairByNr = false } = {}) {
  const out = [];
  const ok = (name, pass, detail) => out.push({ name, pass: !!pass, detail });
  const mk = (opts = {}) => M.makeCounter({ naiveLatency, pairByNr, ...opts });
  const fmt = { zeroUntimed };
  /** A row by syscall name out of a counter's table, or undefined. */
  const rowOf = (counter, name, o = {}) => counter.rows(o).find((r) => r.name === name);

  /* ─ 7: The parse reads the renderer's own bytes ────────────────────────────────────────────── */
  {
    const ring = new TraceRing();
    call(ring, { pid: 2, nr: nrOf(0), t: 1000, us: 25 });
    const stats = ring.stats();
    const got = readWindow(ring);
    const head = got.head;
    const fields = ["bytes", "capacity", "written", "dropped", "available", "undersized", "shown"];
    const wrong = fields.filter((f) => head[f] === undefined);
    ok("`parseTrace` reads every field of the renderer's own header",
      wrong.length === 0 && Number(head.bytes) === stats.bytes
      && Number(head.capacity) === stats.capacity && Number(head.written) === stats.written
      && Number(head.shown) === got.rows.length,
      wrong.length ? `absent: ${wrong.join(", ")}`
        : `${fields.length} fields; bytes ${head.bytes}, capacity ${head.capacity}, `
          + `written ${head.written}, shown ${head.shown} = ${got.rows.length} rows parsed`);

    /* A truncated row is skipped and NOT partially read. `Number("")` is 0, so a row read field by
     * Field becomes a record about pid 0 doing syscall 0 — a plausible row that never happened. */
    const text = renderTrace(ring);
    const cut = `${text.trimEnd().split("\n").slice(0, -1).join("\n")}\n12\t2\t3\n`;
    const partial = M.parseTrace(cut);
    ok("a row with fewer than eight fields is skipped, not read as pid 0",
      partial.rows.length === got.rows.length - 1
      && !partial.rows.some((r) => r.pid === 0 && r.nr === 0),
      `${got.rows.length} rows whole, ${partial.rows.length} with the last row truncated; `
      + "no pid-0 record invented");
  }

  /* ─ 1: A call is counted at its EXIT ───────────────────────────────────────────────────────── */
  {
    const CALLS = 40;
    const ring = new TraceRing();
    let t = 1000;
    for (let i = 0; i < CALLS; i += 1) {
      call(ring, { pid: 2 + (i % 3), nr: nrOf(i), t, us: 14 });
      t += 0.5;
    }
    const counter = mk();
    counter.feed(readWindow(ring));
    const c = counter.census();
    const total = counter.rows().reduce((n, r) => n + r.calls, 0);
    ok("every complete call is counted exactly once",
      total === CALLS && c.enters === CALLS && c.exits === CALLS && c.records === CALLS * 2,
      `${CALLS} calls issued; ${c.records} records, ${c.enters} enters, ${c.exits} exits, `
      + `${total} counted`);
    ok("no loss is reported over a window that lost nothing",
      c.missed === 0 && c.lostEnters === 0 && c.lostExits === 0 && c.mismatched === 0,
      `missed ${c.missed}, lostEnters ${c.lostEnters}, lostExits ${c.lostExits}, `
      + `mismatched ${c.mismatched}`);

    /* An in-flight call is NOT A completed one, which is clause 1's whole subject: An enter has no
     * Result, so counting it puts a call that may still fail into `FAIL%`'s denominator. */
    const parked = new TraceRing();
    parked.put(TR_ENTER, 7, nrOf(0), 0, 0, 0, 2000);
    const pc = mk();
    pc.feed(readWindow(parked));
    const prow = rowOf(pc, SYS_NAME[nrOf(0)]);
    ok("a call in flight is counted as in flight and NOT as a completed call",
      prow && prow.calls === 0 && prow.inflight === 1 && prow.timed === 0,
      prow ? `calls ${prow.calls}, inflight ${prow.inflight}, timed ${prow.timed}`
        : "no row for the parked call at all");
    ok("and its FAIL% is the unknown mark rather than 0.0 — a share of no calls",
      prow && M.fmtPct(prow.fails, prow.calls) === UNKNOWN,
      prow ? `FAIL% reads ${JSON.stringify(M.fmtPct(prow.fails, prow.calls))}` : "no row");

    /* A failure is counted at its own row and nowhere else. `r0 < 0` is `-errno`, so the test is a
     * Sign test and not a comparison with any particular number — the numbers here are WASI
     * preview1's and not Linux's (constraint 306), so a clause spelling one would be wrong over a
     * correct refusal. */
    const failing = new TraceRing();
    call(failing, { pid: 3, nr: nrOf(1), t: 3000, us: 9, r0: -20 });
    call(failing, { pid: 3, nr: nrOf(1), t: 3001, us: 9, r0: 0 });
    const fc = mk();
    fc.feed(readWindow(failing));
    const frow = rowOf(fc, SYS_NAME[nrOf(1)]);
    ok("a negative return is a failure and a non-negative one is not",
      frow && frow.calls === 2 && frow.fails === 1 && M.fmtPct(frow.fails, frow.calls) === "50.0",
      frow ? `calls ${frow.calls}, fails ${frow.fails}, FAIL% ${M.fmtPct(frow.fails, frow.calls)}`
        : "no row");
  }

  /* ── 2 and 3: A duration that cannot be measured is withheld ─────────────────────────────────
   * This is the pair the `naive-latency` and `zero-untimed` controls are aimed at, and they are two
   * clauses because they are two defects: Inventing a figure, and drawing an absent one as zero. */
  {
    const ring = lappedFixture(400);
    const got = readWindow(ring);
    const stats = ring.stats();
    const firstShown = stats.written - got.rows.length;
    ok("the lapped fixture's window really does begin with an exit",
      got.rows.length > 0 && got.rows[0].kind === "exit",
      `written ${stats.written}, shown ${got.rows.length}, first shown index ${firstShown}, `
      + `oldest row is an ${got.rows[0] ? got.rows[0].kind : "absent record"}`);

    const counter = mk();
    counter.feed(got);
    const c = counter.census();
    const rows = counter.rows();
    const calls = rows.reduce((n, r) => n + r.calls, 0);
    const timed = rows.reduce((n, r) => n + r.timed, 0);
    const untimed = rows.reduce((n, r) => n + r.untimed, 0);

    ok("an exit whose enter is outside the window is reported as a lost enter",
      c.lostEnters === 1,
      `${c.lostEnters} lost enter(s) over a window of ${got.rows.length} records`);
    /* The clause the control moves. Honestly: The orphan is counted as a call and has no duration,
     * So `timed` is one short of `calls`. Naively: It is given one, and the two agree — which is
     * exactly the reading that cannot be told from a correct one without this clause. */
    ok("the orphan's duration is WITHHELD, so TIMED is short of CALLS by exactly the orphans",
      timed === calls - c.lostEnters && untimed === c.lostEnters,
      `calls ${calls}, timed ${timed}, untimed ${untimed}, lost enters ${c.lostEnters}`);

    /* Every paired call's duration is the fixture's own, to the microsecond. A counter that paired
     * The wrong two records would still produce a plausible figure, so the assertion is on the
     * VALUE and not on the count. The fixture's calls are all 14 us, which makes a max over a row
     * exact rather than approximate. */
    const wrongMax = rows.filter((r) => r.timed > 0 && Math.abs(r.maxUs - 14) > 1e-6);
    ok("every paired duration is the one the fixture wrote",
      wrongMax.length === 0 && rows.some((r) => r.timed > 0),
      wrongMax.length
        ? `${wrongMax.length} row(s) with a max that is not 14 us: `
          + wrongMax.map((r) => `${r.name}=${r.maxUs}`).join(", ")
        : `${rows.filter((r) => r.timed > 0).length} row(s), every max 14.000 us`);

    /* 3: A row with nothing timed. Built from one record so there is no pairing at all, and the
     * Three latency cells are read through the program's own column functions — a clause that
     * formatted the figure itself would be asserting its own belief about the mark. */
    const lone = new TraceRing();
    lone.put(TR_ENTER, 11, nrOf(2), 0, 0, 0, 5000);
    const lc = mk();
    lc.feed(readWindow(lone));
    const lrow = rowOf(lc, SYS_NAME[nrOf(2)]);
    const cells = M.COLUMNS.filter((col) => ["LAT/ms", "us/CALL", "MAX/us"].includes(col.head))
      .map((col) => ({ head: col.head, text: col.of(lrow, fmt) }));
    const notMarked = cells.filter((cell) => cell.text !== UNKNOWN);
    ok("a latency cell with nothing timed draws the unknown mark and never a zero",
      lrow && lrow.timed === 0 && notMarked.length === 0,
      `timed ${lrow ? lrow.timed : "?"}; `
      + cells.map((cell) => `${cell.head}=${JSON.stringify(cell.text)}`).join(" "));

    /* A lone orphan EXIT, which is the narrowest form of the defect. Everything above it in this
     * Block mixes the orphan into a row with 300-odd honest calls, so the invented figure is
     * invisible in a max and nearly invisible in a mean. Here the orphan is the only call of its
     * name, so the row's slowest-call cell is the invented figure — and the honest reading of it is
     * the unknown mark. `MEASURED` below reports what the naive one puts there. */
    const solo = new TraceRing();
    solo.put(TR_EXIT, 13, nrOf(8), 0, 0, 11, 6000);
    const sc = mk();
    sc.feed(readWindow(solo));
    const srow = rowOf(sc, SYS_NAME[nrOf(8)]);
    const maxCell = M.COLUMNS.find((col) => col.head === "MAX/us");
    ok("a lone orphan exit's slowest-call cell is the unknown mark and not a figure",
      srow && srow.calls === 1 && srow.timed === 0 && maxCell.of(srow, fmt) === UNKNOWN,
      srow ? `calls ${srow.calls}, timed ${srow.timed}, `
        + `MAX/us reads ${JSON.stringify(maxCell.of(srow, fmt))}`
        : "no row for the orphan at all");

    /* And A measured zero is NOT the mark, which is the other direction and is what stops the test
     * Being `if (!v)`. A count of 0 is a legitimate reading and the commonest one in a quiet
     * table. */
    ok("a measured zero count still prints 0, so absent and empty stay two claims",
      M.fmtCount(0) === "0" && M.fmtCount(null) === UNKNOWN,
      `fmtCount(0) = ${JSON.stringify(M.fmtCount(0))}, `
      + `fmtCount(null) = ${JSON.stringify(M.fmtCount(null))}`);
  }

  /* ── 4: A call that straddles two readings ───────────────────────────────────────────────────
   * The claim nothing else in this system checks, and the reason the open map outlives a reading:
   * `/dev/trace` serves a window, so a call that enters in one reading and exits in the next has
   * its two records in two different windows. */
  {
    const ring = new TraceRing();
    const counter = mk();
    ring.put(TR_ENTER, 5, nrOf(3), 0, 0, 0, 7000);
    counter.feed(readWindow(ring));
    const mid = rowOf(counter, SYS_NAME[nrOf(3)]);
    ring.put(TR_EXIT, 5, nrOf(3), 0, 0, 11, 7000.5);
    counter.feed(readWindow(ring));
    const after = rowOf(counter, SYS_NAME[nrOf(3)]);
    const c = counter.census();
    ok("a call whose enter and exit are in different readings is still timed",
      mid && mid.inflight === 1 && mid.calls === 0
      && after && after.calls === 1 && after.timed === 1
      && Math.abs(after.maxUs - 500) < 1e-6 && c.lostEnters === 0,
      mid && after
        ? `after reading 1: inflight ${mid.inflight}, calls ${mid.calls}; `
          + `after reading 2: calls ${after.calls}, timed ${after.timed}, `
          + `max ${after.maxUs} us, lost enters ${c.lostEnters}`
        : "the row was absent in one of the two readings");

    /* And A record is never folded twice. The join is `seq`, so re-reading an unchanged window must
     * Contribute nothing — a counter that re-folded would double every figure once a second. */
    const before = counter.census().records;
    const again = counter.feed(readWindow(ring));
    ok("re-reading an unchanged window folds nothing in",
      again.folded === 0 && counter.census().records === before,
      `${before} records before, ${counter.census().records} after a second identical reading `
      + `(${again.folded} folded)`);
  }

  /* ─ 5: A lost EXIT ─────────────────────────────────────────────────────────────────────────── */
  {
    /* Two enters for one PID with no EXIT between them. Under this kernel a process is parked in
     * The one call it issued (`src/libos/syscall.mjs`), so the first call's exit record is gone —
     * and only a PID-keyed open map can say so. `--pair-by-nr` is the world where it cannot, and
     * the two enters must name different calls for the control to have anything to do: With one
     * name the `(pid, nr)` key collides too. */
    const ring = new TraceRing();
    ring.put(TR_ENTER, 4, nrOf(4), 0, 0, 0, 9000);
    ring.put(TR_ENTER, 4, nrOf(5), 0, 0, 0, 9001);
    ring.put(TR_EXIT, 4, nrOf(5), 0, 0, 11, 9001.2);
    const counter = mk();
    counter.feed(readWindow(ring));
    const c = counter.census();
    ok("a second enter over an open one is reported as a lost exit",
      c.lostExits === 1,
      `${c.lostExits} lost exit(s) over two enters and one exit for one pid`);

    /* An EXIT whose open enter names A different call is A mismatch, and its duration is withheld.
     * Counted apart from the other two losses, so "the pairing is sound" is a reading of three
     * zeros rather than of one. */
    const odd = new TraceRing();
    odd.put(TR_ENTER, 6, nrOf(4), 0, 0, 0, 9100);
    odd.put(TR_EXIT, 6, nrOf(5), 0, 0, 11, 9100.4);
    const oc = mk();
    oc.feed(readWindow(odd));
    const ocen = oc.census();
    const orow = rowOf(oc, SYS_NAME[nrOf(5)]);
    ok("an exit that does not match its open enter is a mismatch with no duration",
      ocen.mismatched === 1 && orow && orow.calls === 1 && orow.timed === 0,
      `mismatched ${ocen.mismatched}, lostEnters ${ocen.lostEnters}, `
      + `the exit's row: calls ${orow ? orow.calls : "?"}, timed ${orow ? orow.timed : "?"}`);
  }

  /* ─ 6: The gap the ring cannot SEE ─────────────────────────────────────────────────────────── */
  {
    const ring = new TraceRing();
    const counter = mk();
    call(ring, { pid: 2, nr: nrOf(0), t: 1000, us: 14 });
    counter.feed(readWindow(ring));
    const seenFirst = counter.census().records;
    /* More records than the window is wide, in one go. The ring holds 524,288 so it drops nothing;
     * What is lost is lost to the reader, which is the whole point of the figure. */
    const burst = TRACE_RENDER_LIMIT + 107;
    let t = 2000;
    for (let i = 0; i < Math.ceil(burst / 2); i += 1) {
      call(ring, { pid: 2 + (i % 3), nr: nrOf(i), t, us: 14 });
      t += 0.5;
    }
    counter.feed(readWindow(ring));
    const c = counter.census();
    const stats = ring.stats();
    ok("records the reader never asked for are counted as missed, with the ring dropping nothing",
      c.missed > 0 && stats.dropped === 0,
      `ring dropped ${stats.dropped} of ${stats.written} written; this reader missed ${c.missed} `
      + `and holds ${c.records} (${seenFirst} after the first reading)`);
    /* The arithmetic is exact and is asserted as such: Everything written, less what this reader
     * Counted, less what is still inside the current window, is what fell between the two
     * readings. A clause that only required `missed > 0` would pass over a counter that guessed. */
    const window = readWindow(ring).rows.length;
    ok("and the figure is exactly the records between the two readings",
      c.missed === stats.written - seenFirst - window,
      `written ${stats.written} - seen-first ${seenFirst} - window ${window} = `
      + `${stats.written - seenFirst - window}; counter says ${c.missed}`);
    ok("coverage is published below 100% rather than clamped to it",
      c.records < stats.written && M.fmtPct(c.records, stats.written) !== "100",
      `${c.records} of ${stats.written} records = `
      + `${M.fmtPct(c.records, stats.written)}% coverage`);
  }

  /* ─ `z` zeroes this table and NOT the kernel's counters ────────────────────────────────────── */
  {
    const ring = new TraceRing();
    let t = 1000;
    for (let i = 0; i < 20; i += 1) {
      call(ring, { pid: 2, nr: nrOf(i), t, us: 14 });
      t += 0.5;
    }
    const counter = mk();
    counter.feed(readWindow(ring));
    counter.zero();
    const afterZero = counter.census();
    /* The window has NOT moved, so a counter that forgot `seenSeq` would re-fold every record it
     * Had just cleared and charge each call twice. */
    const refold = counter.feed(readWindow(ring));
    const c = counter.census();
    ok("`z` clears this table and does not re-count the window it has already seen",
      afterZero.records === 0 && afterZero.names === 0 && refold.folded === 0 && c.records === 0,
      `after zero: ${afterZero.records} records, ${afterZero.names} names; `
      + `a re-read folded ${refold.folded}`);
    ok("and the ring's own counters are untouched by it",
      ring.stats().written === 40 && ring.stats().dropped === 0,
      `the ring still reports ${ring.stats().written} written, ${ring.stats().dropped} dropped`);
  }

  /* ─ the observer's own share, and taking it out ────────────────────────────────────────────── */
  {
    const SELF = 42;
    const ring = new TraceRing();
    let t = 1000;
    for (let i = 0; i < 10; i += 1) {
      call(ring, { pid: SELF, nr: nrOf(0), t, us: 100 });
      t += 0.5;
    }
    for (let i = 0; i < 5; i += 1) {
      call(ring, { pid: 3, nr: nrOf(0), t, us: 10 });
      t += 0.5;
    }
    const counter = mk({ selfPid: SELF });
    counter.feed(readWindow(ring));
    const c = counter.census();
    const all = rowOf(counter, SYS_NAME[nrOf(0)]);
    const other = rowOf(counter, SYS_NAME[nrOf(0)], { excludeSelf: true });
    ok("the observer's own share of the records is a published figure",
      c.mine === 20 && Math.abs(c.minePct - (20 / 30) * 100) < 1e-9,
      `${c.mine} of ${c.records} records are pid ${SELF}'s = ${c.minePct.toFixed(1)}%`);
    /* `MAX/us` is the cell that proves the tallies are kept separately rather than subtracted. A
     * View that subtracted the observer's figures from the totals would be right about four columns
     * and silently wrong about this one: 100 us is the observer's own worst call, and the other
     * process's worst is 10. */
    ok("excluding the observer gives the OTHER processes' max, which no subtraction could",
      all && other && all.calls === 15 && other.calls === 5
      && Math.abs(all.maxUs - 100) < 1e-6 && Math.abs(other.maxUs - 10) < 1e-6,
      all && other
        ? `all: ${all.calls} calls, max ${all.maxUs} us; `
          + `excluding pid ${SELF}: ${other.calls} calls, max ${other.maxUs} us`
        : "a row was absent from one of the two tables");
    /* A row whose only calls were the observer's is dropped and NOT drawn as zeros: A row reading
     * `0 calls` in a table of calls made claims the kernel was asked for something it was not. */
    const mineOnly = new TraceRing();
    call(mineOnly, { pid: SELF, nr: nrOf(6), t: 1000, us: 14 });
    const mc = mk({ selfPid: SELF });
    mc.feed(readWindow(mineOnly));
    ok("a call only the observer ever made leaves the table when the observer does",
      mc.rows().length === 1 && mc.rows({ excludeSelf: true }).length === 0,
      `${mc.rows().length} row(s) counting everything, `
      + `${mc.rows({ excludeSelf: true }).length} excluding the observer`);
  }

  /* ─ the parked figure is A floor, or it is nothing ─────────────────────────────────────────── */
  {
    const ring = new TraceRing();
    ring.put(TR_ENTER, 8, nrOf(7), 0, 0, 0, 10000);
    call(ring, { pid: 9, nr: nrOf(1), t: 10001, us: 14 });
    const counter = mk();
    counter.feed(readWindow(ring));
    const open = counter.openCalls();
    const newestT = counter.census().newestT;
    const since = M.parkedSince(open, newestT, 8, nrOf(7));
    /* The figure is against the newest record in the trace and nothing else. The newest record here
     * Is pid 9's exit at 10001.014, so the floor is 1014 us — a real duration in the kernel's
     * clock, which is the only clock both stamps are in (`src/kernel/trace.mjs` `TR_TIME`). */
    ok("a parked process's figure is measured against the newest trace record, in the kernel's "
      + "own clock",
      since !== null && Math.abs(since - 1014) < 1e-6,
      `newest record at ${newestT}, the enter at 10000, floor ${since} us`);
    ok("and it is WITHHELD when /proc names a different call than the open record does",
      M.parkedSince(open, newestT, 8, nrOf(6)) === null
      && M.parkedSince(open, newestT, 77, nrOf(7)) === null
      && M.parkedSince(open, newestT, 8, -1) === null,
      "a disagreeing nr, an unknown pid and a pid that is not parked all answer null");
  }

  /* ─ 7: The man page is an interface (constraint 380) ───────────────────────────────────────── */
  {
    const src = fs.readFileSync("src/bin/syscount.mjs", "utf8");
    const doc = fs.existsSync("src/doc/syscount.txt")
      ? fs.readFileSync("src/doc/syscount.txt", "utf8") : null;
    const manifest = fs.readFileSync("src/kernel/providerfs.mjs", "utf8");
    const desktop = fs.readFileSync("src/bin/desktop.mjs", "utf8");

    ok("the program is installed in /usr/bin and its page in /usr/doc",
      /name: "bin\/syscount", path: "src\/bin\/syscount\.mjs"/.test(manifest)
      && /name: "doc\/syscount\.txt", path: "src\/doc\/syscount\.txt"/.test(manifest),
      "both `USR_ENTRIES` rows present; a program with no row is not in the OS and a page with no "
      + "row answers ENOENT to `man`");
    ok("and it is in `OPENS_OWN_WINDOW`, so the start menu opens it rather than a terminal",
      /OPENS_OWN_WINDOW[^)]*"syscount"/s.test(desktop),
      "src/bin/desktop.mjs lists it; a program that draws its own window and is not listed runs "
      + "inside a terminal and draws over the window it just opened");

    if (doc === null) {
      ok("the man page exists", false, "src/doc/syscount.txt is not on disk");
    } else {
      /* The `KEYS` block, read with `scripts/check.py`'s own predicates — mirrored here rather than
       * Imported, because that file is Python. `_DOC_ROW_OPENER` is a line indented two spaces and
       * `_DOC_KEY_ROW` requires two or more spaces between the label and its gloss
       * (`scripts/check.py:15037`). The point of the copy is that a bad row fails here, in a
       * second,
       * rather than as an `Unmeasurable` in a browser sweep. */
      const cut = doc.indexOf("\nKEYS\n");
      const block = cut < 0 ? "" : doc.slice(cut + 6);
      const openers = block.split("\n").filter((line) => /^ {2}\S/.test(line));
      const parsed = openers.map((line) => /^ {2}(\S.*?)\s{2,}(\S.*)$/.exec(line));
      const dropped = openers.filter((line, i) => parsed[i] === null);
      ok("the page carries a KEYS block every row of which `check.py`'s predicate can read",
        cut >= 0 && openers.length > 0 && dropped.length === 0,
        cut < 0 ? "no `KEYS` heading, so `_landing_docs` would refuse the page"
          : `${openers.length} row(s), ${dropped.length} unreadable`
            + (dropped.length ? `: ${JSON.stringify(dropped[0])}` : ""));

      /* Every single-letter key the program binds is documented, and every single-letter row is
       * Bound. Derived from the source in both directions, which is 380's rule: A key drawn for a
       * reader to press must be derived from what it names or asserted against it, and the three
       * sightings in that entry are all a string nobody checked. */
      const labels = parsed.filter(Boolean).map((p) => p[1]);
      const bound = [...src.matchAll(/text === "(.)"/g)].map((m2) => m2[1]);
      const documented = labels.filter((l) => l.length === 1);
      const undocumented = bound.filter((k) => !labels.includes(k));
      const unbound = documented.filter((k) => !bound.includes(k));
      ok("every letter key the program binds has a row, and every letter row is bound",
        bound.length > 0 && undocumented.length === 0 && unbound.length === 0,
        `bound: ${bound.join(" ")}; documented: ${documented.join(" ")}`
        + (undocumented.length ? `; UNDOCUMENTED: ${undocumented.join(" ")}` : "")
        + (unbound.length ? `; documented but NOT bound: ${unbound.join(" ")}` : ""));

      /* The keysym rows, through A map this probe declares and which MUST cover every `WKEY_` the
       * Program binds. A map with a hole would silently skip a binding, so the clause fails on an
       * uncovered name rather than passing over it. */
      const KEYSYM_ROW = { UP: "arrows", DOWN: "arrows", HOME: "home", END: "end" };
      const syms = [...new Set([...src.matchAll(/sym === WKEY_(\w+)/g)].map((m2) => m2[1]))];
      const uncovered = syms.filter((s) => !KEYSYM_ROW[s]);
      const wantRows = [...new Set(syms.map((s) => KEYSYM_ROW[s]).filter(Boolean))];
      const missingRows = wantRows.filter((r) => !labels.includes(r));
      ok("every keysym the program binds is covered by this probe's map and has a row",
        syms.length > 0 && uncovered.length === 0 && missingRows.length === 0,
        `binds ${syms.join(" ")}; rows wanted ${wantRows.join(" ")}`
        + (uncovered.length ? `; NOT in this probe's MAP: ${uncovered.join(" ")}` : "")
        + (missingRows.length ? `; missing rows: ${missingRows.join(" ")}` : ""));

      /* Every path the page names MUST resolve. `/usr/...` against the mount manifest, `/dev/...`
       * Against `src/kernel/devfs.mjs`' own rows, `/proc/...` against `src/kernel/procfs.mjs`'.
       * Constraint 380's first sighting was a lesson inviting a reader to `cat` a path with no
       * row. */
      const devfs = fs.readFileSync("src/kernel/devfs.mjs", "utf8");
      const procfs = fs.readFileSync("src/kernel/procfs.mjs", "utf8");
      const bad = [];
      for (const m2 of doc.matchAll(/\/usr\/[\w./-]*[\w]/g)) {
        if (!manifest.includes(`name: "${m2[0].slice("/usr/".length)}"`)) bad.push(m2[0]);
      }
      for (const m2 of doc.matchAll(/\/dev\/([\w.-]+)/g)) {
        if (!new RegExp(`\\b${m2[1]}:\\s*\\{`).test(devfs)) bad.push(m2[0]);
      }
      for (const m2 of doc.matchAll(/\/proc\/(?:<pid>\/)?([\w.-]+)/g)) {
        if (!new RegExp(`["\`]?\\b${m2[1]}\\b`).test(procfs)) bad.push(m2[0]);
      }
      ok("every path the page names is a row some kernel filesystem actually serves",
        bad.length === 0,
        bad.length ? `unresolvable: ${[...new Set(bad)].join(", ")}`
          : "every /usr, /dev and /proc path in the page resolves to a row in the tree");

      /* And every section of the page that another file sends a reader to must exist in it. The
       * same rule one level up: a `§NAME` citation is a reader-facing string, and renaming a
       * heading leaves it pointing at nothing with no symptom anywhere. Measured while writing
       * this: the program's header cited a section that had been cut in a wording pass, and
       * `scripts/check_links.py` could not see it — that gate resolves a PATH and stops. */
      const headings = new Set(doc.split("\n")
        .filter((line) => /^[A-Z][A-Z ,'-]*$/.test(line.trimEnd()) && line === line.trimStart())
        .map((line) => line.trimEnd()));
      const cites = [];
      for (const where of ["src/bin/syscount.mjs", "src/kernel/providerfs.mjs"]) {
        const text = fs.readFileSync(where, "utf8");
        for (const m2 of text.matchAll(/syscount\.(?:mjs|txt)`?\s*§([A-Z][A-Za-z ]*?)[.,)\s]/g)) {
          cites.push({ where, name: m2[1].trim() });
        }
      }
      const stale = cites.filter((c) => !headings.has(c.name));
      ok("every `§` citation of this page names a heading the page actually has",
        cites.length > 0 && stale.length === 0,
        `${cites.length} citation(s) across ${new Set(cites.map((c) => c.where)).size} file(s); `
        + `the page has ${headings.size} heading(s): ${[...headings].join(", ")}`
        + (stale.length ? `; STALE: ${stale.map((c) => `${c.where} -> ${c.name}`).join(", ")}`
          : ""));

      /* The page MUST say what `LAT` is NOT. The one misreading that would make this window
       * Dangerous is taking a latency for kernel service time, and the program's own header says
       * the two must never be read as one — so the page carries the distinction or the program
       * draws an unexplained figure. */
      ok("the page distinguishes latency from kernel service time by name",
        /kernelms/.test(doc) && /KRNL%/.test(doc),
        "the page names `/proc/<pid>/status`' kernelms and `top`'s KRNL% beside its own LAT");
    }
  }

  /* ─ the op budget: The one draw-path fact A node probe can reach ───────────────────────────── */
  {
    /* Built from this probe's own arithmetic and NOT from the program's, which is
     * `bench/m32-strace/probe.mjs`'s rule for `TRACE_ROW_MAX`: Importing the constant would make
     * the clause an assertion over itself. The program's `ROWS_CAP` must be no larger than what
     * fits.
     *
     * A batch over `DL_MAX_OPS` does NOT error, the window goes blank — the kernel refuses a batch
     * whose `DL_TEXT` header is parted from its data records (constraint 293), and the refusal
     * takes the whole batch. */
    const perRow = M.COLUMNS.reduce((n, c) => n + textOpCount(c.max), 0) + 1;
    const fits = Math.floor((DL_MAX_OPS - M.CHROME_OPS) / perRow) - 1;
    ok("a full viewport of rows fits one display-list batch",
      M.OPS_PER_ROW >= perRow && M.ROWS_CAP <= fits && M.ROWS_CAP >= M.ROWS_WANTED,
      `this probe prices ${perRow} ops/row and ${fits} rows; the program says `
      + `${M.OPS_PER_ROW} ops/row and caps at ${M.ROWS_CAP}, wanting ${M.ROWS_WANTED}`);

    /* The columns MUST NOT overlap at their widest, priced with this probe's own mono arithmetic.
     * The renderer does not clip a text run — `DLT_ELLIPSIS` is declared in the ABI and not
     * implemented (`src/bin/strace.mjs`'s `clipTo` carries the measurement) — so an overlap is two
     * figures drawn over each other and a reader who can read neither. */
    const right = M.tableRightFor(M.GRID_W);
    const size = M.TEXT_PX - 1;
    const spans = M.COLUMNS.map((c) => {
      const w = c.max * size * MONO_ADVANCE_PER_PX;
      const at = M.colX(c, right);
      return { head: c.head, lo: c.right ? at - w : at, hi: c.right ? at : at + w };
    }).sort((a, b) => a.lo - b.lo);
    const clashes = spans.filter((s, i) => i > 0 && s.lo < spans[i - 1].hi);
    const gaps = spans.slice(1).map((s, i) => s.lo - spans[i].hi);
    ok("no two columns overlap at their declared widest, at the design width",
      clashes.length === 0,
      clashes.length
        ? clashes.map((s) => `${s.head} starts at ${s.lo.toFixed(1)}`).join(", ")
        : `${spans.length} columns over ${right} CSS px; tightest gap `
          + `${Math.min(...gaps).toFixed(2)} CSS px`);

    /* And `rowAt` is the declared inverse of `rowTopAt`, at a scroll offset that is not zero —
     * Which is where a driver that assumed 0 aims at the wrong row. */
    const bad = [];
    for (const scroll of [0, 7, 18, 100.5]) {
      for (let i = 0; i < 12; i += 1) {
        const got = M.rowAt(M.rowMidAt(i, scroll), scroll);
        if (got !== i) bad.push(`row ${i} at scroll ${scroll} read back as ${got}`);
      }
    }
    ok("`rowAt` is the declared inverse of `rowTopAt` at every offset tried",
      bad.length === 0, bad.length ? bad.slice(0, 3).join("; ") : "48 of 48 round-tripped");

    /* The sorts' lit column MUST NAME A column. The program asserts this at module load; this
     * Clause is here because a `selfTest` nobody runs is a guard nobody has seen, and importing the
     * module above is what runs it. */
    const heads = new Set(M.COLUMNS.map((c) => c.head));
    const strays = M.SORTS.filter((s) => !heads.has(s.head));
    ok("every sort order lights exactly one column that exists",
      M.SORTS.length > 0 && strays.length === 0,
      strays.length ? `strays: ${strays.map((s) => `${s.id}->${s.head}`).join(", ")}`
        : `${M.SORTS.length} orders: `
          + M.SORTS.map((s) => `${s.label} lights ${s.head}`).join(", "));
  }

  return out;
}

/* ── the controls, each declaring the subset it moves ──────────────────────────────────────────
 * `moves` is the clause names this world must turn red, exactly. Everything else must stay green —
 * A control that moved the whole suite would verify nothing about the mechanism it names. */
const CONTROLS = [
  {
    name: "naive-latency",
    opts: { naiveLatency: true },
    why: "an exit whose enter was never seen is dated from the oldest record of the reading, which "
      + "is what a reader writes first. Constraints 353/354's defect: the invented figure reads as "
      + "an instantaneous call rather than as a call nobody measured.",
    /* Three clauses and NOT one, and the set was corrected by this machinery rather than by
     * Reading. The first declaration named two, one of which does NOT move and one of which it had
     * missed — "every paired duration is the one the fixture wrote" holds under the naive reading,
     * because the orphan at the window's edge is the oldest fresh record, so its invented duration
     * is 0.0 us and a row's max over 300 honest 14 us calls is unchanged. That is constraint 353's
     * measurement arriving as a control's own output. */
    moves: [
      "the orphan's duration is WITHHELD, so TIMED is short of CALLS by exactly the orphans",
      "an exit that does not match its open enter is a mismatch with no duration",
      "a lone orphan exit's slowest-call cell is the unknown mark and not a figure",
    ],
  },
  {
    name: "zero-untimed",
    opts: { zeroUntimed: true },
    why: "a latency cell with no timed call in it draws `0.0` instead of the unknown mark, so "
      + "'not measured' and 'instantaneous' become one claim in the column a reader ranks by.",
    moves: [
      "a latency cell with nothing timed draws the unknown mark and never a zero",
      "a lone orphan exit's slowest-call cell is the unknown mark and not a figure",
    ],
  },
  {
    name: "pair-by-nr",
    opts: { pairByNr: true },
    why: "the open map is keyed by `(pid, nr)` — `src/bin/strace.mjs`' join — which stores a "
      + "second enter beside the first and so cannot see that an exit record went missing.",
    /* The mismatch clause moves too, and it is a second fact about the same key rather than a
     * Side-effect: Under `(pid, nr)` an exit that does not match its process's open enter is
     * reported as a lost enter, because the key it looks up was never opened. The loss is still
     * counted — it is counted as the wrong kind of loss, which is a less precise story told with
     * the same confidence. */
    moves: [
      "a second enter over an open one is reported as a lost exit",
      "an exit that does not match its open enter is a mismatch with no duration",
    ],
  },
];

/* ── Report ──────────────────────────────────────────────────────────────────────────────────── */
const base = runClauses();
for (const c of base) console.log(`${c.pass ? "ok  " : "FAIL"}  ${c.name}\n        ${c.detail}`);
const passed = base.filter((c) => c.pass).length;
console.log(`\n${passed} of ${base.length} clauses`);
console.log("NOT scored here: `syscount --no-census`, which omits a figure from a drawn BAND. "
  + "`paint` is inside `run` and needs a window, a surface and an event queue, so it is owed a "
  + "browser run.");

/* ── the measurement constraint 353 cites, taken here rather than quoted ──────────────────────
 * What the naive reading actually puts in the cell the honest one leaves blank. It is printed as a
 * figure and not asserted as a clause, because the clause's subject is the withholding; this is the
 * number that says why withholding matters. A lone orphan exit is the narrowest fixture that
 * isolates it: One record, one row, so the row's slowest-call cell is the invented duration. */
{
  const solo = new TraceRing();
  solo.put(TR_EXIT, 13, nrOf(8), 0, 0, 11, 6000);
  const name = SYS_NAME[nrOf(8)];
  const maxCell = M.COLUMNS.find((col) => col.head === "MAX/us");
  const read = (opts) => {
    const counter = M.makeCounter(opts);
    counter.feed(readWindow(solo));
    return counter.rows().find((r) => r.name === name);
  };
  const honest = read({});
  const naive = read({ naiveLatency: true });
  console.log(`\nMEASURED: one orphan exit, alone in its row. Honest: MAX/us reads `
    + `${JSON.stringify(maxCell.of(honest, {}))}, timed ${honest.timed} of ${honest.calls}. `
    + `Naive: ${JSON.stringify(maxCell.of(naive, {}))}, timed ${naive.timed} of ${naive.calls} `
    + "— an instantaneous call, which is the reading constraint 353 names.");
}

let controlProblem = false;
if (CONTROL) {
  for (const control of CONTROLS) {
    const got = runClauses(control.opts);
    const byName = new Map(got.map((c) => [c.name, c]));
    const red = got.filter((c) => !c.pass).map((c) => c.name);
    const unexpected = red.filter((n) => !control.moves.includes(n));
    const unmoved = control.moves.filter((n) => byName.get(n) && byName.get(n).pass);
    const unknown = control.moves.filter((n) => !byName.has(n));
    /* A clause that was already red in the base run cannot be evidence about A control, so the
     * Comparison is against the base reading and not against "it is green now". */
    const wasRed = base.filter((c) => !c.pass).map((c) => c.name);
    const okHere = !unexpected.filter((n) => !wasRed.includes(n)).length
      && !unmoved.length && !unknown.length;
    if (!okHere) controlProblem = true;
    console.log(`\ncontrol ${control.name}: ${okHere ? "ok" : "REFUSES"}`);
    console.log(`  ${control.why}`);
    console.log(`  declared to move ${control.moves.length}, moved ${red.length}: `
      + `${red.join(" | ") || "nothing"}`);
    console.log(`  held intact: ${got.length - red.length} of ${got.length}`);
    if (unknown.length) console.log(`  names no such clause: ${unknown.join(" | ")}`);
    if (unmoved.length) console.log(`  declared and did NOT move: ${unmoved.join(" | ")}`);
    if (unexpected.length) console.log(`  moved and was NOT declared: ${unexpected.join(" | ")}`);
  }
}

process.exit(passed === base.length && !controlProblem ? 0 : 1);
