"""The m15 check, split out of check.py, which imports this module at its bottom."""

import time
from typing import List

from check import (
    Control, Env, M15_ARM_NO_GRACE, M15_BUTTONS, M15_CASES, M15_DOCUMENT, M15_LABELS, M15_PANEL,
    M15_READY, M15_SCREEN, M15_SHAPE, READ_M15, Root, _m15_type, _perform_gesture, check,
)


@check(
    name="m15",
    milestone="m15",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.NO_HOVER_GRACE,
              Control.MILESTONE_UNCHECKED),
    labels=M15_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M15_DOCUMENT,
    ready_expr=M15_READY,
    ready_what="globalThis.M14 reaching phase 'live' with a shell and a terminal on the page, or "
               "aborting (www/m14.html at its bare URL — the LIVE desktop, not ?proofs=1)",
    ready_timeout=300.0,
    refusal_expr="globalThis.M14 && globalThis.M14.state",
    refusal_want="aborted",
    note="THE REGISTRATION DEBT. M15 shipped with zero registered checks and no floor — "
         "`grep -ci m15 scripts/check.py` was 0 and `scripts/check_floors.json` had no m15 key — "
         "over about a thousand lines of `src/bin/`. `audit()` had no rule demanding that a "
         "milestone HAVE a check, which is how that happened, and rule 16 is that rule.\n"
         "WHAT IS ASSERTED HERE is what is assertable from the page M15 shipped into: the twelve "
         "core utilities at a REAL prompt, typed as real keys into the terminal widget and scored "
         "on what the shell printed, and the hover flyout's grace period (constraint 295). The "
         "cases are `bench/m14-shell/coreutils.py`'s, grouped one group per expectation so a "
         "failure names the program; every group carries its own negative half, which is that "
         "bench's rule — `mkdir` is checked by `ls` seeing the directory AND by `mkdir` on the "
         "same name failing by errno name.\n"
         "THE TEXT OP IS NOT ASSERTED HERE AND THAT IS DELIBERATE. M15's `DL_TEXT` is a display "
         "list, and the registered reading of one is `check_m16`'s row clause, where a page "
         "captures the batch the kernel announced and decodes it with `textOfOps`. A second "
         "reading here would be the same fact with two renderers.\n"
         "negative controls: --negative no-hover-grace closes the panel the instant the pointer "
         "leaves the button, which is the defect constraint 295 records — the flyout clauses must "
         "fail and the coreutils must hold. --negative milestone-unchecked runs `audit()`'s rule "
         "16 over a committed fixture table and must raise RegistryError before any phase starts. "
         "--negative no-isolation must come out BROKEN: no SAB, no kernel, no shell, no prompt.",
)
def check_m15(env: Env) -> None:
    got = env.read(READ_M15, M15_SHAPE)
    if got["state"] == "error":
        env.unmeasurable("www/m14.html reported state 'error': %s. Nothing below was measured."
                         % (got["why"] or "no reason given"))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m14.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no shell runs and there is no prompt to type at."
            % (got["why"] or "no reason given"))
    if got["phase"] != "live" or not got["terminal"]:
        env.unmeasurable("www/m14.html never reached its live desktop (phase=%r, terminal=%r)"
                         % (got["phase"], got["terminal"]))
    # THE PROMPT ARRIVES AFTER THE PAGE SAYS `live`. `live()` spawns `term` and prints its own
    # help, and the SHELL's first prompt crosses a pty afterwards — measured: the terminal's text
    # carried no `$` at the first read and carried one a moment later. Polled rather than settled
    # on, because a shell that never prompts is a product failure and must come out FAIL here
    # rather than BROKEN.
    deadline = time.monotonic() + 20.0
    while time.monotonic() < deadline:
        if "$" in (env.page.evaluate(M15_SCREEN) or ""):
            break
        time.sleep(0.2)
    got = env.read(READ_M15, M15_SHAPE)

    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    # THE DESKTOP IS A PROCESS'S AND THE PROMPT IS A SHELL'S, which is constraint 40 in the small:
    # the icons are text runs a `files --desktop` process DREW from the filesystem (M25, D43), the
    # shell has a button for the terminal, and a `$` arrived on the terminal before anything was
    # typed into it. The label is unchanged because the claim is: both halves of the shell are a
    # process's work and a reader can see each of them.
    env.expect_that("the desktop process published rows and the shell drew a prompt",
                    got["icons"] > 0 and got["buttons"] >= 1 and "$" in got["screen"],
                    {"icons": got["icons"], "buttons": got["buttons"],
                     "screenTail": got["screen"][-120:], "errors": got["errors"][:3]})

    # ---- THE TWELVE CORE UTILITIES, AT A REAL PROMPT ----------------------------------------
    # A REAL CLICK FIRST: the terminal widget reads keystrokes, and a widget that does not have
    # the focus is a widget nothing is typed into.
    at = got["terminal"]
    _perform_gesture(env.page, {"kind": "click", "at": at}, held=False)
    time.sleep(0.3)
    for label, cases in M15_CASES:
        missing: List[str] = []
        for cmd, musts, musnts in cases:
            out = _m15_type(env, cmd)
            for needle in musts:
                if needle not in out:
                    missing.append("%r did not print %r (got %r)"
                                   % (cmd, needle, " ".join(out.split())[:160]))
            for needle in musnts:
                if needle in out:
                    missing.append("%r printed %r and should not have (got %r)"
                                   % (cmd, needle, " ".join(out.split())[:160]))
        env.expect_that(label, not missing, "; ".join(missing[:3]))

    # ---- THE HOVER FLYOUT, AND THE GAP IT HAS TO SURVIVE (constraint 295) -------------------
    before_wins = env.page.evaluate("document.querySelectorAll('.window').length")
    _m15_type(env, "winopen -n 2 -c 600000 &")
    env.settle("document.querySelectorAll('.window').length >= %d" % (before_wins + 2),
               timeout=20.0, what="two more windows from `winopen -n 2`")
    # The band is rebuilt when a window appears, so the buttons are read AFTER the spawn — and so
    # is the control armed, for the same reason (constraint 295's own second half).
    buttons = env.page.evaluate(M15_BUTTONS) or []
    group = max(buttons, key=lambda b: b["wins"]) if buttons else None
    env.expect_that("two windows of one program are one taskbar group",
                    bool(group) and group["wins"] >= 2, {"buttons": buttons})
    # THE WORLD, READ BACK. `--negative no-hover-grace` is applied through the page's own
    # published shell handle, so the run has to say how many buttons it really rewired: a control
    # that rewired nothing would otherwise read as a pass.
    asked = "no_hover_grace=1" in env.document
    armed = env.page.evaluate(M15_ARM_NO_GRACE) if asked else 0
    env.expect_that("the hover-grace world is the one the run asked for",
                    (armed >= 1) if asked else (armed == 0),
                    {"askedFor": asked, "buttonsRewired": armed, "document": env.document})

    panel = {"open": False, "kind": "", "thumbs": []}
    if group:
        _perform_gesture(env.page, {"kind": "hover", "at": {"x": group["cx"], "y": group["cy"]}},
                         held=False)
        deadline = time.monotonic() + 6.0
        while time.monotonic() < deadline:
            panel = env.page.evaluate(M15_PANEL) or panel
            if panel["open"] and panel["kind"] == "thumbs" and panel["thumbs"]:
                break
            time.sleep(0.2)
    env.expect_that("hovering it opens a thumbnail panel",
                    panel["open"] and panel["kind"] == "thumbs" and len(panel["thumbs"]) >= 2,
                    {"panel": panel})

    after = {"open": False, "kind": "", "thumbs": []}
    want = panel["thumbs"][-1] if panel["thumbs"] else None
    if group and want:
        # THROUGH THE GAP: the panel sits `TASKBAR_H + 6` px above the bar, so this point is over
        # NEITHER element. `pointerleave` on the button fires here, and before constraint 295 that
        # closed the panel every time.
        gap_y = (group["cy"] + want["cy"]) // 2
        _perform_gesture(env.page, {"kind": "move", "at": {"x": group["cx"], "y": gap_y}},
                         held=False)
        time.sleep(0.3)
        _perform_gesture(env.page, {"kind": "move", "at": {"x": want["cx"], "y": want["cy"]}},
                         held=False)
        time.sleep(0.5)
        after = env.page.evaluate(M15_PANEL) or after
    env.expect_that("the panel survives the pointer crossing the gap to it",
                    after["open"] and after["kind"] == "thumbs",
                    {"before": panel, "after": after, "crossedTo": want})
    mine = next((t for t in after["thumbs"] if want and t["win"] == want["win"]), None)
    # A PANEL IN THE DOM AND A PANEL A HAND CAN USE ARE DIFFERENT CLAIMS: the hit test at the
    # thumbnail's own centre is the second one.
    env.expect_that("and the thumbnail is what the hit test finds at its own centre",
                    bool(mine) and mine["reachable"] is True,
                    {"thumb": mine, "after": after})

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m14.html", env.served_matches_disk(env.document),
                    "the m14.html served does not match www/m14.html on disk")
