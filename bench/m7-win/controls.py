#!/usr/bin/env python3
"""M7's mutation controls: break the window on purpose, and score WHICH checks move.

    python3 bench/m7-win/controls.py
    python3 bench/m7-win/controls.py --only no-cascade

`scripts/check.py --negative win-first-fd` and `--negative no-cascade` prove M7 in a browser, where
a real process waits on real fds. They cannot reach the record floor, the bounded overflow or the
id-reuse rule: those are properties of one kernel object, and `bench/m7-win/probe.mjs` asserts them
under node in milliseconds. THIS file proves that probe is coupled to its subject, which inversion
alone cannot — an assertion over a constant still inverts and still fires.

Each mutation patches `src/kernel/wins.mjs` in place, runs the probe, and restores the file — the
same discipline as `bench/m6-realm/controls.py`. SCORED ON WHICH CHECKS MOVE, never on pass/fail: a
mutation satisfied by any failure verifies nothing about its own subject. The file is restored in a
`finally`, and the restore is verified byte-for-byte before the run exits.
"""

from __future__ import annotations

import pathlib
import sys

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "_driver"))

import mutate  # noqa: E402  - path set above
SUBJECT = REPO / "src" / "kernel" / "wins.mjs"
PROBE = REPO / "bench" / "m7-win" / "probe.mjs"

#: name -> (what it does, the needle, its replacement, the checks it must move).
MUTATIONS = {
    "unbounded": dict(
        why="the queue stops being bounded: the overflow check goes and `ByteRing.push` takes what "
            "fits, so a window whose process stopped reading silently loses the tail of every "
            "event batch and the dropped counter stays at zero. This is M1's item (e) — a bound "
            "and a DEFINED overflow, charged per fd — and the counter is what makes the loss "
            "diagnosable rather than a window that just misses keys.\n\n"
            "The sibling mutation that this one replaces — making the whole-record guard "
            "`free <= 0` instead of `free < WEV_BYTES` — moved NOTHING, and that is a result "
            "rather than a defect in this harness: the ring's capacity is a whole number of "
            "records and every push and shift is a whole record, so the two tests are the same "
            "test. The guard is kept as the statement of that invariant and `src/kernel/wins.mjs` "
            "says so where it sits.",
        needle="""    if (this.events.free < WEV_BYTES) {
      this.stats.dropped += 1;
      return false;
    }""",
        replacement="""    if (this.events.free < WEV_BYTES) {
      this.events.shift(new Uint8Array(WEV_BYTES), 0, WEV_BYTES);
    }""",
        moves=(
            "the next is refused",
            "and counted",
            "the record that comes out is the oldest, not the newest",
        ),
    ),
    "no-floor": dict(
        why="the read is no longer floored to whole records, so a buffer of 2.3 records comes back "
            "with a torn tail and the decoder — which refuses a length that is not a multiple of "
            "the record size — throws inside a program instead.",
        needle="""    const whole = want - (want % WEV_BYTES);""",
        replacement="""    const whole = want;""",
        moves=(
            "a read is floored to whole records",
            "so the third is still queued",
            "and the two that came out are whole",
        ),
    ),
    "no-cascade": dict(
        why="destroying a parent destroys only the parent, which is the obvious implementation and "
            "the one that leaves a dialog on screen over a window that is gone. The caller is then "
            "told one id for an operation that should have closed three, so its fd table "
            "disagrees with the kernel's — the desynchronisation the destroy list exists to stop.",
        needle="""      for (const childId of [...w.children]) {
        const child = this.get(childId);
        if (child && !child.destroyed) walk(child);
      }""",
        replacement="""      if (w.id < 0) walk(w);""",
        moves=(
            "destroying the root reports every id, ancestor first",
            "and every one of them is destroyed",
            "and the list it is told is the same one the caller got",
            "the cascade is counted as the EXTRA windows it took",
        ),
    ),
    "notice-too-late": dict(
        why="`destroyed` goes up BEFORE the last record is queued, so `push` refuses its own "
            "destroy notice and the window answers -EHOSTGONE with nothing saying why. A process "
            "whose window was destroyed under it then cannot tell that from a window that was "
            "never there, and the cross-process case — a parent in another process taking a child "
            "down — has no event at all.",
        needle="""    this.push(notice);
    /* THE STALE CLOCK STOPS, EVEN THOUGH THE QUEUE DOES NOT.""",
        replacement="""    this.destroyed = true;
    this.push(notice);
    /* THE STALE CLOCK STOPS, EVEN THOUGH THE QUEUE DOES NOT.""",
        moves=(
            # "the next read is -EHOSTGONE" HOLDS under this mutation and is DECLARED NOT TO
            # MOVE: a destroyed window refuses later reads either way. What this mutation takes
            # away is the ONE record that says why, which is what every label below asserts.
            "a destroyed window keeps what was queued, plus the notice",
            "in the order they arrived",
            "and it is WEV_DESTROYED",
            "naming the window that went",
            "a full queue still gets its destroy notice, by dropping the oldest",
            "the first is answered with a record",
            "and the record is the destroy notice",
        ),
    ),
    "reuse-ids": dict(
        why="winids are reused once the table drops a row. An owner winid held by ANOTHER process "
            "then comes to name a different window, so a dialog parents itself onto a stranger — "
            "the reason pids are never reused either (constraint 13).",
        needle="""    const id = this.nextId;
    this.nextId += 1;""",
        replacement="""    const id = this.byId.size + 1;""",
        moves=(
            "the next window gets a fresh id",
        ),
    ),
}

def main(argv=None) -> int:
    return mutate.run(subject=SUBJECT, probe=PROBE, mutations=MUTATIONS, repo=REPO,
                      doc=__doc__, total_key='total', failure_key='name', argv=argv)


if __name__ == "__main__":
    raise SystemExit(main())
