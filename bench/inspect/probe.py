#!/usr/bin/env python3
"""Can a reader double-click the desktop icon and get the Inspector?

The whole route a reader actually takes, end to end: the bare URL, the icon the base installs, the
double-click on it, the window that opens, and the four tab labels drawn into that window's own
surface. Nothing here types a command.

Why this is not covered by anything else. `bench/m26-desktop/probe.py` asserts the icon is drawn and
samples its pixels, and `bench/m31-bin/probe.py` asserts `inspect` can be RUN at a prompt without
taking the session -- but neither joins the two, and the join is the product. A launcher whose
`Exec=` naming a program that did not exist would satisfy both of them: the icon draws from the
`.desktop` file's own `Name=` and `Icon=`, and the program runs fine when typed.

The volume is fresh by construction, and that is load-bearing rather than convenient. The skel copy
runs under a once-only `mkdir` gate (`ensureDeskDir` in `src/bin/desktop.mjs`, constraint 28), so a
reader whose `~/Desktop` already exists never receives a shortcut added later. `cdp.Browser`'s
profile is a throwaway, so this measures the NEW reader and says nothing about the returning one --
`bench/shell-landing/stale-volume.py` is the probe for that half, and this does not pretend to be.

The tabs are read off `Surface.runs`, the renderer's own record of what it put on the canvas, and
not off the DOM: the strip is painted into a process's surface and has no elements to query.
"""

from __future__ import annotations

import argparse
import json
import pathlib
import sys
import threading
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "scripts"))

import cdp  # noqa: E402
import serve as serve_mod  # noqa: E402

VIEW_W, VIEW_H = 1280, 900
REPO = pathlib.Path(__file__).resolve().parents[2]

#: The label the launcher carries. Read from the `.desktop` file rather than written twice, so a
#: renamed entry fails here as a missing icon instead of passing against a stale constant.
ENTRY = (REPO / "src" / "skel" / "Desktop" / "inspect.desktop").read_text()
LABEL = next(l.split("=", 1)[1].strip() for l in ENTRY.splitlines() if l.startswith("Name="))
EXEC = next(l.split("=", 1)[1].strip() for l in ENTRY.splitlines() if l.startswith("Exec="))

#: The tab labels, read out of the program so this file holds no second copy of them.
PROGRAM = (REPO / "src" / "bin" / "inspect.mjs").read_text()
WANT_TABS = [line.split('"')[1] for line in PROGRAM.splitlines()
             if line.strip().startswith("label:")]

#: Where to aim, in viewport px, which is the unit `Input.dispatchMouseEvent` takes. `deskAimAt` is
#: the page's own reader of the grid the desktop process drew (`www/deskgrid.mjs`), so the point this
#: clicks is derived from the picture rather than from this file's arithmetic.
ICON_BOX = r"""((want) => {
  const idx = globalThis.INDEX;
  if (!idx || !idx.deskAimAt) return { error: 'no deskAimAt published' };
  const aim = idx.deskAimAt(want);
  if (!aim || aim.error) {
    return { error: (aim && aim.error) || 'no aim for ' + want,
             names: idx.deskText ? idx.deskText() : [] };
  }
  return { box: { x: aim.rect.left, y: aim.rect.top, w: aim.rect.w, h: aim.rect.h } };
})"""

WINDOW_RUNS = r"""((title) => {
  const host = (globalThis.INDEX || {}).host;
  if (!host) return { error: 'no host published' };
  for (const e of host.frames.values()) {
    if (e && e.win && e.win.titleText === title) {
      if (!e.surface || !Array.isArray(e.surface.runs)) return { error: 'window has no surface' };
      return {
        title: e.win.titleText,
        runs: e.surface.runs.map((r) => String(r.text)),
        w: e.surface.w, h: e.surface.h, ops: e.surface.ops | 0,
      };
    }
  }
  return {
    error: 'no window titled ' + title,
    open: [...host.frames.values()].map((e) => (e && e.win) ? e.win.titleText : '?'),
  };
})"""


def settle(page, ms: int = 400) -> None:
    page.evaluate(f"new Promise(r=>setTimeout(r,{ms}))", await_promise=True)


def double_click(page, x: int, y: int) -> None:
    """Two presses with `clickCount` 1 then 2, which is what the platform sends.

    `clickCount: 2` on the SECOND press only: constraint 300 -- the count is the browser's and
    rides the down record, and `files` opens a row on the down of a double click.
    """
    for n in (1, 2):
        page.call("Input.dispatchMouseEvent", type="mousePressed", x=x, y=y,
                  button="left", clickCount=n, buttons=1)
        page.call("Input.dispatchMouseEvent", type="mouseReleased", x=x, y=y,
                  button="left", clickCount=n, buttons=0)


#: What each control serves, and the clauses it declares it will move. `bad-exec` is the defect this
#: probe's docstring names as the one nothing else catches: a launcher pointing at a program that is
#: not there. It must leave `theBaseInstallsTheIcon` ALONE -- the icon still draws, from the entry's
#: own `Name=` and `Icon=` -- which is precisely why the icon clause is not evidence about launching.
CONTROLS = {
    "bad-exec": {
        "why": "the launcher's Exec= names a program the base does not install",
        "patch": ("/src/skel/Desktop/inspect.desktop",
                  b"[Desktop Entry]\nType=Application\nName=Inspector\n"
                  b"Icon=application-x-executable\nExec=nosuchprogram\n"),
        "moves": {"aDoubleClickOpensAWindow", "everyTabLabelIsDrawnInIt",
                  "andTheViewBehindItDrewAsWell"},
    },
}


