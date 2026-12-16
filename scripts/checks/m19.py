"""The m19 check, split out of check.py, which imports this module at its bottom."""

from typing import Any, Dict, Tuple

from check import (
    Control, Env, M19_DOCUMENT, M19_GESTURES, M19_LABELS, M19_READY, M19_SHAPE, READ_M19, Root,
    VIEWPORT_SCALE, _M19_PROOFS, _page_blame, check, drive_gestures,
)


# m19. Details, sort, selection, hover.

#: How long the driver waits for www/m19.html to reach a terminal state.
#:
#: THE FLOOR IS THE HOLD AND NOT THE GESTURES. Proof 3 spawns `files --no-drain 15000` and the
#: program resumes only when that hold expires, so 15 s of the run is a program deliberately not
#: reading. On top of it sit the fixture (an `rm -r`, a `mkdir -p`, five `cp` and a `touch`, each a
#: program run to completion), two `files` spawns, 56 CDP round trips of which 41 are the hover
#: stream, four fixed-string greps of `/proc`, and the 600 ms settles the gestures that
#: deliberately do not repaint each wait out. MEASURED at 20.6 s at dpr 2 for a run whose every
#: clause holds. The margin here is ~15x and deliberately so, because the one thing a smaller
#: number buys is a BROKEN run on a slower machine.
M19_TIMEOUT = 300.0


def _m19_record(env: Env, got: Dict[str, Any], proof: str,
                table: Tuple[Tuple[str, str, Tuple[str, ...]], ...]) -> None:
    """One expectation per clause the page publishes for one proof.

    ONE EXPECTATION PER CLAUSE AND NOT ONE PER PROOF, because four of the five controls name a
    SINGLE clause: `folders-last` must turn the directories-first reading and nothing else, and
    `band-from-row` must turn the drag and leave the band. A check recording "proof 1 passed"
    could not tell `stable-sort-off` from `folders-last` at all - both are a list in the wrong
    order - and a control satisfied by any failure verifies nothing.
    """
    evidence = (got[proof] or {}).get("evidence") or {}
    for label, clause, keys in table:
        env.expect_that(label, evidence.get(clause) is True,
                        {"proof": proof, "clause": clause,
                         **{key: evidence.get(key) for key in keys}})


