#!/usr/bin/env python3
"""DOES THE PREFLIGHT'S CAPABILITY WORKER RUN IN FIREFOX, AND WHEN IT DOES NOT, DOES THE PAGE SAY SO?

    python3 bench/shell-landing/firefox-preflight.py                      # the tree as it stands
    python3 bench/shell-landing/firefox-preflight.py --url https://nickchafy.com/   # the deployment
    python3 bench/shell-landing/firefox-preflight.py --prove-failure      # every fault world

IT EXISTS BECAUSE A READER REPORTED "3 required capabilities missing. The kernel cannot boot." AND
THERE WAS ONE FAULT. `www/index.html` measures three things inside a single dedicated worker built
from a `blob:` URL — worker isolation, the OPFS sync access handle and `Atomics.wait` — because the
last two exist nowhere else. Its failure paths were `resolve({error: true})` and
`resolve({timeout: true})`, both discarding the reason, so all three rows fell back to their own
"this capability is absent" string. The reader was pointed at OPFS and Atomics, neither of which had
been asked (constraint 348).

THE REPORT CARRIED ITS OWN DIAGNOSIS AND THE PAGE DID NOT. The detail strings were the FALLBACKS and
not `workerProbe.syncError`/`blocksError`, so neither key was set, so the worker's `try` blocks never
ran; and a worker that HAD run un-isolated would have thrown on `new SharedArrayBuffer(8)` and SET
`blocksError`. That inference is the thing this gate replaces with a measurement.

WHY FIREFOX. The defect was reported in Firefox and the registered suite drives Chrome only, which
is the fifth bill CLAUDE.md records for that. Both engines are asserted the same way here: the
healthy run takes a `--url`, so it is pointed at the deployed origin as easily as at a local tree.

EACH CONTROL BREAKS ONE BRANCH, because no `catch` here is another, and a fault world scored
only on being *a* fault is how a 404 came to be reported as a refused policy (395).
`--control no-worker` gives the constructor a path that cannot load, the ASYNCHRONOUS `onerror`
branch; `--control worker-refused` makes `URL.createObjectURL` throw, the SYNCHRONOUS branch;
`--control worker-stalls` and `--control opfs-stalls` let the worker RUN and then strand it on an
await that never settles, which raises no error at all and which the two above cannot reach.
The last two are separate because they must print DIFFERENT hints: a lock on one file is not a
wedged quota, and one sentence for every step is the wrong-layer attribution in miniature.

WHICH BRANCH MAY NAME A POLICY, and this is the point of the per-world clauses. Only the
synchronous refusal may: `scripts/check.py`'s `worker-unmeasured` control records `SecurityError`
at construction as what a forbidden `blob:` worker raises. The empty-message error event may NOT —
constraint 206 measured that shape for a refused policy, but `no-worker` produces the same shape
from a 404, so the row names both causes and resolves neither. A stall may not: the worker ran.

EACH CONTROL SERVES ITS OWN PATCHED COPY OF THE TREE and the patch matches an EXACT STRING, so a
needle that has moved stops the run rather than scoring a world it did not build. That guard is the
point: a control that silently patches nothing reports the healthy world as the fault world and
every clause as green.
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import shutil
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent.parent
sys.path.insert(0, str(REPO / "scripts"))

import bidi   # noqa: E402
import serve  # noqa: E402

PAGE = "www/index.html"

#: WHAT EACH CONTROL REPLACES, as (needle, replacement). Both needles are lines of
#: `www/index.html`'s worker construction. A miss is fatal — see the module docstring.
CONTROLS: dict[str, tuple[str, str]] = {
    # The asynchronous branch: the worker is constructed and then fails to load.
    "no-worker": (
        "    w = new Worker(url, { type: 'module' })",
        "    w = new Worker('/__no_such_worker__.mjs', { type: 'module' })",
    ),
    # The synchronous branch: the construction itself refuses, as a policy can.
    "worker-refused": (
        "    url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }))",
        "    url = (() => { throw new DOMException('refused by control', 'SecurityError') })()",
    ),
    # THE THIRD BRANCH, and the one a reader actually met: the worker RUNS and then an await never
    # returns, so no `catch` fires and no error event arrives. `createSyncAccessHandle` is the call
    # that does this in the field — the handle is exclusive per file, so a stale handle or a second
    # tab on the origin makes it wait rather than reject. Before the step markers this world was
    # indistinguishable from `no-worker` and the row named a Content-Security-Policy, which
    # constraint 206 measures as producing an ERROR EVENT and not silence.
    "worker-stalls": (
        "        const h = await fh.createSyncAccessHandle()",
        "        const h = await new Promise(() => {})",
    ),
    # A SECOND STALL AT A DIFFERENT STEP, because one hint for every step is the same wrong-layer
    # attribution in miniature: the row once printed the exclusive-handle explanation for a hang in
    # `getDirectory`, which is this origin's storage and not any one file.
    "opfs-stalls": (
        "        const root = await navigator.storage.getDirectory()",
        "        const root = await new Promise(() => {})",
    ),
}

#: The step each stall control strands the worker on. Declared here so the clauses assert a NAMED
#: call, and so a hint that drifts onto the wrong step fails rather than reads plausibly.
STALLED_STEP = "taking the sync access handle"
OPFS_STALLED_STEP = "opening OPFS"

#: The three rows that live INSIDE the worker. In a fault world none of them may appear at all:
#: unmeasured is not absent, and naming them is what sent a reader to the wrong layer.
WORKER_ROWS = ("worker is isolated", "OPFS sync handle", "worker can block")

#: WHAT THE FAULT WORLD MUST MOVE, declared rather than discovered. A control satisfied by any
#: failure verifies nothing (CLAUDE.md, Verification).
MOVES = (
    "theEnvironmentIsSufficient",
    "theCapabilityWorkerAnswered",
    "workerIsolationWasMeasured",
    "theOpfsSyncHandleWasMeasured",
    "theWorkerCouldBlock",
    "nothingIsReportedMissing",
)
#: ...and what it must NOT move. `preflightReachedAVerdict` is the positive control for the whole
#: read: a page that threw before rendering moves every clause, including this one, and would
#: otherwise look like a well-reported fault.
HOLDS = ("preflightReachedAVerdict",)

STATE = r"""JSON.stringify((() => {
  const rows = [...document.querySelectorAll('#checks tr')]
    .map((tr) => [...tr.cells].map((c) => (c.textContent || '').trim()))
    .filter((r) => r.length >= 2)
  const r = globalThis.INDEX || {}
  return {
    preflight: document.documentElement.dataset.preflight || '',
    state: r.state || '',
    workerFault: typeof r.workerFault === 'string' ? r.workerFault : null,
    stalledAt: typeof r.stalledAt === 'string' ? r.stalledAt : null,
    policyRefusal: r.policyRefusal === true,
    /* THE WHOLE DETAIL, not a prefix: the stall clauses read the far end of this string, and a
     * slice that cut it would report "no policy was blamed" about text it never looked at. */
    rows: rows.map((x) => [x[0], x[1], x[2] || '']),
    missing: rows.filter((x) => x[1] === 'MISSING').map((x) => x[0]),
    names: rows.map((x) => x[0]),
  }
})())"""


def read_state(ff: bidi.Firefox, base: str, page: str, timeout: float = 30.0) -> dict:
    """Load the page and read its verdict. A read that never settles MUST say so, not return {}."""
    ff.navigate(base.rstrip("/") + page, wait="complete")
    deadline = time.time() + timeout
    last: dict = {}
    while time.time() < deadline:
        got = ff.evaluate(STATE)
        if isinstance(got, dict):
            last = got
            if got.get("preflight"):
                return got
        time.sleep(0.2)
    last["why"] = "the preflight published no verdict within %.0fs" % timeout
    return last


def score(st: dict) -> list[tuple[str, bool, str]]:
    """The healthy world's clauses. One tag per fact, because a fault must move a NAMED subset."""
    rows = {name: value for name, value, _why in st.get("rows", [])}
    return [
        ("preflightReachedAVerdict", bool(st.get("preflight")),
         "dataset.preflight is %r" % st.get("preflight")),
        ("theEnvironmentIsSufficient", st.get("preflight") == "ok",
         "dataset.preflight is %r" % st.get("preflight")),
        ("theCapabilityWorkerAnswered", st.get("workerFault") is None,
         "report.workerFault is %r" % st.get("workerFault")),
        ("workerIsolationWasMeasured", rows.get("worker is isolated") == "present",
         "row is %r" % rows.get("worker is isolated")),
        ("theOpfsSyncHandleWasMeasured", rows.get("OPFS sync handle") == "present",
         "row is %r" % rows.get("OPFS sync handle")),
        ("theWorkerCouldBlock", rows.get("worker can block") == "present",
         "row is %r" % rows.get("worker can block")),
        ("nothingIsReportedMissing", st.get("missing") == [],
         "MISSING: %s" % (st.get("missing") or [])),
    ]


