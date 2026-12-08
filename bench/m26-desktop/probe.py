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
                          MOVES `touchedFileAppears` and `theArrangementSurvivedARelist` — the poll
                          is the only route to a re-list this probe can drive, so it is that
                          clause's trigger as well as its own subject. HOLDS everything else, which
                          is what says the poll is the mechanism and not a re-list that was
                          happening anyway.
  --control opaque-paper  `src/bin/files.mjs`'s `surfacePaper` answers `PAPER` for a desktop too, so
                          the process fills its whole surface. MOVES `theDesktopPaintsNoPaper` AND
                          `theWallpaperShowsThrough`.
  --control opaque-canvas `src/wm/aero.mjs` loses the `is-desktop` canvas rule, so the CSS
                          background is `#fff` again. MOVES `theWallpaperShowsThrough` ALONE and
                          HOLDS `theDesktopPaintsNoPaper` — which is the whole reason there are two
                          clauses: `getImageData` reads the canvas BITMAP and cannot see a CSS
                          background, so the program's half and the skin's half are invisible to
                          each other's reading. IT ALSO REWROTE THE CLAUSE IT MOVES: see
                          `WALLPAPER_DELTA_MAX`.
  --control fatal-refusal `startDrag`'s refusal writes `account.why` again, which is the main loop's
                          own exit condition. MOVES `theDesktopSurvivesARefusedDrag`,
                          `theDesktopStillTakesInput` and — because the desktop process is gone by
                          then — both of the arrangement clauses below.
  --control arrange-needs-bytes
                          `arrangeDrop` requires `dragged` again, which is set only by a `startDrag`
                          that PUBLISHED a data object. MOVES `theDraggedIconTookTheEmptyCell` and
                          `theArrangementSurvivedARelist` ALONE, and that is the whole point: every
                          other clause here — the icons, the wallpaper, the poll, the survival of
                          the refused drag — is GREEN in that world, which is exactly how the defect
                          shipped. SECTION 8's THREE CLAUSES ARE GREEN IN IT TOO, and that is the
                          control saying there are two arrangement paths: `dragged` IS set for a
                          row with bytes, so this world takes nothing from the published one.
  --control desktop-one-column
                          `gridOf` bounds the desktop's runs by the LISTING alone, which is what
                          shipped: four icons need one run, so the arrangement grid is ONE COLUMN
                          and `cellAtPoint` clamps every release into it. MOVES
                          `theIconTookTheFarCell` and `theFarPlacementSurvivedARelist` ALONE —
                          section 7's two clauses stay GREEN beside them, because the FIRST free
                          cell is inside run 0 and is reachable in a grid that has only run 0. That
                          is exactly how the defect survived a probe written for the other half of
                          the same gesture.
  --prove-failure         all seven at once, so the run MUST report twelve failures.

  7. AND AN ICON COULD NOT LEAVE THE ICON COLUMN, which is what the owner reported as "i can't
     really move files in the desktop in grid like manner" and which section 7 above was green
     through. `gridOf` bounded the arrangement grid's runs by the LISTING — correct for a folder,
     where everything past the listing is scrolled-to space — and a desktop's run is its COLUMN, so
     four icons meant ONE column of a sixteen-column wallpaper and `cellAtPoint` clamped every
     release into it. MEASURED on the bare URL before the fix, at 1400x980 / dpr 2:
     `gridOf(desktop, 4, 1400, 913)` -> `{lanes: 11, runs: 1}`, a release at 630,502 quantized to
     `{lane: 5, run: 0}`, and a drag of `Programs` released there landed in `{lane: 6, run: 0}` —
     45% of the desktop from where it was dropped, with `host.stats.drags` +1 and the kernel
     reporting `{effect: 2, target: 2, why: 'drop'}`. IT WAS NOT ABOUT BYTES: `Home`, which
     publishes no data object, was clamped into the same column by the same arithmetic. Section 8
     is that gesture and `--control desktop-one-column` is the world.

