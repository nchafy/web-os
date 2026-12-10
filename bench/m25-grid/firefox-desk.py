#!/usr/bin/env python3
"""M25's SECOND ENGINE, ON THE OWNER'S OWN GESTURE: is the desktop a folder a reader can use?

    python3 bench/m25-grid/firefox-desk.py                  # the gate: 7 clauses, 3 loads
    python3 bench/m25-grid/firefox-desk.py --dpr 2          # ...at the ratio Firefox does not pick
    python3 bench/m25-grid/firefox-desk.py --prove-failure  # the control named by --control
    python3 bench/m25-grid/firefox-desk.py --headed         # watch it

THE QUESTION IS THE OWNER'S, VERBATIM: "shouldnt the desktop be essentialyl jsut another folder
that is visualized?" Five gestures answer it, and this file drives all five in FIREFOX, on the
LANDING page, at its bare url, with input carrying `isTrusted === true`:

  1. drag a file out of a `files` window and drop it on the DESKTOP. It lands, and it is in the
     desktop's own directory afterwards.
  2. drag a file onto a FOLDER icon on the desktop. It lands INSIDE that folder, not beside it.
  3. double-click a file on the desktop and it opens.
  4. drag a desktop icon to a new spot. THE ICON MOVES AND THE FILE DOES NOT.
  5. after a reload, the arrangement and the moved file are both still what the reader left.

WHY A SECOND ENGINE AT ALL, in one line each: the Chrome-only suite has shipped a window that could
not be dragged in Firefox (constraint 175), a policy under which no process started there (206), a
desktop nothing could be opened from (289) and a bare url that threw before it rendered (301). Every
one was green in Chrome. `CLAUDE.md` §Verification carries the bill.

WHAT THIS GATE IS ABOUT THAT NO `scripts/check.py` CLAUSE CAN BE. The registered suite stages its
own fixture windows; a drop on the DESKTOP is a gesture whose target is the one window a reader
never opened and cannot close. `--only m14` drives the desktop's icons through `.desk-icon` DOM
nodes, which is the page-side view's own implementation; what a reader does is press a file in one
window and let go over another, and the only reading that covers it is the FILESYSTEM afterwards.

HOW CLAUSE 4 IS MADE CAPABLE OF GOING RED, because it is the one that would otherwise be written so
it cannot fail. "The file did not move" is asserted as a DIFFERENCE between two readings of the same
directory, taken at a real prompt either side of the gesture — `ls` plus a `cat` of the file's own
nonce — and the run then PROVES that difference is live three ways:

  - the SAME comparison reports a move when a file genuinely moves. Clauses 1 and 2 move files
    through the UI and are read with it, in both directions: clause 1's `ls` GAINS a name and
    clause 2's LOSES one.
  - at the end of every normal run, the gate `mv`s the tidied file at a real prompt and re-takes
    clause 4's own comparison. It MUST report the move. A run where it does not exits 1 and says the
    reading is not coupled to the filesystem, because a harness that cannot see a `mv` cannot be
    trusted to have seen its absence (`CLAUDE.md` §Harness honesty).
  - `--prove-failure --control tidy-moves-file` puts that `mv` BETWEEN clause 4's two readings, so
    the clause fires in the position the defect would occupy.

A negative is not provable and this does not claim one. What is proved is that the clause reads the
filesystem, in the unit the defect would change, and that it turns when the defect's effect is
present.

THE TREE IS NOT TOUCHED. Every path this gate writes is under the SESSION'S writable copy of the
base (`src/kernel/seed.mjs`'s `dest`, D40), typed at a real prompt, and every name carries a nonce.

THREE LOADS OF ONE DOCUMENT, and the first is not a convenience. There is NO inotify in this ABI —
`src/bin/desktop.mjs`'s header says so — so the desktop is re-read when a reader asks, and a file
created after the process published has no icon. So:

  LOAD 1  type the fixture at a real prompt. No clause is scored.
  LOAD 2  the gestures. Clauses 1-4.
  LOAD 3  the reload. Clauses 5-6.

Every gesture is aimed at a MEASURED rect — never at a constant, and never at a pitch this file
spells. `ICON_CELL_W`/`ICON_CELL_H` are in `src/wm/aero.mjs` and are not restated here: the grid's
pitch is DERIVED from the icons' own laid-out positions, which is the only form that survives a
second engine and a ratio (constraints 264, 297). `--dpr` sets the context's ratio BEFORE the page
loads, through `scripts/bidi.py`'s `set_dpr`.

WHAT IS RED ON THIS TREE, AND WHY IT IS NOT THIS GATE'S DEFECT. M25 is not built. `src/bin/desktop.mjs`
reads no drop event at all — `grep -o "WEV_[A-Z_]*" src/bin/desktop.mjs` names
`WEV_CLOSE WEV_DESTROYED WEV_FOCUS WEV_ITEM WEV_KEY WEV_POINTER WEV_RESIZE WEV_STATE` and no
`WEV_DROP` — and `src/wm/desktop.mjs`'s own header (lines 16-20) records that its arrangement is
"nothing is persisted, and that is recorded as not done rather than half-built". So `dropDesk`,
`dropFolder`, `persistsFile` and `persistsArrange` are expected RED here. They are in
`KNOWN_RED` with the address of what owes each, they are UNSCOPED under every control, and the run
prints the kernel's own answer beside them — `WinHost.lastDrag`'s `{effect, target, why}` — so the
finding carries its address rather than "the drop did not work".

`--prove-failure` exits 0 when the proof SUCCEEDED, which is `scripts/check.py`'s convention.

Controls, and each moves exactly ONE clause:
  `no-tidy-drag`     the icon tidy is a press and release with NO TRAVEL. `tidyIcon` MUST fire: an
      icon that did not move is the other half of clause 4, and a clause asserting only "the file
      stayed" would be satisfied by a gesture that did nothing at all. In that world clause 6 is
      reported UNMEASURED rather than scored: an arrangement nobody made cannot be shown to
      survive a reload.
  `one-click`        clause 3 presses ONCE instead of twice. `openFile` MUST fire. It is the
      positive control for the double-click: `src/wm/desktop.mjs`'s `#dblclick` is the only route
      from an icon to an activation, so a single press must open nothing.
  `tidy-moves-file`  the tidied file is RENAMED at a real prompt between clause 4's icon reading and
      its file reading — the world where tidying an icon moved the file. `tidyIcon` MUST fire.

KILL FIREFOX IN A SEPARATE COMMAND: `pkill -9 -f "showup-firefox-"`. `pkill -f firefox` matches this
run's own argv and kills the shell that started it, which arrives as exit 1 with no output at all.
"""
from __future__ import annotations

import argparse
import os
import pathlib
import re
import secrets
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent.parent
sys.path.insert(0, str(REPO / "scripts"))

import bidi   # noqa: E402
import serve  # noqa: E402

#: THE DESKTOP FOLDER'S LEAF NAME. Its one definition is `DESK_LEAF` in `src/bin/desktop.mjs:77`,
#: which is a module `const` and not exported, so it cannot be imported into python and this is the
#: one program string this file restates. THE DRIFT IS CAUGHT RATHER THAN TRUSTED: the fixture is
#: written into `std.HOME_DIR + "/" + DESK_LEAF` at a real prompt and the run REFUSES to score
#: anything unless the files it wrote come back as desktop ICONS after the reload. A wrong leaf here
#: produces "the fixture is in X and the desktop drew no icon for it", named, rather than a green
#: run about a directory nothing is looking at.
DESK_LEAF = "Desktop"

#: (proof, kept). A control must move a NAMED subset of expectations; a clause in neither set is
#: UNSCOPED and the run prints it as such, rather than letting silence read as a claim. The four
#: `KNOWN_RED` tags are in neither set under every control — see this file's header.
CONTROLS = {
    "no-tidy-drag": (("tidyIcon",), ("desktop", "openFile")),
    "one-click": (("openFile",), ("desktop", "tidyIcon")),
    "tidy-moves-file": (("tidyIcon",), ("desktop", "openFile")),
}

TAGS = ("desktop", "dropDesk", "dropFolder", "openFile", "tidyIcon",
        "persistsFile", "persistsArrange")

#: WHAT OWES EACH CLAUSE THAT IS RED BEFORE M25 IS BUILT, with the address. A gate whose red clauses
#: carry no address is a gate that reports "it does not work", which is the finding form
#: `CLAUDE.md` §Handling findings refuses.
KNOWN_RED = {
    "dropDesk": "src/bin/desktop.mjs reads no WEV_DROP (grep -o 'WEV_[A-Z_]*' lists eight event "
                "kinds and none is a drop), and the desktop window has no surface, so a drop over "
                "it reaches a process that is not listening. M25 slice A surfaces the window; "
                "slice B makes `files` the program drawing it",
    "dropFolder": "same cause, plus one more: a drop point can only name a FOLDER once the "
                  "desktop's icons are a program's own grid. Nothing in src/bin/desktop.mjs maps a "
                  "point to a row — it receives no pointer event at all "
                  "(src/wm/winhost.mjs:1320-1325)",
    "persistsFile": "there is nothing to persist until clause 1 lands a file. Red for clause 1's "
                    "reason and not for a second one",
    "persistsArrange": "src/wm/desktop.mjs:16-20 — `placed` is the VIEW's, keyed by publisher "
                       "index, and the header records that nothing is persisted. M25 slice B's "
                       "arranged cells are what would carry it (bench/m25-arrange/probe.mjs)",
}

