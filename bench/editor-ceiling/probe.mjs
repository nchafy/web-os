// THE EDITOR'S DEADLINE: does it bound IDLE TIME, or the session?
//
// The owner's report was one line: "Editor closes unexpectedly after a while." The after-a-while is
// exactly 120 seconds — `src/bin/editor.mjs` measured its deadline from `t0`, the program's start,
// so a document being typed into closed itself mid-sentence. That is constraint 239 already decided
// for `term` and broken again here, and the editor is the worst window in this shell to break it in:
// it is the one a reader keeps open longest, and the one holding unsaved bytes.
//
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/editor-ceiling/probe.mjs
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/editor-ceiling/probe.mjs --list
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/editor-ceiling/probe.mjs \
//       --control from-the-start
//
// WHY THIS DRIVES THE REAL LOOP AND NOT A PREDICATE. The arithmetic is not the subject — `now - X >
// ceiling` is correct for either X — so a clause over an extracted pure function would assert its
// own copy of the bug's absence and pass over the program that shipped. What distinguishes the two
// worlds is WHICH READING the loop subtracts, which is only observable by running the loop. So the
// env here is a double and the clock is the real one: every poll burns wall time, and a deadline of
// a few hundred milliseconds makes a two-minute defect measurable in under a second.
//
// THE DOUBLE IS NOT GENTLER THAN THE KERNEL where it matters to this subject (constraint 98):
// `poll` returns `{nready, fds}` with `nready` the kernel's own count and `fds` the caller's own
// pollfd set echoed back, which is what `src/libos/syscall.mjs` does. A double that always reported
// a ready descriptor would make the deadline unreachable and every clause here vacuous, so the idle
// arm is the one that keeps `nready: 0` meaningful.
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import * as realEditor from "/src/bin/editor.mjs";
import * as std from "/src/libos/std.mjs";
import { ADVANCE_TEXT } from "/src/kernel/advance.mjs";
import { procDouble } from "../doubles.mjs";
import {
  WEV_KEY, POLLIN, POLLHUP, S_IFDIR, S_IFREG, packKeyBytes,
} from "/src/abi.mjs";

const args = process.argv.slice(2);
const LIST = args.includes("--list");
const CONTROL = (() => {
  const i = args.indexOf("--control");
  return i >= 0 ? args[i + 1] : null;
})();

/**
 * THE CONTROLS, each with the file it breaks, the needle it replaces, and the clause tags it
 * declares it must move. The declaration is the gate: a control that moves a clause it did not name
 * — or fails to move one it did — fails the run.
 */
const CONTROLS = {
  "from-the-start": {
    what: "THE WORLD THAT SHIPPED: the deadline is measured from the program's start, so an "
      + "editor closes while it is being typed into",
    file: "src/bin/editor.mjs",
    find: "    if (performance.now() - lastWake > ceiling) {",
    with: "    if (performance.now() - t0 > ceiling) {",
    moves: ["busy-outlives-its-deadline", "busy-typed"],
  },
  "never-wakes": {
    what: "the wake is counted but the clock is not reset, which is the same defect reached by "
      + "the other half of the pair and reads as a correct deadline in the account",
    file: "src/bin/editor.mjs",
    find: "      lastWake = performance.now();",
    with: "      lastWake = lastWake;",
    moves: ["busy-outlives-its-deadline", "busy-typed"],
  },
};

if (LIST) {
  for (const [name, c] of Object.entries(CONTROLS)) {
    console.log(`${name}\n  ${c.what}\n  moves: ${c.moves.join(", ")}`);
  }
  process.exit(0);
}

let ok = 0;
let bad = 0;
const failures = [];
/** Which clauses fired, by TAG, so a control is scored on a NAMED subset. */
const fired = new Set();

function clause(tag, what, got, want) {
  const pass = JSON.stringify(got) === JSON.stringify(want);
  if (pass) { ok += 1; return; }
  bad += 1;
  fired.add(tag);
  failures.push(`  ${tag}  ${what}\n      got  ${JSON.stringify(got)}`
    + `\n      want ${JSON.stringify(want)}`);
}

/**
 * THE PATCHED MODULE, built from the real file's own bytes, with the needle counted first.
 *
 * A needle that matches twice patches a site the control is not about, and one that matches zero
 * times patches nothing and scores a correct tree as the broken one. Both exit rather than run.
 */
async function patched(control) {
  const src = readFileSync(control.file, "utf8");
  const hits = src.split(control.find).length - 1;
  if (hits !== 1) {
    console.error(`editor-ceiling: the needle for this control appears ${hits} times in `
      + `${control.file}, not once — the source has drifted and the control would verify nothing`);
    process.exit(4);
  }
  const out = join(tmpdir(), `editor-ceiling-${process.pid}-${Date.now()}.mjs`);
  writeFileSync(out, src.replace(control.find, control.with));
  try {
    return await import(pathToFileURL(out).href);
  } finally {
    rmSync(out, { force: true });
  }
}

