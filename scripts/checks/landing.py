"""The landing check, split out of check.py, which imports this module at its bottom."""

import json
import re
import time
from typing import Any, Dict, List, Mapping, Tuple

from check import (
    Control, Env, LANDING_DOCUMENT, LANDING_LABELS, LANDING_READY, REPO, Root, Unmeasurable,
    WORKER_PROBE_ROWS, _doc_table_block, _doc_table_rows, _m15_type, _perform_gesture, check,
)


#: `WITEM_DESKTOP` AND `WITEM_MENU` ARE IMPORTED, NOT RESTATED. `src/abi.mjs` is the one definition
#: of a row's flags and this expression is a second reader of them, so it awaits the module the
#: page already loaded rather than carrying two integers this harness would have to keep in step.
READ_LANDING = """(async () => {
  const A = await import('/src/abi.mjs')
  const I = globalThis.INDEX || {}
  const host = I.host || null
  const shell = I.shell || null
  /* TWO SHELL WINDOWS SINCE M25 AND THEY ANSWER DIFFERENT QUESTIONS. The DOCK publishes every row
   * (`WROLE_DOCK`, src/bin/desktop.mjs); the DESKTOP draws the icons on a surface
   * (`WROLE_DESKTOP`, `files --desktop`). `desk.items` is the dock's and `deskLabels` is the
   * desktop's own read-back of what it drew. */
  const dock = shell ? shell.dockEntry() : null
  const desk = shell ? shell.desktopEntry() : null
  /* THE DRAWN LABELS THROUGH THE PAGE'S OWN PUBLISHED FUNCTION, never a decoder of this harness's.
   * `www/shell.mjs`'s `deskText` calls `deskLabels`, which reads `Surface.runs` — the runs the ONE
   * renderer recorded as it drew them. A harness that captured batches and decoded them here would
   * be a second reader of `textOfOps` able to disagree with the renderer about what is on screen,
   * which is the shape `M19.listState` and `M23.blitReadback` already set. */
  const labels = typeof I.deskText === 'function' ? I.deskText() : []
  /* EVERY STAGED PROGRAM'S ARGV, EVALUATED FROM THE MODULE THIS PAGE LOADED. Derived over
   * `PROGRAMS` so a row added later is covered without this harness being edited, and evaluated
   * rather than parsed: the defect is an `argv` arrow that IGNORES its parameter, which no regex
   * over the source can see and which a text match on `-c` would miss entirely. */
  const S = await import('/www/shell.mjs')
  const staged = Object.entries(S.PROGRAMS).map(([name, spec]) => {
    let argv = null
    let why = ''
    try {
      argv = spec.argv(S.LIVE_CEILING_MS, spec.count)
    } catch (e) {
      why = String((e && e.message) || e)
    }
    return {
      name,
      argv: (argv || []).map(String),
      params: spec.argv.length,
      carries: (argv || []).map(String).includes(String(S.LIVE_CEILING_MS)),
      why,
    }
  })
  const bar = document.querySelector('.taskbar')
  const orb = document.querySelector('[data-start]')
  const spot = (el) => {
    if (!el) return null
    const b = el.getBoundingClientRect()
    const at = { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }
    const hit = document.elementFromPoint(at.x, at.y)
    return { w: Math.round(b.width), h: Math.round(b.height), at,
             onTop: Boolean(hit && el.contains(hit)) }
  }
  const rows = dock ? dock.items : []
  /* M26. WHAT THE KERNEL SAID ABOUT THE HOME DIRECTORY, and whether userland agrees about where it
   * is. `www/shell.mjs`'s `seedState` is the one place both halves are held — the kernel publishes
   * `fs.home` and `std.HOME_DIR` is what every program opens — so this reads that and never
   * rebuilds the comparison. `userland` is the constant itself, so a clause can say WHICH path a
   * drift is between rather than only that there is one. */
  const seed = I.seed || null
  const homeReport = (seed && seed.homeReport) || null
  /* AND WHETHER THE DESKTOP'S MARKS ARE PICTURES. `Surface.report()` counts a payload that became
   * pixels and a blit asked for with no bytes behind it, which are two states a screenshot cannot
   * tell apart (constraint 317) — and before M26 every desktop icon was two `DL_FILL_RECT`s, so
   * `blits` was 0 with every expectation in this suite green. */
  const surf = desk && desk.surface ? desk.surface.report() : null
  return {
    home: {
      dir: String((homeReport && homeReport.dir) || ''),
      made: Boolean(homeReport && homeReport.made),
      existed: Boolean(homeReport && homeReport.existed),
      why: String((homeReport && homeReport.why) || ''),
      userland: String((seed && seed.home) || ''),
      drifted: Boolean(seed && (seed.drifted || seed.homeDrift)),
    },
    deskBlits: surf ? (surf.blits | 0) : -1,
    deskBlitsUnbacked: surf ? (surf.blitsUnbacked | 0) : -1,
    /* THE PREFLIGHT'S OWN TABLE, AND THE ONE REASON IT RECORDS FOR THE WORKER IT PROBES THREE
     * CAPABILITIES IN. `workerFault` is set by www/index.html's fault branch and by nothing else,
     * so it is the page saying "none of the three was measured, and here is why" in one place;
     * the rows are read AS RENDERED, name and state, because the defect this pair exists for is
     * a RENDERING — one fault drawn as three MISSING capabilities. Every row and not a selection:
     * which three are the worker's is the harness's expectation (`WORKER_PROBE_ROWS`), and an
     * expectation derived from the subject is one the subject cannot fail. */
    workerFault: String(I.workerFault || ''),
    preflightRows: [...document.querySelectorAll('#checks tr')].map((tr) => ({
      name: String((tr.cells[0] && tr.cells[0].textContent) || ''),
      state: String((tr.cells[1] && tr.cells[1].textContent) || ''),
    })),
    state: String(I.state || ''), why: String(I.why || ''), phase: String(I.phase || ''),
    verdict: String(I.verdict || ''),
    isolated: I.isolated === true,
    preflight: String(document.documentElement.dataset.preflight || ''),
    errors: (I.errors || []).map(String),
    faults: (I.faults || []).map((f) => String(f && f.why)),
    proofs: Object.keys(I.proofs || {}),
    asked: Boolean(I.want) || (I.gestureLog || []).length > 0,
    frames: host ? host.frames.size : 0,
    bar: bar ? spot(bar) : null,
    orb: orb ? spot(orb) : null,
    /* `icons` IS NOW A COUNT OF TEXT RUNS ON THE DESKTOP'S SURFACE, and -1 still means "no
     * desktop" rather than "a desktop with nothing on it" — the two states a `0` would merge. */
    icons: desk && desk.surface ? labels.length : -1,
    labels,
    surfaced: Boolean(desk && desk.surface),
    staged,
    ceilingMs: S.LIVE_CEILING_MS,
    /* WHAT THE PRODUCT ACTUALLY STAGED, AND THE PIDS IT GOT, which is the reading nothing here had
     * and which cost a whole milestone (473). M38 built the screen saver, proved it on its own page
     * — which spawns it itself — and never added it to this page's list, so the bare URL ran no
     * saver at all and no timeout of any length blanked anything, with every m38 clause green.
     *
     * TWO READINGS AND NOT ONE. `wanted` is the list the module declares and `pids` is what
     * `stageDesktop` came back with, because a name on a list nobody passes and a spawn that was
     * refused are different defects and the first one is exactly what happened. A clause over the
     * list alone would have stayed green the moment the row was added, whether or not the page
     * passed it. */
    wanted: [...S.DESKTOP_PROGRAMS],
    pids: I.pids && typeof I.pids === 'object'
      ? Object.fromEntries(Object.entries(I.pids).map(([k, v]) => [k, v | 0]))
      : {},
    deskRows: rows.filter((r) => (r.flags & A.WITEM_DESKTOP) !== 0).length,
    menuRows: rows.filter((r) => (r.flags & A.WITEM_MENU) !== 0).length,
    /* CONSTRAINT 283, STRUCTURALLY: can this page read its own query string at all? Every proof
     * page here parses one (`www/m14.html`, `www/m17.html` and `www/m7.html` carry exactly one
     * `URLSearchParams` each) and the product must parse none, because a parameter that selects a
     * mode is a mode. ITS OWN SCRIPTS AND NOT `outerHTML`: by now the desktop has staged a
     * terminal and a file list, and a program's rendered text is not this page's code. A TEXT
     * SEARCH OVER THE WHOLE DOCUMENT CANNOT ANSWER THIS EITHER WAY — www/index.html's comments
     * name `?proofs=1` and `gestureAsker` precisely in order to say it carries neither — so the
     * needles are identifiers a comment would not contain by accident. */
    queryReads: ['URLSearchParams', 'location.search', 'searchParams'].filter((needle) =>
      [...document.querySelectorAll('script')].some((s) => s.textContent.includes(needle))),
  }
})()"""

