#!/usr/bin/env python3
"""DOES A SWITCH MOVE BOTH HALVES OF THE SCREEN, AND DOES EACH HALF HAVE ITS OWN MECHANISM?

THE SUBJECT IS TWO MECHANISMS THAT LOOK LIKE ONE. A scheme change reaches a PROGRAM by a signal —
`color-scheme` walks /proc and raises SIGUSR1, the program's poll answers -EINTR, it re-reads the
file and repaints — and it reaches the CHROME by a poll, because the page is not a process and no
signal can be delivered to it. On screen the two are indistinguishable: a reader presses a switch
and everything changes colour.

So a probe that asserted "the screen changed" would pass with either half dead, which is why this
one reads them SEPARATELY and has one control per half:

  --control no-signal        `color-scheme` writes the setting and signals nobody. The CHROME still
                             follows (it polls), and no open program does. The world
                             `color-scheme --no-signal` offers a reader deliberately.
  --control no-chrome-watch  `www/shell.mjs`'s poll never re-skins. Every PROGRAM still follows,
                             and the frames around them do not.

EACH CONTROL DECLARES THE CLAUSES IT MOVES AND THE RUN ASSERTS THE REST HELD, because a control
satisfied by any failure verifies nothing (CLAUDE.md §Verification). The two subsets are disjoint,
and that disjointness is the finding: it is the evidence that there are two mechanisms here rather
than one with two symptoms.

THE READINGS ARE COLOURS AND NOT SCREENSHOTS. A window manager cannot be checked by screenshot —
an inert frame and a working one are the same picture — and a repaint that drew the SAME colours
is exactly the defect. So the chrome is read off `getComputedStyle` of a real caption, and a
program's interior off `Surface.report().rects`' own `rgba`, which is where `bench/theme/
legibility.py` reads a notch's colour from and for the same reason: `runs` carries no colour.

Usage:
    python3 bench/theme/switch.py [--headed]
    python3 bench/theme/switch.py --controls
    python3 bench/theme/switch.py --control no-signal
"""
from __future__ import annotations  # 3.8: subscripted builtins in annotations

import argparse
import json
import pathlib
import re
import sys
import time

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "bench" / "m26-desktop"))
sys.path.insert(0, str(REPO / "scripts"))
import probe as M26  # noqa: E402  (the repo's own driver, after the path is set)
import cdp  # noqa: E402

# ---- the controls ------------------------------------------------------------------------------

#: One entry per control: the file it patches, the exact text it replaces, what it replaces it with,
#: and the clauses it DECLARES it will move. A needle that no longer matches exits 4 rather than
#: scoring a tree it did not break — a half-matched needle scores a half-fixed tree as the broken
#: one (CLAUDE.md §Verification).
PATCHES = {
    "no-signal": {
        "file": "src/bin/color-scheme.mjs",
        # The broadcast loop's own guard. Forcing it means the write happens and nobody is told.
        "find": "  if (!signal) {",
        "into": "  if (true) {",
        "moves": ("anOpenProgramRepaints", "theTrayRowMovesAProgram",
                  "theControlPanelMovesAProgram"),
        "why": "the setting is written and no process is signalled: the chrome polls and follows, "
               "an open program never hears",
    },
    "no-chrome-watch": {
        "file": "www/shell.mjs",
        # `wearScheme`'s one call inside the poll. Dropping it leaves the poll running and counting.
        "find": "        wearScheme(next, doc);",
        "into": "        /* --control no-chrome-watch */ void doc;",
        "moves": ("theChromeFollowsThePrompt", "theTrayRowMovesTheChrome",
                  "theControlPanelMovesTheChrome"),
        "why": "the page polls the setting and never re-skins: every program follows, the frames "
               "around them do not",
    },
}

#: HOW MANY TIMES EACH NEEDLE MUST APPEAR. A needle that matches twice patches a site the control
#: does not describe; one that matches zero times patches nothing and reports a clean run over a
#: subject it never reached. Both exit 4.
NEEDLE_COUNT = 1


