"""The m36 check, split out of check.py, which imports this module at its bottom."""

from check import (
    Control, Env, M36_DOCUMENT, M36_LABELS, M36_READY, M36_SHAPE, M36_TIMEOUT, READ_M36, Root,
    _M36_CLAUSES, _m36_titles, check,
)


@check(
    name="m36",
    milestone="m36",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.INERT),
    labels=M36_LABELS,
    requires_isolation=True,
    # Root.REPO: this page imports `/www/shell.mjs`, `/www/pagekernel.mjs` and spawns its
    # programs by ROOT-RELATIVE url, so a server rooted at `www/` 404s every import it makes.
    root=Root.REPO,
    document=M36_DOCUMENT,
    ready_expr=M36_READY,
    ready_what="globalThis.M36 reaching done/failed/aborted/error (www/m36.html?proofs=1)",
    ready_timeout=M36_TIMEOUT,
    refusal_expr="globalThis.M36 && globalThis.M36.state",
    refusal_want="aborted",
    control_address="node --experimental-loader ./bench/m20-verbs/loader.mjs "
                    "bench/fs-observe/probe.mjs --controls",
    note="Can a reader SEE what the kernel, the filesystem, the wait channels and the allocator "
         "are doing, from inside the OS, in windows of its own? That is the owner's ask in "
         "their own words - observability into the OS in the OS, similar to how strace works - and "
         "this is the half of it no node probe can reach.\n"
         "What the probes already prove and what this adds. `bench/syscount/probe.mjs`, "
         "`bench/fs-observe/probe.mjs` and `bench/wchan/probe.mjs` run over the real TraceRing, "
         "the real procfs, real pipes and ptys, a real journal and a real SAB, in plain node, "
         "each with its own declared controls. Their clause counts are not restated here: each "
         "probe prints its own, and a figure kept by hand in a third file is the one that goes "
         "stale (`docs/PRACTICES.md` P9). Every clause in them asserts what a program COMPUTED. "
         "None can assert a reader sees it, because node has no canvas: the display list, the "
         "kernel's validation of it and `Surface.replay` are absent from those runs. Every "
         "clause here reads `Surface.runs` - the renderer's own "
         "record of what it put on the canvas - which is `www/deskgrid.mjs`' division exactly: "
         "those probes assert what was SENT, these assert what was DRAWN.\n"
         "Why the clauses are not screenshots, and why a count of frames is not the measurement. "
         "CLAUDE.md: an inert frame and a working one are the same picture. Windows that "
         "opened and drew nothing would satisfy any clause counting frames and pass any pixel "
         "diff against a dark desktop, leaving the reader a row of empty rectangles. So each "
         "program "
         "is scored on a band of its OWN text in its own surface's runs - a string that program "
         "builds and no other does - never on a word from its title bar, which the window chrome "
         "draws and which a frame with an empty client area would still carry.\n"
         "The distinctness clause is the one no per-program clause can make: windows drawing "
         "identical bytes would satisfy all nine per-program clauses while being one view "
         "rendered three times, which is what a shared helper ignoring its subject looks like.\n"
         "`--negative inert` spawns every one of them with a flag they do not have, so each "
         "refuses its "
         "own argv and exits and no window opens. It must move the windows and the drawing and "
         "leave the boundary clauses GREEN: a program that refused a flag is still a program "
         "the kernel admitted into a stripped realm with a one-entry import allowlist. A control "
         "that moved both halves would prove neither.\n"
         "Two things this does not assert, each with its reason rather than a silence. The "
         "realm's own contents: `TARGETS` in `src/libos/lockdown.mjs` is enumerated by "
         "`bench/m6-realm/program.mjs`, which imports it, and a second half-copy here would be "
         "the drift CLAUDE.md's single-source table forbids. And a driven gesture: every clause "
         "is about what each program drew on its own schedule, and the keys and the wheel belong "
         "in a driver, as `bench/m32-strace/drive.py` is for `strace`.\n"
         "These programs are single-engine. `bench/shell-landing/firefox-storage-mode.py` "
         "proves the BOOT and the storage device in Firefox over four profiles, two of which "
         "refuse the OPFS sync handle and reach a desktop on the ramdisk - but it never launches "
         "these and never reads /proc/fsstat. No rig types at a Firefox prompt. MILESTONES.md "
         "M36 carries that as owed, and this check must not be read as covering it.",
)
def check_m36(env: Env) -> None:
    # The titles first, before the page is read. The page finds each window by title, so a program
    # that renamed its own window makes every drawing clause red and point at the kernel. This
    # names the rename instead (constraint 380).
    drifted = _m36_titles()
    env.expect_that(
        "the window titles are the programs' own", drifted is None, drifted or "")

    got = env.read(READ_M36, M36_SHAPE)
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m36.html aborted: without cross-origin isolation the kernel's SAB is not "
            "constructible, so none of these programs runs, there is no window for any of "
            "them and no surface to read. notes=%r" % (got["notes"][:3],))
    if got["state"] == "error":
        env.unmeasurable(
            "www/m36.html reported state 'error' in phase %r before producing proofs: %s. "
            "Nothing below was measured." % (got["phase"], got["errors"][:2]))
    if got["state"] not in ("done", "failed"):
        env.unmeasurable("www/m36.html never reached a terminal state (state=%r, phase=%r)"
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
    # What each window was seen to be, trimmed to the fields a reader asks for first: whether it
    # was found, how many runs it drew and how big its surface was.
    detail = {
        "seen": readings.get("seen"),
        "distinctSurfaces": readings.get("distinctSurfaces"),
        "phase": got["phase"],
    }

    for proof, key, label in _M36_CLAUSES:
        table = proofs.get(proof)
        if not isinstance(table, dict):
            env.unmeasurable(
                "www/m36.html published no %r proof, so %r was never measured. Published: %r"
                % (proof, label, sorted(proofs)))
        if key not in table:
            # A label with no clause is a broken declaration and never a pass. The page's keys and
            # this table are two halves of one contract, so a key renamed on either side has to
            # stop the run rather than quietly record an expectation about nothing.
            env.unmeasurable(
                "www/m36.html's %r proof published no %r clause, so %r asserts nothing. "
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
        "served m36.html", env.served_matches_disk(env.document),
        "the bytes served for %s differ from the file on disk, so this run measured something "
        "other than this tree" % env.document)
    # The headers on the wire. Every clause above needs a kernel, a kernel needs a
    # SharedArrayBuffer, and a SAB is not constructible without these two.
    document = env.request(env.document)
    env.expect("document COOP", document.headers.get("Cross-Origin-Opener-Policy"),
               "same-origin")
    env.expect("document COEP", document.headers.get("Cross-Origin-Embedder-Policy"),
               "require-corp")
