#!/usr/bin/env python3
"""DOES A NAMED REVIEW SERVER STILL BOOT THE DESKTOP IN THE SECOND ENGINE?

    python3 bench/review-server/firefox-review.py
    python3 bench/review-server/firefox-review.py --prove-failure   # ...and it MUST report red
    python3 bench/review-server/firefox-review.py --headed          # in a window you can watch

Run `pkill -9 -f "showup-firefox-"` on its OWN LINE first, never in a compound command: `pkill -f`
matches the shell running it, so `pkill -f firefox; python3 …` kills itself (CLAUDE.md §Running it).

WHY THIS EXISTS BESIDE `probe.py`. `probe.py` drives Chrome, and the subject here is an ORIGIN —
whether `<branch>.localhost` is potentially trustworthy, and therefore whether `SharedArrayBuffer`
exists. That is a per-engine judgement about a host name, not a page behaviour, so one engine's
answer is not evidence about the other's: the suite has cost this project five milestones on exactly
that gap. Firefox is also the engine that refuses the OPFS sync handle under several storage modes
(constraint 363), so "the desktop came up" is the clause rather than "the header arrived".

Measured 2026-12-15, Firefox over `http://agent-lifecycle.localhost:8575/www/`:
`isSecureContext: True`, `crossOriginIsolated: True`, `typeof SharedArrayBuffer: function`,
3 windows, `document.title: agent-lifecycle`.

`--prove-failure` serves the SAME tree with `--no-isolation`, which is the one lever that can take
the kernel away without touching the host name — so a red here says the clauses are about isolation
and not about the spelling of the URL. It MUST report at least the two kernel clauses red and MUST
keep the title clause green, since a page with no SharedArrayBuffer still has a tab.
"""
from __future__ import annotations

import argparse
import pathlib
import sys
import time

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts"))

import bidi  # noqa: E402
from serve import REVIEW_HOST_SUFFIX, review_port  # noqa: E402

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from serverctl import Served  # noqa: E402

#: A fixed branch name, for `bench/review-server/probe.py`'s reason: the title clause compares the
#: served page against a string, and reading the live branch would compare the tree with itself.
NAME = "review-server-firefox"

#: How long the desktop is given to put a window up. The landing probes use the same order of
#: magnitude; a slower machine fails this as a timeout, which reads as what it is.
BOOT_TIMEOUT_S = 40.0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--prove-failure", action="store_true",
                    help="serve the same tree --no-isolation; the kernel clauses MUST go red")
    args = ap.parse_args(argv)

    port = review_port(NAME)
    host = NAME + REVIEW_HOST_SUFFIX
    serve_args = ["--name", NAME] + (["--no-isolation"] if args.prove_failure else [])

    clauses: list[tuple[str, bool, str]] = []
    # THROUGH `Served`, AND IT WAITS FOR THE PORT. This file used `stderr=DEVNULL` and a flat
    # `time.sleep(1.5)`, which cannot tell "my server did not start" from "the page is broken": a
    # stale server on the derived port is measured instead, and under `--prove-failure` a surviving
    # isolated one keeps the kernel clauses green and the run blames the proof. `serve.py` exits 2
    # on a taken port with a diagnostic naming the holder, and discarding it was the defect.
    with Served(serve_args) as server:
        why = server.wait(port)
        if why is not None:
            print("bench/review-server/firefox-review.py: %s" % why, file=sys.stderr)
            return 2
        with bidi.Firefox(headless=not args.headed) as ff:
            ff.navigate(f"http://{host}:{port}/www/")
            title = ff.evaluate("document.title")
            clauses.append(("theTabNamesTheBranch", title == NAME, "document.title is %r" % title))

            secure = ff.evaluate("self.isSecureContext === true")
            isolated = ff.evaluate("self.crossOriginIsolated === true")
            sab = ff.evaluate("typeof SharedArrayBuffer")
            clauses.append((
                "theNamedOriginIsIsolatedInFirefox",
                secure is True and isolated is True and sab == "function",
                "isSecureContext=%s crossOriginIsolated=%s SharedArrayBuffer=%s"
                % (secure, isolated, sab)))

            windows = 0
            deadline = time.time() + BOOT_TIMEOUT_S
            while time.time() < deadline:
                windows = ff.evaluate("document.querySelectorAll('.window').length") or 0
                if windows >= 1:
                    break
                time.sleep(0.5)
            clauses.append(("theDesktopBootsInFirefox", windows >= 1,
                            "%d window(s) within %.0f s" % (windows, BOOT_TIMEOUT_S)))
    print("bench/review-server/firefox-review.py  http://%s:%d/www/" % (host, port))
    failed = 0
    for name, ok, detail in clauses:
        print("  %-4s %-36s %s" % ("ok" if ok else "RED", name, detail))
        failed += 0 if ok else 1
    print("  %d of %d clause(s) failed" % (failed, len(clauses)))

    if args.prove_failure:
        # The PROOF is that the kernel clauses moved and the tab clause did not. A run where
        # everything went red would be a broken rig reporting a successful proof.
        red = {name for name, ok, _ in clauses if not ok}
        want = {"theNamedOriginIsIsolatedInFirefox", "theDesktopBootsInFirefox"}
        if red != want:
            print("  PROOF FAILED: expected exactly %s red, got %s"
                  % (sorted(want), sorted(red) or "none"))
            return 4
        print("  proof ok: --no-isolation moved the two kernel clauses and left the tab named")
        return 0
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
