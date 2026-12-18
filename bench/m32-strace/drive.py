#!/usr/bin/env python3
"""M32's gate: DOES THE X-RAY WORK IN A REAL BROWSER, AND DOES IT SAY WHAT IT CANNOT SEE?

`www/m32.html?proofs=1` in headless Chrome, scored clause by clause. The page's own four proofs
are the subject; this script is the driver and the scorer, plus the GESTURE pass the page
deliberately asks for none of.

WHY A DRIVER AND NOT ONLY THE NODE PROBE. `bench/m32-strace/probe.mjs` measures the ring, the
renderer and the pairing under plain node — the arithmetic. It cannot say whether a process opens a
window, whether the renderer draws the census, or whether a key reaches the program. Those need a
kernel in a Worker, a surface on a canvas and real input, which is this file.

    python3 bench/m32-strace/drive.py                    the four proofs
    python3 bench/m32-strace/drive.py --gestures         ...and the keys, on a live window
    python3 bench/m32-strace/drive.py --control no-census  D7's world: the census stops reporting
                                                       what it lost. MUST move exactly two clauses
    python3 bench/m32-strace/drive.py --control naive     an orphan dated from the window's start
    python3 bench/m32-strace/drive.py --prove-failure     every control in turn; exit 0 when each
                                                       moved its declared set

EXIT CODES follow `scripts/check.py`'s convention: 0 ok, 1 a clause failed, 3 the page never
reached a terminal state, 4 a control proved nothing.
"""
import re
import sys
import time
import pathlib

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "bench" / "m26-desktop"))
sys.path.insert(0, str(REPO / "scripts"))

import probe as M26  # noqa: E402
import cdp  # noqa: E402

#: WHAT EACH CONTROL MUST MOVE, AS A DECLARATION. A control satisfied by any failure verifies
#: nothing (`CLAUDE.md` §Verification), so each names its own subset and the run REFUSES when the
#: set that moved is not the set declared.
CONTROLS = {
    # D7's own negative control, in as many words: "the dropped-record counter must become non-zero
    # AND BE DISPLAYED — a trace view that silently drops records shows a clean picture of a broken
    # system" (MILESTONES.md §D7).
    #
    # **IT NAMED THE TWO LOSS CLAUSES AND THEN THE WRONG THREE.** The declaration has been wrong
    # twice, each time because the page's own reading of loss changed under it, and each time the
    # run caught it rather than tolerating it — BROKEN DECLARATION, exit 4.
    #
    # It first named the loss figures, which stopped being this world's business when the loss line
    # went silent on a run that lost nothing. It then named four clauses, which was right only while
    # the page lost nothing: `www/m32.html` now passes `--window 120` in every world, so the proofs
    # reader always loses records, the loss line always has something to say, and suppressing the
    # census HIDES A LOSS THAT HAPPENED. That is D7's own sentence rather than an extra casualty,
    # so the fifth clause belongs in the set.
    "no-census": {
        "census.theCensusIsDrawn",
        "census.theCensusNamesTheObserversShare",
        "census.theCensusNamesTheObserversCost",
        "census.theCensusSaysSteppingIsFree",
        "census.theLossLineSaysSoWhenRecordsWereLost",
    },
    # The naive pairing, which dates an orphan from the window's own start stamp and so draws it as
    # a 0.0 us call. IT NEEDS A WRAPPED WINDOW to have anything to move, AND THAT WINDOW IS NOW
    # ASKED FOR: `--window 120` puts the proofs reader at an edge and lands it on an exit, so the
    # orphan is structural. It used to rest on the desktop being busy, which stopped being true when
    # the render limit was widened to 693 records (352).
    "naive": {
        "census.noOrphanIsEverGivenADuration",
    },
}

STATE = """(() => {
  const M = globalThis.M32 || {};
  return {
    state: String(M.state || ''), verdict: String(M.verdict || ''), phase: String(M.phase || ''),
    errors: (M.errors || []).map(String), notes: (M.notes || []).map(String),
    proofs: M.proofs || {}, readings: M.readings || {},
  };
})()"""


