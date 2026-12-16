"""The m9 check, split out of check.py, which imports this module at its bottom."""

import json

from check import (
    Control, Env, M9_DOCUMENT, M9_DONE, M9_LABELS, M9_READY, M9_SHAPE, READ_M9, Root, check,
    mouse_drag,
)


@check(
    name="m9",
    milestone="m9",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.NO_OWNER_CHAIN, Control.NO_MODAL),
    labels=M9_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M9_DOCUMENT,
    ready_expr=M9_READY,
    ready_what="globalThis.M9 reaching done/aborted/error, or phase 'await-click' (www/m9.html)",
    # 5 s measured over three fresh kernels. The bound is generous for the reason M5's is: a
    # program parked in `poll` raises no error, so a wedge must end as a BROKEN check carrying the
    # page's own state rather than as a suite that never returns.
    ready_timeout=300.0,
    refusal_expr="globalThis.M9 && globalThis.M9.state",
    refusal_want="aborted",
    note="AN OWNED WINDOW IS TWO THINGS AT ONCE, and M9's own plan had only one of them. "
         "`modal in {none, window, app, system}` describes the SCOPE - which windows are affected "
         "- and SerenityOS's enforced `WindowMode` describes the BEHAVIOUR: `Modeless`, "
         "`Passive`, `RenderAbove`, `Blocking`. `MILESTONES.md`'s ordering correction says an "
         "owned window needs both, and a tooltip and a save dialog are the proof: both are 'owned "
         "by that window' and nothing else about them is the same.\n"
         "THE KERNEL OWNS THE STACK, which is the structural half of this milestone. A page that "
         "owned the order could be asked to put a window above the modal that blocks it, and "
         "would - it has no way to know better. So `win_raise` is a syscall, the kernel computes "
         "the blocker by walking the owner chain, and `win-stack` carries the WHOLE order to the "
         "page rather than a 'raise this one' instruction (constraint 226, `docs/DECISIONS.md` "
         "D32).\n"
         "THE CLICK IS REAL, through `Input.dispatchMouseEvent` at coordinates the page publishes "
         "from the frame's own rectangle: the frame is positioned by the clamp, so nothing outside "
         "the page knows where its title bar is.\n"
         "AND THE SUPPRESSION IS WHAT MAKES A MODAL A MODAL. Typing into the blocked editor must "
         "change nothing on its screen, the kernel's `suppressed` counter must move, and nothing "
         "may be left queued - the order on its own would pass for a window that is merely "
         "underneath. A resize, a close request and a destroy notice are NOT suppressed, because "
         "a window that missed them would be wrong about the world once the modal went away.\n"
         "THE CLOSE IS A REQUEST. The X posts WEV_CLOSE and nothing else; the editor opens a "
         "dialog, Esc refuses the close, the editor is editable again, and answering destroys both "
         "through M7's cascade. A process that ignores the request is not a trap and needs nothing "
         "new: the event sits uncollected, so the not-responding detector greys the caption at "
         "1,000 ms and offers End Process at 5,000.\n"
         "negative control: --negative no-owner-chain raises a window without the dialogs that "
         "ride with it - `PLAN.md` §5's own words, 'the dialog must fall behind'. --negative "
         "no-modal makes nothing blocking: the raise is granted, the keys arrive, and the whole "
         "close contract must still hold. --negative no-isolation must come out BROKEN: no SAB, "
         "so no kernel and no windows.",
)
def check_m9(env: Env) -> None:
    # ---- send the real click, then wait for the page to finish ----------------------------
    phase = env.page.evaluate("globalThis.M9 && globalThis.M9.phase")
    state = env.page.evaluate(M9_DONE)
    if not phase and not state:
        env.unmeasurable(
            "www/m9.html satisfied its ready expression and then reported neither a phase nor a "
            "terminal state, so no click was sent and nothing below was measured")
    if phase == "await-click":
        where = env.page.evaluate("JSON.stringify(globalThis.M9.click || null)")
        if not where or where == "null":
            env.unmeasurable(
                "www/m9.html asked for a click on the buried window and published no coordinates, "
                "so there was nowhere to send one")
        at = json.loads(where)
        # DECLARED BEFORE THE CLICK. The page cannot otherwise tell this check's click from a
        # person's - both are trusted - and it would report a hand-driven session as a failed one.
        env.page.evaluate("globalThis.M9.driver = 'check'")
        env.page.call("Input.dispatchMouseEvent", type="mousePressed", x=at["x"], y=at["y"],
                      button="left", buttons=1, clickCount=1)
        env.page.call("Input.dispatchMouseEvent", type="mouseReleased", x=at["x"], y=at["y"],
                      button="left", buttons=0, clickCount=1)
        # ---- THE SECOND GESTURE: a REAL DRAG on a window a modal is blocking --------------
        #
        # A drag and an arrow-key move are handled page-side from end to end, so the kernel's
        # suppression covered the client area and not the frame: the editor could be dragged around
        # under its own dialog. `#startDrag` calls `setPointerCapture`, so a pointer id the page
        # invented is not a path a person takes - hence a real mouse, from here.
        env.settle("globalThis.M9 && (globalThis.M9.phase === 'await-drag'"
                   " || globalThis.M9.state === 'done' ? 1 : 0)",
                   timeout=120.0, what="www/m9.html reaching the await-drag phase")
        where = env.page.evaluate("JSON.stringify(globalThis.M9.drag || null)")
        if not where or where == "null":
            env.unmeasurable(
                "www/m9.html asked for a drag on the blocked window and published no coordinates")
        d = json.loads(where)
        env.page.evaluate("globalThis.M9.driver2 = 'check'")
        mouse_drag(env.page, {"x": d["x"], "y": d["y"]},
                   {"x": d["x"] + d["dx"], "y": d["y"] + d["dy"]})
        env.page.evaluate("globalThis.M9.dragDone = true")
        env.settle(M9_DONE, timeout=240.0,
                   what="globalThis.M9.state reaching done after the click and drag were sent")

    got = env.read(READ_M9, M9_SHAPE)

    if got["state"] == "error":
        env.unmeasurable(
            "www/m9.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured." % (got["why"] or "no reason given"))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m9.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no process runs and no window is created - and a modal with no "
            "windows is nothing." % (got["why"] or "no reason given"))
    if got["state"] != "done":
        env.unmeasurable("www/m9.html never reached a terminal state (state=%r)" % got["state"])

    sections = ("stacking", "suppress", "refuse", "scope")
    env.expect_that(
        "cell reported",
        all(got[name] is not None for name in sections),
        "sections absent: %s" % ", ".join(n for n in sections if got[n] is None))

    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    env.expect_that("the kernel raised no error", not got["errors"],
                    "kernel errors: %s" % "; ".join(got["errors"][:4]))

    def ev(name):
        return (got[name] or {}).get("evidence") or {}

    def section_ok(name):
        row = got[name]
        return bool(row and row.get("ok"))

    cfg = got["cfg"] or {}

    # ---- PROOF 1: the dialog stays on top and the owner cannot be raised over it ----------
    a = ev("stacking")
    modal = a.get("modal") or {}
    stack = a.get("stack") or []
    after = a.get("stackAfter") or []
    z = a.get("z") or {}
    blocked = a.get("lastBlocked") or {}
    env.expect_that("stacking ok", section_ok("stacking"), a)
    # THE CHAIN, MEASURED WHILE NOTHING IS BLOCKING, and the CONTROL is what forced this clause to
    # exist: with the modal already up a raise of the editor is REFUSED, so removing the owner
    # chain changed nothing and `--negative no-owner-chain` came out GREEN against a check that
    # claimed to be about the chain. A palette is RENDER_ABOVE and blocks nothing, so the raise is
    # granted and the rider is the whole of what is asserted.
    pal = a.get("paletteMode") or {}
    env.expect_that("raising the owner brings its RENDER_ABOVE palette with it",
                    a.get("rodeMs", -1) >= 0
                    and pal.get("mode") == cfg.get("WMODE_RENDER_ABOVE")
                    and pal.get("scope") == cfg.get("WMODAL_NONE"),
                    {"rodeMs": a.get("rodeMs"), "stack": a.get("stackWithPalette"),
                     "palette": pal})
    # THE COUNT IS COMPARED AGAINST THE COUNT BEFORE, not against a literal: a 4 written here
    # went stale the moment this proof opened one more window, and a stale literal reports as a
    # defect rather than as an edit.
    env.expect_that("the X asked instead of acting, and the dialog appeared",
                    a.get("dialogMs", -1) >= 0
                    and a.get("framesWithDialog") == (a.get("framesBeforeDialog") or 0) + 1,
                    {"dialogMs": a.get("dialogMs"), "frames": a.get("framesWithDialog"),
                     "before": a.get("framesBeforeDialog")})
    # THE TWO AXES, read out of the kernel's own report and compared against the numbers the page
    # imported from `src/abi.mjs` - a value written here as well would be one fact in two places.
    env.expect_that("the dialog is BLOCKING at window scope",
                    modal.get("mode") == cfg.get("WMODE_BLOCKING")
                    and modal.get("scope") == cfg.get("WMODAL_WINDOW"),
                    {"modal": modal, "cfg": cfg})
    withDialog = a.get("stackWithDialog") or []
    env.expect_that("and it sits above the window that owns it",
                    withDialog and withDialog[-1] == a.get("dialogWin"),
                    {"stack": withDialog, "dialog": a.get("dialogWin")})
    # AND THE PAGE RENDERED IT. The kernel's order is the authority and the DOM is what the page
    # did with it; an inert frame and a working one are the same picture (constraint 40).
    env.expect_that("which the page rendered, so a reader sees it too",
                    (z.get(str(a.get("dialogWin"))) or 0) > (z.get(str(a.get("editorWin"))) or 0),
                    {"zIndex": z, "dialog": a.get("dialogWin"), "editor": a.get("editorWin")})
    # THE SPOT IS ON THE OWNER, BY HIT TEST. Without it the clause below is a statement about
    # whatever frame happened to be under a fixed fraction of the caption's width — which is how it
    # failed: moving a program's default corner (constraint 289) put another frame there and the
    # refusal clause went red against a kernel that was working.
    env.expect_that("the click point is on the owner and nothing else",
                    a.get("clickHitsOwner") is True,
                    {"at": a.get("clickAt"), "under": a.get("clickUnder")})
    env.expect_that("a REAL click on the owner was refused by the kernel",
                    a.get("drivenBy") == "check" and a.get("refusedMs", -1) >= 0,
                    {"drivenBy": a.get("drivenBy"), "refusedMs": a.get("refusedMs"),
                     "under": a.get("clickUnder")})
    env.expect_that("and the blocker it named is the dialog",
                    blocked.get("by") == a.get("dialogWin")
                    and blocked.get("win") == a.get("editorWin"),
                    {"blocked": blocked, "dialog": a.get("dialogWin")})
    # THE WHOLE ORDER, ELEMENT BY ELEMENT. Checking only the top passed whether the raise was
    # refused or granted — the dialog is BLOCKING, so it rides up with its owner either way and
    # ends on top regardless, and `--negative no-modal` found that by holding when it should have
    # moved. A refused raise changes NOTHING.
    env.expect_that("so the order did not change at all", after == stack,
                    {"before": stack, "after": after})
    # AND THE SCOPE IS NOT A LIE: a window-modal dialog affects its OWNER. If an unrelated
    # process's window were refused too, every clause above would still pass.
    env.expect_that("while an unrelated process's window still raises",
                    a.get("strangerRaisedMs", -1) >= 0
                    and (a.get("stackEnd") or [None])[-1] == a.get("strangerWin"),
                    {"stackEnd": a.get("stackEnd"), "stranger": a.get("strangerWin")})
    # A WINDOW CREATED AFTER A CLICK IS ON TOP OF IT, in the kernel AND on the screen. `create`
    # grew the kernel's stack and posted no order, so the kernel was right and the page never
    # heard: a window that had been raised carried a `z-index` and a window created afterwards
    # carried none, and the new one painted BEHIND it (constraint 230).
    zlate = a.get("zWithLate") or {}
    env.expect_that("a window created after a raise goes on top",
                    a.get("lateMs", -1) >= 0
                    and (a.get("stackWithLate") or [None])[-1] == a.get("lateWin"),
                    {"stack": a.get("stackWithLate"), "late": a.get("lateWin")})
    env.expect_that("and the page rendered it above the window that was clicked",
                    (zlate.get(str(a.get("lateWin"))) or 0)
                    > (zlate.get(str(a.get("strangerWin"))) or 0)
                    and a.get("lateDepth") == len(a.get("stackWithLate") or []) - 1,
                    {"zIndex": zlate, "late": a.get("lateWin"),
                     "depth": a.get("lateDepth"), "stack": a.get("stackWithLate")})

    # ---- PROOF 2: input to a blocked window is suppressed ---------------------------------
    b = ev("suppress")
    env.expect_that("suppress ok", section_ok("suppress"), b)
    env.expect_that("typing into the blocked window changed nothing on its screen",
                    b.get("screenUnchanged") is True,
                    {"before": b.get("before"), "after": b.get("after")})
    # THE KERNEL'S OWN COUNTER, because "the screen did not change" is also true of a keyboard that
    # stopped working, and a program whose keys silently stopped arriving could not tell.
    env.expect_that("because the kernel suppressed the keys, and counted them",
                    (b.get("suppressed") or 0) >= 3, {"suppressed": b.get("suppressed")})
    env.expect_that("and nothing is left queued for it either",
                    (b.get("pending") or 0) == 0,
                    {"pending": b.get("pending"), "queuedEver": b.get("queuedEver")})
    # ---- AND THE FRAME, which is the other half of suppression ---------------------------
    #
    # A drag and an arrow-key move never reach `feed`, so "input to a blocked window is suppressed"
    # was false for the gesture a user tries first: the editor could be dragged around under its
    # own dialog and its `pointerup` posted a geometry the kernel accepted (constraint 233). TWO
    # READINGS of the blocked set, because the one a drag consults is the FRAME's.
    env.expect_that("the kernel named it blocked, and the frame carries that",
                    a.get("editorWin") in (b.get("blockedSet") or [])
                    and a.get("editorWin") in (b.get("frameBlocked") or []),
                    {"kernel": b.get("blockedSet"), "frames": b.get("frameBlocked"),
                     "editor": a.get("editorWin")})
    env.expect_that("so arrow keys on its title bar do not move it",
                    b.get("boxBefore") == b.get("boxAfterKeys"),
                    {"before": b.get("boxBefore"), "after": b.get("boxAfterKeys")})
    # THE NEGATIVE CONTROL INSIDE THE PROOF: the same keys on a window nothing blocks MUST move it,
    # or this would pass against a key route that never worked.
    env.expect_that("and the same keys DO move a window that is not blocked",
                    b.get("freeMoved") is True, {"freeMoved": b.get("freeMoved")})
    env.expect_that("and a REAL mouse drag on its title bar moves it nowhere",
                    b.get("dragDrivenBy") == "check" and b.get("dragRefused") is True,
                    {"drivenBy": b.get("dragDrivenBy"), "before": b.get("boxBeforeDrag"),
                     "after": b.get("boxAfterDrag")})

    # ---- PROOF 3: the close is a request -------------------------------------------------
    c = ev("refuse")
    cr = c.get("result") or {}
    env.expect_that("refuse ok", section_ok("refuse"), c)
    # THREE FRAMES: the editor, its palette and the dialog — and the palette is why the cascade
    # below takes three windows rather than two.
    env.expect_that("the X opened a dialog and closed nothing",
                    c.get("framesWithDialog") == 3, {"frames": c.get("framesWithDialog")})
    env.expect_that("Esc refused the close and the editor is still there",
                    c.get("refusedMs", -1) >= 0 and c.get("editorStillUp") is True,
                    {"refusedMs": c.get("refusedMs"), "screen": c.get("screenAfterRefusal")})
    env.expect_that("and it is editable again, so the suppression lifted with the modal",
                    c.get("editableAgainMs", -1) >= 0,
                    {"editableAgainMs": c.get("editableAgainMs")})
    env.expect_that("the program counted the request and the refusal",
                    (cr.get("closes") or 0) >= 2 and (cr.get("refusals") or 0) >= 1,
                    {"result": cr})
    env.expect_that("and answering it destroyed every owned window, through the cascade",
                    c.get("bothGoneMs", -1) >= 0 and c.get("framesAtEnd") == 0
                    and len(cr.get("destroyed") or []) == 3,
                    {"destroyed": cr.get("destroyed"), "frames": c.get("framesAtEnd")})

    # ---- PROOF 4: app scope blocks a sibling ---------------------------------------------
    d = ev("scope")
    dmodal = d.get("modal") or {}
    dblocked = d.get("lastBlocked") or {}
    env.expect_that("scope ok", section_ok("scope"), d)
    env.expect_that("the dialog is BLOCKING at APP scope",
                    dmodal.get("mode") == cfg.get("WMODE_BLOCKING")
                    and dmodal.get("scope") == cfg.get("WMODAL_APP"),
                    {"modal": dmodal, "cfg": cfg})
    # THE SIBLING IS NOT THE DIALOG'S OWNER, which is why this is the clause that tells the two
    # scopes apart: a window-scoped modal would let it raise.
    env.expect_that("raising a SIBLING window of the same process was refused",
                    d.get("refusedMs", -1) >= 0 and dblocked.get("win") == d.get("scratchWin")
                    and dblocked.get("by") == d.get("dialogWin"),
                    {"blocked": dblocked, "scratch": d.get("scratchWin")})
    env.expect_that("and the sibling's input is suppressed as well",
                    d.get("siblingScreenUnchanged") is True
                    and (d.get("siblingSuppressed") or 0) > 0,
                    {"unchanged": d.get("siblingScreenUnchanged"),
                     "suppressed": d.get("siblingSuppressed")})
    # ---- SYSTEM SCOPE, AND THE WAY OUT OF IT ---------------------------------------------
    #
    # ANY PROGRAM CAN TAKE SYSTEM SCOPE: there is no capability to gate it on and no privileged
    # caller to gate it to. So the guarantee is the ESCAPE, and the escape that was documented did
    # not exist for this case - End Process is driven by UNCOLLECTED events, and a process that
    # keeps reading its own queue never goes stale while the windows it froze get nothing queued
    # either. `health == 0` is asserted BESIDE the button, because that is the clause that says the
    # hatch does not depend on the detector (constraint 236).
    # THE DIALOG IS THE WINDOW THAT TELLS THE SCOPES APART. The app-modal dialog already blocks
    # the editor and its sibling, so asserting those says nothing about SYSTEM scope; the dialog
    # itself is blocked by nothing until a window outside its own subtree claims everything.
    env.expect_that("a system-modal window from another process blocks these too",
                    d.get("sysMs", -1) >= 0
                    and d.get("dialogWin") in (d.get("sysBlocked") or [])
                    and d.get("editorWin") in (d.get("sysBlocked") or []),
                    {"blocked": d.get("sysBlocked"), "dialog": d.get("dialogWin"),
                     "editor": d.get("editorWin")})
    env.expect_that("and End Process is offered on it at once, while it is still responsive",
                    d.get("sysWin") in (d.get("endOffered") or [])
                    and d.get("sysHealth") == 0,
                    {"endOffered": d.get("endOffered"), "sysWin": d.get("sysWin"),
                     "health": d.get("sysHealth")})
    # TWO RACES, TWO COUNTERS. A click and a geometry report can each cross a destroy in the page's
    # own queue, and one number for both diagnoses neither (constraint 235).
    env.expect_that("the two page races are counted apart",
                    isinstance(d.get("lateGeoms"), int) and isinstance(d.get("lateRaises"), int),
                    {"lateGeoms": d.get("lateGeoms"), "lateRaises": d.get("lateRaises")})

    env.expect("verdict is ok", got["verdict"], "ok")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m9.html", env.served_matches_disk(env.document),
                    "the m9.html served does not match www/m9.html on disk")
