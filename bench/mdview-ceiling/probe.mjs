// The document viewer's DEADLINE: does it bound idle time, or the reading?
//
// `src/bin/mdview.mjs` shipped with `performance.now() - t0 > CEILING_MS` and a `CEILING_MS` of
// 300000 written in the file, so a document closed itself five minutes after it was opened no
// matter how long a reader had spent in it -- and five minutes is a short article. That is
// constraint 471 already decided for `term`, `editor`, `img`, `pdfview` and `paint`, and missed
// again in the program written after all of them. `scripts/check_ceilings.py` is the gate that
// names both defects; this is the rig that shows what they DO.
//
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/mdview-ceiling/probe.mjs
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/mdview-ceiling/probe.mjs --list
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/mdview-ceiling/probe.mjs \
//       --control from-the-start
//
// why it drives the real loop. `now - X > ceiling` is correct arithmetic for either X, so a clause
// over an extracted predicate would assert its own copy of the bug's absence and pass over the
// program that shipped. What separates the two worlds is WHICH reading the loop subtracts, and
// that is only observable by running the loop. `bench/editor-ceiling/probe.mjs` is this file's
// original and the env double, the burned clock and the poll cap are all transcribed from it.
//
// The double is not gentler than the kernel where it matters here (constraint 98): `poll` answers
// `{nready, fds}` with `nready` the kernel's own count and the caller's pollfd set echoed back,
// which is what `src/libos/syscall.mjs` does. A double that always reported a ready descriptor
// would make the deadline unreachable and every clause vacuous, so the idle arm is what keeps
// `nready: 0` meaningful.
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import * as realMdview from "/src/bin/mdview.mjs";
import * as std from "/src/libos/std.mjs";
import { ADVANCE_TEXT } from "/src/kernel/advance.mjs";
import { procDouble } from "../doubles.mjs";
import {
  WEV_KEY, WKEY_DOWN, POLLIN, POLLHUP, S_IFDIR, S_IFREG, IDLE_CEILING_MS,
} from "/src/abi.mjs";

const args = process.argv.slice(2);
const LIST = args.includes("--list");
const CONTROL = (() => {
  const i = args.indexOf("--control");
  if (i < 0) return null;
  /* A bare `--control` left this undefined, which `if (CONTROL)` read as "no control" -- so the
   * flag scored the UNPATCHED tree and reported 13 ok, exit 0. A control run that reached no
   * control and reported clean is the worst outcome a rig has available. */
  if (args[i + 1] === undefined) {
    console.error("mdview-ceiling: --control wants a name; --list prints them");
    process.exit(2);
  }
  return args[i + 1];
})();

/**
 * The controls, each naming the file it breaks, the needle it replaces, and the clause tags it
 * declares it must move. The declaration is the gate: a control that moves a clause it did not
 * name -- or fails to move one it did -- fails the run.
 */
const CONTROLS = {
  "from-the-start": {
    what: "THE WORLD THAT SHIPPED: the deadline is measured from the program's start, so a "
      + "document closes under a reader who is still scrolling it",
    file: "src/bin/mdview.mjs",
    find: "    if (performance.now() - lastWake > ceiling) {",
    with: "    if (performance.now() - t0 > ceiling) {",
    moves: ["read-outlives-its-deadline"],
  },
  "never-wakes": {
    what: "the wake is seen but the clock is not moved, which is the same defect reached from the "
      + "other side and reads as a correct deadline in the account",
    file: "src/bin/mdview.mjs",
    find: "    if (r.nready > 0) lastWake = performance.now();",
    with: "    if (r.nready > 0) { lastWake += 0; }",
    moves: ["read-outlives-its-deadline"],
  },
  "no-override": {
    what: "the watchdog has no argv knob, which is the world this program shipped in: the deadline "
      + "outlasts every check in the repo, so with no `-c` nothing can exercise it at all",
    file: "src/bin/mdview.mjs",
    find: 'env.std.getopt(rest, "c:f:")',
    with: 'env.std.getopt(rest, "f:")',
    /* EVERY tag, and the list is the finding rather than bookkeeping: with `-c` unknown, `getopt`
     * refuses before `run` reaches a window, so the two behavioural arms stop measuring a deadline
     * and start measuring a usage error. A control declaring only the option clauses would have
     * said the deadline arms were unaffected, which is the opposite of true. */
    moves: ["bad-ceiling-refused", "good-ceiling-taken", "ceiling-keeps-its-operand",
            "idle-closes", "idle-closes-at-its-deadline", "read-outlives-its-deadline",
            "read-draws"],
  },
};

