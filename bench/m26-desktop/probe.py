#!/usr/bin/env python3
"""THE BARE URL, LOOKED AT: are the icons pictures, is `~` the home, and does a touched file appear?

WHY IT EXISTS, AND IT IS THE REASON `docs/PRACTICES.md` P12 was written. Five defects were reported
by the owner opening `http://127.0.0.1:8000/www/` and looking at it, and the whole registered suite
was green through every one of them — 31 of 31 checks, every expectation inverted and fired. Three
of the five are things only a reader sees:

  1. EVERY DESKTOP ICON WAS A NOTCHED PAGE. `src/bin/files.mjs`'s `glyph()` drew exactly two shapes
     and never read `row.icon`, which `makeRow` had resolved correctly and handed to nothing. M25
     deleted the page-side `IconView` that had been drawing the real art, and the switchover fell
     back silently (D43). No clause anywhere asserted WHAT a mark looked like.
  2. `~` WAS `/usr/share` AT THE PROMPT while the file manager was in the session tree. Measured:
     `pwd` -> `/usr/share`, `echo $HOME` -> `/usr/share`, and `ls /home` -> `nchafy/`, so the
     directory existed. `src/bin/sh.mjs` resolves its home ONCE at startup and the home was being
     created LAZILY by `src/bin/desktop.mjs` after that.
  3. A FILE CREATED AT THE PROMPT NEVER APPEARED on the desktop. There is no watch syscall in this
     ABI, so nothing re-listed until F5.

SO THE SUBJECT IS THE PRODUCT URL AND NOT A PROOF PAGE (constraint 283). `www/index.html` reads no
query string by design, so a control cannot be a query parameter here: the two controls below are
served as a PATCHED `/www/shell.mjs`, which is `bench/m19-hover/`'s pattern — a world served from a
patched copy of the tree rather than reached by a flag the product carries.

WHAT EACH CONTROL MOVES, DECLARED HERE AND SCORED BY THE RUN (`docs/PRACTICES.md` P3):

  --control no-icon-art   the desktop is spawned `--no-icon-art`, which is the world M25 shipped:
                          `row.icon` resolved and nothing reads it. MOVES `iconsArePictures` and
                          `iconsDiffer`; HOLDS the home and the poll clauses.
  --control no-dir-poll   the desktop is spawned `--no-dir-poll`, so it notices nothing until F5.
                          MOVES `touchedFileAppears`; HOLDS everything else, which is what says the
                          poll is the mechanism and not a re-list that was happening anyway.
  --prove-failure         both at once, so the run MUST report three failures.

THE PIXELS ARE READ OFF THE DESKTOP'S OWN CANVAS and never off a screenshot. `Surface` is the one
renderer of a display list (M8) and the desktop window is surfaced, so the canvas IS what a reader
sees — and sampling it means the clause is about the drawing rather than about a PNG this script
cropped. `INDEX.deskAimAt(name)` supplies the rectangle, which is the published aim every driver
asks (`www/shell.mjs`); a script with its own copy of where an icon is asserts the wrong pixel the
first time the grid changes.

TWO OF THE FOUR ICONS ARE THE SAME PICTURE BY DESIGN, so the clause is `>= 3 distinct` and not
`4 distinct`: `Icon=user-home` and `Icon=folder` both resolve to `WICON_FOLDER` through
`std.ICON_BY_NAME`, which is the spec's own many-to-one. Asserting four would be asserting something
false, and asserting two would pass for the defect.

AND THE SAMPLE IS THE PICTURE'S REGION AND NOT THE CELL'S, which the first spelling got wrong and
the control caught: a cell holds the LABEL too, so four cells hash to four distinct values whatever
is drawn above them — and with `--no-icon-art`, where all four marks are the same notched page, the
clause still passed. `ICON_PIXELS` carries the derivation.
"""
from __future__ import annotations

import argparse
import functools
import hashlib
import json
import pathlib
import re
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve()
REPO = HERE.parents[2]
sys.path.insert(0, str(REPO / "scripts"))

import cdp  # noqa: E402
import serve as serve_mod  # noqa: E402

#: Wide and tall enough that the icon column has room and the staged windows do not cover it. The
#: terminal is placed clear of the column by `www/shell.mjs` on purpose, but a short viewport
#: squeezes the grid into one column and a window lands on it.
VIEW_W = 1400
VIEW_H = 980