#: WHICH DAEMONS THE PRODUCT MUST BE RUNNING, as the harness's own requirement and NOT a reading of
#: `DESKTOP_PROGRAMS`. `PREFLIGHT_ROWS` in `scripts/check.py` carries the rule: an expectation
#: derived from its subject is one the subject cannot fail, so editing one side must fail the check
#: until the other is edited too.
#:
#: A DAEMON AND NOT EVERY STAGED PROGRAM. `term` is here by nobody's requirement — several clauses
#: already read the terminal it opens, so a missing one is loud — and the entry that matters is the
#: one whose absence is SILENT. A screen saver holds no window while nothing is blanked, publishes no
#: taskbar button and has no start-menu row by design, so there is nothing on screen to be wrong:
#: constraint 473 is a whole milestone of it being absent with every clause green.
LANDING_DAEMONS = ("screensaver",)

LANDING_SHAPE = {
    "state": str, "why": str, "phase": str, "verdict": str,
    "isolated": bool, "preflight": str,
    "errors": list, "faults": list, "proofs": list, "asked": bool,
    "frames": int, "icons": int, "labels": list, "surfaced": bool,
    "staged": list, "ceilingMs": int, "wanted": list, "pids": dict,
    "deskRows": int, "menuRows": int, "queryReads": list,
    "bar": (dict, type(None)), "orb": (dict, type(None)),
    # M26. The home the kernel ensured, and what the desktop's marks are made of.
    "home": dict, "deskBlits": int, "deskBlitsUnbacked": int,
    # The preflight table as rendered, and the one reason the page records for the capability
    # worker the last three of those rows are measured inside.
    "workerFault": str, "preflightRows": list,
}

#: The centre of the Start orb, as the page measures it. One expression, because every menu this
#: check opens is opened by a REAL CLICK on that pixel and a second copy could drift to the band.
LANDING_ORB_AT = """(() => {
  const el = document.querySelector('[data-start]')
  if (!el) return '{}'
  const b = el.getBoundingClientRect()
  return JSON.stringify({ x: Math.round(b.left + b.width / 2),
                          y: Math.round(b.top + b.height / 2) })
})()"""

#: What kind of popup is open and what the start menu's left column RENDERED. The rendered rows and
#: not the published ones: a row the process published and the shell did not draw is a program a
#: reader cannot start, which is the difference this page exists to keep honest (D39).
LANDING_MENU = """(() => {
  const popup = document.querySelector('.shell-popup')
  return JSON.stringify({
    kind: String((popup && popup.dataset.popup) || ''),
    labels: [...document.querySelectorAll('.start-list .shell-row .shell-label')]
      .map((el) => el.textContent),
  })
})()"""

#: ONE MENU ROW, BROUGHT INTO VIEW AND HIT-TESTED.
#:
#: `scrollIntoView` IS STAGING AND NOT THE MEASUREMENT. `.start-list` is `overflow: auto` with a
#: 300 px cap over ~27 rows (src/wm/aero.mjs:754), so a row below the fold has a rect outside the
#: popup and a click at its centre lands on the desktop — which a reader resolves by scrolling.
#: What is asserted is the CLICK: the row is hit-tested at the pixel the click is dispatched to,
#: so a row rendered outside its own menu (constraint 285's defect) still fails.
#:
#: The match is on the whole label and not an `includes`. A program outside `OPENS_OWN_WINDOW` has
#: no row at all now (constraint 290), so there is no console row left for a substring test to pick
#: up by mistake — but `term` is a prefix of nothing here only by luck, and the exact test is what
#: keeps that luck from mattering.
LANDING_ROW = """(() => {
  const want = %s
  const rows = [...document.querySelectorAll('.start-list .shell-row')]
  const row = rows.find((r) => (r.querySelector('.shell-label') || {}).textContent === want)
  if (!row) {
    return JSON.stringify({ found: false, onTop: false, disabled: false, opened: false,
      wasAbsent: true, shown: rows.length })
  }
  row.scrollIntoView({ block: 'nearest' })
  const b = row.getBoundingClientRect()
  const at = { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }
  const hit = document.elementFromPoint(at.x, at.y)
  const host = (globalThis.INDEX || {}).host
  return JSON.stringify({ found: true, at, disabled: row.disabled === true,
    onTop: Boolean(hit && hit.closest('.shell-row') === row),
    index: String(row.dataset.menuIndex || ''),
    wasAbsent: [...host.frames.values()].filter((e) => e.prog === want).length === 0,
    shown: rows.length })
})()"""

#: Whether a window whose program the KERNEL named is on screen. `prog` comes from `win-create`
#: and the page cannot invent it (src/wm/winhost.mjs:473), so this is the kernel's answer to "did
#: that row start that program" and not the title, which is whatever a program says it is.
LANDING_OPENED = """(() => {
  const want = %s
  const host = (globalThis.INDEX || {}).host
  const mine = [...host.frames.values()].filter((e) => e.prog === want)
  return JSON.stringify({ opened: mine.length > 0, frames: host.frames.size,
    titles: mine.map((e) => e.win.titleText) })
})()"""

#: How long one menu row gets to produce its program's window. The route is page -> kernel index
#: validation -> the desktop process's own `spawn` -> a program fetch -> `win_create`, and the
#: measured spread over seven programs was under two seconds each.
LANDING_OPEN_S = 15.0


def _landing_source(relative: str) -> str:
    """One of the repository's own files, read as the EXPECTATION side of a derived clause.

    THE REPOSITORY AND NOT THE SERVED TREE, which is what makes `--negative launcher-stale`
    scoreable: the fixture serves a patched copy, so a parser pointed at the served bytes would
    move the expectation along with the subject and the control could never fire.
    """
    try:
        return (REPO / relative).read_text(encoding="utf-8")
    except OSError as error:
        raise Unmeasurable(
            "%s cannot be read, and it is where this check's expectations come from, so nothing "
            "below would be evidence about this tree: %s" % (relative, error))


def _js_set_members(text: str, name: str, consts: Mapping[str, str], where: str) -> Tuple[str, ...]:
    """Every member of a `const <name> = new Set([..])` literal in JavaScript source.

    A PARSER AND NOT A LIST. The alternative is this file carrying its own copy of the launcher's
    allowlist, which is the promise-kept-by-hand that `www/index.html` exists to remove: the list
    and the menu would then be wrong together and `--negative launcher-stale` would come out green.

    An unresolvable member is a REFUSAL rather than a skip. A parser that silently dropped one
    would shrink the expectation to whatever it understood, which is the harness-honesty failure
    CLAUDE.md names first.
    """
    match = re.search(r"const\s+%s\s*=\s*new Set\(\[([^\]]*)\]\)" % re.escape(name), text)
    if match is None:
        raise Unmeasurable(
            "no `const %s = new Set([..])` in %s, so the set this check derives its expectations "
            "from could not be read. If it moved, point this parser at it" % (name, where))
    out: List[str] = []
    for raw in match.group(1).split(","):
        token = raw.strip()
        if not token:
            continue
        literal = re.fullmatch(r'"([^"]*)"', token)
        if literal:
            out.append(literal.group(1))
        elif token in consts:
            out.append(consts[token])
        else:
            raise Unmeasurable(
                "%s's %s carries %r, which is neither a string literal nor one of the constants "
                "this parser resolves (%s). Dropping it would shrink the expectation to whatever "
                "the parser understood" % (where, name, token, ", ".join(sorted(consts)) or "none"))
    if not out:
        raise Unmeasurable("%s's %s parsed empty, and an empty expectation is one the page cannot "
                           "fail" % (where, name))
    return tuple(out)


