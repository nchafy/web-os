"""The m21 check, split out of check.py, which imports this module at its bottom."""

from typing import Any, Dict, Tuple

from check import (
    Control, Env, M21_DOCUMENT, M21_GESTURES, M21_LABELS, M21_READY, M21_SHAPE, M21_TIMEOUT,
    READ_M21, Root, VIEWPORT_SCALE, _M21_PROOFS, _page_blame, check, drive_gestures,
)


# m21. The Recycle Bin, F5, and a `files` window that is a drop target.


def _m21_record(env: Env, got: Dict[str, Any], proof: str,
                table: Tuple[Tuple[str, str, Tuple[str, ...]], ...]) -> None:
    """One expectation per clause the page publishes for one proof.

    ONE PER CLAUSE AND NOT ONE PER PROOF, because all four controls name SINGLE clauses INSIDE a
    proof and two of them name clauses in the same one: `move-forced-copy` must turn six of proof
    3's twenty and `paste-clobbers` must turn three others of the same twenty, and neither may
    touch the other's. A check recording "proof 3 passed" could not tell a program that asked for
    a move from a kernel that granted one, and a control satisfied by any failure verifies nothing.

    EVERY PROOF ON THIS PAGE IS DRIVEN IN EVERY WORLD, which is the difference from `_m20_record`.
    M21's four flags change what a verb DOES and not whether a row can be picked, so no world comes
    back with a null proof and no control has to name a 'not driven' subset. `notDriven` rides
    every failure anyway: a null proof would make this record a page of red clauses, and the
    cheapest way to see why is the page's own list of what it never ran.
    """
    evidence = (got[proof] or {}).get("evidence") or {}
    for label, clause, keys in table:
        env.expect_that(label, evidence.get(clause) is True,
                        {"proof": proof, "clause": clause, "notDriven": got["notDriven"],
                         **{key: evidence.get(key) for key in keys}})


