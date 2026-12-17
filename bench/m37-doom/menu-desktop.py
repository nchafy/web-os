#!/usr/bin/env python3
"""Does Escape open the menu for a reader with a real keyboard, on the real desktop?

    python3 bench/m37-doom/menu-desktop.py
    python3 bench/m37-doom/menu-desktop.py --headed
    python3 bench/m37-doom/menu-desktop.py --prove-failure

WHY THIS EXISTS AND WHAT `menu.mjs` CANNOT SAY. `bench/m37-doom/menu.mjs` drives `run(env)` under
node with a scripted keyboard: it builds the event records itself, so it proves what the program
does with a key and says NOTHING about whether a key arrives. Escape is the whole feature's door and
it reaches a process through a path no node probe touches -- `src/wm/terminal.mjs`'s `bytesForKey`
turns it into byte 27, `src/wm/winhost.mjs`'s surfaced `keydown` packs it, the kernel delivers it.
A page's own synthetic `KeyboardEvent` would exercise the last handler and nothing in front of it,
which is why this uses `Input.dispatchKeyEvent` -- Chrome's own pipeline, `isTrusted === true`.

AND IT IS ESCAPE SPECIFICALLY, because Escape is the one key here with no `WKEY_*` row. The arrows
travel as keysyms and every letter as a byte; Escape, Enter and Backspace are bytes 27, 10 and 127
that only `bytesForKey` produces, and the keysym table has no row for any of them. A feature keyed
to the one spelling the ABI does not carry is the shape this gate is for.

THE READING IS THE PICTURE AND NOT A COUNTER. The program reports `menuOpens` on exit and this run
does not wait for an exit; what a reader sees is a surface that CHANGED and went dim, so the sample
is the surface canvas itself, before and after the press. `--prove-failure` sends a key that is not
Escape and requires this to report the picture as unchanged, which is the control: a gate that
cannot tell a press that worked from one that did not is measuring that Chrome is running.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import pathlib
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent.parent
sys.path.insert(0, str(REPO / "scripts"))

import cdp          # noqa: E402
import serve        # noqa: E402
from png import Image, luma  # noqa: E402

#: What the page can answer in ONE evaluate, so no two readings are a moment apart. `surface` is the
#: 1:1 canvas constraint 453 pins, which is the rectangle `doom` draws into.
STATE = """(() => {
  const wins = [...document.querySelectorAll('.window')]
  // THE TERMINAL BY ITS WIDGET AND NOT BY `wins[0]`, which is the desktop: a real boot opens the
  // desktop, the file manager and a terminal, so indexing into the window list reads whichever
  // one the shell staged first and finds no screen at all.
  const term = document.querySelector('.terminal')
  /* DOOM'S OWN SURFACE, found through its window's TITLE. The desktop shell is itself a surfaced
     process, so `.window canvas.surface` matches a 2560x1720 canvas at the origin -- and a gate
     pointed at it samples the wallpaper and reports that Escape changed nothing. */
  const own = wins.find((w) => ((w.querySelector('h2') || {}).textContent || '').startsWith('doom'))
  const canvas = own ? own.querySelector('canvas.surface') : null
  const dpr = window.devicePixelRatio
  const dev = (el) => {
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: Math.ceil(r.left * dpr), y: Math.ceil(r.top * dpr),
             w: Math.floor(r.width * dpr), h: Math.floor(r.height * dpr) }
  }
  return {
    windows: wins.length,
    titles: wins.map((w) => (w.querySelector('h2') || {}).textContent || ''),
    screen: term ? term.textContent : '',
    dpr,
    surface: dev(canvas),
    store: canvas ? { w: canvas.width, h: canvas.height } : null,
  }
})()"""


#: The surface is 320x200 and `dimView` covers rows 0 to `ST_Y`. The rest is `STBAR`, which is
#: deliberately NOT dimmed -- so a sample over the whole canvas measures the bar as well and
#: reports a change the dim could not have made there. Measured both ways on this tree: the whole
#: canvas gave 17 of 24 bands darker, which reads as a partial dim and is a sample including four
#: bands of bar.
SURFACE_ROWS = 200
BAR_ROW = 168


def dimmed_box(surface):
    """The device-pixel rectangle `dimView` actually writes to."""
    return {
        "x": surface["x"],
        "y": surface["y"],
        "w": surface["w"],
        "h": max(1, (surface["h"] * BAR_ROW) // SURFACE_ROWS),
    }


def sample(page, box, rows=24):
    """The surface's own mean luma and a coarse signature, from one screenshot.

    A MEAN ALONE CANNOT SEE THE MENU. A dim takes the whole view down, so the mean moves -- but a
    frame that merely advanced a tic moves it too. The signature is a per-band mean, so a change
    that is UNIFORM (the dim) reads differently from one that is local (a monster walking).
    """
    data = page.call("Page.captureScreenshot", format="png").get("data")
    if not data:
        raise cdp.CDPError("Page.captureScreenshot returned no data")
    raw = base64.b64decode(data)
    img = Image.decode(raw)
    bands = []
    step = max(1, box["h"] // rows)
    for top in range(box["y"], box["y"] + box["h"] - step + 1, step):
        total = 0.0
        n = 0
        for r in range(top, top + step, max(1, step // 2)):
            for c in range(box["x"], box["x"] + box["w"], max(1, box["w"] // 32)):
                total += luma(img.rgb(c, r))
                n += 1
        bands.append(total / max(1, n))
    return raw, bands


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--dpr", type=float, default=2.0)
    ap.add_argument("--shot", default=str(HERE / "menu-desktop.png"))
    ap.add_argument("--prove-failure", action="store_true",
                    help="press a key that is NOT Escape and require the picture to hold")
    args = ap.parse_args(argv[1:])

    # `Home` is the control's key and not a letter: it is a row `cdp.py` can dispatch, it travels
    # as `WKEY_HOME`, and `actionFor` answers null for it -- so it reaches the process and is
    # understood to mean nothing. A letter would have been bound to something.
    key = "Home" if args.prove_failure else "Escape"

    os.chdir(REPO)
    httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    url = "http://127.0.0.1:%d/www/index.html" % port
    print("m37 menu-desktop  %s  key=%s" % (url, key), file=sys.stderr)

    bad: list[str] = []
    st = {}
    try:
        with cdp.Browser(extra_args=("--window-size=1400,980",) if args.headed else (),
                         headless=not args.headed) as browser:
            page = browser.page()
            page.emulate_device(width=1280, height=900, scale_factor=args.dpr, mobile=False)
            page.navigate(url, timeout=60)

            # The prompt, not a timer: a shell that has not printed one cannot be typed at.
            deadline = time.time() + 90
            while time.time() < deadline:
                st = page.evaluate(STATE)
                if st["windows"] >= 1 and "$" in (st["screen"] or ""):
                    break
                time.sleep(0.25)
            else:
                print(json.dumps({"ok": False, "why": "no prompt appeared on the desktop",
                                  "state": st}, indent=2))
                return 3

            # THE TERMINAL IS FOCUSED FIRST, which is what a reader's click does. A real boot
            # stages three windows and the keyboard is wherever the shell left it; typing into the
            # file manager types into the file manager.
            page.evaluate("(() => { const p = document.querySelector('.terminal pre');"
                          " if (p) p.focus(); return !!p })()")
            page.type_keys("doom\n")

            # THE SURFACE, not a timer: `doom` reads a 7.5 MB WAD before it asks for one, so a
            # fixed sleep here is a race this gate would lose on a cold cache.
            deadline = time.time() + 120
            while time.time() < deadline:
                st = page.evaluate(STATE)
                if st["surface"] and st["surface"]["w"] > 0:
                    break
                time.sleep(0.5)
            if not st["surface"]:
                print(json.dumps({"ok": False, "why": "doom never surfaced a window",
                                  "screenTail": (st["screen"] or "")[-400:]}, indent=2))
                return 3

            # Let it draw a few frames, so "the picture changed" is not "the picture arrived".
            time.sleep(2.0)
            before_raw, before = sample(page, dimmed_box(st["surface"]))

            # The keyboard goes to the surfaced window, which is what a reader's click does. The
            # press itself is Chrome's: `isTrusted` is true and nothing here synthesises an event.
            box = st["surface"]
            page.call("Input.dispatchMouseEvent", type="mousePressed", x=box["x"] / args.dpr + 40,
                      y=box["y"] / args.dpr + 40, button="left", clickCount=1)
            page.call("Input.dispatchMouseEvent", type="mouseReleased",
                      x=box["x"] / args.dpr + 40, y=box["y"] / args.dpr + 40,
                      button="left", clickCount=1)
            time.sleep(0.5)
            page.press(key)
            time.sleep(1.5)
            after_raw, after = sample(page, dimmed_box(st["surface"]))
    except cdp.CDPError as error:
        print(json.dumps({"ok": False, "why": str(error)}, indent=2))
        return 3
    finally:
        httpd.shutdown()
        httpd.server_close()

    pathlib.Path(args.shot).write_bytes(after_raw)
    pathlib.Path(args.shot.replace(".png", "-before.png")).write_bytes(before_raw)

    before_mean = sum(before) / len(before)
    after_mean = sum(after) / len(after)
    # EVERY BAND DARKER, which is what a dim is and what a tic of the world is not: a monster
    # walking changes some bands and brightens others.
    darker = sum(1 for a, b in zip(after, before) if a < b - 1.0)
    drop = before_mean - after_mean

    # THE FLOORS ARE SET FROM THE MEASURED SEPARATION, not chosen. On this tree Escape reads a
    # drop of 8.79 over 20 of 24 bands and `--prove-failure` reads 0.00 over 0 of 24, so half the
    # drop and two thirds of the bands sit between the two with room on both sides.
    # TWO THIRDS AND NOT ALL, and the reason is the menu itself: it writes the brightest thing in
    # the frame into the bands its own rows land on, so a band carrying text can hold or rise
    # while the dim is working perfectly. Requiring every band would fail on a correct page.
    DROP_FLOOR = 4.0
    BAND_FLOOR = (2 * len(before)) // 3
    if args.prove_failure:
        if drop > DROP_FLOOR and darker >= BAND_FLOOR:
            bad.append("a key that is NOT Escape dimmed the view: this gate cannot tell a press "
                       "that opened the menu from one that did nothing (drop %.1f, %d/%d bands)"
                       % (drop, darker, len(before)))
    else:
        if drop <= DROP_FLOOR:
            bad.append("Escape did not dim the view: mean luma %.1f -> %.1f, so the menu did not "
                       "open for a real keypress" % (before_mean, after_mean))
        if darker < BAND_FLOOR:
            bad.append("only %d of %d bands went darker: the change is local, which is a tic of "
                       "the world and not the menu's backdrop" % (darker, len(before)))

    print(json.dumps({
        "ok": not bad,
        "bad": bad,
        "key": key,
        "titles": st["titles"],
        "surface": st["surface"],
        "store": st["store"],
        "meanBefore": round(before_mean, 2),
        "meanAfter": round(after_mean, 2),
        "drop": round(drop, 2),
        "bandsDarker": "%d of %d" % (darker, len(before)),
        "shot": args.shot,
    }, indent=2))
    return 0 if not bad else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