def _doc_flat(text: str) -> str:
    """One string with every run of whitespace collapsed, for comparing a file with a SCREEN.

    THE ROW AND NOT THE KEY ALONE, and this is what the collapse is for. Half the keys a program
    binds are single letters — `q`, `r`, `t`, `x` — and "the output contains `q`" is satisfied by
    any output at all; the whole row, key and gloss together, is the shortest thing that cannot be
    passed by accident. The screen is a `textContent` read of a terminal widget, so its column
    padding is not the file's to promise; the WORDS are.
    """
    return " ".join(text.split())


def _landing_docs(manifest: str) -> Dict[str, Any]:
    """Every help file the base carries, with the keys it documents — read from the tree on disk.

    THE BLOCK IS `KEYS` OR `OPTIONS` TO THE END OF THE FILE (`_doc_table_block`), not a heading to
    the next heading, so a second two-column table below it — `files`' pointer gestures are one —
    is covered without this parser learning what a heading is. Widening the heading from `KEYS` to
    either `KEYS` or `OPTIONS` moved none of the `KEYS`-first pages' counts; what it moved is every
    other page, which opens on `OPTIONS` and which this refused outright before.

    No count is kept here, and the absence is the point. Three successive hand-kept figures in this
    docstring were wrong — each because a milestone added `doc/` rows and nothing read them back,
    and the third because a page landed between a measurement and the merge that carried it. The
    clause derives its own totals and reads none of them, so a stale figure here misleads a reader
    without failing a run, which is the worst shape a number can have. To see what the parser finds
    now, run it rather than trusting a sentence:

        python3 -c "import importlib.util,pathlib,sys; \
          s=importlib.util.spec_from_file_location('c','scripts/check.py'); \
          m=importlib.util.module_from_spec(s); sys.modules['c']=m; \
          exec('try: s.loader.exec_module(m)\\nexcept SystemExit: pass'); \
          print(sum(len(m._doc_table_rows(*m._doc_table_block(p.read_text()), str(p))) \
            for p in pathlib.Path('src/doc').glob('*.txt') \
            if m._doc_table_block(p.read_text())), 'rows')"

    DERIVED FROM THE MANIFEST AND THEN FROM THE FILES, never from a list here. `USR_ENTRIES` is
    what decides whether a file in `src/doc/` reaches `/usr` at all — a file on disk that no row
    names is not installed — and the rows come out of each file's own table, so the
    expectation is the documentation rather than a second copy of it in this harness. A literal
    sentence here would be exactly the drift this project tracks as a defect class: the check and
    the doc would then be wrong together.

    AND EVERY PAGE THE TREE CARRIES IS INSTALLED, AND NAMES A PROGRAM. That is the other half and
    two different failures, and `onDisk` is the set the clause below pairs the rows against:
    `src/doc/` exists for one purpose, so a `.txt` there with no `USR_ENTRIES` row is a page no
    reader can reach, and a `doc/` row naming something `/usr/bin` does not carry is a page about
    nothing. BOTH ARE SILENT TODAY, and the first is not hypothetical: 24 pages were written and
    committed with four rows installed, so `man cat` answered ENOENT over a page that was in the
    repository.

    `docPathFor` IS NO LONGER THE DISCOVERY MECHANISM AND SO IS NO LONGER A CONTRACT. `man` is
    (src/bin/man.mjs), which is what `ls` does on Linux: it does not print "see man ls". The clause
    this replaced required every installed page's program to call `std.docPathFor` in its own
    source, which was right while nothing could FIND a page — a program had to advertise its own.
    With 38 pages that requirement is a line added to 33 programs to satisfy a check rather than a
    reader. The five programs that still print their path (`editor`, `files`, `man`, `top`,
    `strace`) keep doing so as a courtesy; nothing here asserts it.

    REFUSES rather than shrinking, for `_landing_shortcuts`' reason: a doc row whose file cannot be
    read, one whose table this cannot find, and one whose table holds a row the predicate SKIPS are
    all files whose content cannot be predicted, and a clause quietly scoped to the ones that
    parsed is a clause about whatever happened to parse. The skip is the sharpest of the three and
    is `_doc_table_rows`' subject.
    """
    std = _landing_source("src/libos/std.mjs")
    found = re.search(r'const\s+DOC_DIR\s*=\s*"([^"]*)"', std)
    ext = re.search(r'const\s+DOC_EXT\s*=\s*"([^"]*)"', std)
    if found is None or ext is None:
        raise Unmeasurable(
            "src/libos/std.mjs declares no `DOC_DIR`/`DOC_EXT`, and they are the one definition of "
            "where a program's help text lives — so the path a reader is pointed at cannot be "
            "derived and `cat`ting a guess would assert this harness's own opinion")
    doc_dir, doc_ext = found.group(1), ext.group(1)
    rows = re.findall(r'name:\s*"(doc/[^"]+)",\s*path:\s*"([^"]+)"', manifest)
    if not rows:
        raise Unmeasurable(
            "src/kernel/providerfs.mjs's `USR_ENTRIES` carries no `doc/` row, so the base installs "
            "no help file and the clauses below would be about nothing")
    programs = set(re.findall(r'name:\s*"bin/([^"/]+)"', manifest))
    # THE PAGES THE TREE CARRIES, and this is the ONE glob in this derivation. `_landing_shortcuts`
    # deliberately refuses to glob `src/skel/`, because a file there can be installed by a second
    # mechanism and so may legitimately have no row; `src/doc/` has exactly one consumer, so a page
    # there with no row is unreachable and nothing else explains it.
    on_disk = {p.name[:-len(doc_ext)] for p in (REPO / "src" / "doc").glob("*" + doc_ext)}
    out: List[Dict[str, Any]] = []
    for mounted, path in rows:
        text = _landing_source(path)
        found_block = _doc_table_block(text)
        if found_block is None:
            raise Unmeasurable(
                "%s is mounted as %s/%s and carries neither a `KEYS` nor an `OPTIONS` block, which "
                "is the section this clause reads the documented rows out of"
                % (path, doc_dir, mounted[len("doc/"):]))
        block, block_first = found_block
        parsed = _doc_table_rows(block, block_first, path)
        keys = tuple(dict.fromkeys(row.group(1) for row in parsed))
        rows_flat = tuple(dict.fromkeys(_doc_flat(row.group(0)) for row in parsed))
        if not keys:
            raise Unmeasurable(
                "%s's table parsed to no rows, so 'it names the rows it documents' would be an "
                "assertion about nothing" % path)
        name = mounted[len("doc/"):]
        if not name.endswith(doc_ext):
            raise Unmeasurable(
                "%s is mounted as %s and does not end in `DOC_EXT` (%r), which is what decides the "
                "program a double-click opens it in (`openerForPath`)" % (path, mounted, doc_ext))
        out.append({
            "program": name[:-len(doc_ext)],
            "path": "%s/%s" % (doc_dir, name),
            "repo": path,
            "keys": keys,
            "rows": rows_flat,
            # THE LAST NON-EMPTY LINE, as the sentinel `_m15_type` waits for. Derived rather than
            # written, and it is the LAST one deliberately: a sentinel from the top of the file is
            # satisfied by a `man` that printed one line and then failed.
            "tail": _doc_flat([line for line in text.splitlines() if line.strip()][-1]),
        })
    # A SENTINEL SHARED BY TWO PAGES MAKES THIS CLAUSE ORDER-DEPENDENT, so it is refused here rather
    # than measured. `_m15_type` waits for `tail` to appear in the terminal's accumulated text, and
    # the text is never cleared between pages -- so if page B ends in the same line as page A, B's
    # wait is satisfied by A's output and B is never actually read, while the page that happened to
    # run FIRST times out and is the only one reported. Measured: four pages were given an identical
    # closing sentence and two consecutive runs of this check reported {pdfview, paint} and then
    # {pdfview}, with no tree change in between (constraint 471).
    tails: Dict[str, List[str]] = {}
    for doc in out:
        tails.setdefault(doc["tail"], []).append(doc["repo"])
    shared = {tail: paths for tail, paths in tails.items() if len(paths) > 1}
    if shared:
        detail = "; ".join("%s share %r" % (", ".join(sorted(paths)), tail[:60])
                           for tail, paths in sorted(shared.items()))
        raise Unmeasurable(
            "two or more help pages end in the same line, and `tail` is the per-page sentinel "
            "`_m15_type` waits for -- so one page's output satisfies another's wait and that page "
            "is never read, making this clause depend on the order they are asked in: %s" % detail)
    return {"files": tuple(out), "onDisk": tuple(sorted(on_disk)),
            "programs": tuple(sorted(programs)), "dir": doc_dir}


