#!/usr/bin/env python3
"""The mutation-control driver, once.

A mutation control patches one source file on purpose, runs that milestone's probe, and scores
WHICH checks moved — never pass/fail, because a mutation satisfied by any failure verifies nothing
about its own subject. Five milestones wrote that loop out in full: `bench/m6-realm/controls.py`,
`m7-win`, `m8-surface`, `m9-modal` and `m10-data`, 1,184 lines whose structural lines were identical
(measured at Jaccard 0.998 between the m9 and m10 copies over 6-token shingles). The loop lives here
and those files are now the data they always were: a subject, a probe, and the mutations.

What a caller declares, and why each field exists:

  why          what the mutation means, for the reader of the report. Prose, never scored.
  needle       the exact source text to replace. If it is absent the control was NOT applied, and
               that is reported as MIS-SCORED rather than passed over — a control whose anchor
               moved is a control that silently stopped testing anything.
  replacement  what to put there.
  moves        the check names this mutation must break. Empty is refused: a mutation that declares
               nothing to move cannot verify anything.

A mutation that moves fewer checks than it declared has lost its subject; one that moves more is
also breaking something it is not about. Both are MIS-SCORED and both are failures.

The subject is restored in a `finally`, and the restore is VERIFIED by re-reading the file and
re-running the probe. A driver that patched a source file and exited without putting it back would
leave a working tree that looks like a product defect.
"""
from __future__ import annotations

import argparse
import json
import pathlib
import subprocess
from typing import Any, Dict, Iterable, Mapping, Optional, Sequence, Set, Tuple

NODE = "node"


def run_probe(probe: pathlib.Path, repo: pathlib.Path) -> Tuple[Optional[dict], str]:
    """The probe's JSON report, or None and whatever it said on the way out.

    None is returned rather than raised: the caller is mid-mutation with a patched source file on
    disk, and an exception here would skip the restore.
    """
    out = subprocess.run([NODE, str(probe)], capture_output=True, text=True, cwd=str(repo))
    text = out.stdout.strip()
    start = text.find("{")
    if start < 0:
        return None, out.stderr.strip()
    try:
        return json.loads(text[start:]), out.stderr.strip()
    except ValueError as error:
        return None, "%s (the report was not JSON: %s)" % (out.stderr.strip(), error)


def _failures_of(report: Mapping[str, Any], failure_key: str) -> Set[str]:
    return {row[failure_key] for row in report.get("failures", [])}


def run(*, subject: pathlib.Path, probe: pathlib.Path, mutations: Dict[str, dict],
        repo: pathlib.Path, doc: str = "", total_key: str = "total",
        failure_key: str = "name", argv: Optional[Sequence[str]] = None) -> int:
    """Score every mutation (or the ones `--only` names) and leave the subject as it was found.

    `total_key` and `failure_key` name the fields in THIS probe's report: m6-realm's probe counts
    under `checks` and names a failure `what`, where the others use `total` and `name`. Carried as
    parameters rather than normalised in the probes, because changing a probe's output shape would
    change what every doc citing that output refers to.
    """
    ap = argparse.ArgumentParser(description=doc or __doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", action="append", default=[],
                    help="run one mutation by name; repeatable")
    ap.add_argument("--list", action="store_true",
                    help="print the mutations this control declares and exit")
    args = ap.parse_args(list(argv) if argv is not None else None)

    if args.list:
        print("mutation|declared to move|needle present")
        original = subject.read_text(encoding="utf-8")
        for name, spec in mutations.items():
            print("%s|%d|%s" % (name, len(spec["moves"]),
                                "yes" if spec["needle"] in original else "NO"))
        return 0

    original = subject.read_text(encoding="utf-8")
    print("subject  %s (%d bytes)" % (subject.relative_to(repo), len(original)))

    baseline, err = run_probe(probe, repo)
    if baseline is None:
        raise SystemExit("the probe printed no JSON report, so no mutation means anything:\n%s"
                         % err)
    if baseline["failed"]:
        print("BASELINE IS NOT CLEAN: %d of %d checks already fail, so no mutation below means "
              "anything.\n%s" % (baseline["failed"], baseline[total_key],
                                 json.dumps(baseline["failures"], indent=2)))
        return 2
    print("baseline %d checks, 0 failed\n" % baseline[total_key])

    names = list(args.only) or list(mutations)
    problems = []
    try:
        for name in names:
            if name not in mutations:
                print("no mutation named %r; have %s" % (name, ", ".join(mutations)))
                return 2
            spec = mutations[name]
            if not spec["moves"]:
                problems.append("%s: declares no checks to move, so it cannot verify anything. "
                                "Give the probe a case this mutation breaks, or delete it." % name)
                print("%-22s MIS-SCORED (declares nothing to move)" % name)
                print()
                continue
            if spec["needle"] not in original:
                problems.append("%s: its needle is not in the subject any more, so the mutation "
                                "was never applied. The anchor moved; re-point it." % name)
                print("%s: NEEDLE NOT FOUND - not applied" % name)
                continue
            subject.write_text(original.replace(spec["needle"], spec["replacement"], 1),
                               encoding="utf-8")
            report, stderr = run_probe(probe, repo)
            if report is None:
                problems.append("%s: the probe died: %s"
                                % (name, stderr.splitlines()[-1] if stderr else "no stderr"))
                print("%-22s MIS-SCORED (the probe died)" % name)
                print()
                continue
            moved = _failures_of(report, failure_key)
            want = set(spec["moves"])
            missing = sorted(want - moved)
            extra = sorted(moved - want)
            ok = not missing and not extra
            print("%-22s %s" % (name, "ok" if ok else "MIS-SCORED"))
            print("    %d declared to move, %d moved, %d other checks held"
                  % (len(want), len(want & moved), report[total_key] - len(moved)))
            if missing:
                print("    declared and HELD: %s" % ", ".join(missing))
                problems.append("%s: %s held, so the control's own subject is not asserted"
                                % (name, ", ".join(missing)))
            if extra:
                print("    moved and NOT declared: %s" % ", ".join(extra))
                problems.append("%s: %s moved and is not declared, so this mutation also breaks "
                                "something it is not about" % (name, ", ".join(extra)))
            print()
    finally:
        subject.write_text(original, encoding="utf-8")
        # Recorded, NOT returned. A `return` here would swallow whatever exception is unwinding
        # through this block, so the operator would be told the subject was not restored and never
        # what went wrong in the loop above - and the traceback is the half that says why.
        restored = subject.read_text(encoding="utf-8") == original
        if not restored:
            print("THE SUBJECT WAS NOT RESTORED. Fix %s before trusting anything."
                  % subject.relative_to(repo))
    if not restored:
        return 3
    after, _ = run_probe(probe, repo)
    if after is None or after["failed"]:
        print("the subject was restored byte-for-byte but the probe now fails; that is a bug in "
              "this harness, not a result")
        return 3
    if problems:
        print("MIS-SCORED:\n  - " + "\n  - ".join(problems))
        return 1
    print("every mutation moved exactly its declared checks; %s restored clean" % subject.name)
    return 0
