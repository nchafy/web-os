#!/usr/bin/env python3
"""M32's SECOND ENGINE: does the strace open, read the trace and draw its census in Firefox?

WHY THIS EXISTS, in `CLAUDE.md`'s own words: "The suite drives Chrome only, and that has now cost
FIVE milestones." M4a shipped a window that could not be dragged in Firefox, M6 shipped a policy
under which no process started there, M11 placed a blur band at a constant pixel offset, M12
asserted a dpr-2 window count, and `www/m17.html`'s bare URL threw before it rendered in BOTH
engines — every one of them with the Chrome suite green, and most of them found by a human opening
the page. So: before a milestone is reported done, open it in a second engine.

WHAT IT ASSERTS, AND WHY IT IS THE PROOF PAGE AND NOT THE BARE URL. The page's own four proofs are
the measurement; this run asks whether they hold in an engine the registered suite never drives.
That makes the clause set the page's rather than a second opinion about what matters — and it means
this gate goes red when Firefox disagrees about anything the proofs cover, including the renderer:
PROOF 1's census clauses read `Surface.runs`, so a text op that drew differently here would turn
them.

IT ALSO LOADS THE BARE URL, because that is the path a reader takes and `www/m17.html`'s defect was
invisible to every `?proofs=1` run in both engines (constraint 301).

    python3 bench/m32-strace/firefox-strace.py
    python3 bench/m32-strace/firefox-strace.py --headed
    python3 bench/m32-strace/firefox-strace.py --prove-failure   # the no-census world MUST turn two

KILL FIREFOX BY ITS AUTOMATION PROFILE AND ON ITS OWN LINE — `pkill -9 -f "showup-firefox-"`.
`pkill -f firefox` matches the shell running it and `pkill -f "Firefox.app"` matches the reader's
OWN browser, which `CLAUDE.md` records as having killed a person's tabs four times in eight minutes.
`scripts/bidi.py` launches with `--profile $TMPDIR/showup-firefox-XXXX`, so that prefix appears in
this process's argv and in no other Firefox.

EXIT 0 ok, 1 a clause failed, 3 the page never reached a terminal state, 4 a control proved nothing.
"""
import sys
import time
import pathlib

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "bench" / "m26-desktop"))
sys.path.insert(0, str(REPO / "scripts"))

import probe as M26  # noqa: E402
import bidi  # noqa: E402

#: The clauses `?no_census=1` must turn, and nothing else. Named one by one for the reason every
#: control in this project is: a control satisfied by any failure verifies nothing.
#:
#: **IT NAMED THE TWO LOSS CLAUSES UNTIL THE CENSUS WENT SILENT ON A RUN THAT LOST NOTHING**, which
#: is the correct picture rather than a missing figure — so the browser proof asserts the OBSERVER
#: figures and the ABSENCE of a loss warning, and the loss semantics are scored where a reader can
#: be driven past its own window on demand (`bench/m32-strace/probe.mjs`). The stale set was caught
#: by this gate rather than by a reading of it: the run reported PROVED NOTHING and exited 4.
NO_CENSUS_MOVES = {
    "census.theCensusIsDrawn",
    "census.theCensusNamesTheObserversShare",
    "census.theCensusNamesTheObserversCost",
    "census.theCensusSaysSteppingIsFree",
}

STATE = """JSON.stringify((() => {
  const M = globalThis.M32 || {};
  const flat = {};
  for (const [proof, clauses] of Object.entries(M.proofs || {})) {
    for (const [clause, ok] of Object.entries(clauses || {})) flat[proof + '.' + clause] = !!ok;
  }
  return {
    state: String(M.state || ''), verdict: String(M.verdict || ''), phase: String(M.phase || ''),
    errors: (M.errors || []).map(String), notes: (M.notes || []).map(String),
    flat,
    censusLine: String((M.readings || {}).censusLine || ''),
    drawnVerdict: String((M.readings || {}).drawnVerdict || ''),
    pass: (M.readings || {}).pass || 0, fail: (M.readings || {}).fail || 0,
  };
})())"""

