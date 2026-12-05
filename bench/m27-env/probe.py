#!/usr/bin/env python3
"""M27's gate: IS A CLOCK OR AN ENTROPY SOURCE A CAPABILITY GAP AT ALL?

    python3 bench/m27-env/probe.py                 # the measurement
    python3 bench/m27-env/probe.py --headed         # watch it
    python3 bench/m27-env/probe.py --no-csp         # the realm with M6's policy omitted
    python3 bench/m27-env/probe.py --prove-failure  # the control's gate, fired on the plain world

This unit was briefed on the premise that a process has no clock and no entropy, so
`clock_gettime` and `random` are calls the ABI owes. `src/libos/lockdown.mjs`'s `TARGETS` is the one
definition of what a program's realm loses, and it names only I/O and storage — `fetch`,
`XMLHttpRequest`, `importScripts`, `indexedDB`, `caches`, `WebSocket`, `Worker`, `SharedWorker`,
`navigator.storage` and the two `URL` object-URL halves. `Date`, `performance`, `crypto` and
`Math.random` are not on it, so the premise is false as written.

READING THE LIST IS NOT THE MEASUREMENT. M23 is the precedent that says why: `createImageBitmap` is
also absent from `TARGETS`, and it is still unusable in two of the three states a process can be in
(constraint 318). A present binding is not a usable one. So this runs a real program on a real
kernel inside the realm `lockdown` has already stripped, under the process realm's live
`default-src 'none'` policy, and scores each binding on a CALL.

THE CONTROL IS THE OTHER HALF OF THE SAME TABLE. Three names that ARE in `TARGETS` go through the
same reading and MUST come back `undefined`. A probe that reported "present and usable" for every
name handed to it has measured its own optimism, and the only thing that separates that run from
this one is a name which must read the other way. The page derives those names FROM `TARGETS` and
passes them on argv, because a program may import nothing but `/src/abi.mjs`.

AND IT ASKS WHETHER THE CLOCK IS THE SAME CLOCK, which is the question that decides whether
`clock_gettime` buys anything. `src/abi.mjs`'s `SYS_utimes` comment asserts that "`Date.now()` is
the same clock in every agent in this renderer" and `src/libos/syscall.mjs`'s `utimesNow` is built
on that. The page brackets the process's own reading between two of its own, so the answer is a
containment and not an assumption.

ABORTS rather than reporting a number from a non-isolated context, which `CLAUDE.md` requires of
every harness here: without COOP/COEP there is no SharedArrayBuffer, so there is no kernel and no
process realm to ask.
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

DOC = "/bench/m27-env/page.html"

# The four names the brief asked about, and the verdict each one's answer implies. Kept as DATA so
# the report is generated from the measurement rather than written beside it.
SUBJECTS = ("Date.now", "performance.now", "crypto.getRandomValues", "Math.random")


def verdict_of(r: dict) -> dict:
    """What the measurement implies for `clock_gettime` and `random`, derived and not asserted."""
    row = r.get("row") or {}
    bracket = r.get("bracket") or {}
    by_name = {s.get("name"): s for s in (row.get("subjects") or [])}

    usable = {n: bool((by_name.get(n) or {}).get("usable")) for n in SUBJECTS}
    v = {
        "controlsCanTellPresentFromAbsent": bool(row.get("controlHolds")),
        "controlNames": r.get("controlNames"),
        "cspOnTheProcessRealmIsLive": row.get("cspRefusesEval"),
        "lockdownStrippedCount": len(((row.get("realm") or {}).get("stripped")) or []),
        "usable": usable,
        "wallClockIsThisAgentsOwn": bool(bracket.get("insideThePageWindow")),
        "bracket": bracket,
        "cryptoBeyondGetRandomValues": row.get("subtle"),
        "environmentExists": row.get("env"),
    }

    clock = usable["Date.now"] and usable["performance.now"]
    entropy = usable["crypto.getRandomValues"] or usable["Math.random"]
    v["clockIsACapabilityGap"] = not clock
    v["entropyIsACapabilityGap"] = not entropy

    if clock:
        v["clock_gettime"] = (
            "NOT a capability gap: a stripped process realm reads both a wall clock and a "
            "monotonic one, and the wall clock is this renderer's own "
            f"(bracketed: {bracket.get('insideThePageWindow')}). "
            "src/libos/syscall.mjs's `utimesNow` already depends on exactly that.")
    else:
        v["clock_gettime"] = "A REAL GAP: the realm has no usable clock, so the call must be added."
    if entropy:
        v["random"] = (
            "NOT a capability gap: `crypto.getRandomValues` fills a buffer with bytes that differ "
            "across calls, synchronously, inside the stripped realm.")
    else:
        v["random"] = "A REAL GAP: the realm has no usable entropy, so the call must be added."

    # The byte-region arithmetic, which is a finding about docs/ABI.md's own published row rather
    # than about the platform: the document specifies `random(n <= 65536)`, and a call answering in
    # the byte region cannot exceed MAX_INLINE.
    grv = by_name.get("crypto.getRandomValues") or {}
    if grv.get("maxInline") is not None:
        v["abiRandomCeilingVsByteRegion"] = {
            "docsABIsays": 65536,
            "MAX_INLINE": grv.get("maxInline"),
            "theDocumentsCeilingIsUnreachable": bool(grv.get("abiCeilingExceedsByteRegion")),
            "platformCeiling": grv.get("ceiling"),
        }
    return v


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--headed", action="store_true", help="show the browser")
    ap.add_argument("--no-csp", action="store_true",
                    help="omit the process realm's Content-Security-Policy, as `scripts/serve.py "
                         "--no-csp` does. `cspOnTheProcessRealmIsLive` MUST then read `no`, which "
                         "is what shows the reading is coupled to the policy and not a constant.")
    ap.add_argument("--prove-failure", action="store_true",
                    help="run the PLAIN world and apply the --no-csp gate to it. The realm DOES "
                         "refuse eval, the gate demands that it did not, so the gate MUST fire — "
                         "exits 0 when it did, because a gate nobody has seen fail is a gate "
                         "nobody has checked (CLAUDE.md).")
    args = ap.parse_args(argv[1:])

    os.chdir(REPO)
    serve.Handler.csp = not args.no_csp
    httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    url = "http://127.0.0.1:%d%s" % (port, DOC)
    print("m27 env/clock/entropy gate  %s" % url, file=sys.stderr)

    try:
        with cdp.Browser(headless=not args.headed) as browser:
            page = browser.page()
            page.navigate(url, timeout=60)
            deadline = time.time() + 180
            state = ""
            while time.time() < deadline:
                state = page.evaluate(
                    "(() => { const s = globalThis.ENVP && globalThis.ENVP.state; "
                    "return (s === 'done' || s === 'aborted' || s === 'error') ? s : '' })()")
                if state:
                    break
                time.sleep(0.25)
            if state != "done":
                why = page.evaluate("String((globalThis.ENVP && globalThis.ENVP.why) || '')")
                # NAMED, never swallowed: a probe that could not reach its subject must say so
                # rather than print an empty result that reads as a clean run.
                print(json.dumps({"ok": False, "state": state or "timeout", "why": why}, indent=2))
                return 3
            got = page.evaluate("JSON.stringify(globalThis.ENVP.results)")
            log = page.evaluate("document.getElementById('log').textContent")
    except cdp.CDPError as error:
        print(json.dumps({"ok": False, "state": "no-browser", "why": str(error)}, indent=2))
        return 3
    finally:
        httpd.shutdown()
        httpd.server_close()

    r = json.loads(got)
    v = verdict_of(r)
    print(log)
    print(json.dumps({"ok": True, "verdict": v}, indent=2))

    live = str(v["cspOnTheProcessRealmIsLive"] or "")
    if args.prove_failure:
        if live.startswith("no"):
            print("PROOF FAILED: the plain world did NOT refuse eval either, so the --no-csp "
                  "gate does not discriminate", file=sys.stderr)
            return 4
        print("PROOF SUCCEEDED: the --no-csp gate fired on the plain world — it read %r where "
              "that gate demands a realm that evaluates a string" % live, file=sys.stderr)
        return 0
    if args.no_csp:
        if live.startswith("no"):
            print("CONTROL SUCCEEDED: with the policy omitted the realm evaluated a string, so "
                  "`yes` in a plain run is the policy and not a constant", file=sys.stderr)
            return 0
        print("CONTROL FAILED: the policy was omitted and the realm still refused eval: %s"
              % live, file=sys.stderr)
        return 4
    if not v["controlsCanTellPresentFromAbsent"]:
        print("CONTROLS FAILED: a name TARGETS says this realm lost did not read `undefined`, so "
              "this probe cannot tell a present binding from an absent one and its figures are "
              "void: %s" % json.dumps((r.get("row") or {}).get("controls")), file=sys.stderr)
        return 4
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
