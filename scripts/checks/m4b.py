"""The m4b check, split out of check.py, which imports this module at its bottom."""

from check import (
    Control, Env, M4B_DOCUMENT, M4B_LABELS, M4B_READY, M4B_SHAPE, READ_M4B, Root, check,
)


@check(
    name="m4b",
    milestone="m4b",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.NO_ISIG, Control.NO_POLL_WAKE,
              Control.NO_FINISH_GUARD, Control.NO_WINCH),
    labels=M4B_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M4B_DOCUMENT,
    ready_expr=M4B_READY,
    ready_what="globalThis.M4B.state reaching done, aborted or error (www/m4b.html)",
    # 3.0 s measured for the headline run, 11 s under no-isig where two stages are no longer
    # killed and run their 8 s sleep to completion. The bound is generous and is still a BOUND: a
    # stuck pty raises no error, so a terminal that stopped must end as a BROKEN check carrying the
    # kernel's park state — which www/m4b.html attaches to its own timeout.
    ready_timeout=240.0,
    refusal_expr="globalThis.M4B && globalThis.M4B.state",
    refusal_want="aborted",
    note="eleven sections over eleven fresh kernels. The milestone specifies exactly ONE "
         "behaviour of "
         "the discipline — Ctrl-C raising SIGINT on the foreground group 'even when the UI is "
         "wedged' — and `wedged_intr` is that proof, against a stage spinning in a compute loop "
         "and issuing a syscall only every 20,000 iterations. ICANON and ECHO semantics are "
         "specified in NO authored document, so those sections assert POSIX's defaults taken as "
         "an assumption, said so in src/kernel/pty.mjs. "
         "`poll` is here because constraint 42 is normative — the single wait primitive over fds — "
         "even though M4's build list omits it: a process has one futex word and one outstanding "
         "call, so one terminal plus a pipe cannot otherwise wake it, which is the case M4a's "
         "terminal hits first. Both halves are proved: reporting readiness, and PARKING over two "
         "fds and being woken by one. "
         "negative controls, four: --negative no-isig clears ISIG on every new pty and both "
         "Ctrl-C sections must fail while echo, canonical buffering and the poll sections hold; "
         "--negative no-poll-wake stops re-evaluating parked polls — on a reply AND on a timeout, "
         "because removing only the first left the timeout answering correctly five seconds late "
         "and the control broke nothing a check could see; --negative no-finish-guard answers a "
         "call its handler's own side effect already answered, which only `self_signal` reaches; "
         "--negative no-winch leaves the resize and removes its signal, which is what shows the "
         "SIGWINCH clause is capable of failing at all. --negative no-isolation must come out BROKEN: no SAB, so no kernel and "
         "no process to give a terminal to.",
)
def check_m4b(env: Env) -> None:
    got = env.read(READ_M4B, M4B_SHAPE)

    if got["state"] == "error":
        env.unmeasurable(
            "www/m4b.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured.%s"
            % (got["why"] or "no reason given",
               # The stalled proof's own record: the step that timed out and the kernel messages
               # that did arrive. Without it a stall is only a sentence.
               ("\n    stalled: %s" % got["stuck"]) if got["stuck"] else
               "\n    (www/m4b.html recorded no `stuck` state, so the stall was not in a proof's "
               "handshake)"))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m4b.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no process exists to give a terminal to."
            % (got["why"] or "no reason given"))
    if got["state"] != "done":
        env.unmeasurable("www/m4b.html never reached a terminal state (state=%r)" % got["state"])

    sections = ("echo", "canonical", "intr", "wedged_intr", "raw_isig_off", "termios",
                "winsize", "self_signal", "empty_poll", "fd_limit",
                "teardown_wake", "open_leak", "poll_ready", "poll_wait", "fg_pgrp")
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

    def same(d, measured, constant):
        """Two fields from the page, NEITHER allowed to be absent.

        `d.get(a) == d.get(b)` is True when both are missing, because `None == None` — so a clause
        written that way passes against a page that published neither the errno it measured nor
        the constant it was compared against. Two clauses here read exactly that way: the ENOTTY
        check and the POLLNVAL check, each comparing a measurement to a constant that travels in
        the same evidence object, so one typo in the page would have taken both halves out
        together and left the clause green.
        """
        a, b = d.get(measured), d.get(constant)
        return a is not None and b is not None and a == b

    def section_ok(name):
        row = got[name]
        return bool(row and row.get("ok"))

    # ---- ECHO and ICANON: POSIX defaults, assumed ----------------------------------------
    e = ev("echo")
    env.expect_that("echo ok", section_ok("echo"), e)
    # CR LF, because a bare LF leaves the cursor in the same column on a real terminal.
    env.expect_that("a typed line is echoed to the master as CR LF",
                    e.get("echoedAsCrLf") is True, e.get("echo"))

    c = ev("canonical")
    env.expect_that("canonical ok", section_ok("canonical"), c)
    env.expect_that("a partial line leaves the reader parked",
                    c.get("parkedOnPartialLine") is True,
                    {"state": c.get("stateWhilePartial"), "child": c.get("child")})

    # ---- THE ONE SPECIFIED BEHAVIOUR ------------------------------------------------------
    i = ev("intr")
    env.expect_that("intr ok", section_ok("intr"), i)
    env.expect_that("Ctrl-C killed the foreground group with SIGINT",
                    i.get("killedByInt") is True,
                    {"child": i.get("child"), "fgPgid": i.get("fgPgid"),
                     "SIGINT": i.get("SIGINT")})
    # The RAW byte must be CONSUMED: delivering it would hand the program its own interrupt as data,
    # and writing byte 3 to the screen asks the terminal to render a control character.
    #
    # THE CARET FORM IS A DIFFERENT FACT AND IS NOW DELIBERATELY ECHOED. The discipline writes
    # `^C` + CR LF — bytes 94, 67, 13, 10 — so the next prompt starts on a fresh line; without it a
    # cancelled command left its text on screen and `sh`'s new prompt was appended to it, reported
    # as `~$ ;sl~$ ls~$ ls`. This clause is unaffected and did not need rewording, because
    # `bench/m4b-fs/program.mjs:306` tests `echo.text.includes("\u0003")` — the byte, not the
    # rendering. The comment above it DID argue against the caret form, which is why it is corrected
    # here rather than left to read as a prohibition on what the code now does.
    env.expect_that("and the Ctrl-C byte was consumed, not echoed",
                    i.get("echoHasRawIntr") is False, i.get("echo"))

    w = ev("wedged_intr")
    env.expect_that("wedged_intr ok", section_ok("wedged_intr"), w)
    env.expect_that("Ctrl-C reached a process spinning in a compute loop",
                    w.get("killedByInt") is True, w.get("child"))

    r = ev("raw_isig_off")
    env.expect_that("raw_isig_off ok", section_ok("raw_isig_off"), r)
    env.expect_that("with ISIG off the Ctrl-C arrives as data",
                    r.get("exitedNormally") is True and r.get("setResult") == 0,
                    {"child": r.get("child"), "lflag": r.get("lflagAfter")})

    # ---- termios -------------------------------------------------------------------------
    tm = ev("termios")
    env.expect_that("termios ok", section_ok("termios"), tm)
    env.expect_that("a fresh pty is canonical, echoing and signal-generating",
                    tm.get("defaultIsCanonEchoIsig") is True,
                    {"lflag": tm.get("defaultLflag"), "vintr": tm.get("defaultVintr")})
    # A caller built against today's three lflag bits must not silently clear a later one.
    env.expect_that("the reserved termios words survive a set",
                    tm.get("reservedPreserved") is True and tm.get("lastCcPreserved") is True
                    and tm.get("lflagApplied") is True, tm)
    env.expect_that("an fd that is not a terminal is ENOTTY",
                    same(tm, "notTtyErrno", "ENOTTY"),
                    {"got": tm.get("notTtyErrno"), "ENOTTY": tm.get("ENOTTY")})

    ws = ev("winsize")
    env.expect_that("winsize ok", section_ok("winsize"), ws)
    # A NON-FATAL SIGNAL AT A PARKED PROCESS IS OBSERVABLE ONLY AS THE PARK ENDING EARLY. This
    # read `sleepInterrupted`, which was the stage's `exited` flag — true of a sleep that ran its
    # full 8 seconds and returned 0, so the clause passed whether or not SIGWINCH was delivered
    # and no mutation of the signal path could move it. The stage now exits 0 only when its own
    # `clock_nanosleep` returned -EINTR, and its verdict is what is asserted here.
    env.expect_that("a resize raises SIGWINCH on the foreground group",
                    ws.get("resized") is True and ws.get("sleepInterrupted") is True
                    and ws.get("stageVerdict") == 0,
                    {"before": ws.get("before"), "after": ws.get("after"),
                     "stageVerdict": ws.get("stageVerdict"), "child": ws.get("child")})

    # ---- a pty operation whose signal lands on THE CALLER ---------------------------------
    #
    # Every other proof here moves the foreground group to a child before signalling, which is
    # what a shell does per pipeline — so none of them reached the case where the signal's target
    # is the process making the call. `pty_open` sets the foreground group from the OPENER's pgid,
    # so a resize before the group moves raises SIGWINCH on the caller. The kernel interrupted the
    # in-flight call AND then replied to the handler's return as well: two replies for one call,
    # two SEQ bumps, two G_INFLIGHT decrements.
    ss = ev("self_signal")
    env.expect_that("self_signal ok", section_ok("self_signal"), ss)
    env.expect_that("a fresh pty's foreground group is the opener's own",
                    ss.get("foregroundIsMine") is True,
                    {"fgBefore": ss.get("fgBefore"), "myPgid": ss.get("myPgid")})
    # The resize happens, then the signal — so an interrupted caller still finds it resized. A
    # resize lost to its own signal would be the other plausible outcome and is not this one.
    env.expect_that("a resize that signals the caller still resizes",
                    ss.get("resized") is True,
                    {"after": ss.get("after"), "setResult": ss.get("setResult")})
    env.expect_that("and the caller observes its own interruption",
                    ss.get("sawEintr") is True and ss.get("EINTR") is not None
                    and ss.get("setResult") == -ss["EINTR"],
                    {"setResult": ss.get("setResult"), "EINTR": ss.get("EINTR")})
    # THE CLAUSE WITH THE TEETH. A second reply leaves the channel one ahead of itself, and a
    # program meets that as a call returning an answer it never asked for.
    env.expect_that("the channel is not left one reply ahead",
                    ss.get("channelIntact") is True and same(ss, "nextCall", "myPgid"),
                    {"drained": ss.get("drained"), "nextCall": ss.get("nextCall"),
                     "myPgid": ss.get("myPgid")})
    # And the kernel's own account: EXACTLY ONE call was answered by its own side effect. An exact
    # count rather than a bound, so the counter cannot absorb a genuine double reply elsewhere.
    env.expect("exactly one call was answered by its own side effect",
               ss.get("answeredDuringCall"), 1)
    # THE PROGRAM FETCH'S DEADLINE DID NOT FIRE. It exists so a stalled load fails `spawn` rather
    # than hanging it (constraint 155), and a healthy run must never reach it — a non-zero count
    # means the bound has become the normal path, which is a different system from the one every
    # other expectation here was measured against.
    env.expect_that("the program loader never reached its deadline",
                    ss.get("programFetchTimeouts") == 0 and ss.get("programFetchRetries") == 0,
                    {"timeouts": ss.get("programFetchTimeouts"),
                     "retries": ss.get("programFetchRetries")})

    # ---- a negative timeout is INFINITE, and a refused `dup` leaks nothing ---------------
    ep = ev("empty_poll")
    env.expect_that("empty_poll ok", section_ok("empty_poll"), ep)
    # `poll(NULL, 0, -1)` is POSIX's "block until a signal". It answered 0 immediately, which is a
    # busy-wait where the caller asked to park. Asserted as the stage still being parked IN `poll`
    # when the orchestrator looks — not merely alive, which is true of every non-zombie.
    env.expect_that("poll over an empty set with no timeout blocks",
                    ep.get("parkedInEmptyPoll") is True and same(ep, "parkedIn", "SYS_poll"),
                    {"parkedIn": ep.get("parkedIn"), "why": ep.get("parkedWhy")})
    env.expect_that("and only a signal ends it",
                    ep.get("endedBySignal") is True,
                    {"child": ep.get("child"), "SIGINT": ep.get("SIGINT")})

    fl = ev("fd_limit")
    env.expect_that("fd_limit ok", section_ok("fd_limit"), fl)
    # Without this the refused dups never happened, so the clause below would assert nothing.
    env.expect_that("the fd table really reached its ceiling",
                    fl.get("tableFilled") is True and same(fl, "refusedErrno", "EMFILE"),
                    {"duped": fl.get("duped"), "refusedErrno": fl.get("refusedErrno"),
                     "EMFILE": fl.get("EMFILE")})
    # `dup` raised the description's refcount BEFORE asking for an fd, so every refusal left it
    # one high and the kind's `close` op — which fires only when the last reference goes — never
    # fired. A pipe whose writer count never drops leaves its reader on an EOF that cannot
    # arrive: constraint 92's deadlock reached through -EMFILE, with no error anywhere.
    # ASKED THROUGH `poll` so the failure REPORTS: with a leaked reference the reader sees
    # nothing, and a `read` would park forever — ending as a BROKEN check with no expectations,
    # indistinguishable from a harness fault. A check has to be able to fail, not wedge.
    env.expect_that("a refused dup leaks no reference, so the reader sees EOF",
                    fl.get("eofAfterRefusedDups") is True and fl.get("pollResult") == 1
                    and fl.get("revents") is not None
                    and (fl["revents"] & fl.get("POLLIN", 0)) != 0,
                    {"pollResult": fl.get("pollResult"), "revents": fl.get("revents"),
                     "POLLIN": fl.get("POLLIN")})
    env.expect("and the read that follows returns 0", fl.get("readResult"), 0)

    tw = ev("teardown_wake")
    env.expect_that("teardown_wake ok", section_ok("teardown_wake"), tw)
    env.expect_that("a process parked in poll with no timeout stays parked",
                    tw.get("parkedInPoll") is True and same(tw, "parkedIn", "SYS_poll"),
                    {"parkedIn": tw.get("parkedIn"), "why": tw.get("parkedWhy")})
    # The wake is hooked on `reply` so no pollable kind can forget it, and teardown is the one
    # path that moves readiness without replying: its only `reply` runs BEFORE the fd sweep that
    # drops the dying process's pipe `writers` to 0. The poller waited forever.
    env.expect_that("a dying writer's fd sweep wakes a peer parked in poll",
                    tw.get("wokenByTeardown") is True,
                    {"wokeRounds": tw.get("wokeRounds"), "stateAfter": tw.get("stateAfter")})
    # Woke with the RIGHT answer, not merely woke: the stage exits 0 only if revents carried
    # POLLIN, which is what a pipe with no writer left must report.
    env.expect("and the woken poll reported the pipe readable", tw.get("pollerVerdict"), 0)

    ol = ev("open_leak")
    env.expect_that("open_leak ok", section_ok("open_leak"), ol)
    env.expect_that("an open with no fd left is refused with EMFILE",
                    ol.get("openRefused") is True and same(ol, "refusedOpenErrno", "EMFILE"),
                    {"refusedOpenErrno": ol.get("refusedOpenErrno"), "EMFILE": ol.get("EMFILE")})
    # `createSyncAccessHandle` is an exclusive lock per file, so a handle the refused open kept
    # made this one file unopenable by any process for the lifetime of the page — a retryable
    # errno turned into permanent loss of one file.
    env.expect_that("and keeps no sync access handle, so the file reopens",
                    ol.get("reopened") is True and ol.get("text") == "hello",
                    {"reopenErrno": ol.get("reopenErrno"), "bytes": ol.get("bytes"),
                     "text": ol.get("text")})

    # ---- poll, both halves ---------------------------------------------------------------
    pr = ev("poll_ready")
    env.expect_that("poll_ready ok", section_ok("poll_ready"), pr)
    env.expect_that("poll reports an idle set as nothing ready", pr.get("idleReady") == 0, pr)
    env.expect_that("poll reports a ready pipe and a ready terminal",
                    pr.get("pipeReady") == 1 and pr.get("ttyReady") == 1
                    and pr.get("pipeQuietAfterDrain") is True,
                    {"pipe": pr.get("pipeRevents"), "tty": pr.get("ttyRevents"),
                     "quietAfterDrain": pr.get("pipeQuietAfterDrain")})
    env.expect_that("poll reports a closed fd as POLLNVAL",
                    same(pr, "badRevents", "POLLNVAL"),
                    {"got": pr.get("badRevents"), "POLLNVAL": pr.get("POLLNVAL")})

    pw = ev("poll_wait")
    env.expect_that("poll_wait ok", section_ok("poll_wait"), pw)
    # The stage's OWN account, read off the pty, plus its exit code. Asserting on what it saw
    # rather than only that it finished.
    env.expect_that("a process parked in poll over two fds was woken by one",
                    pw.get("parkedInPoll") is True and pw.get("wokeOnPipeOnly") is True
                    and pw.get("stageVerdict") == 0,
                    {"said": pw.get("stageSaid"), "exit": pw.get("stageVerdict"),
                     "parked": pw.get("parkedInPoll")})

    fg = ev("fg_pgrp")
    env.expect_that("fg_pgrp ok", section_ok("fg_pgrp"), fg)
    env.expect_that("the foreground group moves, and a group that does not exist is refused",
                    fg.get("initialIsTheStage") is True and fg.get("bogusRefused") is True
                    and fg.get("bogusErrno") == fg.get("ESRCH")
                    and fg.get("movedToMine") is True and fg.get("movedBack") is True, fg)

    env.expect("verdict is ok", got["verdict"], "ok")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m4b.html", env.served_matches_disk(env.document),
                    "the m4b.html served does not match www/m4b.html on disk")