BARE = """JSON.stringify((() => {
  const M = globalThis.M32 || {};
  return { state: String(M.state || ''), verdict: String(M.verdict || ''),
           errors: (M.errors || []).map(String) };
})())"""


def load(ff, url, budget=180):
    ff.navigate(url)
    deadline = time.time() + budget
    got = {}
    while time.time() < deadline:
        got = ff.evaluate(STATE) or {}
        if got.get("state") in ("done", "failed", "aborted", "error"):
            return got
        time.sleep(0.5)
    return got


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    headed = "--headed" in argv
    prove = "--prove-failure" in argv

    httpd, port = M26.serve_repo(M26.served_tree(()))
    base = f"http://127.0.0.1:{port}"
    try:
        with bidi.Firefox(headless=not headed) as ff:
            print(f"firefox: {ff.evaluate('navigator.userAgent')}")
            print(f"dpr:     {ff.evaluate('String(devicePixelRatio)')}")

            got = load(ff, f"{base}/www/m32.html?proofs=1")
            if got.get("state") not in ("done", "failed"):
                print(f"FATAL the page never reached a terminal state in Firefox "
                      f"(state={got.get('state')!r} phase={got.get('phase')!r})")
                for e in got.get("errors") or []:
                    print("  ERROR:", e)
                return 3

            flat = got.get("flat") or {}
            bad = sorted(k for k, v in flat.items() if not v)
            print(f"\nproofs in Firefox: {len(flat) - len(bad)} of {len(flat)}")
            for k in bad:
                print(f"  FAIL  {k}")
            print(f"  census:  {got.get('censusLine')!r}")
            print(f"  verdict drawn: {got.get('drawnVerdict')!r}")
            for n in got.get("notes") or []:
                print(f"  note: {n}")
            rc = 0 if not bad else 1

            # THE BARE URL, which is the path a reader takes. `www/m17.html` threw before it
            # rendered in both engines while every `?proofs=1` run stayed green (constraint 301),
            # and the only thing that caught it was a gate that loaded the product.
            live = {}
            ff.navigate(f"{base}/www/m32.html")
            deadline = time.time() + 180
            while time.time() < deadline:
                live = ff.evaluate(BARE) or {}
                if live.get("verdict") == "live" or live.get("state") in ("error", "aborted"):
                    break
                time.sleep(0.5)
            ok_live = live.get("verdict") == "live" and not live.get("errors")
            print(f"\nbare URL: {'ok  ' if ok_live else 'FAIL'}  "
                  f"state={live.get('state')!r} verdict={live.get('verdict')!r}")
            for e in live.get("errors") or []:
                print("  ERROR:", e)
            if not ok_live:
                rc = 1

            if prove:
                world = load(ff, f"{base}/www/m32.html?proofs=1&no_census=1")
                if world.get("state") not in ("done", "failed"):
                    print("\ncontrol no-census: the page never reached a terminal state")
                    return 3
                cflat = world.get("flat") or {}
                moved = {k for k, v in cflat.items() if not v and flat.get(k) is True}
                moved.discard("")
                # The page's own verdict clause is not in `flat`; the two census clauses are.
                print(f"\ncontrol no-census: moved {sorted(moved)}")
                print(f"  census: {world.get('censusLine')!r}")
                if moved != NO_CENSUS_MOVES:
                    print(f"control no-census: PROVED NOTHING\n"
                          f"  declared: {sorted(NO_CENSUS_MOVES)}\n  moved:    {sorted(moved)}")
                    return 4
                print("control no-census: moved exactly its declared set")
                return 0

            print(f"\nM32 firefox: {'ok' if rc == 0 else 'FAILED'}")
            return rc
    finally:
        httpd.shutdown()


if __name__ == "__main__":
    raise SystemExit(main())
