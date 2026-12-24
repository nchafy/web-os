#!/usr/bin/env python3
"""Is the advance table the one the engine will actually DRAW with?

THE DEFECT THIS IS ABOUT. `src/kernel/advance.mjs` carries one committed table measured in Chrome,
and its header claimed one table serves both engines with a worst cross-engine disagreement of
0.4522 px. That reading was taken in HEADLESS Firefox. In the HEADED browser a reader uses, the
PROPORTIONAL face draws +4.88% to +8.72% wider than the table prices it, per-character spread to
+27.61% -- a different face, not a scaled one. A program places every run itself, so an under-
priced run is drawn over the one after it: `src/bin/mdview.mjs` drew 750.8 px of text into a 692 px
slot, 58.8 px of overrun, reported by a reader looking at the screen.

WHY A HEADED BROWSER IS THE SUBJECT AND THE RIG SAYS SO. Two rounds of measurement in headless
browsers -- both engines, eleven device-pixel ratios -- found nothing, because an OffscreenCanvas
and a headless document resolve the system UI font to something that happens to match the table.
The finding was about the instrument. So this probe refuses to run headless, rather than reporting
a clean number from the one configuration that cannot see the defect.

WHAT IS ASSERTED. Not that the two tables agree -- in Firefox they must not. What a reader needs is
that the table in force is the one the renderer draws with, which is measured here as: no run of a
real document overruns the run after it, in the engine under test, with the window the reader has.

Run it per engine:

    python3 bench/advance-measured/probe.py --engine firefox
    python3 bench/advance-measured/probe.py --engine chrome
    python3 bench/advance-measured/probe.py --engine firefox --control committed-table
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import re
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent.parent
sys.path.insert(0, str(REPO / "scripts"))

import serve  # noqa: E402

#: The document is the one the reader's own report was about: a paragraph hard-wrapped across two
#: source lines with code spans inside it, which is the shape that puts a proportional run and a
#: monospace run next to each other on one rendered line. `src/skel/Desktop/README.txt` is that
#: file and it ships, so the fixture is not written for the test.
DOC_SRC = "~/Desktop/README.txt"
DOC = "/tmp/advance-probe.md"

#: Every drawn run, with what the engine would draw it as, read off the renderer's own record. The
#: comparison is a run's ink against where the NEXT run on its line begins -- the thing a reader
#: sees -- and never the table against itself, which agrees in every world.
RUNS = r"""JSON.stringify((() => {
  const host = globalThis.HOST || (globalThis.INDEX || {}).host
  if (!host || !host.frames) return { error: 'no host' }
  for (const entry of host.frames.values()) {
    const t = String((entry.win && entry.win.titleText) || '')
    if (!/mdview/.test(t)) continue
    const s = entry.surface
    if (!s || !s.report) return { error: 'no surface' }
    const rep = s.report()
    const g = s.el.getContext('2d')
    return { title: t, w: rep.w, h: rep.h, dpr: globalThis.devicePixelRatio,
      advances: (globalThis.INDEX || {}).advances || null,
      runs: rep.runs.map((r) => {
        const mono = (r.flags & 2) !== 0, bold = (r.flags & 1) !== 0
        g.font = `${bold ? 'bold ' : ''}${r.size}px ${mono
          ? 'ui-monospace, Menlo, Consolas, monospace'
          : '"Segoe UI", system-ui, -apple-system, sans-serif'}`
        return { x: r.x, y: r.y, size: r.size, flags: r.flags, text: r.text,
                 drawn: Math.round(g.measureText(r.text).width * 100) / 100 }
      }) }
  }
  return { error: 'no viewer' }
})())"""

TERM_AT = """JSON.stringify((() => {
  const t = document.querySelector('.terminal')
  if (!t) return null
  const r = t.getBoundingClientRect()
  return { x: Math.round(r.left + 30), y: Math.round(r.top + 20) }
})())"""

SCREEN = "(document.querySelector('.terminal') || {}).textContent || ''"

#: How far a run may reach past the next run's origin before a reader can see it. A run's x is
#: placed as an integer surface pixel while its width is fractional, so a correct layout still
#: lands within a pixel of its neighbour; the overruns this probe exists for were 32.9 px and
#: 58.8 px. One pixel separates the two by two orders of magnitude and needs no finer argument.
SLACK_PX = 1.0

#: A control patches the SERVED module and reverts in a `finally`, because the page reads no query
#: string -- `www/index.html` carries no proofs and the bare URL is the product (283) -- so there is
#: no switch to flip from outside. The needle must match exactly once or the run refuses: a drifted
#: needle would leave the control reaching nothing while still reporting a world.
CONTROLS = {
    "committed-table": {
        "why": "the boot keeps the committed table instead of measuring this engine's own",
        "moves": ["no run overruns the run after it"],
        "file": "src/wm/measure.mjs",
        "needle": "export function measureAdvances(doc = globalThis.document) {",
        "patch": "export function measureAdvances(doc = globalThis.document) {\n  return null;",
    },
}


class Patched:
    """The control's world, written to disk and reverted whatever happens."""

    def __init__(self, control):
        self.control = control
        self.path = None
        self.was = None

    def __enter__(self):
        if not self.control:
            return self
        c = CONTROLS[self.control]
        self.path = REPO / c["file"]
        self.was = self.path.read_text()
        if self.was.count(c["needle"]) != 1:
            raise SystemExit("control %s: its needle matches %d times in %s, not once -- it would "
                             "have patched nothing and reported a world it never built"
                             % (self.control, self.was.count(c["needle"]), c["file"]))
        self.path.write_text(self.was.replace(c["needle"], c["patch"], 1))
        return self

    def __exit__(self, *exc):
        if self.path is not None:
            self.path.write_text(self.was)
        return False