def _landing_facts() -> Dict[str, Any]:
    """What the landing page OWES, derived from the five places those facts are defined.

    Every entry moves when a feature lands, which is the whole reason this check is worth having:
    the ask it answers is a page "always up to date with the latest features", and a check carrying
    a hand-written feature list relocates that promise instead of removing it.
    """
    desktop = _landing_source("src/bin/desktop.mjs")
    # Every module-scope string constant, not an allowlist of the ones a past milestone needed.
    # `OPENS_OWN_WINDOW` carried `NAME` alone for a long time, so this resolved exactly that one
    # name and `landing` went BROKEN the moment a second const joined the set (`CONTROL_PROG`,
    # M-theme) — a refusal that was CORRECT and whose repair is a parser that reads the file rather
    # than a list that grows beside it. It is not a weakening: a token that is not a local string
    # const still raises below, so a call, a template literal or an imported name is refused as
    # before.
    consts = dict(re.findall(r'^const\s+([A-Za-z_$][\w$]*)\s*=\s*"([^"]*)"\s*;?\s*$',
                             desktop, re.M))
    if "NAME" not in consts:
        raise Unmeasurable("src/bin/desktop.mjs declares no `const NAME`, and both sets below "
                           "name it, so neither could be resolved")
    launchers = _js_set_members(desktop, "OPENS_OWN_WINDOW", consts, "src/bin/desktop.mjs")
    hidden = _js_set_members(desktop, "HIDDEN_FROM_MENU", consts, "src/bin/desktop.mjs")

    # `/usr`'s committed layout. A program is a `bin/<name>` row and nothing below (the comment on
    # USR_ENTRIES says so in as many words), so a program added to the system appears here first.
    manifest = _landing_source("src/kernel/providerfs.mjs")
    programs = tuple(dict.fromkeys(re.findall(r'name:\s*"bin/([^"/]+)"', manifest)))

    # Every mount the kernel adds, from the kernel. `/bench` is among them because the page asks
    # for a bench boot (www/shell.mjs `bootShell`); a mount that became conditional on something
    # this page does not set would fail this clause, which is the drift message firing rather than
    # a defect, and the two sides are then decided between.
    mounts = tuple(path for path in dict.fromkeys(
        re.findall(r'mounts\.add\(\s*"([^"]+)"', _landing_source("src/kernel/kernel.mjs")))
        if path not in CONDITIONAL_MOUNTS)

    # THE SHORTCUTS A NEW SESSION STARTS WITH, BY THE NAME A READER SEES. `src/bin/desktop.mjs`
    # copies `/etc/skel/Desktop` into the session's own Desktop at the `mkdir` that created it and
    # never again (constraint 28), and a `.desktop` entry is drawn by its `Name` field rather than
    # by its filename, so `computer.desktop` reads "Computer".
    #
    # DERIVED FROM THE MANIFEST THAT MOUNTS THEM AND NOT FROM A GLOB, because the manifest is what
    # decides whether a file in `src/skel/` reaches `/usr` at all: a file on disk that no row names
    # is not installed, and asserting it would fail over a tree that is right.
    shortcuts = _landing_shortcuts(manifest)

    if not programs or not mounts or not shortcuts:
        raise Unmeasurable(
            "the derived sets came out short (%d programs, %d mounts, %d shortcuts), so the "
            "clauses below would be about nothing"
            % (len(programs), len(mounts), len(shortcuts)))
    return {"launchers": launchers, "hidden": hidden, "programs": programs, "mounts": mounts,
            "shortcuts": shortcuts, "docs": _landing_docs(manifest)}


#: The group a `.desktop` entry's keys live under. freedesktop's own name, and the only group this
#: project reads — `src/libos/std.mjs`'s `DESKTOP_GROUP` is the one definition on the JS side and
#: this is the Python reader of the same files.
_DESKTOP_GROUP = "[Desktop Entry]"


def _landing_shortcuts(manifest: str) -> Tuple[str, ...]:
    """Every shortcut a new session starts with, by the label a reader sees — from BOTH mechanisms.

    A PARSE AND NOT A LIST, for `_js_set_members`' reason: a literal four here would be a second
    copy of `src/skel/Desktop/` to keep in step by hand, and the entry added by the next slice
    would be absent from the page and from the expectation together.

    **M26 MADE IT TWO MECHANISMS AND THE DERIVATION HAD TO FOLLOW.** Three of the four shortcuts
    are SYMLINKS now — freedesktop reserves `.desktop` for launchers and a shortcut to a location
    is a plain symlink — and a symlink cannot be a manifest row at all: `src/kernel/synth.mjs`'s
    `lstat` throws EIO on a LINK node by design and `src/kernel/seed.mjs`'s `walkBase` refuses the
    whole seed over one. So `src/bin/desktop.mjs`'s `SKEL_LINKS` creates them under the same
    once-only `mkdir` gate, and their LABEL is their filename, because a symlink has no `Name`
    field. The `.desktop` entry that remains is the one the extension exists for: `Exec=files
    --bin` is a program and an argument.

    BOTH SETS OR NEITHER. A derivation that read only the manifest would have gone from four
    shortcuts to one and the clause would have passed over a desktop missing three icons, which is
    the shape this function's own docstring already warns about one paragraph up.

    REFUSES rather than shrinking. An unreadable file, one with no `Name` under its
    `[Desktop Entry]` group, or a `SKEL_LINKS` table this cannot parse, is a shortcut whose drawn
    label cannot be predicted — and a clause quietly scoped to the ones that worked is a clause
    about whatever happened to work.
    """
    desktop = _landing_source("src/bin/desktop.mjs")
    block = re.search(r"const\s+SKEL_LINKS\s*=\s*Object\.freeze\(\[(.*?)\]\);",
                      desktop, re.DOTALL)
    if block is None:
        raise Unmeasurable(
            "src/bin/desktop.mjs declares no `SKEL_LINKS`, and the two location shortcuts are "
            "symlinks that table creates — so the labels the desktop draws for them cannot be "
            "derived (M26)")
    links = tuple(re.findall(r'name:\s*"([^"]+)"', block.group(1)))
    if not links:
        raise Unmeasurable(
            "src/bin/desktop.mjs's `SKEL_LINKS` parsed to no rows, so no symlink shortcut's label "
            "could be derived")
    rows = re.findall(r'name:\s*"(skel/Desktop/[^"]+)",\s*\n\s*path:\s*"([^"]+)"', manifest)
    out: List[str] = list(links)
    for mounted, path in rows:
        text = _landing_source(path)
        head = text.split(_DESKTOP_GROUP, 1)
        if len(head) != 2:
            raise Unmeasurable(
                "%s is mounted as %s and carries no %s group, so the label the desktop draws for "
                "it cannot be derived" % (path, mounted, _DESKTOP_GROUP))
        found = re.search(r'^Name\s*=\s*(.+?)\s*$', head[1], re.MULTILINE)
        if found is None:
            raise Unmeasurable(
                "%s is mounted as %s and declares no `Name`, which is the field a reader sees "
                "(src/bin/files.mjs draws a shortcut by its `Name` and never its filename)"
                % (path, mounted))
        out.append(found.group(1))
    return tuple(out)


