// M27's TWO NEW CALLS — `env_get` and `env_set` — through the REAL dispatch table, under plain
// Node, with no browser, no SAB and no OPFS.
//
//   node bench/m27-env/abi-probe.mjs
//   node bench/m27-env/abi-probe.mjs --prove-failure
//   node bench/m27-env/abi-probe.mjs --control=no-bounds      # see CONTROLS below
//   node bench/m27-env/abi-probe.mjs --control=empty-is-unset
//   node bench/m27-env/abi-probe.mjs --control=shared-not-copied
//
// WHAT IS REAL HERE, because that is the whole claim: `buildCalls` from `src/kernel/calls.mjs`
// builds the dispatch table, so a handler is reached by its NUMBER and not by name; the slots come
// from the real `ProcTable`, so the `env` map under test is the one a live process gets; and
// `/proc/<pid>/environ` is rendered by the real `makeProcFS`. There is nothing for a filesystem to
// do — the environment touches no storage — so this needs no volume and no fakes at all, which is
// why it runs in milliseconds.
//
// EVERY REFUSAL IS ASSERTED BY ITS OWN ERRNO NAME. A single "it refused" passes for a call that
// refused for the wrong reason, and the numbers here are WASI preview1's and not Linux's — EEXIST
// is 20, ENOMEM 48, E2BIG 1 — so a clause written against a remembered number fails over a correct
// refusal. `errOf` turns a return into a NAME, so a wrong errno reads as `EINVAL != E2BIG` rather
// than as `-28 != -1`.
//
// THE FIVE REFUSALS ARE FIVE SEPARATE FACTS and each tells a caller something different to do:
// EINVAL means the name is malformed and shortening it will not help, ENAMETOOLONG means the NAME
// is too long, E2BIG means the VALUE is, ENOMEM means the table is full, and ENOENT means it was
// never set. Collapsing any two of those is how a shell comes to retry for ever.
//
// WHAT THIS PROBE CANNOT ASSERT, stated rather than implied: THE INHERITANCE. `new Map(parent.env)`
// lives in `src/kernel/kernel.mjs`'s `spawn`, which needs `self` and a Worker and so does not
// import under Node. The `shared-not-copied` control below is the closest this rig gets — it
// substitutes a SHARE for the copy at the one seam this file can reach, so the clause that would
// catch a shared map is shown capable of firing — and the real spawn is asserted in the browser,
// through `/proc/<pid>/environ`, by `bench/m27-env/proofs.html`.
//
// `--prove-failure` inverts every expectation, so a run that reports no failures has not been
// checked (CLAUDE.md). It exits 0 when the proof SUCCEEDED.

import { buildCalls } from "../../src/kernel/calls.mjs";
import { ProcTable, RUNNING } from "../../src/kernel/table.mjs";
import { makeProcFS } from "../../src/kernel/procfs.mjs";
import { MountTable, FS_PROC, FS_OPFS, MNT_RO } from "../../src/fs/mounts.mjs";
import { VFS } from "../../src/fs/vfs.mjs";
import {
  E, SAB_BYTES, LEN_I32, DATA_OFF, A0,
  SYS_env_get, SYS_env_set, NSYS, SYS_NAME,
  ENV_NAME_MAX, ENV_VALUE_MAX, ENV_MAX, ENV_REMOVE, MAX_INLINE,
  encodeEnvSet, decodeEnvSet, envNameReason,
} from "../../src/abi.mjs";

const INVERT = process.argv.includes("--prove-failure");

/**
 * THE NEGATIVE CONTROLS, as DATA. Inversion alone does not prove a clause is coupled to its
 * subject — an assertion over a constant still inverts and still fires (CLAUDE.md) — so each
 * control names the EXACT set of expectations it must move, and one that moves a different set is a
 * control that verifies something else.
 *
 * All three are re-runnable from the command line with no source edit, which is the base rule.
 */
