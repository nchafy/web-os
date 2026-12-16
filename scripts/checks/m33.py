"""The m33 check, split out of check.py, which imports this module at its bottom."""

from check import (
    Control, Env, M33_DOCUMENT, M33_LABELS, M33_READY, M33_SHAPE, M33_TIMEOUT, READ_M33, Root,
    _M33_ACCOUNT_KEYS, _M33_CLAUSES, check,
)


@check(
    name="m33",
    milestone="m33",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.ONE_OBJECT_FRAME),
    labels=M33_LABELS,
    requires_isolation=True,
    # Root.REPO: this page imports `/src/bin/fbtest.mjs` and `/src/abi.mjs` by ROOT-RELATIVE url,
    # so a server rooted at `www/` 404s every import it makes.
    root=Root.REPO,
    document=M33_DOCUMENT,
    ready_expr=M33_READY,
    ready_what="globalThis.M33 reaching done/failed/aborted/error (www/m33.html?proofs=1)",
    ready_timeout=M33_TIMEOUT,
    refusal_expr="globalThis.M33 && globalThis.M33.state",
    refusal_want="aborted",
    control_address="node --experimental-loader ./bench/m20-verbs/loader.mjs "
                    "bench/m33-fb/probe.mjs --prove-failure",
    note="Can a process put a 320x200 frame of its own pixels on a surface 35 times a second, "
         "in a browser? `DL_BLIT` is the only route from a process's bytes to a surface's pixels - "
         "every other op draws a shape the kernel describes - so a software renderer, a game, a "
         "video decoder, a terminal that scrolls by memmove, can reach the screen only as a "
         "bitmap payload. `src/bin/fbtest.mjs` is that measurement as a program and "
         "`bench/m33-fb/probe.mjs` is it under node: 73 clauses over the real syscall stub, the "
         "real table, the real DataMgr, the real WinMgr and the real Surface, 5 syscalls a frame "
         "and 0 late frames at a 28 ms pace.\n"
         "Why that figure cannot be the answer, in the probe's own words: it is an upper bound "
         "and not a prediction. That harness answers every call INLINE on one thread, so four "
         "costs this system really pays are absent from its 0.675 ms frame - the structured clone "
         "of the payload map across the worker boundary, a real putImageData into a real "
         "OffscreenCanvas, a real drawImage plus the compositor, and the real Atomics.wait park "
         "at every syscall. Only a served page can price them, which is why the measurement could "
         "not be registered as it stood.\n"
         "What this page adds, and what it does not. Three of the four are priced: the park as "
         "the program's own libos histogram over real futex waits, and putImageData and drawImage "
         "together as the page's own handling of one `win-draw` - timed between a tap registered "
         "before the window host's listener and one registered after it, so no product module is "
         "wrapped and the figure is not a measurement of an instrument. The CLONE is priced in "
         "half and the page says so: its serialize half is inside win_draw's own service time, "
         "because `K.post` runs in the kernel agent inside the handler the calling process is "
         "parked on, and its deserialize half happens before this page's onmessage with no "
         "page-readable stamp around it (src/abi.mjs's timeOrigin note). The COMPOSITOR is not "
         "priced at all - a canvas is committed after the task that drew it and no timestamp is "
         "offered - so what is read instead is whether the page went on presenting animation "
         "frames while a process drew into it, which is the failure a reader would actually meet. "
         "`readings.costs` carries all four rows with a verdict each, so a cost that stopped "
         "being measured has to be edited rather than quietly dropped.\n"
         "Three processes, because an account arrives on a process's death and `reapPid` takes "
         "its window with it (www/m23.html's measured shape). `paced` runs `fbtest` with no "
         "flags at all "
         "- the shipped 120 frames at 28 ms, so the headline is measured on what a reader gets. "
         "`flatOut` runs `-f 0`, which is the channel's ceiling and the only world where the "
         "syscall count is clean: `clock_nanosleep` is a real syscall here and lands in the same "
         "histogram, so a paced run counts six a frame and the program says so itself. `live` is "
         "left running, paced, and is the window the pixels and the render cost are read off.\n"
         "Every threshold asserted is the program's own derived constant. 28 ms is the smallest "
         "whole millisecond at or above 35 fps and `clock_nanosleep` truncates to whole "
         "milliseconds, so there is no step between it and 34.48. The node figures are PRINTED "
         "beside the browser's and are never asserted on: one run of one harness on one machine "
         "is not a floor.",
)
def check_m33(env: Env) -> None:
    got = env.read(READ_M33, M33_SHAPE)
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m33.html aborted: without cross-origin isolation the kernel's SAB is not "
            "constructible, so no `fbtest` process runs, there is no window for it to blit into "
            "and no frame to price. notes=%r" % (got["notes"][:3],))
    if got["state"] == "error":
        env.unmeasurable(
            "www/m33.html reported state 'error' in phase %r before producing proofs: %s. "
            "Nothing below was measured." % (got["phase"], got["errors"][:2]))
    if got["state"] not in ("done", "failed"):
        env.unmeasurable("www/m33.html never reached a terminal state (state=%r, phase=%r)"
                         % (got["state"], got["phase"]))

    env.expect("page isolated", got["isolated"], True)
    env.expect_that("the page raised no error", not got["errors"],
                    {"errors": got["errors"][:4]})
    # A process that faulted during its own init reads downstream as "the window never opened",
    # and this page runs three `fbtest` processes beside the shell's own two. A swallowed failure
    # is a defect (CLAUDE.md, harness honesty).
    env.expect_that("no process faulted", not got["faults"],
                    {"faults": got["faults"][:4]})

    proofs = got["proofs"]
    readings = got["readings"]
    # The two accounts' headline figures, trimmed to the fields a reader would ask for first, and
    # the browser-only readings whole: those are what this check exists to add to the node probe.
    detail = {
        "paced": {k: v for k, v in (readings.get("paced") or {}).items()
                  if k in _M33_ACCOUNT_KEYS},
        "flatOut": {k: v for k, v in (readings.get("flatOut") or {}).items()
                    if k in _M33_ACCOUNT_KEYS},
        "render": readings.get("render"),
        "receive": readings.get("receive"),
        "clone": readings.get("clone"),
        "park": readings.get("park"),
        "present": readings.get("present"),
        "gap": readings.get("gap"),
        "pixelFrame": (readings.get("pixels") or {}).get("frame"),
        "pixelsMatched": (readings.get("pixels") or {}).get("matched"),
    }
    for proof, key, label in _M33_CLAUSES:
        table = proofs.get(proof)
        if not isinstance(table, dict):
            env.unmeasurable(
                "www/m33.html published no %r proof, so %r was never measured. Published: %r"
                % (proof, label, sorted(proofs)))
        if key not in table:
            # A label with no clause is a broken declaration and never a pass. The page's keys
            # and this table are two halves of one contract, so a key renamed on either side has
            # to stop the run rather than quietly record an expectation about nothing.
            env.unmeasurable(
                "www/m33.html's %r proof published no %r clause, so %r asserts nothing. "
                "Published: %r" % (proof, key, label, sorted(table)))
        env.expect_that(label, table[key] is True, {"proof": proof, "clause": key, **detail})

    env.expect_that("the page's own verdict is ok", got["verdict"] == "green",
                    {"verdict": got["verdict"], "state": got["state"],
                     "pass": readings.get("pass"), "fail": readings.get("fail"),
                     "notes": got["notes"][:3]})

    # The bytes that ran, against the file on disk. A harness must fail when it is not reading
    # what it was pointed at: a figure measured from a stale copy and reported clean is the worst
    # outcome available (CLAUDE.md, harness honesty).
    env.expect_that(
        "served m33.html", env.served_matches_disk(env.document),
        "the bytes served for %s differ from the file on disk, so this run measured something "
        "other than this tree" % env.document)
    # The headers on the wire. Every figure above needs a SharedArrayBuffer, and a SAB is not
    # constructible without these two; a frame rate measured without them would be a frame rate
    # for a system this product cannot be.
    document = env.request(env.document)
    env.expect("document COOP", document.headers.get("Cross-Origin-Opener-Policy"),
               "same-origin")
    env.expect("document COEP", document.headers.get("Cross-Origin-Embedder-Policy"),
               "require-corp")
