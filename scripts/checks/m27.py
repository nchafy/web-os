"""The m27 check, split out of check.py, which imports this module at its bottom."""

from check import (
    Control, Env, M27_LABELS, Root, _M27_CLAUSES, check,
)


# m27 — the environment: two syscalls, and an inheritance that is a COPY.
#
# The unit this came from was briefed on the premise that a process has no clock and no entropy
# either, so `clock_gettime` and `random` were owed as well. `bench/m27-env/probe.py` MEASURED that
# premise and it is false: a real process in M6's stripped realm under the live CSP reads
# `Date.now`, `performance.now`, `crypto.getRandomValues` and `Math.random` — all four usable — and
# the wall clock is this renderer's own. Neither call was added; `docs/DECISIONS.md` D44 carries why.
#
# WHAT WAS A REAL GAP IS THE ENVIRONMENT, and the shape of the gap is not what the brief said
# either. `src/bin/sh.mjs`'s `export` DID work for `$FOO` inside one shell, because it wrote a plain
# object in that shell's own realm. What it could not do is reach a CHILD: `encodeSpawnRequest`
# carries no `envp` field and `src/libos/process.mjs` hands every program `envp: m.envp || {}`,
# which nothing ever sets.
#
# THE ABI HALF IS ASSERTED UNDER PLAIN NODE, not here. `bench/m27-env/abi-probe.mjs` drives the REAL
# dispatch table through `buildCalls` — 44 clauses, each of the five refusals by its own errno NAME,
# both bounds at their exact edges, and three negative controls that each move exactly their
# declared set. What it CANNOT reach is `new Map(parent.env)`, which lives in
# `src/kernel/kernel.mjs` and needs `self` and a Worker. That is what this check is for.

#: The clause tags `bench/m27-env/inherit.mjs` reports, by name. A MISSING ONE IS A FAILURE here and
#: not a shorter run: the orchestrator names its clauses, so a renamed or dropped one must read as
#: red rather than vanish.
M27_TIMEOUT = 300.0

M27_DOCUMENT = "/bench/m27-env/proofs.html"

M27_READY = ("(() => { const M = globalThis.M27ENV || {}; const s = M.state; "
             "return (s === 'done' || s === 'aborted' || s === 'error') ? 1 : 0 })()")

READ_M27 = """(() => {
  const M = globalThis.M27ENV || {}
  const R = M.results || {}
  const row = R.row || {}
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    controlShared: R.controlShared === true,
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String((f && f.why) || f)),
    clauses: (row.clauses || []).map((c) => ({
      tag: String(c.tag || ''), ok: c.ok === true, why: String(c.why || ''),
    })),
    childEnviron: JSON.stringify(row.childEnviron || null),
    parentEnviron: JSON.stringify(row.parentEnviron || null),
    ok: row.ok === true,
  }
})()"""

M27_SHAPE = {
    "state": str, "why": str,
    "isolated": bool, "kernelIsolated": bool, "controlShared": bool,
    "errors": list, "faults": list, "clauses": list,
    "childEnviron": str, "parentEnviron": str, "ok": bool,
}