let EDITOR = realEditor;
if (CONTROL) {
  const c = CONTROLS[CONTROL];
  if (!c) {
    console.error(`editor-ceiling: no such control: ${CONTROL}`);
    process.exit(2);
  }
  EDITOR = await patched(c);
}

/* ---- THE CLOCK, BURNED AND NOT SLEPT ------------------------------------------------------------
 *
 * `run` is SYNCHRONOUS, so there is no point in the loop a timer could fire at: an `await` cannot be
 * inserted into a program this probe is not allowed to edit. A busy wait is therefore the only way
 * to advance the clock the program reads, and it is cheap at these durations — the whole run burns
 * well under a second of CPU.
 *
 * It reads `performance.now()` because that is what the program reads. `Date.now()` is a different
 * clock and can step; a probe comparing one to the other would be measuring the pair. */
function burn(ms) {
  const until = performance.now() + ms;
  while (performance.now() < until) { /* the clock is the point */ }
}

/* ---- THE FILESYSTEM, AS MUCH OF ONE AS THE SETUP PATH ASKS FOR ---------------------------------
 *
 * `/dev/advance` carries the REAL table out of `src/kernel/advance.mjs`, not a stub: the editor
 * refuses to run without one that decodes (`advanceWhy`), and a hand-written table would be this
 * probe asserting against its own numbers. The home directory exists so `std.sessionDir` answers the
 * session tree rather than the read-only base — that branch is not this probe's subject, and leaving
 * it to fall back would put a `why` in the account for an unrelated reason. */
const HOME = "/home/nchafy";

function fsDouble() {
  const files = new Map([
    ["/dev/advance", ADVANCE_TEXT],
  ]);
  const dirs = new Set(["/", "/home", HOME, `${HOME}/.config`, "/dev"]);
  const open = new Map();
  let next = 3;
  const enc = new TextEncoder();
  return {
    writes: [],
    stat(path) {
      if (dirs.has(path)) return { mode: S_IFDIR | 0o755, size: 0, mtimeMs: 0 };
      if (files.has(path)) return { mode: S_IFREG | 0o644, size: files.get(path).length, mtimeMs: 0 };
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
      const h = open.get(fd);
      if (!h) return -8; // EBADF
      const n = Math.min(len, h.bytes.length - h.at);
      buf.set(h.bytes.subarray(h.at, h.at + n), off);
      h.at += n;
      return n;
    },
    write(fd, bytes) { this.writes.push({ fd, n: bytes.length }); return bytes.length; },
    fsync() { return 0; },
    close(fd) { open.delete(fd); return 0; },
  };
}

/* ---- THE WINDOW, AND THE POLL THAT IS THE WHOLE RIG --------------------------------------------- */

const keyEvent = (ch) => {
  const packed = packKeyBytes(std.bytes(ch));
  return { type: WEV_KEY, mods: 0, a: packed.a, b: packed.b, c: 0 };
};

/**
 * Drive the real `run` with a scripted poll.
 *
 * `ready(n)` answers whether the nth poll finds a descriptor ready; `burnMs` is the wall time each
 * poll costs, standing in for the `POLL_MS` a real `poll` would block for. `pollCap` is the error
 * path and not a timeout: a loop that is never going to meet its deadline must end the run with a
 * name rather than hang the probe, so reaching the cap is reported as its own verdict.
 */
function drive({ ceiling, ready, burnMs = 40, pollCap = 400, keys = "x" }) {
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
    setModal: () => 0,
    menu: (fd, x, y, items) => items.length,
    read: () => {
      const out = pending;
      pending = [];
      return out;
    },
  };
  const env = {
    argv: ["editor", "--ceiling", String(ceiling)],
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
           * up" — an invented errno would be a refusal this ABI does not carry.
           *
           * IMPORTED AND NOT SPELLED. This was `0x08`, which is POLLERR, and it ended the run only
           * because the program ORs the three error bits in one test: narrow that handler to
           * POLLHUP and the cap would answer `nready: 1` for ever, reset `lastWake` on every poll,
           * and HANG — the one outcome the cap exists to prevent. */
          return { nready: 1, fds: set.map((p, i) => ({ ...p, revents: i === 0 ? POLLHUP : 0 })) };
        }
        burn(burnMs);
        const isReady = ready(polls);
        if (isReady) pending = [keyEvent(keys)];
        return {
          nready: isReady ? 1 : 0,
          fds: set.map((p, i) => ({ ...p, revents: isReady && i === 0 ? POLLIN : 0 })),
        };
      },
    },
  };
  const account = EDITOR.run(env);
  return { account, draws, polls, capped };
}

