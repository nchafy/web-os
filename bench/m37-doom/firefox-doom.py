#!/usr/bin/env python3
"""M37's second engine: does a Doom map render, and can a reader walk it, in Firefox?

Why this exists, in `CLAUDE.md`'s own words: "The suite drives Chrome only, and that has cost five
milestones." M4a shipped a window that could not be dragged in Firefox, M6 shipped a policy under
which no process started there, M11 placed a blur band at a constant pixel offset, M12 asserted a
dpr-2 window count, and `www/m17.html`'s bare URL threw before it rendered in BOTH engines -- every
one with the Chrome suite green. So: before a milestone is reported done, open it in a second
engine.

Why a renderer is a likely repeat. Three of this milestone's readings are engine-shaped:

  1. **dpr.** Firefox renders at dpr 1 on the reference machine (constraint 264) where Chrome
     drives at 2. The surface is 320x200 in both, because a surface is sized in SURFACE pixels and
     the page stretches it -- but the WINDOW is CSS px, so any geometry derived from a constant
     rather than from a measured rect is wrong here and nowhere else.
  2. **The canvas read-back.** Every pixel clause goes through `Surface.pixel`, and the two engines
     need not agree byte for byte about what `putImageData` then `getImageData` returns. If they
     disagree, this gate is where it shows.
  3. **The keys.** The page's own keyed phase dispatches `new KeyboardEvent(...)`, which is
     synthetic in BOTH engines, so loading `?proofs=1` says nothing about whether a reader's
     keyboard reaches the process. So this gate drives the bare URL separately with
     `input.performActions` -- real trusted input, `isTrusted === true`, verified by
     `scripts/bidi.py`'s own self-test -- clicks the canvas to focus it, and asserts the picture
     changed. A key path that works only for a synthetic event is a key path no reader has, and
     that is a claim `?proofs=1` cannot make in either engine.
     The presses are SPACED, and that is the measurement rather than a precaution: a press is one
     frame of movement (constraint 389), so eight of them inside one `performActions` is one
     frame of turn and moved a single colour channel by 1.

What it asserts: the page's own clauses, not a second opinion about what matters. That means this
gate goes red when Firefox disagrees about anything the proofs cover, including the renderer.

It also loads the bare URL, because that is the path a reader takes and `www/m17.html`'s defect was
invisible to every `?proofs=1` run in both engines (constraint 301).

    python3 bench/m37-doom/firefox-doom.py
    python3 bench/m37-doom/firefox-doom.py --headed
    python3 bench/m37-doom/firefox-doom.py --prove-failure   # the frame-row world MUST turn two

Kill Firefox by its automation profile and on its own line -- `pkill -9 -f "showup-firefox-"`.
`pkill -f firefox` matches the shell running it and `pkill -f "Firefox.app"` matches the reader's
own browser, which `CLAUDE.md` records as having killed a person's tabs four times in eight minutes.
`scripts/bidi.py` launches with `--profile $TMPDIR/showup-firefox-XXXX`, so that prefix appears in
this process's argv and in no other Firefox.

EXIT 0 ok, 1 a clause failed, 3 the page never reached a terminal state, 4 a control proved nothing.
"""
from __future__ import annotations

import pathlib
import sys
import time

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "bench" / "m26-desktop"))
sys.path.insert(0, str(REPO / "scripts"))

import probe as M26  # noqa: E402
import bidi  # noqa: E402

#: The served-bytes patch `--prove-failure` applies, and the clauses it must turn.
#:
#: It is the same world as `scripts/check.py --negative frame-row-offset`, from the same needle,
#: the two engines are scored against one break rather than two. A strip is a payload with its own
#: origin, so indexing it by the frame row sends every write for strips 1 to 3 past the end of a
#: 50-row buffer, where an out-of-bounds assignment is dropped.
#:
#: The anchor is checked before the run and the failure is loud. A gate that patched nothing and
#: reported a world it never produced is the worst case available here.
DOOM_REL = "src/bin/doom.mjs"
STRIP_ROW = "const dst = BITMAP_HEADER + (y - top) * W * 4;"
FRAME_ROW = "const dst = BITMAP_HEADER + y * W * 4;"

