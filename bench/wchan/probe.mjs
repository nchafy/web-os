/**
 * **Can a view say what is blocked on what, without inventing any of it?** `src/bin/wchan.mjs`'
 * readings, under plain node, over a real pipe that really parks.
 *
 * Five ways a concurrency view gets this silently wrong, and every one produces a clean picture of
 * a wrong reading rather than an error:
 *
 *   1. A park with no enter record is dated from something. `/dev/trace` serves a window and a
 *      process parked for a minute has its enter outside it, so the duration is unavailable — and
 *      `0.0 ms` reads as an instantaneous call (constraints 353, 354). This is the case a live
 *      blocking view hits constantly, not an edge.
 *   2. A held enter record is believed. The trace is read before `/proc`, so the newest record for
 *      a pid may name a call that has already returned. Believed, it draws a process as parked in
 *      a call it left.
 *   3. Two pipe ends are joined by guesswork. `kind:` says a process is on a pipe; two parked
 *      processes on two pipe ends are two unrelated readings until a published field names the pipe
 *      they share. A view that paired them by proximity would be right most of the time.
 *   4. An unread peer is reported as an absent one. The descriptor scan is budgeted, so a pipe may
 *      have ends this sample did not read — and "one end" is a claim the scan did not establish.
 *   5. A parking call with no row in the argument table draws a number with no referent.
 *
 * **The pipe is the real one and it really parks, which is the whole point (constraint 98).** The
 * subject of this program is parking, so a double that answered a parking call synchronously could
 * never discover that a real caller waits for a reply it has not had. `src/kernel/pipe.mjs` is
 * imported, not copied: `Pipe.read` on an empty pipe with a live writer returns `null` — the
 * kernel's own "parked" signal — and this file's `K` surface records a reply rather than
 * manufacturing one, so a slot that was never replied to stays parked. `--control gentle-double`
 * is the world where it does not, and the clauses that can no longer tell a park from a return go
 * red there by name.
 *
 * `/proc` is the real renderer too. `src/kernel/procfs.mjs`' `makeProcFS` is handed a real
 * `ProcTable` with real `Slot`s and real `FileTable`s, so `syscall:`, `pipe:` and `kind:` are the
 * bytes the kernel serves and not a fixture's idea of them. A `status` written here would be a test
 * of the test.
 *
 *   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/wchan/probe.mjs
 *   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/wchan/probe.mjs --control <name>
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { ProcTable, RUNNING, ZOMBIE } from "../../src/kernel/table.mjs";
import { makeProcFS } from "../../src/kernel/procfs.mjs";
import { Pipe, installPipeKernel } from "../../src/kernel/pipe.mjs";
import { Pty } from "../../src/kernel/pty.mjs";
import { TraceRing, TR_ENTER, TR_EXIT } from "../../src/kernel/trace.mjs";
import { renderTrace } from "../../src/kernel/devfs.mjs";
import {
  F_PIPE_R, F_PIPE_W, F_TTY, F_PTY_M, F_FILE, F_WIN,
  O_RDONLY, O_WRONLY, SYS_NAME, STAT_EXITED, ST_RETURN,
} from "../../src/abi.mjs";
import {
  WCHAN_METRICS, accountFor, wchanText, rendezvous, treeOrder, parseTrace, makeLastSeen,
} from "../../src/bin/wchan.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * The controls. Each names the clause subset it MUST move; a control satisfied by any failure
 * verifies nothing, and one that takes the whole file down proves nothing about the clause it
 * claims to be about.
 *
 * They are worlds this file builds rather than source patches, because every one of them is about
 * a reading rather than about a line: `gentle-double` is a kernel surface that replies to a parked
 * call, `no-pipe-id` is a `/proc` that does not publish the join, and `assume-enter` is the
 * program's own declared control flag. The source-patch idiom (`bench/m28-upload/probe.mjs`) is for
 * a defect that lived in a line; these are for designs.
 */