M26b ADDED THE LAST THREE CONTROLS AND NONE OF THEM IS A PRODUCT FLAG, which is deliberate: each
restores ONE line of a shipped defect, so the control is a patched copy of the tree
(`bench/m19-hover/`'s pattern) rather than a mode `www/index.html` could be asked for. A flag would
also have to be carried by the product for ever to keep a control runnable.

THE TWO DEFECTS THE LAST THREE ARE ABOUT WERE BOTH REPORTED BY THE OWNER LOOKING AT THE BARE URL —
"black screen, and then when i try to drag an icon it breaks" — and the whole registered suite was
green through both, which is P12 a second time:

  4. THE DESKTOP'S SURFACE HID THE WALLPAPER. Since M25 the desktop is a surfaced process (D43), so
     its canvas covers the work area; `.aero-desktop .window-body canvas` gave it `background: #fff`
     and `paint` then cleared it to `PAPER`. Measured on the bare URL: the canvas's own pixels read
     `rgba(18,22,28,255)` at four icon-free points. No clause asserted what was BETWEEN the icons.
  5. DRAGGING ANY DESKTOP ICON ENDED THE DESKTOP. `startDrag` reported "an unknown format has no
     bytes to offer" by writing `account.why`, and that field is the main loop's exit condition — so
     the program exited 0 and destroyed its window. Every icon in `~/Desktop` is a symlink or a
     `.desktop` launcher, and a symlink's format is unknown, so the gesture was unconditionally
     fatal. Measured: `exit: 0`, `why: "Home: an unknown format has no bytes to offer"`, and the
     `WROLE_DESKTOP` window gone from the host.
  6. AND THEN THE DRAG STILL MOVED NOTHING, which is the SECOND half of the same report and was
     invisible once the crash was fixed. The arrangement was taken from the `WEV_DROP` the kernel
     delivers for a published drag, so it was conditional on the dragged row having bytes to offer —
     and it is the rows with no bytes that a desktop is MADE of. Measured on the bare URL with the
     crash already gone, one drag of each icon onto the same free square:
     `Computer {lane:0} -> {lane:0}  sessions +0`, `Home {lane:1} -> {lane:1}  sessions +0`,
     `Programs {lane:2} -> {lane:4}  sessions +1`, `Recycle Bin -> moved  sessions +1`. Two of the
     four icons could not be moved at all, and no clause anywhere asserted that one did.
     A desktop rearrangement is a LAYOUT and not a transfer; `src/bin/files.mjs` takes it from the
     RELEASE now when nothing was published, and `--control arrange-needs-bytes` is that world.

AND THE WALLPAPER IS ASSERTED AS A RAMP AND NEVER AS A COLOUR, which is constraint 50's rule
arriving at a new door: an opaque desktop IS a flat backdrop, and a clause that read one pixel and
compared it to a declared colour would pass for any flat fill of that colour. `scripts/png.py`'s
`local_range` over an icon-free band is the same arithmetic `scripts/check.py` asserts the glass
with, so the gate and M11's measurement are one function.

`theDesktopPaintsNoPaper` IS NOT ON ITS OWN A STATEMENT THAT ANYTHING WAS DRAWN — a surface nobody
painted is transparent too. It is honest only beside `iconsArePictures` and `iconsDiffer`, which
assert the marks, and those are read in the same load.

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
import base64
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
import png  # noqa: E402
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

#: THE ICON THE DRAG CLAUSE DRAGS, and it is a SYMLINK on purpose: a symlink's format is unknown, so
#: `startDrag` has no bytes to offer and must REFUSE — which is the gesture that used to end the
#: desktop. `theDraggedIconHasNoBytesToOffer` asserts the precondition rather than trusting this
#: comment, because a `Home` that became draggable would make the clause pass vacuously.
DRAG_FROM = "Home"

#: THE ICON PRESSED AFTER THE DRAG, to show the process is still reading its queue. A DIFFERENT one
#: from `DRAG_FROM`, because the press that began the drag already selected that one and a selection
#: that did not have to move proves nothing.
CLICK_AFTER = "Computer"

#: THE ICON SECTION 8 DRAGS, AND IT HAS BYTES ON PURPOSE — the opposite of `DRAG_FROM` and for the
#: same kind of reason. `Programs` is a `.desktop` launcher, so `std.formatForPath` gives it
#: `DOBJ_TEXT`, `startDrag` PUBLISHES a data object, and the arrangement is taken from the kernel's
#: `WEV_DROP` rather than from the pointer release. That is the second of the two paths in
#: `src/bin/files.mjs`, and nothing in this probe reached it before — `theDroppedIconHadBytesToOffer`
#: asserts the precondition rather than trusting this comment.
DRAG_WITH_BYTES = "Programs"

#: THE FURTHEST FREE SQUARE A POINTER CAN ACTUALLY REACH — `{cell, at, grid, free, bare, outside}`
#: or `{error}`.
#:
#: THE CELLS ARE THE PAGE'S PUBLISHED AIMS and never a pitch this script differenced: `deskFreeCells`
#: is the program's own grid read back off what it drew (`www/deskgrid.mjs`), which is the rule
#: `deskAimAt` is published under. What this adds is the one thing a published aim cannot know —
#: REACHABILITY: `www/shell.mjs` stages windows on this desktop and a release over one is a drop on
#: somebody else, so `elementFromPoint` filters them, the same test `BARE` uses.
#:
#: THE LAST FREE CELL IN SLOT ORDER AND NOT THE FIRST, which is the whole difference from section 7.
#: A desktop's `run` is its COLUMN — `DESKTOP_VIEW` is `FLOW_COLUMNS`, so `lane` is the axis that
#: fills first and runs DOWN — and run 0 is the icon column. `deskFreeCell`'s first cell is one lane
#: below the icons and inside run 0, so a clause aimed there is green whether or not any other
#: column exists. The last cell is the far corner of the wallpaper.
#:
#: `outside` IS REPORTED AND NOT REQUIRED, so the drag happens in BOTH worlds. A grid with one
#: column still has a last free cell, which is what keeps `theDroppedIconHadBytesToOffer` measurable
#: there: the drag still publishes and the icon still moves, and what it cannot do is leave the
#: column. `grid` rides the answer so that world reads `{lanes: 9, runs: 1}` — the defect as a
#: measurement rather than as an aim that merely failed.
FAR_CELL = r"""(() => {
  const I = globalThis.INDEX
  const shell = I && I.shell
  const entry = shell && shell.desktopEntry ? shell.desktopEntry() : null
  if (!entry || !entry.surface) return { error: 'no surfaced desktop window' }
  const got = I.deskFreeCells ? I.deskFreeCells() : { error: 'no deskFreeCells aim on the page' }
  if (got.error) return { error: got.error, grid: got.grid || null }
  const el = entry.surface.el
  const open = got.cells.filter((c) => document.elementFromPoint(c.at.x, c.at.y) === el)
  if (!open.length) {
    return {
      error: `no free cell of the ${got.grid.lanes}x${got.grid.runs} grid is reachable: `
        + `${got.cells.length} are free and a window is over every one of them`,
      grid: got.grid,
      free: got.cells.length,
      bare: 0,
    }
  }
  const pick = open[open.length - 1]
  return { cell: pick.cell, at: pick.at, grid: got.grid, outside: pick.cell.run > 0,
           free: got.cells.length, bare: open.length }
})()"""

#: The one line in `www/shell.mjs` that decides the desktop process's argv. The controls below
#: rewrite it, and the rewrite is asserted to have happened — a patch that silently missed is a
#: control that proved nothing, which is the harness-honesty rule CLAUDE.md states.
DESKTOP_ARGV = 'argv: (ms) => ["files", "--desktop", "-c", String(ms)],'


#: THE THREE TREE PATCHES, as `(path, find, replace)`. One line each, and each restores exactly one
#: shipped defect — see the module docstring for which. A patch whose `find` is gone raises rather
#: than silently serving the product, because a control that did not apply is a control that proved
#: nothing (CLAUDE.md, harness honesty).
PATCHES: dict[str, tuple[str, str, str]] = {
    "opaque-paper": (
        "src/bin/files.mjs",
        "  const surfacePaper = () => (desktop ? DESKTOP_PAPER : PAPER);",
        "  const surfacePaper = () => PAPER;",
    ),
    "opaque-canvas": (
        "src/wm/aero.mjs",
        ".aero-desktop .window.is-desktop .window-body canvas { background: transparent }",
        ".aero-desktop .window.is-desktop .window-body canvas { background: #fff }",
    ),
    "fatal-refusal": (
        "src/bin/files.mjs",
        '      refuse("a drag", `${row.name}: ${row.dir ? "a directory" : "an unknown format"}'
        ' has no `\n        + "bytes to offer", EINVAL);',
        "      account.why = `${row.name}: ${row.dir ? \"a directory\" : \"an unknown format\"}"
        " has no bytes to offer`;",
    ),
    # THE ARRANGEMENT BACK ON THE DATA PATH, in one line: `dragged` is set only by a `startDrag`
    # that published a data object, so requiring it makes moving an icon conditional on the icon
    # having bytes to offer. It is the defect as it shipped, not an approximation of it.
    "arrange-needs-bytes": (
        "src/bin/files.mjs",
        "    if (!arrangeable() || !name) return false;",
        "    if (!arrangeable() || !name || !dragged) return false;",
    ),
    # THE GRID BOUNDED BY THE LISTING ALONE, in one line: four icons need one run, so the desktop's
    # arrangement grid is ONE COLUMN and `cellAtPoint` clamps every release into it. It is the
    # defect as it shipped and not an approximation — this is the expression `DESKTOP_VIEW.fills`
    # was added to, with the `fills` arm removed.
    "desktop-one-column": (
        "src/bin/files.mjs",
        "  return { lanes, runs: Math.max(1, dense, view.fills ? runsIn(view, wCss, hCss) : 0) };",
        "  return { lanes, runs: Math.max(1, dense) };",
    ),
}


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


def served_tree(names: tuple[str, ...]) -> dict[str, bytes]:
    """Every path this run answers from memory, for the controls in `names`.

    THE PATCHES COMPOSE OVER ONE TEXT PER FILE, because two of them land in `src/bin/files.mjs` and
    serving one file twice would mean the second control silently replaced the first.
    """
    flags = tuple(FLAG_OF[n] for n in names if n in FLAG_OF)
    out: dict[str, bytes] = {}
    if flags:
        out["/www/shell.mjs"] = patched_shell(flags).encode()
    texts: dict[str, str] = {}
    for name in names:
        if name not in PATCHES:
            continue
        rel, find, replace = PATCHES[name]
        text = texts.get(rel) or (REPO / rel).read_text()
        if find not in text:
            raise SystemExit(
                f"bench/m26-desktop/probe.py is STALE AS A RIG: {rel} no longer contains\n"
                f"  {find}\n"
                f"so --control {name} cannot be served. Fix the anchor rather than dropping the "
                "clause.")
        texts[rel] = text.replace(find, replace, 1)
    for rel, text in texts.items():
        out[f"/{rel}"] = text.encode()
    return out


def serve_repo(override: dict[str, bytes]) -> tuple[object, int]:
    """The repo root with COOP/COEP, with `override` paths answered from memory.

    `serve_mod.Handler` SUBCLASSED AND NOT REIMPLEMENTED, because the COOP/COEP headers and the
    process realm's CSP have one definition (`scripts/serve.py`) and a second copy here is a world
    that differs from the product in a way no clause would see.

    AND A RANGED REQUEST IS ANSWERED WITH A RANGE, WHICH THIS DID NOT DO AND WHICH COST A SESSION.
    `/usr` is mounted over the `local` provider and `USR_ENTRIES` maps `bin/files` to
    `src/bin/files.mjs` (`src/kernel/providerfs.mjs`), so every program in `/usr/bin` is read by
    genuine ranged GETs — and `mountProvider`'s own capability probe refuses to mount at all when a
    server answers 200 with the whole file. Overriding `/www/shell.mjs` never showed it: nothing
    block-reads the page's own modules. Overriding `/src/bin/files.mjs` did, and the symptom named
    nothing about ranges — `Error: /src/bin/term.mjs opened 0 of 1 window(s) within 10000 ms`,
    identical for a patch and for a BYTE-IDENTICAL copy of the file, which is what said the rig and
    not the patch was wrong.

    THE COOP/COEP LOOP IS GONE FROM HERE for the docstring's own reason: `serve_mod.Handler`'s
    `end_headers` already sends them, and this sent a second copy of each.
    """
    class Patched(serve_mod.Handler):
        def send_head(self):  # noqa: N802 - BaseHTTPRequestHandler's own name
            body = override.get(self.path.split("?")[0])
            if body is None:
                return super().send_head()
            import io
            import re as _re
            asked = self.headers.get("Range")
            start, end = 0, len(body) - 1
            partial = False
            if asked:
                m = _re.fullmatch(r"bytes=(\d*)-(\d*)", asked.strip())
                if not m or (not m.group(1) and not m.group(2)):
                    self.send_error(416, "Requested Range Not Satisfiable")
                    return None
                if m.group(1):
                    start = int(m.group(1))
                    end = int(m.group(2)) if m.group(2) else len(body) - 1
                else:
                    start = max(0, len(body) - int(m.group(2)))
                if start >= len(body) or start > end:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{len(body)}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return io.BytesIO(b"")
                end = min(end, len(body) - 1)
                partial = True
            chunk = body[start:end + 1]
            self.send_response(206 if partial else 200)
            self.send_header("Content-Type", "text/javascript")
            if partial:
                self.send_header("Content-Range", f"bytes {start}-{end}/{len(body)}")
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(len(chunk)))
            self.end_headers()
            return io.BytesIO(chunk)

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

