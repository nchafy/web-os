#!/usr/bin/env python3
"""M32's gate: DOES THE X-RAY WORK IN A REAL BROWSER, AND DOES IT SAY WHAT IT CANNOT SEE?

`www/m32.html?proofs=1` in headless Chrome, scored clause by clause. The page's own four proofs
are the subject; this script is the driver and the scorer, plus the GESTURE pass the page
deliberately asks for none of.

WHY A DRIVER AND NOT ONLY THE NODE PROBE. `bench/m32-xray/probe.mjs` measures the ring, the
renderer and the pairing under plain node — the arithmetic. It cannot say whether a process opens a
window, whether the renderer draws the census, or whether a key reaches the program. Those need a
kernel in a Worker, a surface on a canvas and real input, which is this file.

    python3 bench/m32-xray/drive.py                    the four proofs
    python3 bench/m32-xray/drive.py --gestures         ...and the keys, on a live window
    python3 bench/m32-xray/drive.py --control no-census  D7's world: the census stops reporting
                                                       what it lost. MUST move exactly two clauses
    python3 bench/m32-xray/drive.py --control naive     an orphan dated from the window's start
    python3 bench/m32-xray/drive.py --prove-failure     every control in turn; exit 0 when each
                                                       moved its declared set

EXIT CODES follow `scripts/check.py`'s convention: 0 ok, 1 a clause failed, 3 the page never
reached a terminal state, 4 a control proved nothing.
"""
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
    # system" (MILESTONES.md §D7). The two losses are two clauses because they are two claims: the
    # ring's own overwrite and this reader's gap between samples.
    "no-census": {
        "census.theCensusNamesTheRingsOwnLoss",
        "census.theCensusNamesTheReadersOwnLoss",
    },
    # The naive pairing, which dates an orphan from the window's own start stamp and so draws it as
    # a 0.0 us call. IT NEEDS A WRAPPED WINDOW to have anything to move, which a quiet page may not
    # produce — so the page declares the clause conditional and this control is scored as
    # "moved its set OR recorded why it could not", with the note printed either way.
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
_OVERLAP_ANCHOR = """        x: px(PAD), y: px(bottomTop + LESSON_LEAD * 2 + 3), size: px(TEXT_PX - 2),
        rgba: INK_DIM, flags: DLT_MONO,
"""
_OVERLAP_PATCH = """        x: px(right), y: px(bottomTop + LESSON_LEAD + 3), size: px(TEXT_PX - 2),
        rgba: INK_DIM, flags: DLT_MONO | DLT_RIGHT | DLT_ELLIPSIS,
        maxWidth: px(tableW / 2),
"""


