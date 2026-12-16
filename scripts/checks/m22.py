"""The m22 check, split out of check.py, which imports this module at its bottom."""

from typing import Any, Dict, Tuple

from check import (
    Control, Env, M22_DOCUMENT, M22_GESTURES, M22_LABELS, M22_LOAD1_GESTURES, M22_READY, M22_SHAPE,
    M22_TIMEOUT, READ_M22, Root, VIEWPORT_SCALE, _M22_PROOFS, _page_blame, check, drive_gestures,
)


# m22. The band, the pins, the tray, the save and the chord.


def _m22_record(env: Env, got: Dict[str, Any], proof: str,
                table: Tuple[Tuple[str, str, Tuple[str, ...]], ...]) -> None:
    """One expectation per clause the page publishes for one proof.

    ONE PER CLAUSE AND NOT ONE PER PROOF, because all three controls name SINGLE clauses INSIDE a
    proof: `band-clips` must turn two of the band's thirteen and leave the eleven that a
    programmatic scroll keeps alive, and `save-to-window-fd` must turn four of the save's fourteen
    while every drawing clause holds. A check recording "the save proof passed" could not tell a
    program that wrote bytes from one that reported writing them, which is the defect this
    milestone retires.

    EVERY PROOF IS DRIVEN IN EVERY WORLD, so no control has to name a 'not driven' subset — none of
    M22's three flags stops a gesture being performed. `notDriven` rides every failure anyway: a
    null proof would make this record a page of red clauses, and the page's own list of what it
    never ran is the cheapest way to see why.
    """
    evidence = (got[proof] or {}).get("evidence") or {}
    for label, clause, keys in table:
        env.expect_that(label, evidence.get(clause) is True,
                        {"proof": proof, "clause": clause, "notDriven": got["notDriven"],
                         **{key: evidence.get(key) for key in keys}})