def score_fault(st: dict) -> list[tuple[str, bool, str]]:
    """The fault world's OWN clauses: it is not enough that the healthy ones fell."""
    names = set(st.get("names", []))
    missing = st.get("missing") or []
    fault = st.get("workerFault")
    return [
        ("theFaultNamesItself", isinstance(fault, str) and len(fault.strip()) > 0,
         "report.workerFault is %r" % fault),
        ("oneFaultIsOneRow", missing == ["capability worker"],
         "MISSING: %s" % missing),
        ("noCapabilityIsCalledAbsent", not (names & set(WORKER_ROWS)),
         "worker rows present in the table: %s" % sorted(names & set(WORKER_ROWS))),
        ("theBootStillRefuses", st.get("preflight") == "fail",
         "dataset.preflight is %r" % st.get("preflight")),
    ]


def _fault_detail(st: dict) -> str | None:
    """The `capability worker` row's third cell, or None if the row was never drawn. A clause that
    defaulted this to "" passed every absence-of-text assertion VACUOUSLY, including in the world
    where the fault row is not rendered at all — which is the world this suite exists to catch."""
    for name, _value, why in st.get("rows", []):
        if name == "capability worker":
            return why
    return None


def score_stall(st: dict, step: str, wanted: str, unwanted: str) -> list[tuple[str, bool, str]]:
    """What a STALL must say beyond being a fault. A stall that merely reports "it was quiet" is
    the defect: five different calls hang the same way and the reader cannot tell which.

    `wanted` is a phrase only THIS step's hint contains and `unwanted` one only another step's
    does, so a single hint reused for every step fails instead of reading plausibly."""
    detail = _fault_detail(st)
    body = detail or ""
    fault = st.get("workerFault") or ""
    return [
        ("theFaultRowWasDrawn", detail is not None,
         "a row named 'capability worker' exists: %s" % (detail is not None)),
        ("theStalledCallIsNamed", step in fault,
         "report.workerFault names %r: %s" % (step, step in fault)),
        ("theStalledStepIsMachineReadable", st.get("stalledAt") == step,
         "report.stalledAt is %r" % st.get("stalledAt")),
        # The regression this control exists for. A worker that ran excludes a policy refusal, and
        # saying otherwise sent a reader hunting an extension for a storage lock.
        ("noPolicyIsBlamedForAStall", detail is not None and "Content-Security-Policy" not in body,
         "the row's detail mentions a policy: %s" % ("Content-Security-Policy" in body)),
        ("theRowSaysTheWorkerItselfRan", "started and ran" in body,
         "the row states the worker ran: %s" % ("started and ran" in body)),
        ("theHintMatchesTheStalledStep", wanted in body,
         "the row carries this step's own hint (%r): %s" % (wanted, wanted in body)),
        ("noOtherStepsHintIsPrinted", unwanted not in body,
         "the row carries another step's hint (%r): %s" % (unwanted, unwanted in body)),
    ]