def overlap_override():
    """The pre-fix layout, as the bytes `src/bin/xray.mjs` is served as."""
    rel = "src/bin/xray.mjs"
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
            print(f"  account: windowCalls={account.get('windowCalls')} "
                  f"mine={account.get('mine')} ({round(account.get('minePct') or 0)}%) "
                  f"lessons={account.get('lessons')} lessonCalls={account.get('lessonCalls')} "
                  f"anatomy={account.get('anatomyPath')!r} kind={account.get('anatomyKind')!r} "
                  f"subject={account.get('selectedSubject')!r} "
                  f"verdict={account.get('selectedVerdict')!r}")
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
    if (e && e.win && e.win.titleText === 'X-ray') {
      if (!e.surface || !Array.isArray(e.surface.runs)) return { error: 'no surface' };
      return {
        runs: e.surface.runs.map((r) => ({
          x: r.x, y: r.y, size: r.size, flags: r.flags, text: String(r.text),
        })),
        w: e.surface.w, h: e.surface.h,
      };
    }
  }
  return { error: 'no X-ray window' };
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
    """
    page.navigate(f"http://127.0.0.1:{port}/www/m32.html")
    deadline = time.time() + 180
    while time.time() < deadline:
        st = page.evaluate("(() => ({ v: String((globalThis.M32||{}).verdict||'') }))()") or {}
        if st.get("v") == "live":
            break
        time.sleep(0.5)
    else:
        print("FATAL the live page never went live")
        return {}
    M26.settle(page, 2500)
    got = page.evaluate(LAYOUT_READ) or {}
    if got.get("error"):
        print("FATAL could not read the X-ray surface:", got["error"])
        return {}

    runs = got["runs"]
    width = got["w"]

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

    by_y = {}
    for r in runs:
        # A MONO WIDTH, WHICH UNDER-ESTIMATES A PROPORTIONAL RUN AND SO CANNOT INVENT AN OVERLAP.
        x0, x1 = extent(r)
        by_y.setdefault(r["y"], []).append((x0, x1, r["text"]))

    overlaps = []
    for y, items in sorted(by_y.items()):
        items.sort()
        for i in range(len(items) - 1):
            a, b = items[i], items[i + 1]
            # ONE PIXEL OF SLACK, because a right-aligned run's start is the renderer's and this
            # width is an upper bound; a true overlap is tens of pixels, as the measured one was.
            if b[0] < a[1] - 1:
                overlaps.append((y, a, b))

    # PAST EITHER EDGE: a right-aligned run that is too long runs off the LEFT, which is just as
    # unreadable as running off the right and which the first version could not have seen.
    past = []
    for r in runs:
        x0, x1 = extent(r)
        if x1 > width + 1 or x0 < -1:
            past.append((r, x0, x1))

    print(f"\nlayout: {len(runs)} runs on a {width}x{got['h']} device-px surface")
    for y, a, b in overlaps:
        print(f"  OVERLAP y={y}: {a[2][:38]!r} x=[{a[0]:.0f},{a[1]:.0f}] OVER "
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
        if (e && e.win && e.win.titleText === 'X-ray') {
          if (!e.surface || !Array.isArray(e.surface.runs)) return { error: 'no surface' };
          const el = e.surface.el;
          const r = el.getBoundingClientRect();
          return {
            runs: e.surface.runs.map((x) => String(x.text)),
            at: { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + 80) },
          };
        }
      }
      return { error: 'no X-ray window' };
    })()"""

    first = page.evaluate(read) or {}
    if first.get("error"):
        print("FATAL could not read the X-ray surface:", first["error"])
        return {}

    # A PRESS ON THE STREAM FIRST, which is what gives the surface the focus a key needs. It also
    # selects whatever row is under it, which is a gesture worth having on its own.
    M26.click(page, first["at"]["x"], first["at"]["y"])
    M26.settle(page, 400)
    picked = page.evaluate(read) or {}

    # `]` PINS THE FIRST LESSON. The subject drawn must change to one of the corpus's, and it must
    # be reachable WITHOUT a call being selected for it — which is the whole reason the pin exists.
    page.type_keys("]")
    M26.settle(page, 500)
    pinned = page.evaluate(read) or {}
    page.type_keys("]")
    M26.settle(page, 500)
    stepped = page.evaluate(read) or {}
    page.type_keys("f")
    M26.settle(page, 500)
    filtered = page.evaluate(read) or {}

    def joined(x):
        return "\n".join(x.get("runs") or [])

    c = {
        "theStreamDrawsSyscallRows": "CALL" in joined(first) and "SEQ" in joined(first),
        "aPressSelectsWithoutBreakingTheWindow": bool(picked.get("runs")),
        # The pin is observable as a verdict word appearing for a subject nothing selected.
        "steppingTheCorpusDrawsALesson": any(
            f"{v} here" in joined(pinned) for v in ("live", "partial", "inverted", "absent")),
        "steppingAgainMovesToAnotherLesson": joined(pinned) != joined(stepped),
        "theUnpinHintAppearsOncePinned": "unpin" in joined(pinned),
        # `f` flips the legend's own wording, which is the program reporting the filter it applied.
        "theFilterKeyFlipsItsOwnLegend": ("hide mine" in joined(stepped)
                                          and "show mine" in joined(filtered)),
    }
    print("\ngestures:")
    for k, v in c.items():
        print(f"  {'ok  ' if v else 'FAIL'}  {k}")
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
                          f"bench/m32-xray/probe.mjs produces that world deterministically.")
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
