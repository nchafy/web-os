#!/usr/bin/env python3
"""Every node probe that drives a program REACHES ITS SUBJECT.

    python3 scripts/check_probes.py                 # the gate
    python3 scripts/check_probes.py --prove-failure  # ...and it MUST report the probes it names
    python3 scripts/check_probes.py --list           # the derived set and why each is in it

WHAT THIS IS ABOUT, AND WHAT IT IS NOT. Not whether a probe's clauses hold -- each probe owns its
own verdict and says so. This asks the one question none of them can ask about itself: did it get
far enough to have a verdict at all. A probe that dies while building its fake `env` prints a stack
trace and exits non-zero, and nothing aggregates that, so five of them sat on `origin/main` reaching
zero clauses between them while every registered check stayed green.

THE INCIDENT. Making the colour scheme switchable gave every program three new demands on its `env`
-- stat the home directory, open the setting, arm a `SIGUSR1` handler -- and pinning a 1:1 surface
gave `Surface` a fourth, `canvas.ownerDocument`. The doubles in `bench/m20-verbs`, `bench/m21-files`,
`bench/m25-arrange`, `bench/m33-fb` and `bench/m36-arena` had none of them. 358 expectations and
clauses became unreachable in two commits, and the probes were only found because an agent merging
on top of the tree ran two of them by hand.

WHY A STATIC CHECK CANNOT DO THIS. The defect is a program acquiring a requirement its double does
not meet. Nothing in either file names the other: `scripts/check_modules.py` evaluates a module
graph and these probes evaluate fine, and `node --check` only parses. The requirement appears at the
moment `run(env)` reaches the missing method. So the subject has to be RUN, and this is the cheapest
honest form of that -- 20 probes, about 30 seconds, no browser.

THE SET IS DERIVED AND NOT LISTED. Every `bench/*/probe.mjs` whose source mentions `src/bin/`, so a
probe added tomorrow is covered without editing this file. A derived set can go empty when a glob
or a layout changes, and an empty set passes everything, so `FLOOR` refuses one that has shrunk.
"""
from __future__ import annotations

import argparse
import pathlib
import re
import subprocess
import sys
import time

REPO = pathlib.Path(__file__).resolve().parent.parent
LOADER = "./bench/m20-verbs/loader.mjs"

#: The smallest set that is still this check. 21 probes drive a program today; a glob that has
#: stopped matching reports a green run over nothing, which is the failure this whole file is about.
#: The margin is the owner's and is left alone: it was 2 against 20 and is 3 against 21, this branch
#: having dropped `m36-arena` with its program and gained `columns`, `seams` and `fs-observe` with
#: `DRIVES` below.
FLOOR = 18

#: AN UNCAUGHT THROW, AND THE EXIT CODE IS DELIBERATELY NOT THE TEST. A probe that fails a clause
#: exits non-zero having measured everything -- `bench/m3-provider/probe.mjs` does exactly that on
#: this tree and did before the commits this check is about -- so reading the exit code would make
#: this gate a second, worse copy of every probe's own verdict, red for reasons that are not its
#: subject. What separates "died building its `env`" from "ran and disagreed" is the stack trace.
#:
#: Anchored at line start, so a report with the word `error` inside a JSON string is not a throw.
THREW = re.compile(r"^(?:\w*Error|Uncaught)\b|^\s+at .*\.mjs:\d+", re.M)

#: A matching verdict string was tried first and REFUSED, and the reason is worth keeping: the 20
#: probes share no reporter -- `48 ok, 0 failed`, `37 of 37 ok`, `99/99 expectations`, a JSON body
#: with a `clean` count -- so a pattern over them is a guess about a contract none of them signed.
#: The first draft called five healthy probes unreachable on it. A harness that invents a
#: requirement for its subject is the same defect as one that cannot reach it.


#: What makes a probe this gate's business: it builds an `env` and drives code that expects one.
#: BOTH DIRECTORIES AND NOT ONLY `src/bin/`, measured. A view is the drawing half of a program
#: lifted out of it (446), so a probe pointed at `src/views/` is driving exactly what it drove
#: before the lift. `bench/fs-observe/probe.mjs` imported `src/bin/debugfs.mjs` and now imports
#: `src/views/debugfs.mjs`: on a `src/bin/` test alone it LEFT THIS GATE'S SET SILENTLY, taking its
#: 150 clauses with it, and the run went on reporting green over a smaller set -- which is the
#: failure this whole file is about, arriving through the one door the file did not watch. The set
#: fell to exactly `FLOOR`, so nothing refused; a second such extraction would have.
DRIVES = ("src/bin/", "src/views/")


def probe_set() -> list[pathlib.Path]:
    """Every `bench/*/probe.mjs` that drives a program. Sorted, so a run is comparable."""
    out = []
    for p in sorted(REPO.glob("bench/*/probe.mjs")):
        text = p.read_text(encoding="utf-8")
        if any(d in text for d in DRIVES):
            out.append(p)
    return out


def run_probe(p: pathlib.Path, timeout: float) -> tuple[bool, str]:
    """Run one probe. Returns (reached, why-not)."""
    rel = p.relative_to(REPO).as_posix()
    try:
        r = subprocess.run(
            ["node", "--experimental-loader", LOADER, rel],
            cwd=REPO, capture_output=True, text=True, timeout=timeout,
        )
    except FileNotFoundError:
        sys.exit("cannot reach the subject: `node` is not on PATH")
    except subprocess.TimeoutExpired:
        return False, f"did not finish within {timeout:.0f}s"
    text = r.stdout + r.stderr
    # The loader's own banner is on stderr for every run and is not a throw.
    text = "\n".join(l for l in text.splitlines()
                     if not l.startswith(("--import", "(Use ")) and "ExperimentalWarning" not in l)
    if THREW.search(text):
        first = next(l for l in text.splitlines() if THREW.match(l))
        return False, f"threw (exit {r.returncode}): {first.strip()[:90]}"
    return True, ""


