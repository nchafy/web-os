#!/usr/bin/env python3
"""M25ROLE's owed measurement: CAN A PROCESS HOLD `WROLE_DESKTOP` AND A SURFACE?

    python3 bench/m25-role/probe.py                   # the measurement
    python3 bench/m25-role/probe.py --control-no-role  # setRole is never called
    python3 bench/m25-role/probe.py --prove-failure    # ...and that gate, fired on the plain world
    python3 bench/m25-role/probe.py --headed           # watch it

`MILESTONES.md` §M25 §What is NOT done names this the first thing the next slice must MEASURE
rather than assume:

    "A `files` process taking `WROLE_DESKTOP` and surfacing END TO END is UNMEASURED. The only
     reading taken went through `WinHost.handle`, which is the page's half alone — no process asked
     for that surface and the kernel was not told."

`bench/m25-grid/probe.py` reached `canvases=1, icon-views=1, icons=5` by posting a `win-surface`
message to `WinHost.handle` by hand. That is a reading of the PAGE. It could not have caught a
kernel that refuses the pair, and whether the kernel refuses is the question — so this runs a real
process on a real kernel and names every refusal separately.

BOTH ORDERS ARE RUN, because §What is owed's two candidate fixes are chosen between by exactly
that: *"`files` must `setRole` BEFORE `win_surface` or `#role` must test `entry.surface`."* A probe
that ran one order would answer half the question and look complete.

THE EXPECTED RESULT IS NOT ALL-GREEN, AND `EXPECTED_RED` IS THE ONLY STATEMENT OF WHICH REDS ARE
EXPECTED. This docstring used to name "clauses 4 through 7", which went stale the moment the fix it
asked for landed in `src/wm/winhost.mjs` — so a reader following the prose expected four reds and
would have read the single remaining one as a regression, which is the stale-allowance failure the
paragraph was itself warning about. Read `EXPECTED_RED`: a red NOT in it is reported as a surprise,
and a row in it that has gone green is reported as a STALE ALLOWANCE and must be DELETED.

ABORTS rather than reporting a number from a non-isolated context, which `CLAUDE.md` requires of
every harness here: without COOP/COEP there is no SharedArrayBuffer, so there is no kernel and no
process to ask.
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent.parent
sys.path.insert(0, str(REPO / "scripts"))

import cdp          # noqa: E402  the project's one CDP driver
import serve        # noqa: E402  the project's one static server, COOP/COEP and ranges

DOC = "/bench/m25-role/page.html"

#: `src/abi.mjs`: WROLE_DESKTOP. Spelled once, here, because this file cannot import the ABI.
WROLE_DESKTOP = 1

#: The clauses this tree is KNOWN to fail, each with the address of what owes it. A red tag that is
#: not in here is a regression and is reported as one.
#: Clauses this tree is KNOWN to fail, each with the address of what owes it. A red tag that is
#: not in here is a regression and is reported as one; a row in here that has gone green is
#: reported as a STALE ALLOWANCE and must be deleted.
#:
#: EMPTY, AND IT HELD TWO ROWS THAT WERE BOTH WRONG FOR THE SAME REASON. Both the two-renderer
#: defect and an apparent ORDER ASYMMETRY were recorded here. The first was real and is fixed. The
#: second never existed: this page did not install the shell's stylesheet, so
#: `.window.is-desktop .window-body`'s `position: absolute; inset: 0` was absent, the body WRAPPED
#: its canvas instead of filling the frame, and `WinHost.#report` — which reads
#: `bodyEl.clientHeight` — handed the kernel back the surface size the program had just asked for.
#: Circular, and a fact about this rig rather than about the product. With the stylesheet installed
#: BOTH orders receive 756 x 469. The lesson is `bench/m19-hover`'s: a probe can go wrong as a rig
#: while every number in it is read correctly.
EXPECTED_RED: dict[str, str] = {}


def clauses(res: dict) -> list[tuple[str, bool, str]]:
    """Every reading as a NAMED clause with its evidence. One clause, one fact."""
    control = bool(res.get("controlNoRole"))
    out: list[tuple[str, bool, str]] = []

    def add(tag: str, ok: bool, why: str) -> None:
        out.append((tag, bool(ok), why))

    for phase in res.get("phases") or []:
        row = phase.get("row") or {}
        w = row.get("world") or {}
        sample = phase.get("sample") or {}
        kernel = phase.get("kernelRows") or {}
        kw = kernel.get(str(sample.get("win") or 0)) or {}
        name = w.get("name") or phase.get("order") or "?"

        # THE REAL `files` WORLD IS DECIDED FIRST, BEFORE ANY GENERIC CLAUSE IS SCORED. It does
        # not exit, so it files no account and holds for no declared time — `heldMs` is -1 by
        # design — and the fixture's own honesty clause read that as "did not sample a live
        # window". Its liveness is established differently and asserted below: a program the
        # kernel still holds a surface for, with a role on its frame, is live by construction.
        if name == "files-desktop":
            add("%s: the page sampled it while it was live" % name,
                bool(phase.get("sampled")) and bool(kw.get("surface")),
                "sampled=%s and the kernel still holds its surface=%s %s" % (
                    phase.get("sampled"), json.dumps(kw.get("surface")),
                    phase.get("sampleWhy") or ""))
        # THE REAL `files` WORLD ASSERTS ONLY WHAT IS OBSERVABLE FROM OUTSIDE IT. The program does
        # not exit, so there is no account to read: every clause below comes from the kernel's
        # `win-state` or the live DOM. That is a stronger reading than the fixture worlds get, not
        # a weaker one — it is the product, and it cannot be asked to agree with itself.
        if name == "files-desktop":
            # THE DOCK PUBLISHED FIRST, ASSERTED AND NOT ASSUMED. `files --desktop` draws
            # `${sessionDir}/Desktop` and does not create it; `src/bin/desktop.mjs` is the only
            # program that may (constraint 28's once-only rule), so this world stages the dock
            # ahead of the icons in the order `www/shell.mjs` stages them.
            #
            # IT IS A CLAUSE BECAUSE IT WAS A SILENT NOTE AND THE NOTE WAS WRONG. The page waited
            # on `st.itemLists`, which is the PAGE's counter name and absent from the kernel's
            # `win-state` — so the predicate was permanently false, the world burned the full 10 s
            # on every run, recorded "the dock published nothing", and carried on to pass anyway.
            # Nothing scored it, so nothing said so. `itemPublishes` is the kernel's name.
            add("%s: the dock published its rows before the icons were spawned" % name,
                (phase.get("dockReadyMs") or -1) >= 0
                and (phase.get("dockPublishes") or 0) > 0,
                "waited %s ms, kernel itemPublishes=%s %s" % (
                    phase.get("dockReadyMs"), phase.get("dockPublishes"),
                    phase.get("why") or ""))
            add("%s: the real files program took the desktop role" % name,
                int(sample.get("role") or 0) == WROLE_DESKTOP,
                "the host records role=%s" % sample.get("role"))
            add("%s leaves exactly one renderer" % name, sample.get("renderers") == 1,
                "renderers=%s  DOM canvas=%s icon-view=%s terminal=%s" % (
                    sample.get("renderers"), sample.get("canvasNodes"),
                    sample.get("iconViewNodes"), sample.get("termNodes")))
            add("%s's one renderer is its own canvas" % name,
                sample.get("canvasNodes") == 1 and sample.get("iconViewNodes") == 0,
                "canvas=%s icon-view=%s" % (
                    sample.get("canvasNodes"), sample.get("iconViewNodes")))
            add("%s: the kernel holds a surface for it" % name, bool(kw.get("surface")),
                "kernel records surface = %s" % json.dumps(kw.get("surface")))
            # SURFACE-FIRST IS WHAT `files` DOES, so this is the order that receives a box — and
            # the clause is here because a desktop that never learns its size cannot lay out a
            # grid, which is the M16 unit error at a new door.
            add("%s: the kernel pushed it a client box" % name,
                (kw.get("clientW") or -1) > 0 and (kw.get("clientH") or -1) > 0,
                "clientW/clientH = %s x %s (cols/rows = %s x %s)" % (
                    kw.get("clientW"), kw.get("clientH"), kw.get("cols"), kw.get("rows")))
            # AND IT DREW. A role held over an empty surface is the blank-window defect, and no
            # clause above would notice it.
            add("%s: and it drew into that surface" % name, (kw.get("ops") or 0) > 0,
                "batches=%s ops=%s" % (kw.get("batches"), kw.get("ops")))
            # A DESKTOP THAT DOES NOT FILL THE WORK AREA IS NOT A DESKTOP. `Win.boxForState`
            # returns the work area for this role, but `files` creates its window at its own
            # content-fitted size and takes the role AFTERWARDS (it must — only that order gets a
            # client box), so whether the role re-applies the box is a measurement and not a
            # reading of `boxForState`.
            wa = phase.get("workArea") or {}
            # ...AND THE BOX IT WAS TOLD MUST BE THE BOX IT FILLS. These are two facts: the
            # window is sized by the shell (`boxForState` returns the work area for this role) and
            # the CLIENT BOX is what the process is told to draw into. A desktop filling the
            # screen while believing it has the top third of one draws a grid in the top third,
            # with nothing refused anywhere — the M16 unit error's exact shape, one layer along.
            add("%s: the client box it was told IS the box it fills" % name,
                bool(wa) and kw.get("clientW") == wa.get("w")
                and kw.get("clientH") == wa.get("h"),
                "told %sx%s, fills %sx%s, surface %s" % (
                    kw.get("clientW"), kw.get("clientH"), wa.get("w"), wa.get("h"),
                    json.dumps(kw.get("surface"))))
            add("%s: it fills the work area" % name,
                bool(wa) and kw.get("w") == wa.get("w") and kw.get("h") == wa.get("h")
                and kw.get("x") == wa.get("x") and kw.get("y") == wa.get("y"),
                "window %sx%s at %s,%s against work area %sx%s at %s,%s" % (
                    kw.get("w"), kw.get("h"), kw.get("x"), kw.get("y"),
                    wa.get("w"), wa.get("h"), wa.get("x"), wa.get("y")))
            continue

        # THE HARNESS'S OWN HONESTY CLAUSE, PER FIXTURE PHASE. A count taken after the window was
        # destroyed reads zero as cleanly as it reads one, so a phase that did not sample a live
        # window has measured nothing and must say so before any figure of its own is believed.
        add("%s: the page counted renderers in a LIVE window" % name,
            bool(phase.get("sampled")) and (row.get("heldMs") or 0) > 0,
            "sampled=%s held=%sms asked=%sms %s" % (
                phase.get("sampled"), row.get("heldMs"), res.get("holdAskedMs"),
                phase.get("sampleWhy") or ""))

        add("%s: win_create was accepted" % name, w.get("created") == "ok",
            "win_create said %r" % w.get("created"))

        if control:
            add("%s: setRole was not attempted (control)" % name,
                "control" in str(w.get("roleSaid") or ""),
                "win_set ROLE said %r" % w.get("roleSaid"))
        else:
            add("%s: the kernel accepted WROLE_DESKTOP" % name, w.get("roleSaid") == "ok",
                "win_set ROLE said %r (errno %s)" % (w.get("roleSaid"), w.get("roleErrno")))

        surfacing = name != "role-only"
        if surfacing:
            add("%s: the kernel accepted win_surface" % name, w.get("surfaceSaid") == "ok",
                "win_surface said %r (errno %s)" % (w.get("surfaceSaid"), w.get("surfaceErrno")))
            add("%s: the kernel accepted a draw into it" % name, w.get("drew") == "ok",
                "win_draw said %r" % w.get("drew"))

        # ONE RENDERER IS `#surface`'s OWN STATED CONTRACT: "two renderers for one window's inside
        # is two places the same pixel can come from". It holds for all three worlds.
        add("%s leaves exactly one renderer" % name, sample.get("renderers") == 1,
            "renderers=%s  DOM canvas=%s icon-view=%s term=%s  host surface=%s icons=%s" % (
                sample.get("renderers"), sample.get("canvasNodes"), sample.get("iconViewNodes"),
                sample.get("termNodes"), sample.get("hostSaysSurface"),
                sample.get("hostSaysIcons")))

        # ...AND WHICH ONE SURVIVES IS A SECOND FACT, WITH A DIFFERENT RIGHT ANSWER PER WORLD.
        # A surfacing process asked to draw its own inside, so the canvas must be the survivor: a
        # body holding exactly one renderer that is NOT the canvas it drew into is a program whose
        # pixels went nowhere with nothing refused anywhere, which is worse than two renderers.
        # `role-only` is the opposite — no process asked for a surface, so the page's icon view is
        # the correct renderer and its ABSENCE would be the defect.
        if surfacing:
            add("%s's one renderer is the canvas the program asked for" % name,
                sample.get("renderers") == 1 and sample.get("canvasNodes") == 1
                and sample.get("iconViewNodes") == 0,
                "canvas=%s icon-view=%s" % (
                    sample.get("canvasNodes"), sample.get("iconViewNodes")))
        else:
            # THE REGRESSION GUARD, and the control's one subject. `src/bin/desktop.mjs` never
            # surfaces, so this is the shape it has today: teaching `#role` to leave a live
            # surface alone must not stop it building an icon view when there is none.
            add("%s's one renderer is the icon view the page owes it" % name,
                sample.get("renderers") == 1 and sample.get("iconViewNodes") == 1
                and sample.get("canvasNodes") == 0,
                "canvas=%s icon-view=%s term=%s" % (
                    sample.get("canvasNodes"), sample.get("iconViewNodes"),
                    sample.get("termNodes")))

        if not control:
            add("%s: the role really took on the frame" % name,
                int(sample.get("role") or 0) == WROLE_DESKTOP,
                "the host records role=%s" % sample.get("role"))

        # THE UNIT QUESTION, READ OFF THE KERNEL AND NOT OFF THE PROGRAM. It decides what the role
        # half of `src/bin/files.mjs` may read, and it is the error that cost M16 a milestone:
        # `clientW`/`clientH` are DEVICE px and `cols`/`rows` are CELLS. The kernel's -1 means it
        # never pushed a client box at all, which a program could not distinguish from a record it
        # was simply never handed.
        if surfacing:
            add("%s: the kernel pushed a client box to this window" % name,
                (kw.get("clientW") or -1) > 0 and (kw.get("clientH") or -1) > 0,
                "kernel records clientW/clientH = %s x %s (cols/rows = %s x %s)" % (
                    kw.get("clientW"), kw.get("clientH"), kw.get("cols"), kw.get("rows")))
            add("%s: the kernel holds a surface for this window" % name,
                bool(kw.get("surface")),
                "kernel records surface = %s" % json.dumps(kw.get("surface")))

    return out


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--control-no-role", action="store_true",
                    help="the program never calls setRole, so no window is a desktop. The "
                         "`role-only` world then keeps its TEXT widget and the icon-view clause "
                         "MUST fall, which is what couples that clause to the ROLE. RESCOPED: its "
                         "first subject was the renderer COUNT, which went green in the plain run "
                         "once the winhost fix landed, so the control stopped discriminating.")
    ap.add_argument("--prove-failure", action="store_true",
                    help="run the PLAIN world and apply the CONTROL'S gate to it. The role IS set "
                         "there, so the icon view exists and the gate MUST fire — exits 0 when it "
                         "did, because a gate nobody has seen fail is a gate nobody has checked.")
    ap.add_argument("--headed", action="store_true", help="show the browser")
    args = ap.parse_args(argv[1:])

    os.chdir(REPO)
    httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    query = "?control=no-role" if args.control_no_role else ""
    url = "http://127.0.0.1:%d%s%s" % (port, DOC, query)
    print("m25 desktop-role probe  %s" % url, file=sys.stderr)

    try:
        with cdp.Browser(headless=not args.headed) as browser:
            page = browser.page()
            page.navigate(url, timeout=60)
            deadline = time.time() + 180
            state = ""
            while time.time() < deadline:
                state = page.evaluate(
                    "(() => { const s = globalThis.M25ROLE && globalThis.M25ROLE.state; "
                    "return (s === 'done' || s === 'aborted' || s === 'error') ? s : '' })()")
                if state:
                    break
                time.sleep(0.25)
            if state != "done":
                why = page.evaluate("String((globalThis.M25ROLE && globalThis.M25ROLE.why) || '')")
                # NAMED, never swallowed: a probe that could not reach its subject must say so
                # rather than print an empty result that reads as a clean run.
                print(json.dumps({"ok": False, "state": state or "timeout", "why": why}, indent=2))
                return 3
            # The ERRORS AND FAULTS come out with the results and not separately: a run whose
            # program died has figures that mean nothing, and the reason must travel beside them.
            got = page.evaluate(
                "JSON.stringify(Object.assign({}, globalThis.M25ROLE.results, {"
                " errors: globalThis.M25ROLE.errors || [], faults: globalThis.M25ROLE.faults || [],"
                " why: String(globalThis.M25ROLE.why || '') }))")
            log = page.evaluate("document.getElementById('log').textContent")
    except cdp.CDPError as error:
        print(json.dumps({"ok": False, "state": "no-browser", "why": str(error)}, indent=2))
        return 3
    finally:
        httpd.shutdown()
        httpd.server_close()

    res = json.loads(got)
    print(log)

    # THE PROCESS'S OWN FATE, PRINTED BEFORE ANY CLAUSE IS SCORED. A faulted program returns a row
    # with no `worlds` in it, and every clause then reads `None` — which looks like nineteen
    # independent failures instead of one crash. An error path must name what failed (CLAUDE.md),
    # so the raw row and the kernel's faults go out whenever the account is missing.
    for phase in res.get("phases") or []:
        if (phase.get("row") or {}).get("world"):
            continue
        print("")
        print("  PHASE %r RETURNED NO ACCOUNT. Its own report, verbatim:" % phase.get("order"))
        print("    row    %s" % json.dumps(phase.get("row")))
        print("    errors %s" % json.dumps(res.get("errors") or []))
        print("    faults %s" % json.dumps(res.get("faults") or []))
        print("  Its clauses below read None for that one reason. Fix the program first.")

    scored = clauses(res)
    print("")
    ok_n = sum(1 for _, ok, _ in scored if ok)
    for tag, ok, why in scored:
        mark = "ok  " if ok else "RED "
        note = ""
        if not ok and tag in EXPECTED_RED:
            mark = "red*"
            note = "   <- EXPECTED: " + EXPECTED_RED[tag]
        print("  %s %-62s %s%s" % (mark, tag, why, note))
    print("")
    print("  %d of %d green; red* is a clause EXPECTED_RED declares, with its address" % (
        ok_n, len(scored)))

    reds = [t for t, ok, _ in scored if not ok]
    surprises = [t for t in reds if t not in EXPECTED_RED]
    stale = [t for t in EXPECTED_RED if t not in reds]

    # THE CONTROL'S GATE, AND M25 TOOK ITS SUBJECT AWAY. It read `role-only's one renderer is the
    # icon view the page owes it`: with no role, `#role` never ran, no `IconView` was built and the
    # renderer count stayed 1 — which showed the second renderer was produced by the ROLE and by
    # nothing else, an inversion no amount of re-reading the source could establish.
    #
    # THE PAGE-SIDE RENDERER IS DELETED (D43), so that clause is not in this run at all and the
    # question it asked is now answered by the architecture rather than by a measurement: a role no
    # longer decides what is inside a window, the PROCESS does. With `setRole` never called the
    # fixture still surfaces, still has exactly one renderer, and NOTHING falls — so this control
    # discriminates nothing and cannot be repaired by re-pointing it at another clause of the same
    # kind.
    #
    # IT REFUSES RATHER THAN REPORTING, which is the only honest thing left for it to do. Both gates
    # below tested `subject in reds`, and a clause that is ABSENT is not red: `--control-no-role`
    # printed CONTROL FAILED and `--prove-failure` printed PROOF SUCCEEDED, both over a subject that
    # does not exist. A gate claiming success over a missing subject is the worst outcome available
    # (CLAUDE.md, harness honesty).
    #
    # WHAT WOULD REPLACE IT is a control over what IS still role-coupled and reader-visible: a
    # window that never took `WROLE_DESKTOP` does NOT fill the work area, because `Win.boxForState`
    # returns it for that role alone. That is a different question from the one this control asked
    # and choosing it is not this probe's to decide on its own — see `MILESTONES.md` §M25.
    subject = "role-only's one renderer is the icon view the page owes it"
    if args.prove_failure or args.control_no_role:
        if subject not in [name for name, _, _ in scored]:
            print("THIS CONTROL HAS NO SUBJECT ANY MORE and is refusing rather than scoring: %r "
                  "is not a clause this probe records. M25 deleted the page-side renderer it was "
                  "about (docs/DECISIONS.md D43), so a window's inside is no longer a function of "
                  "its role and there is nothing for 'no role' to change. The plain run is the "
                  "measurement; this gate owes a new subject." % subject, file=sys.stderr)
            return 4
    count_reds = [t for t in [subject] if t in reds]

    if args.prove_failure:
        if count_reds:
            print("PROOF FAILED: the plain world has no icon view on a non-surfacing desktop "
                  "either, so the control's gate does not discriminate and its figures are void",
                  file=sys.stderr)
            return 4
        print("PROOF SUCCEEDED: the control's gate fired on the plain world — %r is green there "
              "where the gate demands it red" % subject, file=sys.stderr)
        return 0

    if args.control_no_role:
        if not count_reds:
            print("CONTROL FAILED: a window that never took the role still has an icon view, so "
                  "that clause is not coupled to the role and verifies nothing", file=sys.stderr)
            return 4
        print("CONTROL SUCCEEDED: with setRole never called the non-surfacing window holds its "
              "TERMINAL instead (measured canvas=0 icon-view=0 terminal=1), so the icon view in "
              "a plain run is what the ROLE converted that text window into. NOTE: this sentence "
              "read `renderers=0` until the selector was fixed — `.term` matched nothing, because "
              "the widget's class is `terminal` (src/wm/terminal.mjs:62), so the text renderer "
              "was invisible to the count and a body holding BOTH a terminal and a canvas would "
              "have scored one renderer and passed the clause this probe exists for.",
              file=sys.stderr)
        return 0

    if surprises:
        print("SURPRISE: %d red clause(s) not in EXPECTED_RED: %s" % (len(surprises), surprises),
              file=sys.stderr)
        return 1
    if stale:
        print("STALE ALLOWANCE: %d EXPECTED_RED row(s) are green now and must be DELETED: %s"
              % (len(stale), stale), file=sys.stderr)
        return 1
    if reds:
        print("MEASURED: %d declared defect(s) reproduced end to end. See EXPECTED_RED above for "
              "what owes each." % len(reds), file=sys.stderr)
        return 0
    print("ALL GREEN: a process holds WROLE_DESKTOP and its own surface, one renderer per window.",
          file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
