#!/usr/bin/env python3
"""DOES EVERY WINDOWED PROGRAM'S WATCHDOG BOUND IDLE TIME, AND IS ITS DEFAULT THE SHARED ONE?

A deadline in `src/bin/` is a WATCHDOG and not a lifetime (`IDLE_CEILING_MS` in `src/abi.mjs`
carries the argument). It exists for the one case a close button and `kill` cannot reach -- a program
that has lost its own window loop and would park in `poll` for ever raising nothing -- so a reader
must never meet it. For a long time they met it constantly: thirteen separately chosen constants
with six distinct values, most measured from the program's START, and `std.OPENS_FILES` spawning
`img`, `pdfview` and `editor` with no ceiling argument at all (constraint 471).

THIS IS THE GATE THAT WOULD HAVE CAUGHT ALL SIX, AND IT IS A GATE BECAUSE A GREP IN A DOCUMENT IS
NOT ONE. Constraint 471 first stated the audit as two grep commands, and the stated pattern was
WRONG -- it missed three of the five programs the same paragraph named, because they compare against
an uppercase constant rather than a lowercase variable. An audit a reader has to run by hand, with a
pattern that can be wrong, is how the next one is missed.

Three questions, one per clause, over every program that creates a window:

  1. IDLE AND NOT LIFETIME -- the deadline is measured against a clock a wake resets, never `t0`.
  2. ONE DEFAULT -- the value is `IDLE_CEILING_MS` and not a number chosen here.
  3. THE RESET EXISTS -- something assigns the wake clock inside the loop, or clause 1 passes over a
     program whose deadline can never be reached and whose watchdog is therefore a comment.

EXEMPTIONS ARE DATA AND EACH CARRIES A REASON, because an exemption without one is indistinguishable
from an oversight -- which is exactly how five of these survived. A program in `EXEMPT` whose reason
has stopped being true is not caught by this file and nothing can catch it; what IS caught is an
exemption for a program that no longer exists, and a program that quietly joins the exempt set.

    python3 scripts/check_ceilings.py
    python3 scripts/check_ceilings.py --prove-failure
"""
from __future__ import annotations

import pathlib
import re
import sys

REPO = pathlib.Path(__file__).resolve().parents[1]
BIN = REPO / "src" / "bin"
VIEWS = REPO / "src" / "views"

#: A program is in scope when it creates a window: a deadline is only reader-visible if there is a
#: frame to lose. DERIVED and never listed, so a new windowed program is in scope by construction --
#: a hand-kept list is the thing this file exists because of.
WINDOWED = re.compile(r"\benv\.win\.create\(|\bwin\.create\(")

#: A deadline measured against the program's start. Both spellings, because the obvious one-pattern
#: audit missed `paint`, `img` and `pdfview` -- they compare the uppercase constant directly.
FROM_T0 = re.compile(r"(?:performance\.)?now(?:\(\))? - t0 > (?:ceiling|ceilingMs|CEILING_MS)")

#: The wake clock being READ, and being WRITTEN. Two patterns: a program can read a variable that
#: nothing ever assigns, which is clause 1 satisfied by a deadline that never fires.
#: `now()` is OPTIONAL here: `src/bin/doom.mjs` hoists `const now = performance.now()` to the top of
#: its loop and tests `now - lastWake`, so a pattern demanding the call reported a CORRECT program as
#: having no deadline at all. A false positive on this clause is how an exemption gets added to
#: silence it, which would have excused the real thing.
READS_WAKE = re.compile(r"\bnow(?:\(\))? - lastWake > ")
#: THE RESET INSIDE THE LOOP, AND NOT THE DECLARATION ABOVE IT. `let lastWake = performance.now()`
#: is an assignment too, so a pattern that accepted it reported "something assigns it" for a program
#: that initialises the clock and never moves it again -- which is precisely the defect
#: `bench/editor-ceiling/probe.mjs --control never-wakes` exists for: the wake is counted, the clock
#: is not, and the deadline fires on a reader who never stopped. Found by this file's own mutant 3.
WRITES_WAKE = re.compile(r"(?<!let )\blastWake = performance\.now\(\)")

