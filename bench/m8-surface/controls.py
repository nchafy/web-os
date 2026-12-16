#!/usr/bin/env python3
"""M8's mutation controls: break the surface accounting on purpose, and score WHICH checks move.

    python3 bench/m8-surface/controls.py
    python3 bench/m8-surface/controls.py --only leak-on-resize

Each mutation patches `src/kernel/wins.mjs` in place, runs the probe, and restores the file. SCORED
ON WHICH CHECKS MOVE, never on pass/fail: a mutation satisfied by any failure verifies nothing
about its own subject. The file is restored in a `finally`, and the restore is verified
byte-for-byte before the run exits.
"""

from __future__ import annotations

import pathlib
import sys

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "_driver"))

import mutate  # noqa: E402  - path set above
SUBJECT = REPO / "src" / "kernel" / "wins.mjs"
PROBE = REPO / "bench" / "m8-surface" / "probe.mjs"

MUTATIONS = {
    "leak-on-resize": dict(
        why="a resize CHARGES THE NEW AREA WITHOUT RELEASING THE OLD, which is the obvious "
            "implementation and the one that exhausts a budget a program never exceeded: fifty "
            "resizes of one window and the system is full. The window still has exactly one "
            "surface, so the count stays right while the area does not — which is why the probe "
            "asserts both.",
        needle="""    this.stats.surfacePx += want - held;""",
        replacement="""    this.stats.surfacePx += want;""",
        moves=(
            "and charges the difference, not the sum",
            "and the budget shrinks to the smaller area",
        ),
    ),
    "no-revocation": dict(
        why="a destroyed window keeps its area charged. REVOCATION IS THE OTHER HALF OF "
            "ACCOUNTING and it is the half a transferred `OffscreenCanvas` could not have had "
            "(constraint 219): without it a long session runs out of surface it no longer has, "
            "and M12's governor would admit against a number that only ever grows.",
        # A NO-OP AND NOT AN INVERTED GUARD: inverting it made the function dereference a null
        # surface and the PROBE DIED, which scores nothing. The plausible defect is forgetting to
        # release at all.
        needle="""  releaseSurface(win) {
    if (!win.surface) return 0;""",
        replacement="""  releaseSurface(win) {
    if (win.surface || !win.surface) return 0;""",
        moves=(
            "destroying them all releases every pixel",
            "and the surface count returns to zero",
            "so the same size is granted again",
        ),
    ),
    "budget-as-einval": dict(
        why="the budget answers -EINVAL instead of -ENOMEM, which collapses 'the system is full' "
            "into 'your argument was wrong'. The errno is the only thing that tells a program "
            "whether to ask for a smaller surface or to give up, and the clause it moves asserts "
            "ENOMEM EXACTLY — so any substitution moves it.\n"
            "IT SUBSTITUTES EINVAL AND NOT EAGAIN, and the name used to say otherwise: EAGAIN is "
            "not in scope in `wins.mjs`, so a mutation naming it would be a ReferenceError and "
            "the probe would die rather than score. The constraint the clause carries — a ceiling "
            "is never EAGAIN — is `docs/CONSTRAINTS.md` 220's prose, and what this control proves "
            "is that the clause is coupled to the exact errno.",
        needle="""      this.stats.refusedSurface += 1;
      return -ENOMEM;""",
        replacement="""      this.stats.refusedSurface += 1;
      return -EINVAL;""",
        moves=(
            "the budget refuses with -ENOMEM",
        ),
    ),
    "draw-without-surface": dict(
        why="a draw on a window with NO SURFACE is accepted and forwarded. The page has no canvas "
            "for it, so the ops are replayed against nothing — and the program is told 0, which it "
            "reads as success. A silent discard, which is the one failure a user cannot diagnose.",
        needle="""    if (!win.surface) {
      win.stats.refusedDraws += 1;
      return -EINVAL;
    }""",
        replacement="""    if (false) {
      win.stats.refusedDraws += 1;
      return -EINVAL;
    }""",
        moves=(
            "a draw on a window with no surface is EINVAL",
            "and nothing was posted",
            "and the refusal is counted on the window",
            "charged to the window",
            "by op count and not byte count",
            "and to the table",
        ),
    ),
    "cells-after-surface": dict(
        why="a surfaced window ACCEPTS CELLS again. There is no text widget behind it — the page "
            "replaced it with a canvas — so the bytes are accepted, posted, and dropped by a host "
            "that has nowhere to put them. One content mode per window is the rule this removes.",
        needle="""    if (this.surface) {
      /* ITS OWN COUNTER""",
        replacement="""    if (false) {
      /* ITS OWN COUNTER""",
        moves=(
            "a surfaced window refuses them",
            "and the refusal is counted apart from a dead frame's",
        ),
    ),
}

def main(argv=None) -> int:
    return mutate.run(subject=SUBJECT, probe=PROBE, mutations=MUTATIONS, repo=REPO,
                      doc=__doc__, total_key='total', failure_key='name', argv=argv)


if __name__ == "__main__":
    raise SystemExit(main())
