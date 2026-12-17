"""The m38 check, split out of check.py, which imports this module at its bottom."""

from check import (
    Control, Env, M38_DOCUMENT, M38_LABELS, M38_READY, M38_SHAPE, M38_TIMEOUT, READ_M38, Root,
    _M38_CLAUSES, check,
)


@check(
    name="m38",
    milestone="m38",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.SAVER_DRAWS_NOTHING),
    labels=M38_LABELS,
    requires_isolation=True,
    # Root.REPO: this page imports `/www/shell.mjs`, `/www/pagekernel.mjs` and `/src/abi.mjs` and
    # spawns a program by ROOT-RELATIVE url, so a server rooted at `www/` 404s every import it
    # makes.
    root=Root.REPO,
    document=M38_DOCUMENT,
    ready_expr=M38_READY,
    ready_what="globalThis.M38 reaching done/failed/aborted/error (www/m38.html?proofs=1)",
    ready_timeout=M38_TIMEOUT,
    refusal_expr="globalThis.M38 && globalThis.M38.state",
    refusal_want="aborted",
    control_address="node --experimental-loader ./bench/m20-verbs/loader.mjs "
                    "bench/m38-screensaver/probe.mjs --controls",
    note="Does a desktop notice that nobody is there, does the saver cover everything once it is, "
         "and does a key at ANOTHER window take it down? The ask was settled with the owner before "
         "either reading was built (docs/PRACTICES.md P23): a screen saver can be page-side chrome "
         "beside the taskbar, or a process plus whatever the kernel must publish for it. The owner "
         "chose the process, and the division is X11's - the server counts idle time because it is "
         "the one place every input event passes through. Here it is the one place a WINDOW'S "
         "input passes through, which is narrower and is stated where the claim is made, so the "
         "kernel counts, /proc/idle "
         "publishes and /usr/bin/screensaver reads.\n"
         "What the node probe already proves and what this adds. bench/m38-screensaver/probe.mjs "
         "is 65 clauses over the real src/kernel/wins.mjs with an INJECTED CLOCK - which is the "
         "only thing that makes both edges of a ten-minute timeout reachable at all - plus the "
         "real /proc/idle codec, the real Win.boxForState expression and the real emitter. What it "
         "cannot have is a frame and a renderer, and boxForState being called on a prototype over "
         "a hand-built receiver is the sharpest version of that gap: it measures the expression and "
         "says nothing about whether a window took the box it returns.\n"
         "RUNNING THIS PAGE FOUND FOUR DEFECTS THE PROBE COULD NOT, which is the strongest argument "
         "for its existence. (1) boxForState spread `surface()`, which answers {w, h} and no origin, "
         "so Win.apply wrote data-x=\"undefined\" and every reader of the frame's published "
         "geometry got NaN - while the frame still LOOKED right, because style.left was "
         "\"undefinedpx\" and the browser kept the old value. (2) WinHost.#stack writes an INLINE "
         "z-index from the kernel's order, and an inline style outranks every stylesheet rule - so "
         "the role's `.is-screensaver` layer was overridden on every stack post and the saver "
         "painted at depth 3 UNDER a taskbar at 2147482000. (3) WinMgr.setRole raises and posts the "
         "stack BEFORE it posts win-role, so the lift was applied against the role the window used "
         "to have. (4) the page's own key was dispatched at win.bodyEl, which carries no keydown "
         "listener in either content mode, and the kernel's input count read 0 -> 0 over a key the "
         "page believed it had sent.\n"
         "Why the clauses are not a screenshot. A screen saver is a full-screen black rectangle "
         "whether it is working or not, which makes it the purest case of CLAUDE.md's rule that an "
         "inert frame and a working one are the same picture. So the drawing is scored on "
         "Surface.lines - the renderer's own record of the segments it stroked - and NOT on an op "
         "count: 97 DL_CLEARs have the same op count as one Mystify frame. That record did not "
         "exist before this milestone; DL_LINE was the one op the renderer drew and did not record, "
         "which is how the gap was found.\n"
         "Why the dismissal clause drives a key at ANOTHER window. A click lands on the saver, "
         "because the saver covers everything, so any window would receive it - a saver dismissed "
         "by its own event would satisfy the clause while the keystroke case stayed broken. A key "
         "goes to the FOCUSED window, which is whatever the reader was last typing in and is never "
         "the saver, so a saver that comes down for a key aimed elsewhere can only have come down "
         "because /proc/idle fell. The count is read back through a process, because /proc/idle is "
         "a file and a page is not a process.\n"
         "The count and NOT the clock, and the first version of this check had it the other way. "
         "`idlems < 4000` was asserted and read 5,387 ms over a working dismissal: the reading is "
         "taken after a spawn and a process's first loop, so the bound was measuring the harness's "
         "own latency. `inputs` is monotonic and never reset, so comparing two readings across the "
         "key is exact and has no threshold to sit near - which is the same reason the program "
         "itself dismisses on the count.\n"
         "Two things this does not assert, each with its reason rather than a silence. The realm's "
         "own contents: TARGETS in src/libos/lockdown.mjs is enumerated by "
         "bench/m6-realm/program.mjs, which imports it, and a second half-copy here would be the "
         "drift CLAUDE.md's single-source table forbids. And a TRUSTED key: the page dispatches a "
         "synthetic KeyboardEvent, so what is proved is the route from WinHost inwards and not the "
         "route from a keyboard. bench/m38-screensaver/firefox-saver.py drives "
         "input.performActions for that half, which is the division bench/m37-doom/firefox-doom.py "
         "already makes for the same reason.\n"
         "The boot splash is NOT here, and that is deliberate rather than an omission. It lives on "
         "www/index.html, which `check_boot` already drives, and its placement rules (constraint "
         "459) are about the REFUSAL path - a page that refuses to boot must still show the "
         "preflight table. Asserting it from this page would be asserting it about a page that is "
         "not the product.",
)
def check_m38(env: Env) -> None:
    got = env.read(READ_M38, M38_SHAPE)
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m38.html aborted: without cross-origin isolation the kernel's SAB is not "
            "constructible, so `screensaver` never runs, no window takes the saver role and there "
            "is no surface to read. notes=%r" % (got["notes"][:3],))
    if got["state"] == "error":
        env.unmeasurable(
            "www/m38.html reported state 'error' in phase %r before producing proofs: %s. "
            "Nothing below was measured." % (got["phase"], got["errors"][:2]))
    if got["state"] not in ("done", "failed"):
        env.unmeasurable("www/m38.html never reached a terminal state (state=%r, phase=%r)"
                         % (got["state"], got["phase"]))

    env.expect("page isolated", got["isolated"], True)
    env.expect_that("the page raised no error", not got["errors"],
                    {"errors": got["errors"][:4]})
    # A process that faulted during its own init reads downstream as "the window never opened".
    # A swallowed failure is a defect (CLAUDE.md, harness honesty).
    env.expect_that("no process faulted", not got["faults"],
                    {"faults": got["faults"][:4]})

    proofs = got["proofs"]
    readings = got["readings"]
    # What the page measured, trimmed to the fields a reader asks for first. The geometry and the
    # layering are both here because the two failed TOGETHER on the first run and the log said
    # nothing about either — a clause that goes red naming neither number is a clause that costs a
    # second run to understand.
    detail = {
        "box": readings.get("box"),
        "workArea": readings.get("workArea"),
        "strip": readings.get("strip"),
        "z": readings.get("z"),
        "seen": readings.get("seen"),
        "dismiss": readings.get("dismiss"),
        "phase": got["phase"],
    }

    for proof, key, label in _M38_CLAUSES:
        table = proofs.get(proof)
        if not isinstance(table, dict):
            env.unmeasurable(
                "www/m38.html published no %r proof, so %r was never measured. Published: %r"
                % (proof, label, sorted(proofs)))
        if key not in table:
            # A label with no clause is a broken declaration and never a pass. The page's keys and
            # this table are two halves of one contract, so a key renamed on either side has to
            # stop the run rather than quietly record an expectation about nothing.
            env.unmeasurable(
                "www/m38.html's %r proof published no %r clause, so %r asserts nothing. "
                "Published: %r" % (proof, key, label, sorted(table)))
        env.expect_that(label, table[key] is True, {"proof": proof, "clause": key, **detail})

    env.expect_that("the page's own verdict is ok", got["verdict"] == "green",
                    {"verdict": got["verdict"], "state": got["state"],
                     "pass": readings.get("pass"), "fail": readings.get("fail"),
                     "notes": got["notes"][:3]})

    # The bytes that ran, against the file on disk. A harness must fail when it is not reading
    # what it was pointed at: a reading taken from a stale copy and reported clean is the worst
    # outcome available (CLAUDE.md, harness honesty).
    env.expect_that(
        "served m38.html", env.served_matches_disk(env.document),
        "the bytes served for %s differ from the file on disk, so this run measured something "
        "other than this tree" % env.document)
    # The headers on the wire. Every clause above needs a kernel, a kernel needs a
    # SharedArrayBuffer, and a SAB is not constructible without these two.
    document = env.request(env.document)
    env.expect("document COOP", document.headers.get("Cross-Origin-Opener-Policy"),
               "same-origin")
    env.expect("document COEP", document.headers.get("Cross-Origin-Embedder-Policy"),
               "require-corp")
