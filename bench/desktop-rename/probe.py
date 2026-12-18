#!/usr/bin/env python3
"""Can a file be renamed from the desktop? The bare URL, driven, and the field read off the canvas.

The subject is the product URL (constraint 283). `www/index.html` reads no query string, so every
control here is served as a patched copy of one source file, which is `bench/m26-dragname/`'s
mechanism and `bench/m26-desktop/serve_repo`'s server.

The gestures were already there and the drawing was not, which is what this probe was written to
separate. Measured on the bare URL at 1400x980 / dpr 2 before the change: F2 over a selected desktop
icon did open the edit, typing did reach the draft, Enter did move the inode, and `ls ~/Desktop`
showed the new name. What a reader could not do was read the name they were typing —
`src/bin/files.mjs`'s `cellItem` drew the draft as a centred mono run bounded by `DLT_ELLIPSIS` and
a 76 px label box, and that flag is declared and not implemented by the renderer (constraint 355).
`probe-rename.txt` drew as `be-rename.` inside the field with `txt` on the wallpaper beside it: both
ends of the name off the box, and no mark anywhere saying it had been cut. So the clauses below are
about the field and about the filesystem, and the two are kept apart — a rename that lands with an
illegible box is exactly the state this change found, and one clause for both could not say so.

What each control moves, declared here and scored by the run (`docs/PRACTICES.md` P3):

  --control field-in-the-cell  `renameField` bounds the box by the cell's own label box again. The
                               desktop's cell is `DESKTOP_VIEW.cellW` 80 px, so the box holds ten
                               mono characters and the name's twenty-five cannot fit. MOVES
                               `theWholeNameIsInTheField` and `theFieldIsWiderThanItsCell`; HOLDS
                               `theDrawnNameFitsItsPlate`, because `tailTo` still bounds the draft
                               to the narrow box, and HOLDS both filesystem clauses — which is the
                               whole point: the rename lands either way, and landing was never what
                               was missing.
  --control as-it-shipped      the same, AND the raw draft back in place of `tailTo`'s bounded one:
                               the world this change was written against. MOVES
                               `theDrawnNameFitsItsPlate`, `theFieldIsWiderThanItsCell` and
                               `theFieldShowsACaret`, and HOLDS `theWholeNameIsInTheField` —
                               complementary to the control above rather than a superset of it. See
                               `MOVES`: the shipped world drew the whole name and drew it outside
                               the box, which is why one clause for both could not have caught it.
  --control no-caret           the caret fill goes. MOVES `theFieldShowsACaret` ALONE — a box with
                               the right words and no insertion point is a box a reader cannot tell
                               from a label, which is a separate claim from what it says.
  --control field-ignores-the-viewport
                               the overlay drawn without `inView`, clamped into the SURFACE rather
                               than the viewport: `renameField`'s first spelling, which a critic
                               found and no run had. The desktop flows in columns, so a scroll moves
                               the x axis and a cell off the left edge has a negative x — clamped to
                               the surface, the box is pinned at the edge over a different file's
                               name and still takes keys. MOVES `theScrolledAwayFieldIsGone` ALONE.
  --prove-failure              all four, ONE AT A TIME; the run must report each one's own subset.

The field is read off the desktop's own canvas and never off a screenshot. `Surface` is the one
renderer of a display list (M8) and it records every run and every rect it drew, so sampling those
is a reading of the drawing rather than of a PNG this script cropped.

And it cannot be read through `INDEX.deskText()`, which is why `RUNS` exists: `www/deskgrid.mjs`'s
`labelPoints` excludes every `DLT_MONO` run so the grid's own type line stays out of the item-label
reading, and an open rename field is a mono run. The exclusion is deliberate and correct; the
consequence is that a driver asserting the field has to go to the surface directly.
"""
from __future__ import annotations

import argparse
import json
import pathlib
import sys
import time

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts"))
sys.path.insert(0, str(REPO / "bench" / "m26-desktop"))

import cdp  # noqa: E402
import probe as m26  # noqa: E402

#: The fixture and what it becomes. Both are LONGER than the ten mono characters a desktop cell's
#: label box holds, which is the whole reason either name is this shape: a fixture that fitted the
#: cell would pass under `--control field-in-the-cell` and the control would verify nothing.
FIXTURE = "probe-rename.txt"
RENAMED = "renamed-by-the-reader.txt"