/* The shared default is not scored here, and that is a decision this file's own `--control
 * own-number` forced. Every arm below passes `-c`, so `CEILING_MS` is never consulted; and half an
 * hour against five minutes is unreachable either way inside a probe, so a behavioural clause over
 * the two would be attached to nothing. `scripts/check_ceilings.py` gates that question
 * statically, and its `img` mutant proves the clause can fail. */

if (LIST) {
  for (const [name, control] of Object.entries(CONTROLS)) {
    console.log(`${name}\n  ${control.what}\n  moves: ${control.moves.join(", ")}`);
  }
  process.exit(0);
}

let ok = 0;
let bad = 0;
const failures = [];
/** Which clauses fired, by TAG, so a control is scored on a NAMED subset and not on the total. */
const fired = new Set();

function clause(tag, what, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { ok += 1; return; }
  bad += 1;
  fired.add(tag);
  failures.push(`  ${tag}  ${what}\n      got  ${JSON.stringify(got)}`
    + `\n      want ${JSON.stringify(want)}`);
}

/**
 * The patched module, built from the real file's own bytes, with the needle counted first.
 *
 * A needle matching twice patches a site the control is not about; one matching zero times patches
 * nothing and scores a correct tree as the broken one. Both exit rather than run.
 */
async function patched(control) {
  const src = readFileSync(control.file, "utf8");
  const hits = src.split(control.find).length - 1;
  if (hits !== 1) {
    console.error(`mdview-ceiling: the needle for this control appears ${hits} times in `
      + `${control.file}, not once -- the source has drifted and the control would verify nothing`);
    process.exit(4);
  }
  const out = join(tmpdir(), `mdview-ceiling-${process.pid}-${Date.now()}.mjs`);
  writeFileSync(out, src.replace(control.find, control.with));
  try {
    return await import(pathToFileURL(out).href);
  } finally {
    rmSync(out, { force: true });
  }
}

let MDVIEW = realMdview;
if (CONTROL) {
  const control = CONTROLS[CONTROL];
  if (!control) {
    console.error(`mdview-ceiling: no such control: ${CONTROL}`);
    process.exit(2);
  }
  MDVIEW = await patched(control);
}

/* ---- The clock, burned and not slept -------------------------------------------------------
 *
 * `run` is SYNCHRONOUS, so there is no point in the loop a timer could fire at. A busy wait is the
 * only way to advance the clock the program reads, and it is cheap at these durations. It reads
 * `performance.now()` because that is what the program reads; `Date.now()` is a different clock. */
function burn(ms) {
  const until = performance.now() + ms;
  while (performance.now() < until) { /* the clock is the point */ }
}

/* ---- The filesystem, as much of one as the setup path asks for -----------------------------
 *
 * `/dev/advance` carries the REAL table out of `src/kernel/advance.mjs` and not a stub: the viewer
 * refuses to run without one that prices a proportional row, and a hand-written table would be
 * this probe asserting against its own numbers. The home directory exists so `std.sessionDir`
 * answers the session tree rather than the read-only base, a branch that is not this subject. */
const HOME = "/home/nchafy";
const DOC = `${HOME}/doc.md`;
const DOC_TEXT = [
  "# A document",
  "",
  "A paragraph with *emphasis*, `code` and a [link](/usr/doc/mdview.txt).",
  "",
  "- a bullet",
  "- another",
  "",
  "> a quotation",
  "",
  "```",
  "fenced",
  "```",
  "",
].join("\n");