@check(
    name="m19",
    milestone="m19",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.STABLE_SORT_OFF,
              Control.FOLDERS_LAST, Control.NO_DIR_STAT, Control.NO_HOVER_COALESCE,
              Control.BAND_FROM_ROW),
    labels=M19_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M19_DOCUMENT,
    ready_expr=M19_READY,
    ready_what="globalThis.M19 reaching done/aborted/error, or asking for its first gesture "
               "(www/m19.html?proofs=1)",
    ready_timeout=420.0,
    refusal_expr="globalThis.M19 && globalThis.M19.state",
    refusal_want="aborted",
    note="DETAILS, SORT, SELECTION, HOVER — five driven proofs over one `files` window plus a "
         "second, HELD one, and the first check in this suite whose subject includes a gesture "
         "the ABI did not deliver until now: a BUTTONLESS MOVE. Constraint 223 said 'a hover is "
         "not sent', on the argument that a second of hovering would overflow a queue the process "
         "is being asked to drain; the clauses here are the measured reversal of it, and "
         "`bench/m19-hover/probe.py` is where the 500-move figures behind the amendment live.\n"
         "NO NEW GESTURE KIND WAS OWED, unlike M17's `wheel` and M18's `modifiers`-on-a-key. The "
         "page asks only for `click` (with `modifiers`), `hover`, `press`, `move` and `release`, "
         "all five of which `_perform_gesture` already performs — and `hover` is a `mouseMoved` "
         "with `buttons: 0`, which is exactly the record the kernel's hover test reads.\n"
         "THE STREAM HALF NEEDS A HELD PROGRAM AND THE LIGHT HALF NEEDS A DRAINING ONE, so the "
         "page runs two windows. Against a DRAINING program every record goes straight to a "
         "parked reader, so `coalesced` stays 0 whether the kernel replaces a tail or appends — a "
         "clause asserting a rise against a draining fixture is vacuous, which is M17's lesson "
         "and slice 2's contract in as many words. `the held program held its loop` and `and it "
         "held before its first read, so S is 1` are the clauses that say the fixture really was "
         "in that state.\n"
         "AND THE GEOMETRY IS SETTLED BEFORE THE STREAM, because `coalesced:` is ONE counter "
         "covering M16's client replacements, M17's wheel merges and now M19's hover "
         "replacements. A `win-geom` arriving mid-stream would inflate it AND split the run, and "
         "the clause would then be red for a reason that is not the kernel's hover coalescing. "
         "`and nothing resized mid-stream` and `and no leave split the stream` are the two "
         "readings that rule the other two inflations out.\n"
         "FOUR OF THE FIVE CONTROLS ARE THE PROGRAM'S OWN ARGV FLAGS; THE FIFTH HAS NO BOOT "
         "LEVER AND IS A SERVED-BYTES FIXTURE INSTEAD. --negative no-hover-coalesce wants a "
         "bench-gated `cfg.noHoverCoalesce` branch in src/kernel/kernel.mjs calling the "
         "`setHoverCoalesce` that src/kernel/wins.mjs already exports; there is none, and that "
         "file is not this check's to edit — so the world is built by serving `let hoverCoalesce "
         "= false` out of a patched COPY of the module that owns the switch, which is M18's three "
         "controls' shape. The page is still handed the key, because that is what arms its own "
         "fail-closed guard: it MEASURES whether the appending kernel arrived and throws with the "
         "address if it did not, so the control is read twice — once in the fixture's occurrence "
         "count and once in the page's own measurement. When the boot branch lands this should be "
         "re-pointed at the cfg key.\n"
         "negative controls: --negative stable-sort-off multiplies the comparator's name term by "
         "the direction, so the three-row `.txt` tie shuffles when the primary is reversed — the "
         "ASCENDING listing is identical in that world by arithmetic, which is why the clause "
         "reads both directions. --negative folders-last inverts the directories-first term and "
         "must turn the position clause ALONE; it is the pair of the above, and a single 'the "
         "list is sorted' clause would go red for both and separate neither. --negative "
         "no-dir-stat puts the `lstat` back inside `if (!isDir)`, which is where it was before "
         "M19, and turns the folder DATE cell plus the count that says the call happened — two "
         "clauses, because an empty date cell is ALSO what a provider mount's mtime 0 produces "
         "and only the pair tells a call nobody paid from an answer nobody has. --negative "
         "band-from-row arms a band from a row, so no drag session begins while the band half and "
         "the press's own selection both hold. --negative no-hover-coalesce appends: measured "
         "`queued` 4 -> 44 (+40), `coalesced +0`, `dropped +0`, and the resumed program reading 41 "
         "hover records against 1 — with every LIGHT clause green, because a draining program has "
         "no tail to replace. --negative no-isolation must come out BROKEN: no SAB, no kernel, no "
         "filesystem, so not even the fixture tree exists.\n"
         "MEASURED SUBSETS, one run each at dpr 2: 2 red / 58 intact for stable-sort-off and for "
         "folders-last, 3 / 57 for no-dir-stat, 2 / 58 for band-from-row, 4 / 56 for "
         "no-hover-coalesce.",
)
def check_m19(env: Env) -> None:
    performed = drive_gestures(env, "M19", timeout=M19_TIMEOUT)
    got = env.read(READ_M19, M19_SHAPE)
    if got["state"] == "error":
        # THE PAGE'S OWN REFUSAL COMES OUT HERE, and one of them is a control:
        # `no_hover_coalesce` selects a world nothing in src/ builds, and the page says so with
        # the address rather than crediting the shipped kernel's coalescing to the control.
        # UNMEASURABLE is that control's declared outcome, so this path is what satisfies it.
        env.unmeasurable(
            "www/m19.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured.%s" % (got["why"] or "no reason given", _page_blame(got)))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m19.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no process runs, no window is framed, no filesystem is mounted "
            "and the eight-row tree the five proofs read is never built.%s"
            % (got["why"] or "no reason given", _page_blame(got)))
    if got["state"] != "done":
        env.unmeasurable("www/m19.html never reached a terminal state (state=%r, phase=%r)%s"
                         % (got["state"], got["phase"], _page_blame(got)))

    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    env.expect_that("the kernel raised no error", not got["errors"],
                    {"errors": got["errors"][:4]})
    # THE FIXTURE IS BUILT BY REAL PROGRAMS — `rm -r`, `mkdir -p`, five `cp`, a `touch` — and two
    # `files` processes read it. A process that faulted during its own init reads downstream as "a
    # pid appeared", because `/proc` carries the row either way until it is reaped. A swallowed
    # failure is a defect (CLAUDE.md, harness honesty).
    env.expect_that("no process faulted", not got["faults"],
                    {"faults": got["faults"][:4]})
    # THE RATIO, because every row, cell, band and light reading on this page is a CSS-px box
    # converted by a scale measured off the canvas — and proof 3's one surface-px aim is converted
    # the other way. A figure labelled with a ratio it was not taken at is what cost M11 and M12 a
    # milestone each (constraint 264).
    env.expect_that("the page rendered at the ratio the run asked for",
                    abs(float(got["dpr"]) - VIEWPORT_SCALE) < 1e-6,
                    {"devicePixelRatio": got["dpr"], "viewportScale": VIEWPORT_SCALE})
    # AND IT WAS REALLY DRIVEN, TO THE EXACT COUNT. Every click, move, band and hover below is
    # input this driver dispatched; a page that finished without asking would have measured a list
    # nobody touched and still produced row names. The count is exact rather than a floor because
    # the hover stream is 41 of the 56 and a stream cut short is the one way this page could
    # report a coalescing figure over fewer samples than it claims.
    env.expect_that("the page was really driven",
                    performed == M19_GESTURES and got["gestures"] == performed,
                    {"performed": performed, "want": M19_GESTURES,
                     "pageLogged": got["gestures"], "phase": got["phase"]})
    # AND THE WORLD IS THE ONE ASKED FOR. The four program controls are checked against the
    # DOCUMENT, because they travel on argv into a process and nothing page-side holds them; the
    # kernel one is checked the same way for the same reason. `controlsInForce` is the HOST's own
    # report, and this page sets no host or surface control at all — so it must be present and
    # entirely off, which is what says a page-side switch another page in this realm left holding
    # is not quietly in force here.
    cfg = got["cfg"] or {}
    live = got["controls"] or {}
    env.expect_that(
        "the controls the page reports are the ones asked for",
        bool(live) and not [key for key, value in live.items() if value]
        and bool(cfg.get("proofs"))
        and bool(cfg.get("stableSortOff")) == ("stable_sort_off=1" in env.document)
        and bool(cfg.get("foldersLast")) == ("folders_last=1" in env.document)
        and bool(cfg.get("noDirStat")) == ("no_dir_stat=1" in env.document)
        and bool(cfg.get("bandFromRow")) == ("band_from_row=1" in env.document)
        and bool(cfg.get("noHoverCoalesce")) == ("no_hover_coalesce=1" in env.document),
        {"asked": cfg, "inForce": live, "document": env.document, "tree": got["tree"]})

    for proof, table in _M19_PROOFS:
        _m19_record(env, got, proof, table)

    # THE PAGE'S OWN NOTES RIDE THIS FAILURE, M18's precedent: a diagnosis that names the one fact
    # explaining several red clauses at once, with the address, is cheaper than a reader
    # rediscovering it from five separate evidence blocks.
    env.expect_that("the page's own verdict is ok", got["verdict"] == "ok",
                    {"verdict": got["verdict"], "notes": got["notes"]})

    # AN ARTIFACT AND NOT AN ASSERTION. A sorted list and an unsorted one are the same picture at
    # a glance, and a lit row and a selected one differ by a stroke — every clause above reads the
    # display list the program sent rather than this PNG (constraint 40).
    env.shoot("m19-details")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m19.html", env.served_matches_disk(env.document),
                    "the m19.html served does not match www/m19.html on disk")