const CONTROLS = Object.freeze({
  "no-bounds": {
    why: "stores an OVERSIZED name or value, and an entry past the cap, instead of refusing — the "
      + "world where a reader-supplied string is taken at face value. It is SCOPED TO SIZE ALONE "
      + "and a malformed name still takes the real path: its first draft routed EVERY set around "
      + "the handler and so also moved the three shape clauses, which made it a control that any "
      + "refusal-shaped failure satisfied. Narrowing it is what makes the three size clauses "
      + "provably coupled to the three limits",
    fails: [
      "a name past ENV_NAME_MAX is ENAMETOOLONG",
      "a value past ENV_VALUE_MAX is E2BIG",
      "the ENV_MAX'th + 1 NEW name is ENOMEM",
    ],
  },
  "empty-is-unset": {
    why: "makes `env_set FOO=` DELETE instead of storing the empty string, which collapses the two "
      + "states `export FOO=` and `unset FOO` into one. It is the defect `encodeEnvSet` keeps its "
      + "trailing NUL to prevent",
    /* THREE AND NOT TWO, and the third is declared because it was MEASURED rather than predicted.
     * `and removing it makes it ENOENT too` removes a name this world never created, so its
     * `envUnset` answers ENOENT where it owed 0 — a real consequence of the collapse and not noise,
     * so it belongs in the declared set rather than being tolerated as an extra. */
    fails: [
      "a value set to the empty string reads back as the empty string, not ENOENT",
      "and it is PRESENT in /proc/<pid>/environ with nothing after the =",
      "and removing it makes it ENOENT too",
    ],
  },
  "shared-not-copied": {
    why: "hands a child the parent's OWN map instead of a copy — POSIX's contract broken at the one "
      + "seam this rig can reach. A child's `export` then edits its parent's environment, which no "
      + "shell does and which would make every spawned program a way to rewrite the shell that "
      + "started it. The browser half asserts the same property against the REAL spawn",
    /* THE THIRD IS THE DIVERGENCE CLAUSE, declared after measuring: with one shared map a parent's
     * later change to an inherited name is visible to the child at once, which is the same defect
     * read from the other direction. */
    fails: [
      "a child's own set does NOT appear in its parent",
      "and the parent's later set does NOT appear in the child",
      "the child's view of an inherited name survives the parent CHANGING it",
    ],
  },
});

const CONTROL = process.argv.find((a) => a.startsWith("--control="))
  ?.slice("--control=".length);
if (CONTROL && !CONTROLS[CONTROL]) {
  console.error(`no control ${JSON.stringify(CONTROL)}. Declared: `
    + `${Object.keys(CONTROLS).join(", ")}`);
  process.exit(2);
}

const results = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  results.push({ name, ok, got: ok ? undefined : got, want: ok ? undefined : want });
};
const checkThat = (name, ok, detail) =>
  results.push({ name, ok: !!ok, detail: ok ? undefined : detail });

/** A handler's return as something a clause can compare: an errno NAME for a refusal, so a wrong
 *  errno reads as `EINVAL != E2BIG` rather than as `-28 != -1`. */
const errOf = (r) => (r < 0 ? (Object.keys(E).find((n) => E[n] === -r) || `errno ${-r}`) : r);

/* ---- a process table, and two slots: a parent and the child it will spawn ------------------- */

const table = new ProcTable(128);
const parent = table.alloc();
parent.state = RUNNING;
parent.cmdline = "/usr/bin/sh";
parent.cwd = "/";

/* A ROOT MOUNT, because `MountTable.add` refuses a mountpoint before the root and `/proc` is what
 * this probe reads. The VFS is otherwise unused — the environment touches no storage — so it holds
 * no files and the fixed clock is there only because `VFS` has no default one. */
const mounts = new MountTable();
const vfs = new VFS({ owner: { uid: 0, gid: 0 }, now: () => 1_000_000 });
mounts.add("/", { fs: vfs, type: FS_OPFS });
const procfs = makeProcFS({ table: () => table, mounts: () => mounts });
procfs.setDev(mounts.add("/proc", { fs: procfs, type: FS_PROC, flags: MNT_RO }).dev);