def score_load_failure(st: dict) -> list[tuple[str, bool, str]]:
    """`no-worker` serves a 404 and NO POLICY EXISTS ANYWHERE IN IT. Firefox reports that with the
    same empty-message error event as a policy refusal (constraint 206), so the row must name both
    causes and resolve neither. Asserting a policy here is the original wrong-layer attribution
    relocated: it sent the reader of a 404 into Troubleshoot Mode."""
    detail = _fault_detail(st)
    body = detail or ""
    return [
        ("theFaultRowWasDrawn", detail is not None,
         "a row named 'capability worker' exists: %s" % (detail is not None)),
        ("theUnfetchedScriptIsNamed", "could not be fetched" in body,
         "the row names a fetch that failed: %s" % ("could not be fetched" in body)),
        ("thePolicyIsNamedAsTheOtherCause", "policy that forbids" in body,
         "the row names a policy as the alternative: %s" % ("policy that forbids" in body)),
        ("theDiscriminatorIsGiven", "Network panel" in body,
         "the row says how to tell them apart: %s" % ("Network panel" in body)),
        # A 404 is not a policy refusal and must not be reported as one.
        ("noExtensionHuntIsPrescribed", detail is not None and "Troubleshoot Mode" not in body,
         "the row sends the reader to Troubleshoot Mode: %s" % ("Troubleshoot Mode" in body)),
        ("aLoadFailureIsNotFlaggedAsAPolicyRefusal", st.get("policyRefusal") is False,
         "report.policyRefusal is %r" % st.get("policyRefusal")),
    ]


