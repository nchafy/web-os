#!/usr/bin/env python3
"""CAN A READER PUT A FILE FROM THEIR OWN COMPUTER ON THE DESKTOP IN FIREFOX, AND DOES IT STAY?
The second engine, on the bare URL.

    python3 bench/m28-upload/firefox-upload.py
    python3 bench/m28-upload/firefox-upload.py --headed
    python3 bench/m28-upload/firefox-upload.py --prove-failure

WHY THIS FILE EXISTS. CLAUDE.md makes a second engine a condition of reporting a milestone done and
records the bill for skipping it: M4a shipped a window that could not be dragged in Firefox, M6
shipped a policy under which no process started there, M11 and M12 each failed on an engine whose
feature was fine because a geometry was derived from a constant measured at dpr 2, and M17's bare
URL threw in BOTH engines while the `?proofs=1` suite stayed green. Five milestones, every Chrome
expectation green each time, every one found by a person opening the page.

WHAT MAKES AN UPLOAD A LIKELY REPEAT, and it is the reason this gate exists at all: the gesture is
made of three browser APIs this project had never used anywhere — `DataTransfer`, `DragEvent` and
`File.arrayBuffer()`. `grep -rn "DataTransfer\|dragover\|type=\"file\"" src/ www/ scripts/ bench/`
returned NOTHING before this change, so there is no precedent in the tree to inherit confidence
from. A `dropEffect` an engine ignores, a `DataTransfer` constructor one does not expose, or a
`dragover` whose default one refuses to let a page prevent would each break the whole gesture in
one engine with every Chrome clause green.

WHAT THIS GATE CANNOT DO, STATED PLAINLY. Neither driver can deliver an OS-LEVEL file drop:
WebDriver BiDi has no HTML5 drag-and-drop action (only pointer actions — see `scripts/bidi.py`'s
method list) and `scripts/cdp.py` has no `Input.dispatchDragEvent`. So the `drop` here is
CONSTRUCTED on the page, exactly as `bench/m28-upload/probe.py` constructs Chrome's. What is proven
is everything from the page's own `drop` listener inward, in a second engine; what is NOT proven in
either engine is that a drag out of Finder reaches that listener. Clause 1 narrows that as far as it
can be narrowed by reading `defaultPrevented` back off a real `dragover` — the half that decides
whether the browser navigates away and takes the desktop with it.

IT DRIVES THE BARE URL, which is the product (constraint 283), and reads the result back through the
page's own `INDEX.host` rather than through any decoder of this file's own.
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
REPO = HERE.parents[1]
sys.path.insert(0, str(REPO / "scripts"))

import bidi  # noqa: E402
import serve  # noqa: E402

DROP_NAME = "from-my-computer.txt"
DROP_BODY = "brought-in-from-outside-the-os"
EMPTY_NAME = "no-extension-and-empty"

LIVE = """JSON.stringify((() => {
  const I = globalThis.INDEX || {}
  return { state: String(I.state || ''), verdict: String(I.verdict || ''),
           host: Boolean(I.host), dpr: window.devicePixelRatio || 1,
           errors: (I.errors || []).length,
           term: Boolean(document.querySelector('.terminal')) }
})())"""

#: THE GESTURE, AIMED AT THE DESKTOP'S FAR CORNER. The rectangle is read off the DOM rather than
#: computed: a geometry derived from a constant is what failed in M11 and M12, and this engine
#: renders at dpr 1 where Chrome here renders at 2.
#:
#: `--prove-failure` AIMS PAST EVERY FRAME, which is the same control the Chrome probe uses: same
#: files, same listener, same page, and only the point moved.
DROP = """(async (miss) => {
  const I = globalThis.INDEX || {}
  const host = I.host
  if (!host) return JSON.stringify({ error: 'no host' })
  const win = host.desktopWin()
  if (!win) return JSON.stringify({ error: 'no desktop window' })
  const entry = host.get(win)
  if (!entry) return JSON.stringify({ error: 'no entry for the desktop window' })
  const b = entry.win.bodyEl.getBoundingClientRect()
  if (!(b.width > 0 && b.height > 0)) return JSON.stringify({ error: 'no measurable desktop box' })
  const x = miss ? Math.round(b.right + 4000) : Math.round(b.right - 8)
  const y = miss ? Math.round(b.bottom + 4000) : Math.round(b.bottom - 8)
  const wasResults = host.stats.hostResults
  const wasNoTarget = host.stats.hostDropsNoTarget
  let made
  try {
    made = new DataTransfer()
  } catch (e) {
    /* AN ENGINE WITH NO `DataTransfer` CONSTRUCTOR IS A FINDING AND NOT A CRASH. It is reported
     * under its own name, because "the gesture could not be built here" and "the gesture was built
     * and landed nothing" are different facts about the engine. */
    return JSON.stringify({ error: 'no DataTransfer constructor: ' + (e && e.message) })
  }
  made.items.add(new File([%BODY%], %NAME%, { type: 'text/plain' }))
  made.items.add(new File([], %EMPTY%))
  const over = new DragEvent('dragover',
    { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: made })
  const notCancelled = host.into.dispatchEvent(over)
  const drop = new DragEvent('drop',
    { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: made })
  host.into.dispatchEvent(drop)
  // The listener is async and the event is not, so this awaits the page's OWN record rather than
  // sleeping for a guessed interval.
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    if (host.stats.hostResults > wasResults
        || host.stats.hostDropsNoTarget > wasNoTarget) break
    await new Promise((r) => setTimeout(r, 50))
  }
  return JSON.stringify({
    win, x, y, dpr: window.devicePixelRatio || 1,
    filesInTransfer: made.files.length,
    dragoverPrevented: notCancelled === false && over.defaultPrevented === true,
    dropPrevented: drop.defaultPrevented === true,
    offered: host.lastHostFiles,
    result: host.lastHostResult,
    stats: { dragOvers: host.stats.hostDragOvers, refused: host.stats.hostNavigationsRefused,
             drops: host.stats.hostDrops, delivered: host.stats.hostDelivered,
             read: host.stats.hostFilesRead, noTarget: host.stats.hostDropsNoTarget },
  })
})"""

#: WHAT A READER CAN SEE, through `www/deskgrid.mjs` — the ONE reader of a drawn grid. A second
#: decoder in this file is the drift CLAUDE.md's single-source table exists to stop, and it is the
#: exact mistake that made two bench scripts restate `files`' row geometry until M15 moved the rows.
LABELS = """(async () => {
  const I = globalThis.INDEX || {}
  const grid = await import('/www/deskgrid.mjs')
  const entry = I.host ? I.host.get(I.host.desktopWin()) : null
  if (!entry) return JSON.stringify({ error: 'no desktop entry' })
  try {
    return JSON.stringify({ labels: [...grid.labelPoints(entry).keys()] })
  } catch (e) { return JSON.stringify({ error: String(e && e.message || e) }) }
})()"""


def wait_live(fx, timeout: float) -> dict:
    deadline = time.monotonic() + timeout
    row: dict = {}
    while time.monotonic() < deadline:
        got = fx.evaluate(LIVE)
        row = got if isinstance(got, dict) else {}
        if row.get("state") in ("done", "aborted", "error") and row.get("host"):
            return row
        time.sleep(0.4)
    return row


def drawn_labels(fx, want_name: str, wait: float) -> dict:
    """The drawn labels, polled until `want_name` appears or `wait` runs out.

    THE SAME WAIT IS SPENT IN BOTH WORLDS, and that is the honest part. The desktop repaints on its
    own schedule — a `files` process re-reads the directory and sends a new display list — so a read
    taken the instant the drop returns is a read taken before the picture changed. This gate's first
    run was red for exactly that reason while the RELOAD showed both files, which is a harness
    timing fault and not a product one.

    A control that waited less would pass because it was given less chance, which verifies nothing
    (CLAUDE.md: a control must move a NAMED subset). So the poll always runs to its end when the
    name does not appear, and the clause that reads the result is free to assert absence.
    """
    deadline = time.monotonic() + wait
    last: dict = {}
    while True:
        got = fx.evaluate(LABELS)
        last = got if isinstance(got, dict) else {"error": str(got)}
        if want_name in (last.get("labels") or []):
            return last
        if time.monotonic() >= deadline:
            return last
        time.sleep(0.4)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--prove-failure", action="store_true",
                    help="aim the identical drop past every frame: the three clauses that "
                         "attribute a landed file to the drop MUST go red and clause 1 MUST hold")
    ap.add_argument("--timeout", type=float, default=180.0)
    ap.add_argument("--port", type=int, default=0)
    ap.add_argument("--out", default=str(HERE / "results-firefox.json"))
    args = ap.parse_args(argv)

    if bidi.find_firefox() is None:
        # A HARNESS THAT CANNOT REACH ITS SUBJECT SAYS SO AND SCORES NOTHING (CLAUDE.md, harness
        # honesty). Exit 3 is the gate's own code and never 0.
        print("no Firefox on this machine; nothing was measured")
        return 3

    os.chdir(REPO)
    httpd = serve.Server(("127.0.0.1", args.port), serve.Handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    url = "http://127.0.0.1:%d/www/index.html" % port
    print("url      %s" % url)
    print("control  %s" % ("aim past every frame" if args.prove_failure else "none"))

    want = not args.prove_failure
    clauses: dict = {}
    report = {"url": url, "proveFailure": args.prove_failure}
    expr = (DROP.replace("%BODY%", json.dumps(DROP_BODY))
            .replace("%NAME%", json.dumps(DROP_NAME))
            .replace("%EMPTY%", json.dumps(EMPTY_NAME)))
    with bidi.Firefox(headless=not args.headed) as fx:
        fx.navigate(url)
        row = wait_live(fx, args.timeout)
        report["page"] = row
        print("dpr      %s" % row.get("dpr"))
        print("state    %s  verdict %s" % (row.get("state"), row.get("verdict")))
        clauses["theDesktopReachedDoneWithAHost"] = (
            row.get("state") == "done" and row.get("host") is True)

        got = fx.evaluate("(%s)(%s)" % (expr, "true" if args.prove_failure else "false"))
        got = got if isinstance(got, dict) else {"error": str(got)}
        report["gesture"] = got
        if got.get("error"):
            print("ERROR    %s" % got["error"])
            clauses["theGestureCouldBeBuiltInThisEngine"] = False
        else:
            clauses["theGestureCouldBeBuiltInThisEngine"] = got.get("filesInTransfer") == 2
            stats = got.get("stats") or {}
            result = got.get("result") or {}
            print("aimed    %s,%s on win %s" % (got.get("x"), got.get("y"), got.get("win")))
            print("stats    %s" % json.dumps(stats))
            print("result   %s" % json.dumps(result)[:300])
            # THE GUARD HOLDS IN BOTH WORLDS: the control moves the AIM, not the listener, so a
            # dragover prevented only in the good run would mean the guard was aim-dependent.
            clauses["theDragoverDefaultIsRefusedSoTheBrowserCannotNavigate"] = (
                got.get("dragoverPrevented") is True and got.get("dropPrevented") is True
                and stats.get("refused") == 1)
            clauses["thePageReadTheBytesOffTheFile"] = (
                stats.get("read") == 2 if want
                else stats.get("read") == 0 and stats.get("noTarget") == 1)
            clauses["theKernelDeliveredTheDropAndStagedBoth"] = (
                stats.get("delivered") == 1 and result.get("ok") is True
                and result.get("staged") == 2 and result.get("refusals") == []
                if want else stats.get("delivered") == 0)

        labels = drawn_labels(fx, DROP_NAME, 12.0)
        report["labels"] = labels
        drawn = labels.get("labels") or []
        print("drawn    %s" % drawn)
        clauses["theDesktopDrawsTheDroppedFile"] = (
            (DROP_NAME in drawn) if want else (DROP_NAME not in drawn))

        # THE RELOAD IS THE OWNER'S OWN ASK. A file that lives in the page is a file that is gone,
        # and the only way to tell that from a file on the volume is to throw the page away.
        fx.navigate(url)
        again = wait_live(fx, args.timeout)
        report["afterReload"] = again
        after = drawn_labels(fx, DROP_NAME, 12.0)
        report["labelsAfterReload"] = after
        kept = after.get("labels") or []
        print("reloaded %s" % kept)
        clauses["itIsStillOnTheDesktopAfterAReload"] = (
            (DROP_NAME in kept) if want else (DROP_NAME not in kept))
        clauses["theKernelRaisedNoErrorThroughEitherBoot"] = (
            row.get("errors") == 0 and again.get("errors") == 0)

    print()
    for name, ok in clauses.items():
        print("   %s %s" % ("ok " if ok else "BAD", name))
    report["clauses"] = clauses
    pathlib.Path(args.out).write_text(json.dumps(report, indent=1), encoding="utf-8")
    print("wrote    %s" % args.out)
    bad = [n for n, ok in clauses.items() if not ok]
    print("\n%d of %d clause(s) ok%s"
          % (len(clauses) - len(bad), len(clauses),
             " (control run)" if args.prove_failure else ""))
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
