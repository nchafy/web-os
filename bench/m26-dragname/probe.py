#!/usr/bin/env python3
"""WHAT FOLLOWS THE CURSOR WHEN A READER DRAGS A FILE? The bare URL, driven, and the chip read.

WHY IT EXISTS. The owner dragged a desktop icon and reported: "when dragging them instead of
showing icon/filename it shows 'obj5' or something". Measured on the bare URL before the fix, mid
drag, at `document.querySelector('[data-drag-image]').textContent`:

    Programs      ->  "obj 5"     (host.stats.drags 1, formats [DOBJ_TEXT, DOBJ_PATHS])
    Recycle Bin   ->  "obj 6"     (host.stats.drags 2, same formats)

`src/wm/winhost.mjs` was writing the DATA OBJECT'S INTEGER ID into the chip, because the page is the
only side with pixels and it had no name to draw: the `DOBJ_PATHS` payload that holds the dragged
path is kernel-owned and reached by fd (constraints 240, 241), and a page is not a process. The name
is derived in `src/kernel/dataobj.mjs`' `dragLabel` now and rides the `win-drag` message the gesture
already sends, which is `win_items`' division at a third moment (D39): the kernel owns what the
words SAY and the page owns the pixels they are drawn with.

NO REGISTERED CHECK COULD HAVE CAUGHT IT AND THAT IS THE POINT. `bench/m10-data/shell.py` reads
`[data-drag-image="1"]:not([hidden])` as a BOOLEAN — "a chip is up" — and nothing anywhere read its
text. An inert chip and a correct one are the same reading.

THE FIXTURE IS A FILE THIS PROBE CREATES AT A REAL PROMPT, and the name is chosen rather than
borrowed: `dragme.txt` is not a string the page has anywhere else, so a chip reading it cannot be a
coincidence of some label that happened to be lying around. It is removed again at the end — a
fixture left in the shared session tree is what `scripts/check.py --negative leaves-its-tree` is
aimed at.

WHAT EACH CONTROL MOVES, DECLARED HERE AND SCORED BY THE RUN:

  --control obj-id-label   `src/wm/winhost.mjs` writes `obj ${this.drag.obj}` again, which is the
                           defect exactly as it shipped. MOVES BOTH name clauses —
                           `theChipCarriesTheFilesName` and `theChipIsTheKernelsOwnWords`.
  --control no-kernel-name the `name:` field is dropped from `src/kernel/dataobj.mjs`' `win-drag`
                           post, so the page is sent no name at all. MOVES
                           `theChipCarriesTheFilesName` ALONE, and HOLDS
                           `theChipIsTheKernelsOwnWords` — which is the whole reason there are two
                           name clauses. The second one is the only thing that says the page draws
                           WHAT IT WAS SENT and invents nothing: a fallback in `winhost.mjs` would
                           keep the file's name on screen in this world and would turn that clause
                           red, while the first clause would stay green and the division would be
                           fiction with every expectation passing.
  --control undressed-chip `src/wm/aero.mjs`' chip rule gets its `.aero-desktop ` ancestor back, so
                           it matches nothing: `install()` puts that class on the DESKTOP ELEMENT
                           and the chip is appended to `document.body`, which makes it that
                           element's SIBLING. MOVES `theChipIsDressed` ALONE and HOLDS both name
                           clauses, which is what says the WORDS and the DRESSING are two facts —
                           the chip shipped with the right words and no plate, and a reader met
                           system text over a dark wallpaper.
  --prove-failure          every control, ONE AT A TIME, each scored against its own subset. NOT
                           all at once, and that is measured: with the first two trees served
                           together the chip reads `obj 6`, so `obj-id-label` writes words over the
                           ones `no-kernel-name` removed and `theChipIsUp` comes back GREEN. A
                           combined world is a third world, not the union of two.

`theChipIsDressed` EXISTS BECAUSE A CONTROL HERE FOUND A SECOND DEFECT, which is the strongest
argument this file carries for scoring a control rather than declaring one. `--control
no-kernel-name` was declared to leave `theChipIsUp` alone, on the reasoning that a nameless chip is
still a small blank pill — `padding: 3px 7px` and a background. It read `{w: 0, h: 0}`. The rule was
`.aero-desktop .drag-image`, the class is on the DESKTOP ELEMENT, and `#dragBegan` appends the chip
to `document.body`: the two are SIBLINGS, so the selector had never matched anything and the chip
was the page's inherited 14 px MONOSPACE text with no plate under it. The selector is scoped by the
SHEET now, and the same control reads `{w: 14, h: 6}` — so `theChipIsUp` holds in that world and the
subsets above are what the runs score.

`theChipIsUp` IS A CLAUSE ABOUT SPACE OCCUPIED AND NOT ABOUT LEGIBILITY, and 14x6 is why that is
worth saying: a chip with no words is a plate a reader will not read anything off. The WORDS are
`theChipCarriesTheFilesName`'s and the PLATE is `theChipIsDressed`'s. Three clauses because they are
three facts, and each control above turns a different one of them.

An object with NO path list has NO name (`dragLabel` answers `""`), and the path-less and
multi-path answers are `bench/m26-dragname/probe.mjs`' eight clauses under plain node, because
neither is reachable through the product: `startDrag` writes exactly one path and refuses a row with
no format.

THE RIG IS `bench/m26-desktop/probe.py`'s, IMPORTED AND NOT COPIED — the patched-tree server, the
settle, the real press/move/release and the prompt typing. That probe drives the same URL for the
same reason, and a second copy of a COOP/COEP server is a world that differs from the product in a
way no clause here would see. If an anchor it owns moves, this run says STALE AS A RIG and stops.
"""
from __future__ import annotations