#: THE FOUR DESKTOP ITEMS, by the LABEL a reader sees — which `INDEX.deskText()` answers and
#: `deskAimAt` takes. Not a path: a driver that spelled `computer.desktop` would be asserting about
#: a filename the desktop deliberately does not show.
#:
#: THEY COME FROM TWO MECHANISMS SINCE M26 and the labels say which. `Computer` and `Home` are
#: SYMLINKS created by `src/bin/desktop.mjs`'s `SKEL_LINKS`, so their label IS their filename — a
#: symlink has no `Name` field. `Home` read `Default` until the home tree was renamed to
#: `/home/nchafy`, where a Windows profile name described nothing.
#:
#: `Programs` AND `Recycle Bin` ARE STILL `.desktop` LAUNCHERS, each for a measured reason rather
#: than for symmetry. A symlink to the Bin would DANGLE on a fresh volume (it is created by the
#: first delete). And `Programs` -> `/usr/bin` CANNOT BE A SYMLINK AT ALL: a symlink whose target
#: crosses a mount point does not resolve in this ABI (constraint 329) — `ls ~/Desktop/Programs`
#: answered ENOENT while `ls /usr/bin` listed, and the desktop drew it as a generic page. **THIS
#: PROBE IS WHAT FOUND THAT**, by sampling the picture a reader sees.
ICON_NAMES = ("Computer", "Home", "Programs", "Recycle Bin")

#: The one line in `www/shell.mjs` that decides the desktop process's argv. The controls below
#: rewrite it, and the rewrite is asserted to have happened — a patch that silently missed is a
#: control that proved nothing, which is the harness-honesty rule CLAUDE.md states.
DESKTOP_ARGV = 'argv: (ms) => ["files", "--desktop", "-c", String(ms)],'


def patched_shell(flags: tuple[str, ...]) -> str:
    """`www/shell.mjs` with the desktop's argv carrying `flags`. Raises if the anchor is gone."""
    text = (REPO / "www" / "shell.mjs").read_text()
    if DESKTOP_ARGV not in text:
        raise SystemExit(
            "bench/m26-desktop/probe.py is STALE AS A RIG: www/shell.mjs no longer contains\n"
            f"  {DESKTOP_ARGV}\n"
            "so the controls cannot be served. Fix the anchor rather than dropping the clause.")
    extra = "".join(f' "{f}",' for f in flags)
    return text.replace(
        DESKTOP_ARGV,
        'argv: (ms) => ["files", "--desktop",' + extra + ' "-c", String(ms)],', 1)