#: THE LAYOUT CONTROL, AS SERVED BYTES: the citations go back onto the verdict's own baseline,
#: right-anchored, which is exactly the three-run layout the review measured sitting on top of
#: itself. A `repo_fixture` and not a query parameter, deliberately — a program that could be asked
#: for a broken layout from its own argv would be a program shipping one.
#:
#: IT RAISES RATHER THAN PATCHING NOTHING if the anchor has moved, because a control that silently
#: served the correct bytes would report "proved nothing" and read as a harness fault instead of a
#: stale rig (`docs/PRACTICES.md` P7).
_OVERLAP_ANCHOR = """      x: px(PAD), y: px(bottomTop + LESSON_LEAD * 2 + 3), size: px(TEXT_PX - 2),
      rgba: INK_DIM, flags: DLT_MONO,
"""
#:
#: THE RIGHT ANCHOR IS `tableW - PAD` AND NOT THE LIST'S, because the band spans the whole window
#: while the step list stops at the pane. A patch naming a binding that is not in this scope throws
#: at module evaluation and the page never reaches a terminal state at all — which is what the first
#: spelling of this patch did (it said `right`, the step list's own anchor, which is `listRight`).
#:
#: IT MOVES THE BASELINE AND NOTHING ELSE, AND TWO RICHER PATCHES WERE TRIED AND REJECTED FIRST.
#: The original line was right-anchored with `DLT_ELLIPSIS` and a `maxWidth`, and reproducing that
#: literally fails twice over: the program no longer imports `DLT_ELLIPSIS`, so the patch throws at
#: use and the page never reaches a terminal state at all; and the renderer reads neither the flag
#: nor `maxWidth` (constraint 355), so a right-anchored run only overlaps when the two strings
#: happen to be long enough — measured, the current corpus's longest citation line clears the
#: verdict by about nine pixels and the control reported PROVING NOTHING over a tree it had
#: genuinely broken. A left-anchored run on the verdict's own baseline overlaps it by ~190 px for
#: every lesson in the corpus, which is a control that cannot pass by luck.
_OVERLAP_PATCH = """      x: px(PAD), y: px(bottomTop + LESSON_LEAD + 3), size: px(TEXT_PX - 2),
      rgba: INK_DIM, flags: DLT_MONO,
"""


def overlap_override():
    """The pre-fix layout, as the bytes `src/views/strace.mjs` is served as.

    THE ADDRESS IS THE VIEW AND NOT THE PROGRAM, and it used to be the program. The lesson band's
    renderer moved into `src/views/strace.mjs` when the unified inspector gave the two callers one
    drawing, and the needle lost two spaces of indentation on the way. The control went on naming
    `src/bin/strace.mjs`, found its anchor zero times, and refused -- loudly, which is why it is
    repaired here rather than having scored a patched tree as the broken one.
    """
    rel = "src/views/strace.mjs"
    text = (REPO / rel).read_text()
    if text.count(_OVERLAP_ANCHOR) != 1:
        raise SystemExit(
            f"STALE AS A RIG: {rel} does not contain exactly one citations-line anchor, so "
            "--control overlap cannot be served. Fix the anchor rather than dropping the clause.")
    return {f"/{rel}": text.replace(_OVERLAP_ANCHOR, _OVERLAP_PATCH, 1).encode()}


def _no_orphan(st):
    """Did this run's window carry no orphan exit at all?

    The precondition for `--naive-pairing` having nothing to misdate, read off the page's own
    reading rather than inferred from the presence of a note.
    """
    readings = st.get("readings") or {}
    return int(readings.get("orphanExits") or 0) == 0


def flatten(proofs):
    """`{proof: {clause: bool}}` into `{"proof.clause": bool}`, which is the key CONTROLS names."""
    out = {}
    for proof, clauses in (proofs or {}).items():
        for clause, ok in (clauses or {}).items():
            out[f"{proof}.{clause}"] = bool(ok)
    return out


def load(page, port, query, budget=150):
    """Navigate, wait for a terminal state, and return the page's own report."""
    page.navigate(f"http://127.0.0.1:{port}/www/m32.html?{query}")
    deadline = time.time() + budget
    st = {}
    while time.time() < deadline:
        st = page.evaluate(STATE) or {}
        if st.get("state") in ("done", "failed", "error"):
            return st
        time.sleep(0.5)
    return st


def report(st, label):
    """Print every clause and return (passed, failed, flat)."""
    flat = flatten(st.get("proofs"))
    good = sorted(k for k, v in flat.items() if v)
    bad = sorted(k for k, v in flat.items() if not v)
    print(f"\n{label}: {len(good)} of {len(flat)} clauses")
    for k in bad:
        print(f"  FAIL  {k}")
    for note in st.get("notes") or []:
        print(f"  note: {note}")
    for err in st.get("errors") or []:
        print(f"  ERROR: {err}")
    r = st.get("readings") or {}
    if r:
        print(f"  readings: {r.get('pass')} pass / {r.get('fail')} fail; "
              f"census={r.get('censusLine')!r}; verdict drawn={r.get('drawnVerdict')!r}; "
              f"orphanExits={r.get('orphanExits')} orphansDated={r.get('orphansDated')}")
        account = r.get("account") or {}
        if account:
            print(f"  account: records={account.get('records')} "
                  f"enters={account.get('enters')} "
                  f"mine={account.get('mine')} ({round(account.get('minePct') or 0)}%) "
                  f"step={account.get('step')}/{account.get('steps')} "
                  f"inside={account.get('insideAtStep')!r} procs={account.get('procs')} "
                  f"snapshotCalls={account.get('snapshotCalls')} "
                  f"stepCalls={account.get('stepCalls')} "
                  f"lessons={account.get('lessons')}/{account.get('lessonCalls')} "
                  f"anatomy={account.get('anatomyPath')!r} "
                  f"subject={account.get('subject')!r} verdict={account.get('verdict')!r}")
    return len(good), len(bad), flat


