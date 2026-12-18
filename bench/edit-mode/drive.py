#!/usr/bin/env python3
"""Does a save inside the operating system reach the file on disk? The browser half of edit mode.

`bench/edit-mode/probe.mjs` asserts the flush model under plain Node — which rows go, when, and
what a failure leaves behind. It cannot see the three joins that make the feature real: the kernel's
capability probe, the mount flag it decides, and `files.mjs`'s `close` row. Those need an origin
and a kernel, so they are here.

The exercise is a shell redirection and not a synthetic write, because `>` is what a reader would
actually type and because it opens with `O_TRUNC`, writes, and closes — which is the whole path:
`sh` opens the fd (`openRedirs`, src/bin/sh.mjs), the tree marks the row dirty, and `close` flushes
it through to the origin. A test that called `writeAt` directly would skip the one row the browser
half exists to cover.

The clause that matters is read off the filesystem, not off the page. `globalThis.INDEX` does not
publish a provider mount's `writable`, and adding that plumbing to prove this would be asserting the
report rather than the behaviour. The digest of the file on disk, before and after, is the subject.

`--control no-edit` serves the same tree with edit mode off, which is `scripts/serve.py` without
`--edit`. The desktop must still come up and the write must be refused — `/usr/doc/editor.txt` is
mode 0o444 on a read-only mount — and the bytes on disk must not move. A control that only removed
the endpoint would leave "the disk did not change" green for the wrong reason, so it asserts the
refusal too.

The target is restored in a `finally`, and its digest is printed before and after so a reader can
see that it was. If this process is killed between the write and the restore, the tree is left
edited: `git checkout -- src/doc/editor.txt` is the repair and the printed digest is what to
compare against.

Usage:
    python3 bench/edit-mode/drive.py
    python3 bench/edit-mode/drive.py --headed
    python3 bench/edit-mode/drive.py --control no-edit
"""
from __future__ import annotations

import hashlib
import json
import pathlib
import sys
import time
import urllib.error
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(REPO / "scripts"))
sys.path.insert(0, str(REPO / "bench" / "m26-desktop"))

import cdp  # noqa: E402
import probe as M26  # noqa: E402
import serve as serve_mod  # noqa: E402

#: The row the write lands on. A `path:` row of `USR_ENTRIES`, so the server's allowlist accepts it,
#: and a DATA file (mode 0o444) rather than a program — a corrupted program image would break the
#: next boot of every other check in the tree, and this one restores by digest, not by luck.
TARGET_REL = "src/doc/editor.txt"
TARGET_IN_OS = "/usr/doc/editor.txt"

#: What gets written. One line, no shell metacharacters beyond the redirection itself.
MARK = "edit-mode-reached-the-disk"


#: The page's own report, as `bench/range-optional/drive.py` reads it. `notes` carries a mount's
#: refusal, so a `/usr` that did not come up names itself here instead of surfacing as a mute
#: timeout at the prompt.
READ_STATE = r"""(() => {
  /* `idx` AND NOT `I`, which `bench/range-optional/drive.py` uses: a bare `I` is a first-person
     pronoun to `scripts/check_style.py`'s S1 detector, which scores this file's prose and cannot
     tell a JavaScript binding inside a raw string from a sentence. Five violations for one
     character. */
  const idx = globalThis.INDEX || {}
  return {
    phase: String(idx.phase || ''),
    state: String(idx.state || ''),
    notes: (idx.notes || []).map(String),
    errors: (idx.errors || []).map(String),
  }
})()"""