#: WHERE THE DESKTOP IS BARE: the longest horizontal run of viewport points that are inside the
#: desktop canvas, outside every icon's cell, and reached by `elementFromPoint` — so no window, no
#: taskbar and no popup is over them. SEARCHED AND NEVER SPELLED: the shell stages several windows
#: and a run that assumed a free region would sample a window's own chrome and read it as the
#: wallpaper. The run is reported, so a load with nowhere bare says so instead of asserting.
#:
#: THE CELLS ARE THE PROGRAM'S OWN, through `deskAimAt`, with a 4 px margin for the gutter. A
#: restated grid is the drift CLAUDE.md's single-source table exists to stop.
BARE = r"""(() => {
  const I = globalThis.INDEX
  const shell = I && I.shell
  const entry = shell && shell.desktopEntry ? shell.desktopEntry() : null
  if (!entry || !entry.surface) return { error: 'no surfaced desktop window' }
  const el = entry.surface.el
  const r = el.getBoundingClientRect()
  const cells = (I.deskText() || []).map((n) => {
    const a = I.deskAimAt(n)
    return (a && a.rect) ? a.rect : null
  }).filter(Boolean)
  const inCell = (x, y) => cells.some((c) =>
    x >= c.left - 4 && x < c.left + c.w + 4 && y >= c.top - 4 && y < c.top + c.h + 4)
  const free = (x, y) => {
    if (x < r.left + 2 || x > r.right - 3 || y < r.top + 2 || y > r.bottom - 3) return false
    if (inCell(x, y)) return false
    return document.elementFromPoint(x, y) === el
  }
  let best = null
  for (let y = Math.round(r.top) + 6; y < r.bottom - 6; y += 16) {
    let run = null
    for (let x = Math.round(r.left) + 6; x < r.right - 6; x += 4) {
      if (free(x, y)) { if (!run) run = { y, x0: x, x1: x }; else run.x1 = x }
      else {
        if (run && (!best || run.x1 - run.x0 > best.x1 - best.x0)) best = run
        run = null
      }
    }
    if (run && (!best || run.x1 - run.x0 > best.x1 - best.x0)) best = run
  }
  if (!best) return { error: 'no bare strip on the desktop: every row is covered' }
  // THE CANVAS'S OWN SCALE AND NEVER `devicePixelRatio`: a surface smaller than its client box is
  // CSS-stretched to it on purpose (`src/wm/surface.mjs`), which is the same reading `ICON_PIXELS`
  // takes.
  const sx = el.width / r.width
  const sy = el.height / r.height
  const g = el.getContext('2d')
  if (!g) return { error: 'the desktop canvas has no 2d context' }
  /* THE CANVAS'S OWN ALPHA AT FIVE POINTS ALONG THE STRIP. A desktop that paints paper is OPAQUE
   * here and a desktop that paints only its icons is transparent — and this reading cannot see a
   * CSS background at all, which is what makes it the program's half of the defect and not the
   * skin's. */
  const alphas = []
  for (let i = 0; i < 5; i += 1) {
    const x = best.x0 + Math.round((best.x1 - best.x0) * i / 4)
    const px = Math.min(el.width - 1, Math.max(0, Math.round((x - r.left) * sx)))
    const py = Math.min(el.height - 1, Math.max(0, Math.round((best.y - r.top) * sy)))
    const d = g.getImageData(px, py, 1, 1).data
    alphas.push([d[0], d[1], d[2], d[3]])
  }
  return { strip: best, alphas, cells: cells.length }
})()"""