#: The mono advance as a fraction of the type size — `MONO_ADVANCE_PER_PX` in `src/abi.mjs`.
#:
#: RESTATED HERE AND THAT IS A KNOWN COPY: this is Python and the constant is in an ES module, so a
#: driver cannot import it. It is an UPPER bound in the program and is used here the same way, so a
#: width computed with it cannot be smaller than the drawn run — which is the direction that matters
#: for an overlap test: it can only over-report, never miss one.
MONO_ADVANCE_PER_PX = 0.603

LAYOUT_READ = """(() => {
  const host = (globalThis.M32 || {}).host;
  if (!host) return { error: 'no host published' };
  for (const e of host.frames.values()) {
    if (e && e.win && e.win.titleText === 'strace') {
      if (!e.surface || !Array.isArray(e.surface.runs)) return { error: 'no surface' };
      return {
        runs: e.surface.runs.map((r) => ({
          x: r.x, y: r.y, size: r.size, flags: r.flags, text: String(r.text),
          /* THE CLIP IN FORCE FOR THAT RUN, or null. Carried because x/y alone cannot say
           * whether a run reached the canvas, and `src/bin/strace.mjs` draws one row MORE than
           * fits on purpose so a partial row is cut rather than left as a gap. */
          clip: r.clip ? { x: r.clip.x, y: r.clip.y, w: r.clip.w, h: r.clip.h } : null,
          hasClipField: Object.prototype.hasOwnProperty.call(r, 'clip'),
        })),
        w: e.surface.w, h: e.surface.h,
      };
    }
  }
  return { error: 'no strace window' };
})()"""


