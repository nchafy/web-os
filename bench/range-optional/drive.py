#!/usr/bin/env python3
"""DOES THE PRODUCT BOOT FROM AN ORIGIN THAT IGNORES `Range`? The bare URL, in a real Chrome.

THE DEPLOYED OPERATING SYSTEM DID NOT. Measured against https://nickchafy.com/ on 2026-12-11, read
off `globalThis.INDEX.notes`:

    /usr not mounted:   ENODEV src/libos/syscall.mjs: provider local failed its capability probe:
                        range-ignored (status 200)
    /etc not mounted:   ENODEV src/skel/Desktop/programs.desktop: ... range-ignored (status 200)
    /bench not mounted: ENODEV bench/m4-fs/program.mjs: ... range-ignored (status 200)

...so `INDEX.seed.seed.why` read "there is no base to copy: /usr is not mounted" and the desktop
died with `Error: /src/bin/term.mjs opened 0 of 1 window(s) within 10000 ms`. All 111 product files
answered 200 on that origin; nothing was missing. RFC 9110 §14.2 lets a server ignore `Range`
(<https://www.rfc-editor.org/rfc/rfc9110.html#section-14.2>) and the client refused to accept it.

WHY NO REGISTERED CHECK SAW IT: every check in `scripts/check.py` is served by `scripts/serve.py`,
which implements 206 — so the suite was green over a product that could not mount a filesystem.
This probe serves the product's own bytes with `Handler.ranges = False`, which is
`scripts/serve.py --ignore-range`, and asserts the mounts come up anyway.

IT IS THE BROWSER HALF. `node bench/range-optional/probe.mjs` is the other one and is where the
bytes are compared object by object; what only Chrome can answer is whether the SHELL comes up —
`sh`, `ls` and `cat` are themselves read out of `/usr/bin` over those sliced reads, so a prompt that
answers at all is a program the slicing served.

`--control strict-local` removes the `rangeOptional` declaration from the served
`src/kernel/providers.mjs`, which is the tree before the fix: eight of the nine clauses must move
and `theOriginIgnoresRanges` must hold, because that one is the SERVER's behaviour and no client
patch can reach it. `--prove-failure` is the same run, scored.

Usage:
    python3 bench/range-optional/drive.py
    python3 bench/range-optional/drive.py --headed
    python3 bench/range-optional/drive.py --control strict-local
    python3 bench/range-optional/drive.py --prove-failure
"""
from __future__ import annotations

import functools
import json
import pathlib
import re
import sys
import threading
import time
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(REPO / "scripts"))
sys.path.insert(0, str(REPO / "bench" / "m26-desktop"))

import cdp  # noqa: E402
import serve as serve_mod  # noqa: E402
import probe as M26  # noqa: E402

#: The one line that declares the capability, as a whole line with its indentation so a patch
#: cannot land inside a comment that quotes the same expression.
DECLARATION = "    rangeOptional: true,\n"

def probe_object() -> str:
    """The object `mountProvider` probes for `/usr`, READ OUT OF THE MANIFEST and never written
    here.

    `USR_ENTRIES[0].path` is the kernel's fact and this file cannot import an `.mjs`, so it is
    extracted and the extraction FAILS LOUDLY — `bench/m19-advance/probe.py`'s rule for reading a
    constant out of a module it cannot import. A copy would go stale the first time a row is added
    at the top of that manifest, and the probe would then ask the server about a file the mount does
    not probe, with every clause still green.

    IT IS A PROVIDER PATH AND NOT A MOUNT NAME. `src/libos/syscall.mjs` is published by the `src/`
    tree AND mounted as `/usr/lib/syscall.mjs`; what the capability probe fetches is the former,
    because the provider template is `/{path}`.
    """
    rel = "src/kernel/providerfs.mjs"
    text = (REPO / rel).read_text()
    head = text.find("export const USR_ENTRIES")
    if head < 0:
        raise SystemExit(f"STALE AS A RIG: {rel} has no `export const USR_ENTRIES`, so this probe "
                         "cannot find out which object the mount probes.")
    found = re.search(r'path:\s*"([^"]+)"', text[head:])
    if not found:
        raise SystemExit(f"STALE AS A RIG: {rel}'s USR_ENTRIES has no `path: \"...\"` row.")
    return "/" + found.group(1)

#: A substring of `/usr/share/readme.txt` that a `cat` through the sliced reads must produce. One
#: source line, so no terminal wrap can break it at this viewport.
README_LINE = "which is the one image format a display list can draw"

CONTROLS = {
    "strict-local": (
        "the `local` row's `rangeOptional` declaration removed: the tree before this change",
        (
            "usrMounted", "etcMounted", "benchMounted", "noRangeNotes", "theBaseWasSeeded",
            "theDesktopCameUp", "theRootListsItsMounts", "aProcessReadTheSlicedBytes",
        ),
    ),
}