def served_tree(names: tuple[str, ...]) -> dict[str, bytes]:
    """The paths this run answers from memory. Composed over ONE text per file, so two controls in
    one file cannot silently replace each other (`bench/m26-desktop/probe.py`'s rule)."""
    texts: dict[str, str] = {}
    for name in names:
        spec = PATCHES[name]
        rel = spec["file"]
        text = texts.get(rel) or (REPO / rel).read_text()
        found = text.count(spec["find"])
        if found != NEEDLE_COUNT:
            print(f"FATAL control {name}: its needle appears {found} time(s) in {rel}, "
                  f"expected {NEEDLE_COUNT}. The control would patch "
                  f"{'nothing' if found == 0 else 'more than it declares'}.")
            sys.exit(4)
        texts[rel] = text.replace(spec["find"], spec["into"], NEEDLE_COUNT)
    return {f"/{rel}": t.encode() for rel, t in texts.items()}


# ---- what is read off the page -------------------------------------------------------------

#: THE CHROME'S OWN COLOUR, off a REAL caption and not off the stylesheet text. A sheet that was
#: rewritten and never applied is the defect a text read would pass over, so this asks the browser
#: what it resolved — `getComputedStyle` is the only reader that has composited anything.
#:
#: `.window-body`'S BACKGROUND IS THE ONE THAT MOVES WITH THE SCHEME. The caption's glass is
#: `aero.mjs`'s colorization and is the SAME in both schemes by design (the glass is the glass); the
#: client area reads `PALETTE`'s roles. So the body is what a scheme change must move, and asserting
#: on the caption instead would be asserting that something deliberately fixed had changed.
CHROME = r"""(() => {
  const host = globalThis.INDEX && globalThis.INDEX.host
  if (!host) return { error: 'no host on the page' }
  const rows = []
  for (const [id, e] of host.frames) {
    const body = e.win && e.win.bodyEl
    if (!body) continue
    const cs = getComputedStyle(body)
    rows.push({ id, prog: String(e.prog || ''), bg: cs.backgroundColor, fg: cs.color })
  }
  if (!rows.length) return { error: 'no window has a body' }
  /* THE SHEET'S OWN TEXT BESIDE IT, as a SECOND reading and never as the assertion: it tells a
   * sheet that was never rewritten from one that was rewritten and not applied, which are two
   * different defects with one symptom. */
  const sheet = document.getElementById('aero-skin')
  return {
    rows,
    sheetBytes: sheet ? sheet.textContent.length : -1,
    worn: (globalThis.INDEX || {}).schemeWorn || null,
    watch: (() => {
      const w = (globalThis.INDEX || {}).schemeWatch
      return w ? { polls: w.polls, reskins: w.reskins, failures: w.failures,
                   scheme: w.state && w.state.scheme } : null
    })(),
  }
})()"""

#: A PROGRAM'S INTERIOR, out of the surface's own record. `rects` carries `rgba` and `runs` does
#: not, which is what decides this instrument (`bench/theme/legibility.py`).
#:
#: THE FILL COLOURS ARE SORTED AND DEDUPLICATED, and that is not tidying: a repaint re-emits the
#: same ops in the same order, so the ORDER carries no information and comparing the raw list makes
#: any reordering look like a scheme change. What a scheme change does is swap the SET of colours.
SURFACE_OF = r"""((want) => {
  const host = globalThis.INDEX && globalThis.INDEX.host
  if (!host) return { error: 'no host on the page' }
  for (const [id, e] of host.frames) {
    if (!String(e.prog || '').includes(want)) continue
    if (!e.surface) return { error: want + ' is not surfaced' }
    const r = e.surface.report()
    const fills = [...new Set(r.rects.map((q) => q.rgba))].sort()
    return { id, fills, rects: r.rects.length, ops: r.ops }
  }
  return { error: 'no ' + want + ' window' }
})"""