def layout(page, port):
    """DO ANY TWO TEXT RUNS SHARE A BASELINE AND OVERLAP, AND DOES ANY RUN LEAVE THE SURFACE?

    THIS PASS EXISTS BECAUSE A REVIEW FOUND BOTH, AND NOTHING IN THE SUITE COULD SEE EITHER.
    Measured before the fix, on the live page at dpr 2 with the lesson `windows-are-files`: the
    verdict run `'live here · instrumented view'` occupied x=[479,828] and the citation run
    `'constraints 219,226,15 · OSTEP — · scripts/check.py --only m32'` occupied x=[485,1280] — the
    SAME y, drawn on top of each other, for eleven of the twelve lessons. The key line ran to
    x=1316 on a 1296 px surface, cutting its own trailing path.

    THE CAUSE WAS NOT A BAD `x`: `DLT_ELLIPSIS` and `a5` are declared in `src/abi.mjs` and the
    renderer never reads them (`src/wm/surface.mjs`'s text path is a bare `fillText`), so every
    `maxWidth` in every program bounds nothing. The program clips its own strings now (`clipTo`),
    and this pass is what keeps that true — a clause over the account could not have seen it,
    because the account is right about every figure while the pixels sit on each other.

    Runs come from `Surface.runs`, which is the renderer's own record of what it put on the canvas.

    **IT READS BOTH VIEWS, AND READING ONE WAS A DEFECT IN THIS PASS.** The band the overlap was
    measured in is `--learn`'s, and the bare URL does not pass that flag — so a pass that loaded
    only the product URL scored a window in which the three runs it is named for ARE NOT DRAWN, and
    `--control overlap` patched a line nothing rendered and reported PROVING NOTHING. The learn view
    is reached through the proofs URL, which leaves one running; the plain view is the bare URL, and
    it is kept because its key line is a different string from the learn view's.
    """
    views = []
    for label, query, want in (("learn", "proofs=1", ("green", "red")),
                               ("plain", "", ("live",))):
        page.navigate(f"http://127.0.0.1:{port}/www/m32.html"
                      + (f"?{query}" if query else ""))
        deadline = time.time() + 180
        while time.time() < deadline:
            st = page.evaluate(
                "(() => ({ v: String((globalThis.M32||{}).verdict||'') }))()") or {}
            if st.get("v") in want:
                break
            time.sleep(0.5)
        else:
            print(f"FATAL the {label} view never reached {want}")
            return {}
        M26.settle(page, 2500)
        got = page.evaluate(LAYOUT_READ) or {}
        if got.get("error"):
            print(f"FATAL could not read the {label} strace surface:", got["error"])
            return {}
        views.append((label, got))

    runs = [dict(r, view=label) for label, got in views for r in got["runs"]]
    width = max(got["w"] for _, got in views)
    got = {"runs": runs, "w": width, "h": max(g["h"] for _, g in views)}

    # `DLT_RIGHT` IS 4 AND `DLT_CENTER` IS 8 (`src/abi.mjs`), AND THE ALIGNMENT DECIDES WHAT `x`
    # MEANS. This pass's first version added the width to `x` for every run, which is only true of
    # a LEFT-aligned one: the renderer sets `textAlign = 'right'` under `DLT_RIGHT`, so `x` is the
    # run's RIGHT edge and the glyphs extend leftward. It reported every `0.0` in the right-anchored
    # `us` column as 24 px past a 1296 px surface — sixteen false positives on a correct program,
    # which is the measurement being wrong rather than the window.
    def extent(r):
        w = len(r["text"]) * r["size"] * MONO_ADVANCE_PER_PX
        if r["flags"] & 4:
            return (r["x"] - w, r["x"])
        if r["flags"] & 8:
            return (r["x"] - w / 2, r["x"] + w / 2)
        return (r["x"], r["x"] + w)

    def visible(r):
        """The run's box AFTER ITS OWN CLIP, or None when the clip leaves nothing of it.

        **A PUSHED RUN IS NOT A VISIBLE RUN, AND THIS PASS REPORTED THREE THAT WERE NOT.**
        Measured on the learn view before this existed: `'121'` x=[64,104], `'881'` x=[176,216]
        and `'strace.mjs(4)'` x=[236,382] were all flagged as overlapping the anatomy line
        `'/proc/4/fd  4 entries: 0 1 2 3'` at y=726. Every one of the three is a step row drawn
        INSIDE the clip `src/bin/strace.mjs` sets at `[0, STEPS_TOP, listRight, maxRows * ROW_H]`,
        and all three are past its bottom edge: the program paints `maxRows + 1` rows on purpose
        so the list is cut at the viewport instead of ending in a gap. None of them reached the
        canvas. The report was a defect in the pass and the clip is what tells them apart.

        An EMPTY clip is still a clip, so a zero-area region answers None rather than falling
        through as unclipped — a run inside a collapsed viewport is the most invisible run there
        is. (361)
        """
        x0, x1 = extent(r)
        y0, y1 = r["y"], r["y"] + r["size"]
        c = r.get("clip")
        if c is None:
            return (y0, y1, x0, x1)
        x0, x1 = max(x0, c["x"]), min(x1, c["x"] + c["w"])
        y0, y1 = max(y0, c["y"]), min(y1, c["y"] + c["h"])
        if x1 - x0 <= 0 or y1 - y0 <= 0:
            return None
        return (y0, y1, x0, x1)

    # **PAIRS WHOSE ROWS INTERSECT, NOT PAIRS THAT SHARE AN EXACT `y`.** This grouped by
    # `(view, r["y"])` and that is why it passed over the defect it is named for.
    #
    # Measured on a real desktop: the title was drawn at `y = PAD - 3` and the accounting line at
    # `y = PAD - 2` — ONE pixel apart, the first left-anchored and the second right-anchored — and
    # they ran straight through each other. Two different keys, never compared, clause green,
    # `snapshot — step 693 of 10539` legible only as far as the other string's first glyph. A
    # one-pixel offset is not a second row to a reader, and exact equality is the one test that
    # cannot see that.
    #
    # `DL_TEXT`'s `y` is the run's TOP (`src/wm/surface.mjs` sets `textBaseline = "top"`), so a run
    # occupies `y .. y + size` and two runs share a row when those intervals intersect. Rows the
    # program means to be separate clear this easily: the step list's pitch is `ROW_H` 16 against a
    # 12 px glyph, and the lesson band's is `LESSON_LEAD` 14 against 10.
    #
    # STILL KEYED BY VIEW FIRST: two views are two canvases, and a shared bucket would invent
    # overlaps between runs that were never on screen together.
    overlaps = []
    # THE RENDERER MUST BE RECORDING THE CLIP, AND A PASS THAT CANNOT SEE IT MUST SAY SO RATHER
    # THAN REVERT. Without the field every clipped run reads as unclipped and this pass goes back
    # to reporting the three false positives above — green or red for the wrong reason, with
    # nothing anywhere naming the cause. `src/wm/surface.mjs` carries it per run.
    if runs and not any(r.get("hasClipField") for r in runs):
        print("FATAL Surface.runs carries no `clip` field, so no run can be told from a clipped "
              "one; src/wm/surface.mjs must record the applied clip per run")
        return {}

    for label, _got in views:
        items = sorted(
            (v + (r["text"],)
             for r in runs if r["view"] == label
             for v in (visible(r),) if v is not None),
            key=lambda it: (it[0], it[2]),
        )
        for i in range(len(items)):
            ay0, ay1, ax0, ax1, atext = items[i]
            for j in range(i + 1, len(items)):
                by0, by1, bx0, bx1, btext = items[j]
                # SORTED BY TOP, so once a later run starts below this one's bottom, no run after
                # it can intersect either. That is what keeps this out of a full O(n^2).
                if by0 >= ay1:
                    break
                # ONE PIXEL OF SLACK, because a right-aligned run's start is the renderer's and
                # this width is an upper bound; a true overlap is tens of pixels, as the measured
                # ones were.
                if bx0 < ax1 - 1 and ax0 < bx1 - 1:
                    overlaps.append((f"{label} y={ay0}/{by0}",
                                     (ax0, ax1, atext), (bx0, bx1, btext)))

    # PAST EITHER EDGE: a right-aligned run that is too long runs off the LEFT, which is just as
    # unreadable as running off the right and which the first version could not have seen.
    past = []
    for r in runs:
        x0, x1 = extent(r)
        if x1 > width + 1 or x0 < -1:
            past.append((r, x0, x1))

    print(f"\nlayout: {len(runs)} runs over "
          + ", ".join(f"{label} ({len(g['runs'])})" for label, g in views)
          + f" on a {width}x{got['h']} device-px surface")
    for y, a, b in overlaps:
        print(f"  OVERLAP {y}: {a[2][:38]!r} x=[{a[0]:.0f},{a[1]:.0f}] OVER "
              f"{b[2][:38]!r} x=[{b[0]:.0f},{b[1]:.0f}]")
    for r, x0, x1 in past:
        print(f"  PAST EDGE y={r['y']} x=[{x0:.0f},{x1:.0f}] outside [0,{width}]: "
              f"{r['text'][:54]!r}")

    c = {
        "noTwoRunsOnOneBaselineOverlap": not overlaps,
        "noRunEndsPastTheSurfaceEdge": not past,
    }
    for k, v in c.items():
        print(f"  {'ok  ' if v else 'FAIL'}  {k}")
    return c