@check(
    name="m21",
    milestone="m21",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.RESTORE_OVERWRITES,
              Control.MOVE_FORCED_COPY, Control.STALE_LISTING, Control.PASTE_CLOBBERS),
    labels=M21_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M21_DOCUMENT,
    ready_expr=M21_READY,
    ready_what="globalThis.M21 reaching done/aborted/error, or asking for its first gesture "
               "(www/m21.html?proofs=1)",
    ready_timeout=420.0,
    refusal_expr="globalThis.M21 && globalThis.M21.state",
    refusal_want="aborted",
    note="THE RECYCLE BIN, F5, AND A `files` WINDOW THAT IS A DROP TARGET — four driven proofs "
         "over FIVE `files` windows and 26 gestures, in the session's own writable copy of the "
         "read-only base (D40) rather than in `/tmp`. That tree is forced and not chosen: "
         "`binnable` is `underDir(path, HOME_DIR) && !underDir(path, binRoot)`, so a `/tmp` delete "
         "is PERMANENT and every Bin clause would be about the world M21 does not change "
         "(docs/PLAN-SHELL.md §M21).\n"
         "THE BIN IS A RESERVED DIRECTORY PLUS A SIDECAR AND NEEDS NO INODE FLAG, which is the "
         "plan row's assumption and was MEASURED before the design: `bench/m21-bin/probe.mjs` "
         "replays four candidate designs x both orders, torn at every truncation offset and every "
         "single-bit flip, 26,403 cases in 0.55 s. Four of its conditions are clauses here and the "
         "decisive one is that the origin record is a SYMLINK: a symlink target is ONE journal "
         "record and a journal record carries a CRC-32 (`src/fs/journal.mjs`), while an OPFS blob "
         "carries NONE (`src/kernel/store.mjs`) — so a sidecar held as file data is neither "
         "integrity-checked nor inside `scripts/fsfuzz.py`'s three-second gate. `stat` answering "
         "`symbolic link` for the record and `regular file` for the payload is that condition read "
         "as a type, out of a separate process.\n"
         "EVERY BYTE FIGURE COMES OUT OF `wc` AND `grep`, NEVER OFF A ROW THAT REAPPEARED. Every "
         "reading arrives as a separate `ls`/`stat`/`wc`/`grep` process's RESULT ROW, because the "
         "page holds no fd and makes no syscall — and the comparison is shown CAPABLE OF FAILING "
         "against the same "
         "payload read for the WRONG text, since a `grep -c` matching everything would satisfy the "
         "clause over any two files at all.\n"
         "THE DRAG'S SHIPPED RULE DIVERGES FROM THE PLAN ROW AND BOTH HALVES ARE ASSERTED. The row "
         "says 'Ctrl held reports COPY; without it, a move'; what shipped is 'Ctrl → COPY; "
         "otherwise MOVE iff the row is inside the session tree, else COPY', because the kernel "
         "reports an effect for a drop that QUEUED and not one that was COLLECTED (constraint 245) "
         "— so a MOVE source cannot verify the collection and its original goes TO THE BIN rather "
         "than to `unlink`. No Bin, no safe move. Plain-drag-is-a-MOVE everywhere would also have "
         "turned `www/m10.html`'s committed COPY clause red, which is the same rule seen from "
         "OUTSIDE the session tree. The offer and the ANSWER are separate clauses per half, "
         "because only the kernel decides the second.\n"
         "THE DRAGS ARE FOUR GESTURES EACH AND NOT ONE `drag`, measured against the driver rather "
         "than preferred: `mouse_drag` passes no `modifiers`, so a Ctrl-drag has to be "
         "press/move/move/release. That is why 26 and not 17.\n"
         "F5 IS SYNTHESISED, AND THE PAGE MEASURES THAT IT WAS RATHER THAN CLAIMING OTHERWISE. "
         "`scripts/cdp.py`'s `KEYS` table has no row for `F5` — the same gap M20 records for `F2` "
         "and `Delete` — so the page dispatches one `KeyboardEvent`, asserts `synthetic` rose by "
         "exactly one and `trusted` did not, and the SELECTION the refresh survives was made with "
         "two REAL clicks. What goes unproven is the BINDING, not the verb; `\"F5\": (116, \"\")` "
         "in that table is the one line that would close it.\n"
         "EACH REFUSAL'S ERRNO IS A SEPARATE EXPECTATION, and EEXIST arrives here from a THIRD "
         "mechanism beside M20's two: not the kernel's `O_EXCL` and not a copy's destination "
         "pre-check, but an `lstat` before a `rename` that would otherwise have CLOBBERED. "
         "`vfs.rename` has no `RENAME_NOREPLACE` — over a plain file it deletes the standing entry "
         "and FREES the inode in one journal record, measured — so the pre-check is userland's and "
         "`restore-overwrites` is the world where a reader's own file is destroyed by a restore "
         "that reports success.\n"
         "ALL FOUR CONTROLS ARE ARGV FLAGS ON `src/bin/files.mjs` AND NONE IS A SERVED-BYTES "
         "FIXTURE, so every world is re-runnable from the command line with no source edit; "
         "`programFlags()` is why one query parameter reaches five processes. The page sets the "
         "HOST's and the SURFACE's controls to {} explicitly and the check reads `controlsInForce` "
         "back, because those are MODULE state and a switch another page in this realm left "
         "holding is a world nobody asked for.\n"
         "negative controls: --negative restore-overwrites drops the occupied-origin pre-check and "
         "turns proof 2's refusal, the OCCUPANT'S BYTES, the payload's recoverability and the two "
         "counts — seven — while proof 1 holds entirely, which one fixture decision in the page "
         "buys and which that page records. --negative move-forced-copy ignores the modifier and "
         "turns the MOVE half ALONE, six clauses; the Ctrl half holds by construction and so does "
         "`the move landed in the target`, because a COPY lands the same bytes under the same name "
         "and only the source's fate is wrong. --negative stale-listing serves the rows in hand "
         "and turns THREE: the content and the two selection readings, while the keysym clauses "
         "hold — a refresh that counts and does not re-list is told apart from one that never "
         "happened. --negative paste-clobbers is M20's flag reached through a DROP instead of "
         "through Paste (`landOne` is the one function they share) and turns three. --negative "
         "no-isolation must come out BROKEN: no SAB, no kernel, no filesystem, so there is no "
         "session tree for a Bin to live in.\n"
         "MEASURED SUBSETS, one run each at dpr 2: 8 red / 64 intact for restore-overwrites, "
         "7 / 65 for move-forced-copy, 4 / 68 for stale-listing, 4 / 68 for paste-clobbers. Each "
         "count includes `the page's own verdict is ok`, which moves with any clause.",
)
def check_m21(env: Env) -> None:
    performed = drive_gestures(env, "M21", timeout=M21_TIMEOUT)
    got = env.read(READ_M21, M21_SHAPE)
    if got["state"] == "error":
        env.unmeasurable(
            "www/m21.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured.%s" % (got["why"] or "no reason given", _page_blame(got)))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m21.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no process runs, no window is framed, no filesystem is mounted and "
            "the session's writable copy of the read-only base — which is the tree the Bin lives "
            "in — is never seeded.%s"
            % (got["why"] or "no reason given", _page_blame(got)))
    if got["state"] != "done":
        env.unmeasurable("www/m21.html never reached a terminal state (state=%r, phase=%r)%s"
                         % (got["state"], got["phase"], _page_blame(got)))

    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    env.expect_that("the kernel raised no error", not got["errors"],
                    {"errors": got["errors"][:4]})
    # THE FIXTURE IS BUILT BY REAL PROGRAMS — `rm -r` twice, `mkdir -p`, and `echo` through a shell
    # redirection per row — and read back by one process per reading, including the `touch` that
    # plants a payload with no origin record and the `rm` that changes a directory under a live
    # window while it is parked in `poll`. A process
    # that faulted during its own init reads downstream as "the call returned nothing", and a
    # swallowed failure is a defect (CLAUDE.md, harness honesty).
    env.expect_that("no process faulted", not got["faults"],
                    {"faults": got["faults"][:4]})
    # THE RATIO, because every aim on this page is a VIEWPORT point computed from a CSS-px
    # rectangle and converted through SURFACE px and back. A figure labelled with a ratio it was
    # not taken at is what cost M11, M12 and M16 a milestone each (constraints 264, 297).
    env.expect_that("the page rendered at the ratio the run asked for",
                    abs(float(got["dpr"]) - VIEWPORT_SCALE) < 1e-6,
                    {"devicePixelRatio": got["dpr"], "viewportScale": VIEWPORT_SCALE})
    # AND IT WAS REALLY DRIVEN, TO THE EXACT COUNT. Every right press, popup click, selection
    # click, press/move/release of the three drags and the Esc below is input this driver
    # dispatched; a page that finished without asking would have measured a Bin nobody filled and
    # still produced row names.
    #
    # A CONSTANT AND NOT A FLOOR, which is M20's reason and holds for all five phases here: none of
    # M21's worlds stops the drive early, so a run that stopped is red rather than green with a
    # smaller number.
    env.expect_that("the page was really driven",
                    performed == M21_GESTURES and got["gestures"] == performed,
                    {"performed": performed, "want": M21_GESTURES,
                     "pageLogged": got["gestures"], "phase": got["phase"],
                     "notDriven": got["notDriven"]})
    # AND THE WORLD IS THE ONE ASKED FOR, from BOTH sides. All four program flags travel on argv
    # into five processes and nothing page-side holds them, so they are checked against the
    # DOCUMENT; `controlsInForce` is the HOST's own report of the module state it is running under,
    # and every key of it must be off — this page adds no page-side control, so "none, and said so"
    # is what it has to be able to prove.
    #
    # `bool(live)` IS WHAT STOPS THAT HALF BEING VACUOUS, and it is not belt-and-braces: a page
    # that published no `controlsInForce` at all reads back as `{}` here, and "no key is truthy"
    # holds over an empty table. `setHostControls` returns a five-key record of booleans and
    # `host.report().controls` spreads the geometry and surface tables in beside it, so a non-empty
    # dict is the host really answering.
    cfg = got["cfg"] or {}
    live = got["controls"] or {}
    env.expect_that(
        "the controls the page reports are the ones asked for",
        bool(cfg.get("proofs")) and bool(live)
        and not [key for key, value in live.items() if value]
        and bool(cfg.get("restoreOverwrites")) == ("restore_overwrites=1" in env.document)
        and bool(cfg.get("moveForcedCopy")) == ("move_forced_copy=1" in env.document)
        and bool(cfg.get("staleListing")) == ("stale_listing=1" in env.document)
        and bool(cfg.get("pasteClobbers")) == ("paste_clobbers=1" in env.document),
        {"asked": cfg, "inForce": live, "document": env.document,
         "tree": got["tree"], "paths": got["paths"]})

    for proof, table in _M21_PROOFS:
        _m21_record(env, got, proof, table)

    # THE PAGE'S OWN NOTES RIDE THIS FAILURE, M18's through M20's precedent: a diagnosis naming the
    # one fact that explains several red clauses at once, with its address, is cheaper than a
    # reader rediscovering it from four evidence blocks. The verdict is the EXACT string, so the
    # `; not driven: ...` suffix a null proof would add is a failure here rather than a pass with a
    # footnote.
    #
    # AND THE NOTES ARE NOT EMPTY ON THE LIVE PATH, deliberately: this page pushes its own measured
    # finding about the desktop's Bin icon there. On the proofs path they are the page's running
    # commentary, and reading them here is how a red clause arrives with the page's own account of
    # why.
    env.expect_that("the page's own verdict is ok", got["verdict"] == "ok",
                    {"verdict": got["verdict"], "notDriven": got["notDriven"],
                     "notes": got["notes"]})

    # AN ARTIFACT AND NOT AN ASSERTION. A Bin with the bytes in it and one with a dangling row are
    # the same picture, and a drag that moved and one that copied differ by a row in a window
    # nobody is looking at — every clause above reads a byte count, a counter, an inode type or a
    # process's result row rather than this PNG (constraint 40).
    env.shoot("m21-bin")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m21.html", env.served_matches_disk(env.document),
                    "the m21.html served does not match www/m21.html on disk")
