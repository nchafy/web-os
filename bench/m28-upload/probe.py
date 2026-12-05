#!/usr/bin/env python3
"""CAN A READER PUT A FILE FROM THEIR OWN COMPUTER ON THE DESKTOP, AND IS IT STILL THERE AFTER A
RELOAD?

IT DRIVES THE PRODUCT: `www/index.html` at its bare URL, which is the desktop (constraint 283).
Nothing here imports a page's private helper; every reading is either the shell's own `report()`,
the DRAWN desktop grid, or a second process opening the path at a real prompt.

WHAT THIS PROBE CANNOT DO, STATED FIRST BECAUSE IT BOUNDS EVERY CLAUSE BELOW.

There is no route in either driver for an OS-LEVEL file drop. `scripts/cdp.py` has no
`Input.dispatchDragEvent` and CDP's own drag domain needs `Input.setInterceptDrags` plus a host
drag the browser never starts here; WebDriver BiDi has no HTML5 drag-and-drop action at all, only
pointer actions. So the gesture below is a `drop` event this probe CONSTRUCTS, carrying a real
`DataTransfer` holding a real `File`.

WHICH MEANS: clauses 2-9 prove the whole path from the page's own `drop` LISTENER inward — the
read, the message, the staging, the data object, the `WEV_DROP`, the program's write, and the
reload. What they do NOT prove is that a real drag from Finder reaches that listener, because
nothing available here can start one. Clause 1 is what narrows that gap as far as it can be
narrowed: it asserts the `dragover` guard by reading `defaultPrevented` back off the event, which
is the one half of the real browser path that IS assertable — and it is the half that matters,
because an un-prevented `dragover` makes the browser NAVIGATE to the file and the desktop simply
disappears with nothing thrown anywhere.

    python3 bench/m28-upload/probe.py                  # the table
    python3 bench/m28-upload/probe.py --headed         # ...with the window on screen
    python3 bench/m28-upload/probe.py --prove-failure  # the control: the drop is aimed at a point
                                                       # OUTSIDE every window, so the page reads no
                                                       # bytes and nothing lands

THE CONTROL IS THE POSITIVE CONTROL FOR THE AIM. Clauses 2-9 attribute a file on the desktop to a
drop delivered to the desktop WINDOW. Under `--prove-failure` the identical `DataTransfer` is
dropped at a point no frame covers, so a run in which the file appears anyway is a run measuring
something other than the drop.

EVERY FIGURE IS CSS px AT dpr 1.
"""
from __future__ import annotations

import argparse
import functools
import json
import pathlib
import re
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve()
REPO = HERE.parents[2]
sys.path.insert(0, str(REPO / "scripts"))

import cdp  # noqa: E402
import serve as serve_mod  # noqa: E402

VIEW_W = 1280
VIEW_H = 800

#: THE FILE THE READER IS PRETENDING TO DROP. A `.txt` because `src/libos/std.mjs`'s
#: `FORMAT_BY_EXT` knows it, so a landed row gets a type icon and the name is readable at a prompt
#: — and the BYTES are a sentinel this probe can grep for, so "a file of that name exists" and "the
#: reader's own bytes arrived" are two clauses and not one.
DROP_NAME = "from-my-computer.txt"
DROP_BODY = "brought-in-from-outside-the-os"

#: A SECOND FILE WITH NO EXTENSION AND NO BYTES, dropped in the same gesture. Both are legal and
#: both needed a stated answer: a zero-byte file is a file and must land, and a name with no dot is
#: a NAME and not a file of type "" (`std.extOf`'s rule), so it must land too and take the fallback
#: icon rather than being refused.
EMPTY_NAME = "no-extension-and-empty"

PROMPT_RE = re.compile(r"\$ $|\$\s*$")
SCREEN = "(document.querySelector('.terminal') || {}).textContent || ''"