const calls = buildCalls({ table, mounts });

/* ---- the call frame: the four fields these two handlers actually touch ---------------------- */

const ENC = new TextEncoder();
const DEC = new TextDecoder();

/** One frame per slot, so a parent and a child are two callers and not one reused register set. */
function frameFor(slot) {
  const sab = new ArrayBuffer(SAB_BYTES);
  return {
    pid: slot.pid,
    uid: 0,
    gid: 0,
    rlen: 0,
    // THE MAP IS THE SLOT'S OWN, by reference: a frame holding a copy would make every clause below
    // a statement about this file rather than about the process table.
    env: slot.env,
    ctl: new Int32Array(sab),
    bytes: new Uint8Array(sab),
  };
}

const pFrame = frameFor(parent);

/** Put bytes in the byte region the way `src/libos/syscall.mjs` does. */
function setRegion(frame, bytes) {
  frame.bytes.set(bytes, DATA_OFF);
  frame.ctl[LEN_I32] = bytes.length;
}

function call(frame, nr, bytes, a0 = 0) {
  setRegion(frame, bytes);
  frame.ctl[A0] = a0 | 0;
  frame.rlen = 0;
  return calls[nr](frame);
}

/** `env_get` as the libos presents it: the STRING, or the errno NAME. */
function envGet(frame, name) {
  const r = call(frame, SYS_env_get, ENC.encode(name));
  if (r < 0) return errOf(r);
  return DEC.decode(frame.bytes.subarray(DATA_OFF, DATA_OFF + r));
}

function envSet(frame, name, value) {
  /* `no-bounds` ROUTES AROUND THE THREE SIZE LIMITS rather than editing them, which is what makes
   * it a world and not a source change: an oversized pair goes straight into the slot's map,
   * exactly as a handler with no bounds checking would have put it.
   *
   * SCOPED TO SIZE, AND THAT SCOPE WAS MEASURED. Bypassing EVERY set also stored a malformed name,
   * so the three shape clauses moved too and the control became one that any refusal-shaped failure
   * satisfied — six of 44 against three declared. A malformed name therefore still takes the real
   * path here, and `shape` is what tells the two apart. */
  if (CONTROL === "no-bounds") {
    const n = String(name);
    const v = String(value);
    const shape = n.length === 0 || n.includes("=") || n.includes("\0");
    const oversized = n.length > ENV_NAME_MAX || v.length > ENV_VALUE_MAX
      || (!frame.env.has(n) && frame.env.size >= ENV_MAX);
    if (!shape && oversized) {
      frame.env.set(n, v);
      return 0;
    }
  }
  /* `empty-is-unset` makes a set-to-empty a DELETE, which is the collapse the trailing NUL exists
   * to prevent. Only the empty value is diverted; everything else takes the real path, so the
   * control cannot be satisfied by a general failure. */
  if (CONTROL === "empty-is-unset" && String(value) === "") {
    frame.env.delete(String(name));
    return 0;
  }
  return errOf(call(frame, SYS_env_set, encodeEnvSet(name, value)));
}

const envUnset = (frame, name) =>
  errOf(call(frame, SYS_env_set, ENC.encode(name), ENV_REMOVE));

/** `/proc/<pid>/environ`, read through the real generated filesystem. */
function environOf(slot) {
  const d = procfs.openDecision({ uid: 0, gid: 0 }, `/${slot.pid}/environ`, {});
  return DEC.decode(d.bytes !== undefined ? d.bytes : d.data);
}

/* ---- PROOF 1: the table carries both calls, reached by number ------------------------------- */

// `buildCalls` throws if a SYS_NAME entry has no handler, so reaching this line is the assertion.
// Stated as a clause anyway, because "the import did not throw" is not a scored expectation.
check("the dispatch table has one row per declared call", calls.length, NSYS);
check("env_get and env_set dispatch by number",
  [typeof calls[SYS_env_get], typeof calls[SYS_env_set]], ["function", "function"]);