def _landing_menu(env: Env) -> Dict[str, Any]:
    """Open the Start menu with a REAL CLICK on the orb, and report what it rendered.

    THE PAGE CANNOT DRIVE THIS. A synthesised click is `isTrusted === false`, and the route under
    assertion — orb -> menu -> row -> `activateItem` -> the kernel validating the index -> the
    desktop process's `spawn` -> a window — is exactly the one a reader takes. `www/index.html`
    publishes no gesture protocol, because it is the product and asks for nothing (constraint 283),
    so the coordinates are read off the rendered rects here instead of being requested.

    IT DOES NOT RAISE WHEN THE MENU STAYS SHUT. A closed menu is a product failure a clause has to
    be able to record; `Unmeasurable` is reserved for there being no taskbar at all.
    """
    # The menu is closed first, because a row click already closed it and an orb click TOGGLES:
    # without this, every second program would be clicked against a menu that had just shut.
    env.page.evaluate("globalThis.INDEX.shell.closePopup()")
    at = json.loads(env.page.evaluate(LANDING_ORB_AT) or "{}")
    if not at:
        raise Unmeasurable("the taskbar renders no [data-start] orb, so there is no menu to open "
                           "and nothing below was measured")
    _perform_gesture(env.page, {"kind": "click", "at": at}, held=False)
    deadline = time.monotonic() + 5.0
    while True:
        seen = json.loads(env.page.evaluate(LANDING_MENU))
        if seen["kind"] == "start" or time.monotonic() >= deadline:
            return seen
        time.sleep(0.1)


#: Mounts the kernel adds only when something outside the page is true, so the clause above cannot
#: expect them. The comment beside the derivation says this case would read as drift rather than a
#: defect and that the two sides are then decided between; this is that decision, written down.
#:
#: `/mnt/host` is mounted when the ORIGIN offers a directory — `scripts/serve.py --host-dir`, which
#: no serving in this suite passes (468). Listing it would make the clause assert a mount that
#: cannot exist here, which is the clause failing over a tree that is right.
#:
#: It is a set of exceptions and not a weakening: every unconditional mount is still derived from
#: the kernel and still asserted, so a `/usr` that stopped mounting still fails. A mount added here
#: without a reason is the thing to refuse at review.
CONDITIONAL_MOUNTS = frozenset({"/mnt/host"})


def _landing_mount_paths(printed: str) -> Tuple[str, ...]:
    """Every mount point in what `cat /proc/mounts` printed.

    A row is `type  path  ro|rw  dev=N` (src/kernel/procfs.mjs `mountsText`), and the path is
    located RELATIVE TO THE `dev=` FIELD rather than by column index. MEASURED: this shell prints
    its next prompt before `cat`'s output flushes, so the first row arrives as
    `~$ proc\\t/proc\\tro\\tdev=2` and a fixed-column parse read `proc` as the mount point and
    dropped `/proc` — the one mount whose absence this check would otherwise have reported as a
    kernel defect.
    """
    out: List[str] = []
    for line in printed.splitlines():
        parts = line.split()
        for index, token in enumerate(parts):
            if token.startswith("dev=") and index >= 2:
                out.append(parts[index - 2])
                break
    return tuple(out)


def _landing_reach(env: Env, name: str) -> Dict[str, Any]:
    """Reach one program from the Start menu with real input, and report what happened."""
    menu = _landing_menu(env)
    if menu["kind"] != "start":
        return {"program": name, "found": False, "onTop": False, "disabled": False,
                "opened": False, "why": "a real click on the orb left popup=%r" % menu["kind"]}
    spot = json.loads(env.page.evaluate(LANDING_ROW % json.dumps(name)))
    spot["program"] = name
    if not spot["found"]:
        return spot
    _perform_gesture(env.page, {"kind": "click", "at": spot["at"]}, held=False)
    deadline = time.monotonic() + LANDING_OPEN_S
    while True:
        spot.update(json.loads(env.page.evaluate(LANDING_OPENED % json.dumps(name))))
        if spot["opened"] or time.monotonic() >= deadline:
            return spot
        time.sleep(0.1)


