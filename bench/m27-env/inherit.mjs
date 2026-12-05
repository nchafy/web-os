// M27's ONE CLAUSE THE NODE RIG CANNOT REACH: DOES AN ENVIRONMENT REALLY REACH A CHILD, AND IS IT
// A COPY?
//
// `bench/m27-env/abi-probe.mjs` asserts both calls, all five refusals and both bounds through the
// REAL dispatch table under plain Node — but `new Map(parent.env)` lives in
// `src/kernel/kernel.mjs`'s `spawn`, and that module needs `self` and a Worker, so it does not
// import there. What the node probe asserts is the PROPERTY a copy must have, at a seam it builds
// itself. This file asserts it against THE REAL SPAWN, on a real kernel, with two real processes.
//
// THE TEST POSIX'S CONTRACT ACTUALLY NAMES, in four parts, and each is its own clause:
//
//   1. the parent sets, spawns, and the CHILD SEES IT                   (it is inherited)
//   2. the child sets its own, and the PARENT DOES NOT SEE IT           (it is a copy, not a share)
//   3. the parent sets another AFTER the spawn, and the CHILD DOES NOT  (the same, read the other
//                                                                       way round)
//   4. and the child's own view of an inherited name does not follow the parent CHANGING it
//
// 2 AND 3 ARE NOT THE SAME CLAUSE. A share would fail both, but so would two other designs: a map
// copied at the wrong moment fails 3 and passes 2, and a child writing through to its parent fails
// 2 and passes 3. Collapsing them would leave one of those undetectable.
//
// WHY TWO PIPES AND NOT A SLEEP. Clause 3 needs the child ALIVE at a moment the parent chooses —
// after the parent's second set — and a timing-based rendezvous is a race that passes on a fast
// machine and reports a product defect on a slow one. So the child reports, then BLOCKS on a read;
// the parent sets, reads the child's `/proc/<pid>/environ`, then writes one byte to release it. The
// pipes are the barrier, which is identity rather than timing (CLAUDE.md).
//
// AND THE PARENT READS THE CHILD'S ENVIRONMENT FROM OUTSIDE, through `/proc/<pid>/environ`. That is
// what the procfs row is for: the child's own report of what it holds is the child's word for it,
// and a child that simply printed what it had just been handed would satisfy a clause about
// inheritance without inheriting anything. Both readings are taken and BOTH are asserted, because
// they are different evidence — `childSays` is the syscall's answer inside the child, `childEnviron`
// is the kernel's own map read by another process.

import { SPAWN_DUP2, SPAWN_CLOSE, O_CREAT, O_TRUNC, O_WRONLY, EINTR } from "/src/abi.mjs";

/** The names this proof writes. Distinct per role so a clause can never be satisfied by the other
 *  side's variable, and prefixed so they cannot collide with anything the session already holds. */
const INHERITED = "M27_INHERITED";
const CHILD_ONLY = "M27_CHILD_ONLY";
const PARENT_LATER = "M27_PARENT_LATER";
const CHANGED = "M27_CHANGED";

/** Long enough that a blocked read is a real barrier and short enough that a broken run reports
 *  rather than hangs out the harness's own ceiling. */
const CEILING_MS = 20000;

/** `/proc/<pid>/environ` as a `{name: value}` object. NUL-SEPARATED, which is the format
 *  `src/kernel/procfs.mjs` publishes and the reason it publishes that one: a value may contain a
 *  newline, so a newline-separated rendering could not be split. */
function environOf(env, pid) {
  const text = env.std.readFileText(env, `/proc/${pid}/environ`);
  if (typeof text === "number") return { error: env.std.errnoName(text) };
  const out = {};
  for (const record of text.split("\0")) {
    if (!record) continue;
    const cut = record.indexOf("=");
    // A record with no `=` is malformed rather than a name with no value: `env_set` refuses an `=`
    // in a NAME, so the first one is always the separator.
    if (cut < 0) continue;
    out[record.slice(0, cut)] = record.slice(cut + 1);
  }
  return out;
}

/** `env_get` as a value or the errno NAME, so a clause reads `ENOENT` rather than `-44`. */
function get(env, name) {
  const got = env.proc.envGet(name);
  return typeof got === "string" ? got : env.std.errnoName(got);
}