#: One, and the set is the Chrome control's. `pixels.every strip...` names the defect; the page's
#: own verdict is not in `flat`, so it is scored separately below.
#:
#: `pixels.and the sample is not one flat colour` was declared here too and MUST NOT be: it is an
#: anti-vacuity guard and not a consequence of this defect. `scripts/check.py`'s own `why` carries
#: the reasoning as its third correction, and both engines now measure it -- the alpha clause reads
#: one point per strip, which puts strip 0 into the sample, and this patch draws strip 0 CORRECTLY.
#: So the broken world still shows that strip's five sampled columns: 6 distinct colours over 25
#: matches, Chrome at dpr 2 and Firefox at dpr 1 agreeing to the digit. A declaration that over-
#: reaches refuses a correct tree, which is what it did here.
FRAME_ROW_MOVES = {
    "pixels.every strip on screen carries written pixels",
}

STATE = """JSON.stringify((() => {
  const M = globalThis.M37 || {};
  const flat = {};
  for (const [proof, clauses] of Object.entries(M.proofs || {})) {
    for (const [clause, ok] of Object.entries(clauses || {})) flat[proof + '.' + clause] = !!ok;
  }
  const r = M.readings || {};
  return {
    state: String(M.state || ''), verdict: String(M.verdict || ''), phase: String(M.phase || ''),
    errors: (M.errors || []).map(String), faults: (M.faults || []).map(String),
    notes: (M.notes || []).map(String),
    flat,
    map: r.map || null, live: r.live || null, gap: r.gap || null,
    flatOut: (r.phases || {})['flat-out'] || null,
    keyed: (r.phases || {}).keyed || null,
    pass: r.pass || 0, fail: r.fail || 0,
  };
})())"""

BARE = """JSON.stringify((() => {
  const M = globalThis.M37 || {};
  const surfaces = [];
  for (const el of document.querySelectorAll('#desktop canvas')) {
    surfaces.push(el.width + 'x' + el.height);
  }
  return { state: String(M.state || ''), verdict: String(M.verdict || ''),
           errors: (M.errors || []).map(String),
           windows: document.querySelectorAll('.window').length,
           buttons: [...document.querySelectorAll('.task-btn')].map((b) => b.textContent.trim()),
           surfaces };
})())"""


def load(ff, url, budget=240):
    ff.navigate(url)
    deadline = time.time() + budget
    got = {}
    while time.time() < deadline:
        got = ff.evaluate(STATE) or {}
        if got.get("state") in ("done", "failed", "aborted", "error"):
            return got
        time.sleep(0.5)
    return got


def patched_tree() -> dict[str, bytes]:
    text = (REPO / DOOM_REL).read_text(encoding="utf-8")
    if text.count(STRIP_ROW) != 1:
        raise SystemExit(
            "bench/m37-doom/firefox-doom.py is stale as a rig: %s contains %d occurrences of\n"
            "  %s\nso --prove-failure cannot be served. Fix the anchor rather than dropping the "
            "control." % (DOOM_REL, text.count(STRIP_ROW), STRIP_ROW))
    return {"/" + DOOM_REL: text.replace(STRIP_ROW, FRAME_ROW, 1).encode()}


def report(got) -> list[str]:
    flat = got.get("flat") or {}
    bad = sorted(k for k, v in flat.items() if not v)
    print("\nproofs in Firefox: %d of %d" % (len(flat) - len(bad), len(flat)))
    for k in bad:
        print("  FAIL  %s" % k)
    for n in got.get("notes") or []:
        print("  note: %s" % n)
    for e in got.get("errors") or []:
        print("  ERROR: %s" % e)
    return bad


def say_readings(got) -> None:
    m = got.get("map") or {}
    live = got.get("live") or {}
    flat = got.get("flatOut") or {}
    keyed = got.get("keyed") or {}
    gap = got.get("gap") or {}
    print("  map:   %s bytes, %s lumps, %s lines, %s sectors, %s things, %s segments a frame"
          % (m.get("bytes"), m.get("lumps"), m.get("lines"), m.get("sectors"), m.get("things"),
             m.get("segmentsPerFrame")))
    print("  rate:  %s fps flat out, frame mean %s ms, p95 %s ms  (node: %s fps, %s ms)"
          % (flat.get("fps"), flat.get("meanMs"), flat.get("p95Ms"),
             gap.get("fpsNode"), gap.get("frameMsNode")))
    print("  wall:  %s ms a frame, of which the program accounts %s and %s is outside its brackets"
          % (gap.get("wallMsPerFrame"), gap.get("accountedMsPerFrame"),
             gap.get("unattributedMsPerFrame")))
    print("  keys:  %s pressed, %s unrecognised; eye %s,%s @%s -> %s,%s @%s"
          % (keyed.get("keys"), keyed.get("unknownKeys"),
             keyed.get("startX"), keyed.get("startY"), keyed.get("startAng"),
             keyed.get("camX"), keyed.get("camY"), keyed.get("camAng")))
    print("  pixels: %s of %s matched, %s distinct, %s of %s strips written, %s moved on typing"
          % (live.get("matched"), live.get("of"), live.get("distinct"),
             live.get("stripsWritten"), live.get("strips"), live.get("moved")))


