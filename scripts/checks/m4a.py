"""The m4a check, split out of check.py, which imports this module at its bottom."""

from check import (
    Control, Env, M4A_DOCUMENT, M4A_DONE, M4A_LABELS, M4A_READY, M4A_SHAPE, READ_M4A, Root, check,
)


@check(
    name="m4a",
    milestone="m4a",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.PTY_DETACH),
    labels=M4A_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M4A_DOCUMENT,
    ready_expr=M4A_READY,
    ready_what="globalThis.M4A reaching done/aborted/error, or phase 'await-keys' (www/m4a.html)",
    # 60 s measured for a run whose longest wait is the not-responding detector's own second
    # threshold at 5 s, plus two fresh kernels each mounting /usr (15 objects) and /bench (3). The
    # bound is generous and is still a BOUND, for the reason M5's is: a stopped terminal raises no
    # error anywhere - a parked `poll` is a legitimate state - so a relay that wedged must end as
    # a BROKEN check carrying the kernel's park and console state, which www/m4a.html attaches to
    # its own timeouts, rather than as a suite that never returns.
    ready_timeout=300.0,
    refusal_expr="globalThis.M4A && globalThis.M4A.state",
    refusal_want="aborted",
    note="THE KEYS ARE REAL. The page builds the session, announces `phase: await-keys` and "
         "stops; this check focuses the terminal and presses them through "
         "`Input.dispatchKeyEvent`, so the widget receives `isTrusted` events that went through "
         "Chrome's own focus and key translation. `src/wm/terminal.mjs` counts trusted and "
         "synthesised keys separately and the check asserts on the trusted count, because a page "
         "that typed for itself would be asserting on its own `dispatchEvent` - CLAUDE.md: 'A "
         "window manager cannot be checked by screenshot. Drive real input, read the geometry "
         "back.'\n"
         "THE ECHO IS THE MILESTONE. Nothing in `src/wm/terminal.mjs` draws on a keypress: the "
         "character on the screen travelled widget -> /dev/console -> `term` -> write(master) -> "
         "the kernel's line discipline -> back. The geometry is read out of the DOM dataset "
         "`apply()` wrote, never off the Win object, because an inert frame and a working one are "
         "the same picture (constraint 40).\n"
         "THE DETECTOR'S PROOF MOVED TO `m7` WITH THE SEAM. M7 deleted `/dev/console`: the "
         "relay calls `win_create`, so this page creates no window and the old fixture - a "
         "window with no process reading it - is unreachable. `check_m7` carries both edges "
         "against `bench/m7-win/wedge.mjs`, a process that HAS a window and stops collecting "
         "its events.\n"
         "negative control: --negative pty-detach makes a write to the master discard its bytes. "
         "Six labels red - the echo, the line being run, Ctrl-C, Ctrl-D and the verdict - and "
         "sixteen intact, including `the window delivered the keystroke to the kernel`. "
         "--negative no-isolation must come out BROKEN: no SAB, so no kernel and no pty.",
)
def check_m4a(env: Env) -> None:
    # ---- drive the keys, then wait for the page to finish ---------------------------------
    #
    # `ready_expr` admits `await-keys` as a terminal state precisely so this runs. A page that is
    # aborted or errored never reaches that phase, so this arm is skipped and the read below
    # reports the refusal.
    phase = env.page.evaluate("globalThis.M4A && globalThis.M4A.phase")
    state = env.page.evaluate(M4A_DONE)
    if not phase and not state:
        # NEITHER WAITING NOR FINISHED. `ready_expr` resolved on one of the two, so arriving here
        # means the page moved under the check - and the arm below would silently not type, the
        # page would never finish, and the read would report "never reached a terminal state"
        # with nothing to say why. Said here instead.
        env.unmeasurable(
            "www/m4a.html satisfied its ready expression and then reported neither a phase nor a "
            "terminal state, so no keystroke was typed and nothing below was measured")
    if phase == "await-keys":
        focused = env.page.evaluate(
            "(() => { const t = document.querySelector('.terminal');"
            " if (!t) return 'no terminal element';"
            " t.focus();"
            " return document.activeElement === t ? '' : 'the terminal refused focus' })()")
        if focused:
            # A FOCUS THAT DID NOT TAKE MUST STOP THE CHECK. Keys would go to the body, the page
            # would time out waiting for an echo, and the report would blame the pty.
            env.unmeasurable("www/m4a.html: %s, so no keystroke could reach it" % focused)
        # DECLARED BEFORE THE FIRST KEY. The page cannot otherwise tell this check's keystrokes
        # from a person's — both are `isTrusted` — and it reported a hand-driven session as a
        # FAILED one because of it. With the flag set the page claims the strict clauses; without
        # it, it reports `hand-driven` and says which clauses it could not measure.
        env.page.evaluate("globalThis.M4A.driver = 'check'")
        env.page.type_keys("echo typed\n")
        env.settle(M4A_DONE, timeout=120.0,
                   what="globalThis.M4A.state reaching done after the keys were typed")

    got = env.read(READ_M4A, M4A_SHAPE)

    if got["state"] == "error":
        env.unmeasurable(
            "www/m4a.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured." % (got["why"] or "no reason given"))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m4a.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no console is attached and no process holds a pty."
            % (got["why"] or "no reason given"))
    if got["state"] != "done":
        env.unmeasurable("www/m4a.html never reached a terminal state (state=%r)" % got["state"])

    sections = ("echo", "parked", "geometry")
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

    # ---- PROOF: typed into the window, the pty echoed it ---------------------------------
    e = ev("echo")
    env.expect_that("echo ok", section_ok("echo"), e)
    env.expect_that("the shell painted a prompt on the terminal",
                    e.get("sawPrompt") is True,
                    {"promptMs": e.get("promptMs"), "banner": e.get("banner")})
    # REAL KEYS, NOT SYNTHESISED ONES. `drivenBy` is the page's own account of which happened and
    # `trustedKeys` is the browser's; both are asserted, because the page's account could be wrong
    # and the count alone would not say the page had stopped to be driven.
    # `check` AND NOT MERELY "SOMETHING TRUSTED TYPED". The value distinguishes this check from a
    # person at the keyboard, which matters because only the scripted line makes the two clauses
    # below mean what they say — and `verdict is ok` refuses a `hand-driven` verdict, so a human
    # typing into the page while the gate runs cannot be mistaken for a pass.
    env.expect_that("the keys were real browser keystrokes",
                    e.get("drivenBy") == "check" and (e.get("trustedKeys") or 0) > 0,
                    {"drivenBy": e.get("drivenBy"), "trusted": e.get("trustedKeys"),
                     "synthetic": e.get("synthKeys")})
    # THE CLAUSE THE CONTROL LEAVES STANDING: the keystroke reached the KERNEL. Asserted from the
    # device's own byte counter, so "the window is wired up" and "the pty echoed" are two findings
    # and not one.
    # THREE FACTS, so a failure says which: the device counted the bytes, it took every byte it was
    # offered, and it dropped none. A console whose queue overflowed would satisfy the first alone.
    env.expect_that("the window delivered the keystroke to the kernel",
                    e.get("windowDelivered") is True,
                    {"keyBytesOut": e.get("keyBytesOut"), "fed": e.get("fed"),
                     "window": e.get("window")})
    # THE MILESTONE'S OWN PROOF.
    env.expect_that("and the pty echoed the typed line back onto the screen",
                    e.get("echoedTheLine") is True,
                    {"echoMs": e.get("echoMs"), "screen": e.get("afterTyping")})
    # The second half: the bytes reached a PROGRAM, not just the discipline. `echo typed` prints
    # `typed` on a line of its own, which the echo of the typed line does not.
    env.expect_that("and the shell ran it", e.get("ranTheLine") is True,
                    {"screen": e.get("afterTyping")})
    # A SHELL MUST NOT DIE OF THE KEYSTROKE IT FORWARDS, and it must prompt again — the second
    # half is what shows the interruption of the NEXT call is handled (constraint 131).
    env.expect_that("the shell survived Ctrl-C and prompted again",
                    e.get("promptAfterCtrlC") is True and e.get("shellAliveAfterIntr") is True,
                    {"screen": e.get("afterTyping")})
    env.expect_that("Ctrl-D ended the session and the relay exited cleanly",
                    e.get("relayExited") is True,
                    {"why": e.get("relayWhy"), "relay": e.get("relay")})

    # ---- PROOF: the relay was waiting on BOTH sources ------------------------------------
    #
    # REVIEW-FINDINGS finding 1's corrected scenario, which is the one its critic did not name:
    # idle, with no output flowing, a process holding a window and a pty master has to be parked
    # in `poll` or it is deaf to one of them. Read from the kernel's own park state, not inferred
    # from the keystroke having worked.
    p = ev("parked")
    env.expect_that("parked ok", section_ok("parked"), p)
    kinds = p.get("kinds") or []
    # THE KIND NUMBERS COME FROM THE PAGE, which imported them from `src/abi.mjs`. Writing 5 and 8
    # here would be a second place the ABI's fd kinds are recorded, in a language that cannot
    # import the first - the same reason every other check reads its errnos and signals off the
    # evidence. `p.get("F_WIN") is None` therefore fails the clause rather than passing vacuously.
    want_win, want_pty = p.get("F_WIN"), p.get("F_PTY_M")
    env.expect_that("the relay was parked in poll, holding both a window fd and a pty master",
                    p.get("inflight") == "poll" and want_win is not None and want_pty is not None
                    and want_win in kinds and want_pty in kinds,
                    {"inflight": p.get("inflight"), "kinds": kinds, "fds": p.get("fds"),
                     "F_WIN": want_win, "F_PTY_M": want_pty})

    # ---- PROOF: the window is a window ---------------------------------------------------
    g = ev("geometry")
    env.expect_that("geometry ok", section_ok("geometry"), g)
    env.expect_that("arrow keys on the title bar move the window",
                    g.get("keyboardDelta") == {"x": 20, "y": 10},
                    {"delta": g.get("keyboardDelta"), "start": g.get("start"),
                     "moved": g.get("moved")})
    # THE CAPTURE ERROR TRAVELS WITH THE FAILURE. A drag that moved nothing used to be
    # indistinguishable from a window that will not move, and the real cause was a
    # `setPointerCapture` throw on an untrusted pointerId — which Chrome does not raise and
    # Firefox does, so this check passed on the engine it runs on while the window was dead to the
    # mouse on another.
    env.expect_that("a pointer drag moves the window",
                    g.get("pointerDelta") == {"x": 40, "y": 30},
                    {"delta": g.get("pointerDelta"), "dragged": g.get("dragged"),
                     "setPointerCapture": g.get("captureError")})
    # BOTH EXTREMES, not one: the window must still be grabbable pushed hard left AND hard right,
    # and the clamp must not have resized it on the way.
    left = g.get("clampedLeft") or {}
    right = g.get("clampedRight") or {}
    surface = g.get("surface") or {}
    env.expect_that("and the clamp keeps the title bar reachable at both extremes",
                    bool(left) and bool(right) and bool(surface)
                    and left.get("x", 0) > -left.get("w", 0)
                    and right.get("x", 0) < surface.get("w", 0)
                    and left.get("w") == right.get("w") == (g.get("start") or {}).get("w"),
                    {"left": left, "right": right, "surface": surface})

    # THE NOT-RESPONDING DETECTOR'S PROOF IS `check_m7`'s, with the window ABI that made its
    # fixture possible. See M4A_LABELS.

    env.expect("verdict is ok", got["verdict"], "ok")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m4a.html", env.served_matches_disk(env.document),
                    "the m4a.html served does not match www/m4a.html on disk")
