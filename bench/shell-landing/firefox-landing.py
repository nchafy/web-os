#!/usr/bin/env python3
"""CAN A READER USE THE LANDING PAGE? The bare URL, driven with REAL input in FIREFOX.

    python3 bench/shell-landing/firefox-landing.py                  # the gate
    python3 bench/shell-landing/firefox-landing.py --prove-failure  # ...and it MUST report failures
    python3 bench/shell-landing/firefox-landing.py --headed         # in a window you can watch
    python3 bench/shell-landing/firefox-landing.py --page /bench/shell-landing/fixture.html
    python3 bench/shell-landing/firefox-landing.py --url http://127.0.0.1:8000/www/index.html

TWO CONTROLS, AND THEY BREAK DIFFERENT THINGS. `--prove-failure` drags a window onto the icon
column and must move the `reachable` clause while `desktop` stays green — a control satisfied by
any failure verifies nothing. The second is the `--no-isolation` world, which takes the desktop
away entirely and must move `desktop` instead:

    python3 scripts/serve.py --no-isolation --port 8731 &
    python3 bench/shell-landing/firefox-landing.py --url http://127.0.0.1:8731/www/index.html

Measured: that run exits 1 with `preflight='fail'`, no taskbar, no orb, no icons, and clauses 2-4
not run — which is the preflight refusing, and is the behaviour `www/index.html` must keep.

IT WAITS FOR THE LAYOUT TO SETTLE FIRST, for the reason `firefox-drive.py` does: the page prints its
own log, the log grows, and the desktop is pushed down under it — measured on m14, an icon at y=65
became y=249 — so an icon read before that and clicked after is clicked where the icon is not. Two
identical reads in a row is the settle signal.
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

import bidi   # noqa: E402
import serve  # noqa: E402

STATE = """JSON.stringify((() => {
  const mid = (el) => { const r = el.getBoundingClientRect()
    return { cx: Math.round(r.left + r.width / 2), cy: Math.round(r.top + r.height / 2) } }
  const orb = document.querySelector('[data-start]')
  const log = document.getElementById('log')
  return {
    viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
    search: location.search,
    preflight: document.documentElement.dataset.preflight || '',
    banner: (() => { const b = document.getElementById('driver-hint')
      return b ? (b.textContent || '').slice(0, 120) : '' })(),
    taskbar: Boolean(document.querySelector('[data-taskbar]')),
    orb: orb ? mid(orb) : null,
    windows: [...document.querySelectorAll('.window')].map((w) => ({
      title: ((w.querySelector('h2') || {}).textContent || '').trim(),
      role: Number(w.dataset.role || 0),
      x: Number(w.dataset.x), y: Number(w.dataset.y) })),
    // THE ICONS THROUGH THE PAGE'S OWN AIM. `deskAimAt` answers the centre of the icon's CELL,
    // which is the point both a press and a release are unambiguous in (`www/deskgrid.mjs`).
    icons: ((I) => (typeof I.deskText !== 'function' ? [] : I.deskText().map((label) => {
      const got = typeof I.deskAimAt === 'function' ? I.deskAimAt(label) : { error: 'no aim' }
      return got && got.at
        ? { label, cx: got.at.x, cy: got.at.y, cell: got.cell }
        : { label, error: (got && got.error) || 'no aim' }
    })))(globalThis.INDEX || {}),
    popup: (() => { const p = document.querySelector('.shell-popup')
      return p && !p.hidden ? (p.dataset.popup || '') : '' })(),
    tail: log ? (log.textContent || '').trim().split('\\n').slice(-3) : [],
  }
})())"""

#: WHAT IS UNDER EACH ICON'S OWN CLICK POINT. `elementFromPoint` and not a rectangle overlap: the
#: hit test is what decides where a double-click lands, and a bounding-box guess is not it.
UNDER = """JSON.stringify((() => {
  const I = globalThis.INDEX || {}
  if (typeof I.deskText !== 'function') return []
  /* WHAT IS UNDER EACH ICON'S OWN AIM POINT. The desktop is ONE canvas now, so "its own icon" is no
     longer a node this can compare against — what must be on top is the DESKTOP'S SURFACE, and a
     window over it is the failure this control is about (constraint 289). The surface is found by
     role off the frame the page built, never by a class this file invented. */
  const deskFrame = [...document.querySelectorAll('.window[data-role="1"]')][0] || null
  const canvas = deskFrame ? deskFrame.querySelector('canvas') : null
  return I.deskText().map((label) => {
  const got = typeof I.deskAimAt === 'function' ? I.deskAimAt(label) : null
  if (!got || !got.at) return { label, reachable: false, hits: (got && got.error) || 'no aim' }
  const x = got.at.x, y = got.at.y
  const el = document.elementFromPoint(x, y)
  const frame = el && el.closest ? el.closest('.window') : null
  return {
    label,
    reachable: Boolean(canvas) && el === canvas,
    hits: el === canvas ? 'the desktop surface'
          : frame ? 'window:' + ((frame.querySelector('h2') || {}).textContent || '').trim()
          : el ? String(el.className || el.tagName) : 'nothing',
  }
  })
})())"""

#: ONE NAMED APPLICATION ROW IN THE OPEN START MENU, scrolled into its list and hit-tested.
#:
#: IT MATCHES A LABEL THIS FILE DERIVES AND DOES NOT SPELL. Constraint 290 used to put every
#: program in the menu and wrap the windowless ones as `<name> (in a terminal)`, and this snippet
#: matched that suffix — which kept it current without naming a program. The menu now lists only
#: the programs that draw a window, so there is no suffix left to match on and no row here is a
#: console row. `_launchable()` reads `OPENS_OWN_WINDOW` out of `src/bin/desktop.mjs` instead, so
#: the derivation survives and the gate still names nothing by hand.
APP_ROW = """JSON.stringify((() => {
  const want = %s
  const p = document.querySelector('.shell-popup[data-popup="start"]')
  if (!p || p.hidden) return { none: 'the start menu is not open' }
  const rows = [...p.querySelectorAll('.shell-row')]
  for (const row of rows) {
    const label = (row.querySelector('.shell-label') || {}).textContent || ''
    if (label !== want) continue
    row.scrollIntoView({ block: 'nearest' })
    const b = row.getBoundingClientRect()
    const pr = p.getBoundingClientRect()
    if (b.top < pr.top || b.bottom > pr.bottom) return { label, clipped: true }
    const x = Math.round(b.left + 20), y = Math.round(b.top + b.height / 2)
    const el = document.elementFromPoint(x, y)
    return { label, program: label, x, y,
             rows: rows.length,
             hits: Boolean(el && el.closest && el.closest('.shell-row') === row) }
  }
  return { none: 'no row labelled ' + want + ' among ' + rows.length + ' menu row(s)' }
})())"""


def _launchable():
    """The programs the start menu carries a row for, read out of `src/bin/desktop.mjs`.

    DERIVED AND NOT SPELLED, for the reason the old suffix match was: a probe carrying a
    hand-written program name goes stale silently when the set changes, and a stale name here
    reports "no such row" — which reads as a broken menu rather than a stale probe.
    """
    src = (REPO / "src" / "bin" / "desktop.mjs").read_text(encoding="utf-8")
    owns = re.search(r"const OPENS_OWN_WINDOW = new Set\(\[(.*?)\]\)", src, re.S)
    hid = re.search(r"const HIDDEN_FROM_MENU = new Set\(\[(.*?)\]\)", src, re.S)
    if not owns or not hid:
        raise SystemExit(
            "firefox-landing: could not read the launchable set from src/bin/desktop.mjs")
    # QUOTED NAMES ONLY. `CONTROL_PROG` and `NAME` are symbols in that set, so `control` and
    # `desktop` are never candidates here — which narrows the pick and cannot widen it. `desktop`
    # being absent is the point: it is `HIDDEN_FROM_MENU`'s one member and has no row.
    names = set(re.findall(r'"([A-Za-z0-9_-]+)"', owns.group(1)))
    names -= set(re.findall(r'"([A-Za-z0-9_-]+)"', hid.group(1)))
    if re.search(r"\bNAME\b", hid.group(1)):
        names.discard(re.search(r'const NAME = "([^"]+)"', src).group(1))
    if not names:
        raise SystemExit("firefox-landing: the launchable set came back empty")
    return sorted(names)


#: EVERY LABEL IN THE OPEN START MENU, for the clause that asserts what is NOT there.
MENU_LABELS = """JSON.stringify([...document.querySelectorAll(
  '.shell-popup[data-popup="start"] .shell-row .shell-label')].map((el) => el.textContent || ''))"""

#: The grab point is 35% along the caption — right of the window icon, left of the three buttons —
#: and at its vertical centre, because the top 4 px of a caption is the `n` resize grip
#: (`src/wm/window.mjs` `#grips`). A grab there resizes instead of moving.
#:
#: THE POINTER NEVER NEARS A DESKTOP EDGE, which is what keeps Aero Snap out of it: `SNAP_ARM_PX` is
#: 1 and the arm test reads the POINTER, not the box, so a frame parked at the icon column by a
#: pointer in mid-caption neither maximizes nor snaps left.
PARK = """JSON.stringify((() => {
  /* THE ICON COLUMN'S OWN RECTANGLE, through the page's aim: there is no `.desk-icon` node to take
     a rect from, so the first drawn icon's cell centre is the point a window is parked over. */
  const I = globalThis.INDEX || {}
  const names = typeof I.deskText === 'function' ? I.deskText() : []
  const aim = names.length && typeof I.deskAimAt === 'function' ? I.deskAimAt(names[0]) : null
  if (!aim || !aim.at) return { error: 'no icon to park a window on' }
  /* THE ICON'S OWN RECTANGLE, PUBLISHED. `deskAimAt` answers the cell's viewport rect beside its
     centre precisely so a driver parking a window OVER an icon does not restate half a cell — see
     `www/shell.mjs`. */
  if (!aim.rect) return { error: 'the page published no rect for ' + names[0] }
  const t = aim.rect
  /* AN APP WINDOW IS `role === '0'`, AND `role !== '1'` NO LONGER MEANS ONE. M25 gave the shell a
     SECOND window — `src/bin/desktop.mjs` holds `WROLE_DOCK` (2) and is `display: none` — so the old
     test found that frame first, titled 'Desktop', and the drag moved a window nothing can see:
     measured `{'title': 'Desktop', 'grab': {'x': 0, 'y': 0}}` and the control reported it had not
     taken. `WROLE_NORMAL` is 0 and is what `inWindowList` tests FOR, for this reason.
     AND THE ATTRIBUTE IS ABSENT ON AN ORDINARY WINDOW, which `=== '0'` then misses entirely: the
     frame writes `data-role` only when `setRole` is CALLED (`src/wm/window.mjs`), so a window that
     never had a role has no attribute. `Number(... || 0)` is the normalisation `STATE` above
     already applies, and this is the same one. */
  const win = [...document.querySelectorAll('.window')]
    .find((w) => Number(w.dataset.role || 0) === 0)
  if (!win) return { error: 'no app window to park' }
  const bar = win.querySelector('.window-title')
  if (!bar) return { error: 'the app window has no caption to drag' }
  const wb = win.getBoundingClientRect()
  const cb = bar.getBoundingClientRect()
  const grab = { x: Math.round(cb.left + cb.width * 0.35),
                 y: Math.round(cb.top + cb.height / 2) }
  return {
    title: ((win.querySelector('h2') || {}).textContent || '').trim(),
    was: { x: Number(win.dataset.x), y: Number(win.dataset.y) },
    grab,
    to: { x: Math.round(grab.x + (t.left - 4 - wb.left)),
          y: Math.round(grab.y + (t.top - 4 - wb.top)) },
  }
})())"""

PARKED = """JSON.stringify([...document.querySelectorAll('.window')]
  .filter((w) => Number(w.dataset.role || 0) === 0)
  .map((w) => ({ x: Number(w.dataset.x), y: Number(w.dataset.y) })))"""

#: The clause tag whose firing IS the proof. Named, because a control satisfied by any failure
#: verifies nothing (CLAUDE.md §Verification).
PROOF_TAG = "reachable"
#: ...and the clause that MUST NOT move: a world with no desktop at all would fire everything.
KEPT_TAG = "desktop"


def settle(ff, tries: int = 80) -> list:
    """Wait for the icon layout to stop moving. See the module docstring.

    AN ICON WITH NO AIM IS A NAMED FAILURE AND NOT A KeyError. `INDEX.deskAimAt` answers
    `{error}` rather than throwing (a throw arrives over this wire as `null`), so a label the page
    cannot resolve to a cell arrives here without `cx`/`cy` — and a harness must say what it could
    not reach rather than dying on a missing key (`CLAUDE.md`, harness honesty).
    """
    last, stable = None, 0
    for _ in range(tries):
        icons = ff.evaluate(STATE)["icons"]
        bad = [i for i in icons if i.get("cy") is None]
        if bad:
            raise SystemExit(
                "the page could not aim at %d of %d desktop icon(s): %s. "
                "`INDEX.deskAimAt` is www/shell.mjs's published aim and the only route to an "
                "icon's point now that the desktop is a canvas (M25, D43)."
                % (len(bad), len(icons),
                   "; ".join("%s: %s" % (i.get("label"), i.get("error")) for i in bad)))
        now = [(i["label"], i["cy"]) for i in icons]
        stable = stable + 1 if now and now == last else 0
        last = now
        if stable >= 2:
            return last
        time.sleep(0.4)
    return last or []


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--url", default="", help="an already-running server; otherwise one is bound")
    ap.add_argument("--page", default="/www/index.html",
                    help="the landing page, at its BARE url: no query, no proofs")
    ap.add_argument("--w", type=int, default=1560)
    ap.add_argument("--h", type=int, default=1010)
    ap.add_argument("--shot", default=str(HERE / "firefox-landing.png"))
    ap.add_argument("--prove-failure", action="store_true",
                    help="DRAG an app window onto the icon column with a real pointer before the "
                         "gate runs; the `%s` clause MUST then fire and the `%s` clause MUST NOT. "
                         "A gate nobody has seen fail is a gate nobody has checked (CLAUDE.md). "
                         "Exits 0 when the proof SUCCEEDED." % (PROOF_TAG, KEPT_TAG))
    args = ap.parse_args(argv)

    httpd = None
    url = args.url
    if not url:
        os.chdir(REPO)
        httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        url = "http://127.0.0.1:%d%s" % (httpd.server_address[1], args.page)
    print("url      %s" % url)

    #: (tag, message). The tag is what `--prove-failure` scopes its proof to.
    bad: list[tuple[str, str]] = []
    try:
        with bidi.Firefox(headless=not args.headed, width=args.w, height=args.h) as ff:
            ff.navigate(url)
            icons = settle(ff)
            st = ff.evaluate(STATE)
            print("firefox  viewport %s" % st["viewport"])
            print("page     search=%r preflight=%r popup=%r"
                  % (st["search"], st["preflight"], st["popup"]))
            for line in st["tail"]:
                print("log      %s" % line)

            # ---- 1. THE DESKTOP IS THERE AT ALL ----
            if st["search"]:
                bad.append(("bare-url", "this is not the bare url: location.search is %r"
                            % st["search"]))
            if not st["taskbar"]:
                bad.append((KEPT_TAG, "no taskbar: nothing matches [data-taskbar]"))
            if not st["orb"]:
                bad.append((KEPT_TAG, "no start orb: nothing matches [data-start]"))
            if not icons:
                bad.append((KEPT_TAG, "the desktop published no icons, so there is nothing to open"))
            if st["banner"]:
                bad.append((KEPT_TAG, "the landing page is a proof harness waiting for a driver "
                                      "(constraint 283): %s" % st["banner"]))
            print("desktop  taskbar=%s orb=%s icons=%s"
                  % (st["taskbar"], bool(st["orb"]), [label for label, _ in icons]))
            if not icons or not st["taskbar"]:
                for tag, line in bad:
                    print("BAD  [%s] %s" % (tag, line))
                print("\nthere is no desktop to drive, so clauses 2-4 were not run")
                ff.screenshot(args.shot)
                print("shot     %s" % args.shot)
                return 1

            if args.prove_failure:
                # A WINDOW DRAGGED ONTO THE ICON COLUMN BY A REAL POINTER — the world constraint
                # 289 names, and the one a reader was in when they said "I'm unable to open
                # anything". A drag and not a geometry poke through a page global: the control
                # should be reachable by the same hand the gate is about.
                park = ff.evaluate(PARK)
                print("control  %s" % park)
                if park.get("error"):
                    print("\nTHE CONTROL COULD NOT BE SET UP: %s" % park["error"])
                    return 1
                ff.drag(park["grab"], park["to"], steps=14)
                time.sleep(0.6)
                now = ff.evaluate(PARKED)
                print("control  frames now at %s" % now)
                if park["was"] in now:
                    print("\nTHE CONTROL DID NOT TAKE: the caption drag left %r at %s, so the icon "
                          "column was never covered and this run proves nothing about the gate."
                          % (park["title"], park["was"]))
                    return 1

            def apps():
                return [w["title"] for w in ff.evaluate(STATE)["windows"] if w["role"] != 1]

            # ---- 2. EVERY ICON OPENS A WINDOW ----
            for icon in ff.evaluate(STATE)["icons"]:
                before = len(apps())
                ff.dblclick(icon["cx"], icon["cy"])
                time.sleep(3.0)
                after = apps()
                opened = len(after) > before
                print("dblclick %-14s %d -> %d  %s" % (icon["label"], before, len(after),
                                                       "OPENED" if opened else "NOTHING"))
                if not opened:
                    bad.append(("opens", "a double-click on %r opened nothing" % icon["label"]))

                # ---- 3. AND THE ICONS ARE STILL REACHABLE ----
                buried = [r for r in ff.evaluate(UNDER) if not r["reachable"]]
                for row in buried:
                    print("   BURIED %-14s hit test lands on %s" % (row["label"], row["hits"]))
                if buried:
                    bad.append((PROOF_TAG,
                                "after opening %r, %d icon(s) are no longer clickable: %s"
                                % (icon["label"], len(buried),
                                   ", ".join(r["label"] for r in buried))))

            # ---- 4. THE START MENU OPENS AND A ROW LAUNCHES SOMETHING ----
            st = ff.evaluate(STATE)
            if not st["popup"]:
                ff.click(st["orb"]["cx"], st["orb"]["cy"])
                time.sleep(0.9)
            kind = ff.evaluate(STATE)["popup"]
            print("menu     popup=%r" % kind)
            if kind != "start":
                bad.append(("menu", "the start orb did not open the start menu: popup=%r" % kind))
            else:
                want = _launchable()[0]
                row = ff.evaluate(APP_ROW % json.dumps(want))
                print("menu row %s" % row)
                if not row.get("hits"):
                    bad.append(("menu", "the start-menu row %r could not be pressed: %s"
                                % (want, row)))
                else:
                    before = len(apps())
                    ff.click(row["x"], row["y"])
                    time.sleep(4.0)
                    after = apps()
                    print("menu row %-22s %d -> %d" % (row["label"], before, len(after)))
                    if len(after) <= before:
                        bad.append(("menu", "the start-menu row %r opened nothing" % row["label"]))

                # And not one row for a program that owns no window (constraint 290). The suffix is
                # the shape the old default left behind, and a row carrying it here means the
                # served desktop is the pre-declutter one however green the rest of this run is.
                consoles = [lab for lab in ff.evaluate(MENU_LABELS)
                            if lab.endswith(" (in a terminal)")]
                print("menu     console rows=%d" % len(consoles))
                if consoles:
                    bad.append(("menu", "the start menu still carries %d console row(s): %s"
                                % (len(consoles), consoles[:4])))

            ff.screenshot(args.shot)
            print("shot     %s" % args.shot)
    finally:
        if httpd is not None:
            httpd.shutdown()

    if args.prove_failure:
        print()
        for tag, line in bad:
            print("would report  [%s] %s" % (tag, line))
        fired = [line for tag, line in bad if tag == PROOF_TAG]
        collapsed = [line for tag, line in bad if tag == KEPT_TAG]
        # EXIT 0 WHEN THE PROOF SUCCEEDED, which is `scripts/check.py`'s convention: a non-zero
        # exit is reserved for a proof that failed to fail.
        if collapsed:
            print("\nTHE PROOF FAILED: the control took the whole desktop down, so `%s` firing "
                  "says nothing about burial. A control satisfied by any failure verifies nothing."
                  % PROOF_TAG)
            return 1
        if fired:
            print("\nthe proof succeeded: a window dragged onto the icon column was reported %d "
                  "time(s) as `%s`, and `%s` stayed green." % (len(fired), PROOF_TAG, KEPT_TAG))
            return 0
        print("\nTHE PROOF FAILED: a window was dragged onto the icon column and the `%s` clause "
              "said nothing. The gate cannot see the defect it exists for." % PROOF_TAG)
        return 1

    if bad:
        print()
        for tag, line in bad:
            print("BAD  [%s] %s" % (tag, line))
        return 1
    print("\nthe landing page is a desktop a reader can use: every icon opened a window, the icons "
          "stayed reachable, and the start menu launched something — in Firefox, with a real "
          "pointer")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
