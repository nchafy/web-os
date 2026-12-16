"""The m20 check, split out of check.py, which imports this module at its bottom."""

from typing import Any, Dict, Tuple

from check import (
    Control, Env, M20_DOCUMENT, M20_GESTURES, M20_GESTURES_IN_SURFACE, M20_LABELS, M20_READY,
    M20_SHAPE, M20_TIMEOUT, READ_M20, Root, VIEWPORT_SCALE, _M20_PROOFS, _page_blame, check,
    drive_gestures,
)


# m20. A menu a process raises, and the six mutating verbs.


def _m20_record(env: Env, got: Dict[str, Any], proof: str,
                table: Tuple[Tuple[str, str, Tuple[str, ...]], ...]) -> None:
    """One expectation per clause the page publishes for one proof.

    ONE PER CLAUSE AND NOT ONE PER PROOF, because two of the four controls name SINGLE clauses
    inside a proof: `no-menu-guard` must turn the `defaultPrevented` reading of proof 1 and
    nothing else, and `silent-dismiss` must turn two of proof 3's nine and leave `Esc dismissed
    the menu` standing. A check recording "proof 1 passed" could not tell a refused browser menu
    from a `win_menu` that reached the kernel, and a control satisfied by any failure verifies
    nothing.

    A NOT-DRIVEN PROOF SCORES EVERY ONE OF ITS CLAUSES RED, deliberately, and the alternative was
    worse. `menu-in-surface` is the one world where the drive stops early — the page says so with
    the reason — and the three proofs below it come back null. Recording nothing for them would
    leave 34 labels unrecorded, which `score` reports against every control's derived `held` set:
    a label a run did not record cannot be said to have held. So they are recorded as failures and
    named one by one in `_MENU_IN_SURFACE_FAILS`, which is what keeps that control a NAMED subset
    rather than "whatever it happened to reach".
    """
    evidence = (got[proof] or {}).get("evidence") or {}
    for label, clause, keys in table:
        env.expect_that(label, evidence.get(clause) is True,
                        {"proof": proof, "clause": clause,
                         "notDriven": got["notDriven"], "short": got["short"],
                         **{key: evidence.get(key) for key in keys}})