#: WHAT IS ON SCREEN, in one read, and every selector is one `src/wm/` builds. `INDEX` is the
#: landing page's own globals object, published in a CLASSIC script before its module so a driver
#: polling it cannot mistake a syntax error for a slow boot (`www/index.html`).
#:
#: THE DESKTOP FRAME IS FOUND THROUGH `shell.desktopEntry()` AND NOT BY A ROLE NUMBER. That function
#: is `src/wm/taskbar.mjs:1278` and it is the shell's own answer to "which frame is the desktop", so
#: this file cannot come to disagree with the shell about it — which is the single-source rule at a
#: driver's door.
#:
#: EVERY ICON CARRIES ITS MEASURED BOX AND NOT A CELL. The box is 92x77 against an 86x88 pitch on
#: this tree, so neighbouring hit boxes OVERLAP by 6 px and a point derived from the pitch is not
#: the point a press lands on (measured by M25's grid survey, now deleted with its subject:
#: `git show 21ccf39:bench/m25-grid/probe.py`). Aiming at a measured centre
#: and then asking `elementFromPoint` which icon that is, is the only form that cannot be wrong.
STATE = """JSON.stringify((() => {
  const I = globalThis.INDEX || {}
  const host = I.host || null
  const shell = I.shell || null
  const desk = shell && shell.desktopEntry ? shell.desktopEntry() : null
  const box = (el) => { if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: Math.round(r.left), y: Math.round(r.top),
             w: Math.round(r.width), h: Math.round(r.height),
             cx: Math.round(r.left + r.width / 2), cy: Math.round(r.top + r.height / 2) } }
  const log = document.getElementById('log')
  const orb = document.querySelector('[data-start]')
  const popups = [...document.querySelectorAll('[data-popup]')].filter((p) => !p.hidden)
  const iconOf = (c) => ({
    index: Number(c.dataset.index),
    label: ((c.querySelector('.desk-label') || {}).textContent || ''),
    container: c.dataset.container === '1',
    selected: c.classList.contains('is-selected'),
    ...box(c) })
  return {
    state: String(I.state || ''), phase: String(I.phase || ''),
    dpr: devicePixelRatio, search: location.search,
    errors: (I.errors || []).map(String).slice(0, 4),
    preflight: document.documentElement.dataset.preflight || '',
    banner: (() => { const b = document.getElementById('driver-hint')
      return b ? (b.textContent || '').slice(0, 120) : '' })(),
    taskbar: Boolean(document.querySelector('[data-taskbar]')),
    orb: orb ? { x: box(orb).cx, y: box(orb).cy } : null,
    mark: Boolean(window.__m25Mark),
    viewport: { w: innerWidth, h: innerHeight },
    deskWin: desk ? desk.id : 0,
    deskRows: desk ? (desk.items || []).length : 0,
    deskBody: desk ? box(desk.win.bodyEl) : null,
    deskView: desk && desk.icons ? box(desk.icons.el) : null,
    hasIconView: Boolean(desk && desk.icons),
    icons: [...document.querySelectorAll('.desk-icon')].map(iconOf),
    frames: host ? [...host.frames].map(([id, e]) => ({
      id, title: String(e.win.titleText || ''), prog: String(e.prog || ''),
      role: e.role | 0, term: Boolean(e.term), surfaced: Boolean(e.surface),
      body: box(e.win.bodyEl) })) : [],
    popups: popups.map((p) => ({
      kind: String(p.dataset.popup || ''),
      rows: [...p.querySelectorAll('.shell-row')].map((el) => ({
        label: (el.querySelector('.shell-label') || {}).textContent || '',
        disabled: el.disabled === true, ...box(el) })) })),
    /* THE POINTER COUNTS RIDE WITH THE DRAG COUNTS, and they are not decoration: `drags: 0` with
     * `pointers: 0` is a press that never reached a surface, and `drags: 0` with `pointers: 18` is
     * a press that reached the program and did not become a drag. Those are different defects and
     * a run that could not tell them apart cost three runs of this gate. */
    drag: host ? { drags: host.stats.drags | 0, ats: host.stats.dragAts | 0,
                   drops: host.stats.dragDrops | 0, targets: host.stats.dragTargets | 0,
                   pointers: host.stats.pointers | 0, hovers: host.stats.hovers | 0,
                   leaves: host.stats.leaves | 0, unknown: host.stats.unknown | 0,
                   live: host.drag ? { win: host.drag.win, obj: host.drag.obj } : null,
                   target: host.dragTarget | 0, last: host.lastDrag || null } : null,
    tail: log ? (log.textContent || '').trim().split('\\n').slice(-2) : [],
  }
})())"""

#: ONE WINDOW'S TERMINAL, AS TEXT, BY WINID. `src/bin/editor.mjs` is a TEXT window and not a
#: surface — its own header says a question is words — so the file it opened is readable as
#: characters, which is the one content in this system that can be asserted without a display list.
#:
#: BY WINID AND NEVER `querySelector('.terminal')`. This run has two terminals once the editor is
#: up, and the first in the DOM is not the one a clause is about: a gate reading index 0 would
#: assert the shell's scrollback against the editor's contents.
TERM = """JSON.stringify((() => {
  const host = (globalThis.INDEX || {}).host
  const e = host ? host.frames.get(%d) : null
  if (!e) return { error: 'no frame %d' }
  if (!e.term) return { error: 'frame %d has no terminal' }
  return { text: String(e.term.el.textContent || '') }
})())"""

#: The marker the reload has to destroy. On `window`, so it cannot survive a navigation and cannot
#: be confused with anything the page itself keeps.
MARK = "(() => { window.__m25Mark = 1; return 1 })()"

#: INSTALL THE READER, ONCE PER PAGE. Two halves and neither is a second copy of anything:
#:
#:   - the TAP, on `Surface.prototype.replay`. A `files` window's content is a canvas, and the only
#:     way to read its rows back is the batch that drew them. The landing page publishes no kernel
#:     handle — by design, it is the product — so the tap goes on the one function every batch
#:     passes through. It DELEGATES, so the page renders exactly what it would have, and it is on
#:     the PROTOTYPE so a re-surface does not lose it. `bench/m21-bin/firefox-bin.py` is the
#:     precedent.
#:   - the ARITHMETIC, which is `src/bin/files.mjs`' own `FILES_METRICS`: `columnBoxes`, `rowMid`
#:     and `toSurface` are the program's, which is the whole reason that object is exported. A row's
#:     y restated here is right until the rows move, and M15 moved them (`CLAUDE.md`'s own row).
#:
#: `std.HOME_DIR` IS ASKED FOR RATHER THAN SPELLED. It is `src/libos/std.mjs`'s one definition of
#: what userland opens, and the desktop's folder is its child.
INSTALL = """(async () => {
  const abi = await import('/src/abi.mjs')
  const surf = await import('/src/wm/surface.mjs')
  const files = await import('/src/bin/files.mjs')
  const std = await import('/src/libos/std.mjs')
  const G = globalThis.__M25FF || (globalThis.__M25FF = { last: new WeakMap() })
  G.abi = abi
  G.M = files.FILES_METRICS
  if (!G.wrapped) {
    const proto = surf.Surface.prototype
    const orig = proto.replay
    proto.replay = function (bytes) {
      G.last.set(this, bytes.slice())
      return orig.call(this, bytes)
    }
    G.wrapped = true
  }
  return JSON.stringify({ ok: true, home: std.HOME_DIR, rowH: G.M.ROW_H,
                          bin: G.M.binDirIn(std.HOME_DIR),
                          cols: G.M.COLUMNS.map((c) => c.key) })
})()"""

#: WHAT ONE `files` WINDOW HAS DRAWN AND WHERE TO AIM INSIDE IT. The window is chosen by a SUBSTRING
#: of its title, because `src/bin/files.mjs` titles each window with the directory it is looking at
#: and this run may have more than one open.
#:
#: NOTHING HERE COMPARES A COLOUR AGAINST A LITERAL: the inks of `src/bin/files.mjs` are
#: module-private, so the discriminator is STRUCTURAL. A ROW NAME is a run whose x is the `name`
#: column's own `textX` and which is not bold — the metadata cells hang off their columns' RIGHT
#: edges and the header labels are bold.
READ = """JSON.stringify((() => {
  const want = %s
  const G = globalThis.__M25FF
  if (!G || !G.abi) return { error: 'the reader was never installed' }
  const host = (globalThis.INDEX || {}).host
  if (!host) return { error: 'the landing page published no window host' }
  const titles = []
  let entry = null
  for (const e of host.frames.values()) {
    const t = String(e.win.titleText || '')
    if (t.startsWith('files')) titles.push(t)
    if (!entry && e.surface && t.startsWith('files') && t.includes(want)) entry = e
  }
  if (!entry) return { error: 'no `files` window with a surface whose title holds ' + want, titles }
  const bytes = G.last.get(entry.surface)
  if (!bytes || !bytes.length) {
    return { error: 'that `files` surface has replayed no batch since the reader was installed' }
  }
  const { decodeDrawOps, textOfOps, DL_TEXT, DLT_BOLD } = G.abi
  const M = G.M
  const ops = decodeDrawOps(bytes, bytes.length)
  const runs = []
  for (let i = 0; i < ops.length; i += 1) {
    if (ops[i].op !== DL_TEXT) continue
    const got = textOfOps(ops, i)
    if (!got) continue
    runs.push({ text: got.text, x: ops[i].a0, y: ops[i].a1, flags: ops[i].flags })
    i += got.records - 1
  }
  const r = entry.surface.el.getBoundingClientRect()
  // THE SCALE AND THE WIDTH ARE BOTH MEASURED. The backing store is DEVICE px and the box is CSS
  // px, and the whole of M16 is that those are different numbers (constraint 264).
  const scale = r.width > 0 ? entry.surface.w / r.width : 1
  const cols = M.columnBoxes(r.width)
  const nameX = M.toSurface((cols.find((c) => c.key === 'name') || {}).textX || 0, scale)
  const names = runs.filter((t) => t.x === nameX && !(t.flags & DLT_BOLD))
                    .sort((a, b) => a.y - b.y)
  const at = (x, y) => ({ x: Math.round(r.left + x), y: Math.round(r.top + y) })
  return {
    title: String(entry.win.titleText || ''), id: entry.id, scale, wCss: r.width, titles,
    batches: entry.surface.batches,
    names: names.map((n) => n.text),
    place: (runs.find((t) => /^\\d+ items?$/.test(t.text)
                            || /^\\d+-\\d+ of \\d+$/.test(t.text)) || {}).text || '',
    rows: names.map((n, i) => ({ name: n.text, ...at(M.NAME_X + 10, M.rowMid(i, 0)) })),
  }
})())"""