#: Each control patches a real file, asserts the probes it declares go unreachable, and reverts in a
#: `finally`. The subset is NAMED: a control satisfied by any failure verifies nothing. A patch whose
#: needle has drifted is a control that reaches nothing and passes, so each needle must appear
#: exactly `count` times or the run refuses.
CONTROLS = {
    "no-sigaction": {
        "why": "the incomplete `proc` double, as it was: `sigaction` gone from the shared double",
        "file": "bench/doubles.mjs",
        "needle": "    sigaction(sig, disp) {",
        "count": 1,
        "with": "    sigactionRemovedByControl(sig, disp) {",
        # `bench/m36-arena/probe.mjs` was a fourth and is gone with its program, which this branch
        # removed on the owner's judgement. Dropped rather than kept as a tolerated miss: the run
        # reported `UNMOVED: bench/m36-arena/probe.mjs is declared and still reached its verdict`
        # over a file that does not exist, which is the right refusal reached by the wrong reading
        # -- a probe absent from the set cannot reach anything.
        "moves": ["bench/m20-verbs/probe.mjs", "bench/m21-files/probe.mjs",
                  "bench/m25-arrange/probe.mjs"],
    },
    "no-owner-document": {
        "why": "the canvas double without `ownerDocument`, which `Surface` reads for the ratio (453)",
        "file": "bench/m33-fb/probe.mjs",
        "needle": "      ownerDocument: { defaultView: globalThis },",
        "count": 1,
        "with": "",
        "moves": ["bench/m33-fb/probe.mjs"],
    },
}


def patched(name: str):
    """Apply a control to the working tree. Caller MUST revert in a `finally`."""
    c = CONTROLS[name]
    path = REPO / c["file"]
    before = path.read_text(encoding="utf-8")
    seen = before.count(c["needle"])
    if seen != c["count"]:
        sys.exit(f"control `{name}` reaches nothing: its needle appears {seen} times in "
                 f"{c['file']}, expected {c['count']}. Fix the needle, do not weaken the control.")
    path.write_text(before.replace(c["needle"], c["with"]), encoding="utf-8")
    return path, before


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--prove-failure", action="store_true",
                    help="run every control and require each to move exactly what it declares")
    ap.add_argument("--control", choices=sorted(CONTROLS), help="run one control's world")
    ap.add_argument("--list", action="store_true", help="print the derived set and exit")
    ap.add_argument("--timeout", type=float, default=180.0, help="per-probe ceiling, seconds")
    a = ap.parse_args()

    probes = probe_set()
    if a.list:
        for p in probes:
            print(p.relative_to(REPO).as_posix())
        print(f"{len(probes)} probe(s) drive a program (floor {FLOOR})")
        return 0
    if len(probes) < FLOOR:
        print(f"the set has shrunk to {len(probes)}, below the floor of {FLOOR}. A glob that has "
              f"stopped matching reports a green run over nothing.")
        return 2

    names = [p.relative_to(REPO).as_posix() for p in probes]

    if a.prove_failure or a.control:
        wanted = [a.control] if a.control else sorted(CONTROLS)
        bad = 0
        for name in wanted:
            c = CONTROLS[name]
            path, before = patched(name)
            try:
                t0 = time.time()
                unreached = [n for n, p in zip(names, probes)
                             if not run_probe(p, a.timeout)[0]]
            finally:
                path.write_text(before, encoding="utf-8")
            moved, declared = set(unreached), set(c["moves"])
            ok = moved == declared
            bad += 0 if ok else 1
            print(f"[{'ok' if ok else 'BAD'}] control {name}: {c['why']}")
            print(f"       declared {len(declared)}, unreachable {len(moved)}, "
                  f"{time.time() - t0:.0f}s")
            for extra in sorted(moved - declared):
                print(f"       UNDECLARED: {extra} went unreachable and the control does not say so")
            # A DECLARED PROBE THAT IS NOT IN THE SET AND ONE THAT SURVIVED THE BREAK ARE TWO
            # FINDINGS, and saying the first in the words of the second states the one thing that is
            # certainly false about it. An absent probe reached nothing because it did not run; the
            # fix is to drop the row, or to find out why the probe left the set. A probe that ran
            # and shrugged off the break means the control does not reach it, and the fix is the
            # control. Reported 2026-12-16 by the session merging on top of this, where
            # `no-sigaction` declared a probe its branch had deleted and was told it "still reached
            # its verdict".
            for missing in sorted(declared - moved):
                if missing not in set(names):
                    print(f"       ABSENT: {missing} is declared and is not in the set at all, so "
                          f"it ran no probe and broke no double. Drop the row, or find out why it "
                          f"left the set.")
                else:
                    print(f"       UNMOVED: {missing} is declared, ran, and reached its subject "
                          f"anyway — the control does not reach it.")
        print(f"\n{'proof failed' if bad else 'the proof landed'}: "
              f"{len(wanted) - bad} of {len(wanted)} control(s) moved exactly what they declare")
        return 1 if bad else 0

    t0 = time.time()
    dead = []
    for n, p in zip(names, probes):
        reached, why = run_probe(p, a.timeout)
        if not reached:
            dead.append((n, why))
            print(f"  [UNREACHED] {n}: {why}")
    secs = time.time() - t0
    if dead:
        print(f"\n{len(dead)} of {len(probes)} probe(s) never reached its subject, in {secs:.0f}s. "
              f"A probe that cannot reach its subject measures nothing, whatever it last reported.")
        return 1
    print(f"probes: {len(probes)} of {len(probes)} reached their subject, {secs:.0f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