#: Where the live `doom` window is and what is on it, read through the shell's own host.
#:
#: The sample is the proofs page's own lattice and not one point per strip, measured. A first draft
#: sampled four points, one at each strip's middle row in the centre column, and reported 0 of 4
#: moved after eight real presses -- while 14 of these 25 moved on the same input. Those four sit
#: in the flat ceiling and flat floor of the start view, so they are the points a turn is least
#: likely to change. A sample chosen for the strip geometry is the wrong sample for a question
#: about the camera.
#:
#: `cx`/`cy` are the centre of the canvas in CSS px, which is the unit a click takes.
#: Which surface the click actually focused, by IDENTITY and not by class name.
#:
#: The first form of this test asked only whether `activeElement.className` contained "surface",
#: and a desktop carries two: `files` is a surfaced process whose canvas fills the work area. At
#: some window sizes doom's frame centre sits over that canvas, so the click focused `files`, the
#: assertion passed, and the 20 presses went to a process that ignores them -- reported as "0 of 25
#: lattice points changed" with doom still drawing its own 58 batches, which reads exactly like a
#: dead key path in the engine. It cost two browser runs and a bisect of a correct tree.
FOCUSED_SURFACE = """JSON.stringify((() => {
  const host = (globalThis.M37 || {}).host;
  const el = document.activeElement || {};
  const out = { on: String(el.className || ''), size: null, isDoom: false };
  if (!host) return out;
  for (const entry of host.frames.values()) {
    if (!entry.surface) continue;
    if (entry.surface.el !== el) continue;
    out.size = entry.surface.w + 'x' + entry.surface.h;
    out.isDoom = entry.surface.w === 320 && entry.surface.h === 200;
    return out;
  }
  return out;
})())"""

LIVE_WINDOW = """JSON.stringify((() => {
  const host = (globalThis.M37 || {}).host;
  if (!host) return null;
  for (const entry of host.frames.values()) {
    if (!entry.surface || entry.surface.w !== 320 || entry.surface.h !== 200) continue;
    const r = entry.surface.el.getBoundingClientRect();
    const pts = [];
    for (let j = 1; j <= 5; j += 1) {
      for (let i = 1; i <= 5; i += 1) {
        pts.push(entry.surface.pixel(Math.round(320 * i / 6), Math.round(200 * j / 6)));
      }
    }
    /* The window's own taskbar button, so this gate can RAISE it the way a reader does. Its
       centre is not clickable when another frame is stacked over it, which is not a layout bug:
       `term` is staged last and the kernel cascades it down-right over whatever came before. */
    let btn = null;
    for (const el of document.querySelectorAll('.task-btn')) {
      if (!el.textContent.includes('doom')) continue;
      const b = el.getBoundingClientRect();
      btn = { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
      break;
    }
    return { id: entry.id, batches: entry.surface.batches, pts, btn,
             cx: Math.round(r.left + r.width / 2), cy: Math.round(r.top + r.height / 2) };
  }
  return null;
})())"""

#: The viewport the whole gate runs at. Wide enough that the work area floats windows rather than
#: maximizing them (constraint 369) and that doom's 960x600 frame is not clamped.
VIEW_W = 1400
VIEW_H = 900