def clauses(got, bad, control):
    """Score the reading. Returns the number of clauses run."""
    runs = got.get("runs") or []
    ran = 0

    ran += 1
    if len(runs) < 8:
        bad.append("the viewer drew %d run(s), so there was no document to measure" % len(runs))

    ran += 1
    adv = got.get("advances") or {}
    want = "committed" if control == "committed-table" else "measured"
    if adv.get("source") != want:
        bad.append("the boot reports the %r table and this world wants %r"
                   % (adv.get("source"), want))

    worst = 0.0
    worst_at = ""
    for i, r in enumerate(runs):
        nxt = runs[i + 1] if i + 1 < len(runs) else None
        if not nxt or nxt["y"] != r["y"]:
            continue
        over = r["drawn"] - (nxt["x"] - r["x"])
        if over > worst:
            worst = over
            worst_at = r["text"][:40]
    ran += 1
    if worst > SLACK_PX:
        bad.append("a run overruns the run after it by %.1f px: %r" % (worst, worst_at))
    print("  worst overrun %.1f px%s  (table: %s, ua: %s, worst vs committed: %s%%)"
          % (worst, (" on %r" % worst_at) if worst_at else "", adv.get("source"),
             adv.get("ua"), adv.get("worstPct")))
    return ran


def drive(engine, control, headed, dpr):
    os.chdir(REPO)
    httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    url = "http://127.0.0.1:%d/www/index.html" % httpd.server_address[1]
    print("url      %s" % url)

    if engine == "firefox":
        import bidi
        ff = bidi.Firefox(headless=not headed, width=1200, height=820)
    else:
        import cdp
        ff = cdp.Browser(headless=not headed)
    return httpd, url, ff


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--engine", default="firefox", choices=("firefox", "chrome"))
    ap.add_argument("--control", default="")
    ap.add_argument("--controls", action="store_true")
    ap.add_argument("--dpr", type=float, default=2.0)
    ap.add_argument("--allow-headless", action="store_true",
                    help="run headless anyway, which cannot see the defect this is about")
    args = ap.parse_args(argv)

    if args.controls:
        print("controls, and the clause subset each declares:\n")
        for name, c in CONTROLS.items():
            print("  --control %s\n      %s" % (name, c["why"]))
            for m in c["moves"]:
                print("      moves: %s" % m)
        return 0
    if args.control and args.control not in CONTROLS:
        print("no such control: %s" % args.control)
        return 2

    # The rig refuses the one CONFIGURATION that cannot fail. A headless browser resolves the
    # system UI font to a face that matches the committed table, so every clause below is green
    # there in both worlds -- including the control's. Reporting that number would be the fifth
    # species in CLAUDE.md's list: a lever over a world the rig never built.
    if not args.allow_headless:
        headed = True
    else:
        headed = False
        print("WARNING: headless cannot see this defect; --allow-headless was passed")

    bad: list[str] = []
    ran = 0
    with Patched(args.control):
        return run_one(args, headed, bad)


