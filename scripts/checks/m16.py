"""The m16 check, split out of check.py, which imports this module at its bottom."""

from typing import Any, Dict, Tuple

from check import (
    Control, Env, M16_DOCUMENT, M16_LABELS, M16_RATIOS, M16_READY, M16_SHAPE, READ_M16, Root,
    VIEWPORT_HEIGHT, VIEWPORT_SCALE, VIEWPORT_WIDTH, _m16_label, _page_blame, check,
    drive_gestures,
)


def _m16_pass(env: Env, dpr: float, *, reload_first: bool) -> Tuple[int, Dict[str, Any]]:
    """Load `www/m16.html` at one device-pixel ratio, drive every gesture it asks for, and read
    its proofs back.

    THE RATIO IS SET THROUGH `Emulation.setDeviceMetricsOverride`, which is the same call
    `run_phase` makes for the viewport, and it survives the navigate. `PLAN.md` §4.10 asks for
    `--force-device-scale-factor`; that is a browser launch flag and would need a second Chrome
    per ratio. The emulation is in-process and READ BACK — `bench/m16-resize/probe.py` measured
    `devicePixelRatio`, a canvas's backing store and a frame's layout all following it at 1 and 2,
    and the first clause below asserts the page rendered at the ratio this pass asked for, so a
    run whose override silently failed cannot report a dpr-2 figure under a dpr-2 label.
    """
    if reload_first:
        env.page.emulate_device(width=VIEWPORT_WIDTH, height=VIEWPORT_HEIGHT,
                                scale_factor=dpr, mobile=False)
        env.reload()
    performed = drive_gestures(env, "M16", timeout=280.0)
    got = env.read(READ_M16, M16_SHAPE)
    if got["state"] == "error":
        env.unmeasurable(
            "www/m16.html reported state 'error' at dpr %g before producing proofs: %s. Nothing "
            "below was measured.%s" % (dpr, got["why"] or "no reason given", _page_blame(got)))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m16.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no process runs, no window is framed and no surface is ever asked "
            "for.%s" % (got["why"] or "no reason given", _page_blame(got)))
    if got["state"] != "done":
        env.unmeasurable("www/m16.html never reached a terminal state at dpr %g (state=%r)%s"
                         % (dpr, got["state"], _page_blame(got)))
    return performed, got