#: How the presses are sent, and why not in one call. `bidi.press(times=n)` puts every keyDown and
#: keyUp into ONE `input.performActions`, so all n arrive inside one frame -- and a press is one
#: frame of movement (constraint 389), so n presses in one frame is ONE frame of turn, about
#: 0.0088 rad. Measured: that moved a single colour channel by 1. Spacing them puts each in its own
#: frame, so the turn accumulates to about 1.3 rad over 20.
#:
#: And each press is HELD for a measured duration rather than tapped, which is what made this
#: clause intermittent: `press` leaves nothing between the keyDown and the keyUp, so both records
#: can land in one of the program's polls and the key reads as never held. The program turns once
#: per TIC HELD, so that is zero turn -- and it is a race, not a defect, since vanilla's
#: `G_BuildTiccmd` drops a tap spanning no tic boundary too. Measured on one tree: 0 of 25 points
#: changed in one run and 20 of 25 in the next. `bidi.hold_key` is the primitive.
TURN_PRESSES_LIVE = 20
TURN_GAP_S = 0.05

#: How long each ArrowLeft is held down, in milliseconds. The program's tic is 28 ms, so this is
#: comfortably more than one and the key cannot be missed by a poll; the pause rides inside the
#: action list so the driver owns the timing.
TURN_HOLD_MS = 60

#: How many of the 25 must move. A MAJORITY and not all of them, because a turn far enough can land
#: a point back on a colour it already had: measured 14 of 25 at one frame of turn, 25 of 25 at 20
#: frames, and 20 of 25 at 40. A clause demanding 25 would be tuned to one press count.
TURN_MOVED_MIN = 13


def trusted_keys_walk(ff) -> bool:
    """Press real keys at the live window and assert the picture moved.

    This is the clause `?proofs=1` cannot make in either engine: the page's keyed phase dispatches
    a synthetic `KeyboardEvent`, so it proves the handler and not the route from a keyboard. Here
    the window is CLICKED to focus it -- asserted, because a key sent to an unfocused canvas
    reaches nothing and would read as a dead key path -- and then `input.performActions` sends the
    keys, which arrive with `isTrusted === true`.

    It asserts that the frame CHANGED and not what it changed to. A turn by this many frames is a
    camera this gate cannot predict, which is why the arithmetic is the proofs page's and only the
    picture is this one's.
    """
    before = ff.evaluate(LIVE_WINDOW)
    if not before:
        print("  trusted keys: FAIL  no live 320x200 window to type at")
        return False
    # Raise first, then click the canvas -- the reader's own sequence, both with trusted input.
    # `term` is staged last and the kernel cascades it down-right, so the doom frame's centre is
    # under the terminal on a staged desktop: a run that clicked straight at the canvas focused
    # `PRE.terminal` and the focus clause below caught it. A gate that then sent keys would have
    # reported a dead key path over a product that was fine.
    if not before.get("btn"):
        print("  trusted keys: FAIL  no `doom` taskbar button to raise the window with")
        return False
    ff.click(before["btn"]["x"], before["btn"]["y"])
    time.sleep(0.4)
    before = ff.evaluate(LIVE_WINDOW) or before
    ff.click(before["cx"], before["cy"])
    time.sleep(0.3)
    focused = ff.evaluate(FOCUSED_SURFACE)
    if not (focused or {}).get("isDoom"):
        print("  trusted keys: FAIL  the click focused %r rather than doom's own 320x200 surface "
              "(className %r), so the keys went to another process and this clause would be "
              "about the click"
              % ((focused or {}).get("size"), (focused or {}).get("on")))
        return False
    before = ff.evaluate(LIVE_WINDOW) or before
    for _ in range(TURN_PRESSES_LIVE):
        ff.hold_key("ArrowLeft", TURN_HOLD_MS)
        time.sleep(TURN_GAP_S)
    time.sleep(0.5)
    after = ff.evaluate(LIVE_WINDOW) or before
    moved = sum(1 for a, b in zip(before["pts"], after["pts"]) if a != b)
    drew = after["batches"] - before["batches"]
    ok = moved >= TURN_MOVED_MIN and drew > 0
    print("  trusted keys: %s  %d real spaced ArrowLeft presses, %d further batches, %d of %d "
          "lattice points changed (floor %d)"
          % ("ok  " if ok else "FAIL", TURN_PRESSES_LIVE, drew, moved, len(before["pts"]),
             TURN_MOVED_MIN))
    if not ok:
        print("    before: %s\n    after:  %s" % (before["pts"][:5], after["pts"][:5]))
    return ok


