#!/usr/bin/env python3
"""DOES THE SCREEN SAVER COME UP IN FIREFOX, AND DOES A REAL KEY TAKE IT DOWN?

    python3 bench/m38-screensaver/firefox-saver.py            # the gate
    python3 bench/m38-screensaver/firefox-saver.py --headed   # ...in a window you can watch
    python3 bench/m38-screensaver/firefox-saver.py --prove-failure

Run `pkill -9 -f "showup-firefox-"` on its OWN LINE first, never in a compound command: `pkill -f`
matches the whole command line, so a compound containing the word kills the shell running it.

WHY A SECOND ENGINE FOR THIS ONE, beyond the standing rule. Two of the four defects
`www/m38.html` found are ENGINE-SHAPED. The saver's layer is a `z-index` comparison between a
stylesheet rule and an inline style, and which wins is a cascade question; its geometry comes from a
measured rect at a ratio Firefox renders at 1 and Chrome at 2, which is the exact shape of the blur
band placed at a constant pixel offset that cost this repository a milestone. Every number here is
derived from a measured rect for that reason.

THE ONE THING ONLY THIS RIG CAN DO IS THE TRUSTED KEY. `www/m38.html` dispatches a synthetic
`KeyboardEvent`, so it proves the route from `WinHost` inwards and says nothing about the route from
a keyboard -- and dismissal is the whole point of a screen saver. `input.performActions` delivers an
event carrying `isTrusted === true`, verified by `scripts/bidi.py`'s own self-test, so a saver taken
down here was taken down by a key the way a reader's would be. `bench/m37-doom/firefox-doom.py`
makes the same division for the same reason.

THE KEY IS AIMED AT THE TERMINAL AND NEVER AT THE SAVER, which is the design under test rather than
a convenience. A click lands on the saver because the saver covers everything, so any window would
receive it; a key goes to the FOCUSED window, which is whatever the reader was last typing in. A
saver that comes down for a key aimed elsewhere can only have come down because `/proc/idle` fell,
which is the claim the whole milestone rests on.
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

#: `WROLE_SCREENSAVER`. Read out of the ABI at run time and not spelled here, which is constraint
#: 380's rule: a number this rig uses to FIND something must come from the thing it names, or a
#: renumbered role would make the search return nothing — and "no saver was found" is exactly what a
#: saver that never came up looks like.
ROLE = """(async () => {
  const m = await import('/src/abi.mjs')
  return m.WROLE_SCREENSAVER | 0
})()"""

#: Everything about the saver, the desktop and the chrome, in ONE round trip. One evaluate and not
#: four, because a saver can be dismissed between two of them and a half-read state reads as a
#: layering defect.
STATE = """JSON.stringify((() => {
  const IDX = globalThis.INDEX || {}
  const host = IDX.host
  const out = { phase: String(IDX.phase || ''), state: String(IDX.state || ''),
                saver: null, ordinary: null, strip: -1, work: null, desktopH: -1,
                taskbarZ: -1, windows: 0 }
  if (!host) return out
  const z = (el) => {
    if (!el) return -1
    const v = getComputedStyle(el).zIndex
    return v === 'auto' || v === '' ? 0 : Number(v)
  }
  const bar = document.querySelector('.taskbar')
  out.taskbarZ = z(bar)
  out.barPresent = Boolean(bar)
  const wa = host.workArea ? host.workArea() : null
  out.work = wa ? { x: wa.x, y: wa.y, w: wa.w, h: wa.h } : null
  const deck = document.querySelector('.aero-desktop')
  out.desktopH = deck ? deck.clientHeight : -1
  if (wa) out.strip = out.desktopH - wa.h
  for (const [, e] of host.frames) {
    out.windows += 1
    const el = e.win && e.win.el
    const d = el ? el.dataset : {}
    const row = { id: e.id, role: e.role | 0, z: z(el),
                  x: Number(d.x), y: Number(d.y), w: Number(d.w), h: Number(d.h),
                  lines: 0, batches: 0, surfaceW: 0, surfaceH: 0 }
    if (e.surface && typeof e.surface.report === 'function') {
      const r = e.surface.report()
      row.lines = Array.isArray(r.lines) ? r.lines.length : 0
      row.batches = r.batches | 0
      row.surfaceW = r.w | 0
      row.surfaceH = r.h | 0
    }
    if ((e.role | 0) === SAVER_ROLE) out.saver = row
    else if ((e.role | 0) === 0 && e.surface) out.ordinary = row
  }
  return out
})())"""

#: The terminal's own text, for typing at a real prompt.
SCREEN = """(() => { const el = document.querySelector('.terminal')
  return el ? el.textContent : '' })()"""

#: The prompt's centre, MEASURED. Pressing it is what gives the shell the keyboard.
PROMPT = """JSON.stringify((() => {
  const el = document.querySelector('.terminal')
  if (!el) return { error: 'no terminal' }
  const r = el.getBoundingClientRect()
  return { cx: Math.round(r.left + r.width / 2), cy: Math.round(r.bottom - 24) }
})())"""


def state(ff, role: int) -> dict:
    # `bidi.evaluate` already parses a `JSON.stringify` result, so there is no second `json.loads`.
    return ff.evaluate(STATE.replace("SAVER_ROLE", str(role)))


def wait_live(ff, secs: float = 150.0) -> dict:
    deadline = time.time() + secs
    st: dict = {}
    while time.time() < deadline:
        st = ff.evaluate("JSON.stringify({phase: String((globalThis.INDEX||{}).phase||''), "
                         "state: String((globalThis.INDEX||{}).state||'')})")
        if st.get("state") == "done":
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
        if out.rstrip().endswith("$"):
            break
    return out


def wait_for(ff, role: int, pred, secs: float) -> tuple[dict, float]:
    """Poll `state` until `pred` holds. Returns the state and the seconds it took, or -1.0.

    BOUNDED AND LATCHED rather than slept on, which is `bench/theme/switch.py`'s measured reason: a
    fixed timer reads one half mid-flight and scores a working system red once in three.
    """
    t0 = time.time()
    st = state(ff, role)
    while time.time() - t0 < secs:
        if pred(st):
            return st, round(time.time() - t0, 2)
        time.sleep(0.25)
        st = state(ff, role)
    return st, -1.0


def run(headed: bool, url: str) -> tuple[dict, dict]:
    clauses: dict[str, bool] = {}
    readings: dict = {}
    with bidi.Firefox(headless=not headed) as ff:
        ff.set_dpr(1.0)
        ff.navigate(url)
        live = wait_live(ff)
        readings["boot"] = live
        clauses["theDesktopComesUpInFirefox"] = live.get("state") == "done"
        if live.get("state") != "done":
            return clauses, readings

        role = ff.evaluate(ROLE)
        readings["role"] = role
        # A role read as 0 would make the search match every ordinary window, which is worse than
        # matching none: every clause below would be scored against a terminal.
        clauses["theAbiPublishesTheSaverRole"] = isinstance(role, int) and role > 0
        if not clauses["theAbiPublishesTheSaverRole"]:
            return clauses, readings

        pr = ff.evaluate(PROMPT)
        readings["prompt"] = pr
        if pr.get("error"):
            clauses["thereIsAPromptToTypeAt"] = False
            return clauses, readings
        clauses["thereIsAPromptToTypeAt"] = True
        ff.click(pr["cx"], pr["cy"])
        time.sleep(0.4)
        # `files` gives the desktop an ORDINARY, SURFACED window to aim the key at. A terminal would
        # do for the typing but its keydown listener is on the widget's own `pre`, and this rig
        # aims at a measured rect — so one surfaced window keeps the target single.
        typed(ff, "files &")
        time.sleep(2.0)
        # the prompt is reclaimed, which is `bench/theme/firefox-switch.py`'s measured note: a
        # program that opens its own window takes the keyboard, so the NEXT line is typed into it.
        # Without this the `screensaver` line went to the file manager, which read the letters as
        # its own keys and answered `files: no row is focused` — and every clause about a saver then
        # failed over a saver that had never been asked for.
        ff.click(pr["cx"], pr["cy"])
        time.sleep(0.4)

        # `-n` blanks at once, which is the program's own Preview flag. The default timeout is
        # twenty seconds and was X11's 600 s when this rig was written; either way a rig that sits
        # still waiting for it is a rig nobody runs. `-n` changes when the saver STARTS and nothing
        # about how it ends, so the dismissal below is still the real path.
        #
        # `-w 0` TURNS OFF THE WAKE GRACE, AND WITHOUT IT THIS RIG GOES RED OVER A WORKING SAVER.
        # The default grace is one second during which a press is FORGIVEN rather than queued
        # (constraint 471), and the key below is pressed as soon as two batches have been drawn --
        # about 100 ms after the blank at FRAME_MS = 50, plus one poll gap and one BiDi round trip.
        # The press would be forgiven, nothing else ever presses, and `aTrustedKeyTakesTheSaverDown`
        # would fail after a 15 s wait on a saver behaving exactly as designed. The grace's own gate
        # is `bench/m38-screensaver/timings.mjs`, which drives both edges over an injected clock;
        # this rig's subject is the route from a real keyboard, which it is the only one that has.
        readings["said"] = typed(ff, "screensaver -n -w 0 -c 120000 -s 20381 &").strip()[-200:]
        up, took = wait_for(
            ff, role,
            lambda s: bool(s.get("saver")) and (s["saver"]["lines"] or 0) > 0
            and (s["saver"]["batches"] or 0) >= 2,
            30.0)
        readings["blankTook"] = took
        readings["up"] = up
        saver = up.get("saver") or {}
        clauses["aWindowTakesTheSaverRole"] = bool(up.get("saver"))
        clauses["andItDrawsLines"] = (saver.get("lines") or 0) > 0
        clauses["andItRepaints"] = (saver.get("batches") or 0) >= 2

        work = up.get("work") or {}
        # A relation between two measured readings and never A CONSTANT. Firefox renders at dpr 1
        # here and Chrome at 2, and a clause spelling a pixel height would be right in one engine.
        clauses["theShellReservedAStrip"] = (up.get("strip") or 0) > 0
        clauses["theSaverCoversTheWholeDesktopAndNotTheWorkArea"] = bool(
            saver and work and saver.get("h", 0) > work.get("h", 0)
            and saver.get("y", 1) <= work.get("y", 0))
        # The cascade question a second engine is actually for: a stylesheet rule and an inline
        # style, and which wins.
        clauses["theSaverPaintsAboveTheTaskbar"] = bool(
            saver and (up.get("taskbarZ") or 0) > 0
            and saver.get("z", -1) > up["taskbarZ"])
        clauses["theTaskbarIsStillInTheDocument"] = bool(up.get("barPresent"))

        # ---- the trusted key -------------------------------------------------------------------
        other = up.get("ordinary")
        readings["aimedAt"] = other
        clauses["thereIsAnotherWindowToAimAKeyAt"] = bool(other)
        if other:
            # The key goes where the focus already is, which is the terminal, and that is the
            # reader's own case rather than a shortcut: the last thing typed at was the prompt, so
            # the keyboard is there and the saver — which came up over it — has never had it. No
            # click is made first, deliberately: a click is input too, and it would dismiss the
            # saver before the key could, leaving the clause measuring a pointer.
            ff.press("a")
            gone, downTook = wait_for(ff, role, lambda s: not s.get("saver"), 15.0)
            readings["dismissTook"] = downTook
            readings["after"] = gone
            # `up.get("saver")` is in the test and the first run is why. With no saver ever up,
            # `not gone.get("saver")` is trivially true — so this clause reported a trusted key
            # dismissing a screen saver that had never appeared, beside four reds saying it had
            # not. A clause that cannot fail over the absence of its own subject is `CLAUDE.md`'s
            # lever species wearing a different hat.
            clauses["aTrustedKeyTakesTheSaverDown"] = bool(up.get("saver")) and not gone.get("saver")
            clauses["andTheDesktopIsStillThereAfterwards"] = (gone.get("windows") or 0) > 0

            # And the kernel counted it, read back through a process because `/proc/idle` is a file
            # and a page is not a process. `screensaver -c` reads the counter once and exits, and
            # the count is MONOTONIC — so this is exact and carries no timing bound, which is the
            # mistake `www/m38.html` made first.
            ff.click(pr["cx"], pr["cy"])
            time.sleep(0.4)
            said = typed(ff, "cat /proc/idle")
            readings["idleFile"] = said.strip()[-200:]
            clauses["theKernelPublishesAnIdleCount"] = "idlems:" in said and "inputs:" in said
            inputs = -1
            for row in said.splitlines():
                if row.strip().startswith("inputs:"):
                    tail = row.split(":", 1)[1].strip()
                    inputs = int(tail) if tail.isdigit() else -1
            readings["inputs"] = inputs
            # A real reader has been counted. Every press and click this rig made is trusted input,
            # so a zero here means the kernel saw none of them — which is the world where the saver
            # came down for some other reason entirely.
            clauses["andItCountedTheRealInputThisRigMade"] = inputs > 0
    return clauses, readings


#: WHAT `--prove-failure` breaks on disk, reverted in a `finally`.
#:
#: Patched on disk and not served from memory, because `scripts/serve.py`'s handler reads the file
#: per request and `scripts/bidi.py` has no override hook — which is
#: `bench/theme/firefox-switch.py`'s
#: arrangement, in a git worktree, so a crash leaves a one-line `git diff`.
#:
#: The patch is the lift and not the role. Removing the role would take every clause and prove only
#: that a saver with no role is not a saver. Removing the LIFT leaves a saver that is created,
#: pinned to the top of the kernel's stack, drawing Mystify at the right size — and painting under
#: the taskbar, which is the defect that actually shipped and the one a second engine is here for.
PROOF_PATCHES = (
    ("src/wm/winhost.mjs",
     "    const lift = (entry.role | 0) === WROLE_SCREENSAVER ? SCREENSAVER_Z : 0;",
     "    const lift = 0;"),
    ("src/wm/aero.mjs", "  z-index: ${SCREENSAVER_Z};", "  z-index: 1;"),
)

#: What it MUST move, declared, so a proof that merely produced failures does not count.
#:
#: One clause, and the narrowness is the VALUE. The saver still appears, still draws, still
#: repaints, still covers the whole desktop by GEOMETRY, and a real key still takes it down — every
#: one of those must hold, because the patch touches the layer and nothing else. A proof that moved
#: the geometry too would mean the two were never separate readings.
PROOF_MOVES = ("theSaverPaintsAboveTheTaskbar",)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--url", default="", help="an already-running server; otherwise one is bound")
    ap.add_argument("--prove-failure", action="store_true",
                    help="remove the saver's z-index lift from BOTH its writers (patched on disk, "
                         "reverted after). The layering clause MUST then fire and every other "
                         "clause MUST hold. Exits 0 when the proof SUCCEEDED.")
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
        extra = sorted(set(failed) - set(PROOF_MOVES))
        if extra:
            print("\nFAIL: these failed outside the declaration, so the proof is wider than it "
                  "says: %s" % extra)
            return 1
        print("\nok — the proof fired: with the lift removed from both writers the saver still "
              "appears, draws, repaints and is dismissed, and paints UNDER the taskbar")
        return 0

    print("\n%d of %d clause(s) held" % (len(clauses) - len(failed), len(clauses)))
    if failed:
        print("FAIL: %s" % failed)
        return 1
    print("ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