def _m16_record(env: Env, dpr: float, got: Dict[str, Any]) -> None:
    """The thirteen clauses that are a statement about ONE ratio."""
    def ev(name):
        return (got[name] or {}).get("evidence") or {}

    def label(name):
        return _m16_label(dpr, name)

    extent, units, rows, pixels = ev("extent"), ev("units"), ev("rows"), ev("pixels")
    # THE RATIO ITSELF, FIRST. Every clause below is a figure about a machine, and a figure
    # labelled with a ratio it was not taken at is what cost M11 and M12 a milestone each
    # (constraint 264).
    env.expect_that(label("the page rendered at the ratio the run asked for"),
                    abs(float(got["dpr"]) - dpr) < 1e-6,
                    {"asked": dpr, "devicePixelRatio": got["dpr"],
                     "viewportScale": VIEWPORT_SCALE})
    # AND THE GRIP DID SOMETHING. Four drags that moved no frame would leave every "the store is
    # the content box" clause comparing a number against itself.
    sizes = units.get("sizes") or []
    env.expect_that(label("a real resize grip was driven and the frame moved"),
                    units.get("gripMovedTheFrame") is True and len(sizes) == 4
                    and not [s for s in sizes if s.get("captureError")],
                    {"sizes": [{"size": s.get("size"), "placed": s.get("placed"),
                                "captureError": s.get("captureError")} for s in sizes]})

    # ---- PROOF 1: THE EXTENT ----------------------------------------------------------------
    env.expect_that(label("the canvas fills its client content box at four frame sizes"),
                    extent.get("fillsEveryClientArea") is True,
                    {"readings": extent.get("windows"), "slackCssPx": extent.get("slackCssPx"),
                     "notFilling": (extent.get("notFilling") or [])[:3],
                     "perSize": extent.get("sizes")})
    env.expect_that(label("and nothing is clipped"),
                    extent.get("nothingClipped") is True,
                    {"clipped": (extent.get("clipped") or [])[:3]})
    # THE FIXTURE IS PART OF THE PROOF: with the backing store equal to the client box, a canvas
    # with no CSS box of its own still lands exactly on it, so the clause above HELD under
    # `--negative no-surface-fill` until a window whose store is a different shape was staged.
    env.expect_that(label("and one backing store is a different shape from its client area"),
                    extent.get("hasAspectFixture") is True,
                    {"pinnedStores": extent.get("pinnedStores"),
                     "aspectMismatched": extent.get("aspectMismatched")})

    # ---- PROOF 2: THE UNIT ------------------------------------------------------------------
    env.expect_that(label("the surface changed size at four frame sizes"),
                    units.get("surfaceChanged") is True,
                    {"distinctStores": units.get("distinctStores"),
                     "stores": [s.get("store") for s in sizes]})
    # SEPARATE FROM THE CLAUSE ABOVE, and that is the whole of why there are two: equal geometry
    # over a frozen store is one bug and equal geometry at the wrong ratio is another.
    env.expect_that(label("and it is the content box in DEVICE pixels"),
                    units.get("isTheContentBoxInDevicePx") is True,
                    {"wrongUnit": (units.get("wrongUnit") or [])[:2],
                     "sizes": [{"content": s.get("content"), "store": s.get("store")}
                               for s in sizes]})
    env.expect_that(label("and the kernel's record agrees in the unit it publishes"),
                    units.get("kernelAgrees") is True,
                    {"kernel": [s.get("kernel") for s in sizes]})

    # ---- PROOF 3: THE CONTENT ---------------------------------------------------------------
    env.expect_that(label("the row count the program drew GREW, read back through textOfOps"),
                    rows.get("grew") is True and rows.get("drewNames") is True,
                    {"perSize": rows.get("perSize"), "short": rows.get("shortRows"),
                     "tall": rows.get("tallRows")})
    env.expect_that(label("and the overflow is stated rather than grown"),
                    rows.get("statesItsOverflow") is True,
                    {"perSize": [{"size": p.get("size"), "overflow": p.get("overflow")}
                                 for p in (rows.get("perSize") or [])]})

    # ---- PROOF 4: THE PIXELS (R34) ----------------------------------------------------------
    readings = pixels.get("readings") or []
    # `oneBlitPerStrip` REPLACED `onePerSourcePixel`, and `edgesAreWhereTheModelSays` is what the
    # rectangle count used to stand in for: `img` decodes and blits now, so there are no rectangles
    # to count and the picture's extent is read off the CANVAS - ink one step inside each edge the
    # program's own arithmetic names, paper one step outside it.
    env.expect_that(label("img's drawn extent differs at two client sizes"),
                    pixels.get("extentDiffers") is True
                    and pixels.get("oneBlitPerStrip") is True
                    and pixels.get("stripsLandInOrder") is True
                    and pixels.get("edgesAreWhereTheModelSays") is True
                    and pixels.get("matchesTheProgramsOwnArithmetic") is True,
                    {"readings": [{"content": r.get("content"), "store": r.get("store"),
                                   "drew": r.get("drew"), "model": r.get("model"),
                                   "edges": r.get("edges"),
                                   "blits": r.get("blits"), "strips": r.get("strips"),
                                   "blitAt": r.get("blitAt"), "blitWant": r.get("blitWant")}
                                  for r in readings]})
    env.expect_that(label("and its blocks read back as the colours they asked for"),
                    pixels.get("flatBlocks") is True and pixels.get("blocksDiffer") is True,
                    {"samples": [r.get("samples") for r in readings]})

    env.expect(label("the page's own verdict is ok"), got["verdict"], "ok")


