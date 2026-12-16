"""The m29 check, split out of check.py, which imports this module at its bottom."""

from check import (
    Control, Env, M29_DOCUMENT, M29_GESTURES, M29_LABELS, M29_READY, M29_SHAPE, M29_TIMEOUT,
    READ_M29, Root, VIEWPORT_SCALE, _M29_PROOFS, _page_blame, check, drive_gestures,
)


# M29: A TEXT EDITOR YOU CAN EDIT THE TEXT IN


@check(
    name="m29",
    milestone="m29",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.APPEND_ONLY, Control.CARET_AT_END,
              Control.NO_CLAMP_SCROLL, Control.THUMB_AT_TOP),
    labels=M29_LABELS,
    requires_isolation=True,
    # Root.REPO, which is `www/m25.html`'s and every recent page's: this page imports `/src/abi.mjs`
    # by a ROOT-RELATIVE url — the only spelling that works for a module the kernel loads as a blob
    # — so a server rooted at `www/` 404s every import it makes.
    root=Root.REPO,
    document=M29_DOCUMENT,
    ready_expr=M29_READY,
    ready_what="globalThis.M29 reaching done/aborted/error, or asking for its first gesture "
               "(www/m29.html?proofs=1)",
    ready_timeout=M29_TIMEOUT,
    refusal_expr="globalThis.M29 && globalThis.M29.state",
    refusal_want="aborted",
    note="A TEXT EDITOR YOU CAN EDIT THE TEXT IN. The owner's report was three sentences — \"for "
         "text editor i don't understand why i can't edit the existing text. i can only append. it "
         "also loads at bottom of file instead of top. also, we should introduce scrolling\" — and "
         "they are ONE defect and not three. `src/bin/editor.mjs` was TERMINAL-SHAPED: it wrote "
         "CRLF text into a TEXT window with `env.fs.write(made.fd, ...)` and erased with `\\b` "
         "space `\\b`, which is a TRANSCRIPT. A transcript has no cursor to put anywhere but the "
         "end, no geometry to invert a click into, and no viewport to scroll — so append-only, "
         "loading at the bottom and the absence of scrolling are three readings of the same missing "
         "thing, and a SURFACED program answers all three at once. The rewrite is the work; the "
         "three symptoms are its clauses.\n"
         "IT NEEDED NO ABI CHANGE AND THAT IS WORTH SAYING. Every call it uses existed: "
         "`win_surface`, `win_draw`, `DL_TEXT` + `encodeTextRun`, `DL_CLIP` + `DLC_RESET`, "
         "`WEV_CLIENT` + `clientBoxAt`/`dprFixed`, `WEV_WHEEL` + `wheelAt`, `WEV_POINTER`, and "
         "`WKEY_*` + `keysymOf` for the arrows. `src/abi.mjs` is untouched.\n"
         "THREE DRIVEN PROOFS, EIGHT GESTURES ASSERTED TO AN EXACT COUNT. `top` is the opening "
         "position and the clip: the first line drawn, the last not, the status strip saying "
         "`Ln 1, Col 1`, the clip bounding the document area and RESET at the top of every batch, "
         "and the status strip OUTSIDE it — a canvas clip only intersects, so a strip drawn after "
         "one and below it would be cut away entirely and a reader would have no status line and no "
         "error. `edit` is the caret: eight real Right arrows, a real click at a column BOUNDARY, a "
         "real word typed into the middle of an existing line, and a real Backspace. `scroll` is "
         "the wheel at both clamp edges.\n"
         "THE CARET'S CELL IS MEASURED AND NEVER RESTATED, WHICH IS THE ONE PIECE OF ARITHMETIC "
         "THIS CHECK WOULD OTHERWISE DUPLICATE. A program cannot measure a string — the renderer "
         "has the font — so the caret's x is a sum of advances from `/dev/advance`, indexed in "
         "SURFACE px (constraints 302, 303), and `src/bin/editor.mjs` is that device's first reader "
         "in `/usr/bin`. MONOSPACED, which is what makes the sum EXACT rather than an upper bound: "
         "measured out of `src/kernel/advance.mjs`, every mono row has exactly ONE distinct advance "
         "— 6.6226 at 11, 7.2246 at 12, 15.6533 at 26 — while the UI rows carry 67 distinct widths "
         "at 12 px. The PAGE holds no copy of any of that: it drives eight real Right arrows and "
         "DIFFERENCES the caret's own drawn rectangle, so the cell is `(x2 - x1) / 8` in the unit "
         "the op carries, and the arrows prove the keysym path in the same gesture. A page with its "
         "own advance would be right at dpr 1 and 2 and wrong at 1.75, where `round(12 * 1.75)` is "
         "21 and `TEXT_SIZES` prices no such row.\n"
         "AND THE CLICK AIMS AT A COLUMN BOUNDARY AND NOT AT A CELL'S CENTRE. `colAtX` ROUNDS — a "
         "press on the left half of a character puts the caret before it, which is what a reader "
         "means — so a point at a cell's centre is exactly the one input whose answer is a coin "
         "toss between two columns. The boundary rounds to one column and to nothing else, which is "
         "`src/bin/files.mjs`'s own note about its rename caret: a field's edge is a position both "
         "sides agree on.\n"
         "EVERY LIVE READING COMES OUT OF `Surface.report()` and none of it is the program's belief "
         "about itself. `runs` is pushed after `fillText`, `rects` after `fillRect`, `clip` is the "
         "batch's first clip — the renderer's own record of what is on the canvas, which is the "
         "route `www/deskgrid.mjs` reads a drawn grid through. The editor's `account` arrives on its "
         "DEATH, so the counters are collected after the window closes and the clauses a reader "
         "would feel are taken while a reader could see them. And the BYTES are read by a `grep` "
         "process that holds no fd of the editor's.\n"
         "WHAT IS DELIBERATELY NOT DRIVEN HERE, STATED RATHER THAN QUIETLY SKIPPED. (1) `Delete`, "
         "`Home`, `End`, `PageUp` and `PageDown`: `scripts/cdp.py`'s `KEYS` carries Tab, Enter, "
         "Escape, Space, the four arrows and Backspace and no virtual key code for any of them, so "
         "a gesture asking for one raises `CDPError`. They are asserted against the program's own "
         "model in `bench/m29-editor/probe.mjs` under plain Node, and what goes unproven is the "
         "DELIVERY and not the verb — adding a row to that table is M18's subject. (2) The two Ctrl "
         "chords: `ctrl-S` is SYNTHESISED and a clause says so, the same gap M20 records for `F2` "
         "and M21 for `F5`. `check_m22` owns the save path end to end — three saves on two paths, a "
         "Save As dialog raised by ctrl-shift-S, a type menu through `win_menu` and a read-only "
         "refusal asserted by errno — so this page uses ctrl-S only to get the edited bytes onto "
         "the volume and asserts the BYTES, not the binding. (3) Selection, copy/paste, undo, find, "
         "word wrap and drag-select are out of the unit and out of the program: nothing advertises "
         "them, so there is nothing to drive. A horizontal WHEEL is out too — `scrollX` exists and "
         "follows the CARET only, because without it End on a long line puts the caret off screen.\n"
         "WHAT THE REWRITE COST ELSEWHERE, because it is the part a reader will come looking for. "
         "`editor`'s main window has no `entry.term` any more (`WinHost.#surface` removes the "
         "widget), so `www/m9.html` and `www/m22.html` each grew ONE `screenOf`/`keyTarget` pair "
         "that reads whichever renderer a window has, and m22's `slice(before)` reads went with it: "
         "a surfaced window's screen is its LAST BATCH and not a transcript, so an offset into an "
         "earlier reading indexes nothing. `check_m9` is 42 expectations and `check_m22` 73, both "
         "green. `check_m18`, `check_m2` and `check_landing` needed no change at all — they use "
         "`editor` as a process that stays alive and grep `/proc/<pid>/cmdline`, which a surfaced "
         "process does exactly as well.\n"
         "negative controls: all three are `src/bin/editor.mjs`'s OWN declared flags, on "
         "`--save-to-window-fd`'s precedent, and each is one of the owner's three sentences "
         "restored. --negative append-only is THE ONE INVERSION COULD NOT REPLACE: every live "
         "clause reads the program's own status strip and its own drawn runs, and an assertion over "
         "those inverts and fires whatever the program does with a character — so the only run that "
         "says \"the text changed WHERE THE CARET IS\" is a run where it does not. It turns FIVE "
         "and leaves both CARET clauses of proof 2 GREEN, which is exactly how the defect looked "
         "from outside: the cursor reported in one place and the character going to another. "
         "--negative caret-at-end turns THREE and the verdict, and keeping it that narrow cost two "
         "corrections to the page — the click's aim is derived from the DRAWN SET rather than from a "
         "constant line index, and proof 3 takes the viewport to a known top before it measures a "
         "notch. Both are recorded where a reader meets them. --negative no-clamp-scroll turns "
         "exactly ONE clause and the verdict: the LOWER bound stays, so `and at the top` HOLDS, "
         "which is the pair's whole purpose. --negative no-isolation must come out BROKEN and "
         "UNMEASURABLE rather than FAIL, for constraint 40's reason: without a SAB there is no "
         "kernel, no process, no surface to draw a caret on and no volume to save to.",
)
def check_m29(env: Env) -> None:
    performed = drive_gestures(env, "M29", timeout=M29_TIMEOUT)
    got = env.read(READ_M29, M29_SHAPE)
    if got["state"] == "error":
        env.unmeasurable(
            "www/m29.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured.%s" % (got["why"] or "no reason given", _page_blame(got)))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m29.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no `editor` process runs, no window has a surface to draw a caret "
            "on and there is no volume for the fixture to live on.%s"
            % (got["why"] or "no reason given", _page_blame(got)))
    if got["state"] != "done":
        env.unmeasurable("www/m29.html never reached a terminal state (state=%r, phase=%r)%s"
                         % (got["state"], got["phase"], _page_blame(got)))
    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    env.expect_that("the kernel raised no error", not got["errors"],
                    {"errors": got["errors"][:4]})
    # A PROCESS THAT FAULTED DURING ITS OWN INIT READS DOWNSTREAM AS 'THE WINDOW NEVER OPENED', and
    # this page runs several: the editor under test and every `rm`, `mkdir`, `sh` and `grep` that
    # builds and reads the fixture. A swallowed failure is a defect (CLAUDE.md, harness honesty).
    env.expect_that("no process faulted", not got["faults"],
                    {"faults": got["faults"][:4]})
    # THE RATIO, because the aim is a VIEWPORT point computed from a measured rect, the program lays
    # out in CSS px, its surface is DEVICE px AND the advance table is indexed in SURFACE px. A
    # figure labelled with a ratio it was not taken at is what cost M11, M12 and M16 a milestone
    # each (constraints 264, 297).
    env.expect_that("the page rendered at the ratio the run asked for",
                    abs(float(got["dpr"]) - VIEWPORT_SCALE) < 1e-6,
                    {"devicePixelRatio": got["dpr"], "viewportScale": VIEWPORT_SCALE})
    env.expect_that("the page was really driven",
                    performed == M29_GESTURES and got["gestures"] == M29_GESTURES,
                    {"performed": performed, "want": M29_GESTURES,
                     "pageCounted": got["gestures"]})
    # THE APPLIED-NESS READING EVERY CONTROL OWES, and it is taken off THE PROGRAM'S ACCOUNT and not
    # off the page's config: a page that read the query parameter and forgot to put the flag on argv
    # would report the world armed while the program ran unmodified. `account` carries the three
    # booleans the program itself saw.
    acct = got["account"] or {}
    asked = {
        "appendOnly": "append_only=1" in env.document,
        "caretAtEnd": "caret_at_end=1" in env.document,
        "noClampScroll": "no_clamp_scroll=1" in env.document,
        "thumbAtTop": "thumb_at_top=1" in env.document,
    }
    env.expect_that("the controls the program reports are the ones asked for",
                    all(bool(acct.get(key)) == want for key, want in asked.items()),
                    {"programSays": {k: acct.get(k) for k in asked}, "asked": asked,
                     "servedWith": env.document, "argv": got["argv"]})

    for name, table in _M29_PROOFS:
        proof = got[name]
        if proof is None:
            env.unmeasurable("www/m29.html produced no %r proof at all, so its clauses are not "
                             "evidence of anything (phase=%r)" % (name, got["phase"]))
        ev = proof["evidence"]
        for label, key in table:
            env.expect_that(label, ev.get(key) is True,
                            {"clause": key, "evidence": {
                                k: v for k, v in ev.items() if not isinstance(v, bool)}})

    # THE CARET RESTS ON A MEASUREMENT AND THE PROGRAM SAYS WHICH. `advanceDerived` is false when
    # `round(TEXT_PX * dpr)` is a size `TEXT_SIZES` prices and true when the cell was scaled from
    # the nearest priced row — both honest, NOT the same claim, and a clause asserting a caret
    # position has to know which it got. `advanceWhy` names the row either way.
    env.expect_that("the caret rests on a measured advance row and the program says which",
                    acct.get("advanceDerived") is False
                    and bool(acct.get("advanceWhy"))
                    and float(acct.get("cellW") or 0) > 0,
                    {"derived": acct.get("advanceDerived"), "why": acct.get("advanceWhy"),
                     "cellW": acct.get("cellW"), "dpr": got["dpr"]})

    # THE BYTES, READ BY A PROCESS THAT HOLDS NO FD OF THE EDITOR'S. A clause over the drawing says
    # what the program believes; this says what a reader will find next time.
    f = got["file"] or {}
    edited = f.get("edited") or {}
    last = f.get("last") or {}
    env.expect_that("the edited line is in the FILE, read by a grep process",
                    edited.get("exit") == 0 and edited.get("matched") == 1,
                    {"grep": edited, "line": f.get("line"), "status": f.get("status"),
                     "savedMs": f.get("savedMs")})
    env.expect_that("and the line the edit was not on is untouched",
                    last.get("exit") == 0 and last.get("matched") == 1,
                    {"grep": last, "first": f.get("first")})

    # AND THE COUNTERS ARE THE GESTURES. Eight arrows plus TWO clicks is ten caret moves and two
    # placements; the four typed characters are four inserts; the Backspace is one delete; four
    # wheels arrive as at least four records and the ones that overshot are what the clamps
    # counted. A FLOOR on the wheel count and on the moves and not a constant, because a
    # non-passive listener's records coalesce and `WWHEEL_COALESCED` says a record is a SUM
    # (`www/m17.html`'s own figure) — the placements and the inserts are EXACT, because nothing
    # coalesces a click or a character.
    #
    # `barGrabs` IS TWO AND NOT ONE, AND THE FIGURE WAS CORRECTED ON THE MEASUREMENT. It was
    # declared as one, for the vertical thumb's `press` — and a `kind: "drag"` is a press, a run of
    # moves and a release (`mouse_drag`), so the horizontal thumb's single-gesture drag grabs a
    # thumb too. Measured: `barGrabs: 2, barDrags: 9, trackPages: 1`. The useful reading is that it
    # is EXACT rather than a floor: a third grab would mean a press this page did not ask for, and
    # `barDrags` is the floor because the eight interpolated samples of a `drag` are the driver's
    # business and not this program's.
    env.expect_that("the program's own counters are the gestures that were performed",
                    acct.get("inserts") == 4 and acct.get("deletes") == 1
                    and acct.get("caretPlacements") == 2
                    and (acct.get("caretMoves") or 0) >= 10
                    and (acct.get("wheels") or 0) >= 4
                    and (acct.get("clampedScrolls") or 0) >= 1
                    and acct.get("barGrabs") == 2
                    and (acct.get("barDrags") or 0) >= 1
                    and acct.get("trackPages") == 1
                    and (acct.get("widest") or 0) > 0
                    and acct.get("refusedDraws") == 0,
                    {"account": {k: acct.get(k) for k in (
                        "inserts", "deletes", "splits", "noops", "caretMoves", "caretPlacements",
                        "wheels", "coalescedWheels", "clampedScrolls", "draws", "refusedDraws",
                        "resurfaces", "clients", "lines", "caret", "scroll", "scrollMax",
                        "barGrabs", "barDrags", "trackPages", "widest", "scrollXOffset",
                        "scrollXMax", "bars")}})

    # AND IT TIDIES UP, which is a clause rather than a courtesy: the session tree is SHARED by
    # every check in the run (one OPFS volume, one browser), so a proof that leaves a directory
    # behind changes the picture `check_landing` and `check_m25` assert about.
    env.expect_that("the proof left nothing in the shared session tree",
                    (got["cleaned"] or {}).get("exit") == 0,
                    {"cleaned": got["cleaned"], "tree": got["tree"]})

    # THE EXACT STRING AND NOT A SUBSTRING TEST, which is `check_m25`'s rule: `red` names which
    # proof went, and a test accepting anything non-empty would report the wrong world green. EVERY
    # control turns this one, which is why it is in each control's `failed` set.
    env.expect_that("the page's own verdict is ok", got["verdict"] == "ok",
                    {"verdict": got["verdict"], "notes": got["notes"], "file": got["file"],
                     "red": [r for name in ("top", "edit", "scroll", "bars")
                             for r in ((got[name] or {}).get("evidence") or {}).get("red", [])]})

    # AN ARTIFACT AND NOT AN ASSERTION. A caret in the right place and one in the wrong place are a
    # one-pixel difference in a screenshot, and an inert editor and a working one are the same
    # picture — every clause above reads a text run, a fill rect, a clip, a status string the
    # program wrote, or a byte count out of `grep` (constraint 40).
    env.shoot("m29-editor")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m29.html", env.served_matches_disk(env.document),
                    "the m29.html served does not match www/m29.html on disk")
