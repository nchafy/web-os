"""The m12 check, split out of check.py, which imports this module at its bottom."""

from png import Image as Png, band_profile, transition

from check import (
    Control, Env, M11_BAND_ROWS, M11_REACH_CSS, M11_SPAN_MIN, M11_SPREAD_MAX, M11_STEP_MIN,
    M12_DOCUMENT, M12_LABELS, M12_READY, M12_SHAPE, READ_M12, Root, VIEWPORT_SCALE, _relative,
    check,
)


@check(
    name="m12",
    milestone="m12",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.NO_GOVERNOR, Control.TOP_FIRST,
              Control.STALE_COSTS),
    labels=M12_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M12_DOCUMENT,
    ready_expr=M12_READY,
    ready_what="globalThis.M12 reaching done/aborted/error (www/m12.html)",
    ready_timeout=300.0,
    refusal_expr="globalThis.M12 && globalThis.M12.state",
    refusal_want="aborted",
    note="AN ADMISSION CONTROLLER OVER BLURRED AREA, NOT A DRAG HOOK (constraint 49). It runs on "
         "every event that can change the area — a window opening, the page reporting a box after "
         "a clamp or a resize, a window being destroyed — and degrades by z-order FROM THE "
         "BOTTOM, because the window the user is looking at is on top and glass costs the same "
         "wherever it sits.\n"
         "THE GATE `PLAN.md` §5 SPECIFIES CANNOT FIRE, and that is this milestone's finding. Both "
         "it and constraint 49 size M12's kill gate at '52 glass terminals at 640x440 (53.7 M "
         "device px)' — which is BOX accounting, one filtered node per window. M11 shipped the "
         "ring: four filtered strips summing to 27,260 CSS px^2, so 52 of them are 5.7 M device "
         "px, 10% of the measured wall. Reaching 45 M needs 413 windows against `WIN_CAP` 32 per "
         "process. A gate needing 413 windows cannot fail — the EXACT defect constraint 49 was "
         "itself corrected for once (`docs/DECISIONS.md` §Corrections, the 4x dpr error that made "
         "the Aero gate structurally green). So the finding is asserted instead: at the shipped "
         "budget this desktop is entirely glass, and `--negative blur-tiny` is not needed because "
         "the page arms a budget it MEASURED off the windows on screen.\n"
         "AND NO FRAME-RATE FIGURE COMES FROM HERE. `PLAN.md` asks for '>= 110 fps'; this suite "
         "runs headless with `--disable-gpu` and SwiftShader, pinned at 60 Hz — measured, a "
         "trivial geometry reads 60.0 fps and a headed CDP window is throttled to 8.9 because "
         "Chrome will not paint a window it believes occluded. A frame time from either is a "
         "number about the rasteriser wearing the name of a number about Aero. "
         "`bench/m12-governor/probe.py --headed` is where that question lives, and it refuses to "
         "draw a conclusion rather than printing one.\n"
         "THE PIXELS ARE READ OUT OF A SCREENSHOT, because `is-flat` in the DOM and a blur that "
         "is gone are DIFFERENT CLAIMS and only the second is the product: a governor that set a "
         "class and changed no pixel would save nothing and every other clause here would still "
         "pass. A flat caption must read as a STEP across a hard seam and a glass one as a spread "
         "ramp, on the same arithmetic M11 uses (`scripts/png.py`).\n"
         "negative control: --negative no-governor is `PLAN.md`'s own — nothing is ever "
         "flattened, so the degrade half and the pixel clauses go red while every measurement "
         "holds. --negative top-first degrades from the TOP, which moves the ORDER clauses and "
         "nothing else: the half of constraint 49 that is a judgement rather than an arithmetic. "
         "--negative stale-costs makes admission read the post-degrade total, which is the "
         "feedback loop this governor removed: it stops settling. "
         "--negative no-isolation must come out BROKEN: no SAB, no kernel, no windows.",
)
def check_m12(env: Env) -> None:
    got = env.read(READ_M12, M12_SHAPE)

    if got["state"] == "error":
        env.unmeasurable(
            "www/m12.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured." % (got["why"] or "no reason given"))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m12.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no process runs, no window is framed and there is nothing to "
            "govern." % (got["why"] or "no reason given"))
    if got["state"] != "done":
        env.unmeasurable("www/m12.html never reached a terminal state (state=%r)" % got["state"])

    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    env.expect_that("the kernel raised no error", not got["errors"],
                    "kernel errors: %s" % "; ".join(got["errors"][:4]))

    def ev(name):
        return (got[name] or {}).get("evidence") or {}

    def section_ok(name):
        row = got[name]
        return bool(row and row.get("ok"))

    # ---- PROOF 1: the accounting ------------------------------------------------------------
    a = ev("account")
    env.expect_that("account ok", section_ok("account"), a)
    # THE CLAUSE THAT MAKES THE ARITHMETIC ABOUT THE PRODUCT. A governor accounting a frame nobody
    # renders is constraint 49's ~17x under-read, and the only way to tell is to measure the
    # strips the browser actually laid out.
    env.expect_that("the kernel's per-window cost is what the RENDERED strips cover",
                    a.get("kernelAgreesWithTheRenderedStrips") is True,
                    {"rendered": a.get("renderedDevicePx"), "kernel": a.get("kernelDevicePx"),
                     "mismatched": a.get("mismatched")})
    env.expect_that("and the page reported its device-pixel ratio, squared",
                    a.get("dprReported") is True,
                    {"dpr": a.get("dpr"), "kernelDprSq": a.get("dprSqAsKernelSeesIt")})
    # THE FINDING. Four strips per window moved the wall out of reach, so the shipped budget does
    # not bind on any desktop a person could build — stated as an assertion, not as prose.
    # A FLOOR, NOT THE FIGURE. 413 is a dpr-2 number and a second engine found that out: headless
    # Firefox renders at dpr 1, where the same geometry needs 1,651 windows, so an assertion on 413
    # failed on an engine whose governor was fine. The claim is that the budget is out of REACH,
    # and `PROC_CAP` is the honest bound for that — needing more windows than the process table
    # allows one each means no desktop gets there. `bench/m12-governor/probe.mjs` asserts the exact
    # dpr-2 figure, where the ratio is fixed.
    env.expect_that("the SHIPPED budget is out of reach, so this desktop is all glass",
                    (a.get("windowsToRealBudget") or 0) >= (a.get("unreachableFloor") or 128)
                    and a.get("wouldDegradeAtRealBudget") is False,
                    {"windowsToRealBudget": a.get("windowsToRealBudget"),
                     "floor": a.get("unreachableFloor"), "dpr": a.get("dpr"),
                     "allGlassCost": a.get("blurPxIfAllGlass"),
                     "realBudget": a.get("realBudget")})

    # ---- PROOF 2: the degrade branch --------------------------------------------------------
    d = ev("degrade")
    env.expect_that("degrade ok", section_ok("degrade"), d)
    env.expect_that("over the budget, glass comes off", d.get("someWentFlat") is True,
                    {"flat": d.get("flat"), "blurPx": d.get("blurPx"),
                     "budget": d.get("budget")})
    # BOTTOM-FIRST, which constraint 49 requires and which `--negative top-first` inverts.
    env.expect_that("from the BOTTOM of the stack, in stack order",
                    d.get("fromTheBottom") is True,
                    {"flat": d.get("flat"), "stack": d.get("stack")})
    env.expect_that("while the window on top keeps its glass",
                    d.get("topKeptItsGlass") is True,
                    {"stack": d.get("stack"), "flat": d.get("flat")})
    env.expect_that("and the total lands back under the budget", d.get("underBudget") is True,
                    {"blurPx": d.get("blurPx"), "budget": d.get("budget"),
                     "ifAllGlass": d.get("blurPxIfAllGlass")})
    # The page's own rendering of it, which is the second reading: a kernel that decided and a page
    # that never applied it is a desktop still paying for glass it was told to drop.
    env.expect_that("and the page rendered exactly the set the kernel decided",
                    d.get("pageRenderedIt") is True,
                    {"kernel": d.get("flat"), "pageFrames": d.get("hostFrameFlat"),
                     "pageSet": d.get("hostFlatSet")})

    # ---- PROOF 3: both edges ----------------------------------------------------------------
    h = ev("hysteresis")
    env.expect_that("hysteresis ok", section_ok("hysteresis"), h)
    env.expect_that("the two edges exist and are ordered",
                    h.get("hasHysteresis") is True,
                    {"restore": h.get("restoreEdge"), "budget": h.get("budget")})
    # THE THING HYSTERESIS EXISTS TO PREVENT: with one threshold, flattening a window lowers the
    # total, which re-admits it, which raises it again — for ever.
    env.expect_that("re-running the governor over an unchanged desktop changes nothing",
                    h.get("settled") is True,
                    {"degradesBefore": h.get("degradesAtStart"),
                     "degradesAfter": h.get("degradesAfterSettling"),
                     "flat": h.get("flatWhileSettling")})
    env.expect_that("and closing windows gives the glass back",
                    h.get("glassCameBack") is True and h.get("pageAgrees") is True,
                    {"flatAfter": h.get("flatAfterClosing"), "ended": h.get("endedPids"),
                     "liveAfter": h.get("liveAfter"), "pageFlat": h.get("hostFlatAfter")})

    # ---- PROOF 4: the pixels ----------------------------------------------------------------
    px = ev("pixels")
    env.expect_that("pixels ok", section_ok("pixels"), px)
    env.expect_that("a flat caption and a glass caption both cross a hard seam",
                    px.get("haveBoth") is True,
                    {"overlap": px.get("overlap"), "flatBand": px.get("flatBand"),
                     "glassBand": px.get("glassBand")})
    # NO FILTER AT ALL, not `blur(0px)`: a zero-radius filter still costs an offscreen buffer and a
    # pass, which is exactly the cost the governor exists to shed.
    env.expect_that("a flattened window carries NO backdrop-filter, not a zero-radius one",
                    px.get("flatFilterIsNone") is True,
                    {"flatBand": px.get("flatBand")})

    shot = env.shoot("m12-governor")
    try:
        img = Png.decode(shot.read_bytes())
    except Exception as error:                 # noqa: BLE001 - named, never swallowed
        env.unmeasurable("the screenshot at %s could not be decoded (%s), so no pixel below was "
                         "measured" % (_relative(shot), error))
    dpr = px.get("dpr") or VIEWPORT_SCALE
    seam = int(px.get("seamDeviceX") or 0)

    def band(spec, rows=None):
        if not spec:
            return None
        try:
            _, lumas = band_profile(
                img, seam_x=seam, y=int(spec["bandY"]),
                rows=int(rows or spec.get("bandRows") or M11_BAND_ROWS),
                dpr=dpr, reach_css=M11_REACH_CSS)
        except Exception:                      # noqa: BLE001 - the decoder raises on a bad read
            return None
        return transition(lumas)

    bare = None
    try:
        _, lumas = band_profile(img, seam_x=seam,
                                y=int(px.get("bareY") or 0) - M11_BAND_ROWS // 2,
                                rows=M11_BAND_ROWS, dpr=dpr, reach_css=M11_REACH_CSS)
        bare = transition(lumas)
    except Exception:                          # noqa: BLE001
        bare = None
    glass = band(px.get("glassBand"))
    flat = band(px.get("flatBand"))

    # THE REFERENCE FIRST, as M11 does it: without a seam that really is a step, "spread" could be
    # satisfied by a flat desktop and every clause below would pass with no blur anywhere.
    env.expect_that("the BARE backdrop reads as a hard step, so the seam is real",
                    bare is not None and bare.concentration >= M11_STEP_MIN
                    and bare.span >= 64.0,
                    {"bare": bare.as_dict() if bare else None, "seamDeviceX": seam,
                     "shot": _relative(shot)})
    env.expect_that("the GLASS caption reads as a spread ramp",
                    glass is not None and glass.concentration <= M11_SPREAD_MAX
                    and glass.span >= M11_SPAN_MIN,
                    {"glass": glass.as_dict() if glass else None,
                     "band": px.get("glassBand"),
                     "want": {"concentrationAtMost": M11_SPREAD_MAX,
                              "spanAtLeast": M11_SPAN_MIN}})
    # THE CLAUSE THE WHOLE MILESTONE RESTS ON. A class is not a saving; the blur has to be gone.
    env.expect_that("while the FLAT caption reads as a step, so the blur really went",
                    flat is not None and flat.concentration >= M11_STEP_MIN,
                    {"flat": flat.as_dict() if flat else None, "band": px.get("flatBand"),
                     "want": {"concentrationAtLeast": M11_STEP_MIN},
                     "glassForComparison": glass.as_dict() if glass else None})

    env.expect("verdict is ok", got["verdict"], "ok")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m12.html", env.served_matches_disk(env.document),
                    "the m12.html served does not match www/m12.html on disk")
