"""The m18 check, split out of check.py, which imports this module at its bottom."""

from typing import Any, Dict, Tuple

from check import (
    Control, Env, M18_DOCUMENT, M18_GESTURES, M18_LABELS, M18_READY, M18_SHAPE, READ_M18, Root,
    VIEWPORT_SCALE, _M18_PROOFS, _page_blame, check, drive_gestures,
)


# m18. Keys that are not bytes, and a row that opens.

#: How long the driver waits for www/m18.html to reach a terminal state.
#:
#: THE FLOOR IS THE GESTURES THAT DELIBERATELY DO NOT REPAINT. Four of the eleven are `wantRepaint:
#: false` — an activation on a FILE row changes nothing in this window, and a refused Back changes
#: nothing anywhere — and each of those settles for a fixed 600 ms while the record crosses the
#: kernel into a program parked in `poll`. On top of that sit the tree (four programs run to
#: completion), two `editor` spawns, five fixed-string greps of `/proc`, and eleven CDP round trips.
#: MEASURED at 6.2 s for a run whose every clause holds and 16.3 s for one where four gestures wait
#: out a repaint that never comes, both at dpr 2 — so the margin here is large and deliberately so,
#: because the one thing a smaller number buys is a BROKEN run on a slower machine.
M18_TIMEOUT = 300.0


def _m18_record(env: Env, got: Dict[str, Any], proof: str,
                table: Tuple[Tuple[str, str, Tuple[str, ...]], ...]) -> None:
    """One expectation per clause the page publishes for one proof.

    ONE EXPECTATION PER CLAUSE AND NOT ONE PER PROOF, because all three controls name a NAMED
    subset and the three subsets OVERLAP: measured, `one-click-opens` turns 8 of the 27,
    `no-handler-table` 9 and `keysym-as-byte` 8, and only three labels are in all three. A check
    recording "proof 1 passed" could not tell any of the three apart from the others.
    """
    evidence = (got[proof] or {}).get("evidence") or {}
    for label, clause, keys in table:
        env.expect_that(label, evidence.get(clause) is True,
                        {"proof": proof, "clause": clause,
                         **{key: evidence.get(key) for key in keys}})


