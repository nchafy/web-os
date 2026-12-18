"""The m10 check, split out of check.py, which imports this module at its bottom."""

import json

from check import (
    Control, Env, M10_DOCUMENT, M10_DONE, M10_LABELS, M10_READY, M10_SHAPE, READ_M10, Root, check,
    mouse_drag,
)


@check(
    name="m10",
    milestone="m10",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.TEXT_ONLY, Control.NO_DROP),
    labels=M10_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M10_DOCUMENT,
    ready_expr=M10_READY,
    ready_what="globalThis.M10 reaching done/aborted/error, or phase 'await-pointer' "
               "(www/m10.html)",
    # 9 s measured over five fresh kernels: four proofs, nine processes, two surfaces and a real
    # drag. The bound is generous for M5's reason - a program parked in `poll` raises no error, so
    # a wedge must end as a BROKEN check carrying the page's own state rather than as a suite that
    # never returns.
    ready_timeout=300.0,
    refusal_expr="globalThis.M10 && globalThis.M10.state",
    refusal_want="aborted",
    note="A CLIPBOARD CALL WITH NO FORMAT TAG IS AN ABI DEFECT, not a missing feature, and that "
         "is what this milestone removes. `docs/designs/REVIEW-FINDINGS.md` section 2: "
         "`clipboard_write(bytes)` 'leaves a receiver structurally unable to distinguish a pasted "
         "PNG from pasted UTF-8'. So the untyped pair is deleted and five `dataobj_*` calls "
         "replace it - create, set, get, offer, open - and the clipboard and a drag are the same "
         "object published to two places (constraint 240).\n"
         "THE PAYLOAD IS THE KERNEL'S, which is the whole reason either gesture works. A "
         "clipboard whose bytes lived in the copying process would be empty the moment that "
         "process exited: this check KILLS the copier with End Process and pastes afterwards. A "
         "drag whose bytes lived in the source could not survive the source dying mid-gesture, "
         "which the review names as the requirement (constraint 241).\n"
         "THE DRAG IS A REAL MOUSE, through `Input.dispatchMouseEvent` at coordinates the page "
         "publishes from its own canvas rectangle - a surface is positioned by the clamp and "
         "scaled by CSS, so nothing outside the page knows where a file row is. A synthesized "
         "drag exercises the page and not the browser's pointer capture, so the clause that needs "
         "a trusted gesture reports NOT MEASURED rather than passing.\n"
         "AND THE PIXELS ARE READ BACK. 'The bytes arrived' is asserted from the receiver's own "
         "report of the FORMAT they arrived under, and the picture is asserted from "
         "`getImageData` on the canvas the browser painted - the logo's amber corner pixel beside "
         "its blue neighbour, so 'it is amber everywhere' cannot pass (constraints 40, 224).\n"
         "negative control: --negative text-only makes every object offer TEXT alone - "
         "`PLAN.md` section 5's own words, 'the image paste must fail cleanly, not silently paste "
         "a path'. Both gestures must still run end to end and the REFUSAL proof must hold. "
         "--negative no-drop delivers no drop at all: the clipboard half must be untouched. "
         "--negative no-isolation must come out BROKEN: no SAB, so no kernel, no windows and no "
         "clipboard.",
)
def check_m10(env: Env) -> None:
    # ---- send the real drag, then wait for the page to finish ------------------------------
    phase = env.page.evaluate("globalThis.M10 && globalThis.M10.phase")
    state = env.page.evaluate(M10_DONE)
    if not phase and not state:
        env.unmeasurable(
            "www/m10.html satisfied its ready expression and then reported neither a phase nor a "
            "terminal state, so no drag was sent and nothing below was measured")
    if phase == "await-pointer":
        where = env.page.evaluate("JSON.stringify(globalThis.M10.drag || null)")
        if not where or where == "null":
            env.unmeasurable(
                "www/m10.html asked for a drag between two windows and published no coordinates, "
                "so there was nowhere to send one")
        d = json.loads(where)
        # DECLARED BEFORE THE DRAG. The page cannot otherwise tell this check's gesture from a
        # person's - both are trusted - and it would report a hand-driven session as a failed one.
        env.page.evaluate("globalThis.M10.driver = 'check'")
        mouse_drag(env.page, d["from"], d["to"])
        env.page.evaluate("globalThis.M10.dragDone = true")
        env.settle(M10_DONE, timeout=240.0,
                   what="globalThis.M10.state reaching done after the drag was sent")

    got = env.read(READ_M10, M10_SHAPE)

    if got["state"] == "error":
        env.unmeasurable(
            "www/m10.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured." % (got["why"] or "no reason given"))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m10.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no process runs, no window is created and there is no clipboard to "
            "put anything on." % (got["why"] or "no reason given"))
    if got["state"] != "done":
        env.unmeasurable("www/m10.html never reached a terminal state (state=%r)" % got["state"])

    sections = ("copy", "drag", "refuse", "account")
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

    # ---- PROOF 1: an image through the clipboard, across processes, the copier killed -------
    a = ev("copy")
    env.expect_that("copy ok", section_ok("copy"), a)
    # TWO FORMATS FROM ONE FILE: the path list a file manager wants and the bytes an image view
    # wants. Windows' own answer, and the reason is a receiver that can read only one of them.
    env.expect_that("the copy offered a path list AND the image",
                    (a.get("formats") or []) == ["paths", "bitmap"],
                    {"formats": a.get("formats"), "copier": a.get("copier")})
    clip = a.get("clipboard") or {}
    env.expect_that("the clipboard holds one object, with both formats",
                    (clip.get("formats") or []) == ["paths", "bitmap"],
                    {"clipboard": clip, "objects": a.get("objects")})
    # THE COPIER IS KILLED AND THE PAYLOAD IS INTACT. End Process is the kernel's own teardown
    # path and it closes every fd: if the clipboard's bytes were the copier's, this is where they
    # would disappear (constraint 241). Without this clause the proof would also pass for a
    # clipboard that was a handle into a live process's memory.
    env.expect_that("and the process that copied it was killed, payload intact",
                    a.get("copierGoneMs", -1) >= 0
                    and (a.get("afterKill") or {}).get("bytes") == a.get("bytesHeld")
                    and (a.get("afterKill") or {}).get("refs") == 1,
                    {"gone": a.get("copierGoneMs"), "held": a.get("bytesHeld"),
                     "after": a.get("afterKill"), "procs": a.get("procs")})
    # AND A PROGRAM READS IT OFF A PATH, which is the only reading of this a person has from a
    # prompt: `/proc/dataobj` is regenerated per read like everything else in `/proc`.
    #
    # THE PATTERN IS THE OFFER AND NOT THE WORD `clipboard:`, because that label is printed even
    # for an empty slot — so the first version of this clause passed against a kernel holding
    # nothing, which is the world `--negative text-only` produces. Found by a critic.
    env.expect_that("a program reads the clipboard out of /proc/dataobj",
                    (a.get("grep") or {}).get("exit") == 0
                    and ((a.get("grep") or {}).get("matched") or 0) >= 1,
                    {"grep": a.get("grep")})
    shown = a.get("shown") or {}
    env.expect_that("the paste drew the image",
                    a.get("drewMs", -1) >= 0 and shown.get("source") == "clipboard"
                    and shown.get("drawn") is True
                    and (shown.get("bitmap") or {}).get("w") == 16,
                    {"drewMs": a.get("drewMs"), "shown": shown, "surface": a.get("surface")})
    # THE CORNER PIXEL, read back out of the canvas the browser painted. It is the one an
    # upside-down or mirrored render would move, and it is asserted BESIDE its neighbour so a
    # window filled with one colour cannot pass (constraint 40).
    env.expect_that("and the pixels are the logo's own",
                    a.get("corner") == cfg.get("AMBER") and a.get("edge") == cfg.get("BLUE"),
                    {"corner": a.get("corner"), "edge": a.get("edge"), "cfg": cfg,
                     "at": a.get("cornerAt")})

    # ---- PROOF 2: a REAL mouse drags a row from one process's window into another's ---------
    b = ev("drag")
    data = b.get("data") or {}
    env.expect_that("drag ok", section_ok("drag"), b)
    # THE THRESHOLD'S LOWER EDGE. A press alone must not start a drag, or every click on a row
    # would begin a gesture the next release cancels.
    env.expect_that("a press and a 1 px move start no drag",
                    b.get("dragAfterNudge") is None,
                    {"dragAfterNudge": b.get("dragAfterNudge")})
    env.expect_that("the kernel ran exactly one drag session", data.get("drags") == 1,
                    {"data": data, "host": b.get("hostStats")})
    # THE RECEIVER'S OWN COUNT. The kernel's global one is not it: the gesture begins inside the
    # SOURCE's window, so the first sample enters that one - a drag's own window is a legitimate
    # target.
    env.expect_that("the target was entered once",
                    ((b.get("viewer") or {}).get("enters") or 0) == 1
                    and (data.get("enters") or 0) >= 1,
                    {"viewerEnters": (b.get("viewer") or {}).get("enters"), "data": data})
    env.expect_that("the drop was delivered",
                    data.get("drops") == 1 and data.get("dropsLost") == 0,
                    {"data": data})
    # THE SOURCE'S RECEIPT, which a MOVE source cannot do without: effect 0 means the bytes went
    # nowhere and the original must stay.
    effects = ((b.get("source") or {}).get("effects") or [])
    env.expect_that("and the source was told the effect",
                    len(effects) == 1
                    and effects[0].get("effect") == cfg.get("DOBJ_EFFECT_COPY"),
                    {"effects": effects, "cfg": cfg})
    # THE MILESTONE'S OWN PROOF SENTENCE: "assert the bytes arrived under the image format".
    drop = b.get("shown") or {}
    env.expect_that("the bytes arrived under the image format",
                    drop.get("source") == "drop"
                    and (drop.get("bitmap") or {}).get("w") == 16
                    and (drop.get("bitmap") or {}).get("h") == 16
                    and (drop.get("bitmap") or {}).get("bytes", 0) > 0,
                    {"shown": drop, "viewer": b.get("viewer")})
    env.expect_that("the receiver drew them",
                    drop.get("drawn") is True and b.get("drewMs", -1) >= 0,
                    {"shown": drop, "drewMs": b.get("drewMs"), "surface": b.get("surface")})
    env.expect_that("and the pixels on its canvas are the logo's",
                    b.get("corner") == cfg.get("AMBER") and b.get("edge") == cfg.get("BLUE"),
                    {"corner": b.get("corner"), "edge": b.get("edge")})
    # AND THE PAYLOAD GOES BACK. The drop's fd was closed by the receiver, which is where a
    # kernel-owned allocation returns to the budget.
    #
    # MEASURED AFTER THE RECEIVER IS GONE, which is what this clause has always SAID. `data` is read
    # while the viewer still holds its window, and that passed only while the viewer held no object
    # of its own; `img` now holds its blit pool there - 692,232 bytes for a 416x416 picture - so the
    # live figure is non-zero BY DESIGN. Both readings are kept: the live one is the evidence
    # something was held, `dataAfter` that it came back.
    env.expect_that("the payload was released once the receiver closed it",
                    b.get("dataAfter") == 0 and (data.get("pending") or []) == [],
                    {"whileAlive": data.get("bytes"), "afterItClosed": b.get("dataAfter"),
                     "pending": data.get("pending")})
    env.expect_that("driven by a REAL mouse", b.get("drivenBy") == "check",
                    {"drivenBy": b.get("drivenBy")})

    # ---- PROOF 3: a text-only object is refused by name, and no path is drawn ---------------
    c = ev("refuse")
    env.expect_that("refuse ok", section_ok("refuse"), c)
    env.expect_that("a text file is copied as text, with no image format",
                    "text" in (c.get("formats") or [])
                    and "bitmap" not in (c.get("formats") or [])
                    and "png" not in (c.get("formats") or []),
                    {"formats": c.get("formats")})
    # THE REFUSAL IS THE KERNEL'S ERRNO AND NOT THE PROGRAM'S OPINION: `img` asks for the
    # bitmap on purpose so the name in its report is the one the kernel answered (constraint 247).
    env.expect_that("the image view refused it as ENOTSUP",
                    (c.get("shown") or {}).get("refused") == "ENOTSUP",
                    {"shown": c.get("shown")})
    env.expect_that("and said what the object DID offer",
                    len(c.get("refusals") or []) >= 1
                    and "text" in (c.get("refusals") or [""])[0],
                    {"refusals": c.get("refusals")})
    # AND THE THING THAT MUST NOT HAPPEN. `PLAN.md` section 5: "the image paste must fail cleanly,
    # not silently paste a path".
    env.expect_that("nothing was drawn as an image",
                    (c.get("shown") or {}).get("drawn") is not True
                    and not (c.get("shown") or {}).get("bitmap")
                    and not (c.get("shown") or {}).get("png"),
                    {"shown": c.get("shown"), "surface": c.get("surface")})

    # ---- PROOF 4: the payload is accounted, and the page cannot forge a drop ----------------
    e = ev("account")
    env.expect_that("account ok", section_ok("account"), e)
    env.expect_that("a PNG is copied as an opaque payload",
                    "png" in (e.get("formats") or []),
                    {"formats": e.get("formats")})
    env.expect_that("the kernel holds its bytes while anything references it",
                    (e.get("heldBytes") or 0) > 0 and e.get("heldRows") == 1,
                    {"bytes": e.get("heldBytes"), "rows": e.get("heldRows")})
    # THE DECODER'S OWN SIZE. This clause read an IHDR parse while nothing here could decode a PNG;
    # `bench/img-formats/` measured a process decoding PNG, JPEG, GIF and WebP in both engines, so
    # the figure is now what `createImageBitmap` handed back and the parse in the program is gone.
    image = (e.get("shown") or {}).get("image") or {}
    env.expect_that("the receiver decodes it and reports the size",
                    image.get("format") == "png" and image.get("w") == 16
                    and image.get("h") == 16 and image.get("bytes", 0) > 0,
                    {"image": image, "shown": e.get("shown")})
    # ASSERTED OF A PNG THAT ARRIVED, not of a window that drew something. The clause this replaced
    # read "and it refuses to draw what it cannot decode" and its first version read only
    # `drawn is not True`, which HELD under `--negative text-only` where no PNG arrives at all - the
    # control found it, and a clause satisfied by an empty clipboard asserts the symptom rather than
    # the invariant (CLAUDE.md, verification). The same trap applies inverted: `drawn is True` with
    # no image row would pass for a bitmap paste, so the format is part of the clause.
    shown = e.get("shown") or {}
    env.expect_that("and it draws it, one blit per strip",
                    bool(image) and shown.get("drawn") is True
                    and (shown.get("blits") or 0) >= 1
                    and shown.get("blits") == shown.get("strips"),
                    {"shown": shown, "image": image})
    # THE PAGE REPORTS WHERE THE POINTER IS; WHAT A DRAG IS BELONGS TO THE KERNEL. Without the
    # refusal in `feed` a page could post a WEV_DROP naming an offer no object carries, and a
    # target would ask for a drop that does not exist (constraint 243).
    forged = e.get("forged") or {}
    env.expect_that("the page cannot feed a drag record",
                    forged.get("offered") == 2 and forged.get("queued") == 0
                    and e.get("forgedCount") == 2
                    and (e.get("pendingAfterForge") or []) == [],
                    {"forged": forged, "count": e.get("forgedCount"),
                     "pending": e.get("pendingAfterForge")})

    env.expect("verdict is ok", got["verdict"], "ok")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m10.html", env.served_matches_disk(env.document),
                    "the m10.html served does not match www/m10.html on disk")
