"""The upload check, split out of check.py, which imports this module at its bottom."""

import json
import time

from check import (
    Control, Env, LANDING_DOCUMENT, LANDING_READY, M15_SCREEN, Root, UPLOAD_LABELS, _m15_type,
    check,
)


# M28: A FILE FROM THE READER'S OWN COMPUTER

#: THE PRODUCT'S OWN URL, and its ready expression is `landing`'s rather than a second copy: both
#: checks drive `www/index.html`, so two spellings of "this page has finished booting" is exactly
#: the drift CLAUDE.md's single-source table exists to stop.
UPLOAD_DOCUMENT = LANDING_DOCUMENT
UPLOAD_READY = LANDING_READY
UPLOAD_TIMEOUT = 300.0

UPLOAD_FILE = "from-my-computer.txt"
UPLOAD_BODY = "brought-in-from-outside-the-os"
#: A ZERO-BYTE FILE WITH NO EXTENSION, dropped in the same gesture. Both are legal and both needed
#: a stated answer: a file with no bytes is still a file, and a name with no dot is a NAME and not a
#: file of type "" (`std.extOf`'s rule), so neither may be refused.
UPLOAD_EMPTY = "no-extension-and-empty"
#: A NAME CARRYING A PATH SEPARATOR, which is the one input that could aim a landing somewhere the
#: reader was not pointing. A browser's own `File.name` never has one, so this can only arrive from
#: a forged page message — which is why the kernel REFUSES it rather than quietly taking the
#: basename, and why it is asserted here by errno name.
UPLOAD_ESCAPE = "../escaped.txt"
#: TWO FILES OF ONE NAME IN ONE GESTURE, which `#stageOne`'s docstring names as reader-reachable: a
#: Finder search view drags `a/x.txt` and `b/x.txt` as two `x.txt`. It is the only route to -EINVAL
#: from the STAGING path rather than from `checkName`, and the two are not the same branch —
#: `UPLOAD_ESCAPE` above is refused before a byte is written. The arm that reports it threw a
#: `ReferenceError` from `82f4e7c` until this clause existed, and `handle()` turns a throw into
#: `panic`, which marks every live process ST_KDOWN. `bench/m28-upload/probe.mjs --control
#: broken-counter` is the same world under node, with the subset it moves declared.
UPLOAD_TWICE = "dropped-twice.txt"