/* ---- ARM ONE: AN IDLE EDITOR STILL CLOSES ------------------------------------------------------
 *
 * The deadline's whole reason. A parked `poll` raises no error, so a stopped editor and a waiting
 * one are the same reading from outside, and without this arm "it survives being used" also
 * describes a deadline that was deleted. */
{
  const CEILING = 200;
  const r = drive({ ceiling: CEILING, ready: () => false });

  clause("idle-closes", "an editor nothing touches closes on its own deadline, and names it",
    { why: r.account.why, capped: r.capped },
    { why: `idle for ${CEILING} ms with the document still open`, capped: false });

  clause("idle-woke-never", "nothing woke it, so the deadline was reached by silence and not by "
    + "an event the rig delivered",
    { wakes: r.account.wakes, polled: r.account.polls > 1 }, { wakes: 0, polled: true });

  /* THE WINDOW WAS DRAWN BEFORE THE DEADLINE WAS EVER TESTED, which is constraint 239's second
   * paragraph: setup is the editor STARTING and not the editor idling. Against `t0` a deadline this
   * short is spent before the first frame. */
  clause("idle-drew-first", "the window was created, surfaced and painted before the deadline "
    + "closed it", { win: r.account.win, painted: r.draws.length > 0 }, { win: 1, painted: true });
}

/* ---- ARM TWO: AN EDITOR BEING TYPED INTO DOES NOT ----------------------------------------------
 *
 * The reported defect. Every poll finds a key, so the reader never stops — and the program must
 * outlive its own deadline by a wide margin rather than exiting at it.
 *
 * THE MARGIN IS MEASURED AND NOT TOLERATED. `--ceiling 200` with 40 ms of burn per poll means the
 * deadline passes at poll 6 and the run continues to poll 20, so a surviving editor reports an `ms`
 * of roughly four deadlines and a closing one reports roughly one. The two are not adjacent numbers,
 * which is what lets the clause assert a FLOOR rather than a window. */
{
  const CEILING = 200;
  const WAKES = 20;
  const r = drive({ ceiling: CEILING, ready: (n) => n <= WAKES });

  clause("busy-outlives-its-deadline",
    "an editor woken past its deadline is still open, having lived several deadlines",
    { lived: r.account.ms > CEILING * 2, wakes: r.account.wakes, capped: r.capped },
    { lived: true, wakes: WAKES, capped: false });

  clause("busy-then-idle-closes", "and it closes once the typing stops, by the same deadline",
    r.account.why, `idle for ${CEILING} ms with the document still open`);

  /* THE TEXT ACTUALLY ARRIVED, so the wakes were keys a program acted on and not records it
   * dropped. A rig whose events never reached the document would report the same `wakes`. */
  clause("busy-typed", "the woken keys reached the document", r.account.keys, WAKES);
}

/* ---- THE FLAG ITSELF: REFUSED, NOT SILENTLY DEFAULTED (constraint 173) ------------------------- */
{
  const badValue = (raw) => {
    const argv = raw === undefined ? ["editor", "--ceiling"] : ["editor", "--ceiling", raw];
    const out = [];
    /* `std.complain` RETURNS THE CODE AND NOT AN ACCOUNT, which is what every other refusal in this
     * program returns too — so the reading is the number, and a clause expecting an object would
     * pass over a program that accepted the value. */
    const exit = EDITOR.run({
      argv,
      fs: fsDouble(),
      win: { create: () => ({ win: 1, fd: 3 }) },
      proc: procDouble(),
      std,
      write: (fd, bytes) => { out.push(std.text(bytes)); return bytes.length; },
      tty: { poll: () => ({ nready: 0, fds: [] }) },
    });
    return { exit, said: out.join("").includes("--ceiling") };
  };

  clause("ceiling-refuses-zero", "`--ceiling 0` is refused and not read as the default",
    badValue("0"), { exit: std.EXIT_USAGE, said: true });
  clause("ceiling-refuses-words", "`--ceiling abc` is refused and not read as the default",
    badValue("abc"), { exit: std.EXIT_USAGE, said: true });
  clause("ceiling-refuses-nothing", "`--ceiling` with no value is refused",
    badValue(undefined), { exit: std.EXIT_USAGE, said: true });
}

/* ---- THE SCORE, AND A CONTROL SCORED ON ITS OWN DECLARATION ------------------------------------ */
if (CONTROL) {
  const c = CONTROLS[CONTROL];
  const declared = new Set(c.moves);
  const missed = c.moves.filter((t) => !fired.has(t));
  const extra = [...fired].filter((t) => !declared.has(t));
  console.log(`editor-ceiling --control ${CONTROL}: ${ok} ok, ${bad} failed`);
  if (failures.length) console.log(failures.join("\n"));
  if (missed.length || extra.length) {
    if (missed.length) console.error(`  DECLARED BUT DID NOT MOVE: ${missed.join(", ")}`);
    if (extra.length) console.error(`  MOVED BUT NOT DECLARED: ${extra.join(", ")}`);
    process.exit(4);
  }
  console.log(`  moved exactly what it declared: ${c.moves.join(", ")}`);
  process.exit(0);
}

console.log(`editor-ceiling: ${ok} ok, ${bad} failed`);
if (failures.length) {
  console.log(failures.join("\n"));
  process.exit(1);
}
