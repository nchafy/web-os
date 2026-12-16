"""The m13 check, split out of check.py, which imports this module at its bottom."""

from check import (
    Control, Env, M13_DOCUMENT, M13_LABELS, M13_READY, M13_SHAPE, READ_M13, Root, check,
    drive_gestures,
)


@check(
    name="m13",
    milestone="m13",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.NO_CLAMP, Control.STALE_GEOM,
              Control.NO_RELAYOUT),
    labels=M13_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M13_DOCUMENT,
    ready_expr=M13_READY,
    ready_what="globalThis.M13 reaching done/aborted/error, or asking for its first gesture "
               "(www/m13.html)",
    ready_timeout=300.0,
    refusal_expr="globalThis.M13 && globalThis.M13.state",
    refusal_want="aborted",
    note="THE GEOMETRY HARNESS, which is the only proof M7-M12 have that the numbers they trade "
         "are about the window a reader can touch. `PLAN.md` §5 costs it at five days and says it "
         "is new work rather than a port, and the reason is constraint 40: an inert frame and a "
         "working one are the same picture, so every clause here is read off a RENDERED rect and "
         "every gesture is REAL input through `Input.dispatchMouseEvent` and "
         "`Input.dispatchKeyEvent`.\n"
         "THE PAGE ASKS AND THIS CHECK PERFORMS. A page cannot drive its own pointer — a "
         "synthesised `PointerEvent` is `isTrusted === false` and `setPointerCapture` refuses a "
         "pointerId no live pointer owns (constraint 175) — so `www/m13.html` publishes the "
         "gesture it needs at coordinates it measures off its own rects and blocks until something "
         "performs it (`gestureAsker` in www/pagekernel.mjs, `drive_gestures` here). A human "
         "opening the page performs the same asks by hand.\n"
         "THE THREE EDGES OF THE CLAMP ARE THREE DIFFERENT GESTURES, and that is arithmetic rather "
         "than variety: the right and bottom bounds sit inside the desktop so a pointer can "
         "overshoot them, and the LEFT bound is `MIN_VISIBLE - w` — 348 px of window off the edge "
         "for a 420 px frame, which needs a negative client coordinate. The keyboard route reaches "
         "it with real trusted keys, which is why every gesture in src/wm/window.mjs has a "
         "keyboard spelling.\n"
         "WHAT THIS MILESTONE CHANGED IN THE PRODUCT: the desktop changing size re-clamped "
         "nothing. `Win.apply` clamps against the desktop's CURRENT rect, so the clamp was correct "
         "at every gesture and stale at every resize — frames left outside a shrunken desktop with "
         "their captions out of reach, and a kernel still accounting the boxes they used to have. "
         "`WinHost.relayout` and a ResizeObserver are M13's own addition, and "
         "`--negative no-relayout` is the world without them.\n"
         "negative controls: --negative no-clamp removes the clamp, so a frame can be dragged out "
         "of reach and the MIN_W/MIN_H floor goes with it, since `clampBox` is where that floor "
         "lives. --negative stale-geom reports the box that was ASKED for, so the kernel's record "
         "becomes a geometry no frame ever had while the cell grid beside it stays true. "
         "--negative no-relayout leaves the resize unhandled. --negative no-isolation must come "
         "out BROKEN: no SAB, no kernel, no windows, no geometry.",
)
def check_m13(env: Env) -> None:
    # EVERY GESTURE THE PAGE ASKS FOR, PERFORMED, before anything is read: the page blocks on its
    # first ask, so a check that read the state first would read a page that had not started.
    performed = drive_gestures(env, "M13", timeout=280.0)

    got = env.read(READ_M13, M13_SHAPE)

    if got["state"] == "error":
        env.unmeasurable(
            "www/m13.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured." % (got["why"] or "no reason given"))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m13.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no process runs, no window is framed and there is no geometry to "
            "measure." % (got["why"] or "no reason given"))
    if got["state"] != "done":
        env.unmeasurable("www/m13.html never reached a terminal state (state=%r)" % got["state"])

    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    env.expect_that("the kernel raised no error", not got["errors"],
                    "kernel errors: %s" % "; ".join(got["errors"][:4]))
    # THE DRIVING ITSELF IS ASSERTED. A page that finished without asking for a gesture would have
    # measured a desktop nobody touched, and every clause below would still produce numbers - which
    # is M12's "a function nobody ran had changed nothing" in a second place.
    env.expect_that("the page was really driven",
                    performed >= 8 and got["gestures"] == performed,
                    {"performed": performed, "pageLogged": got["gestures"]})
    # AND THE WORLD IS ASSERTED TO BE THE ONE ASKED FOR, read back out of the modules that own the
    # switches: a control a run believed was on and was not is a green run over an unmodified world.
    cfg = got["cfg"] or {}
    live = got["controls"] or {}
    env.expect_that("the controls the page reports are the ones asked for",
                    bool(live) and live.get("noClamp") is bool(cfg.get("noClamp"))
                    and live.get("staleGeom") is bool(cfg.get("staleGeom"))
                    and live.get("noRelayout") is bool(cfg.get("noRelayout")),
                    {"asked": cfg, "inForce": live})

    def ev(name):
        return (got[name] or {}).get("evidence") or {}

    def section_ok(name):
        row = got[name]
        return bool(row and row.get("ok"))

    # ---- PROOF 1: the clamp ------------------------------------------------------------------
    c = ev("clamp")
    states = c.get("states") or {}
    env.expect_that("clamp ok", section_ok("clamp"), c)
    env.expect_that("dragged past the bottom-right corner, the frame stops at the clamp",
                    c.get("bottomRightHeld") is True,
                    {"state": states.get("bottomRight"), "desk": c.get("desk"),
                     "minVisible": c.get("minVisible")})
    env.expect_that("dragged above the top, the frame stops at y = 0",
                    c.get("topHeld") is True, {"state": states.get("top")})
    env.expect_that("arrow-keyed off the left edge, the frame stops at MIN_VISIBLE - w",
                    c.get("leftHeld") is True, {"state": states.get("left")})
    # THE CLAUSE A READER WOULD NOTICE, and the only one that is about the product rather than
    # about an arithmetic: in every clamped state there is still a strip of caption to grab.
    env.expect_that(
        "and in every clamped state a grabbable strip of caption is still over the desktop",
        c.get("stillGrabbable") is True,
        {"overlaps": {k: (v or {}).get("overlap") for k, v in states.items()},
         "minVisible": c.get("minVisible")})

    # ---- PROOF 2: the gesture ----------------------------------------------------------------
    g = ev("gesture")
    env.expect_that("gesture ok", section_ok("gesture"), g)
    env.expect_that("an unclamped drag moves the frame by exactly the pointer delta",
                    g.get("exactHeld") is True, g.get("exact"))
    # THE TWO-BOX DESIGN. Without it a clamped window jumps out from under the pointer on the next
    # press, by exactly the amount the clamp had absorbed.
    env.expect_that("a drag after a clamped one starts from where the frame IS",
                    g.get("noJumpHeld") is True, g.get("noJump"))
    # BOTH ENDS OF THE STEP, which is constraint 39's rule applied to a discrete input: a check
    # that only pressed the coarse arrow would pass against a Shift that did nothing.
    env.expect_that("one arrow press is KEY_STEP px and a Shift arrow is one px",
                    g.get("stepHeld") is True, g.get("step"))

    # ---- PROOF 3: the kernel's record --------------------------------------------------------
    r = ev("record")
    env.expect_that("record ok", section_ok("record"), r)
    # THE FIXTURE IS PART OF THE CLAUSE. With every window inside the desktop, `box` and `placed`
    # hold the same numbers — so a host reporting the REQUESTED box reports an identical number and
    # `--negative stale-geom` came out GREEN against the one check that is about this. Measured, by
    # running it. The page now asks one window for a box far outside the desktop and asserts the
    # clamp really absorbed something.
    env.expect_that("the kernel's box is the box the clamp settled on, for every live window",
                    r.get("boxesAgree") is True,
                    {"mismatched": r.get("boxMismatch"), "windows": r.get("windows"),
                     "fixtureIsClamped": r.get("fixtureIsClamped")})
    env.expect_that("the cell grid the kernel holds is what the rendered client area divides into",
                    r.get("cellsAgree") is True,
                    {"mismatched": r.get("cellMismatch"), "cell": r.get("cell")})
    env.expect_that("and the cell was measured off a rendered glyph, not assumed",
                    r.get("cellMeasured") is True, {"cell": r.get("cell")})

    # ---- PROOF 4: the ring and the chrome ----------------------------------------------------
    ring = ev("ring")
    env.expect_that("ring ok", section_ok("ring"), ring)
    env.expect_that("the four glass strips do not overlap", ring.get("disjoint") is True,
                    {"overlaps": ring.get("overlaps"), "strips": ring.get("strips")})
    # THE CLAUSE M12 RESTS ON, FROM THE OTHER SIDE: its accounting calls `blurRingArea`, and this is
    # where that formula is compared against what the browser actually laid out.
    env.expect_that("and their rendered areas sum to the ABI's ring formula",
                    ring.get("sumsToFormula") is True,
                    {"measured": ring.get("measuredRingCssPx"),
                     "formula": ring.get("formulaRingCssPx"), "placed": ring.get("placed")})
    env.expect_that("the client area is inset by exactly the chrome the ABI declares",
                    ring.get("insetExact") is True,
                    {"inset": ring.get("inset"), "chrome": ring.get("chrome")})
    env.expect_that("the caption buttons sit inside the caption and clear of the title",
                    ring.get("buttonsPlaced") is True, {"buttons": ring.get("buttons")})

    # ---- PROOF 5: the stack a reader can touch -----------------------------------------------
    s = ev("stack")
    env.expect_that("stack ok", section_ok("stack"), s)
    env.expect_that(
        "a real click on a buried window's sliver raises it to the top of the kernel's stack",
        s.get("cameUp") is True,
        {"clickedAt": s.get("at"), "before": s.get("stackBefore"), "after": s.get("stackAfter"),
         "low": s.get("low"), "high": s.get("high")})
    env.expect_that("and the window under that same point afterwards is the one that came up",
                    s.get("readerSeesIt") is True,
                    {"underBefore": s.get("underBefore"), "underAfter": s.get("underAfter"),
                     "zIndex": s.get("zIndex")})
    env.expect_that("no two live frames share a z-index", s.get("zUnique") is True,
                    {"zIndex": s.get("zIndex")})

    # ---- PROOF 6: the desktop changing size --------------------------------------------------
    rl = ev("relayout")
    env.expect_that("relayout ok", section_ok("relayout"), rl)
    env.expect_that("a desktop that shrinks pulls every frame back inside it",
                    rl.get("pulledInside") is True,
                    {"desk": rl.get("shrunkDesk"), "frames": rl.get("shrunk"),
                     "relayouts": [rl.get("relayoutsBefore"), rl.get("relayoutsAfter")],
                     "skipped": rl.get("skipped"), "waitedMs": rl.get("shrankMs")})
    env.expect_that("and the kernel is told the box each frame settled on",
                    rl.get("kernelToldOfIt") is True,
                    {"frames": rl.get("shrunk"), "geoms": [rl.get("geomsBefore"),
                                                           rl.get("geomsAfter")]})
    env.expect_that("a desktop that grows back returns each window to the box it asked for",
                    rl.get("cameBack") is True,
                    {"restored": rl.get("restored"), "waitedMs": rl.get("grewMs")})

    # ---- PROOF 7: the floor ------------------------------------------------------------------
    lim = ev("limits")
    env.expect_that("limits ok", section_ok("limits"), lim)
    env.expect_that("a box under the minimum is floored on screen",
                    lim.get("flooredOnScreen") is True,
                    {"asked": lim.get("asked"), "floor": lim.get("floor"),
                     "placed": lim.get("placed"), "rendered": lim.get("rendered")})
    env.expect_that("and the kernel records the floor rather than the request",
                    lim.get("kernelRecordsTheFloor") is True,
                    {"kernel": lim.get("kernel"), "floor": lim.get("floor")})

    env.expect("verdict is ok", got["verdict"], "ok")
    # AN ARTIFACT AND NOT AN ASSERTION: nothing here is read out of the PNG, because an inert frame
    # and a working one are the same picture. It is for a human reading a failure.
    env.shoot("m13-geometry")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m13.html", env.served_matches_disk(env.document),
                    "the m13.html served does not match www/m13.html on disk")