@check(
    name="landing",
    milestone="m17a",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.LAUNCHER_STALE,
              Control.MENU_CLUTTERED, Control.NO_SKEL,
              Control.WORKER_UNMEASURED, Control.DOC_ROW_DROPPED),
    labels=LANDING_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=LANDING_DOCUMENT,
    ready_expr=LANDING_READY,
    ready_what="globalThis.INDEX reaching done/aborted/error (www/index.html at its BARE URL — "
               "the preflight, and then the desktop)",
    ready_timeout=240.0,
    refusal_expr="globalThis.INDEX && globalThis.INDEX.state",
    refusal_want="aborted",
    note="THE LANDING DESKTOP: one page at the obvious URL that is the product, in the user's own "
         "words 'always up to date with the latest features, instead of having to load specific "
         "milestones'. The staging is `www/shell.mjs`, which every milestone page's LIVE mode "
         "imports too, so a feature that lands there lands here.\n"
         "WHAT MAKES THIS CHECK WORTH HAVING IS THAT IT CANNOT GO STALE, and that is a property "
         "of its expectations rather than of its prose. A check carrying a hand-written list of "
         "programs would relocate the promise instead of removing it: the list and the page would "
         "go wrong together and nothing would say so. So the FOUR clauses that are about "
         "FEATURES read their sets out of the places those features are defined — "
         "`OPENS_OWN_WINDOW` and `HIDDEN_FROM_MENU` in src/bin/desktop.mjs, the `bin/` rows of "
         "`USR_ENTRIES` in src/kernel/providerfs.mjs, every `mounts.add` in "
         "src/kernel/kernel.mjs, and the `Name` field of each file `USR_ENTRIES`' own "
         "`skel/Desktop/*` rows point at — and a parse that cannot resolve a member REFUSES "
         "instead of shrinking the expectation to what it understood.\n"
         "THE EXPECTATIONS COME FROM THE REPOSITORY AND THE SUBJECT IS THE SERVED TREE, which is "
         "what makes the control scoreable: `--negative launcher-stale` serves a patched copy of "
         "src/bin/desktop.mjs, so the launchable set is unchanged while the menu is one row "
         "short. A parser pointed at the served bytes would move both and the control could never "
         "fire.\n"
         "EVERY LAUNCH IS A REAL CLICK through `Input.dispatchMouseEvent` — on the Start orb, then "
         "on the row — and the evidence a program started is the `prog` the KERNEL put on the new "
         "window (`win-create`, src/wm/winhost.mjs:473), not its title, which is whatever a "
         "program says it is. There is no gesture protocol on this page and there must not be: a "
         "page that stages fixture windows and blocks for a driver reads exactly like a broken "
         "desktop, which is how three non-defects came to be reported against www/m14.html "
         "(constraint 283). Two clauses keep it that way, and they are different claims: nothing "
         "ASKED for a gesture after seven real launches, and the page CANNOT read its own query "
         "string — every proof page here carries exactly one `URLSearchParams` and this one "
         "carries none, so there is no parameter for a mode to hang off. A text search over the "
         "whole document could say neither: this page's comments name `?proofs=1` and "
         "`gestureAsker` precisely in order to say it carries neither.\n"
         "THE MOUNT TABLE IS READ AT A REAL PROMPT, `cat /proc/mounts` typed as real keys into the "
         "terminal the page staged, because that is the only route a page-side driver has to the "
         "kernel's own table: `www/index.html` publishes the host and the shell and no kernel "
         "handle. It is `check_m15`'s own mechanism and `_m15_type` is the one definition of it.\n"
         "negative controls: --negative launcher-stale adds one program to `HIDDEN_FROM_MENU` in "
         "the served copy of src/bin/desktop.mjs, so a program that is in /usr/bin and draws its "
         "own window has no row — two of the four derived clauses must go red and the desktop "
         "around them must keep working. --negative menu-cluttered is the other direction and the "
         "two are not redundant: it deletes the one `OPENS_OWN_WINDOW` guard from the start-menu "
         "loop, so all 45 programs get a row and 30 of them own no window — 47 rows against 14 "
         "applications, measured in that world. Exactly one clause "
         "moves there — `and no row for a program that owns no window` — because the cluttered "
         "menu is a SUPERSET of the correct one and every positive clause holds over it. Without "
         "that control the absence clause would be green on a tree where the declutter had been "
         "reverted. --negative no-skel removes the `copySkelDesktop` call "
         "from `ensureDeskDir` in the same served file, so the session's Desktop is MADE and "
         "nothing is installed into it: exactly one clause moves, and `the desktop drew the rows "
         "the process published` HOLDS beside it over a desktop carrying one icon — which is why "
         "the two are two clauses. --negative no-isolation must come out BROKEN: the preflight "
         "refuses, `INDEX.state` is 'aborted', and there is no kernel, no desktop process and no "
         "menu to click.",
)
def check_landing(env: Env) -> None:
    want = _landing_facts()
    got = env.read(READ_LANDING, LANDING_SHAPE, await_promise=True)

    if got["state"] == "error":
        env.unmeasurable(
            "www/index.html reported state 'error': %s. The preflight passed and the desktop did "
            "not start, so nothing below was measured." % (got["why"] or "no reason given"))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/index.html refused to proceed: %s. Without cross-origin isolation the kernel's "
            "SAB is not constructible, so there is no process, no window and no shell — which is "
            "this page's first job and is asserted as a refusal by gate N3, not here."
            % (got["why"] or "no reason given"))
    if got["state"] != "done":
        env.unmeasurable("www/index.html never reached a terminal state (state=%r, phase=%r)"
                         % (got["state"], got["phase"]))

    env.expect("the preflight passed", got["preflight"], "ok")
    env.expect("page isolated", got["isolated"], True)

    # ---- ONE FAULT IS NAMED ONCE (www/index.html:166-246) --------------------------------------
    #
    # WHAT SHIPPED, AND A READER MET IT. Three capabilities are probed inside ONE dedicated worker,
    # because a sync access handle exists nowhere else and `Atomics.wait` throws on this thread. The
    # probe's failure paths resolved `{error: true}` and `{timeout: true}`, both discarding the
    # reason, so each of the three rows fell back to its own "this capability is absent" string:
    # ONE fault — the worker never starting — was rendered as THREE MISSING capabilities, and the
    # page sent a reader to look at OPFS and at Atomics when neither had been asked. Reported as
    # "3 required capabilities missing", in Firefox, with this whole suite green (constraint 348).
    #
    # TWO CLAUSES BECAUSE THEY ARE TWO FACTS, and the second is what couples the first to the page.
    # The first is the invariant: capabilities measured inside one worker cannot be absent
    # INDEPENDENTLY of each other, so more than one of them reading absent with no fault named is
    # the page reporting a cause it did not establish. The second says the three rows are there and
    # read 'present', which is what makes the first non-vacuous — a clause that only counted
    # unmeasured rows would be satisfied by a table with no worker rows in it at all.
    #
    # WHY HERE AND NOT ON `check_boot`: that check pairs each row's state with the class it was
    # painted (and would also go red in this world), but nothing anywhere asserted how MANY rows
    # one fault may turn, which is the defect. --negative worker-unmeasured is the world that
    # fires both: the worker is refused, its reason is discarded, and the three rows are drawn and
    # not counted so the page can be read at all.
    states = {row["name"]: row["state"] for row in got["preflightRows"]}
    unmeasured = [name for name in WORKER_PROBE_ROWS if states.get(name) != "present"]
    env.expect_that("a capability the preflight could not measure is named once",
                    len(unmeasured) <= 1 or bool(got["workerFault"]),
                    {"unmeasured": unmeasured, "workerFault": got["workerFault"],
                     "rows": got["preflightRows"]})
    env.expect_that("and each capability that worker measures has a row reading present",
                    not unmeasured,
                    {"unmeasured": unmeasured, "wanted": list(WORKER_PROBE_ROWS),
                     "workerFault": got["workerFault"], "rows": got["preflightRows"]})

    env.expect_that("the kernel raised no error", not got["errors"],
                    "errors: %s" % "; ".join(got["errors"][:4]))
    env.expect_that("no process faulted", not got["faults"],
                    "faults: %s" % "; ".join(got["faults"][:4]))
    env.expect("verdict is live", got["verdict"], "live")

    # A BAR AND AN ORB A POINTER CAN REACH, hit-tested at the pixel a click goes to. An element in
    # the DOM and an element a reader can press are different claims, and a window parked over the
    # bar satisfies the first (constraint 289's shape, one surface along).
    bar = got["bar"] or {}
    env.expect_that("a taskbar is on the page",
                    bool(bar) and bar.get("h", 0) > 0 and bar.get("w", 0) > 0,
                    {"bar": got["bar"], "frames": got["frames"]})
    # D39's HONESTY CLAUSE, AND M25 SPLIT IT IN TWO BECAUSE THE SHELL IS TWO PROCESSES.
    env.expect_that("the dock published the rows the shell's menus are made of",
                    got["deskRows"] > 0 and got["menuRows"] > 0,
                    {"deskRows": got["deskRows"], "menuRows": got["menuRows"]})
    # AND THE DESKTOP DREW ITS OWN. A PROCESS on a SURFACE, which are two things to get wrong
    # separately: `surfaced` false is `win_surface` refused or never asked for, and a surfaced
    # window with no runs is a program that drew nothing into a canvas that exists. Either way a
    # reader sees empty wallpaper, and `icons == -1` is the third state (no desktop process at all).
    env.expect_that("the desktop drew its own icons onto a surface",
                    got["surfaced"] is True and got["icons"] > 0,
                    {"surfaced": got["surfaced"], "runs": got["icons"],
                     "labels": got["labels"]})
    # AND EACH SHORTCUT THE SKEL INSTALLS IS ON IT, BY ITS OWN `Name`. The clause above counts the
    # rows; this one says WHICH, and they are two claims — a desktop drawing five rows none of
    # which is the skel's is green on the first and red on this. The copy is `/etc/skel/Desktop`
    # into the session's Desktop, once, at the `mkdir` that made it (constraint 28), and nothing in
    # this suite asserted it until now — `grep -c skel` over this file was 0. `www/m19a.html` knows
    # `skel` only as one of the base's five directories the SEED copies (`BASE_DIRS`, and its file
    # totals), which is a different event: the seed puts the template under the session tree and
    # `desktop` is what installs it onto the desktop.
    #
    # THE SUBJECT IS A LABEL A READER CAN SEE, which is why it belongs here rather than on a
    # filesystem check (`docs/PRACTICES.md` P4): the landing page's product IS the desktop, and a
    # shortcut copied onto disk that no icon shows is a copy nobody benefits from.
    drawn = set(got["labels"])
    missing_shortcuts = [name for name in want["shortcuts"] if name not in drawn]
    env.expect_that("and every shortcut the skel installs is drawn by its own Name",
                    not missing_shortcuts,
                    {"missing": missing_shortcuts, "wanted": list(want["shortcuts"]),
                     "drawn": sorted(drawn)})

    # M26. THE HOME DIRECTORY EXISTS AND IS THE ONE USERLAND OPENS.
    #
    # WHAT IT CATCHES, AND IT IS A PAIR OF DIFFERENT FAILURES. `src/kernel/seed.mjs`'s `SEED_DEST`
    # and `src/libos/std.mjs`'s `HOME_DIR` are two constants that MUST be equal and cannot be one
    # (a process may not import kernel code), so the rename to `/home/nchafy` could go half-done in
    # either direction — and `seedState` already compares the seed's destination with `HOME_DIR`.
    # This adds the THIRD path: the directory the kernel says it ENSURED, which is a separate act
    # from the seed (the seed runs once per volume, the ensure runs on every writable boot).
    #
    # AND A HOME THAT COULD NOT BE MADE IS THE SAME CLAUSE, because the symptom is the same: every
    # program falls back to the read-only base and nothing is refused anywhere. The owner measured
    # `pwd` -> `/usr/share` at a real prompt while the file manager was in the session tree.
    #
    # NOT A CLAUSE ABOUT `~` ITSELF, which needs a prompt and a gesture and so needs a harness this
    # page deliberately has not got. `bench/m26-desktop/probe.py` is where `pwd`, `echo ~` and
    # `echo $HOME` are asked, with the EINTR world as its control.
    home = got["home"] or {}
    env.expect_that("the home the kernel ensured is the one userland opens",
                    bool(home.get("dir")) and home.get("dir") == home.get("userland")
                    and home.get("drifted") is False
                    and (home.get("made") is True or home.get("existed") is True),
                    home)
    # AND THE ICONS ARE PICTURES. `blits` is a payload that became pixels on the desktop's own
    # canvas; `blitsUnbacked` is a blit the renderer was asked for and had no bytes for, which is
    # the shape of every way the payload channel can fail and which looks exactly like "the program
    # drew nothing" (constraint 317). Four shortcuts, so four marks: the floor is the number of
    # rows the skel installs, derived, so a fifth shortcut raises it without this line being edited.
    want_blits = len(want["shortcuts"])
    env.expect_that("and the desktop's icons are pictures rather than rectangles",
                    got["deskBlits"] >= want_blits and got["deskBlitsUnbacked"] == 0,
                    {"blits": got["deskBlits"], "unbacked": got["deskBlitsUnbacked"],
                     "wanted": want_blits, "labels": got["labels"]})

    # EVERY STAGED PROGRAM IS GIVEN THE LIVE CEILING, AND THIS CLAUSE EXISTS BECAUSE A TIMING ONE
    # COULD NOT. `www/shell.mjs`'s `deskicons` argv was `() => ["files", "--desktop"]` — an arrow
    # taking no parameter, so the `ceilingMs` its caller passes was silently dropped and the desktop
    # ran on `files`' own 300000 default. That loop breaks out of `for(;;)` at the ceiling, so the
    # process exited, `reapPid` took the window and the surface with it, and a reader was left with
    # bare wallpaper and no error anywhere. THE WHOLE SUITE AND ITS INVERSION STAYED GREEN: the
    # longest check here runs ~93 s, so 300 s is past every one of them — elapsed time cannot reach
    # this and a clause written in seconds would be a clause that never fires.
    #
    # SO IT ASSERTS THE ARGV, AND IT IS EVALUATED RATHER THAN PARSED. The arrow is CALLED with
    # `LIVE_CEILING_MS` inside the page that loaded the module, and the ceiling must appear in what
    # comes back. That catches the exact shape — a declared parameter ignored — which a text search
    # for `-c` passes straight over, and it catches `(ms) => [..., String(msec)]` as well.
    #
    # DERIVED OVER THE WHOLE TABLE, so a row a later milestone adds is covered with this file
    # unedited. TWO MORE ROWS WERE ALREADY WRONG when the clause was written: `files` (its own
    # 300000) and `top` (600000), both staged with no `-c` at all — so a file manager or a task
    # manager a reader left open vanished exactly as the desktop did, and nobody had looked because
    # the desktop's disappearance was the louder symptom. Every row here is a long-lived window
    # program; a future row that genuinely is not will turn this red, which is the right
    # conversation to be forced into rather than a per-row judgement spent now.
    staged = got["staged"]
    dropped = [row for row in staged if not row["carries"]]
    env.expect_that("every staged program is given the live ceiling",
                    bool(staged) and not dropped,
                    {"dropped": [{"name": r["name"], "argv": r["argv"],
                                  "params": r["params"], "why": r["why"]} for r in dropped],
                     "ceilingMs": got["ceilingMs"],
                     "rows": [r["name"] for r in staged]})

    # ---- and every program the product MEANT to stage actually got a pid ----------------------
    #
    # THE CLAUSE M38 DID NOT HAVE, and its absence cost the whole milestone (constraint 473). The
    # screen saver was written, proved and documented; `www/m38.html` spawns it itself and every one
    # of that page's clauses was green. `www/shell.mjs`'s `PROGRAMS` had no row for it, so the bare
    # URL — the product — ran no saver, and a reader who set the timeout to twenty seconds and
    # waited got nothing, at any timeout, for ever, with nothing raised anywhere. The timings were a
    # setting nothing read.
    #
    # IT IS THE PIDS AND NOT THE LIST, which is the whole lesson. The defect was a name present in
    # one place and absent from the other, so a clause reading `DESKTOP_PROGRAMS` alone would have
    # gone green the moment the row was added and said nothing about whether this page passes the
    # list. `report.pids` is what `stageDesktop` came back with, so a refused spawn and a row nobody
    # staged both land here.
    #
    # THE REQUIRED SET IS THE HARNESS'S OWN AND IS DELIBERATELY NOT READ BACK FROM THE PAGE, which
    # is `PREFLIGHT_ROWS`' rule: an expectation derived from its subject is one the subject cannot
    # fail. The first form of this clause read `wanted` out of `DESKTOP_PROGRAMS` and compared it to
    # the pids that list produced — so `--negative saver-unstaged`, which removes the saver from
    # that very list, moved the reading and the expectation together and the clause HELD over the
    # world it was written for. A tautology that inverts, fires and verifies nothing.
    #
    # SO EDITING `DESKTOP_PROGRAMS` FAILS THIS UNTIL `LANDING_DAEMONS` IS EDITED TOO, which is the
    # point: a daemon removed from the product is a decision somebody should have to make twice.
    # `wanted` is still read and still reported — as EVIDENCE, so a failure says what the page
    # thought it was staging beside what the harness required.
    #
    # `> 0` AND NOT `in pids`: a refused spawn records a negative errno under the same key, and a
    # membership test would read -33 as a running process.
    wanted = list(got["wanted"])
    pids = got["pids"]
    missing = [name for name in LANDING_DAEMONS
               if not isinstance(pids.get(name), int) or pids[name] <= 0]
    env.expect_that("every program the product stages is running, the screen saver included",
                    not missing,
                    {"required": list(LANDING_DAEMONS), "wanted": wanted,
                     "pids": pids, "missing": missing})

    # ---- the mount table, read at a REAL PROMPT -----------------------------------------------
    # BEFORE ANY PROGRAM IS LAUNCHED, because `M15_SCREEN` takes the FIRST `.terminal` on the page
    # and a launched `term` would add a second one. `dev=` is the string the parse below needs (see
    # `_m15_type`'s `until`).
    printed = _m15_type(env, "cat /proc/mounts", until="dev=")
    seen = _landing_mount_paths(printed)
    missing = [path for path in want["mounts"] if path not in seen]
    env.expect_that("the mount table carries every mount the kernel adds", not missing,
                    {"missing": missing, "wanted": list(want["mounts"]), "read": list(seen),
                     "printed": printed[-400:]})

    # ---- the help a program used to say on its own face, read at a REAL PROMPT ----------------
    #
    # THE OWNER'S ASK, AND IT IS A ROUTE AND NOT A DELETION. The descriptions came off `top`'s
    # table and out of both programs' startup output; what has to be asserted is that a reader can
    # still get at them. So the page is read by a REAL process out of the read-only base, and every
    # row of its own two-column table has to come back — whitespace collapsed, because the screen is
    # a `textContent` read of a terminal widget and its column padding is not the file's to promise.
    #
    # `man <program>` AND NOT `cat <path>`, which is the route a reader has rather than the one this
    # harness used to take. It asserts a second thing for free: `man` has to RESOLVE the path, so a
    # `DOC_DIR` the harness and the program disagree about is a red clause rather than a `cat` of
    # whatever this file computed.
    #
    # THE ROWS AND NOT THE KEYS ALONE. `q`, `r`, `t` and `x` are single letters, and "the output
    # contains `q`" is satisfied by any output at all.
    #
    # NOT A LITERAL SENTENCE ANYWHERE HERE. The expectation is the file on disk (`_landing_docs`),
    # so the clause cannot be green over a doc that lost half its table — and it cannot be the
    # drift this project tracks as a defect class, where the check and the doc are wrong together.
    docs = want["docs"]
    unreadable: List[Dict[str, Any]] = []
    for doc in docs["files"]:
        raw = _m15_type(env, "man %s" % doc["program"], until=doc["tail"])
        # `_m15_type` APPENDS ITS OWN COMPLAINT AND THE COMPLAINT QUOTES THE SENTINEL, so a naive
        # `tail in shown` reads True over a read that printed `ENOENT` — measured, with DOC_DIR
        # drifted to `/usr/docs`. The timeout is therefore read off the marker and named.
        timed_out = "[no prompt" in raw
        shown = _doc_flat(raw)
        absent_rows = [row for row in doc["rows"] if row not in shown]
        if absent_rows or timed_out:
            unreadable.append({"path": doc["path"], "repo": doc["repo"],
                               "missingRows": absent_rows[:6],
                               "ofRows": len(doc["rows"]),
                               "timedOut": timed_out,
                               "printed": shown[-400:]})
    env.expect_that("every program's help file is readable at a real prompt, keys and all",
                    bool(docs["files"]) and not unreadable,
                    {"unreadable": unreadable,
                     "docs": [{"path": d["path"], "keys": list(d["keys"])} for d in docs["files"]]})
    # AND EVERY PAGE THE TREE CARRIES IS INSTALLED AND NAMES A PROGRAM, which is a DIFFERENT
    # failure from the one above and is where `man` replaced `docPathFor` as the thing being
    # asserted. A page in `src/doc/` with no `USR_ENTRIES` row is not mounted, so `man <name>`
    # answers ENOENT over a page that is in the repository — which is exactly what 24 of the 28
    # pages did when they were written. A `doc/` row naming something `/usr/bin` does not carry is
    # the other direction: a page about no program. Both are silent, and the pairing sees either.
    #
    # NOT `docPathFor`, DELIBERATELY. `man` is the discovery mechanism now, so a program printing
    # its own path is a courtesy rather than the only route to the page — `_landing_docs` says why
    # at length. On Linux `ls` does not print "see man ls" either.
    documented = {doc["program"] for doc in docs["files"]}
    on_disk = set(docs["onDisk"])
    orphan_rows = sorted(documented - set(docs["programs"]))
    env.expect_that("and every help file the tree carries is installed, and names a program",
                    bool(documented) and documented == on_disk and not orphan_rows,
                    {"installed": sorted(documented), "onDisk": sorted(on_disk),
                     "writtenButNotInstalled": sorted(on_disk - documented),
                     "installedButNotWritten": sorted(documented - on_disk),
                     "pageWithNoProgram": orphan_rows,
                     "dir": docs["dir"]})

    # ---- the start menu, against /usr's own manifest -------------------------------------------
    menu = _landing_menu(env)
    orb = got["orb"] or {}
    env.expect_that("the start orb is there and can be clicked",
                    bool(orb) and orb.get("onTop") is True and menu["kind"] == "start"
                    and bool(menu["labels"]),
                    {"orb": got["orb"], "bar": got["bar"], "popup": menu["kind"],
                     "rows": len(menu["labels"])})

    # Every application, and nothing that is not one (constraint 290). The menu lists `/usr/bin`
    # FILTERED by `OPENS_OWN_WINDOW`, so this is two clauses and not one: the positive half alone
    # passes over a menu that also carries 30 rows for `cat`, `ls` and `grep`, which is the state
    # this replaced.
    hidden = set(want["hidden"])
    owns = set(want["launchers"])
    wanted_rows = {prog for prog in owns if prog not in hidden}
    shown = set(menu["labels"])
    absent = sorted(prog for prog in wanted_rows if prog not in shown)
    env.expect_that("the start menu lists every program that draws its own window", not absent,
                    {"absent": absent, "wanted": len(wanted_rows), "shown": len(menu["labels"]),
                     "published": got["menuRows"], "hidden": sorted(hidden)})

    # The negative half, and it is the one that holds the declutter. Two shapes a row can take: the
    # bare name a launcher row would carry, and the `<name> (in a terminal)` wrapper that was the
    # old default. Both are asserted, because reverting either half of src/bin/desktop.mjs brings
    # back a different one of them.
    not_apps = {prog for prog in want["programs"] if prog not in owns}
    intruders = sorted(label for label in shown
                       if label in not_apps or any(
                           label == "%s (in a terminal)" % prog for prog in want["programs"]))
    env.expect_that("and no row for a program that owns no window", not intruders,
                    {"intruders": intruders, "notApplications": len(not_apps),
                     "shown": len(menu["labels"]), "rowsForApplications": len(wanted_rows)})

    # ---- every program that draws its own window, reached with a REAL CLICK --------------------
    launchable = [prog for prog in want["launchers"] if prog not in hidden]
    reached = [_landing_reach(env, prog) for prog in launchable]
    unreachable = [row for row in reached
                   if not (row["found"] and row["onTop"] and not row["disabled"])]
    env.expect_that("every program that draws its own window has a row of its own",
                    bool(launchable) and not unreachable,
                    {"launchable": launchable, "unreachable": unreachable,
                     "rowsShown": [row.get("shown") for row in reached]})
    unopened = [row for row in reached if row.get("opened") is not True]
    env.expect_that("and a real click on each one opened its own window",
                    bool(launchable) and not unopened,
                    {"launchable": launchable, "unopened": unopened,
                     "windows": [[row["program"], row.get("titles")] for row in reached]})

    env.shoot("landing-desktop")

    # ---- constraint 283, both halves ----------------------------------------------------------
    # THE RUN FIRST: after every launch above and a menu driven open as many times, nothing on this
    # page has asked for a gesture and nothing has registered a proof. A page that blocks for a
    # driver reads exactly like a broken desktop, which is how three non-defects came to be
    # reported against www/m14.html.
    after = env.read(READ_LANDING, LANDING_SHAPE, await_promise=True)
    env.expect_that("the page asked for no gesture",
                    after["asked"] is False and not after["proofs"],
                    {"asked": after["asked"], "proofs": after["proofs"]})
    # AND THEN THE CAPACITY: a page that cannot read its own query string cannot have a mode
    # selected by one. `served index.html` below pins these bytes to the tree on disk.
    env.expect_that("and no query parameter can select a mode", not after["queryReads"],
                    {"reads": after["queryReads"], "document": env.document})

    # `env.document` AND NOT `LANDING_DOCUMENT`: it is the request path the browser was actually
    # pointed at, which is the key the server recorded the response under. A second copy of the
    # path here is a copy to drift (`Env.document`).
    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served index.html", env.served_matches_disk(env.document),
                    "the index.html served does not match the tree this phase serves on disk")