#: The shared default, and a locally chosen number standing where it should be.
USES_SHARED = re.compile(r"CEILING_MS(?:_DEFAULT)? = IDLE_CEILING_MS\b")
OWN_NUMBER = re.compile(r"CEILING_MS(?:_DEFAULT)? = (\d+)")

#: Each exemption names the clauses it is excused from and WHY. A reason that is only "it is a
#: fixture" is not enough -- it has to say what about the program makes a reader-reachable deadline
#: impossible or correct.
EXEMPT = {
    "fbtest": {
        "clauses": {"idle", "shared", "reset"},
        "why": "it answers neither WEV_CLOSE nor WEV_DESTROYED, so the ceiling is its ONLY exit and "
               "a hold with no ceiling really is a process a reader cannot get rid of. The deadline "
               "here is load-bearing in the way it is nowhere else, and converting it to idle time "
               "would make the program unkillable. The honest fix is close handling, not a clock.",
    },
    "winopen": {
        "clauses": {"idle", "shared", "reset"},
        "why": "a fixture that opens N windows and holds them for a measured interval. Its ceiling "
               "IS the measurement's duration, so an idle clock would make the figure depend on "
               "whether a driver happened to send an event.",
    },
    "screensaver": {
        "clauses": {"idle", "shared", "reset"},
        "why": "its deadline is opt-in (`ceiling > 0 &&`) and off by default, so no reader meets "
               "one. The idle clock it acts on is the KERNEL's `/proc/idle` and not its own: an "
               "idle clock fed by this program's own syscalls cannot work at all (456).",
    },
    "desktop": {
        "clauses": {"shared"},
        "why": "an hour rather than the shared half-hour, because a desktop is meant to outlive "
               "everything else on screen and is the one window whose disappearance takes the "
               "session's icons with it. It IS measured from the last wake.",
    },
}


def sources() -> dict[str, pathlib.Path]:
    out: dict[str, pathlib.Path] = {}
    for path in sorted(BIN.glob("*.mjs")):
        if WINDOWED.search(path.read_text()):
            out[path.stem] = path
    return out


def audit(texts: dict[str, str]) -> list[str]:
    """Every problem found, as one line each. Empty means the tree is clean."""
    problems: list[str] = []

    # An exemption for a program that is gone is a stale excuse, and the next reader trusts it.
    for name in EXEMPT:
        if name not in texts and not (BIN / f"{name}.mjs").exists():
            problems.append(f"EXEMPT names {name}, which is not a program in src/bin/")

    for name, text in sorted(texts.items()):
        ex = EXEMPT.get(name, {}).get("clauses", set())

        if "idle" not in ex and FROM_T0.search(text):
            problems.append(
                f"{name}: its deadline is measured from t0, so it closes a window a reader is "
                f"USING (constraint 471). Measure it from the last wake, as src/bin/term.mjs does.")

        if "reset" not in ex:
            reads = bool(READS_WAKE.search(text))
            writes = bool(WRITES_WAKE.search(text))
            if reads and not writes:
                problems.append(
                    f"{name}: it reads `lastWake` and nothing assigns it, so the deadline can "
                    f"never be reached and the watchdog is a comment.")
            if not reads and not FROM_T0.search(text) and "idle" not in ex:
                problems.append(
                    f"{name}: no deadline test found at all. A windowed program that can park in "
                    f"`poll` for ever raises nothing when it does.")

        if "shared" not in ex:
            own = OWN_NUMBER.search(text)
            if own and not USES_SHARED.search(text):
                problems.append(
                    f"{name}: its default is {own.group(1)} ms, chosen here. One fact, one "
                    f"definition: use IDLE_CEILING_MS from src/abi.mjs, or declare an exemption "
                    f"with a reason.")

    # The views carry a ceiling for the four observability programs, on the same contract.
    for path in sorted(VIEWS.glob("*.mjs")):
        text = path.read_text()
        own = OWN_NUMBER.search(text)
        if own and not USES_SHARED.search(text):
            problems.append(
                f"views/{path.stem}: its ceiling is {own.group(1)} ms, chosen here rather than "
                f"taken from IDLE_CEILING_MS.")
    return problems