#: WHAT A HIT TEST FINDS at a point, because a covered canvas and an inert one are the same picture
#: (constraint 40). Every gesture below is aimed through this, so a press that went to the wrong
#: window — or to a NEIGHBOURING icon, which the 6 px hit-box overlap makes reachable — is reported
#: rather than silently counted as a gesture that did nothing.
UNDER = """JSON.stringify((() => {
  const el = document.elementFromPoint(%d, %d)
  if (!el) return { hits: 'nothing' }
  const close = (sel) => (el.closest ? el.closest(sel) : null)
  const icon = close('.desk-icon')
  const pop = close('[data-popup]')
  const term = close('.terminal')
  const view = close('.icon-view')
  const frame = close('.window')
  if (icon) {
    return { hits: 'a desktop icon', tag: String(el.tagName || ''),
             index: Number(icon.dataset.index),
             label: ((icon.querySelector('.desk-label') || {}).textContent || '') }
  }
  if (pop) return { hits: 'the shell popup', tag: String(el.tagName || '') }
  if (term) return { hits: 'the terminal', tag: String(el.tagName || '') }
  if (view) return { hits: 'bare desktop', tag: String(el.tagName || '') }
  return { hits: frame ? ((frame.querySelector('h2') || {}).textContent || '').trim()
                       : 'no window',
           tag: String(el.tagName || '') }
})())"""


def settle(ff, tries: int = 120) -> dict:
    """Wait for the desktop to stage AND for its layout to stop moving.

    THE SECOND HALF IS NOT DECORATION. The page prints its own log, the log grows, and the desktop
    is pushed down under it — measured on m14, an icon at y=65 became y=249 — so a rect read before
    that and clicked after is clicked where nothing is. Two identical reads of the icon geometry is
    the signal, which is `bench/m14-shell/firefox-drive.py`'s rule for the same hazard.
    """
    last, stable, st = None, 0, {}
    for _ in range(tries):
        st = ff.evaluate(STATE)
        if not isinstance(st, dict):
            st = {}
        icons = st.get("icons") or []
        now = (st.get("deskBody") or {}).get("y"), len(icons), \
            tuple((i.get("x"), i.get("y")) for i in icons[:4])
        stable = stable + 1 if last is not None and now == last and st.get("state") == "done" else 0
        last = now
        if stable >= 2:
            return st
        time.sleep(0.4)
    return st


def read(ff, want: str) -> dict:
    got = ff.evaluate(READ % (repr(str(want)).replace("'", '"'),))
    return got if isinstance(got, dict) else {"error": "the reader returned %r" % (got,)}


def under(ff, point: dict) -> dict:
    got = ff.evaluate(UNDER % (int(point["x"]), int(point["y"])))
    return got if isinstance(got, dict) else {}


def shq(path: str) -> str:
    """A path as ONE shell word, with nothing in it expanded.

    `src/libos/shlex.mjs`'s `expandWord` runs `expandVars` over every span that is not
    single-quoted, so an unquoted `$` in a path reaches a program as an empty expansion — a
    different path, from a command that reported nothing wrong. A single quote inside the path is
    REFUSED rather than escaped, because this gate names no such path and a quoting routine nobody
    exercises is a quoting routine that is wrong.
    """
    if "'" in path:
        raise ValueError("a path holding a single quote cannot be spelled at this prompt: %r"
                         % path)
    return "'%s'" % path


class Shell:
    """The one pty this gate types into, held by WINID.

    BY WINID AND NOT BY `querySelector('.terminal')`. Clause 3 opens an EDITOR, which is a second
    terminal in the same document, and a gate reading the first element in the DOM would read one
    window's screen and type into another's. `bench/m21-bin/firefox-bin.py` refuses to run at all
    when there is more than one terminal on screen; this run needs two, so it names the one it
    means instead.
    """

    def __init__(self, ff, win: int) -> None:
        self.ff = ff
        self.win = int(win)
        self.point: dict | None = None
        #: What the last command printed, with its own echo removed. See `cat`.
        self.said = ""

    def screen(self) -> str:
        got = self.ff.evaluate(TERM % (self.win, self.win, self.win))
        if not isinstance(got, dict) or got.get("error"):
            raise bidi.BidiError("the shell's own terminal could not be read: %s" % (got,))
        return str(got.get("text") or "")

    def focus(self) -> str:
        """Put the caret in the pty, and PROVE a keystroke lands in it.

        IT MUST BE CALLED AGAIN AFTER EVERY GESTURE, AND THAT IS A MEASUREMENT AND NOT A HABIT. A
        press that starts a drag RAISES and FOCUSES the window it lands in, so the keystrokes after
        one go to `files` — where M18 made Enter an ACTIVATION. Measured: the first run of this gate
        typed `ls '/home/nchafy/Desktop'` into a `files` window, the Enter opened a row, and the
        directory listing this file then compared came back as the program's own refusal,
        `files: no row is focused: press a row or use the arrow keys first`. Every reading
        downstream was about that sentence.

        THE POINT IS RE-SCANNED AND NOT REMEMBERED. This run opens a `files` window and an editor
        over the desktop, so the point the caret reached on a bare desktop can be under another
        frame by the time it is used again — and a click that landed on a canvas would read as a
        shell that printed nothing. The scan walks the terminal's own measured body and asks
        `elementFromPoint` what is there, which is the only reading that can tell a covered pty from
        an unresponsive one (constraint 40).

        THE PROBE IS THE REST OF THE POINT. A harness must fail when it is not reading what it was
        pointed at, and a pty that has the caret is indistinguishable from one that does not until
        something is typed into it.
        """
        st = self.ff.evaluate(STATE)
        frame = next((f for f in ((st or {}).get("frames") or []) if f["id"] == self.win), None)
        if not frame or not frame.get("body"):
            return "the terminal's window (%s) is no longer on screen: %s" \
                % (self.win, [f["id"] for f in ((st or {}).get("frames") or [])])
        box = frame["body"]
        found = None
        covered = []
        for fy in (0.2, 0.5, 0.8):
            for fx in (0.1, 0.35, 0.6, 0.85):
                point = {"x": int(box["x"] + box["w"] * fx), "y": int(box["y"] + box["h"] * fy)}
                hit = under(self.ff, point)
                if hit.get("hits") == "the terminal":
                    found = point
                    break
                covered.append(str(hit.get("hits")))
            if found:
                break
        if not found:
            return "every point this gate tried inside the terminal's body %s is covered: %s. " \
                   "The keystrokes would go to another window" % (box, sorted(set(covered)))
        self.point = found
        self.ff.click(found["x"], found["y"])
        time.sleep(0.3)
        probe = "m25-probe-%s" % secrets.token_hex(2)
        if probe not in self.run("echo %s" % probe):
            return "a real keystroke did not reach the pty at %s,%s: `echo %s` printed nothing " \
                   "back, so the caret is not in the terminal this run reads" \
                % (found["x"], found["y"], probe)
        return ""

    def run(self, cmd: str) -> str:
        """Type a command at a real prompt and return ONLY what it printed.

        IT WAITS FOR THE PROMPT, not for a timer: a command slower than a guess would have its
        output read as the next command's, which is how a gate comes to assert one command's
        success against another's (`bench/m14-shell/coreutils.py`).
        """
        before = len(self.screen())
        self.ff.type_keys(cmd + "\n")
        out = ""
        for _ in range(80):
            time.sleep(0.15)
            out = self.screen()[before:]
            if re.search(r"\$\s*$", out) and len(out.strip()) > len(cmd):
                break
        said = " ".join(out.split())
        self.said = said[len(" ".join(cmd.split())):].strip()
        print("    $ %-54s | %s" % (cmd, self.said[:140]))
        return out

    def cat(self, path: str) -> str:
        """A file's bytes as the shell printed them, WITHOUT the echoed command.

        The screen holds the typing as well as the output, so a message quoting the raw slice
        quotes the command back at the reader — and a path in it reads as part of the file.
        """
        self.run("cat %s" % shq(path))
        return self.said

    def ls(self, path: str) -> list[str]:
        """A directory as a SET OF NAMES, which is the unit clause 4's comparison is taken in.

        A TRAILING SLASH IS DROPPED, because `src/bin/ls.mjs` marks a DIRECTORY with one and the
        comparison is about names. Keeping it would make `box-x/` and `box-x` two different members
        of the set, so a directory that became a file — or the reverse — would read as one name
        leaving and another arriving rather than as the change it is. The kind is read separately,
        off the desktop's own `WITEM_CONTAINER` flag, which is the publisher's answer rather than a
        rendering of it.
        """
        out = self.run("ls %s" % shq(path))
        # A DIRECTORY THAT IS NOT THERE LISTS NOTHING, and `src/bin/ls.mjs` says so by name:
        # `ls: <path>: ENOENT`. Parsing that sentence as filenames would put the words `ls:` and
        # `ENOENT` into a set this gate then compares — which is how an absent Bin came to read as
        # a Bin holding three files.
        if re.search(r"\bls: .*: E[A-Z]+", out):
            return []
        words: list[str] = []
        for line in out.splitlines():
            line = line.strip()
            if not line or line.startswith("$") or line.startswith("ls "):
                continue
            words.extend(line.split())
        return sorted(w.rstrip("/") for w in words if w and not w.endswith("$"))