#: The second phase's world: a viewport small enough that the desktop's icons overflow it, and
#: enough filler files to make them. Sized from the program's own `scrollMaxFor` over
#: `VIEW_BY_ID.desktop` — 0 CSS px of travel for the 9 icons this desktop ships at 360x380, and 242
#: for 20 — but that figure is how the numbers were CHOSEN and is not what the run asserts: the
#: clause reads the first lane leaving the screen off the drawing, because the arithmetic answers
#: the same number over a desktop no wheel ever moved.
NARROW_W = 360
NARROW_H = 420
FILLER_STEM = "filler-"
FILLERS = 12

#: How far to scroll, as ticks of a wheel. The desktop flows in columns, so `scrollBy` moves the x
#: axis; `CELL_GAP` plus a cell is 86 px, so this is several lanes' worth past the clamp either way.
WHEEL_PX = 120
WHEEL_TICKS = 6

#: The anchors, one or more per control. A list and not A single triple, because `as-it-shipped`
#: needs two edits to rebuild one world and a control that could only make one edit would have to be
#: split into two worlds neither of which is the one that shipped.
BOX_IN_CELL = (
    "src/bin/files.mjs",
    "    const w = Math.min(Math.max(1, within.w - PAD * 2), Math.max(label.w, want));",
    "    const w = label.w;",
)
RAW_DRAFT = (
    "src/bin/files.mjs",
    "    const shown = tailTo(editing.draft, monoFit(w - PAD * 2, TEXT_PX));",
    "    const shown = editing.draft;",
)

PATCHES: dict[str, tuple[tuple[str, str, str], ...]] = {
    "field-in-the-cell": (BOX_IN_CELL,),
    "as-it-shipped": (BOX_IN_CELL, RAW_DRAFT),
    "no-caret": ((
        "src/bin/files.mjs",
        "    fill(ops, x + PAD + Math.ceil(shown.length * TEXT_PX * MONO_ADVANCE_PER_PX), "
        "label.y + 2,\n      1, LABEL_H - 4, FOCUS_RING);",
        "",
    ),),
    # The overlay drawn for a row that has scrolled out, clamped into the surface rather than the
    # viewport: the first spelling of `renameField`, found by a critic and not by a run.
    "field-ignores-the-viewport": (
        (
            "src/bin/files.mjs",
            "      if (inView(editedCell)) renameField(fieldOps, editedCell, viewRect);",
            "      renameField(fieldOps, editedCell, viewRect);",
        ),
        (
            "src/bin/files.mjs",
            "    const x = Math.min(Math.max(within.x + PAD, label.x + (label.w - w) / 2),\n"
            "      within.x + within.w - PAD - w);",
            "    const x = Math.min(Math.max(PAD, label.x + (label.w - w) / 2), "
            "clientW - PAD - w);",
        ),
    ),
}

#: Which clauses each control MUST move. Scored by the run, never trusted from the docstring.
#:
#: The first two are complementary and not nested, which the run taught rather than the design.
#: `field-in-the-cell` keeps `tailTo`, so the narrow box gets a CLIPPED run: the glyphs fit and the
#: name is cut. `as-it-shipped` drops `tailTo`, so the same box gets the WHOLE name and the glyphs
#: overrun it. Each control satisfies the clause the other breaks, which is what says the two
#: clauses are independent — "the whole name" and "inside the box" are one requirement only when
#: both are asserted, and the world that shipped passed the first of them.
#:
#: And the caret rides with the run, which is a consequence and not a second defect: it is drawn
#: after the last glyph, so an unbounded run puts it off the plate too. `no-caret` is what
#: attributes the clause to the caret's own fill — it moves that one and nothing else.
MOVES: dict[str, set[str]] = {
    "field-in-the-cell": {"theWholeNameIsInTheField", "theFieldIsWiderThanItsCell"},
    "as-it-shipped": {"theDrawnNameFitsItsPlate", "theFieldIsWiderThanItsCell",
                      "theFieldShowsACaret"},
    "no-caret": {"theFieldShowsACaret"},
    "field-ignores-the-viewport": {"theScrolledAwayFieldIsGone"},
}

