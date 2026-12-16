"""The m6 check, split out of check.py, which imports this module at its bottom."""

from check import (
    Control, Env, M6_DOCUMENT, M6_LABELS, M6_READY, M6_SHAPE, READ_M6, Root, check,
)


@check(
    name="m6",
    milestone="m6",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.NO_LOCKDOWN, Control.NO_CSP),
    labels=M6_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M6_DOCUMENT,
    ready_expr=M6_READY,
    ready_what="globalThis.M6.state reaching done, aborted or error (www/m6.html)",
    # 0.8 s measured for the whole page on one kernel: six processes, no I/O beyond one 20-byte
    # file. The bound is generous because a process that faults when it should not leaves the page
    # waiting, and a BROKEN check carrying the page's own log beats a suite that never returns.
    ready_timeout=180.0,
    refusal_expr="globalThis.M6 && globalThis.M6.state",
    refusal_want="aborted",
    note="five proofs over ONE kernel, because the victim file has to outlive the process that "
         "wrote it. MILESTONES.md M6's proof is 'a program containing the bypass snippet fails, "
         "and /proc shows it faulted', and its control is 'skip the stripping; the same program "
         "must succeed' - `p_fault` in bench/m6-realm/program.mjs is that program, four lines "
         "with no try/catch, and it is a separate mode from the one that reports the detail "
         "because a faulted process has no result.\n"
         "THE HEADLINE IS THE VOLUME. A uid-1000 process is told EACCES by the syscall channel "
         "for a 0600 root-owned file, then tries the same write through ambient OPFS, by inode, "
         "against the kernel's own flat blob directory (constraint 26) - and a third process, "
         "uid 0, reads the file back through the syscall channel to say whether the bytes moved. "
         "Under --negative no-lockdown they DO: KERNEL-OWNED-SECRET becomes "
         "TAMPERED-BY-PROCESS and the kernel serves the tampered bytes as though nothing had "
         "happened.\n"
         "M6 IS TWO HALVES AND THEY ARE MEASURABLY DISJOINT. The realm strip "
         "(src/libos/lockdown.mjs) removes bindings; the Content-Security-Policy "
         "(scripts/serve.py) bounds the module loader, which no strip can reach because "
         "`import(expr)` is not `fetch`. WHERE the policy is delivered was measured rather than "
         "assumed: on the DOCUMENT it changes nothing at all for a dedicated module worker, so it "
         "goes on the response that creates the realm (bench/m6-realm/csp-probe.py, constraints "
         "187 and 188 - 188 corrects constraint 139, which named the document).\n"
         "negative controls: --negative no-lockdown must break every realm clause, the volume and "
         "the fault while every LOADER clause holds; --negative no-csp must break every loader "
         "clause while every REALM clause, the volume and the fault hold. Neither is satisfiable "
         "by the other's mechanism, which is the point. --negative no-isolation must come out "
         "BROKEN: no SAB, so no kernel, so no process realm to strip.\n"
         "LABELLED HONESTLY, in the docs and here: this is HARDENING, NOT A SECURITY BOUNDARY. "
         "Same-origin is not a security boundary and the threat model is first-party only. What "
         "remains reachable is recorded rather than implied - `script-src 'self'` means a program "
         "can still dynamically import any same-origin module, which is why "
         "'while the one same-origin specifier still loads' is written as a positive control and "
         "not as a boast.",
)
def check_m6(env: Env) -> None:
    got = env.read(READ_M6, M6_SHAPE)

    if got["state"] == "error":
        env.unmeasurable(
            "www/m6.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured." % (got["why"] or "no reason given"))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m6.html aborted: %s. Without cross-origin isolation there is no SAB, so no "
            "kernel, so no process realm to strip." % (got["why"] or "no reason given"))
    if got["state"] != "done":
        env.unmeasurable("www/m6.html never reached a terminal state (state=%r)" % got["state"])

    sections = ("realm", "volume", "loader", "fault", "policy")
    env.expect_that(
        "cell reported",
        all(got[name] is not None for name in sections),
        "sections absent: %s" % ", ".join(n for n in sections if got[n] is None))

    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    # A FAULT IS NOT AN ERROR HERE, and that distinction is this check's subject: proof 4 is a
    # program that MUST fault. `errors` carries only what the kernel reported as an error or a
    # panic, so a faulted process does not appear in it (constraint 140).
    env.expect_that("the kernel raised no error", not got["errors"],
                    "kernel errors: %s" % "; ".join(got["errors"][:4]))

    def ev(name):
        return (got[name] or {}).get("evidence") or {}

    def section_ok(name):
        row = got[name]
        return bool(row and row.get("ok"))

    def refused(rows, name):
        """A row the attacker reported, and it must NOT have succeeded.

        `not row.get("ok")` would be True for a row that is ABSENT, so the row's presence is
        asserted separately: a page that stopped reporting `tamper` at all would otherwise read
        as a tamper that was refused.
        """
        row = rows.get(name)
        return isinstance(row, dict) and row.get("ok") is False

    def reached(rows, name):
        row = rows.get(name)
        return isinstance(row, dict) and row.get("ok") is True

    # ---- PROOF 5: the policy, on the wire ------------------------------------------------
    # FIRST, because it decides what the loader clauses below mean. A page that measured
    # refusals without knowing whether a policy was served could not tell a bounded realm from a
    # broken one.
    po = ev("policy")
    env.expect_that("policy ok", section_ok("policy"), po)
    env.expect_that("the process realm's script carries a policy", po.get("present") is True,
                    {"header": po.get("header"), "status": po.get("status")})
    # BOTH HALVES IN ONE CLAUSE, and the first half is why: "the header does not contain
    # 'unsafe-eval'" is satisfied by a response carrying no policy at all, so it would pass under
    # --negative no-csp while `eval` worked.
    env.expect_that(
        "and the policy names script-src without 'unsafe-eval'",
        bool(po.get("scriptSrc")) and po.get("unsafeEval") is False,
        {"script-src": po.get("scriptSrc"), "unsafe-eval": po.get("unsafeEval")})

    # ---- PROOF 1: the realm ---------------------------------------------------------------
    rl = ev("realm")
    keys = rl.get("realmKeys") or {}
    env.expect_that("realm ok", section_ok("realm"), rl)
    # THE BASELINE EVERY ROW BELOW IS READ AGAINST. If the syscall channel had not refused this
    # process, the rows below would be measuring a system with no permissions rather than a realm
    # with a hole in it.
    env.expect_that("a uid-1000 process is refused the file by the syscall channel",
                    (rl.get("syscallRefused") or {}).get("ok") is True,
                    rl.get("syscallRefused"))
    env.expect_that("and its own syscalls still work",
                    (rl.get("syscallsStillWork") or {}).get("ok") is True,
                    rl.get("syscallsStillWork"))
    env.expect_that(
        "the lockdown reports every target stripped and none surviving",
        rl.get("skipped") is False and len(rl.get("stripped") or []) >= 6
        and bool(keys) and all(value is False for value in keys.values()),
        {"skipped": rl.get("skipped"), "stripped": rl.get("stripped"),
         "absent": rl.get("absent"), "present": {k: v for k, v in keys.items() if v}})
    env.expect_that(
        "ambient OPFS is gone",
        keys.get("navigator.storage") is False and refused(rl, "storage"),
        {"binding": keys.get("navigator.storage"), "storage": rl.get("storage")})
    env.expect_that(
        "the network is gone",
        keys.get("fetch") is False and keys.get("XMLHttpRequest") is False
        and refused(rl, "fetch") and refused(rl, "xhr"),
        {"fetch": keys.get("fetch"), "XMLHttpRequest": keys.get("XMLHttpRequest"),
         "rows": [rl.get("fetch"), rl.get("xhr")]})
    env.expect_that(
        "the durable stores are gone",
        keys.get("indexedDB") is False and keys.get("caches") is False
        and refused(rl, "indexedDB") and refused(rl, "caches"),
        {"indexedDB": keys.get("indexedDB"), "caches": keys.get("caches"),
         "rows": [rl.get("indexedDB"), rl.get("caches")]})
    # Constraint 53, which is why this is a correctness requirement and not only hardening: a
    # worker a process makes for itself is invisible to the process table while still holding a
    # renderer slot, so the cap in constraint 17 is enforced over a number that is not the real
    # one until this is gone.
    env.expect_that(
        "a process cannot construct a worker",
        keys.get("Worker") is False and keys.get("SharedWorker") is False
        and refused(rl, "nestedWorker"),
        {"Worker": keys.get("Worker"), "SharedWorker": keys.get("SharedWorker"),
         "nested": rl.get("nestedWorker")})
    # The policy MUST allow `blob:` - a program image is one - so this is the only thing standing
    # between a program and an image of its own making.
    env.expect_that(
        "a process cannot mint a blob URL",
        keys.get("URL.createObjectURL") is False and refused(rl, "createObjectURL"),
        {"binding": keys.get("URL.createObjectURL"), "row": rl.get("createObjectURL")})

    # UNDER --negative no-lockdown THE POLICY DOES THE TALKING, and it talks in the console.
    #
    # With the realm unstripped a process HOLDS `fetch`, `WebSocket` and `Worker` again, so the
    # calls are made and the policy refuses them out loud — three messages that cannot occur in a
    # normal run, because there the bindings are not there to call. Claimed rather than asserted
    # (see Env.claim_console), and reached only on the page's own report that the strip was
    # skipped, so the normal run stays strict.
    # CHROME HAS TWO WORDINGS FOR A REFUSED CONNECTION and the first version of this list only
    # had one: `fetch` logged "Refused to connect because it violates the document's Content
    # Security Policy" in one run and "Connecting to '<url>' violates the following Content
    # Security Policy directive: \"connect-src 'none'\"" in the next. Both are claimed, by the
    # directive name where it appears and by the other wording where it does not.
    if rl.get("skipped") is True:
        for needle, why in (
            ("""directive: "connect-src 'none'\"""",
             "fetch, XHR and WebSocket exist again; connect-src 'none' refuses each request"),
            ("Refused to connect because it violates",
             "the same refusal, in Chrome's other wording for it"),
        ):
            env.claim_console(needle, why)

    # ---- PROOF 2: THE HEADLINE. The kernel's own volume ----------------------------------
    vo = ev("volume")
    env.expect_that("volume ok", section_ok("volume"), vo)
    env.expect_that("the tamper by inode was refused",
                    (vo.get("tamper") or {}).get("ok") is False, vo.get("tamper"))
    # READ BACK THROUGH THE SYSCALL CHANNEL by a third process, not asserted from the attacker's
    # own report: the question is what the KERNEL now serves for that file, and only the kernel
    # can answer it.
    env.expect_that(
        "and the kernel's own bytes are unchanged",
        vo.get("intact") is True and vo.get("tampered") is False,
        {"got": vo.get("got"), "want": vo.get("want"), "ino": vo.get("ino")})

    # ---- PROOF 3: the loader (constraint 139's open half) --------------------------------
    lo = ev("loader")
    env.expect_that("loader ok", section_ok("loader"), lo)
    env.expect_that("a computed data: import is refused",
                    (lo.get("importData") or {}).get("ok") is False, lo.get("importData"))
    # THE REFUSAL, NAMED BY THE REALM THAT WAS REFUSED. A thrown
    # "Failed to fetch dynamically imported module" cannot attribute anything: it reads the same
    # whether a policy refused the load or nothing was listening at the other end. The
    # `securitypolicyviolation` event names the blocked URI and the directive, from inside the
    # process realm, so this is the clause that says the POLICY did it.
    data_violations = [v for v in (lo.get("violations") or [])
                       if str(v.get("blockedURI", "")).startswith("data")
                       and "script-src" in str(v.get("directive", ""))]
    env.expect_that("and the realm's own violation event names script-src",
                    bool(data_violations),
                    {"violations": lo.get("violations")})
    # The same refusal, as Chrome logs it. CLAIMED and not asserted: the event above is the
    # evidence, and this only keeps the end-of-check sweep from reporting the renderer's own
    # correct behaviour as an error nobody looked at.
    env.claim_console("Loading the script 'data:text/javascript",
                      "the policy refused the computed data: import, which is proof 3's subject")
    env.expect_that(
        "eval and new Function are refused",
        (lo.get("eval") or {}).get("ok") is False
        and (lo.get("newFunction") or {}).get("ok") is False,
        {"eval": lo.get("eval"), "newFunction": lo.get("newFunction")})
    # THE POSITIVE CONTROL. A policy that refused everything would satisfy every clause above and
    # run no program at all. It is also the honest statement of what remains reachable.
    env.expect_that("while the one same-origin specifier still loads",
                    (lo.get("allowedImport") or {}).get("ok") is True, lo.get("allowedImport"))

    # ---- PROOF 4: MILESTONES.md M6's own proof -------------------------------------------
    fa = ev("fault")
    # AN EXPIRED READ IS AN UNTAKEN MEASUREMENT, NOT A FAILED PROOF, and reporting it as the
    # second would be this harness scoring correct kernel behaviour as a defect. A reaped pid
    # leaves the table when the ~2.2 s terminate quarantine ends (constraint 14), so a read that
    # lands after it finds ENOENT and says nothing about whether the process faulted. The page
    # runs that read on an already-live process to make this rare; this keeps it honest when it
    # happens anyway. Raised BEFORE the clauses below, so no label is recorded from a run that
    # could not answer.
    if fa.get("expired") is True:
        env.unmeasurable(
            "/proc lost the faulted pid before it could be read: %s. The fault itself was "
            "observed (faulted=%s), but the quarantine had expired, so the state could not be. "
            "Re-run; if it repeats on an idle machine, the read is too slow rather than flaky."
            % (fa.get("why"), fa.get("faulted")))
    env.expect_that("fault ok", section_ok("fault"), fa)
    env.expect_that("the bypass program faulted",
                    fa.get("faulted") is True and fa.get("bypassed") is False,
                    {"faulted": fa.get("faulted"), "bypassed": fa.get("bypassed"),
                     "names": fa.get("names"), "why": fa.get("faultWhy")})
    # NOT "the directory is gone": a reaped process is a zombie for the ~2 s terminate quarantine
    # (constraint 14), so /proc both can and should still show it - with the kind and value it
    # died of. An absence clause here would be racing the quarantine.
    env.expect_that(
        "and /proc shows it killed by SIGABRT",
        fa.get("state") == "zombie" and fa.get("exitKind") == fa.get("wantKind")
        and fa.get("exitValue") == fa.get("wantValue"),
        {"state": fa.get("state"), "exitkind": fa.get("exitKind"),
         "exitvalue": fa.get("exitValue"), "status": fa.get("status")})

    env.expect("verdict is ok", got["verdict"], "ok")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m6.html", env.served_matches_disk(env.document),
                    "the m6.html served does not match www/m6.html on disk")
