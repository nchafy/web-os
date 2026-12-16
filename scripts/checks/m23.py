"""The m23 check, split out of check.py, which imports this module at its bottom."""

from typing import Any, Dict, Tuple

from check import (
    Control, Env, M23_DOCUMENT, M23_GESTURES, M23_LABELS, M23_LOGO, M23_READY, M23_SHAPE,
    M23_TIMEOUT, READ_M23, Root, VIEWPORT_SCALE, _M23_PROOFS, _page_blame, check, drive_gestures,
)


# m23. The blit, its five errnos, and the file manager's views.


def _m23_record(env: Env, got: Dict[str, Any], proof: str,
                table: Tuple[Tuple[str, str, Tuple[str, ...]], ...]) -> None:
    """One expectation per clause the page publishes for one proof.

    ONE PER CLAUSE AND NOT ONE PER PROOF, because every one of M23's five controls names SINGLE
    clauses INSIDE a proof: `no-payloads` must turn four of the blit proof's nine and leave the six
    errno clauses of a different proof alone, and `no-thumbs` must turn five of the shell proof's
    fifteen while R26's fallback clause stays green. A check recording 'the blit proof passed'
    could not tell a renderer that composited from one that overwrote, which is one of the two
    readings this milestone exists for.

    EVERY PROOF IS DRIVEN IN EVERY WORLD, so no control has to name a 'not driven' subset — none of
    M23's five flags stops a gesture being performed. `notDriven` rides every failure anyway: a
    null proof would make this record a page of red clauses, and the page's own list of what it
    never ran is the cheapest way to see why.
    """
    evidence = (got[proof] or {}).get("evidence") or {}
    for label, clause, keys in table:
        env.expect_that(label, evidence.get(clause) is True,
                        {"proof": proof, "clause": clause, "notDriven": got["notDriven"],
                         **{key: evidence.get(key) for key in keys}})