import argparse
import json
import pathlib
import re
import sys
import time

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts"))
sys.path.insert(0, str(REPO / "bench" / "m26-desktop"))

import cdp  # noqa: E402
import probe as m26  # noqa: E402

#: THE FIXTURE'S NAME. A file created at the prompt, dragged, then removed.
FIXTURE = "dragme.txt"

#: The two tree patches, as `(path, find, replace)`. One line each, and each restores exactly one
#: half of the shipped defect. A patch whose `find` is gone raises rather than silently serving the
#: product, because a control that did not apply is a control that proved nothing.
PATCHES: dict[str, tuple[str, str, str]] = {
    "obj-id-label": (
        "src/wm/winhost.mjs",
        "    this.dragEl.textContent = this.drag.name;",
        "    this.dragEl.textContent = `obj ${this.drag.obj}`;",
    ),
    "no-kernel-name": (
        "src/kernel/dataobj.mjs",
        "      name: dragLabel(obj.payload.get(DOBJ_PATHS)),\n",
        "",
    ),
    # THE ANCESTOR BACK ON THE SELECTOR. `install()` puts `.aero-desktop` on the DESKTOP ELEMENT and
    # `#dragBegan` appends the chip to `document.body`, so the chip is that element's SIBLING and a
    # descendant selector matches nothing — which is how the chip shipped undressed.
    "undressed-chip": (
        "src/wm/aero.mjs",
        "\n.drag-image {",
        "\n.aero-desktop .drag-image {",
    ),
}

#: WHICH CLAUSES EACH CONTROL MUST MOVE. Scored by the run, not trusted from the docstring.
MOVES: dict[str, set[str]] = {
    "obj-id-label": {"theChipCarriesTheFilesName", "theChipIsTheKernelsOwnWords"},
    "no-kernel-name": {"theChipCarriesTheFilesName"},
    "undressed-chip": {"theChipIsDressed"},
}

#: THE CHIP, AS A READER MEETS IT: the element `WinHost` builds, read out of the DOM mid-gesture.
#: Its TEXT and not the host's record of it — the record is read separately, and the two being
#: compared is what `theChipIsTheKernelsOwnWords` asserts.
CHIP = r"""(() => {
  const el = document.querySelector('[data-drag-image]')
  if (!el) return { present: false }
  const r = el.getBoundingClientRect()
  /* THE DRESSING, AS A COMPUTED STYLE AND NEVER AS A BOX SIZE OR A SCREENSHOT. A box size is
   * circumstantial — it moves with the text, with the font and with the ratio — and a screenshot of
   * a chip over a dark wallpaper cannot tell an unpainted plate from a painted one. These are the
   * properties `src/wm/aero.mjs`' rule declares, read off the element the rule is meant to match. */
  const s = getComputedStyle(el)
  return { present: true, hidden: Boolean(el.hidden), text: el.textContent,
           box: { w: Math.round(r.width), h: Math.round(r.height) },
           style: {
             background: s.backgroundColor, color: s.color, shadow: s.boxShadow,
             padTop: s.paddingTop, padLeft: s.paddingLeft, radius: s.borderTopLeftRadius,
             font: `${s.fontSize} ${s.fontFamily}`,
           } }
})()"""