@check(
    name="m27",
    milestone="m27",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.ENV_SHARED),
    labels=M27_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M27_DOCUMENT,
    ready_expr=M27_READY,
    ready_what="globalThis.M27ENV reaching done/aborted/error (bench/m27-env/proofs.html)",
    ready_timeout=M27_TIMEOUT,
    refusal_expr="globalThis.M27ENV && globalThis.M27ENV.state",
    refusal_want="aborted",
    note="DOES AN ENVIRONMENT REACH A CHILD, AND IS IT A COPY? Two real processes on a real kernel: "
         "the parent exports, spawns, and the four parts of POSIX's contract are the clauses.\n"
         "THE EVIDENCE IS TAKEN BOTH WAYS, and they are different evidence. `/proc/<pid>/environ` "
         "is the KERNEL's own map, read by the parent from outside; the child's `env_get` is what "
         "the syscall answers INSIDE the inheriting process. A child that merely printed what it "
         "had been handed would satisfy a clause about inheritance without inheriting anything, and "
         "a proof that only read the map would never have exercised `env_get` in the child at all.\n"
         "CLAUSES 2 AND 3 ARE NOT THE SAME CLAUSE. A share fails both, but so do two other "
         "designs: a map copied at the wrong moment fails 3 and passes 2, and a child writing "
         "through to its parent fails 2 and passes 3. Collapsing them leaves one undetectable.\n"
         "TWO LIVENESS CLAUSES EXIST BECAUSE THE FIRST DRAFT PASSED VACUOUSLY. `teardown` clears "
         "the map, so a child that had already exited reads as an EMPTY environ — and 'the "
         "parent's later name is not in {}' is green for a proof that measured a corpse. It "
         "happened: the child died on an unretried EINTR and clause 3 went green anyway.\n"
         "AND THE RIG'S OWN TRAP IS WORTH THE LINE, because any `spawn` caller here can fall into "
         "it. A bench process has NO STDIN, so fd 0 is free and `pipe2` returns `rfd === 0`; the "
         "file actions run in order, so a `DUP2 -> 0` followed by a `CLOSE` naming that same number "
         "closes the child's own barrier. Measured: `read(0)` answered -EBADF. The closes are "
         "DERIVED from the dup2 targets in `bench/m27-env/inherit.mjs` rather than written out.\n"
         "WHAT THIS DOES NOT ASSERT, stated rather than implied: the two calls' REFUSALS and their "
         "BOUNDS. Those are `bench/m27-env/abi-probe.mjs` — 44 clauses through the real dispatch "
         "table under plain Node, each of the five errnos by NAME, both limits at their exact "
         "edges, with three controls that each move exactly their declared set. A browser adds "
         "nothing to that question and costs ten seconds a run.\n"
         "negative controls: --negative env-shared boots the kernel with `envShared`, so `spawn` "
         "hands the child the parent's OWN map. Exactly six clauses turn — every divergence reading "
         "from both sides — and BOTH CLAUSE 1 READINGS STAY GREEN, because a share still inherits. "
         "--negative no-isolation must come out BROKEN: no SAB, no kernel, no spawn.",
)
def check_m27(env: Env) -> None:
    got = env.read(READ_M27, M27_SHAPE)
    if got["state"] == "error":
        env.unmeasurable(
            "bench/m27-env/proofs.html reported state 'error': %s. Nothing below was measured."
            % (got["why"] or "no reason given"))
    if got["state"] == "aborted":
        env.unmeasurable(
            "bench/m27-env/proofs.html aborted: %s. Without cross-origin isolation the kernel's "
            "SAB is not constructible, so there is no process to hold an environment and no spawn "
            "to copy one." % (got["why"] or "no reason given"))
    if got["state"] != "done":
        env.unmeasurable("bench/m27-env/proofs.html never reached a terminal state (state=%r)"
                         % got["state"])
    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    env.expect_that("the kernel raised no error", not got["errors"],
                    {"errors": got["errors"][:4]})
    # A PROCESS THAT FAULTED DURING ITS OWN INIT READS DOWNSTREAM AS 'THE INHERITANCE DID NOTHING'.
    # It happened twice while this was built — once on a missing libos binding, once on a syntax
    # error in the child's generated source — and both times the clause that went red was a clause
    # about the environment.
    env.expect_that("no process faulted", not got["faults"], {"faults": got["faults"][:4]})
    # THE APPLIED-NESS READING every control in this suite owes: a world the run ASKED for and the
    # page did not apply is a green pass over an unmodified system. `env.document` carries the query
    # the page was really served, so this compares the page's own report against the URL.
    asked = "shared=1" in env.document
    env.expect_that("the control the page reports is the one asked for",
                    got["controlShared"] == asked,
                    {"pageSays": got["controlShared"], "servedWith": env.document})

    by = {c["tag"]: c for c in got["clauses"]}
    for tag in _M27_CLAUSES:
        row = by.get(tag)
        env.expect_that(tag, bool(row) and row["ok"],
                        {"why": row["why"] if row else "the orchestrator reported no such clause",
                         "childEnviron": got["childEnviron"],
                         "parentEnviron": got["parentEnviron"]})
    env.expect_that("the page's own verdict is ok", got["ok"],
                    {"ok": got["ok"], "red": [c["tag"] for c in got["clauses"] if not c["ok"]][:6]})