@check(
    name="m23",
    milestone="m23",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.NO_PAYLOADS, Control.NO_REFUSALS,
              Control.WHOLE_PAYLOAD, Control.NO_THUMBS, Control.BLIT_UNVALIDATED),
    labels=M23_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M23_DOCUMENT,
    ready_expr=M23_READY,
    ready_what="globalThis.M23 reaching done/aborted/error, or asking for its first gesture "
               "(www/m23.html?proofs=1)",
    ready_timeout=M23_TIMEOUT,
    refusal_expr="globalThis.M23 && globalThis.M23.state",
    refusal_want="aborted",
    note="A PROCESS PUTS AN IMAGE IN ITS OWN WINDOW — `DL_BLIT` takes a data-object fd, so the "
         "bytes are already kernel-owned and refcounted (constraints 240, 241) and the kernel "
         "learns no image format: it validates with `decodeBitmap`, which is constraint 293's "
         "rule for a text run applied unchanged. Three driven proofs: the blit draws, every way it "
         "can be refused answers its own errno, and the file manager's views, address strip, "
         "details pane, search and THUMBNAILS are read back out of the display list the page "
         "replayed.\n"
         "THE DECODE HAPPENS IN THE PROCESS, AND THAT IS A MEASUREMENT AND NOT A PREFERENCE. "
         "`docs/PLAN-SHELL.md` §M23 assumed a locked-down realm has no `createImageBitmap`; "
         "`bench/m23-blit/` imported `TARGETS` from src/libos/lockdown.mjs rather than grepping "
         "for it and found the binding present, then went past 'present' to 'usable': a decode "
         "settles inside a real process under M6's live CSP in 0.30 ms (Chrome, "
         "bench/m23-blit/results-headless.json) / 0.12 ms (Firefox, results-firefox.json), "
         "byte-exact against this repo's own /usr/share/logo.rgba — maxDelta 0 over 256 of 256 "
         "opaque pixels in both engines — BUT ONLY IN AN AWAITED TURN: not while parked in a "
         "syscall (406.81 ms elapsed, nothing settled) and not while spinning (400 ms), and a "
         "COLD decode needed 7 macrotask turns in Chrome and 5 in Firefox. Constraint 219's shape "
         "holds for a promise, which is why "
         "`src/bin/files.mjs` does its decodes BETWEEN syscalls and why a synchronous thumbnail "
         "loop over a directory cannot exist.\n"
         "THE PIXELS ARE READ BACK, NOT PHOTOGRAPHED. A blit that drew and one that did not are "
         "the same picture on a surface nobody sampled, and `blitsUnbacked` is the one counter "
         "that tells 'the payload channel dropped it' from 'the program drew nothing'. The "
         "destination comes off the `DL_BLIT` op the page TAPPED and the clear colour off the "
         "`DL_CLEAR` in the first batch, so neither a colour nor a coordinate is restated by the "
         "page; `M23.blitReadback` is the one function a second engine asserts with, because a "
         "driver with its own copy of 'where the payload is and what colour it should be' asserts "
         "the wrong pixel the first time `thumbFit` changes.\n"
         "ONE EXPECTATION PER REFUSAL. Six attempts, FIVE distinct errnos — EBADF for no fd and "
         "for a negative one, EINVAL for an fd on something that is not an F_DATA, ENOTSUP for an "
         "object that never offered DOBJ_BITMAP, ENOENT for one that offered and never wrote it, "
         "EBADMSG for bytes that contradict their own header. A single 'it refused' passes for a "
         "program that blitted a FILE descriptor (CLAUDE.md), and the sixth errno is the only one "
         "the kernel can reach by decoding. A batch with one bad blit is refused WHOLE, asserted "
         "as five points of the good fill's own rectangle: a fill that landed and was covered by "
         "nothing is a rectangle, not a pixel.\n"
         "THE RATIO IS WHERE A THUMBNAIL DEFECT HIDES. A payload is produced at `cell * dpr` "
         "DEVICE px, so at dpr 1 a 16x16 logo is 1:1 and at dpr 2 it is resampled — the suite runs "
         "at VIEWPORT_SCALE, and the clause recomputes the extent from the program's own exported "
         "`thumbFit` rather than from a constant. A clause right at dpr 1 and wrong by the ratio "
         "everywhere else is the shape of defect that cost M11, M12 and M16 a milestone each "
         "(constraints 264, 297).\n"
         "WHAT THIS PAGE CANNOT PROVE, stated rather than quietly skipped: the `q` that collects "
         "each account is a SYNTHESISED key, because `scripts/cdp.py`'s KEYS table carries no "
         "printable letters and the gesture protocol's `type` kind is for a field. What a "
         "synthesised key could not prove is a key's ARRIVAL, which is M18's subject and not this "
         "one. Every POINTER gesture and the typed query are real input.\n"
         "negative controls: --negative no-payloads wraps `Surface.prototype.replay` to drop the "
         "payload map and turns FIVE — the four clauses that read a pixel a payload put there, and "
         "the renderer's backed-blit count — while EVERY ERRNO CLAUSE HOLDS, because the refusals "
         "are the kernel's and that world is the renderer's. --negative no-refusals makes none of "
         "the six bad calls and turns EIGHT, which is the only run that can say the errno clauses "
         "are coupled to those calls rather than to a constant; `and the refused batches never "
         "reached the page` HOLDS under it, the same number for the opposite reason, so it is "
         "deliberately not in that subset. --negative whole-payload writes a WHOLE bitmap where "
         "the torn one goes and --negative blit-unvalidated patches `let blitValidated = false` "
         "into the SERVED src/kernel/calls.mjs: the same four clauses by two different mechanisms, "
         "the program's bytes and the kernel's `decodeBitmap`, and both hold `and the six attempts "
         "answered five distinct errnos` because the sixth row answers `0` and five distinct "
         "answers is still five. --negative no-thumbs decodes nothing and turns FIVE while R26's "
         "fallback clause stays green, which is the whole difference between a fallback and a "
         "blank cell. --negative no-isolation must come out BROKEN: no SAB, no kernel, no process "
         "to decode in and no surface to blit onto.\n"
         "MEASURED SUBSETS, one run each at dpr 2 on Chrome 158, counted as the check's own red "
         "rows against 0 red in the plain phase: 6 red / 39 intact for no-payloads, 9 / 36 for "
         "no-refusals, 5 / 40 for whole-payload, 5 / 40 for blit-unvalidated and 6 / 39 for "
         "no-thumbs — so the five worlds turn 5, 8, 4, 4 and 5 clauses of their own, plus `the "
         "page's own verdict is ok`, which EVERY world turns and which no control is named for "
         "(`_M23_VERDICT`).",
)
def check_m23(env: Env) -> None:
    performed = drive_gestures(env, "M23", timeout=M23_TIMEOUT)
    got = env.read(READ_M23, M23_SHAPE)
    if got["state"] == "error":
        env.unmeasurable(
            "www/m23.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured.%s" % (got["why"] or "no reason given", _page_blame(got)))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m23.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no process runs, nothing holds a data object, there is no surface "
            "to blit onto and the `files` process whose decodes every thumbnail clause reads never "
            "starts.%s" % (got["why"] or "no reason given", _page_blame(got)))
    if got["state"] != "done":
        env.unmeasurable("www/m23.html never reached a terminal state (state=%r, phase=%r)%s"
                         % (got["state"], got["phase"], _page_blame(got)))
    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    env.expect_that("the kernel raised no error", not got["errors"],
                    {"errors": got["errors"][:4]})
    # A PROCESS THAT FAULTED DURING ITS OWN INIT READS DOWNSTREAM AS 'THE WINDOW NEVER OPENED', and
    # this page runs five of them: the desktop, three `m23blit` runs and one `files`. A swallowed
    # failure is a defect (CLAUDE.md, harness honesty).
    env.expect_that("no process faulted", not got["faults"],
                    {"faults": got["faults"][:4]})
    # THE RATIO, because a thumbnail payload is produced at `cell * dpr` DEVICE px and every aim on
    # this page is a viewport point computed from a CSS-px rect. A figure labelled with a ratio it
    # was not taken at is what cost M11, M12 and M16 a milestone each (constraints 264, 297).
    env.expect_that("the page rendered at the ratio the run asked for",
                    abs(float(got["dpr"]) - VIEWPORT_SCALE) < 1e-6,
                    {"devicePixelRatio": got["dpr"], "viewportScale": VIEWPORT_SCALE})
    # AND IT WAS REALLY DRIVEN, TO THE EXACT COUNT. A CONSTANT AND NOT A FLOOR, which is M20's
    # through M22's reason: a `>=` would be green for a drive that died halfway, and none of M23's
    # five worlds stops a gesture happening. Both counts, because `performed` is the driver's and
    # `gestureLog` is the page's, and a receipt the page never saw is a gesture nobody performed.
    env.expect_that("the page was really driven",
                    performed == M23_GESTURES and got["gestures"] == M23_GESTURES,
                    {"performed": performed, "want": M23_GESTURES,
                     "pageLogged": got["gestures"], "phase": got["phase"],
                     "notDriven": got["notDriven"]})
    # AND THE WORLD IS THE ONE ASKED FOR, from BOTH sides. Four of the five flags are the page's
    # own query parameters, so they are checked against the DOCUMENT; `controlsInForce` is the
    # host's and the shell's report of the MODULE state they are running under, and a switch
    # another page in this realm left holding is a world nobody asked for.
    #
    # THE TWO NON-EMPTY TESTS ARE WHAT STOP THAT HALF BEING VACUOUS: a page that published no
    # record reads back as `{}`, and "no key is truthy" holds over an empty table.
    #
    # `blit_unvalidated` IS CHECKED THE SAME WAY AND MEANS SOMETHING ELSE: the page passes it to
    # the kernel as a cfg key no hook reads, so it records the ASK and not the world. What says the
    # world arrived is the EBADMSG clause going red, which is why it is in that control's `failed`
    # set and why this clause cannot stand in for it.
    cfg = got["cfg"] or {}
    live = got["controls"] or {}
    host_live = live.get("host") or {}
    shell_live = live.get("shell") or {}
    env.expect_that(
        "the controls the page reports are the ones asked for",
        bool(cfg.get("proofs")) and bool(shell_live) and bool(host_live)
        and not [key for key, value in shell_live.items() if value]
        and not [key for key, value in host_live.items() if value]
        and bool(cfg.get("noPayloads")) == ("no_payloads=1" in env.document)
        and bool(cfg.get("noRefusals")) == ("no_refusals=1" in env.document)
        and bool(cfg.get("wholePayload")) == ("whole_payload=1" in env.document)
        and bool(cfg.get("noThumbs")) == ("no_thumbs=1" in env.document)
        and bool(cfg.get("blitUnvalidated")) == ("blit_unvalidated=1" in env.document),
        {"asked": cfg, "inForce": live, "document": env.document})
    # THE GROUND TRUTH IS A FILE AND NOT A CONSTANT, and this clause is what stops its absence
    # being a silently skipped comparison. `/src/share/logo.rgba` is the same bytes the `/usr/share`
    # provider mount serves (src/kernel/providerfs.mjs), fetched over HTTP and decoded with the
    # ABI's own `decodeBitmap` — so the thumbnail clauses compare a payload against a FILE rather
    # than two copies of an image. 1032 B is BITMAP_HEADER + 16*16*4, derived and not chosen: a
    # DOBJ_BITMAP payload is its header plus one 32-bit pixel each.
    gt = got["groundTruth"] or {}
    env.expect_that("the ground truth is the file the mount serves",
                    not gt.get("why")
                    and (gt.get("w"), gt.get("h"), gt.get("bytes"))
                    == (M23_LOGO["w"], M23_LOGO["h"], M23_LOGO["bytes"]),
                    {"groundTruth": gt, "want": M23_LOGO})

    for proof, table in _M23_PROOFS:
        _m23_record(env, got, proof, table)

    # THE PAGE'S OWN NOTES RIDE THIS FAILURE, M18's through M22's precedent: a diagnosis naming the
    # one fact that explains several red clauses at once, with its address, is cheaper than a
    # reader rediscovering it from three evidence blocks. This page pushes one that matters — the
    # `blit_unvalidated` world refusing to report itself built when the EBADMSG attempt was still
    # refused.
    #
    # THE EXACT STRING AND NOT A SUBSTRING TEST. `bad: refuse` and `bad: shell` name which proof
    # went, and a test that accepted any `bad:` would report the wrong world green. EVERY control
    # turns this one, which is why `_M23_VERDICT` adds it to each control's `failed` set.
    env.expect_that("the page's own verdict is ok", got["verdict"] == "ok",
                    {"verdict": got["verdict"], "notDriven": got["notDriven"],
                     "notes": got["notes"]})

    # AN ARTIFACT AND NOT AN ASSERTION. A blit that drew and one whose payload was dropped are the
    # same picture at this size, a refused batch and a batch nobody sent are the same screen, and a
    # thumbnail resampled wrongly is a picture that still looks like the logo — every clause above
    # reads a pixel back through `Surface.pixel`, a counter, a text run out of the display list or
    # a byte count from the program's own account (constraint 40).
    env.shoot("m23-blit")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m23.html", env.served_matches_disk(env.document),
                    "the m23.html served does not match www/m23.html on disk")