#: The open field as the desktop's surface recorded it: the mono run, the plate behind it, the
#: outline, the caret, and the measured width of the run's own glyphs.
#:
#: The width is measured with `measureText` AT THE RUN'S own font, which is the only reading that
#: can tell a run that fits its plate from one that overruns it: `MONO_ADVANCE_PER_PX` is the
#: program's declared upper bound and asserting against it would be asserting the program's own
#: arithmetic back at itself. The font string mirrors `src/wm/surface.mjs`'s one line
#: (`${weight}${size}px ${family}`) and `MONO_FAMILY` is imported from `/src/abi.mjs` rather than
#: spelled here. A width recorded by `Surface` itself would cost a `measureText` per run per frame
#: in the one renderer, for a figure only a driver reads — so the restated line stays here, named.
#:
#: Every number comes back in surface px, which is the unit `Surface` records in. The caller divides
#: by the measured scale where it wants CSS px and nowhere else.
RUNS = r"""(async () => {
  const shell = globalThis.INDEX && globalThis.INDEX.shell
  const entry = shell && shell.desktopEntry ? shell.desktopEntry() : null
  if (!entry || !entry.surface) return { error: 'no surfaced desktop window' }
  const { MONO_FAMILY, DLT_MONO } = await import('/src/abi.mjs')
  const rep = entry.surface.report()
  const draft = String($DRAFT)
  const mono = (rep.runs || []).filter((r) => (r.flags & DLT_MONO) !== 0)
  /* The field's run is found by its text and not by its index. A desktop draws no other mono run —
   * `DESKTOP_VIEW.sub` is false, so there is no type line — but an index would silently find the
   * wrong run the first time one is added. The tail form is accepted as well as the whole name,
   * because a name too long for the surface is supposed to arrive clipped. */
  const run = mono.find((r) => r.text && (draft.endsWith(r.text)
    || (r.text.startsWith('...') && draft.endsWith(r.text.slice(3)))))
  if (!run) return { error: 'no mono run holds the draft', monoRuns: mono.map((r) => r.text) }
  const g = entry.surface.el.getContext('2d')
  g.font = `${run.size}px ${MONO_FAMILY}`
  const drawn = g.measureText(run.text).width
  const rects = rep.rects || []
  /* The plate is the filled rect the run sits inside, and the outline the unfilled one over the
   * same box. Both are found by containment rather than by colour: a palette is a scheme away
   * from being a different number, and "the run is inside this box" is what the clauses assert. */
  const holds = (r) => run.x >= r.x && run.x <= r.x + r.w
    && run.y >= r.y && run.y <= r.y + r.h
  const plate = rects.filter((r) => r.fill && holds(r)).pop() || null
  const outline = plate
    ? rects.find((r) => !r.fill && r.x === plate.x && r.y === plate.y && r.w === plate.w) || null
    : null
  /* The caret is a one-CSS-px fill after the text and inside the plate. Its width is the stroke
   * width the program asked for, scaled — `max(1, px(1))` — so it is read as "narrow" against the
   * plate rather than against a device-pixel literal. */
  const caret = plate
    ? rects.find((r) => r.fill && r.w > 0 && r.w <= Math.max(2, plate.h / 4)
      && r.x >= run.x && r.x <= plate.x + plate.w
      && r.y >= plate.y && r.y + r.h <= plate.y + plate.h + 1) || null
    : null
  const css = entry.surface.extent().cssW
  return {
    scale: css > 0 ? rep.w / css : 1,
    run: { x: run.x, y: run.y, size: run.size, text: run.text },
    drawn,
    plate: plate && { x: plate.x, y: plate.y, w: plate.w, h: plate.h },
    outlined: Boolean(outline),
    caret: caret && { x: caret.x, w: caret.w },
  }
})()"""


def served_tree(names: tuple[str, ...]) -> dict[str, bytes]:
    """Every path this run answers from memory, for the controls in `names`."""
    texts: dict[str, str] = {}
    for name in names:
        for rel, find, replace in PATCHES[name]:
            text = texts.get(rel) or (REPO / rel).read_text()
            if find not in text:
                raise SystemExit(
                    f"bench/desktop-rename/probe.py is stale as a rig: {rel} no longer contains\n"
                    f"  {find!r}\n"
                    f"so --control {name} cannot be served. Fix the anchor rather than dropping "
                    "the clause.")
            texts[rel] = text.replace(find, replace, 1)
    return {f"/{rel}": text.encode() for rel, text in texts.items()}


