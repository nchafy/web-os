#!/usr/bin/env python3
"""DOES AN EDITOR BEING TYPED INTO SURVIVE ITS OWN DEADLINE, IN A REAL BROWSER?

`bench/editor-ceiling/probe.mjs` answers the mechanism under plain Node against a double. This
answers the thing the reader reported -- "Editor closes unexpectedly after a while" -- through the
real kernel, the real window manager and the real clock, because the defect's whole symptom is a
window disappearing and a double cannot have one.

THE DEADLINE IS SHORTENED AND NOTHING ELSE IS. `--ceiling 4000` is the program's own declared flag,
so the rig changes a number the product already takes and not a code path: the 120,000 ms that
shipped is the same expression with a different operand, and waiting it out would cost four minutes
per arm for no extra evidence. Constraint 471.

TWO ARMS, AND THE SECOND IS NOT OPTIONAL. "It survives being used" also describes a deadline that
was DELETED, so the idle arm is what keeps the busy arm meaning anything:

  busy   ten keys over three deadlines, and the window must still be there
  idle   then silence, and the window must go

THE QUIET PHASE IS GENUINELY QUIET. A hover is an event too -- it reaches the window's ring whether
or not `WinMgr.noteInput` counts it as a reader (457) -- so the pointer is left where it was and only
`Input.dispatchKeyEvent` is issued. A rig that nudged the mouse while waiting would reset the clock
it is waiting on, which is the shape `src/bin/screensaver.mjs` already paid for once (456).

  python3 bench/editor-ceiling/drive.py
  python3 bench/editor-ceiling/drive.py --control from-the-start
  python3 bench/editor-ceiling/drive.py --headed
"""
from __future__ import annotations

import argparse
import pathlib
import sys
import time

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "bench" / "m26-desktop"))
sys.path.insert(0, str(REPO / "scripts"))
import probe as M26  # noqa: E402  (the repo's own driver, after the path is set)
import cdp  # noqa: E402

#: The deadline this run gives the editor, and the two waits around it. The busy phase must cross
#: the deadline SEVERAL times over, not once: a run that crossed it by a hair would be a clause about
#: scheduling jitter. The quiet phase is the deadline plus `POLL_MS` plus room, since the loop
#: notices at the top of an iteration and not the instant the clock passes.
CEILING_MS = 4000
KEYS = 10
GAP_S = 1.2
QUIET_S = 7.0
DOC = "/tmp/ceiling.txt"
#: The character typed, and it is CHOSEN AGAINST `DOC` rather than picked for being easy to spell.
#: The status strip draws the document's own path, so a mark the path contains makes the text clause
#: true with ZERO keys delivered: `x` is in `ceiling.txt` through `txt`, and the clause then only
#: moved under the control because the window was gone and `runs` was empty -- a second reading of
#: `busy-window-survives` wearing its own tag. `q` appears in neither the path nor `Ln`/`Col`.
KEY_CHAR = "q"
assert KEY_CHAR not in DOC, "the typed mark is in the path the status strip draws"

#: The control, with the needle it replaces in the SERVED copy of the program. The tree is never
#: edited: `M26.serve_repo` answers the patched bytes from memory, so a failed run leaves nothing
#: behind. A needle that no longer matches exits 4 rather than scoring a tree it did not break.
CONTROLS = {
    "from-the-start": {
        "what": "THE WORLD THAT SHIPPED: the deadline is measured from the program's start, so "
                "the window goes while it is being typed into",
        "file": "src/bin/editor.mjs",
        "find": "    if (performance.now() - lastWake > ceiling) {",
        "into": "    if (performance.now() - t0 > ceiling) {",
        "moves": ["busy-window-survives", "busy-text-arrived"],
    },
}

#: Is there an editor window on screen, and what has its surface drawn? ONE evaluate for both, so the
#: two readings cannot straddle a repaint.
EDITOR_STATE = """
(() => {
  const host = globalThis.INDEX && globalThis.INDEX.host
  const w = [...document.querySelectorAll('.window')]
    .find((x) => ((x.querySelector('h2') || {}).textContent || '').includes('editor'))
  if (!w) return JSON.stringify({ open: false, runs: [] })
  const e = host && [...host.frames.values()].find((x) => x.win && x.win.el === w)
  const runs = (e && e.surface && e.surface.report && e.surface.report().runs) || []
  return JSON.stringify({ open: true, runs: runs.map((r) => String(r.text)) })
})()
"""