@check(
    name="m20",
    milestone="m20",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.NO_MENU_GUARD, Control.SILENT_DISMISS,
              Control.MENU_IN_SURFACE, Control.PASTE_CLOBBERS),
    labels=M20_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M20_DOCUMENT,
    ready_expr=M20_READY,
    ready_what="globalThis.M20 reaching done/aborted/error, or asking for its first gesture "
               "(www/m20.html?proofs=1)",
    ready_timeout=420.0,
    refusal_expr="globalThis.M20 && globalThis.M20.state",
    refusal_want="aborted",
    note="A MENU A PROCESS RAISES, AND THE SIX MUTATING VERBS — five driven proofs over one "
         "`files` window plus a second one opened on a READ-ONLY MOUNT, and the first check in "
         "this suite whose subject is a popup the SHELL draws from rows a PROCESS published. "
         "`win_menu` is syscall 60; `WITEM_CONTEXT` is the seventh item flag; a dismissal is a "
         "NEGATIVE INDEX, which is why `itemAt` exists beside `pointerAt` (docs/PLAN-SHELL.md "
         "§M20).\n"
         "NO NEW GESTURE KIND WAS OWED, unlike M17's `wheel`. The page asks for `rightclick`, "
         "`click`, `dblclick`, `key` (Escape, Backspace, Enter — all three in `scripts/cdp.py`'s "
         "`KEYS`) and `type`, and `_perform_gesture` already performs all five. `rightclick` "
         "picks the SECONDARY button there, which `the right press carried the secondary button` "
         "is the clause for: constraint 279's own recorded defect was a driver sending a LEFT "
         "button for a gesture named `rightclick`, and the jump-list proof found a window list on "
         "screen with the shell's counter reading 0.\n"
         "EVERY VERB IS ASSERTED ON THE FILESYSTEM AND NEVER ON THE DRAWING, which is the plan's "
         "own wording. Nineteen `ls`/`stat`/`wc`/`grep` processes answer in RESULT ROWS, because "
         "the page holds no fd and makes no syscall — and the rename's reading is `st_ino` before "
         "and after with the old name gone beside it, since equal names alone are satisfied by a "
         "copy-and-delete. The paste's byte equality is three readings and an arithmetic: a file "
         "of MARKER.length + 1 bytes whose every line matches MARKER and which has exactly one "
         "line IS `MARKER\\n`, and the same three readings over a DIFFERENT file are what show "
         "the comparison capable of failing.\n"
         "EACH REFUSAL'S ERRNO IS A SEPARATE EXPECTATION, and the kernel answers four different "
         "ones: EEXIST from a rename onto an occupied name (the PROGRAM's `lstat`, because "
         "`rename(2)` replaces its destination by contract), EEXIST from a paste onto one (the "
         "KERNEL's `O_EXCL`, which is why `paste-clobbers` moves one and not the other), "
         "ENOTEMPTY from `rmdir` on a folder with a child, EROFS from a verb on `/usr/share` — "
         "and a FOURTH refusal that is the program's OWN and carries no errno key at all, read as "
         "`'errno' in entry` and not as a truthy test. A single 'it refused' passes for a "
         "filesystem that refused for the wrong reason: M3's `truncate` answered ENOENT where it "
         "owed EROFS.\n"
         "THE PROOFS PATH STAGES A TASKBAR, which M19's did not, and it is not scenery: "
         "`WinHost.#menu` hands its rows to `this.shell.openContextMenu`, and a host with no "
         "shell reports the DISMISSAL and counts `menusUnrendered`. So the shell is the renderer "
         "under test, and `and no menu went unrendered` is the clause that says a page without "
         "one would have been measuring a world in which no menu is ever drawn.\n"
         "ALL FOUR CONTROLS ARE QUERY PARAMETERS AND NONE IS A SERVED-BYTES FIXTURE. Two are "
         "`src/bin/files.mjs`'s argv flags and two are `src/wm/winhost.mjs`'s `hostControls`, set "
         "through that module's own `setHostControls` — so every world is re-runnable from the "
         "command line with no source edit. `controlsInForce` is read BACK, because those two "
         "host keys are MODULE state and a control a check believed was on and was not is a green "
         "run over an unmodified world.\n"
         "negative controls: --negative no-menu-guard drops the `preventDefault`, so the browser "
         "keeps its own menu over a process's pixels and the `defaultPrevented` clause goes red "
         "ALONE — every verb still runs, which is what makes M16/R8's defect invisible to a check "
         "that only counts raises. --negative silent-dismiss swallows the report and turns TWO: "
         "the report down to the program, and the menu the kernel is left holding; `Esc dismissed "
         "the menu` HOLDS, and the gap between the shell's gesture count and the host's report IS "
         "the control. --negative menu-in-surface makes the PROGRAM paint the popup, which "
         "`overflow: hidden` clips — proof 2 goes entirely, proof 1's raise clauses with it, and "
         "the drive DECLARES its own stopping point because a popup a process paints has no hit "
         "test and `scripts/cdp.py` has no key code for F2, Delete or a Ctrl chord; running the "
         "whole sequence there turned every clause, which verifies nothing. --negative "
         "paste-clobbers lets a paste replace an occupied name and turns the kernel's EEXIST, "
         "what the refused paste left, and the refusal count; it is the PAGE's own control rather "
         "than the plan's, and it turned nothing until the run drove a SECOND paste into `sub`. "
         "--negative no-isolation must come out BROKEN: no SAB, no kernel, no filesystem, so not "
         "even the fixture tree exists.\n"
         "MEASURED SUBSETS, one run each at dpr 2: 2 red / 59 intact for no-menu-guard, 3 / 58 "
         "for silent-dismiss, 4 / 57 for paste-clobbers, and 46 / 15 for menu-in-surface — the "
         "last is large because that world removes the gesture every proof below it is driven by, "
         "and its 46 are named one by one in the declaration.",
)
def check_m20(env: Env) -> None:
    performed = drive_gestures(env, "M20", timeout=M20_TIMEOUT)
    got = env.read(READ_M20, M20_SHAPE)
    if got["state"] == "error":
        env.unmeasurable(
            "www/m20.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured.%s" % (got["why"] or "no reason given", _page_blame(got)))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m20.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no process runs, no window is framed, no filesystem is mounted "
            "and the nine-row tree the five proofs mutate is never built.%s"
            % (got["why"] or "no reason given", _page_blame(got)))
    if got["state"] != "done":
        env.unmeasurable("www/m20.html never reached a terminal state (state=%r, phase=%r)%s"
                         % (got["state"], got["phase"], _page_blame(got)))

    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    env.expect_that("the kernel raised no error", not got["errors"],
                    {"errors": got["errors"][:4]})
    # THE FIXTURE IS BUILT BY REAL PROGRAMS — `rm -r`, two `mkdir -p`, two `touch`, two `echo`
    # through a shell redirection — and read back by nineteen more. A process that faulted during
    # its own init reads downstream as "a pid appeared", because `/proc` carries the row either way
    # until it is reaped. A swallowed failure is a defect (CLAUDE.md, harness honesty).
    env.expect_that("no process faulted", not got["faults"],
                    {"faults": got["faults"][:4]})
    # THE RATIO, because every aim on this page is a VIEWPORT point computed from a CSS-px
    # rectangle, and proof 1's `theMenuOpenedUnderThePointer` is a four-conversion round trip
    # through SURFACE px and back. A figure labelled with a ratio it was not taken at is what cost
    # M11, M12 and M16 a milestone each (constraints 264, 297).
    env.expect_that("the page rendered at the ratio the run asked for",
                    abs(float(got["dpr"]) - VIEWPORT_SCALE) < 1e-6,
                    {"devicePixelRatio": got["dpr"], "viewportScale": VIEWPORT_SCALE})
    # AND IT WAS REALLY DRIVEN, TO THE EXACT COUNT. Every right press, popup click, key and typed
    # name below is input this driver dispatched; a page that finished without asking would have
    # measured a listing nobody touched and still produced row names.
    #
    # TWO CONSTANTS AND NOT A FLOOR. `menu-in-surface` is the one world where the drive declares
    # its own stopping point, and a `>=` here would be green for a drive that died at gesture 4 —
    # which is the failure that world is otherwise indistinguishable from.
    want = (M20_GESTURES_IN_SURFACE if "menu_in_surface=1" in env.document else M20_GESTURES)
    env.expect_that("the page was really driven",
                    performed == want and got["gestures"] == performed,
                    {"performed": performed, "want": want,
                     "pageLogged": got["gestures"], "phase": got["phase"],
                     "notDriven": got["notDriven"], "short": got["short"]})
    # AND THE WORLD IS THE ONE ASKED FOR, from BOTH sides. The two program flags travel on argv
    # into a process and nothing page-side holds them, so they are checked against the DOCUMENT;
    # the two HOST keys are module state in src/wm/winhost.mjs, so `controlsInForce` is the host's
    # own report of what it is actually running under and is checked against the same document.
    # `host.report().controls` also carries M16's and M17's three keys, and those must be entirely
    # off: a page-side switch another page in this realm left holding is a world nobody asked for.
    cfg = got["cfg"] or {}
    live = got["controls"] or {}
    asked_menu_guard = "no_menu_guard=1" in env.document
    asked_silent = "silent_dismiss=1" in env.document
    env.expect_that(
        "the controls the page reports are the ones asked for",
        bool(live) and bool(cfg.get("proofs"))
        and bool(live.get("noMenuGuard")) == asked_menu_guard
        and bool(live.get("silentDismiss")) == asked_silent
        and not [key for key, value in live.items()
                 if value and key not in ("noMenuGuard", "silentDismiss")]
        and bool(cfg.get("noMenuGuard")) == asked_menu_guard
        and bool(cfg.get("silentDismiss")) == asked_silent
        and bool(cfg.get("menuInSurface")) == ("menu_in_surface=1" in env.document)
        and bool(cfg.get("pasteClobbers")) == ("paste_clobbers=1" in env.document),
        {"asked": cfg, "inForce": live, "document": env.document, "tree": got["tree"]})

    for proof, table in _M20_PROOFS:
        _m20_record(env, got, proof, table)

    # THE PAGE'S OWN NOTES RIDE THIS FAILURE, M18's and M19's precedent: a diagnosis that names the
    # one fact explaining several red clauses at once, with the address, is cheaper than a reader
    # rediscovering it from five separate evidence blocks. The verdict is the EXACT string, so the
    # `; not driven: ...` suffix `menu-in-surface` adds is a failure here rather than a pass with a
    # footnote — a proof nobody drove is not a proof that held.
    env.expect_that("the page's own verdict is ok", got["verdict"] == "ok",
                    {"verdict": got["verdict"], "notDriven": got["notDriven"],
                     "notes": got["notes"]})

    # AN ARTIFACT AND NOT AN ASSERTION. An inert popup and a working one are the same picture, and
    # a menu drawn by the process and one drawn by the shell differ by a clipped edge — every
    # clause above reads a rectangle, a counter or a process's result row rather than this PNG
    # (constraint 40).
    env.shoot("m20-menu")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m20.html", env.served_matches_disk(env.document),
                    "the m20.html served does not match www/m20.html on disk")