def control_override(name: str) -> dict[str, bytes]:
    """The broken world as SERVED BYTES. Raises if the anchor is gone, so a patch that missed is
    never read as a pass."""
    if name != "strict-local":
        raise SystemExit(f"no control named {name!r}. Known: {', '.join(CONTROLS)}")
    rel = "src/kernel/providers.mjs"
    text = (REPO / rel).read_text()
    if text.count(DECLARATION) != 1:
        raise SystemExit(
            f"STALE AS A RIG: {rel} does not contain exactly one\n  {DECLARATION!r}\n"
            f"so --control {name} cannot be served. Fix the anchor rather than dropping the clause.")
    return {f"/{rel}": text.replace(DECLARATION, "", 1).encode()}


def serve_ignoring_ranges(override: dict[str, bytes]) -> tuple[object, int]:
    """The repo root with COOP/COEP and the process-realm CSP, answering every ranged GET with the
    whole object and a plain 200.

    `serve_mod.Handler` SUBCLASSED AND `ranges = False`, never a range implementation of its own:
    the behaviour under test is the absence of one, and `bench/m26-desktop/probe.py`'s `serve_repo`
    docstring records what a second copy of the serving rules cost this project — its override map
    answered 200 to a ranged GET, `/usr` refused to mount, and the symptom named nothing about
    ranges. The override path therefore carries no `Range` handling either, which is the same world
    as the rest of the tree rather than a second one.
    """
    class Patched(serve_mod.Handler):
        ranges = False

        def send_head(self):  # noqa: N802 - BaseHTTPRequestHandler's own name
            body = override.get(self.path.split("?")[0])
            if body is None:
                return super().send_head()
            import io
            self.send_response(200)
            self.send_header("Content-Type", "text/javascript")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            return io.BytesIO(body)

    Patched.isolate = True
    handler = functools.partial(Patched, directory=str(REPO))
    httpd = serve_mod.Server(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


READ_STATE = r"""(() => {
  const I = globalThis.INDEX || {}
  const seed = (I.seed && I.seed.seed) || null
  return {
    phase: String(I.phase || ''),
    state: String(I.state || ''),
    notes: (I.notes || []).map(String),
    errors: (I.errors || []).map(String),
    /* `ran` AND NOT `ok`: `src/kernel/seed.mjs`'s report has no `ok` field, and reading one gives
     * `undefined` for a seed that worked perfectly — which this probe did on its first run and
     * scored as a defect. `why` is the one reason field, empty when nothing went wrong. */
    seedRan: seed ? seed.ran === true : null,
    seedWhy: seed ? String(seed.why || '') : '',
    /* `files` IS 0 BY DESIGN AND IS A READING, NEVER A CLAUSE: `BASE_IN_HOME` in
     * `src/kernel/seed.mjs` is deliberately empty, so the copy makes the tree and copies no file
     * out of the base. Printed so nobody reads the zero as this probe's finding. */
    seedFiles: seed ? (seed.files ?? null) : null,
  }
})()"""


def gate_origin(port: int) -> dict:
    """The server's own behaviour, asserted before Chrome exists: a probe whose origin turned out to
    serve ranges would be a probe of the world it was built to leave."""
    obj = probe_object()
    req = urllib.request.Request(f"http://127.0.0.1:{port}{obj}",
                                 headers={"Range": "bytes=0-15"})
    with urllib.request.urlopen(req, timeout=10) as res:
        body = res.read()
        return {
            "object": obj,
            "status": res.status,
            "contentRange": res.headers.get("Content-Range"),
            "acceptRanges": res.headers.get("Accept-Ranges"),
            "bytes": len(body),
            "onDisk": (REPO / obj.lstrip("/")).stat().st_size,
        }


def run(headed: bool, control: str) -> tuple[dict, dict]:
    override = control_override(control) if control else {}
    httpd, port = serve_ignoring_ranges(override)
    clauses: dict[str, bool] = {}
    readings: dict[str, object] = {"control": control or None, "served": sorted(override)}
    try:
        wire = gate_origin(port)
        readings["wire"] = wire
        clauses["theOriginIgnoresRanges"] = bool(
            wire["status"] == 200 and wire["contentRange"] is None
            and wire["acceptRanges"] is None and wire["bytes"] == wire["onDisk"])

        args = () if headed else ("--headless=new",)
        with cdp.Browser(extra_args=args) as browser:
            page = browser.page()
            page.emulate_device(width=M26.VIEW_W, height=M26.VIEW_H, scale_factor=2, mobile=False)
            page.navigate(f"http://127.0.0.1:{port}/www/")
            # POLLED TO A DEADLINE AND THEN SCORED, never aborted: under the control the desktop
            # never reaches `live`, and a probe that exited there could score none of the eight
            # clauses that control claims to move.
            deadline = time.time() + 90
            st: dict = {}
            while time.time() < deadline:
                st = page.evaluate(READ_STATE) or {}
                if st.get("phase") == "live":
                    break
                time.sleep(0.5)
            readings["phase"] = st.get("phase")
            readings["notes"] = st.get("notes")
            readings["errors"] = st.get("errors")
            readings["seed"] = {"ran": st.get("seedRan"), "why": st.get("seedWhy"),
                                "files": st.get("seedFiles")}
            notes = st.get("notes") or []

            # EACH MOUNT'S REFUSAL BY ITS OWN NAME, three clauses and not one: `/etc` is probed
            # against an 80-byte object and `/usr` against a 46 kB one, so they can fail for
            # different reasons and a single "nothing was refused" clause would hide which.
            for name in ("usr", "etc", "bench"):
                clauses[f"{name}Mounted"] = not any(
                    note.startswith(f"/{name} not mounted") for note in notes)
            clauses["noRangeNotes"] = not any("range-ignored" in note for note in notes)
            # THE COPY RAN AND HAD NOTHING TO SAY. `why` is non-empty for the one in-between
            # state the seed reports (`ran: true` WITH a reason), so both halves are asserted.
            clauses["theBaseWasSeeded"] = st.get("seedRan") is True and not st.get("seedWhy")
            clauses["theDesktopCameUp"] = st.get("phase") == "live"

            root, cat = "", ""
            if st.get("phase") == "live":
                M26.settle(page, 1200)
                focused = M26.focus_prompt(page)
                readings["prompt"] = focused
                if not focused.get("error"):
                    root = M26.typed(page, "ls /")
                    cat = M26.typed(page, "cat /usr/share/readme.txt")
            readings["ls"] = root
            readings["cat"] = cat
            clauses["theRootListsItsMounts"] = all(
                re.search(rf"\b{name}\b", root) for name in ("usr", "etc", "bench"))
            clauses["aProcessReadTheSlicedBytes"] = README_LINE in cat
        return clauses, readings
    finally:
        httpd.shutdown()


TEXT = {
    "theOriginIgnoresRanges": "the origin answers a ranged GET with the whole object and a 200",
    "usrMounted": "/usr is not refused",
    "etcMounted": "/etc is not refused",
    "benchMounted": "/bench is not refused",
    "noRangeNotes": "and no note anywhere says range-ignored",
    "theBaseWasSeeded": "the session's tree was copied from the base",
    "theDesktopCameUp": "the bare URL reached phase live",
    "theRootListsItsMounts": "`ls /` at a real prompt lists usr, etc and bench",
    "aProcessReadTheSlicedBytes": "`cat /usr/share/readme.txt` prints the file's own words",
}


def report(clauses: dict, readings: dict) -> None:
    for tag, ok in clauses.items():
        print(f"  {'ok  ' if ok else 'RED '} {tag}: {TEXT[tag]}")
    print()
    print("  phase :", readings.get("phase"))
    print("  wire  :", json.dumps(readings.get("wire")))
    print("  seed  :", json.dumps(readings.get("seed")))
    for note in (readings.get("notes") or [])[:6]:
        print("  note  :", note)
    for err in (readings.get("errors") or [])[:4]:
        print("  error :", err)
    if readings.get("ls"):
        print("  ls /  :", repr(readings["ls"])[:200])


def main() -> int:
    headed = "--headed" in sys.argv
    proving = "--prove-failure" in sys.argv
    control = ""
    if "--control" in sys.argv:
        control = sys.argv[sys.argv.index("--control") + 1]

    if proving or control:
        name = control or "strict-local"
        why, declared = CONTROLS[name]
        clauses, readings = run(headed, name)
        report(clauses, readings)
        moved = tuple(sorted(t for t, ok in clauses.items() if not ok))
        want = tuple(sorted(declared))
        print()
        print(f"control : {name} — {why}")
        print(f"declared: {', '.join(want)}")
        print(f"moved   : {', '.join(moved) or 'nothing'}")
        good = moved == want
        print("VERDICT :", "the proof SUCCEEDED" if good else "the control proved nothing")
        return 0 if good else 4

    clauses, readings = run(headed, "")
    report(clauses, readings)
    red = [t for t, ok in clauses.items() if not ok]
    print()
    print(f"{len(clauses) - len(red)} of {len(clauses)}")
    print("VERDICT:", "ok" if not red else "BAD")
    return 0 if not red else 1


if __name__ == "__main__":
    raise SystemExit(main())