def wait_for_icon(page, name: str, want: float = 30.0) -> list[str]:
    """Poll the desktop's own labels until `name` is drawn. `pollDir` is the only re-list this
    probe drives; F5 would need the keyboard, and the keyboard is the subject here."""
    labels: list[str] = []
    deadline = time.time() + want
    while time.time() < deadline:
        labels = page.evaluate("globalThis.INDEX.deskText()") or []
        if name in labels:
            return labels
        time.sleep(0.4)
    return labels


def read_field(page, draft: str) -> dict:
    return page.evaluate(RUNS.replace("$DRAFT", json.dumps(draft)), await_promise=True) or {}


def run(headed: bool, names: tuple[str, ...]) -> dict:
    override = served_tree(names)
    httpd, port = m26.serve_repo(override)
    out: dict = {"controls": list(names), "served": sorted(override),
                 "clauses": {}, "readings": {}}
    args = () if headed else ("--headless=new",)
    try:
        with cdp.Browser(extra_args=args) as browser:
            page = browser.page()
            page.emulate_device(width=m26.VIEW_W, height=m26.VIEW_H, scale_factor=2, mobile=False)
            page.navigate(f"http://127.0.0.1:{port}/www/")
            phase = ""
            deadline = time.time() + 120
            while time.time() < deadline:
                phase = page.evaluate("String((globalThis.INDEX||{}).phase||'')") or ""
                if phase == "live":
                    break
                time.sleep(0.5)
            out["readings"]["phase"] = phase
            if phase != "live":
                out["fatal"] = f"the bare URL never reached phase 'live' (phase={phase!r})"
                return out
            m26.settle(page, 1500)

            # ---- the fixture, at a REAL prompt ------------------------------------------------
            at = m26.focus_prompt(page)
            if at.get("error"):
                out["fatal"] = f"no prompt to type at: {at['error']}"
                return out
            out["readings"]["touch"] = " ".join(
                (m26.typed(page, f"touch ~/Desktop/{FIXTURE}") or "").split())
            labels = wait_for_icon(page, FIXTURE)
            if FIXTURE not in labels:
                out["fatal"] = f"{FIXTURE} never appeared on the desktop: {labels}"
                return out

            # ---- select it, and open the rename with F2 --------------------------------------
            aim = page.evaluate(f"globalThis.INDEX.deskAimAt({json.dumps(FIXTURE)})") or {}
            if aim.get("error"):
                out["fatal"] = f"no aim for the icon: {aim['error']}"
                return out
            out["readings"]["cell"] = aim.get("cell")
            # A real press: it selects the icon AND moves the keyboard onto the desktop's canvas,
            # which is the route a reader's hand takes. `el.focus()` would pass for a surface that
            # ignores input.
            m26.click(page, aim["at"]["x"], aim["at"]["y"])
            m26.settle(page, 300)
            out["readings"]["selected"] = page.evaluate("globalThis.INDEX.deskSelected()") or []
            page.press("F2")
            m26.settle(page, 400)
            opened = read_field(page, FIXTURE)
            out["readings"]["opened"] = opened

            # ---- type the new name, and read the field mid-edit -------------------------------
            for _ in range(len(FIXTURE)):
                page.press("Backspace")
            page.type_keys(RENAMED)
            m26.settle(page, 400)
            field = read_field(page, RENAMED)
            out["readings"]["field"] = field

            # ---- commit, and ask the FILESYSTEM ----------------------------------------------
            page.press("Enter")
            m26.settle(page, 700)
            out["readings"]["labels"] = wait_for_icon(page, RENAMED, 10.0)
            m26.focus_prompt(page)
            out["readings"]["ls"] = " ".join((m26.typed(page, "ls ~/Desktop") or "").split())

            # ---- the clauses ----------------------------------------------------------------
            # the precondition, asserted and not assumed: without a selected icon F2 renames
            # nothing and every clause below would pass or fail for the wrong reason.
            out["clauses"]["theIconWasSelected"] = FIXTURE in out["readings"]["selected"]
            # F2 OPENED A field over the icon, drawn as a plate with an outline: a box with no
            # outline over a wallpaper is not a box a reader can see the edges of.
            out["clauses"]["theFieldOpenedOnTheIcon"] = bool(
                not opened.get("error") and opened.get("plate") and opened.get("outlined"))
            # and it holds the whole NAME. `...` in the drawn text is the tail form, which is honest
            # for a name too long for the surface and wrong for one this desktop has room for.
            out["clauses"]["theWholeNameIsInTheField"] = (
                (field.get("run") or {}).get("text") == RENAMED)
            # and the glyphs fit the plate they are drawn on, measured. This is the one clause an
            # unimplemented `DLT_ELLIPSIS` cannot satisfy, and `as-it-shipped` is the world that
            # moves it — see `MOVES` for why narrowing the box alone does not.
            plate, drawn = field.get("plate") or {}, field.get("drawn")
            run_x = (field.get("run") or {}).get("x")
            out["clauses"]["theDrawnNameFitsItsPlate"] = bool(
                plate and isinstance(drawn, (int, float)) and run_x is not None
                and run_x >= plate["x"] and run_x + drawn <= plate["x"] + plate["w"])
            # and the box is wider than the cell it belongs to, which is what gives it that room.
            # `cellW` comes from the program's own view row, scaled by the surface's measured ratio,
            # so this restates neither the pitch nor the chrome.
            cell_w = page.evaluate(
                "(async()=>{const {FILES_METRICS:M}=await import('/src/bin/files.mjs');"
                "return M.VIEW_BY_ID.desktop.cellW})()", await_promise=True)
            out["readings"]["cellW"] = cell_w
            out["clauses"]["theFieldIsWiderThanItsCell"] = bool(
                plate and cell_w and plate["w"] > cell_w * float(field.get("scale") or 1))
            # and it carries A CARET, which is what says the box is taking keys.
            out["clauses"]["theFieldShowsACaret"] = bool(field.get("caret"))
            # and the rename reached the filesystem. Two readings, because the desktop's own list is
            # drawn from a `readdir` it took itself and `ls` is a second process asking the kernel.
            out["clauses"]["theDesktopDrewTheNewName"] = RENAMED in out["readings"]["labels"]
            out["clauses"]["theFilesystemHoldsTheNewName"] = (
                RENAMED in out["readings"]["ls"] and FIXTURE not in out["readings"]["ls"])

            # ---- and the field does not outlive its row's place on screen --------------------
            # A scroll does not cancel a rename, so the field has to go when its own cell leaves the
            # viewport. The desktop flows in columns, so `scroll` is the x axis and a vertical wheel
            # moves it sideways, and it scrolls only when the icons overflow — which the fillers and
            # the small viewport are for.
            #
            # The fillers are made at the wide size, because the prompt has to be reachable to make
            # them: the first spelling resized first, and the click `focus_prompt` makes landed
            # nowhere, so `touch` returned the empty string and the whole phase ran over a desktop
            # that could not scroll. The clause caught the rig rather than the code.
            fillers = " ".join(f"~/Desktop/{FILLER_STEM}{n}" for n in range(FILLERS))
            out["readings"]["fill"] = " ".join((m26.typed(page, f"touch {fillers}") or "").split())
            wait_for_icon(page, f"{FILLER_STEM}0")
            page.emulate_device(width=NARROW_W, height=NARROW_H, scale_factor=2, mobile=False)
            m26.settle(page, 1200)
            narrow = page.evaluate("globalThis.INDEX.deskText()") or []
            out["readings"]["narrowLabels"] = narrow
            if len(narrow) < 2:
                out["fatal"] = f"the narrow desktop drew {len(narrow)} icon(s), so there is no lane"
                return out
            # The target and its companion are read off the drawing and not named here: the sort
            # order is the program's, and a hard-coded first name is a fixture that goes stale the
            # day the seed changes. Both are in the first lane, which is the lane a rightward scroll
            # takes off the screen — the companion is what says the scroll HAPPENED, since the
            # target's own label is replaced by the field and would be absent either way.
            target, companion = narrow[0], narrow[1]
            out["readings"]["scrollPair"] = {"target": target, "companion": companion}
            aim0 = page.evaluate(f"globalThis.INDEX.deskAimAt({json.dumps(target)})") or {}
            if aim0.get("error"):
                out["fatal"] = f"no aim for {target} after the resize: {aim0['error']}"
                return out
            m26.click(page, aim0["at"]["x"], aim0["at"]["y"])
            m26.settle(page, 300)
            page.press("F2")
            m26.settle(page, 400)
            before_scroll = read_field(page, target)
            out["readings"]["beforeScroll"] = before_scroll
            for _ in range(WHEEL_TICKS):
                page.call("Input.dispatchMouseEvent", type="mouseWheel",
                          x=aim0["at"]["x"], y=aim0["at"]["y"], deltaX=0, deltaY=WHEEL_PX,
                          button="none", buttons=0, pointerType="mouse")
                time.sleep(0.08)
            m26.settle(page, 400)
            after_labels = page.evaluate("globalThis.INDEX.deskText()") or []
            after_scroll = read_field(page, target)
            out["readings"]["afterLabels"] = after_labels
            out["readings"]["afterScroll"] = after_scroll
            # The precondition, measured off the drawing and not computed. The first spelling
            # asserted `scrollMaxFor`'s arithmetic, which is a figure the program would answer on a
            # desktop that had not moved at all — so the clause below passed over a wheel that did
            # nothing. What has to be true is that the first lane left the screen.
            out["clauses"]["theFirstLaneScrolledOffTheScreen"] = bool(
                before_scroll.get("plate") and companion in narrow
                and companion not in after_labels)
            # And the defect this clause is for: the field clamped into the surface rather than
            # the viewport and was drawn whatever its cell's x had become, so a row scrolled
            # off the left left its box pinned at the edge over a different file's name, still
            # taking keys.
            out["clauses"]["theScrolledAwayFieldIsGone"] = bool(after_scroll.get("error"))

            # ---- the fixtures go --------------------------------------------------------------
            page.emulate_device(width=m26.VIEW_W, height=m26.VIEW_H, scale_factor=2, mobile=False)
            m26.settle(page, 800)
            m26.focus_prompt(page)
            out["readings"]["cleanup"] = " ".join(
                (m26.typed(page, f"rm ~/Desktop/{RENAMED} {fillers}") or "").split())
    finally:
        httpd.shutdown()
    return out