def run(headed: bool, control: str = "") -> dict:
    override = {}
    if control:
        path, body = CONTROLS[control]["patch"]
        override[path] = body

    class Patched(serve_mod.Handler):
        def send_head(self):  # noqa: N802 - BaseHTTPRequestHandler's own name
            body = override.get(self.path.split("?")[0])
            if body is None:
                return super().send_head()
            import io
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", str(len(body)))
            for key, value in serve_mod.ISOLATION_HEADERS:
                self.send_header(key, value)
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            return io.BytesIO(body)

    httpd = serve_mod.Server(("127.0.0.1", 0), Patched if override else serve_mod.Handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    out: dict = {"clauses": {}, "readings": {}}
    args = () if headed else ("--headless=new",)
    try:
        with cdp.Browser(extra_args=args) as browser:
            page = browser.page()
            page.emulate_device(width=VIEW_W, height=VIEW_H, scale_factor=2, mobile=False)
            page.navigate(f"http://127.0.0.1:{port}/www/")
            deadline = time.time() + 120
            phase = ""
            while time.time() < deadline:
                st = page.evaluate(
                    "(() => ({ phase: String((globalThis.INDEX||{}).phase||'') }))()") or {}
                phase = st.get("phase") or ""
                if phase == "live":
                    break
                time.sleep(0.5)
            out["readings"]["phase"] = phase
            if phase != "live":
                out["fatal"] = f"the bare URL never reached phase 'live' (phase={phase!r})"
                return out
            settle(page, 1500)

            got = page.evaluate(f"({ICON_BOX})({json.dumps(LABEL)})") or {}
            out["readings"]["icon"] = got
            if got.get("error"):
                out["fatal"] = (f"the base installed no {LABEL!r} icon: {got['error']}. "
                                f"Names on the desktop: {got.get('names')}")
                return out
            box = got["box"]
            out["clauses"]["theBaseInstallsTheIcon"] = True

            before = page.evaluate(f"({WINDOW_RUNS})({json.dumps(LABEL)})") or {}
            out["clauses"]["andNoSuchWindowIsOpenYet"] = bool(before.get("error"))

            double_click(page, int(box["x"] + box["w"] / 2), int(box["y"] + box["h"] / 2))
            win = {}
            deadline = time.time() + 30
            while time.time() < deadline:
                settle(page, 400)
                win = page.evaluate(f"({WINDOW_RUNS})({json.dumps(LABEL)})") or {}
                if not win.get("error"):
                    break
            out["readings"]["window"] = {k: v for k, v in win.items() if k != "runs"}
            out["clauses"]["aDoubleClickOpensAWindow"] = not win.get("error")
            if win.get("error"):
                # Recorded false and NOT skipped. A clause that vanishes when the window does
                # not open is an undeclared skip, and a control cannot declare a clause that is
                # not there -- which is what `--control bad-exec` reported first. There is no
                # window, so nothing was drawn into one: these are measurable, and false.
                out["readings"]["openWindows"] = win.get("open")
                out["clauses"]["everyTabLabelIsDrawnInIt"] = False
                out["clauses"]["andTheViewBehindItDrewAsWell"] = False
                return out

            runs = win.get("runs") or []
            out["readings"]["runCount"] = len(runs)
            joined = " | ".join(runs)
            missing = [t for t in WANT_TABS if t not in runs]
            out["readings"]["tabsWanted"] = WANT_TABS
            out["readings"]["tabsMissing"] = missing
            out["clauses"]["everyTabLabelIsDrawnInIt"] = bool(WANT_TABS) and not missing
            #: The view drew too, and not only the strip. A batch over `DL_MAX_OPS` draws nothing,
            #: and the strip is appended last -- so a strip with no table behind it is exactly the
            #: over-budget failure, and it would look like a working tab bar.
            out["clauses"]["andTheViewBehindItDrewAsWell"] = len(runs) > len(WANT_TABS) + 4
            out["readings"]["sample"] = joined[:300]
    finally:
        httpd.shutdown()
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--control", choices=sorted(CONTROLS),
                    help="serve a patched tree; the run MUST move exactly the declared clauses")
    args = ap.parse_args(argv)
    out = run(args.headed, args.control or "")
    print(f"launcher  Name={LABEL!r}  Exec={EXEC!r}")
    print(f"tabs      {', '.join(WANT_TABS)}")
    for k, v in out["readings"].items():
        print(f"  {k:<14} {json.dumps(v)[:240]}")
    if out.get("fatal"):
        print(f"\nCANNOT MEASURE: {out['fatal']}")
        return 3
    print("")
    failed = [k for k, ok in out["clauses"].items() if not ok]
    for clause, ok in out["clauses"].items():
        print(f"  [{'ok ' if ok else 'BAD'}] {clause}")
    print(f"\n{len(out['clauses']) - len(failed)} of {len(out['clauses'])} clause(s) ok")
    if not args.control:
        return 1 if failed else 0
    want = CONTROLS[args.control]["moves"]
    print(f"control {args.control}: {CONTROLS[args.control]['why']}")
    if set(failed) != want:
        print(f"control did not move what it declares.\n  declared: {sorted(want)}"
              f"\n  moved:    {sorted(failed)}")
        return 4
    print(f"it moved exactly what it declares: {sorted(want)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