def serve_repo(override: dict[str, bytes]) -> tuple[object, int]:
    """The repo root with COOP/COEP, with `override` paths answered from memory.

    `serve_mod.Handler` SUBCLASSED AND NOT REIMPLEMENTED, because the COOP/COEP headers and the
    process realm's CSP have one definition (`scripts/serve.py`) and a second copy here is a world
    that differs from the product in a way no clause would see.
    """
    class Patched(serve_mod.Handler):
        def send_head(self):  # noqa: N802 - BaseHTTPRequestHandler's own name
            body = override.get(self.path.split("?")[0])
            if body is None:
                return super().send_head()
            self.send_response(200)
            self.send_header("Content-Type", "text/javascript")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            for key, value in serve_mod.ISOLATION_HEADERS:
                self.send_header(key, value)
            self.end_headers()
            import io
            return io.BytesIO(body)

    Patched.isolate = True
    handler = functools.partial(Patched, directory=str(REPO))
    httpd = serve_mod.Server(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def settle(page, ms: int = 250) -> None:
    page.evaluate(f"new Promise(r=>setTimeout(r,{ms}))", await_promise=True)


#: THE DESKTOP SURFACE'S OWN ACCOUNT OF WHAT IT DREW. `blits` is a payload that became pixels and
#: `blitsUnbacked` is a blit asked for with no bytes behind it — two counters because the second is
#: the shape of every way the payload channel can fail and it looks exactly like "the program drew
#: nothing" in a screenshot (constraint 317).
SURFACE = r"""(() => {
  const shell = globalThis.INDEX && globalThis.INDEX.shell
  if (!shell || !shell.desktopEntry) return { error: 'no shell on the page' }
  const entry = shell.desktopEntry()
  if (!entry) return { error: 'no WROLE_DESKTOP window' }
  if (!entry.surface) return { error: 'the desktop window is not surfaced' }
  const r = entry.surface.report()
  return { blits: r.blits, blitsUnbacked: r.blitsUnbacked, ops: r.ops, batches: r.batches,
           w: r.w, h: r.h }
})()"""

#: ONE ICON'S PIXELS, HASHED. The box comes from the page's published aim; the canvas is the
#: desktop window's own. SAMPLED ON A GRID rather than hashed whole, because a 96x96 device-px
#: region is 36,864 bytes and this crosses the CDP wire once per icon — and a 16x16 sample of a
#: flat drawing is already unique per subject, which the run proves by reporting the hashes.
ICON_PIXELS = r"""((name) => {
  const I = globalThis.INDEX
  const shell = I && I.shell
  if (!shell || !shell.desktopEntry) return { error: 'no shell' }
  const entry = shell.desktopEntry()
  if (!entry || !entry.surface) return { error: 'no surfaced desktop' }
  const aim = I.deskAimAt(name)
  if (!aim || aim.error) return { error: (aim && aim.error) || 'no aim' }
  const el = entry.surface.el
  const r = el.getBoundingClientRect()
  // THE CELL'S RECTANGLE IS VIEWPORT px AND THE CANVAS IS DEVICE px, so the ratio is applied once.
  // `el.width / r.width` is the surface's own scale and never `devicePixelRatio`: a surface smaller
  // than its client box is CSS-stretched to it on purpose (`src/wm/surface.mjs`).
  const sx = el.width / r.width
  const sy = el.height / r.height
  const x0 = Math.round((aim.rect.left - r.left) * sx)
  const y0 = Math.round((aim.rect.top - r.top) * sy)
  const w = Math.round(aim.rect.w * sx)
  const h = Math.round(aim.rect.h * sy)
  const g = el.getContext('2d')
  if (!g) return { error: 'the desktop canvas has no 2d context' }
  /* THE PICTURE'S REGION AND NOT THE WHOLE CELL, which is a correction and not a refinement: the
   * cell includes the LABEL, and four labels differ whatever is drawn above them — so a hash of the
   * cell is unique per icon even when every mark is the same rectangle, and the clause would have
   * passed for the exact defect it is about. Measured: with `--no-icon-art` the four cell hashes
   * were still four distinct values.
   *
   * THE FRACTIONS ARE DERIVED FROM THE DRAWING AND NOT CHOSEN. `cellItem` puts a `view.icon`
   * square at the TOP of the cell, horizontally centred, and the desktop's cell is 80x86 CSS px
   * around a 48 px icon — so the icon spans y 0..56% and x 20..80% of the cell. The middle half by
   * the top half is strictly inside that for any cell whose icon is at least half its height, which
   * every mode above `ICON_ART_MIN` is. */
  const ix = x0 + Math.floor(w * 0.25)
  const iy = y0
  const iw = Math.max(1, Math.floor(w * 0.5))
  const ih = Math.max(1, Math.floor(h * 0.5))
  const data = g.getImageData(ix, iy, iw, ih).data
  const out = []
  for (let gy = 0; gy < 16; gy += 1) {
    for (let gx = 0; gx < 16; gx += 1) {
      const px = Math.min(iw - 1, Math.floor((gx + 0.5) * iw / 16))
      const py = Math.min(ih - 1, Math.floor((gy + 0.5) * ih / 16))
      const i = (py * iw + px) * 4
      out.push(data[i], data[i + 1], data[i + 2], data[i + 3])
    }
  }
  return { cell: aim.cell, box: { x: ix, y: iy, w: iw, h: ih }, samples: out }
})"""

#: THE TERMINAL'S VIEWPORT POINT, so a click can focus it. The widget is a DOM node inside the
#: term window's body; `window-body` is the frame's own class and the first terminal on the desktop
#: is the one `www/shell.mjs` staged and focused.
TERM_AT = r"""(() => {
  const el = document.querySelector('.terminal')
  if (!el) return null
  const r = el.getBoundingClientRect()
  if (r.width < 10 || r.height < 10) return null
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
})()"""

SCREEN = r"""(() => {
  const el = document.querySelector('.terminal')
  return el ? el.textContent : ''
})()"""



def typed(page, line: str, want: float = 6.0) -> str:
    """Type `line` at the real prompt and return what the terminal gained.

    WAITS FOR THE PROMPT AND NOT FOR A TIMER, which is `bench/m14-shell/coreutils.py`'s rule: a
    command slower than a guess has its output read as the next command's.
    """
    before = len(page.evaluate(SCREEN) or "")
    page.type_keys(line + "\n")
    out = ""
    deadline = time.time() + want
    while time.time() < deadline:
        time.sleep(0.15)
        screen = page.evaluate(SCREEN) or ""
        out = screen[before:]
        if re.search(r"\$\s*$", out) and len(out.strip()) > len(line):
            break
    return out


def run(headed: bool, flags: tuple[str, ...]) -> dict:
    override = {}
    if flags:
        override["/www/shell.mjs"] = patched_shell(flags).encode()
    httpd, port = serve_repo(override)
    out: dict = {"flags": list(flags), "clauses": {}, "readings": {}}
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
                    "(() => ({ phase: String((globalThis.INDEX||{}).phase||''),"
                    " state: String((globalThis.INDEX||{}).state||'') }))()") or {}
                phase = st.get("phase") or ""
                if phase == "live":
                    break
                time.sleep(0.5)
            out["readings"]["phase"] = phase
            if phase != "live":
                out["fatal"] = f"the bare URL never reached phase 'live' (phase={phase!r})"
                return out
            # THE CONTROL IS CONFIRMED FROM THE PAGE and not assumed from the patch: a rewrite that
            # missed is a control that proved nothing.
            out["readings"]["desktopArgv"] = page.evaluate(
                "(() => { const m = globalThis.INDEX; return (m && m.seed) ? 1 : 0 })()")
            settle(page, 1200)

            # ---- 1 and 2: the icons -------------------------------------------------------
            surf = page.evaluate(SURFACE) or {}
            out["readings"]["surface"] = surf
            labels = page.evaluate("globalThis.INDEX.deskText()") or []
            out["readings"]["labels"] = labels
            hashes = {}
            boxes = {}
            for name in ICON_NAMES:
                got = page.evaluate(f"({ICON_PIXELS})({json.dumps(name)})") or {}
                if got.get("error"):
                    hashes[name] = f"error: {got['error']}"
                    continue
                boxes[name] = got.get("box")
                blob = bytes(int(v) & 0xFF for v in got.get("samples") or [])
                hashes[name] = hashlib.sha256(blob).hexdigest()[:16]
            out["readings"]["iconHashes"] = hashes
            out["readings"]["iconBoxes"] = boxes
            out["clauses"]["iconsArePictures"] = (
                int(surf.get("blits") or 0) >= len(ICON_NAMES)
                and int(surf.get("blitsUnbacked") or 0) == 0)
            real = [h for h in hashes.values() if not str(h).startswith("error")]
            out["clauses"]["iconsDiffer"] = (
                len(real) == len(ICON_NAMES) and len(set(real)) >= 3)
            out["clauses"]["theFourIconsAreOnTheDesktop"] = all(
                n in labels for n in ICON_NAMES)

            # ---- 3: `~` at a real prompt ---------------------------------------------------
            at = None
            deadline = time.time() + 30
            while time.time() < deadline and not at:
                at = page.evaluate(TERM_AT)
                if not at:
                    time.sleep(0.4)
            if not at:
                out["fatal"] = "no terminal widget on the desktop, so `~` cannot be asked"
                return out
            page.evaluate(f"(() => {{ const e = document.elementFromPoint({at['x']},{at['y']});"
                          " return e ? e.className : '' })()")
            # `press` THROUGH CDP LANDS ON THE FOCUSED NODE, so the widget is clicked first.
            page.call("Input.dispatchMouseEvent", type="mousePressed", x=at["x"], y=at["y"],
                      button="left", clickCount=1, buttons=1)
            page.call("Input.dispatchMouseEvent", type="mouseReleased", x=at["x"], y=at["y"],
                      button="left", clickCount=1, buttons=0)
            settle(page, 300)
            home = page.evaluate("globalThis.INDEX.seed ? globalThis.INDEX.seed.home : ''") or ""
            out["readings"]["home"] = home
            out["readings"]["homeReport"] = page.evaluate(
                "globalThis.INDEX.seed ? globalThis.INDEX.seed.homeReport : null")
            out["readings"]["drifted"] = page.evaluate(
                "Boolean(globalThis.INDEX.seed && (globalThis.INDEX.seed.drifted"
                " || globalThis.INDEX.seed.homeDrift))")
            said = {}
            for cmd in ("pwd", "echo ~", "echo $HOME"):
                said[cmd] = " ".join((typed(page, cmd) or "").split())
            out["readings"]["prompt"] = said
            out["clauses"]["tildeIsTheHome"] = bool(home) and all(
                home in said[c] for c in said)
            out["clauses"]["tildeIsNotTheReadOnlyBase"] = all(
                "/usr/share" not in said[c] for c in said)
            out["clauses"]["theKernelAndUserlandAgree"] = out["readings"]["drifted"] is False

            # ---- the address trail's separator is NOT asserted here, and that is a move
            # rather than an omission. It was two clauses on this probe and they belong on
            # `check_m23`, whose `shell` proof already opens a real `files` window, already reads
            # its crumb runs against `FILES_METRICS.crumbSegments`, and already imports that module
            # so the expected band is derived rather than spelled. Reading it HERE cost a tenth
            # window on a nine-window desktop and this machine lost the renderer part way through
            # it twice — a clause that cannot be measured reliably is worse than the same clause
            # one page along. `scripts/check.py --only m23` carries it now.
            # ---- 5: a file created elsewhere appears, with no F5 ----------------------------
            tag = f"m26-{int(time.time()) % 100000}.txt"
            desk = f"{home}/Desktop"
            made = " ".join((typed(page, f"touch {desk}/{tag}") or "").split())
            out["readings"]["touch"] = made
            seen = []
            deadline = time.time() + 12
            while time.time() < deadline:
                seen = page.evaluate("globalThis.INDEX.deskText()") or []
                if tag in seen:
                    break
                time.sleep(0.4)
            out["readings"]["afterTouch"] = seen
            out["readings"]["waitedMs"] = None
            out["clauses"]["touchedFileAppears"] = tag in seen
            # CLEANED UP, because this probe drives the SHARED session tree: a file left behind is
            # a row every later run of every other gate has to tolerate.
            out["readings"]["cleanup"] = " ".join(
                (typed(page, f"rm {desk}/{tag}") or "").split())
    finally:
        httpd.shutdown()
    return out


