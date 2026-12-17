"""The m32 check, split out of check.py, which imports this module at its bottom."""

from check import (
    Control, Env, M32_DOCUMENT, M32_LABELS, M32_READY, M32_SHAPE, M32_TIMEOUT, READ_M32, Root,
    _M32_ACCOUNT_KEYS, _M32_CLAUSES, check,
)


@check(
    name="m32",
    milestone="m32",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.NO_CENSUS, Control.NAIVE_PAIRING),
    labels=M32_LABELS,
    requires_isolation=True,
    # Root.REPO: this page imports `/src/bin/strace.mjs`, `/src/libos/std.mjs` and `/src/abi.mjs` by
    # ROOT-RELATIVE url, so a server rooted at `www/` 404s every import it makes.
    root=Root.REPO,
    document=M32_DOCUMENT,
    ready_expr=M32_READY,
    ready_what="globalThis.M32 reaching done/failed/aborted/error (www/m32.html?proofs=1)",
    ready_timeout=M32_TIMEOUT,
    refusal_expr="globalThis.M32 && globalThis.M32.state",
    refusal_want="aborted",
    control_address="bench/m32-strace/drive.py --prove-failure",
    note="THE TEACHING ARM IS A PROCESS, AND THAT IS THE WHOLE CLAIM. `docs/LEARNING-MODE.md` §1 "
         "argues that this project's views can read ACTUAL kernel state where every other "
         "interactive OS tutorial animates a fiction, and that the views therefore PROVE the "
         "boundary: \"every view is an ordinary userland process using the same syscalls as any "
         "app. If the debugger needs a privilege it cannot express as a normal syscall, the "
         "boundary is fiction.\" It then specifies 35 web PAGES - and a page cannot be evidence "
         "for that sentence, because a page is not a process. It sits in the window agent beside "
         "the kernel's Worker and can be handed any structure the host chooses. So `strace` is a "
         "program in /usr/bin with no privilege: `/dev/trace` and `/proc` through open, read and "
         "close, which is what `cat` does. PROOF 4 is that claim as six clauses.\n"
         "FOUR THINGS THE MEASUREMENT CHANGED BEFORE A LINE OF THE PROGRAM WAS WRITTEN, and all "
         "four are ways a trace viewer draws a clean picture of a wrong reading. "
         "`bench/m32-strace/probe.mjs` ran first, against the real `TraceRing` and the real "
         "`renderTrace`. (1) THE VIEW IS A WINDOW: /dev/trace renders the newest 256 records of a "
         "524,288-record ring, so one read shows 0.049% of it - and 256 records is 128 COMPLETE "
         "calls but NOT 128 rows, because the window's edge splits pairs. That correction came "
         "from this page: the clause read `windowCalls <= 128` and went red at 130 on a real "
         "desktop, with 3 enters lost and 3 in flight. (2) THE RENDERED ROW OMITS `callid`, so the "
         "join is by (pid, nr) over open calls - correct for every overlap this kernel can "
         "produce, and DECLARED rather than hidden. (3) AN ORPHAN EXIT GETS NO DURATION, and the "
         "naive reading invents **zero** - measured - which reads as a call that returned "
         "instantly where a withheld figure reads as one the window cannot account for. (4) TWO "
         "DIFFERENT LOSSES: the ring's `dropped` and the reader's own gap between samples, which "
         "`dropped` cannot see. Both are drawn, always.\n"
         "THE OBSERVER IS IN ITS OWN WINDOW, which is the deepest lesson here and is also a "
         "clause a page-side view could not satisfy: reading the trace costs syscalls and those "
         "syscalls land in the ring being read. Measured on this page: 93 of 130 calls in the "
         "window were the observer's own. `f` hides them and does NOT give the window back, "
         "because the filter runs after the ring was written.\n"
         "THE LESSONS ARE FILES AND THE SYSCALL MAP IS DERIVED FROM THEM. `/usr/lessons/*.txt`, "
         "one per subject, each naming the calls it covers in a `calls:` field - so the program "
         "carries no table and a subject cannot come to disagree with the calls it claims. It is "
         "freedesktop's own rule for a menu, where the listing is built from files on disk. The "
         "node probe audits the corpus against the ABI: 12 lessons claim all 65 syscalls, each "
         "exactly once, so no row the stream can draw is unexplained. TWO AXES AND THEY ARE "
         "DIFFERENT CLAIMS: `verdict` is about THE SYSTEM (live / partial / inverted / absent) "
         "and `honesty` about THE VIEW (instrumented / emulated / simulated), per "
         "docs/LEARNING-MODE.md §2 and §7. Both are drawn, so a view cannot present a model as a "
         "reading or a gap as a feature - and the two `absent` lessons are the most valuable "
         "pages in the corpus, because a teaching tool that documents only what it has is a "
         "brochure.\n"
         "IT ASKS FOR NO DRIVEN GESTURE, which is www/m19a.html's shape: every clause is about "
         "what the program READ and what the renderer DREW on its own. The keys, the wheel's two "
         "panes and the lesson pin are driven by `bench/m32-strace/drive.py --gestures`, which is "
         "where a gesture belongs. TWO PHASES, because an account arrives on a process's DEATH "
         "and `reapPid` takes its window with it (www/m23.html's measured shape): phase 1 runs "
         "`strace -c 1200` to completion and reads its result row, phase 2 leaves one running and "
         "reads `Surface.runs` - the renderer's own record of what it put on the canvas.",
)
def check_m32(env: Env) -> None:
    got = env.read(READ_M32, M32_SHAPE)
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m32.html aborted: without cross-origin isolation the kernel's SAB is not "
            "constructible, so no `strace` process runs, there is no trace for it to read and no "
            "surface to draw a census on. notes=%r" % (got["notes"][:3],))
    if got["state"] == "error":
        env.unmeasurable(
            "www/m32.html reported state 'error' in phase %r before producing proofs: %s. "
            "Nothing below was measured." % (got["phase"], got["errors"][:2]))
    if got["state"] not in ("done", "failed"):
        env.unmeasurable("www/m32.html never reached a terminal state (state=%r, phase=%r)"
                         % (got["state"], got["phase"]))

    env.expect("page isolated", got["isolated"], True)
    env.expect_that("the page raised no error", not got["errors"],
                    {"errors": got["errors"][:4]})
    # A PROCESS THAT FAULTED DURING ITS OWN INIT READS DOWNSTREAM AS "THE WINDOW NEVER OPENED",
    # and this page runs two `strace` processes beside the shell's own. A swallowed failure is a
    # defect (CLAUDE.md, harness honesty).
    env.expect_that("no process faulted", not got["faults"],
                    {"faults": got["faults"][:4]})

    proofs = got["proofs"]
    readings = got["readings"]
    account = {k: v for k, v in (readings.get("account") or {}).items()
               if k in _M32_ACCOUNT_KEYS}
    for proof, key, label in _M32_CLAUSES:
        table = proofs.get(proof)
        if not isinstance(table, dict):
            env.unmeasurable(
                "www/m32.html published no %r proof, so %r was never measured. Published: %r"
                % (proof, label, sorted(proofs)))
        if key not in table:
            # A LABEL WITH NO CLAUSE IS A BROKEN DECLARATION AND NEVER A PASS. The page's keys and
            # this table are two halves of one contract, so a key renamed on either side has to
            # stop the run rather than quietly record an expectation about nothing.
            env.unmeasurable(
                "www/m32.html's %r proof published no %r clause, so %r asserts nothing. "
                "Published: %r" % (proof, key, label, sorted(table)))
        env.expect_that(label, table[key] is True, {
            "proof": proof, "clause": key,
            "censusLine": readings.get("censusLine"),
            "drawnVerdict": readings.get("drawnVerdict"),
            "account": account,
        })

    env.expect_that("the page's own verdict is ok", got["verdict"] == "green",
                    {"verdict": got["verdict"], "state": got["state"],
                     "pass": readings.get("pass"), "fail": readings.get("fail"),
                     "notes": got["notes"][:3]})

    # THE HEADERS ON THE WIRE, asserted here as every other check asserts them: everything above
    # needs a SharedArrayBuffer, and a SAB is not constructible without these two. A run that
    # measured a trace without them would be measuring something this product cannot be.
    document = env.request(env.document)
    env.expect("document COOP", document.headers.get("Cross-Origin-Opener-Policy"),
               "same-origin")
    env.expect("document COEP", document.headers.get("Cross-Origin-Embedder-Policy"),
               "require-corp")