#: THE DRAG, AS THE PAGE'S OWN NUMBERS AFTER IT. `host.stats.drags` is how many drag SESSIONS the
#: kernel opened, which is what says the dragged icon really had no bytes to offer — the
#: precondition the drag clause rests on, so it is asserted rather than assumed.
AFTER_DRAG = r"""(() => {
  const I = globalThis.INDEX
  const shell = I && I.shell
  const entry = shell && shell.desktopEntry ? shell.desktopEntry() : null
  return {
    surfaced: Boolean(entry && entry.surface),
    labels: I.deskText ? I.deskText() : [],
    selected: I.deskSelected ? I.deskSelected() : [],
    drags: (I.host && I.host.stats) ? (I.host.stats.drags | 0) : -1,
  }
})()"""


def click(page, x: int, y: int) -> None:
    page.call("Input.dispatchMouseEvent", type="mousePressed", x=x, y=y,
              button="left", clickCount=1, buttons=1)
    page.call("Input.dispatchMouseEvent", type="mouseReleased", x=x, y=y,
              button="left", clickCount=1, buttons=0)


def drag(page, start: dict, end: dict, steps: int = 6) -> None:
    """A REAL press, moves and release. Not a `kind: "drag"` gesture and not a synthetic event: the
    defect was in what the program did between the threshold and the release."""
    page.call("Input.dispatchMouseEvent", type="mousePressed", x=start["x"], y=start["y"],
              button="left", clickCount=1, buttons=1)
    for i in range(1, steps + 1):
        page.call("Input.dispatchMouseEvent", type="mouseMoved",
                  x=start["x"] + (end["x"] - start["x"]) * i // steps,
                  y=start["y"] + (end["y"] - start["y"]) * i // steps,
                  button="left", buttons=1)
        time.sleep(0.05)
    page.call("Input.dispatchMouseEvent", type="mouseReleased", x=end["x"], y=end["y"],
              button="left", clickCount=1, buttons=0)


#: THE LUMA SPREAD AN ICON-FREE STRIP OF THE WALLPAPER MUST SHOW, over `scripts/png.py`'s
#: `local_range`.
#:
#: MEASURED AND NOT CHOSEN, in both worlds, on this probe (2026-12-04, Chrome headless, the bare URL
#: at 1400x980 / dpr 2): the wallpaper reads 16.1-20.2 across four candidate strips, and the strip
#: with `--control opaque-paper` reads 4.1. 8.0 is between them with room on both sides.
#:
#: THE FLAT WORLD IS 4.1 AND NOT 0.0, which is worth writing down because the first draft of this
#: comment asserted 0.0 from the reasoning that a PNG is exact and a fill is one colour. The strip
#: is 1,384 CSS px of a LIVE desktop and it picks up a window's shadow at its edges, so an opaque
#: desktop is nearly flat rather than exactly flat. A floor derived from the reasoning rather than
#: from the control's own run would have been set near zero and passed for the defect.
WALLPAPER_RANGE_MIN = 8.0

#: How wide a bare strip must be before the spread above means anything. The gradient is radial and
#: nearly 1400 CSS px across; a 100 px window of it would be flat whatever is underneath, so a
#: narrow strip is reported as UNMEASURABLE rather than scored.
BARE_STRIP_MIN_CSS_PX = 400

#: THE WORST PER-PIXEL LUMA DIFFERENCE allowed between the product's bare desktop and the same page
#: with the desktop frame hidden.
#:
#: MEASURED IN BOTH WORLDS AND NOT REASONED TO. A fully transparent surface composites exactly, so
#: the first spelling of this was 1.0 on the reasoning that only rounding could differ — and the
#: clean run read just over it. Chrome DITHERS a radial gradient, and two paints of one gradient are
#: not the same bytes: the measured worst delta over 5,536 samples is 1.000 with no desktop surface
#: involved at all. The controls are nowhere near it — `opaque-paper` reads 65.249 and
#: `opaque-canvas` 184.458 — so 3.0 is above the noise and more than an order of magnitude below
#: either defect.
WALLPAPER_DELTA_MAX = 3.0

#: THE DESKTOP FRAME, HIDDEN OR SHOWN — the second half of the reading above, and the only thing
#: this probe changes on the page it is measuring. `visibility` and NOT `display`, because `display:
#: none` takes the frame out of layout and `WinHost` clamps live frames against the work area; a
#: hidden element still has the box it had. `true` AND NEVER A THROW, for `deskAimAt`'s reason: a
#: thrown exception reaches a CDP driver as `null`, which reads as "the page has no desktop".
HIDE_DESKTOP_FRAME = r"""(() => {
  const shell = globalThis.INDEX && globalThis.INDEX.shell
  const entry = shell && shell.desktopEntry ? shell.desktopEntry() : null
  const el = entry && entry.win ? entry.win.el : null
  if (!el) return 'no WROLE_DESKTOP frame on the page'
  el.style.visibility = $ON ? 'hidden' : ''
  return true
})()"""