#: WHAT AN UNDRESSED ELEMENT HAS, which is the BROWSER'S own default and not a number out of
#: `src/wm/aero.mjs`. The clause below is written against these rather than against the rule's
#: values, so it restates none of Aero's constants and cannot drift when one of them changes — a
#: chip dressed differently is still dressed, and a chip with NO rule matching it reads exactly
#: this. `rgba(0, 0, 0, 0)` is Chrome's spelling of a transparent background.
BARE_BACKGROUND = "rgba(0, 0, 0, 0)"
BARE_SHADOW = "none"
BARE_PADDING = "0px"

#: THE GESTURE, AS THE PAGE'S OWN NUMBERS. `drags` is how many sessions the KERNEL opened, so it is
#: what says the fixture really had bytes to offer — the precondition the name clauses rest on, and
#: a desktop is mostly made of rows that have none (`bench/m26-desktop/probe.py` §7b).
SESSION = r"""(() => {
  const I = globalThis.INDEX
  const h = I && I.host
  if (!h) return { error: 'no host on the page' }
  return {
    drags: (h.stats ? h.stats.drags : -1) | 0,
    obj: h.drag ? (h.drag.obj | 0) : 0,
    name: h.drag ? String(h.drag.name) : null,
    formats: h.drag ? h.drag.formats : null,
  }
})()"""


def served_tree(names: tuple[str, ...]) -> dict[str, bytes]:
    """Every path this run answers from memory, for the controls in `names`."""
    texts: dict[str, str] = {}
    for name in names:
        rel, find, replace = PATCHES[name]
        text = texts.get(rel) or (REPO / rel).read_text()
        if find not in text:
            raise SystemExit(
                f"bench/m26-dragname/probe.py is STALE AS A RIG: {rel} no longer contains\n"
                f"  {find!r}\n"
                f"so --control {name} cannot be served. Fix the anchor rather than dropping the "
                "clause.")
        texts[rel] = text.replace(find, replace, 1)
    return {f"/{rel}": text.encode() for rel, text in texts.items()}


