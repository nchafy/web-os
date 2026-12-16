"""The m5 check, split out of check.py, which imports this module at its bottom."""

from check import (
    Control, Env, M5_DOCUMENT, M5_LABELS, M5_READY, M5_SHAPE, READ_M5, Root, check,
)


@check(
    name="m5",
    milestone="m5",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.SPAWN_SELF,
              Control.NO_MOUNTPOINTS),
    labels=M5_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M5_DOCUMENT,
    ready_expr=M5_READY,
    ready_what="globalThis.M5.state reaching done, aborted or error (www/m5.html)",
    # 9.7 s measured for the headline run over nine fresh kernels, each of which mounts /usr (15
    # objects) and /bench (3) over the local provider before a process exists. It was 38 s until
    # `p_exec` stopped draining a pipe a backgrounded `sleep 30` was holding open — 30.9 s of
    # waiting for a process it was about to kill (constraint 185). The bound is generous and is
    # still a BOUND: a deadlocked pipeline raises no error anywhere - a parked
    # reader and a parked writer are both legitimate states - so a shell that stopped must end as
    # a BROKEN check carrying the kernel's park and refcount state, which www/m5.html attaches to
    # its own timeout, rather than as a suite that never returns.
    ready_timeout=300.0,
    refusal_expr="globalThis.M5 && globalThis.M5.state",
    refusal_want="aborted",
    note="eight sections over nine fresh kernels. The headline is MILESTONES.md M5's own proof - "
         "`ls /usr/bin | grep c | wc -l` correct through three real processes, then `sleep 60 &`, "
         "`ps`, `kill %1`. THE EXPECTED COUNT IS NOT WRITTEN DOWN: the orchestrator lists "
         "/usr/bin through syscalls and works it out, so the two routes to the same number are an "
         "independent listing and three processes talking over two pipes. 'Three real processes' "
         "is read out of /dev/trace, the kernel's own record of which pid issued which syscall, "
         "rather than inferred from the answer being right.\n"
         "M5 ALSO CLOSED A HOLE IT DID NOT SET OUT TO. `SYS_spawn` used to hand its caller's path "
         "to `fetch`, so a process could name any origin and have the kernel evaluate the reply "
         "as a program (constraint 123). Programs now come out of the filesystem, and the "
         "`no_url` section asserts every spelling that used to work is refused BY THE MOUNT "
         "TABLE - including `/src/bin/true.mjs`, which is a real file on the server and is not in "
         "this system's filesystem, so a kernel that still reached the network would spawn that "
         "one and nothing else.\n"
         "negative control: --negative spawn-self makes `spawn` answer the caller's own pid and "
         "create nothing. The pipeline, the job control, the redirection and the terminal's typed "
         "line must fail; the builtins, the refusals and the URL refusals must HOLD, which is why "
         "those sections are written to spawn nothing at all. --negative no-isolation must come "
         "out BROKEN: no SAB, so no kernel and nothing to load a shell into.",
)
def check_m5(env: Env) -> None:
    got = env.read(READ_M5, M5_SHAPE)

    if got["state"] == "error":
        env.unmeasurable(
            "www/m5.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured." % (got["why"] or "no reason given"))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m5.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no process exists and there is nothing to load a shell into."
            % (got["why"] or "no reason given"))
    if got["state"] != "done":
        env.unmeasurable("www/m5.html never reached a terminal state (state=%r)" % got["state"])

    sections = ("pipeline", "jobs", "redirect", "builtins", "exec", "refusals", "tty", "no_url",
                "endless")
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

    # ---- the mounts the ten programs live on ---------------------------------------------
    mounts = got["mounts"] or {}
    usr = mounts.get("usr") or {}
    bench = mounts.get("bench") or {}
    env.expect_that(
        "the mounts the programs live on are there",
        bool(usr.get("ok")) and (usr.get("entries") or 0) >= 11
        and bool(bench.get("ok")) and "/usr" in (mounts.get("rows") or []),
        {"rows": mounts.get("rows"), "usr": usr, "bench": bench})
    # ---- AND EVERY MOUNTPOINT IS A DIRECTORY ON THE VOLUME BENEATH IT ------------------
    #
    # REPORTED BY A READER WHO TYPED `ls /` AND GOT NOTHING. The mount table resolves by longest
    # component prefix, so `/usr` worked without existing anywhere - and the volume underneath had
    # no entry for it, so the root listing was EMPTY and `cd /usr/..` answered ENOENT on a `/usr`
    # that every other path call could reach. Both symptoms are one cause (constraint 238).
    #
    # THE SET IS NAMED, not counted: a count passes while the one mountpoint a reader cd's into is
    # the missing one.
    points = {row.get("path"): row for row in (mounts.get("mountpoints") or [])}
    env.expect_that(
        "every mountpoint exists as a directory on the volume beneath it",
        set(points) >= {"/proc", "/dev", "/tmp", "/usr", "/etc", "/bench"}
        and not [r for r in points.values() if r.get("why")],
        {"mountpoints": mounts.get("mountpoints")})
    # THE EXEC LOADER HAS NO `fetches` FIELD because src/kernel/exec.mjs contains no fetch to
    # count. What is asserted here is the state the counters are in on a kernel that has just
    # booted and run nothing: a loader that had been to the network for a process would have to
    # have loaded an image to do it.
    exec_stats = mounts.get("exec") or {}
    env.expect_that(
        "no program crossed the wire for a process",
        exec_stats.get("loads") == 0 and exec_stats.get("images") == 0
        and "fetches" not in exec_stats,
        exec_stats)

    # ---- PROOF: `ls /usr/bin | grep c | wc -l` through three real processes ---------------
    pl = ev("pipeline")
    env.expect_that("pipeline ok", section_ok("pipeline"), pl)
    # THE TWO NUMBERS MUST AGREE AND NEITHER MAY BE ABSENT. `pl.get(a) == pl.get(b)` is True when
    # both are missing, which is a clause that passes against a page that published neither.
    env.expect_that(
        "`ls /usr/bin | grep c | wc -l` printed the count this check worked out for itself",
        pl.get("printed") is not None and pl.get("expected") is not None
        and pl["printed"] == pl["expected"] and pl["expected"] > 0,
        {"printed": pl.get("printed"), "expected": pl.get("expected"), "raw": pl.get("raw")})
    # THE CLAUSE THE CONTROL MOVES: the kernel's own record of how many processes did it.
    env.expect_that("and the trace shows four or more distinct pids doing it",
                    pl.get("sawAtLeastFourPids") is True,
                    {"distinct": pl.get("distinctPidsInTrace")})
    env.expect_that("a two-stage pipeline counts every name",
                    pl.get("twoStageMatchesAll") is True,
                    {"twoStage": pl.get("twoStage"), "allNames": pl.get("allNames"),
                     "unpipedLines": pl.get("unpipedLines")})

    # ---- PROOF: `sleep 60 &`, `ps`, `kill %1` --------------------------------------------
    jb = ev("jobs")
    env.expect_that("jobs ok", section_ok("jobs"), jb)
    env.expect_that("ps listed the backgrounded sleep by pid",
                    jb.get("psSawSleeper") is True and (jb.get("sleeperPid") or 0) > 0,
                    {"sleeperPid": jb.get("sleeperPid"), "output": jb.get("output")})
    env.expect_that("and listed the shell that started it", jb.get("psSawShell") is True,
                    {"shellPid": jb.get("shellPid"), "output": jb.get("output")})
    # The argv came out of /proc/<pid>/cmdline, so this is also a proof that argv reached the
    # process table rather than that `ps` printed its own operand back.
    env.expect_that("ps printed the argv the job was given",
                    jb.get("psCommand") == "sleep 60", jb.get("psCommand"))
    env.expect_that("kill %1 resolved a job spec and the job died of SIGTERM",
                    jb.get("jobsReportedKilled") is True,
                    {"SIGTERM": jb.get("SIGTERM"), "output": jb.get("output")})

    # ---- the row-wise sections ------------------------------------------------------------
    # Each is a table of rows the orchestrator scored, and the clause names the failures rather
    # than reporting "the section failed": a redirection bug and a builtin bug must not read the
    # same in the report.
    for name, label in (
        ("redirect", "every redirection row held"),
        ("builtins", "every builtin row held"),
        ("exec", "every exec row held"),
        ("refusals", "every refusal row held"),
    ):
        row = ev(name)
        env.expect_that("%s ok" % name, section_ok(name), row)
        env.expect_that(label, not (row.get("failed") or []),
                        {"failed": row.get("failed"), "rows": len(row.get("rows") or [])})

    # ---- PROOF: the shell interactive on a real pty --------------------------------------
    tt = ev("tty")
    env.expect_that("tty ok", section_ok("tty"), tt)
    env.expect_that("the shell painted a prompt on the terminal",
                    tt.get("sawPrompt") is True and tt.get("parkedInRead") is True,
                    {"banner": tt.get("banner"), "parkedWhy": tt.get("parkedWhy")})
    env.expect_that("a typed line was echoed by the discipline and run by the shell",
                    tt.get("echoedTheLine") is True and tt.get("ranTheLine") is True,
                    {"echoed": tt.get("echoed")})
    # A SHELL MUST NOT DIE OF THE KEYSTROKE IT FORWARDS. Both halves: it survived, and it prompted
    # again — the second is what shows the pending-bit interruption of the NEXT call is handled
    # (constraint 131), and without it the shell was alive and silent.
    env.expect_that("the shell survived Ctrl-C and prompted again",
                    tt.get("survivedCtrlC") is True and tt.get("promptAfterCtrlC") is True,
                    {"afterIntr": tt.get("afterIntr"), "child": tt.get("child")})
    env.expect_that("and ended the session on Ctrl-D", tt.get("exitedOnCtrlD") is True,
                    tt.get("child"))

    # ---- PROOF: a process cannot make the kernel fetch a URL (constraint 123) -------------
    nu = ev("no_url")
    env.expect_that("no_url ok", section_ok("no_url"), nu)
    env.expect_that("every URL spelling was refused by the filesystem",
                    nu.get("allLookupFailures") is True and not (nu.get("spawned") or []),
                    {"spawned": nu.get("spawned"), "rows": nu.get("rows")})
    # THE OTHER HALF OF CONSTRAINT 123. The first version of this section only checked the PATH
    # given to `spawn`; a program's own `import` naming a host had the child's module loader fetch
    # and evaluate remote code while the kernel's own accounting stayed at zero loads.
    env.expect_that("and every import naming a host was refused by the linker",
                    not (nu.get("importFailures") or []),
                    {"failed": nu.get("importFailures"), "rows": nu.get("imports")})
    # THE POSITIVE CONTROL, named separately: a loader that refused everything would satisfy the
    # clause above and run no programs at all.
    env.expect_that("while the one allowlisted specifier still loads",
                    nu.get("allowedStillRuns") is True,
                    {"imports": nu.get("imports")})

    # ---- PROOF: `yes | head -1` terminates -----------------------------------------------
    en = ev("endless")
    env.expect_that("endless ok", section_ok("endless"), en)
    # THE PROOF IS THAT IT ANSWERED AT ALL. `head` exits after one line, the pipe loses its
    # reader, and `yes` must die of SIGPIPE — if it did not, these calls would take the harness's
    # timeout instead of a value. The count through three stages is the second half.
    env.expect_that("`yes | head -1` terminated and printed one line",
                    en.get("oneLine") == "y\n" and en.get("counted") == "5",
                    {"oneLine": en.get("oneLine"), "counted": en.get("counted"),
                     "threeLines": en.get("threeLines")})

    env.expect("verdict is ok", got["verdict"], "ok")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m5.html", env.served_matches_disk(env.document),
                    "the m5.html served does not match www/m5.html on disk")
