"""The m17 check, split out of check.py, which imports this module at its bottom."""

from typing import Any, Dict, Tuple

from check import (
    Control, Env, M17_DOCUMENT, M17_LABELS, M17_READY, M17_SHAPE, READ_M17, Root, VIEWPORT_SCALE,
    _M17_PROOFS, _page_blame, check, drive_gestures,
)


#: How long the driver waits for www/m17.html to reach a terminal state.
#:
#: THE PAGE HAS A WALL-TIME FLOOR AND IT IS NOT A BUDGET: proof 3's fixture is `files --no-drain`
#: holding its event loop for 28 s, and the program resumes only when that hold ends. On top of it
#: sit the staging (a 40-entry directory, two programs, a re-place) and the stream itself — 300
#: `Input.dispatchMouseEvent` round trips at about 24 ms each plus a 10 ms pace, so about 10 s.
#: Measured at about 42 s at dpr 1. This is a ~4x margin on that, because the one thing a smaller
#: number buys is a BROKEN run on a slower machine.
M17_TIMEOUT = 240.0


def _m17_record(env: Env, got: Dict[str, Any], proof: str,
                table: Tuple[Tuple[str, str, Tuple[str, ...]], ...]) -> None:
    """One expectation per clause the page publishes for one proof.

    ONE EXPECTATION PER CLAUSE AND NOT ONE PER PROOF, because `--negative no-clip` names a single
    clause: a check that recorded "proof 2 passed" could not tell a control that broke the header
    pixel from one that broke the clamp, and a control satisfied by any failure verifies nothing.
    """
    evidence = (got[proof] or {}).get("evidence") or {}
    for label, clause, keys in table:
        env.expect_that(label, evidence.get(clause) is True,
                        {"proof": proof, "clause": clause,
                         **{key: evidence.get(key) for key in keys}})