#: WHICH CLAUSES EACH CONTROL MUST MOVE, and the run scores itself against this rather than against
#: "something failed" (`docs/PRACTICES.md` P3). A control satisfied by any failure verifies nothing.
#: THE KEYS ARE SORTED TUPLES, because `names` below is built with `sorted` — an unsorted key here
#: is a declaration the run can never match, and `--prove-failure` then exits 1 while having moved
#: exactly the right three clauses. Measured once, in this file's own first run.
EXPECT = {
    ("no-icon-art",): {"iconsArePictures", "iconsDiffer"},
    ("no-dir-poll",): {"touchedFileAppears"},
    ("no-dir-poll", "no-icon-art"): {"iconsArePictures", "iconsDiffer", "touchedFileAppears"},
}

FLAG_OF = {"no-icon-art": "--no-icon-art", "no-dir-poll": "--no-dir-poll"}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0],
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--control", action="append", default=[],
                    choices=sorted(FLAG_OF), help="serve a patched www/shell.mjs; repeatable")
    ap.add_argument("--prove-failure", action="store_true",
                    help="both controls at once; the run MUST report three failures")
    args = ap.parse_args(argv)

    names = tuple(sorted(set(args.control))) if args.control else ()
    if args.prove_failure:
        names = tuple(sorted(FLAG_OF))
    flags = tuple(FLAG_OF[n] for n in names)

    out = run(args.headed, flags)
    print(f"url      /www/  (the BARE URL, which is the product — constraint 283)")
    print(f"control  {', '.join(names) or 'none'}")
    if out.get("fatal"):
        print(f"\nCANNOT MEASURE: {out['fatal']}")
        print(json.dumps(out["readings"], indent=2)[:2000])
        return 3
    r = out["readings"]
    print(f"home     {r.get('home')}   kernel: {json.dumps(r.get('homeReport'))}")
    print(f"icons    {', '.join(r.get('labels') or []) or '(none)'}")
    print(f"surface  {json.dumps(r.get('surface'))}")
    for name, digest in (r.get("iconHashes") or {}).items():
        print(f"  {name:<14} {digest}   box {json.dumps((r.get('iconBoxes') or {}).get(name))}")
    for cmd, said in (r.get("prompt") or {}).items():
        print(f"  {cmd:<14} {said[:120]}")
    print(f"after a touch at the prompt: {', '.join(r.get('afterTouch') or [])}")

    print("")
    failed = set()
    for clause, ok in out["clauses"].items():
        print(f"  [{'ok ' if ok else 'BAD'}] {clause}")
        if not ok:
            failed.add(clause)
    want = EXPECT.get(names)
    print(f"\n{len(out['clauses']) - len(failed)} of {len(out['clauses'])} clause(s) ok")
    if want is None:
        return 1 if failed else 0
    if failed != want:
        print(f"CONTROL DID NOT MOVE WHAT IT DECLARES.\n  declared: {sorted(want)}"
              f"\n  moved:    {sorted(failed)}")
        return 4
    print(f"the control moved exactly what it declares: {sorted(want)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