def serve_repo() -> tuple[object, int]:
    """The repo root with COOP/COEP, on a port the OS picks. `scripts/serve.py`'s own server and
    handler: the headers have one definition and `www/index.html` does not boot without them."""
    serve_mod.Handler.isolate = True
    handler = functools.partial(serve_mod.Handler, directory=str(REPO))
    httpd = serve_mod.Server(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def settle(page, ms: int = 260) -> None:
    page.evaluate(f"new Promise(r=>setTimeout(r,{ms}))", await_promise=True)


def wait_live(page, port: int, *, navigate: bool = True) -> dict:
    if navigate:
        page.navigate(f"http://127.0.0.1:{port}/www/index.html")
    deadline = time.time() + 180
    state: dict = {}
    while time.time() < deadline:
        state = page.evaluate(
            "(() => { const I = globalThis.INDEX || {};"
            " return { s: String(I.state || ''), shell: Boolean(I.shell),"
            " host: Boolean(I.host),"
            " term: Boolean(document.querySelector('.terminal')) } })()") or {}
        if state.get("s") in ("done", "aborted", "error") and state.get("shell"):
            break
        time.sleep(0.4)
    if state.get("s") != "done":
        raise SystemExit(f"www/index.html never reached done with a shell: {state}")
    deadline = time.time() + 90
    while time.time() < deadline:
        if PROMPT_RE.search(page.evaluate(SCREEN) or ""):
            break
        time.sleep(0.25)
    settle(page, 500)
    return state


def click(page, spot: dict) -> None:
    for kind in ("mousePressed", "mouseReleased"):
        page.call("Input.dispatchMouseEvent", type=kind, x=spot["x"], y=spot["y"],
                  button="left", clickCount=1, buttons=1 if kind == "mousePressed" else 0)


def type_at_prompt(page, cmd: str, *, until: str = "", timeout: float = 25.0) -> str:
    """One command at the real prompt, read until the prompt comes back.

    A SECOND PROCESS OPENING THE PATH, which is the point: `ls` and `cat` are not the file
    manager, so a name on screen is a name on the volume and not a name in the desktop's memory.
    """
    spot = page.evaluate(
        "(() => { const el = document.querySelector('.terminal'); if (!el) return null;"
        " const b = el.getBoundingClientRect();"
        " return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) } })()")
    if spot:
        click(page, spot)
        settle(page, 300)
    before = len(page.evaluate(SCREEN) or "")
    page.type_keys(cmd + "\n")
    deadline = time.monotonic() + timeout
    while True:
        out = (page.evaluate(SCREEN) or "")[before:]
        if (PROMPT_RE.search(out) and len(out.strip()) > len(cmd)
                and (not until or until in out)):
            return out
        if time.monotonic() >= deadline:
            return out + "\n[no prompt%s within %.0fs]" % (
                (" and no %r" % until) if until else "", timeout)
        time.sleep(0.12)


#: WHERE TO AIM, AND WHY IT IS THE FAR CORNER. `src/bin/files.mjs` resolves a drop through
#: `dropTargetAt`, which lands a drop on a FOLDER row *inside* that folder — so a point over one of
#: the four shipped shortcuts would be a correct drop into the wrong place. The icon grid fills from
#: the first lane, so the bottom-right of the desktop's own body is empty paper.
#:
#: THE RECTANGLE IS READ OFF THE DOM AND NOT COMPUTED. A geometry derived from a constant does not
#: survive a second engine (CLAUDE.md's M11 bill); this asks the frame where it is.
AIM = """(() => {
  const I = globalThis.INDEX || {}
  const host = I.host
  if (!host) return { error: 'no host' }
  const win = host.desktopWin()
  if (!win) return { error: 'no desktop window' }
  const entry = host.get(win)
  if (!entry) return { error: 'no entry for the desktop window' }
  const b = entry.win.bodyEl.getBoundingClientRect()
  if (!(b.width > 0 && b.height > 0)) return { error: 'the desktop body has no box' }
  return { win, x: Math.round(b.right - 8), y: Math.round(b.bottom - 8),
           box: { x: Math.round(b.left), y: Math.round(b.top),
                  w: Math.round(b.width), h: Math.round(b.height) } }
})()"""

#: THE GESTURE. A real `DataTransfer` holding real `File`s, dispatched at the host's own root so the
#: listener under test is the one that ships. `OUTSIDE` is the control's aim: a point no frame
#: covers.
#:
#: IT RETURNS `dragoverPrevented` READ BACK OFF THE EVENT. `dispatchEvent` answers false when a
#: listener called `preventDefault`, so this is the browser's own conclusion about the default
#: action and not this probe's belief about the source.
DROP = """(async (name, body, emptyName, x, y) => {
  const I = globalThis.INDEX || {}
  const host = I.host
  if (!host) return { error: 'no host' }
  const root = host.into
  const wasResults = host.stats.hostResults
  const wasNoTarget = host.stats.hostDropsNoTarget
  const dt = new DataTransfer()
  dt.items.add(new File([body], name, { type: 'text/plain' }))
  dt.items.add(new File([], emptyName))
  const over = new DragEvent('dragover',
    { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt })
  const notCancelled = root.dispatchEvent(over)
  const drop = new DragEvent('drop',
    { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt })
  root.dispatchEvent(drop)
  /* THE LISTENER IS ASYNC AND THE EVENT IS NOT. `drop` returns the moment the handler yields on
   * `File.arrayBuffer()`, so a read taken here would be taken before any byte had been read. This
   * awaits the page's OWN record of the gesture rather than a fixed sleep: `lastHostFiles` is set
   * after every file in the selection has been read. */
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    if (host.stats.hostResults > wasResults
        || host.stats.hostDropsNoTarget > wasNoTarget) break
    await new Promise((r) => setTimeout(r, 40))
  }
  return {
    dragoverPrevented: notCancelled === false,
    dragoverEventPrevented: over.defaultPrevented === true,
    dropEventPrevented: drop.defaultPrevented === true,
    filesInTransfer: dt.files.length,
  }
})"""

#: WHAT THE PAGE, THE KERNEL AND THE DRAWN DESKTOP EACH SAY. Three readings of one gesture, because
#: they are three different facts: what this page offered, what the kernel did with it, and what a
#: reader can actually SEE. `www/deskgrid.mjs` is the one reader of a drawn grid and is imported
#: rather than reimplemented — a second decoder of the renderer's output is the drift CLAUDE.md's
#: table exists to stop.
READ = """(async () => {
  const I = globalThis.INDEX || {}
  const host = I.host
  const grid = await import('/www/deskgrid.mjs')
  let labels = []
  let gridError = ''
  try {
    /* `labelPoints` IS THE ONE READER OF A DRAWN GRID and is imported rather than reimplemented:
     * it reads `Surface.runs` — the renderer's own record of what it put on the canvas — and drops
     * a right-aligned or monospace run, which is what separates an ICON LABEL from a cell of some
     * other view. A second decoder here is the drift CLAUDE.md's table exists to stop. */
    const entry = host ? host.get(host.desktopWin()) : null
    labels = entry ? [...grid.labelPoints(entry).keys()] : []
  } catch (e) { gridError = String(e && e.message || e) }
  const S = host ? host.stats : {}
  return {
    isolated: self.crossOriginIsolated === true,
    kernelErrors: (I.errors || []).length,
    hostFiles: host ? host.lastHostFiles : null,
    hostResult: host ? host.lastHostResult : null,
    desktopWin: host ? host.desktopWin() : 0,
    stats: {
      hostDragOvers: S.hostDragOvers | 0,
      hostNavigationsRefused: S.hostNavigationsRefused | 0,
      hostDrops: S.hostDrops | 0,
      hostDelivered: S.hostDelivered | 0,
      hostFilesRead: S.hostFilesRead | 0,
      hostDropsNoTarget: S.hostDropsNoTarget | 0,
      hostReadFailed: S.hostReadFailed | 0,
    },
    labels, gridError,
  }
})()"""


def read(page) -> dict:
    return page.evaluate(READ, await_promise=True) or {}


#: AIM AT THE TERMINAL, WHICH IS THE ONE TARGET THAT NEVER COLLECTS A DROP.
#:
#: `sh` has no `WEV_DROP` branch, so the object stays pending, the staged bytes are never reclaimed,
#: and a reader at a prompt can look at them. That makes two facts measurable that are otherwise
#: invisible: whether the staged file is READABLE BY THE READER'S OWN PROCESSES (it is created by
#: the kernel, so it is owned by uid 0 and the mode bits are the whole question), and whether the
#: bytes that were staged are the bytes that were dropped.
#:
#: IT IS ALSO THE DIAGNOSIS PATH. A drop that stages and delivers and still lands nothing is either
#: a permission the program does not have or a branch it never took, and those two look identical
#: from outside (`MILESTONES.md`'s own rule about a route nobody can see).
AIM_TERM = """(() => {
  const el = document.querySelector('.terminal')
  if (!el) return { error: 'no terminal' }
  const I = globalThis.INDEX || {}
  const host = I.host
  if (!host) return { error: 'no host' }
  let win = 0
  for (const [id, entry] of host.frames) {
    if (entry.term && !entry.surface) { win = id; break }
  }
  if (!win) return { error: 'no text window' }
  const b = host.get(win).win.bodyEl.getBoundingClientRect()
  return { win, x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }
})()"""


def diagnose(headed: bool, where: str = "term") -> dict:
    """Drop on the TERMINAL, then look at the staging area as the reader.

    A drop nobody collects is the only world in which the staged bytes outlive the gesture, so this
    is the one way to ask the filesystem what the receiving program would have seen.
    """
    httpd, port = serve_repo()
    out: dict = {}
    args = () if headed else ("--headless=new",)
    try:
        with cdp.Browser(extra_args=args) as browser:
            page = browser.page()
            page.emulate_device(width=VIEW_W, height=VIEW_H, scale_factor=1, mobile=False)
            wait_live(page, port)
            aim = page.evaluate(AIM_TERM if where == "term" else AIM)
            if where != "term" and not aim.get("error"):
                aim = {**aim, "x": aim["box"]["x"] + aim["box"]["w"] - 8,
                       "y": aim["box"]["y"] + aim["box"]["h"] - 8}
            out["where"] = where
            out["aim"] = aim
            if aim.get("error"):
                raise SystemExit(f"nothing to aim at: {aim['error']}")
            out["gesture"] = page.evaluate(
                f"({DROP})({json.dumps(DROP_NAME)}, {json.dumps(DROP_BODY)},"
                f" {json.dumps(EMPTY_NAME)}, {aim['x']}, {aim['y']})", await_promise=True)
            settle(page, 1000)
            out["read"] = read(page)
            # THE STAGING AREA, AS THE READER'S OWN PROCESSES SEE IT. `ls -l` is the mode and the
            # owner; `cat` is whether the bytes can be read at all.
            out["lsStage"] = type_at_prompt(page, "ls -l /tmp/.upload", until="$")
            out["lsSub"] = type_at_prompt(page, "ls -l /tmp/.upload/1", until="$")
            out["catStaged"] = type_at_prompt(
                page, f"cat /tmp/.upload/1/{DROP_NAME}", until="$")
            out["statStaged"] = type_at_prompt(
                page, f"stat /tmp/.upload/1/{DROP_NAME}", until="$")
            # WHERE DID IT ACTUALLY GO? A drop lands in the directory the PROCESS has open, and a
            # desktop's is `${sessionDir}/Desktop` — so a file in the session ROOT instead is a
            # different defect from a file nowhere, and `ls ~/Desktop` alone cannot tell them apart.
            out["lsHome"] = type_at_prompt(page, "ls ~", until="$")
            out["lsDesk"] = type_at_prompt(page, "ls ~/Desktop", until="$")
            out["lsRoot"] = type_at_prompt(page, "ls /", until="$")
            # WHO FREED THE OBJECT? The one question the filesystem cannot answer. `pendingDropped`
            # rising means the WINDOW went and took an uncollected drop with it; an object's own
            # `opens` rising means a program really collected it. Those are different defects and
            # they leave the same empty desktop behind.
            out["procDataobj"] = type_at_prompt(page, "cat /proc/dataobj", until="$",
                                                timeout=40.0)
            out["procWins"] = type_at_prompt(page, "ls /proc", until="$")
            # AND WHAT THE DESKTOP PROCESS SAID, out of the kernel's own syscall ring: the one
            # channel that shows a refusal a long-running process never got to report.
            out["trace"] = type_at_prompt(
                page, "grep -i 'EACCES\\|EPERM\\|ENOENT\\|lstat\\|open' /dev/trace | tail -40",
                until="$", timeout=40.0)
    finally:
        httpd.shutdown()
    return out


def run(headed: bool, control: bool) -> dict:
    httpd, port = serve_repo()
    out: dict = {"control": control, "name": DROP_NAME, "empty": EMPTY_NAME}
    args = () if headed else ("--headless=new",)
    try:
        with cdp.Browser(extra_args=args) as browser:
            page = browser.page()
            page.emulate_device(width=VIEW_W, height=VIEW_H, scale_factor=1, mobile=False)
            wait_live(page, port)
            first = read(page)
            if first.get("isolated") is not True:
                raise SystemExit("crossOriginIsolated is false: www/index.html did not boot a "
                                 "kernel, so nothing here was measured")
            out["fresh"] = first
            aim = page.evaluate(AIM)
            out["aim"] = aim
            if aim.get("error"):
                raise SystemExit(f"nothing to aim at: {aim['error']}")
            # THE CONTROL MOVES THE AIM AND NOTHING ELSE. Same files, same listener, same page: a
            # point past the desktop's own bottom-right corner is covered by no frame.
            x = aim["x"] if not control else aim["box"]["x"] + aim["box"]["w"] + 4000
            y = aim["y"] if not control else aim["box"]["y"] + aim["box"]["h"] + 4000
            out["aimedAt"] = {"x": x, "y": y}
            out["gesture"] = page.evaluate(
                f"({DROP})({json.dumps(DROP_NAME)}, {json.dumps(DROP_BODY)},"
                f" {json.dumps(EMPTY_NAME)}, {x}, {y})", await_promise=True)
            settle(page, 1200)
            out["after"] = read(page)
            out["afterLs"] = type_at_prompt(page, "ls ~/Desktop", until="$")
            out["afterCat"] = type_at_prompt(page, f"cat ~/Desktop/{DROP_NAME}", until="$")
            # THE STAGED COPY MUST BE RECLAIMED. A tmpfs that grows by every upload fails ENOSPC
            # long afterwards, with no symptom at the gesture that caused it.
            out["stage"] = type_at_prompt(page, "ls /tmp/.upload", until="$")

            # THE RELOAD IS THE OWNER'S OWN ASK. A file that lives in the page is a file that is
            # gone, and the only way to tell that from a file on the volume is to throw the page
            # away. `~/Desktop` is inside the session tree, so this is the clause that says so.
            wait_live(page, port)
            out["afterReload"] = read(page)
            out["reloadLs"] = type_at_prompt(page, "ls ~/Desktop", until="$")
            out["reloadCat"] = type_at_prompt(page, f"cat ~/Desktop/{DROP_NAME}", until="$")
    finally:
        httpd.shutdown()
    return out


def score(out: dict) -> list[tuple[str, bool, str]]:
    control = bool(out["control"])
    g = out.get("gesture") or {}
    after = out.get("after") or {}
    stats = after.get("stats") or {}
    result = after.get("hostResult") or {}
    offered = after.get("hostFiles") or {}
    rows: list[tuple[str, bool, str]] = []

    def row(name: str, ok: bool, why: str) -> None:
        rows.append((name, ok, why))

    # 1. THE GUARD, AND IT HOLDS IN BOTH WORLDS. The control moves the AIM, not the listener, so a
    #    dragover prevented only in the good run would mean the guard was aim-dependent.
    row("the dragover default is refused, so the browser cannot navigate to the file",
        g.get("dragoverPrevented") is True and g.get("dragoverEventPrevented") is True,
        f"dispatchEvent returned cancelled={g.get('dragoverPrevented')}, "
        f"event.defaultPrevented={g.get('dragoverEventPrevented')}, "
        f"dragovers seen={stats.get('hostDragOvers')}, "
        f"refusals counted={stats.get('hostNavigationsRefused')}")

    row("the drop's own default is refused too",
        g.get("dropEventPrevented") is True,
        f"drop.defaultPrevented={g.get('dropEventPrevented')}")

    want_landed = not control
    # 2. THE PAGE READ THE BYTES — or, in the control, did not, because there was nothing to aim at.
    read_ok = (stats.get("hostFilesRead") == 2) if want_landed else (
        stats.get("hostFilesRead") == 0 and stats.get("hostDropsNoTarget") == 1)
    row("the page read the bytes off the File (and the control reads none)",
        read_ok,
        f"filesRead={stats.get('hostFilesRead')}, noTarget={stats.get('hostDropsNoTarget')}, "
        f"readFailed={stats.get('hostReadFailed')}, offered={offered.get('names')}")

    # 3. THE KERNEL ACCEPTED IT.
    row("the kernel delivered the drop to the desktop window (and refuses it in the control)",
        (stats.get("hostDelivered") == 1 and result.get("ok") is True)
        if want_landed else stats.get("hostDelivered") == 0,
        f"delivered={stats.get('hostDelivered')}, result={result}")

    row("the kernel staged both files, including the zero-byte one",
        (result.get("staged") == 2) if want_landed else result.get("staged") in (None, 0),
        f"staged={result.get('staged')}, names={result.get('names')}, "
        f"refusals={result.get('refusals')}")

    row("nothing in the selection was refused",
        (result.get("refusals") == []) if want_landed else True,
        f"refusals={result.get('refusals')}")

    # 4. A SECOND PROCESS SEES IT ON THE VOLUME.
    ls = out.get("afterLs") or ""
    cat = out.get("afterCat") or ""
    row("`ls ~/Desktop` at a real prompt lists the file a reader dropped",
        (DROP_NAME in ls and EMPTY_NAME in ls) if want_landed
        else (DROP_NAME not in ls and EMPTY_NAME not in ls),
        f"ls={ls.strip()[:300]!r}")

    row("`cat` reads back the reader's OWN bytes",
        (DROP_BODY in cat) if want_landed else (DROP_BODY not in cat),
        f"cat={cat.strip()[:200]!r}")

    # 5. A READER CAN SEE IT.
    labels = after.get("labels") or []
    row("the icon is DRAWN on the desktop a reader is looking at",
        (DROP_NAME in labels) if want_landed else (DROP_NAME not in labels),
        f"gridError={after.get('gridError')!r}, labels={labels}")

    # 6. THE STAGED COPY IS STILL THERE, AND THAT IS THE DESIGN RATHER THAN A LEAK.
    #    It was a reclaim-on-free clause, and it was asserting the defect: `src/bin/files.mjs`
    #    closes the drop fd BEFORE it copies the bytes, so freeing the staged file with the object
    #    deleted it between the read of its name and the read of its contents. The bytes now live
    #    in a spool of the last `STAGE_KEEP` gestures (`src/kernel/hostfiles.mjs`), so what this
    #    asserts is that the gesture's own copy SURVIVED the drop it was delivered for.
    stage = out.get("stage") or ""
    row("the staged copy is still spooled, which is what lets the program copy it at its leisure",
        (DROP_NAME in stage or "1" in stage) if want_landed else True,
        f"ls /tmp/.upload={stage.strip()[:200]!r}")

    # 7. AND IT SURVIVES THE RELOAD, which is what the owner actually asked about.
    rls = out.get("reloadLs") or ""
    rcat = out.get("reloadCat") or ""
    rlabels = (out.get("afterReload") or {}).get("labels") or []
    row("it is STILL THERE after a reload, in the listing and in its bytes",
        (DROP_NAME in rls and DROP_BODY in rcat) if want_landed
        else (DROP_NAME not in rls and DROP_BODY not in rcat),
        f"ls={rls.strip()[:200]!r}, cat={rcat.strip()[:120]!r}")

    row("and the reloaded desktop DRAWS it",
        (DROP_NAME in rlabels) if want_landed else (DROP_NAME not in rlabels),
        f"labels={rlabels}")

    row("the kernel raised no error through either boot",
        (after.get("kernelErrors") == 0
         and (out.get("afterReload") or {}).get("kernelErrors") == 0),
        f"first={after.get('kernelErrors')}, "
        f"afterReload={(out.get('afterReload') or {}).get('kernelErrors')}")
    return rows


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--headed", action="store_true", help="show the browser window")
    ap.add_argument("--prove-failure", action="store_true",
                    help="aim the identical drop at a point no window covers; every clause that "
                         "attributes a landed file to the drop MUST invert")
    ap.add_argument("--json", type=pathlib.Path, help="write the raw readings here")
    ap.add_argument("--diagnose", nargs="?", const="term", choices=("term", "desktop"),
                    help="drop on the TERMINAL (which never collects a drop) or on the DESKTOP, "
                         "and print the staging area and the syscall trace")
    opts = ap.parse_args(argv)

    if opts.diagnose:
        out = diagnose(opts.headed, opts.diagnose)
        print(json.dumps(out, indent=1))
        return 0

    out = run(opts.headed, opts.prove_failure)
    rows = score(out)
    for name, ok, why in rows:
        print(f"[{'ok  ' if ok else 'BAD '}] {name}\n        {why}")
    if opts.json:
        opts.json.write_text(json.dumps(out, indent=1))
        print(f"raw: {opts.json}")
    bad = [name for name, ok, _ in rows if not ok]
    print(f"\n{len(rows) - len(bad)} of {len(rows)} clause(s) ok"
          f"{' (control run)' if opts.prove_failure else ''}")
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
