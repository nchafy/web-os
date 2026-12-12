#!/usr/bin/env python3
"""`docs/PRACTICES.md` has the shape that lets it be PRUNED as well as grown.

    scripts/check_practices.py                 # lint the practices file
    scripts/check_practices.py --prove-failure # ...and it MUST report the rules it injects
"""
from __future__ import annotations

import argparse
import datetime
import pathlib
import re
import sys

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent
DOC = REPO / "docs" / "PRACTICES.md"

#: THE BOLD IS LOAD-BEARING AND THIS TEST IS WHY. The address test below splits on `**Why:**`, so
#: an unbolded `Why:` yielded an empty region and `if why and not has_address` short-circuited: a
#: reason of pure taste passed the gate through a formatting slip. Requiring the bolded form here
#: makes the earlier gate catch it, which is the only place it can be caught once.
REQUIRED = ("**Why:**", "**Stale when:**", "**Added:**")

RULE_RE = re.compile(r"^## (P(\d+)) — (.+)$", re.M)
RETIRED_RE = re.compile(r"^## Retired\s*$", re.M)


def rules(text: str):
    """Each rule as `(number, title, body)`, body ending at the next rule or at §Retired."""
    retired_at = RETIRED_RE.search(text)
    limit = retired_at.start() if retired_at else len(text)
    found = [m for m in RULE_RE.finditer(text) if m.start() < limit]
    out = []
    for i, m in enumerate(found):
        end = found[i + 1].start() if i + 1 < len(found) else limit
        out.append((int(m.group(2)), m.group(3).strip(), text[m.end():end]))
    return out


def lint(text: str) -> list[str]:
    problems: list[str] = []
    found = rules(text)
    if not found:
        return ["docs/PRACTICES.md carries no `## PN — ` rules at all"]

    seen: dict[int, str] = {}
    for number, title, body in found:
        tag = "P%d" % number
        if number in seen:
            problems.append("%s is used twice: %r and %r" % (tag, seen[number], title))
        seen[number] = title

        for field in REQUIRED:
            if field not in body:
                problems.append(
                    "%s (%s) has no `%s` — %s"
                    % (tag, title, field,
                       "a rule nobody can retire will not be"
                       if field == "**Stale when:**" else
                       "a rule with no incident is a preference"))

        why = body.split("**Why:**", 1)[1] if "**Why:**" in body else ""
        why = why.split("**Stale when:**", 1)[0]
        has_address = bool(re.search(
            r"(src/|www/|docs/|scripts/|bench/|constraint \d+|check_[a-z0-9]+|"
            r"\d{4}-\d{2}-\d{2}|--negative|--prove-failure)", why))
        if why and not has_address:
            problems.append(
                "%s (%s) gives a reason with no ADDRESS: name a path, a constraint number, a "
                "check or a date, so a reviewer can tell whether it still holds" % (tag, title))

        added = re.search(r"\*\*Added:\*\*\s*(\d{4}-\d{2}-\d{2})", body)
        if "Added:" in body and not added:
            problems.append("%s (%s) has an `Added:` that is not an ISO date" % (tag, title))
        elif added:
            try:
                when = datetime.date.fromisoformat(added.group(1))
            except ValueError:
                problems.append("%s (%s) has an unparseable Added date" % (tag, title))
            else:
                if when > datetime.date.today():
                    problems.append("%s (%s) is dated in the future (%s)"
                                    % (tag, title, added.group(1)))

    retired_text = text[RETIRED_RE.search(text).start():] if RETIRED_RE.search(text) else ""
    for n in range(1, max(seen) + 1):
        if n not in seen and ("P%d" % n) not in retired_text:
            problems.append(
                "P%d is missing from the rules AND from §Retired. A number is permanent: move the "
                "rule to §Retired with its date and reason rather than deleting it" % n)

    if not RETIRED_RE.search(text):
        problems.append("docs/PRACTICES.md has no `## Retired` section, so a rule has nowhere to "
                        "go when it stops being true")
    return problems