function fsDouble() {
  const files = new Map([
    ["/dev/advance", ADVANCE_TEXT],
    [DOC, DOC_TEXT],
  ]);
  const dirs = new Set(["/", "/home", HOME, `${HOME}/.config`, "/dev"]);
  const open = new Map();
  let next = 4;
  const enc = new TextEncoder();
  return {
    writes: [],
    stat(path) {
      if (dirs.has(path)) return { mode: S_IFDIR | 0o755, size: 0, mtimeMs: 0 };
      if (files.has(path)) {
        return { mode: S_IFREG | 0o644, size: files.get(path).length, mtimeMs: 0 };
      }
      return -44; // ENOENT, WASI preview1's number (src/abi.mjs)
    },
    open(path) {
      if (dirs.has(path)) return -31; // EISDIR
      if (!files.has(path)) return -44;
      const fd = next;
      next += 1;
      open.set(fd, { bytes: enc.encode(files.get(path)), at: 0 });
      return fd;
    },
    read(fd, buf, off, len) {
      const handle = open.get(fd);
      if (!handle) return -8; // EBADF
      const n = Math.min(len, handle.bytes.length - handle.at);
      buf.set(handle.bytes.subarray(handle.at, handle.at + n), off);
      handle.at += n;
      return n;
    },
    write(fd, bytes) { this.writes.push({ fd, n: bytes.length }); return bytes.length; },
    fsync() { return 0; },
    close(fd) { open.delete(fd); return 0; },
  };
}

/* ---- The window, and the poll that is the whole rig ---------------------------------------- */

/** A key event as the kernel builds one: a keysym rides `c`, with `a` the byte count at zero. */
const arrowDown = () => ({ type: WEV_KEY, mods: 0, a: 0, b: 0, c: WKEY_DOWN });

/**
 * Drive the real `run` with a scripted poll.
 *
 * `ready(n)` answers whether the nth poll finds the window ready; `burnMs` is the wall time each
 * poll costs, standing in for the `POLL_MS` a real `poll` would block for. `pollCap` is the error
 * path and not a timeout: a loop that is never going to meet its deadline must end the run with a
 * name rather than hang the probe, so reaching the cap is its own verdict.
 *
 * The event is A scroll and not A LETTER. `q` closes the window, so a probe that typed one would
 * score the quit path and call it a deadline; an arrow is what a reader of a document actually
 * sends, and it is handled without ending the run.
 */
function drive({ ceiling, ready, burnMs = 40, pollCap = 400 }) {
  const fs = fsDouble();
  const draws = [];
  let polls = 0;
  let capped = false;
  let pending = [];
  const win = {
    create: () => ({ win: 1, fd: 3 }),
    surface: () => 0,
    draw: (fd, ops) => { draws.push(ops.length); return 0; },
    destroy: () => [1],
    setTitle: () => 0,
    menu: (fd, x, y, items) => items.length,
    read: () => {
      const out = pending;
      pending = [];
      return out;
    },
  };
  const env = {
    argv: ["mdview", "-c", String(ceiling), "-f", DOC],
    fs,
    win,
    proc: procDouble(),
    std,
    write: () => 0,
    tty: {
      poll: (set) => {
        polls += 1;
        if (polls > pollCap) {
          capped = true;
          /* POLLHUP on the document window, which the program already handles as "the window hung
           * up" -- an invented errno would be a refusal this ABI does not carry. */
          return { nready: 1, fds: set.map((p, i) => ({ ...p, revents: i === 0 ? POLLHUP : 0 })) };
        }
        burn(burnMs);
        const isReady = ready(polls);
        if (isReady) pending = [arrowDown()];
        return {
          nready: isReady ? 1 : 0,
          fds: set.map((p, i) => ({ ...p, revents: isReady && i === 0 ? POLLIN : 0 })),
        };
      },
    },
  };
  return { account: MDVIEW.run(env), draws, polls, capped };
}

/* ---- ARM ONE: An idle document still closes ------------------------------------------------
 *
 * The deadline's whole reason. A parked `poll` raises no error, so a document nobody is reading
 * and one being read are the same reading from outside; without this arm "it survives being read"
 * also describes a deadline that was deleted. */
{
  const ceiling = 300;
  const got = drive({ ceiling, ready: () => false, burnMs: 40, pollCap: 60 });
  clause("idle-closes",
         "a document nothing touches closes on its own deadline, and names it",
         { capped: got.capped, why: got.account.why },
         { capped: false, why: `idle for ${ceiling} ms with the window still open` });
  clause("idle-closes-at-its-deadline",
         "and it lived about one deadline rather than for ever",
         got.account.ms >= ceiling && got.account.ms < ceiling * 4,
         true);
}