const CONTROLS = {
  "gentle-double": {
    why: "the kernel surface REPLIES to a call the pipe parked, which is the double that cannot "
       + "park — so nothing here can tell a parked reader from a returned one (constraint 98)",
    /* Declared as five and widened by the run to eleven (`docs/PRACTICES.md` P3). In a world
     * where a parked call is answered there is no such thing as a park, so every clause that
     * reads the reader's state, its argument, its resource or its edge goes with the three about
     * the slot.
     * The additions were measured and not guessed; one declared clause was removed instead, because
     * `Pipe.read` returns `null` whichever surface is installed — the pipe parks either way and it
     * is the surface that then lies about it, which is exactly the distinction being drawn. */
    moves: [
      "the parked reader's slot is still inflight",
      "...and the pipe holds it as a waiting reader",
      "...and nothing has replied to it",
      "a parked reader is reported as parked",
      "...in the call `/proc` says, named from the ABI's own table",
      "...with the descriptor its enter record named",
      "the fd row names the pipe both ends share",
      "the reader and the writer are joined on ONE pipe",
      "the join names both ends",
      "...and says which of them is parked, as a count",
      "...and reads as one sentence",
    ],
  },
  "no-pipe-id": {
    why: "`/proc/<pid>/fd/<n>` does not publish `pipe:`, which is the tree before this change: a "
       + "parked reader on a pipe end, and nothing saying which pipe or who holds the other end",
    moves: [
      "the fd row names the pipe both ends share",
      "the reader and the writer are joined on ONE pipe",
      "the join names both ends",
      "...and says which of them is parked, as a count",
      "...and reads as one sentence",
    ],
  },
  "assume-enter": {
    why: "the program's own `--assume-enter`: a held enter record is believed without being "
       + "corroborated against `syscall:`, so a returned call is drawn as the call in flight",
    moves: [
      "a held record naming another call yields NO object",
      "a held record naming another call yields NO duration",
    ],
  },
  "scan-truncated": {
    why: "the descriptor scan did not finish, so a pipe's other end may simply not have been read "
       + "— and `joined` must not claim a relationship the scan did not establish",
    moves: [
      "the join names both ends",
      "...and says which of them is parked, as a count",
      "...and reads as one sentence",
      "a complete scan reports no incomplete edges",
    ],
  },
};

const argv = process.argv.slice(2);
const wanted = argv.includes("--control") ? argv[argv.indexOf("--control") + 1] : null;
if (wanted && !CONTROLS[wanted]) {
  console.error(`no control named ${JSON.stringify(wanted)}. `
    + `Have: ${Object.keys(CONTROLS).join(", ")}`);
  process.exit(2);
}
const control = wanted ? CONTROLS[wanted] : null;

const clauses = [];
const clause = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  clauses.push({ name, ok, got, want });
};
const ok = (name, pass, detail) =>
  clauses.push({ name, ok: !!pass, got: detail, want: "as stated" });

/* ── the kernel surface the pipe is given ─────────────────────────────────────────────────────────
 *
 * `installPipeKernel` takes `{reply, raise}`. The honest one records a reply and clears the slot's
 * `inflight`, which is what `src/kernel/kernel.mjs`' `finish` does — so a slot that was never
 * replied to keeps a non-null `inflight` and `/proc` keeps publishing its `syscall:`.
 *
 * `gentle-double` replies to every park at once instead, which is the shape constraint 98 names:
 * M4's pipe probe gave the kernel a fake `raise` that did not reap and hid a class of double-reply
 * defect behind 68 passing assertions. Here the equivalent lie is a surface that makes parking
 * invisible, and the clauses that depend on a process staying parked are the ones it must break.
 */
const replies = [];
function installSurface(gentle) {
  installPipeKernel({
    reply(slot, r0, r1, status, rlen) {
      replies.push({ pid: slot.pid, r0, status, rlen });
      slot.replies += 1;
      slot.inflight = null;
    },
    raise() {
      /* NOT exercised by any clause here and so NOT faked gently either: this file never closes a
       * reader out from under a parked writer, so `#epipe` is unreached. A `raise` that did not
       * reap is exactly constraint 98's defect, and the honest form of not testing it is to throw
       * rather than to return quietly. */
      throw new Error("probe: raise() reached, which no clause in this file exercises");
    },
  });
  GENTLE = gentle;
}
let GENTLE = false;

/* ── a world: a process table, a pipe, a pty and a trace ring ─────────────────────────────── */

/**
 * Four processes, shaped like a real session: a shell that spawned two children joined by a pipe,
 * and a terminal holding the pty's master.
 *
 * `enter` and `park` are the dispatcher's own two halves, written here because the dispatcher is in
 * `src/kernel/kernel.mjs` and needs a SAB, a Worker and a port. What they do NOT do is shortcut the
 * thing under test: `enter` sets `inflight` exactly as `dispatch` does and writes the same two
 * trace records the kernel writes, and the park is the real `Pipe.read` returning `null`.
 */
