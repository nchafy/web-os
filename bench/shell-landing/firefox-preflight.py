#!/usr/bin/env python3
"""DOES THE PREFLIGHT'S CAPABILITY WORKER RUN IN FIREFOX, AND WHEN IT DOES NOT, DOES THE PAGE SAY SO?

    python3 bench/shell-landing/firefox-preflight.py                      # the tree as it stands
    python3 bench/shell-landing/firefox-preflight.py --url https://nickchafy.com/   # the deployment
    python3 bench/shell-landing/firefox-preflight.py --prove-failure      # both fault worlds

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

THE TWO CONTROLS BREAK THE TWO BRANCHES SEPARATELY, because one `catch` is not the other:
`--control no-worker` gives the constructor a path that cannot load, which is the ASYNCHRONOUS
`onerror` branch; `--control worker-refused` makes `URL.createObjectURL` throw, which is the
SYNCHRONOUS branch that did not exist before the fix. A control that exercised one would have left
the other unproven, and a policy refusal can arrive either way.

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
}

#: The step the `worker-stalls` control strands the worker on. Declared here so the clause asserts
#: a NAMED call and not merely that some text was produced.
STALLED_STEP = "taking the sync access handle"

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


def score_stall(st: dict) -> list[tuple[str, bool, str]]:
    """What a STALL must say beyond being a fault. A stall that merely reports "it was quiet" is
    the defect: three different calls hang the same way and the reader cannot tell which."""
    detail = next((why for name, _v, why in st.get("rows", []) if name == "capability worker"), "")
    fault = st.get("workerFault") or ""
    return [
        ("theStalledCallIsNamed", STALLED_STEP in fault,
         "report.workerFault names %r: %s" % (STALLED_STEP, STALLED_STEP in fault)),
        ("theStalledStepIsMachineReadable", st.get("stalledAt") == STALLED_STEP,
         "report.stalledAt is %r" % st.get("stalledAt")),
        # The regression this control exists for. A worker that ran excludes a policy refusal, and
        # saying otherwise sent a reader hunting an extension for a storage lock.
        ("noPolicyIsBlamedForAStall", "Content-Security-Policy" not in detail,
         "the row's detail mentions a policy: %s"
         % ("Content-Security-Policy" in detail)),
        ("theRowSaysTheWorkerItselfRan", "started and ran" in detail,
         "the row states the worker ran: %s" % ("started and ran" in detail)),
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
                    help="run both controls and score the DECLARED subset each must move")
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
        clauses_fault = score_fault(st)
        if control == "worker-stalls":
            clauses_fault = clauses_fault + score_stall(st)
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