def score_policy_refusal(st: dict) -> list[tuple[str, bool, str]]:
    """`worker-refused` throws `SecurityError` at construction, which `scripts/check.py`'s
    `worker-unmeasured` control records as what a policy forbidding a `blob:` worker raises and
    which nothing else reaching that `catch` does. It is the ONE unambiguous policy signal, so the
    guidance belongs here — dropping it left a real refusal with less than it had before."""
    detail = _fault_detail(st)
    body = detail or ""
    return [
        ("theFaultRowWasDrawn", detail is not None,
         "a row named 'capability worker' exists: %s" % (detail is not None)),
        ("thePolicyIsNamed", "Content-Security-Policy" in body,
         "the row names a policy: %s" % ("Content-Security-Policy" in body)),
        ("theExtensionHuntIsPrescribed", "Troubleshoot Mode" in body,
         "the row offers Troubleshoot Mode: %s" % ("Troubleshoot Mode" in body)),
        ("thePolicyRefusalIsMachineReadable", st.get("policyRefusal") is True,
         "report.policyRefusal is %r" % st.get("policyRefusal")),
    ]


def patched_tree(control: str) -> pathlib.Path:
    """A COPY of the tree with one line replaced. A needle that has moved is fatal."""
    needle, replacement = CONTROLS[control]
    tmp = pathlib.Path(os.environ.get("TMPDIR", "/tmp")) / ("webos-preflight-" + control)
    if tmp.exists():
        shutil.rmtree(tmp)
    shutil.copytree(REPO, tmp, ignore=shutil.ignore_patterns(
        ".git", "node_modules", "build", ".venv", "__pycache__"))
    target = tmp / PAGE
    text = target.read_text()
    hits = text.count(needle)
    if hits != 1:
        shutil.rmtree(tmp, ignore_errors=True)
        raise SystemExit(
            "STALE AS A RIG: control %r needs its needle exactly once in %s and found %d.\n"
            "  needle: %s\n"
            "A control that patches nothing scores the healthy world as the fault world."
            % (control, PAGE, hits, needle))
    target.write_text(text.replace(needle, replacement))
    return tmp