@check(
    name="m16",
    milestone="m16",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.NO_SURFACE_FILL,
              Control.FROZEN_SURFACE, Control.CSS_PX_SURFACE, Control.EV_B_POINTER,
              Control.FORGET_SAMPLES),
    labels=M16_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M16_DOCUMENT,
    ready_expr=M16_READY,
    ready_what="globalThis.M16 reaching done/aborted/error, or asking for its first gesture "
               "(www/m16.html?proofs=1)",
    ready_timeout=300.0,
    refusal_expr="globalThis.M16 && globalThis.M16.state",
    refusal_want="aborted",
    note="THE CLIENT BOX IS THE SURFACE, IN DEVICE PIXELS — and this is the first thing in this "
         "project ever to drive a real RESIZE GRIP. `grep -rn grip scripts bench www` returned "
         "nothing before M16: a grip takes a pointer capture on the grip element and then runs "
         "the gesture on `document` listeners, and `setPointerCapture` MAY THROW for a pointerId "
         "no live pointer owns (constraint 175). `bench/m16-resize/probe.py` is the half-day probe "
         "that answered it before any of this was written — the grip IS drivable over "
         "`Input.dispatchMouseEvent`, the frame grows MID-GESTURE, and no capture refused.\n"
         "EVERY GEOMETRY CLAUSE RUNS TWICE, AT dpr 2 AND AT dpr 1, which no registered size clause "
         "in this project had ever done. The defect is ratio-shaped: at dpr 1 a CSS-px box handed "
         "to `win_surface` is numerically right, so the unit error is INVISIBLE there. M11 and "
         "M12 each cost a milestone to a figure taken at one ratio (constraint 264), and "
         "`--negative css-px-surface` is the pair that proves this suite can see a unit error at "
         "all: RED at dpr 2, GREEN at dpr 1.\n"
         "THREE BUGS, THREE CLAUSES, AND THEY ARE NOT MERGED. Equal geometry over a frozen "
         "backing store is bug 4 and only the row-count clause catches it; equal geometry at the "
         "wrong ratio is bug 2 and only the device-pixel clause catches it; a canvas that is not "
         "its client area is the renderer's half and only the extent clause catches it.\n"
         "negative controls: --negative no-surface-fill takes away the canvas's own CSS box — and "
         "it bites only because one window's backing store is DELIBERATELY a different shape from "
         "its client area, since a canvas is a replaced element and otherwise lands on the client "
         "box anyway. --negative frozen-surface makes `files` and `img` ignore `WEV_CLIENT` "
         "through their own flag. --negative css-px-surface is the unit error. --negative "
         "forget-samples makes `top` drop the PREVIOUS sample after every `/proc` read, through "
         "its own declared flag, so no pair is comparable and every figure cell draws the unknown "
         "mark — the first-sample picture held permanently, and the only world that can say the "
         "rate clauses are about the SAMPLING rather than about four columns of text. "
         "ev-b-pointer restores `top`'s `ev.b & WPTR_DOWN`, which is the pointer's Y read as a "
         "flag word — the one control here whose subject is a defect already fixed by `de8a68a`. "
         "--negative no-isolation must come out BROKEN: no SAB, no kernel, no surface.",
)
def check_m16(env: Env) -> None:
    # dpr 2 IS THE FIRST PASS AND IT DOES NOT RELOAD: `run_phase` has already set the viewport at
    # VIEWPORT_SCALE and `run_one` has already loaded the page. The first clause of the pass
    # asserts the page really rendered at this ratio, so M16_RATIOS[0] disagreeing with
    # VIEWPORT_SCALE fails the run rather than mislabelling it.
    passes: Dict[float, Dict[str, Any]] = {}
    try:
        for index, dpr in enumerate(M16_RATIOS):
            performed, got = _m16_pass(env, dpr, reload_first=index > 0)
            passes[dpr] = {"performed": performed, **got}
    finally:
        # HANDED BACK WHATEVER HAPPENED, because the page session is shared with every check after
        # this one and a dpr-1 viewport would silently re-measure them on another machine.
        env.page.emulate_device(width=VIEWPORT_WIDTH, height=VIEWPORT_HEIGHT,
                                scale_factor=VIEWPORT_SCALE, mobile=False)

    head = passes[M16_RATIOS[0]]
    env.expect("page isolated", head["isolated"], True)
    env.expect("kernel isolated", head["kernelIsolated"], True)
    env.expect_that("the kernel raised no error",
                    not [e for p in passes.values() for e in p["errors"]],
                    {"errors": [e for p in passes.values() for e in p["errors"]][:4]})
    # THE DRIVING ITSELF IS ASSERTED, AT BOTH RATIOS. A page that finished without asking for a
    # gesture would have measured a desktop nobody touched and still produced numbers.
    env.expect_that("the page was really driven at both ratios",
                    all(p["performed"] >= 15 and p["gestures"] == p["performed"]
                        for p in passes.values()),
                    {str(dpr): {"performed": p["performed"], "pageLogged": p["gestures"]}
                     for dpr, p in passes.items()})
    # AND THE WORLD IS THE ONE ASKED FOR, read back out of the module that owns the switch rather
    # than out of the page's own query parsing: a control a run believed was on and was not is a
    # green run over an unmodified world. The program-side flags travel as argv and are reported
    # by the page's own config.
    cfg = head["cfg"] or {}
    live = head["controls"] or {}
    env.expect_that("the controls the page reports are the ones asked for",
                    bool(live) and live.get("noFill") is bool(cfg.get("noSurfaceFill"))
                    and bool(cfg.get("frozenSurface")) == ("frozen_surface=1" in env.document)
                    and bool(cfg.get("cssPxSurface")) == ("css_px_surface=1" in env.document)
                    and bool(cfg.get("evBPointer")) == ("ev_b_pointer=1" in env.document)
                    and bool(cfg.get("forgetSamples")) == ("forget_samples=1" in env.document),
                    {"asked": cfg, "inForce": live, "document": env.document})

    for dpr in M16_RATIOS:
        _m16_record(env, dpr, passes[dpr])

    # ---- PROOF 5: `/proc`, MID-DRAG (A2b, A2c) ----------------------------------------------
    # READ OFF THE dpr-2 PASS, because these three are not statements about a ratio: the lines
    # exist or they do not, and the ratio they name is asserted as part of the second clause.
    proc = (head["proc"] or {}).get("evidence") or {}
    env.expect_that("mid-drag, /proc names the measured client box in device pixels",
                    proc.get("namesTheClientBox") is True
                    and proc.get("theDragWasUnderway") is True,
                    {"path": proc.get("path"), "midDrag": proc.get("midDrag"),
                     "grep": (proc.get("greps") or {}).get("client")})
    env.expect_that("and the ratio the page reported",
                    proc.get("namesTheRatio") is True,
                    {"pageDpr": proc.get("pageDpr"), "kernelDpr": proc.get("kernelDpr"),
                     "grep": (proc.get("greps") or {}).get("dpr")})
    # THE FIREFOX-CAPTURE CASE (constraint 175): the pointer comes up OUTSIDE the frame, so a
    # release-only report would never reach the frame's own `pointerup` hook and the kernel would
    # keep the pre-drag box permanently.
    env.expect_that("and a release outside the frame leaves the kernel's record correct",
                    proc.get("releaseOutsideKeptIt") is True,
                    {"afterRelease": proc.get("afterRelease")})

    # ---- PROOF 6: THE BROWSER'S MENU (R8) ---------------------------------------------------
    menu = (head["menu"] or {}).get("evidence") or {}
    env.expect_that("a right-click inside a surface is refused, and counted",
                    menu.get("refusedOnTheSurface") is True
                    and menu.get("countedByTheHost") is True,
                    {"onSurface": menu.get("onSurface"),
                     "contextmenus": menu.get("contextmenus")})
    # THE COMPARISON THAT MAKES THE CLAUSE ABOVE ABOUT THIS LISTENER: a browser that never fires
    # `contextmenu`, or a page that cancelled every one, would satisfy it and fail this.
    env.expect_that("and one on the bare page is not",
                    menu.get("notRefusedOffIt") is True,
                    {"offSurface": menu.get("offSurface"), "seen": menu.get("seen")})

    # ---- PROOF 7: THE SELECTION (R10's registration) ----------------------------------------
    select = (head["select"] or {}).get("evidence") or {}
    env.expect_that("a press selects the row a reader pointed at, at five heights",
                    select.get("everyPressSelectedItsRow") is True,
                    {"cases": [{"height": c.get("height"), "pressed": c.get("pressed"),
                                "selected": c.get("selected"), "surfaceY": c.get("surfaceY"),
                                "bit0x10": c.get("bit0x10")}
                               for c in (select.get("cases") or [])]})
    # THE INPUT THE DEFECT DROPPED, AND THE INPUT IT HAPPENED TO PASS. Five presses whose y all
    # had bit 4 set would satisfy the clause above against the program `de8a68a` fixed.
    env.expect_that("and those five presses sweep the 0x10 bit of the pointer's y",
                    select.get("sweepsTheBit") is True,
                    {"bitClear": select.get("bitClear"), "bitSet": select.get("bitSet"),
                     "distinctRows": select.get("distinctRows"),
                     "distinctHeights": select.get("distinctHeights")})
    env.expect_that("and the selection the program drew is in the pixels",
                    select.get("thePaintShowsIt") is True,
                    {"pixels": [c.get("pixel") for c in (select.get("cases") or [])]})

    # ---- PROOF 8: THE FIGURES ARE RATES (R11) -----------------------------------------------
    # READ OFF THE dpr-2 PASS, for the reason the `/proc` clauses are: a rate is not a statement
    # about a ratio. What IS ratio-shaped is whether the widened heads still fit the grid, and that
    # is priced in CSS px by `bench/m26-rates/probe.mjs` under plain node — a page cannot answer it,
    # because the thing that would overflow is a glyph advance and not a rect.
    rates = (head["rates"] or {}).get("evidence") or {}
    # THE PARTITION HOLDS IN EVERY WORLD, which is what makes it the clause that is NOT in the
    # forget-samples control's declared set: a figure cell is a measured rate or the mark, and the
    # minus sign that a backwards counter would print is absent either way.
    env.expect_that("every figure cell is a measured rate or the unknown mark, and none is negative",
                    rates.get("everyCellIsAFigureOrTheMark") is True,
                    {"cells": rates.get("cells"), "rows": rates.get("rowsDrawn"),
                     "mark": rates.get("unknownMark"), "sample": rates.get("sample")})
    # AND THIS ONE CANNOT BE SATISFIED BY A SINGLE READ OF `/proc`. The first table a run draws has
    # no predecessor, so every figure is the mark; a measured non-zero is two reads, two stamps and
    # a division. It is the clause `--negative forget-samples` is pointed at.
    env.expect_that("a rate is measured and non-zero, which one sample cannot produce",
                    rates.get("aRateIsMeasuredAndNonZero") is True,
                    {"measured": rates.get("measured"), "unknown": rates.get("unknown"),
                     "sample": rates.get("sample")})
    env.expect_that("the caption names the interval the rates were taken over",
                    rates.get("theCaptionNamesTheInterval") is True,
                    {"caption": rates.get("caption")})
    # P12: READ WHAT THE PROGRAM WAS TOLD, never a 1000 written here. The loop refreshes when at
    # LEAST `REFRESH_MS` has passed, so a named interval below it is the nominal divisor having been
    # used in place of the measured one — the one defect in this layer that leaves every figure on
    # screen looking entirely plausible.
    env.expect_that("and that interval is at least the refresh the program was told",
                    rates.get("theIntervalIsAtLeastTheRefresh") is True,
                    {"named": rates.get("namedSeconds"), "refreshMs": rates.get("refreshMs"),
                     "caption": rates.get("caption")})

    # AN ARTIFACT AND NOT AN ASSERTION: nothing here is read out of the PNG, because a surface
    # that does not follow its frame draws the same shapes as one that does (constraint 40).
    env.shoot("m16-surfaces")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m16.html", env.served_matches_disk(env.document),
                    "the m16.html served does not match www/m16.html on disk")