def expected(names: tuple[str, ...]) -> set[str] | None:
    """Which clauses MUST be red for `names`, or None for a clean run.

    One control at a time is the only honest union, which is why `--prove-failure` runs them
    separately: `as-it-shipped` already contains `field-in-the-cell`'s edit, so serving both is
    the same tree twice and serving any two is a third world rather than the sum of two.
    """
    if not names:
        return None
    moved: set[str] = set()
    for n in names:
        moved |= MOVES[n]
    return moved


def report(r: dict, names: tuple[str, ...]) -> int:
    """Print one world's readings and clauses, and score it against what `names` declares."""
    print(f"controls {list(r.get('controls') or [])}")
    print(f"served   {r.get('served')}")
    print(f"field    {json.dumps(r['readings'].get('field'))}")
    print(f"ls       {r['readings'].get('ls')}")
    if r.get("fatal"):
        print(f"FATAL    {r['fatal']}")
        return 3
    red = {k for k, v in r["clauses"].items() if not v}
    for k in sorted(r["clauses"]):
        print(f"{'ok  ' if r['clauses'][k] else 'FAIL'} {k}")
    want = expected(names)
    if want is None:
        print(f"{len(r['clauses']) - len(red)} of {len(r['clauses'])}")
        return 0 if not red else 1
    print(f"{len(r['clauses']) - len(red)} of {len(r['clauses'])}  "
          f"moved {sorted(red)}  declared {sorted(want)}")
    if red != want:
        print(f"control mismatch: it moved {sorted(red)} and declares {sorted(want)}. "
              "A control satisfied by any failure verifies nothing.")
        return 4
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--control", action="append", default=[], choices=sorted(PATCHES),
                    help="serve one shipped defect and score which clauses it moves")
    ap.add_argument("--prove-failure", action="store_true",
                    help="every control, ONE AT A TIME; the run must report each one's subset")
    ap.add_argument("--headed", action="store_true")
    a = ap.parse_args(argv)

    if a.prove_failure:
        worst = 0
        for name in sorted(PATCHES):
            print(f"==== --control {name} ====")
            rc = report(run(a.headed, (name,)), (name,))
            worst = max(worst, rc)
            print("")
        if worst == 0:
            print("the proof SUCCEEDED: every control moved exactly the clauses it declares")
        return worst

    names = tuple(dict.fromkeys(a.control))
    rc = report(run(a.headed, names), names)
    if rc == 0 and names:
        print("the proof SUCCEEDED: the control moved exactly the clauses it declares")
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
