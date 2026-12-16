#!/usr/bin/env python3
"""Negative control for the browser lock in `scripts/cdp.py`.

Three cases, each two browsers held at once, each reporting when it entered and when it left. The
number that decides every case is the gap between the first window's close and the second's open:
positive is exclusion, negative is overlap.

    locked      two PROCESSES, lock on       windows MUST NOT overlap
    unlocked    two processes, lock off      windows MUST overlap
    threads     two browsers in ONE process  windows MUST overlap

THE UNLOCKED CASE IS NOT OPTIONAL and the run is worthless without it. A control that cannot fail
proves nothing: if the windows do not overlap with the lock disabled, this probe says so and makes
NO claim about the lock.

The threads case is what the per-process refcount buys. A lock per `Browser` instead of per
process would not fail the locked case — it would hang `scripts/check.py --jobs N`, whose workers
enter from separate threads, and this case is where that hang shows up as a non-overlap.

Timestamps are `time.time()` — CLOCK_REALTIME is the one clock two unrelated processes read the
same, and the windows here are seconds wide, far above any slew between them.

    bench/browser-lock/probe.py
    bench/browser-lock/probe.py --hold-seconds 6
    bench/browser-lock/probe.py --mode locked
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts"))

from cdp import BROWSER_LOCK_ENV, BROWSER_LOCK_PATH, Browser, CDPError  # noqa: E402

#: The waiting line `cdp.take_browser_lock` prints, which is this probe's evidence that a child
#: queued rather than merely happening to start late. `queued` is read off a child's whole stderr,
#: so in the threads case it reports the PROCESS queueing and is carried on both of its records —
#: one browser there can be behind an outside holder while the other never waits at all.
WAIT_NEEDLE = "waiting for the browser lock"

#: Chrome on this host is heavily contended; a launch has been seen to take tens of seconds.
CHILD_TIMEOUT = 420.0

#: The second child starts this long after the first, so the locked run has an unambiguous winner
#: and the unlocked run still overlaps by the whole hold minus this.
STAGGER_SECONDS = 0.5


def hold_once(hold_seconds: float) -> dict[str, object]:
    """Take a browser, prove it answers, hold it, and return the window."""
    label = f"pid {os.getpid()}"
    if threading.current_thread() is not threading.main_thread():
        label = f"{label} {threading.current_thread().name}"
    record: dict[str, object] = {"label": label, "started": time.time()}
    try:
        with Browser() as browser:
            record["entered"] = time.time()
            # A browser that cannot answer is not a held browser, and a hold window over a dead
            # Chrome would make the exclusion claim about nothing.
            record["agent"] = browser.page().evaluate("navigator.userAgent")
            time.sleep(hold_seconds)
    except CDPError as error:
        record["error"] = f"{type(error).__name__}: {error}"
    record["exited"] = time.time()
    return record


def hold(hold_seconds: float, *, threads: int) -> int:
    """One child: `threads` browsers held at once, one JSON record per line."""
    records: list[dict[str, object]] = [{} for _ in range(threads)]
    if threads == 1:
        records[0] = hold_once(hold_seconds)
    else:
        def run(slot: int) -> None:
            records[slot] = hold_once(hold_seconds)
        # Daemons, so a worker stuck waiting to enter cannot keep this child alive past the join
        # below and starve the parent of the record that names the hang.
        workers = [threading.Thread(target=run, args=(slot,), name=f"worker-{slot}", daemon=True)
                   for slot in range(threads)]
        for slot, worker in enumerate(workers):
            if slot:
                time.sleep(STAGGER_SECONDS)
            worker.start()
        for worker in workers:
            # Generous: the SECOND browser never starting is exactly the `--jobs` deadlock this
            # case exists to catch, and a join that gave up early would hide it as a crash.
            worker.join(timeout=CHILD_TIMEOUT)
            if worker.is_alive():
                print(json.dumps({"label": worker.name,
                                  "error": f"still waiting to enter after {CHILD_TIMEOUT}s - "
                                           "this is the per-instance-lock deadlock"}), flush=True)
    for record in records:
        if record:
            print(json.dumps(record), flush=True)
    return 1 if any(not r or "error" in r for r in records) else 0


def run_case(*, locked: bool, threads: int, hold_seconds: float) -> list[dict[str, object]]:
    """Run one case in child processes and collect both windows.

    `threads=2` is both browsers in ONE child; otherwise it is one browser in each of two.
    """
    env = dict(os.environ)
    if locked:
        env.pop(BROWSER_LOCK_ENV, None)
    else:
        env[BROWSER_LOCK_ENV] = "0"
    command = [sys.executable, str(Path(__file__).resolve()), "--hold",
               "--hold-seconds", str(hold_seconds), "--threads", str(threads)]
    children = []
    for index in range(1 if threads == 2 else 2):
        if index:
            time.sleep(STAGGER_SECONDS)
        children.append(subprocess.Popen(
            command, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True))
    records: list[dict[str, object]] = []
    for child in children:
        try:
            stdout, stderr = child.communicate(timeout=CHILD_TIMEOUT * 2)
        except subprocess.TimeoutExpired:
            child.kill()
            stdout, stderr = child.communicate()
            stderr += f"\n[probe] killed after {CHILD_TIMEOUT * 2}s"
        lines = [json.loads(line) for line in stdout.splitlines() if line.startswith("{")]
        if not lines:
            lines = [{"label": f"pid {child.pid}", "error": "no record"}]
        for record in lines:
            record["queued"] = WAIT_NEEDLE in stderr
            record["stderr"] = stderr.strip()
        records.extend(lines)
    return records


def report(title: str, records: list[dict[str, object]]) -> float | None:
    """Print both windows against a shared origin, and return the gap between them.

    The gap is `second.entered - first.exited`: positive is exclusion, negative is overlap.
    None when a browser was never held, which is a failed measurement and not an overlap.
    """
    print(f"\n{title}")
    broken = [r for r in records if "entered" not in r]
    for record in broken:
        print(f"  {record.get('label', '?')}: NO BROWSER - {record.get('error')}")
        if record.get("stderr"):
            print(f"    stderr: {record['stderr']}")
    if broken or len(records) != 2:
        if not broken:
            print(f"  {len(records)} records, expected 2")
        return None
    origin = min(float(r["started"]) for r in records)
    ordered = sorted(records, key=lambda r: float(r["entered"]))
    for record in ordered:
        started = float(record["started"]) - origin
        entered = float(record["entered"]) - origin
        exited = float(record["exited"]) - origin
        print(
            f"  {record['label']}: start {started:.2f}s, acquire+launch {entered - started:.2f}s, "
            f"hold [{entered:.2f}s, {exited:.2f}s] = {exited - entered:.2f}s, "
            f"queued={'yes' if record['queued'] else 'no'}"
        )
    waiting = [line for r in ordered for line in str(r.get("stderr", "")).splitlines()
               if WAIT_NEEDLE in line]
    for line in dict.fromkeys(waiting):
        print(f"    {line}")
    return float(ordered[1]["entered"]) - float(ordered[0]["exited"])


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hold", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--threads", type=int, default=1, help=argparse.SUPPRESS)
    parser.add_argument("--hold-seconds", type=float, default=5.0)
    parser.add_argument("--mode", choices=("all", "locked", "unlocked", "threads"), default="all")
    args = parser.parse_args(argv)
    if args.hold:
        return hold(args.hold_seconds, threads=args.threads)

    print(f"browser lock: {BROWSER_LOCK_PATH}")
    print(f"hold {args.hold_seconds}s per browser, the second starts +{STAGGER_SECONDS}s")
    print(f"measured by {Path(__file__).resolve().relative_to(REPO)} on "
          f"{time.strftime('%Y-%m-%d %H:%M:%S')}")

    cases = {
        "locked": ("LOCKED - two processes, lock on", {"locked": True, "threads": 1}),
        "unlocked": (f"UNLOCKED - two processes, {BROWSER_LOCK_ENV}=0",
                     {"locked": False, "threads": 1}),
        "threads": ("THREADS - two browsers in one process, lock on",
                    {"locked": True, "threads": 2}),
    }
    gaps: dict[str, float | None] = {}
    for name, (title, kwargs) in cases.items():
        if args.mode in (name, "all"):
            gaps[name] = report(title, run_case(hold_seconds=args.hold_seconds, **kwargs))

    print("\nverdict")
    failed = False
    for name, gap in gaps.items():
        if gap is None:
            print(f"  {name}: NOT MEASURED - a browser was never held (above)")
            failed = True
        else:
            shape = "no overlap" if gap > 0 else f"OVERLAPPED by {-gap:.2f}s"
            print(f"  {name}: second acquire - first release = {gap:+.2f}s ({shape})")
    if failed:
        return 1
    # Each clause reads a case that RAN. `gaps.get(name, <passing value>)` was a defect: under
    # `--mode locked` it defaulted the other two to passing, fell through every guard, and printed
    # the three-property verdict below having measured one of them. A case that did not run is
    # named as not run, and the composite claim is made only when all three are in hand.
    if "unlocked" in gaps and gaps["unlocked"] > 0:
        # The whole point of the inverted case. Without an overlap here the locked run's
        # non-overlap could be anything - a Chrome too slow to double up, a host too busy - and
        # claiming the lock excludes would be claiming it from a control that cannot fail.
        print("  THE CONTROL DID NOT FAIL: the unlocked windows did not overlap either, so this "
              "run says NOTHING about whether the lock excludes.")
        return 1
    if "locked" in gaps and gaps["locked"] <= 0:
        print("  LOCK DOES NOT EXCLUDE: two processes held a browser at once with the lock on.")
        return 1
    if "threads" in gaps and gaps["threads"] > 0:
        print("  REFCOUNT IS WRONG: two browsers in one process did not overlap, so the lock is "
              "per instance and `scripts/check.py --jobs N` would hang.")
        return 1
    absent = [name for name in cases if name not in gaps]
    if absent:
        print("  measured %s and held. NOT MEASURED: %s - this run makes no claim about %s."
              % (", ".join(gaps), ", ".join(absent),
                 "exclusion" if "locked" in absent else
                 "whether the control can fail" if "unlocked" in absent else "the refcount"))
        return 0
    print("  the lock excludes between processes, overlaps with it disabled, and does not "
          "serialize browsers inside one process.")
    return 0


if __name__ == "__main__":  # pragma: no cover - entry point
    raise SystemExit(main())