/* ---------------------------------------------------------------------------------------------
 * THE CHILD, AS SOURCE THE PARENT INSTALLS.
 *
 * A PROGRAM COMES OUT OF THE FILESYSTEM AND NOT OFF A URL. `spawn` resolves its path against the
 * caller's cwd and credential (`src/kernel/exec.mjs`), and `/bench` is not mounted — this file is
 * reachable only because the PAGE hands the kernel a `programUrl`, which is a page privilege a
 * process does not have. So the first `spawn` of `/bench/m27-env/inherit.mjs` answered -ENOENT,
 * measured, and the child has to be a real file.
 *
 * It is written to `/tmp` rather than added to `src/kernel/providerfs.mjs`'s `USR_ENTRIES`, because
 * a bench program in the shipped base is a row every reader's `/usr/bin` carries for one proof's
 * sake. `bench/m24-pkg` is the precedent for a program arriving through the filesystem at run time.
 *
 * THE MODE IS 0o755 AND THAT IS LOAD-BEARING. `bench/m24-pkg/probe.mjs` measured that this
 * filesystem requires an execute bit EVEN FOR ROOT — a 0o600 file is refused exec for uid 0 — so
 * the bit is set at CREATE, because `open`'s mode applies only then.
 *
 * It reports twice, once before the parent's later set and once after, and the two reports are what
 * clauses 3 and 4 compare from the inside.
 * ------------------------------------------------------------------------------------------- */
const CHILD_PATH = "/tmp/m27-child.mjs";
const CHILD_MODE = 0o755;

const CHILD_SOURCE = `
// Written by bench/m27-env/inherit.mjs. The child half of M27's inheritance proof.
const N = ${JSON.stringify({ INHERITED, CHILD_ONLY, PARENT_LATER, CHANGED })};
const get = (env, name) => {
  const got = env.proc.envGet(name);
  return typeof got === "string" ? got : env.std.errnoName(got);
};
export function run(env) {
  // Its OWN variable, which the parent must not come to hold. Set FIRST, so it is in place before
  // the parent reads this child's map from outside.
  const setOwn = env.proc.envSet(N.CHILD_ONLY, "child");

  /* THE READY LINE, AND IT IS A BARRIER AND NOT A COURTESY. The parent reads this child's map from
   * outside, and without this line it would be racing the child's very first statement: measured,
   * the parent read \`/proc/<child>/environ\` before this process had run at all and saw the pure
   * inherited copy, so three clauses went red for a write that had simply not happened yet. The
   * parent waits for this line before it reads anything. */
  env.std.say(env, JSON.stringify({ phase: "ready", setOwn }) + "\\n");

  /* THE SECOND BARRIER, AND IT COMES BEFORE THE ONE REPORT. A blocking read on fd 0: the parent writes a
   * byte once it has made the LATER set that clause 3 is about. Reporting after the barrier means
   * the report provably happened after that set, so there is no second report and no requirement
   * that this process outlive anything.
   *
   * It was two reports with the barrier in the middle, and that version needed the child ALIVE at a
   * moment the parent chose — which made every red clause ambiguous between a product defect and a
   * dead child. One report after one barrier removes the ambiguity rather than timing it.
   *
   * -EINTR IS RETRIED. \`src/libos/syscall.mjs\`'s \`read\` hands EINTR straight back to its caller
   * rather than retrying, and a parked process is re-armed on a finite interval (constraint 46), so
   * a reader that treated EINTR as "no byte" would exit before its parent ever released it. */
  let n = 0;
  for (;;) {
    n = env.fs.read(0, new Uint8Array(1));
    if (n !== -${EINTR}) break;
  }

  /* THE READ'S OWN RESULT TRAVELS IN THE REPORT. Without it a red clause cannot be told from a
   * barrier that never closed, which is exactly the diagnosis this rig had to make about itself. */
  env.std.say(env, JSON.stringify({
    phase: "report",
    setOwn,
    barrier: n,
    childOnly2: get(env, N.CHILD_ONLY),
    inherited: get(env, N.INHERITED),
    childOnly: get(env, N.CHILD_ONLY),
    parentLater: get(env, N.PARENT_LATER),
    changed: get(env, N.CHANGED),
  }) + "\\n");
  return { exit: n === 1 ? 0 : 3 };
}
`;