def main(argv=None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    headed = "--headed" in argv
    prove = "--prove-failure" in argv

    httpd, port = M26.serve_repo({})
    base = "http://127.0.0.1:%d" % port
    try:
        with bidi.Firefox(headless=not headed) as ff:
            # The desktop's size is NOT a free variable. Without this the headless window's size
            # varied run to run -- measured work areas of 1070x399, 1086x564 and 1304x564 across
            # four runs of one tree -- and where the doom frame lands in the cascade follows it. A
            # gate whose subject depends on an uncontrolled layout cannot tell a tree change from a
            # window size, which is what it did: two reds on a correct tree (431).
            ff.set_viewport(VIEW_W, VIEW_H)
            print("firefox: %s" % ff.evaluate("navigator.userAgent"))
            print("dpr:     %s" % ff.evaluate("String(devicePixelRatio)"))

            got = load(ff, "%s/www/m37.html?proofs=1" % base)
            if got.get("state") not in ("done", "failed"):
                print("FATAL the page never reached a terminal state in Firefox "
                      "(state=%r phase=%r)" % (got.get("state"), got.get("phase")))
                for e in got.get("errors") or []:
                    print("  ERROR:", e)
                return 3
            bad = report(got)
            say_readings(got)
            rc = 0 if not bad else 1

            # The bare URL, which is the path a reader takes. `www/m17.html` threw before it
            # rendered in both engines while every `?proofs=1` run stayed green (constraint 301),
            # and the only thing that caught it was a gate that loaded the product.
            live = {}
            ff.navigate("%s/www/m37.html" % base)
            deadline = time.time() + 240
            while time.time() < deadline:
                live = ff.evaluate(BARE) or {}
                if live.get("verdict") == "live" or live.get("state") in ("error", "aborted"):
                    break
                time.sleep(0.5)
            # A desktop with no 320x200 backing store is a desktop where `doom` did not draw, and
            # that is the half a `state: live` cannot see.
            surfaced = "320x200" in (live.get("surfaces") or [])
            named = any("doom" in b for b in (live.get("buttons") or []))
            ok_live = (live.get("verdict") == "live" and not live.get("errors")
                       and surfaced and named)
            print("\nbare URL: %s  state=%r verdict=%r windows=%s surfaces=%s buttons=%s"
                  % ("ok  " if ok_live else "FAIL", live.get("state"), live.get("verdict"),
                     live.get("windows"), live.get("surfaces"), live.get("buttons")))
            for e in live.get("errors") or []:
                print("  ERROR:", e)
            if not ok_live:
                rc = 1
            elif not trusted_keys_walk(ff):
                rc = 1

            if prove:
                httpd.shutdown()
                httpd, port2 = M26.serve_repo(patched_tree())
                base2 = "http://127.0.0.1:%d" % port2
                world = load(ff, "%s/www/m37.html?proofs=1" % base2)
                if world.get("state") not in ("done", "failed"):
                    print("\ncontrol frame-row-offset: the page never reached a terminal state")
                    return 3
                cflat = world.get("flat") or {}
                flat0 = got.get("flat") or {}
                moved = {k for k, v in cflat.items() if not v and flat0.get(k) is True}
                print("\ncontrol frame-row-offset: moved %s" % sorted(moved))
                print("  verdict: %r  (pass %s, fail %s)"
                      % (world.get("verdict"), world.get("pass"), world.get("fail")))
                cl = world.get("live") or {}
                print("  strips written: %s of %s, distinct %s, matched %s of %s"
                      % (cl.get("stripsWritten"), cl.get("strips"), cl.get("distinct"),
                         cl.get("matched"), cl.get("of")))
                if moved != FRAME_ROW_MOVES:
                    print("control frame-row-offset: proved nothing\n  declared: %s\n  moved: %s"
                          % (sorted(FRAME_ROW_MOVES), sorted(moved)))
                    return 4
                if world.get("verdict") != "red":
                    print("control frame-row-offset: proved nothing -- the page's own verdict "
                          "stayed %r" % world.get("verdict"))
                    return 4
                print("control frame-row-offset: moved exactly its declared set, and the page's "
                      "own verdict went red")
                return 0

            print("\nM37 firefox: %s" % ("ok" if rc == 0 else "FAILED"))
            return rc
    finally:
        httpd.shutdown()


if __name__ == "__main__":
    raise SystemExit(main())
