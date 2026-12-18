#!/usr/bin/env python3
"""CAN `img` OPEN A FILE A READER WOULD ACTUALLY HAVE? The measurement the format work skipped.

    python3 bench/img-formats/bigfile.py            # the measurement
    python3 bench/img-formats/bigfile.py --headed   # watch it
    python3 bench/img-formats/bigfile.py --controls # the controls, and the cases each declares
    python3 bench/img-formats/bigfile.py --control object-round-trip
                                                    # ...the world a reader reported: `openFile`
                                                    # round-trips a file through a data object, so
                                                    # DOBJ_MAX_BYTES becomes a file-size ceiling

A reader reported that `img` fails to open a 1,836x1,232 PNG screenshot of 1,435,534 bytes. Every
figure in this directory was taken against `/usr/share/logo.png` at 146 bytes, so the format
measurement was made four orders of magnitude under the first ceiling it would meet.

WHAT A CORRECT RESULT LOOKS LIKE. Every size opens and draws through `-f`, whatever the route is
offered. A size that opens under the object ceiling and refuses above it is this probe's whole
subject, and the refusal must name the ceiling it hit rather than reporting something else.

THE DROP ROUTE IS MEASURED TOO AND IS A SEPARATE FACT. `HostFiles.deliver` offers a host drop as
`DOBJ_PATHS`, so what reaches a viewer is a path list; whether `img` draws a dropped screenshot is
about the formats it takes and not about any size.
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent.parent
sys.path.insert(0, str(REPO / "scripts"))

import cdp          # noqa: E402  the project's one CDP driver
import serve        # noqa: E402  the project's one static server, COOP/COEP and ranges

DOC = "/bench/img-formats/bigfile.html"
DEADLINE_S = 300.0

#: The clause this probe exists for, named once and read by the gate below.
#: The two clauses, one per ROUTE, because the report is two defects and each route found one of
#: them: `-f` wrote the file's bytes into a data object and met its ceiling, and a drop was refused
#: for its FORMAT at every size. One clause over the pool would be satisfied by either fix alone.
OPEN_CLAUSE = "every size opens and draws through -f"
DROP_CLAUSE = "every size opens and draws when it is dragged in"
ROUTES = {"-f": OPEN_CLAUSE, "drop": DROP_CLAUSE}

#: The viewer this probe is about. The controls patch it ON DISK and revert in a `finally`, because
#: the page loads it from the server: there is no query parameter that can put the defect back, and
#: a control assembled in the probe would be a world the probe designed rather than one this program
#: can produce (`bench/writable-base/probe.mjs`'s `store-not-the-reader` is the same reasoning).
VIEWER = REPO / "src" / "bin" / "img.mjs"

#: What `openFile` does now: hand the file's bytes straight to the painter.
_DIRECT = """    row.offered = [fmtName(format)];
    return showBytes(format, body, `file ${path}`, row);"""

#: ...and what it did before, which put `DOBJ_MAX_BYTES` in front of every file. Kept verbatim as
#: the control rather than described, so the world under test is the world that shipped.
_ROUND_TRIP = """    const obj = env.data.create([format]);
    if (typeof obj === "number") {
      refuse(`${path}: dataobj_create: ${env.std.errnoName(obj)}`);
      row.refused = env.std.errnoName(obj);
      account.shown.push(row);
      return row;
    }
    try {
      const set = env.data.set(obj.fd, format, body);
      if (set < 0) {
        refuse(`${path}: dataobj_set: ${env.std.errnoName(set)}`);
        row.refused = env.std.errnoName(set);
        account.shown.push(row);
        return row;
      }
      return await show(obj.fd, obj.offer, `file ${path}`);
    } finally {
      env.fs.close(obj.fd);
    }"""

#: What `show` does now with a drop that offers only a path list: it opens the file the path names.
#:
#: THE BRANCH IS THE GATE AND `TAKES_MASK` IS NOT. The mask was tried as this control's needle
#: first and it UNDER-REACHED — every size still drew, because the mask decides the colour of the
#: hover frame on a `WEV_DRAG_ENTER` and nothing else, and a host-file drop raises no drag-enter at
#: all (`HostFiles.deliver` posts the drop; `src/kernel/dataobj.mjs` is the only raiser of an enter,
#: for an in-OS drag). So the mask's `DOBJ_PATHS` bit is real and is NOT measured here, and saying
#: so is the point: a control pointed at it would have been the *attached to nothing* species.
_PATHS_BRANCH = "if (format === 0 && (offer & fmtBit(DOBJ_PATHS)) !== 0) {"

#: ...and a condition that can never hold, which is the tree as it shipped. Every identifier stays
#: referenced, so the world differs from the real one by reachability and by nothing else.
_PATHS_NEVER = "if (format === 0 && (offer & fmtBit(DOBJ_PATHS)) !== 0 && false) {"

#: Each control: the needle it replaces, the replacement, the case ids it MUST move ON EACH ROUTE,
#: and why.
#:
#: `moves` IS KEYED BY ROUTE, AND THAT IS THE PRECISION. A control about a FILE-SIZE ceiling moves
#: both routes, because a dropped path is resolved by opening the file and so meets the same
#: ceiling; a control about the path BRANCH moves only the drop. A single set pooled over both
#: routes cannot tell those two apart, and a single route per control calls the first one an
#: over-reach — both were tried, and the second reported a correct control as broken.
#:
#: It IS SCORED BOTH WAYS on every route: the declared cases must stop drawing AND every case not
#: declared must go on drawing, because a control that broke the whole program would satisfy any
#: clause about a ceiling without being about one.
CONTROLS = {
    "object-round-trip": {
        "find": _DIRECT,
        "replace": _ROUND_TRIP,
        "moves": {"-f": ("just-over-the-object-ceiling", "the-reported-screenshot"),
                   "drop": ("just-over-the-object-ceiling", "the-reported-screenshot")},
        "why": ("`openFile` writes the file's bytes into a data object and reads them back, as it "
                "did when a reader reported this. The ceiling is DOBJ_MAX_BYTES, so the two "
                "fixtures above it answer dataobj_set: EFBIG and the one below it still draws — "
                "which is what says the clause reads the SIZE and not the program. BOTH ROUTES "
                "move, because a dropped path is resolved by opening the file: one ceiling, two "
                "ways in."),
    },
    "no-path-drop": {
        "find": _PATHS_BRANCH,
        "replace": _PATHS_NEVER,
        "moves": {"-f": (),
                   "drop": ("under-the-object-ceiling", "just-over-the-object-ceiling",
                            "the-reported-screenshot")},
        "why": ("`show` falls through a path list to its headline refusal, so a dragged-in file is "
                "answered `no image here — it offers paths (ENOTSUP)` as it was when a reader "
                "reported this. EVERY size moves and the -f route is untouched, which is the "
                "asymmetry that says the two halves of this report are two defects: one is about "
                "bytes and one is about formats."),
    },
}


def patch_viewer(control: str):
    """Write the control's world, returning the original text to restore.

    THE NEEDLE MUST OCCUR EXACTLY ONCE OR THE RUN REFUSES. A drifted needle matches nothing, the
    file is written back unchanged, and the control then passes having reached nothing — which
    `CLAUDE.md` names as the *attached to nothing* species.
    """
    original = VIEWER.read_text()
    find = CONTROLS[control]["find"]
    seen = original.count(find)
    if seen != 1:
        raise SystemExit(
            "control %r: its needle occurs %d times in %s, not once. Refusing to run: a control "
            "whose needle drifted changes nothing and reports green."
            % (control, seen, VIEWER.relative_to(REPO)))
    VIEWER.write_text(original.replace(find, CONTROLS[control]["replace"]))
    return original


def score_control(control: str, v: dict) -> int:
    """Did the control move exactly the cases it declared, on exactly the routes it declared?

    Scored per route and both ways. A route whose declaration is empty must be WHOLLY intact, which
    is what separates `no-path-drop` — about a format, on one route — from `object-round-trip`,
    about a size, on both.
    """
    moves = CONTROLS[control]["moves"]
    everything = set(v["caseIds"])
    bad = 0
    for route in ROUTES:
        declared = set(moves.get(route, ()))
        refused = set(v["refusedOn"][route])
        drew = set(v["drewOn"][route])
        held = declared - refused
        extra = refused - declared
        if held:
            print("CONTROL UNDER-REACHED on %s: %s still drew, and this control declares it moves "
                  "them" % (route, ", ".join(sorted(held))), file=sys.stderr)
            bad = 4
        if extra:
            print("CONTROL OVER-REACHED on %s: %s also stopped drawing, which this control does not "
                  "declare. A control that breaks everything verifies nothing."
                  % (route, ", ".join(sorted(extra))), file=sys.stderr)
            bad = 4
        if not drew and declared != everything:
            print("CONTROL OVER-REACHED on %s: no case drew at all, so nothing here separates a "
                  "ceiling from a broken program" % route, file=sys.stderr)
            bad = 4
        print("  %-5s refused %s; drew %s"
              % (route, ", ".join(sorted(refused)) or "nothing",
                 ", ".join(sorted(drew)) or "nothing"), file=sys.stderr)
    #: A control MAY declare every case on a route, and `no-path-drop` does: a format refusal is
    #: size-independent, which is exactly what separates the two halves of this report. The
    #: separator there is the OTHER route, whose empty declaration is asserted above.
    if bad == 0:
        print("CONTROL OK: %s" % control, file=sys.stderr)
    return bad


def verdict_of(payload: dict) -> dict:
    """What the cases permit, scored from the rows rather than asserted.

    Symmetric over the two routes: the same reading is taken for each, so a control about one can
    be scored against the other without the shape of the verdict deciding the answer.
    """
    cases = payload.get("cases") or []
    v = {
        "fixtures": payload.get("fixtures") or [],
        "caseIds": sorted({c["id"] for c in cases}),
        "drewOn": {},
        "refusedOn": {},
        "refusalsOn": {},
    }
    for route, clause in ROUTES.items():
        rows = [c for c in cases if c.get("route") == route]
        drew = [c["id"] for c in rows if c.get("drew") is True]
        failed = [c for c in rows if c.get("drew") is not True]
        v["drewOn"][route] = sorted(drew)
        v["refusedOn"][route] = sorted(c["id"] for c in failed)
        v["refusalsOn"][route] = [
            {"id": c["id"], "bytes": c["bytes"], "refusals": c.get("refusals") or []}
            for c in failed
        ]
        v[clause] = not failed and bool(rows)
    return v


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--headed", action="store_true", help="show the browser")
    ap.add_argument("--control", choices=sorted(CONTROLS),
                    help="run one control's world. It patches the SERVED src/bin/img.mjs, declares "
                         "the case ids it must move, and is reverted in a finally.")
    ap.add_argument("--controls", action="store_true",
                    help="print the controls and the subset each declares, then exit")
    args = ap.parse_args(argv[1:])

    if args.controls:
        for name in sorted(CONTROLS):
            c = CONTROLS[name]
            where = "; ".join("%s: %s" % (route, ", ".join(ids) or "nothing")
                              for route, ids in sorted(c["moves"].items()))
            print("%s\n    moves  %s\n    %s" % (name, where, c["why"]))
        return 0

    os.chdir(REPO)
    restore = patch_viewer(args.control) if args.control else None
    httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    url = "http://127.0.0.1:%d%s" % (port, DOC)
    print("big-file open probe  %s" % url, file=sys.stderr)

    try:
        with cdp.Browser(headless=not args.headed) as browser:
            page = browser.page()
            page.navigate(url, timeout=60)
            deadline = time.time() + DEADLINE_S
            state = ""
            while time.time() < deadline:
                state = page.evaluate(
                    "(() => { const s = globalThis.IMGBIG && globalThis.IMGBIG.state; "
                    "return (s === 'done' || s === 'aborted' || s === 'error') ? s : '' })()")
                if state:
                    break
                time.sleep(0.25)
            if state != "done":
                #: The log and whatever cases it reached, because a rig that reports only "timeout"
                #: says nothing about WHICH case hung, and a control world is the likely place.
                why = page.evaluate("String((globalThis.IMGBIG && globalThis.IMGBIG.why) || '')")
                sofar = page.evaluate(
                    "JSON.stringify((globalThis.IMGBIG && globalThis.IMGBIG.cases) || [])")
                print(page.evaluate("document.getElementById('log').textContent"), file=sys.stderr)
                print(json.dumps({"ok": False, "state": state or "timeout", "why": why,
                                  "reached": json.loads(sofar)}, indent=2))
                return 3
            got = page.evaluate(
                "JSON.stringify({cases: globalThis.IMGBIG.cases, "
                "fixtures: globalThis.IMGBIG.fixtures, notes: globalThis.IMGBIG.notes})")
            log = page.evaluate("document.getElementById('log').textContent")
    except cdp.CDPError as error:
        print(json.dumps({"ok": False, "state": "no-browser", "why": str(error)}, indent=2))
        return 3
    finally:
        httpd.shutdown()
        httpd.server_close()
        if restore is not None:
            VIEWER.write_text(restore)

    payload = json.loads(got)
    v = verdict_of(payload)
    print(log)
    print(json.dumps({"ok": True, "verdict": v, "measured": payload}, indent=2))

    if args.control:
        return score_control(args.control, v)

    bad = 0
    for route, clause in ROUTES.items():
        if v[clause]:
            continue
        bad = 4
        for row in v["refusalsOn"][route]:
            print("REFUSED on %s: %s at %d B — %s"
                  % (route, row["id"], row["bytes"],
                     "; ".join(row["refusals"]) or "no reason given"), file=sys.stderr)
    return bad


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