/** Install the child. Returns "" on success or the reason, so the caller makes it a clause. */
function installChild(env) {
  const fd = env.fs.open(CHILD_PATH, O_WRONLY | O_CREAT | O_TRUNC, CHILD_MODE);
  if (fd < 0) return `open answered ${env.std.errnoName(fd)}`;
  try {
    const bytes = new TextEncoder().encode(CHILD_SOURCE);
    let at = 0;
    while (at < bytes.length) {
      const n = env.fs.write(fd, bytes.subarray(at));
      // A SHORT WRITE IS NOT AN ERROR AND A ZERO ONE IS: looping on 0 would spin for ever.
      if (n <= 0) return `write answered ${env.std.errnoName(n)} after ${at} of ${bytes.length}`;
      at += n;
    }
  } finally {
    env.fs.close(fd);
  }
  /* THE BIT, ASSERTED RATHER THAN ASSUMED. `open`'s mode applies only on create, so a re-run over
   * an existing file would carry the old mode — and this proof runs against a volume that may
   * already hold one. */
  const st = env.fs.stat(CHILD_PATH);
  if (typeof st !== "object") return `stat answered ${env.std.errnoName(st)}`;
  if (!(st.mode & 0o100)) {
    const r = env.fs.chmod(CHILD_PATH, CHILD_MODE);
    if (r < 0) return `chmod answered ${env.std.errnoName(r)}`;
  }
  return "";
}

/* ---------------------------------------------------------------------------------------------
 * THE PARENT.
 * ------------------------------------------------------------------------------------------- */
