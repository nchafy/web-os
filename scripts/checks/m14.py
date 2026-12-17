"""The m14 check, split out of check.py, which imports this module at its bottom."""

from png import Image as Png, band_profile, transition

from check import (
    Control, Env, M11_BAND_ROWS, M11_REACH_CSS, M11_SPAN_MIN, M11_SPREAD_MAX, M11_STEP_MIN,
    M14_DOCUMENT, M14_LABELS, M14_READY, M14_SHAPE, READ_M14, Root, VIEWPORT_SCALE, _relative,
    check, drive_gestures,
)


@check(
    name="m14",
    milestone="m14",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.NO_SNAP_HYSTERESIS,
              Control.NO_WORKAREA, Control.NO_GROUP, Control.NO_ITEMS,
              Control.ARRANGE_NEEDS_BYTES),
    labels=M14_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M14_DOCUMENT,
    ready_expr=M14_READY,
    ready_what="globalThis.M14 reaching done/aborted/error, or asking for its first gesture "
               "(www/m14.html)",
    ready_timeout=420.0,
    refusal_expr="globalThis.M14 && globalThis.M14.state",
    refusal_want="aborted",
    note="THE LAST ROW OF THE WINDOW HALF: Aero Snap, the Superbar, jump lists, the tray and the "
         "desktop. `PLAN.md` §5 costs it at six days and names the thresholds — 'snap arms at 1 px "
         "of pointer-to-edge, releases at 20 px of drag-out, 50 px side-move to restore a "
         "top-maximized window. Both edges of every threshold get checked, because a threshold on "
         "a continuous input without hysteresis oscillates'. All three are here, and both edges of "
         "both release thresholds are driven with a real pointer.\n"
         "WHERE THE SHELL LIVES, AND WHY. The taskbar, the start menu and the desktop's icons are "
         "PAGE-SIDE chrome (`docs/DECISIONS.md` D39). A display list has no text op and no image "
         "op, and a `WEV_POINTER` is only delivered while a button is down — so a process-drawn "
         "Superbar could have neither labels nor hover, and a rubber band is not expressible as a "
         "stream of filled rectangles. What keeps it honest is that its CONTENTS come from a "
         "process: `src/bin/desktop.mjs` reads `/usr/bin` and `/desktop` and publishes rows "
         "through `win_items`, and `--negative no-items` is the world where those rows are "
         "dropped — a page drawing a hard-coded list would look identical.\n"
         "AND `docs/research/09-hobbyist-os-actions.md` §4's SECOND ENDPOINT IS NOT NEEDED HERE, "
         "which is a conclusion rather than a shortcut: a taskbar needs cross-process window "
         "enumeration no ordinary client may have, and the page already holds every window's frame "
         "because `win-create` built it. A taskbar as a PROCESS would need that endpoint.\n"
         "M12's OWN OPEN ITEM IS CLOSED BY A RUN. It recorded that 'minimize, snap and peek are "
         "not among the events [the blur governor] sees, because they do not exist yet' and that "
         "'nothing has yet driven a minimize through it, so the claim that the list is covered "
         "rests on the shape of the ABI rather than on a run'. Proof 3 is that run: the window's "
         "ring cost goes to zero and the governor's input drops by exactly that much.\n"
         "negative controls: --negative no-snap-hysteresis is `PLAN.md`'s own — the release "
         "collapses onto the arm, so the 19 px and 49 px HOLDS fail while both releases still "
         "work. --negative no-workarea maximizes to the desktop, so a window covers the taskbar. "
         "--negative no-group keys buttons by window, which is the pre-Windows-7 bar. "
         "--negative no-items drops every published row, so the shell has nothing to show. "
         "--negative no-isolation must come out BROKEN: no SAB, no kernel, and a taskbar with "
         "nothing behind it.",
)
def check_m14(env: Env) -> None:
    performed = drive_gestures(env, "M14", timeout=400.0)

    got = env.read(READ_M14, M14_SHAPE)

    if got["state"] == "error":
        env.unmeasurable(
            "www/m14.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured." % (got["why"] or "no reason given"))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m14.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no process runs, no window is framed and no desktop process "
            "publishes a row." % (got["why"] or "no reason given"))
    if got["state"] != "done":
        env.unmeasurable("www/m14.html never reached a terminal state (state=%r)" % got["state"])

    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    env.expect_that("the kernel raised no error", not got["errors"],
                    "kernel errors: %s" % "; ".join(got["errors"][:4]))
    # EVERY GESTURE THIS PAGE NEEDS IS REAL, and the count is asserted: a page that finished without
    # asking for one would have measured a desktop nobody touched.
    env.expect_that("the page was really driven",
                    performed >= 20 and got["gestures"] == performed,
                    {"performed": performed, "pageLogged": got["gestures"]})
    cfg = got["cfg"] or {}

    def ev(name):
        return (got[name] or {}).get("evidence") or {}

    def section_ok(name):
        row = got[name]
        return bool(row and row.get("ok"))

    # THE WORLD IS ASSERTED TO BE THE ONE ASKED FOR, read back out of the two modules that own the
    # switches rather than out of the page's query parsing.
    sb = ev("superbar")
    live = {**(ev("snap").get("controls") or {}), **(sb.get("controls") or {})}
    env.expect_that("the controls the page reports are the ones asked for",
                    bool(sb.get("controls")) is True
                    and (sb["controls"].get("noGroup") is bool(cfg.get("noGroup"))),
                    {"asked": cfg, "inForce": live, "shell": sb.get("controls")})

    # ---- PROOF 1: snap, at both edges of both thresholds -------------------------------------
    s = ev("snap")
    env.expect_that("snap ok", section_ok("snap"), s)
    # THE GHOST IS PART OF THE CONTRACT: it promises where the window will land, and a preview that
    # promised a different rectangle would be worse than none.
    env.expect_that("the ghost promised the box the window took",
                    s.get("ghostPromisedWhatItTook") is True,
                    {"armed": s.get("armed")})
    env.expect_that("a release at the edge snaps to the half of the work area",
                    s.get("snappedToTheHalf") is True,
                    {"snapped": s.get("snapped"), "workArea": s.get("workArea")})
    # BOTH EDGES OF THE FIRST THRESHOLD. The hold is what `--negative no-snap-hysteresis` breaks;
    # the release is what makes the hold more than a window that cannot be dragged at all.
    env.expect_that("a 19 px drag-out HOLDS the snap", s.get("heldAt19") is True,
                    {"held19": s.get("held19"), "releaseAt": s.get("release")})
    env.expect_that("and a 21 px drag-out releases it", s.get("releasedAt21") is True,
                    {"released21": s.get("released21")})
    # THE CRITIC'S FIRST FINDING, AS A CHECK. An undock re-anchors the frame so the hand keeps its
    # place in the caption, and the `win-show` that answers it used to overwrite that geometry with
    # the restore box — so a window dragged out of a snap jumped back to where it had been before
    # the snap, out from under the pointer holding it.
    env.expect_that(
        "and the window stays under the pointer rather than going back where it came from",
        s.get("stayedUnderThePointer") is True,
        {"released21": s.get("released21"), "preSnap": s.get("preSnapBox")})
    env.expect_that("a drag to the top maximizes to the work area",
                    s.get("maximizedFromTheTop") is True,
                    {"armedMax": s.get("armedMax"), "maximized": s.get("maximized")})
    # AND BOTH EDGES OF THE SECOND, which is a different measurement for a stated reason: a
    # maximized window's caption is at the top of the work area, so a user reaching for it drags
    # downward constantly and a total-distance rule would un-maximize on every brush.
    env.expect_that("a 49 px side-move HOLDS the maximize", s.get("heldAt49") is True,
                    {"held49": s.get("held49"), "releaseAt": s.get("maxRelease")})
    env.expect_that("and a 51 px side-move releases it", s.get("releasedAt51") is True,
                    {"released51": s.get("released51")})

    # ---- PROOF 2: the work area ---------------------------------------------------------------
    w = ev("workarea")
    env.expect_that("workarea ok", section_ok("workarea"), w)
    env.expect_that("the strip the shell reserved is the strip the bar occupies",
                    w.get("reservationMatchesTheBar") is True,
                    {"reserved": w.get("reserved"), "barHeight": w.get("taskbarHeight"),
                     "workArea": w.get("workArea"), "desk": w.get("desk")})
    env.expect_that("a maximized frame stops at the bar rather than covering it",
                    w.get("stopsAtTheBar") is True,
                    {"frame": w.get("frame"), "barTop": w.get("barTop")})
    env.expect_that("and the kernel records the work area's height",
                    w.get("kernelRecordsIt") is True,
                    {"kernel": w.get("kernel"), "workArea": w.get("workArea")})

    # ---- PROOF 3: minimize is an area-changing event ------------------------------------------
    m = ev("minimize")
    env.expect_that("minimize ok", section_ok("minimize"), m)
    env.expect_that("the frame left the screen", m.get("frameWentAway") is True,
                    {"hidden": m.get("frameHidden"), "minimized": m.get("minimizedList")})
    env.expect_that("a minimized window is charged no blurred area",
                    m.get("chargedNothing") is True,
                    {"before": m.get("costBefore"), "after": m.get("costAfter"),
                     "ringCss": m.get("ringCss"), "dprSq": m.get("dprSq")})
    # M12's OWN OPEN ITEM, CLOSED BY A RUN: constraint 49 lists minimize among the events an
    # admission controller must see, and until M14 nothing had ever driven one through it.
    env.expect_that("and the governor's input dropped by exactly that window's ring",
                    m.get("governorSawIt") is True,
                    {"allGlassBefore": m.get("allGlassBefore"),
                     "allGlassAfter": m.get("allGlassAfter"), "cost": m.get("costBefore")})
    env.expect_that("while its taskbar button stayed, so there is a way back",
                    m.get("stillOnTheBar") is True,
                    {"buttons": m.get("taskbarButtons"), "state": m.get("buttonState")})

    # ---- PROOF 4: the Superbar ----------------------------------------------------------------
    env.expect_that("superbar ok", section_ok("superbar"), sb)
    env.expect_that("two windows of one program are one button", sb.get("grouped") is True,
                    {"groups": sb.get("groups"), "buttons": sb.get("buttons"),
                     "frames": sb.get("frames"), "wanted": sb.get("wanted")})
    env.expect_that("a real click raises the group", sb.get("raisedOnClick") is True,
                    {"before": sb.get("stackBefore"), "after": sb.get("stackAfter")})
    env.expect_that("and a second click on the front group lists its windows",
                    sb.get("listedItsWindows") is True,
                    {"popup": sb.get("popupKind"), "thumbs": sb.get("thumbs")})

    # ---- PROOF 5: the jump list ---------------------------------------------------------------
    j = ev("jumplist")
    env.expect_that("jumplist ok", section_ok("jumplist"), j)
    env.expect_that("the jump list shows the rows the program published, plus the shell's own Close",
                    j.get("showsTheProgramsRows") is True,
                    {"published": j.get("jumpRows"), "onScreen": j.get("popupRows"),
                     "popup": j.get("popupKind")})
    # A PID IS THE EVIDENCE. The row said "open a terminal"; the kernel validated the index against
    # the list it holds; the desktop process got a `WEV_ITEM` and spawned.
    env.expect_that("and a real click on one reached the program, which spawned",
                    j.get("reachedTheProgram") is True,
                    {"before": j.get("procsBefore"), "after": j.get("procsAfter"),
                     "waitedMs": j.get("spawnedMs")})

    # ---- PROOF 6: the desktop's icons ---------------------------------------------------------
    i = ev("icons")
    env.expect_that("icons ok", section_ok("icons"), i)
    # THE DESKTOP FOLDER'S OWN FILES, BY THE NAME A READER SEES. M25 moved the icons from rows the
    # page drew to the entries of `${sessionDir}/Desktop` drawn by a process (D43), so the clause is
    # that the base's shortcuts are on screen under their `.desktop` entries' `Name` — `Computer` is
    # `src/skel/Desktop/computer.desktop`'s. The dock's row counts travel in the evidence beside it,
    # because a desktop that drew nothing and a dock that published nothing are two failures.
    env.expect_that("the icons drawn are the desktop folder's own files",
                    i.get("drewTheDesktopFolder") is True,
                    {"drawn": i.get("labels"), "grid": i.get("grid"),
                     "surfaced": i.get("surfaced"), "dockRows": i.get("deskRowsPublished"),
                     "aimError": i.get("aimError")})
    env.expect_that("the start menu lists programs read from the filesystem",
                    i.get("menuListsPrograms") is True,
                    {"rows": i.get("menuRows"), "published": i.get("menuRowsPublished")})
    env.expect_that("and a real double-click started the program a row names",
                    i.get("startedAProgram") is True,
                    {"framesBefore": i.get("framesBefore"), "framesAfter": i.get("framesAfter"),
                     "waitedMs": i.get("openedMs"), "titles": i.get("newTitles")})

    # ---- PROOF 7: every mouse action on the desktop -------------------------------------------
    mo = ev("mouse")
    env.expect_that("mouse ok", section_ok("mouse"), mo)
    # THE SELECTION IS READ OFF THE FILL THE PROGRAM DREW, by name. A live `files` publishes no
    # account and a canvas carries no `aria-selected`, so the mark is the only channel — and in a
    # grid the selected mark and the lit one are the same op at the same rectangle, which is why
    # `www/deskgrid.mjs` keys on the colour `FILES_METRICS` exports.
    env.expect_that("a real rubber band selects what it touches", mo.get("bandSelected") is True,
                    {"selected": mo.get("afterBand"), "names": mo.get("names"),
                     "band": mo.get("band"), "why": mo.get("why")})
    # ADDS AND DOES NOT REPLACE, which is the half a plain click would also satisfy: the set grew by
    # one AND everything in it before is still in it. META and not Ctrl, because on macOS a
    # Ctrl-click IS the secondary click (`www/m14.html` carries the measurement).
    env.expect_that("a modifier-click adds to the selection", mo.get("ctrlAdded") is True,
                    {"before": mo.get("afterBand"), "after": mo.get("afterCtrlClick"),
                     "at": mo.get("ctrlClickAt")})
    env.expect_that("a drag moves an icon", mo.get("dragMovedIt") is True, {"icon": mo.get("icon")})
    # THE DROP TAKES A CELL. Three separate assertions, because each alone passes for something
    # broken: ON a cell says a grid exists at all — `cellOfItem` scans the published boxes, so a
    # label drawn between cells is inside none, which is the `--arrange-loose` world; the NEAREST
    # FREE cell says the program resolved the release the way its own `nearestFreeCell` does rather
    # than snapping everything to one square; and the owed cell NOT being the one it came from is
    # what makes the other two capable of failing — a release that resolved to the item's own cell
    # makes "it snapped" and "it did not move" the same picture.
    env.expect_that("a dropped icon lands exactly on a grid cell", mo.get("dropOnGrid") is True,
                    {"grid": mo.get("grid"), "icon": mo.get("icon")})
    env.expect_that("and on the NEAREST cell to where it was let go",
                    mo.get("tookNearestCell") is True,
                    {"grid": mo.get("grid"), "icon": mo.get("icon")})
    env.expect_that("and the drop it snapped from was itself off-grid",
                    mo.get("dropWasOffGrid") is True,
                    {"owed": (mo.get("icon") or {}).get("owed"),
                     "from": (mo.get("icon") or {}).get("from"), "grid": mo.get("grid")})
    # NO TWO ICONS IN ONE SQUARE, and the count is asserted too: every name the program drew is on
    # a distinct cell. Snapping is what made a collision reachable at all — before it a dropped icon
    # sat between cells and never exactly on one — and `arrangeCells` reserves the arranged cells
    # first for exactly this reason.
    env.expect_that("and no two icons share a position", mo.get("noneStacked") is True,
                    {"spots": mo.get("spots"), "names": mo.get("names")})
    # AND IT STAYS ACROSS A REDRAW, which is what makes it an ARRANGEMENT rather than a transient.
    # The trigger is the program's own re-list (F5), and the arrangement is keyed by NAME — so a
    # re-list that renumbers every row must not move it (constraint 322).
    env.expect_that("and it stays there across a redraw", mo.get("stayedPut") is True,
                    {"afterRedraw": mo.get("afterRedraw"), "icon": mo.get("icon")})
    # AND EVERY ICON IS REACHABLE — one of the two checks `MILESTONES.md` §M25 item 6 records this
    # milestone as owing, which is the fixed-bug-becomes-a-check rule. The page-side view bounded
    # its grid by the VIEWPORT, so a slot past the last cell overflowed RIGHT inside an
    # `overflow: hidden` view: item 128 at x = 1384 in a 1280 px box, drawn nowhere and clickable
    # nowhere (constraint 320). `gridOf` bounds the runs by the LISTING, so no such slot exists.
    # WHAT A READER CAN REACH and not an arithmetic identity: `lanes * runs >= n` would hold for a
    # grid drawn off the side of the canvas, so each icon's cell centre is put through the same
    # viewport test every aim on that page applies.
    env.expect_that("and every icon is reachable", mo.get("everyIconReachable") is True,
                    {"reach": mo.get("reach"), "grid": mo.get("grid")})
    # ---- M26: AND AN ICON WITH NOTHING TO OFFER MOVES TOO -------------------------------------
    #
    # THE CLAUSES ABOVE ARE ABOUT A `.desktop` FILE, WHICH IS THE ONE KIND OF DESKTOP ROW THAT HAS
    # BYTES. `std.FORMAT_BY_EXT` maps `.desktop` to `DOBJ_TEXT`, so `startDrag` publishes a data
    # object for it and the arrangement could ride the `WEV_DROP` the kernel delivers. A row with no
    # format publishes nothing and got no drop, so it could not be arranged at all — and the two
    # `SKEL_LINKS` symlinks a desktop ships are exactly that. MEASURED on the bare URL with every
    # clause above green: `Computer {lane:0} -> {lane:0}` and `Home {lane:1} -> {lane:1}`, both with
    # the kernel opening no drag session, against `Programs {lane:2} -> {lane:4}` which moved. Half
    # the shipped icons could not be moved and the whole suite was green.
    #
    # THE PRECONDITION IS ITS OWN CLAUSE AND COMES FIRST. `host.stats.drags` unchanged across the
    # gesture is what says no data object existed for it; without that reading the two clauses after
    # it would be a second copy of the drag above the moment `names[0]` gained a format.
    env.expect_that("a drag of an icon with no bytes to offer opens no drag session",
                    mo.get("bareDragOpenedNoSession") is True,
                    {"bareIcon": mo.get("bareIcon")})
    env.expect_that("and it moves anyway, because an arrangement is a layout and not a transfer",
                    mo.get("bareDragMovedIt") is True, {"bareIcon": mo.get("bareIcon")})
    env.expect_that("and it takes the NEAREST free cell to where it was let go",
                    mo.get("bareTookNearestCell") is True, {"bareIcon": mo.get("bareIcon")})

    # ---- PROOF 8: the tray --------------------------------------------------------------------
    t = ev("tray")
    env.expect_that("tray ok", section_ok("tray"), t)
    env.expect_that("the tray clock advances", t.get("clockAdvances") is True,
                    {"before": t.get("clock"), "after": t.get("clockAfter"),
                     "waitedMs": t.get("tickedMs")})
    # PEEK IS A LOOK AND NOT AN ACTION, which is the whole of what makes it safe: nothing is
    # minimized, so there is nothing to undo.
    env.expect_that("hovering Show desktop peeks, and changes no window's state",
                    t.get("peeking") is True and t.get("peekChangedNothing") is True,
                    {"peeking": t.get("peeking"), "states": t.get("statesWhilePeeking")})
    env.expect_that("a click minimizes every window while the desktop itself stays",
                    t.get("minimizedAll") is True and t.get("desktopStayed") is True,
                    {"waitedMs": t.get("minimizedAllMs"), "desktopState": t.get("desktopState")})
    env.expect_that("and a second click puts them all back", t.get("restoredAll") is True,
                    {"waitedMs": t.get("restoredAllMs")})

    # ---- PROOF 9: the glass, out of the pixels ------------------------------------------------
    px = ev("pixels")
    env.expect_that("pixels ok", section_ok("pixels"), px)
    env.expect_that("the taskbar is a glass strip and asks for a blur",
                    px.get("barIsAStrip") is True and px.get("filterPresent") is True,
                    {"filter": (px.get("barBand") or {}).get("filter"),
                     "isStrip": px.get("barIsAStrip")})

    shot = env.shoot("m14-shell")
    try:
        img = Png.decode(shot.read_bytes())
    except Exception as error:                 # noqa: BLE001 - named, never swallowed
        env.unmeasurable("the screenshot at %s could not be decoded (%s), so no pixel below was "
                         "measured" % (_relative(shot), error))
    dpr = px.get("dpr") or VIEWPORT_SCALE
    seam = int(px.get("seamDeviceX") or 0)

    def band(spec):
        if not spec:
            return None
        try:
            _, lumas = band_profile(
                img, seam_x=seam, y=int(spec["y"]), rows=int(spec.get("rows") or M11_BAND_ROWS),
                dpr=dpr, reach_css=M11_REACH_CSS)
        except Exception:                      # noqa: BLE001 - the decoder raises on a bad read
            return None
        return transition(lumas)

    bare = band(px.get("bareBand"))
    bar = band(px.get("barBand"))
    # THE REFERENCE FIRST, which is M11's and M12's rule: over a flat backdrop `blur(flat) == flat`,
    # so "spread" would be satisfied with the blur switched off and the clause would be about a
    # constant (constraint 50).
    env.expect_that("the BARE backdrop reads as a hard step, so the seam is real",
                    bare is not None and bare.concentration >= M11_STEP_MIN and bare.span >= 64.0,
                    {"bare": bare.as_dict() if bare else None, "seamDeviceX": seam,
                     "band": px.get("bareBand"), "shot": _relative(shot)})
    # AND THE BAR ITSELF BLURS IT. `aero-strip` in the DOM and a blur that happened are different
    # claims, and only the second is the product — M11's lesson applied to M14's one new surface.
    env.expect_that("and the taskbar's own band reads as a spread ramp",
                    bar is not None and bar.concentration <= M11_SPREAD_MAX
                    and bar.span >= M11_SPAN_MIN,
                    {"bar": bar.as_dict() if bar else None, "band": px.get("barBand"),
                     "want": {"concentrationAtMost": M11_SPREAD_MAX,
                              "spanAtLeast": M11_SPAN_MIN},
                     "bareForComparison": bare.as_dict() if bare else None})

    env.expect("verdict is ok", got["verdict"], "ok")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m14.html", env.served_matches_disk(env.document),
                    "the m14.html served does not match www/m14.html on disk")
