"""The m8 check, split out of check.py, which imports this module at its bottom."""

import json

from check import (
    Control, Env, M8_DOCUMENT, M8_DONE, M8_LABELS, M8_READY, M8_SHAPE, READ_M8, Root, check,
    mouse_drag,
)


@check(
    name="m8",
    milestone="m8",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.NO_DRAW),
    labels=M8_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M8_DOCUMENT,
    ready_expr=M8_READY,
    ready_what="globalThis.M8 reaching done/aborted/error, or phase 'await-pointer' (www/m8.html)",
    # 1 s measured for the whole page over four fresh kernels: no proof here waits on a threshold,
    # so this is the fastest window check. The bound is generous for the reason M5's is - a
    # program parked in `poll` raises no error, so a wedge must end as a BROKEN check carrying the
    # page's own state rather than as a suite that never returns.
    ready_timeout=300.0,
    refusal_expr="globalThis.M8 && globalThis.M8.state",
    refusal_want="aborted",
    note="A PROCESS PUTS PIXELS IN ITS OWN WINDOW, AND HOLDS NOTHING. The surface is kernel-owned "
         "and a process draws by sending a DISPLAY LIST through the channel it already has - one "
         "syscall per batch, not per operation. `docs/DECISIONS.md` D31 is the choice and "
         "constraint 219 is the measurement that forced it: a transferred `OffscreenCanvas` does "
         "NOT arrive at a process that is spinning, and does not arrive at one parked in "
         "`Atomics.wait`, which is the state a process is in during the very syscall that would "
         "carry it. `bench/m8-surface/probe.py` is that measurement, and it ran before any of "
         "this was built.\n"
         "THE PATTERN IS A SHIPPED PROGRAM'S, not a fixture's. `src/bin/paint.mjs -t` draws it and "
         "exports the ops it drew, so this check derives what it expects instead of agreeing a "
         "list of coordinates with the thing it is checking - and `paint` with no arguments is a "
         "window you can draw in with the mouse.\n"
         "THE PIXELS ARE READ BACK OUT OF THE CANVAS the browser painted, at the centre of each "
         "square, plus one pixel NOTHING drew on - which is what stops a canvas filled entirely "
         "with one colour from satisfying the rest. `src/abi.mjs` renders a colour for both "
         "purposes (`cssColor` for a canvas, `pixelColor` for a pixel read back), because the two "
         "APIs disagree about alpha and a check that rendered it itself reported four correct "
         "pixels as four failures.\n"
         "THE DRAG IS REAL MOUSE INPUT through `Input.dispatchMouseEvent`, at coordinates the page "
         "publishes from the canvas's own bounding rectangle: the canvas is SCALED by CSS, so "
         "nothing else knows where a surface pixel is on screen. Several moves and not one, "
         "because a program that draws from the last point to this one needs two points.\n"
         "negative control: --negative no-draw makes `win_draw` accept its batch, count it and "
         "discard it. Seven labels red and twenty-three intact - the surface is still created, the "
         "batch is still reported, the real pointer events still reach the process and it still "
         "draws in response, and the budget and the cell refusal are untouched. "
         "--negative no-isolation must come out BROKEN: no SAB, so no kernel and no surface.",
)
def check_m8(env: Env) -> None:
    # ---- send the drag, then wait for the page to finish ----------------------------------
    phase = env.page.evaluate("globalThis.M8 && globalThis.M8.phase")
    state = env.page.evaluate(M8_DONE)
    if not phase and not state:
        env.unmeasurable(
            "www/m8.html satisfied its ready expression and then reported neither a phase nor a "
            "terminal state, so no pointer event was sent and nothing below was measured")
    if phase == "await-pointer":
        drag = env.page.evaluate("JSON.stringify(globalThis.M8.drag || null)")
        if not drag or drag == "null":
            env.unmeasurable(
                "www/m8.html asked for a pointer drag and published no coordinates, so there was "
                "nowhere to send one")
        where = json.loads(drag)
        # DECLARED BEFORE THE FIRST EVENT. The page cannot otherwise tell this check's drag from a
        # person's - both are trusted - and it would report a hand-driven session as a failed one.
        env.page.evaluate("globalThis.M8.driver = 'check'")
        mouse_drag(env.page, where["from"], where["to"])
        env.settle(M8_DONE, timeout=240.0,
                   what="globalThis.M8.state reaching done after the drag was sent")

    got = env.read(READ_M8, M8_SHAPE)

    if got["state"] == "error":
        env.unmeasurable(
            "www/m8.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured." % (got["why"] or "no reason given"))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m8.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no process runs, no window is created and no surface exists."
            % (got["why"] or "no reason given"))
    if got["state"] != "done":
        env.unmeasurable("www/m8.html never reached a terminal state (state=%r)" % got["state"])

    sections = ("pattern", "pointer", "budget", "textmode")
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

    # ---- PROOF 1: the pattern is on the canvas -------------------------------------------
    p = ev("pattern")
    probes = p.get("probes") or []
    wrong = p.get("wrong") or []
    surfaces = p.get("surfaces") or {}
    env.expect_that("pattern ok", section_ok("pattern"), p)
    env.expect_that("the process got a surface and the page made a canvas for it",
                    len(surfaces) == 1 and p.get("surfacedMs", -1) >= 0,
                    {"surfaces": surfaces, "framedMs": p.get("framedMs"),
                     "surfacedMs": p.get("surfacedMs")})
    env.expect_that("the program reported the batch it sent",
                    ((p.get("result") or {}).get("batches") or 0) >= 1
                    and ((p.get("result") or {}).get("ops") or 0) == len(p.get("pattern") or []),
                    {"result": p.get("result"), "ops": len(p.get("pattern") or [])})
    # THE MILESTONE'S OWN ASSERTION. Every filled square, read back at its centre.
    env.expect_that("and every pixel of the pattern is on the canvas",
                    len(probes) >= 4 and not wrong,
                    {"probes": probes, "wrong": wrong})
    # AND THE ONE THAT STOPS IT BEING VACUOUS: a canvas filled entirely with the pattern's own
    # colour would satisfy the clause above.
    env.expect_that("while a pixel nothing drew on is still the paper colour",
                    bool(p.get("paper"))
                    and (p.get("paper") or {}).get("got") == (p.get("paper") or {}).get("want"),
                    {"paper": p.get("paper")})
    # The page's own count against the kernel's: a replay that dropped an op, or one that did not
    # recognise it, is a different defect from a pixel in the wrong place.
    first = next(iter(surfaces.values()), {})
    env.expect_that("and the page replayed exactly the ops the kernel forwarded",
                    first.get("ops") == len(p.get("pattern") or []) and first.get("unknown") == 0,
                    {"surface": first, "sent": len(p.get("pattern") or [])})

    # ---- PROOF 2: a real drag, and the pixels under it ------------------------------------
    q = ev("pointer")
    host = q.get("hostStats") or {}
    result = q.get("result") or {}
    env.expect_that("pointer ok", section_ok("pointer"), q)
    # REAL EVENTS, NOT SYNTHESISED ONES. `drivenBy` is the page's own account of which happened
    # and the host's counter is the browser's; both are asserted, because the page's account could
    # be wrong and the count alone would not say the page had stopped to be driven.
    env.expect_that("a real mouse drag reached the process as pointer events",
                    q.get("drivenBy") == "check" and (host.get("pointers") or 0) > 0
                    and (result.get("pointers") or 0) > 2,
                    {"drivenBy": q.get("drivenBy"), "host": host.get("pointers"),
                     "process": result.get("pointers")})
    env.expect_that("and the process drew in response", (result.get("strokes") or 0) > 0,
                    {"result": result})
    env.expect_that("and the pixels under the drag changed",
                    q.get("paintedMs", -1) >= 0 and q.get("after") != q.get("before"),
                    {"before": q.get("before"), "after": q.get("after"),
                     "paintedMs": q.get("paintedMs")})
    env.expect_that("while a corner the drag never reached did not",
                    q.get("untouched") == q.get("before"),
                    {"untouched": q.get("untouched"), "before": q.get("before")})
    # A SURFACE EMITS FOCUS EVENTS, which it stopped doing when the text widget it replaced took
    # its focus listeners with it (constraint 225). The drag's own pointerdown focuses the canvas,
    # so a run that saw a pointer must have seen a focus too.
    env.expect_that("and the surface reported a focus change",
                    (result.get("focus") or 0) > 0, {"result": result})

    # ---- PROOF 3: the budget refuses and releases ----------------------------------------
    b = ev("budget")
    br = b.get("result") or {}
    env.expect_that("budget ok", section_ok("budget"), b)
    env.expect_that("a surface larger than the per-surface cap is EINVAL",
                    br.get("tooBig") == "EINVAL", {"tooBig": br.get("tooBig")})
    # ENOMEM AND NOT EAGAIN, asserted by name: the budget is a ceiling, and a caller told to try
    # again would try for ever.
    env.expect_that("the budget refuses with ENOMEM, which is a ceiling and not a transient",
                    br.get("refusedWith") == "ENOMEM",
                    {"refusedWith": br.get("refusedWith"), "rounds": br.get("rounds")})
    env.expect_that("after granting several window-sized surfaces",
                    (br.get("granted") or 0) >= 2, {"granted": br.get("granted")})
    env.expect_that("and destroying the windows gives the area back",
                    br.get("released") == "ESUCCESS", {"released": br.get("released")})
    env.expect_that("the kernel accounts no surface once they are gone",
                    (b.get("wins") or {}).get("surfacePx") == 0
                    and (b.get("wins") or {}).get("surfaces") == 0,
                    {"wins": b.get("wins")})

    # ---- PROOF 4: one content mode per window --------------------------------------------
    t = ev("textmode")
    tr = t.get("result") or {}
    env.expect_that("textmode ok", section_ok("textmode"), t)
    env.expect_that("a surfaced window refuses cells with EINVAL",
                    tr.get("cellsRefused") == "EINVAL",
                    {"cellsRefused": tr.get("cellsRefused")})
    # AND THE WINDOW STILL WORKS, which is what makes the refusal about the MODE rather than about
    # a window that stopped answering.
    env.expect_that("while a draw on the same window still succeeds",
                    tr.get("drewAfter") == "ESUCCESS", {"drewAfter": tr.get("drewAfter")})
    # FOUR REFUSALS AND ONE ACCEPTANCE, each by errno. `win_draw` was the one handler that did not
    # bound its byte length by MAX_INLINE, and `subarray` CLAMPS rather than throwing — so an
    # oversized batch was truncated, charged as 2,043.875 ops and reported as a SUCCESS
    # (constraint 225). The honest call in the same breath is what makes the refusals specific.
    bad = tr.get("badOps") or {}
    env.expect_that("and a batch that lies about its own size is refused four ways",
                    bad.get("tooMany") == "EINVAL" and bad.get("tooFew") == "EINVAL"
                    and bad.get("zero") == "EINVAL" and bad.get("negative") == "EINVAL"
                    and bad.get("honest") == "ESUCCESS",
                    {"badOps": bad})

    env.expect("verdict is ok", got["verdict"], "ok")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m8.html", env.served_matches_disk(env.document),
                    "the m8.html served does not match www/m8.html on disk")