#: THE TRAY'S ROWS, as the shell drew them, with each row's own rectangle so a press can be aimed at
#: one. SEARCHED BY LABEL AND NEVER BY INDEX: `src/bin/desktop.mjs` publishes the tray through one
#: `WIN_ITEM_CAP` with four other surfaces, and a row's position in that list is not a contract.
TRAY = r"""(() => {
  const els = [...document.querySelectorAll('.tray-icon, .tray .tray-btn, .notify-icon')]
  if (!els.length) {
    /* THE SELECTOR IS NOT A CONTRACT EITHER, so a miss reports what IS in the tray rather than
     * asserting over an empty list — a probe must fail when it cannot reach its subject. */
    const tray = document.querySelector('.tray, .notification-area')
    return { error: 'no tray rows matched',
             trayHtml: tray ? tray.innerHTML.slice(0, 400) : 'no tray element' }
  }
  return {
    rows: els.map((el) => {
      const r = el.getBoundingClientRect()
      return {
        title: el.title || el.getAttribute('aria-label') || el.textContent.trim(),
        x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2),
        w: Math.round(r.width), h: Math.round(r.height),
      }
    }),
  }
})()"""


def scheme_file(page) -> dict:
    """What the kernel says the file holds, through the page's own read route. NOT a second parser:
    this is `scheme-read`, the one verb the chrome uses, so a clause here reads what the chrome
    reads."""
    return page.evaluate(
        "(() => { const k = (globalThis.INDEX||{}).k; if (!k) return { error: 'no kernel' };"
        " k.post({ t: 'scheme-read' });"
        " return k.expect('scheme-read', 4000).then((m) => m.scheme, (e) => ({ error: e.message }));"
        " })()", await_promise=True)


def wait_live(page, secs: float = 150.0) -> str:
    deadline = time.time() + secs
    phase = ""
    while time.time() < deadline:
        st = page.evaluate("(() => ({ phase: String((globalThis.INDEX||{}).phase||'') }))()") or {}
        phase = st.get("phase", "")
        if phase == "live":
            return phase
        time.sleep(0.5)
    return phase


def surface_of(page, prog: str) -> dict:
    return page.evaluate(f"({SURFACE_OF})({json.dumps(prog)})")