#: THE GESTURE. A real `DataTransfer` holding real `File`s, dispatched at the host's own root so the
#: listener under test is the one that ships.
#:
#: THERE IS NO DRIVER FOR AN OS-LEVEL FILE DROP IN EITHER ENGINE. `scripts/cdp.py` has no
#: `Input.dispatchDragEvent` and CDP's drag domain needs `Input.setInterceptDrags` plus a host drag
#: the browser never starts here; WebDriver BiDi has no HTML5 drag-and-drop action at all. So this
#: is a CONSTRUCTED drop, and the honest bound on it is: every clause below proves the path from the
#: page's own `drop` listener inward, and NONE of them proves that a drag out of Finder reaches that
#: listener. `theDragoverDefaultIsRefused` narrows that gap as far as it can be narrowed — it reads
#: `defaultPrevented` back off a real `dragover`, which is the half that decides whether the browser
#: NAVIGATES to the file and takes the whole desktop with it. `bench/m28-upload/firefox-upload.py`
#: is the same reading in the second engine.
UPLOAD_DROP = """(async (files, miss) => {
  const I = globalThis.INDEX || {}
  const host = I.host
  if (!host) return { error: 'no host' }
  const win = host.desktopWin()
  if (!win) return { error: 'no desktop window' }
  const entry = host.get(win)
  if (!entry) return { error: 'no entry for the desktop window' }
  const b = entry.win.bodyEl.getBoundingClientRect()
  if (!(b.width > 0 && b.height > 0)) return { error: 'no measurable desktop box' }
  /* THE FAR CORNER, AND THE RECTANGLE IS READ OFF THE DOM RATHER THAN COMPUTED. `files` resolves a
   * drop through `dropTargetAt`, which lands it on a FOLDER row *inside* that folder — so a point
   * over one of the shipped shortcuts would be a correct drop into the wrong place. The icon grid
   * fills from the first lane, so the bottom-right is empty paper. A geometry derived from a
   * constant is what failed in M11 and M12 (constraint 264). */
  const x = miss ? Math.round(b.right + 4000) : Math.round(b.right - 8)
  const y = miss ? Math.round(b.bottom + 4000) : Math.round(b.bottom - 8)
  const dt = new DataTransfer()
  for (const f of files) {
    const body = f.size > 0 ? new Uint8Array(f.size) : new TextEncoder().encode(f.body || '')
    dt.items.add(new File([body], f.name))
  }
  /* WAIT ON A FRESH ANSWER AND NOT ON AN ANSWER EXISTING. A second gesture finds the first one's
   * `lastHostResult` already set, so a wait for non-null returns at once and the reading belongs
   * to the previous drop — which is how this check's two refusal clauses first read `refusals: []`
   * off the successful gesture before them and failed over a kernel that had refused correctly.
   * `hostResults` and `hostDropsNoTarget` both only ever rise. */
  const wasResults = host.stats.hostResults
  const wasNoTarget = host.stats.hostDropsNoTarget
  const before = host.stats.hostDrops
  const over = new DragEvent('dragover',
    { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt })
  const notCancelled = host.into.dispatchEvent(over)
  const drop = new DragEvent('drop',
    { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt })
  host.into.dispatchEvent(drop)
  /* THE LISTENER IS ASYNC AND THE EVENT IS NOT, so this awaits the page's OWN record of the
   * gesture rather than a fixed sleep: a read taken when `drop` returns is taken before any byte
   * has been read off a `File`. */
  const deadline = Date.now() + 25000
  while (Date.now() < deadline) {
    if (host.stats.hostResults > wasResults
        || host.stats.hostDropsNoTarget > wasNoTarget) break
    await new Promise((r) => setTimeout(r, 40))
  }
  return {
    win, x, y, asked: files.length, inTransfer: dt.files.length, before,
    dragoverPrevented: notCancelled === false && over.defaultPrevented === true,
    dropPrevented: drop.defaultPrevented === true,
    offered: host.lastHostFiles || null,
    result: host.lastHostResult || null,
    stats: {
      results: host.stats.hostResults | 0,
      dragOvers: host.stats.hostDragOvers | 0,
      refused: host.stats.hostNavigationsRefused | 0,
      drops: host.stats.hostDrops | 0,
      delivered: host.stats.hostDelivered | 0,
      read: host.stats.hostFilesRead | 0,
      noTarget: host.stats.hostDropsNoTarget | 0,
    },
  }
})"""

#: WHAT A READER CAN SEE, through `www/deskgrid.mjs` — the ONE reader of a drawn grid, imported
#: rather than reimplemented. A second decoder of the renderer's output is the drift that made two
#: bench scripts restate `files`' row geometry until M15 moved the rows and the wrong file was
#: dragged.
UPLOAD_READ = """(async () => {
  const I = globalThis.INDEX || {}
  const host = I.host || null
  const grid = await import('/www/deskgrid.mjs')
  let labels = []
  let why = ''
  try {
    const entry = host ? host.get(host.desktopWin()) : null
    labels = entry ? [...grid.labelPoints(entry).keys()] : []
  } catch (e) { why = String(e && e.message || e) }
  return {
    state: String(I.state || ''), isolated: self.crossOriginIsolated === true,
    errors: (I.errors || []).length, faults: (I.faults || []),
    terminal: Boolean(document.querySelector('.terminal')),
    labels, why,
  }
})()"""

UPLOAD_SHAPE = {
    "state": str, "isolated": bool, "errors": int, "faults": list,
    "terminal": bool, "labels": list, "why": str,
}


