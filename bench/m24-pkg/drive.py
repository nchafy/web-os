#!/usr/bin/env python3
"""CAN A READER INSTALL A PROGRAM AND THEN RUN IT? The whole thing, in a real browser.

    python3 bench/m24-pkg/drive.py                     # the measurement
    python3 bench/m24-pkg/drive.py --control-no-install # the install is skipped
    python3 bench/m24-pkg/drive.py --prove-failure      # ...and that gate on the plain world
    python3 bench/m24-pkg/drive.py --headed             # watch it

`bench/m24-pkg/probe.mjs` measured that a process can create a file the kernel will exec, and
`bench/m24-pkg/codec.mjs` and `crosscheck.sh` that the package format is Debian's. Neither answers
what a reader hits: the bytes have to reach a directory this system runs programs out of, and the
shell has to find them.

So this drives `pkg install` THROUGH `sh`, then runs the installed program BY NAME, on a real
kernel against a real journalled filesystem, on a volume the page wipes first — because the clause
that makes the rest mean anything is that `hello` cannot run BEFORE the install.

ABORTS rather than reporting from a non-isolated context: without COOP/COEP there is no
SharedArrayBuffer, so there is no kernel and no filesystem to install into.
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent.parent
sys.path.insert(0, str(REPO / "scripts"))

import cdp          # noqa: E402  the project's one CDP driver
import serve        # noqa: E402  the project's one static server, COOP/COEP and ranges

DOC = "/bench/m24-pkg/page.html"

#: The clauses the CONTROL is declared to move: everything that depends on the install having
#: happened. A control that moved a different set would not be about the install, and a control
#: that moved everything would verify nothing.
CONTROL_MOVES = (
    "pkg install succeeds",
    "and THEN `hello` runs, by name, off PATH",
    "and it receives its arguments",
    "the installed program is on disk with the mode the PACKAGE declared",
    "and its .desktop entry landed too",
    "pkg list reports it, with its version",
    "pkg files names every path it put down",
    "installing it twice upgrades rather than recording it twice",
    "pkg remove succeeds",
    # THE MENU'S DATA IS INSTALL-DEPENDENT TOO: the entry exists only because the package put it
    # there, which is the whole point of reading a directory rather than a built-in list.
    "the installed .desktop entry is readable where the MENU looks for it",
    "and it parses as a launchable Application",
    "and the row it would publish names the program that was installed",
)

#: DECLARED AS TEN AND RESCOPED TO NINE BY THE RUN. `and the file is gone from disk` HOLDS under
#: the control, and it should: with nothing ever installed there is nothing to remove, so its
#: ENOENT is the file's ABSENCE rather than its removal. The clause is still worth having in the
#: plain world -- there it is the only reading that says `remove` touched the disk and not just the
#: database -- but it is not coupled to the install in the direction this control tests, so
#: demanding it fall would make the gate pass for the wrong reason.
CONTROL_HOLDS_BY_DESIGN = ("and the file is gone from disk",)


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--control-no-install", action="store_true",
                    help="skip `pkg install` and nothing else. Every clause in CONTROL_MOVES MUST "
                         "fall and every other clause MUST hold — which is what couples them to "
                         "the install rather than to a base that already had the program.")
    ap.add_argument("--prove-failure", action="store_true",
                    help="run the PLAIN world and apply the CONTROL'S gate to it. The install DID "
                         "happen there, so the gate MUST fire — exits 0 when it did, because a "
                         "gate nobody has seen fail is a gate nobody has checked.")
    ap.add_argument("--headed", action="store_true", help="show the browser")
    args = ap.parse_args(argv[1:])

    os.chdir(REPO)
    httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    query = "?control=no-install" if args.control_no_install else ""
    url = "http://127.0.0.1:%d%s%s" % (port, DOC, query)
    print("m24 package probe  %s" % url, file=sys.stderr)

    try:
        with cdp.Browser(headless=not args.headed) as browser:
            page = browser.page()
            page.navigate(url, timeout=60)
            deadline = time.time() + 240
            state = ""
            while time.time() < deadline:
                state = page.evaluate(
                    "(() => { const s = globalThis.M24PKG && globalThis.M24PKG.state; "
                    "return (s === 'done' || s === 'aborted' || s === 'error') ? s : '' })()")
                if state:
                    break
                time.sleep(0.25)
            if state != "done":
                why = page.evaluate("String((globalThis.M24PKG && globalThis.M24PKG.why) || '')")
                # NAMED, never swallowed: a probe that could not reach its subject must say so
                # rather than print an empty result that reads as a clean run.
                print(json.dumps({"ok": False, "state": state or "timeout", "why": why}, indent=2))
                return 3
            got = page.evaluate(
                "JSON.stringify(Object.assign({}, globalThis.M24PKG.results, {"
                " errors: globalThis.M24PKG.errors || [],"
                " faults: globalThis.M24PKG.faults || [] }))")
            log = page.evaluate("document.getElementById('log').textContent")
    except cdp.CDPError as error:
        print(json.dumps({"ok": False, "state": "no-browser", "why": str(error)}, indent=2))
        return 3
    finally:
        httpd.shutdown()
        httpd.server_close()

    res = json.loads(got)
    print(log)

    row = res.get("row") or {}
    clauses = row.get("clauses") or []
    if not clauses:
        print("")
        print("  THE ORCHESTRATOR RETURNED NO CLAUSES. Its own report, verbatim:")
        print("    row    %s" % json.dumps(row)[:2000])
        print("    errors %s" % json.dumps(res.get("errors") or []))
        print("    faults %s" % json.dumps(res.get("faults") or []))
        return 3

    reds = [c["tag"] for c in clauses if not c["ok"]]
    ok_n = len(clauses) - len(reds)
    print("")
    print("  %d of %d clauses" % (ok_n, len(clauses)))

    if args.prove_failure:
        # The control's gate demands every CONTROL_MOVES clause be RED. In the plain world the
        # install happened, so they are green and the gate must fire.
        still_red = [t for t in CONTROL_MOVES if t in reds]
        if len(still_red) == len(CONTROL_MOVES):
            print("PROOF FAILED: the plain world failed every install-dependent clause too, so "
                  "the control's gate does not discriminate", file=sys.stderr)
            return 4
        print("PROOF SUCCEEDED: the control's gate fired on the plain world — %d of %d "
              "install-dependent clauses are GREEN there, where the gate demands all red"
              % (len(CONTROL_MOVES) - len(still_red), len(CONTROL_MOVES)), file=sys.stderr)
        return 0

    if args.control_no_install:
        held = [t for t in CONTROL_MOVES if t not in reds]
        extra = [t for t in reds
                 if t not in CONTROL_MOVES and t not in CONTROL_HOLDS_BY_DESIGN]
        if held:
            print("CONTROL FAILED: %d install-dependent clause(s) were GREEN with no install, so "
                  "they are not reading the install: %s" % (len(held), held), file=sys.stderr)
            return 4
        if extra:
            # A CONTROL MUST MOVE A NAMED SUBSET. One that moves more has a different subject than
            # it claims, and the honest response is to rescope it and say so (CLAUDE.md).
            print("CONTROL TOO WIDE: it also moved %s. Rescope CONTROL_MOVES and say why."
                  % extra, file=sys.stderr)
            return 4
        print("CONTROL SUCCEEDED: with the install skipped, exactly the %d install-dependent "
              "clauses fell and every other clause held." % len(CONTROL_MOVES), file=sys.stderr)
        return 0

    if reds:
        print("FAILED: %d clause(s) red: %s" % (len(reds), reds), file=sys.stderr)
        return 1
    print("ALL GREEN: a reader installs a .deb, the program runs by name, and removing it takes "
          "the program away again.", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
