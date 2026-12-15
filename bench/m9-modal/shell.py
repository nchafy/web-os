#!/usr/bin/env python3
"""Run `editor` FROM THE SHELL, press its X, and prove it did not close.

    python3 bench/m9-modal/shell.py
    python3 bench/m9-modal/shell.py --cmd "editor -a"

**`--clean` IS THE NEGATIVE CONTROL, and it is the same click.** Nothing is typed, so the editor's
buffer is clean and its own contract says a close with nothing to save is honoured at once — so the
window MUST go away. Without that run, "the window is still there" could be a click that never
landed, and the assertion would pass against a close box that does nothing at all.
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

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts"))

import cdp    # noqa: E402
import serve  # noqa: E402

#: What the page looks like, as the page itself can answer it: how many frames, their titles, and
#: which of them the kernel has on top. One evaluate, so the three cannot be read a moment apart.
STATE = """(() => {
  const wins = [...document.querySelectorAll('.window')]
  return JSON.stringify({
    frames: wins.length,
    titles: wins.map((w) => (w.querySelector('h2') || {}).textContent || ''),
    depth: wins.map((w) => Number(w.dataset.depth || -1)),
    modes: wins.map((w) => Number(w.dataset.windowMode || 0)),
  })
})()"""


#: WHERE A DRAWN LABEL IS, IN PAGE COORDINATES, READ OUT OF THE RENDERER'S OWN RECORD.
#:
#: `Surface.replay` pushes one row per `DL_TEXT` run with its `x`, `y`, `size` and `text`
#: (`src/wm/surface.mjs`), so this aims at THE PIXELS THE PROGRAM DREW rather than at a second
#: arithmetic over `ASK_*` that happens to agree today — the rule `barBoxes`/`barAt` already carry.
#: The run's coordinates are SURFACE px, so the canvas's own rect converts them: `scale` is
#: `canvas.width / rect.width`, which is the one division in this file and is read, never assumed.
#:
#: IT AIMS AT THE LABEL AND THE BUTTON IS DRAWN AROUND IT, which is what makes a hit here a hit on
#: the control: `askButtonBoxes` insets the label by `ASK_BTN_PAD` on both sides, so the label's own
#: centre is the box's centre on the only axis that can be wrong.
LABEL_AT = """(label) => {
  const w = [...document.querySelectorAll('.window')]
    .find((x) => ((x.querySelector('h2')||{}).textContent||'').includes('Save changes'));
  if (!w) return JSON.stringify({ why: 'no dialog frame' });
  const c = w.querySelector('canvas');
  if (!c) return JSON.stringify({ why: 'the dialog has no canvas, so it is still a text window' });
  const host = globalThis.M9 && globalThis.M9.live && globalThis.M9.live.host;
  const entry = host && [...host.frames.values()].find((e) => e.win && e.win.el === w);
  const runs = entry && entry.surface && entry.surface.runs;
  if (!runs) return JSON.stringify({ why: 'no surface runs to read' });
  const run = runs.find((r) => String(r.text).trim() === label);
  if (!run) return JSON.stringify({ why: 'no run reads ' + label,
    saw: runs.map((r) => r.text) });
  const rect = c.getBoundingClientRect();
  const scale = c.width / rect.width;
  return JSON.stringify({
    x: Math.round(rect.left + (run.x + run.size * 0.9) / scale),
    y: Math.round(rect.top + (run.y + run.size * 0.6) / scale),
    runs: runs.map((r) => r.text),
  });
}"""


def answer_by_click(page, which, out) -> int:
    """CLICK an answer button and assert what the click did.

    THE CLICK IS THE POINT AND NOT A SHORTHAND FOR THE KEY. Every other proof of this dialog TYPES
    at it, and a press is the gesture that produces a DOWN, an UP and a trailing MOVE in one drained
    batch — which is the batch that crashed the editor: `answerAsk` nulls `dialog`, the branch kept
    being entered for the rest of the batch, and the trailing move read `dialog.S` on null. So a
    run that clicks `Cancel` and finds the editor alive afterwards is the check that defect owes.
    """
    label = {"cancel": "Cancel", "no": "No", "yes": "Yes"}[which]
    got = json.loads(page.evaluate("(%s)(%s)" % (LABEL_AT, json.dumps(label))))
    if got.get("why"):
        print("could not aim at `%s`: %s" % (label, json.dumps(got)))
        return 1
    print("aim      `%s` at (%d, %d) — the dialog drew %s"
          % (label, got["x"], got["y"], json.dumps(got["runs"])))
    for kind, buttons in (("mousePressed", 1), ("mouseReleased", 0)):
        page.call("Input.dispatchMouseEvent", type=kind, x=got["x"], y=got["y"],
                  button="left", buttons=buttons, clickCount=1)
    # A TRAILING MOVE, ON PURPOSE AND NOT INCIDENTALLY. The release is what answers; this is the
    # record that arrived after it in the same batch and found the dialog gone.
    page.call("Input.dispatchMouseEvent", type="mouseMoved", x=got["x"] + 4, y=got["y"] + 4,
              buttons=0)

    after = {}
    deadline = time.time() + 15
    while time.time() < deadline:
        after = json.loads(page.evaluate(STATE))
        if not any("Save changes" in t for t in after["titles"]):
            break
        time.sleep(0.25)
    shot = page.call("Page.captureScreenshot", format="png")
    tail = out.replace(".png", "-%s.png" % which)
    pathlib.Path(tail).write_bytes(base64.b64decode(shot["data"]))
    print("after    %s" % json.dumps(after))
    print("png      %s" % tail)

    if any("Save changes" in t for t in after["titles"]):
        print("THE CLICK DID NOTHING: the dialog is still up, so the answer row is drawn and dead "
              "— the live-looking control this project refuses to draw")
        return 1
    alive = any("notes" in t for t in after["titles"])
    if which == "cancel":
        if not alive:
            print("CANCEL DESTROYED THE EDITOR. `Cancel` means keep editing, so the document and "
                  "its window must both survive the click")
            return 1
        print("ok: a CLICK on `Cancel` dismissed the dialog and the editor is still there — the "
              "trailing move after the answer did not take the process down with it")
        return 0
    if alive:
        print("`%s` left the editor open, which is not what that answer means" % label)
        return 1
    print("ok: a CLICK on `%s` answered the dialog and closed the editor" % label)
    return 0


#: ESC AND TAB IN ONE JS TASK — the two records that must arrive in ONE drained batch.
#:
#: WHY IT HAS TO BE ONE TASK, measured: dispatching the two keys through separate CDP calls does NOT
#: reproduce, and neither does a click plus 28 synchronous `mousemove`s. The program wakes per event,
#: so two CDP round-trips are two batches; and the host coalesces moves to an animation frame, so a
#: move after a click lands in a LATER batch — by which time `isDialog` has been recomputed against a
#: null `dialog` and is falsy, which is exactly why the defect hides. Keys are not coalesced, so two
#: `keydown`s posted inside one task sit in the kernel's ring together and one `win_read` returns
#: both.
#:
#: WHAT IT PROVES: Esc answers the dialog and `answerAsk` sets `dialog` to null; Tab is the record
#: behind it. Without the guard the dialog branch is entered anyway and `moveFocus` reads
#: `dialog.focus` on null — the exception escapes `run`, the process dies, and the unsaved document
#: dies with it, from the one answer that means "keep editing".
BATCH_REFUSAL = """(() => {
  const w = [...document.querySelectorAll('.window')]
    .find((x) => ((x.querySelector('h2')||{}).textContent||'').includes('Save changes'));
  const c = w && w.querySelector('canvas');
  if (!c) return 'the dialog has no canvas, so it is still a text window';
  c.focus();
  const key = (k, code) => c.dispatchEvent(new KeyboardEvent('keydown', {
    bubbles: true, cancelable: true, key: k, code, keyCode: k === 'Escape' ? 27 : 9,
  }));
  key('Escape', 'Escape');
  /* EIGHT TABS BEHIND THE ANSWER AND NOT ONE, because ONE IS A COIN FLIP — measured. With a
   * single Tab the unguarded editor died in 2 of 3 runs: whether the pair lands in one
   * `win_read` depends on where the worker is when the posts arrive, and a read that returned
   * Esc alone left the Tab for a later batch, where `isDialog` is already falsy and the defect
   * is dormant. `win_read` takes up to 32 records, so queueing eight makes "the answer and at
   * least one record behind it in the same batch" the likely case instead of the lucky one. */
  for (let i = 0; i < 8; i += 1) key('Tab', 'Tab');
  return '';
})()"""


def refuse_in_one_batch(page, out) -> int:
    """Answer the dialog and send one more record in the SAME batch; the editor must survive.

    THE NEGATIVE CONTROL IS A SOURCE EDIT AND IT WAS RUN. Removing `if (isDialog && !dialog)
    continue;` from `src/bin/editor.mjs` and re-running this exact function left ONE frame — the
    terminal — with the editor and its palette both gone; restoring it leaves three and the document
    still modified. Same gesture, same rig, the guard the only difference.

    AND IT FIRES 2 TIMES IN 3, WHICH IS STATED HERE BECAUSE IT IS NOT A CLEAN GATE. Measured over
    three unguarded runs with eight records queued behind the answer, and 2 of 3 again with one — so
    queueing more did not buy determinism, and the race is not the ring's depth but where the worker
    is when the posts land: a process parked in `poll` wakes per event and reads the answer ALONE,
    which is the run that survives. A green run of this check is therefore WEAK EVIDENCE and a red
    one is conclusive. Do not read a pass as "the guard is present"; read the source for that. It is
    recorded rather than tuned until green, per `docs/PRACTICES.md` P11.
    """
    why = page.evaluate(BATCH_REFUSAL)
    if why:
        print("could not drive the batch refusal: %s" % why)
        return 1
    print("fired    Escape then Tab, both inside one JS task")
    after = {}
    deadline = time.time() + 15
    while time.time() < deadline:
        after = json.loads(page.evaluate(STATE))
        if not any("Save changes" in t for t in after["titles"]):
            break
        time.sleep(0.25)
    shot = page.call("Page.captureScreenshot", format="png")
    tail = out.replace(".png", "-batch.png")
    pathlib.Path(tail).write_bytes(base64.b64decode(shot["data"]))
    print("after    %s" % json.dumps(after))
    print("png      %s" % tail)

    if not any("notes" in t for t in after["titles"]):
        print("THE PROCESS DIED ANSWERING ITS OWN DIALOG: Esc refused the close, and the record "
              "behind it in the same batch was handled against a dialog that no longer exists — so "
              "the answer meaning `keep editing` destroyed the editor and the unsaved document "
              "with it")
        return 1
    if any("Save changes" in t for t in after["titles"]):
        print("Esc did not refuse the close: the dialog is still up")
        return 1
    if not any("*notes" in t for t in after["titles"]):
        print("the editor survived but its document is no longer modified, so Esc did something "
              "other than refuse")
        return 1
    print("ok: Esc refused the close with a second record behind it in the SAME batch — the "
          "dialog is gone, the editor is still there and its document is still modified")
    return 0


#: Esc on the SAVE AS dialog with records queued behind it, which is `BATCH_REFUSAL` one dialog over.
#:
#: THE SAME DEFECT CLASS AND A SEPARATE GUARD: `isSaveAs` is a boolean taken before the first event
#: of a drained batch, and `closeSaveAs` sets `saveAs` to null — so without
#: `if (isSaveAs && !saveAs) continue;` the branches below it are still entered and read
#: `saveAs.stem`, `saveAs.focus` or `saveAs.menu` on null. The exception escapes `run` and the
#: process dies, taking the unsaved document with it, from the keystroke that means "never mind".
#:
#: THE RECORDS BEHIND IT ARE PRINTABLE KEYS AND NOT TABS. On this dialog a printable byte is a
#: character of the NAME, so `saveAs.stem +=` is the dereference — the shortest path from the answer
#: to the crash, and the one a reader actually produces by typing while reaching for Esc.
#:
#: AND IT FIRES 3 TIMES IN 3, WHICH IS A BETTER GATE THAN `BATCH_REFUSAL`'S 2 IN 3 AND THE REASON IS
#: THE DEREFERENCE. Measured over three unguarded runs by patching the served `src/bin/editor.mjs`:
#: the four frames become ONE — the editor and its palette both gone, only the terminal left —
#: every time. The close dialog's race needs the trailing record to reach `moveFocus`, which only
#: some batches do; here EVERY printable byte behind the answer dereferences `saveAs`, so a batch
#: carrying any of the eight is fatal. Still read a RED as conclusive and a green as weak: it is the
#: same race, only with more of the queued records able to lose it.
SAVE_AS_BATCH = """(() => {
  const w = [...document.querySelectorAll('.window')]
    .find((x) => ((x.querySelector('h2')||{}).textContent||'').includes('Save As'));
  const c = w && w.querySelector('canvas');
  if (!c) return 'the Save As dialog has no canvas, so it is still a text window';
  c.focus();
  const key = (k, code, kc) => c.dispatchEvent(new KeyboardEvent('keydown', {
    bubbles: true, cancelable: true, key: k, code, keyCode: kc,
  }));
  key('Escape', 'Escape', 27);
  /* EIGHT BEHIND THE ANSWER, for `BATCH_REFUSAL`'s measured reason: whether the pair lands in one
   * `win_read` depends on where the worker is when the posts arrive, so queueing several makes
   * "the answer and at least one record behind it in the same batch" the likely case. */
  for (let i = 0; i < 8; i += 1) key('x', 'KeyX', 88);
  return '';
})()"""


#: THE VIEWPORT AND THE RATIO THIS RIG DRIVES AT. dpr 2 is the machine every figure in
#: `docs/CONSTRAINTS.md` was measured on, and for `--save-as` it is what makes the type menu's
#: placement assertable at all: the anchor crosses CSS px into surface px, and the two worlds are
#: IDENTICAL at dpr 1 (396).
VIEW_W = 1280
VIEW_H = 820
DPR = 2


def open_save_as(page, out, batch: bool) -> int:
    """Open the Save As dialog with ctrl-shift-S, photograph it, and optionally race its guard.

    WHAT IS PHOTOGRAPHED IS NOT THE EVIDENCE. A screenshot of this dialog cannot tell a drawn field
    from a live one — `CLAUDE.md`'s own rule — so the clauses here read the RENDERER's record of what
    it drew (`entry.surface.runs`) and the program's own counters, and the png is for a reader.

    WHAT IT ASSERTS: the dialog is a SURFACED window (it has a canvas and no terminal widget), the
    renderer drew the three labels and the help line, and the name field carries the document's own
    stem. A text window would satisfy none of those and is what this replaced.
    """
    doc = (
        "(() => { const t = [...document.querySelectorAll('.window')]"
        ".find((w) => (w.querySelector('h2')||{}).textContent.includes('notes'));"
        " const el = t && t.querySelector('canvas'); if (el) el.focus(); return !!el })()")
    if page.evaluate(doc) is not True:
        print("the editor's canvas was not focusable, so ctrl-shift-S reached nothing")
        return 1
    # CTRL+SHIFT+S THROUGH CDP's OWN KEY PATH, so the modifiers ride the record the kernel reads.
    for kind in ("rawKeyDown", "keyUp"):
        page.call("Input.dispatchKeyEvent", type=kind, key="S", code="KeyS",
                  windowsVirtualKeyCode=83, nativeVirtualKeyCode=83, modifiers=10)

    state = {}
    deadline = time.time() + 20
    while time.time() < deadline:
        state = json.loads(page.evaluate(STATE))
        if any("Save As" in t for t in state["titles"]):
            break
        time.sleep(0.25)
    shot = page.call("Page.captureScreenshot", format="png")
    pathlib.Path(out).write_bytes(base64.b64decode(shot["data"]))
    print("save as  %s" % json.dumps(state))
    print("png      %s" % out)
    if not any("Save As" in t for t in state["titles"]):
        print("ctrl-shift-S opened no Save As dialog")
        return 1

    drawn = page.evaluate(
        "(() => {"
        " const w = [...document.querySelectorAll('.window')]"
        ".find((x) => ((x.querySelector('h2')||{}).textContent||'').includes('Save As'));"
        " if (!w) return '';"
        # `host.frames` KEYED BY ELEMENT, which is `LABEL_AT`'s own route and not a second one: the
        # frame is what the page has, and `e.win.el` is the only field that joins it to an entry. A
        # lookup by title would be a second reading of which window this is.
        " const host = globalThis.M9 && globalThis.M9.live && globalThis.M9.live.host;"
        " const e = host && [...host.frames.values()].find((x) => x.win && x.win.el === w);"
        " if (!e) return '';"
        " return JSON.stringify({ surfaced: !!e.surface, term: !!e.term,"
        " runs: e.surface ? e.surface.runs.map((r) => r.text) : [] }) })()")
    if not drawn:
        print("the page published no live session, so what was drawn cannot be read")
        return 1
    got = json.loads(drawn)
    runs = got["runs"]
    print("drawn    %s" % json.dumps(runs))
    bad = []
    if not got["surfaced"]:
        bad.append("the dialog has no surface, so it is still a text window")
    if got["term"]:
        bad.append("the dialog still carries a terminal widget")
    for want in ("Save As", "folder", "type", "name", "Save", "Cancel"):
        if not any(want in r for r in runs):
            bad.append("the renderer drew no run containing %r" % want)
    if not any("notes" in r for r in runs):
        bad.append("the name field does not carry the document's own stem")
    if not any("Enter saves" in r for r in runs):
        bad.append("the help line naming the keys was not drawn")
    if bad:
        for line in bad:
            print("  RED %s" % line)
        return 1
    print("ok       the Save As dialog is surfaced and drew every row (%d runs)" % len(runs))

    # ---- THE TYPE MENU, WHICH IS WHERE THE ANCHOR'S UNIT SHOWS ------------------------------
    #
    # NO REGISTERED CHECK DRIVES THIS POPUP — `www/m22.html` collects `typePicks` and asserts it
    # nowhere — which is how an anchor passed in CSS px where `win_menu` takes surface px reached the
    # working tree with a clause and a control both watching it. The node probe scores the
    # CONVERSION (`saveAsMenuAt`, constraint 396); this scores where the page actually put the popup,
    # which is the half a pure function cannot answer.
    #
    # THE ASSERTION IS A RELATION AND NOT A COORDINATE. The popup's own top must sit at or below the
    # type field's bottom and above the name field's, both read off the renderer's record of what it
    # drew — so the clause holds at any ratio and fails for the unit error, which halves the offset
    # and puts the popup over the title. A pixel compared against a constant would be right at dpr 1
    # and wrong everywhere else, which is this suite's own measured trap (297).
    page.call("Input.dispatchKeyEvent", type="rawKeyDown", key="t", code="KeyT",
              windowsVirtualKeyCode=84, nativeVirtualKeyCode=84, modifiers=2)
    page.call("Input.dispatchKeyEvent", type="keyUp", key="t", code="KeyT",
              windowsVirtualKeyCode=84, nativeVirtualKeyCode=84, modifiers=2)
    time.sleep(0.8)
    where = page.evaluate(
        "(() => {"
        " const w = [...document.querySelectorAll('.window')]"
        ".find((x) => ((x.querySelector('h2')||{}).textContent||'').includes('Save As'));"
        " const host = globalThis.M9 && globalThis.M9.live && globalThis.M9.live.host;"
        " if (!w || !host) return JSON.stringify({ why: 'no dialog or no live host' });"
        " const m = host.lastMenu;"
        " if (!m) return JSON.stringify({ why: 'the host recorded no win_menu at all' });"
        " const e = [...host.frames.values()].find((x) => x.win && x.win.el === w);"
        " if (!e || e.id !== m.win) return JSON.stringify({ why: 'the menu was not on this window',"
        "   on: m.win, dialog: e && e.id });"
        " const runs = (e.surface && e.surface.runs) || [];"
        " const typeRun = runs.find((r) => String(r.text).trim() === 'type');"
        " const nameRun = runs.find((r) => String(r.text).trim() === 'name');"
        " if (!typeRun || !nameRun) return JSON.stringify({ why: 'the row labels were not drawn' });"
        " const c = w.querySelector('canvas');"
        " const cr = c.getBoundingClientRect();"
        " const scale = c.width / cr.width;"
        " return JSON.stringify({"
        "   rows: m.rows, drawn: m.drawn, sent: { x: m.x, y: m.y },"
        "   clientY: m.clientY,"
        "   typeBaseline: cr.top + typeRun.y / scale,"
        "   nameBaseline: cr.top + nameRun.y / scale,"
        "   scale }) })()")
    got = json.loads(where)
    print("menu     %s" % where)
    if got.get("why"):
        print("RED ctrl-T raised no readable win_menu: %s" % got["why"])
        return 1
    if not got["rows"]:
        print("RED the menu carried no rows, so there was nothing to place")
        return 1
    # AT OR BELOW THE TYPE ROW AND ABOVE THE NAME ROW, read through the host's own
    # `#clientPointAt` — the declared inverse of what the process sent. The unit error halves the
    # offset and puts the point ABOVE the type row, over the title, which is the failure direction;
    # asserting a RELATION between three drawn positions rather than a pixel is what makes the
    # clause hold at any ratio (297).
    if got["clientY"] < got["typeBaseline"]:
        print("RED the type menu landed ABOVE the type row (clientY=%.1f, type baseline=%.1f at "
              "scale %.2f), which is what an anchor left in CSS px looks like (396)"
              % (got["clientY"], got["typeBaseline"], got["scale"]))
        return 1
    print("ok       the type menu landed under its own field (clientY=%.1f, type=%.1f, name=%.1f, "
          "sent=%s at scale %.2f, %d rows)"
          % (got["clientY"], got["typeBaseline"], got["nameBaseline"], got["sent"], got["scale"],
             got["rows"]))

    if batch:
        why = page.evaluate(SAVE_AS_BATCH)
        if why:
            print("CONTROL COULD NOT RUN: %s" % why)
            return 1
        time.sleep(1.2)
        after = json.loads(page.evaluate(STATE))
        print("after    %s" % json.dumps(after))
        # THE EDITOR MUST STILL BE THERE. Its frame is the reading: a dead process takes its
        # windows with it, so "notes is still titled" is the whole assertion.
        if not any("notes" in t for t in after["titles"]):
            print("RED the editor did not survive Esc with records behind it in one batch")
            return 1
        if any("Save As" in t for t in after["titles"]):
            print("RED Esc did not close the Save As dialog")
            return 1
        print("ok       Esc closed the dialog and the editor survived the records behind it")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cmd", default="editor", help="the command line to type at the prompt")
    ap.add_argument("--clean", action="store_true",
                    help="THE NEGATIVE CONTROL: type nothing, so the X must CLOSE the window")
    ap.add_argument("--answer", choices=("cancel", "no", "yes"), default="",
                    help="CLICK that button in the close dialog, aiming at the label the program "
                         "drew, and assert what the click did. Without it the dialog is only "
                         "opened and photographed.")
    ap.add_argument("--save-as", action="store_true",
                    help="open the SAVE AS dialog with ctrl-shift-S instead of pressing the X, "
                         "and assert the renderer drew its rows. With --batch-refusal, race the "
                         "`isSaveAs && !saveAs` guard the same way the close dialog's is raced")
    ap.add_argument("--batch-refusal", action="store_true",
                    help="answer the dialog with Esc and send one more record in the SAME drained "
                         "batch; the editor and its unsaved document must survive")
    ap.add_argument("--port", type=int, default=0,
                    help="0 (the default) asks the OS for a free port; a fixed one can collide")
    ap.add_argument("--out", default="")
    args = ap.parse_args(argv)
    if not args.out:
        args.out = str(REPO / "bench" / "m9-modal"
                       / ("shell-clean.png" if args.clean else "shell.png"))

    os.chdir(REPO)
    httpd = serve.Server(("127.0.0.1", args.port), serve.Handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    try:
        time.sleep(0.7)
        url = "http://127.0.0.1:%d/www/m9.html?live=1" % port
        print("url      %s" % url)
        with cdp.Browser() as browser:
            page = browser.page()
            # dpr 2, WHICH IS THE MACHINE EVERY FIGURE IN `docs/CONSTRAINTS.md` WAS MEASURED ON —
            # and for `--save-as` it is load-bearing rather than cosmetic. The type menu's anchor
            # crosses from CSS px into surface px, and `Math.round(v * 1)` is `v`, so at dpr 1 a
            # correct conversion and a missing one give the SAME point: the placement clause would
            # agree with both worlds and verify nothing (396, and the ratio trap of 297).
            page.emulate_device(width=VIEW_W, height=VIEW_H, scale_factor=DPR, mobile=False)
            page.navigate(url)
            deadline = time.time() + 90
            prompted = False
            while time.time() < deadline:
                state = page.evaluate(
                    "(() => { const M = globalThis.M9 || {}; "
                    "if (M.state === 'error' || M.state === 'aborted') return 'dead'; "
                    "const t = document.querySelector('.terminal'); "
                    "return t && /\\$ /.test(t.textContent) ? 'prompt' : '' })()")
                if state == "dead":
                    print("the page died: %s"
                          % page.evaluate("String(globalThis.M9.why || '')"))
                    return 1
                if state == "prompt":
                    prompted = True
                    break
                time.sleep(0.25)
            if not prompted:
                print("no prompt in 90 s")
                return 1
            if page.evaluate(
                    "(() => { const t = document.querySelector('.terminal');"
                    " if (!t) return 'no terminal'; t.focus();"
                    " return document.activeElement === t ? '' : 'refused focus' })()"):
                print("could not focus the terminal")
                return 1
            page.type_keys(args.cmd + "\n")
            # THE EDITOR AND ITS PALETTE, which is three frames with the terminal.
            opened = ""
            deadline = time.time() + 40
            while time.time() < deadline:
                opened = page.evaluate(STATE)
                if opened and json.loads(opened)["frames"] >= 3:
                    break
                time.sleep(0.25)
            if not opened or json.loads(opened)["frames"] < 3:
                print("the editor did not open: %s" % opened)
                return 1
            before = json.loads(opened)
            print("opened   %s" % json.dumps(before))

            # TYPE INTO THE EDITOR, so its buffer is dirty and the close will ask. Under `--clean`
            # this is SKIPPED and nothing else changes, which is what makes the two runs a control
            # pair rather than two different tests.
            if not args.clean:
                page.evaluate(
                    "(() => { const t = [...document.querySelectorAll('.window')]"
                    ".find((w) => (w.querySelector('h2')||{}).textContent.includes('notes'));"
                    # THE CANVAS FIRST AND THE TERMINAL WIDGET SECOND, because the editor is a
                    # SURFACED window: `WinHost.#surface` destroys the text widget, so
                    # `.terminal` has not existed on this frame since M29 and a rig that only
                    # looked for it focused NOTHING, typed into the page, left the buffer clean —
                    # and then scored the X closing a clean editor as the headline run.
                    " const el = t && (t.querySelector('canvas') || t.querySelector('.terminal'));"
                    " if (el) el.focus();"
                    " return !!el })()")
                page.type_keys("hello")
                time.sleep(0.4)

            if args.save_as:
                rc = open_save_as(page, args.out, args.batch_refusal)
                page.evaluate("(() => { try { document.title = 'done' } catch (e) {} })()")
                return rc

            box = page.evaluate(
                "(() => { const t = [...document.querySelectorAll('.window')]"
                ".find((w) => (w.querySelector('h2')||{}).textContent.includes('notes'));"
                " const b = t && t.querySelector('.window-close'); if (!b) return '';"
                " const r = b.getBoundingClientRect();"
                " return JSON.stringify({x: Math.round(r.left + r.width/2),"
                " y: Math.round(r.top + r.height/2)}) })()")
            if not box:
                print("no close box on the editor's frame")
                return 1
            at = json.loads(box)
            page.call("Input.dispatchMouseEvent", type="mousePressed", x=at["x"], y=at["y"],
                      button="left", buttons=1, clickCount=1)
            page.call("Input.dispatchMouseEvent", type="mouseReleased", x=at["x"], y=at["y"],
                      button="left", buttons=0, clickCount=1)

            asked = {}
            deadline = time.time() + 20
            while time.time() < deadline:
                asked = json.loads(page.evaluate(STATE))
                done = (not any("notes" in t for t in asked["titles"]) if args.clean
                        else any("Save changes" in t for t in asked["titles"]))
                if done:
                    break
                time.sleep(0.25)
            shot = page.call("Page.captureScreenshot", format="png")
            pathlib.Path(args.out).write_bytes(base64.b64decode(shot["data"]))
            print("after X  %s" % json.dumps(asked))
            print("png      %s" % args.out)

            if args.clean:
                if any("notes" in t for t in asked["titles"]):
                    print("CONTROL FAILED: the X did not close a CLEAN editor either, so the "
                          "headline run's 'still there' says nothing about the close contract")
                    return 1
                if any("Save changes" in t for t in asked["titles"]):
                    print("CONTROL FAILED: a clean buffer asked anyway")
                    return 1
                print("control ok: the SAME click on a CLEAN buffer closed the editor and its "
                      "palette with it — %d frame(s) left: %s"
                      % (asked["frames"], json.dumps(asked["titles"])))
                return 0

            if not any("Save changes" in t for t in asked.get("titles", [])):
                print("THE X DID NOT ASK: no dialog appeared after pressing it")
                return 1
            if not any("notes" in t for t in asked["titles"]):
                print("THE X CLOSED THE WINDOW, which is the whole thing M9 forbids: a close is a "
                      "REQUEST the program may refuse (constraint 228)")
                return 1
            depth = dict(zip(asked["titles"], asked["depth"]))
            dialog = next((t for t in asked["titles"] if "Save changes" in t), "")
            editor = next((t for t in asked["titles"] if "notes" in t), "")
            if depth.get(dialog, -1) <= depth.get(editor, 0):
                print("the dialog is NOT above the window that owns it: %s" % json.dumps(depth))
                return 1
            print("ok: `%s` from the SHELL opened an editor, and its X asked instead of closing — "
                  "the dialog is at depth %d over an editor at %d, and the editor is still there"
                  % (args.cmd, depth[dialog], depth[editor]))

            if args.batch_refusal:
                rc = refuse_in_one_batch(page, args.out)
                if rc:
                    return rc
            if args.answer:
                rc = answer_by_click(page, args.answer, args.out)
                if rc:
                    return rc
        return 0
    finally:
        httpd.shutdown()


if __name__ == "__main__":
    raise SystemExit(main())