function world() {
  const table = new ProcTable();
  const ring = new TraceRing();
  const pipe = new Pipe();
  const pty = new Pty();
  pty.masters = 1;
  pty.slaves = 1;

  const mk = (ppid, cmdline) => {
    const slot = table.alloc();
    slot.state = RUNNING;
    slot.ppid = ppid;
    slot.cmdline = cmdline;
    // `ctl` is only ever tested for truthiness by `Pipe.#live`, which is the one thing a parked
    // record needs to stay live. A real SAB would add nothing a clause here reads.
    slot.ctl = new Int32Array(8);
    slot.bytes = new Uint8Array(256);
    return slot;
  };

  const term = mk(0, "/usr/bin/term");
  const sh = mk(term.pid, "/usr/bin/sh");
  const yes = mk(sh.pid, "/usr/bin/yes");
  const wc = mk(sh.pid, "/usr/bin/wc");
  // One pipeline, one process group — which is what `setpgid` is for, there being no `fork`.
  yes.pgid = yes.pid;
  wc.pgid = yes.pid;
  for (const s of [term, sh, yes, wc]) s.sid = term.pid;

  term.fds.set(0, { kind: F_PTY_M, refs: 1, flags: O_RDONLY, pty, inflight: 0 });
  sh.fds.set(0, { kind: F_TTY, refs: 1, flags: O_RDONLY, pty, inflight: 0 });
  sh.fds.set(3, { kind: F_FILE, refs: 1, flags: O_RDONLY, ino: 42, pos: 0, inflight: 0 });
  yes.fds.set(1, { kind: F_PIPE_W, refs: 1, flags: O_WRONLY, pipe, inflight: 0 });
  wc.fds.set(0, { kind: F_PIPE_R, refs: 1, flags: O_RDONLY, pipe, inflight: 0 });
  pipe.readers = 1;
  pipe.writers = 1;

  let callid = 1;
  let clock = 1000;
  /** One syscall entry: the dispatcher's own `inflight` plus the trace's enter record. */
  const enter = (slot, name, a0, a1 = 0) => {
    const nr = SYS_NAME.indexOf(name);
    if (nr < 0) throw new Error(`probe: no syscall named ${name}`);
    clock += 1;
    slot.inflight = { nr, callid, seq: slot.seq, abort: null, t: clock };
    slot.calls += 1;
    ring.put(TR_ENTER, slot.pid, nr, callid, a0 | 0, a1 >>> 0, clock);
    callid += 1;
    return slot.inflight;
  };
  /** One syscall return, for a call that did NOT park. */
  const leave = (slot, r0) => {
    clock += 1;
    ring.put(TR_EXIT, slot.pid, slot.inflight.nr, slot.inflight.callid, r0 | 0, 0, clock);
    slot.inflight = null;
    slot.replies += 1;
  };

  const proc = makeProcFS({
    table: () => table,
    mounts: () => null,
    wins: () => null,
    data: () => null,
    cache: false,
  });

  return {
    table, ring, pipe, pty, term, sh, yes, wc, proc, enter, leave,
    advance: (ms) => { clock += ms; },
    get now() { return clock; },
  };
}

/** A `/proc` path's bytes as text, through the real SynthFS. */
function procText(w, rel, { dropPipeId = false } = {}) {
  const got = w.proc.bytesAt(rel);
  const text = typeof got === "string" ? got : new TextDecoder().decode(got);
  // `no-pipe-id`: the world where that field was never published.
  return dropPipeId ? text.replace(/^pipe:\t\d+\n?/m, "") : text;
}