def pitch_of(icons: list[dict]) -> dict:
    """THE GRID'S STEP, DERIVED FROM WHAT THE DESKTOP DREW — never from a constant.

    `ICON_CELL_W`/`ICON_CELL_H` live in `src/wm/aero.mjs` and are NOT restated here. The smallest
    positive difference between two distinct icon lefts is the column pitch and the smallest
    between two distinct tops is the row pitch: the auto-layout's own step, read back out of its
    own output.

    IT MATTERS THAT IT IS DERIVED. A pitch spelled in this file is right at the ratio it was
    measured at and wrong by the ratio everywhere else, with every expectation green — the shape of
    the four bills M11, M12, M16 and M17 each paid once (constraints 264, 297). A derived step also
    follows M25: an arranged `files` grid with a different cell size moves this number and no
    clause below.

    THE COLUMN PITCH IS USUALLY UNMEASURABLE AND THAT IS NOT A FAILURE. The desktop fills
    COLUMN-MAJOR (`src/wm/desktop.mjs`'s `slotCell`), so a 925 px viewport holds ten rows and seven
    icons sit in ONE column — measured: every `x` is 8. So the fallback is the ICON'S OWN MEASURED
    BOX, which is the right scale for "did it land near where the hand let go" and is still a
    measurement. `source` says which was used, per axis, so a reading can never silently be about
    the wrong quantity.
    """
    def step(values: list[int]) -> int:
        uniq = sorted({int(v) for v in values})
        diffs = [b - a for a, b in zip(uniq, uniq[1:]) if b - a > 0]
        return min(diffs) if diffs else 0
    px = step([i["x"] for i in icons])
    py = step([i["y"] for i in icons])
    widest = max([i["w"] for i in icons] or [0])
    tallest = max([i["h"] for i in icons] or [0])
    return {"x": px or widest, "y": py or tallest,
            "source": "%s,%s" % ("pitch" if px else "box", "pitch" if py else "box")}


def icon_named(icons: list[dict], label: str):
    hits = [i for i in icons if i.get("label") == label]
    return hits[0] if len(hits) == 1 else None


def aim_row(state: dict, name: str):
    for row in state.get("rows") or []:
        if row.get("name") == name:
            return row
    return None


