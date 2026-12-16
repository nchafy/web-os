"""The m7 check, split out of check.py, which imports this module at its bottom."""

from check import (
    Control, Env, M7_DOCUMENT, M7_DONE, M7_LABELS, M7_READY, M7_SHAPE, READ_M7, Root, check,
)


@check(
    name="m7",
    milestone="m7",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.WIN_FIRST_FD, Control.NO_CASCADE),
    labels=M7_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M7_DOCUMENT,
    ready_expr=M7_READY,
    ready_what="globalThis.M7 reaching done/aborted/error, or phase 'await-keys' (www/m7.html)",
    # 17 s measured over five fresh kernels, whose longest waits are the detector's own second
    # threshold at 5 s and its drain. The bound is generous and is still a BOUND, for the reason
    # M5's is: a window nobody reads raises no error anywhere - a parked `poll` is a legitimate
    # state - so a program that wedged must end as a BROKEN check carrying the kernel's park and
    # window state, which www/m7.html attaches to its own timeouts, rather than as a suite that
    # never returns.
    ready_timeout=300.0,
    refusal_expr="globalThis.M7 && globalThis.M7.state",
    refusal_want="aborted",
    note="A WINDOW IS A FILE DESCRIPTION. `win_create` returns an fd, the window's events are "
         "that fd's readable set, and `poll()` is the single wait primitive over it "
         "(constraint 42). M4a's `/dev/console` is GONE: it was one window, created by the page "
         "before any process existed, and a process with two windows could not have been woken "
         "by both.\n"
         "THE HEADLINE IS A PROGRAM YOU CAN RUN. `bench/m7-win/poller.mjs` opens two windows and "
         "a pipe, spawns a child to write the pipe, and polls all three - reporting which fd woke "
         "it and what arrived there. Its first exit condition was VACUOUS and the browser found "
         "it: the page reports each frame's geometry the instant it builds it, so both windows "
         "had a WEV_RESIZE queued before anything was typed and all three fds were ready on the "
         "first poll. It now runs until each window has delivered a KEY and the pipe has "
         "delivered bytes or end of input.\n"
         "THE KEYS INTO WINDOW A ARE REAL. The page announces `phase: await-keys` and stops; this "
         "check focuses the first terminal and presses them through `Input.dispatchKeyEvent`, so "
         "the widget receives `isTrusted` events. Window B's key is synthesised, because what "
         "needs to be real is the trip through the browser's own key translation and window A has "
         "made it.\n"
         "THE CASCADE AND THE OWNER CHAIN are what MILESTONES' ordering correction says M7 owes "
         "M9 and M10: destroying a parent destroys its children, `win_destroy` RETURNS the list "
         "of ids it destroyed, and an owner may name a window in ANOTHER PROCESS - `winopen -O "
         "<winid>` from the shell is that, and the page drives it as two processes.\n"
         "THE DETECTOR MOVED HERE FROM `m4a`, both edges, against `bench/m7-win/wedge.mjs`: a "
         "process that creates a window, stops reading it for nine seconds and then comes back "
         "and drains. M4a's fixture was a window with NO process reading it, which this milestone "
         "makes unreachable.\n"
         "negative control: --negative win-first-fd makes a parked `poll` evaluate only the FIRST "
         "fd of its set - `PLAN.md` §5's own words, 'the two-window case must hang'. Six labels "
         "red and thirty-six intact, including the real keystroke into window A and both edges of "
         "the detector. --negative no-cascade destroys a parent without its children: eleven red, "
         "thirty-one intact, including every poll and `/proc` label. --negative no-isolation must "
         "come out BROKEN: no SAB, so no kernel and no windows.",
)
def check_m7(env: Env) -> None:
    # ---- drive the keys, then wait for the page to finish ---------------------------------
    #
    # `ready_expr` admits `await-keys` as a terminal state precisely so this runs. A page that is
    # aborted or errored never reaches that phase, so this arm is skipped and the read below
    # reports the refusal.
    phase = env.page.evaluate("globalThis.M7 && globalThis.M7.phase")
    state = env.page.evaluate(M7_DONE)
    if not phase and not state:
        env.unmeasurable(
            "www/m7.html satisfied its ready expression and then reported neither a phase nor a "
            "terminal state, so no keystroke was typed and nothing below was measured")
    if phase == "await-keys":
        # THE FIRST TERMINAL IS WINDOW A's, because the page focused it before announcing the
        # phase. Asserted rather than assumed: keys sent to the body would make the page time out
        # waiting for an event and the report would blame the window.
        focused = env.page.evaluate(
            "(() => { const t = document.querySelector('.terminal');"
            " if (!t) return 'no terminal element';"
            " t.focus();"
            " return document.activeElement === t ? '' : 'the terminal refused focus' })()")
        if focused:
            env.unmeasurable("www/m7.html: %s, so no keystroke could reach it" % focused)
        # DECLARED BEFORE THE FIRST KEY. The page cannot otherwise tell this check's keystrokes
        # from a person's - both are `isTrusted` - and M4a reported a hand-driven session as a
        # FAILED one before it had this.
        env.page.evaluate("globalThis.M7.driver = 'check'")
        env.page.type_keys("a")
        env.settle(M7_DONE, timeout=240.0,
                   what="globalThis.M7.state reaching done after the key was typed")

    got = env.read(READ_M7, M7_SHAPE)

    if got["state"] == "error":
        env.unmeasurable(
            "www/m7.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured." % (got["why"] or "no reason given"))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m7.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no process runs and no window is created."
            % (got["why"] or "no reason given"))
    if got["state"] != "done":
        env.unmeasurable("www/m7.html never reached a terminal state (state=%r)" % got["state"])

    sections = ("poll_many", "procwin", "cascade", "crossproc", "close", "health")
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

    def section_ok(name):
        row = got[name]
        return bool(row and row.get("ok"))

    # ---- PROOF 1: two windows and a pipe, in one poll ------------------------------------
    e = ev("poll_many")
    woke = e.get("wokeBy") or {}
    fds = e.get("fds") or []
    kinds = e.get("fdKinds") or []
    env.expect_that("poll ok", section_ok("poll_many"), e)
    env.expect_that("one process created two windows and the page built both frames",
                    len(e.get("created") or []) == 2 and len(fds) == 2,
                    {"created": e.get("created"), "fds": fds, "framesMs": e.get("framesMs")})
    # THE KIND NUMBERS COME FROM THE PAGE, which imported them from `src/abi.mjs`: a kind number
    # written here as well would be one fact in two languages, and the harness cannot import a
    # .mjs. Every other check publishes its errnos and signals the same way.
    cfg = got["cfg"] or {}
    env.expect_that("and it waited on all three fds at once, parked in poll",
                    e.get("parkedInPoll") is True
                    and kinds.count(cfg.get("F_WIN")) == 2
                    and cfg.get("F_PIPE_R") in kinds,
                    {"inflight": e.get("inflight"), "kinds": kinds, "F_WIN": cfg.get("F_WIN"),
                     "F_PIPE_R": cfg.get("F_PIPE_R")})
    env.expect_that("poll woke it for window A", e.get("wokeOnA") is True, {"wokeBy": woke})
    env.expect_that("poll woke it for window B", e.get("wokeOnB") is True, {"wokeBy": woke})
    env.expect_that("poll woke it for the pipe", e.get("wokeOnPipe") is True,
                    {"wokeBy": woke, "pipeFd": e.get("pipeFd")})
    # THE DISCRIMINATING CLAUSE. A poll that reported every fd ready whenever anything happened
    # would satisfy the three above and fail this one.
    env.expect_that("and each key arrived on the fd it was typed into",
                    e.get("keyOnA") is True and e.get("keyOnB") is True,
                    {"keysSeen": e.get("keysSeen"), "fds": fds})
    env.expect_that("the keys into window A were real browser keystrokes",
                    e.get("drivenBy") == "check"
                    and ((e.get("keyCounts") or {}).get("trusted") or 0) > 0,
                    {"drivenBy": e.get("drivenBy"), "keyCounts": e.get("keyCounts")})
    # BECAUSE EVERY FD DELIVERED, not merely "it exited": a program that ran to its own ceiling
    # exits 0 too, and under `--negative win-first-fd` that is exactly what happens.
    env.expect_that("and the program exited because every fd had delivered, not at its ceiling",
                    (e.get("result") or {}).get("exit") == 0
                    and "delivered" in str(e.get("why") or ""),
                    {"why": e.get("why"), "exit": (e.get("result") or {}).get("exit"),
                     "wokeBy": woke})

    # ---- PROOF 2: /proc/<pid>/win --------------------------------------------------------
    pw = ev("procwin")
    wins = pw.get("wins") or []
    names = pw.get("names")
    env.expect_that("procwin ok", section_ok("procwin"), pw)
    env.expect_that("/proc/<pid>/win lists one entry per live window",
                    isinstance(names, list) and sorted(names) == sorted(wins) and len(wins) == 2,
                    {"names": names, "wins": wins})
    env.expect_that("and each file names its window, its process and the fds that reach it",
                    pw.get("fieldsOk") is True,
                    {"files": pw.get("files"), "pid": pw.get("pid")})
    env.expect_that("and a winid nobody owns is ENOENT", pw.get("absent") == "ENOENT",
                    {"absent": pw.get("absent")})
    # THE PID IS PART OF THE PATH'S MEANING. The winid space is global, so a lookup that ignored
    # the pid would make every window readable under every process. The clause requires the other
    # process to be ALIVE at the moment of the read, or an ENOENT about a reaped pid would pass
    # for an ENOENT about a window.
    env.expect_that("and another live process's directory does not carry this window",
                    pw.get("otherAlive") is True and pw.get("foreign") == "ENOENT",
                    {"otherPid": pw.get("otherPid"), "alive": pw.get("otherAlive"),
                     "foreign": pw.get("foreign")})

    # ---- PROOF 3: the destroy cascade ----------------------------------------------------
    c = ev("cascade")
    env.expect_that("cascade ok", section_ok("cascade"), c)
    env.expect_that("destroying an owner destroys its children",
                    c.get("liveAfter") == [] and (c.get("owned") or {}).get("owner")
                    == (c.get("owner") or {}).get("win"),
                    {"owner": c.get("owner"), "owned": c.get("owned"),
                     "liveBefore": c.get("liveBefore"), "liveAfter": c.get("liveAfter"),
                     "rows": c.get("allRows")})
    env.expect_that("and win_destroy reports every id to the caller",
                    len(c.get("reportedList") or []) == 2
                    and (c.get("reportedList") or [None])[0] == (c.get("owner") or {}).get("win"),
                    {"reported": c.get("reportedList"), "cascades": c.get("cascades")})
    env.expect_that("and the page takes every frame down",
                    c.get("framesAtCascade") == 0 and len(c.get("destroyed") or []) == 2,
                    {"frames": c.get("framesAtCascade"), "destroyed": c.get("destroyed"),
                     "goneMs": c.get("goneMs")})
    env.expect_that("and the program exits because its windows went, not at its ceiling",
                    (c.get("result") or {}).get("exit") == 0
                    and (c.get("result") or {}).get("why") == "every window is gone",
                    {"result": c.get("result")})

    # ---- PROOF 4: cross-process ownership ------------------------------------------------
    x = ev("crossproc")
    env.expect_that("crossproc ok", section_ok("crossproc"), x)
    env.expect_that("two processes, and one owns a window parented onto the other's",
                    x.get("differentPids") is True and x.get("childOwner") == x.get("ownerWin"),
                    {"ownerPid": x.get("ownerPid"), "ownerWin": x.get("ownerWin"),
                     "childPid": x.get("childPid"), "childWin": x.get("childWin"),
                     "childOwner": x.get("childOwner")})
    env.expect_that("one win_destroy reports both ids across the process boundary",
                    len(x.get("ownerCascade") or []) == 2,
                    {"cascade": x.get("ownerCascade"), "ownerResult": x.get("ownerResult")})
    # TWO CLAUSES AND NOT ONE, because a single conjunction here went red once in five runs and
    # could not say which half moved (www/m7.html carries the record).
    env.expect_that("and the kernel has no live window left", x.get("liveAfter") == [],
                    {"liveAfter": x.get("liveAfter"), "rows": x.get("allRows")})
    # THE DESTROY NOTICE, not "some event arrived": the child's window was destroyed by another
    # process's call, so the only thing that can tell it is the WEV_DESTROYED record on its own fd.
    env.expect_that("and the other process is told on its own fd",
                    ((x.get("childResult") or {}).get("destroyedSeen") or 0) > 0
                    and (x.get("childResult") or {}).get("exit") == 0,
                    {"childResult": x.get("childResult")})
    env.expect_that("and both frames went", x.get("framesAtCascade") == 0,
                    {"frames": x.get("framesAtCascade"), "goneMs": x.get("goneMs")})

    # ---- PROOF 6: the X button delivers the close request --------------------------------
    #
    # A FIX'S CHECK. `Window.destroy` cleared the event queue before queueing its own notice, and
    # the page posts `win-in [WEV_CLOSE]` and then `win-gone` as two messages, so the close record
    # was wiped before any process could read it. Nothing asserted it until the critic said so.
    cl = ev("close")
    env.expect_that("close ok", section_ok("close"), cl)
    env.expect_that("the X button delivers WEV_CLOSE to the process",
                    (cl.get("closes") or 0) > 0,
                    {"closes": cl.get("closes"), "result": cl.get("result")})
    # AND THE PROGRAM IS WHAT ACTS ON IT, which is M9's change to this contract: the X posts the
    # event and nothing else, so the frame stands until the program calls `win_destroy` — and the
    # ids it reports are what prove it did. The clause that used to be here asserted a
    # WEV_DESTROYED record, which is right only when the PAGE destroys the window; a program that
    # destroys its own is not told, and the cross-process case is where that notice is asserted.
    env.expect_that("and the program is what acts on it, by destroying the window itself",
                    len(cl.get("cascades") or []) == 1
                    and cl.get("win") in ((cl.get("cascades") or [[]])[0] or []),
                    {"cascades": cl.get("cascades"), "win": cl.get("win")})
    env.expect_that("and only then does the frame go",
                    cl.get("framesAfter") == 0 and cl.get("goneMs", -1) >= 0,
                    {"framesAfter": cl.get("framesAfter"), "goneMs": cl.get("goneMs")})

    # ---- PROOF 5: the not-responding detector, both edges ---------------------------------
    h = ev("health")
    env.expect_that("health ok", section_ok("health"), h)
    env.expect_that("the window worked before its process stopped reading",
                    h.get("paintedMs", -1) >= 0, {"paintedMs": h.get("paintedMs")})
    env.expect_that("the caption greys when events go uncollected",
                    h.get("greyMs", -1) >= 0 and " (Not Responding)" in (h.get("caption1") or ""),
                    {"greyMs": h.get("greyMs"), "caption": h.get("caption1"),
                     "transitions": h.get("transitions")})
    # HYSTERESIS, as a clause: the affordance must be ABSENT at the first threshold and present at
    # the second. One threshold doing both jobs would pass a check that only asked "is it there".
    env.expect_that("End Process appears only at the second threshold",
                    h.get("endHiddenAtGrey") is True and h.get("endShown") is True
                    and h.get("endMs", -1) >= 0,
                    {"hiddenAtGrey": h.get("endHiddenAtGrey"), "shown": h.get("endShown"),
                     "endMs": h.get("endMs")})
    # THE CAPTION IS NOT THE ONLY WITNESS. A page that greyed a caption on its own would satisfy
    # the clauses above; these are the kernel's own numbers for that window.
    env.expect_that("and the kernel agrees the queue was waiting",
                    (h.get("pending") or 0) > 0 and (h.get("staleMs") or 0) >= 1000,
                    {"pending": h.get("pending"), "staleMs": h.get("staleMs"),
                     "level": h.get("level")})
    env.expect_that("and the caption clears when the process drains the queue",
                    h.get("clearedMs", -1) >= 0
                    and " (Not Responding)" not in (h.get("caption3") or "x (Not Responding)")
                    and ((h.get("result") or {}).get("drained") or 0) > 0,
                    {"clearedMs": h.get("clearedMs"), "caption": h.get("caption3"),
                     "result": h.get("result")})

    env.expect("verdict is ok", got["verdict"], "ok")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m7.html", env.served_matches_disk(env.document),
                    "the m7.html served does not match www/m7.html on disk")