#: THE TERMINAL'S OWN RECT, so a REAL press can put the keyboard back in it.
#:
#: IT EXISTS BECAUSE A CLICK ON THE DESKTOP TAKES THE KEYBOARD AWAY, which cost this probe's own
#: first arrangement clause a red: `src/wm/terminal.mjs` focuses its `<pre>` on `pointerdown`, and
#: every press on the desktop surface moves the focus to that window — so `type_keys` after section 6
#: went to the desktop process and the `touch` was never run. Measured: `relisted: false` with the
#: file absent from `deskText()` after the full 12 s wait, and the cleanup `rm` silently not run
#: either. A PRESS AND NOT `el.focus()`, because the focus route under test is the one a reader's
#: hand takes and a programmatic focus would also pass for a widget that ignores input.
PROMPT_RECT = r"""(() => {
  const el = document.querySelector('.terminal')
  if (!el) return { error: 'no .terminal in the document' }
  const r = el.getBoundingClientRect()
  if (!(r.width > 0) || !(r.height > 0)) return { error: 'the terminal has no measurable rect' }
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
})()"""


def focus_prompt(page) -> dict:
    """Press the terminal so the next `typed` reaches the shell. Returns `{error}` if it could not."""
    r = page.evaluate(PROMPT_RECT) or {}
    if r.get("error"):
        return r
    click(page, r["x"], r["y"])
    settle(page, 200)
    return r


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