def _upload_click(env: Env, selector: str) -> bool:
    """Click the middle of `selector`. THE TERMINAL IS CLICKED BEFORE IT IS TYPED AT, and that was
    learned the expensive way in `bench/m22-pins/probe.py`: a command typed into an unfocused
    terminal is a command the shell never sees, and the symptom is an empty reading rather than an
    error — a clause passing because its measurement failed."""
    spot = env.page.evaluate(
        "(() => { const el = document.querySelector(%s); if (!el) return null;"
        " const b = el.getBoundingClientRect();"
        " return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) } })()"
        % json.dumps(selector))
    if not spot:
        return False
    for kind in ("mousePressed", "mouseReleased"):
        env.page.call("Input.dispatchMouseEvent", type=kind, x=spot["x"], y=spot["y"],
                      button="left", clickCount=1,
                      buttons=1 if kind == "mousePressed" else 0)
    return True


def _upload_prompt(env: Env) -> bool:
    """Wait for the shell's first prompt, having focused the terminal. Polled rather than slept on,
    for `check_m15`'s reason: a shell that never prompts is a product failure and must come out of
    this check as a FAIL rather than as BROKEN."""
    _upload_click(env, ".terminal")
    deadline = time.monotonic() + 30.0
    while time.monotonic() < deadline:
        if "$" in (env.page.evaluate(M15_SCREEN) or ""):
            return True
        time.sleep(0.25)
    return False


def _upload_labels(env: Env, want: str, wait: float = 8.0) -> dict:
    """The drawn labels, polled until `want` appears or `wait` runs out.

    THE SAME WAIT IS SPENT WHETHER OR NOT THE NAME ARRIVES, and that is the honest part: a desktop
    repaints on its own schedule — a `files` process re-reads the directory and sends a new display
    list — so a read taken the instant the drop returns is a read taken before the picture changed.
    `bench/m28-upload/firefox-upload.py` was red for exactly that and the reload showed the file,
    which is a harness timing fault and not a product one. A control given less time to settle
    would pass because it was given less chance, which verifies nothing.
    """
    deadline = time.monotonic() + wait
    got: dict = {}
    while True:
        got = env.read(UPLOAD_READ, UPLOAD_SHAPE, await_promise=True)
        if want in got["labels"]:
            return got
        if time.monotonic() >= deadline:
            return got
        time.sleep(0.8)


