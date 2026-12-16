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
        #: SEVEN AND NOT THREE, AND THE EXTRA FOUR ARE THE FINDING. The first draft declared only
        #: the three "a program repaints" clauses, on the theory that the chrome polls and so is
        #: untouched. The run refused it, and it was right: the TRAY ROW'S LABEL is
        #: `src/bin/desktop.mjs`' reading of the same file, re-published on -EINTR — so with no
        #: signal the label still offers the scheme the reader is already in, the press writes it
        #: again, and NOTHING downstream of that press moves, chrome included. The control panel's
        #: mark is stale for the same reason one window along.
        #:
        #: So the halves are not cleanly separable in the direction this probe first assumed, and
        #: that is worth more than a tidy subset: a switch whose LABEL is a program's reading
        #: depends on the signal even though its effect does not.
        "moves": ("anOpenProgramRepaints",
                  "theTrayLabelNamesTheOtherScheme",
                  "theTrayRowWroteTheSetting", "theTrayRowMovesAProgram",
                  "theTrayRowMovesTheChrome",
                  "theControlPanelMovesAProgram", "theControlPanelMovesTheChrome"),
        "why": "the setting is written and no process is signalled: the chrome still polls and "
               "follows a change, but no open program hears one — and the tray's own LABEL is a "
               "program's reading, so the switch offers the scheme already in force",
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
    /* THE PAGE'S OWN LIVE READING OF THE FILE, and the clauses about what the file says read THIS
     * and not a side channel. `watchScheme` polls `scheme-read` once a second — the one verb the
     * chrome uses — so a clause here is reading exactly what decides the chrome's colours. A probe
     * that posted its own `scheme-read` would be a second reader that can disagree with the one
     * under test, and would need a kernel handle the page does not publish. */
    watch: (() => {
      const w = (globalThis.INDEX || {}).schemeWatch
      if (!w) return null
      const st = w.state || {}
      return { polls: w.polls, reskins: w.reskins, failures: w.failures,
               scheme: st.scheme, fromFile: st.fromFile, why: st.why || '' }
    })(),
    boot: (globalThis.INDEX || {}).scheme || null,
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
    """What the file says, as the CHROME currently reads it: `{scheme, fromFile, why}`.

    OFF `watchScheme`'S OWN STATE AND NOT OFF A SECOND `scheme-read`. The poll is the chrome's one
    route to this fact, so reading it is reading what decides the frames' colours; a probe issuing
    its own verb would be a second reader that can disagree with the one under test, and `expect`
    splices from a shared queue, so the two would race for one reply.

    THE POLL IS 1 s, SO A CLAUSE MUST WAIT FOR IT. That is a real cost of this instrument and it is
    stated rather than hidden: every `time.sleep` below is sized for the poll and not for the signal.
    """
    got = page.evaluate(CHROME)
    if not isinstance(got, dict) or got.get("error"):
        return {"error": (got or {}).get("error", "no chrome reading")}
    w = got.get("watch")
    return w if isinstance(w, dict) else {"error": "the chrome is not watching the setting"}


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
               isinstance(chrome0_boot := page.evaluate(CHROME), dict)
               and isinstance(chrome0_boot.get("boot"), dict)
               and isinstance(chrome0_boot["boot"].get("scheme"), int)
               and isinstance(chrome0_boot["boot"].get("path"), str)
               and chrome0_boot["boot"]["path"].endswith("/.config/color-scheme"))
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
            chrome1, fills1, took = wait_both(page, body_bgs(chrome0), prog0.get("fills"), "editor")
            out["readings"]["promptTook"] = took

            after_file = scheme_file(page)
            out["readings"]["schemeAfterPrompt"] = after_file
            ok("thePromptWroteTheSetting",
               isinstance(after_file, dict) and after_file.get("scheme") == 1
               and after_file.get("fromFile") is True)

            out["readings"]["editorDark"] = {"fills": fills1}
            ok("anOpenProgramRepaints", took["progS"] is not None)

            out["readings"]["chromeAfterPrompt"] = chrome1
            ok("theChromeFollowsThePrompt", took["chromeS"] is not None)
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
                    before_tray = (body_bgs(chrome1), fills1)
                    M26.click(page, row["x"], row["y"])
                    chrome2, fills2, took2 = wait_both(page, before_tray[0], before_tray[1],
                                                       "editor")
                    out["readings"]["trayTook"] = took2
                    tray_file = scheme_file(page)
                    out["readings"]["schemeAfterTray"] = tray_file
                    ok("theTrayRowWroteTheSetting",
                       isinstance(tray_file, dict) and tray_file.get("scheme") == 2)
                    out["readings"]["chromeAfterTray"] = chrome2
                    ok("theTrayRowMovesTheChrome", took2["chromeS"] is not None)
                    out["readings"]["editorAfterTray"] = {"fills": fills2}
                    ok("theTrayRowMovesAProgram", took2["progS"] is not None)
                    chrome1, fills1 = chrome2, fills2

            # ---- switch three: the control panel -----------------------------------------------
            back = M26.focus_prompt(page)
            if not back.get("error"):
                M26.typed(page, "control &", want=10.0)
                time.sleep(2.5)
            panel = surface_of(page, "control")
            out["readings"]["panel"] = panel
            ok("theControlPanelOpens", not panel.get("error") and panel.get("ops", 0) > 0)
            if not panel.get("error"):
                # `await_promise` BECAUSE `PANEL_ROW` IS ASYNC: it `import()`s the
                # program's own metrics. Without it `evaluate` hands back the Promise
                # object, which is a dict with neither `error` nor `x` — a reading that
                # passes every guard and then crashes on the press.
                box = page.evaluate(PANEL_ROW, await_promise=True)
                out["readings"]["panelRow"] = box
                ok("theControlPanelOffersThreeChoices",
                   isinstance(box, dict) and box.get("choices") == 3)
                # A READING THAT CARRIES NO POINT IS NOT A READING. Guarding on `error`
                # alone let a Promise object through once; `x` is what the press needs.
                # RAISED BEFORE IT IS PRESSED, and then re-asked. `theControlPanelOpens` held while
                # every press went to the editor cascaded over it, which is a working-looking panel
                # with a dead button — exactly the defect this probe is for, pointed the wrong way.
                if isinstance(box, dict) and box.get("onPanel") is False and box.get("capX", -1) > 0:
                    M26.click(page, box["capX"], box["capY"])
                    M26.settle(page, 400)
                    box = page.evaluate(PANEL_ROW, await_promise=True)
                    out["readings"]["panelRowRaised"] = box
                ok("theRowThePressAimsAtIsThePanels", bool(box.get("onPanel")))
                if isinstance(box, dict) and "x" in box and box.get("onPanel"):
                    before_panel = (body_bgs(chrome1), fills1)
                    M26.click(page, box["x"], box["y"])
                    chrome3, fills3, took3 = wait_both(page, before_panel[0], before_panel[1],
                                                       "editor")
                    out["readings"]["panelTook"] = took3
                    panel_file = scheme_file(page)
                    out["readings"]["schemeAfterPanel"] = panel_file
                    ok("theControlPanelWroteTheSetting",
                       isinstance(panel_file, dict) and panel_file.get("scheme") == 1)
                    ok("theControlPanelMovesTheChrome", took3["chromeS"] is not None)
                    out["readings"]["editorAfterPanel"] = {"fills": fills3}
                    ok("theControlPanelMovesAProgram", took3["progS"] is not None)
    finally:
        httpd.shutdown()
    return out