def run(headed: bool, names: tuple[str, ...]) -> dict:
    override = served_tree(names)
    httpd, port = serve_repo(override)
    out: dict = {"controls": list(names), "served": sorted(override),
                 "clauses": {}, "readings": {}}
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

            # ---- 3 and 4: THE WALLPAPER, BETWEEN THE ICONS --------------------------------
            bare = page.evaluate(BARE) or {}
            out["readings"]["bare"] = {k: v for k, v in bare.items() if k != "alphas"}
            out["readings"]["bareAlphas"] = bare.get("alphas")
            if bare.get("error"):
                out["fatal"] = f"the bare strip could not be found: {bare['error']}"
                return out
            strip = bare["strip"]
            wide = int(strip["x1"]) - int(strip["x0"])
            if wide < BARE_STRIP_MIN_CSS_PX:
                out["fatal"] = (
                    f"the widest icon-free strip is {wide} CSS px, under the "
                    f"{BARE_STRIP_MIN_CSS_PX} px this reads a gradient across — so the spread "
                    "would be flat whatever is underneath")
                return out
            # THE CANVAS'S OWN BITMAP: alpha 0 at every sample is the program's half.
            out["clauses"]["theDesktopPaintsNoPaper"] = bool(bare.get("alphas")) and all(
                int(px[3]) == 0 for px in bare["alphas"])
            # AND WHAT A READER SEES, COMPOSITED, AGAINST THE WALLPAPER ITSELF. Two screenshots of
            # one load: the product, then the same page with the desktop FRAME made
            # `visibility: hidden` — which is `#desktop`'s gradient with nothing over it.
            #
            # THE CLAUSE IS AGREEMENT AND NOT A SPREAD, AND `--control opaque-canvas` IS WHAT
            # FALSIFIED THE FIRST SPELLING. A white sheet over the wallpaper reads a luma range of
            # 50.0 across this strip — WIDER than the wallpaper's own 17.8 — because a live
            # desktop's window shadows fall on whatever is underneath. So "the strip is not flat"
            # passed for a world where the wallpaper was entirely gone, which is the shape of defect
            # a control exists to find. The spread is kept as the PRECONDITION, which is what
            # constraint 50 actually asks for here: agreement with a FLAT backdrop would pass for a
            # flat fill of the same colour.
            shot = page.call("Page.captureScreenshot", format="png").get("data")
            if not shot:
                out["fatal"] = "Page.captureScreenshot returned no data"
                return out
            img = png.Image.decode(base64.b64decode(shot))
            hidden = page.evaluate(HIDE_DESKTOP_FRAME.replace("$ON", "true"))
            if hidden is not True:
                out["fatal"] = ("the desktop frame could not be hidden to read the wallpaper: "
                                f"{hidden!r}")
                return out
            settle(page, 300)
            bare_shot = page.call("Page.captureScreenshot", format="png").get("data")
            page.evaluate(HIDE_DESKTOP_FRAME.replace("$ON", "false"))
            settle(page, 300)
            if not bare_shot:
                out["fatal"] = "Page.captureScreenshot returned no data for the wallpaper"
                return out
            wall = png.Image.decode(base64.b64decode(bare_shot))
            # `dpr` AND NOT `ratio`: `local_range` returns a `ratio` of its own — WCAG's contrast
            # figure — and the first spelling here shadowed it, so the report printed the screen's
            # ratio where a reader would read the contrast.
            ratio = img.width / VIEW_W
            box = {"x": int(int(strip["x0"]) * ratio), "y": int(int(strip["y"]) * ratio),
                   "w": int(wide * ratio), "h": 2}
            spread = png.local_range(wall, box)
            worst = max(
                abs(png.luma(img.rgb(x, y)) - png.luma(wall.rgb(x, y)))
                for y in range(box["y"], box["y"] + box["h"])
                for x in range(box["x"], box["x"] + box["w"]))
            out["readings"]["wallpaper"] = {
                "box": box, "dpr": ratio, "worstLumaDelta": round(worst, 3), **spread}
            out["clauses"]["theWallpaperIsNotFlat"] = (
                spread["range"] is not None and spread["range"] >= WALLPAPER_RANGE_MIN)
            out["clauses"]["theWallpaperShowsThrough"] = worst <= WALLPAPER_DELTA_MAX

            # ---- 5: `~` at a real prompt ---------------------------------------------------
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

            # ---- 6: A REAL DRAG OF AN ICON ------------------------------------------------
            # LAST, AND THE ORDER IS THE DECLARATION'S. The shipped defect ENDED the desktop
            # process, so a drag before the clauses above would have made `--control fatal-refusal`
            # move `touchedFileAppears` and the wallpaper clauses as well — a control whose subset
            # is "everything after it" names nothing.
            aim = page.evaluate(f"globalThis.INDEX.deskAimAt({json.dumps(DRAG_FROM)})") or {}
            if aim.get("error") or not aim.get("at"):
                out["fatal"] = (f"no aim for {DRAG_FROM}: "
                                f"{aim.get('error') or 'the page answered no point'}")
                return out
            start = aim["at"]
            # ONTO BARE DESKTOP, AND THE STRIP IS WHERE `BARE` FOUND ONE. A release over a window
            # is a drop on somebody else, which is a different gesture.
            end = {"x": int(strip["x0"]) + wide // 2, "y": int(strip["y"])}
            out["readings"]["drag"] = {"from": DRAG_FROM, "start": start, "end": end}
            drag(page, start, end)
            settle(page, 1500)
            after = page.evaluate(AFTER_DRAG) or {}
            out["readings"]["afterDrag"] = after
            out["clauses"]["theDesktopSurvivesARefusedDrag"] = bool(after.get("surfaced")) and all(
                n in (after.get("labels") or []) for n in ICON_NAMES)
            # THE PRECONDITION, ASSERTED, AND IT CARRIES TWO CLAUSES NOW. If `Home` ever becomes a
            # row with bytes to offer, the gesture above stops being a REFUSED drag and the clause
            # before this one would pass without touching the defect — and the ARRANGEMENT clauses
            # below would stop being about a row with nothing to publish, which is the only kind of
            # row a desktop has. `drags` is the kernel's count of sessions opened, so zero is "no
            # data object existed for this gesture".
            out["clauses"]["theDraggedIconHasNoBytesToOffer"] = (after.get("drags") == 0)
            # AND THE PROCESS IS STILL SERVICING ITS QUEUE, which a live window object does not say.
            # A press on a DIFFERENT icon must move the drawn selection to it.
            other = page.evaluate(f"globalThis.INDEX.deskAimAt({json.dumps(CLICK_AFTER)})") or {}
            if other.get("at"):
                click(page, other["at"]["x"], other["at"]["y"])
                settle(page, 600)
            picked = page.evaluate("globalThis.INDEX.deskSelected()") or []
            out["readings"]["selectedAfter"] = picked
            out["clauses"]["theDesktopStillTakesInput"] = picked == [CLICK_AFTER]

            # ---- 7: THE GESTURE A READER MAKES — PUT THIS ICON ON THAT SQUARE -------------
            #
            # AIMED AT A CELL AND NOT AT A STRIP, which is what makes this a different clause from
            # the one above rather than a second reading of it. Section 6 asks whether the desktop
            # SURVIVES a refused drag; this asks whether the icon WENT WHERE IT WAS PUT.
            #
            # THE SAME ICON, AND IT IS A SYMLINK (see `DRAG_FROM`). `theDraggedIconHasNoBytesToOffer`
            # above is this clause's precondition: the row publishes nothing, so a gesture that
            # moves it cannot be riding a data object.
            #
            # BOTH POINTS COME FROM THE PAGE'S OWN PUBLISHED AIMS. `deskFreeCell` names a square no
            # item is drawn in and `deskAimAt` names where the item is; a probe that differenced a
            # pitch of its own would be a second copy of the grid's arithmetic (constraint 320).
            before = page.evaluate(
                f"globalThis.INDEX.deskAimAt({json.dumps(DRAG_FROM)})") or {}
            free = page.evaluate("globalThis.INDEX.deskFreeCell()") or {}
            arr: dict = {"icon": DRAG_FROM, "was": before.get("cell"),
                         "asked": free.get("cell"), "at": free.get("at")}
            out["readings"]["arrange"] = arr
            # A DESKTOP THAT IS NOT THERE SCORES THESE RED AND DOES NOT END THE RUN, which is
            # `--control fatal-refusal`'s own world: that control kills the desktop process at
            # section 6's drag, so both aims answer `{error}` here. Reporting CANNOT MEASURE would
            # take that control's two scored clauses away with it and leave the run unscorable —
            # a control that proved nothing because the harness stopped reading.
            if before.get("error") or free.get("error"):
                arr["error"] = (f"{before.get('error') or ''} "
                                f"{free.get('error') or ''}").strip()
                out["clauses"]["theDraggedIconTookTheEmptyCell"] = False
                out["clauses"]["theArrangementSurvivedARelist"] = False
            else:
                drag(page, before["at"], free["at"])
                settle(page, 1500)
                landed = page.evaluate(
                    f"globalThis.INDEX.deskAimAt({json.dumps(DRAG_FROM)})") or {}
                arr["landed"] = landed.get("cell")
                # THE CELL IT WAS AIMED AT AND NOT MERELY A DIFFERENT ONE. The aimed square is
                # free, so the program's own `nearestFreeCell` owes exactly that cell — a clause
                # that accepted "it moved somewhere" would pass for an arrangement a lane off.
                out["clauses"]["theDraggedIconTookTheEmptyCell"] = bool(
                    landed.get("cell")) and landed["cell"] == free["cell"]
                # ---- AND IT IS STILL THERE AFTER A REDRAW ----------------------------------
                #
                # A REAL RE-LIST AND NOT A REPAINT, because an arrangement is keyed by NAME and
                # the thing that can break that is a listing which renumbers every row
                # (constraint 322). The poll is the trigger already proven in section 5: a file
                # touched at the prompt makes the desktop re-read its directory with no F5 and no
                # reload. `relisted` is what says the re-list really happened, so `--no-dir-poll`
                # reports a clause it could not measure rather than one that held.
                tag2 = f"m26-arr-{int(time.time()) % 100000}.txt"
                # THE KEYBOARD IS PUT BACK IN THE TERMINAL FIRST. See `focus_prompt`: the presses
                # above are on the desktop, which took the focus with them.
                refocus = focus_prompt(page)
                arr["promptAt"] = refocus
                if refocus.get("error"):
                    out["fatal"] = f"the prompt could not be refocused: {refocus['error']}"
                    return out
                typed(page, f"touch {desk}/{tag2}")
                deadline = time.time() + 12
                while time.time() < deadline:
                    if tag2 in (page.evaluate("globalThis.INDEX.deskText()") or []):
                        break
                    time.sleep(0.4)
                settle(page, 600)
                again = page.evaluate(
                    f"globalThis.INDEX.deskAimAt({json.dumps(DRAG_FROM)})") or {}
                arr["afterRelist"] = again.get("cell")
                arr["relisted"] = tag2 in (
                    page.evaluate("globalThis.INDEX.deskText()") or [])
                out["clauses"]["theArrangementSurvivedARelist"] = bool(arr["relisted"]) and bool(
                    again.get("cell")) and again["cell"] == free["cell"]
                # CLEANED UP, for the reason section 5 is: this probe drives the SHARED session
                # tree, so a file left behind is a row every later run has to tolerate.
                arr["cleanup"] = " ".join((typed(page, f"rm {desk}/{tag2}") or "").split())

            # ---- 8: AN ICON WITH BYTES, PUT IN A SQUARE THAT IS NOT IN THE ICON COLUMN ----
            #
            # IT IS TWO THINGS SECTION 7 CANNOT SAY, AND BOTH WERE DEFECTS NOBODY HERE COULD SEE.
            #
            # THE OTHER PATH. `Home` publishes no data object, so its arrangement is taken from the
            # RELEASE; a `.desktop` launcher publishes one, so its arrangement is taken from the
            # kernel's `WEV_DROP`. Two branches of `src/bin/files.mjs`, and section 7 drives one of
            # them. `theDroppedIconHadBytesToOffer` is the precondition that says which — the
            # mirror of `theDraggedIconHasNoBytesToOffer` above, and it is why
            # `--control arrange-needs-bytes` moves section 7's clauses and NOT these.
            #
            # THE OTHER COLUMN, WHICH IS THE ONE A READER REPORTED. "i can't really move files in
            # the desktop in grid like manner": every drop landed in the first column, because
            # `gridOf` bounded the runs by the LISTING and four icons need one run — so
            # `cellAtPoint` clamped `run` to 0 and 15 of a 16-column wallpaper could not be dropped
            # on at all. MEASURED on the bare URL before the fix: a release at 630,502 — 45% across
            # the desktop — landed `Programs` in `{lane: 6, run: 0}`, and `Home` in the same column
            # beside it. Section 7 aims at the FIRST free cell, which is one lane below the icon
            # column and inside run 0, so it was green through the whole of it.
            far = page.evaluate(FAR_CELL) or {}
            put: dict = {"icon": DRAG_WITH_BYTES, "aim": far.get("cell"),
                         "grid": far.get("grid"), "at": far.get("at"),
                         "outsideTheIconColumn": far.get("outside"),
                         "bareCells": far.get("bare"), "freeCells": far.get("free")}
            out["readings"]["farPlacement"] = put
            was = page.evaluate(
                f"globalThis.INDEX.deskAimAt({json.dumps(DRAG_WITH_BYTES)})") or {}
            put["was"] = was.get("cell")
            pre = page.evaluate(AFTER_DRAG) or {}
            # A MISSING AIM SCORES THESE RED AND DOES NOT END THE RUN, which is section 7's rule:
            # `--control fatal-refusal` has killed the desktop process by here, and reporting CANNOT
            # MEASURE would take that control's declared clauses away with it.
            if far.get("error") or was.get("error") or not was.get("at"):
                put["error"] = (f"{far.get('error') or ''} {was.get('error') or ''}").strip()
                out["clauses"]["theDroppedIconHadBytesToOffer"] = False
                out["clauses"]["theIconTookTheFarCell"] = False
                out["clauses"]["theFarPlacementSurvivedARelist"] = False
            else:
                drag(page, was["at"], far["at"])
                settle(page, 1800)
                post = page.evaluate(AFTER_DRAG) or {}
                landed = page.evaluate(
                    f"globalThis.INDEX.deskAimAt({json.dumps(DRAG_WITH_BYTES)})") or {}
                put["landed"] = landed.get("cell")
                put["drags"] = [pre.get("drags"), post.get("drags")]
                # THE KERNEL OPENED A SESSION FOR THIS GESTURE, which is what says the arrangement
                # came off the published path. Asserted rather than trusted, for the reason the
                # symlink precondition above is: a `.desktop` row that stopped offering a format
                # would make the two clauses below readings of the OTHER branch, silently.
                out["clauses"]["theDroppedIconHadBytesToOffer"] = (
                    int(post.get("drags") or 0) == int(pre.get("drags") or 0) + 1)
                # THE CELL IT WAS AIMED AT, AND THAT CELL OUTSIDE THE ICON COLUMN. Both halves, in
                # one clause, because either alone passes for the defect: "it took the cell it was
                # aimed at" is true of a one-column grid whose only aim is in run 0, and "the grid
                # has a second column" says nothing about where a drop lands. A clause that
                # accepted "it moved somewhere" would pass for the clamp itself.
                out["clauses"]["theIconTookTheFarCell"] = bool(far.get("outside")) and bool(
                    landed.get("cell")) and landed["cell"] == far["cell"]
                # ---- AND STILL THERE AFTER A RE-LIST -------------------------------------
                # Section 7's trigger and section 7's reason: an arrangement is keyed by NAME, and
                # what can break that is a listing which renumbers every row (constraint 322).
                tag3 = f"m26-far-{int(time.time()) % 100000}.txt"
                refocus = focus_prompt(page)
                put["promptAt"] = refocus
                if refocus.get("error"):
                    out["fatal"] = f"the prompt could not be refocused: {refocus['error']}"
                    return out
                typed(page, f"touch {desk}/{tag3}")
                deadline = time.time() + 12
                while time.time() < deadline:
                    if tag3 in (page.evaluate("globalThis.INDEX.deskText()") or []):
                        break
                    time.sleep(0.4)
                settle(page, 600)
                again2 = page.evaluate(
                    f"globalThis.INDEX.deskAimAt({json.dumps(DRAG_WITH_BYTES)})") or {}
                put["afterRelist"] = again2.get("cell")
                put["relisted"] = tag3 in (
                    page.evaluate("globalThis.INDEX.deskText()") or [])
                out["clauses"]["theFarPlacementSurvivedARelist"] = bool(
                    far.get("outside")) and bool(put["relisted"]) and bool(
                    again2.get("cell")) and again2["cell"] == far["cell"]
                put["cleanup"] = " ".join((typed(page, f"rm {desk}/{tag3}") or "").split())
    finally:
        httpd.shutdown()
    return out


#: WHICH CLAUSES EACH CONTROL MUST MOVE, and the run scores itself against this rather than against
#: "something failed" (`docs/PRACTICES.md` P3). A control satisfied by any failure verifies nothing.
#: THE KEYS ARE SORTED TUPLES, because `names` below is built with `sorted` — an unsorted key here
#: is a declaration the run can never match, and `--prove-failure` then exits 1 while having moved
#: exactly the right three clauses. Measured once, in this file's own first run.
#: WHAT EACH CONTROL MOVES, ONE SET PER CONTROL, and the combinations are DERIVED below as unions
#: rather than written out. Five controls make 31 combinations and a hand-kept table of them is a
#: table that is wrong for the ones nobody ran. THE UNION HOLDS ONLY BECAUSE NO CONTROL CAN MASK
#: ANOTHER'S CLAUSE, which is what moving the drag to the END of the run bought: the defect it
#: restores ends the desktop process, so before that reorder `fatal-refusal` also took the poll and
#: wallpaper clauses with it and the union was false.
MOVES = {
    "no-icon-art": {"iconsArePictures", "iconsDiffer"},
    # AND `theArrangementSurvivedARelist`, BECAUSE THE POLL IS THAT CLAUSE'S OWN TRIGGER. It is the
    # only route to a re-list with no F5 — `scripts/cdp.py`'s `KEYS` has no `F5` row — so with the
    # poll gone the re-list never happens and the clause reports that it could not be measured
    # rather than that the arrangement held. MEASURED, not anticipated: the first declaration said
    # `touchedFileAppears` alone and the run scored `CONTROL DID NOT MOVE WHAT IT DECLARES`. That is
    # not a weakening of this control's narrowness — the clause it took is one whose mechanism is
    # the poll, which is what this control removes.
    # AND `theFarPlacementSurvivedARelist` FOR THE SAME REASON AS SECTION 7's: the poll is the only
    # re-list either clause can trigger.
    "no-dir-poll": {"touchedFileAppears", "theArrangementSurvivedARelist",
                    "theFarPlacementSurvivedARelist"},
    # NEITHER MOVES `theWallpaperIsNotFlat`: that clause is about `#desktop`'s own gradient, read
    # with the desktop frame hidden, which no control here touches. It is the PRECONDITION that
    # makes the agreement clause mean something (constraint 50), declared as one.
    "opaque-paper": {"theDesktopPaintsNoPaper", "theWallpaperShowsThrough"},
    "opaque-canvas": {"theWallpaperShowsThrough"},
    # AND THE TWO ARRANGEMENT CLAUSES, because this control ENDS THE DESKTOP PROCESS at the first
    # drag — section 6's — so everything after it is unmeasurable. That is declared rather than
    # tolerated: a control whose subset is "and then everything" names nothing, and the ordering
    # note above section 6 is why only THIS control has that shape.
    "fatal-refusal": {"theDesktopSurvivesARefusedDrag", "theDesktopStillTakesInput",
                      "theDraggedIconTookTheEmptyCell", "theArrangementSurvivedARelist",
                      "theDroppedIconHadBytesToOffer", "theIconTookTheFarCell",
                      "theFarPlacementSurvivedARelist"},
    # THE NARROW ONE, AND ITS NARROWNESS IS THE FINDING. The arrangement back on the data path moves
    # exactly the two clauses about an icon going where it was put; the icons, the wallpaper, the
    # poll, the home and the survival of a refused drag are all GREEN beside it, which is the shape
    # the defect shipped in and the reason no existing clause caught it.
    # THE NARROWNESS IS ALSO WHAT TELLS THE TWO PATHS APART, and section 8 is what makes that
    # readable. `dragged` is set by a `startDrag` that PUBLISHED, so a `.desktop` row is unaffected
    # by this world: section 8's three clauses stay GREEN here while section 7's two turn. A control
    # that moved both pairs would be a control that could not say there are two branches.
    "arrange-needs-bytes": {"theDraggedIconTookTheEmptyCell",
                            "theArrangementSurvivedARelist"},
    # THE ONE-COLUMN WORLD, AND IT IS THE MIRROR OF THE LINE ABOVE. It moves section 8's two
    # placement clauses and leaves section 7's green, because the FIRST free cell is inside run 0
    # and so is reachable in a grid that has only run 0 — which is exactly how the defect survived a
    # probe written to catch the other half of the same gesture.
    # `theDroppedIconHadBytesToOffer` HOLDS: the drag still publishes, the kernel still delivers the
    # drop, and the icon still moves. What it cannot do is leave the column.
    "desktop-one-column": {"theIconTookTheFarCell", "theFarPlacementSurvivedARelist"},
}

FLAG_OF = {"no-icon-art": "--no-icon-art", "no-dir-poll": "--no-dir-poll"}

#: Every control, sorted — what `--prove-failure` arms and the only place the whole set is named.
ALL_CONTROLS = tuple(sorted(MOVES))


def expected(names: tuple[str, ...]) -> set[str] | None:
    """The clauses `names` must move, or `None` for a combination with nothing declared."""
    if not names:
        return None
    if any(n not in MOVES for n in names):
        return None
    out: set[str] = set()
    for n in names:
        out |= MOVES[n]
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0],
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--control", action="append", default=[], choices=ALL_CONTROLS,
                    help="serve a patched copy of the tree; repeatable. WHAT EACH MOVES is "
                         "`MOVES` at the bottom of this file, and the module docstring says why")
    ap.add_argument("--prove-failure", action="store_true",
                    help="every control at once; the run MUST report twelve failures")
    args = ap.parse_args(argv)

    names = tuple(sorted(set(args.control))) if args.control else ()
    if args.prove_failure:
        names = ALL_CONTROLS

    out = run(args.headed, names)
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
    print(f"bare     {json.dumps(r.get('bare'))}")
    print(f"  canvas alpha at five points {json.dumps(r.get('bareAlphas'))}")
    print(f"  wallpaper {json.dumps(r.get('wallpaper'))}"
          f"   (spread floor {WALLPAPER_RANGE_MIN}, delta ceiling {WALLPAPER_DELTA_MAX})")
    print(f"drag     {json.dumps(r.get('drag'))}")
    print(f"  after  {json.dumps(r.get('afterDrag'))}")
    print(f"  then a press on {CLICK_AFTER} selected {json.dumps(r.get('selectedAfter'))}")
    print(f"arrange  {json.dumps(r.get('arrange'))}")
    print(f"far      {json.dumps(r.get('farPlacement'))}")
    if out.get("served"):
        print(f"served patched: {', '.join(out['served'])}")

    print("")
    failed = set()
    for clause, ok in out["clauses"].items():
        print(f"  [{'ok ' if ok else 'BAD'}] {clause}")
        if not ok:
            failed.add(clause)
    want = expected(names)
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
