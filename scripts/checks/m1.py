"""The m1 check, split out of check.py, which imports this module at its bottom."""

from check import (
    Control, Env, M1_LABELS, Root, check,
)


#: Everything check_m1 reads, in one round trip. The five proofs each carry an `ok` and an
#: `evidence` object; the evidence is read back into the failure message rather than summarised in
#: the page, so a failing proof says what it saw and not merely that it failed.
READ_M1 = """(() => {
  const M = globalThis.M1 || {}
  const p = M.proofs || {}
  const one = (x) => x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: JSON.stringify(x.evidence || {}) }
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    fingerprint: String(M.pageFingerprint || ''),
    cfg: JSON.stringify(M.config || {}),
    faults: (M.faults || []).map((f) => String(f.pid) + ': ' + String(f.why)),
    errors: (M.errors || []).map(String),
    proof_a: one(p.proof_a), proof_b: one(p.proof_b), proof_c: one(p.proof_c),
    proof_d: one(p.proof_d), proof_e: one(p.proof_e),
  }
})()"""

M1_SHAPE = {
    "state": str, "why": str, "verdict": str, "isolated": bool, "kernelIsolated": bool,
    "fingerprint": str, "cfg": str, "faults": list, "errors": list,
}

M1_DOCUMENT = "/www/m1.html"

#: The page's own terminal state. 'aborted' is the isolation refusal and 'error' is a page that
#: threw; both are terminal and which one it was is the check body's business, not the runner's.
M1_READY = ("(() => { const s = globalThis.M1 && globalThis.M1.state; "
            "return (s === 'done' || s === 'aborted' || s === 'error') ? s : '' })()")


@check(
    name="m1",
    milestone="m1",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.NO_SIGPEND),
    # Fixed by M1_LABELS, not by what the page produced: a page that ran no proof records five
    # failing expectations rather than passing on an absent object.
    labels=M1_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M1_DOCUMENT,
    ready_expr=M1_READY,
    ready_what="globalThis.M1.state reaching done, aborted or error (www/m1.html)",
    # Five proofs, each booting its own kernel so one cannot carry state into another, and proof
    # (d) deliberately waits out a kernel death. Bounded, because a wedged kernel must end as a
    # BROKEN check with a reason rather than a suite that never returns.
    ready_timeout=120.0,
    refusal_expr="globalThis.M1 && globalThis.M1.state",
    refusal_want="aborted",
    note="negative controls: --negative no-sigpend removes the SIGPEND check at syscall entry, "
         "which must turn proof (e) red - a signal raised on a parked process must stop being "
         "seen - while every other proof holds; --negative no-isolation must come out BROKEN, "
         "because the kernel's SAB does not exist there and no proof can be taken at all",
)
def check_m1(env: Env) -> None:
    got = env.read(READ_M1, M1_SHAPE)

    if got["state"] == "error":
        env.unmeasurable(
            "www/m1.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured." % (got["why"] or "no reason given"))
    if got["state"] != "done":
        env.unmeasurable(
            "www/m1.html reached state %r rather than 'done' though the runner waited %.1fs, so "
            "no proof completed." % (got["state"], env.ready_wait_s))

    # Anti-vacuity first: a page that produced no cell cannot have proved anything, and a fault
    # means N processes became N-1 while the proofs were being taken.
    env.expect("cell reported", (got["verdict"] != "", len(got["faults"])), (True, 0))
    if got["faults"]:
        env.note("process faults during the proofs: %s" % "; ".join(got["faults"]))
    if got["errors"]:
        env.note("page errors: %s" % "; ".join(got["errors"]))

    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    env.expect_that("abi fingerprint published", bool(got["fingerprint"]),
                    "the page published no ABI fingerprint, so there is nothing to say the page "
                    "and the kernel agree about the ABI")

    # The four proofs M1 owes, plus (e) for the signal path the no-sigpend control is named for.
    # Each is read as its own expectation so a control can be scored on WHICH one moved.
    for name in ("proof_a", "proof_b", "proof_c", "proof_d", "proof_e"):
        p = got[name]
        if p is None:
            env.expect_that("%s ok" % name, False,
                            "%s never ran, so its claim is untested" % name)
            continue
        env.expect_that("%s ok" % name, p["ok"],
                        "%s failed; the page's own evidence: %s" % (name, p["evidence"]))

    # Proof (d) owes a NUMBER, not just a pass: constraint 56 sets the bound at
    # REARM_MS x (HB_MISS_LIMIT + 1) and M0 measured -EIO at 168-189 ms against it. A proof that
    # passed while taking 10 s would be a different claim.
    d = got["proof_d"]
    env.expect_that(
        "proof_d within bound", d is not None and d["ok"] and "ms" in d["evidence"],
        "proof (d) must report the milliseconds from kernel death to -EIO so the 200 ms bound in "
        "constraint 56 is checked against a figure rather than asserted. Evidence: %s"
        % (d["evidence"] if d else "proof did not run"))

    env.expect("verdict is ok", got["verdict"], "ok")
    env.note("config: %s" % got["cfg"])

    document = env.request(env.document)
    env.expect("document COOP", document.headers.get("Cross-Origin-Opener-Policy"),
               "same-origin")
    env.expect("document COEP", document.headers.get("Cross-Origin-Embedder-Policy"),
               "require-corp")
    env.expect_that(
        "served m1.html", env.served_matches_disk(M1_DOCUMENT),
        "the bytes served for %s differ from the file on disk, so this run measured something "
        "other than this tree" % M1_DOCUMENT)

    env.shoot("m1")
