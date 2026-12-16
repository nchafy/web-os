"""The m3 check, split out of check.py, which imports this module at its bottom."""

from check import (
    Control, Env, M3_DOCUMENT, M3_FILL, M3_LABELS, M3_READY, M3_SHAPE, READ_M3, Root, check,
)


#: Gate I5's instrument. A Check that is never registered and never run: status() reads nothing
#: from it but the Result's outcome, and building one here is what lets I5 ask about a FAIL
#: without needing a phase that produced one.

@check(
    name="m3",
    milestone="m3",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.PROC_CACHE, Control.USR_404,
              Control.TRACE_TINY, Control.NO_CROSS_MOUNT),
    labels=M3_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M3_DOCUMENT + "?fill=" + str(M3_FILL),
    ready_expr=M3_READY,
    ready_what="globalThis.M3.state reaching done, aborted or error (www/m3.html)",
    # The headline run is 2.7 s measured. The bound is generous against a shared browser and is
    # still a BOUND: the proof waits on a ~2.2 s terminate quarantine and polls for it, so a
    # kernel that never freed the slot must end as a BROKEN check with a reason rather than a
    # suite that never returns.
    ready_timeout=180.0,
    refusal_expr="globalThis.M3 && globalThis.M3.state",
    refusal_want="aborted",
    note="eleven sections: the mount table and its device numbers; proof 1 as three sections — the "
         "listing, the killed pid's directory going, and the four per-pid files; proof 2 as the "
         "provider capability probe plus the /usr mount that depends on it; proof 3 as the known "
         "syscall sequence and the dropped-record counter; then the table and the read-only rule "
         "observed from USERLAND through stat and through every mutation in turn; and `crossmount`, "
         "a SYMLINK WHOSE TARGET IS ON ANOTHER MOUNT (constraint 329) — the listing a reader was "
         "shown ENOENT for, the device number that says a crossing happened, the read-only mount "
         "still refusing through the link, and a cycle built out of two one-hop crossings ending "
         "in ELOOP rather than a hang. Every "
         "assertion is taken from inside a process worker through real syscalls — reading the "
         "generators on the kernel's own thread would prove they work and nothing about whether "
         "a process can reach them. "
         "negative controls, one per proof: --negative proc-cache serves a cached /proc listing "
         "and the killed pid must linger; --negative usr-404 points the provider manifest at a "
         "missing object and the MOUNT must fail rather than serve an empty /usr; --negative "
         "trace-tiny builds the ring at 64 KiB and the dropped counter must go non-zero WHILE "
         "STAYING VISIBLE, which is why the 'counter is displayed' label is held and not failed; "
         "--negative no-cross-mount serves `src/fs/vfs.mjs` with its pre-329 absolute-target "
         "branch back, so a link to another mount answers ENOENT again and the five crossmount "
         "labels fall while every in-tree path holds. "
         "--negative no-isolation must come out BROKEN: the kernel's SAB does not exist there, so "
         "nothing is mounted and no proof can be taken.",
)
def check_m3(env: Env) -> None:
    got = env.read(READ_M3, M3_SHAPE)

    if got["state"] == "error":
        env.unmeasurable(
            "www/m3.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured." % (got["why"] or "no reason given"))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m3.html aborted: %s. The kernel's SAB is not constructible without cross-origin "
            "isolation, so there is no mount table and no proof to take."
            % (got["why"] or "no reason given"))
    if got["state"] != "done":
        env.unmeasurable("www/m3.html never reached a terminal state (state=%r)" % got["state"])

    # Anti-vacuity FIRST, as every check here does: a page that produced no section must record
    # failing expectations rather than pass on an absent object.
    sections = ("mount_table", "proc_list", "proc_vanish", "proc_files", "provider_probe",
                "usr_mount", "trace_seq", "trace_dropped", "devices", "readonly", "tmpfs",
                "crossmount", "regress")
    env.expect_that(
        "cell reported",
        all(got[name] is not None for name in sections),
        "sections absent: %s" % ", ".join(n for n in sections if got[n] is None))

    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    env.expect_that("the kernel raised no error", not got["errors"],
                    "kernel errors: %s" % "; ".join(got["errors"][:4]))

    def ev(name):
        """One section's evidence, or an empty mapping.

        A section the page never produced has already failed `cell reported`; returning {} here
        means its clause labels record a failure too rather than raising and losing the rest of
        the inventory, which `run_one` would report as a label-set mismatch.
        """
        row = got[name]
        return (row or {}).get("evidence") or {}

    def section_ok(name):
        row = got[name]
        return bool(row and row.get("ok"))

    # ---- the mount table ----------------------------------------------------------------
    mt = ev("mount_table")
    env.expect_that("mount_table ok", section_ok("mount_table"), mt)
    paths = mt.get("paths") or []
    env.expect_that("the table has a root, /proc and /dev",
                    all(x in paths for x in ("/", "/proc", "/dev")), paths)
    env.expect_that("every mount reports a distinct non-zero device",
                    mt.get("devsDistinct") is True and mt.get("anyZeroDev") is False, mt)
    env.expect_that("only the OPFS root is durable",
                    mt.get("rootDurable") is True and mt.get("procDurable") is False, mt)

    # ---- PROOF 1 -----------------------------------------------------------------------
    pl = ev("proc_list")
    env.expect_that("proc_list ok", section_ok("proc_list"), pl)
    pids = pl.get("pids") or []
    env.expect_that("proc_list enumerates the live pids",
                    pl.get("reader") in pids and pl.get("victim") in pids, pl)
    env.expect_that("proc_list shows the reading process itself", pl.get("sawSelf") is True, pl)
    env.expect_that("proc_list reports every pid as a directory",
                    pl.get("allPidsAreDirs") is True, pl)

    pv = ev("proc_vanish")
    env.expect_that("proc_vanish ok", section_ok("proc_vanish"), pv)
    env.expect_that("proc_vanish the killed pid left the listing",
                    pv.get("stillListed") is False,
                    "pid %s, polled %s time(s), live %s"
                    % (pv.get("victim"), pv.get("polls"), pv.get("livePids")))
    env.expect_that("proc_vanish stat refuses with ENOENT",
                    pv.get("statRefusedENOENT") is True, pv.get("statErrno"))
    env.expect_that("proc_vanish open refuses with ENOENT",
                    pv.get("openRefusedENOENT") is True, pv.get("openErrno"))
    env.expect_that("proc_vanish the survivor is still listed",
                    pv.get("readerStillListed") is True, pv)

    pf = ev("proc_files")
    env.expect_that("proc_files ok", section_ok("proc_files"), pf)
    env.expect_that("proc_files status reports the pid",
                    pf.get("statusPid") == (pl.get("reader")), pf.get("statusPid"))
    env.expect("proc_files status reports the state", pf.get("state"), "running")
    env.expect_that("proc_files cmdline is NUL-terminated",
                    isinstance(pf.get("cmdline"), str) and pf["cmdline"].endswith("\x00"),
                    pf.get("cmdline"))
    env.expect("proc_files cwd is readable", pf.get("cwd"), "/")
    env.expect_that("proc_files the fd directory lists the open fds",
                    bool(pf.get("fds")), pf.get("fds"))
    # The volatile-size contract, both halves. A published size would be stale by the time the
    # caller read it, so the path call publishes none; the fd call holds a snapshot and reports
    # its exact length.
    env.expect_that("proc_files a volatile file publishes no size",
                    pf.get("statPublishesNoSize") is True
                    and pf.get("readIsNonEmpty") is True,
                    {"statSize": pf.get("statSize"), "readBytes": pf.get("readBytes")})
    env.expect_that("proc_files fstat reports the snapshot length",
                    pf.get("fstatMatchesRead") is True,
                    {"fstatSize": pf.get("fstatSize"), "fdReadBytes": pf.get("fdReadBytes")})

    # ---- PROOF 2 -----------------------------------------------------------------------
    pp = ev("provider_probe")
    env.expect_that("provider_probe ok", section_ok("provider_probe"), pp)
    env.expect_that("provider_probe a ranged GET returns the exact byte count",
                    pp.get("exactByteCount") is True, pp.get("local"))
    env.expect_that("provider_probe Content-Range is present",
                    pp.get("contentRangePresent") is True, pp.get("local"))
    env.expect_that("provider_probe a missing object is refused",
                    pp.get("missingObjectRefused") is True, pp.get("missingObjectWhy"))
    # WHICH refusal, not just that one happened. `providers.mjs` separates a bad status from an
    # unreachable host on purpose — a 404 and a dead network are different problems and the
    # browser withholds the reason for the second — so a probe that reported "unreachable" for a
    # present server would be the wrong diagnosis passing as the right one.
    #
    # The 404 itself needs no claiming here: it is declared in ALLOWED_404, which is what adds it
    # to the run's forgiven-console list. An earlier version asserted a console error had arrived
    # and was brittle for a reason worth recording — a 404 is a SUCCESSFUL fetch at the network
    # level, `fetch` resolves with status 404, and Chrome does not reliably log anything.
    env.expect("provider_probe the missing object is refused as a bad status",
               pp.get("missingObjectWhy"), "bad-status")

    um = ev("usr_mount")
    env.expect_that("usr_mount ok", section_ok("usr_mount"), um)
    env.expect_that("usr_mount /usr is in the mount table", um.get("mounted") is True,
                    {"mounted": um.get("mounted"), "code": um.get("refusalCode"),
                     "why": um.get("refusalWhy")})
    usr = um.get("usr") or {}
    env.expect_that("usr_mount every manifest entry was read",
                    usr.get("ok") is True and (usr.get("bytes") or 0) > 0, usr)

    # ---- PROOF 3 -----------------------------------------------------------------------
    ts = ev("trace_seq")
    env.expect_that("trace_seq ok", section_ok("trace_seq"), ts)
    env.expect_that("trace_seq the known sequence is in the trace",
                    ts.get("sequenceFound") is True,
                    {"at": ts.get("sequenceFoundAt"), "tail": ts.get("tail")})
    env.expect_that("trace_seq entry and exit are both recorded",
                    ts.get("sawEnterAndExit") is True, ts.get("tail"))
    env.expect_that("trace_seq the record sequence is monotonic",
                    ts.get("seqMonotonic") is True, ts)

    td = ev("trace_dropped")
    env.expect_that("trace_dropped ok", section_ok("trace_dropped"), td)
    # HELD under trace-tiny: the counter must be visible whether or not it is zero.
    env.expect_that("trace_dropped the counter is displayed",
                    td.get("droppedDisplayed") is True, td)
    env.expect_that("trace_dropped the ring dropped nothing", td.get("dropped") == 0,
                    {"dropped": td.get("dropped"), "written": td.get("written"),
                     "capacity": td.get("capacity")})
    env.expect_that("trace_dropped the ring meets the 16 MiB floor",
                    (td.get("bytes") or 0) >= 16 * 1024 * 1024
                    and td.get("undersized") is False,
                    {"bytes": td.get("bytes"), "undersized": td.get("undersized")})

    # ---- the table and the read-only rule, from userland --------------------------------
    dv = ev("devices")
    env.expect_that("devices ok", section_ok("devices"), dv)
    env.expect_that("devices stat reports three distinct devices",
                    dv.get("distinctDevices") == 3 and dv.get("anyZeroDevice") is False,
                    dv.get("statDevs"))

    ro = ev("readonly")
    env.expect_that("readonly ok", section_ok("readonly"), ro)
    env.expect_that("readonly every mutation on /proc is refused",
                    ro.get("allRefused") is True, ro.get("rows"))
    env.expect_that("readonly every refusal is EROFS", ro.get("allEROFS") is True,
                    {"errnos": ro.get("errnos"), "EROFS": ro.get("EROFS")})

    tm = ev("tmpfs")
    env.expect_that("tmpfs ok", section_ok("tmpfs"), tm.get("failed"))
    env.expect_that("tmpfs /tmp is mounted writable and not durable",
                    tm.get("mounted") is True and tm.get("writable") is True
                    and tm.get("notDurable") is True, tm)
    # Per-call, so a failure names the syscall. A single "it worked" would pass for a tmpfs that
    # wrote correctly and forgot a chmod.
    env.expect_that("tmpfs every call succeeded",
                    not (tm.get("failed") or []),
                    {"failed": tm.get("failed"), "calls": tm.get("calls")})

    # ---- a symlink whose target is on another mount (constraint 329) ---------------------
    # THE CLAUSE A READER WOULD FEEL IS THE LISTING. The defect was found by looking at a desktop:
    # a shortcut to `/usr/bin` was a symlink, `ls /usr/bin` listed, and `ls` through the link
    # answered ENOENT with every registered check green. So the listing is asserted BY NAME, and
    # separately from the per-call sweep: "the section passed" would hold for a resolver that
    # crossed and refused everything, and a names set cannot.
    xm = ev("crossmount")
    env.expect_that("crossmount ok", section_ok("crossmount"), xm.get("failed"))
    env.expect_that("crossmount every call succeeded",
                    not (xm.get("failed") or []),
                    {"failed": xm.get("failed"), "calls": xm.get("calls")})
    env.expect_that("crossmount ls through a link lists the target",
                    set(["trace", "null"]) <= set(xm.get("listedThroughLink") or []),
                    {"listed": xm.get("listedThroughLink")})
    # THE CROSSING AS A NUMBER, and the one reading a resolver that merely found something cannot
    # produce: st_dev is the mount table's own, so the target's device must be the target mount's
    # and NOT the device the link lives on.
    env.expect_that("crossmount the resolved target is on the TARGET's device",
                    xm.get("crossedDevice") is True,
                    {"linkLivesOn": xm.get("devLinkLivesOn"), "resolvedTo": xm.get("devResolvedTo"),
                     "targetDirect": xm.get("devOfTargetDirect")})
    # The reported gesture, against the mount it was reported on. `?usr_404` takes this one away
    # and nothing else here, which is why it is its own label.
    env.expect_that("crossmount ls through a link into /usr/bin lists its programs",
                    set(["ls", "cat"]) <= set(xm.get("binListedThroughLink") or []),
                    {"listed": xm.get("binListedThroughLink")})

    rg = ev("regress")
    env.expect_that("regress ok", section_ok("regress"), rg.get("failed"))
    # Named, so a reopened defect says WHICH. These are the three uncaught-throw paths an
    # unprivileged process could reach, the append bug, and the dotdot semantics.
    env.expect_that("regress no finding reopened",
                    not (rg.get("failed") or []),
                    {"failed": rg.get("failed"), "calls": rg.get("calls")})

    env.expect("verdict is ok", got["verdict"], "ok")

    # The wire, as every check here ends: the document's own headers and a byte-for-byte witness
    # that the page served is the page on disk.
    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m3.html", env.served_matches_disk(env.document),
                    "the m3.html served does not match www/m3.html on disk")