def digest(path: pathlib.Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def wire_probe(port: int) -> dict:
    """The capability document, read off the socket. The kernel's own `probeEdit` reads the same
    bytes; asserting them here is what separates "the server offers it" from "the kernel used it".
    """
    url = f"http://127.0.0.1:{port}{serve_mod.EDIT_PREFIX}"
    try:
        with urllib.request.urlopen(url, timeout=10) as res:
            return {"status": res.status, "doc": json.loads(res.read().decode("utf-8"))}
    except urllib.error.HTTPError as e:
        return {"status": e.code, "doc": None}
    except (urllib.error.URLError, ValueError) as e:
        return {"status": None, "doc": None, "why": str(e)}


def serve_tree(root: pathlib.Path) -> tuple[object, int]:
    """`scripts/serve.py`'s own handler over an arbitrary root, on a free port.

    `M26.serve_repo` is hardcoded to the repository, and the published-bundle world needs a
    DIFFERENT tree: the whole question there is what a bundle does, and a bundle is an assembled
    directory, not this one.
    """
    import functools
    import threading
    handler = functools.partial(serve_mod.Handler, directory=str(root))
    httpd = serve_mod.Server(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def publish_bundle() -> pathlib.Path:
    """Assemble the product into a scratch directory, with `scripts/publish.py` and not by hand."""
    import shutil
    import subprocess
    import tempfile
    out = pathlib.Path(tempfile.mkdtemp(prefix="edit-mode-bundle-")) / "site"
    r = subprocess.run(
        [sys.executable, str(REPO / "scripts" / "publish.py"), "--out", str(out)],
        capture_output=True, text=True, cwd=str(REPO))
    if r.returncode != 0:
        shutil.rmtree(out.parent, ignore_errors=True)
        raise SystemExit(f"drive.py: publish.py failed:\n{r.stderr[-800:]}")
    return out


def run(headed: bool, control: str | None) -> tuple[dict, dict]:
    bundle = publish_bundle() if control == "published-bundle" else None
    root = bundle if bundle is not None else REPO
    target = root / TARGET_REL
    before_bytes = target.read_bytes()
    before = digest(target)

    # The one switch between the world and its control. `Handler.edit` is `--edit`; `serve_repo`
    # subclasses `Handler`, so the attribute is inherited rather than reimplemented.
    #
    # The published-bundle world passes `--edit` on purpose. It is the combination the kernel's own
    # comment says must never write — a published page against an origin that offers edit mode —
    # and the refusal is `cfg.ephemeral`'s, not the server's. Asserting it needs the server to be
    # OFFERING, or the clause would pass for the wrong reason.
    serve_mod.Handler.edit = control != "no-edit"

    httpd, port = serve_tree(root) if bundle is not None else M26.serve_repo({})
    clauses: dict[str, bool] = {}
    readings: dict[str, object] = {
        "control": control, "target": TARGET_REL, "digestBefore": before,
    }
    try:
        wire = wire_probe(port)
        readings["wire"] = wire
        doc = wire.get("doc") or {}
        clauses["theOriginOffersEditMode"] = bool(
            wire.get("status") == 200 and doc.get("edit") is True
            and TARGET_REL in (doc.get("paths") or []))

        args = () if headed else ("--headless=new",)
        with cdp.Browser(extra_args=args) as browser:
            page = browser.page()
            page.emulate_device(width=M26.VIEW_W, height=M26.VIEW_H, scale_factor=2, mobile=False)
            # the bundle's page is at `/`, which is the whole point of `publish.py` (`PAGE_AS`).
            # Navigating to `/www/` there would 404 and the world would score a dead page as a
            # refusal to write.
            page.navigate(f"http://127.0.0.1:{port}/" if bundle is not None
                          else f"http://127.0.0.1:{port}/www/")

            # Polled to a deadline and then SCORED. Under the control the desktop still comes up, so
            # an early exit here would score none of the clauses the control is supposed to move.
            deadline = time.time() + 120
            st: dict = {}
            while time.time() < deadline:
                st = page.evaluate(READ_STATE) or {}
                if st.get("phase") == "live":
                    break
                time.sleep(0.5)
            readings["phase"] = st.get("phase")
            readings["notes"] = st.get("notes")
            readings["errors"] = st.get("errors")
            clauses["theDesktopCameUp"] = st.get("phase") == "live"

            wrote, read_back = "", ""
            if st.get("phase") == "live":
                M26.settle(page, 1200)
                focused = M26.focus_prompt(page)
                readings["prompt"] = focused
                if not focused.get("error"):
                    # The write, then the read-back through the OS. Two commands because a `cat`
                    # that agrees proves the tree took the bytes, and the digest below proves they
                    # left the tab — neither answers the other's question.
                    wrote = M26.typed(page, f"echo {MARK} > {TARGET_IN_OS}")
                    read_back = M26.typed(page, f"cat {TARGET_IN_OS}")
            readings["wrote"] = wrote
            readings["readBack"] = read_back

            # The errno by name, and not "did the shell say anything". `typed` returns the echoed
            # command and the next prompt along with any output, so a "the shell was quiet"
            # heuristic — `strip().endswith("$")` — is true in both worlds and scored this clause
            # red against a control that had behaved perfectly (`sh: /usr/doc/editor.txt: EROFS`,
            # disk unchanged). The refusal a read-only mount gives is EROFS, so that is the subject.
            clauses["theShellRefusedTheWrite"] = f"{TARGET_IN_OS}: EROFS" in wrote
            clauses["theShellAcceptedTheWrite"] = "EROFS" not in wrote and "sh:" not in wrote
            clauses["theOsReadsItBack"] = MARK in read_back

        # The subject. Read after the browser is gone, so nothing in the tab can be holding bytes
        # that have not left it.
        after = digest(target)
        readings["digestAfter"] = after
        readings["onDisk"] = target.read_text(encoding="utf-8", errors="replace")[:120]
        want = hashlib.sha256((MARK + "\n").encode("utf-8")).hexdigest()
        readings["digestWanted"] = want
        clauses["theDiskHoldsTheNewBytes"] = after == want
        clauses["theDiskIsUnchanged"] = after == before
        return clauses, readings
    finally:
        # Restored from the bytes read at the top, not from git: this must put the tree back even in
        # a worktree with other uncommitted work in it. Harmless for the bundle, which is deleted.
        target.write_bytes(before_bytes)
        httpd.shutdown()
        serve_mod.Handler.edit = False
        if bundle is not None:
            import shutil
            shutil.rmtree(bundle.parent, ignore_errors=True)


#: Which clauses each world must satisfy. A clause absent from a world is not scored there — the
#: write cannot both be accepted and refused, and listing both under one world would make the pair
#: unsatisfiable rather than meaningful.
WORLDS = {
    None: (
        "theOriginOffersEditMode", "theDesktopCameUp", "theShellAcceptedTheWrite",
        "theOsReadsItBack", "theDiskHoldsTheNewBytes",
    ),
    "no-edit": (
        "theDesktopCameUp", "theShellRefusedTheWrite", "theDiskIsUnchanged",
    ),
    # the combination that MUST never write. The origin OFFERS edit mode and the page is a published
    # bundle, so `cfg.ephemeral` is true and the kernel never asks. `/usr` is still writable there —
    # that is 397's RAM tree — so the shell write SUCCEEDS and the disk must not move: the bytes
    # live in the tab and a reload throws them away.
    "published-bundle": (
        "theOriginOffersEditMode", "theDesktopCameUp", "theShellAcceptedTheWrite",
        "theOsReadsItBack", "theDiskIsUnchanged",
    ),
}

TEXT = {
    "theOriginOffersEditMode": "GET /edit/ answers 200 and lists the target row",
    "theDesktopCameUp": "the bare URL reached phase live",
    "theShellAcceptedTheWrite": "`echo > /usr/doc/editor.txt` was accepted at a real prompt",
    "theShellRefusedTheWrite": "the same redirection was REFUSED on a read-only mount",
    "theOsReadsItBack": "`cat` inside the OS prints the new line",
    "theDiskHoldsTheNewBytes": "the file in the working copy is now exactly those bytes",
    "theDiskIsUnchanged": "the file in the working copy did not move",
}


def main() -> int:
    """Parse argv STRICTLY. An unrecognised argument is refused, not ignored.

    `--control no-edit` arriving as ONE argument — which is what an unquoted `$w` gives in zsh,
    since it does not word-split parameter expansions — matched no flag, so the probe silently ran
    the DEFAULT world and printed five green clauses under the control's name. Three worlds were
    reported from three identical runs. A harness that cannot reach what it was pointed at must say
    so; `argv` is the thing it is pointed at.
    """
    args = sys.argv[1:]
    headed = False
    control = None
    i = 0
    while i < len(args):
        if args[i] == "--headed":
            headed = True
            i += 1
        elif args[i] == "--control":
            if i + 1 >= len(args):
                print("drive.py: --control needs a world name")
                return 2
            control = args[i + 1]
            i += 2
        else:
            print(f"drive.py: unrecognised argument {args[i]!r}. Pass --control and its world as "
                  f"TWO arguments; known worlds: {sorted(k for k in WORLDS if k)}")
            return 2
    if control not in WORLDS:
        print(f"drive.py: no such world {control!r}; known: {sorted(k for k in WORLDS if k)}")
        return 2

    clauses, readings = run(headed, control)
    scored = WORLDS[control]
    red = 0
    for tag in scored:
        ok = clauses.get(tag, False)
        if not ok:
            red += 1
        print(f"  {'ok  ' if ok else 'RED '} {tag}: {TEXT[tag]}")
    print()
    print("  world   :", control or "edit mode on")
    print("  phase   :", readings.get("phase"))
    print("  wire    :", json.dumps(readings.get("wire", {}).get("status")))
    print("  before  :", readings.get("digestBefore"))
    print("  after   :", readings.get("digestAfter"))
    print("  wanted  :", readings.get("digestWanted"))
    print("  on disk :", repr(readings.get("onDisk"))[:140])
    print("  wrote   :", repr(readings.get("wrote"))[:140])
    print("  readBack:", repr(readings.get("readBack"))[:140])
    for note in (readings.get("notes") or [])[:4]:
        print("  note    :", note)
    for err in (readings.get("errors") or [])[:4]:
        print("  error   :", err)
    print()
    print(f"{len(scored) - red} green / {red} red  [{control or 'edit mode on'}]")
    return 0 if red == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