async function runParent(env) {
  const r = { clauses: [], notes: [], pid: env.pid };
  const clause = (tag, ok, why) => r.clauses.push({ tag, ok: ok === true, why: String(why) });

  // STATE BEFORE ANYTHING, which is the precondition every clause below rests on: a session that
  // already held these names would make "the child saw it" green for a value nobody set.
  const before = environOf(env, env.pid);
  clause("the parent starts without the names this proof writes",
    !(INHERITED in before) && !(CHILD_ONLY in before) && !(PARENT_LATER in before),
    JSON.stringify(before));

  const setR = env.proc.envSet(INHERITED, "parent");
  clause("the parent can set a variable", setR === 0, `env_set answered ${setR}`);
  /* THE RAW BYTES, so a disagreement between `env_get` and `/proc/<pid>/environ` is visible as
   * evidence rather than inferred from a clause going red. */
  r.notes.push(`/proc/${env.pid}/environ right after the first set: `
    + JSON.stringify(env.std.readFileText(env, `/proc/${env.pid}/environ`)));
  r.notes.push(`env_get(${INHERITED}) right after it: ${JSON.stringify(get(env, INHERITED))}`);
  const changedR = env.proc.envSet(CHANGED, "first");
  clause("and a second one it will later change", changedR === 0,
    `env_set answered ${changedR}`);

  /* TWO PIPES: the child's stdout and the child's stdin. `pipe2` answers `{rfd, wfd}`. */
  const out = env.proc.pipe2();
  const inn = env.proc.pipe2();
  if (typeof out === "number" || typeof inn === "number") {
    clause("two pipes", false, `pipe2 answered ${out} / ${inn}`);
    return { ...r, exit: 1 };
  }
  clause("two pipes", true, "ok");

  /* THE CHILD HAS TO BE A REAL FILE. Its own clause, because an install that failed reads
   * downstream as "the inheritance did not work" — and that is the wrong diagnosis to hand a
   * reader. */
  const installed = installChild(env);
  clause("the child program installed into the filesystem", installed === "",
    installed || `wrote ${CHILD_PATH} mode 0o${CHILD_MODE.toString(8)}`);
  if (installed) return { ...r, exit: 1 };

  /* THE SPAWN. `SPAWN_DUP2` puts the child's ends on 0 and 1 and `SPAWN_CLOSE` drops the parent's
   * ends INSIDE the child — a child still holding the read end of its own stdout pipe keeps that
   * pipe from ever reaching EOF. The same rule `src/bin/sh.mjs` follows for a pipeline.
   *
   * A CLOSE MUST NOT NAME A NUMBER A DUP2 ALREADY TARGETED, AND THAT IS NOT A HYPOTHETICAL. A
   * bench process is spawned by the PAGE and has no stdin, so fd 0 is free and `pipe2` — which
   * hands out the lowest free numbers — returned `out.rfd === 0`. The actions run in order, so
   * `DUP2 inn.rfd -> 0` repurposed fd 0 and the later `CLOSE out.rfd` then closed fd 0, which was
   * by then the child's own barrier. Measured: the child's `read(0)` answered -EBADF, it exited
   * without ever blocking, and five clauses went red over a rig defect — including one that passed
   * VACUOUSLY because the parent was racing a child that had already gone.
   *
   * So the closes are DERIVED rather than written: every parent-end number that is not a dup2
   * target. The kernel's own loop warns about the same hazard from the other side ("a prior CLOSE
   * may have taken it"), which is the hint that reading the numbers is not optional. */
  const TARGETS = [0, 1];
  const actions = [
    { op: SPAWN_DUP2, a: inn.rfd, b: 0 },
    { op: SPAWN_DUP2, a: out.wfd, b: 1 },
  ].filter((a) => a.a !== a.b);
  for (const fd of [out.rfd, out.wfd, inn.rfd, inn.wfd]) {
    if (!TARGETS.includes(fd)) actions.push({ op: SPAWN_CLOSE, a: fd, b: 0 });
  }
  r.fds = { out, inn, actions };
  const pid = env.proc.spawn(CHILD_PATH, ["m27-child"], actions);
  clause("the child spawned", pid > 0, `spawn answered ${pid}`);
  if (pid <= 0) return { ...r, exit: 1 };
  r.childPid = pid;

  /* The parent's own copies of the child's ends go, for the same EOF reason in the other
   * direction. */
  env.fs.close(out.wfd);
  env.fs.close(inn.rfd);

  /** Read one newline-terminated JSON line from the child. A LINE AT A TIME rather than a
   *  whole-pipe slurp: a slurp waits for EOF, and the child's single report is written while it is
   *  still running, so a slurp would block until the child exited for a reason this proof has not
   *  caused yet. */
  let pending = "";
  const line = () => {
    const from = performance.now();
    for (;;) {
      const cut = pending.indexOf("\n");
      if (cut >= 0) {
        const got = pending.slice(0, cut);
        pending = pending.slice(cut + 1);
        return got;
      }
      if (performance.now() - from > CEILING_MS) return null;
      const buf = new Uint8Array(4096);
      const n = env.fs.read(out.rfd, buf);
      // -EINTR IS NOT EOF. A parked reader is re-armed on a finite interval (constraint 46) and
      // `src/libos/syscall.mjs`'s `read` hands the EINTR straight back, so treating it as the end
      // of the stream loses a line that is about to arrive — which is exactly the rig defect that
      // cost this proof four red clauses on its first run.
      if (n === -EINTR) continue;
      // EOF, or a real refusal. Either way there is no further line and the caller must say so
      // rather than spin: a swallowed failure here would read as a clause that was never reached.
      if (n <= 0) {
        r.notes.push(`the pipe gave ${n === 0 ? "EOF" : env.std.errnoName(n)} with `
          + `${JSON.stringify(pending)} pending`);
        return null;
      }
      pending += new TextDecoder().decode(buf.subarray(0, n));
    }
  };

  const parse = (what) => {
    const text = line();
    if (text === null) {
      r.notes.push(`the child sent no ${what} line`);
      return null;
    }
    try {
      return JSON.parse(text);
    } catch (e) {
      r.notes.push(`the child's ${what} line did not parse: ${text}`);
      return null;
    }
  };

  /* THE CHILD'S READY LINE. Read BEFORE anything else, because every reading below is of the
   * child's own map and the child has to have written to it first. A blocking read on the pipe is
   * identity and not timing (CLAUDE.md): it returns when the child has spoken, not after a guess. */
  const ready = parse("ready");
  clause("the child announced that it had set its own variable",
    !!ready && ready.setOwn === 0, JSON.stringify(ready));
  if (!ready) return { ...r, exit: 1 };

  /* ---- THE READINGS FROM OUTSIDE, taken while the child is BLOCKED on its barrier ---------
   *
   * The child sets its own variable and then parks in `read(0)`, so this is a window the parent
   * controls rather than one it races: nothing here depends on how fast the child got started.
   *
   * THE LIVENESS CLAUSE COMES FIRST AND IT IS WHAT STOPS THE REST BEING VACUOUS. `teardown` clears
   * the map, so a child that had already exited reads as an EMPTY environ — and "PARENT_LATER is
   * not in {}" is green for a proof that measured a corpse. Measured: an earlier draft of this file
   * passed clause 3 exactly that way.
   */
  const childEnviron = environOf(env, pid);
  r.childEnviron = childEnviron;
  clause("the child is ALIVE and holds its own map, so no clause below can pass over an empty one",
    childEnviron[INHERITED] === "parent" && childEnviron[CHILD_ONLY] === "child",
    JSON.stringify(childEnviron));

  /* ---- CLAUSE 1: it is INHERITED ---------------------------------------------------------- */
  clause("CLAUSE 1 — the kernel's map for the child carries what the parent set BEFORE the spawn",
    childEnviron[INHERITED] === "parent", JSON.stringify(childEnviron));

  /* ---- CLAUSE 2: it is a COPY — the child's own set does not reach the parent ------------- */
  const parentNow = environOf(env, env.pid);
  clause("CLAUSE 2 — the child's own variable is NOT in its parent's map",
    !(CHILD_ONLY in parentNow) && Object.keys(parentNow).length > 0, JSON.stringify(parentNow));
  clause("and the parent's own env_get for it is ENOENT",
    get(env, CHILD_ONLY) === "ENOENT", get(env, CHILD_ONLY));
  // The child really did set it — otherwise clause 2 is green because nothing happened anywhere.
  clause("while the CHILD does hold it, so clause 2 is not green over an absent write",
    childEnviron[CHILD_ONLY] === "child", JSON.stringify(childEnviron));

  /* ---- CLAUSE 3 and 4: the parent's LATER changes do not reach the child ------------------- */
  const laterR = env.proc.envSet(PARENT_LATER, "after");
  clause("the parent can set a variable after the spawn", laterR === 0,
    `env_set answered ${laterR}`);
  const changedAgain = env.proc.envSet(CHANGED, "second");
  clause("and change one the child inherited", changedAgain === 0,
    `env_set answered ${changedAgain}`);

  const childEnvironLater = environOf(env, pid);
  clause("the child is STILL alive after the parent's later set",
    childEnvironLater[CHILD_ONLY] === "child", JSON.stringify(childEnvironLater));
  clause("CLAUSE 3 — the parent's LATER variable is NOT in the child's kernel map",
    !(PARENT_LATER in childEnvironLater), JSON.stringify(childEnvironLater));
  clause("CLAUSE 4 — the child's inherited value does not follow the parent CHANGING it",
    childEnvironLater[CHANGED] === "first" && get(env, CHANGED) === "second",
    `child ${JSON.stringify(childEnvironLater[CHANGED])}, parent ${get(env, CHANGED)}`);

  /* ---- RELEASE THE CHILD, and have it say the same things from the INSIDE ------------------
   *
   * The child's own `env_get` is different evidence from the map above: the map is what the kernel
   * holds, and this is what the syscall answers inside the child. A proof that only read the map
   * would not have exercised `env_get` in the inheriting process at all.
   */
  const wrote = env.fs.write(inn.wfd, new Uint8Array([1]));
  clause("the parent released the child", wrote === 1,
    `write answered ${wrote < 0 ? env.std.errnoName(wrote) : wrote}`);
  const said = parse("report");
  clause("the child's barrier read returned exactly the one byte the parent sent",
    !!said && said.barrier === 1, JSON.stringify(said && said.barrier));
  clause("the child could set a variable of its own", !!said && said.setOwn === 0,
    JSON.stringify(said && said.setOwn));
  clause("CLAUSE 1, from INSIDE the child — its own env_get answers the inherited value",
    !!said && said.inherited === "parent",
    `the child's env_get answered ${JSON.stringify(said && said.inherited)}`);
  clause("CLAUSE 3, from INSIDE the child — its own env_get for the parent's later name is ENOENT",
    !!said && said.parentLater === "ENOENT",
    `the child's env_get answered ${JSON.stringify(said && said.parentLater)}`);
  clause("CLAUSE 4, from INSIDE the child — its own env_get still answers the inherited value",
    !!said && said.changed === "first",
    `the child's env_get answered ${JSON.stringify(said && said.changed)}`);

  const status = env.proc.waitpid(pid, 0);
  clause("the child exited cleanly",
    typeof status === "object" && status.exited && status.code === 0,
    JSON.stringify(status));

  /* ---- AND TEARDOWN RELEASED IT ------------------------------------------------------------- */
  /* Constraint 15: anything kernel-side keyed by pid goes when the process does. The slot is
   * QUARANTINED for ~2 s after teardown (constraint 14) so `/proc/<pid>/environ` may still resolve
   * — what must be gone is the CONTENT, which is what `teardown`'s `slot.env.clear()` does. Either
   * an ENOENT or an empty map is correct here, and a map still carrying the child's names is not. */
  const afterDeath = environOf(env, pid);
  const released = afterDeath.error === "ENOENT" || Object.keys(afterDeath).length === 0;
  clause("the dead child's environment was RELEASED at teardown, not held for its quarantine",
    released, JSON.stringify(afterDeath));

  env.fs.close(out.rfd);
  env.fs.close(inn.wfd);

  r.parentEnviron = environOf(env, env.pid);
  r.ok = r.clauses.every((c) => c.ok);
  return { ...r, exit: r.ok ? 0 : 1 };
}

export async function run(env) {
  return runParent(env);
}