def body_bgs(chrome: dict) -> dict:
    """Every window body's background, keyed by the program that owns it.

    STRINGS AND NOT THE RAW READING. A control that compares an object-valued reading with `!=`
    differs by identity on every run and reports its subject as moved in every world, including a
    correct one — CLAUDE.md §Verification's sixth species.
    """
    if not isinstance(chrome, dict) or chrome.get("error"):
        return {}
    return {r["prog"]: r["bg"] for r in chrome.get("rows", [])}


#: HOW LONG A SWITCH IS GIVEN TO REACH BOTH HALVES, and why it is a BOUND and not a sleep. Measured
#: in Firefox at dpr 1: the program half lands in 0.00-0.25 s (the signal) and the chrome's in
#: 0.51-1.02 s (the 1 s poll), so the two do not arrive in a fixed order and a flat sleep read one of
#: them mid-flight. A clause that fails here failed because nothing moved in 12 s.
SWITCH_WAIT_S = 12.0


def wait_both(page, before_bodies: dict, before_fills, prog: str,
              bound: float = SWITCH_WAIT_S) -> tuple:
    """Poll until BOTH the chrome and `prog`'s interior have re-coloured, or the bound passes.

    Returns `(chrome, fills, {"chromeS": .., "progS": ..})`, each latency being when that half was
    FIRST seen moved or `None` for one that never did. Latched on first sighting: a program repaints
    and may repaint again, so a figure taken at the end is the slower half's twice.
    """
    started = time.time()
    chrome_s = None
    prog_s = None
    chrome = page.evaluate(CHROME)
    fills = surface_of(page, prog).get("fills")
    while True:
        if chrome_s is None and chrome_moved(before_bodies, body_bgs(chrome)):
            chrome_s = round(time.time() - started, 2)
        if prog_s is None and fills is not None and fills != before_fills:
            prog_s = round(time.time() - started, 2)
        if (chrome_s is not None and prog_s is not None) or time.time() - started >= bound:
            break
        time.sleep(0.25)
        chrome = page.evaluate(CHROME)
        fills = surface_of(page, prog).get("fills")
    return chrome, fills, {"chromeS": chrome_s, "progS": prog_s}


