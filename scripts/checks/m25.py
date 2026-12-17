"""The m25 check, split out of check.py, which imports this module at its bottom."""

from typing import Any, Dict, Tuple

from check import (
    Control, Env, M25_DOCUMENT, M25_GESTURES, M25_LABELS, M25_READY, M25_SHAPE, M25_TIMEOUT,
    READ_M25, Root, VIEWPORT_SCALE, _M25_PROOFS, _page_blame, check, drive_gestures,
)


def _m25_record(env: Env, got: Dict[str, Any], proof: str,
                table: Tuple[Tuple[str, str, Tuple[str, ...]], ...]) -> None:
    """Record one proof's clauses, each as its own expectation with its own evidence.

    ONE EXPECTATION PER CLAUSE AND NEVER ONE PER PROOF, which is this suite's rule everywhere and
    the thing M3's `truncate` taught it: a single "the proof passed" is green for a program that
    was right about six things and wrong about the seventh, and the seventh is the milestone.
    """
    evidence = (got[proof] or {}).get("evidence") or {}
    for label, clause, keys in table:
        env.expect_that(label, evidence.get(clause) is True,
                        {"proof": proof, "clause": clause, "notDriven": got["notDriven"],
                         **{key: evidence.get(key) for key in keys}})


@check(
    name="m25",
    milestone="m25",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.ARRANGE_LOOSE,
              Control.TIDY_MOVES_FILE, Control.LEAVES_ITS_TREE),
    labels=M25_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M25_DOCUMENT,
    ready_expr=M25_READY,
    ready_what="globalThis.M25 reaching done/aborted/error, or asking for its first gesture "
               "(www/m25.html?proofs=1)",
    ready_timeout=M25_TIMEOUT,
    refusal_expr="globalThis.M25 && globalThis.M25.state",
    refusal_want="aborted",
    note="THE DESKTOP IS A FOLDER, AND THIS IS THE HALF OF THAT WHICH IS ARITHMETIC AND GESTURE. "
         "The owner's question — \"shouldn't the desktop be essentially just another folder that is "
         "visualized?\" — is answered by DELETION rather than by new code, because `src/bin/"
         "desktop.mjs` already reads a real directory and `src/bin/files.mjs` already has grid icon "
         "views (M23). Two things stood in the way, and only one of them is duplication: an "
         "ARRANGED mode, which `files` did not have and whose loss a reader would notice "
         "immediately; and the shell's own published rows — the start menu, the jump lists, the "
         "tray — which are not a folder, which are what keeps D39 honest, and which stay exactly "
         "where they are.\n"
         "THREE DRIVEN PROOFS. `grid` is six IDENTITIES over `FILES_METRICS`' published functions "
         "and the slice contract's own requirement that no clause restate a formula: `cellBox(view, "
         "cell)` is `itemBox(view, slotOfCell(cell))` for every cell of the live grid, "
         "`slotOfCell`/`cellOfSlot` are inverses over every slot in BOTH directions, and the "
         "QUANTIZER and the HIT TEST are shown to be two questions rather than one function written "
         "twice. `arrange` follows ONE dropped icon across a re-list and a resize. `apart` drives "
         "both branches of the drop arbitration and asserts each on the FILESYSTEM.\n"
         "THE QUANTIZER AND THE HIT TEST ARE NOT A DUPLICATION, AND THAT IS A MEASUREMENT. "
         "M25's two-grid survey — run BEFORE any source file was touched — measured that "
         "the page-side view's quantizer answers ALL of 19,947 sampled points while `files`' hit "
         "test refuses 4,061 of them (20.4%), and that the difference is correct: a DROP has already "
         "happened and owes an answer for every pixel, so it rounds and clamps; a PRESS in a gutter "
         "must select nothing, so it floors and refuses. This check samples the client box on a "
         "7 CSS px lattice and asserts both halves, because a clause over the quantizer alone would "
         "be satisfied by deleting the hit test and using the quantizer for both — which is exactly "
         "the plausible-looking change the pair exists to refuse. AND \"THEY DIFFER\" IS NOT WHAT "
         "THE CLAUSE RESTS ON, because that is the symptom: what makes it ONE GRID is that wherever "
         "a cell's own box contains a sampled point the hit test names THAT CELL'S SLOT — every "
         "point, with no tolerance — and refuses no point inside a cell at all, so the "
         "disagreement is exactly the gutters. It is deliberately not an `iff`: `itemAtPoint` is "
         "unbounded by the item count, as `rowAt` is and for the same reason, so it answers a slot "
         "for a point in the empty paper BELOW the last run where no cell exists — and asserting "
         "that every refusal lies in a gutter would be asserting something false about a function "
         "that is right. THE SURVEY FIGURE CANNOT BE RE-RUN AND IS CITED FROM GIT: the survey "
         "compared the page-side view against `FILES_METRICS`, the view is deleted, and the probe "
         "went with it — `git show 21ccf39:bench/m25-grid/probe.mjs`. The arithmetic that SHIPS is "
         "re-run with `node --experimental-loader ./bench/m20-verbs/loader.mjs "
         "bench/m25-arrange/probe.mjs` (37 of 37), that loader and not a bare `node` because the "
         "probe imports the program that SHIPS and `src/bin/files.mjs` resolves `/src/abi.mjs` as "
         "a served path.\n"
         "THE ARRANGEMENT HOLDS A CELL AND NEVER A PIXEL (constraint 284), AND THE TWO SURVIVALS "
         "FAIL FOR DIFFERENT REASONS. A re-list RENUMBERS: the page `mkdir`s a directory that sorts "
         "above every arranged item, so an arrangement held by INDEX moves somebody else's icon — "
         "and the clause asserts that the index really moved and the row count really grew, which "
         "is what stops the third conjunct being vacuous. A resize RE-FLOWS: it NARROWS the window, "
         "which is forced rather than chosen, because `arrangeCells` CLAMPS a held cell into the "
         "new grid and the only free cells are in the LAST RUN — narrowing lowers the lane count and "
         "RAISES the run count, so every held cell stays inside the grid while every auto item "
         "moves. An arrangement held in PIXELS has no square to reserve, so the re-flow lays an "
         "auto item straight over it.\n"
         "THE ITEM COUNT IS PRIME AND THAT IS THE FIXTURE DECISION THE PAGE RESTS ON. `gridOf` "
         "bounds the runs by `ceil(n / lanes)`, so the auto layout is DENSE and the free cells "
         "number `lanes * ceil(n / lanes) - n` — zero whenever `lanes` divides `n`. A drop into a "
         "full grid is resolved by `nearestFreeCell` back onto the square the item already held, "
         "which is an arrangement no clause can see. 13 is divisible by no lane count this window "
         "can produce, and `assertGrid` checks the lane and run counts anyway and THROWS with the "
         "numbers rather than aiming at a cell that is not there.\n"
         "BOTH HALVES OF PROOF 3 ARE READ OFF THE FILESYSTEM AND NEITHER IS THE PROGRAM'S BELIEF "
         "ABOUT ITS OWN CALL. Every byte figure comes out of `wc` and `grep` in separate processes "
         "through M20's and M21's three-reading arithmetic, with `stat` and `ls` beside them, each "
         "taken at the moment it is true: a move leaves the original in the Bin, so what is in the "
         "Bin has to be read while it is there. The original goes to the BIN and not to `unlink` "
         "because a MOVE source cannot verify the collection (constraint 245) — no Bin, no safe "
         "move.\n"
         "A FINDING THIS CHECK MEASURED AND DOES NOT HIDE: `src/bin/files.mjs:6133` records a "
         "REFUSAL for every self-drop — \"was dropped on its own window, so there is nothing to "
         "move\" — and with `--arrange` that gesture SUCCEEDS: the icon moved to the cell a reader "
         "chose. The line is M21's, written when a drop back into a window's own listing could only "
         "mean a move that did nothing, and `refuse` is documented in that same file as being for "
         "something a reader ASKED FOR and did not get. Measured: 2 per run, one per tidy drag, "
         "neither carrying an errno. The counting clause asserts that set EXACTLY — asserting zero "
         "would be red over a message and dropping the reading would let a refusal the KERNEL named "
         "pass unnoticed — and `www/m25.html` pushes the finding to `M25.notes`, which rides any "
         "failure of the verdict clause. The fix is one condition in a file this slice does not "
         "own.\n"
         "WHAT THIS CHECK DOES NOT ASSERT, STATED RATHER THAN QUIETLY SKIPPED, AND THE FIRST ITEM "
         "IS THE OWNER'S OWN ASK. A file dragged onto the DESKTOP WINDOW is not driven here, "
         "because that window cannot take the gesture yet: `src/bin/files.mjs` has no "
         "`win.setRole` call and no `WROLE_DESKTOP`, and `src/wm/winhost.mjs`'s `#surface` never "
         "retires `entry.icons` while `#role` destroys a live surface — so a surfaced desktop "
         "leaves TWO renderers in one window, which `#surface`'s own docstring forbids. The "
         "absence is a SOURCE READING of that file — `#surface` retires `entry.term` and "
         "`entry.surface` and never `entry.icons`, and `#role` destroys a live surface — and the "
         "DRIVEN measurement of the same fact WAS M25's grid survey "
         "(`git show 21ccf39:bench/m25-grid/probe.py`), which counted the "
         "canvases, the icon views and the icons in one body; it went STALE AS A RIG at the "
         "switchover — it drove a page-side renderer that no longer exists and refused in its "
         "preflight — so it is DELETED rather than kept red, and `bench/m25-role/probe.py` is the "
         "driven reading now, on a real kernel. "
         "What this page drives instead is the SAME `WEV_DROP` branch a `WROLE_DESKTOP` window "
         "runs, in an ordinary `files` window, so the arbitration is proven where it lives and the "
         "desktop inherits it rather than re-proving it.\n"
         "WHAT THIS NOTE USED TO SAY AND NO LONGER MAY: that the page-side `IconView` has NOT been "
         "deleted and that the two grids still disagree. Both were true until M25's switchover and "
         "are now false — the renderer is deleted and `FILES_METRICS` is the one grid "
         "(`docs/DECISIONS.md` D43). And the desktop's chrome suppression HAS a reader now: "
         "`--desktop` is a process-global default applied by `useDesktopChrome`, measured as 8 text "
         "runs for 4 icons where it was 15 before the chrome was gated. A window driven HERE still "
         "wears the whole strip, which is why every aim on this page accounts for it; the cost at "
         "1280x760 was measured at 50 CSS px at the top and 26 at the bottom, one whole icon row.\n"
         "AND THE SHELL'S CONTENT IS STILL A PROCESS, WHICH IS ASSERTED WHERE IT LIVES RATHER THAN "
         "TWICE. `check_m14` carries `the start menu lists programs read from the filesystem` and `the jump list "
         "shows the rows the program published`, and `--negative no-items` is the run that tells "
         "those apart from a page drawing a hard-coded menu (constraint 275). No clause here reads a "
         "published row, nothing this slice owns touches `src/bin/desktop.mjs`, and `www/m25.html` "
         "stages no taskbar and no `desktop` process at all — so the honest statement is that the "
         "fact is UNTOUCHED, not that it is re-proven. Measured on this tree: `check_m14` 57 "
         "expectations green beside this check.\n"
         "negative controls: --negative arrange-holds-pixel is `files --arrange-loose`, constraint "
         "284's defect through the program's own flag, and turns SIX — the whole WHERE-IS-IT half "
         "of proof 2. THE SET WAS RESCOPED ON A MEASUREMENT: it was declared as four, on the "
         "reasoning that a pixel survives a re-list and a resize by definition, and the run "
         "disagreed — a loose entry is drawn at a point INSIDE NO CELL, so `cellOfItem` answers "
         "`null` and the arranged item leaves the layout reading altogether (`indexBefore: -1`, a "
         "names list of 11 where the grid holds 13). A reader cannot say which square the icon is "
         "on because it is not on one. `two in-window drags arranged two items` and `and every item "
         "is drawn in the box the program reported for it` HOLD, which is what scopes it to the "
         "UNIT: the drops happened and `boxOfCell` renders a loose point and a cell into the same "
         "rectangle, so the program drew where it said it would; proof 1 and proof 3 hold "
         "entirely. --negative tidy-moves-file is a "
         "`repo_fixture` over `src/bin/files.mjs` — the program has no flag for it and must not "
         "grow one — and turns TEN, which is wider than its name and honestly so: FOUR are the "
         "gesture (the row left its directory, the Bin is holding it, the directory lost two rows "
         "more than the move took, and the run is no longer two arrangements and one move) and "
         "FIVE are a CONSEQUENCE, because a moved row leaves the listing and `commitRows` prunes an "
         "arrangement whose name has no row — measured `arranged: []` beside `arrangements: 2`. "
         "`and the program recorded it as landing nothing in its own directory` HOLDS under it, "
         "which is the sharpest reading in the run: the program still believes it landed nothing "
         "while the file has gone. "
         "--negative leaves-its-tree is the third, and it is the only control in this suite aimed "
         "at the HARNESS rather than at the product: the proof KEEPS its fixture tree and its "
         "loaded Bin in the session's shared writable copy instead of removing them. It turns "
         "exactly ONE clause, and the narrowness is the declaration to check first — every reading "
         "about the grid, the arrangement and the two gestures is taken BEFORE the removal, so a "
         "control that moved any of them would mean the cleanup sat in the wrong place. "
         "`the page's own verdict is ok` HOLDS under it, which no other control here can say, "
         "because the cleanup is deliberately not scored into a proof: a page's verdict is about "
         "the milestone and whether the harness tidied up is about the harness. AND IT CANNOT BE "
         "REPLACED BY `--prove-failure`: an assertion over a constant inverts and fires exactly as "
         "one over a measurement does, so inversion would be satisfied by a page that never built a "
         "tree at all.\n"
         "MEASURED SUBSETS, one run each at dpr 2 on Chrome 158, counted as the check's own red "
         "rows against 0 red in the plain phase: 7 red / 26 intact for arrange-holds-pixel, "
         "10 / 23 for tidy-moves-file and 1 / 32 for leaves-its-tree — so the first two worlds turn "
         "6 and 9 clauses of their own, plus `the page's own verdict is ok`, which both turn and "
         "which no control is named for. --negative no-isolation must come out BROKEN, and "
         "UNMEASURABLE rather than FAIL "
         "for constraint 40's reason — `FILES_METRICS`' pure functions import with no kernel at "
         "all, so proof 1's identities would be green over a window that does not exist.",
)
def check_m25(env: Env) -> None:
    performed = drive_gestures(env, "M25", timeout=M25_TIMEOUT)
    got = env.read(READ_M25, M25_SHAPE)
    if got["state"] == "error":
        env.unmeasurable(
            "www/m25.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured.%s" % (got["why"] or "no reason given", _page_blame(got)))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m25.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no `files` process runs, no window has a surface to drag inside and "
            "there is no session tree for a drop to land in.%s"
            % (got["why"] or "no reason given", _page_blame(got)))
    if got["state"] != "done":
        env.unmeasurable("www/m25.html never reached a terminal state (state=%r, phase=%r)%s"
                         % (got["state"], got["phase"], _page_blame(got)))
    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    env.expect_that("the kernel raised no error", not got["errors"],
                    {"errors": got["errors"][:4]})
    # A PROCESS THAT FAULTED DURING ITS OWN INIT READS DOWNSTREAM AS 'THE WINDOW NEVER OPENED', and
    # this page runs about twenty of them: the `files` window under test and every `rm`, `mkdir`,
    # `touch`, `sh`, `stat`, `wc`, `grep` and `ls` that builds and reads the tree. A swallowed
    # failure is a defect (CLAUDE.md, harness honesty).
    env.expect_that("no process faulted", not got["faults"],
                    {"faults": got["faults"][:4]})
    # THE RATIO, because every aim here is a viewport point computed from a CSS-px rect and the
    # program lays out in CSS px while its surface is DEVICE px. A figure labelled with a ratio it
    # was not taken at is what cost M11, M12 and M16 a milestone each (constraints 264, 297).
    env.expect_that("the page rendered at the ratio the run asked for",
                    abs(float(got["dpr"]) - VIEWPORT_SCALE) < 1e-6,
                    {"devicePixelRatio": got["dpr"], "viewportScale": VIEWPORT_SCALE})
    # AND IT WAS REALLY DRIVEN, TO THE EXACT COUNT. A CONSTANT AND NOT A FLOOR, which is M20's
    # through M23's reason: a `>=` would be green for a drive that died halfway, and neither of
    # M25's worlds stops a drag happening. Both counts, because `performed` is the driver's and
    # `gestureLog` is the page's, and a receipt the page never saw is a gesture nobody performed.
    env.expect_that("the page was really driven",
                    performed == M25_GESTURES and got["gestures"] == M25_GESTURES,
                    {"performed": performed, "want": M25_GESTURES,
                     "pageLogged": got["gestures"], "phase": got["phase"],
                     "notDriven": got["notDriven"]})
    # AND THE WORLD IS THE ONE ASKED FOR, from BOTH sides. `arrange_loose` is the page's own query
    # parameter and reaches the program on argv, so it is checked against the DOCUMENT;
    # `controlsInForce` is the HOST's report of the MODULE state it is running under, and a switch
    # another page in this realm left holding is a world nobody asked for.
    #
    # THE NON-EMPTY TEST IS WHAT STOPS THAT HALF BEING VACUOUS: a page that published no record
    # reads back as `{}`, and "no key is truthy" holds over an empty table.
    #
    # `tidy_moves_file` IS CHECKED THE SAME WAY AND MEANS SOMETHING ELSE: it is a SERVED-BYTES
    # fixture, so the parameter records the ASK and not the world. What says the world arrived is
    # the filesystem clause going red, which is why it is in that control's `failed` set and why
    # this clause cannot stand in for it.
    cfg = got["cfg"] or {}
    live = got["controls"] or {}
    env.expect_that(
        "the controls the page reports are the ones asked for",
        bool(cfg.get("proofs")) and bool(live)
        and not [key for key, value in live.items() if value]
        and bool(cfg.get("arrangeLoose")) == ("arrange_loose=1" in env.document)
        and bool(cfg.get("tidyMovesFile")) == ("tidy_moves_file=1" in env.document)
        and bool(cfg.get("leaveTree")) == ("leave_tree=1" in env.document),
        {"asked": cfg, "inForce": live, "document": env.document})

    for proof, table in _M25_PROOFS:
        _m25_record(env, got, proof, table)

    # AND THE SHARED VOLUME IS BACK TO WHAT IT WAS. One browser, one origin, one OPFS: this page's
    # tree outlives its own load and the next check navigates into the same session directory, so a
    # proof that keeps what it made is a harness changing the world it measures.
    #
    # BOTH READINGS, BECAUSE NEITHER ALONE SAYS IT. `rm -r -f` answers 0 over a path it never found,
    # so the exits say the removal RAN and the two `stat` refusals — each out of its own process —
    # say the paths are not there. A clause over the exits alone would be green for a page whose
    # tree was never built.
    #
    # NOT SCORED INTO A PROOF, so `the page's own verdict is ok` does not move with it: a page's
    # verdict is about the milestone and this is about the harness. --negative leaves-its-tree is
    # the run that says it is coupled to the removal, which inversion cannot.
    cleaned = got["cleaned"] or {}
    env.expect_that(
        "the proofs left nothing in the shared session tree",
        cleaned.get("skipped") is False and cleaned.get("removed") is True
        and cleaned.get("gone") is True,
        {"cleaned": cleaned})

    # THE EXACT STRING AND NOT A SUBSTRING TEST. `bad: apart` and `bad: arrange` name which proof
    # went, and a test that accepted any `bad:` would report the wrong world green. EVERY control
    # turns this one, which is why it is in each control's `failed` set.
    env.expect_that("the page's own verdict is ok", got["verdict"] == "ok",
                    {"verdict": got["verdict"], "notDriven": got["notDriven"],
                     "notes": got["notes"], "tree": got["tree"], "paths": got["paths"]})

    # AN ARTIFACT AND NOT AN ASSERTION. An arranged grid and an auto-laid-out one are the same
    # picture to a camera at this size, and a file that moved and one that did not are no picture
    # at all — every clause above reads a display-list op, a cell key, a byte count out of `wc` and
    # `grep`, or a `stat` row (constraint 40).
    env.shoot("m25-arrange")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m25.html", env.served_matches_disk(env.document),
                    "the m25.html served does not match www/m25.html on disk")
