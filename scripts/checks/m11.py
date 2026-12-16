"""The m11 check, split out of check.py, which imports this module at its bottom."""

from png import Image as Png, band_profile, local_range, transition

from check import (
    Control, Env, M11_BAND_ROWS, M11_CONTRAST_MIN, M11_DOCUMENT, M11_LABELS, M11_REACH_CSS,
    M11_READY, M11_SHAPE, M11_SPAN_MIN, M11_SPREAD_MAX, M11_STEP_MIN, READ_M11, READ_M11_BOX, Root,
    VIEWPORT_SCALE, _relative, check, mouse_drag,
)


@check(
    name="m11",
    milestone="m11",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.NO_BLUR, Control.NO_GLASS,
              Control.SEVER, Control.NO_HALO, Control.FLAT_DESK),
    labels=M11_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M11_DOCUMENT,
    ready_expr=M11_READY,
    ready_what="globalThis.M11 reaching done/aborted/error (www/m11.html)",
    # One kernel, one process, two windows and no threshold waited on, so this is among the
    # fastest window checks. The bound is generous for M5's reason: a program parked in `poll`
    # raises no error, so a wedge must end as a BROKEN check carrying the page's own state.
    ready_timeout=300.0,
    refusal_expr="globalThis.M11 && globalThis.M11.state",
    refusal_want="aborted",
    note="AERO GLASS, FRAME-ONLY, AND THE FRAME IS FOUR FILTERED STRIPS. `backdrop-filter` filters "
         "an element's BORDER BOX, so one glass node with an opaque client child hides the blur "
         "and saves none of it: measured at 640x440, four strips filter 27,260 CSS px^2 against "
         "281,600 for the box, which is 531 windows to gap-04's 58 M wall against 51. The box "
         "figure reproduces gap-04's own measured ~51 exactly, which is what makes the ring figure "
         "trustworthy. So `docs/DECISIONS.md` D13's '~11x cheaper' is true of the ring and false "
         "of the box, and `bench/m11-glass/probe.py` is the measurement that settled it before any "
         "of this was built (constraint 49, `docs/designs/REVIEW-FINDINGS.md` §3).\n"
         "THE PIXELS COME OUT OF A SCREENSHOT, because they cannot come from anywhere else: a "
         "`backdrop-filter` is applied by the compositor, `getImageData` reads a canvas, and a DOM "
         "rasteriser applies no filter at all. `scripts/png.py` decodes it and samples the band; "
         "the page publishes WHERE to sample in device pixels and never claims to have read it.\n"
         "THE BACKDROP IS A HARD BLACK/WHITE SEAM, which is constraint 50: over a flat backdrop "
         "`blur(flat) == flat` and every assertion here would pass with the blur switched off. The "
         "seam is placed at the midpoint of the caption's own rendered TEXT, so glass and glyphs "
         "both straddle it, and the bare backdrop is sampled too — without that reference, "
         "'spread' could be satisfied by a flat desktop.\n"
         "AND THE ASSERTION IS NOT 'MONOTONIC'. `PLAN.md` §5 asks for a monotonic gradient and "
         "MEASURED, A HARD STEP IS MONOTONIC: the bare seam, blur(0px), `none` and a severed chain "
         "all report a monotonic rise. What separates a ramp from a step is the CONCENTRATION of "
         "the transition — 0.078 for real glass against 1.000 for the bare step.\n"
         "THE CAPTION IS LEGIBLE BY ITS HALO, not by a colour. The same caption crosses black and "
         "white in one drag, so no (colour, background) pair has a contrast ratio; Windows 7 "
         "answers with a glow and the measurement is LOCAL contrast inside the glyph band, each "
         "side of the seam. Reading a declared `color` against a declared `background` is webxp's "
         "own defect (constraint 39).\n"
         "negative control: --negative no-blur keeps the isolation, the brightness and the "
         "additive layers and sets the standard deviation to zero. THE PAGE'S OWN SIX PROOFS ALL "
         "STAY GREEN under it — the geometry, the chain, the halo, the inert buttons and the focus "
         "pair are all unchanged — so the three screenshot clauses are the only thing in this "
         "suite that can catch a missing blur. That is the milestone. "
         "--negative no-glass is `backdrop-filter: none`, the control `PLAN.md` named, and it is "
         "the WEAKER cut: `REVIEW-FINDINGS` §8 measured that removing the property also removes "
         "the isolated group the additive layers blend into, so it moves the pixel for a reason "
         "unrelated to blurring. --negative sever puts `opacity:.99` on a wrapper and leaves the "
         "strips asking for blur(9px): the failure with no symptom. --negative no-halo collapses "
         "the caption's local contrast from 9.3:1 and 8.9:1 to 2.1:1 and 1.7:1. "
         "--negative no-isolation must come out BROKEN: no SAB, so no kernel and no window.",
)
def check_m11(env: Env) -> None:
    got = env.read(READ_M11, M11_SHAPE)

    if got["state"] == "error":
        env.unmeasurable(
            "www/m11.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured." % (got["why"] or "no reason given"))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m11.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no process runs and no window is framed — and the glass could "
            "still be DRAWN, which is exactly why the page refuses before it draws any."
            % (got["why"] or "no reason given"))
    if got["state"] != "done":
        env.unmeasurable("www/m11.html never reached a terminal state (state=%r)" % got["state"])

    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    env.expect_that("the kernel raised no error", not got["errors"],
                    "kernel errors: %s" % "; ".join(got["errors"][:4]))
    # TWO WINDOWS, because proof 6 cannot express "inactive" with one — and because a page that
    # framed nothing would satisfy several structural clauses vacuously.
    env.expect_that("two windows, both framed", got["live"] >= 2,
                    {"framesInTheDom": got["live"], "faults": got["faults"][:3]})

    def ev(name):
        return (got[name] or {}).get("evidence") or {}

    def section_ok(name):
        row = got[name]
        return bool(row and row.get("ok"))

    # ---- PROOF 1: the filtered area IS the ring --------------------------------------------
    r = ev("ring")
    env.expect_that("ring ok", section_ok("ring"), r)
    env.expect_that("the frame is FOUR separately filtered strips",
                    r.get("stripCount") == 4 and r.get("everyStripFilters") is True,
                    {"strips": r.get("parts"), "count": r.get("stripCount")})
    # AGAINST THE ONE FORMULA. M12's admission controller must call `aero.ringArea` rather than
    # restate it: a second copy is how a governor comes to account a frame nobody renders, which is
    # the ~17x under-read constraint 49 exists to forbid.
    env.expect_that("and their summed border boxes are what aero.ringArea says",
                    r.get("agreesWithFormula") is True,
                    {"rendered": r.get("renderedRingArea"), "formula": r.get("formulaRingArea"),
                     "box": r.get("box")})
    # AND THE CLAUSE THAT STOPS IT BEING VACUOUS: if the frame or the client area filtered too,
    # their border boxes would be the whole window and the ring would be a lie.
    env.expect_that("while the frame itself and the client area filter NOTHING",
                    r.get("frameFilter") == "none" and r.get("clientFilter") == "none"
                    and r.get("clientOpaque") is True,
                    {"frame": r.get("frameFilter"), "client": r.get("clientFilter"),
                     "clientBackground": r.get("clientBackground")})
    at = r.get("at640x440") or {}
    env.expect_that("so the ring is ~10x cheaper than the same window as one glass node",
                    (at.get("cheaperBy") or 0) >= 10.0 and (r.get("cheaperBy") or 0) > 5,
                    {"at640x440": at, "atThisWindow": r.get("cheaperBy"), "box": r.get("box")})

    # ---- PROOF 2: nothing severs the blur chain ---------------------------------------------
    c = ev("chain")
    env.expect_that("chain ok", section_ok("chain"), c)
    env.expect_that("no ancestor of any strip severs the blur chain",
                    (c.get("stripsChecked") or 0) >= 8 and not c.get("severed"),
                    {"checked": c.get("stripsChecked"), "severed": c.get("severed")})
    env.expect_that("and both additive layers sit INSIDE a strip, on plus-lighter",
                    (c.get("layerCount") or 0) >= 16
                    and c.get("everyLayerInsideAStrip") is True
                    and c.get("everyLayerAdditive") is True,
                    {"layers": c.get("layerCount"),
                     "inside": c.get("everyLayerInsideAStrip"),
                     "additive": c.get("everyLayerAdditive")})

    # ---- PROOF 3: the glass blurs, read out of the composited pixels -----------------------
    b = ev("blur")
    env.expect_that("blur ok", section_ok("blur"), b)
    env.expect_that("the caption straddles a hard black/white seam",
                    b.get("straddles") is True and bool(b.get("capFilter")),
                    {"seamDeviceX": b.get("seamDeviceX"), "caption": b.get("caption"),
                     "filter": b.get("capFilter")})
    # Sampled at the caption's vertical middle the run crosses the title's glyph edges, which are
    # hard steps: measured, 0.74 against 0.078 for the same glass clear of them. That would have
    # put the threshold on the wrong side of the answer.
    env.expect_that("and the band sampled is clear of the title glyphs",
                    b.get("bandIsTextFree") is True,
                    {"bandY": b.get("bandY"), "rows": b.get("bandRows"),
                     "textTop": b.get("textTop")})

    shot = env.shoot("m11-glass")
    try:
        img = Png.decode(shot.read_bytes())
    except Exception as error:                 # noqa: BLE001 - named, never swallowed
        env.unmeasurable("the screenshot at %s could not be decoded (%s), so no pixel below was "
                         "measured" % (_relative(shot), error))
    # VIEWPORT_SCALE, which is what this suite actually emulates. `DEVICE_SCALE` does not
    # exist, so the fallback raised NameError instead of falling back — reachable whenever
    # the page reports `done` with no blur evidence, which `?live=1` does by construction.
    dpr = b.get("dpr") or VIEWPORT_SCALE
    seam = int(b.get("seamDeviceX") or 0)

    def band(y, rows):
        """One sample run across the seam, or None if it fell outside the image — which is a
        geometry bug in the page, not a measurement, so it is reported rather than clamped."""
        try:
            _, lumas = band_profile(img, seam_x=seam, y=int(y), rows=int(rows),
                                    dpr=dpr, reach_css=M11_REACH_CSS)
        except Exception:                      # noqa: BLE001 - the decoder raises on a bad read
            return None
        return transition(lumas)

    # THE DEPTH THE PAGE PUBLISHED, not a constant here. A caption's text-free gap is about 7 device
    # rows at dpr 2 and 3 at dpr 1, so the page places the band in the gap it measured and says how
    # deep it made it; a fixed depth here would sample into the glyphs on any other display.
    rows = int(b.get("bandRows") or M11_BAND_ROWS)
    glass = band(b.get("bandY") or 0, rows)
    # The bare band has no text anywhere near it, so it keeps the full depth.
    bare = band((b.get("bareY") or 0) - M11_BAND_ROWS // 2, M11_BAND_ROWS)

    # THE REFERENCE FIRST. Without it "spread" could be satisfied by a flat backdrop, which is
    # exactly the defect constraint 50 names — so the bare seam has to read as a step before the
    # glass reading means anything.
    env.expect_that("the BARE backdrop reads as a hard step, so the seam is real",
                    bare is not None and bare.concentration >= M11_STEP_MIN
                    and bare.span >= 64.0,
                    {"bare": bare.as_dict() if bare else None, "want": {
                        "concentrationAtLeast": M11_STEP_MIN, "spanAtLeast": 64.0},
                     "seamDeviceX": seam, "shot": _relative(shot)})
    env.expect_that("and the glass reads as a SPREAD ramp, which a step cannot fake",
                    glass is not None and glass.concentration <= M11_SPREAD_MAX,
                    {"glass": glass.as_dict() if glass else None,
                     "want": {"concentrationAtMost": M11_SPREAD_MAX},
                     "control": b.get("control"), "shot": _relative(shot)})
    # And the band must have something to spread. A flat band has a concentration of 1.0 by this
    # arithmetic's own convention, but asserting the span says so in the register a reader needs.
    env.expect_that("while the band is not flat, which blur(flat) would be",
                    glass is not None and glass.span >= M11_SPAN_MIN,
                    {"span": glass.span if glass else None, "want": {"spanAtLeast": M11_SPAN_MIN},
                     "lumas": glass.as_dict()["lumas"] if glass else None})

    # ---- PROOF 4: the caption is legible at both ends of the seam --------------------------
    g = ev("legible")
    env.expect_that("legible ok", section_ok("legible"), g)
    env.expect_that("the caption carries a halo, and its glyphs cross the seam",
                    g.get("hasHalo") is True and g.get("glyphsStraddle") is True,
                    {"textShadow": g.get("textShadow"), "color": g.get("color"),
                     "text": g.get("text"), "textRect": g.get("textRect")})
    sides = {}
    for side in ("dark", "light"):
        box = g.get(side)
        try:
            sides[side] = local_range(img, box) if box else None
        except Exception:                      # noqa: BLE001
            sides[side] = None
    env.expect_that("the caption is legible over the BLACK side of the seam",
                    bool(sides["dark"]) and (sides["dark"]["ratio"] or 0) >= M11_CONTRAST_MIN,
                    {"dark": sides["dark"], "want": {"ratioAtLeast": M11_CONTRAST_MIN},
                     "box": g.get("dark")})
    # THE SIDE THAT NEEDS THE HALO. White glyphs over a bright blurred backdrop have no contrast at
    # all without a dark glow, which is why one text colour cannot answer for both.
    env.expect_that("and over the WHITE side, which no single text colour manages",
                    bool(sides["light"]) and (sides["light"]["ratio"] or 0) >= M11_CONTRAST_MIN,
                    {"light": sides["light"], "want": {"ratioAtLeast": M11_CONTRAST_MIN},
                     "box": g.get("light")})

    # ---- PROOF 5: the caption's commands are live, and a minimize round trip returns the box ----
    #
    i = ev("caption")
    env.expect_that("caption ok", section_ok("caption"), i)
    buttons = i.get("buttons") or []
    env.expect_that("minimize and maximize are live, drawn and labelled",
                    i.get("live") is True,
                    {"buttons": buttons})
    # THE WIRING AND THE GEOMETRY TOGETHER. `disabled === false` on its own is the live-looking
    # button that does nothing; and a minimize that came back somewhere else would be a close with
    # extra steps. The state is read out of the KERNEL's own report, not the page's.
    env.expect_that("and a minimize round trip returns the window to the same box",
                    i.get("roundTripped") is True,
                    {"wentMs": i.get("wentMs"), "backMs": i.get("backMs"),
                     "stateWhileMinimized": i.get("stateWhileMinimized"),
                     "before": i.get("before"), "after": i.get("after"),
                     "boxUnchanged": i.get("boxUnchanged")})
    # A REAL MOUSE DRAG FROM EACH OF THEM, and `btn.click()` on its own proved nothing:
    # `HTMLElement.click()` returns early for a disabled form control, so no event was dispatched
    # and "the box did not move" could not have failed however the buttons behaved. A press, some
    # movement and a release is the gesture that actually moves a window — and it is also what
    # tests that the press does not fall through to the caption underneath and start a drag there.
    moved = []
    for row in (i.get("buttons") or []):
        at = row.get("at") or {}
        if not at:
            continue
        before_box = env.page.evaluate(READ_M11_BOX)
        # `mouse_drag` takes mappings, not tuples.
        mouse_drag(env.page, at, {"x": at["x"] + 40, "y": at["y"] + 24})
        after_box = env.page.evaluate(READ_M11_BOX)
        moved.append({"button": row.get("name"), "from": at,
                      "before": before_box, "after": after_box,
                      "same": before_box == after_box})
    env.expect_that("and a REAL mouse drag from either of them does not move the window",
                    len(moved) == 2 and all(m["same"] for m in moved),
                    {"drags": moved,
                     "pageClickBox": {"before": i.get("before"), "after": i.get("after")}})
    env.expect_that("while the close box is still live", i.get("closeEnabled") is True,
                    {"closeEnabled": i.get("closeEnabled"), "width": i.get("closeWidth")})
    # AND END PROCESS IS NOT OFFERED ON A HEALTHY WINDOW. `src/wm/window.mjs` sets `hidden`
    # correctly and M7 asserts on that; an AUTHOR `display` declaration beats the UA stylesheet's
    # `[hidden] { display: none }`, and `.title-box` carries `display: grid` — so this skin offered
    # the kill affordance on every healthy window from the moment it existed, and M7's check could
    # not see it because M7's page is unskinned. Found by looking at a screenshot of the real
    # desktop, which is why the clause reads the COMPUTED style and not the attribute.
    env.expect_that("and End Process is not offered on a window that is responding",
                    i.get("endNotOffered") is True,
                    {"hiddenAttribute": i.get("endHiddenAttr"), "display": i.get("endDisplay"),
                     "health": i.get("health")})

    # ---- PROOF 6: inactive glass is brighter and less tinted -------------------------------
    f = ev("focus")
    env.expect_that("focus ok", section_ok("focus"), f)
    # `documentHasFocus` travels with this one so a failure names its cause: `:focus-within` matches
    # nothing in an unfocused document, so without it BOTH windows read inactive and the pair cannot
    # be compared. The suite drives Chrome with focus emulation on; headless Firefox does not, and
    # `bench/m7-win/firefox.py --page m11` reports exactly that.
    env.expect_that("an inactive window passes MORE backdrop through, not less",
                    f.get("inactivePassesMoreBackdrop") is True
                    and f.get("focusIsDistinct") is True,
                    {"active": f.get("activeBlurBalance"),
                     "inactive": f.get("inactiveBlurBalance"),
                     "focusIsDistinct": f.get("focusIsDistinct"),
                     "documentHasFocus": f.get("documentHasFocus")})
    env.expect_that("and tints it LESS, which one opacity value cannot express",
                    f.get("inactiveTintsLess") is True,
                    {"activeAlpha": f.get("activeTintAlpha"),
                     "inactiveAlpha": f.get("inactiveTintAlpha"),
                     "scale": f.get("expectedTintScale")})
    env.expect_that("and the remap is 0.4*b + 0.6, measured off the computed filter",
                    f.get("matchesTheRemap") is True,
                    {"got": f.get("inactiveBlurBalance"),
                     "want": f.get("expectedInactiveBlurBalance")})

    env.expect("verdict is ok", got["verdict"], "ok")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m11.html", env.served_matches_disk(env.document),
                    "the m11.html served does not match www/m11.html on disk")