def run(headed: bool, names: tuple[str, ...]) -> dict:
    override = served_tree(names)
    httpd, port = M26.serve_repo(override)
    out: dict = {"controls": list(names), "served": sorted(override),
                 "clauses": {}, "readings": {}, "notes": []}
    ok = out["clauses"].__setitem__
    args = () if headed else ("--headless=new",)
    try:
        with cdp.Browser(extra_args=args) as browser:
            page = browser.page()
            page.emulate_device(width=M26.VIEW_W, height=M26.VIEW_H, scale_factor=2, mobile=False)
            page.navigate(f"http://127.0.0.1:{port}/www/")
            phase = wait_live(page)
            if phase != "live":
                out["notes"].append(f"the desktop never went live (phase {phase!r})")
                return out
            M26.settle(page, 1200)

            # ---- the starting state ----------------------------------------------------------
            start_file = scheme_file(page)
            out["readings"]["schemeAtBoot"] = start_file
            ok("theBootReportCarriesTheScheme",
               isinstance(start_file, dict) and isinstance(start_file.get("scheme"), int))
            # A FRESH VOLUME HAS NO FILE AND THAT IS THE DEFAULT, not an error. The clause is that
            # the default is LIGHT, which is the instruction this whole change exists to carry out.
            ok("aReaderWhoNeverChoseGetsLight",
               isinstance(start_file, dict) and start_file.get("scheme") == 2
               and start_file.get("fromFile") is False)

            chrome0 = page.evaluate(CHROME)
            out["readings"]["chromeAtBoot"] = chrome0
            ok("theChromeWoreTheSchemeBeforeAnyWindow",
               isinstance(chrome0, dict) and isinstance(chrome0.get("worn"), dict)
               and chrome0["worn"].get("sheets", 0) >= 1)

            # ---- switch one: the prompt --------------------------------------------------------
            r = M26.focus_prompt(page)
            if r.get("error"):
                out["notes"].append(f"could not reach the prompt: {r}")
                return out
            M26.typed(page, "editor /tmp/switch.txt &", want=10.0)
            time.sleep(2.0)
            prog0 = surface_of(page, "editor")
            out["readings"]["editorLight"] = prog0
            if prog0.get("error"):
                out["notes"].append(f"no editor to read: {prog0}")
                return out

            # THE EDITOR OPENS FOCUSED AND TAKES THE KEYBOARD, so the prompt must be reclaimed or
            # every key below goes into the document. Measured: three runs lost to it.
            back = M26.focus_prompt(page)
            if back.get("error"):
                out["notes"].append(f"could not reclaim the prompt: {back}")
                return out
            said = M26.typed(page, "color-scheme dark", want=12.0)
            out["readings"]["promptSaid"] = said.strip()[-200:]
            # THE POLL'S INTERVAL IS 1 s AND THE SIGNAL IS IMMEDIATE, so the chrome is the slower
            # half: 3 s covers both with margin rather than racing the faster one.
            time.sleep(3.0)

            after_file = scheme_file(page)
            out["readings"]["schemeAfterPrompt"] = after_file
            ok("thePromptWroteTheSetting",
               isinstance(after_file, dict) and after_file.get("scheme") == 1
               and after_file.get("fromFile") is True)

            prog1 = surface_of(page, "editor")
            out["readings"]["editorDark"] = prog1
            ok("anOpenProgramRepaints",
               not prog1.get("error") and prog1.get("fills") != prog0.get("fills"))

            chrome1 = page.evaluate(CHROME)
            out["readings"]["chromeAfterPrompt"] = chrome1
            ok("theChromeFollowsThePrompt",
               isinstance(chrome1, dict) and not chrome1.get("error")
               and body_bgs(chrome1) != body_bgs(chrome0))
            ok("theChromesPollIsRunning",
               isinstance(chrome1.get("watch"), dict) and chrome1["watch"]["polls"] >= 1
               and chrome1["watch"]["failures"] == 0)

            # ---- switch two: the tray ----------------------------------------------------------
            tray = page.evaluate(TRAY)
            out["readings"]["tray"] = tray
            ok("theTrayCarriesASchemeRow",
               not tray.get("error")
               and any(re.search(r"(Light|Dark) theme", row["title"] or "")
                       for row in tray.get("rows", [])))
            if not tray.get("error"):
                row = next((q for q in tray["rows"]
                            if re.search(r"(Light|Dark) theme", q["title"] or "")), None)
                if row:
                    # THE LABEL NAMES WHAT THE PRESS WILL DO, which is the row's own contract: under
                    # dark it must offer LIGHT. Asserted before the press, because after it the row
                    # has been re-published and the evidence is gone.
                    ok("theTrayLabelNamesTheOtherScheme", "Light theme" in (row["title"] or ""))
                    before_tray = (body_bgs(chrome1), surface_of(page, "editor").get("fills"))
                    M26.click(page, row["x"], row["y"])
                    time.sleep(3.0)
                    tray_file = scheme_file(page)
                    out["readings"]["schemeAfterTray"] = tray_file
                    ok("theTrayRowWroteTheSetting",
                       isinstance(tray_file, dict) and tray_file.get("scheme") == 2)
                    chrome2 = page.evaluate(CHROME)
                    out["readings"]["chromeAfterTray"] = chrome2
                    ok("theTrayRowMovesTheChrome", body_bgs(chrome2) != before_tray[0])
                    prog2 = surface_of(page, "editor")
                    out["readings"]["editorAfterTray"] = prog2
                    ok("theTrayRowMovesAProgram",
                       not prog2.get("error") and prog2.get("fills") != before_tray[1])

            # ---- switch three: the control panel -----------------------------------------------
            back = M26.focus_prompt(page)
            if not back.get("error"):
                M26.typed(page, "control &", want=10.0)
                time.sleep(2.5)
            panel = surface_of(page, "control")
            out["readings"]["panel"] = panel
            ok("theControlPanelOpens", not panel.get("error") and panel.get("ops", 0) > 0)
            if not panel.get("error"):
                box = page.evaluate(PANEL_ROW)
                out["readings"]["panelRow"] = box
                ok("theControlPanelOffersThreeChoices",
                   isinstance(box, dict) and box.get("choices") == 3)
                if isinstance(box, dict) and not box.get("error"):
                    before_panel = (body_bgs(page.evaluate(CHROME)),
                                    surface_of(page, "editor").get("fills"))
                    M26.click(page, box["x"], box["y"])
                    time.sleep(3.0)
                    panel_file = scheme_file(page)
                    out["readings"]["schemeAfterPanel"] = panel_file
                    ok("theControlPanelWroteTheSetting",
                       isinstance(panel_file, dict) and panel_file.get("scheme") == 1)
                    ok("theControlPanelMovesTheChrome",
                       body_bgs(page.evaluate(CHROME)) != before_panel[0])
                    after_panel = surface_of(page, "editor")
                    out["readings"]["editorAfterPanel"] = after_panel
                    ok("theControlPanelMovesAProgram",
                       not after_panel.get("error")
                       and after_panel.get("fills") != before_panel[1])
    finally:
        httpd.shutdown()
    return out


