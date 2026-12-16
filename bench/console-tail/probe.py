#!/usr/bin/env python3
"""What the end-of-check console sweep gives up when it stops listening early.

`Env._drain_console(quiesce=CONSOLE_QUIESCENCE_S)` is a DETECTION window: it exists to catch a log
the page emits after the check body returned. Ending it on N consecutive silent polls makes the
suite faster and makes the window narrower, and those are the same change. This probe measures the
width of what is given up instead of reasoning about it.

The subject is the real `Env._drain_console`, driven over a real page in a real Chrome. The page
logs twice: once immediately, and once at a delay this probe sets. A policy that catches the late
log is wide enough for that delay; one that misses it is not, and the miss is printed rather than
rounded off.

What each policy moves:

  --quiet 0   the full window. The baseline every other row is compared against: if THIS row
              misses the late log, the page or the delay is wrong and no row below means anything.
  --quiet 1   stops at the first silent poll.
  --quiet 2   stops at the second.
  --quiet 3   stops at the third.

A row that catches the late log and finishes early is the only kind that licenses a non-zero
`CONSOLE_QUIET_POLLS`. Run this before changing that constant, and record the delay you ran it at:
the answer is a function of the delay, and a page that logs later than any row here is still missed
by all of them.
"""
from __future__ import annotations

import argparse
import contextlib
import pathlib
import sys
import tempfile
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "scripts"))

import cdp  # noqa: E402
import check  # noqa: E402

#: The page under test. The early log proves the drain is reading the socket at all; without it a
#: policy that caught nothing could not be told from a page that logged nothing.
PAGE = """<!doctype html>
<meta charset="utf-8">
<title>console tail</title>
<script>
  console.error("EARLY: logged while the document parsed");
  setTimeout(function () { console.error("LATE: logged at %d ms"); }, %d);
</script>
"""


def _drain_only_env(page: cdp.Session) -> check.Env:
    """An `Env` with nothing in it but what `_drain_console` touches.

    `Env.__init__` wants a Serving, an artifact directory and a check's readiness contract, none of
    which this measurement has or needs. Constructing the real class without running `__init__` is
    what keeps the subject the shipped method: a copy of the drain loop here would measure this
    file instead of `scripts/check.py`.
    """
    env = object.__new__(check.Env)
    env.page = page
    env.console_seen = []
    env.claimed = []
    return env


def measure(page: cdp.Session, base: str, *, quiet: int, delay_ms: int,
            quiesce: float) -> dict:
    page.navigate(base + "/tail.html")
    # The body's own work, which is what puts the late log in the window rather than before it.
    page.evaluate("1")
    env = _drain_only_env(page)
    started = time.monotonic()
    env._drain_console(quiesce=quiesce, quiet_polls=quiet)
    elapsed = time.monotonic() - started
    texts = [entry.text for entry in env.console_seen]
    return {
        "quiet": quiet,
        "seconds": elapsed,
        "early": any("EARLY" in text for text in texts),
        "late": any("LATE" in text for text in texts),
        "entries": len(texts),
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="probe.py", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--delay-ms", type=int, default=300,
                    help="when the page logs its late error, inside the window")
    ap.add_argument("--quiesce", type=float, default=check.CONSOLE_QUIESCENCE_S,
                    help="the window width to measure under")
    ap.add_argument("--quiet", type=int, action="append", default=[],
                    help="a quiet_polls policy to measure, repeatable (default 0,1,2,3)")
    args = ap.parse_args(argv)
    policies = args.quiet or [0, 1, 2, 3]
    if args.delay_ms >= args.quiesce * 1000:
        print("probe.py: --delay-ms %d is not inside a %.2f s window, so every policy would miss "
              "it and the run would prove nothing about any of them."
              % (args.delay_ms, args.quiesce), file=sys.stderr)
        return 2

    root = pathlib.Path(tempfile.mkdtemp(prefix="console-tail-"))
    (root / "tail.html").write_text(PAGE % (args.delay_ms, args.delay_ms), encoding="utf-8")
    rows: list[dict] = []
    try:
        with contextlib.ExitStack() as stack:
            serving = stack.enter_context(check.serve(root, canonical=root, port=0,
                                                      documents=("/tail.html",)))
            browser = stack.enter_context(cdp.Browser())
            page = browser.page()
            page.call("Runtime.enable")
            page.call("Log.enable")
            page.call("Page.enable")
            print("console-tail  window=%.2fs  late log at %d ms  %s"
                  % (args.quiesce, args.delay_ms,
                     page.call("Browser.getVersion").get("product") or "?"))
            for quiet in policies:
                rows.append(measure(page, serving.base, quiet=quiet, delay_ms=args.delay_ms,
                                    quiesce=args.quiesce))
    finally:
        with contextlib.suppress(OSError):
            for path in sorted(root.rglob("*"), reverse=True):
                path.unlink()
            root.rmdir()

    print("\n  quiet_polls  drain_s  EARLY  LATE  entries")
    for row in rows:
        print("  %11s  %7.3f  %5s  %4s  %d"
              % ("full" if not row["quiet"] else row["quiet"], row["seconds"],
                 "yes" if row["early"] else "NO", "yes" if row["late"] else "NO",
                 row["entries"]))

    baseline = next((row for row in rows if row["quiet"] == 0), None)
    if baseline is None:
        print("\nno full-window row was measured, so no row above has a baseline to be read "
              "against.")
        return 0
    if not baseline["late"]:
        print("\nThe full window itself missed the late log at %d ms, so this run says nothing "
              "about any narrower policy. The page, the delay or the drain is wrong - fix that "
              "before reading the rows above." % args.delay_ms)
        return 1
    caught = [row["quiet"] for row in rows if row["quiet"] and row["late"]]
    missed = [row["quiet"] for row in rows if row["quiet"] and not row["late"]]
    print("\nfull window caught the %d ms log in %.3fs." % (args.delay_ms, baseline["seconds"]))
    if caught:
        print("caught it too, and finished early: quiet_polls=%s"
              % ", ".join(str(value) for value in caught))
    if missed:
        print("MISSED it: quiet_polls=%s. Setting CONSOLE_QUIET_POLLS to one of those trades a log "
              "at %d ms for the time saved, and this probe is the record that it does."
              % (", ".join(str(value) for value in missed), args.delay_ms))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