def run_world(control: str | None, *, headed: bool, url: str) -> dict:
    """One world, one browser, one read. Returns the state dict."""
    if url:
        with bidi.Firefox(headless=not headed) as ff:
            return read_state(ff, url, "")
    tmp = patched_tree(control) if control else None
    root = tmp or REPO
    cwd = os.getcwd()
    httpd = None
    try:
        os.chdir(root)
        httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
        port = httpd.server_address[1]
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        base = "http://127.0.0.1:%d" % port
        print("  served %s from %s" % (base, root), file=sys.stderr)
        with bidi.Firefox(headless=not headed) as ff:
            return read_state(ff, base, "/" + PAGE)
    finally:
        if httpd is not None:
            httpd.shutdown()
        os.chdir(cwd)
        if tmp is not None:
            shutil.rmtree(tmp, ignore_errors=True)


def report(tag: str, clauses: list[tuple[str, bool, str]]) -> int:
    bad = 0
    print("\n%s" % tag)
    for name, ok, why in clauses:
        print("  %-4s %-32s %s" % ("ok" if ok else "FAIL", name, why))
        if not ok:
            bad += 1
    print("  %d of %d" % (len(clauses) - bad, len(clauses)))
    return bad


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--url", default="",
                    help="an origin to read instead of a local tree, e.g. https://nickchafy.com/. "
                         "The controls are unavailable there: they patch a served tree.")
    ap.add_argument("--control", choices=sorted(CONTROLS), default=None)
    ap.add_argument("--prove-failure", action="store_true",
                    help="run every control and score the DECLARED subset each must move")
    args = ap.parse_args(argv)

    if args.url and (args.control or args.prove_failure):
        print("--url cannot be combined with a control: a control patches the tree it serves, and "
              "a remote origin serves its own.", file=sys.stderr)
        return 2

    if not (args.control or args.prove_failure):
        st = run_world(None, headed=args.headed, url=args.url)
        bad = report("the tree as it stands" if not args.url else args.url, score(st))
        if st.get("why"):
            print("  note: %s" % st["why"], file=sys.stderr)
        return 1 if bad else 0

    controls = [args.control] if args.control else sorted(CONTROLS)
    worst = 0
    for control in controls:
        st = run_world(control, headed=args.headed, url="")
        clauses = score(st)
        got_moved = {n for n, ok, _ in clauses if not ok}
        got_held = {n for n, ok, _ in clauses if ok}
        #: EACH WORLD'S OWN CLAUSES ON TOP OF THE SHARED ONES. A world with nothing of its own is
        #: scored only on being *a* fault, which is what let a 404 be reported as a policy.
        extra = {
            "worker-stalls": lambda s: score_stall(
                s, STALLED_STEP, "exclusive per file", "quota initialisation"),
            "opfs-stalls": lambda s: score_stall(
                s, OPFS_STALLED_STEP, "quota initialisation", "exclusive per file"),
            "no-worker": score_load_failure,
            "worker-refused": score_policy_refusal,
        }.get(control)
        clauses_fault = score_fault(st) + (extra(st) if extra else [])
        bad = report("control %s — its own clauses" % control, clauses_fault)
        unexpected = sorted(got_moved - set(MOVES))
        missed = sorted(set(MOVES) - got_moved)
        held_bad = sorted(set(HOLDS) - got_held)
        print("  moved %d/%d of the declared subset" % (len(set(MOVES) & got_moved), len(MOVES)))
        if missed:
            print("  DID NOT MOVE (declared): %s" % missed)
        if unexpected:
            print("  MOVED BUT NOT DECLARED: %s" % unexpected)
        if held_bad:
            print("  SHOULD HAVE HELD AND DID NOT: %s" % held_bad)
        if bad or missed or unexpected or held_bad:
            worst = max(worst, 1)
    print("\nVERDICT %s" % ("ok" if worst == 0 else "FAILED"))
    # `scripts/check.py`'s convention: a proof that SUCCEEDED exits 0.
    return worst


if __name__ == "__main__":
    raise SystemExit(main())