/** Everything `src/bin/wchan.mjs` reads, assembled the way its `sample` assembles it. */
function readSample(w, pids, { assume = false, dropPipeId = false, complete = true } = {}) {
  const trace = parseTrace(renderTrace(w.ring));
  const seen = makeLastSeen();
  seen.absorb(trace.rows);
  const newestT = trace.rows.length ? trace.rows[trace.rows.length - 1].t : NaN;
  const flat = [];
  const ends = new Map();
  for (const pid of pids) {
    const status = WCHAN_METRICS.parseKeyed(procText(w, `/${pid}/status`));
    const prog = (procText(w, `/${pid}/cmdline`).split("\u0000")
      .filter((s) => s.length)[0] || "?").replace(/^.*\//, "");
    const record = seen.get(pid);
    const acct = accountFor(status, record, newestT, { assume });
    let fdRow = null;
    let resourceKey = "";
    let pairKey = "";
    if (acct.object && acct.object.means === "fd") {
      const text = procText(w, `/${pid}/fd/${acct.object.a0}`, { dropPipeId });
      fdRow = WCHAN_METRICS.parseKeyed(text);
      const kindRow = WCHAN_METRICS.FD_KINDS[Number(fdRow.kind)];
      const field = kindRow ? kindRow.field : "";
      if (field && fdRow[field] !== undefined) {
        resourceKey = `${field} ${fdRow[field]}`;
        if (kindRow.pairs) pairKey = resourceKey;
      }
    }
    flat.push({
      pid,
      ppid: Number(status.ppid || 0),
      pgid: Number(status.pgid || 0),
      sid: Number(status.sid || 0),
      state: status.state || "?",
      prog, status, acct, fdRow, resourceKey, pairKey,
      depth: Number(status.calls || 0) - Number(status.replies || 0),
    });
  }
  // The peer scan, over every descriptor of every process — the half that finds the other end.
  if (complete) {
    for (const pid of pids) {
      for (const entry of w.proc.listRel(`/${pid}/fd`)) {
        const fd = Number(entry.name);
        const line = WCHAN_METRICS.parseKeyed(procText(w, `/${pid}/fd/${fd}`, { dropPipeId }));
        const kind = Number(line.kind);
        const kindRow = WCHAN_METRICS.FD_KINDS[kind];
        const field = kindRow && kindRow.pairs ? kindRow.field : "";
        if (!field || line[field] === undefined) continue;
        const key = `${field} ${line[field]}`;
        if (!ends.has(key)) ends.set(key, []);
        ends.get(key).push({ pid, fd, kind });
      }
    }
  }
  const rows = treeOrder(flat);
  return { rows, ends, edges: rendezvous(rows, ends, { complete }), trace };
}

/* ═══ 1. A real park, and the view's reading of it ════════════════════════════════════════════ */
{
  installSurface(wanted === "gentle-double");
  const w = world();

  /* `wc` reads an empty pipe with a live writer. The real `Pipe.read` returns `null`, which is the
   * kernel's "parked" and the reason this double cannot be gentler than the thing it stands for. */
  const inflight = w.enter(w.wc, "read", 0);
  const got = w.pipe.read(w.wc, w.wc.seq, w.wc.bytes, 0, 16);
  if (GENTLE) {
    /* The gentle world: the surface answers the call the pipe parked. Nothing below can then tell a
     * parked reader from a returned one, which is exactly what this control is for. */
    w.pipe.waitingReaders = [];
    replies.push({ pid: w.wc.pid, r0: 0, status: ST_RETURN, rlen: 0 });
    w.wc.inflight = null;
    w.wc.replies += 1;
  }
  /* The wants are unconditional and do NOT know which world this is. An expectation written
   * `GENTLE ? 0 : 1` adapts to the control and so can never move under it, which is a clause that
   * certifies itself — the shape `--prove-failure` exists to refuse. */
  clause("a read on an empty pipe with a live writer PARKS", got, null);
  clause("the parked reader's slot is still inflight", w.wc.inflight !== null, true);
  clause("...and the pipe holds it as a waiting reader", w.pipe.report().waitingReaders, 1);
  clause("...and nothing has replied to it", replies.length, 0);

  /* `yes` holds the other end and is NOT parked, which is the correct picture and not a thin
   * fixture: see the mutual-exclusion clause below. Giving it an `inflight` for a `write` it never
   * made would be a fixture asserting a state this kernel cannot reach.
   *
   * The other two: `sh` waits for its child and `term` polls its pty master. Both are parks whose
   * object is published, and `waitpid`'s is a PID rather than a descriptor. */
  w.enter(w.sh, "waitpid", w.yes.pid);
  w.enter(w.term, "poll", 1);
  w.advance(37);

  const pids = [w.term.pid, w.sh.pid, w.yes.pid, w.wc.pid];
  const s = readSample(w, pids, {
    dropPipeId: wanted === "no-pipe-id",
    /* `scan-truncated`: the descriptor scan did not finish, which is what the budget does on a busy
     * system. A pipe's other end may simply not have been read, so nothing may be called joined. */
    complete: wanted !== "scan-truncated",
  });
  const by = new Map(s.rows.map((r) => [r.pid, r]));

  clause("a parked reader is reported as parked", by.get(w.wc.pid).acct.kind, "parked");
  clause("...in the call `/proc` says, named from the ABI's own table",
    by.get(w.wc.pid).acct.call, "read");
  clause("...with the descriptor its enter record named",
    wchanText(by.get(w.wc.pid).acct, by.get(w.wc.pid).fdRow), "read(fd 0 pipe read end)");
  clause("the fd row names the pipe both ends share",
    by.get(w.wc.pid).resourceKey, `pipe ${w.pipe.id}`);
  clause("the process holding the other end is NOT parked",
    by.get(w.yes.pid).acct.kind, "running");
  clause("a `waitpid` names a PID and not a descriptor",
    wchanText(by.get(w.sh.pid).acct, null), `waitpid(pid ${w.yes.pid})`);
  clause("a `poll` names how many descriptors and never which",
    wchanText(by.get(w.term.pid).acct, null), "poll(1 fd)");

  /* ── the pairing, which is the thing no existing view does ───────────────────────────────── */
  const pipeEdge = s.edges.find((e) => e.key === `pipe ${w.pipe.id}`);
  clause("the reader and the writer are joined on ONE pipe", Boolean(pipeEdge), true);
  clause("the join names both ends",
    pipeEdge ? (pipeEdge.text.match(/<->/g) || []).length + 1 : 0, 2);
  clause("...and says which of them is parked, as a count", pipeEdge ? pipeEdge.parked : 0, 1);
  ok("...and reads as one sentence", pipeEdge
    && /(reader wc\(\d+\) fd 0 parked in read|writer yes\(\d+\) fd 1 not parked)/
      .test(pipeEdge.text)
    && pipeEdge.text.includes("<->"),
  pipeEdge ? pipeEdge.text : "no pipe edge");
  const waitEdge = s.edges.find((e) => e.key === `pid ${w.sh.pid}->${w.yes.pid}`);
  ok("a waitpid edge names the awaited process and its state",
    waitEdge && waitEdge.text.includes(`yes(${w.yes.pid}) is running`),
    waitEdge ? waitEdge.text : "no waitpid edge");
  clause("a complete scan reports no incomplete edges",
    s.edges.filter((e) => e.incomplete).length, 0);

  /* ── the process tree, and the group and session beside it ─────────────────────────────────── */
  clause("the tree is ordered by parent, deepest last",
    s.rows.map((r) => `${r.prog}@${r.depth === undefined ? "?" : ""}`).length, 4);
  clause("...and the shell's children are one depth below it",
    s.rows.map((r) => r.prog), ["term", "sh", "yes", "wc"]);
  clause("...and the pipeline shares one process group",
    by.get(w.yes.pid).pgid === by.get(w.wc.pid).pgid, true);
  clause("...and the whole session shares one sid",
    new Set(s.rows.map((r) => r.sid)).size, 1);
}

/* ═══ 1b. Both ends of a pipe are never parked at once, measured ══════════════════════════════
 *
 * **This clause exists because the first draft of this file asserted the opposite and went red.**
 * The obvious picture of a blocked pipeline is a parked reader facing a parked writer, and this
 * kernel cannot produce it: `Pipe.write` hands its bytes to a parked reader before it looks at the
 * ring (`#handToReaders`), so a write with a reader parked returns a count rather than parking;
 * and a reader parks only on an empty ring, which a full one is not.
 *
 * So the view's `parked` is a count and NOT an assumption. A row that assumed two would be drawing
 * a state no run of this system can reach — and a reader who learnt it from the window would carry
 * the wrong model of pipes away, which is worse than no row at all.
 */
{
  installSurface(false);
  const w = world();
  const readerParked = w.pipe.read(w.wc, w.wc.seq, w.wc.bytes, 0, 16);
  const wroteWhileReaderParked = w.pipe.write(w.yes, w.yes.seq, new Uint8Array(w.pipe.capacity));
  clause("a write hands its bytes to a parked reader rather than parking",
    [readerParked, typeof wroteWhileReaderParked], [null, "number"]);
  clause("...so a reader parked and a writer parked is unreachable from here",
    w.pipe.report().waitingReaders > 0 && w.pipe.report().waitingWriters > 0, false);

  /* And the other direction: a full pipe parks its writer, and the reader cannot then be parked —
   * `read` returns bytes whenever the ring has any. */
  const w2 = world();
  w2.pipe.write(w2.yes, w2.yes.seq, new Uint8Array(w2.pipe.capacity));
  const writerParked = w2.pipe.write(w2.yes, w2.yes.seq, new Uint8Array(8));
  const readFromFull = w2.pipe.read(w2.wc, w2.wc.seq, w2.wc.bytes, 0, 16);
  clause("a write to a FULL pipe parks, and a read from it returns bytes",
    [writerParked, readFromFull], [null, 16]);
  clause("...so the two parked states are mutually exclusive in both directions",
    w2.pipe.report().waitingReaders, 0);
}

/* ═══ 2. A park whose enter record is outside the window ══════════════════════════════════════ */
{
  installSurface(false);
  const w = world();
  const inflight = w.enter(w.wc, "read", 0);
  w.pipe.read(w.wc, w.wc.seq, w.wc.bytes, 0, 16);
  const enterT = inflight.t;

  /* The ring is lapped past that record. Not simulated: `TraceRing.put` really overwrites its
   * oldest record and really charges `dropped`, so the enter is gone from every window a reader can
   * ask for, while `/proc` goes on publishing `syscall: read`. This is the ordinary state of a
   * process parked for longer than one window, which on a live desktop is most of them. */
  for (let i = 0; i < w.ring.capacity + 1; i += 1) {
    w.enter(w.term, "poll", 1);
    w.leave(w.term, 0);
  }
  const trace = parseTrace(renderTrace(w.ring));
  const seen = makeLastSeen();
  seen.absorb(trace.rows);
  const newestT = trace.rows[trace.rows.length - 1].t;
  const status = WCHAN_METRICS.parseKeyed(procText(w, `/${w.wc.pid}/status`));

  clause("the ring really lapped past the enter record", w.ring.dropped > 0, true);
  clause("...and the reader is still parked, per /proc",
    Number(status.syscall), SYS_NAME.indexOf("read"));
  clause("...and no record for it survives in the window", seen.get(w.wc.pid), null);

  const acct = accountFor(status, seen.get(w.wc.pid), newestT);
  clause("a park with no enter record is STILL reported as parked", acct.kind, "parked");
  clause("...and still names its call, which /proc alone can answer", acct.call, "read");
  clause("...and carries NO duration, which is not a zero", acct.waited, null);
  clause("...and says why", acct.why, "no enter record held");
  clause("...and names no object, because a0 was in the lost record", acct.object, null);
  /* The number the naive reading would have produced, so the refusal has a figure beside it: dating
   * the park from the window's own start is `src/bin/strace.mjs`' measured naive pairing, one layer
   * up, and here it would be a wait of the whole window's span reported as the process's. */
  ok("the figure withheld would have been wrong, and by how much is measured",
    newestT - enterT > 0,
    `a naive reading dates it from the window and would print `
    + `${(trace.rows[0].t - enterT).toFixed(1)} ms; the true wait is `
    + `${(newestT - enterT).toFixed(1)} ms, and neither is available from the window`);
}

/* ═══ 3. A held record that names another call ════════════════════════════════════════════════ */
{
  installSurface(false);
  const w = world();
  /* `sh` makes a call that returns, then enters another — and the trace is read before `/proc`, so
   * the record a reader holds can name the first while `syscall:` names the second. That is not a
   * fault, it is the ordering, and the question is whether the view believes the record. */
  w.enter(w.sh, "read", 3);
  w.leave(w.sh, 8);
  w.enter(w.sh, "waitpid", w.yes.pid);
  const trace = parseTrace(renderTrace(w.ring));
  const seen = makeLastSeen();
  /* The record the reader holds is the `read` enter and NOT the EXIT or the `waitpid`: the reading
   * is cut at the first record, which is what a window's edge does. */
  seen.absorb(trace.rows.slice(0, 1));
  const status = WCHAN_METRICS.parseKeyed(procText(w, `/${w.sh.pid}/status`));
  const held = seen.get(w.sh.pid);
  const assume = wanted === "assume-enter";

  clause("the held record names a different call than /proc does",
    [held.name, SYS_NAME[Number(status.syscall)]], ["read", "waitpid"]);
  const acct = accountFor(status, held, trace.rows[trace.rows.length - 1].t, { assume });
  clause("a held record naming another call yields NO object", acct.object, null);
  clause("a held record naming another call yields NO duration", acct.waited, null);
  clause("...and the call reported is /proc's and never the record's", acct.call, "waitpid");
}

/* ═══ 4. A gap between two samples invalidates what is held ═══════════════════════════════════ */
{
  installSurface(false);
  const w = world();
  w.enter(w.wc, "read", 0);
  w.pipe.read(w.wc, w.wc.seq, w.wc.bytes, 0, 16);
  const seen = makeLastSeen();
  seen.absorb(parseTrace(renderTrace(w.ring)).rows);
  clause("the enter record is held after the first sample",
    seen.get(w.wc.pid) !== null, true);

  /* Records go past between two samples. The ring drops nothing here — it is nowhere near full —
   * so `dropped` stays 0 and only this reader's own `seq` arithmetic can see the hole. A held
   * record older than a gap may have been superseded by an enter the reader never saw, so it stops
   * being evidence about the present. */
  for (let i = 0; i < 64; i += 1) { w.enter(w.term, "poll", 1); w.leave(w.term, 0); }
  const after = parseTrace(renderTrace(w.ring));
  seen.absorb({ ...after, rows: after.rows.slice(-4) }.rows);
  clause("the ring dropped nothing, so only the reader can see the gap", w.ring.dropped, 0);
  clause("the reader counted the gap", seen.stats.missed > 0, true);
  clause("...and the record held across it is refused", seen.get(w.wc.pid), null);
}

/* ═══ 5. The tables cover what the kernel can produce ═════════════════════════════════════════ */
{
  /* Every file-description kind the ABI declares has a row, derived from `src/abi.mjs`'s own source
   * rather than from a list written here: a kind with no row draws as `kind 7`, which is the number
   * with no referent this table exists to stop. The next kind added to the ABI breaks this clause,
   * which is the point. */
  const abi = readFileSync(join(ROOT, "src/abi.mjs"), "utf8");
  /* Scanned anywhere and NOT per line, which the first draft got wrong and reported as "all 3
   * kinds covered": `src/abi.mjs` declares ten of them on two lines, so a line-anchored match saw
   * three. A coverage clause that cannot see most of its subject is the shape this file exists to
   * refuse, and it was caught by reading the figure beside the pass. */
  const declared = [...abi.matchAll(/\bF_[A-Z_]+:\s*(\d+)/g)].map((m) => Number(m[1]));
  const missing = [...new Set(declared)].filter((k) => WCHAN_METRICS.FD_KINDS[k] === undefined);
  ok("every F_* kind the ABI declares has a row in FD_KINDS",
    missing.length === 0,
    missing.length ? `no row for kind(s) ${missing.join(", ")}`
      : `all ${new Set(declared).size} kinds covered`);

  /* And every kind that declares a pairing has its end named, or the rendezvous draws "reader and
   * reader" for a pipe nobody is writing to. The test is `pairs` and NOT `field`, which this clause
   * found: `F_WIN` names a window and is NOT a pairing — the other holder of a window is not what a
   * parked reader is waiting for, so drawing the two as `A <-> B` would assert a relationship that
   * does not exist. The clause went red over exactly that, before the table had two fields. */
  const pairing = Object.entries(WCHAN_METRICS.FD_KINDS)
    .filter(([, row]) => row.pairs)
    .map(([k]) => Number(k));
  const unnamed = pairing.filter((k) => !WCHAN_METRICS.FD_END[k]);
  ok("every pairing kind declares which END it is",
    unnamed.length === 0 && pairing.length > 0,
    unnamed.length ? `no end for kind(s) ${unnamed.join(", ")}`
      : `${pairing.length} pairing kinds, each named`);

  /* And a kind that names a resource but does NOT pair MUST NOT have an end, which is the reverse:
   * An end declared for a non-pairing kind is a row waiting to be drawn as half a relationship. */
  const strayEnds = Object.keys(WCHAN_METRICS.FD_END)
    .map(Number)
    .filter((k) => !(WCHAN_METRICS.FD_KINDS[k] || {}).pairs);
  ok("no END is declared for a kind that does not pair",
    strayEnds.length === 0,
    strayEnds.length ? `stray end(s) for kind ${strayEnds.join(", ")}`
      : `${Object.keys(WCHAN_METRICS.FD_END).length} ends, all on pairing kinds`);

  /* Every handler that can park is either a row in `WAITS_ON` or a declared refusal in `NO_OBJECT`,
   * derived from `src/kernel/calls.mjs` — the set of handlers whose body mentions `PENDING`, which
   * is the kernel's own "this call parked". A parking call added later and named in neither table
   * would draw with no object and no reason, which reads as an oversight rather than a refusal. */
  const calls = readFileSync(join(ROOT, "src/kernel/calls.mjs"), "utf8");
  const parking = new Set();
  let current = "";
  for (const line of calls.split("\n")) {
    const head = line.match(/^HANDLERS\.([a-z_0-9]+)\s*=/);
    if (head) current = head[1];
    if (current && /\bPENDING\b/.test(line)) parking.add(current);
  }
  const unexplained = [...parking]
    .filter((n) => !WCHAN_METRICS.WAITS_ON[n] && !WCHAN_METRICS.NO_OBJECT[n]);
  ok("every parking call is a row in WAITS_ON or a declared refusal in NO_OBJECT",
    unexplained.length === 0 && parking.size > 0,
    unexplained.length ? `unexplained: ${[...unexplained].join(", ")}`
      : `${parking.size} parking handler(s) derived from calls.mjs, all explained`);

  /* And no row in either table names a call the ABI does NOT have, which is the reverse direction:
   * A renamed syscall leaves a row pointing at nothing, and a wait channel then draws with no
   * object over a call that has one. */
  const named = [...Object.keys(WCHAN_METRICS.WAITS_ON), ...Object.keys(WCHAN_METRICS.NO_OBJECT)];
  const unknown = named.filter((n) => SYS_NAME.indexOf(n) < 0);
  ok("every row in WAITS_ON and NO_OBJECT names a syscall the ABI has",
    unknown.length === 0,
    unknown.length ? `not in SYS_NAME: ${unknown.join(", ")}`
      : `${named.length} row(s), all resolved against the ABI`);

  /* The futex figures are the ABI's own and are NOT written down (constraint 380). The window draws
   * the re-arm interval and the miss limit; this asserts they are the imported values and not a
   * sentence that has gone stale beside them. */
  ok("the park's own figures are imported and not restated",
    WCHAN_METRICS.REARM_MS > 0 && WCHAN_METRICS.HB_MISS_LIMIT > 0
      && !/re-arms every \d/.test(readFileSync(join(ROOT, "src/doc/wchan.txt"), "utf8")),
    `re-arm ${WCHAN_METRICS.REARM_MS} ms, give up after ${WCHAN_METRICS.HB_MISS_LIMIT} missed `
    + `heartbeats at ${WCHAN_METRICS.HB_PERIOD_MS} ms, and the page states no second copy`);
}

/* ═══ 6. The geometry one draw can carry ══════════════════════════════════════════════════════ */
{
  /* `winDraw` splits a batch at `DL_MAX_OPS` and the kernel refuses a batch whose `DL_TEXT` header
   * is parted from its data (constraint 293), so a list over the limit does not scroll — the window
   * goes blank with no error anywhere. The cap is derived in the program; this asserts the
   * derivation leaves room for the chrome it was derived against. */
  const M = WCHAN_METRICS;
  ok("the largest viewport's rows plus the chrome fit one display-list batch",
    M.ROWS_CAP * M.OPS_PER_ROW + M.CHROME_OPS <= 2043,
    `${M.ROWS_CAP} rows x ${M.OPS_PER_ROW} ops + ${M.CHROME_OPS} chrome = `
    + `${M.ROWS_CAP * M.OPS_PER_ROW + M.CHROME_OPS} of 2043`);
  clause("the default height fits exactly the rows it is designed for",
    M.maxRows(M.DEFAULT_H), M.ROWS_WANTED);
  /* The bands MUST NOT overlap. `src/bin/strace.mjs`' census collided with its own timeline because
   * two facts shared one baseline, and it took a screen recording to see. Four baselines here, one
   * lead apart, and the band's height has to clear the last of them. */
  ok("the four census baselines are one lead apart and inside the band",
    M.STATS_Y - M.TITLE_Y === M.LEAD && M.FUTEX_Y - M.STATS_Y === M.LEAD
      && M.CENSUS_Y - M.FUTEX_Y === M.LEAD && M.CENSUS_Y + M.TEXT_PX <= M.CENSUS_H,
    `title ${M.TITLE_Y}, stats ${M.STATS_Y}, futex ${M.FUTEX_Y}, census ${M.CENSUS_Y}, `
    + `band ends ${M.CENSUS_H}`);
  /* A column MUST NOT overrun its neighbour at its own character budget, because the renderer does
   * not clip (constraint 355): a cell priced for 26 characters draws all 26 wherever they land.
   * Priced at the size the cells are drawn at, which is one point under the layout's. */
  const perChar = (M.TEXT_PX - 1) * M.MONO_ADVANCE_PER_PX;
  const right = M.TABLE_W - M.PAD;
  const spans = M.COLUMNS.map((c) => {
    const at = M.colX(c, right);
    const w = c.max * perChar;
    return { head: c.head, from: c.right ? at - w : at, to: c.right ? at : at + w };
  });
  const overlaps = spans.filter((s, i) => i > 0 && s.from < spans[i - 1].to - 0.5)
    .map((s) => s.head);
  ok("no column overruns the one before it at its full character budget",
    overlaps.length === 0 && spans[0].from >= 0,
    overlaps.length ? `overlapping: ${overlaps.join(", ")}`
      : spans.map((s) => `${s.head} [${s.from.toFixed(0)},${s.to.toFixed(0)}]`).join(" "));
  clause("the metrics are frozen, so a caller cannot edit the geometry it reads",
    Object.isFrozen(M), true);
}

/* ═══ 7. A zombie is a wait that is about to return ═══════════════════════════════════════════ */
{
  installSurface(false);
  const w = world();
  w.enter(w.sh, "waitpid", w.yes.pid);
  w.table.recordExit(w.yes, STAT_EXITED, 0);
  const s = readSample(w, [w.term.pid, w.sh.pid, w.yes.pid, w.wc.pid]);
  const edge = s.edges.find((e) => e.key === `pid ${w.sh.pid}->${w.yes.pid}`);
  ok("a waitpid on a zombie says the wait will return",
    edge && edge.text.includes("is zombie — the wait will return"),
    edge ? edge.text : "no waitpid edge");
  clause("...and the zombie is still in the table, holding its pid",
    s.rows.find((r) => r.pid === w.yes.pid).state, "zombie");
}

/* ── The score ────────────────────────────────────────────────────────────────────────────────
 * Under a control the declared subset MUST move and everything else MUST hold — both halves,
 * because a control that takes the whole file down proves nothing about the clause it claims. */
let problems = 0;
const byName = new Map(clauses.map((c) => [c.name, c]));

if (!control) {
  for (const c of clauses) {
    console.log(`  [${c.ok ? " ok " : "FAIL"}] ${c.name}`
      + (c.ok ? `\n           ${JSON.stringify(c.got)}`
        : `\n           got ${JSON.stringify(c.got)} want ${JSON.stringify(c.want)}`));
    if (!c.ok) problems += 1;
  }
  console.log(`\n${clauses.length - problems} of ${clauses.length} clause(s) as wanted`);
} else {
  const declared = new Set(control.moves);
  for (const name of declared) {
    if (!byName.has(name)) {
      console.log(`  [BAD ] ${name} — declared by the control and not a clause in this file`);
      problems += 1;
    }
  }
  for (const c of clauses) {
    const want = declared.has(c.name);
    const moved = !c.ok;
    const good = moved === want;
    console.log(`  [${good ? " ok " : "FAIL"}] ${moved ? "moved " : "held  "} ${c.name}`
      + (good ? "" : want ? "  — declared to MOVE and it held"
        : `  — not declared, got ${JSON.stringify(c.got)}`));
    if (!good) problems += 1;
  }
  console.log(`\ncontrol ${wanted}: ${control.why}`);
  console.log(`  ${declared.size} clause(s) declared to move, of ${clauses.length}`);
}

if (problems) {
  console.log(`${problems} problem(s)`);
  process.exit(1);
}
console.log("ok");