def free_point(st: dict, pitch: dict, *, avoid: list[dict]) -> dict | None:
    """A POINT ON BARE DESKTOP: inside the icon view, clear of every icon and every window.

    SCANNED AND NOT COMPUTED. A point derived from the grid would be a point derived from the thing
    under test, and on this tree an icon's hit box is 6 px WIDER than its cell — so a square the
    grid calls free can still be inside a neighbour's box
    (`git show 21ccf39:bench/m25-grid/probe.py`). The scan
    walks the view on its own measured pitch and the caller then asks `elementFromPoint` what is
    actually there, which is the only reading that cannot be wrong about it.

    `avoid` is every rectangle a drop must not land in: the frames on screen and the icons already
    drawn, each padded by half a pitch so a point is clear of a box rather than merely outside it.
    """
    view = st.get("deskView") or st.get("deskBody")
    if not view:
        return None
    padx = max(8, pitch["x"] // 2 or 24)
    pady = max(8, pitch["y"] // 2 or 24)
    stepx = pitch["x"] or 48
    stepy = pitch["y"] or 48

    def clear(x: int, y: int) -> bool:
        for box in avoid:
            if not box:
                continue
            if (box["x"] - padx) <= x <= (box["x"] + box["w"] + padx) \
               and (box["y"] - pady) <= y <= (box["y"] + box["h"] + pady):
                return False
        return True

    # FROM THE RIGHT, because the icon column is at the desktop's LEFT edge (constraint 289) and a
    # window opened by the shell sits in the middle. Scanning from the left would spend the whole
    # view inside the column it is trying to avoid.
    y = view["y"] + pady
    while y < view["y"] + view["h"] - pady:
        x = view["x"] + view["w"] - padx
        while x > view["x"] + padx:
            if clear(int(x), int(y)):
                return {"x": int(x), "y": int(y)}
            x -= stepx
        y += stepy
    return None


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--url", default="", help="an already-running server; otherwise one is bound")
    ap.add_argument("--page", default="/www/index.html",
                    help="the landing page, at its BARE url: no query, no proofs")
    ap.add_argument("--w", type=int, default=1560)
    ap.add_argument("--h", type=int, default=1010)
    ap.add_argument("--dpr", type=float, default=None,
                    help="the ratio the CONTEXT reports, set BEFORE the page loads. Firefox picks "
                         "1 on this machine, which is where a unit error hides; every aim here is "
                         "a measured rect, so 2 must score the same")
    ap.add_argument("--settle", type=float, default=1.4,
                    help="seconds between gestures. Over the platform's double-click threshold, so "
                         "two single presses on one icon are not read as an activation")
    ap.add_argument("--shot", default=str(HERE / "firefox-desk.png"))
    ap.add_argument("--control", choices=sorted(CONTROLS), default="no-tidy-drag",
                    help="which world --prove-failure builds. %s"
                         % "; ".join("%s moves %s and must leave %s alone"
                                     % (k, ", ".join(v[0]), ", ".join(v[1]))
                                     for k, v in sorted(CONTROLS.items())))
    ap.add_argument("--prove-failure", action="store_true",
                    help="run the control named by --control. Its own clauses MUST fire and the "
                         "ones it does not name MUST NOT. Exits 0 when the proof SUCCEEDED.")
    args = ap.parse_args(argv)

    proof_tags, kept_tags = CONTROLS[args.control]
    on = args.prove_failure
    #: THE THREE THINGS A CONTROL MAY CHANGE, and each world changes exactly one of them.
    tidy_travels = not (on and args.control == "no-tidy-drag")
    open_clicks = 1 if (on and args.control == "one-click") else 2
    move_on_tidy = on and args.control == "tidy-moves-file"

    httpd = None
    url = args.url
    if not url:
        os.chdir(REPO)
        httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        url = "http://127.0.0.1:%d%s" % (httpd.server_address[1], args.page)

    stamp = secrets.token_hex(3)
    #: THE FIXTURE, AND EVERY NAME IS A NONCE. A dirty tree would otherwise have `freeFrom` number a
    #: landing as `drop-… (2).txt` and every reading below would be about a name this run did not
    #: write.
    src_leaf = "m25ff-%s" % stamp
    drop_name = "drop-%s.txt" % secrets.token_hex(4)
    into_name = "into-%s.txt" % secrets.token_hex(4)
    tidy_name = "tidy-%s.txt" % secrets.token_hex(4)
    box_name = "box-%s" % secrets.token_hex(4)
    nonce_drop = "drop-bytes-%s" % secrets.token_hex(5)
    nonce_into = "into-bytes-%s" % secrets.token_hex(5)
    nonce_tidy = "tidy-bytes-%s" % secrets.token_hex(5)

    print("url      %s" % url)
    print("fixture  %s holds %s (-> %s) and %s (-> %s); the desktop gets %s/ and %s (-> %s)"
          % (src_leaf, drop_name, nonce_drop, into_name, nonce_into, box_name, tidy_name,
             nonce_tidy))
    if on:
        print("control  --control %s. %s MUST fire; %s MUST NOT"
              % (args.control, ", ".join(proof_tags), ", ".join(kept_tags)))
    print("known    red before M25 is built, and UNSCOPED under every control: %s"
          % ", ".join(sorted(KNOWN_RED)))

    #: (tag, message). The tag is what --prove-failure scopes its proof to.
    bad: list[tuple[str, str]] = []
    good: list[str] = []
    pause = max(0.2, args.settle)
    # The end-of-run positive control for clause 4's file reading: (fired, sentence).
    coupling = (False, "not run")

    def bail(ff, why: str) -> int:
        """Stop, say why, AND PRINT WHAT WAS ALREADY SCORED.

        A run that stops halfway has still measured everything before the stop, and throwing those
        away is how a gate comes to report nothing about a gesture it in fact drove. The exit is 1
        either way: a BROKEN run is not a red clause and must not be read as one.
        """
        print("\n%s" % why)
        for line in good:
            print("ok   %s" % line)
        for tag, line in bad:
            print("BAD  [%s] %s" % (tag, line))
        print("\nTHE RUN STOPPED EARLY, so the clauses after the line above were not measured at "
              "all. This is a BROKEN run and not a verdict on the shell.")
        ff.screenshot(args.shot)
        return 1

    try:
        with bidi.Firefox(headless=not args.headed, width=args.w, height=args.h) as ff:
            # THE RATIO IS CHOSEN BEFORE THE PAGE LOADS, because it outlives a navigation
            # (`scripts/bidi.py`'s `set_dpr`, verified by its own self-test) and a surface sized at
            # one ratio and asserted at another is M16 again.
            if args.dpr is not None:
                ff.set_dpr(args.dpr)

            # ================= LOAD 1: THE FIXTURE, TYPED AT A REAL PROMPT =====================
            #
            # IT IS A LOAD OF ITS OWN BECAUSE THIS ABI HAS NO inotify. `src/bin/desktop.mjs`'s
            # header says the desktop is re-read when a reader asks, so a file created after the
            # process published has no icon — and clauses 2-4 are all aimed at icons.
            ff.navigate(url)
            st = settle(ff)
            print("firefox  dpr %s  state=%r phase=%r search=%r preflight=%r viewport=%s"
                  % (st.get("dpr"), st.get("state"), st.get("phase"), st.get("search"),
                     st.get("preflight"), st.get("viewport")))
            for line in st.get("tail") or []:
                print("log      %s" % line)
            if st.get("errors"):
                print("page     errors %s" % st["errors"])
            if st.get("search"):
                print("\nthis is not the bare url: location.search is %r" % st["search"])
                return 1
            if not st.get("taskbar"):
                bad.append(("desktop", "no taskbar: nothing matches [data-taskbar]"))
            if not st.get("orb"):
                bad.append(("desktop", "no start orb: nothing matches [data-start]"))
            if not st.get("icons"):
                bad.append(("desktop", "the desktop drew no icons"))
            if st.get("banner"):
                bad.append(("desktop", "the bare url is a proof harness waiting for a driver "
                                       "(constraint 283): %s" % st["banner"]))
            print("desktop  win=%s rows=%s iconView=%s icons=%s"
                  % (st.get("deskWin"), st.get("deskRows"), st.get("hasIconView"),
                     [i["label"] for i in (st.get("icons") or [])]))
            if not st.get("taskbar") or not st.get("icons"):
                for tag, line in bad:
                    print("BAD  [%s] %s" % (tag, line))
                if not st.get("hasIconView") and st.get("deskWin"):
                    # THE DIAGNOSIS NAMES ITS OWN CAUSE rather than blaming the desktop. A SURFACED
                    # desktop window — M25 slice A — has no `.desk-icon` nodes at all, and this
                    # gate's whole icon reader is those nodes. Saying "the desktop drew no icons"
                    # there would be a gate reporting a milestone's success as a defect.
                    print("\nthe desktop window (%s) has no IconView: surfaced=%s. If M25 surfaced "
                          "it, THIS GATE needs re-pointing at the display list and the red above "
                          "is mine, not the shell's."
                          % (st.get("deskWin"),
                             [f["surfaced"] for f in (st.get("frames") or [])
                              if f["id"] == st.get("deskWin")]))
                print("\nthere is no desktop to drive, so no clause was run")
                ff.screenshot(args.shot)
                return 1
            good.append("the bare url is a desktop: a taskbar, a start orb, %d icon(s) and no "
                        "driver banner" % len(st["icons"]))

            got = ff.evaluate(INSTALL)
            print("reader   %s" % got)
            if not isinstance(got, dict) or not got.get("ok") or not got.get("home"):
                print("\nthe display-list reader could not be installed, so no `files` row could "
                      "be aimed at: %s" % (got,))
                return 1
            home = str(got["home"])
            desk_dir = "%s/%s" % (home, DESK_LEAF)
            src_dir = "%s/%s" % (home, src_leaf)
            box_dir = "%s/%s" % (desk_dir, box_name)
            # THE BIN IS ASKED OF `FILES_METRICS.binDirIn(std.HOME_DIR)` — the same expression
            # `src/bin/files.mjs` evaluates for its own `binRoot` — so this gate and the program
            # cannot disagree about where a recycled file went. It is read and never typed.
            bin_dir = str(got["bin"])
            print("paths    home=%s  desktop=%s  bin=%s"
                  % (home, desk_dir, bin_dir))
            print("         (DESK_LEAF is the one string this file restates; the Bin is asked of "
                  "FILES_METRICS.binDirIn)")

            terms = [f for f in (st.get("frames") or []) if f["term"]]
            if len(terms) != 1:
                print("\nthis desktop has %d terminal(s) and this gate types into ONE: %s"
                      % (len(terms), [t["title"] for t in terms]))
                ff.screenshot(args.shot)
                return 1
            sh = Shell(ff, terms[0]["id"])
            why = sh.focus()
            if why:
                print("\n%s" % why)
                ff.screenshot(args.shot)
                return 1

            sh.run("mkdir -p %s" % shq(src_dir))
            sh.run("mkdir -p %s" % shq(box_dir))
            sh.run("echo %s > %s" % (nonce_drop, shq("%s/%s" % (src_dir, drop_name))))
            sh.run("echo %s > %s" % (nonce_into, shq("%s/%s" % (src_dir, into_name))))
            sh.run("echo %s > %s" % (nonce_tidy, shq("%s/%s" % (desk_dir, tidy_name))))
            made = sh.ls(src_dir)
            desk_now = sh.ls(desk_dir)
            if drop_name not in made or into_name not in made:
                print("\nthe fixture did not take: `ls %s` is %s" % (src_dir, made))
                ff.screenshot(args.shot)
                return 1
            if tidy_name not in desk_now or box_name not in desk_now:
                print("\nthe desktop's own directory did not take the fixture: `ls %s` is %s. "
                      "Either %r is not where `src/bin/desktop.mjs` looks (DESK_LEAF drifted) or "
                      "the writes were refused." % (desk_dir, desk_now, desk_dir))
                ff.screenshot(args.shot)
                return 1
            # THE NONCE IS READ BACK BEFORE ANY GESTURE, so clause 4's `cat` is a comparison against
            # bytes measured to be there rather than against a string this file hoped `echo` wrote.
            # A `cat` that cannot pass here cannot fail there for the right reason.
            seeded = sh.cat("%s/%s" % (desk_dir, tidy_name))
            if nonce_tidy not in seeded:
                print("\nthe tidied file's own bytes are not readable before anything moved: `cat` "
                      "printed %r. Clause 4's second reading would be asserting against nothing."
                      % " ".join(seeded.split())[:160])
                ff.screenshot(args.shot)
                return 1

            # ================= LOAD 2: THE GESTURES ============================================
            ff.evaluate(MARK)
            ff.navigate(url)
            st = settle(ff)
            if st.get("mark"):
                print("\n`window.__m25Mark` survived, so the page never navigated and the icons "
                      "below would be LOAD 1's.")
                ff.screenshot(args.shot)
                return 1
            print("load 2   icons=%s" % [i["label"] for i in (st.get("icons") or [])])
            if not st.get("hasIconView"):
                print("\nthe reloaded desktop has no IconView, so there is nothing to aim at. See "
                      "the note above: a SURFACED desktop is M25 landing and this gate's reader "
                      "is the one that needs moving.")
                ff.screenshot(args.shot)
                return 1
            got = ff.evaluate(INSTALL)
            if not isinstance(got, dict) or not got.get("ok"):
                print("\nthe reader could not be installed on load 2: %s" % (got,))
                return 1

            icons = st.get("icons") or []
            pitch = pitch_of(icons)
            print("pitch    %s  DERIVED from %d icon positions, not from ICON_CELL_W/H"
                  % (pitch, len(icons)))
            tidy_icon = icon_named(icons, tidy_name)
            box_icon = icon_named(icons, box_name)
            # THE FIXTURE AS A PICTURE IS WHAT TIES THE DIRECTORY TO THE DESKTOP. Two files typed
            # into `desk_dir` came back as two icons, so `DESK_LEAF` is the leaf this shell's
            # desktop process reads — measured rather than restated-and-hoped.
            if not tidy_icon or not box_icon:
                print("\nthe fixture is in %s and the desktop drew no icon for %s: %s. Either the "
                      "leaf is wrong or the desktop did not re-read on the reload."
                      % (desk_dir, [n for n in (tidy_name, box_name)
                                    if not icon_named(icons, n)],
                         [i["label"] for i in icons]))
                ff.screenshot(args.shot)
                return 1
            good.append("the two files typed into %s came back as DESKTOP ICONS after a reload, "
                        "which is the desktop being a folder read as a measurement rather than as "
                        "a claim" % desk_dir)
            if not box_icon.get("container"):
                print("\n%r is a directory on the volume and the desktop did not publish it as a "
                      "container, so clause 2 would be dropping onto a file." % box_name)
                ff.screenshot(args.shot)
                return 1
            print("icons    tidy=%r at %s,%s %sx%s   folder=%r at %s,%s container=%s"
                  % (tidy_name, tidy_icon["x"], tidy_icon["y"], tidy_icon["w"], tidy_icon["h"],
                     box_name, box_icon["x"], box_icon["y"], box_icon["container"]))

            terms = [f for f in (st.get("frames") or []) if f["term"]]
            if len(terms) != 1:
                print("\nload 2 has %d terminal(s): %s" % (len(terms),
                                                           [t["title"] for t in terms]))
                ff.screenshot(args.shot)
                return 1
            sh = Shell(ff, terms[0]["id"])
            why = sh.focus()
            if why:
                print("\n%s" % why)
                ff.screenshot(args.shot)
                return 1

            ff.type_keys("files %s &\n" % shq(src_dir))
            time.sleep(4.0)
            win = read(ff, src_leaf)
            if win.get("error"):
                print("\nno `files` window could be read, so clauses 1 and 2 have no source to "
                      "drag from: %s" % win["error"])
                ff.screenshot(args.shot)
                return 1
            print("files    title=%r scale=%s wCss=%s rows=%s place=%r"
                  % (win["title"], win["scale"], round(win["wCss"], 2), win["names"],
                     win["place"]))
            if sorted(win["names"]) != sorted((drop_name, into_name)):
                return bail(ff, "the list is not the fixture this gate was written against: %s"
                                % win["names"])
            # THE NEW WINDOW TOOK THE CARET, so it has to be taken back before the readings either
            # side of the drag are typed. Measured: without this the three `ls` commands below were
            # typed INTO the `files` window and each Enter was an M18 ACTIVATION — the run printed
            # `files: no row is focused: press a row or use the arrow keys first` where a directory
            # listing should have been, and in one run the extra typing left `files` in a state
            # where the drag press started no drag at all (`drags=0`).
            why = sh.focus()
            if why:
                return bail(ff, why)

            # ---- 1. A FILE DRAGGED OUT OF A WINDOW AND DROPPED ON THE DESKTOP ----------------
            st = ff.evaluate(STATE)
            avoid = [f["body"] for f in (st.get("frames") or []) if f["id"] != st.get("deskWin")]
            avoid += [i for i in (st.get("icons") or [])]
            spot = free_point(st, pitch, avoid=avoid)
            row = aim_row(win, drop_name)
            if not spot or not row:
                return bail(ff, "no bare-desktop point clear of %d frame(s) and %d icon(s), or no "
                                "row to drag: spot=%s row=%s"
                                % (len(st.get("frames") or []), len(st.get("icons") or []),
                                   spot, row))
            start_hit = under(ff, row)
            end_hit = under(ff, spot)
            print("aim      %-14s %s,%s -> %r" % ("the row", row["x"], row["y"],
                                                  start_hit.get("hits")))
            print("aim      %-14s %s,%s -> %r" % ("bare desktop", spot["x"], spot["y"],
                                                  end_hit.get("hits")))
            if "files" not in str(start_hit.get("hits")):
                return bail(ff, "the row %r is covered by %r, so the press would go to another "
                                "window." % (drop_name, start_hit.get("hits")))
            if end_hit.get("hits") != "bare desktop":
                return bail(ff, "the drop point is %r and not bare desktop, so clause 1 would be "
                                "a drop on something else." % end_hit.get("hits"))
            src_before = sh.ls(src_dir)
            desk_before = sh.ls(desk_dir)
            bin_before = sh.ls(bin_dir)
            ff.drag(row, spot, steps=14)
            time.sleep(2.0)
            st = ff.evaluate(STATE)
            drag = st.get("drag") or {}
            print("kernel   drags=%s ats=%s drops=%s targets=%s pointers=%s hovers=%s "
                  "leaves=%s unknown=%s last=%s   deskWin=%s"
                  % (drag.get("drags"), drag.get("ats"), drag.get("drops"),
                     drag.get("targets"), drag.get("pointers"), drag.get("hovers"),
                     drag.get("leaves"), drag.get("unknown"), drag.get("last"),
                     st.get("deskWin")))
            # THE CARET WENT TO THE WINDOW THE PRESS LANDED IN, so it has to be taken back before
            # anything is typed. See `Shell.focus`: without this, `ls` is typed into `files` and
            # the Enter is an ACTIVATION.
            why = sh.focus()
            if why:
                return bail(ff, why)
            src_after = sh.ls(src_dir)
            desk_after = sh.ls(desk_dir)
            bin_after = sh.ls(bin_dir)
            print("fs       %s: %s -> %s" % (src_leaf, src_before, src_after))
            print("fs       %s: %s -> %s" % (DESK_LEAF, desk_before, desk_after))
            print("fs       bin: %s -> %s" % (bin_before, bin_after))
            if drop_name in desk_after and drop_name not in src_after:
                good.append("a real drag of %r out of the `files` window and onto bare desktop "
                            "put it in %s and took it out of %s" % (drop_name, desk_dir, src_dir))
            elif drop_name in desk_after:
                bad.append(("dropDesk",
                            "%r is now in BOTH %s and %s. A plain drag inside the session tree is "
                            "a MOVE, so a copy left behind is the wrong effect"
                            % (drop_name, src_dir, desk_dir)))
            else:
                last = drag.get("last") or {}
                # WHERE THE FILE WENT IS A SECOND FACT, AND THE WORSE ONE. The kernel reports an
                # effect for a drop that QUEUED and not one that was COLLECTED (constraint 245), so
                # a source told MOVE by a target that never read the event would recycle the
                # original for nothing. Reading the Bin is what tells "the drop did nothing" from
                # "the drop lost the reader's file", and those are not the same defect.
                lost = drop_name not in src_after
                bad.append(("dropDesk",
                            "a real drag of %r onto bare desktop at %s,%s did not put it in %s: "
                            "`ls` is %s. The kernel reported drops=%s target=%s effect=%s why=%r "
                            "and the desktop window is %s, so the gesture REACHED the kernel and "
                            "the process did not act on it. The original %s. %s"
                            % (drop_name, spot["x"], spot["y"], desk_dir, desk_after,
                               drag.get("drops"), last.get("target"), last.get("effect"),
                               last.get("why"), st.get("deskWin"),
                               ("IS GONE from %s as well — the Bin went %s -> %s, so the source "
                                "acted on an effect its target never collected (constraint 245)"
                                % (src_dir, bin_before, bin_after)) if lost
                               else "is still in %s, so nothing was lost" % src_dir,
                               KNOWN_RED["dropDesk"])))

            # ---- 2. A FILE DRAGGED ONTO A FOLDER ICON ON THE DESKTOP -------------------------
            time.sleep(pause)
            win = read(ff, src_leaf)
            row = aim_row(win, into_name) if not win.get("error") else None
            st = ff.evaluate(STATE)
            box_icon = icon_named(st.get("icons") or [], box_name)
            if not row or not box_icon:
                return bail(ff, "clause 2 has no subject: row=%s folderIcon=%s"
                                % (row, bool(box_icon)))
            target = {"x": box_icon["cx"], "y": box_icon["cy"]}
            hit = under(ff, target)
            row_hit = under(ff, row)
            print("aim      %-14s %s,%s -> %r" % ("the row", row["x"], row["y"],
                                                  row_hit.get("hits")))
            print("aim      %-14s %s,%s -> %r (%r)"
                  % ("folder icon", target["x"], target["y"], hit.get("hits"), hit.get("label")))
            if "files" not in str(row_hit.get("hits")):
                return bail(ff, "the row %r is covered by %r — the click that re-focused the "
                                "terminal raised it over the `files` window — so the press would "
                                "go to the wrong place." % (into_name, row_hit.get("hits")))
            # THE HIT-BOX OVERLAP IS WHY THIS IS ASSERTED AND NOT ASSUMED. A `.desk-icon` box is
            # WIDER than its cell pitch on this tree, so the centre of one icon's box can be inside
            # the next one's — and a drop reported against the wrong folder would be read as the
            # program putting the file in the wrong place
            # (`git show 21ccf39:bench/m25-grid/probe.py` measured it).
            if hit.get("label") != box_name:
                return bail(ff, "the point at the centre of %r's measured box hit-tests as %r "
                                "(%r), so clause 2 would be dropping on a different icon. The box "
                                "is %sx%s against a step of %s"
                                % (box_name, hit.get("hits"), hit.get("label"), box_icon["w"],
                                   box_icon["h"], pitch))
            box_before = sh.ls(box_dir)
            desk_before = sh.ls(desk_dir)
            src_before = sh.ls(src_dir)
            ff.drag(row, target, steps=14)
            time.sleep(2.0)
            st = ff.evaluate(STATE)
            drag = st.get("drag") or {}
            why = sh.focus()
            if why:
                return bail(ff, why)
            box_after = sh.ls(box_dir)
            desk_after = sh.ls(desk_dir)
            src_after = sh.ls(src_dir)
            print("kernel   drops=%s pointers=%s last=%s"
                  % (drag.get("drops"), drag.get("pointers"), drag.get("last")))
            print("fs       %s: %s -> %s" % (box_name, box_before, box_after))
            print("fs       %s: %s -> %s" % (DESK_LEAF, desk_before, desk_after))
            print("fs       %s: %s -> %s" % (src_leaf, src_before, src_after))
            if into_name in box_after and into_name not in desk_after:
                good.append("a real drag of %r onto the desktop's %r icon put it INSIDE that "
                            "folder and not beside it" % (into_name, box_name))
            elif into_name in desk_after:
                bad.append(("dropFolder",
                            "%r landed BESIDE %r rather than inside it: `ls %s` is %s and `ls %s` "
                            "is %s. A drop on a folder icon that lands on the desktop is the "
                            "gesture a reader uses to file something, answered by scattering it"
                            % (into_name, box_name, desk_dir, desk_after, box_dir, box_after)))
            else:
                last = drag.get("last") or {}
                bad.append(("dropFolder",
                            "a real drag of %r onto the %r icon at %s,%s put it nowhere: `ls %s` "
                            "is %s, `ls %s` is %s, `ls %s` is %s. The kernel reported drops=%s "
                            "target=%s effect=%s why=%r. %s"
                            % (into_name, box_name, target["x"], target["y"], box_dir, box_after,
                               desk_dir, desk_after, src_dir, src_after, drag.get("drops"),
                               last.get("target"), last.get("effect"), last.get("why"),
                               KNOWN_RED["dropFolder"])))

            # ---- 4. THE ICON MOVES AND THE FILE DOES NOT -------------------------------------
            #
            # IT RUNS BEFORE THE DOUBLE-CLICK, AND THE ORDER IS FORCED. Clause 3 opens an EDITOR
            # window, which is a frame over the desktop — and an icon under it cannot be dragged.
            # Measured: `editor` opens at userland's own origin (`WIN_ORIGIN_X`/`WIN_ORIGIN_Y`,
            # constraint 289), so it is clear of the icon COLUMN but not of the spot a tidy moves
            # an icon TO. Tidying first needs no window moved out of the way.
            #
            # TWO READINGS, AND THEY ARE TWO FACTS. The first is the picture: the icon's MEASURED
            # box moved, and its centre landed within one measured step of where the hand let go.
            # The second is the filesystem, taken at a real prompt either side of the gesture.
            time.sleep(pause)
            st = ff.evaluate(STATE)
            icons = st.get("icons") or []
            pitch = pitch_of(icons)
            tidy_icon = icon_named(icons, tidy_name)
            avoid = [f["body"] for f in (st.get("frames") or []) if f["id"] != st.get("deskWin")]
            avoid += [i for i in icons if i.get("label") != tidy_name]
            spot = free_point(st, pitch, avoid=avoid)
            if not tidy_icon or not spot or not pitch["x"] or not pitch["y"]:
                return bail(ff, "clause 4 has no subject or nowhere to put it: icon=%s spot=%s "
                                "step=%s" % (bool(tidy_icon), spot, pitch))
            was = {"x": tidy_icon["x"], "y": tidy_icon["y"]}
            grab = {"x": tidy_icon["cx"], "y": tidy_icon["cy"]}
            hit = under(ff, grab)
            print("aim      %-14s %s,%s -> %r (%r)"
                  % ("file icon", grab["x"], grab["y"], hit.get("hits"), hit.get("label")))
            if hit.get("label") != tidy_name:
                return bail(ff, "the centre of %r's box hit-tests as %r, so the tidy would drag "
                                "another icon." % (tidy_name, hit.get("label")))
            ls_before = sh.ls(desk_dir)
            cat_before = sh.cat("%s/%s" % (desk_dir, tidy_name))
            if tidy_travels:
                ff.drag(grab, spot, steps=12)
            else:
                # NO TRAVEL, which is the `no-tidy-drag` world: `src/wm/desktop.mjs`'s own
                # `BAND_PX` threshold means a press that did not move is a click, so `placed` is
                # never written and the icon must still be where it was.
                ff.click(grab["x"], grab["y"])
            time.sleep(1.5)
            st = ff.evaluate(STATE)
            moved_icon = icon_named(st.get("icons") or [], tidy_name)
            now = {"x": moved_icon["x"], "y": moved_icon["y"]} if moved_icon else None
            # THE CENTRE IS WHAT IS COMPARED AGAINST THE RELEASE POINT, because the hand grabbed
            # the icon by its CENTRE: comparing a top-left against a pointer position would be
            # comparing two different things and would need half a box of slack to be smuggled in.
            centre = {"x": moved_icon["cx"], "y": moved_icon["cy"]} if moved_icon else None
            print("tidy     %r %s -> %s (centre %s), let go at %s,%s, step %s"
                  % (tidy_name, was, now, centre, spot["x"], spot["y"], pitch))
            why = sh.focus()
            if why:
                return bail(ff, why)
            if move_on_tidy:
                # THE DEFECT'S EFFECT, PUT WHERE THE DEFECT WOULD BE: between the icon reading and
                # the file reading. If clause 4's second reading cannot see this, it could not have
                # seen a tidy that moved the file either.
                print("control  tidy-moves-file: renaming %r at a real prompt, BETWEEN clause 4's "
                      "two readings" % tidy_name)
                sh.run("mv %s %s" % (shq("%s/%s" % (desk_dir, tidy_name)),
                                     shq("%s/%s.moved" % (desk_dir, tidy_name))))
            ls_after = sh.ls(desk_dir)
            cat_after = sh.cat("%s/%s" % (desk_dir, tidy_name))
            print("fs       %s: %s -> %s" % (DESK_LEAF, ls_before, ls_after))
            icon_moved = bool(now) and (now["x"], now["y"]) != (was["x"], was["y"])
            near = bool(centre) and abs(centre["x"] - spot["x"]) <= pitch["x"] \
                and abs(centre["y"] - spot["y"]) <= pitch["y"]
            file_still = ls_before == ls_after and nonce_tidy in cat_after \
                and nonce_tidy in cat_before
            if not icon_moved:
                bad.append(("tidyIcon",
                            "the %r icon did not move: it is still at %s after a %s to %s,%s. An "
                            "arrangement a reader cannot make is the regression M25 must not "
                            "introduce (constraint 284)"
                            % (tidy_name, was,
                               "drag" if tidy_travels else "press with no travel",
                               spot["x"], spot["y"])))
            elif not near:
                bad.append(("tidyIcon",
                            "the %r icon moved from %s to %s, its centre is %s and the hand let go "
                            "at %s,%s — further than one measured step %s away. A drop that lands "
                            "somewhere else is a gesture a reader cannot aim"
                            % (tidy_name, was, now, centre, spot["x"], spot["y"], pitch)))
            elif not file_still:
                bad.append(("tidyIcon",
                            "TIDYING THE ICON MOVED THE FILE. `ls %s` was %s and is %s, and `cat "
                            "%s/%s` %s. Arranging a desktop is a view gesture and must touch no "
                            "bytes"
                            % (desk_dir, ls_before, ls_after, desk_dir, tidy_name,
                               "still holds its nonce" if nonce_tidy in cat_after
                               else "no longer reads: %r"
                                    % " ".join(cat_after.split())[:120])))
            else:
                good.append("a real drag moved the %r icon from %s to %s — its centre within one "
                            "MEASURED step %s of where the hand let go — and `ls %s` is identical "
                            "either side of it with the file's own nonce still readable"
                            % (tidy_name, was, now, pitch, desk_dir))
            left = {"x": now["x"], "y": now["y"]} if now else was
            # WHETHER THERE IS AN ARRANGEMENT FOR CLAUSE 6 TO READ AT ALL. An icon that never moved
            # is at the auto-layout's own cell, so "it is still within half a pitch of where it was
            # left" is satisfied by a reload that remembered NOTHING — measured: under
            # `--control no-tidy-drag` clause 6 reported GREEN while `--control one-click`, whose
            # tidy does travel, reported it RED on the same tree. A clause that goes green on a
            # gesture that did not happen is a success a harness has not earned (`CLAUDE.md`
            # §Harness honesty), so clause 6 declares itself UNMEASURABLE there instead of scoring.
            arranged = icon_moved
            if move_on_tidy:
                # THE NAME IS PUT BACK, AND THAT IS WHAT KEEPS THE CONTROL TO ONE CLAUSE. A control
                # must move a NAMED subset of expectations; a file left renamed would take clause
                # 3's subject and clause 6's arrangement key away with it, and a control satisfied
                # by three failures verifies none of them. The reading it was built for has
                # already been taken, two lines above.
                print("control  and putting the name back, so `one-click`'s and the arrangement's "
                      "subject survives: the reading it was built for is already taken")
                sh.run("mv %s %s" % (shq("%s/%s.moved" % (desk_dir, tidy_name)),
                                     shq("%s/%s" % (desk_dir, tidy_name))))

            # ---- 3. A DOUBLE-CLICK ON A DESKTOP FILE OPENS IT --------------------------------
            time.sleep(pause)
            st = ff.evaluate(STATE)
            tidy_icon = icon_named(st.get("icons") or [], tidy_name)
            if not tidy_icon:
                return bail(ff, "the tidied file has no icon on load 2: %s"
                                % [i["label"] for i in (st.get("icons") or [])])
            point = {"x": tidy_icon["cx"], "y": tidy_icon["cy"]}
            hit = under(ff, point)
            print("aim      %-14s %s,%s -> %r (%r)"
                  % ("file icon", point["x"], point["y"], hit.get("hits"), hit.get("label")))
            if hit.get("label") != tidy_name:
                return bail(ff, "the centre of %r's box hit-tests as %r, so clause 3 would open "
                                "the wrong file." % (tidy_name, hit.get("label")))
            before_ids = {f["id"] for f in (st.get("frames") or [])}
            if open_clicks == 2:
                ff.dblclick(point["x"], point["y"])
            else:
                # ONE PRESS, which is the `one-click` world. `src/wm/desktop.mjs`'s `#dblclick` is
                # the only route from an icon to `activate`, so a single press must open nothing —
                # and that is what makes "a double-click opened it" a reading of the double-click
                # rather than of any press at all.
                ff.click(point["x"], point["y"])
            time.sleep(4.0)
            st = ff.evaluate(STATE)
            fresh = [f for f in (st.get("frames") or []) if f["id"] not in before_ids]
            print("opened   %s" % [(f["id"], f["title"]) for f in fresh])
            editor = next((f for f in fresh if f["title"].startswith("editor")), None)
            if not editor:
                bad.append(("openFile",
                            "%s on %r opened no editor window: the frames that appeared are %s. "
                            "`std.openerForPath` answers the editor for a `.txt`, and the desktop "
                            "activates a row through `WinHost.activateItem`"
                            % ("a real double-click" if open_clicks == 2 else "a single press",
                               tidy_name, [f["title"] for f in fresh])))
            else:
                shown = ff.evaluate(TERM % (editor["id"], editor["id"], editor["id"]))
                text = str((shown or {}).get("text") or "")
                print("editor   win=%s title=%r %d chars" % (editor["id"], editor["title"],
                                                             len(text)))
                if nonce_tidy not in text:
                    bad.append(("openFile",
                                "a window titled %r opened and is not showing %r's bytes: %r is "
                                "not in its %d characters. A window that opened says nothing "
                                "about the file it opened"
                                % (editor["title"], tidy_name, nonce_tidy, len(text))))
                else:
                    good.append("a real double-click on the desktop's %r icon opened %r, and that "
                                "window is showing the file's OWN bytes (%r)"
                                % (tidy_name, editor["title"], nonce_tidy))

            # ================= LOAD 3: THE RELOAD ==============================================
            ff.evaluate(MARK)
            ff.navigate(url)
            st = settle(ff)
            print("load 3   mark=%s icons=%s"
                  % (st.get("mark"), [i["label"] for i in (st.get("icons") or [])]))
            if st.get("mark"):
                return bail(ff, "`window.__m25Mark` survived, so the page never navigated and "
                                "clauses 5 and 6 would read load 2's own kernel.")
            if not st.get("taskbar") or not st.get("icons"):
                bad.append(("desktop", "the reloaded page is not a desktop: taskbar=%s icons=%s"
                            % (st.get("taskbar"), st.get("icons"))))
                return bail(ff, "the reload did not come back as a desktop, so clauses 5 and 6 "
                                "could not be read at all.")
            terms = [f for f in (st.get("frames") or []) if f["term"]]
            if len(terms) != 1:
                return bail(ff, "load 3 has %d terminal(s)" % len(terms))
            sh = Shell(ff, terms[0]["id"])
            why = sh.focus()
            if why:
                return bail(ff, why)

            # ---- 5. THE MOVED FILE IS STILL WHERE THE READER LEFT IT -------------------------
            #
            # THREE READINGS, because any two could agree while the third is what a reader sees:
            # `ls` at a NEW prompt, `cat` of its bytes, and an ICON on the desktop.
            again = sh.ls(desk_dir)
            body_again = sh.cat("%s/%s" % (desk_dir, drop_name))
            drawn = icon_named(st.get("icons") or [], drop_name)
            print("fs       %s after the reload: %s" % (DESK_LEAF, again))
            if drop_name in again and nonce_drop in body_again and drawn:
                good.append("after the reload %r is in `ls %s`, still holds %r, AND is drawn as a "
                            "desktop icon at %s,%s — and none of the three was typed on this "
                            "page, so the only place any of them could come from is the volume"
                            % (drop_name, desk_dir, nonce_drop, drawn["x"], drawn["y"]))
            else:
                bad.append(("persistsFile",
                            "after the reload the dropped %r is not what the reader left: `ls` %s "
                            "it, `cat` printed %r, and the desktop %s it. %s"
                            % (drop_name, "lists" if drop_name in again else "does not list",
                               " ".join(body_again.split())[:120],
                               "draws" if drawn else "draws no icon for",
                               KNOWN_RED["persistsFile"])))

            # ---- 6. AND SO IS THE ARRANGEMENT ------------------------------------------------
            kept = icon_named(st.get("icons") or [], tidy_name)
            half = {"x": max(1, pitch["x"] // 2), "y": max(1, pitch["y"] // 2)}
            print("arrange  %r left at %s, after the reload %s (half a pitch is %s)"
                  % (tidy_name, left, {"x": kept["x"], "y": kept["y"]} if kept else None, half))
            if not arranged:
                print("arrange  NOT MEASURED: the tidy moved no icon, so there is no arrangement "
                      "for a reload to keep. Scoring this green would be scoring a reload that "
                      "remembered nothing")
            elif kept and abs(kept["x"] - left["x"]) <= half["x"] \
                    and abs(kept["y"] - left["y"]) <= half["y"]:
                good.append("and the %r icon is still within half a pitch of the cell the reader "
                            "dragged it to, so the arrangement survived the reload"
                            % tidy_name)
            else:
                bad.append(("persistsArrange",
                            "the %r icon was left at %s and after the reload it is at %s, which "
                            "is further than half a pitch %s. An arrangement a reader has to "
                            "re-make on every visit is an arrangement they do not have. %s"
                            % (tidy_name, left,
                               {"x": kept["x"], "y": kept["y"]} if kept else "not drawn at all",
                               half, KNOWN_RED["persistsArrange"])))

            # ---- THE POSITIVE CONTROL FOR CLAUSE 4's FILE READING ----------------------------
            #
            # LAST, so it disturbs nothing, and ALWAYS, because a check that reports success must
            # be shown capable of failing. The same two readings clause 4 took are re-taken across
            # a REAL `mv` of the same file at a real prompt: if `ls` and `cat` cannot see that,
            # clause 4's "the file did not move" was never a reading of the filesystem.
            if move_on_tidy:
                coupling = (True, "not run: `--control tidy-moves-file` already moved the file, "
                                  "and the clause fired in the position the defect occupies")
            else:
                before = sh.ls(desk_dir)
                sh.run("mv %s %s" % (shq("%s/%s" % (desk_dir, tidy_name)),
                                     shq("%s/%s.moved" % (desk_dir, tidy_name))))
                after = sh.ls(desk_dir)
                cat_gone = sh.cat("%s/%s" % (desk_dir, tidy_name))
                fired = before != after and nonce_tidy not in cat_gone
                coupling = (fired,
                            "`mv %s %s.moved` at a real prompt: `ls` went %s -> %s and `cat` of "
                            "the old name printed %r"
                            % (tidy_name, tidy_name, before, after,
                               " ".join(cat_gone.split())[:100]))

            ff.screenshot(args.shot)
            print("shot     %s" % args.shot)
    finally:
        if httpd is not None:
            httpd.shutdown()

    print()
    for line in good:
        print("ok   %s" % line)
    for tag, line in bad:
        print("%s  [%s] %s" % ("would report" if on else "BAD ", tag, line))
    print()
    print("%s  clause 4's file reading, shown capable of failing: %s"
          % ("ok  " if coupling[0] else "BAD ", coupling[1]))
    if not coupling[0]:
        print("\nTHE RUN CANNOT BE TRUSTED: clause 4 asserts that tidying an icon did NOT move "
              "the file, and the reading it asserts with did not change across a real `mv` of "
              "that same file. A harness that cannot see a move cannot have seen its absence.")
        return 1

    if on:
        fired = sorted({tag for tag, _ in bad if tag in proof_tags})
        collapsed = sorted({tag for tag, _ in bad if tag in kept_tags})
        loose = sorted({tag for tag, _ in bad} - set(proof_tags) - set(kept_tags))
        if loose:
            print("\nunscoped and red: %s. Neither claimed nor kept by `%s` — the four in "
                  "KNOWN_RED are red before M25 is built, so they are reported and not scored."
                  % (", ".join(loose), args.control))
        # EXIT 0 WHEN THE PROOF SUCCEEDED, which is `scripts/check.py`'s convention: a non-zero
        # exit is reserved for a proof that failed to fail.
        if collapsed:
            print("\nTHE PROOF FAILED: `%s` also moved %s, which it must not touch. A control "
                  "satisfied by any failure verifies nothing." % (args.control, collapsed))
            return 1
        if fired:
            print("\nthe proof succeeded: `%s` fired %s of the %s clause(s), and %s stayed green."
                  % (args.control, fired, ", ".join(proof_tags), ", ".join(kept_tags)))
            return 0
        print("\nTHE PROOF FAILED: `%s` fired none of %s, so those clauses are not reading what "
              "the control changes." % (args.control, ", ".join(proof_tags)))
        return 1

    if bad:
        red = sorted({tag for tag, _ in bad})
        owed = [t for t in red if t in KNOWN_RED]
        mine = [t for t in red if t not in KNOWN_RED]
        print("\n%d of %d clause(s) red: %s" % (len(red), len(TAGS), ", ".join(red)))
        if owed:
            print("%s %s M25 owes — see KNOWN_RED at the top of this file for the address of each"
                  % (", ".join(owed), "is what" if len(owed) == 1 else "are what"))
        if mine:
            print("%s is NOT in KNOWN_RED, so it is a regression in something that worked"
                  % ", ".join(mine))
        return 1
    print("\nthe desktop IS a folder a reader can use, in FIREFOX, on the landing page, at its "
          "bare url, with real trusted input: a file dragged out of a window lands on it, a file "
          "dragged onto a folder icon goes inside, a double-click opens one, tidying an icon moves "
          "the icon and NOT the file — and a reload gives the reader back what they left.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