/* ---- ARM TWO: A document being read does not ----------------------------------------------
 *
 * The defect itself. Every third poll is a scroll, so no idle stretch ever reaches the ceiling,
 * and the run must still be going when the cap ends it -- having outlived several deadlines by
 * wall time. Measured from `t0` the same script closes the window before the reader is a third of
 * the way down the page. */
{
  const ceiling = 300;
  const got = drive({ ceiling, ready: (n) => n % 3 === 0, burnMs: 40, pollCap: 60 });
  clause("read-outlives-its-deadline",
         "a document a reader keeps scrolling is still open, having lived several deadlines",
         { capped: got.capped, why: got.account.why, lived: got.account.ms > ceiling * 3 },
         { capped: true, why: "the window hung up", lived: true });
  clause("read-draws",
         "and it was drawing while that happened, so the window a reader sees is the subject",
         got.draws.length > 0, true);
}

/* ---- Arm three: The override's own refusals ------------------------------------------------
 *
 * The two arms above are driven THROUGH `-c`, so a knob that silently defaulted on a bad value
 * would make both of them measure the shipped ceiling and report clean. These clauses reach `run`
 * before it opens anything, so the env is only what `std.warn` needs. A value `std.wholeNumber`
 * refuses is a usage complaint that NAMES the value (constraint 173), never a silent default. */
function argvOnly(argv) {
  const said = [];
  const decoder = new TextDecoder();
  return {
    argv,
    std,
    said,
    write(fd, bytes) { said.push(`${fd}: ${decoder.decode(bytes).trimEnd()}`); return bytes.length; },
  };
}

for (const value of ["abc", "-5", "0", "1.5", ""]) {
  const env = argvOnly(["mdview", "-c", value, DOC]);
  const got = MDVIEW.run(env);
  clause("bad-ceiling-refused",
         `-c ${JSON.stringify(value)} is a usage complaint that names the value`,
         { exit: got.exit, named: env.said.join(" | ").includes("bad ceiling") },
         { exit: std.EXIT_USAGE, named: true });
}

for (const value of ["1", "4000", String(IDLE_CEILING_MS)]) {
  // No operand, so a run that got PAST the option block lands on the document's own usage error.
  // That is the evidence a good value is not refused, without opening a window to find out.
  const env = argvOnly(["mdview", "-c", value]);
  const got = MDVIEW.run(env);
  const text = env.said.join(" | ");
  clause("good-ceiling-taken",
         `-c ${value} is taken and the run reaches the document`,
         { exit: got.exit, ceilingComplaint: text.includes("bad ceiling"),
           documentComplaint: text.includes("a document is named by path") },
         { exit: std.EXIT_USAGE, ceilingComplaint: false, documentComplaint: true });
}

{
  // `-c` takes a value, so a document named after it is still the document. The double here has no
  // `fs`, so reaching the read is the evidence: the run passed both the option block and the "a
  // document is named by path" refusal, which means `-f` was still seen.
  const env = argvOnly(["mdview", "-c", "4000", "-f", DOC, "--text"]);
  let reached = "";
  try {
    MDVIEW.run(env);
  } catch (error) {
    reached = String(error.stack || error);
  }
  const text = env.said.join(" | ");
  clause("ceiling-keeps-its-operand",
         "-c does not eat the -f operand: the run reaches the file read",
         { read: reached.includes("readFileText"),
           ceilingComplaint: text.includes("bad ceiling"),
           documentComplaint: text.includes("a document is named by path") },
         { read: true, ceilingComplaint: false, documentComplaint: false });
}

/* ---- The control's own verdict ------------------------------------------------------------- */

if (CONTROL) {
  const declared = new Set(CONTROLS[CONTROL].moves);
  const unexpected = [...fired].filter((tag) => !declared.has(tag));
  const missing = [...declared].filter((tag) => !fired.has(tag));
  for (const line of failures) console.log(line);
  if (unexpected.length || missing.length) {
    console.error(`mdview-ceiling --control ${CONTROL}: FAILED AS A CONTROL. `
      + `moved and not declared: ${unexpected.join(", ") || "none"}; `
      + `declared and not moved: ${missing.join(", ") || "none"}`);
    process.exit(1);
  }
  console.log(`mdview-ceiling --control ${CONTROL}: moved exactly ${[...declared].join(", ")} `
    + `(${ok} clause(s) still held)`);
  process.exit(0);
}

for (const line of failures) console.error(line);
console.log(`mdview-ceiling: ${ok} ok, ${bad} failed`);
process.exit(bad ? 1 : 0);
