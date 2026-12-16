#!/usr/bin/env python3
"""The lockdown's mutation controls: break it on purpose, and score WHICH checks move.

    python3 bench/m6-realm/controls.py
    python3 bench/m6-realm/controls.py --only no-verify

Each mutation patches `src/libos/lockdown.mjs` in place, runs the probe, and restores the file —
the same discipline as `bench/m5-exec/controls.py`. SCORED ON WHICH CHECKS MOVE, never on
pass/fail: a mutation satisfied by any failure verifies nothing about its own subject. The file is
restored in a `finally`, and the restore is verified byte-for-byte before the run exits.
"""

from __future__ import annotations

import pathlib
import sys

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "_driver"))

import mutate  # noqa: E402  - path set above
SUBJECT = REPO / "src" / "libos" / "lockdown.mjs"
PROBE = REPO / "bench" / "m6-realm" / "probe.mjs"

#: name -> (what it does, the needle, its replacement, the checks it must move).
MUTATIONS = {
    "shallow": dict(
        why="`removeDeep` deletes only an OWN property, which is what the obvious one-line "
            "`delete obj[name]` does. Nothing in a worker realm is an own property: `fetch` is on "
            "WorkerGlobalScope.prototype and `storage` on WorkerNavigator.prototype, so the "
            "operator returns TRUE - its answer for 'there was nothing of mine to remove' - and "
            "every binding keeps working. The lockdown must then REFUSE, which is the behaviour "
            "that turns this mistake into a dead process instead of an open hole.",
        needle="""  for (let obj = target; obj !== null && obj !== undefined; obj = Object.getPrototypeOf(obj)) {""",
        replacement="""  for (let obj = target; obj === target; obj = Object.getPrototypeOf(obj)) {""",
        moves=(
            "a realistic scope strips without refusing",
            "every target is stripped from a realistic scope",
            "and none survives",
            "and the reachability test agrees",
            "a second lockdown reports everything absent and strips nothing",
            "an absent binding is reported absent",
        ),
    ),
    "no-verify": dict(
        why="the verification after the delete is removed, so `remaining` is always empty and the "
            "lockdown NEVER refuses. This is the mutation that matters: the report would read "
            "'everything stripped' over a realm that still reaches the kernel's volume, and a "
            "green check over an open hole is the worst outcome this harness can produce.",
        needle="""    if (target.name in obj) remaining.push(key);
    else stripped.push(key);""",
        replacement="""    stripped.push(key);""",
        moves=(
            "a realm that cannot be stripped throws",
            "and the message names a survivor",
            "and says why it refuses to continue",
        ),
    ),
    "credit-absent": dict(
        why="a binding the platform never exposed is counted as STRIPPED rather than ABSENT. The "
            "report then claims credit for removing `SharedWorker` and `importScripts`, which a "
            "Chrome module worker does not have - so a reader could not tell a stripped realm "
            "from a lucky one, and a future engine that DID expose them would look identical.",
        needle="""    if (!present) {
      absent.push(key);
      continue;
    }""",
        replacement="""    if (!present) {
      stripped.push(key);
      continue;
    }""",
        moves=(
            "an absent binding is reported absent",
            "and is not counted as stripped",
            "a second lockdown reports everything absent and strips nothing",
            "and every row in that realm is reported absent",
        ),
    ),
}

def main(argv=None) -> int:
    return mutate.run(subject=SUBJECT, probe=PROBE, mutations=MUTATIONS, repo=REPO,
                      doc=__doc__, total_key='checks', failure_key='what', argv=argv)


if __name__ == "__main__":
    raise SystemExit(main())