#: Each mutant re-breaks one real file and names the substring the run must report. A mutant whose
#: problem is not reported means the clause it is about reached nothing.
#: `subject` is the name the reported problem must NAME, and it is not decoration. Scored on the
#: needle alone, the `img` mutant passed on a message about `files` -- a real pre-existing problem in
#: a different file -- so the control was satisfied by a failure it had not caused. That is the
#: "attached to nothing" species in CLAUDE.md's lever list, reached here by matching a substring
#: across the whole report instead of the one line the mutant is about.
MUTANTS = [
    ("src/bin/paint.mjs", "    if (performance.now() - lastWake > ceiling) {",
     "    if (performance.now() - t0 > ceiling) {", "measured from t0", "paint"),
    ("src/bin/img.mjs", "const CEILING_MS = IDLE_CEILING_MS;", "const CEILING_MS = 300000;",
     "chosen here", "img"),
    ("src/bin/files.mjs", "    if (r.nready > 0) lastWake = performance.now();",
     "    if (r.nready > 0) { lastWake += 0; }", "nothing assigns it", "files"),
    ("src/views/strace.mjs", "export const CEILING_MS = IDLE_CEILING_MS;",
     "export const CEILING_MS = 600000;", "chosen here rather than", "views/strace"),
]


def prove_failure() -> int:
    bad = 0
    #: THE TREE MUST BE CLEAN FIRST. A mutant scored against a report that already carried problems
    #: cannot tell its own effect from the standing ones, which is how the `img` mutant passed.
    standing = audit({n: p.read_text() for n, p in sources().items()})
    if standing:
        print("check_ceilings --prove-failure: the tree already has problems, so no mutant can be "
              "scored against it:", file=sys.stderr)
        for line in standing:
            print(f"  {line}", file=sys.stderr)
        return 3
    for rel, find, into, needle, subject in MUTANTS:
        path = REPO / rel
        original = path.read_text()
        if original.count(find) != 1:
            print(f"  STALE: {rel} no longer contains the anchor for this mutant "
                  f"({original.count(find)} matches), so it would prove nothing", file=sys.stderr)
            return 4
        try:
            path.write_text(original.replace(find, into, 1))
            texts = {n: p.read_text() for n, p in sources().items()}
            report = audit(texts)
            found = [p for p in report if needle in p and p.startswith(f"{subject}:")]
            if found:
                print(f"  caught  {rel}: {found[0]}")
            elif report:
                print(f"  MISSED  {rel}: the run reported {len(report)} problem(s) but none was "
                      f"{subject}'s {needle!r} — {report[0]}", file=sys.stderr)
                bad += 1
            else:
                print(f"  MISSED  {rel}: nothing reported at all", file=sys.stderr)
                bad += 1
        finally:
            path.write_text(original)
    if bad:
        print(f"check_ceilings --prove-failure: {bad} mutant(s) went unreported", file=sys.stderr)
        return 1
    print(f"check_ceilings --prove-failure: all {len(MUTANTS)} mutant(s) caught")
    return 0


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if "--prove-failure" in args:
        return prove_failure()

    found = sources()
    if len(found) < 10:
        print(f"check_ceilings: only {len(found)} windowed program(s) found under src/bin/, which "
              f"is fewer than this tree has had since M26 — the detector has drifted and an empty "
              f"set passes everything", file=sys.stderr)
        return 3

    problems = audit({n: p.read_text() for n, p in found.items()})
    if problems:
        for line in problems:
            print(f"  {line}")
        print(f"check_ceilings: {len(problems)} problem(s) across {len(found)} windowed program(s)",
              file=sys.stderr)
        return 1

    excused = ", ".join(sorted(EXEMPT))
    print(f"check_ceilings: {len(found)} windowed program(s) bound idle time against one shared "
          f"default; {len(EXEMPT)} declared exemption(s): {excused}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