def chrome_moved(before: dict, after: dict) -> bool:
    """Whether the chrome RE-COLOURED, over the windows BOTH readings have.

    THE INTERSECTION AND NOT THE WHOLE SET, AND A CONTROL FOUND THIS. The first version compared the
    two readings outright, and an editor opened between them — so the set gained a member and the
    comparison was true however the colours fell. Under `--control no-chrome-watch`, where the
    re-skin is deleted, the clause still HELD: a check that reports success while its subject is
    removed is measuring the window count, which is the "attached to nothing" species.

    IT ALSO REFUSES AN EMPTY OVERLAP, because two readings with no program in common say nothing
    about colour and must not read as "it moved".
    """
    shared = set(before) & set(after)
    if not shared:
        return False
    return any(before[p] != after[p] for p in shared)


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
  const x = Math.round(rect.x + box.x + box.w / 2)
  const y = Math.round(rect.y + box.y + box.h / 2)
  /* WHAT IS ACTUALLY AT THAT POINT. The kernel CASCADES a window that asks for the default origin
   * (`WinMgr.#cascade`), so a panel opened after an editor can sit UNDER it at the same coordinates
   * — and a press would then be delivered to the editor with nothing anywhere saying so. This is
   * the m37 hazard one window along, and a harness must fail when it is not reading what it was
   * pointed at. The caption is reported too, so the caller can raise the window and ask again. */
  const hit = document.elementFromPoint(x, y)
  const cap = entry.win.el.querySelector('.window-caption, .caption')
  const capRect = cap ? cap.getBoundingClientRect() : null
  return {
    choices: m.choices.length, row: n, x, y,
    onPanel: !!(hit && entry.win.bodyEl.contains(hit)),
    hit: hit ? String(hit.className || hit.tagName) : 'nothing',
    capX: capRect ? Math.round(capRect.x + capRect.width / 2) : -1,
    capY: capRect ? Math.round(capRect.y + capRect.height / 2) : -1,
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
    # THE READINGS ARE PRINTED IN FULL WHEN SOMETHING FAILED, and truncated otherwise. A harness
    # that truncates its evidence at a fixed width makes the failing case the one it says least
    # about — which is backwards, and cost a diagnosis run.
    blob = json.dumps(out["readings"], default=str, indent=1, sort_keys=True)
    anyfail = any(not v for v in out["clauses"].values()) or out["notes"]
    print(f"\nreadings: {blob if anyfail else blob[:2000]}")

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