@check(
    name="m18",
    milestone="m18",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.ONE_CLICK_OPENS,
              Control.NO_HANDLER_TABLE, Control.KEYSYM_AS_BYTE),
    labels=M18_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M18_DOCUMENT,
    ready_expr=M18_READY,
    ready_what="globalThis.M18 reaching done/aborted/error, or asking for its first gesture "
               "(www/m18.html?proofs=1)",
    ready_timeout=420.0,
    refusal_expr="globalThis.M18 && globalThis.M18.state",
    refusal_want="aborted",
    note="KEYS THAT ARE NOT BYTES, AND A ROW THAT OPENS. Two things the driver owed before this "
         "page could be driven at all, and both were ADDED here rather than worked around in the "
         "page: `_perform_gesture`'s `key` branch dropped `modifiers` — every MOUSE gesture "
         "already read them — so Alt+Left arrived as a bare Left, which `src/bin/files.mjs` "
         "ignores on purpose; and `scripts/cdp.py`'s `KEYS` had no `Backspace` row, which raises "
         "`CDPError: no virtual key code recorded` rather than pressing nothing. Both failures "
         "point the page's way, which is why neither is a silent green.\n"
         "ENTER IS DELIBERATELY NOT THE A3 CLAUSE. `bytesForKey` already returns byte 10 for it "
         "(src/wm/terminal.mjs), so Enter reaches a process TODAY and a clause asserting it would "
         "pass with the keysym table unimplemented. The clause is the PAIR: a driven Down arrow "
         "moving the cursor off the row the pointer last touched, and Enter then opening the row "
         "the ARROW reached. The previous gesture was a double-click on row 0, so a dropped arrow "
         "leaves the cursor there and Enter re-opens `inner-0.txt` — the clause fails BY NAMING "
         "THE WRONG FILE, which is the only shape of it that cannot pass without the keysym. The "
         "`notTheOther` grep is what reads that.\n"
         "ALL THREE CONTROLS ARE SERVED BYTES, which is this check's one structural difference "
         "from M17's. Each world lives in a file www/m18.html does not own — `clickBits` and the "
         "`keydown` listener in src/wm/winhost.mjs, `OPENS_FILES` in src/libos/std.mjs — and the "
         "page parses no control parameter at all, because a flag nobody consumes is a green run "
         "over an unmodified world (www/m17.html measured exactly that, twice). `the page takes "
         "no control parameter` is the clause that holds the design to it.\n"
         "WHAT THIS CHECK FOUND ON THE TREE IT WAS WRITTEN AGAINST, and the address: FIFTEEN of "
         "the 38 clauses are RED because `WPTR_CLICK2` never arrives. `clickBits` is called from "
         "a `pointerdown` listener in src/wm/winhost.mjs and Pointer Events Level 3 fixes "
         "`detail` at 0 there, so no double-click reaches a program in EITHER engine — measured "
         "in both by `bench/m18-keys/clickcount.py`, and reported live by www/m18.html's own "
         "`diagnose` (`presses` rose to 7 and `dblclicks` is 0). The run is a `FAIL` with the "
         "note carried into this check's evidence rather than a green over a product nobody can "
         "double-click in, which is the whole point of registering it. With that one listener "
         "moved to `mousedown`, all 38 pass and all three controls score — verified over a "
         "patched copy of the tree (38 ok; 8 red / 30 intact, 9 / 29 and 8 / 30). ON THE LANDED "
         "TREE ONLY `one-click-opens` SCORES, and that is not an accident: its fixture pins the "
         "count rather than reading it, so it restores the bit the defect loses. The other two "
         "are declared against the world the fix produces and REFUSE on this one, naming the "
         "clauses they claim to hold and cannot — which is `Expect(held=..)` doing its job rather "
         "than a control quietly satisfied by a failure it is not about.\n"
         "negative controls: --negative one-click-opens pins `clickBits` at a count of 2, so "
         "EVERY down record carries `WPTR_CLICK2` and a single click activates (measured: "
         "`dblclicks: 9, activations: 8`, six spawned editors against 3, 4 and 2). It turns `and "
         "it opened nothing`, which is the clause the plan names, and the PAIR of that clause "
         "holds — without `a single click put the selection and the cursor on the row it hit`, a "
         "window receiving no input at all would satisfy it. --negative no-handler-table empties "
         "`OPENS_FILES`, so no row opens anything and `files` refuses BY THE ROW'S OWN NAME: "
         "measured `spawned: []` and `refusals` carrying `inner-0.txt` and `inner-1.txt` with 'no "
         "program in this system opens a file of that type'. The refusal being COUNTED is what "
         "separates this world from a double-click that was never delivered, which looks "
         "identical in the pid list and says nothing in the account. --negative keysym-as-byte "
         "packs the keysym into the byte field, which is the plan's third world: measured "
         "`keysyms: 0`, the arrow and Alt+Left clauses red, and every BYTE clause — Enter, "
         "Backspace, the named refusal, the click counts — green, which is the half the plan "
         "requires in as many words. --negative no-isolation must come out BROKEN: no SAB, no "
         "kernel, no filesystem, so not even the fixture tree exists.",
)
def check_m18(env: Env) -> None:
    performed = drive_gestures(env, "M18", timeout=M18_TIMEOUT)
    got = env.read(READ_M18, M18_SHAPE)
    if got["state"] == "error":
        env.unmeasurable(
            "www/m18.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured.%s" % (got["why"] or "no reason given", _page_blame(got)))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m18.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no process runs, no window is framed, no filesystem is mounted and "
            "the tree the three proofs navigate is never built.%s"
            % (got["why"] or "no reason given", _page_blame(got)))
    if got["state"] != "done":
        env.unmeasurable("www/m18.html never reached a terminal state (state=%r, phase=%r)%s"
                         % (got["state"], got["phase"], _page_blame(got)))

    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    env.expect_that("the kernel raised no error", not got["errors"],
                    {"errors": got["errors"][:4]})
    # THE TWO `editor` PROCESSES THIS RUN SPAWNS ARE REAL PROGRAMS, and a process that faulted
    # during its own init reads downstream as "a pid appeared" — `/proc` has the row either way
    # until it is reaped. A swallowed failure is a defect (CLAUDE.md, harness honesty).
    env.expect_that("no process faulted", not got["faults"],
                    {"faults": got["faults"][:4]})
    # THE RATIO, because every row and ring reading on this page is a CSS-px box converted by a
    # scale measured off the canvas (`FILES_METRICS.toSurface`). A figure labelled with a ratio it
    # was not taken at is what cost M11 and M12 a milestone each (constraint 264).
    env.expect_that("the page rendered at the ratio the run asked for",
                    abs(float(got["dpr"]) - VIEWPORT_SCALE) < 1e-6,
                    {"devicePixelRatio": got["dpr"], "viewportScale": VIEWPORT_SCALE})
    # AND IT WAS REALLY DRIVEN, to the exact count. Every click, double-click and key below is
    # input this driver dispatched; a page that finished without asking would have measured a list
    # nobody touched and still produced row names.
    env.expect_that("the page was really driven",
                    performed == M18_GESTURES and got["gestures"] == performed,
                    {"performed": performed, "want": M18_GESTURES,
                     "pageLogged": got["gestures"], "phase": got["phase"]})
    # CONSTRAINT 283'S SHAPE, AND THIS CHECK'S CONTROL DESIGN IN ONE CLAUSE: `proofs` is the only
    # parameter this page reads, and every host-side, geometry-side and surface-side switch is
    # off. So the three worlds below cannot be selected by a URL, which is why all three are
    # `repo_fixture` patches — and a page that grew a control flag nobody consumed would fail
    # here rather than reporting green over an unmodified world.
    cfg = got["cfg"] or {}
    live = got["controls"] or {}
    env.expect_that("the page takes no control parameter",
                    sorted(cfg) == ["proofs"] and cfg.get("proofs") is True
                    and bool(live) and not [k for k, v in live.items() if v],
                    {"asked": cfg, "inForce": live, "document": env.document,
                     "tree": got["tree"]})

    for proof, table in _M18_PROOFS:
        _m18_record(env, got, proof, table)

    # THE PAGE'S OWN DIAGNOSES RIDE THIS FAILURE. `diagnose` names the one fact that explains
    # several red clauses at once, with the file and the measurement behind it — which is what
    # keeps a reader from rediscovering it from four separate evidence blocks.
    env.expect_that("the page's own verdict is ok", got["verdict"] == "ok",
                    {"verdict": got["verdict"], "notes": got["notes"]})

    # AN ARTIFACT AND NOT AN ASSERTION: a list whose cursor moved and one whose cursor did not are
    # the same picture at a glance, and the clause that reads the ring reads it out of the display
    # list the program sent (constraint 40).
    env.shoot("m18-open")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m18.html", env.served_matches_disk(env.document),
                    "the m18.html served does not match www/m18.html on disk")