@check(
    name="m22",
    milestone="m22",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.TRAY_OUTLIVES, Control.BAND_CLIPS,
              Control.SAVE_TO_WINDOW_FD),
    labels=M22_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M22_DOCUMENT,
    ready_expr=M22_READY,
    ready_what="globalThis.M22 reaching done/aborted/error, or asking for its first gesture "
               "(www/m22.html?proofs=1)",
    ready_timeout=420.0,
    refusal_expr="globalThis.M22 && globalThis.M22.state",
    refusal_want="aborted",
    note="THE SHELL'S REMAINDER — five driven proofs over TWO LOADS of one document, which is "
         "R24's own shape and not a convenience: a pin that survives a reload cannot be asserted "
         "in the load that made it. Load 1 makes the pin with a real click on a real start-menu "
         "row and `location.replace`s to `&phase=2`; only load 2 reaches `done`. Every gesture id "
         "is prefixed `p1-`/`p2-` because `drive_gestures` skips a `want` whose id equals the last "
         "one performed and the serial restarts at 1 in a new document, so two loads asking for "
         "`click-orb#1` would have the second silently dropped (docs/PLAN-SHELL.md §M22).\n"
         "THE CHORD WAS MEASURED AND NOT PREFERRED. `bench/m22-switch/probe.py` scored 25 "
         "candidates on five clauses — received / mods / code / preventable / host-quiet — in "
         "Chrome over `scripts/cdp.py` and Firefox over `scripts/bidi.py`, each chord run a SECOND "
         "time with the listener cancelling nothing as a per-chord positive control, and the whole "
         "table gated behind a bare `5` keydown that must arrive. 14 chords are free and "
         "preventable in BOTH engines; `src/wm/chords.mjs` takes Alt+` forward, Alt+Shift+` "
         "backward and Alt+1..9 direct. THE MENU PUBLISHES THE REAL ACCELERATOR, read off the DOM "
         "rather than off the table, and Alt+Tab — which is in `BLOCKED` — must appear in no "
         "rendered label: a menu showing an accelerator the system cannot receive is the "
         "live-looking-button defect.\n"
         "THE BINDING IS ON `code` AND A CLAUSE SAYS SO. Firefox delivers Shift+Backquote as "
         "`key: '~'` and Chrome as a backquote; both agree on `code: 'Backquote'`, so a dispatcher "
         "matching `event.key` passes every other clause here and silently misses Alt+Shift+` in "
         "the second engine — the shape of all five Chrome-only bills CLAUDE.md records. The page "
         "dispatches that chord WITH Firefox's own `key` and it must still switch.\n"
         "AND `prevented` IS NECESSARY AND NOT SUFFICIENT, stated where it is asserted: the "
         "terminal and the surface handlers both cancel any key that produces bytes and "
         "`bytesForKey` answers one byte for Alt+` (Alt is not Ctrl), so a cancelled chord alone "
         "does not prove a dispatcher ran. The clauses that discriminate are the taken chord NOT "
         "reaching the program and the WRONG PHYSICAL KEY reaching it instead.\n"
         "THE CHORDS AND THE TWO Ctrl CHORDS ARE SYNTHESISED AND THE PAGE MEASURES THAT RATHER "
         "THAN CLAIMING OTHERWISE. `scripts/cdp.py`'s `KEYS` carries no row for `Backquote`, a "
         "digit or a Ctrl letter — the same gap M20 records for F2 and M21 for F5 — so the page "
         "asserts `synthetic` rose by exactly six and `trusted` did not move. What a synthesised "
         "key cannot prove here is the ARRIVAL, which is `bench/m22-switch/probe.py`'s clause in "
         "both engines, and not the binding. Everything the gap does not force is real: the orb, "
         "the menu row, the typed text, Enter, the X, the `y`, both chevrons, both wheels and "
         "every click on a band button or a tray icon.\n"
         "THE WITHDRAWAL CLAUSE WAS RED AND WAS NOT WEAKENED TO PASS — THE KERNEL WAS FIXED. "
         "`docs/PLAN-SHELL.md` §M22's proof sentence is that a tray icon is withdrawn when its "
         "process dies, and killing the publisher drew `reaped` out of the kernel and NO "
         "`win-destroy`: `spawnChild` copies EVERY fd into a child — window fds included — so the "
         "description's `refs` never reached 0 and `F_WIN.close`, then the only caller of "
         "`WinMgr.destroyTree`, never ran. The desktop spawns every program a reader starts, so ANY "
         "running program held its window, its rows and its tray icon. `WinMgr.reapPid` "
         "(`src/kernel/wins.mjs`), called from `teardown` in `src/kernel/kernel.mjs`, destroys the "
         "windows a dying process CREATED regardless of refs — constraint 14's \"destroy windows\" "
         "as a step of its own rather than a consequence of the fd walk. BOTH READINGS STAY "
         "REGISTERED: the publisher's death and the death of the last holder of the description, "
         "because only the pair would notice a revert to a refcount.\n"
         "negative controls: --negative tray-outlives makes the shell REMEMBER its tray rows "
         "instead of deriving them from `host.frames`, and turns TWO — both readings of the "
         "withdrawal, since a remembered row is never derived again. `and the kernel destroyed its "
         "windows too` HOLDS under it, which is what tells this world apart from one where "
         "teardown stopped destroying windows. --negative band-clips "
         "restores `overflow: hidden` and turns TWO: the DRIVEN WHEEL and the computed `overflow-x` "
         "that says the control is in force. The row asks for the reachability clause; measured, "
         "`hidden` still permits a programmatic `scrollLeft` in both engines, so the chevrons and "
         "`revealSlot` go on working and that clause HOLDS — the control is rescoped to what the "
         "world really takes rather than reported as turning more than it does. --negative "
         "save-to-window-fd restores the editor's defect and turns FOUR byte clauses while EVERY "
         "DRAWING CLAUSE HOLDS, which is the asymmetry the plan row asks for and which the "
         "measurement bore out: `commitSave` returns the document's length, so three saves of the "
         "right size are reported, the title follows, the dialog names the destination and the "
         "screen says `[saved N byte(s) to P]` with one extra `[saved]` line above it — and the "
         "file is empty. The flag is PER-PROCESS ARGV, so the EROFS refusal is measured in a "
         "second editor that never saw it. --negative no-isolation must come out BROKEN: no SAB, "
         "no kernel, no desktop process, so nothing publishes a pin, a tray row or a band.\n"
         "MEASURED SUBSETS, one run each at dpr 2 on Chrome 158, counted as the check's own red "
         "rows against 0 red in the plain phase: 3 red / 70 intact for tray-outlives, 3 / 70 for "
         "band-clips and 5 / 68 for save-to-window-fd — so the three worlds turn 2, 2 and 4 "
         "clauses of their own, plus `the page's own verdict is ok`, which EVERY world turns and "
         "which no control is named for (`_M22_VERDICT`).",
)
def check_m22(env: Env) -> None:
    performed = drive_gestures(env, "M22", timeout=M22_TIMEOUT)
    got = env.read(READ_M22, M22_SHAPE)
    if got["state"] == "error":
        env.unmeasurable(
            "www/m22.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured.%s" % (got["why"] or "no reason given", _page_blame(got)))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m22.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no process runs, no window is framed, the `desktop` process that "
            "publishes the pinned rows and the tray row never starts, and the session's writable "
            "copy of the read-only base — which the pin file and every save on this page live in — "
            "is never seeded.%s" % (got["why"] or "no reason given", _page_blame(got)))
    if got["state"] != "done":
        env.unmeasurable("www/m22.html never reached a terminal state (state=%r, phase=%r)%s"
                         % (got["state"], got["phase"], _page_blame(got)))
    # LOAD 2 IS THE ONLY LOAD THAT REACHES `done`, so a terminal state is also the evidence that
    # the navigation happened at all. The pin proof's own first clause reads the three-part reload
    # record; this is the phase it was taken in.
    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    env.expect_that("the kernel raised no error", not got["errors"],
                    {"errors": got["errors"][:4]})
    # THE FIXTURE IS BUILT AND READ BY REAL PROGRAMS — `rm -f` on the pin file, `mkdir -p`, `echo`
    # through a shell redirection, three `editor` processes, `winopen -n 2`, and one
    # `wc`/`grep`/`stat` process per reading. A process that faulted during its own init reads
    # downstream as "the window never opened", and a swallowed failure is a defect (CLAUDE.md,
    # harness honesty).
    env.expect_that("no process faulted", not got["faults"],
                    {"faults": got["faults"][:4]})
    # THE RATIO, because every aim on this page is a VIEWPORT point computed from a CSS-px rect and
    # the band proof's whole subject is a CSS-px shrink floor. A figure labelled with a ratio it was
    # not taken at is what cost M11, M12 and M16 a milestone each (constraints 264, 297).
    env.expect_that("the page rendered at the ratio the run asked for",
                    abs(float(got["dpr"]) - VIEWPORT_SCALE) < 1e-6,
                    {"devicePixelRatio": got["dpr"], "viewportScale": VIEWPORT_SCALE})
    # AND IT WAS REALLY DRIVEN, TO THE EXACT COUNT, ACROSS BOTH LOADS. A CONSTANT AND NOT A FLOOR,
    # which is M20's and M21's reason: a `>=` would be green for a drive that died halfway, and none
    # of M22's three worlds stops a gesture happening.
    #
    # `got["gestures"]` IS LOAD 2's LOG ALONE, because a new document starts a new one — so the
    # page's own count is the performed total less load 1's three, and the arithmetic is written
    # here rather than being a second constant.
    env.expect_that("the page was really driven",
                    performed == M22_GESTURES
                    and got["gestures"] == M22_GESTURES - M22_LOAD1_GESTURES,
                    {"performed": performed, "want": M22_GESTURES,
                     "pageLoggedInLoad2": got["gestures"],
                     "load1": M22_LOAD1_GESTURES, "phase": got["phase"],
                     "reload": got["reload"], "notDriven": got["notDriven"]})
    # AND THE WORLD IS THE ONE ASKED FOR, from BOTH sides. `saveToWindowFd` travels on ONE
    # process's argv and nothing page-side holds it, so it is checked against the DOCUMENT;
    # `bandClips` and `trayOutlives` are page-side, and `controlsInForce` is the host's and the
    # shell's own report of the MODULE state they are running under. A switch another page in this
    # realm left holding is a world nobody asked for, which is why it is read BACK.
    #
    # THE TWO NON-EMPTY TESTS ARE WHAT STOP THAT HALF BEING VACUOUS: a page that published no
    # record at all reads back as `{}`, and "no key is truthy" holds over an empty table. Both
    # sub-records are REQUIRED to be there — `setHostControls` and `setShellControls` each return a
    # full record of booleans — so a `controlsInForce` with one side missing is a page that only
    # half answered.
    cfg = got["cfg"] or {}
    live = got["controls"] or {}
    host_live = live.get("host") or {}
    shell_live = live.get("shell") or {}
    asked_band = "band_clips=1" in env.document
    env.expect_that(
        "the controls the page reports are the ones asked for",
        bool(cfg.get("proofs")) and int(cfg.get("phase") or 0) == 2
        and bool(shell_live) and bool(host_live)
        and bool(shell_live.get("bandClips")) == asked_band
        and not [key for key, value in shell_live.items()
                 if value and key != "bandClips"]
        and not [key for key, value in host_live.items() if value]
        and bool(cfg.get("bandClips")) == asked_band
        and bool(cfg.get("saveToWindowFd")) == ("save_to_window_fd=1" in env.document)
        and bool(cfg.get("trayOutlives")) == ("tray_outlives=1" in env.document),
        {"asked": cfg, "inForce": live, "document": env.document,
         "paths": got["paths"], "chords": got["chords"]})

    for proof, table in _M22_PROOFS:
        _m22_record(env, got, proof, table)

    # THE PAGE'S OWN NOTES RIDE THIS FAILURE, M18's through M21's precedent: a diagnosis naming the
    # one fact that explains several red clauses at once, with its address, is cheaper than a reader
    # rediscovering it from five evidence blocks. This page pushes two of them — the withdrawal
    # finding behind the tray clauses, and the missing chord dispatcher if nothing took the chord.
    #
    # THE EXACT STRING AND NOT A SUBSTRING TEST. `bad: tray` and `bad: save` name which proof went,
    # and a test that accepted any `bad:` would report the wrong world green. EVERY control turns
    # this one, which is why `_M22_VERDICT` adds it to each control's `failed` set.
    env.expect_that("the page's own verdict is ok", got["verdict"] == "ok",
                    {"verdict": got["verdict"], "notDriven": got["notDriven"],
                     "notes": got["notes"]})

    # AN ARTIFACT AND NOT AN ASSERTION. A band that scrolls and one that clips are the same picture,
    # an inert tray icon and a working one are the same picture, and a save that wrote bytes and one
    # that wrote `[saved]` to a window differ by nothing on screen — every clause above reads a byte
    # count out of a separate process, a counter, a computed style or a hit test (constraint 40).
    env.shoot("m22-shell")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m22.html", env.served_matches_disk(env.document),
                    "the m22.html served does not match www/m22.html on disk")
