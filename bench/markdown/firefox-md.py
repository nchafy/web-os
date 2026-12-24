#!/usr/bin/env python3
"""Does a markdown document read inside a real process, in a second engine, at a real prompt --
and does the secondary button really reach the editor?

    pkill -9 -f "showup-firefox-"
    python3 bench/markdown/firefox-md.py
    python3 bench/markdown/firefox-md.py --headed

Run the pkill on its OWN line, never in a compound command: `pkill -f` matches the whole command
line, so a compound containing the pattern kills the shell running it (CLAUDE.md).

What this reaches that `bench/markdown/probe.mjs` cannot. That probe drives
`src/views/markdown.mjs` under plain node, where every binding exists. A real process runs in a
realm `src/libos/lockdown.mjs` has stripped, loaded through `src/kernel/exec.mjs`'s allowlist,
reading `/dev/advance` and a file out of a provider mount, in an engine the registered suite never
drives. Each of those is a way the parse can be correct and still not run, and none is visible from
node:

  - a view named in `PROGRAM_IMPORTS` but absent from the manifest is simply never fetched
  - a binding the parse needs that the strip removed answers -ENOEXEC or faults the process
  - `/dev/advance` unreadable means no wrap at all, which is the one thing this program refuses on
  - an engine difference in `TextEncoder` or typed-array behaviour changes what is measured

THE EDIT ROW IS THE HALF A PARSE PROBE CANNOT TOUCH AT ALL, and it is the reason this file exists
rather than being a copy of `bench/pdf/firefox-pdf.py`. `std.editorForPath` resolving to an argv is
assertable under node; a SECOND PROCESS appearing because a reader pressed the secondary button is
not. The verb phase below presses the real button on the real surface and then asks the KERNEL
which programs are running, because `prog` comes from `win-create` and the page cannot invent it.

Every case carries its own negative half, which is `bench/m14-shell/coreutils.py`'s rule: a row
that only asserts the happy path passes for a program that prints a success it did not have.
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

TERM_AT = """JSON.stringify((() => {
  const t = document.querySelector('.terminal')
  if (!t) return null
  const r = t.getBoundingClientRect()
  const x = Math.round(r.left + 30), y = Math.round(r.top + 20)
  const hit = document.elementFromPoint(x, y)
  return { x, y, reached: Boolean(hit && hit.closest && hit.closest('.terminal') === t) }
})())"""

#: The Superbar button of the window whose own title names the terminal. It is how the terminal is
#: raised when another window covers the point `TERM_AT` reports: the rect is still the terminal's,
#: because `getBoundingClientRect` knows nothing about stacking, so a click there lands on whatever
#: is in front -- measured as `title-buttons`, the viewer's own caption, which swallowed every `ps`
#: of this phase while the spawn under test had worked. The label is `textContent` set from the
#: program's own title (`src/wm/taskbar.mjs` #groupButton), so it is read and not matched on markup.
TERM_BTN = """JSON.stringify((() => {
  for (const b of document.querySelectorAll('.task-btn')) {
    const l = b.querySelector('.task-label')
    if (!l || !/term/i.test(l.textContent || '')) continue
    const r = b.getBoundingClientRect()
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
  }
  return null
})())"""

SCREEN = "(document.querySelector('.terminal') || {}).textContent || ''"

#: The document is `src/share/welcome.md`, this tree's own prose, and every string asserted below is
#: a line of it. A string read back off the parse would be a figure the subject cannot fail.
DOC = "/usr/share/welcome.md"

#: (command, [substrings that must appear], [substrings that must NOT])
CASES = [
    # ---- the document reads, and the words are the document's -------------------------------
    # The heading and a paragraph, which is the parse reaching the end of the file.
    ("mdview --text %s | head -3" % DOC,
     ["# web-os", "browser-hosted operating system"], ["mdview:", "ENOENT", "ENOEXEC"]),
    # the marks are gone and the words are not. `**only**` must read as `only`: a route that
    # printed the asterisks would be the editor's reading of the file, which is the whole thing
    # this program exists not to be.
    ('mdview --text %s | grep "by construction"' % DOC,
     ["only", "by construction"], ["**only**"]),
    # A fenced block, verbatim and not inline-parsed.
    ('mdview --text %s | grep "cp /usr"' % DOC, ["cp /usr/share/welcome.md"], ["`"]),
    # A pipe table's cells, which a paragraph reading would have joined into prose.
    ('mdview --text %s | grep "the secondary button"' % DOC,
     ["Edit", "the secondary button", "the text editor"], []),
    # An image is NAMED and not decoded, which is the band's honesty reaching the text route too.
    ('mdview --text %s | grep image' % DOC, ["[image: the logo]"], []),
    # The outline, which is a different walk over the same blocks.
    ("mdview --outline %s" % DOC,
     ["web-os", "The one invariant", "Reading this, and changing it"], ["#"]),
    # Every destination the document points at. There is no network, so listing them is the
    # honest thing a reader is owed in place of following one.
    ("mdview --links %s" % DOC, ["specifications.freedesktop.org"], ["ENOENT"]),

    # ---- the constructs a definition pass is for, inside a real process -----------------------
    # A reference link reads as its own words, and the definition that carries it is NOT drawn.
    # The `[refs]:` needle is the sharp half: this tree drew that line as a paragraph, so a
    # reader met `[refs]: http://...` as prose in the middle of the document.
    ('mdview --text %s | grep -i "reference link"' % DOC,
     ["A reference link is resolved"], ["[refs]:", "][refs]", "[reference link]"]),
    # A raw tag is dropped and what it wrapped is kept. Both halves are asserted, because keeping
    # the words while still drawing the brackets is the same defect half-fixed.
    ('mdview --text %s | grep phrase' % DOC, ["this phrase arrives"], ["<b>", "</b>"]),
    # An entity decodes in prose and stays literal in a code span. Two positive needles and no
    # negative one, which is what the sentence forces: it carries a deliberate literal `&amp;`
    # inside backticks, so a "must not print" needle for that spelling matches the CORRECT output
    # and the case failed exactly that way when it was written. The pair still covers both
    # directions -- decoding nothing loses the first needle, decoding the code span too loses the
    # second.
    ('mdview --text %s | grep -i "decode"' % DOC,
     ["reads as & in a sentence", "&amp;"], []),
    # The footnote's body is at the foot under its own number, and the reference that cited it is
    # a number too rather than the `[^pass]` the writer typed.
    ('mdview --text %s | grep "pass of their own"' % DOC,
     ["[1] Which is why"], ["[^pass]"]),

    # ---- the refusals, each by name ----------------------------------------------------------
    # No operand is a usage error here and NOT a default document, which is the decision
    # `HIDDEN_FROM_MENU` in src/bin/desktop.mjs rests on.
    #
    # The pipe is the anchor and not decoration. The loop slices the screen at the LAST occurrence
    # of the command it typed, and bare `mdview` is a substring of its own output -- the usage
    # names `/usr/doc/mdview.txt` -- so the slice began inside that path and the case read `.txt ~$`
    # and reported the program silent. `| head -4` makes the echo unique; the usage goes to fd 2 and
    # reaches the screen either way, so what is asserted is unchanged.
    ("mdview | head -4", ["usage:", "a document is named by path"], ["# web-os"]),
    # A path that is not there answers the kernel's own errno, by name.
    ("mdview --text /usr/share/nothing.md", ["ENOENT"], ["# web-os"]),

    # ---- the association, read out of the system rather than out of the table -----------------
    # `file` has no row here, so the association is asserted where a reader meets it: the manual
    # page, which only exists if both the page and its manifest row do.
    ("man mdview | head -3", ["mdview"], ["ENOENT"]),
    ('man mdview | grep "open this document in the text editor"',
     ["open this document in the text editor"], ["ENOENT"]),
]


#: The ink on a named window's own canvas, as the count of pixels that are not its most common
#: colour, split above and below the status band. Lifted from `bench/pdf/firefox-pdf.py`, whose
#: docstring carries the argument for every number in it -- the band is `BAND_H_CSS` (22) CSS px, so
#: the last 18 device rows are inside it at any ratio of 1 or more, and `page` stops 26 rows short
#: so neither region's ink can answer for the other's.
#:
#: Why pixels at all, given that a window manager cannot be checked by screenshot. That rule is
#: about a FRAME; this is about whether the LAYOUT reached the canvas, which has no other reading
#: available from outside the process.
INK_AT = """JSON.stringify((() => {
  const frames = Array.from(document.querySelectorAll('.window'))
  const hit = frames.find((f) => {
    const h = f.querySelector('.window-title')
    return h && h.textContent.indexOf(__TITLE__) >= 0
  })
  if (!hit) return { found: false, titles: frames.map((f) => {
    const h = f.querySelector('.window-title')
    return h ? h.textContent : ''
  }) }
  const c = hit.querySelector('canvas')
  if (!c) return { found: true, canvas: false }
  const g = c.getContext('2d')
  const d = g.getImageData(0, 0, c.width, c.height).data
  const tally = new Map()
  for (let i = 0; i < d.length; i += 4) {
    const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2]
    tally.set(k, (tally.get(k) || 0) + 1)
  }
  let paper = 0
  let most = -1
  for (const [k, n] of tally) if (n > most) { most = n; paper = k }
  let ink = 0
  for (const [k, n] of tally) if (k !== paper) ink += n
  const bandTop = Math.max(0, c.height - 18)
  const pageEnd = Math.max(0, c.height - 26)
  let above = 0
  for (let i = 0; i < pageEnd * c.width * 4; i += 4) {
    const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2]
    if (k !== paper) above += 1
  }
  let below = 0
  for (let i = bandTop * c.width * 4; i < d.length; i += 4) {
    const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2]
    if (k !== paper) below += 1
  }
  const b = c.getBoundingClientRect()
  return {
    found: true, canvas: true, w: c.width, h: c.height,
    colours: tally.size, ink: ink, above: above, below: below,
    at: { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 3) },
    title: (hit.querySelector('.window-title') || {}).textContent || '',
  }
})())"""


#: The rows of any open popup, and whether a window titled `__TITLE__` is on screen.
#:
#: The process table is not read here, and that is A change from `bench/pdf/firefox-pdf.py`.
#: That driver reads `globalThis.INDEX.host.frames` for the kernel's own `prog` -- a figure the page
#: cannot invent -- but `INDEX` is published by `www/index.html` and this phase runs on
#: `www/m14.html`, whose `HOST` is a module-scope binding and so unreachable from `evaluate`. The
#: first form of this phase read it anyway, got `[]` for every program including the one plainly on
#: screen, and reported two defects the system does not have. A harness MUST fail when it cannot
#: reach what it was pointed at, and it did -- but the repair is to ask something that can answer.
#:
#: So the process table is read through `/proc`, with `ps` at the prompt. That is strictly stronger
#: than the frame list: `src/kernel/procfs.mjs` regenerates it per read from the LIVE process table,
#: so it reports PROCESSES rather than windows, and a program that spawned and faulted before
#: opening a window is visible there and invisible to a frame count.
STATE = """JSON.stringify((() => {
  const popup = document.querySelector('.shell-popup')
  const frames = Array.from(document.querySelectorAll('.window'))
  return {
    popup: String((popup && popup.dataset.popup) || ''),
    rows: Array.from(document.querySelectorAll('.shell-popup .shell-row .shell-label'))
      .map((el) => el.textContent),
    titles: frames.map((f) => {
      const h = f.querySelector('.window-title')
      return h ? h.textContent.replace(/\\s+/g, ' ').trim() : ''
    }),
  }
})())"""


#: Click a popup row by its exact label. The whole label and not an `includes`, for
#: `scripts/checks/landing.py`'s reason: a substring test passes on a row it did not mean.
CLICK_ROW = """JSON.stringify((() => {
  const want = __LABEL__
  const rows = Array.from(document.querySelectorAll('.shell-popup .shell-row'))
  const row = rows.find((r) => {
    const l = r.querySelector('.shell-label')
    return l && l.textContent === want
  })
  if (!row) return { found: false, rows: rows.map((r) => {
    const l = r.querySelector('.shell-label')
    return l ? l.textContent : ''
  }) }
  row.scrollIntoView({ block: 'nearest' })
  row.click()
  return { found: true }
})())"""


def focus_terminal(ff, at):
    """Put the keyboard on the terminal, raising it first if a window covers it.

    A window opened during a phase is stacked over the terminal, and a click at the terminal's own
    rect then lands on that window instead -- so the keys go to a program reading single characters
    and the screen never changes. Nothing raises: the click is delivered, to the wrong window.
    """
    spot = ff.evaluate(TERM_AT)
    if spot and spot.get("reached"):
        ff.click(spot["x"], spot["y"])
        return spot
    btn = ff.evaluate(TERM_BTN)
    if btn:
        ff.click(btn["x"], btn["y"])
        time.sleep(0.4)
    spot = ff.evaluate(TERM_AT) or at
    ff.click(spot["x"], spot["y"])
    return spot


def open_viewer(ff, at, operand, bad, label):
    """Open `mdview` on `operand` in the background and return its canvas reading, or None.

    The terminal is re-focused first, and skipping that cost `bench/pdf/firefox-pdf.py`'s ink phase
    its control half: opening a viewer moves focus to the new window, so the next command is typed
    into a window that reads single keys and nothing else.
    """
    focus_terminal(ff, at)
    time.sleep(0.2)
    ff.type_keys("mdview %s &\n" % operand)
    got = None
    for _ in range(60):
        time.sleep(0.25)
        got = ff.evaluate(INK_AT.replace("__TITLE__", json.dumps(operand)))
        if got and got.get("found") and got.get("canvas"):
            return got
    if not got or not got.get("found"):
        bad.append("no window titled %s; titles were %s"
                   % (operand, got.get("titles") if got else "unreadable"))
    else:
        bad.append("the %s window has no canvas" % label)
    print("%-22s BAD  no canvas" % label)
    return None


def ink_phase(ff, at, bad: list[str]) -> int:
    """Open the viewer on a document and on an EMPTY file, and compare both canvases.

    The second half is the control and it is not optional. A clause that only asserts "the document
    drew something" passes for a viewer that fills its canvas with one rectangle, so the reading is
    a COMPARISON: a document of headings, tables, code and prose must put far more ink above the
    band than a file with no blocks in it, which draws the band alone. Both windows are opened by
    the same program through the same path, so the only thing that differs is what the parse found.

    An EMPTY file and not a binary, which is the narrower control: a binary would also exercise the
    decoder's refusal and so could fail for a reason that is not this phase's subject.
    """
    ran = 0
    seen = {}
    focus_terminal(ff, at)
    time.sleep(0.2)
    # A writable path, because `/usr` is a read-only mount. `sh`'s own redirection creates it.
    #
    # An absolute path and not `~`, because the window is found by TITLE and the title is the path
    # the PROGRAM was handed: the shell expands the tilde, so `mdview - /home/nchafy/empty.md` is
    # what the frame says and a lookup for `~/empty.md` found nothing. The rig read that as "the
    # viewer did not open" over a window that had opened correctly.
    ff.type_keys(": > /tmp/empty.md\n")
    time.sleep(0.6)
    for label, operand in (("document", DOC), ("empty", "/tmp/empty.md")):
        got = open_viewer(ff, at, operand, bad, label)
        ran += 1
        if got is None:
            continue
        seen[label] = got
        print("%-22s %dx%d  ink %d px (%d page, %d band)  %d colour(s)"
              % (label, got["w"], got["h"], got["ink"], got["above"], got["below"],
                 got["colours"]))
        ff.type_keys("q")
        time.sleep(0.4)

    if "document" in seen and "empty" in seen:
        doc = seen["document"]
        bare = seen["empty"]
        ran += 3
        # the band is asserted on both windows, and it is the clause a critic's finding bought in
        # the sibling viewer: `DL_CLIP` intersects and never replaces, so a band region pushed
        # after the page's resolves to an empty one and the whole status line vanishes -- on every
        # document that RENDERS and on none that does not. A reading taken from the page area alone
        # passed over a window with no status line at all.
        for label, got in seen.items():
            if not got["below"] > 0:
                bad.append("the %s window drew no ink in its status band; the band is clipped away"
                           % label)
        if not doc["above"] > bare["above"] * 10:
            bad.append("above the status band a real document drew %d ink px against %d for an "
                       "empty file; the layout is not reaching the canvas"
                       % (doc["above"], bare["above"]))
        # Colours discriminate the ROLES: a document draws head ink, body ink, link ink, a code
        # plate and a rule, where an empty file draws the band's one ink on the paper. A viewer
        # that resolved every role to `INK` would draw the text and fail this.
        if not doc["colours"] > bare["colours"]:
            bad.append("a document drew %d distinct colour(s) against %d for an empty file; the "
                       "layout's roles are not reaching the palette"
                       % (doc["colours"], bare["colours"]))
    return ran



def verb_phase(ff, at, bad: list[str]) -> int:
    """Does the secondary button really raise a menu, and does its Edit row really start an editor?

    THIS IS THE CLAUSE THE WHOLE CHANGE IS ABOUT and the one no parse probe can reach. The route is
    a real right-click on the real surface -> `WEV_POINTER` carrying the platform's own button mask
    -> `win_menu` -> the shell draws the popup -> a real click on the row -> `WEV_ITEM` carrying an
    index -> this program's own `runVerb` -> `spawn`. Seven joins, every one of them outside the
    view, and `bench/markdown/probe.mjs` reaches none of them.

    THE VERDICT IS READ OUT OF `/proc`, with `ps`, for the reason `STATE`'s own comment gives: the
    process table is the kernel's answer to "did that row start that program", and this page
    does not publish the frame list. `ps` is also the reading that tells a spawn from a window --
    a program that started and faulted is a row here and no frame anywhere.

    THE CONTROL IS THE BEFORE READING. Asserting only that an editor is running after the click
    passes in a world where one was already open, so the phase refuses to score at all unless `ps`
    shows no editor first.
    """
    ran = 0

    #: `ps`'s own header line, which is `HEAD` in src/bin/ps.mjs. It is the anchor because the
    #: COMMAND is not usable as one: `screen.rfind("ps")` matches inside `process`, inside a path
    #: and inside the viewer's own startup lines, so the slice began in the middle of unrelated text
    #: and the phase read one row before the click and none after it -- over a system that had
    #: spawned correctly. A two-character needle is not an anchor.
    HEAD = "PID  PPID  PGID STAT CMD"

    def ps_rows():
        """The process table at the prompt, as whole lines.

        The terminal is re-focused first, because opening a viewer moved focus to it and keys would
        otherwise go to a window that reads single characters.
        """
        focus_terminal(ff, at)
        time.sleep(0.2)
        ff.type_keys("ps\n")
        for _ in range(60):
            time.sleep(0.2)
            screen = ff.evaluate(SCREEN, raw=True) or ""
            cut = screen.rfind(HEAD)
            if cut < 0:
                continue
            out = screen[cut + len(HEAD):]
            if re.search(r"\$\s*$", out) and out.strip():
                return [" ".join(l.split()) for l in out.split("\n") if l.strip()]
        return []

    before = ps_rows()
    ran += 1
    if not before:
        bad.append("`ps` printed nothing, so this phase could not establish what was running")
        print("%-22s BAD  no process table" % "before")
        return ran
    if any(" editor" in r or r.endswith("editor") for r in before):
        bad.append("an editor was already running before the Edit row was pressed, so this phase "
                   "could not tell a spawn from a process that was already there")
        print("%-22s BAD  an editor was already running" % "before")
        return ran
    print("%-22s %d process(es), no editor" % ("before", len(before)))

    got = open_viewer(ff, at, DOC, bad, "for the verb phase")
    ran += 1
    if got is None:
        return ran

    # The secondary button, on the document's own canvas. `button=2` is WebDriver's numbering for
    # it, and a real pointer action is what puts the platform's own `event.buttons` mask on the
    # record -- `src/bin/mdview.mjs` reads bit 1 of it (`PTR_SECONDARY`). A synthesized `click()`
    # from inside the page would reach the DOM and never the process.
    ff.click(got["at"]["x"], got["at"]["y"], button=2)
    menu = None
    for _ in range(40):
        time.sleep(0.2)
        menu = ff.evaluate(STATE)
        if menu and menu.get("rows"):
            break
    ran += 1
    if not menu or not menu.get("rows"):
        bad.append("the secondary button raised no menu over the document")
        print("%-22s BAD  no menu" % "right-click")
        return ran
    print("%-22s popup %r rows %s" % ("right-click", menu.get("popup"), menu["rows"]))
    if "Edit" not in menu["rows"]:
        bad.append("the document's menu has no Edit row; rows were %s" % menu["rows"])
        return ran
    if "Reload" not in menu["rows"]:
        bad.append("the document's menu has no Reload row; rows were %s" % menu["rows"])

    clicked = ff.evaluate(CLICK_ROW.replace("__LABEL__", json.dumps("Edit")))
    ran += 1
    if not clicked or not clicked.get("found"):
        bad.append("the Edit row could not be clicked; rows were %s"
                   % (clicked.get("rows") if clicked else "unreadable"))
        return ran

    after = []
    for _ in range(6):
        after = ps_rows()
        if any("editor" in r for r in after):
            break
        time.sleep(0.5)
    ran += 1
    editors = [r for r in after if "editor" in r]
    viewers = [r for r in after if "mdview" in r]
    print("%-22s %d process(es), %d editor(s), %d viewer(s)"
          % ("after Edit", len(after), len(editors), len(viewers)))
    if not editors:
        bad.append("pressing Edit started no editor; the process table is %s" % after)
    # the editor was handed this document's PATH, and not merely started. A row naming a different
    # file would be a menu that opened the wrong thing, which no count of processes can see.
    elif not any(DOC in r for r in editors):
        bad.append("an editor started but was not handed %s; its row is %s" % (DOC, editors))
    # the viewer MUST still be there. A reader asked to edit the document, not to stop reading it,
    # and a viewer that closed itself would make the pair useless -- so this is a clause and not an
    # assumption.
    if not viewers:
        bad.append("the viewer is gone from the process table after Edit was pressed; table is %s"
                   % after)
    ran += 1
    return ran


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--url", default="")
    ap.add_argument("--only", default="", help="run only cases whose command contains this")
    ap.add_argument("--phase", default="", help="run only one of: text, ink, verb")
    args = ap.parse_args(argv)

    httpd = None
    url = args.url
    if not url:
        os.chdir(REPO)
        httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        url = "http://127.0.0.1:%d/www/m14.html" % httpd.server_address[1]
    print("url      %s" % url)

    bad: list[str] = []
    ran = 0
    try:
        with bidi.Firefox(headless=not args.headed, width=1560, height=1010) as ff:
            ff.navigate(url)
            at = None
            deadline = time.time() + 90
            while time.time() < deadline:
                at = ff.evaluate(TERM_AT)
                if at:
                    break
                time.sleep(0.5)
            if not at:
                print("no terminal on the page")
                return 1
            ff.click(at["x"], at["y"])
            # wait for the first prompt and not for A fixed sleep. Measured: with a 0.3 s sleep the
            # FIRST case of a full run reported no output and no prompt while passing alone under
            # `--only`, because the shell had not drawn its prompt when the command was typed and
            # the keys went nowhere. A sleep long enough today is a flake tomorrow, and a rig that
            # scores the first case against an unready shell is a rig that reports a defect the
            # program does not have.
            ready = False
            deadline = time.time() + 60
            while time.time() < deadline:
                if re.search(r"\$\s*$", ff.evaluate(SCREEN, raw=True) or ""):
                    ready = True
                    break
                time.sleep(0.25)
            if not ready:
                print("the shell never drew a prompt")
                return 1

            if args.phase in ("", "text"):
                for cmd, musts, musnts in CASES:
                    if args.only and args.only not in cmd:
                        continue
                    ff.type_keys(cmd + "\n")
                    # Wait for the PROMPT and not for a timer, which is `coreutils.py`'s rule: a
                    # command slower than a guess has its output read as the next command's. The
                    # output is anchored on the LAST echo of the command rather than on a length
                    # recorded before it was typed, because the terminal trims its scrollback.
                    out = ""
                    returned = False
                    for _ in range(60):
                        time.sleep(0.15)
                        screen = ff.evaluate(SCREEN, raw=True)
                        cut = screen.rfind(cmd)
                        out = screen[cut + len(cmd):] if cut >= 0 else ""
                        if re.search(r"\$ $|\$\s*$", out) and len(out.strip()) > 0:
                            returned = True
                            break
                    ran += 1
                    # A prompt that never came back is a failure and not a slow pass.
                    if not returned:
                        bad.append("%r never returned a prompt within 9 s" % cmd)
                    flat = " ".join(out.split())
                    missing = [m for m in musts if m not in out]
                    present = [m for m in musnts if m in out]
                    ok = not missing and not present
                    print("%-52s %s" % (cmd[:52], "ok" if ok else "BAD"))
                    if not ok:
                        print("    got: %s" % flat[:300])
                        if missing:
                            bad.append("%r did not print %s" % (cmd, missing))
                        if present:
                            bad.append("%r printed %s and should not have" % (cmd, present))

            if not args.only:
                if args.phase in ("", "ink"):
                    print("")
                    ran += ink_phase(ff, at, bad)
                if args.phase in ("", "verb"):
                    print("")
                    ran += verb_phase(ff, at, bad)
            ff.screenshot(HERE / "firefox-md.png")
    finally:
        if httpd is not None:
            httpd.shutdown()

    print("\n%d case(s) run" % ran)
    # A selector that matched nothing is not a pass. Zero cases, an empty `bad`, and the success
    # line printed is a green second-engine gate over a run that drove nothing at all.
    if ran == 0:
        print("BAD  no case ran; --only %r matched nothing" % args.only)
        return 1
    if bad:
        for line in bad:
            print("BAD  %s" % line)
        return 1
    print("a markdown document reads inside a real process in a second engine, its layout reaches "
          "the canvas, and the secondary button's Edit row starts the editor")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