#: What `--prove-failure` injects: a name, the rule text, and THE PROBLEM IT MUST PROVOKE.
#: The needle is not decoration. Every mutant below numbers itself P99, which leaves a gap
#: above the real rules, and the gap clause fires on its own — so a harness asking only
#: "did anything go wrong" scored all of them caught while testing none of them (CLAUDE.md:
#: a control satisfied by any failure verifies nothing).
MUTANTS = (
    ("a rule with no staleness test",
     "\n## P99 — a rule that can never be retired\n\nSomething MUST happen.\n\n"
     "**Why:** `src/nothing.mjs` did a thing on 2026-01-01.\n\n**Added:** 2026-01-01.\n",
     "has no `**Stale when:**`"),
    ("a rule with no incident",
     "\n## P99 — a preference wearing a practice's clothes\n\nSomething MUST happen.\n\n"
     "**Stale when:** never.\n\n**Added:** 2026-01-01.\n",
     "has no `**Why:**`"),
    ("a reason with no address",
     "\n## P99 — a rule justified by taste\n\nSomething MUST happen.\n\n"
     "**Why:** it is simply better this way and everyone agrees.\n\n"
     "**Stale when:** never.\n\n**Added:** 2026-01-01.\n",
     "gives a reason with no ADDRESS"),
    # THE GATE'S OWN BYPASS, AS A MUTANT. This is the taste mutant above reached by dropping two
    # asterisks: the address test splits on `**Why:**`, so an unbolded field left an empty region
    # and the `if why` guard waved it through. Without this row the fix has no proof.
    ("a reason that evades the address test by not being bold",
     "\n## P99 — a rule justified by taste in plain text\n\nSomething MUST happen.\n\n"
     "Why: it is simply better this way and everyone agrees.\n\n"
     "**Stale when:** never.\n\n**Added:** 2026-01-01.\n",
     "has no `**Why:**`"),
    ("a duplicated number",
     "\n## P1 — a second rule claiming a taken number\n\nSomething MUST happen.\n\n"
     "**Why:** `src/nothing.mjs`, 2026-01-01.\n\n**Stale when:** never.\n\n"
     "**Added:** 2026-01-01.\n",
     "is used twice"),
)


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--prove-failure", action="store_true",
                    help="inject a bad rule per mutant and require each to be caught")
    args = ap.parse_args(argv[1:])

    if not DOC.exists():
        print("docs/PRACTICES.md is absent", file=sys.stderr)
        return 2
    text = DOC.read_text()

    if args.prove_failure:
        clean = lint(text)
        if clean:
            print("the file does not lint CLEAN, so the mutants below prove nothing:",
                  file=sys.stderr)
            for p in clean:
                print("  - %s" % p, file=sys.stderr)
            return 2
        failures = 0
        for name, mutant, needle in MUTANTS:
            # INJECTED BEFORE §Retired, so the mutant is a RULE and not a retired note.
            at = RETIRED_RE.search(text)
            spliced = text[:at.start()] + mutant + "\n" + text[at.start():]
            caught = lint(spliced)
            # THE DECLARED PROBLEM, not any problem. `if caught:` scored a mutant caught on the
            # numbering gap its own P99 opens, so every row passed while none was tested.
            hit = [p for p in caught if needle in p]
            if hit:
                print("  caught  %-28s %s" % (name, hit[0]))
            else:
                # THE FIRST TWO ONLY. A P99 mutant opens 83 numbering gaps, so the full list is
                # 37 KB of noise around the one line a reader needs.
                got = "; ".join(caught[:2]) + ("; …and %d more" % (len(caught) - 2)
                                               if len(caught) > 2 else "")
                print("  MISSED  %-28s expected %r, got: %s"
                      % (name, needle, got or "the linter accepted it"), file=sys.stderr)
                failures += 1
        if failures:
            print("%d mutant(s) were not caught, so this linter has not been shown capable of "
                  "failing" % failures, file=sys.stderr)
            return 1
        print("\nall %d mutant(s) caught; the file itself lints clean" % len(MUTANTS))
        return 0

    problems = lint(text)
    found = rules(text)
    for p in problems:
        print("  - %s" % p, file=sys.stderr)
    if problems:
        print("docs/PRACTICES.md: %d problem(s)" % len(problems), file=sys.stderr)
        return 1
    print("docs/PRACTICES.md: %d practice(s), every one with an incident and a staleness test"
          % len(found))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