check("and SYS_NAME names them at those numbers",
  [SYS_NAME[SYS_env_get], SYS_NAME[SYS_env_set]], ["env_get", "env_set"]);

/* ---- PROOF 2: a fresh process has NO environment ------------------------------------------- */

// The precondition of every clause below. A table that started populated would make "the set
// landed" green for a value that was there all along.
check("a fresh process holds no variables", parent.env.size, 0);
check("and env_get on it is ENOENT", envGet(pFrame, "PATH"), "ENOENT");
check("and /proc/<pid>/environ is empty", environOf(parent), "");

/* ---- PROOF 3: set, get, and the round trip through the byte region ------------------------- */

check("a set answers 0", envSet(pFrame, "PATH", "/usr/bin:/bin"), 0);
check("and the value reads back exactly", envGet(pFrame, "PATH"), "/usr/bin:/bin");
check("a second name does not disturb the first",
  [envSet(pFrame, "HOME", "/Users/Default"), envGet(pFrame, "PATH"), envGet(pFrame, "HOME")],
  [0, "/usr/bin:/bin", "/Users/Default"]);
check("a set over an existing name REPLACES it",
  [envSet(pFrame, "PATH", "/bin"), envGet(pFrame, "PATH")], [0, "/bin"]);
// NUL-SEPARATED, as Linux's is: a value may legally contain a newline, and a newline-separated
// rendering could then not be told from the next entry.
check("/proc/<pid>/environ renders them NUL-separated",
  environOf(parent), "PATH=/bin\0HOME=/Users/Default\0");

/* A VALUE MAY CONTAIN A NEWLINE, which is the whole reason the rendering above is NUL-separated.
 * Asserted rather than assumed, because a reader who takes the separator on trust would not find
 * out until a reader's value had one. */
check("a value carrying a newline round-trips",
  [envSet(pFrame, "MULTI", "a\nb"), envGet(pFrame, "MULTI")], [0, "a\nb"]);
checkThat("and /proc/<pid>/environ still has one record per name",
  environOf(parent).split("\0").filter(Boolean).length === parent.env.size,
  { environ: environOf(parent), size: parent.env.size });
envUnset(pFrame, "MULTI");

/* ---- PROOF 4: an EMPTY value is a state, and it is not `unset` ----------------------------- */

// `export FOO=` is not `unset FOO`, and a design that answered a zero-length reply for both would
// make a shell unable to tell them apart. It is what `encodeEnvSet`'s trailing NUL buys.
check("a value set to the empty string reads back as the empty string, not ENOENT",
  [envSet(pFrame, "EMPTY", ""), envGet(pFrame, "EMPTY")], [0, ""]);
check("and it is PRESENT in /proc/<pid>/environ with nothing after the =",
  environOf(parent).includes("EMPTY=\0"), true);
check("while a name that was never set is still ENOENT", envGet(pFrame, "NEVER"), "ENOENT");
check("and removing it makes it ENOENT too",
  [envUnset(pFrame, "EMPTY"), envGet(pFrame, "EMPTY")], [0, "ENOENT"]);

/* ---- PROOF 5: EVERY REFUSAL, SEPARATELY, BY NAME ------------------------------------------- */

check("an empty name is EINVAL", envSet(pFrame, "", "x"), "EINVAL");
check("a name containing '=' is EINVAL", envSet(pFrame, "A=B", "x"), "EINVAL");
check("a name containing a NUL is EINVAL", envSet(pFrame, "A\0B", "x"), "EINVAL");
check("a name past ENV_NAME_MAX is ENAMETOOLONG",
  envSet(pFrame, "x".repeat(ENV_NAME_MAX + 1), "v"), "ENAMETOOLONG");
check("a name EXACTLY ENV_NAME_MAX is accepted",
  envSet(pFrame, "y".repeat(ENV_NAME_MAX), "v"), 0);
