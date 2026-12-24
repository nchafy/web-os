#!/usr/bin/env python3
"""DOES THE SCREEN ACTUALLY GO DARK ON THE PRODUCT, after sitting still for the stored timeout?

THE ONE READING NOTHING ELSE TAKES, and constraint 473 is the whole reason it exists. `www/m38.html`
spawns the saver itself and every clause on it was green while the bare URL ran no saver at all;
`scripts/check.py`'s `landing` now asserts that a saver process EXISTS, which is cheap and
structural. Neither of those is "the screen went dark after twenty seconds", which is what a reader
asked for and what a reader reported was missing. This waits.

IT SITS STILL AND POLLS, which is sound rather than lucky: the idle clock is fed from `WinMgr.feed`
and nothing else (456), so `Runtime.evaluate` over CDP moves it not at all — it is not even a
syscall, let alone an input record. A rig that moved the pointer to check whether the pointer had
stopped moving is the shape this one is deliberately not.

IT IS NOT A REGISTERED CHECK, by the same judgement `bench/shell-landing/stale-volume.py` is not:
the measurement costs the stored timeout in wall time per run, and the suite's whole budget is 437 s.
The structural half belongs in `landing` and runs every sweep; this is the half somebody runs when
the subject is the saver.

    python3 bench/m38-screensaver/product.py
    python3 bench/m38-screensaver/product.py --url http://127.0.0.1:8000/www/
"""
import argparse
import json
import os
import pathlib
import sys
import threading
import time

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts"))

import cdp  # noqa: E402  - scripts/ is on the path by the line above
import serve  # noqa: E402  the project's one static server, COOP/COEP and ranges

#: How long to wait past the timeout before calling it. The stored default is 20 s and the poll is
#: 1 s, so a correct saver is up by 21; the rest is this machine's own slack under a parallel sweep.
GRACE_S = 20.0

#: What the page is asked for, in one place. `INDEX` is `www/index.html`'s report, and the saver's
#: frame is the one carrying `.is-screensaver` — the class `src/wm/window.mjs` toggles off the ROLE,
#: so this reads the role through the page's own rendering of it rather than guessing at a size.
READ = """(() => {
  const I = globalThis.INDEX || {};
  const saver = document.querySelector('.aero-desktop .window.is-screensaver');
  const box = saver ? saver.getBoundingClientRect() : null;
  return JSON.stringify({
    state: I.state || '',
    pids: I.pids || {},
    windows: [...document.querySelectorAll('.aero-desktop .window')].length,
    saver: box ? { w: Math.round(box.width), h: Math.round(box.height) } : null,
  });
})()"""


def read(page):
    return json.loads(page.evaluate(READ))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--url", default=None,
                    help="an origin to measure instead of this rig's own server")
    ap.add_argument("--timeout", type=float, default=None,
                    help="seconds the saver is expected to blank after; default is the ABI's")
    args = ap.parse_args(argv)

    # THE DEFAULT COMES OUT OF THE ABI AND IS NOT SPELLED HERE, so a change to `SAVER_SLEEP_AFTER_S`
    # moves what this rig waits for. `--timeout` is for an origin whose session already holds a
    # different figure in `~/.config/screensaver`, which this rig cannot read from outside a process.
    want = args.timeout if args.timeout is not None else float(serve.abi_number("SAVER_SLEEP_AFTER_S"))

    httpd = None
    url = args.url
    if url is None:
        os.chdir(REPO)
        httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        url = "http://127.0.0.1:%d/www/" % httpd.server_address[1]
    print("screen saver on the product  %s  waiting %.0f s + %.0f s of slack"
          % (url, want, GRACE_S), file=sys.stderr)

    clauses = {}
    readings = {}
    try:
        with cdp.Browser() as browser:
            page = browser.page()
            # THE CLOCK STARTS AT NAVIGATION AND NOT AFTER THE BOOT, and the difference is a real
            # fact about the system rather than a tolerance. On a fresh load no input has EVER
            # arrived, so `lastInputAt === 0` and `idleMs()` answers `K.now()` — the time since the
            # KERNEL came up, which needs no boot stamp to say (the `/proc/idle` row in CLAUDE.md).
            # The timeout is therefore counted from kernel start and not from when this loop began:
            # measured, the saver blanked 18.8 s after the boot loop returned, which is correct and
            # which a clock started there reads as a second and a bit early.
            #
            # IT NEEDS NO SLACK IN THAT DIRECTION. The kernel comes up AFTER navigation, so a blank
            # at 20 s of kernel uptime is always later than 20 s after this line — the floor below
            # is sound with nothing added to it, and a figure under it is a saver that really did
            # ignore its setting.
            started = time.monotonic()
            page.navigate(url)
            deadline = time.monotonic() + 240
            row = {"state": ""}
            while time.monotonic() < deadline:
                row = read(page)
                if row["state"] in ("done", "aborted", "error"):
                    break
                time.sleep(0.5)
            bootTook = time.monotonic() - started
            readings["boot"] = row
            clauses["the desktop booted"] = row["state"] == "done"
            # A PID BEFORE A PIXEL. Without this clause a red below reads as "the saver is broken"
            # when the cause is "there is no saver", which is the two-hour detour 473 records.
            pid = row.get("pids", {}).get("screensaver")
            clauses["a screensaver process is running"] = isinstance(pid, int) and pid > 0
            clauses["and nothing is blanked yet"] = row["saver"] is None

            seen = None
            while time.monotonic() - started < want + GRACE_S:
                row = read(page)
                if row["saver"]:
                    seen = time.monotonic() - started
                    break
                time.sleep(0.5)
            readings["blankedAfterS"] = None if seen is None else round(seen, 1)
            readings["bootTookS"] = round(bootTook, 1)
            readings["after"] = row
            clauses["the screen went dark without being touched"] = seen is not None
            # NOT BEFORE THE TIMEOUT EITHER, which is the half a "did it blank" clause cannot see: a
            # saver that blanks at once is a saver ignoring the setting, and `-n` is a real flag that
            # does exactly that.
            clauses["and not before the timeout it was told"] = (
                seen is not None and seen >= want)
    finally:
        if httpd is not None:
            httpd.shutdown()

    failed = [name for name, ok in clauses.items() if not ok]
    for name, ok in clauses.items():
        print(f"  [{'ok  ' if ok else 'FAIL'}] {name}")
    print(json.dumps(readings, indent=1))
    print(f"{len(clauses) - len(failed)} of {len(clauses)} clause(s) held")
    if failed:
        print("FAILED")
        return 1
    print("ok")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