def run_one(args, headed, bad):
    ran = 0
    httpd, url, br = drive(args.engine, args.control, headed, args.dpr)
    try:
        if args.engine == "firefox":
            with br as ff:
                if args.dpr != 1.0:
                    ff.set_dpr(args.dpr)
                ff.navigate(url)
                at = None
                deadline = time.time() + 90
                while time.time() < deadline:
                    at = ff.evaluate(TERM_AT)
                    if at:
                        break
                    time.sleep(0.5)
                if not at:
                    print("no terminal on the page")
                    return 1
                ff.click(at["x"], at["y"])
                deadline = time.time() + 60
                while time.time() < deadline:
                    if re.search(r"\$\s*$", ff.evaluate(SCREEN, raw=True) or ""):
                        break
                    time.sleep(0.25)
                ff.type_keys("cp %s %s\n" % (DOC_SRC, DOC))
                time.sleep(2.0)
                ff.type_keys("mdview %s &\n" % DOC)
                got = None
                for _ in range(80):
                    time.sleep(0.25)
                    got = ff.evaluate(RUNS)
                    if isinstance(got, str):
                        got = json.loads(got)
                    if isinstance(got, dict) and got.get("runs"):
                        break
                if not isinstance(got, dict) or not got.get("runs"):
                    print("no viewer window: %r" % (got,))
                    return 1
                print("%s  surface %sx%s dpr %s  %d run(s)"
                      % (got["title"], got["w"], got["h"], got["dpr"], len(got["runs"])))
                ran = clauses(got, bad, args.control)
        else:
            with br as b:
                page = b.page()
                page.emulate_device(width=1000, height=700, scale_factor=args.dpr, mobile=False)
                page.navigate(url)
                at = None
                deadline = time.time() + 90
                while time.time() < deadline:
                    raw = page.evaluate(TERM_AT)
                    at = json.loads(raw) if isinstance(raw, str) and raw else raw
                    if at:
                        break
                    time.sleep(0.5)
                if not at:
                    print("no terminal on the page")
                    return 1
                for kind in ("mousePressed", "mouseReleased"):
                    page.call("Input.dispatchMouseEvent", type=kind, x=at["x"], y=at["y"],
                              button="left", clickCount=1,
                              buttons=1 if kind == "mousePressed" else 0)
                deadline = time.time() + 60
                while time.time() < deadline:
                    if str(page.evaluate(SCREEN) or "").rstrip().endswith("$"):
                        break
                    time.sleep(0.25)
                page.type_keys("cp %s %s\n" % (DOC_SRC, DOC))
                time.sleep(2.0)
                page.type_keys("mdview %s &\n" % DOC)
                got = None
                for _ in range(80):
                    time.sleep(0.25)
                    raw = page.evaluate(RUNS)
                    got = json.loads(raw) if isinstance(raw, str) and raw else raw
                    if isinstance(got, dict) and got.get("runs"):
                        break
                if not isinstance(got, dict) or not got.get("runs"):
                    print("no viewer window: %r" % (got,))
                    return 1
                print("%s  surface %sx%s dpr %s  %d run(s)"
                      % (got["title"], got["w"], got["h"], got["dpr"], len(got["runs"])))
                ran = clauses(got, bad, args.control)
    finally:
        httpd.shutdown()

    print("\n%d clause(s) run" % ran)
    for b in bad:
        print("BAD  %s" % b)
    if args.control:
        declared = CONTROLS[args.control]["moves"]
        moved = len(bad) > 0
        if not moved:
            print("the control moved nothing, so it verified nothing: %s" % declared)
            return 4
        print("ok: the control moved what it declared: %s" % declared)
        return 0
    if bad:
        return 1
    print("ok: the table in force is the one this engine draws with")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