check("a value past ENV_VALUE_MAX is E2BIG",
  envSet(pFrame, "BIG", "v".repeat(ENV_VALUE_MAX + 1)), "E2BIG");
check("a value EXACTLY ENV_VALUE_MAX is accepted",
  envSet(pFrame, "BIG", "v".repeat(ENV_VALUE_MAX)), 0);
check("an unknown bit in a0 is EINVAL",
  errOf(call(pFrame, SYS_env_set, encodeEnvSet("F", "v"), ENV_REMOVE << 1)), "EINVAL");
check("a pair with no NUL separator is EINVAL",
  errOf(call(pFrame, SYS_env_set, ENC.encode("NOSEP"))), "EINVAL");
check("an EMPTY byte region is EINVAL",
  errOf(call(pFrame, SYS_env_set, new Uint8Array(0))), "EINVAL");
check("and env_get with an empty region is EINVAL too",
  errOf(call(pFrame, SYS_env_get, new Uint8Array(0))), "EINVAL");
check("removing a name that is not set is ENOENT", envUnset(pFrame, "ABSENT"), "ENOENT");
check("a get of an over-long name is ENAMETOOLONG",
  envGet(pFrame, "x".repeat(ENV_NAME_MAX + 1)), "ENAMETOOLONG");
check("a get of a malformed name is EINVAL", envGet(pFrame, "A=B"), "EINVAL");

/* THE BOUNDS ARE THE ABI'S AND NOT THIS FILE'S. Read off `src/abi.mjs` so a clause cannot pass
 * against a number this probe invented, and the transport relation is asserted here as well as in
 * `selfTest` because that is what makes every "EXACTLY the max is accepted" clause above reachable
 * at all. */
checkThat("a legal pair fits the byte region",
  ENV_NAME_MAX + 1 + ENV_VALUE_MAX <= MAX_INLINE,
  { need: ENV_NAME_MAX + 1 + ENV_VALUE_MAX, have: MAX_INLINE });

/* ---- PROOF 6: the ENTRY CAP, and the state a reader must not be able to reach --------------- */

// A fresh slot, so the fill starts from a known size rather than from whatever PROOF 5 left.
const capped = table.alloc();
capped.state = RUNNING;
const cFrame = frameFor(capped);
for (let i = 0; i < ENV_MAX; i += 1) envSet(cFrame, `N${i}`, "v");
check("the table fills to exactly ENV_MAX", capped.env.size, ENV_MAX);
check("the ENV_MAX'th + 1 NEW name is ENOMEM", envSet(cFrame, "ONE_MORE", "v"), "ENOMEM");
/* THE CAP MUST NOT BE A TRAP. If a replace were refused at the cap, a reader whose table was full
 * could not even fix their own PATH — `unset` would be the only way out, and a shell reaching for
 * it is already stuck. So the ENOMEM test is `!has(name)` and this is the clause that says so. */
check("but REPLACING a name that is already there still works",
  [envSet(cFrame, "N0", "replaced"), envGet(cFrame, "N0")], [0, "replaced"]);
check("and after a removal there is room for a new one again",
  [envUnset(cFrame, "N1"), envSet(cFrame, "ONE_MORE", "v")], [0, 0]);
// The parent is untouched by any of that: two processes, two maps.
check("the other process's table was not touched by the fill",
  envGet(pFrame, "HOME"), "/Users/Default");

/* ---- PROOF 7: INHERITANCE IS A COPY, at the seam this rig can reach ------------------------ */

/* `src/kernel/kernel.mjs`'s `spawn` does `slot.env = new Map(parent.env)`. That module needs `self`
 * and a Worker, so it does not import here — what this proof asserts is the PROPERTY the copy must
 * have, with `shared-not-copied` substituting the share so the clauses are shown capable of firing.
 * The REAL spawn is asserted in the browser through `/proc/<pid>/environ`. */
const child = table.alloc();
child.state = RUNNING;
child.env = CONTROL === "shared-not-copied" ? parent.env : new Map(parent.env);
const kFrame = frameFor(child);

