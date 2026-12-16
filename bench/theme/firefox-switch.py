#!/usr/bin/env python3
"""CAN A READER CHANGE THE THEME IN FIREFOX, AND DOES THE WHOLE SCREEN FOLLOW?

    python3 bench/theme/firefox-switch.py            # the gate
    python3 bench/theme/firefox-switch.py --headed   # ...in a window you can watch
    python3 bench/theme/firefox-switch.py --prove-failure

WHY A SECOND ENGINE FOR THIS ONE. The Chrome probe beside it (`bench/theme/switch.py`) drives at
dpr 2 and this drives at dpr 1, which is the ratio Firefox renders at here -- and that difference
has cost five milestones in this repository, including a blur band placed at a constant pixel
offset and a `413 windows` figure that is dpr-2 only. Every geometry here is derived from a
MEASURED rect for that reason: a geometry derived from a constant does not survive a second engine.

THE SUBJECT IS NARROWER THAN THE CHROME PROBE'S, DELIBERATELY. That one owns the two mechanisms and
their controls; this one asks the reader's question -- can the theme be changed, from each of the
three switches, and does both the chrome and an open program's interior follow. It re-asks the
clauses that depend on an ENGINE: a computed style, a real press landing on a surface, and a tray
element's measured box.

IT READS THE SAME TWO INSTRUMENTS. The chrome off `getComputedStyle` of a real window body, and a
program's interior off `Surface.report().rects`' own `rgba` -- `runs` carries no colour. A screenshot
would not do: a frame that was re-skinned and one that was not are the same picture when the colours
happen to match, which is the defect rather than the proof.
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent.parent
sys.path.insert(0, str(REPO / "scripts"))

import bidi   # noqa: E402
import serve  # noqa: E402

#: The page's own phase, plus the two colour readings, in one round trip. ONE EVALUATE AND NOT THREE,
#: because the chrome and a program must be read at the SAME moment: a poll fires once a second and
#: three separate reads can straddle it, which reads as half the screen following and half not.
STATE = """JSON.stringify((() => {
  const I = globalThis.INDEX || {}
  const host = I.host
  const out = { phase: String(I.phase || ''), state: String(I.state || ''),
                why: String(I.why || '').slice(0, 300), bodies: {}, surfaces: {}, tray: [] }
  if (!host) return out
  for (const [, e] of host.frames) {
    const prog = String(e.prog || '').replace(/^.*\\//, '')
    const body = e.win && e.win.bodyEl
    if (body) out.bodies[prog] = getComputedStyle(body).backgroundColor
    if (e.surface) {
      const r = e.surface.report()
      out.surfaces[prog] = [...new Set(r.rects.map((q) => q.rgba))].sort().join(',')
    }
  }
  out.tray = [...document.querySelectorAll('[data-tray-icon]')].map((el) => {
    const r = el.getBoundingClientRect()
    return { title: el.title || '', cx: Math.round(r.left + r.width / 2),
             cy: Math.round(r.top + r.height / 2) }
  })
  const w = I.schemeWatch
  out.watch = w ? { polls: w.polls, reskins: w.reskins, failures: w.failures,
                    scheme: (w.state || {}).scheme } : null
  out.worn = I.schemeWorn || null
  return out
})())"""

#: The `Dark` row's centre in VIEWPORT px, through the program's own `CONTROL_METRICS` and the
#: window's own measured rect. It also reports what is actually at that point: the kernel CASCADES a
#: window that asks for the default origin, so a panel opened after an editor can sit under it and a
#: press would go to the editor with nothing saying so.
PANEL_ROW = """(async () => {
  const host = globalThis.INDEX && globalThis.INDEX.host
  if (!host) return JSON.stringify({ error: 'no host' })
  let entry = null
  for (const [, e] of host.frames) if (String(e.prog || '').includes('control')) entry = e
  if (!entry) return JSON.stringify({ error: 'no control window' })
  const m = (await import('/src/bin/control.mjs')).CONTROL_METRICS
  const n = m.choices.indexOf('Dark')
  if (n < 0) return JSON.stringify({ error: 'no Dark row' })
  const box = m.rowBox(n)
  const rect = entry.win.bodyEl.getBoundingClientRect()
  const x = Math.round(rect.x + box.x + box.w / 2)
  const y = Math.round(rect.y + box.y + box.h / 2)
  const hit = document.elementFromPoint(x, y)
  const cap = entry.win.el.querySelector('.window-caption, .caption')
  const cr = cap ? cap.getBoundingClientRect() : null
  return JSON.stringify({
    choices: m.choices.length, x, y,
    onPanel: !!(hit && entry.win.bodyEl.contains(hit)),
    capX: cr ? Math.round(cr.x + cr.width / 2) : -1,
    capY: cr ? Math.round(cr.y + cr.height / 2) : -1,
  })
})()"""

#: The terminal's own text, for typing at a real prompt.
SCREEN = """(() => { const el = document.querySelector('.terminal')
  return el ? el.textContent : '' })()"""

#: The prompt's centre, measured. Pressing it is what gives the shell the keyboard.
PROMPT = """JSON.stringify((() => {
  const el = document.querySelector('.terminal')
  if (!el) return { error: 'no terminal' }
  const r = el.getBoundingClientRect()
  return { cx: Math.round(r.left + r.width / 2), cy: Math.round(r.bottom - 24) }
})())"""


def state(ff) -> dict:
    # `bidi.evaluate` ALREADY PARSES a `JSON.stringify` result, so there is no second
    # `json.loads` here — `bench/m14-shell/firefox-drive.py` indexes it directly too.
    return ff.evaluate(STATE)


def wait_live(ff, secs: float = 150.0) -> dict:
    deadline = time.time() + secs
    st: dict = {}
    while time.time() < deadline:
        st = state(ff)
        if st.get("phase") == "live":
            return st
        time.sleep(0.5)
    return st


def typed(ff, line: str, want: float = 12.0) -> str:
    """Type `line` at the real prompt and return what the terminal gained.

    WAITS FOR THE PROMPT AND NOT FOR A TIMER, which is `bench/m14-shell/coreutils.py`'s rule: a
    command slower than a guess has its output read as the next command's.
    """
    before = len(ff.evaluate(SCREEN) or "")
    for ch in line:
        ff.press(ch)
    ff.press("Enter")
    out = ""
    deadline = time.time() + want
    while time.time() < deadline:
        time.sleep(0.2)
        screen = ff.evaluate(SCREEN) or ""
        out = screen[before:]
        if out.rstrip().endswith("$") and len(out.strip()) > len(line):
            break
    return out


#: HOW LONG A SWITCH IS GIVEN TO REACH BOTH HALVES, in seconds, and WHY IT IS A BOUND AND NOT A
#: SLEEP. The three switches have different chain lengths: the prompt's `color-scheme` is started by
#: a shell that is already running, while the tray row and the control panel SPAWN it, which adds a
#: program fetch; and the chrome's half is a 1 s poll on top of whichever. A fixed 3 s covered the
#: prompt every time and the panel most of the time -- one run in three came back with
#: `theControlPanelMovesAProgram` red over a panel that was working, which is a flake manufactured by
#: the instrument. So the wait is on the CONDITION and the elapsed time is REPORTED: a clause that
#: fails here failed because nothing moved in 12 s, not because a guess was short.
SWITCH_WAIT_S = 12.0


def wait_both(ff, before: dict, bound: float = SWITCH_WAIT_S) -> tuple:
    """Poll until BOTH halves have re-coloured against `before`, or the bound passes.

    Returns `(state, {"chromeS": .., "progS": ..}, chromeMoved, progMoved)`, each latency being when
    that half was FIRST seen moved or `None` for one that never did.

    BOTH AND NOT THE CHROME ALONE, WHICH IS THE MEASUREMENT. The two halves do not arrive in a fixed
    order: the chrome reads the FILE on a 1 s poll while a program must be scheduled, wake from
    `poll`, re-read and draw -- so the chrome can observe a change before any program has acted on
    it. Waiting on the chrome and then reading the program off the same state scored a working panel
    red once in three runs, and the latencies say why rather than suggesting a longer sleep: the
    panel's chrome moved in 0.51 s, which is FASTER than the prompt's 0.76 s, so a bigger timer was
    never the answer.

    EACH HALF IS LATCHED THE FIRST TIME IT MOVES. A program repaints and may then repaint again, so
    a loop re-testing both against `before` on every pass is right, but the TIME must be the first
    sighting or the figure is the slower half's twice.
    """
    started = time.time()
    chrome_s = None
    prog_s = None
    st = state(ff)
    while True:
        if chrome_s is None and moved(before.get("bodies", {}), st.get("bodies", {})):
            chrome_s = round(time.time() - started, 2)
        if prog_s is None and moved(before.get("surfaces", {}), st.get("surfaces", {})):
            prog_s = round(time.time() - started, 2)
        if chrome_s is not None and prog_s is not None:
            break
        if time.time() - started >= bound:
            break
        time.sleep(0.25)
        st = state(ff)
    return st, {"chromeS": chrome_s, "progS": prog_s}, chrome_s is not None, prog_s is not None


def moved(before: dict, after: dict) -> bool:
    """Whether a reading re-coloured, over the keys BOTH readings have.

    THE INTERSECTION AND NOT THE WHOLE MAP, which the Chrome probe's own control found: a window
    opened between two readings makes the maps differ however the colours fall, so a clause over the
    union is measuring the window count. An empty overlap answers False -- two readings with nothing
    in common say nothing about colour.
    """
    shared = set(before) & set(after)
    if not shared:
        return False
    return any(before[k] != after[k] for k in shared)


def run(headed: bool, url: str) -> tuple[dict, dict]:
    clauses: dict = {}
    readings: dict = {}
    with bidi.Firefox(headless=not headed, width=1560, height=1010) as ff:
        ff.navigate(url)
        st = wait_live(ff)
        readings["boot"] = {k: st.get(k) for k in ("phase", "state", "why", "worn", "watch")}
        if st.get("phase") != "live":
            clauses["theDesktopCameUp"] = False
            return clauses, readings
        clauses["theDesktopCameUp"] = True
        time.sleep(1.5)
        st = state(ff)
        clauses["theChromeWoreTheSchemeBeforeAnyWindow"] = bool(
            isinstance(st.get("worn"), dict) and st["worn"].get("sheets", 0) >= 1)
        clauses["aReaderWhoNeverChoseGetsLight"] = bool(
            isinstance(st.get("watch"), dict) and st["watch"].get("scheme") == 2)

        pr = ff.evaluate(PROMPT)
        if pr.get("error"):
            readings["promptError"] = pr
            return clauses, readings
        ff.click(pr["cx"], pr["cy"])
        time.sleep(0.4)
        typed(ff, "editor /tmp/ff.txt &")
        time.sleep(2.5)
        before = state(ff)
        readings["light"] = {"bodies": before["bodies"], "surfaces": before["surfaces"]}

        # ---- switch one: the prompt ------------------------------------------------------------
        # THE EDITOR OPENS FOCUSED AND TAKES THE KEYBOARD, so the prompt is reclaimed first.
        ff.click(pr["cx"], pr["cy"])
        time.sleep(0.4)
        readings["promptSaid"] = typed(ff, "color-scheme dark").strip()[-160:]
        # THE CHROME IS THE SLOWER HALF (a 1 s poll against an immediate signal), so it is the one
        # waited on; the program's half is then read off the SAME state and cannot be mid-flight.
        after, took, chrome_ok, prog_ok = wait_both(ff, before)
        readings["promptTook"] = took
        readings["dark"] = {"bodies": after["bodies"], "surfaces": after["surfaces"]}
        clauses["thePromptMovesTheChrome"] = chrome_ok
        clauses["thePromptMovesAProgram"] = prog_ok
        clauses["theChromesPollIsRunning"] = bool(
            isinstance(after.get("watch"), dict) and after["watch"]["polls"] >= 1
            and after["watch"]["failures"] == 0)

        # ---- switch two: the tray --------------------------------------------------------------
        row = next((q for q in after["tray"] if "theme" in (q["title"] or "").lower()), None)
        readings["tray"] = after["tray"]
        clauses["theTrayCarriesASchemeRow"] = row is not None
        if row:
            clauses["theTrayLabelNamesTheOtherScheme"] = "Light theme" in row["title"]
            ff.click(row["cx"], row["cy"])
            back, took, chrome_ok, prog_ok = wait_both(ff, after)
            readings["trayTook"] = took
            readings["afterTray"] = {"bodies": back["bodies"], "surfaces": back["surfaces"]}
            clauses["theTrayRowMovesTheChrome"] = chrome_ok
            clauses["theTrayRowMovesAProgram"] = prog_ok
            after = back

        # ---- switch three: the control panel ---------------------------------------------------
        ff.click(pr["cx"], pr["cy"])
        time.sleep(0.4)
        typed(ff, "control &")
        time.sleep(3.0)
        box = ff.evaluate(PANEL_ROW)
        readings["panelRow"] = box
        clauses["theControlPanelOpens"] = not box.get("error")
        if not box.get("error"):
            clauses["theControlPanelOffersThreeChoices"] = box.get("choices") == 3
            if box.get("onPanel") is False and box.get("capX", -1) > 0:
                ff.click(box["capX"], box["capY"])
                time.sleep(0.6)
                box = ff.evaluate(PANEL_ROW)
                readings["panelRowRaised"] = box
            clauses["theRowThePressAimsAtIsThePanels"] = bool(box.get("onPanel"))
            if box.get("onPanel"):
                ff.click(box["x"], box["y"])
                last, took, chrome_ok, prog_ok = wait_both(ff, after)
                readings["panelTook"] = took
                readings["afterPanel"] = {"bodies": last["bodies"],
                                          "surfaces": last["surfaces"]}
                clauses["theControlPanelMovesTheChrome"] = chrome_ok
                clauses["theControlPanelMovesAProgram"] = prog_ok
    return clauses, readings


#: THE TWO MECHANISMS, BROKEN ON DISK FOR THE DURATION OF A PROOF AND REVERTED IN A `finally`.
#:
#: PATCHED ON DISK AND NOT SERVED FROM MEMORY, because `scripts/serve.py`'s handler reads the file
#: per request and `scripts/bidi.py` has no override hook -- this is `scripts/check_modules.py
#: --prove-failure`'s approach, in a git worktree, so a crash leaves a one-line `git diff`.
#:
#: WRITING A BAD WORD INTO THE SETTING WAS THE FIRST PROOF WORLD AND IT PROVED NOTHING: every switch
#: below then WRITES the setting, so a typo seeded beforehand is overwritten by the first press and
#: all seven clauses held. A proof must break the thing the clause is about, which here is the
#: DELIVERY and not the stored value.
PROOF_PATCHES = (
    # No process is signalled: no open program hears a change, and the tray's label -- which is
    # `src/bin/desktop.mjs`' own reading -- freezes at the scheme already in force.
    ("src/bin/color-scheme.mjs", "  if (!signal) {", "  if (true) {"),
    # The page polls and never re-skins: the frames keep the colours they booted in.
    ("www/shell.mjs", "        wearScheme(next, doc);", "        void doc;"),
)


#: WHAT `--prove-failure` MUST MOVE. Declared, so a proof that merely produced failures does not
#: count: a control satisfied by any failure verifies nothing.
PROOF_MOVES = (
    "thePromptMovesTheChrome", "thePromptMovesAProgram",
    "theTrayRowMovesTheChrome", "theTrayRowMovesAProgram",
    "theControlPanelMovesTheChrome", "theControlPanelMovesAProgram",
    "theTrayLabelNamesTheOtherScheme",
)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--url", default="", help="an already-running server; otherwise one is bound")
    ap.add_argument("--prove-failure", action="store_true",
                    help="remove the signal and the chrome's re-skin (patched on disk, "
                         "reverted after); every clause about a switch MOVING something MUST then "
                         "fire. Exits 0 when the proof SUCCEEDED.")
    args = ap.parse_args(argv)

    httpd = None
    url = args.url
    if not url:
        os.chdir(REPO)
        httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        url = "http://127.0.0.1:%d/www/" % httpd.server_address[1]
    print("url      %s" % url)

    saved: list[tuple[pathlib.Path, str]] = []
    try:
        if args.prove_failure:
            for rel, find, into in PROOF_PATCHES:
                f = REPO / rel
                text = f.read_text()
                n = text.count(find)
                if n != 1:
                    print("FATAL: the proof's needle appears %d time(s) in %s, expected 1. It "
                          "would patch %s." % (n, rel, "nothing" if n == 0 else "too much"))
                    return 4
                saved.append((f, text))
                f.write_text(text.replace(find, into, 1))
            print("proof    patched %s" % ", ".join(r for r, _f, _i in PROOF_PATCHES))
        clauses, readings = run(args.headed, url)
    finally:
        for f, text in saved:
            f.write_text(text)
        if httpd:
            httpd.shutdown()

    for k in sorted(clauses):
        print("  [%s] %s" % ("ok  " if clauses[k] else "FAIL", k))
    print("\nreadings: %s" % json.dumps(readings, indent=1, sort_keys=True))
    failed = sorted(k for k, v in clauses.items() if not v)

    if args.prove_failure:
        reached = set(PROOF_MOVES) & set(clauses)
        if reached != set(PROOF_MOVES):
            print("\nFATAL: the proof declares %s, which this run never scored."
                  % sorted(set(PROOF_MOVES) - reached))
            return 4
        held = sorted(set(PROOF_MOVES) - set(failed))
        if held:
            print("\nFAIL: these were declared moved and HELD: %s" % held)
            return 1
        print("\nok — the proof fired: with the signal and the re-skin both removed, every "
              "clause about a switch MOVING something failed")
        return 0

    print("\n%d of %d clause(s) held" % (len(clauses) - len(failed), len(clauses)))
    if failed:
        print("FAIL: %s" % failed)
        return 1
    print("ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