def body_bgs(chrome: dict) -> tuple:
    """Every window body's background, by program, as a COMPARABLE PRIMITIVE.

    A TUPLE OF STRINGS AND NOT THE DICT. A control that compares an object-valued reading with `!=`
    differs by identity on every run and reports its subject as moved in every world, including a
    correct one — measured, CLAUDE.md §Verification's sixth species.
    """
    if not isinstance(chrome, dict) or chrome.get("error"):
        return ()
    return tuple(sorted((r["prog"], r["bg"]) for r in chrome.get("rows", [])))


#: THE `Dark` ROW'S CENTRE IN VIEWPORT px, through the PROGRAM'S OWN `CONTROL_METRICS`. A restated
#: row height is the drift CLAUDE.md's single-source table exists to stop, and the window's position
#: is read off its measured rect rather than from `WIN_ORIGIN_*` — a geometry derived from a constant
#: does not survive a second engine (CLAUDE.md §Verification).
PANEL_ROW = r"""(async () => {
  const host = globalThis.INDEX && globalThis.INDEX.host
  if (!host) return { error: 'no host on the page' }
  let entry = null
  for (const [, e] of host.frames) if (String(e.prog || '').includes('control')) entry = e
  if (!entry) return { error: 'no control window' }
  const m = (await import('/src/bin/control.mjs')).CONTROL_METRICS
  const n = m.choices.indexOf('Dark')
  if (n < 0) return { error: 'the panel has no Dark row: ' + JSON.stringify(m.choices) }
  const box = m.rowBox(n)
  const rect = entry.win.bodyEl.getBoundingClientRect()
  return {
    choices: m.choices.length, row: n,
    x: Math.round(rect.x + box.x + box.w / 2),
    y: Math.round(rect.y + box.y + box.h / 2),
  }
})()"""


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--control", action="append", default=[], choices=sorted(PATCHES))
    ap.add_argument("--controls", action="store_true", help="list the controls and exit")
    a = ap.parse_args()
    if a.controls:
        for name, spec in sorted(PATCHES.items()):
            print(f"{name}\n  {spec['why']}\n  patches {spec['file']}\n"
                  f"  moves {', '.join(spec['moves'])}\n")
        return 0

    names = tuple(a.control)
    out = run(a.headed, names)
    clauses = out["clauses"]
    for note in out["notes"]:
        print(f"  note: {note}")
    for k in sorted(clauses):
        print(f"  [{'ok  ' if clauses[k] else 'FAIL'}] {k}")
    print(f"\nreadings: {json.dumps(out['readings'], default=str)[:2000]}")

    failed = sorted(k for k, v in clauses.items() if not v)
    if not names:
        print(f"\n{len(clauses) - len(failed)} of {len(clauses)} clause(s) held")
        if out["notes"] or failed:
            print(f"FAIL: {failed or out['notes']}")
            return 1
        print("ok")
        return 0

    # ---- a control's own verdict: the declared subset moved, and nothing else did ----------------
    declared = set()
    for name in names:
        declared |= set(PATCHES[name]["moves"])
    reached = declared & set(clauses)
    if reached != declared:
        print(f"\nFATAL control {names}: it declares {sorted(declared - reached)}, which this run "
              f"never scored. A control over a world the rig never built verifies nothing.")
        return 4
    held_but_declared = sorted(declared - set(failed))
    broke_undeclared = sorted(set(failed) - declared)
    print(f"\ncontrol {','.join(names)}: {len(failed)} failed")
    if held_but_declared:
        print(f"FAIL: these were declared moved and HELD: {held_but_declared}")
    if broke_undeclared:
        print(f"FAIL: these broke and were NOT declared: {broke_undeclared}")
    if held_but_declared or broke_undeclared:
        return 1
    print(f"ok — exactly the declared subset moved: {sorted(declared)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