def wait_for_icon(page, name: str, want: float = 30.0) -> list[str]:
    """Poll the desktop's own labels until `name` is drawn. `src/bin/files.mjs`' `pollDir` is the
    only re-list this probe can drive — `scripts/cdp.py`'s KEYS has no F5."""
    labels: list[str] = []
    deadline = time.time() + want
    while time.time() < deadline:
        labels = page.evaluate("globalThis.INDEX.deskText()") or []
        if name in labels:
            return labels
        time.sleep(0.4)
    return labels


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
            out["readings"]["labels"] = labels
            if FIXTURE not in labels:
                out["fatal"] = (
                    f"{FIXTURE} never appeared on the desktop, so there is nothing to drag: "
                    f"{labels}")
                return out

            # ---- the drag, and the chip mid-gesture -------------------------------------------
            aim = page.evaluate(f"globalThis.INDEX.deskAimAt({json.dumps(FIXTURE)})") or {}
            free = page.evaluate("globalThis.INDEX.deskFreeCell()") or {}
            if aim.get("error") or free.get("error"):
                out["fatal"] = (f"no aim for the gesture: {aim.get('error') or ''} "
                                f"{free.get('error') or ''}").strip()
                return out
            start, end = aim["at"], free["at"]
            out["readings"]["drag"] = {"from": aim.get("cell"), "to": free.get("cell")}
            page.call("Input.dispatchMouseEvent", type="mousePressed", x=start["x"], y=start["y"],
                      button="left", clickCount=1, buttons=1)
            chip: dict = {}
            session: dict = {}
            try:
                # READ IT MID-GESTURE AND NOT AFTER. `#dragEnded` hides the chip, so a reading taken
                # after the release is a reading of a hidden element with the text it last had.
                for i in range(1, 7):
                    page.call("Input.dispatchMouseEvent", type="mouseMoved",
                              x=start["x"] + (end["x"] - start["x"]) * i // 6,
                              y=start["y"] + (end["y"] - start["y"]) * i // 6,
                              button="left", buttons=1)
                    time.sleep(0.06)
                    if i == 4:
                        chip = page.evaluate(CHIP) or {}
                        session = page.evaluate(SESSION) or {}
            finally:
                page.call("Input.dispatchMouseEvent", type="mouseReleased",
                          x=end["x"], y=end["y"], button="left", clickCount=1, buttons=0)
            m26.settle(page, 400)
            out["readings"]["chip"] = chip
            out["readings"]["session"] = session

            # ---- the clauses ----------------------------------------------------------------
            # THE PRECONDITION, ASSERTED AND NOT ASSUMED: a row with no bytes to offer opens no
            # session, and then there is no chip and the name clauses would pass vacuously.
            out["clauses"]["theDragWasPublished"] = (
                int(session.get("drags") or 0) >= 1 and int(session.get("obj") or 0) > 0)
            # THE CHIP OCCUPIES SPACE, which is what says the gesture put something on screen. It
            # is NOT a legibility claim: `--control no-kernel-name` reads `{w: 14, h: 6}`, a plate
            # with the padding and no words. The words are the next clause's and the plate the one
            # after.
            out["clauses"]["theChipIsUp"] = bool(
                chip.get("present") and not chip.get("hidden")
                and int((chip.get("box") or {}).get("h") or 0) > 0)
            # THE DEFECT'S OWN CLAUSE: the words are the file's name.
            out["clauses"]["theChipCarriesTheFilesName"] = (chip.get("text") == FIXTURE)
            # AND THE PAGE INVENTED NONE OF THEM. `--control no-kernel-name` is what gives this
            # clause its teeth: there, the kernel sends nothing and the honest chip is EMPTY.
            out["clauses"]["theChipIsTheKernelsOwnWords"] = (
                session.get("name") is not None and chip.get("text") == session.get("name"))
            # AND IT IS DRESSED, which is a SEPARATE fact from what it says: a chip with the right
            # words and no plate is light-grey system text over a dark wallpaper. Three conjuncts
            # because one rule matching is one fact, and each is a legibility claim rather than a
            # style preference: the PLATE is what makes the words readable over any wallpaper, the
            # SHADOW's 1 px light ring is what separates the plate from a dark desktop, and the
            # PADDING is what keeps the glyphs off that ring.
            style = chip.get("style") or {}
            out["clauses"]["theChipIsDressed"] = (
                str(style.get("background")) != BARE_BACKGROUND
                and str(style.get("shadow")) != BARE_SHADOW
                and str(style.get("padTop")) != BARE_PADDING
                and str(style.get("padLeft")) != BARE_PADDING)

            # ---- the fixture goes ------------------------------------------------------------
            m26.focus_prompt(page)
            out["readings"]["cleanup"] = " ".join(
                (m26.typed(page, f"rm ~/Desktop/{FIXTURE}") or "").split())
    finally:
        httpd.shutdown()
    return out


def expected(names: tuple[str, ...]) -> set[str] | None:
    """Which clauses MUST be red for `names`, or None for a clean run.

    THE UNION IS ONLY HONEST FOR ONE CONTROL AT A TIME, which is why `--prove-failure` runs them
    SEPARATELY and this takes a single name in practice. The two worlds are not independent:
    `obj-id-label` writes words over the ones `no-kernel-name` removed, so a combined tree shows
    `obj 6` and `theChipIsUp` — which `no-kernel-name` alone moves — comes back green. A combined
    run is a THIRD world and not the union of two, and declaring the union for it would be a
    declaration no run can meet.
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
    print(f"chip     {json.dumps(r['readings'].get('chip'))}")
    print(f"session  {json.dumps(r['readings'].get('session'))}")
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
        print(f"CONTROL MISMATCH: it moved {sorted(red)} and declares {sorted(want)}. "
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