FOCUS_EDITOR = """
(() => {
  const w = [...document.querySelectorAll('.window')]
    .find((x) => ((x.querySelector('h2') || {}).textContent || '').includes('editor'))
  const el = w && w.querySelector('canvas')
  if (el) el.focus()
  return !!el
})()
"""


def state(page) -> dict:
    import json
    return json.loads(page.evaluate(EDITOR_STATE) or '{"open": false, "runs": []}')


def served(control: str | None) -> dict[str, bytes]:
    if not control:
        return {}
    c = CONTROLS[control]
    text = (REPO / c["file"]).read_text()
    hits = text.count(c["find"])
    if hits != 1:
        raise SystemExit(
            f"bench/editor-ceiling/drive.py is STALE AS A RIG: the needle for --control {control} "
            f"appears {hits} times in {c['file']}, not once, so the control would verify nothing.")
    return {f"/{c['file']}": text.replace(c["find"], c["into"], 1).encode()}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--control", choices=sorted(CONTROLS))
    ap.add_argument("--controls", action="store_true")
    ap.add_argument("--headed", action="store_true")
    args = ap.parse_args(argv)

    if args.controls:
        for name, c in CONTROLS.items():
            print(f"{name}\n  {c['what']}\n  moves: {', '.join(c['moves'])}")
        return 0

    results: dict[str, bool] = {}
    notes: list[str] = []

    httpd, port = M26.serve_repo(served(args.control))
    try:
        with cdp.Browser(headless=not args.headed) as browser:
            page = browser.page()
            page.navigate(f"http://127.0.0.1:{port}/www/")
            M26.settle(page, 1500)

            r = M26.focus_prompt(page)
            if r.get("error"):
                print(f"editor-ceiling/drive: no prompt to type at: {r['error']}", file=sys.stderr)
                return 3
            # BACKGROUNDED: in the foreground the editor holds the shell until its window goes.
            M26.typed(page, f"editor --ceiling {CEILING_MS} {DOC} &", want=12.0)
            M26.settle(page, 800)

            opened = state(page)
            results["window-opened"] = opened["open"]
            notes.append(f"opened: {opened['open']}, {len(opened['runs'])} run(s) drawn")
            if not opened["open"]:
                print("editor-ceiling/drive: the editor never opened, so neither arm has a "
                      "subject", file=sys.stderr)
                return 3

            page.evaluate(FOCUS_EDITOR)

            # ---- ARM ONE: BUSY ----------------------------------------------------------------
            t_start = time.time()
            for i in range(KEYS):
                page.type_keys(KEY_CHAR)
                time.sleep(GAP_S)
            busy_s = time.time() - t_start
            busy = state(page)
            results["busy-window-survives"] = busy["open"]
            # Not a second reading of the same fact: a window can be on screen with a program that
            # stopped drawing into it, and the text is what says the keys were acted on. The WHOLE
            # run and not one character -- see `KEY_CHAR`.
            typed_mark = KEY_CHAR * KEYS
            results["busy-text-arrived"] = any(typed_mark in t for t in busy["runs"])
            notes.append(f"busy: {KEYS} key(s) over {busy_s:.1f}s "
                         f"({busy_s / (CEILING_MS / 1000):.1f} deadlines), open={busy['open']}")

            # ---- ARM TWO: IDLE ----------------------------------------------------------------
            # NOTHING IS DISPATCHED HERE, pointer included: see the module docstring.
            time.sleep(QUIET_S)
            idle = state(page)
            results["idle-window-closes"] = not idle["open"]
            notes.append(f"idle: {QUIET_S:.1f}s of silence, open={idle['open']}")
    finally:
        httpd.shutdown()

    failed = [k for k, v in results.items() if not v]
    for note in notes:
        print(f"  {note}")

    if args.control:
        c = CONTROLS[args.control]
        declared = set(c["moves"])
        missed = [t for t in c["moves"] if t not in failed]
        extra = [t for t in failed if t not in declared]
        print(f"editor-ceiling/drive --control {args.control}: "
              f"{len(results) - len(failed)} ok, {len(failed)} failed")
        if missed or extra:
            if missed:
                print(f"  DECLARED BUT DID NOT MOVE: {', '.join(missed)}", file=sys.stderr)
            if extra:
                print(f"  MOVED BUT NOT DECLARED: {', '.join(extra)}", file=sys.stderr)
            return 4
        print(f"  moved exactly what it declared: {', '.join(c['moves'])}")
        return 0

    print(f"editor-ceiling/drive: {len(results) - len(failed)} ok, {len(failed)} failed")
    if failed:
        for tag in failed:
            print(f"  FAILED  {tag}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