@check(
    name="upload",
    milestone="m28",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.STAGE_FREED_EARLY,
              Control.REFUSAL_COUNTER_UNDECLARED),
    labels=UPLOAD_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=UPLOAD_DOCUMENT,
    ready_expr=UPLOAD_READY,
    ready_what="globalThis.INDEX reaching done/aborted/error (www/index.html at its BARE URL — "
               "the product, which is where a reader drops a file)",
    ready_timeout=UPLOAD_TIMEOUT,
    refusal_expr="globalThis.INDEX && globalThis.INDEX.state",
    refusal_want="aborted",
    note="A FILE FROM THE READER'S OWN COMPUTER, in the owner's words 'i also want to be able to "
         "upload files from my computer to desktop' — and the persistence half of that ask is "
         "about THE FILE SYSTEM, so the clause that matters most here is the one after the "
         "reload.\n"
         "WHY IT NEEDED NO NEW SYSCALL, which is the design and not a detail. A process holds only "
         "integers (constraint 15), so it can never be handed a `File` — and the page is the only "
         "side that holds one. The bytes are staged on the tmpfs by `src/kernel/hostfiles.mjs` and "
         "offered to the window under the pointer as the `DOBJ_PATHS` drop a program ALREADY "
         "takes (constraints 240, 241), so `src/bin/files.mjs` needed no change at all and the "
         "trust boundary gained nothing. The page supplies BYTES; the object, the offer and the "
         "`WEV_DROP` are the kernel's, which is `WinMgr.feed`'s own rule about a page that may not "
         "post a drop naming an offer no object carries (constraint 243).\n"
         "WHAT IS NOT PROVEN, STATED BECAUSE IT BOUNDS EVERY CLAUSE. Neither driver can deliver an "
         "OS-level file drop: `scripts/cdp.py` has no `Input.dispatchDragEvent` and WebDriver BiDi "
         "has no HTML5 drag-and-drop action. The `drop` is CONSTRUCTED on the page, so what is "
         "measured is the whole path from the page's own listener inward and NOT that a drag out "
         "of Finder reaches that listener. The `dragover` clause is what narrows the gap: it reads "
         "`defaultPrevented` back off a real event, and an un-prevented `dragover` is the defect "
         "that looks like a crash — the browser navigates to the file and the desktop is simply "
         "gone, with nothing thrown anywhere.\n"
         "WHY THE REFUSALS ARE TWO CLAUSES AND NOT ONE. A single 'it refused' passes for a kernel "
         "that refused for the wrong reason, which is what M3's `truncate` did (it answered ENOENT "
         "where it owed EROFS). EFBIG for the per-file ceiling and EINVAL for a name carrying a "
         "path separator are asserted separately and BY NAME through `errName`, and the numbers are "
         "WASI preview1's rather than Linux's (constraint 306).\n"
         "THE STAGED BYTES ARE SPOOLED AND NOT FREED WITH THEIR OBJECT, and the control is that "
         "mistake restored. `src/bin/files.mjs` closes the drop fd in a `finally` BEFORE the loop "
         "that copies the bytes — correct for an ordinary drag, whose paths name the reader's own "
         "files — so a reclaim on the object's last reference deleted the staged file between the "
         "read of its NAME and the read of its CONTENTS. Measured: the bytes staged, the object "
         "delivered, the event queued, nothing landed, and no error anywhere, with the refusal "
         "visible only inside a process that never exits. "
         "`bench/m28-upload/probe.py --diagnose desktop` is what found it.\n"
         "negative controls:\n"
         "  stage-freed-early — the served `src/kernel/hostfiles.mjs` reclaims a gesture's staged "
         "bytes the moment it is delivered, restoring the measured defect above. The five clauses "
         "about a file on the volume, its bytes, the drawn icon and the reload MUST fall; "
         "staging, delivery and both refusals MUST hold, because the kernel's half is unchanged.\n"
         "  no-isolation — no SAB, so no kernel, no desktop process and nothing to drop on. "
         "Declared UNMEASURABLE: the gesture does not happen rather than happening wrongly.",
    control_address="bench/m28-upload/probe.py, bench/m28-upload/firefox-upload.py",
)
def check_upload(env: Env) -> None:
    got = env.read(UPLOAD_READ, UPLOAD_SHAPE, await_promise=True)
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/index.html aborted: without cross-origin isolation the kernel's SAB is not "
            "constructible, so no desktop process runs and there is no window to drop a file on.")
    if got["state"] == "error":
        env.unmeasurable("www/index.html reported state 'error'. Nothing below was measured.")
    env.expect("page isolated", got["isolated"], True)

    # THE GOOD GESTURE: a text file with bytes, and a zero-byte file with no extension.
    good = env.page.evaluate(
        "(%s)(%s, false)" % (UPLOAD_DROP, json.dumps([
            {"name": UPLOAD_FILE, "body": UPLOAD_BODY, "size": 0},
            {"name": UPLOAD_EMPTY, "body": "", "size": 0},
        ])), await_promise=True) or {}
    if good.get("error"):
        env.unmeasurable("the drop could not be built on this page: %s" % good["error"])
    stats = good.get("stats") or {}
    result = good.get("result") or {}

    env.expect_that("the dragover default is refused, so the browser cannot navigate to the file",
                    good.get("dragoverPrevented") is True and stats.get("refused") == 1,
                    {"prevented": good.get("dragoverPrevented"),
                     "dragOvers": stats.get("dragOvers"), "refusals": stats.get("refused")})
    env.expect_that("the drop's own default is refused too",
                    good.get("dropPrevented") is True,
                    {"dropPrevented": good.get("dropPrevented")})
    env.expect_that("the page read the bytes off both files", stats.get("read") == 2,
                    {"read": stats.get("read"), "noTarget": stats.get("noTarget"),
                     "readFailed": stats.get("readFailed"), "offered": good.get("offered")})
    env.expect_that("the kernel delivered the drop to the desktop window",
                    stats.get("delivered") == 1 and result.get("ok") is True
                    and result.get("win") == good.get("win"),
                    {"delivered": stats.get("delivered"), "result": result,
                     "aimedAtWin": good.get("win")})
    env.expect_that("the kernel staged both files, including the zero-byte one",
                    result.get("staged") == 2
                    and sorted(result.get("names") or []) == sorted([UPLOAD_FILE, UPLOAD_EMPTY]),
                    {"staged": result.get("staged"), "names": result.get("names")})
    env.expect_that("nothing in the good selection was refused",
                    result.get("refusals") == [], {"refusals": result.get("refusals")})

    # WHAT A READER CAN SEE. Polled, because the desktop repaints on its own schedule.
    drawn = _upload_labels(env, UPLOAD_FILE)
    env.expect_that("the desktop DRAWS the file a reader dropped",
                    UPLOAD_FILE in drawn["labels"],
                    {"labels": drawn["labels"], "why": drawn["why"]})

    # AND WHAT A SECOND PROCESS SEES. `ls` and `cat` are not the file manager, so a name on screen
    # is a name on the volume rather than a name in the desktop's own memory.
    if not _upload_prompt(env):
        env.unmeasurable("the shell never printed a prompt, so no second process could be asked "
                         "what is on the volume")
    listing = _m15_type(env, "ls ~/Desktop", until="$")
    env.expect_that("a second process lists both dropped files in the desktop folder",
                    UPLOAD_FILE in listing and UPLOAD_EMPTY in listing,
                    {"ls": listing.strip()[:400]})
    body = _m15_type(env, "cat ~/Desktop/%s" % UPLOAD_FILE, until="$")
    env.expect_that("and reads back the reader's own bytes", UPLOAD_BODY in body,
                    {"cat": body.strip()[:300]})

    # THE REFUSALS, EACH BY ERRNO NAME. A separate gesture, so the two bad files are the whole
    # selection and `refusals` carries exactly them — a good file beside them would make a partial
    # landing and a partial landing cannot say which refusal was which.
    over = env.page.evaluate(
        "(%s)(%s, false)" % (UPLOAD_DROP, json.dumps([
            {"name": "far-too-big.bin", "body": "", "size": 9 * 1024 * 1024},
            {"name": UPLOAD_ESCAPE, "body": "", "size": 0},
        ])), await_promise=True) or {}
    bad = ((over.get("result") or {}).get("refusals") or []) if not over.get("error") else []
    big = next((r for r in bad if r.get("name") == "far-too-big.bin"), None)
    esc = next((r for r in bad if r.get("name") == UPLOAD_ESCAPE), None)
    env.expect_that("a file over the ceiling is refused EFBIG, by name and naming the file",
                    bool(big) and big.get("why") == "EFBIG" and (big.get("max") or 0) > 0,
                    {"refusal": big, "allRefusals": bad, "error": over.get("error")})
    env.expect_that("a name carrying a path separator is refused EINVAL, by name",
                    bool(esc) and esc.get("why") == "EINVAL",
                    {"refusal": esc, "allRefusals": bad})
    after_bad = _m15_type(env, "ls ~/Desktop", until="$")
    env.expect_that("the oversized drop landed nothing at all",
                    "far-too-big.bin" not in after_bad and "escaped.txt" not in after_bad,
                    {"ls": after_bad.strip()[:400]})

    # THE RELOAD IS THE OWNER'S OWN ASK. A file that lives in the page is a file that is gone, and
    # the only way to tell that from a file on the volume is to throw the page away.
    env.reload()
    kept = _upload_labels(env, UPLOAD_FILE)
    env.expect_that("it is STILL on the desktop after a reload", UPLOAD_FILE in kept["labels"],
                    {"labels": kept["labels"], "why": kept["why"]})
    if not _upload_prompt(env):
        env.unmeasurable("after the reload the shell never printed a prompt, so persistence could "
                         "not be read from a second process")
    again = _m15_type(env, "cat ~/Desktop/%s" % UPLOAD_FILE, until="$")
    env.expect_that("and a second process still reads its bytes after the reload",
                    UPLOAD_BODY in again, {"cat": again.strip()[:300]})

    # TWO FILES OF ONE NAME, which is the only gesture that reaches -EINVAL from the STAGING path.
    # LAST, and deliberately: the arm that reports this refusal threw a ReferenceError until this
    # clause existed, and a throw here is a kernel `panic` that marks every live process ST_KDOWN —
    # so an earlier placement would take every clause above down with it and the report would say
    # nothing about which one failed.
    twice = env.page.evaluate(
        "(%s)(%s, false)" % (UPLOAD_DROP, json.dumps([
            {"name": UPLOAD_TWICE, "body": UPLOAD_BODY, "size": 0},
            {"name": UPLOAD_TWICE, "body": UPLOAD_BODY, "size": 0},
        ])), await_promise=True) or {}
    dup = (twice.get("result") or {}) if not twice.get("error") else {}
    dup_refusals = dup.get("refusals") or []
    env.expect_that("two files of one name: the first lands and the second is refused EINVAL",
                    dup.get("ok") is True and dup.get("staged") == 1
                    and [r.get("why") for r in dup_refusals] == ["EINVAL"]
                    and [r.get("name") for r in dup_refusals] == [UPLOAD_TWICE],
                    {"result": dup, "refusals": dup_refusals, "error": twice.get("error")})
    # THE POSITIVE CONTROL FOR THE CLAUSE ABOVE: a kernel that panicked reporting that refusal
    # answers nothing, so `result` is absent for a correct refusal and for a dead kernel alike and
    # the clause above cannot tell them apart. This asks a SECOND PROCESS to do something, and
    # deliberately something the drop did not touch — `ls ~` and not `ls ~/Desktop` — so it is a
    # reading of whether the kernel is up and not a second reading of whether the file landed.
    # That is also what keeps it orthogonal to `stage-freed-early`, which takes the staged bytes
    # away and leaves the kernel running.
    survived = _m15_type(env, "ls ~", until="$")
    env.expect_that("...and the kernel survived reporting it",
                    "Desktop" in survived, {"ls": survived.strip()[:400]})

    # AND IT TIDIES UP, which is a clause rather than a courtesy. The session tree is SHARED by
    # every check in the run (one OPFS volume, one browser), so a proof that leaves a file on the
    # desktop changes the picture `check_landing` and `check_m25` are asserting about. `--negative
    # leaves-its-tree` is M25's control for exactly this failure and this is the same discipline.
    _m15_type(env, "rm ~/Desktop/%s ~/Desktop/%s ~/Desktop/%s"
              % (UPLOAD_FILE, UPLOAD_EMPTY, UPLOAD_TWICE), until="$")
    final = _m15_type(env, "ls ~/Desktop", until="$")
    env.expect_that("the proof left nothing of its own in the shared session tree",
                    UPLOAD_FILE not in final and UPLOAD_EMPTY not in final
                    and UPLOAD_TWICE not in final,
                    {"ls": final.strip()[:400]})
    env.shoot("upload")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("no process faulted", got["faults"] == [], {"faults": got["faults"]})
    env.expect_that("the kernel raised no error", kept["errors"] == 0,
                    {"first": got["errors"], "afterReload": kept["errors"]})
