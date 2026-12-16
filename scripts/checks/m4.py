"""The m4 check, split out of check.py, which imports this module at its bottom."""

from check import (
    Control, Env, M4_DOCUMENT, M4_LABELS, M4_READY, M4_SHAPE, READ_M4, Root, check,
)


@check(
    name="m4",
    milestone="m4",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.NO_SIGPIPE),
    labels=M4_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M4_DOCUMENT,
    ready_expr=M4_READY,
    ready_what="globalThis.M4.state reaching done, aborted or error (www/m4.html)",
    # The headline run is 1.1 s measured, over five fresh kernels. The bound is generous and is
    # still a BOUND: a deadlocked pipeline raises no error anywhere, so a pipe that stopped must
    # end as a BROKEN check carrying the kernel's park and refcount state — which www/m4.html
    # attaches to the timeout — rather than as a suite that never returns.
    ready_timeout=240.0,
    refusal_expr="globalThis.M4 && globalThis.M4.state",
    refusal_want="aborted",
    note="five sections, each a pipeline built from the mechanism the shell will use — `pipe2` + "
         "`spawn` with posix_spawn file actions + `setpgid`, which is what replaces `fork`. The "
         "milestone states its proofs in shell syntax and there is no shell until M5, so an "
         "orchestrator process spawns its own stages and every byte and every signal crosses a "
         "real syscall from inside a real process worker. "
         "THE ASYMMETRY IS THE SUBJECT (docs/ABI.md decision 5): a blocked reader whose last "
         "writer went sees 0, meaning EOF and NOT an errno, while a blocked writer whose last "
         "reader went gets -EPIPE plus SIGPIPE. Getting it backwards makes `yes | head -1` either "
         "hang or report a spurious error. "
         "negative control: --negative no-sigpipe-signal stops SIGPIPE being fatal, and the two "
         "proofs that turn on that disposition must fail while the reader's EOF and the "
         "process-group signal hold. --negative no-isolation must come out BROKEN: no SAB, so no "
         "kernel and no processes to pipe between.",
)
def check_m4(env: Env) -> None:
    got = env.read(READ_M4, M4_SHAPE)

    if got["state"] == "error":
        env.unmeasurable(
            "www/m4.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured." % (got["why"] or "no reason given"))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m4.html aborted: %s. The kernel's SAB is not constructible without cross-origin "
            "isolation, so no process exists and nothing can be piped."
            % (got["why"] or "no reason given"))
    if got["state"] != "done":
        env.unmeasurable("www/m4.html never reached a terminal state (state=%r)" % got["state"])

    sections = ("pipe_basic", "yes_head", "group_signal", "killed_writer_eof",
                "killed_reader_epipe")
    env.expect_that(
        "cell reported",
        all(got[name] is not None for name in sections),
        "sections absent: %s" % ", ".join(n for n in sections if got[n] is None))

    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    env.expect_that("the kernel raised no error", not got["errors"],
                    "kernel errors: %s" % "; ".join(got["errors"][:4]))

    def ev(name):
        row = got[name]
        return (row or {}).get("evidence") or {}

    def section_ok(name):
        row = got[name]
        return bool(row and row.get("ok"))

    # ---- a pipe carries bytes between two processes --------------------------------------
    pb = ev("pipe_basic")
    env.expect_that("pipe_basic ok", section_ok("pipe_basic"), pb)
    env.expect_that("pipe2 returns two distinct fds", pb.get("twoDistinctFds") is True,
                    pb.get("pipe"))
    env.expect_that("both pipeline stages were reaped", pb.get("bothReaped") is True,
                    {"writer": pb.get("writer"), "reader": pb.get("reader")})

    # ---- PROOF: `yes | head -1` terminates -----------------------------------------------
    yh = ev("yes_head")
    env.expect_that("yes_head ok", section_ok("yes_head"), yh)
    # THE CLAUSE THE CONTROL MOVES. Killed, and by SIGPIPE — not exited, and not still running.
    env.expect_that("the writer was killed by SIGPIPE", yh.get("yesKilledBySigpipe") is True,
                    {"yes": yh.get("yes"), "SIGPIPE": yh.get("SIGPIPE")})
    env.expect_that("and the reader exited cleanly",
                    bool(yh.get("head") and yh["head"].get("exited")), yh.get("head"))

    # ---- PROOF: one signal kills every stage of the pipeline ------------------------------
    gs = ev("group_signal")
    env.expect_that("group_signal ok", section_ok("group_signal"), gs)
    # THE GROUP IS THE SUBJECT. Two separate kill(pid) calls passed this section while
    # `deliverSignal`'s target < 0 branch and the pgid inheritance M4 added went untested.
    pgids = gs.get("stagePgids") or []
    env.expect_that("both stages share one process group, and the orchestrator is outside it",
                    len(pgids) == 2 and pgids[0] == gs.get("sleeperPid")
                    and pgids[1] == gs.get("sleeperPid")
                    and gs.get("orchestratorOutsideTheGroup") is True,
                    {"stagePgids": pgids, "sleeperPid": gs.get("sleeperPid"),
                     "myPgid": gs.get("myPgid"), "setpgid": gs.get("setpgidResults")})
    env.expect_that("one kill(-pgid) signalled the group", gs.get("groupKillResult") == 0,
                    gs.get("groupKillResult"))
    env.expect_that("both stages died of SIGINT", gs.get("bothKilledByInt") is True,
                    {"sleeper": gs.get("sleeper"), "catter": gs.get("catter"),
                     "started": gs.get("started"), "SIGINT": gs.get("SIGINT")})

    # ---- PROOF: a killed writer gives its blocked reader EOF, not an errno ----------------
    kw = ev("killed_writer_eof")
    env.expect_that("killed_writer_eof ok", section_ok("killed_writer_eof"), kw)
    env.expect_that("the killed writer was reaped", kw.get("writerWasKilled") is True,
                    kw.get("writer"))
    # EOF is 0 and not an errno, so the reader must EXIT CLEANLY rather than fault or error.
    env.expect_that("and its blocked reader exited cleanly",
                    kw.get("readerExitedCleanly") is True, kw.get("reader"))

    # ---- PROOF: a blocked writer whose reader died gets SIGPIPE ---------------------------
    kr = ev("killed_reader_epipe")
    env.expect_that("killed_reader_epipe ok", section_ok("killed_reader_epipe"), kr)
    env.expect_that("the blocked writer was killed by SIGPIPE",
                    kr.get("writerKilledBySigpipe") is True,
                    {"writer": kr.get("writer"), "SIGPIPE": kr.get("SIGPIPE")})

    env.expect("verdict is ok", got["verdict"], "ok")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m4.html", env.served_matches_disk(env.document),
                    "the m4.html served does not match www/m4.html on disk")
