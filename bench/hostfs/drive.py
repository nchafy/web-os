#!/usr/bin/env python3
"""Does a file a reader creates inside the OS land on the host disk? The browser half.

`bench/hostfs/probe.mjs` asserts the mapping and the flush under plain Node. What it cannot see is
the join: the boot-time probe, the mount, and a real `sh` redirection reaching a directory that is
not part of the repository. This drives that.

The exercise is `echo > /mnt/host/...` at a real prompt, for `bench/edit-mode/drive.py`'s reason:
`>` opens with `O_TRUNC`, writes and CLOSES, which is the flush point, and it is what a reader would
actually type. The clause is read off the host filesystem and never off the page.

The directory is a scratch directory this script makes and deletes, so the run touches nothing a
reader owns and cannot be made to write into the repository — `serve.py` refuses a `--host-dir`
containing the served tree anyway.

    python3 bench/hostfs/drive.py
    python3 bench/hostfs/drive.py --control no-host-dir
"""
from __future__ import annotations

import functools
import json
import pathlib
import shutil
import sys
import tempfile
import threading
import time

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(REPO / "scripts"))
sys.path.insert(0, str(REPO / "bench" / "m26-desktop"))

import cdp  # noqa: E402
import probe as M26  # noqa: E402
import serve as serve_mod  # noqa: E402

READ_STATE = r"""(() => {
  const idx = globalThis.INDEX || {}
  return {
    phase: String(idx.phase || ''),
    notes: (idx.notes || []).map(String),
    errors: (idx.errors || []).map(String),
  }
})()"""

MARK = "created-inside-the-os"


def serve(root: pathlib.Path, host_dir):
    serve_mod.Handler.host_dir = str(host_dir) if host_dir else None
    handler = functools.partial(serve_mod.Handler, directory=str(root))
    httpd = serve_mod.Server(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def run(headed: bool, control):
    sand = pathlib.Path(tempfile.mkdtemp(prefix="hostfs-sand-")) / "work"
    (sand / "notes").mkdir(parents=True)
    (sand / "notes" / "existing.md").write_text("already on the host\n", encoding="utf-8")

    httpd, port = serve(REPO, None if control == "no-host-dir" else sand)
    clauses, readings = {}, {"control": control, "dir": str(sand)}
    try:
        args = () if headed else ("--headless=new",)
        with cdp.Browser(extra_args=args) as browser:
            page = browser.page()
            page.emulate_device(width=M26.VIEW_W, height=M26.VIEW_H, scale_factor=2, mobile=False)
            page.navigate(f"http://127.0.0.1:{port}/www/")
            deadline = time.time() + 120
            st = {}
            while time.time() < deadline:
                st = page.evaluate(READ_STATE) or {}
                if st.get("phase") == "live":
                    break
                time.sleep(0.5)
            readings["phase"] = st.get("phase")
            readings["notes"] = st.get("notes")
            clauses["theDesktopCameUp"] = st.get("phase") == "live"

            listed = made = read_back = ""
            if st.get("phase") == "live":
                M26.settle(page, 1200)
                focused = M26.focus_prompt(page)
                readings["prompt"] = focused
                if not focused.get("error"):
                    listed = M26.typed(page, "ls /mnt/host/notes")
                    made = M26.typed(page, f"echo {MARK} > /mnt/host/fresh.md")
                    read_back = M26.typed(page, "cat /mnt/host/fresh.md")
            readings["ls"] = listed
            readings["made"] = made
            readings["readBack"] = read_back

            clauses["theHostDirectoryIsMounted"] = "existing.md" in listed
            clauses["theMountIsAbsent"] = "existing.md" not in listed
            clauses["theShellAcceptedTheWrite"] = "sh:" not in made
            clauses["theOsReadsItBack"] = MARK in read_back

        fresh = sand / "fresh.md"
        readings["onDisk"] = fresh.read_text(encoding="utf-8") if fresh.is_file() else None
        clauses["theFileExistsOnTheHost"] = fresh.is_file()
        clauses["andHoldsTheBytes"] = readings["onDisk"] == MARK + "\n"
        clauses["noFileWasCreated"] = not fresh.is_file()
        return clauses, readings
    finally:
        httpd.shutdown()
        serve_mod.Handler.host_dir = None
        shutil.rmtree(sand.parent, ignore_errors=True)


WORLDS = {
    None: ("theDesktopCameUp", "theHostDirectoryIsMounted", "theShellAcceptedTheWrite",
           "theOsReadsItBack", "theFileExistsOnTheHost", "andHoldsTheBytes"),
    # The origin offers no directory: the desktop must still come up, `/mnt/host` must not be
    # there, and nothing must appear on disk. A control that only dropped the write would leave
    # "no file was created" green for the wrong reason.
    "no-host-dir": ("theDesktopCameUp", "theMountIsAbsent", "noFileWasCreated"),
}

TEXT = {
    "theDesktopCameUp": "the bare URL reached phase live",
    "theHostDirectoryIsMounted": "`ls /mnt/host/notes` shows a file that was on the host",
    "theMountIsAbsent": "/mnt/host is not mounted at all",
    "theShellAcceptedTheWrite": "`echo > /mnt/host/fresh.md` was accepted at a real prompt",
    "theOsReadsItBack": "`cat` inside the OS prints the new line",
    "theFileExistsOnTheHost": "a file that did not exist now exists on the host disk",
    "andHoldsTheBytes": "and holds exactly the bytes the OS wrote",
    "noFileWasCreated": "nothing was written to the host",
}


def main() -> int:
    args = sys.argv[1:]
    headed, control, i = False, None, 0
    while i < len(args):
        if args[i] == "--headed":
            headed, i = True, i + 1
        elif args[i] == "--control":
            if i + 1 >= len(args):
                print("drive.py: --control needs a world name")
                return 2
            control, i = args[i + 1], i + 2
        else:
            print(f"drive.py: unrecognised argument {args[i]!r}; pass --control and its world as "
                  f"TWO arguments. Known: {sorted(k for k in WORLDS if k)}")
            return 2
    if control not in WORLDS:
        print(f"drive.py: no such world {control!r}")
        return 2

    clauses, readings = run(headed, control)
    red = 0
    for tag in WORLDS[control]:
        ok = clauses.get(tag, False)
        red += 0 if ok else 1
        print(f"  {'ok  ' if ok else 'RED '} {tag}: {TEXT[tag]}")
    print()
    print("  world   :", control or "host mount on")
    print("  phase   :", readings.get("phase"))
    print("  ls      :", repr(readings.get("ls"))[:120])
    print("  made    :", repr(readings.get("made"))[:120])
    print("  on disk :", repr(readings.get("onDisk"))[:80])
    for note in (readings.get("notes") or [])[:4]:
        print("  note    :", note)
    print()
    print(f"{len(WORLDS[control]) - red} green / {red} red  [{control or 'host mount on'}]")
    return 0 if red == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