check("a child starts with everything its parent had",
  [envGet(kFrame, "PATH"), envGet(kFrame, "HOME")], ["/bin", "/Users/Default"]);
envSet(kFrame, "CHILD_ONLY", "yes");
check("a child's own set does NOT appear in its parent", envGet(pFrame, "CHILD_ONLY"), "ENOENT");
envSet(pFrame, "PARENT_LATER", "yes");
check("and the parent's later set does NOT appear in the child",
  envGet(kFrame, "PARENT_LATER"), "ENOENT");
check("the child's view of an inherited name survives the parent CHANGING it",
  [envSet(pFrame, "PATH", "/sbin"), envGet(kFrame, "PATH"), envGet(pFrame, "PATH")],
  [0, "/bin", "/sbin"]);

/* ---- PROOF 8: the codec and the name rule, as the kernel reaches them ---------------------- */

// `src/abi.mjs`'s own selfTest asserts these too. They are here as well because this file is where
// a reader looks to see what the kernel refuses, and the two assertions have different audiences.
check("encodeEnvSet/decodeEnvSet are inverses over an empty value",
  decodeEnvSet(encodeEnvSet("K", "")), { name: "K", value: "" });
check("a pair with a second NUL does not decode",
  decodeEnvSet(new Uint8Array([65, 0, 66, 0])), null);
check("envNameReason accepts a legal name and refuses each illegal shape",
  [envNameReason("OK") === "", envNameReason("") !== "", envNameReason("A=B") !== "",
   envNameReason("A\0B") !== "", envNameReason("z".repeat(ENV_NAME_MAX + 1)) !== ""],
  [true, true, true, true, true]);

/* ---- the verdict ---------------------------------------------------------------------------- */

const scored = results.map((r) => ({ ...r, ok: INVERT ? !r.ok : r.ok }));
const failed = scored.filter((r) => !r.ok);
for (const r of scored) {
  const line = `${r.ok ? "ok  " : "FAIL"}  ${r.name}`;
  if (r.ok) console.log(line);
  else {
    console.log(`${line}\n        got  ${JSON.stringify(r.got ?? r.detail)}`
      + `${r.want === undefined ? "" : `\n        want ${JSON.stringify(r.want)}`}`);
  }
}
console.log(`\n${scored.length - failed.length}/${scored.length} expectations`
  + `${INVERT ? " INVERTED" : ""}`);
if (INVERT) {
  // A PROOF THAT SUCCEEDED EXITS 0, which is `scripts/check.py --prove-failure`'s convention:
  // non-zero is reserved for a proof that failed to fail.
  const flipped = results.length - results.filter((r) => r.ok).length;
  console.log(`--prove-failure: ${results.length} expectation(s) inverted, `
    + `${flipped} were already failing`);
  process.exit(flipped === 0 ? 0 : 1);
}
if (CONTROL) {
  // THE NAMED SET, IN BOTH DIRECTIONS. A control satisfied by any failure verifies nothing, so an
  // extra failure is as much a defect as a missing one.
  const want = new Set(CONTROLS[CONTROL].fails);
  const got = new Set(failed.map((r) => r.name));
  const missing = [...want].filter((n) => !got.has(n));
  const extra = [...got].filter((n) => !want.has(n));
  console.log(`\ncontrol ${CONTROL}: ${CONTROLS[CONTROL].why}`);
  console.log(`  moved ${got.size} of ${results.length}; declared ${want.size}`);
  for (const n of missing) console.log(`  DID NOT MOVE (declared): ${n}`);
  for (const n of extra) console.log(`  MOVED BUT NOT DECLARED: ${n}`);
  console.log(missing.length || extra.length
    ? "CONTROL FAILED: the set that moved is not the set declared"
    : "CONTROL HELD: exactly the declared expectations moved");
  process.exit(missing.length || extra.length ? 1 : 0);
}
process.exit(failed.length === 0 ? 0 : 1);