@check(
    name="m17",
    milestone="m17",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.NO_CLIP, Control.RAW_WHEEL,
              Control.UNCLAMPED_SCROLL, Control.NO_WHEEL_COALESCE),
    labels=M17_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M17_DOCUMENT,
    ready_expr=M17_READY,
    ready_what="globalThis.M17 reaching done/aborted/error, or asking for its first gesture "
               "(www/m17.html?proofs=1)",
    ready_timeout=300.0,
    refusal_expr="globalThis.M17 && globalThis.M17.state",
    refusal_want="aborted",
    note="THE WHEEL, THE CLIP, AND A LIST THAT SCROLLS — the first REAL WHEEL this suite has ever "
         "dispatched, and `_perform_gesture` grew a `wheel` kind for it. The delta is in DEVICE "
         "px: a CDP-dispatched wheel delta is device px and the `wheel` event delivers `deltaY / "
         "devicePixelRatio` (constraint 297, fitted 12/12 across four deltas and three ratios in "
         "bench/m17-wheel/probe.py), so the page scales what it asks for and no clause here "
         "asserts against the number that was dispatched.\n"
         "`gapMs` IS PART OF THE MEASUREMENT. A non-passive `wheel` listener makes the compositor "
         "wait for the main thread's ack, and unacked events are coalesced BEFORE script sees "
         "them: an unpaced 300-notch burst into the held window arrived as 75 records, which "
         "would credit the transport with the kernel's coalescing and leave --negative "
         "no-wheel-coalesce unable to lap a 256-record ring. At 10 ms, 300 of 300 arrive, and "
         "`the page routed every notch` is the clause that says so.\n"
         "TWO OF THE PLAN'S THREE CONTROLS SELECT NO WORLD, AND THE PAGE REFUSES RATHER THAN "
         "RUNNING GREEN. --negative unclamped-scroll needs an `--unclamped-scroll` flag in "
         "src/bin/files.mjs, where `scrollBy` owns the clamp; --negative no-wheel-coalesce needs a "
         "bench-gated `cfg.noWheelCoalesce` branch in src/kernel/kernel.mjs calling the "
         "`setWheelCoalesce` that src/kernel/wins.mjs already exports. Both are registered as "
         "UNMEASURABLE with the address, because the alternative is a control that runs the "
         "shipped code and reports it as evidence for itself. `it clamped at both ends` is "
         "therefore a clause no control yet turns, and `node bench/m17-wheel/probe.mjs` is the "
         "only driver of the appending kernel.\n"
         "negative controls: --negative no-clip counts the `DL_CLIP` op and does not apply it, so "
         "an overhanging row paints over the header — and it bites only because proof 2 first "
         "HUNTS for an offset at which a row really overhangs the clip's edge, without which the "
         "clause is about an empty band. --negative raw-wheel drops the surface scale out of the "
         "posted delta and turns the ONE clause that does not read the host's own conversion "
         "back; it is arithmetically a no-op at dpr 1, so the ratio the page rendered at is a "
         "clause of its own. --negative no-isolation must come out BROKEN: no SAB, no kernel, no "
         "window, nothing to queue a notch in.",
)
def check_m17(env: Env) -> None:
    performed = drive_gestures(env, "M17", timeout=M17_TIMEOUT)
    got = env.read(READ_M17, M17_SHAPE)
    if got["state"] == "error":
        # THE PAGE'S REFUSALS COME OUT HERE, and two of them are controls: `unclamped_scroll` and
        # `no_wheel_coalesce` both select worlds nothing in src/ builds, and the page says so with
        # the address rather than running the shipped code. BROKEN is the declared outcome for
        # both, so this path is what satisfies them.
        env.unmeasurable(
            "www/m17.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured.%s" % (got["why"] or "no reason given", _page_blame(got)))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m17.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no process runs, no window is framed and there is nothing for a "
            "wheel record to be queued in.%s" % (got["why"] or "no reason given",
                                                 _page_blame(got)))
    if got["state"] != "done":
        env.unmeasurable("www/m17.html never reached a terminal state (state=%r)%s"
                         % (got["state"], _page_blame(got)))

    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    env.expect_that("the kernel raised no error", not got["errors"],
                    {"errors": got["errors"][:4]})
    # THE RATIO, AND IT IS HERE FOR A CONTROL'S SAKE. `--negative raw-wheel` drops the surface
    # scale, which is arithmetically nothing at dpr 1 — so a run whose viewport silently came up
    # at ratio 1 would report that control as moving no clause and call it a held expectation.
    env.expect_that("the page rendered at the ratio the run asked for",
                    abs(float(got["dpr"]) - VIEWPORT_SCALE) < 1e-6,
                    {"devicePixelRatio": got["dpr"], "viewportScale": VIEWPORT_SCALE})
    # AND IT WAS REALLY DRIVEN. Every figure below comes from a wheel this driver dispatched; a
    # page that finished without asking for one would have measured a list nobody turned a wheel
    # over and still produced an offset.
    env.expect_that("the page was really driven",
                    performed >= 5 and got["gestures"] == performed,
                    {"performed": performed, "pageLogged": got["gestures"],
                     "phase": got["phase"]})
    # AND THE WORLD IS THE ONE ASKED FOR, read back out of the modules that own the switches —
    # `surfaceControlsInForce` and the host's own — rather than out of the page's query parsing.
    # The two cfg-only flags are checked against the document, because the page refuses them
    # before anything is in force at all.
    cfg = got["cfg"] or {}
    live = got["controls"] or {}
    env.expect_that("the controls the page reports are the ones asked for",
                    bool(live) and bool(cfg.get("proofs"))
                    and bool(live.get("noClip")) == bool(cfg.get("noClip"))
                    and bool(live.get("rawWheel")) == bool(cfg.get("rawWheel"))
                    and bool(cfg.get("noClip")) == ("no_clip=1" in env.document)
                    and bool(cfg.get("rawWheel")) == ("raw_wheel=1" in env.document)
                    and bool(cfg.get("noWheelCoalesce")) == ("no_wheel_coalesce=1" in env.document)
                    and bool(cfg.get("unclampedScroll")) == ("unclamped_scroll=1" in env.document),
                    {"asked": cfg, "inForce": live, "document": env.document})

    for proof, table in _M17_PROOFS:
        _m17_record(env, got, proof, table)

    env.expect("the page's own verdict is ok", got["verdict"], "ok")

    # AN ARTIFACT AND NOT AN ASSERTION: a clipped list and an unclipped one differ by one band of
    # pixels, and the clause that reads it reads a single pixel out of the surface rather than out
    # of this PNG (constraint 40).
    env.shoot("m17-scroll")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m17.html", env.served_matches_disk(env.document),
                    "the m17.html served does not match www/m17.html on disk")