def gestures(page, port):
    """THE KEYS, ON A LIVE WINDOW. The page's proofs ask for no gesture, so this is where one lives.

    IT READS THE DRAWN TEXT AND NOT THE ACCOUNT, because an account arrives on a process's death and
    this window has to stay alive to be typed into — which is the same division `www/m32.html`'s two
    phases make.
    """
    page.navigate(f"http://127.0.0.1:{port}/www/m32.html")
    deadline = time.time() + 150
    while time.time() < deadline:
        st = page.evaluate(STATE) or {}
        if st.get("verdict") == "live":
            break
        if st.get("state") == "error":
            print("FATAL the live page errored:", st.get("errors"))
            return {}
        time.sleep(0.5)
    else:
        print("FATAL the live page never went live")
        return {}
    M26.settle(page, 2000)

    read = """(() => {
      const host = (globalThis.M32 || {}).host;
      if (!host) return { error: 'no host published' };
      for (const e of host.frames.values()) {
        if (e && e.win && e.win.titleText === 'strace') {
          if (!e.surface || !Array.isArray(e.surface.runs)) return { error: 'no surface' };
          const el = e.surface.el;
          const r = el.getBoundingClientRect();
          return {
            runs: e.surface.runs.map((x) => String(x.text)),
            at: { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + 80) },
            // THE CANVAS'S OWN VIEWPORT RECT, so a scrub can be aimed at the timeline band
            // without this script restating where the band is: it reads the surface's box and
            // the program's own layout decides the rest.
            rect: { left: Math.round(r.left), top: Math.round(r.top),
                    w: Math.round(r.width), h: Math.round(r.height) },
          };
        }
      }
      return { error: 'no strace window' };
    })()"""

    first = page.evaluate(read) or {}
    if first.get("error"):
        print("FATAL could not read the strace surface:", first["error"])
        return {}

    def joined(x):
        return "\n".join(x.get("runs") or [])

    def account():
        st = page.evaluate(STATE) or {}
        return (st.get("readings") or {}).get("liveAccount") or {}

    # A PRESS ON THE STEP LIST FIRST, which is what gives the surface the focus a key needs. It
    # also moves the cursor to the row under it, which is a gesture worth having on its own.
    M26.click(page, first["at"]["x"], first["at"]["y"])
    M26.settle(page, 400)
    pressed = page.evaluate(read) or {}

    # **STEPPING.** Left is backward through history, which is the direction a trace is read in.
    # The clause reads the DRAWN title, which carries `step N of M` — so it is the pixels and not a
    # figure the page could be wrong about on its own.
    def step_no(x):
        m = re.search(r"step (\d+) of (\d+)", joined(x))
        return (int(m.group(1)), int(m.group(2))) if m else (0, 0)

    at_press = step_no(pressed)
    page.press("ArrowLeft")          # Left
    M26.settle(page, 300)
    back_one = page.evaluate(read) or {}
    at_back = step_no(back_one)
    page.press("ArrowRight")          # Right
    M26.settle(page, 300)
    at_fwd = step_no(page.evaluate(read) or {})
    page.press("Home")          # Home
    M26.settle(page, 300)
    at_home = step_no(page.evaluate(read) or {})
    page.press("End")          # End
    M26.settle(page, 300)
    ended = page.evaluate(read) or {}
    at_end = step_no(ended)

    # **GOING INTO A PROCESS**, which is the owner's second sentence. `enter` takes the marked
    # process; the title then names it, which is what says the drill-down happened rather than a
    # filter being applied somewhere invisible.
    page.press("Enter")          # Enter
    M26.settle(page, 400)
    inside = page.evaluate(read) or {}
    page.press("Escape")          # Escape
    M26.settle(page, 400)
    backout = page.evaluate(read) or {}

    # **A SCRUB ON THE TIMELINE**, which is the owner's third ask and the only way to reach a
    # moment far from the cursor. The bar is drawn across the step list's width just under the
    # census, so a press near its left end must land near the oldest record it holds.
    surf = page.evaluate(read) or {}
    rect = surf.get("rect") or {}
    if rect:
        bar_y = rect["top"] + 46
        page_left = rect["left"] + 20
        page_right = rect["left"] + int(rect["w"] * 0.5)
        M26.click(page, page_left, bar_y)
        M26.settle(page, 350)
        at_left = step_no(page.evaluate(read) or {})
        M26.click(page, page_right, bar_y)
        M26.settle(page, 350)
        at_mid = step_no(page.evaluate(read) or {})
    else:
        at_left = at_mid = (0, 0)

    # **THE DRILL-DOWN MUST STILL DRAW ROWS**, which is the clause the blank step list needed and
    # nobody had. Entering a process was asserted on the drawn TITLE alone, so a body with nothing
    # in it passed: measured on a real desktop at a full history, the title read `strace(7) — step 1
    # of 20000` over an empty list, because the timeline's tick layers were drawn one op per record
    # and everything pushed after them was past `DL_MAX_OPS`. A title is chrome and chrome is what
    # survived; the rows are the thing a reader came for. READ THE SNAPSHOT'S COUNT FIRST, AND NOT
    # `first`'s. The history grows while this pass runs, so comparing the drill-down against the
    # count read at the top of the function would fail for the one reason that is not a defect.
    before_drill = page.evaluate(read) or {}
    page.press("Enter")
    M26.settle(page, 500)
    drilled = page.evaluate(read) or {}
    # `runs` ARE STRINGS HERE, not op records — this read maps them with `String(x.text)`. A step
    # row reads as CODE, so the row test is the form `sentenceFor` renders: an exit carries
    # `return` and an enter is the bare call, which is matched WHOLE so the two cannot be conflated.
    drilled_rows = [s for s in (drilled.get("runs") or [])
                    if str(s).strip().startswith("return ")
                    or re.fullmatch(r"\w+\(fd \d+\)", str(s).strip())]
    page.press("Escape")
    M26.settle(page, 400)

    # **THE PAUSE/PLAY CONTROL**, the owner's ask: "a pause/play button for starting and stopping
    # live tail". Driven with the KEY here; the button shares `toggleTail`, and its box comes from
    # `transportBoxFor`, which `inTransport` hit-tests — so one of the two reaching the program is
    # evidence for the control and the box is covered by the node probe's geometry clauses.
    #
    # SCORED ON THE HISTORY NOT GROWING, and not only on the label. A button that redrew its own
    # caption while the tail kept running is exactly the live-looking control that does nothing,
    # so the clause reads the step COUNT out of the drawn title across a span longer than the half
    # second a capture takes.
    def held_count(x):
        m = re.search(r"of (\d+)", joined(x))
        return int(m.group(1)) if m else -1

    page.press(" ")
    M26.settle(page, 400)
    paused_view = page.evaluate(read) or {}
    paused_at = held_count(paused_view)
    M26.settle(page, 1600)
    still = page.evaluate(read) or {}
    paused_after = held_count(still)
    page.press(" ")
    M26.settle(page, 1600)
    resumed = page.evaluate(read) or {}
    resumed_at = held_count(resumed)

    # THE LESSON STEPPER is `--learn`'s, and the bare URL runs the PLAIN view — so it is asserted
    # on the page's own proofs rather than here. What this run can say is that the plain view does
    # NOT draw a lesson, which is the separation the owner asked for.
    plain = page.evaluate(read) or {}

    c = {
        "theStepListDrawsCodeAndNotColumns":
            any(str(s).strip().startswith("return ") for s in (first.get("runs") or []))
            and any(re.fullmatch(r"\w+\(fd \d+\)", str(s).strip())
                    for s in (first.get("runs") or [])),
        "theStepListIsHeaded": "OPERATION" in joined(first),
        # **THE LOSS LINE'S SILENT HALF, AND THIS IS THE ONLY PLACE IT EXISTS.** The bare URL is
        # `www/shell.mjs`'s spawn, with no `--window`, so the reader is not at an edge and nothing
        # is lost -- and the banner MUST be absent. `www/m32.html` asserts the opposite direction,
        # because it passes `--window 120` in every world so that the orphan clauses have an orphan
        # to be about (352). One page cannot hold both halves: a reader either lost records or did
        # not, and the clause that matters is the one whose world the run is in.
        "theLossLineIsSilentWhenNothingWasLost": "RECORDS LOST" not in joined(first),
        "theProcessPaneNamesTheStep": "PROCESSES AT STEP" in joined(first),
        "aPressMovesTheCursorWithoutBreakingTheWindow": at_press[1] > 0,
        # LEFT GOES BACK ONE STEP AND RIGHT RETURNS, which is two clauses because a key that moved
        # the cursor in only one direction would satisfy a single one of them.
        "leftStepsBackwardThroughHistory": at_back[0] == at_press[0] - 1,
        "rightStepsForwardAgain": at_fwd[0] == at_press[0],
        "homeReachesTheOldestRecord": at_home[0] == 1,
        # **END CANNOT BE COMPARED AGAINST A TOTAL READ AFTERWARDS**, and that is the capture
        # working rather than the key failing: the history grows while the gesture runs — measured
        # 838 records at the first press and 1,494 by the last read — so `step == total` is a race
        # by construction. What holds is that End moved the cursor far forward from Home.
        "endMovesForwardFromTheOldest": at_end[0] > at_home[0] and at_end[0] > at_fwd[0],
        # AND THE GROWTH ITSELF IS THE OWNER'S SECOND ASK, so it is a clause rather than a note:
        # the totals seen across the run must increase, which only an APPENDING capture produces.
        "theHistoryGrewWhileTheWindowWasOpen": at_end[1] > at_press[1],
        # THE DRILL-DOWN: the title names a process, and escape gives the snapshot back.
        "enterGoesIntoAProcess": "snapshot" not in joined(inside).split("\n")[0],
        "escapeComesBackToTheSnapshot": "snapshot" in joined(backout),
        # THE TIMELINE SCRUBS. Two presses at different x must land on different steps, and the
        # left end must be nearer the oldest record than the middle is — which is the bar being
        # scaled to the history rather than merely clickable.
        "aPressOnTheTimelineScrubs": at_left[0] != at_mid[0],
        "theTimelineIsScaledToTheHistory": 0 < at_left[0] < at_mid[0],
        # THE PLAIN VIEW IS A TOOL AND NOT A TUTORIAL: no verdict word, no `try it`.
        "thePlainViewDrawsNoLesson": not any(
            f"{v} here" in joined(plain) for v in ("live", "partial", "inverted", "absent")),
        "thePlainViewPointsAtTheLearnFlag": "--learn for lessons" in joined(plain),
        # THE DRILL-DOWN DRAWS ITS ROWS, and its title counts the list it is showing rather than
        # the whole history.
        "theDrillDownStillDrawsRows": len(drilled_rows) > 0,
        "theDrillDownCountsTheListItShows":
            0 < held_count(drilled) <= held_count(before_drill),
        # THE TAIL STOPS AND STARTS.
        "spaceStopsTheLiveTail": "paused" in joined(paused_view),
        "aStoppedTailDoesNotGrow": paused_at > 0 and paused_after == paused_at,
        "spaceStartsItAgain": "live" in joined(resumed) and resumed_at > paused_after,
    }
    print("\ngestures:")
    for k, v in c.items():
        print(f"  {'ok  ' if v else 'FAIL'}  {k}")
    print(f"  steps walked: press={at_press} left={at_back} right={at_fwd} "
          f"home={at_home} end={at_end}")
    print(f"  drill-down: {len(drilled_rows)} row run(s), "
          f"title counts {held_count(drilled)} of a "
          f"{held_count(before_drill)}-record history")
    print(f"  tail: paused at {paused_at}, still {paused_after} after 1.6 s, "
          f"{resumed_at} once resumed")
    print(f"  drill-down title: {joined(inside).split(chr(10))[0][:60]!r}")
    return c


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    prove = "--prove-failure" in argv
    want_gestures = "--gestures" in argv
    control = ""
    if "--control" in argv:
        at = argv.index("--control")
        choices = sorted(CONTROLS) + ["overlap"]
        if at + 1 >= len(argv) or argv[at + 1] not in choices:
            print(f"--control wants one of: {', '.join(choices)}")
            return 2
        control = argv[at + 1]

    # THE LAYOUT CONTROL IS A SERVED-BYTES WORLD AND SO IS ITS OWN RUN: it must turn the two layout
    # clauses and nothing else, which means the page's 33 proofs must stay GREEN under it — the
    # account is right about every figure while the pixels sit on each other, which is the whole
    # reason the layout pass exists.
    if control == "overlap":
        query_for = {"": "proofs=1"}
        httpd, port = M26.serve_repo(overlap_override())
        try:
            with cdp.Browser(extra_args=("--headless=new",)) as browser:
                page = browser.page()
                page.emulate_device(width=M26.VIEW_W, height=M26.VIEW_H,
                                    scale_factor=2, mobile=False)
                st = load(page, port, query_for[""])
                if st.get("state") not in ("done", "failed"):
                    print("control overlap: the page never reached a terminal state")
                    return 3
                good, bad, _ = report(st, "control overlap (proofs)")
                lay = layout(page, port)
                if not lay:
                    return 3
                moved = sorted(k for k, v in lay.items() if not v)
                if not moved:
                    print("control overlap: PROVED NOTHING — the layout pass stayed green over a "
                          "tree whose citations were put back on the verdict's baseline, so it is "
                          "not coupled to the overlap it is named for")
                    return 4
                if bad:
                    print(f"control overlap: it moved {moved}, but it ALSO turned {bad} proof "
                          "clause(s) — the world is wider than the one clause it declares")
                    return 4
                print(f"control overlap: moved {moved} and left all {good} proof clauses green, "
                      "which is what makes the layout pass the only thing that can see it")
                return 0
        finally:
            httpd.shutdown()

    query_for = {"": "proofs=1", "no-census": "proofs=1&no_census=1", "naive": "proofs=1&naive=1"}

    httpd, port = M26.serve_repo(M26.served_tree(()))
    try:
        with cdp.Browser(extra_args=("--headless=new",)) as browser:
            page = browser.page()
            page.emulate_device(width=M26.VIEW_W, height=M26.VIEW_H,
                                scale_factor=2, mobile=False)

            base = load(page, port, query_for[""])
            if base.get("state") not in ("done", "failed"):
                print(f"FATAL the page never reached a terminal state "
                      f"(state={base.get('state')!r} phase={base.get('phase')!r})")
                for err in base.get("errors") or []:
                    print("  ERROR:", err)
                return 3
            good, bad, flat = report(base, "proofs")

            rc = 0 if bad == 0 else 1

            # THE LAYOUT PASS RUNS ALWAYS AND NOT BEHIND A FLAG, because the defect it is about was
            # invisible to every clause in the suite and to the account: the figures were all right
            # while two runs sat on top of each other.
            lay = layout(page, port)
            if not lay:
                return 3
            if any(not v for v in lay.values()):
                rc = 1

            if want_gestures:
                g = gestures(page, port)
                if not g:
                    return 3
                if any(not v for v in g.values()):
                    rc = 1

            # **THE TALLY COUNTS EVERY CLAUSE THIS COMMAND RAN, AND IT COUNTED ONLY THE PAGE'S.**
            # `good`/`bad` came from `report(base, "proofs")` alone, so a failing LAYOUT or GESTURE
            # clause set `rc` and left the printed figures untouched. Measured: a real clipped-run
            # false positive in the layout pass printed
            # `M32 drive: FAILED (54 pass, 0 fail)` — a reader who trusts the numbers rather than
            # the word sees a clean run, and `0 fail` beside `FAILED` is the harness contradicting
            # itself in one line. The exit code was right throughout, which is exactly why this
            # survived: nothing automated reads the sentence. (362)
            for extra in (lay, g if want_gestures else {}):
                good += sum(1 for v in extra.values() if v)
                bad += sum(1 for v in extra.values() if not v)

            runs = sorted(CONTROLS) if prove else ([control] if control else [])
            for name in runs:
                st = load(page, port, query_for[name])
                if st.get("state") not in ("done", "failed"):
                    print(f"\ncontrol {name}: the page never reached a terminal state")
                    return 3
                _, _, cflat = report(st, f"control {name}")
                declared = CONTROLS[name]
                # WHAT ACTUALLY MOVED: a clause that was true in the base run and is false now.
                moved = {k for k, v in cflat.items() if not v and flat.get(k) is True}
                missing = {k for k in declared if k not in cflat}
                if missing:
                    # A DECLARED CLAUSE THAT IS NOT IN THE RUN AT ALL IS A BROKEN DECLARATION, never
                    # an unmeasurable world: a control is scored on a clause that was true before
                    # and is false now, so the clause has to exist in both runs. The first draft of
                    # this script treated absence as "unmeasurable" and the `naive` control scored
                    # nothing while its own account showed the defect.
                    print(f"control {name}: BROKEN DECLARATION — {sorted(missing)} "
                          f"is not a clause this page publishes")
                    return 4
                if not moved and name == "naive" and _no_orphan(st):
                    # THE ONE HONEST UNMEASURABLE, AND IT IS READ OFF THE FIGURE RATHER THAN OFF A
                    # NOTE. The naive world needs the trace window to have WRAPPED, and a quiet page
                    # may carry no orphan for it to misdate.
                    #
                    # IT TESTED `notes` BEING NON-EMPTY AND THAT WAS WRONG: `stageDesktop` pushes
                    # notes for unrelated reasons — `seed:`, `home:`, `legacy:`, an early-spawn
                    # ordering remark (`www/shell.mjs`) — so a run where `--naive-pairing` simply
                    # STOPPED REACHING ARGV would print UNMEASURABLE and exit 0 on the strength of a
                    # `home:` note. `orphanExits == 0` is the actual precondition and is the only
                    # thing that can say the world was unavailable.
                    print(f"control {name}: UNMEASURABLE here — the window carried no orphan "
                          f"(orphanExits 0), so there was nothing to misdate. "
                          f"bench/m32-strace/probe.mjs produces that world deterministically.")
                    for note in st.get("notes") or []:
                        print(f"  page note: {note}")
                    continue
                if moved != declared:
                    print(f"control {name}: PROVED NOTHING\n"
                          f"  declared: {sorted(declared)}\n  moved:    {sorted(moved)}")
                    return 4
                print(f"control {name}: moved exactly its declared set {sorted(moved)}")

            if prove:
                # THE BASE RUN'S VERDICT IS NOT DISCARDED BY THE MODE, and it was: this returned a
                # bare 0 once every control had moved its set, so a regression that turned a clause
                # no control declares — say `census.theCensusIsDrawn` — printed FAIL above and then
                # exited 0. `scripts/check.py` registers this command as m32's `control_address`,
                # so that is the one place the exit code is read by something other than a reader.
                #
                # `--prove-failure` SUCCEEDING MEANS TWO THINGS AND BOTH ARE REQUIRED: every control
                # moved exactly its declared subset, AND the unperturbed run was green.
                if rc != 0:
                    print("\n--prove-failure: every control moved its declared subset, BUT THE "
                          "BASE RUN WAS NOT GREEN — see the FAIL lines above. The controls prove "
                          "nothing about a tree whose own proofs are red.")
                    return rc
                print("\n--prove-failure: every control moved its declared subset, and the "
                      "unperturbed run was green")
                return 0
            print(f"\nM32 drive: {'ok' if rc == 0 else 'FAILED'} ({good} pass, {bad} fail)")
            return rc
    finally:
        httpd.shutdown()


if __name__ == "__main__":
    raise SystemExit(main())
