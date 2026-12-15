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
        runs: e.surface.runs.map((r) => ({ text: String(r.text), y: r.y | 0, size: r.size | 0 })),
        w: e.surface.w, h: e.surface.h, ops: e.surface.ops | 0,
      };
    }
  }
  return {
    error: 'no window titled ' + title,
    open: [...host.frames.values()].map((e) => (e && e.win) ? e.win.titleText : '?'),
  };
})"""


#: The strip's height in DEVICE px. It is the program's own `STRIP_H` times the ratio the page
#: drives at, and both are read rather than assumed: `INSPECT_METRICS.STRIP_H` is CSS px and the
#: surface is device px, so a constant here is right at dpr 1 and wrong by the ratio everywhere
#: else -- which is the mistake constraint 297 records for a driven wheel.
def strip_h_device(page) -> int:
    got = page.evaluate(
        "import('/src/bin/inspect.mjs').then(m => m.INSPECT_METRICS.STRIP_H * devicePixelRatio)",
        await_promise=True)
    return int(round(float(got)))


#: The one key the strip itself keeps, as the byte it arrives as. Tab is BYTES and not a keysym
#: (constraint 299), which is why it is spelled here as a character and not as a `WKEY_*`.
TAB_KEY = "\t"


def press_key(page, text: str) -> None:
    """One character at the focused window, as a real key down and up."""
    if text == TAB_KEY:
        key, code, vk = "Tab", "Tab", 9
    elif text.isdigit():
        key, code, vk = text, f"Digit{text}", ord(text)
    else:
        key, code, vk = text, f"Key{text.upper()}", ord(text.upper())
    for kind in ("keyDown", "keyUp"):
        page.call("Input.dispatchKeyEvent", type=kind, text=text if kind == "keyDown" else "",
                  key=key, code=code, windowsVirtualKeyCode=vk, nativeVirtualKeyCode=vk)


def run_texts(page, title: str):
    """What the window has drawn, as text only."""
    win = page.evaluate(f"({WINDOW_RUNS})({json.dumps(title)})") or {}
    return [r["text"] for r in (win.get("runs") or [])]


def focus_window(page, title: str) -> None:
    """Press the window's own CANVAS, which is what puts the keyboard in it.

    THE CAPTION IS THE WRONG TARGET and that is the finding, not a detail of the rig: the caption
    bar is `tabIndex = 0` (`src/wm/window.mjs`) and so takes focus itself, while the key listener
    for a surfaced window is on the CANVAS, which is `tabIndex = 0` too (`src/wm/surface.mjs`) and
    is focused by a press's default action. A caption click raises the window, reports it active,
    and sends the process no key at all -- which reads exactly like a view ignoring its keys.
    """
    at = page.evaluate(f"""((title) => {{
      const host = (globalThis.INDEX || {{}}).host;
      if (!host) return null;
      for (const e of host.frames.values()) {{
        if (e && e.win && e.win.titleText === title) {{
          const el = (e.surface && e.surface.el) || e.win.bodyEl;
          const r = el.getBoundingClientRect();
          return {{ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + 8) }};
        }}
      }}
      return null;
    }})({json.dumps(title)})""")
    if not at:
        return
    page.call("Input.dispatchMouseEvent", type="mousePressed", x=at["x"], y=at["y"],
              button="left", clickCount=1, buttons=1)
    page.call("Input.dispatchMouseEvent", type="mouseReleased", x=at["x"], y=at["y"],
              button="left", clickCount=1, buttons=0)


#: The two marks the blocking tab's transport draws. Read off the view rather than spelled here, so
#: the probe cannot assert a string the window stopped drawing.
def transport_mark(page, title: str) -> str:
    texts = run_texts(page, title)
    for t in texts:
        if t.strip() in ("> live", "|| paused"):
            return t.strip()
    return ""


def transport_box(page, title: str):
    """Where the transport button was DRAWN, in viewport px, from the view's own metrics.

    `transportBoxFor` is the declaring half of `inTransport`, so aiming through it is aiming at the
    box the window drew -- not at a box this probe computed, which would agree with a broken hit
    test by construction.
    """
    return page.evaluate(f"""import('/src/views/wchan.mjs').then((m) => {{
      const host = (globalThis.INDEX || {{}}).host;
      if (!host) return null;
      for (const e of host.frames.values()) {{
        if (e && e.win && e.win.titleText === {json.dumps(title)}) {{
          const el = (e.surface && e.surface.el) || e.win.bodyEl;
          const r = el.getBoundingClientRect();
          const wCss = r.width;
          const box = m.WCHAN_METRICS.transportBoxFor(Math.max(wCss, m.TABLE_W));
          if (!box) return null;
          return {{ x: Math.round(r.left + box.x + box.w / 2),
                   y: Math.round(r.top + box.y + box.h / 2) }};
        }}
      }}
      return null;
    }})""", await_promise=True)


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
                  "andTheViewBehindItDrewAsWell", "andNoLabelSpillsItsStrip",
                  "theSyscallsTabDropsAColumnItCannotFill",
                  "aDigitReachesTheViewAndNotTheStrip", "aPressOnTheTransportHitsIt"},
    },
    #: `bad-exec` moves the two newest clauses by taking the WINDOW away, so it says nothing about
    #: whether either is coupled to its own subject -- a clause asserting a constant would move the
    #: same way. These two are the couplings: each replaces ONE expression in the REAL
    #: `src/bin/inspect.mjs` and must move ONE clause.
    "strip-label-nudge": {
        "why": "the tab label's y is measured up from the strip's bottom edge, as it shipped",
        "replace": ("/src/bin/inspect.mjs",
                    "const LABEL_DY = Math.round((STRIP_H - LABEL_PX) / 2);",
                    "const LABEL_DY = STRIP_H - 8;", 1),
        "moves": {"andNoLabelSpillsItsStrip"},
    },
    #: The defect a critic found and this clause now holds: the hit test was handed a state object
    #: with no `tableW`, so the view fell back to its own module constant and tested a box 140 px
    #: left of the drawn one.
    "no-table-width": {
        "why": "the hit test is handed no width, so it falls back to the view's module constant",
        #: The hit test only. Blanking `tab.tableW` in `relayout` moved five clauses, because the
        #: DRAWING reads that same field now and an undefined width renders nothing -- informative,
        #: but it proves the sharing rather than the hit test. This strips the field at the press
        #: call site alone, which is the world as it shipped: drawn at one width, tested at another.
        "replace": ("/src/bin/inspect.mjs",
                    "        const verb = tab.spec.view.pressVerb(tab, at.x, at.y);",
                    "        const verb = tab.spec.view.pressVerb("
                    "{ ...tab, tableW: undefined }, at.x, at.y);", 1),
        "moves": {"aPressOnTheTransportHitsIt"},
    },
    #: The world before the empty columns were dropped, patched at the RENDER CALL SITE and not at
    #: `columnsFor`: `selfTest` asserts the drop happens, so a control that stopped `columnsFor`
    #: dropping would throw at module load, the window would never open, and every clause would go
    #: red -- a control that over-reaches, which is a species `CLAUDE.md` names. This replaces one
    #: expression, leaves `selfTest` satisfied, and reproduces the shipped picture exactly: the four
    #: heads are drawn, every cell under them is the unknown mark, and `bar` is null.
    "timed-columns-never-dropped": {
        "why": "the four timed columns are drawn whether or not any call carries a duration",
        "replace": ("/src/views/syscount.mjs",
                    "  const cols = columnsFor(table);",
                    "  const cols = COLUMNS;", 1),
        "moves": {"theSyscallsTabDropsAColumnItCannotFill"},
    },
    "digits-eat-the-view": {
        "why": "the strip takes every bare digit for its own tab switch, as it shipped",
        "replace": ("/src/bin/inspect.mjs",
                    "          if (text === \"\\t\") {",
                    "          if (text >= \"1\" && text <= \"9\") {\n"
                    "            if (switchTo(Number(text) - 1)) paint();\n"
                    "            continue;\n"
                    "          }\n"
                    "          if (text === \"\\t\") {", 1),
        "moves": {"aDigitReachesTheViewAndNotTheStrip"},
    },
}


def run(headed: bool, control: str = "") -> dict:
    override = {}
    if control:
        spec = CONTROLS[control]
        if "patch" in spec:
            path, body = spec["patch"]
            override[path] = body
        else:
            #: A NEEDLE IN THE REAL FILE, and the count is asserted rather than assumed. A control
            #: that re-implements its subject locally would pass over a module that had been
            #: DELETED, and a needle that silently stops matching scores a correct tree as the
            #: broken one -- both are species CLAUDE.md names. The refusal is the control on the
            #: control.
            path, needle, repl, want = spec["replace"]
            src = (REPO / path.lstrip("/")).read_text()
            found = src.count(needle)
            if found != want:
                raise SystemExit(
                    f"control {control}: its needle appears {found} time(s) in {path}, "
                    f"not {want}. The control is not attached to the code it names.")
            override[path] = src.replace(needle, repl, want).encode()

    class Patched(serve_mod.Handler):
        def send_head(self):  # noqa: N802 - BaseHTTPRequestHandler's own name
            body = override.get(self.path.split("?")[0])
            if body is None:
                return super().send_head()
            import io
            self.send_response(200)
            #: A `.mjs` served as `text/plain` is refused by the module loader with no
            #: window and no error a clause can read, so the type is per suffix.
            self.send_header("Content-Type", "text/javascript"
                             if self.path.endswith(".mjs") else "text/plain")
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
                out["clauses"]["andNoLabelSpillsItsStrip"] = False
                out["clauses"]["theSyscallsTabDropsAColumnItCannotFill"] = False
                out["clauses"]["aDigitReachesTheViewAndNotTheStrip"] = False
                out["clauses"]["aPressOnTheTransportHitsIt"] = False
                return out

            runs = win.get("runs") or []
            texts = [r["text"] for r in runs]
            out["readings"]["runCount"] = len(runs)
            joined = " | ".join(texts)
            missing = [t for t in WANT_TABS if t not in texts]
            out["readings"]["tabsWanted"] = WANT_TABS
            out["readings"]["tabsMissing"] = missing
            out["clauses"]["everyTabLabelIsDrawnInIt"] = bool(WANT_TABS) and not missing
            #: The view drew too, and not only the strip. A batch over `DL_MAX_OPS` draws nothing,
            #: and the strip is appended last -- so a strip with no table behind it is exactly the
            #: over-budget failure, and it would look like a working tab bar.
            out["clauses"]["andTheViewBehindItDrewAsWell"] = len(runs) > len(WANT_TABS) + 4
            out["readings"]["sample"] = joined[:300]

            #: EVERY TAB LABEL FITS INSIDE THE STRIP, in device px off the renderer's own record.
            #: `textBaseline` is "top" in `src/wm/surface.mjs`, so a run's `y` is the TOP of its
            #: glyph box and `y + size` is the bottom. A label measured up from the strip's bottom
            #: edge drew at 18..29 of a 26 px band and lost its bottom third in both engines, with
            #: every text clause above green -- the text is in `runs` whether or not it is legible,
            #: which is why a clause about the WORDS cannot be a clause about the PICTURE.
            tab_runs = [r for r in runs if r["text"] in WANT_TABS]
            strip_top = win.get("h", 0) - strip_h_device(page)
            spills = [r for r in tab_runs
                      if r["y"] < strip_top or r["y"] + r["size"] > win.get("h", 0)]
            out["readings"]["stripBand"] = {"top": strip_top, "bottom": win.get("h", 0),
                                            "labels": [[r["y"], r["y"] + r["size"]]
                                                       for r in tab_runs]}
            out["readings"]["labelsSpilling"] = [r["text"] for r in spills]
            out["clauses"]["andNoLabelSpillsItsStrip"] = bool(tab_runs) and not spills

            #: A column with no reading in any row is not drawn, and the room it held carries a
            #: magnitude bar instead. On this kernel `reply` stamps an exit with its call's own
            #: entry time, so four of the eight columns hold the unknown mark in every row -- 286
            #: of the table's 434 CSS px of figures spent saying nothing, next to a caveat line
            #: that already states the count. The heads and the `timedOnly` flag are read out of
            #: the view module in the page, so this probe holds no second copy of either list.
            #:
            #: The clause REFUSES rather than passing where its world does not exist. A kernel that
            #: stamped a real exit would bring all four columns back correctly, and a clause
            #: asserting their absence would then be red over a better system -- so the drawn
            #: caveat is the gate, and it is the view's own statement of the condition.
            sc = page.evaluate(
                "import('/src/views/syscount.mjs').then(m => ({"
                " all: m.SYSCOUNT_METRICS.COLUMNS.map(c => c.head),"
                " dropped: m.SYSCOUNT_METRICS.COLUMNS.filter(c => c.timedOnly)"
                ".map(c => c.head) }))", await_promise=True) or {}
            sc_all = sc.get("all") or []
            sc_dropped = sc.get("dropped") or []
            sc_kept = [h for h in sc_all if h not in sc_dropped]
            #: The gate is waited for and not read off the opening frame. The caveat appears once a
            #: sample has counted an exit against its enter, which is a `SAMPLE_MS` after the window
            #: opens -- so the first reading this clause took said the kernel stamps durations, over
            #: a window that had simply not sampled yet, and the clause refused on a world it was
            #: looking at. The tab is not touched: re-reading `Surface.runs` is passive.
            untimed = False
            sc_texts = texts
            deadline = time.time() + 8
            while time.time() < deadline:
                sc_texts = run_texts(page, LABEL)
                untimed = any("carry no duration" in t for t in sc_texts)
                if untimed:
                    break
                settle(page, 500)
            out["readings"]["syscallColumns"] = {
                "kept": sc_kept, "droppable": sc_dropped, "kernelStampsNothing": untimed,
                "drawn": sorted(set(sc_texts) & set(sc_all)),
            }
            if not (sc_dropped and sc_kept and untimed):
                out["clauses"]["theSyscallsTabDropsAColumnItCannotFill"] = False
                out["readings"]["dropClauseRefused"] = (
                    "no timedOnly column is declared, or this kernel stamps durations, so there "
                    "is no empty column for this clause to be about")
            else:
                out["clauses"]["theSyscallsTabDropsAColumnItCannotFill"] = (
                    all(h in sc_texts for h in sc_kept)
                    and not any(h in sc_texts for h in sc_dropped))

            #: THE ACTIVE VIEW ANSWERS ITS OWN KEYS. A press of `2` on the filesystem tab asks
            #: `debugfs` for its NAMES view, which is the button the recording showed doing
            #: nothing: the window's strip had taken every bare digit for its own tab switch one
            #: layer out, so five drawn tabs answered nothing. Asserted through the COLUMN HEADS
            #: the view draws, which is what a reader sees -- an account field would have agreed
            #: with a view that never redrew. The heads are read out of the view module in the
            #: page, so this probe holds no second copy of them.
            #: `dropWhenUniform` columns are EXCLUDED, and the exclusion is the clause's own
            #: honesty: such a column is drawn only where two rows disagree about it, so a head a
            #: view may legitimately withhold cannot be the evidence that the view redrew. Reading
            #: the raw `v.columns` made this clause red over a window that was correct -- `NAMEMAX`
            #: is one ABI constant on every mount here, so the view drops it and the probe asked
            #: for it anyway.
            heads = page.evaluate(
                "import('/src/views/debugfs.mjs').then(m => Object.fromEntries("
                "m.VIEWS.map(v => [v.id, v.columns.filter(c => !c.dropWhenUniform)"
                ".map(c => c.head)])))",
                await_promise=True) or {}
            only_mounts = [h for h in heads.get("mounts", []) if h not in heads.get("names", [])]
            only_names = [h for h in heads.get("names", []) if h not in heads.get("mounts", [])]
            out["readings"]["headsOnlyIn"] = {"mounts": only_mounts, "names": only_names}
            if not (only_mounts and only_names):
                # The two views share every column head, so this clause has nothing to tell them
                # apart and MUST NOT report a pass. A probe that cannot host its own subject
                # refuses rather than reporting green over a world it never built.
                out["clauses"]["aDigitReachesTheViewAndNotTheStrip"] = False
                out["readings"]["keyClauseRefused"] = "mounts and names share all column heads"
            else:
                #: THE WINDOW MUST BE FOCUSED FIRST, and this is not a detail of the rig: a key
                #: reaches the window the shell has focused, and the desktop still holds focus
                #: after a double click on an icon. Without this the presses go nowhere and both
                #: readings come back empty, which reads exactly like a view that ignores its
                #: keys -- it was the first result this clause gave.
                focus_window(page, LABEL)
                settle(page, 300)
                #: ONE Tab, and not the digit `3`. The strip keeps Tab and nothing else, which is
                #: the whole fix: a bare digit belongs to the view. Pressing `3` here would leave
                #: the syscalls tab up and report this clause red over a correct window, which is
                #: what it did first.
                press_key(page, TAB_KEY)  # syscalls -> filesystem
                settle(page, 500)
                before = run_texts(page, LABEL)
                press_key(page, "2")      # debugfs' own NAMES view
                settle(page, 500)
                after = run_texts(page, LABEL)
                out["readings"]["beforeSample"] = " | ".join(before)[:200]
                out["readings"]["afterSample"] = " | ".join(after)[:200]
                out["readings"]["beforeKey"] = sorted(set(before) & set(only_mounts))
                out["readings"]["afterKey"] = sorted(set(after) & set(only_names))
                out["clauses"]["aDigitReachesTheViewAndNotTheStrip"] = (
                    all(h in before for h in only_mounts)
                    and all(h in after for h in only_names)
                    and not any(h in after for h in only_mounts))

            #: A press on a drawn button hits the button that was drawn. The blocking tab's
            #: transport is positioned from the view's `tableW`, and the window passed its hit test
            #: a state object with no such field -- so the view fell back to its own module
            #: `TABLE_W` and tested a box 140 px left of the one on screen. The drawn button
            #: answered nothing and blank chrome beside it toggled the tail, which is exactly the
            #: pairing `transportBoxFor`'s docstring exists to prevent. Aimed at the box the
            #: RENDERER's own metrics put on screen, and scored on the drawn `> live` / `|| paused`
            #: mark, because that mark is now the same field the timed read tests.
            press_key(page, TAB_KEY)      # filesystem -> blocking
            settle(page, 600)
            mark_before = transport_mark(page, LABEL)
            box = transport_box(page, LABEL)
            out["readings"]["transportBox"] = box
            if not box or not mark_before:
                out["clauses"]["aPressOnTheTransportHitsIt"] = False
                out["readings"]["transportRefused"] = "no box or no mark drawn"
            else:
                page.call("Input.dispatchMouseEvent", type="mousePressed",
                          x=box["x"], y=box["y"], button="left", clickCount=1, buttons=1)
                page.call("Input.dispatchMouseEvent", type="mouseReleased",
                          x=box["x"], y=box["y"], button="left", clickCount=1, buttons=0)
                settle(page, 600)
                mark_after = transport_mark(page, LABEL)
                out["readings"]["transportMark"] = {"before": mark_before, "after": mark_after}
                out["clauses"]["aPressOnTheTransportHitsIt"] = (
                    mark_before != mark_after and bool(mark_after))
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
